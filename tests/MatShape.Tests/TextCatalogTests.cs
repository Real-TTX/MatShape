using System.Text.RegularExpressions;
using MatShape.Localization;

namespace MatShape.Tests;

/// <summary>The catalog of the interface texts: complete in English and German, one place per key, and every key the code asks for is there.</summary>
public sealed partial class TextCatalogTests
{
    [Fact]
    public void Every_key_has_english_and_german()
    {
        var missing = TextCatalog.Files()
            .Where(f => Languages.Codes.Any(code => !f.Texts.TryGetValue(code, out var text) || string.IsNullOrWhiteSpace(text)))
            .Select(f => $"{f.File}: {f.Key}")
            .ToList();
        Assert.Empty(missing);
    }

    [Fact]
    public void Every_key_lives_in_one_file()
    {
        var twice = TextCatalog.Files().GroupBy(f => f.Key).Where(g => g.Count() > 1).Select(g => g.Key).ToList();
        Assert.Empty(twice);
    }

    [Fact]
    public void Placeholders_are_the_same_in_both_languages()
    {
        var wrong = TextCatalog.Files()
            .Where(f => Placeholders(f.Texts["en"]) != Placeholders(f.Texts["de"]))
            .Select(f => f.Key)
            .ToList();
        Assert.Empty(wrong);
    }

    /// <summary>The frame of the app (accounts, administration) began as a copy of MatDo: a text of it that was left as it was talks about things MatShape does not have.</summary>
    [Fact]
    public void No_text_talks_about_the_app_the_frame_came_from()
    {
        var wrong = TextCatalog.Files().Where(f => f.Texts.Values.Any(t => MatDoRegex().IsMatch(t))).Select(f => f.Key).ToList();
        Assert.Empty(wrong);
    }

    [Fact]
    public void Every_key_of_the_code_is_in_the_catalog()
    {
        var source = Path.Combine(FindRoot(), "src", "MatShape");
        var files = Directory.EnumerateFiles(source, "*.*", SearchOption.AllDirectories)
            .Where(f => (f.EndsWith(".cs", StringComparison.Ordinal) || f.EndsWith(".cshtml", StringComparison.Ordinal) || f.EndsWith(".js", StringComparison.Ordinal))
                        && !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                        && !f.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                        && !f.Contains("matui", StringComparison.Ordinal)
                        && !f.Contains($"js{Path.DirectorySeparatorChar}cad", StringComparison.Ordinal)
                        && !f.EndsWith("ai-admin.js", StringComparison.Ordinal));
        var used = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var file in files)
        {
            var text = File.ReadAllText(file);
            foreach (Match m in KeyRegex().Matches(text))
            {
                used.Add(m.Groups["key"].Value);
            }
        }

