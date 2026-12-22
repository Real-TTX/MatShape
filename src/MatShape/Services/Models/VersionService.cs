using System.Text;
using System.Text.Json;
using MatShape.Data;
using MatShape.Localization;
using Microsoft.EntityFrameworkCore;

namespace MatShape.Services.Models;

/// <summary>One row of the versions of a model.</summary>
public sealed record VersionRow(long Id, string Name, string? Description, string? CreatedBy, DateTime CreateDate, int Studios, int Features);

/// <summary>What the list of versions is asked for: <c>Sort</c> is <c>created</c> or <c>name</c>.</summary>
public sealed record VersionQuery(string? Search, string Sort, bool Descending);

public sealed record VersionPage(IReadOnlyList<VersionRow> Rows, int Total, int Matching);

/// <summary>
/// A tab inside a version. <paramref name="Id"/> is the id it had (<c>null</c> in versions made before ids were kept). <paramref name="Problem"/>: why this app cannot read the content;
/// the content is there as it was kept, it is never replaced by an empty one.
/// </summary>
public sealed record SnapshotStudio(long? Id, string Name, string Content, string? Problem = null);

/// <summary>What happened to one tab between two states; <c>Kind</c> is null when it is the same. <c>Type</c>: studio, drawing or assembly.</summary>
public sealed record TabDiff(DiffKind? Kind, string Type, string Name, string? OldName, IReadOnlyList<DiffItem> Items);

/// <summary>Two states of a model compared, tab by tab. <c>To</c> is null for the model as it is now.</summary>
public sealed record VersionDiff(long From, string FromName, long? To, string? ToName, IReadOnlyList<TabDiff> Tabs)
{
    public bool Same => Tabs.All(t => t.Kind is null);
}

/// <summary>
/// The versions of a model: a named copy of every tab at one moment. The people of the model see and compare them (its link does not show them), editors make and restore them, the owner
/// deletes them. Restoring puts the content of each tab back where it was, by the id of the tab: what other tabs say about it stays right, an editor that is open gets the newer revision,
/// and the state before is kept as a version of its own first, so nothing is lost.
/// </summary>
public static class VersionService
{
    public const int NameMax = 120;
    public const int DescriptionMax = 1000;

    /// <summary>The versions a model may have: each is a copy of the whole model.</summary>
    public const int MaxVersions = 500;

    /// <summary>In a read-only look a tab has minus its id (nothing that shows an old state can ever be saved into the tab of today); one whose id is not known is counted from here.</summary>
    private const long UnknownTab = 9_000_000_000_000;

