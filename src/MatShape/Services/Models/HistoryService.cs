using System.IO.Compression;
using System.Text;
using MatShape.Data;
using Microsoft.EntityFrameworkCore;

namespace MatShape.Services.Models;

/// <summary>One step of the history as a list shows it (without the content).</summary>
public sealed record HistoryRow(
    long Id, long StudioId, string StudioName, bool StudioDeleted, long Revision, StudioChangeKind Kind, string? By, DateTime StartDate, DateTime SavedDate, ChangeSummary Summary, bool Current);

/// <summary>What the history is asked for: one tab, or all of them.</summary>
public sealed record HistoryQuery(long? StudioId = null);

public sealed record HistoryPage(IReadOnlyList<HistoryRow> Rows, int Total);

/// <summary>One state of a tab with its content.</summary>
public sealed record HistoryState(HistoryRow Row, string Content);

/// <summary>A tab at a moment, as a state of the model before or after a change.</summary>
public readonly record struct TabState(string Content, long Revision, DateTime Date, long? UserId);

/// <summary>
/// The continuous history of a model: every saved change of a tab can be brought back, not only the named versions. The saves of one person within a few minutes are one step
/// (<see cref="JoinWindow"/>), each step keeps the whole content (compressed) and in short what changed. After a month only the last state of each day stays, after a year the last of each month
/// (<see cref="ThinOutAsync"/>, called by the housekeeping), and a tab never takes more than <see cref="MaxBytesPerStudio"/>.
/// <para>
/// The people of the model see it, editors bring a state back – as a new revision, so nothing is ever lost by it. Somebody who only holds the link of the model sees nothing of it.
/// </para>
/// </summary>
public static class HistoryService
{
    /// <summary>The saves of one person belong to one step as long as it began less than this ago.</summary>
    public static readonly TimeSpan JoinWindow = TimeSpan.FromMinutes(5);

    /// <summary>What the history of one tab may take in the database (compressed); the oldest steps go first. Only big imports ever get there.</summary>
    public const long MaxBytesPerStudio = 100_000_000;

    /// <summary>The newest steps stay whatever they take.</summary>
    private const int AlwaysKept = 10;

    // ---- writing ----------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// Writes what a save changed. Call it inside the transaction of the save, after the tab itself was changed: the row of the tab is locked then, so two saves of a tab never write at the
    /// same moment. <paramref name="before"/> is <c>null</c> for a tab that did not exist. Nothing is written when both contents say the same.
    /// </summary>
    internal static async Task RecordAsync(
        AppDbContext db, long modelId, long studioId, TabState? before, TabState after, StudioChangeKind kind, string? version = null, DateTime? state = null, CancellationToken ct = default)
    {
        var items = StudioDiff.Compare(before?.Content, after.Content);
        if (items.Count == 0 && kind == StudioChangeKind.Edit)
        {
            return;
        }

        var last = await db.StudioChanges.AsNoTracking().Where(c => c.StudioId == studioId).OrderByDescending(c => c.Id)
            .Select(c => new { c.Id, c.Kind, c.UserId, c.StartDate, c.Revision }).FirstOrDefaultAsync(ct);
        if (last is null && before is { } start && kind != StudioChangeKind.Delete)
        {
            // the state the tab had until now has to be there too, or the first change could not be taken back
            db.StudioChanges.Add(Step(modelId, studioId, start, StudioChangeKind.Start, new ChangeSummary([])));
            await db.SaveChangesAsync(ct);
        }

        if (last is not null && kind == StudioChangeKind.Edit && last.Kind == StudioChangeKind.Edit && last.UserId == after.UserId && last.Revision == before?.Revision
            && after.Date - last.StartDate < JoinWindow)
        {
            // the same person goes on: the step grows, and what it did is told from the state before it
            var origin = await db.StudioChanges.AsNoTracking().Where(c => c.StudioId == studioId && c.Id < last.Id).OrderByDescending(c => c.Id).Select(c => c.Content).FirstOrDefaultAsync(ct);
            var whole = origin is null ? items : StudioDiff.Compare(Unpack(origin), after.Content);
            if (whole.Count == 0)
            {
                // everything was taken back: there is no step any more
                await db.StudioChanges.Where(c => c.Id == last.Id).ExecuteDeleteAsync(ct);
                return;
            }

            var (packed, summary) = (Pack(after.Content), StudioDiff.Summarize(whole).ToJson());
            await db.StudioChanges.Where(c => c.Id == last.Id).ExecuteUpdateAsync(s => s
                .SetProperty(c => c.Content, packed)
                .SetProperty(c => c.Size, packed.Length)
                .SetProperty(c => c.Summary, summary)
                .SetProperty(c => c.Revision, after.Revision)
                .SetProperty(c => c.SavedDate, after.Date)
                .SetProperty(c => c.UpdateDate, after.Date), ct);
            return;
        }

        db.StudioChanges.Add(Step(modelId, studioId, after, kind, StudioDiff.Summarize(items, version, state)));
        await db.SaveChangesAsync(ct);
        await KeepBudgetAsync(db, studioId, ct);
    }

