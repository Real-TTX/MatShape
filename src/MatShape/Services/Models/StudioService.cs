using MatShape.Data;
using MatShape.Localization;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace MatShape.Services.Models;

/// <summary>A Part Studio as the editor gets it. <paramref name="Problem"/>: the content (of an old version) cannot be read by this app, a sentence for the person; the content is there as it was kept.</summary>
public sealed record StudioData(long Id, string Name, int Position, long Revision, string Content, DateTime UpdateDate, string? Problem = null);

/// <summary>
/// A model as the editor opens it: who may do what, its unit and every Part Studio (or, read-only, the Part Studios of a version or of a state of the history: <c>VersionId</c> is set then,
/// a negative one is minus the id of the step of the history).
/// </summary>
public sealed record EditorData(long Id, string Name, string Units, ModelRole Role, IReadOnlyList<StudioData> Studios, long? VersionId, string? VersionName)
{
    public bool CanEdit => Role >= ModelRole.Editor && VersionId is null;
}

public enum SaveStatus
{
    Saved,

    /// <summary>Somebody else saved in between: the browser gets the newer content and decides (it never overwrites silently).</summary>
    Conflict,

    Invalid,

    /// <summary>The content is larger than <see cref="StudioContent.MaxBytes"/>.</summary>
    TooLarge,
    Denied,
}

/// <summary>The answer to a save. <paramref name="Size"/> is set when the content is too large: its bytes, to be told beside the limit.</summary>
public sealed record SaveResult(SaveStatus Status, long Revision, string? Content = null, string? Problem = null, long Size = 0);

/// <summary>The revision of a tab, who made it (not told to somebody who only holds the link) and the model it belongs to.</summary>
public readonly record struct StudioRevision(long Revision, string? By, long ModelId);

/// <summary>A tab as the bar of tabs shows it.</summary>
public sealed record StudioTab(long Id, string Name);

/// <summary>
/// The Part Studios of a model: open, save (with the revision the browser started from, so two people never overwrite each other unnoticed), add, rename, copy,
/// move and delete the tabs. Looking needs the viewer right, every change the editor right; both are checked here, not in the endpoints. Every change of a content is written to the
/// history (<see cref="HistoryService"/>) in the same transaction.
/// </summary>
public static class StudioService
{
    public const int NameMax = 80;

    /// <summary>The tabs a model may have (a version holds a copy of every one of them).</summary>
    public const int MaxTabs = 100;

    /// <summary>The name of a new Part Studio: "Part Studio 2".</summary>
    public static string DefaultName(int number) => Text.T("Studios.DefaultName", number);

    /// <summary>
    /// Everything the editor needs to open a model, or <c>null</c> when the actor may not see it. With a version (or minus the id of a step of the history): the tabs as they were then,
    /// read-only, for the people of the model only – its link shows the newest state and nothing else.
    /// </summary>
    public static async Task<EditorData?> OpenAsync(AppDbContext db, Actor actor, long modelId, long? versionId = null, CancellationToken ct = default)
    {
        if (await ModelAccess.FindAsync(db, actor, modelId, ct: ct) is not { } access)
        {
            return null;
        }

        var model = access.Model;
        if (versionId is { } vid)
        {
            if (access.ViaLink || await VersionService.ViewAsync(db, actor, modelId, vid, ct) is not { } view)
            {
                return null;
            }

            return new EditorData(model.Id, model.Name, model.Units, ModelRole.Viewer, view.Tabs, vid, view.Name);
        }

        var rows = await db.PartStudios.AsNoTracking().Where(s => s.ModelId == modelId).OrderBy(s => s.Position).ThenBy(s => s.Id)
            .Select(s => new StudioData(s.Id, s.Name, s.Position, s.Revision, s.Content, s.UpdateDate, null)).ToListAsync(ct);
        return new EditorData(model.Id, model.Name, model.Units, access.Role, await RepairLinksAsync(db, modelId, rows, ct), null, null);
    }