    public static async Task<VersionPage?> ListAsync(AppDbContext db, Actor actor, long modelId, VersionQuery query, int page, int pageSize, CancellationToken ct = default)
    {
        if (await ModelAccess.InsideAsync(db, actor, modelId, ct: ct) is null)
        {
            return null;
        }

        var all = db.ModelVersions.AsNoTracking().Where(v => v.ModelId == modelId);
        var total = await all.CountAsync(ct);
        var filtered = all;
        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var like = $"%{query.Search.Trim().Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_")}%";
            filtered = filtered.Where(v => EF.Functions.ILike(v.Name, like) || (v.Description != null && EF.Functions.ILike(v.Description, like)));
        }

        var matching = await filtered.CountAsync(ct);
        var ordered = (query.Sort, query.Descending) switch
        {
            ("name", false) => filtered.OrderBy(v => v.Name.ToLower()).ThenBy(v => v.Id),
            ("name", true) => filtered.OrderByDescending(v => v.Name.ToLower()).ThenBy(v => v.Id),
            (_, false) => filtered.OrderBy(v => v.CreateDate).ThenBy(v => v.Id),
            _ => filtered.OrderByDescending(v => v.CreateDate).ThenByDescending(v => v.Id),
        };

        var rows = await ordered.Skip(ListQuery.Before(page, pageSize)).Take(pageSize)
            .Select(v => new { v.Id, v.Name, v.Description, v.CreateUserId, v.CreateDate, v.StudioCount, v.FeatureCount })
            .ToListAsync(ct);
        var people = await NamesAsync(db, rows.Select(r => r.CreateUserId), ct);
        var list = rows.Select(r => new VersionRow(r.Id, r.Name, r.Description, r.CreateUserId is { } u ? people.GetValueOrDefault(u) : null, r.CreateDate, r.StudioCount, r.FeatureCount)).ToList();
        return new VersionPage(list, total, matching);
    }

    /// <summary>The newest versions (for the scripts of the editor).</summary>
    public static async Task<IReadOnlyList<VersionRow>?> RecentAsync(AppDbContext db, Actor actor, long modelId, int take, CancellationToken ct = default)
        => (await ListAsync(db, actor, modelId, new VersionQuery(null, "created", true), 1, take, ct))?.Rows;

    /// <summary>One version for its edit page, without its content. Viewers see it, only editors may change it (the page asks <see cref="ModelAccessInfo.CanEdit"/>).</summary>
    public static async Task<(ModelVersion Version, ModelAccessInfo Access)?> GetAsync(AppDbContext db, long userId, long versionId, CancellationToken ct = default)
    {
        var version = await db.ModelVersions.AsNoTracking().Where(v => v.Id == versionId)
            .Select(v => new ModelVersion { Id = v.Id, ModelId = v.ModelId, Name = v.Name, Description = v.Description, StudioCount = v.StudioCount, FeatureCount = v.FeatureCount, CreateDate = v.CreateDate })
            .FirstOrDefaultAsync(ct);
        if (version is null || await ModelAccess.FindAsync(db, Actor.Of(userId), version.ModelId, ct: ct) is not { } access)
        {
            return null;
        }

        return (version, access);
    }

    /// <summary>Makes a version of the model as it is now. Editors only.</summary>
    public static async Task<Outcome<ModelVersion>> CreateAsync(AppDbContext db, long userId, long modelId, string name, string? description, CancellationToken ct = default)
    {
        if (await ModelAccess.FindAsync(db, Actor.Of(userId), modelId, ModelRole.Editor, ct: ct) is null)
        {
            return Outcome<ModelVersion>.Denied();
        }

        if (Check(name, description) is { } error)
        {
            return Outcome<ModelVersion>.Fail(error);
        }

        if (await db.ModelVersions.CountAsync(v => v.ModelId == modelId, ct) >= MaxVersions)
        {
            return Outcome<ModelVersion>.Fail(Text.T("Versions.TooMany", MaxVersions));
        }

        var studios = await db.PartStudios.AsNoTracking().Where(s => s.ModelId == modelId).OrderBy(s => s.Position).ThenBy(s => s.Id).ToListAsync(ct);
        var version = Snapshot(modelId, name.Trim(), string.IsNullOrWhiteSpace(description) ? null : description.Trim(), studios, userId);
        db.ModelVersions.Add(version);
        await db.SaveChangesAsync(ct);
        return Outcome<ModelVersion>.Success(version);
    }

    /// <summary>Changes name and description of a version (its content never changes). Editors only.</summary>
    public static async Task<Outcome<ModelVersion>> UpdateAsync(AppDbContext db, long userId, long versionId, string name, string? description, CancellationToken ct = default)
    {
        if (await GetAsync(db, userId, versionId, ct) is not { Access.CanEdit: true } found)
        {
            return Outcome<ModelVersion>.Denied();
        }

        if (Check(name, description) is { } error)
        {
            return Outcome<ModelVersion>.Fail(error);
        }

        var version = found.Version;
        version.Name = name.Trim();
        version.Description = string.IsNullOrWhiteSpace(description) ? null : description.Trim();
        await db.ModelVersions.Where(v => v.Id == versionId).ExecuteUpdateAsync(s => s
            .SetProperty(v => v.Name, version.Name)
            .SetProperty(v => v.Description, version.Description)
            .SetProperty(v => v.UpdateDate, DateTime.UtcNow)
            .SetProperty(v => v.UpdateUserId, userId), ct);
        return Outcome<ModelVersion>.Success(version);
    }

    /// <summary>Deletes a version. Owner only.</summary>
    public static async Task<bool> DeleteAsync(AppDbContext db, long userId, long versionId, CancellationToken ct = default)
    {
        return await GetAsync(db, userId, versionId, ct) is { Access.IsOwner: true }
            && await db.ModelVersions.Where(v => v.Id == versionId).ExecuteDeleteAsync(ct) > 0;
    }

    // ---- looking at a version, bringing it back ---------------------------------------------------------------------------------

    /// <summary>
    /// Brings the model back to a version: the current state is kept as a version first ("<paramref name="backupName"/>"), then every tab gets the content (and the name and place) it had.
    /// A tab that was deleted since comes back, one that came later goes. A tab this app cannot read stops the restore: it is never replaced by an empty one. Editors only.
    /// </summary>
    public static async Task<Outcome<long>> RestoreAsync(AppDbContext db, long userId, long versionId, string backupName, CancellationToken ct = default)
    {
        var version = await db.ModelVersions.AsNoTracking().FirstOrDefaultAsync(v => v.Id == versionId, ct);
        if (version is null || await ModelAccess.FindAsync(db, Actor.Of(userId), version.ModelId, ModelRole.Editor, ct: ct) is null)
        {
            return Outcome<long>.Denied();
        }

        var modelId = version.ModelId;
        var snapshot = ReadSnapshot(version.Content);
        if (snapshot.Count == 0)
        {
            return Outcome<long>.Fail(Text.T("Versions.Empty"));
        }

        if (snapshot.FirstOrDefault(s => s.Problem is not null) is { } broken)
        {
            return Outcome<long>.Fail(Text.T("Versions.Unreadable", broken.Name));
        }

        if (await db.ModelVersions.CountAsync(v => v.ModelId == modelId, ct) >= MaxVersions)
        {
            return Outcome<long>.Fail(Text.T("Versions.TooMany", MaxVersions));
        }

        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await StudioService.LockTabsAsync(db, modelId, ct);
        var places = await PlacesAsync(db, modelId, snapshot, version.CreateDate, ct);
        var wanted = places.Rows.OfType<long>().ToList();
        var rows = await db.PartStudios.IgnoreQueryFilters().AsNoTracking().Where(s => s.ModelId == modelId && (s.UpdateState != SoftEntity.Deleted || wanted.Contains(s.Id)))
            .OrderBy(s => s.Position).ThenBy(s => s.Id).ToListAsync(ct);
        db.ModelVersions.Add(Snapshot(modelId, Text.Cut(backupName, NameMax), null, [.. rows.Where(s => s.UpdateState != SoftEntity.Deleted)], userId));

        // the tabs that are not in the database any more get a new row first: the others may name them by their new id
        var added = new PartStudio?[snapshot.Count];
        for (var i = 0; i < snapshot.Count; i++)
        {
            if (places.Rows[i] is null)
            {
                added[i] = new PartStudio { ModelId = modelId, Name = snapshot[i].Name, Position = i, Content = StudioContent.Empty, Revision = 1, CreateUserId = userId };
                db.PartStudios.Add(added[i]!);
            }
        }

        await db.SaveChangesAsync(ct);
        long IdOf(int place) => places.Rows[place] ?? added[place]!.Id;
        var now = DateTime.UtcNow;
        for (var i = 0; i < snapshot.Count; i++)
        {
            var id = IdOf(i);
            var content = StudioLinks.Remap(snapshot[i].Content, link => places.IndexOf.TryGetValue(link, out var place) ? IdOf(place) : null);
            var (name, position) = (snapshot[i].Name, i);
            await db.PartStudios.IgnoreQueryFilters().Where(s => s.Id == id).ExecuteUpdateAsync(s => s.SetProperty(x => x.Name, name).SetProperty(x => x.Position, position), ct);
            if (rows.Find(r => r.Id == id) is not { } row)
            {
                await StudioService.WriteAsync(db, id, content, 1, userId, now, ct);
                await HistoryService.RecordAsync(db, modelId, id, null, new TabState(content, 1, now, userId), StudioChangeKind.Restore, version.Name, ct: ct);
            }
            else if (row.UpdateState == SoftEntity.Deleted || !StudioDiff.SameJson(row.Content, content))
            {
                await StudioService.WriteAsync(db, id, content, row.Revision + 1, userId, now, ct);
                await HistoryService.RecordAsync(db, modelId, id, new TabState(row.Content, row.Revision, row.UpdateDate, row.UpdateUserId), new TabState(content, row.Revision + 1, now, userId),
                    StudioChangeKind.Restore, version.Name, ct: ct);
            }
        }

        foreach (var later in rows.Where(s => s.UpdateState != SoftEntity.Deleted && !wanted.Contains(s.Id)))
        {
            await StudioService.RemoveAsync(db, later, userId, now, ct);
        }

        await StudioService.TouchAsync(db, userId, modelId, ct);
        await transaction.CommitAsync(ct);
        return Outcome<long>.Success(modelId);
    }

    /// <summary>Whether a version (or, with minus its id, a step of the history) of this model is there to be looked at. For the people of the model.</summary>
    public static async Task<bool> ExistsAsync(AppDbContext db, Actor actor, long modelId, long id, CancellationToken ct = default)
        => await ModelAccess.InsideAsync(db, actor, modelId, ct: ct) is not null
            && (id < 0 ? await db.StudioChanges.IgnoreQueryFilters().AnyAsync(c => c.Id == -id && c.ModelId == modelId, ct) : await db.ModelVersions.AnyAsync(v => v.Id == id && v.ModelId == modelId, ct));

    /// <summary>
    /// The tabs of a version (or, with minus the id of a step of the history, the tabs as they were then) for a read-only look, or <c>null</c>. The caller has checked the right to look.
    /// </summary>
    internal static async Task<(string Name, IReadOnlyList<StudioData> Tabs)?> ViewAsync(AppDbContext db, Actor actor, long modelId, long id, CancellationToken ct)
    {
        string name;
        DateTime date;
        IReadOnlyList<SnapshotStudio> snapshot;
        if (id < 0)
        {
            snapshot = await HistoryService.TabsAtAsync(db, modelId, -id, ct);
            if (snapshot.Count == 0)
            {
                return null;
            }

            date = await db.StudioChanges.IgnoreQueryFilters().Where(c => c.Id == -id).Select(c => c.SavedDate).FirstAsync(ct);
            var zone = await db.Users.Where(u => u.Id == actor.UserId).Select(u => u.TimeZone).FirstOrDefaultAsync(ct);
            name = Dates.Stamp(date, zone);
        }
        else
        {
            if (await db.ModelVersions.AsNoTracking().Where(v => v.Id == id && v.ModelId == modelId).Select(v => new { v.Name, v.Content, v.CreateDate }).FirstOrDefaultAsync(ct) is not { } version)
            {
                return null;
            }

            (name, date, snapshot) = (version.Name, version.CreateDate, ReadSnapshot(version.Content));
        }

        var places = await PlacesAsync(db, modelId, snapshot, date, ct);
        long IdOf(int place) => -(places.Rows[place] ?? UnknownTab + place);
        return (name, [.. snapshot.Select((s, i) => new StudioData(
            IdOf(i), s.Name, i, 0, StudioLinks.Remap(s.Content, link => places.IndexOf.TryGetValue(link, out var place) ? IdOf(place) : null), date, s.Problem))]);
    }

    /// <summary>
    /// What changed from one version to another, or (<paramref name="to"/> = null) to the model as it is now: tab by tab the features that were added, removed and changed with their
    /// parameters. For the people of the model only.
    /// </summary>
    public static async Task<VersionDiff?> CompareAsync(AppDbContext db, Actor actor, long modelId, long from, long? to, CancellationToken ct = default)
    {
        if (await ModelAccess.InsideAsync(db, actor, modelId, ct: ct) is null
            || await StateAsync(db, modelId, from, ct) is not { } old || await StateAsync(db, modelId, to, ct) is not { } now)
        {
            return null;
        }

        var left = old.Tabs.ToList();
        var tabs = new List<TabDiff>();
        foreach (var tab in now.Tabs)
        {
            // the same tab by its id; a tab whose row is gone for good by its name
            var was = left.Find(t => t.Id is not null && t.Id == tab.Id) ?? left.Find(t => t.Name == tab.Name && (t.Id is null || tab.Id is null));
            if (was is null)
            {
                tabs.Add(new TabDiff(DiffKind.Added, StudioContent.KindOf(tab.Content), tab.Name, null, []));
                continue;
            }

            left.Remove(was);
            var items = StudioDiff.Compare(was.Content, tab.Content);
            var renamed = was.Name != tab.Name;
            tabs.Add(new TabDiff(items.Count > 0 || renamed ? DiffKind.Changed : null, StudioContent.KindOf(tab.Content), tab.Name, renamed ? was.Name : null, items));
        }

        tabs.AddRange(left.Select(t => new TabDiff(DiffKind.Removed, StudioContent.KindOf(t.Content), t.Name, null, [])));
        return new VersionDiff(from, old.Name!, to, now.Name, tabs);
    }

    /// <summary>The tabs of a version, or (null) of the model now, with the ids the tabs have in the database – also in what drawings and assemblies say about them.</summary>
    private static async Task<(string? Name, IReadOnlyList<SnapshotStudio> Tabs)?> StateAsync(AppDbContext db, long modelId, long? versionId, CancellationToken ct)
    {
        if (versionId is not { } id)
        {
            var rows = await db.PartStudios.AsNoTracking().Where(s => s.ModelId == modelId).OrderBy(s => s.Position).ThenBy(s => s.Id).Select(s => new { s.Id, s.Name, s.Content }).ToListAsync(ct);
            return (null, [.. rows.Select(r => new SnapshotStudio(r.Id, r.Name, r.Content))]);
        }

        if (await db.ModelVersions.AsNoTracking().Where(v => v.Id == id && v.ModelId == modelId).Select(v => new { v.Name, v.Content, v.CreateDate }).FirstOrDefaultAsync(ct) is not { } version)
        {
            return null;
        }

        var snapshot = ReadSnapshot(version.Content);
        var places = await PlacesAsync(db, modelId, snapshot, version.CreateDate, ct);
        return (version.Name, [.. snapshot.Select((s, i) => s with
        {
            Id = places.Rows[i],
            Content = StudioLinks.Remap(s.Content, link => places.IndexOf.TryGetValue(link, out var place) ? places.Rows[place] : null),
        })]);
    }

    // ---- the tabs in a version and the tabs in the database ---------------------------------------------------------------------

    /// <summary>
    /// Where the tabs of a snapshot belong: <c>Rows</c> has for each the row of the database it is (deleted or not), or null when there is none any more; <c>IndexOf</c> says which tab of the
    /// snapshot an id inside the contents means.
    /// </summary>
    private sealed record Places(IReadOnlyList<long?> Rows, IReadOnlyDictionary<long, int> IndexOf);

    /// <summary>
    /// With the ids in the snapshot this is simple. Versions made before ids were kept only have the names, while the drawings and assemblies in them name the old ids: there the rows that
    /// existed when the version was made are matched by name, and what is left (renamed since) by its order. Deleted rows count too, the old restore gave every tab a new row; a tab goes into
    /// the row that is alive now when it has the same name.
    /// </summary>
    private static async Task<Places> PlacesAsync(AppDbContext db, long modelId, IReadOnlyList<SnapshotStudio> snapshot, DateTime date, CancellationToken ct)
    {
        var rows = await db.PartStudios.IgnoreQueryFilters().AsNoTracking().Where(s => s.ModelId == modelId).OrderBy(s => s.Position).ThenBy(s => s.Id)
            .Select(s => new TabRow(s.Id, s.Name, s.UpdateState != SoftEntity.Deleted, s.CreateDate, s.UpdateDate)).ToListAsync(ct);
        var places = Match(snapshot, rows, date);
        var index = new Dictionary<long, int>(places.IndexOf);

        // a link to a tab that is not in the snapshot by its id (it was led to a deleted row by an old restore): the tab with the name of that row
        foreach (var lost in snapshot.SelectMany(s => StudioLinks.Of(s.Content)).Where(id => !index.ContainsKey(id)).Distinct().ToList())
        {
            if (rows.Find(r => r.Id == lost) is { } row && Only(snapshot, row.Name) is { } place)
            {
                index[lost] = place;
            }
        }

        return new Places(places.Rows, index);
    }

    private sealed record TabRow(long Id, string Name, bool Alive, DateTime Created, DateTime Changed);

    private static Places Match(IReadOnlyList<SnapshotStudio> snapshot, List<TabRow> rows, DateTime date)
    {
        var index = new Dictionary<long, int>();
        var places = new long?[snapshot.Count];
        if (snapshot.All(s => s.Id is not null))
        {
            for (var i = 0; i < snapshot.Count; i++)
            {
                var id = snapshot[i].Id!.Value;
                index[id] = i;
                places[i] = rows.Exists(r => r.Id == id) ? id : null;
            }

            return new Places(places, index);
        }

        // the rows these tabs were: made before the version, and not deleted before it
        var then = rows.Where(r => r.Created < date && (r.Alive || r.Changed >= date)).ToList();
        var was = new TabRow?[snapshot.Count];
        for (var i = 0; i < snapshot.Count; i++)
        {
            was[i] = then.Find(r => r.Name == snapshot[i].Name);
            if (was[i] is { } found)
            {
                then.Remove(found);
            }
        }

        var open = Enumerable.Range(0, snapshot.Count).Where(i => was[i] is null).ToList();
        if (open.Count == then.Count)
        {
            for (var k = 0; k < open.Count; k++)
            {
                was[open[k]] = then[k];
            }
        }

        var free = rows.Where(r => r.Alive && !was.Contains(r)).ToList();
        for (var i = 0; i < snapshot.Count; i++)
        {
            if (was[i] is { } old)
            {
                index[old.Id] = i;
            }

            var place = was[i] is { Alive: true } same ? same : free.Find(r => r.Name == snapshot[i].Name) ?? was[i];
            if (place is not null)
            {
                free.Remove(place);
                index[place.Id] = i;
                places[i] = place.Id;
            }
        }

        return new Places(places, index);
    }

    /// <summary>The place of the only tab with this name (null: none, or several).</summary>
    private static int? Only(IReadOnlyList<SnapshotStudio> snapshot, string name)
    {
        var places = Enumerable.Range(0, snapshot.Count).Where(i => snapshot[i].Name == name).Take(2).ToList();
        return places.Count == 1 ? places[0] : null;
    }

    /// <summary>The tabs kept in a version, their contents exactly as they were kept (an empty list for anything that is no version at all).</summary>
    public static IReadOnlyList<SnapshotStudio> ReadSnapshot(string json)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            if (document.RootElement.ValueKind != JsonValueKind.Array)
            {
                return [];
            }

            var list = new List<SnapshotStudio>();
            foreach (var item in document.RootElement.EnumerateArray().Where(i => i.ValueKind == JsonValueKind.Object))
            {
                long? id = item.TryGetProperty("id", out var i) && i.ValueKind == JsonValueKind.Number && i.TryGetInt64(out var number) ? number : null;
                var name = item.TryGetProperty("name", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString()! : StudioService.DefaultName(list.Count + 1);
                var content = item.TryGetProperty("content", out var c) ? c.GetRawText() : "{}";

                // the size is not checked: it was fine when it was saved, and the database writes the same JSON a little longer
                list.Add(new SnapshotStudio(id, name, content, StudioContent.ValidateShape(content)));
            }

            return list;
        }
        catch (JsonException)
        {
            return [];
        }
    }

    /// <summary>A version of these tabs. The contents are put in as they are: nothing is parsed and written again.</summary>
    private static ModelVersion Snapshot(long modelId, string name, string? description, IReadOnlyList<PartStudio> studios, long userId)
    {
        var json = new StringBuilder("[");
        foreach (var s in studios)
        {
            json.Append(json.Length > 1 ? "," : string.Empty).Append("{\"id\":").Append(s.Id).Append(",\"name\":").Append(JsonSerializer.Serialize(s.Name)).Append(",\"content\":").Append(s.Content).Append('}');
        }

        return new ModelVersion
        {
            ModelId = modelId,
            Name = name,
            Description = description,
            Content = json.Append(']').ToString(),
            StudioCount = studios.Count,
            FeatureCount = studios.Sum(s => StudioContent.CountFeatures(s.Content)),
            CreateUserId = userId,
        };
    }

    private static async Task<Dictionary<long, string>> NamesAsync(AppDbContext db, IEnumerable<long?> ids, CancellationToken ct)
    {
        var wanted = ids.OfType<long>().Distinct().ToList();
        return wanted.Count == 0
            ? []
            : await db.Users.IgnoreQueryFilters().AsNoTracking().Where(u => wanted.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, ct);
    }

    private static string? Check(string name, string? description)
    {
        if (string.IsNullOrWhiteSpace(name))
        {
            return Text.T("Common.NameRequired");
        }

        if (name.Trim().Length > NameMax)
        {
            return Text.T("Models.NameTooLong", NameMax);
        }

        return description is { Length: > DescriptionMax } ? Text.T("Models.DescriptionTooLong", DescriptionMax) : null;
    }
}
