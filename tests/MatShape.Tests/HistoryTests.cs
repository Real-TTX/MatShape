using MatShape.Data;
using MatShape.Localization;
using MatShape.Services.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace MatShape.Tests;

/// <summary>
/// The continuous history: a step for every saved change (the saves of one person within a few minutes are one), bringing a state back as a new revision, who sees it, and how it is thinned
/// out. The first tests need no database.
/// </summary>
public sealed class HistoryTests
{
    /// <summary>A Part Studio with a variable w.</summary>
    private static string Width(string value, string more = "")
        => $$$"""{"format":2,"features":[{"id":"v","type":"variable","name":"Width","params":{"name":"w","value":"{{{value}}}"}}{{{more}}}],"parts":{},"rollback":null}""";

    [Fact]
    public void Old_steps_are_thinned_out_to_one_a_day_and_then_one_a_month()
    {
        var now = new DateTime(2026, 12, 22, 12, 0, 0, DateTimeKind.Utc);
        DateTime At(int year, int month, int day, int hour) => new(year, month, day, hour, 0, 0, DateTimeKind.Utc);
        var gone = HistoryService.Superfluous(
        [
            (1, At(2025, 3, 1, 8)), (2, At(2025, 3, 9, 8)), (3, At(2025, 4, 2, 8)),        // more than a year old: the last of the month stays
            (4, At(2026, 10, 5, 8)), (5, At(2026, 10, 5, 17)), (6, At(2026, 10, 6, 9)),    // more than 30 days: the last of the day
            (7, At(2026, 12, 20, 8)), (8, At(2026, 12, 20, 9)),                             // new: every one
        ], now);
        Assert.Equal([1, 4], gone.Order());

        // the only (newest) step stays however old it is
        Assert.Empty(HistoryService.Superfluous([(1, At(2020, 1, 1, 1))], now));
    }

    [Fact]
    public void A_tab_with_huge_contents_loses_its_oldest_steps_but_never_the_newest()
    {
        var steps = Enumerable.Range(1, 30).Select(i => (Id: (long)(31 - i), Size: 10L)).ToList();
        Assert.Null(HistoryService.OverBudget(steps, 300));
        Assert.Equal(10, HistoryService.OverBudget(steps, 200)); // 20 steps of 10 fit, the 21st (id 10) and all older ones go
        Assert.Equal(20, HistoryService.OverBudget(steps, 1));   // ten stay in any case
    }

    [Fact]
    public void A_content_comes_back_exactly()
    {
        var content = Width("10 mm äöü ∅");
        Assert.Equal(content, HistoryService.Unpack(HistoryService.Pack(content)));
    }