    private static StudioChange Step(long modelId, long studioId, TabState state, StudioChangeKind kind, ChangeSummary summary)
    {
        var packed = Pack(state.Content);
        return new StudioChange
        {
            ModelId = modelId,
            StudioId = studioId,
            Kind = kind,
            Revision = state.Revision,
            UserId = state.UserId,
            StartDate = state.Date,
            SavedDate = state.Date,
            Summary = summary.ToJson(),
            Content = packed,
            Size = packed.Length,
        };
    }

    /// <summary>A tab with huge imports would fill the database with copies of them: its oldest steps go when it takes too much.</summary>
    private static async Task KeepBudgetAsync(AppDbContext db, long studioId, CancellationToken ct)
    {
        if (await db.StudioChanges.Where(c => c.StudioId == studioId).SumAsync(c => (long)c.Size, ct) <= MaxBytesPerStudio)
        {
            return;
        }

        var sizes = await db.StudioChanges.AsNoTracking().Where(c => c.StudioId == studioId).OrderByDescending(c => c.Id).Select(c => new { c.Id, c.Size }).ToListAsync(ct);
        if (OverBudget([.. sizes.Select(s => (s.Id, (long)s.Size))], MaxBytesPerStudio) is { } oldest)
        {
            await db.StudioChanges.Where(c => c.StudioId == studioId && c.Id <= oldest).ExecuteDeleteAsync(ct);
        }
    }

    /// <summary>The newest step that no longer fits (it and everything older goes), <c>null</c> when all fit. The steps come newest first; the newest few stay in any case.</summary>
    public static long? OverBudget(IReadOnlyList<(long Id, long Size)> newestFirst, long budget)
    {
        long sum = 0;
        for (var i = 0; i < newestFirst.Count; i++)
        {
            sum += newestFirst[i].Size;
            if (sum > budget && i >= AlwaysKept)
            {
                return newestFirst[i].Id;
            }
        }

        return null;
    }

    // ---- reading ----------------------------------------------------------------------------------------------------------------

    /// <summary>The steps of a model, newest first. For the people of the model only.</summary>
    public static async Task<HistoryPage?> ListAsync(AppDbContext db, Actor actor, long modelId, HistoryQuery query, int page, int pageSize, CancellationToken ct = default)
    {
        if (await ModelAccess.InsideAsync(db, actor, modelId, ct: ct) is null)
        {
            return null;
        }

        var steps = db.StudioChanges.IgnoreQueryFilters().AsNoTracking().Where(c => c.ModelId == modelId);
        if (query.StudioId is { } studio)
        {
            steps = steps.Where(c => c.StudioId == studio);
        }

        var total = await steps.CountAsync(ct);
        var rows = await RowsAsync(db, steps.OrderByDescending(c => c.SavedDate).ThenByDescending(c => c.Id).Skip(ListQuery.Before(page, pageSize)).Take(pageSize), ct);
        return new HistoryPage(rows, total);
    }