    /// <summary>
    /// Restoring a version used to give every tab a new id without telling the drawings and assemblies in it: their links point to deleted tabs. Such a link is led to the tab that has the
    /// name of the deleted one now, when there is exactly one. (Only what is sent changes; the editor saves it with the next change.)
    /// </summary>
    private static async Task<IReadOnlyList<StudioData>> RepairLinksAsync(AppDbContext db, long modelId, List<StudioData> tabs, CancellationToken ct)
    {
        var ids = tabs.Select(s => s.Id).ToHashSet();
        var lost = tabs.SelectMany(s => StudioLinks.Of(s.Content)).Where(id => !ids.Contains(id)).Distinct().ToList();
        if (lost.Count == 0)
        {
            return tabs;
        }

        var names = await db.PartStudios.IgnoreQueryFilters().AsNoTracking().Where(s => s.ModelId == modelId && lost.Contains(s.Id)).ToDictionaryAsync(s => s.Id, s => s.Name, ct);
        var byName = tabs.GroupBy(s => s.Name, StringComparer.Ordinal).Where(g => g.Count() == 1).ToDictionary(g => g.Key, g => g.First().Id, StringComparer.Ordinal);
        return names.Count == 0
            ? tabs
            : [.. tabs.Select(s => s with { Content = StudioLinks.Remap(s.Content, id => names.TryGetValue(id, out var name) && byName.TryGetValue(name, out var now) ? now : null) })];
    }

    /// <summary>Saves the content of a Part Studio when the browser started from the newest revision. Editors only.</summary>
    public static async Task<SaveResult> SaveAsync(AppDbContext db, long userId, long studioId, long baseRevision, string content, CancellationToken ct = default)
    {
        if (await FindAsync(db, userId, studioId, ModelRole.Editor, ct) is not { } studio)
        {
            return new SaveResult(SaveStatus.Denied, 0);
        }

        if (StudioContent.Validate(content) is { } problem)
        {
            return problem == StudioContent.TooLarge
                ? new SaveResult(SaveStatus.TooLarge, studio.Revision, Problem: problem, Size: StudioContent.SizeOf(content))
                : new SaveResult(SaveStatus.Invalid, studio.Revision, Problem: problem);
        }

        if (studio.Revision != baseRevision)
        {
            return new SaveResult(SaveStatus.Conflict, studio.Revision, studio.Content);
        }

        // the revision is the guard: the update only happens when nobody saved in between (two requests at the same moment)
        var next = baseRevision + 1;
        var now = DateTime.UtcNow;
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        int written;
        try
        {
            written = await WriteAsync(db, studioId, content, next, userId, now, ct, baseRevision);
        }
        catch (PostgresException ex) when (ex.SqlState.StartsWith("22", StringComparison.Ordinal))
        {
            // valid JSON the database still cannot keep (a number of a hundred thousand digits): the content is at fault, not the server
            return new SaveResult(SaveStatus.Invalid, studio.Revision, Problem: ex.MessageText);
        }

        if (written == 0)
        {
            var current = await db.PartStudios.AsNoTracking().Where(s => s.Id == studioId).Select(s => new { s.Revision, s.Content }).FirstOrDefaultAsync(ct);
            return current is null ? new SaveResult(SaveStatus.Denied, 0) : new SaveResult(SaveStatus.Conflict, current.Revision, current.Content);
        }

        await HistoryService.RecordAsync(db, studio.ModelId, studioId, new TabState(studio.Content, studio.Revision, studio.UpdateDate, studio.UpdateUserId), new TabState(content, next, now, userId), StudioChangeKind.Edit, ct: ct);
        await TouchAsync(db, userId, studio.ModelId, ct);
        await transaction.CommitAsync(ct);
        return new SaveResult(SaveStatus.Saved, next);
    }

    /// <summary>
    /// Puts a content into a tab as a revision; a deleted tab is there again. With <paramref name="onlyFrom"/> only when it still has that revision (0 = somebody was faster).
    /// Call it inside a transaction, together with the entry of the history.
    /// </summary>
    internal static Task<int> WriteAsync(AppDbContext db, long studioId, string content, long revision, long userId, DateTime now, CancellationToken ct, long? onlyFrom = null)
    {
        var rows = onlyFrom is { } from ? db.PartStudios.Where(s => s.Revision == from) : db.PartStudios.IgnoreQueryFilters();
        return rows.Where(s => s.Id == studioId).ExecuteUpdateAsync(s => s
            .SetProperty(x => x.Content, content)
            .SetProperty(x => x.Revision, revision)
            .SetProperty(x => x.UpdateDate, now)
            .SetProperty(x => x.UpdateUserId, userId)
            .SetProperty(x => x.UpdateState, SoftEntity.Updated), ct);
    }

    /// <summary>Locks the tabs of a model until the end of the transaction: a save that comes in between waits, finds a newer revision and answers with a conflict instead of being lost.</summary>
    internal static Task LockTabsAsync(AppDbContext db, long modelId, CancellationToken ct)
        => db.Database.ExecuteSqlAsync($"""SELECT "Id" FROM "PartStudio" WHERE "ModelId" = {modelId} ORDER BY "Id" FOR UPDATE""", ct);

