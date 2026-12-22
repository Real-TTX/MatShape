using MatShape.Data;
using MatShape.Localization;

namespace MatShape.Services.Models;

/// <summary>
/// The words for the differences of <see cref="StudioDiff"/>, in the language of the person who looks: "Extrude 1: Depth 20 → 25". The history keeps the differences without words, so an
/// old change reads right in both languages. A parameter without a text of its own is shown by its name in the JSON.
/// </summary>
public static class DiffText
{
    /// <summary>One line for a list: the first differences and how many more there are; the origin first when a state was restored.</summary>
    public static string Line(ChangeSummary summary, StudioChangeKind kind, Func<DateTime, string> stamp)
    {
        const int shown = 3;
        var origin = kind switch
        {
            StudioChangeKind.Start => Text.T("History.Kind.Start"),
            StudioChangeKind.Delete => Text.T("History.Kind.Delete"),
            StudioChangeKind.Restore when summary.Version is { } version => Text.T("History.Kind.RestoreVersion", version),
            StudioChangeKind.Restore when summary.State is { } state => Text.T("History.Kind.RestoreState", stamp(state)),
            StudioChangeKind.Restore => Text.T("History.Kind.Restore"),
            _ => null,
        };
        if (origin is not null)
        {
            return origin;
        }

        if (summary.Items.Count == 0)
        {
            return Text.T("History.NoDetails");
        }

        var more = Math.Max(0, summary.Items.Count - shown) + summary.More;
        var text = string.Join(", ", summary.Items.Take(shown).Select(Short));
        return more == 0 ? text : Text.T("History.AndMore", text, more);
    }

    /// <summary>A difference in a few words: "Extrude 1 changed".</summary>
    public static string Short(DiffItem item) => item.What switch
    {
        "order" => Text.T("History.Order"),
        "vieworder" => Text.T("History.ViewOrder"),
        "rollback" => Text.T("History.Rollback"),
        "table" => Text.T("History.Table"),
        "drawing" => Text.T("History.Drawing"),
        "configuration" when item.Name is null => Text.T("History.Configuration"),
        "other" => Text.T("History.Other"),
        _ => Text.T("History.Item." + item.Kind, item.Name ?? Unnamed(item) ?? TypeName(item) ?? "–"),
    };

    /// <summary>What the editor calls a thing without a name: "Part 3", "Revolute".</summary>
    private static string? Unnamed(DiffItem item) => item switch
    {
        { What: "part", Type: { } number } => Text.T("Js.Part.Default", number),
        { What: "mate", Type: { } type } => Find("Js.Asm.Mate." + type),
        _ => null,
    };

    /// <summary>What it is about: the kind of the feature or "Part", "Instance", "Mate" ...</summary>
    public static string? TypeName(DiffItem item) => item switch
    {
        { What: "feature", Type: { } type } => Find("Feature." + type) ?? type,
        { What: "part" or "instance" or "mate" or "view" or "configuration" } => Text.T("History.What." + item.What),
        _ => null,
    };

    /// <summary>What a value of a difference belongs to: the kind of the feature, else what the difference is about. The same key is another thing in a drawing than in a sweep.</summary>
    public static string Scope(DiffItem item) => item is { What: "feature", Type: { } type } ? type : item.What;

    /// <summary>
    /// One changed value: "Depth: 20 → 25"; only the name when both sides have no short form (the points of a sketch, the edges of a fillet) or are the inner number of a tab or part.
    /// <paramref name="scope"/>: what it belongs to (<see cref="Scope"/>).
    /// </summary>
    public static string Value(DiffValue value, string scope)
    {
        var label = Label(value.Key, scope);
        if (Links.Contains(value.Key))
        {
            return label;
        }

        var (old, now) = (Side(value.Key, value.Old, scope), Side(value.Key, value.New, scope));
        return old == now || (old is null && now is null) ? label
            : old is null ? $"{label}: {now}"
            : now is null ? $"{label}: {old} → –"
            : $"{label}: {old} → {now}";
    }

    /// <summary>The name of a parameter (the settings of a drawing and an assembly are called what their panels call them), or its key when there is no text for it.</summary>
    public static string Label(string key, string scope)
        => (scope switch { "drawing" => Find("Js.Drawing." + Capital(key)), "other" => Find("Js.Asm." + Capital(key)), _ => null }) ?? Find("History.Param." + key) ?? key;

    /// <summary>
    /// The parameters whose value is one of a few words of the format ("blind", "remove"), and where the words for people are: most are those of the dialog or panel it is chosen in. A
    /// parameter that has other choices in one kind of feature is listed with it ("loft.end").
    /// </summary>
    private static readonly Dictionary<string, string> Choices = new(StringComparer.Ordinal)
    {
        ["op"] = "History.Value.",
        ["end"] = "History.Value.",
        ["end2"] = "History.Value.",
        ["keep"] = "History.Value.",
        ["spacing"] = "History.Value.",
        ["spacing2"] = "History.Value.",
        ["thinSide"] = "Js.Dialog.Thin.",
        ["mode"] = "Js.Dialog.Chamfer.",
        ["fit"] = "Js.Dialog.Fit.",
        ["detail"] = "Js.Dialog.Figure.Detail.",
        ["orient"] = "Js.Dialog.Orient.",
        ["plane.kind"] = "Js.Dialog.Plane.",
        ["axis.kind"] = "Js.Dialog.Axis.",
        ["point.kind"] = "Js.Dialog.Point.",
        ["helix.kind"] = "Js.Dialog.Helix.",
        ["helix.by"] = "Js.Dialog.HelixBy.",
        ["curve.kind"] = "Js.Dialog.Curve.",
        ["fpattern.kind"] = "Js.Dialog.Pattern.",
        ["split.by"] = "Js.Dialog.SplitBy.",
        ["hole.kind"] = "Js.Dialog.Hole.",
        ["loft.start"] = "Js.Dialog.Loft.",
        ["loft.end"] = "Js.Dialog.Loft.",
        ["plane"] = "Js.Plane.",
        ["base"] = "Js.Plane.",
        ["base2"] = "Js.Plane.",
        ["neutral"] = "Js.Plane.",
        ["material"] = "Js.Material.",
        ["mate.type"] = "Js.Asm.Mate.",
        ["drawing.orient"] = "Js.Drawing.Orient.",
        ["drawing.angle"] = "Js.Drawing.Angle.",
        ["drawing.base"] = "Js.Drawing.Side.",
        ["drawing.scale"] = "History.Value.",
    };

    /// <summary>What a drawing shows and an instance is made of: ids that say nothing to a person.</summary>
    private static readonly HashSet<string> Links = ["source", "studio", "part"];

    private static string? Side(string key, string? text, string scope) => text switch
    {
        // no configuration chosen: the Part Studio as it is written
        null when key == "configuration" && scope == key => Text.T("Js.Config.Default"),
        null or "{}" => null,
        "true" => Text.T("Common.Yes"),
        "false" => Text.T("Common.No"),
        ['[', .. var count, ']'] when int.TryParse(count, out var n) => n == 1 ? Text.T("History.OneEntry") : Text.T("History.Entries", n),
        _ => (Choices.GetValueOrDefault($"{scope}.{key}") ?? Choices.GetValueOrDefault(key)) is { } words ? Find(words + text) ?? text : text,
    };

    private static string Capital(string key) => char.ToUpperInvariant(key[0]) + key[1..];

    private static string? Find(string key) => TextCatalog.Find(key, Languages.Current);
}