        var missing = used.Where(k => !k.EndsWith('.') && !TextCatalog.Entries.ContainsKey(k)).ToList();
        Assert.Empty(missing);
    }

    /// <summary>The editor's modules ask for their texts without the prefix: t('Save.saved') is the key Js.Save.saved (and the errors of the features are keys too).</summary>
    [Fact]
    public void Every_key_of_the_editor_is_in_the_catalog()
    {
        var folder = Path.Combine(FindRoot(), "src", "MatShape", "wwwroot", "js", "cad");
        var used = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var file in Directory.EnumerateFiles(folder, "*.js", SearchOption.AllDirectories).Append(Path.Combine(folder, "..", "ai-admin.js")))
        {
            foreach (Match m in EditorKeyRegex().Matches(File.ReadAllText(file)))
            {
                used.Add("Js." + m.Groups["key"].Value);
            }
        }

        Assert.NotEmpty(used);
        var missing = used.Where(k => !k.EndsWith('.') && !TextCatalog.Entries.ContainsKey(k)).ToList();
        Assert.Empty(missing);
    }

    [Theory]
    [InlineData("sketch")]
    [InlineData("plane")]
    [InlineData("extrude")]
    [InlineData("revolve")]
    [InlineData("boolean")]
    [InlineData("transform")]
    [InlineData("mirror")]
    [InlineData("lpattern")]
    [InlineData("cpattern")]
    [InlineData("split")]
    [InlineData("deletepart")]
    [InlineData("variable")]
    [InlineData("figure")]
    [InlineData("moveface")]
    [InlineData("deleteface")]
    [InlineData("fpattern")]
    [InlineData("fmirror")]
    [InlineData("replaceface")]
    [InlineData("thicken")]
    [InlineData("curvepattern")]
    [InlineData("axis")]
    [InlineData("point")]
    [InlineData("helix")]
    [InlineData("curve")]
    [InlineData("derived")]
    public void Every_kind_of_feature_has_its_texts(string type)
    {
        Assert.Contains(type, MatShape.Services.Models.StudioContent.FeatureTypes);
        Assert.True(TextCatalog.Entries.ContainsKey("Feature." + type), "Feature." + type);
        Assert.True(TextCatalog.Entries.ContainsKey("Js.Feature." + type), "Js.Feature." + type);
        Assert.True(TextCatalog.Entries.ContainsKey("Js.Help." + type), "Js.Help." + type);
    }

    [Theory]
    [InlineData("Errors.NotFound.Title")]
    [InlineData("Models.Role.Editor")]
    [InlineData("Units.in")]
    [InlineData("Js.Feature.extrude")]
    [InlineData("Js.Save.saved")]
    [InlineData("About.Channel.Nightly")]
    [InlineData("History.Item.Added")]
    [InlineData("History.Item.Removed")]
    [InlineData("History.Item.Changed")]
    [InlineData("History.What.part")]
    [InlineData("History.What.instance")]
    [InlineData("History.What.mate")]
    [InlineData("History.What.view")]
    [InlineData("History.What.configuration")]
    [InlineData("History.What.folder")]
    [InlineData("Compare.Kind.Added")]
    [InlineData("Compare.Kind.Removed")]
    [InlineData("Compare.Kind.Changed")]
    public void Keys_built_at_run_time_exist(string key) => Assert.True(TextCatalog.Entries.ContainsKey(key), key);

    /// <summary>The history names the parameters of the features ("Depth 20 → 25"): a parameter of model.js without a text would show up as "depth".</summary>
    [Fact]
    public void Every_parameter_of_the_features_has_a_name_in_the_history()
    {
        var model = File.ReadAllText(Path.Combine(FindRoot(), "src", "MatShape", "wwwroot", "js", "cad", "model.js"));
        var features = model[model.IndexOf("export const FEATURES", StringComparison.Ordinal)..];
        features = features[..features.IndexOf("\n};", StringComparison.Ordinal)];
        var names = ParamsRegex().Matches(features).SelectMany(m => ParamRegex().Matches(PlaneRegex().Replace(m.Groups[1].Value, "x"))).Select(m => m.Groups[1].Value).Distinct().ToList();
        Assert.Contains("depth", names);
        Assert.Equal([], [.. names.Except(TextCatalog.Entries.Keys.Where(k => k.StartsWith("History.Param.", StringComparison.Ordinal)).Select(k => k["History.Param.".Length..]))]);
    }

    /// <summary>The choices of the dialogs, by what they belong to: a kind of feature or tab, else any. A new one without a word here would be shown as "pitchturns".</summary>
    [Theory]
    [InlineData("extrude", "op", "new,add,remove,intersect")]
    [InlineData("boolean", "op", "union,subtract,intersect")]
    [InlineData("extrude", "end", "blind,symmetric,through,face,next")]
    [InlineData("extrude", "end2", "blind,through,face,next")]
    [InlineData("extrude", "thinSide", "in,mid,out,two")]
    [InlineData("plane", "kind", "offset,mid,angle,points,parallel,tangent,normal")]
    [InlineData("axis", "kind", "line,points,planes,normal")]
    [InlineData("point", "kind", "point,centre,between,curve,cross")]
    [InlineData("helix", "kind", "face,circle,axis")]
    [InlineData("helix", "by", "pitchturns,heightturns,heightpitch")]
    [InlineData("curve", "kind", "points,path,projected")]
    [InlineData("fpattern", "kind", "linear,circular,curve")]
    [InlineData("lpattern", "spacing", "each,total")]
    [InlineData("lpattern", "spacing2", "each,total")]
    [InlineData("cpattern", "spacing", "equal,each")]
    [InlineData("split", "by", "plane,face,sketch")]
    [InlineData("split", "keep", "both,front,back")]
    [InlineData("chamfer", "mode", "equal,two,angle")]
    [InlineData("hole", "kind", "simple,cbore,csink")]
    [InlineData("hole", "end", "through,blind")]
    [InlineData("hole", "fit", "normal,close,loose,tap")]
    [InlineData("sweep", "orient", "path,keep")]
    [InlineData("loft", "start", "free,normal")]
    [InlineData("loft", "end", "free,normal")]
    [InlineData("figure", "detail", "rough,normal,fine")]
    [InlineData("extrude", "plane", "top,front,right")]
    [InlineData("drawing", "orient", "landscape,portrait")]
    [InlineData("drawing", "angle", "1,3")]
    [InlineData("drawing", "base", "front,top,left,right,bottom,back")]
    [InlineData("drawing", "scale", "auto")]
    [InlineData("mate", "type", "fastened,revolute,slider,cylindrical,planar,ball,pinslot,parallel,tangent")]
    [InlineData("part", "material", "steel,aluminium,pla")]
    public void Every_choice_has_a_word_in_the_history(string scope, string key, string choices)
    {
        foreach (var language in Languages.Codes)
        {
            var label = Languages.In(language, () => MatShape.Services.Models.DiffText.Label(key, scope));
            Assert.NotEqual(key, label);
            var told = choices.Split(',').Select(c => (Choice: c, Told: Languages.In(language, () => MatShape.Services.Models.DiffText.Value(new(key, null, c), scope)))).ToList();
            Assert.Equal([], told.Where(x => x.Told == $"{label}: {x.Choice}" && !TextCatalog.Entries.Any(e => e.Value.TryGetValue(language, out var text) && string.Equals(text, x.Choice, StringComparison.Ordinal))).Select(x => $"{language}: {x.Told}"));
            Assert.Equal(told.Count, told.Select(x => x.Told).Distinct().Count());
        }
    }

    /// <summary>What a drawing, an assembly, a configuration and the things in them are made of has a name too (the settings of the drawing are read from drawing-setup.js).</summary>
    [Fact]
    public void Every_setting_of_a_tab_has_a_name_in_the_history()
    {
        var setup = File.ReadAllText(Path.Combine(FindRoot(), "src", "MatShape", "wwwroot", "js", "cad", "drawing-setup.js"));
        var complete = setup[setup.IndexOf("const out = {", StringComparison.Ordinal)..];
        var drawing = ParamRegex().Matches(NestedRegex().Replace(complete[..complete.IndexOf("\n  };", StringComparison.Ordinal)], "x")).Select(m => m.Groups[1].Value)
            .Concat(["unit", "places", "title", "list", "sheets", "parts", "source", "configuration"]).Distinct().Except(["format"]).ToList();
        Assert.Contains("tangent", drawing);
        var keys = new Dictionary<string, IEnumerable<string>>
        {
            ["drawing"] = drawing,
            ["other"] = ["relations", "groups", "patterns", "positions", "explode"],
            ["instance"] = ["name", "studio", "part", "fixed", "transform", "flexible", "inner", "configuration"],
            ["mate"] = ["type", "a", "b", "flip", "dx", "dy", "offset", "angle", "limits", "suppressed"],
            ["configuration"] = ["name", "values", "params", "off", "on"],
            ["view"] = ["name", "camera", "section", "hidden", "display", "home"],
            ["feature"] = ["name", "suppressed", "folder"],
            ["hole"] = ["size", "fit"],
        };
        foreach (var language in Languages.Codes)
        {
            Assert.Equal([], keys.SelectMany(k => k.Value.Where(key => Languages.In(language, () => MatShape.Services.Models.DiffText.Label(key, k.Key)) == key).Select(key => $"{language} {k.Key}.{key}")));
        }
    }

    [GeneratedRegex(@"\{ [^{}]*\}|\([^()]*\)")]
    private static partial Regex NestedRegex();

    [GeneratedRegex(@"params: \(\) => \(\{(.*)\}\) \}")]
    private static partial Regex ParamsRegex();

    [GeneratedRegex(@"\{ (kind|origin): [^}]*\}|\[\{.*\}\]")]
    private static partial Regex PlaneRegex();

    [GeneratedRegex(@"\b([a-zA-Z0-9]+):")]
    private static partial Regex ParamRegex();

    [Fact]
    public void The_language_changes_the_text()
    {
        Assert.Equal("Shared with me", Languages.In("en", () => Text.T("Models.Shared")));
        Assert.Equal("Mit mir geteilt", Languages.In("de", () => Text.T("Models.Shared")));
        Assert.Equal("Mindestens 10 Zeichen.", Languages.In("de", () => Text.T("Account.Password.Hint", 10)));
    }

    private static string Placeholders(string text)
        => string.Join(',', PlaceholderRegex().Matches(text).Select(m => m.Value).Distinct().Order(StringComparer.Ordinal));

    // L["Key"], L["Key", ...], Text.T("Key"), t('Js.Key'), and the keys written as plain strings in a ternary (L[x ? "A.B" : "C.D"]): every quoted Area.Thing of the catalog's areas
    [GeneratedRegex("""["'](?<key>(Common|Shell|Menu|Settings|Password|Admin|Account|Models|Folders|Studios|Versions|Units|Studio|Members|Share|About|Mail|Users|System|Connections|Lists|Landing|Errors|Ai|Data|History|Trash|Compare|Js)\.[A-Za-z0-9.]+)["']""")]
    private static partial Regex KeyRegex();

    // the quoted keys of the editor's areas: t('Tree.Edit'), new FeatureError('Feature.NoParts'), t(gone ? 'Studio.Gone.Title' : 'Studio.Fail.Title')
    [GeneratedRegex("""'(?<key>(Studio|Save|Feature|Expr|Help|Dialog|Plane|Tree|Part|Sketch|Measure|View|Tabs|Version|Export|Offline|Ai|SpaceMouse|Asm|Drawing|Context|Select|Material|Merge|Undo|Draft|Update|Tools|Image|Mesh|Import|Studio|Config|Mass|Command)\.[A-Za-z0-9.-]+)'|\bt\('(?<key>[A-Z][A-Za-z0-9]*\.[A-Za-z0-9.-]+)'""")]
    private static partial Regex EditorKeyRegex();

    [GeneratedRegex(@"\b(tasks?|teams?|quick add|Aufgaben?|Projekte?|Schnelleingabe)\b", RegexOptions.IgnoreCase)]
    private static partial Regex MatDoRegex();

    [GeneratedRegex(@"\{\d+\}")]
    private static partial Regex PlaceholderRegex();

    private static string FindRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "MatShape.slnx")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new InvalidOperationException("MatShape.slnx not found.");
    }
}