    /// <summary>How many more tabs the model may get.</summary>
    internal static async Task<int> TabsLeftAsync(AppDbContext db, long modelId, CancellationToken ct) => MaxTabs - await db.PartStudios.CountAsync(s => s.ModelId == modelId, ct);

    /// <summary>
    /// The revision of a Part Studio and who changed it last (the editor asks now and then whether somebody else worked on it), or <c>null</c>. Somebody who only holds the link learns
    /// that there is something new, not from whom.
    /// </summary>
    public static async Task<StudioRevision?> RevisionAsync(AppDbContext db, Actor actor, long studioId, CancellationToken ct = default)
    {
        var row = await db.PartStudios.AsNoTracking().Where(s => s.Id == studioId).Select(s => new { s.ModelId, s.Revision, s.UpdateUserId }).FirstOrDefaultAsync(ct);
        if (row is null || await ModelAccess.FindAsync(db, actor, row.ModelId, ct: ct) is not { } access)
        {
            return null;
        }

        var by = row.UpdateUserId is { } uid && !access.ViaLink ? await db.Users.AsNoTracking().Where(u => u.Id == uid).Select(u => u.DisplayName).FirstOrDefaultAsync(ct) : null;
        return new StudioRevision(row.Revision, by, row.ModelId);
    }

    /// <summary>The tabs of a model in their order: the editor sees by them that somebody added, renamed, moved or deleted one. Only for a model the caller may see (<see cref="RevisionAsync"/>).</summary>
    public static async Task<IReadOnlyList<StudioTab>> TabsAsync(AppDbContext db, long modelId, CancellationToken ct = default)
        => await db.PartStudios.AsNoTracking().Where(s => s.ModelId == modelId).OrderBy(s => s.Position).ThenBy(s => s.Id).Select(s => new StudioTab(s.Id, s.Name)).ToListAsync(ct);

    /// <summary>A new Part Studio at the end of the tabs: empty, or with a content that is in the database already. Editors only.</summary>
    public static async Task<Outcome<StudioData>> AddAsync(AppDbContext db, long userId, long modelId, string? name, string? content = null, CancellationToken ct = default)
    {
        if (await ModelAccess.FindAsync(db, Actor.Of(userId), modelId, ModelRole.Editor, ct: ct) is null)
        {
            return Outcome<StudioData>.Denied();
        }

        var body = content ?? StudioContent.Empty;
        if (StudioContent.ValidateShape(body) is not null)
        {
            return Outcome<StudioData>.Fail(Text.T("Studios.Invalid"));
        }

        var count = await db.PartStudios.CountAsync(s => s.ModelId == modelId, ct);
        if (count >= MaxTabs)
        {
            return Outcome<StudioData>.Fail(Text.T("Studios.TooMany", MaxTabs));
        }

        var last = await db.PartStudios.Where(s => s.ModelId == modelId).MaxAsync(s => (int?)s.Position, ct) ?? -1;
        var studio = new PartStudio
        {
            ModelId = modelId,
            Name = CleanName(name) ?? DefaultName(count + 1),
            Position = last + 1,
            Content = body,
            CreateUserId = userId,
        };
        db.PartStudios.Add(studio);
        await db.SaveChangesAsync(ct);
        await TouchAsync(db, userId, modelId, ct);
        return Outcome<StudioData>.Success(new StudioData(studio.Id, studio.Name, studio.Position, studio.Revision, studio.Content, studio.UpdateDate));
    }

    /// <summary>A copy of a Part Studio, at the end of the tabs. Editors only.</summary>
    public static async Task<Outcome<StudioData>> DuplicateAsync(AppDbContext db, long userId, long studioId, string copyWord, CancellationToken ct = default)
    {
        if (await FindAsync(db, userId, studioId, ModelRole.Editor, ct) is not { } source)
        {
            return Outcome<StudioData>.Denied();
        }

        var name = $"{source.Name} ({copyWord})";
        return await AddAsync(db, userId, source.ModelId, Text.Cut(name, NameMax), source.Content, ct);
    }

    /// <summary>Renames a Part Studio. Editors only.</summary>
    public static async Task<Outcome<StudioData>> RenameAsync(AppDbContext db, long userId, long studioId, string name, CancellationToken ct = default)
    {
        if (await FindAsync(db, userId, studioId, ModelRole.Editor, ct, track: true) is not { } studio)
        {
            return Outcome<StudioData>.Denied();
        }

        if (CleanName(name) is not { } clean)
        {
            return Outcome<StudioData>.Fail(Text.T("Common.NameRequired"));
        }

        studio.Name = clean;
        await db.SaveChangesAsync(ct);
        return Outcome<StudioData>.Success(new StudioData(studio.Id, studio.Name, studio.Position, studio.Revision, studio.Content, studio.UpdateDate));
    }