    [DbFact]
    public async Task Every_saved_change_is_a_step_and_the_saves_of_one_person_are_joined()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, bob, model, studio) = await ModelAsync(t);
        var actor = Actor.Of(ada.Id);

        // a model that was only created has nothing to bring back
        Assert.Equal(0, (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(), 1, 10))!.Total);

        var revision = await SaveAsync(t, ada, studio.Id, studio.Revision, Width("10"));
        revision = await SaveAsync(t, ada, studio.Id, revision, Width("20"));
        var page = (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(), 1, 10))!;
        Assert.Equal(2, page.Total); // the state before the first change, and one step for both saves
        Assert.Equal((StudioChangeKind.Edit, revision, true), (page.Rows[0].Kind, page.Rows[0].Revision, page.Rows[0].Current));
        Assert.Equal((StudioChangeKind.Start, studio.Revision, false), (page.Rows[1].Kind, page.Rows[1].Revision, page.Rows[1].Current));
        var added = Assert.Single(page.Rows[0].Summary.Items);
        Assert.Equal((DiffKind.Added, "feature", "variable", "Width"), (added.Kind, added.What, added.Type, added.Name));
        Assert.Equal("Ada", page.Rows[0].By);

        // somebody else begins a step of their own, and so does the same person after a while
        revision = await SaveAsync(t, bob, studio.Id, revision, Width("30"));
        revision = await SaveAsync(t, ada, studio.Id, revision, Width("40"));
        await t.Db.StudioChanges.ExecuteUpdateAsync(s => s.SetProperty(c => c.StartDate, c => c.StartDate.AddMinutes(-6)));
        revision = await SaveAsync(t, ada, studio.Id, revision, Width("50"));
        page = (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(), 1, 10))!;
        Assert.Equal(5, page.Total);
        Assert.Equal(["Ada", "Ada", "Bob", "Ada"], page.Rows.Take(4).Select(r => r.By!));
        var changed = Assert.Single(page.Rows[2].Summary.Items);
        Assert.Equal(new DiffValue("value", "20", "30"), Assert.Single(changed.Values));

        // paging, and one tab only
        var second = (await StudioService.AddAsync(t.Db, ada.Id, model.Id, "Lid")).Value!;
        await SaveAsync(t, ada, second.Id, second.Revision, Width("1"));
        Assert.Equal(7, (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(), 1, 3))!.Total);
        Assert.Single((await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(), 3, 3))!.Rows);
        Assert.Equal(2, (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(second.Id), 1, 10))!.Total);
        Assert.Equal(["Part Studio 1", "Lid"], (await HistoryService.StudiosAsync(t.Db, actor, model.Id)).Select(s => s.Name));
    }

    [DbFact]
    public async Task What_is_undone_at_once_leaves_no_step()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, _, model, studio) = await ModelAsync(t);
        var revision = await SaveAsync(t, ada, studio.Id, studio.Revision, Width("10"));
        await t.Db.StudioChanges.ExecuteUpdateAsync(s => s.SetProperty(c => c.StartDate, c => c.StartDate.AddMinutes(-6)));

        revision = await SaveAsync(t, ada, studio.Id, revision, Width("11"));
        revision = await SaveAsync(t, ada, studio.Id, revision, Width("10"));
        var page = (await HistoryService.ListAsync(t.Db, Actor.Of(ada.Id), model.Id, new HistoryQuery(), 1, 10))!;
        Assert.Equal(2, page.Total);

        // the same content again (another order of the keys, as the database gives it back) is no change either
        await SaveAsync(t, ada, studio.Id, revision, """{"rollback":null,"parts":{},"features":[{"type":"variable","id":"v","params":{"value":"10","name":"w"},"name":"Width"}],"format":2}""");
        Assert.Equal(2, (await HistoryService.ListAsync(t.Db, Actor.Of(ada.Id), model.Id, new HistoryQuery(), 1, 10))!.Total);
    }

    /// <summary>The newest step is the state of now, also after a change that was taken back at once: nothing is offered to be brought back that is there already.</summary>
    [DbFact]
    public async Task The_newest_step_is_the_state_of_now()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, _, model, studio) = await ModelAsync(t);
        var revision = await SaveAsync(t, ada, studio.Id, studio.Revision, Width("10"));
        await t.Db.StudioChanges.ExecuteUpdateAsync(s => s.SetProperty(c => c.StartDate, c => c.StartDate.AddMinutes(-6)));
        revision = await SaveAsync(t, ada, studio.Id, revision, Width("11"));
        await SaveAsync(t, ada, studio.Id, revision, Width("10"));
        Assert.Equal([true, false], (await HistoryService.ListAsync(t.Db, Actor.Of(ada.Id), model.Id, new HistoryQuery(), 1, 10))!.Rows.Select(r => r.Current));
    }

    /// <summary>What is brought back is exactly the state, also where the history sees no difference worth a word.</summary>
    [DbFact]
    public async Task A_state_comes_back_to_the_letter()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, _, model, _) = await ModelAsync(t);
        string Sheet(string more) => $$$"""{"features":[],"drawing":{"sheet":"A3"{{{more}}}}}""";
        var tab = (await StudioService.AddAsync(t.Db, ada.Id, model.Id, "Sheet", Sheet(""))).Value!;
        var revision = await SaveAsync(t, ada, tab.Id, tab.Revision, Sheet(""","configuration":null"""));
        var rows = (await HistoryService.ListAsync(t.Db, Actor.Of(ada.Id), model.Id, new HistoryQuery(tab.Id), 1, 10))!.Rows;
        Assert.Equal([StudioChangeKind.Edit, StudioChangeKind.Start], rows.Select(r => r.Kind));
        Assert.DoesNotContain("configuration", (await HistoryService.RestoreAsync(t.Db, ada.Id, model.Id, rows[1].Id)).Value!.Content);

        // only the form of the JSON differs: no step for it, but the state is the one that was asked for
        revision += 1;
        revision = await SaveAsync(t, ada, tab.Id, revision, Sheet(""","format":2"""));
        Assert.True((await HistoryService.RestoreAsync(t.Db, ada.Id, model.Id, rows[1].Id)).Ok);
        Assert.DoesNotContain("format", (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id))!.Studios.Single(s => s.Id == tab.Id).Content);
    }

    [DbFact]
    public async Task A_state_comes_back_as_a_new_revision_also_of_a_deleted_tab()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, bob, model, studio) = await ModelAsync(t);
        var actor = Actor.Of(ada.Id);
        var revision = await SaveAsync(t, ada, studio.Id, studio.Revision, Width("10"));
        revision = await SaveAsync(t, bob, studio.Id, revision, Width("99"));
        var rows = (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(), 1, 10))!.Rows;

        var state = (await HistoryService.StateAsync(t.Db, actor, model.Id, rows[1].Id))!;
        Assert.Contains("\"10\"", state.Content);
        var restored = await HistoryService.RestoreAsync(t.Db, bob.Id, model.Id, rows[1].Id);
        Assert.True(restored.Ok);
        Assert.Equal(revision + 1, restored.Value!.Revision);
        Assert.Contains("\"10\"", (await StudioService.OpenAsync(t.Db, actor, model.Id))!.Studios[0].Content);

        // the state before is still a step, and the restore says where it came from
        rows = (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(), 1, 10))!.Rows;
        Assert.Equal((StudioChangeKind.Restore, true), (rows[0].Kind, rows[0].Current));
        Assert.Equal(state.Row.SavedDate, rows[0].Summary.State!.Value, TimeSpan.FromMilliseconds(1));
        Assert.Contains("\"99\"", (await HistoryService.StateAsync(t.Db, actor, model.Id, rows[1].Id))!.Content);

        // a save after it is a step of its own, although it is the same person a moment later
        await SaveAsync(t, bob, studio.Id, restored.Value.Revision, Width("12"));
        Assert.Equal(StudioChangeKind.Edit, (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(), 1, 10))!.Rows[0].Kind);

        // a tab that was deleted comes back
        var lid = (await StudioService.AddAsync(t.Db, ada.Id, model.Id, "Lid", Width("5"))).Value!;
        Assert.True((await StudioService.DeleteAsync(t.Db, ada.Id, lid.Id)).Ok);
        Assert.Single((await StudioService.OpenAsync(t.Db, actor, model.Id))!.Studios);
        var deleted = (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(lid.Id), 1, 10))!.Rows;
        Assert.Equal((StudioChangeKind.Delete, true, false), (deleted[0].Kind, deleted[0].StudioDeleted, deleted[0].Current));
        Assert.True((await HistoryService.RestoreAsync(t.Db, ada.Id, model.Id, deleted[0].Id)).Ok);
        var open = (await StudioService.OpenAsync(t.Db, actor, model.Id))!;
        Assert.Equal(lid.Id, open.Studios[1].Id);
        Assert.Contains("\"5\"", open.Studios[1].Content);
    }

    [DbFact]
    public async Task Viewers_look_editors_restore_and_the_link_shows_nothing()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, bob, model, studio) = await ModelAsync(t, ModelRole.Viewer);
        var eve = await t.AddUserAsync("Eve");
        await SaveAsync(t, ada, studio.Id, studio.Revision, Width("10"));
        await ModelService.SetLinkAsync(t.Db, ada.Id, model.Id, LinkMode.View, false);
        var change = (await HistoryService.ListAsync(t.Db, Actor.Of(bob.Id), model.Id, new HistoryQuery(), 1, 10))!.Rows[0];
        Assert.True((await HistoryService.RestoreAsync(t.Db, bob.Id, model.Id, change.Id)).NotAllowed);

        // with the link the model opens, its history and its versions do not – not even for somebody with an account
        var version = (await VersionService.CreateAsync(t.Db, ada.Id, model.Id, "V1", null)).Value!;
        foreach (var outside in new[] { Actor.Guest(model.ShareToken), Actor.Of(eve.Id).WithLink(model.ShareToken) })
        {
            Assert.NotNull(await StudioService.OpenAsync(t.Db, outside, model.Id));
            Assert.Null(await HistoryService.ListAsync(t.Db, outside, model.Id, new HistoryQuery(), 1, 10));
            Assert.Empty(await HistoryService.StudiosAsync(t.Db, outside, model.Id));
            Assert.Null(await HistoryService.StateAsync(t.Db, outside, model.Id, change.Id));
            Assert.Null(await StudioService.OpenAsync(t.Db, outside, model.Id, -change.Id));
            Assert.Null(await StudioService.OpenAsync(t.Db, outside, model.Id, version.Id));
            Assert.Null(await VersionService.ListAsync(t.Db, outside, model.Id, new VersionQuery(null, "created", true), 1, 10));
            Assert.Null(await VersionService.CompareAsync(t.Db, outside, model.Id, version.Id, null));
            Assert.Null((await StudioService.RevisionAsync(t.Db, outside, studio.Id))!.Value.By);
        }

        // a step of another model is not found under this one
        var other = (await ModelService.CreateAsync(t.Db, ada.Id, "Other", null, null)).Value!;
        Assert.Null(await HistoryService.StateAsync(t.Db, Actor.Of(ada.Id), other.Id, change.Id));
        Assert.True((await HistoryService.RestoreAsync(t.Db, ada.Id, other.Id, change.Id)).NotAllowed);
    }

    [DbFact]
    public async Task The_whole_model_can_be_looked_at_as_it_was()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, bob, model, studio) = await ModelAsync(t);
        var actor = Actor.Of(ada.Id);
        var revision = await SaveAsync(t, ada, studio.Id, studio.Revision, Width("10"));
        var drawing = (await StudioService.AddAsync(t.Db, ada.Id, model.Id, "Sheet", $$$"""{"features":[],"drawing":{"source":{{{studio.Id}}}}}""")).Value!;
        await SaveAsync(t, bob, studio.Id, revision, Width("20"));
        await StudioService.AddAsync(t.Db, ada.Id, model.Id, "Later");

        var steps = (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(studio.Id), 1, 10))!.Rows;
        var view = (await StudioService.OpenAsync(t.Db, actor, model.Id, -steps[0].Id))!;
        Assert.False(view.CanEdit);
        Assert.Equal(["Part Studio 1", "Sheet"], view.Studios.Select(s => s.Name));
        Assert.Contains("\"20\"", view.Studios[0].Content);

        // the tabs have ids that are no tabs of today, and the drawing shows the Part Studio of the view
        Assert.Equal([-studio.Id, -drawing.Id], view.Studios.Select(s => s.Id));
        Assert.Equal([-studio.Id], StudioLinks.Of(view.Studios[1].Content));
        Assert.Equal(SaveStatus.Denied, (await StudioService.SaveAsync(t.Db, ada.Id, view.Studios[0].Id, view.Studios[0].Revision, Width("1"))).Status);

        // somebody goes back and forth: the drawing was saved between two saves of the Part Studio that are one step – it is shown with that step, not with the state before it
        var open = (await StudioService.OpenAsync(t.Db, actor, model.Id))!.Studios;
        revision = await SaveAsync(t, ada, studio.Id, open[0].Revision, Width("30"));
        await SaveAsync(t, ada, drawing.Id, open[1].Revision, $$$"""{"features":[],"drawing":{"source":{{{studio.Id}}},"sheet":"A3"}}""");
        await SaveAsync(t, ada, studio.Id, revision, Width("31"));
        var sheet = (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(drawing.Id), 1, 10))!.Rows[0];
        Assert.Contains("\"31\"", (await StudioService.OpenAsync(t.Db, actor, model.Id, -sheet.Id))!.Studios[0].Content);

        // an earlier step: the drawing did not exist yet
        Assert.Contains("\"10\"", Assert.Single((await StudioService.OpenAsync(t.Db, actor, model.Id, -steps[1].Id))!.Studios).Content);
    }

    /// <summary>A tab that was in the trash at that moment is not part of the model as it was, although it is back today.</summary>
    [DbFact]
    public async Task A_tab_that_was_deleted_then_is_not_shown_then()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, _, model, studio) = await ModelAsync(t);
        var actor = Actor.Of(ada.Id);
        var lid = (await StudioService.AddAsync(t.Db, ada.Id, model.Id, "Lid", Width("5"))).Value!;
        var revision = await SaveAsync(t, ada, studio.Id, studio.Revision, Width("10"));
        await t.Db.StudioChanges.ExecuteUpdateAsync(s => s.SetProperty(c => c.StartDate, c => c.StartDate.AddMinutes(-6)));
        Assert.True((await StudioService.DeleteAsync(t.Db, ada.Id, lid.Id)).Ok);
        await SaveAsync(t, ada, studio.Id, revision, Width("20"));
        var gone = (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(lid.Id), 1, 10))!.Rows[0];
        Assert.Equal(StudioChangeKind.Delete, gone.Kind);
        Assert.True((await HistoryService.RestoreAsync(t.Db, ada.Id, model.Id, gone.Id)).Ok);

        var steps = (await HistoryService.ListAsync(t.Db, actor, model.Id, new HistoryQuery(studio.Id), 1, 10))!.Rows;
        Assert.Equal(["Part Studio 1"], (await StudioService.OpenAsync(t.Db, actor, model.Id, -steps[0].Id))!.Studios.Select(s => s.Name));
        Assert.Equal(["Part Studio 1", "Lid"], (await StudioService.OpenAsync(t.Db, actor, model.Id))!.Studios.Select(s => s.Name));
    }

    [DbFact]
    public async Task The_housekeeping_joins_old_steps_and_tells_anew_what_they_did()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, bob, model, studio) = await ModelAsync(t);
        var revision = studio.Revision;
        foreach (var (person, value) in new[] { (ada, "10"), (bob, "20"), (ada, "30") })
        {
            revision = await SaveAsync(t, person, studio.Id, revision, Width(value));
        }

        // everything happened on one day two months ago, and there is one step of today
        var day = DateTime.UtcNow.Date.AddDays(-60).AddHours(9);
        foreach (var (id, i) in (await t.Db.StudioChanges.OrderBy(c => c.Id).Select(c => c.Id).ToListAsync()).Select((id, i) => (id, i)))
        {
            var at = i == 0 ? day.AddDays(-1) : day.AddHours(i);
            await t.Db.StudioChanges.Where(c => c.Id == id).ExecuteUpdateAsync(s => s.SetProperty(c => c.SavedDate, at).SetProperty(c => c.StartDate, at));
        }

        await SaveAsync(t, bob, studio.Id, revision, Width("40"));
        Assert.Equal(2, await HistoryService.ThinOutAsync(t.Db, DateTime.UtcNow));
        var rows = (await HistoryService.ListAsync(t.Db, Actor.Of(ada.Id), model.Id, new HistoryQuery(), 1, 10))!.Rows;
        Assert.Equal(3, rows.Count);
        var joined = Assert.Single(rows[1].Summary.Items);
        Assert.Equal(DiffKind.Added, joined.Kind); // from the empty start to 30: the variable was added
        Assert.Contains("\"30\"", (await HistoryService.StateAsync(t.Db, Actor.Of(ada.Id), model.Id, rows[1].Id))!.Content);
        Assert.Equal(0, await HistoryService.ThinOutAsync(t.Db, DateTime.UtcNow));
    }

    /// <summary>The migration to the history: the versions there are get their numbers, and what the log of the AI kept of the models goes.</summary>
    [DbFact]
    public async Task The_migration_counts_the_versions_and_clears_the_log()
    {
        await using var t = await TestDatabase.CreateAsync(migrate: false);
        var names = t.Db.Database.GetMigrations().ToList();
        var before = names[names.FindIndex(n => n.EndsWith("_History", StringComparison.Ordinal)) - 1];
        await t.Db.GetService<IMigrator>().MigrateAsync(before);
        var ada = await t.AddUserAsync("Ada");
        var model = new Model { OwnerId = ada.Id, Name = "Plate" };
        t.Db.Models.Add(model);
        t.Db.AiRuns.Add(new AiRun
        {
            Status = AiRunStatus.Done, StartDate = DateTime.UtcNow,
            Steps = [new AiRunStep { Number = 1, OccurredDate = DateTime.UtcNow, Text = "[User]\nModel: Plate\nThe Part Studio now (JSON):\n{\"features\":[{\"id\":\"secret\"}]}\n\nThe request: a hole" }],
        });
        await t.Db.SaveChangesAsync();
        foreach (var content in new[] { """[{"name":"A","content":{"features":[{"id":"a"},{"id":"b"}]}},{"name":"B","content":{"features":[{"id":"c"}]}}]""", """{"a":1}""", """[{"name":"A","content":{}}]""" })
        {
            await t.Db.Database.ExecuteSqlAsync($"""INSERT INTO "ModelVersion" ("ModelId", "Name", "Content", "CreateDate", "UpdateDate") VALUES ({model.Id}, 'V', {content}::jsonb, now(), now())""");
        }

        await t.Db.Database.MigrateAsync();

        Assert.Equal([(2, 3), (0, 0), (1, 0)], (await t.Db.ModelVersions.OrderBy(v => v.Id).Select(v => new { v.StudioCount, v.FeatureCount }).ToListAsync()).Select(v => (v.StudioCount, v.FeatureCount)));
        var text = await t.Db.AiRunSteps.Select(x => x.Text).SingleAsync();
        Assert.DoesNotContain("secret", text, StringComparison.Ordinal);
        Assert.Contains("The request: a hole", text, StringComparison.Ordinal);
        Assert.Empty(await t.Db.StudioChanges.ToListAsync());
    }

    [Fact]
    public void A_step_is_told_in_the_language_of_the_person()
    {
        var summary = StudioDiff.Summarize(StudioDiff.Compare(Width("10"), Width("25", """,{"id":"e","type":"extrude","params":{"end":"through"}}""")));
        var line = new Func<string>(() => DiffText.Line(ChangeSummary.Parse(summary.ToJson()), StudioChangeKind.Edit, d => d.ToString("O")));
        Assert.Equal("Width changed, e added", Languages.In("en", line));
        Assert.Equal("Width geändert, e hinzugefügt", Languages.In("de", line));
        Assert.Equal("Wert: 10 → 25", Languages.In("de", () => DiffText.Value(summary.Items[0].Values[0], "variable")));
        Assert.Equal("Ende: Blind → Durch alles", Languages.In("de", () => DiffText.Value(new DiffValue("end", "blind", "through"), "extrude")));
        Assert.Equal("Points: 1 entry → 3 entries", Languages.In("en", () => DiffText.Value(new DiffValue("points", "[1]", "[3]"), "curve")));
        Assert.Contains("V 1", Languages.In("en", () => DiffText.Line(new ChangeSummary([], Version: "V 1"), StudioChangeKind.Restore, d => string.Empty)));

        // an old row that cannot be read does not break the list
        Assert.Equal("Changed", Languages.In("en", () => DiffText.Line(ChangeSummary.Parse("[1,2]"), StudioChangeKind.Edit, d => string.Empty)));
    }

    private static async Task<(User Ada, User Bob, Model Model, StudioData Studio)> ModelAsync(TestDatabase t, ModelRole bobs = ModelRole.Editor)
    {
        var ada = await t.AddUserAsync("Ada");
        var bob = await t.AddUserAsync("Bob");
        var model = (await ModelService.CreateAsync(t.Db, ada.Id, "Plate", null, null)).Value!;
        await ModelService.AddMemberAsync(t.Db, ada.Id, model.Id, bob.Email, bobs);
        return (ada, bob, model, (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id))!.Studios[0]);
    }

    private static async Task<long> SaveAsync(TestDatabase t, User person, long studio, long revision, string content)
    {
        var saved = await StudioService.SaveAsync(t.Db, person.Id, studio, revision, content);
        Assert.Equal(SaveStatus.Saved, saved.Status);
        return saved.Revision;
    }
}
