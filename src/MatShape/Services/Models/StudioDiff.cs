using System.Text.Json;
using System.Text.Json.Serialization;

namespace MatShape.Services.Models;

public enum DiffKind
{
    Added = 0,
    Removed = 1,
    Changed = 2,
}

/// <summary>One value that changed: its key in the JSON and both sides as short texts (<c>null</c> = there was none; <c>[12]</c> = a list of twelve, <c>{}</c> = something without a short form).</summary>
public sealed record DiffValue(string Key, string? Old, string? New);

/// <summary>
/// One difference between two contents. <c>What</c> says what it is about: <c>feature</c>, <c>order</c> (of the features), <c>rollback</c>, <c>part</c> (name, colour, material), <c>instance</c>
/// and <c>mate</c> of an assembly, <c>drawing</c>, <c>view</c>, <c>vieworder</c>, <c>configuration</c>, <c>table</c>, <c>folder</c> (of the feature list) or <c>other</c>; <c>Type</c> is the kind
/// of the feature or mate, and the number of a part that has no name.
/// </summary>
public sealed record DiffItem(DiffKind Kind, string What, string? Type, string? Name, IReadOnlyList<DiffValue> Values);

/// <summary>What a saved change was, as it is kept with it: the first differences, how many more there are, and where a restored state came from (the name of a version, or the time of an earlier state).</summary>
public sealed record ChangeSummary(IReadOnlyList<DiffItem> Items, int More = 0, string? Version = null, DateTime? State = null)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingDefault,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    public string ToJson() => JsonSerializer.Serialize(this, Json);

    /// <summary>The summary as it was kept; an empty one for anything that cannot be read (an old row must never break the list).</summary>
    public static ChangeSummary Parse(string? json)
    {
        try
        {
            var read = JsonSerializer.Deserialize<ChangeSummary>(string.IsNullOrEmpty(json) ? "{}" : json, Json);
            return read is null ? new ChangeSummary([]) : read with { Items = [.. (read.Items ?? []).Select(i => i with { Values = i.Values ?? [] })] };
        }
        catch (JsonException)
        {
            return new ChangeSummary([]);
        }
    }
}

/// <summary>
/// Compares two contents of a tab: the features that were added, removed or changed (with the parameters that differ), the looks of the parts, the instances and mates of an assembly, the
/// settings of a drawing. It works on the JSON alone: features belong together by their id, so a renamed feature is one change and not two. The words for it are in <see cref="DiffText"/>.
/// </summary>
public static class StudioDiff
{
    /// <summary>The longest text of a value that is kept.</summary>
    private const int TextMax = 60;

    private const int SummaryItems = 12;
    private const int SummaryValues = 6;

    /// <summary>What the editor notes for itself and no person changes: the number of a part without a name, how the part of an instance is found again, the form of the JSON of a drawing or an assembly.</summary>
    private static readonly Dictionary<string, string[]> Notes = new(StringComparer.Ordinal) { ["part"] = ["n"], ["instance"] = ["sig", "of"], ["drawing"] = ["format"], ["assembly"] = ["format"] };

    /// <summary>Switches that are on when nothing is said about them: off is a change there, everywhere else it is as good as nothing.</summary>
    private static readonly HashSet<string> OnByDefault = ["flat", "full", "hidden", "tangent", "dims", "centres", "threads"];

    private static readonly HashSet<string> Known = ["features", "parts", "rollback", "assembly", "drawing", "views", "configurations", "configuration", "table", "folders"];

    /// <summary>Every difference from <paramref name="before"/> to <paramref name="after"/>, in the order of the model; empty when both say the same.</summary>
    public static IReadOnlyList<DiffItem> Compare(string? before, string? after)
    {
        using var a = Read(before);
        using var b = Read(after);
        var (x, y) = (a.RootElement, b.RootElement);
        var items = new List<DiffItem>();
        items.AddRange(Features(x, y));
        if (Reordered(Get(x, "features"), Get(y, "features")))
        {
            items.Add(new DiffItem(DiffKind.Changed, "order", null, null, []));
        }

        items.AddRange(Parts(x, y));
        var (asmA, asmB) = (Get(x, "assembly"), Get(y, "assembly"));
        items.AddRange(Lists(Get(asmA, "instances"), Get(asmB, "instances"), "instance"));
        items.AddRange(Lists(Get(asmA, "mates"), Get(asmB, "mates"), "mate"));
        AddValues(items, "other", Values(asmA, asmB, ["instances", "mates", .. Notes["assembly"]]));
        AddValues(items, "drawing", Values(Get(x, "drawing"), Get(y, "drawing"), Notes["drawing"]));
        items.AddRange(Lists(Get(x, "views"), Get(y, "views"), "view"));
        if (Reordered(Get(x, "views"), Get(y, "views")))
        {
            items.Add(new DiffItem(DiffKind.Changed, "vieworder", null, null, []));
        }

        items.AddRange(Lists(Get(x, "configurations"), Get(y, "configurations"), "configuration"));
        items.AddRange(Lists(Get(x, "folders"), Get(y, "folders"), "folder"));
        AddValues(items, "configuration", Chosen(x, y));
        AddValues(items, "table", Single("table", x, y));
        AddValues(items, "rollback", Single("rollback", x, y));
        AddValues(items, "other", Values(x, y, [.. Known]));
        return items;
    }