    /// <summary>Moves a tab one place to the left (-1) or right (+1). Editors only.</summary>
    public static async Task<bool> MoveAsync(AppDbContext db, long userId, long studioId, int step, CancellationToken ct = default)
    {
        if (step is not (-1 or 1) || await FindAsync(db, userId, studioId, ModelRole.Editor, ct) is not { } studio)
        {
            return false;
        }

        // only the places are read and written: the contents can be a hundred megabytes, and nothing of them changes
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await LockTabsAsync(db, studio.ModelId, ct);
        var all = await db.PartStudios.Where(s => s.ModelId == studio.ModelId).OrderBy(s => s.Position).ThenBy(s => s.Id).Select(s => new { s.Id, s.Position }).ToListAsync(ct);
        var index = all.FindIndex(s => s.Id == studioId);
        var other = index + step;
        if (index < 0 || other < 0 || other >= all.Count)
        {
            return true;
        }

        (all[index], all[other]) = (all[other], all[index]);
        for (var i = 0; i < all.Count; i++)
        {
            var (id, position) = (all[i].Id, i);
            if (all[i].Position != position)
            {
                await db.PartStudios.Where(s => s.Id == id).ExecuteUpdateAsync(s => s.SetProperty(x => x.Position, position), ct);
            }
        }

        await transaction.CommitAsync(ct);
        return true;
    }

    /// <summary>Deletes a Part Studio; the last one of a model stays (a model always has one). Editors only.</summary>
    public static async Task<Outcome<bool>> DeleteAsync(AppDbContext db, long userId, long studioId, CancellationToken ct = default)
    {
        if (await FindAsync(db, userId, studioId, ModelRole.Editor, ct) is not { } studio)
        {
            return Outcome<bool>.Denied();
        }

        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await LockTabsAsync(db, studio.ModelId, ct);
        if (await db.PartStudios.CountAsync(s => s.ModelId == studio.ModelId, ct) <= 1)
        {
            return Outcome<bool>.Fail(Text.T("Studios.LastOne"));
        }

        await RemoveAsync(db, studio, userId, DateTime.UtcNow, ct);
        await TouchAsync(db, userId, studio.ModelId, ct);
        await transaction.CommitAsync(ct);
        return Outcome<bool>.Success(true);
    }

    /// <summary>Takes a tab away (soft); its last content becomes a step of the history, from where it can be brought back until the housekeeping removes it.</summary>
    internal static async Task RemoveAsync(AppDbContext db, PartStudio studio, long userId, DateTime now, CancellationToken ct)
    {
        var state = new TabState(studio.Content, studio.Revision, studio.UpdateDate, studio.UpdateUserId);
        await db.PartStudios.Where(s => s.Id == studio.Id).ExecuteUpdateAsync(s => s
            .SetProperty(x => x.UpdateState, SoftEntity.Deleted)
            .SetProperty(x => x.UpdateDate, now)
            .SetProperty(x => x.UpdateUserId, userId), ct);
        await HistoryService.RecordAsync(db, studio.ModelId, studio.Id, state, state with { Date = now, UserId = userId }, StudioChangeKind.Delete, ct: ct);
    }

    /// <summary>A Part Studio when the person has at least <paramref name="minimum"/> on its model, else <c>null</c>.</summary>
    private static async Task<PartStudio?> FindAsync(AppDbContext db, long userId, long studioId, ModelRole minimum, CancellationToken ct, bool track = false)
    {
        var query = track ? db.PartStudios : db.PartStudios.AsNoTracking();
        var studio = await query.FirstOrDefaultAsync(s => s.Id == studioId, ct);
        if (studio is null || await ModelAccess.FindAsync(db, Actor.Of(userId), studio.ModelId, minimum, ct: ct) is null)
        {
            return null;
        }

        return studio;
    }

    /// <summary>The model was changed now (the list sorts by it).</summary>
    internal static Task TouchAsync(AppDbContext db, long userId, long modelId, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        return db.Models.Where(d => d.Id == modelId).ExecuteUpdateAsync(s => s.SetProperty(d => d.UpdateDate, now).SetProperty(d => d.UpdateUserId, userId), ct);
    }

    private static string? CleanName(string? name)
    {
        var trimmed = (name ?? string.Empty).Trim();
        if (trimmed.Length == 0)
        {
            return null;
        }

        return Text.Cut(trimmed, NameMax);
    }
}
