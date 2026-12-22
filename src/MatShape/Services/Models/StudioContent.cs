using System.Globalization;
using System.Text.Json;

namespace MatShape.Services.Models;

/// <summary>
/// The content of a Part Studio as the server sees it: JSON that the browser makes and reads. The server does not build geometry; it checks the shape of what is
/// stored (an object with a list of features of known types, sensible sizes) so that nothing else gets into the database, and it never puts any of it into a page as HTML.
/// <code>
/// { "format": 2,
///   "features": [ { "id": "f1", "type": "sketch", "name": "Sketch 1", "suppressed": false, "params": { ... } }, ... ],
///   "parts": { "f2.0": { "name": "Bracket", "color": "#9fb4c8", "material": "steel", "density": 7.85, "opacity": 1, "metalness": 0.6, "roughness": 0.4, "faces": { ... } } },
///   "rollback": null,
///   "views": [ ... ], "configurations": [ ... ], "configuration": "M", "table": { ... } }
/// </code>
/// The last line is optional, and so is everything of a part. <c>format</c> says how the history is built: 1 (or no number) are the Part Studios made before the exact kernel, they
/// keep the way they were built; 2 is what a new Part Studio starts with. A drawing tab has "drawing", an assembly tab "assembly" beside an empty list of features.
/// </summary>
public static class StudioContent
{
    /// <summary>The format a new Part Studio starts with (the exact kernel: names of split parts, both directions of an extrude, open holes ...). An existing one is never changed.</summary>
    public const int CurrentFormat = 2;

    public const string Empty = """{"format":2,"features":[],"parts":{},"rollback":null}""";

    /// <summary>A drawing tab: no features of its own, the drawing of a Part Studio (its settings, the dimensions and details put on it).</summary>
    public const string DrawingEmpty = """{"features":[],"parts":{},"rollback":null,"drawing":{}}""";

    /// <summary>An assembly tab: instances of parts of the Part Studios, placed by mates.</summary>
    public const string AssemblyEmpty = """{"features":[],"parts":{},"rollback":null,"assembly":{"instances":[],"mates":[]}}""";

    /// <summary>An empty Part Studio with the rules of the first format, for an editor that knows no other (<see cref="OldAddresses.FromOldEditor"/>).</summary>
    public const string FirstFormatEmpty = """{"features":[],"parts":{},"rollback":null}""";

    /// <summary>The first content of a new tab of a kind (null: an empty Part Studio).</summary>
    public static string? ForKind(string? kind) => kind switch { "drawing" => DrawingEmpty, "assembly" => AssemblyEmpty, _ => null };

    /// <summary>
    /// The largest content of one Part Studio in bytes of UTF-8 (a long history of big sketches stays far below; imported STEP bodies are the big ones). The one place for this
    /// number: the address of the model tells it to the editor (<c>limits.content</c>), and a save above it answers 413 with it.
    /// </summary>
    public const int MaxBytes = 12_000_000;

    public const int MaxFeatures = 1000;

    /// <summary>The parts, named views and configurations a content may describe: far above what anybody makes, so a broken script cannot fill the database.</summary>
    public const int MaxParts = 5000;

    public const int MaxViews = 200;

    public const int MaxConfigurations = 500;

    /// <summary>What <see cref="Validate"/> answers for a content above <see cref="MaxBytes"/>.</summary>
    public const string TooLarge = "too large";

    /// <summary>The kinds of features the editor knows.</summary>
    public static readonly IReadOnlySet<string> FeatureTypes = new HashSet<string>(StringComparer.Ordinal)
    {
        "sketch", "plane", "extrude", "revolve", "boolean", "transform", "mirror", "lpattern", "cpattern", "split", "deletepart", "variable", "fillet", "chamfer", "hole", "shell", "rib", "sweep", "loft", "draft", "thread", "import", "figure",
        "moveface", "deleteface", "replaceface", "thicken", "fpattern", "fmirror", "curvepattern", "axis", "point", "helix", "curve", "derived",
    };

    /// <summary>Checks a content; <c>null</c> when it is fine, else what is wrong (for the log and the answer of the API; the editor never sends such a thing).</summary>
    public static string? Validate(string? json)
    {
        if (string.IsNullOrEmpty(json))
        {
            return "empty";
        }

        return SizeOf(json) > MaxBytes ? TooLarge : ValidateShape(json);
    }