    /// <summary>Whether two contents are the same to the letter (the order of the keys aside), also where <see cref="Compare"/> has nothing to tell.</summary>
    public static bool SameJson(string a, string b)
    {
        using var x = Read(a);
        using var y = Read(b);
        return JsonElement.DeepEquals(x.RootElement, y.RootElement);
    }

    /// <summary>The differences cut to what is kept with a change (a content can have a thousand features).</summary>
    public static ChangeSummary Summarize(IReadOnlyList<DiffItem> items, string? version = null, DateTime? state = null)
        => new([.. items.Take(SummaryItems).Select(i => i with { Values = [.. i.Values.Take(SummaryValues)] })], Math.Max(0, items.Count - SummaryItems), version, state);

    private static JsonDocument Read(string? json)
    {
        try
        {
            return JsonDocument.Parse(string.IsNullOrEmpty(json) ? "{}" : json);
        }
        catch (JsonException)
        {
            return JsonDocument.Parse("{}");
        }
    }

    private static JsonElement? Get(JsonElement? parent, string name)
        => parent is { ValueKind: JsonValueKind.Object } p && p.TryGetProperty(name, out var value) && value.ValueKind != JsonValueKind.Null ? value : null;

    /// <summary>
    /// The entries of two lists that belong together (by <c>id</c>, else by <c>name</c>, else by their place). An object instead of a list is read as its entries by name.
    /// What came is told in the order of the new list; what went stands where the old one had it, after the entries before it.
    /// </summary>
    private static IEnumerable<DiffItem> Lists(JsonElement? before, JsonElement? after, string what)
    {
        var old = Entries(before);
        var now = Entries(after);
        var nowKeys = now.Select(e => e.Key).ToHashSet(StringComparer.Ordinal);
        var oldByKey = old.ToDictionary(e => e.Key, e => e.Value, StringComparer.Ordinal);
        foreach (var (key, value) in now)
        {
            if (!oldByKey.TryGetValue(key, out var was))
            {
                yield return new DiffItem(DiffKind.Added, what, Text(value, "type"), Name(value) ?? NoName(what, key), []);
            }
            else if (EntryValues(was, value, Notes.GetValueOrDefault(what, [])) is var values && (values.Count > 0 || (value.ValueKind != JsonValueKind.Object && !JsonElement.DeepEquals(was, value))))
            {
                yield return new DiffItem(DiffKind.Changed, what, Text(value, "type"), Name(value) ?? Name(was) ?? NoName(what, key), values);
            }
        }

        foreach (var (key, value) in old.Where(e => !nowKeys.Contains(e.Key)))
        {
            yield return new DiffItem(DiffKind.Removed, what, Text(value, "type"), Name(value) ?? NoName(what, key), []);
        }
    }

    /// <summary>A mate has no name, it is called what it is; for anything else its id has to do.</summary>
    private static string? NoName(string what, string key) => what == "mate" ? null : key;

    /// <summary>The features; a parameter that names another feature by its id (the sketch of an extrude), and the folder a feature is in, are told by their names.</summary>
    private static IEnumerable<DiffItem> Features(JsonElement before, JsonElement after)
    {
        static (Dictionary<string, string> Features, Dictionary<string, string> Folders) Both(JsonElement content) => (NamesOf(Get(content, "features")), NamesOf(Get(content, "folders")));
        var (old, now) = (Both(before), Both(after));
        string? Called((Dictionary<string, string> Features, Dictionary<string, string> Folders) names, DiffValue value, string? text)
            => text is not null && value.Key is not ("name" or "value") && (value.Key == "folder" ? names.Folders : names.Features).TryGetValue(text, out var name) ? name : text;
        return Lists(Get(before, "features"), Get(after, "features"), "feature").Select(i => i with { Values = [.. i.Values.Select(v => v with { Old = Called(old, v, v.Old), New = Called(now, v, v.New) })] });
    }