    /// <summary>The tabs that have a history, for a filter: the ones of the model in their order, then the deleted ones.</summary>
    public static async Task<IReadOnlyList<(long Id, string Name, bool Deleted)>> StudiosAsync(AppDbContext db, Actor actor, long modelId, CancellationToken ct = default)
    {
        if (await ModelAccess.InsideAsync(db, actor, modelId, ct: ct) is null)
        {
            return [];
        }

        var rows = await db.PartStudios.IgnoreQueryFilters().AsNoTracking().Where(s => s.ModelId == modelId && db.StudioChanges.Any(c => c.StudioId == s.Id))
            .OrderBy(s => s.UpdateState == SoftEntity.Deleted).ThenBy(s => s.Position).ThenBy(s => s.Id).Select(s => new { s.Id, s.Name, s.UpdateState }).ToListAsync(ct);
        return rows.Select(r => (r.Id, r.Name, r.UpdateState == SoftEntity.Deleted)).ToList();
    }

    /// <summary>One state with its content. For the people of the model only.</summary>
    public static async Task<HistoryState?> StateAsync(AppDbContext db, Actor actor, long modelId, long changeId, CancellationToken ct = default)
    {
        if (await ModelAccess.InsideAsync(db, actor, modelId, ct: ct) is null)
        {
            return null;
        }

        var step = db.StudioChanges.IgnoreQueryFilters().AsNoTracking().Where(c => c.ModelId == modelId && c.Id == changeId);
        return (await RowsAsync(db, step, ct)).SingleOrDefault() is { } row && await step.Select(c => c.Content).FirstOrDefaultAsync(ct) is { } packed
            ? new HistoryState(row, Unpack(packed))
            : null;
    }

    /// <summary>
    /// Every tab of the model as it was when a step was saved (for looking at it): each with the last step that had begun by then. (A step stands for the saves of some minutes: when somebody
    /// went back and forth between a Part Studio and its assembly, its end is nearer to what the assembly showed than the state from before those minutes.) The caller has checked the right
    /// to look.
    /// </summary>
    internal static async Task<IReadOnlyList<SnapshotStudio>> TabsAtAsync(AppDbContext db, long modelId, long changeId, CancellationToken ct)
    {
        var steps = db.StudioChanges.IgnoreQueryFilters().AsNoTracking().Where(c => c.ModelId == modelId);
        if (await steps.Where(c => c.Id == changeId).Select(c => new { c.StudioId, c.SavedDate }).FirstOrDefaultAsync(ct) is not { } chosen)
        {
            return [];
        }

        var at = chosen.SavedDate;
        var tabs = await db.PartStudios.IgnoreQueryFilters().AsNoTracking().Where(s => s.ModelId == modelId).OrderBy(s => s.Position).ThenBy(s => s.Id)
            .Select(s => new { s.Id, s.Name, s.CreateDate, s.UpdateDate, Deleted = s.UpdateState == SoftEntity.Deleted }).ToListAsync(ct);
        var result = new List<SnapshotStudio>();
        foreach (var tab in tabs)
        {
            var isChosen = tab.Id == chosen.StudioId;
            if (!isChosen && (tab.CreateDate > at || (tab.Deleted && tab.UpdateDate <= at)))
            {
                // it was not there yet, or no longer
                continue;
            }

            var step = await steps.Where(c => isChosen ? c.Id == changeId : c.StudioId == tab.Id && c.StartDate <= at).OrderByDescending(c => c.Id).Select(c => new { c.Kind, c.Content }).FirstOrDefaultAsync(ct);
            if (!isChosen && step?.Kind == StudioChangeKind.Delete)
            {
                // it was in the trash at that moment and came back later
                continue;
            }

            // steps that old may be thinned out: then the oldest one there is; a tab without any step has never changed
            var packed = step?.Content ?? await steps.Where(c => c.StudioId == tab.Id).OrderBy(c => c.Id).Select(c => c.Content).FirstOrDefaultAsync(ct);
            var content = packed is not null ? Unpack(packed) : await db.PartStudios.IgnoreQueryFilters().AsNoTracking().Where(s => s.Id == tab.Id).Select(s => s.Content).FirstAsync(ct);
            result.Add(new SnapshotStudio(tab.Id, tab.Name, content));
        }

        return result;
    }

