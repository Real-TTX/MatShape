using MatShape.Data;
using MatShape.Localization;
using MatShape.Services.Models;
using Microsoft.EntityFrameworkCore;

namespace MatShape.Tests;

/// <summary>
/// The links between the tabs of a model (a drawing shows a Part Studio, an assembly holds instances of them) through everything that gives tabs other ids: a copy, a version that is
/// looked at, restored or compared – also versions from the time when they did not keep the ids of their tabs, and the damage the old restore left.
/// </summary>
public sealed class VersionTests
{
    private static string Width(string value) => $$$"""{"features":[{"id":"v","type":"variable","name":"Width","params":{"name":"w","value":"{{{value}}}"}}],"parts":{},"rollback":null}""";

    private static string Drawing(long source) => $$$"""{"features":[],"drawing":{"source":{{{source}}},"sheet":"A3"}}""";

    private static string Assembly(params long[] studios)
        => $$$"""{"features":[],"assembly":{"instances":[{{{string.Join(',', studios.Select((s, i) => $$"""{"id":"i{{i}}","studio":{{s}},"part":"e1"}"""))}}}],"mates":[]}}""";

    [Fact]
    public void Links_are_found_and_changed_wherever_they_stand()
    {
        Assert.Equal([5L], StudioLinks.Of(Drawing(5)));
        Assert.Equal([5L, 7L], StudioLinks.Of(Assembly(5, 7, 5)).Order());
        Assert.Equal([9L], StudioLinks.Of("""{"drawing":{"sheets":[{"views":[{"source":9}]}]}}"""));
        Assert.Empty(StudioLinks.Of("""{"features":[{"id":"a","type":"import","params":{"source":4}}]}"""));
        Assert.Empty(StudioLinks.Of("""{"features":[{"id":"a","type":"derived","params":{"source":null}},{"id":"derived","type":"import","params":{"source":4}}]}"""));

        // parts of another Part Studio
        const string derived = """{"features":[{"id":"a","type":"derived","params":{"source":4,"parts":["e"]}},{"id":"b","type":"extrude","params":{"source":4}}]}""";
        Assert.Equal([4L], StudioLinks.Of(derived));
        Assert.Equal("""{"features":[{"id":"a","type":"derived","params":{"source":40,"parts":["e"]}},{"id":"b","type":"extrude","params":{"source":4}}]}""", StudioLinks.Remap(derived, id => id * 10));

        // an unknown id stays as it is, and the rest of the JSON is not rewritten (the '+' of a mesh)
        var content = """{"note":"a+b<ä","drawing":{"source":5},"assembly":{"instances":[{"studio":6}]}}""";
        Assert.Equal("""{"note":"a+b<ä","drawing":{"source":50},"assembly":{"instances":[{"studio":6}]}}""", StudioLinks.Remap(content, id => id == 5 ? 50 : null));
        Assert.Same(content, StudioLinks.Remap(content, _ => null));
    }

