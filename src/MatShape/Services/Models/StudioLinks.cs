using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace MatShape.Services.Models;

/// <summary>
/// The links between the tabs of a model. A drawing names the Part Studio it shows (<c>drawing.source</c>), an assembly the Part Studio of each instance
/// (<c>assembly.instances[].studio</c>) and a feature "derived" the Part Studio its parts come from (<c>params.source</c>), all by the id of the tab. Whenever tabs get other ids (a copy of a model, a version that is restored or looked at) the ids inside the contents
/// have to follow, or the assembly is empty and the drawing shows another part: this is the one function that does it.
/// </summary>
public static class StudioLinks
{
    /// <summary>JSON is written the way the browser writes it: a base64 mesh keeps its '+' (the default writer makes six characters of each).</summary>
    public static readonly JsonSerializerOptions Relaxed = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private static readonly string[] Holders = ["drawing", "assembly"];

    /// <summary>The kind of feature that takes parts of another Part Studio.</summary>
    private const string Derived = "derived";

    /// <summary>The ids of the tabs a content names (empty for a Part Studio without derived parts).</summary>
    public static IReadOnlySet<long> Of(string content)
    {
        var found = new HashSet<long>();
        if (Read(content) is { } root)
        {
            Visit(root, id =>
            {
                found.Add(id);
                return id;
            });
        }

        return found;
    }

    /// <summary>The content with every id of a tab replaced by what <paramref name="map"/> says; <c>null</c> leaves an id as it is (its tab is not known: the editor says that the source is missing).</summary>
    public static string Remap(string content, Func<long, long?> map)
    {
        if (Read(content) is not { } root)
        {
            return content;
        }

        var changed = false;
        Visit(root, id =>
        {
            var target = map(id) ?? id;
            changed |= target != id;
            return target;
        });
        return changed ? root.ToJsonString(Relaxed) : content;
    }

    /// <summary>The content when it can have links at all: a drawing, an assembly or a Part Studio with derived parts. The text is searched first, so any other one of many megabytes is not read.</summary>
    private static JsonObject? Read(string content)
    {
        if (!Holders.Append(Derived).Any(h => content.Contains($"\"{h}\"", StringComparison.Ordinal)))
        {
            return null;
        }

        try
        {
            return JsonNode.Parse(content) as JsonObject;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static void Visit(JsonObject root, Func<long, long> replace)
    {
        foreach (var holder in Holders)
        {
            Walk(root[holder], replace);
        }

        foreach (var feature in root["features"] as JsonArray ?? [])
        {
            // only the source of the feature itself: a "source" anywhere else in the features (an import, say) is something of its own
            if (feature is JsonObject f && f["type"] is JsonValue type && type.TryGetValue<string>(out var kind) && kind == Derived
                && f["params"] is JsonObject p && p["source"] is JsonValue source && source.TryGetValue<long>(out var id))
            {
                p["source"] = replace(id);
            }
        }
    }

    /// <summary>Every "source" and "studio" below a drawing or an assembly, wherever it stands: also in a second sheet or a nested instance.</summary>
    private static void Walk(JsonNode? node, Func<long, long> replace)
    {
        switch (node)
        {
            case JsonArray array:
                foreach (var item in array)
                {
                    Walk(item, replace);
                }

                break;
            case JsonObject obj:
                foreach (var (name, value) in obj.ToList())
                {
                    if (name is "source" or "studio" && value is JsonValue single && single.TryGetValue<long>(out var id))
                    {
                        obj[name] = replace(id);
                    }
                    else
                    {
                        Walk(value, replace);
                    }
                }

                break;
        }
    }
}