    private static async Task<List<HistoryRow>> RowsAsync(AppDbContext db, IQueryable<StudioChange> steps, CancellationToken ct)
    {
        var rows = await steps.Select(c => new
        {
            c.Id,
            c.StudioId,
            StudioName = c.Studio!.Name,
            Deleted = c.Studio.UpdateState == SoftEntity.Deleted,
            // the newest step is the state of now: a save that changed nothing worth a step leaves none, but the tab has another revision after it
            Newest = !db.StudioChanges.IgnoreQueryFilters().Any(n => n.StudioId == c.StudioId && n.Id > c.Id),
            c.Revision,
            c.Kind,
            c.UserId,
            c.StartDate,
            c.SavedDate,
            c.Summary,
        }).ToListAsync(ct);
        var ids = rows.Select(r => r.UserId).OfType<long>().Distinct().ToList();
        var names = await db.Users.IgnoreQueryFilters().AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, ct);
        return rows.Select(r => new HistoryRow(
            r.Id, r.StudioId, r.StudioName, r.Deleted, r.Revision, r.Kind, r.UserId is { } u ? names.GetValueOrDefault(u) : null, r.StartDate, r.SavedDate, ChangeSummary.Parse(r.Summary),
            Current: !r.Deleted && r.Newest)).ToList();
    }

    // ---- bringing back ----------------------------------------------------------------------------------------------------------

    /// <summary>Brings a tab back to a state, as a new revision (the state before is a step of its own, so this can be taken back too). A tab that was deleted comes back with it. Editors only.</summary>
    public static async Task<Outcome<StudioData>> RestoreAsync(AppDbContext db, long userId, long modelId, long changeId, CancellationToken ct = default)
    {
        if (await ModelAccess.FindAsync(db, Actor.Of(userId), modelId, ModelRole.Editor, ct: ct) is null)
        {
            return Outcome<StudioData>.Denied();
        }

        var step = await db.StudioChanges.IgnoreQueryFilters().AsNoTracking().Where(c => c.Id == changeId && c.ModelId == modelId).Select(c => new { c.StudioId, c.SavedDate, c.Content }).FirstOrDefaultAsync(ct);
        if (step is null)
        {
            return Outcome<StudioData>.Denied();
        }

        var content = Unpack(step.Content);
        if (StudioContent.ValidateShape(content) is not null)
        {
            return Outcome<StudioData>.Fail(Localization.Text.T("Studios.Invalid"));
        }

        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await StudioService.LockTabsAsync(db, modelId, ct);
        var studio = await db.PartStudios.IgnoreQueryFilters().AsNoTracking().FirstOrDefaultAsync(s => s.Id == step.StudioId && s.ModelId == modelId, ct);
        if (studio is null)
        {
            return Outcome<StudioData>.Denied();
        }

        var deleted = studio.UpdateState == SoftEntity.Deleted;
        if (deleted && await StudioService.TabsLeftAsync(db, modelId, ct) < 1)
        {
            return Outcome<StudioData>.Fail(Localization.Text.T("Studios.TooMany", StudioService.MaxTabs));
        }

        var now = DateTime.UtcNow;
        if (deleted || !StudioDiff.SameJson(studio.Content, content))
        {
            var before = new TabState(studio.Content, studio.Revision, studio.UpdateDate, studio.UpdateUserId);
            await StudioService.WriteAsync(db, studio.Id, content, studio.Revision + 1, userId, now, ct);
            await RecordAsync(db, modelId, studio.Id, before, new TabState(content, studio.Revision + 1, now, userId), StudioChangeKind.Restore, state: step.SavedDate, ct: ct);
            await StudioService.TouchAsync(db, userId, modelId, ct);
            studio.Revision++;
        }

        await transaction.CommitAsync(ct);
        return Outcome<StudioData>.Success(new StudioData(studio.Id, studio.Name, studio.Position, studio.Revision, content, now));
    }

    // ---- thinning out -----------------------------------------------------------------------------------------------------------

    /// <summary>
    /// The steps that may go: of everything older than 30 days only the last step of each day stays, of everything older than a year the last of each month. The newest step of a tab always
    /// stays (it is the state the tab has). The steps come in the order they were made.
    /// </summary>
    public static IReadOnlySet<long> Superfluous(IReadOnlyList<(long Id, DateTime Saved)> steps, DateTime now)
    {
        var (month, year) = (now.AddDays(-30), now.AddDays(-365));
        var gone = new HashSet<long>();
        for (var i = 0; i < steps.Count - 1; i++)
        {
            var (id, saved) = steps[i];
            var next = steps[i + 1].Saved;
            if (saved < month && next < month && (saved < year && next < year ? (saved.Year, saved.Month) == (next.Year, next.Month) : saved.Date == next.Date))
            {
                gone.Add(id);
            }
        }

        return gone;
    }

    /// <summary>Thins out the history of every tab; a step that now stands for a whole day (or month) is told anew from the step before it. How many steps went.</summary>
    public static async Task<int> ThinOutAsync(AppDbContext db, DateTime now, CancellationToken ct = default)
    {
        var limit = now.AddDays(-30);
        var removed = 0;
        var studios = await db.StudioChanges.IgnoreQueryFilters().Where(c => c.SavedDate < limit).GroupBy(c => c.StudioId).Where(g => g.Count() > 1).Select(g => g.Key).ToListAsync(ct);
        foreach (var studio in studios)
        {
            var steps = await db.StudioChanges.IgnoreQueryFilters().AsNoTracking().Where(c => c.StudioId == studio).OrderBy(c => c.Id).Select(c => new { c.Id, c.SavedDate, c.Kind }).ToListAsync(ct);
            var gone = Superfluous([.. steps.Select(s => (s.Id, s.SavedDate))], now);
            if (gone.Count == 0)
            {
                continue;
            }

            long? kept = null;
            var joined = false;
            foreach (var step in steps)
            {
                if (gone.Contains(step.Id))
                {
                    joined = true;
                    continue;
                }

                if (joined && step.Kind == StudioChangeKind.Edit && kept is { } origin)
                {
                    var before = Unpack(await db.StudioChanges.IgnoreQueryFilters().Where(c => c.Id == origin).Select(c => c.Content).FirstAsync(ct));
                    var after = Unpack(await db.StudioChanges.IgnoreQueryFilters().Where(c => c.Id == step.Id).Select(c => c.Content).FirstAsync(ct));
                    var summary = StudioDiff.Summarize(StudioDiff.Compare(before, after)).ToJson();
                    await db.StudioChanges.IgnoreQueryFilters().Where(c => c.Id == step.Id).ExecuteUpdateAsync(s => s.SetProperty(c => c.Summary, summary), ct);
                }

                joined = false;
                kept = step.Id;
            }

            removed += await db.StudioChanges.IgnoreQueryFilters().Where(c => gone.Contains(c.Id)).ExecuteDeleteAsync(ct);
        }

        return removed;
    }

    // ---- the content, compressed ------------------------------------------------------------------------------------------------

    public static byte[] Pack(string content)
    {
        using var buffer = new MemoryStream();
        using (var brotli = new BrotliStream(buffer, CompressionLevel.Fastest))
        {
            brotli.Write(Encoding.UTF8.GetBytes(content));
        }

        return buffer.ToArray();
    }

    public static string Unpack(byte[] packed)
    {
        using var brotli = new BrotliStream(new MemoryStream(packed), CompressionMode.Decompress);
        using var reader = new StreamReader(brotli, Encoding.UTF8);
        return reader.ReadToEnd();
    }
}