    [DbFact]
    public async Task A_copy_of_a_model_shows_its_own_Part_Studios()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, model, plate, lid, drawing, assembly) = await ModelAsync(t);
        var copy = (await ModelService.DuplicateAsync(t.Db, ada.Id, model.Id, "copy")).Value!;
        t.Db.ChangeTracker.Clear();
        var tabs = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), copy.Id))!.Studios;
        Assert.Equal(["Plate", "Lid", "Sheet", "Machine"], tabs.Select(s => s.Name));
        Assert.Empty(tabs.Select(s => s.Id).Intersect([plate, lid, drawing, assembly]));
        Assert.Equal([tabs[0].Id], StudioLinks.Of(tabs[2].Content));
        Assert.Equal([tabs[0].Id, tabs[1].Id], StudioLinks.Of(tabs[3].Content).Order());

        // the model itself is untouched
        Assert.Equal([plate], StudioLinks.Of(await ContentAsync(t, drawing)));
    }

    [DbFact]
    public async Task A_restored_version_keeps_the_tabs_and_what_they_show()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, model, plate, lid, drawing, assembly) = await ModelAsync(t);
        var version = (await VersionService.CreateAsync(t.Db, ada.Id, model.Id, "V1", null)).Value!;
        Assert.Equal((4, 2), (version.StudioCount, version.FeatureCount));

        // since then: the plate changed, the lid was renamed and deleted, a tab came
        await SaveAsync(t, ada, plate, Width("99"));
        await StudioService.RenameAsync(t.Db, ada.Id, lid, "Cover");
        Assert.True((await StudioService.DeleteAsync(t.Db, ada.Id, lid)).Ok);
        var later = (await StudioService.AddAsync(t.Db, ada.Id, model.Id, "Later")).Value!;
        var revision = await RevisionAsync(t, plate);

        Assert.True((await VersionService.RestoreAsync(t.Db, ada.Id, version.Id, "Before")).Ok);
        t.Db.ChangeTracker.Clear();
        var open = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id))!.Studios;
        Assert.Equal([plate, lid, drawing, assembly], open.Select(s => s.Id));
        Assert.Equal(["Plate", "Lid", "Sheet", "Machine"], open.Select(s => s.Name));
        Assert.Contains("\"10\"", open[0].Content);
        Assert.Equal([plate], StudioLinks.Of(open[2].Content));
        Assert.Equal([plate, lid], StudioLinks.Of(open[3].Content).Order());

        // an editor that is still open on the plate notices: its revision is no longer the newest
        Assert.Equal(revision + 1, open[0].Revision);
        Assert.Equal(SaveStatus.Conflict, (await StudioService.SaveAsync(t.Db, ada.Id, plate, revision, Width("7"))).Status);

        // the state before is a version of its own, and going back to it brings everything back again
        var backup = await t.Db.ModelVersions.AsNoTracking().SingleAsync(v => v.Name == "Before");
        Assert.True((await VersionService.RestoreAsync(t.Db, ada.Id, backup.Id, "Before 2")).Ok);
        t.Db.ChangeTracker.Clear();
        open = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id))!.Studios;
        Assert.Equal([plate, drawing, assembly, later.Id], open.Select(s => s.Id));
        Assert.Contains("\"99\"", open[0].Content);

        // the history tells it
        var steps = (await HistoryService.ListAsync(t.Db, Actor.Of(ada.Id), model.Id, new HistoryQuery(plate), 1, 10))!.Rows;
        Assert.Equal((StudioChangeKind.Restore, "Before"), (steps[0].Kind, steps[0].Summary.Version));
    }

    /// <summary>What the editor notes for itself (here the size an instance was placed with) goes back too: next to a plate of 10 the note of a plate of 20 would be wrong.</summary>
    [DbFact]
    public async Task A_restored_version_is_the_state_to_the_letter()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, model, plate, _, _, assembly) = await ModelAsync(t);
        string Placed(string sig) => $$$"""{"features":[],"assembly":{"instances":[{"id":"i0","studio":{{{plate}}},"part":"e1","sig":"{{{sig}}}"}],"mates":[]}}""";
        await SaveAsync(t, ada, assembly, Placed("ten"));
        var version = (await VersionService.CreateAsync(t.Db, ada.Id, model.Id, "V1", null)).Value!;
        await SaveAsync(t, ada, plate, Width("20"));
        await SaveAsync(t, ada, assembly, Placed("twenty"));

        Assert.True((await VersionService.RestoreAsync(t.Db, ada.Id, version.Id, "Before")).Ok);
        t.Db.ChangeTracker.Clear();
        Assert.Contains("\"10\"", await ContentAsync(t, plate));
        Assert.Contains("\"ten\"", await ContentAsync(t, assembly));
    }

    [DbFact]
    public async Task A_version_is_looked_at_with_its_own_tabs()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, model, plate, lid, drawing, assembly) = await ModelAsync(t);
        var version = (await VersionService.CreateAsync(t.Db, ada.Id, model.Id, "V1", null)).Value!;
        await SaveAsync(t, ada, plate, Width("99"));

        var view = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id, version.Id))!;
        Assert.Equal([-plate, -lid, -drawing, -assembly], view.Studios.Select(s => s.Id));
        Assert.Contains("\"10\"", view.Studios[0].Content);
        Assert.Equal([-plate], StudioLinks.Of(view.Studios[2].Content));
        Assert.Equal([-lid, -plate], StudioLinks.Of(view.Studios[3].Content).Order());
        Assert.Equal("V1", view.VersionName);
        Assert.Null(await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id, 4711));
    }

    [DbFact]
    public async Task Versions_from_before_the_ids_were_kept_find_their_tabs()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, model, plate, lid, drawing, assembly) = await ModelAsync(t);
        var version = await OldVersionAsync(t, model.Id, ("Plate", Width("10")), ("Lid", Width("20")), ("Sheet", Drawing(plate)), ("Machine", Assembly(plate, lid)));

        // since then: one tab has another name, one is gone, and the plate changed
        await SaveAsync(t, ada, plate, Width("99"));
        await StudioService.RenameAsync(t.Db, ada.Id, plate, "Base plate");
        Assert.True((await StudioService.DeleteAsync(t.Db, ada.Id, lid)).Ok);

        var view = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id, version))!;
        Assert.Equal([view.Studios[0].Id], StudioLinks.Of(view.Studios[2].Content));
        Assert.Equal(new[] { view.Studios[0].Id, view.Studios[1].Id }.Order(), StudioLinks.Of(view.Studios[3].Content).Order());
        Assert.All(view.Studios, s => Assert.True(s.Id < 0));

        Assert.True((await VersionService.RestoreAsync(t.Db, ada.Id, version, "Before")).Ok);
        t.Db.ChangeTracker.Clear();
        var open = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id))!.Studios;
        Assert.Equal(["Plate", "Lid", "Sheet", "Machine"], open.Select(s => s.Name));
        Assert.Equal([plate, lid, drawing, assembly], open.Select(s => s.Id));
        Assert.Equal([plate], StudioLinks.Of(open[2].Content));
        Assert.Equal([plate, lid], StudioLinks.Of(open[3].Content).Order());
    }

    [DbFact]
    public async Task What_the_old_restore_broke_is_led_to_the_tab_of_the_same_name()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, model, plate, _, drawing, _) = await ModelAsync(t);
        var old = await OldVersionAsync(t, model.Id, ("Plate", Width("10")), ("Sheet", Drawing(plate)));

        // the old restore: every tab deleted and made again, the drawing still names the deleted Part Studio
        await t.Db.PartStudios.Where(s => s.ModelId == model.Id).ExecuteUpdateAsync(s => s.SetProperty(x => x.UpdateState, SoftEntity.Deleted).SetProperty(x => x.UpdateDate, DateTime.UtcNow));
        var plate2 = await RowAsync(t, model.Id, "Plate", 0, Width("10"));
        var drawing2 = await RowAsync(t, model.Id, "Sheet", 1, Drawing(plate));

        var open = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id))!.Studios;
        Assert.Equal([plate2], StudioLinks.Of(open[1].Content));

        // a version made now says it right, and so does a copy
        var version = (await VersionService.CreateAsync(t.Db, ada.Id, model.Id, "V1", null)).Value!;
        var view = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id, version.Id))!.Studios;
        Assert.Equal([view[0].Id], StudioLinks.Of(view[1].Content));
        var copy = (await ModelService.DuplicateAsync(t.Db, ada.Id, model.Id, "copy")).Value!;
        var copied = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), copy.Id))!.Studios;
        Assert.Equal([copied[0].Id], StudioLinks.Of(copied[1].Content));

        // the version from before goes into the tabs there are now, not into the deleted ones
        Assert.True((await VersionService.RestoreAsync(t.Db, ada.Id, old, "Before")).Ok);
        t.Db.ChangeTracker.Clear();
        open = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id))!.Studios;
        Assert.Equal([plate2, drawing2], open.Select(s => s.Id));
        Assert.Equal([plate2], StudioLinks.Of(open[1].Content));
        Assert.NotEqual(drawing, drawing2);
    }

    [DbFact]
    public async Task A_tab_whose_row_is_gone_for_good_comes_back_as_a_new_one()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, model, plate, lid, drawing, assembly) = await ModelAsync(t);
        var version = (await VersionService.CreateAsync(t.Db, ada.Id, model.Id, "V1", null)).Value!;
        await t.Db.PartStudios.Where(s => s.Id == lid).ExecuteDeleteAsync();

        Assert.True((await VersionService.RestoreAsync(t.Db, ada.Id, version.Id, "Before")).Ok);
        t.Db.ChangeTracker.Clear();
        var open = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id))!.Studios;
        Assert.Equal([plate, drawing, assembly], [open[0].Id, open[2].Id, open[3].Id]);
        Assert.NotEqual(lid, open[1].Id);
        Assert.Contains("\"20\"", open[1].Content);
        Assert.Equal([plate, open[1].Id], StudioLinks.Of(open[3].Content).Order());
    }

    [DbFact]
    public async Task A_tab_that_cannot_be_read_is_never_replaced_by_an_empty_one()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, model, plate, _, _, _) = await ModelAsync(t);
        var version = await OldVersionAsync(t, model.Id, ("Plate", Width("10")), ("From the future", """{"features":[{"id":"x","type":"hologram"}]}"""));

        var view = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id, version))!;
        Assert.Null(view.Studios[0].Problem);
        Assert.NotNull(view.Studios[1].Problem);
        Assert.Contains("hologram", view.Studios[1].Content);

        var restored = await VersionService.RestoreAsync(t.Db, ada.Id, version, "Before");
        Assert.False(restored.Ok);
        Assert.Contains("From the future", restored.Error);
        Assert.Contains("\"10\"", await ContentAsync(t, plate));
        Assert.Equal(4, (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id))!.Studios.Count);
        Assert.False(await t.Db.ModelVersions.AnyAsync(v => v.Name == "Before"));
    }

    [DbFact]
    public async Task Two_versions_are_compared_tab_by_tab()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, model, plate, lid, _, _) = await ModelAsync(t);
        var actor = Actor.Of(ada.Id);
        var old = await OldVersionAsync(t, model.Id, ("Plate", Width("10")), ("Lid", Width("20")), ("Sheet", Drawing(plate)), ("Machine", Assembly(plate, lid)));
        var first = (await VersionService.CreateAsync(t.Db, ada.Id, model.Id, "V1", null)).Value!;

        // a version without ids says the same as the one with ids
        var same = (await VersionService.CompareAsync(t.Db, actor, model.Id, old, first.Id))!;
        Assert.True(same.Same);
        Assert.Equal(["studio", "studio", "drawing", "assembly"], same.Tabs.Select(x => x.Type));

        await SaveAsync(t, ada, plate, """{"format":2,"features":[{"id":"v","type":"variable","name":"Width","params":{"name":"w","value":"25"}},{"id":"s","type":"sketch","name":"Outline","params":{}}],"parts":{},"rollback":null}""");
        await StudioService.RenameAsync(t.Db, ada.Id, plate, "Base");
        Assert.True((await StudioService.DeleteAsync(t.Db, ada.Id, lid)).Ok);
        await StudioService.AddAsync(t.Db, ada.Id, model.Id, "New");

        var diff = (await VersionService.CompareAsync(t.Db, actor, model.Id, first.Id, null))!;
        Assert.False(diff.Same);
        Assert.Equal(("V1", null), (diff.FromName, diff.ToName));
        var tab = diff.Tabs.Single(x => x.Name == "Base");
        Assert.Equal((DiffKind.Changed, "Plate"), (tab.Kind, tab.OldName));
        Assert.Equal([new DiffValue("value", "10", "25")], tab.Items[0].Values);
        Assert.Equal((DiffKind.Added, "Outline", "sketch"), (tab.Items[1].Kind, tab.Items[1].Name, tab.Items[1].Type));
        Assert.Equal(DiffKind.Added, diff.Tabs.Single(x => x.Name == "New").Kind);
        Assert.Equal(DiffKind.Removed, diff.Tabs.Single(x => x.Name == "Lid").Kind);
        Assert.Null(diff.Tabs.Single(x => x.Name == "Sheet").Kind);

        // the other way round, and nothing for a version that is not there or of another model
        var second = (await VersionService.CreateAsync(t.Db, ada.Id, model.Id, "V2", null)).Value!;
        Assert.Equal(DiffKind.Removed, (await VersionService.CompareAsync(t.Db, actor, model.Id, second.Id, first.Id))!.Tabs.Single(x => x.Name == "New").Kind);
        Assert.Null(await VersionService.CompareAsync(t.Db, actor, model.Id, 4711, null));
        var other = (await ModelService.CreateAsync(t.Db, ada.Id, "Other", null, null)).Value!;
        Assert.Null(await VersionService.CompareAsync(t.Db, actor, other.Id, first.Id, null));
    }

    [Fact]
    public void Contents_are_compared_by_what_they_say()
    {
        const string before = """
            {"features":[{"id":"a","type":"extrude","name":"Extrude 1","params":{"depth":"10","flip":false}},{"id":"b","type":"fillet","name":"Fillet 1","params":{"radius":"2"}},
            {"id":"c","type":"shell","name":"Shell 1"}],"parts":{"a":{"name":"Plate"}},"rollback":null}
            """;
        const string after = """
            {"features":[{"id":"b","type":"fillet","name":"Rounding","suppressed":true,"params":{"radius":"2"}},{"id":"a","type":"extrude","name":"Extrude 1","params":{"depth":"12","second":false}},
            {"id":"d","type":"hole","name":"Hole 1"}],"parts":{"a":{"name":"Plate","color":"#ff0000"}},"rollback":2}
            """;
        var items = StudioDiff.Compare(before, after);
        Assert.Equal(
            [
                (DiffKind.Changed, "feature", "Rounding"), (DiffKind.Changed, "feature", "Extrude 1"), (DiffKind.Added, "feature", "Hole 1"), (DiffKind.Removed, "feature", "Shell 1"),
                (DiffKind.Changed, "order", null), (DiffKind.Changed, "part", "Plate"), (DiffKind.Changed, "rollback", null),
            ],
            items.Select(i => (i.Kind, i.What, i.Name)));
        Assert.Equal([new DiffValue("name", "Fillet 1", "Rounding"), new DiffValue("suppressed", null, "true")], items[0].Values);
        Assert.Equal([new DiffValue("depth", "10", "12")], items[1].Values); // a switch that is off is as good as none
        Assert.Empty(StudioDiff.Compare(after, after));
        Assert.Empty(StudioDiff.Compare("""{"features":[],"parts":{}}""", """{"parts":{},"features":[],"rollback":null}"""));

        // entries with the same id are still two, however many there are, and none is taken for another one
        static string Instances(IEnumerable<string> ids) => "{\"features\":[],\"assembly\":{\"instances\":[" + string.Join(",", ids.Select(i => $"{{\"id\":\"{i}\"}}")) + "],\"mates\":[]}}";
        Assert.Equal(3, StudioDiff.Compare("{}", Instances(["a", "a", "a'2"])).Count(i => i.Kind == DiffKind.Added));
        var clock = System.Diagnostics.Stopwatch.StartNew();
        Assert.Equal(20_000, StudioDiff.Compare("{}", Instances(Enumerable.Repeat("a", 20_000))).Count(i => i.Kind == DiffKind.Added));
        var wide = "{\"features\":[],\"assembly\":{" + string.Join(",", Enumerable.Range(0, 20_000).Select(i => $"\"k{i}\":{i}")) + "}}";
        StudioDiff.Compare(wide, wide.Replace("\"k7\":7", "\"k7\":8"));
        Assert.True(clock.Elapsed < TimeSpan.FromSeconds(5), $"{clock.Elapsed}");

        // another sketch: told by the names of the sketches, each as it was called then
        var sketch = StudioDiff.Compare(
            """{"features":[{"id":"s1","type":"sketch","name":"Outline"},{"id":"e","type":"extrude","params":{"sketch":"s1"}}]}""",
            """{"features":[{"id":"s1","type":"sketch","name":"Outline"},{"id":"s2","type":"sketch","name":"Slot"},{"id":"e","type":"extrude","params":{"sketch":"s2"}}]}""");
        Assert.Equal([new DiffValue("sketch", "Outline", "Slot")], sketch.Single(i => i.Kind == DiffKind.Changed).Values);
        Assert.Equal("Shown Part Studio", Languages.In("en", () => DiffText.Value(Assert.Single(StudioDiff.Compare(Drawing(5), Drawing(6)))!.Values[0], "drawing")));

        var assembly = StudioDiff.Compare(Assembly(5), Assembly(5, 6));
        Assert.Equal((DiffKind.Added, "instance"), (Assert.Single(assembly).Kind, assembly[0].What));
        var many = StudioDiff.Summarize(StudioDiff.Compare(null, $$"""{"features":[{{string.Join(',', Enumerable.Range(0, 40).Select(i => $$"""{"id":"f{{i}}","type":"variable"}"""))}}]}"""));
        Assert.Equal((12, 28), (many.Items.Count, many.More));
    }

    /// <summary>What the editor writes down for itself (the number of a part without a name, how a part is found again, the form of the JSON) is no change a person made.</summary>
    [Fact]
    public void What_the_editor_notes_for_itself_is_no_change()
    {
        const string before = """{"features":[{"id":"e","type":"extrude","name":"Extrude 1","params":{"depth":"10"}}],"parts":{}}""";
        const string after = """{"features":[{"id":"e","type":"extrude","name":"Extrude 1","suppressed":false,"params":{"depth":"10","second":false}}],"parts":{"e":{"n":1}}}""";
        Assert.Empty(StudioDiff.Compare(before, after));

        const string old = """{"features":[],"assembly":{"instances":[{"id":"i","studio":5,"part":"e","name":"Plate <1>"}],"mates":[]}}""";
        const string now = """{"features":[],"assembly":{"format":2,"instances":[{"id":"i","studio":5,"part":"e","name":"Plate <1>","sig":["e:top"],"of":"Plate"}],"mates":[],"relations":[],"explode":{"steps":[]}}}""";
        Assert.Empty(StudioDiff.Compare(old, now));
    }

    [Fact]
    public void Nothing_that_changed_is_left_out()
    {
        // the order of the named views, which the menu of a view changes
        const string views = """{"features":[],"views":[{"id":"a","name":"A"},{"id":"b","name":"B"}]}""";
        const string turned = """{"features":[],"views":[{"id":"b","name":"B"},{"id":"a","name":"A"}]}""";
        Assert.Equal("Order of the views changed", Languages.In("en", () => DiffText.Short(Assert.Single(StudioDiff.Compare(views, turned)))));

        // a drawing or an instance without a configuration shows the one the Part Studio shows; null is Default for good
        var drawing = Assert.Single(StudioDiff.Compare("""{"features":[],"drawing":{"source":5}}""", """{"features":[],"drawing":{"source":5,"configuration":null}}"""));
        Assert.Equal(("drawing", "configuration"), (drawing.What, Assert.Single(drawing.Values).Key));
        var instance = Assert.Single(StudioDiff.Compare(
            """{"features":[],"assembly":{"instances":[{"id":"i","name":"Plate <1>","studio":5}]}}""", """{"features":[],"assembly":{"instances":[{"id":"i","name":"Plate <1>","studio":5,"configuration":null}]}}"""));
        Assert.Equal(("instance", "configuration"), (instance.What, Assert.Single(instance.Values).Key));

        // switches that are on when nothing is said about them
        var figure = Assert.Single(StudioDiff.Compare("""{"features":[{"id":"f","type":"figure","params":{}}]}""", """{"features":[{"id":"f","type":"figure","params":{"flat":false}}]}"""));
        Assert.Equal(new DiffValue("flat", null, "false"), Assert.Single(figure.Values));
        Assert.Equal("Hidden edges (dashed): no", Languages.In("en", () => DiffText.Value(Assert.Single(StudioDiff.Compare("""{"features":[],"drawing":{}}""", """{"features":[],"drawing":{"hidden":false}}""")).Values[0], "drawing")));
    }

    /// <summary>A part without a name has a number, a mate its kind and a configuration its name: the ids of the JSON say nothing to a person.</summary>
    [Fact]
    public void Things_are_called_what_the_editor_calls_them()
    {
        static string Told(string before, string after)
        {
            var items = StudioDiff.Compare(before, after);
            return Languages.In("de", () => string.Join(" | ", items.Select(i => $"{DiffText.Short(i)} [{string.Join("; ", i.Values.Select(v => DiffText.Value(v, DiffText.Scope(i))))}]")));
        }

        const string one = """{"features":[{"id":"e1","type":"extrude","name":"Extrude 1"}],""";
        Assert.Equal("Teil 3 geändert [Farbe: #ff0000]", Told(one + "\"parts\":{\"e1\":{\"n\":3}}}", one + "\"parts\":{\"e1\":{\"n\":3,\"color\":\"#ff0000\"}}}"));
        Assert.Equal("Extrude 1 geändert [Material: Stahl]", Told(one + "\"parts\":{}}", one + "\"parts\":{\"e1.1\":{\"material\":\"steel\"}}}"));

        const string mates = """{"features":[],"assembly":{"mates":[MATE]}}""";
        Assert.Equal("Drehgelenk hinzugefügt []", Told(mates.Replace("MATE", ""), mates.Replace("MATE", """{"id":"m1k71553c3","type":"revolute"}""")));
        Assert.Equal("Schieber geändert [Art: Drehgelenk → Schieber]", Told(mates.Replace("MATE", """{"id":"m1","type":"revolute"}"""), mates.Replace("MATE", """{"id":"m1","type":"slider"}""")));

        const string sizes = "{\"features\":[],\"configurations\":[{\"id\":\"c1\",\"name\":\"Lang\"},{\"id\":\"c2\",\"name\":\"Kurz\"}]";
        Assert.Equal("Andere Konfiguration gewählt [Konfiguration: Lang → Kurz]", Told(sizes + ",\"configuration\":\"c1\"}", sizes + ",\"configuration\":\"c2\"}"));
        Assert.Equal("Andere Konfiguration gewählt [Konfiguration: Standard → Kurz]", Told(sizes + "}", sizes + ",\"configuration\":\"c2\"}"));

        const string sheet = """{"features":[],"drawing":{"sheet":"A3","orient":"landscape","angle":1,"base":"front","format":2}}""";
        Assert.Equal("Zeichnung geändert [Lage: Quer → Hoch; Projektion: Methode 1 → Methode 3; Die Vorderansicht zeigt: vorne → links]",
            Told(sheet, """{"features":[],"drawing":{"sheet":"A3","orient":"portrait","angle":3,"base":"left","format":2}}"""));
        Assert.Equal("Einstellungen geändert [Muster: 1 Eintrag]", Told("""{"features":[],"assembly":{}}""", """{"features":[],"assembly":{"patterns":[{"id":"p"}]}}"""));
    }

    // ---- helpers ----------------------------------------------------------------------------------------------------------------

    /// <summary>A model with two Part Studios, a drawing of the first and an assembly of both.</summary>
    private static async Task<(User Ada, Model Model, long Plate, long Lid, long Drawing, long Assembly)> ModelAsync(TestDatabase t)
    {
        var ada = await t.AddUserAsync("Ada");
        var model = (await ModelService.CreateAsync(t.Db, ada.Id, "Machine", null, null)).Value!;
        var plate = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id))!.Studios[0];
        await StudioService.RenameAsync(t.Db, ada.Id, plate.Id, "Plate");
        await SaveAsync(t, ada, plate.Id, Width("10"));
        var lid = (await StudioService.AddAsync(t.Db, ada.Id, model.Id, "Lid", Width("20"))).Value!;
        var drawing = (await StudioService.AddAsync(t.Db, ada.Id, model.Id, "Sheet", Drawing(plate.Id))).Value!;
        var assembly = (await StudioService.AddAsync(t.Db, ada.Id, model.Id, "Machine", Assembly(plate.Id, lid.Id))).Value!;
        return (ada, model, plate.Id, lid.Id, drawing.Id, assembly.Id);
    }

    /// <summary>A version as it was written before the ids of the tabs were kept in it.</summary>
    private static async Task<long> OldVersionAsync(TestDatabase t, long modelId, params (string Name, string Content)[] tabs)
    {
        var version = new ModelVersion
        {
            ModelId = modelId,
            Name = "Old",
            Content = $"[{string.Join(',', tabs.Select(x => $$"""{"name":"{{x.Name}}","content":{{x.Content}}}"""))}]",
        };
        t.Db.ModelVersions.Add(version);
        await t.Db.SaveChangesAsync();
        return version.Id;
    }

    private static async Task<long> RowAsync(TestDatabase t, long modelId, string name, int position, string content)
    {
        var row = new PartStudio { ModelId = modelId, Name = name, Position = position, Content = content };
        t.Db.PartStudios.Add(row);
        await t.Db.SaveChangesAsync();
        return row.Id;
    }

    private static Task<long> RevisionAsync(TestDatabase t, long studio) => t.Db.PartStudios.AsNoTracking().Where(s => s.Id == studio).Select(s => s.Revision).SingleAsync();

    private static Task<string> ContentAsync(TestDatabase t, long studio) => t.Db.PartStudios.AsNoTracking().Where(s => s.Id == studio).Select(s => s.Content).SingleAsync();

    private static async Task SaveAsync(TestDatabase t, User person, long studio, string content)
        => Assert.Equal(SaveStatus.Saved, (await StudioService.SaveAsync(t.Db, person.Id, studio, await RevisionAsync(t, studio), content)).Status);
}