    /// <summary>The size of a content as the limit counts it.</summary>
    public static int SizeOf(string json) => System.Text.Encoding.UTF8.GetByteCount(json);

    /// <summary>
    /// The checks without the size: for a content that comes out of the database (a version, the history). It was small enough when it was saved, and the database writes the same
    /// JSON a little longer than the browser does.
    /// </summary>
    public static string? ValidateShape(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 32 });
            if (CheckCharacters(json) is { } wrongCharacter)
            {
                return wrongCharacter;
            }

            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return "not an object";
            }

            if (!root.TryGetProperty("features", out var features) || features.ValueKind != JsonValueKind.Array)
            {
                return "no features";
            }

            if (features.GetArrayLength() > MaxFeatures)
            {
                return "too many features";
            }

            var ids = new HashSet<string>(StringComparer.Ordinal);
            foreach (var feature in features.EnumerateArray())
            {
                if (CheckFeature(feature, ids) is { } problem)
                {
                    return problem;
                }
            }

            if (root.TryGetProperty("parts", out var parts) && CheckParts(parts) is { } wrongPart)
            {
                return wrongPart;
            }

            if (CheckExtras(root) is { } wrongExtra)
            {
                return wrongExtra;
            }

            if (root.TryGetProperty("format", out var format) && !(format.ValueKind == JsonValueKind.Number && format.TryGetInt32(out var number) && number is >= 1 and <= 99))
            {
                return "format is not a number";
            }

            if (root.TryGetProperty("rollback", out var rollback) && rollback.ValueKind is not (JsonValueKind.Number or JsonValueKind.Null))
            {
                return "rollback is not a number";
            }

            foreach (var kind in new[] { "drawing", "assembly" })
            {
                if (root.TryGetProperty(kind, out var tab) && tab.ValueKind != JsonValueKind.Object)
                {
                    return $"{kind} is not an object";
                }
            }

            return null;
        }
        catch (JsonException)
        {
            return "not JSON";
        }
    }

    /// <summary>What kind of tab a content is: "drawing", "assembly" or "studio".</summary>
    public static string KindOf(string content)
    {
        try
        {
            using var doc = JsonDocument.Parse(content);
            return doc.RootElement.ValueKind != JsonValueKind.Object ? "studio"
                : doc.RootElement.TryGetProperty("drawing", out _) ? "drawing"
                : doc.RootElement.TryGetProperty("assembly", out _) ? "assembly" : "studio";
        }
        catch (JsonException)
        {
            return "studio";
        }
    }

    /// <summary>How many features a content has (0 for anything that is not valid): for the numbers of the installation.</summary>
    public static int CountFeatures(string? json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json ?? "{}");
            return doc.RootElement.TryGetProperty("features", out var features) && features.ValueKind == JsonValueKind.Array ? features.GetArrayLength() : 0;
        }
        catch (JsonException)
        {
            return 0;
        }
    }

    /// <summary>What a content says about its parts: a name, a colour and how the part looks and weighs. Unknown entries are left alone (a newer editor may write them).</summary>
    private static string? CheckParts(JsonElement parts)
    {
        if (parts.ValueKind == JsonValueKind.Null)
        {
            return null;
        }

        if (parts.ValueKind != JsonValueKind.Object)
        {
            return "parts is not an object";
        }

        var count = 0;
        foreach (var part in parts.EnumerateObject())
        {
            if (++count > MaxParts)
            {
                return "too many parts";
            }

            if (part.Value.ValueKind == JsonValueKind.Null)
            {
                continue;
            }

            if (part.Name.Length > 200 || part.Value.ValueKind != JsonValueKind.Object)
            {
                return $"the part {Short(part.Name)} is not an object";
            }

            foreach (var value in part.Value.EnumerateObject())
            {
                var fine = value.Value.ValueKind == JsonValueKind.Null || value.Name switch
                {
                    "name" or "color" => IsText(value.Value, 200),
                    // the name of a material of the list, or a material of one's own
                    "material" => IsText(value.Value, 200) || value.Value.ValueKind == JsonValueKind.Object,
                    "density" => IsNumber(value.Value, 0, 1_000_000),
                    "opacity" or "metalness" or "roughness" => IsNumber(value.Value, 0, 1),
                    // the colours of single faces
                    "faces" => value.Value.ValueKind is JsonValueKind.Object or JsonValueKind.Array,
                    _ => true,
                };
                if (!fine)
                {
                    return $"{Short(value.Name)} of the part {Short(part.Name)} is not valid";
                }
            }
        }

        return null;
    }

    /// <summary>The optional rest of a Part Studio: named views, configurations (and the one that is chosen) and the table of the variables.</summary>
    private static string? CheckExtras(JsonElement root)
    {
        if (root.TryGetProperty("views", out var views) && !IsCollection(views, MaxViews))
        {
            return "views is not a list";
        }

        if (root.TryGetProperty("configurations", out var configurations) && !IsCollection(configurations, MaxConfigurations))
        {
            return "configurations is not a list";
        }

        if (root.TryGetProperty("table", out var table) && !IsCollection(table, MaxFeatures * 10))
        {
            return "table is not a list";
        }

        return root.TryGetProperty("configuration", out var chosen) && !(chosen.ValueKind is JsonValueKind.Null or JsonValueKind.Object || IsText(chosen, 200) || IsNumber(chosen, 0, MaxConfigurations))
            ? "configuration is not valid"
            : null;
    }

    private static bool IsText(JsonElement value, int max) => value.ValueKind == JsonValueKind.String && value.GetString()!.Length <= max;

    private static bool IsNumber(JsonElement value, double from, double to) => value.ValueKind == JsonValueKind.Number && value.TryGetDouble(out var number) && number >= from && number <= to;

    /// <summary>A list, or an object with named entries; <c>null</c> is as good as none.</summary>
    private static bool IsCollection(JsonElement value, int max) => value.ValueKind switch
    {
        JsonValueKind.Null => true,
        JsonValueKind.Array => value.GetArrayLength() <= max,
        JsonValueKind.Object => value.EnumerateObject().Count() <= max,
        _ => false,
    };

    /// <summary>A name out of the content for a message: never longer than a line.</summary>
    private static string Short(string text) => text.Length > 60 ? text[..60] + "…" : text;

    private static string? CheckFeature(JsonElement feature, HashSet<string> ids)
    {
        if (feature.ValueKind != JsonValueKind.Object)
        {
            return "a feature is not an object";
        }

        if (!feature.TryGetProperty("id", out var id) || id.ValueKind != JsonValueKind.String || id.GetString() is not { Length: > 0 and <= 64 } idText)
        {
            return "a feature has no id";
        }

        if (!ids.Add(idText))
        {
            return $"the id {idText} is used twice";
        }

        if (!feature.TryGetProperty("type", out var type) || type.ValueKind != JsonValueKind.String || !FeatureTypes.Contains(type.GetString()!))
        {
            return $"the feature {idText} has an unknown type";
        }

        if (feature.TryGetProperty("name", out var name) && (name.ValueKind != JsonValueKind.String || name.GetString()!.Length > 120))
        {
            return $"the name of the feature {idText} is not valid";
        }

        if (feature.TryGetProperty("params", out var parameters) && parameters.ValueKind != JsonValueKind.Object)
        {
            return $"the parameters of the feature {idText} are not an object";
        }

        return null;
    }

    /// <summary>
    /// The database keeps neither the character 0 in a text (jsonb) nor half a character: one of the two \\u escapes of an emoji without the other. The JSON is valid here, so behind every
    /// backslash there is something.
    /// </summary>
    internal static string? CheckCharacters(string json)
    {
        const string half = "a text has half a character";
        var second = -1; // where the other half has to begin
        for (var i = json.IndexOf('\\', StringComparison.Ordinal); i >= 0;)
        {
            var isCode = json[i + 1] == 'u';
            var code = isCode ? (char)int.Parse(json.AsSpan(i + 2, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture) : ' ';
            if (isCode && code == 0)
            {
                return "a text has a null character";
            }

            if (char.IsLowSurrogate(code) != (second >= 0) || (second >= 0 && second != i))
            {
                return half;
            }

            var next = i + (isCode ? 6 : 2);
            second = char.IsHighSurrogate(code) ? next : -1;
            i = json.IndexOf('\\', next);
        }

        return second >= 0 ? half : null;
    }
}