    private static Dictionary<string, string> NamesOf(JsonElement? list) => Entries(list).ToDictionary(e => e.Key, e => Name(e.Value) ?? e.Key, StringComparer.Ordinal);

    /// <summary>Another configuration was chosen: both by their names (none: the Part Studio as it is written).</summary>
    private static List<DiffValue> Chosen(JsonElement before, JsonElement after)
    {
        string? Called(JsonElement content, string? id) => id is not null && NamesOf(Get(content, "configurations")).TryGetValue(id, out var name) ? name : id;
        return [.. Single("configuration", before, after).Select(v => v with { Old = Called(before, v.Old), New = Called(after, v.New) })];
    }

    private static List<(string Key, JsonElement Value)> Entries(JsonElement? list)
    {
        var result = new List<(string, JsonElement)>();
        var used = new HashSet<string>(StringComparer.Ordinal);
        var repeats = new Dictionary<string, int>(StringComparer.Ordinal);
        void Add(string key, JsonElement value)
        {
            // two entries with the same name are still two; the count goes on where the last one ended, so thousands of them take no time
            var unique = key;
            if (!used.Add(unique))
            {
                var n = repeats.GetValueOrDefault(key, 1);
                do
                {
                    unique = $"{key}'{++n}";
                }
                while (!used.Add(unique));
                repeats[key] = n;
            }

            result.Add((unique, value));
        }

        switch (list)
        {
            case { ValueKind: JsonValueKind.Array } array:
                var place = 0;
                foreach (var item in array.EnumerateArray())
                {
                    place++;
                    Add(Text(item, "id") ?? Name(item) ?? $"#{place}", item);
                }

                break;
            case { ValueKind: JsonValueKind.Object } named:
                foreach (var item in named.EnumerateObject())
                {
                    Add(item.Name, item.Value);
                }

                break;
        }

        return result;
    }

    /// <summary>What differs inside one feature, instance, mate ...: its own values, and its parameters as if they were values of its own.</summary>
    private static List<DiffValue> EntryValues(JsonElement was, JsonElement now, string[] except)
        => [.. Values(was, now, ["id", "params", .. except]), .. Values(Get(was, "params"), Get(now, "params"))];

    /// <summary>
    /// What the content says about the parts (name, colour, material ...): a part has no beginning or end here, so everything is a change. A part without a name is told by its number, as the
    /// editor calls it, or by the feature it comes from.
    /// </summary>
    private static IEnumerable<DiffItem> Parts(JsonElement contentBefore, JsonElement contentAfter)
    {
        var old = Entries(Get(contentBefore, "parts")).ToDictionary(e => e.Key, e => e.Value, StringComparer.Ordinal);
        var now = Entries(Get(contentAfter, "parts")).ToDictionary(e => e.Key, e => e.Value, StringComparer.Ordinal);
        Dictionary<string, string>? features = null;
        foreach (var key in now.Keys.Concat(old.Keys.Where(k => !now.ContainsKey(k))))
        {
            JsonElement? a = old.TryGetValue(key, out var was) ? was : null, b = now.TryGetValue(key, out var value) ? value : null;
            if (Values(a, b, Notes["part"]) is not { Count: > 0 } values)
            {
                continue;
            }

            var name = (b is { } y ? Name(y) : null) ?? (a is { } x ? Name(x) : null);
            var number = name is null && (Get(b, "n") ?? Get(a, "n")) is { ValueKind: JsonValueKind.Number } n ? n.GetRawText() : null;
            if (name is null && number is null)
            {
                features ??= NamesOf(Get(contentAfter, "features"));
                name = features.GetValueOrDefault(key.Split('.', '~')[0], key);
            }

            yield return new DiffItem(DiffKind.Changed, "part", number, name, values);
        }
    }

    /// <summary>Whether the features that are in both stand in another order.</summary>
    private static bool Reordered(JsonElement? before, JsonElement? after)
    {
        var old = Entries(before).Select(e => e.Key).ToList();
        var now = Entries(after).Select(e => e.Key).ToList();
        return !old.Where(new HashSet<string>(now, StringComparer.Ordinal).Contains).SequenceEqual(now.Where(new HashSet<string>(old, StringComparer.Ordinal).Contains), StringComparer.Ordinal);
    }

    private static List<DiffValue> Values(JsonElement? before, JsonElement? after, params string[] except)
    {
        var result = new List<DiffValue>();
        var (old, now) = (Properties(before), Properties(after));
        foreach (var name in Names(after).Concat(Names(before)).Distinct(StringComparer.Ordinal).Except(except, StringComparer.Ordinal))
        {
            JsonElement? a = ValueOf(old, name), b = ValueOf(now, name);
            if (name == "configuration")
            {
                // of a drawing or an instance: none is the one the Part Studio shows, null is Default for good. The ids are those of another tab, so there is no name to tell.
                if (Raw(before, name) != Raw(after, name))
                {
                    result.Add(new DiffValue(name, "{}", "{}"));
                }

                continue;
            }

            if (a is { } x && b is { } y && JsonElement.DeepEquals(x, y))
            {
                continue;
            }

            // a switch that was never there is as good as off, and an empty list as good as none
            if (Nothing(a) && Nothing(b) && !(OnByDefault.Contains(name) && (a ?? b) is { ValueKind: JsonValueKind.False } && (a is null || b is null)))
            {
                continue;
            }

            result.Add(new DiffValue(name, Show(a), Show(b)));
        }

        return result;
    }

    /// <summary>The values of an object by name, read once: asking a JsonElement for each of its names walks through all of them every time. Of a name that is there twice the last one counts.</summary>
    private static Dictionary<string, JsonElement> Properties(JsonElement? value)
    {
        var result = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        if (value is { ValueKind: JsonValueKind.Object } o)
        {
            foreach (var property in o.EnumerateObject())
            {
                result[property.Name] = property.Value;
            }
        }

        return result;
    }

    private static JsonElement? ValueOf(Dictionary<string, JsonElement> properties, string name)
        => properties.TryGetValue(name, out var value) && value.ValueKind != JsonValueKind.Null ? value : null;

    private static string? Raw(JsonElement? parent, string name) => parent is { ValueKind: JsonValueKind.Object } p && p.TryGetProperty(name, out var value) ? value.GetRawText() : null;

    private static IEnumerable<string> Names(JsonElement? value) => value is { ValueKind: JsonValueKind.Object } o ? o.EnumerateObject().Select(p => p.Name) : [];

    private static List<DiffValue> Single(string name, JsonElement before, JsonElement after)
    {
        JsonElement? a = Get(before, name), b = Get(after, name);
        return (Nothing(a) && Nothing(b)) || (a is { } x && b is { } y && JsonElement.DeepEquals(x, y)) ? [] : [new DiffValue(name, Show(a), Show(b))];
    }

    private static void AddValues(List<DiffItem> items, string what, List<DiffValue> values)
    {
        if (values.Count > 0)
        {
            items.Add(new DiffItem(DiffKind.Changed, what, null, null, values));
        }
    }

    private static bool Nothing(JsonElement? value) => value is not { } v || v.ValueKind == JsonValueKind.False
        || (v.ValueKind == JsonValueKind.Array && v.GetArrayLength() == 0) || (v.ValueKind == JsonValueKind.String && v.GetString()!.Length == 0)
        || (v.ValueKind == JsonValueKind.Object && v.EnumerateObject().All(p => p.Value.ValueKind == JsonValueKind.Null || Nothing(p.Value)));

    /// <summary>A value as a short text for a person.</summary>
    private static string? Show(JsonElement? value) => value switch
    {
        null => null,
        { ValueKind: JsonValueKind.String } s => Cut(s.GetString()!),
        { ValueKind: JsonValueKind.Number } n => n.GetRawText(),
        { ValueKind: JsonValueKind.True } => "true",
        { ValueKind: JsonValueKind.False } => "false",
        { ValueKind: JsonValueKind.Array } a => $"[{a.GetArrayLength()}]",
        { ValueKind: JsonValueKind.Object } o when Text(o, "name") is { } name => Cut(name),
        _ => "{}",
    };

    private static string Cut(string text) => text.Length > TextMax ? Localization.Text.Cut(text, TextMax) + "…" : text;

    private static string? Text(JsonElement value, string name)
        => value.ValueKind == JsonValueKind.Object && value.TryGetProperty(name, out var text) && text.ValueKind == JsonValueKind.String && text.GetString() is { Length: > 0 } found ? Cut(found) : null;

    private static string? Name(JsonElement value) => Text(value, "name");
}
