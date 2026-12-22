using System.Text.Json;
using MatShape.Data;
using MatShape.Localization;
using Microsoft.AspNetCore.Antiforgery;

namespace MatShape.Services.Models;

/// <summary>
/// The addresses the editor talks to (JSON under <c>/live</c>). Reading is open to the anonymous request on purpose, because a link gives guests a look: what a request
/// may see is decided by the business layer (the cookie of a person and/or the secret of the link in <c>?t=</c>), and a model that is not theirs answers 404.
/// Every change needs a signed-in person, the editor right (checked in the business layer) and the anti-forgery token of the page (header <c>RequestVerificationToken</c>).
/// Requests without an account are counted per address (<see cref="RateLimit"/>).
/// </summary>
public static class ModelEndpoints
{
    /// <summary>The policy for requests without an account (Program.cs): somebody with a link may look, but not load a large model a thousand times a minute.</summary>
    public const string RateLimit = "guest";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static void MapModelEndpoints(this IEndpointRouteBuilder app)
    {
        var live = app.MapGroup("/live").RequireRateLimiting(RateLimit);

        live.MapGet("/models/{id:long}", async (long id, long? v, HttpContext http, AppDbContext db, CurrentUser me) =>
        {
            var data = await StudioService.OpenAsync(db, ActorOf(http, me), id, v, http.RequestAborted);
            http.Response.Headers.CacheControl = "no-store";
            return data is null ? Results.NotFound() : Results.Stream(body => WriteEditorAsync(body, data, http.RequestAborted), "application/json");
        }).AllowAnonymous();

        live.MapGet("/models/{id:long}/thumbnail", async (long id, HttpContext http, AppDbContext db, CurrentUser me) =>
        {
            var png = await ModelService.ThumbnailAsync(db, ActorOf(http, me), id, http.RequestAborted);
            if (png is null)
            {
                return Results.NotFound();
            }

            // the picture changes without the model changing: the browser asks every time, an unchanged picture answers 304
            var tag = new Microsoft.Net.Http.Headers.EntityTagHeaderValue($"\"{Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(png))[..16]}\"");
            http.Response.Headers.CacheControl = "private, no-cache";
            return Results.File(png, "image/png", entityTag: tag);
        }).AllowAnonymous();

        live.MapPut("/models/{id:long}/thumbnail", async (long id, HttpContext http, AppDbContext db, CurrentUser me) =>
        {
            using var buffer = new MemoryStream();
            await http.Request.Body.CopyToAsync(buffer, http.RequestAborted);
            if (buffer.Length > ModelService.ThumbnailMax)
            {
                return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            }

            return await ModelService.SetThumbnailAsync(db, me.RequiredId, id, buffer.ToArray(), http.RequestAborted) ? Results.NoContent() : Results.NotFound();
        }).AddEndpointFilter(Antiforgery);

        live.MapGet("/studios/{id:long}/revision", async (long id, HttpContext http, AppDbContext db, CurrentUser me) =>
        {
            var revision = await StudioService.RevisionAsync(db, ActorOf(http, me), id, http.RequestAborted);
            http.Response.Headers.CacheControl = "no-store";
            return revision is { } r
                ? Results.Json(new { revision = r.Revision, by = r.By, tabs = await StudioService.TabsAsync(db, r.ModelId, http.RequestAborted) }, Json)
                : Results.NotFound();
        }).AllowAnonymous();

        live.MapPut("/studios/{id:long}", async (long id, HttpContext http, AppDbContext db, CurrentUser me) =>
        {
            // read by hand: a content that is too large gets a clear answer before megabytes of it are parsed
            var (body, size) = await ReadBodyAsync(http.Request, http.RequestAborted);
            if (body is null)
            {
                return TooLarge(size);
            }

            if (SaveRequest.Read(body) is not { } request)
            {
                return Results.BadRequest();
            }

            var result = await StudioService.SaveAsync(db, me.RequiredId, id, request.Revision, request.Content, http.RequestAborted);
            return result.Status switch
            {
                SaveStatus.Saved => Results.Json(new { revision = result.Revision }, Json),
                SaveStatus.Conflict => Results.Text($"{{\"revision\":{result.Revision},\"by\":{JsonSerializer.Serialize((await StudioService.RevisionAsync(db, ActorOf(http, me), id, http.RequestAborted))?.By)},\"content\":{result.Content}}}", "application/json", statusCode: StatusCodes.Status409Conflict),
                SaveStatus.TooLarge => TooLarge(result.Size),
                SaveStatus.Invalid => Results.Json(new { error = result.Problem }, Json, statusCode: StatusCodes.Status422UnprocessableEntity),
                _ => Results.NotFound(),
            };
        }).AddEndpointFilter(Antiforgery);

        live.MapPost("/models/{id:long}/studios", async (long id, NameRequest body, HttpContext http, AppDbContext db, CurrentUser me) =>
            Answer(await StudioService.AddAsync(db, me.RequiredId, id, body.Name, StudioContent.ForKind(body.Kind) ?? (OldAddresses.FromOldEditor(http) ? StudioContent.FirstFormatEmpty : null), http.RequestAborted))).AddEndpointFilter(Antiforgery);

        live.MapPost("/studios/{id:long}/duplicate", async (long id, HttpContext http, AppDbContext db, CurrentUser me) =>
            Answer(await StudioService.DuplicateAsync(db, me.RequiredId, id, Text.T("Models.CopyWord"), http.RequestAborted))).AddEndpointFilter(Antiforgery);

        live.MapPatch("/studios/{id:long}", async (long id, NameRequest body, HttpContext http, AppDbContext db, CurrentUser me) =>
            Answer(await StudioService.RenameAsync(db, me.RequiredId, id, body.Name ?? string.Empty, http.RequestAborted))).AddEndpointFilter(Antiforgery);

        live.MapPost("/studios/{id:long}/move", async (long id, MoveRequest body, HttpContext http, AppDbContext db, CurrentUser me) =>
            await StudioService.MoveAsync(db, me.RequiredId, id, body.Step, http.RequestAborted) ? Results.NoContent() : Results.NotFound()).AddEndpointFilter(Antiforgery);

        live.MapDelete("/studios/{id:long}", async (long id, HttpContext http, AppDbContext db, CurrentUser me) =>
        {
            var deleted = await StudioService.DeleteAsync(db, me.RequiredId, id, http.RequestAborted);
            return deleted.NotAllowed ? Results.NotFound() : deleted.Ok ? Results.NoContent() : Results.Json(new { error = deleted.Error }, Json, statusCode: StatusCodes.Status409Conflict);
        }).AddEndpointFilter(Antiforgery);

        live.MapGet("/models/{id:long}/versions", async (long id, HttpContext http, AppDbContext db, CurrentUser me) =>
        {
            var rows = await VersionService.RecentAsync(db, ActorOf(http, me), id, 50, http.RequestAborted);
            http.Response.Headers.CacheControl = "no-store";
            return rows is null ? Results.NotFound() : Results.Json(rows.Select(r => new { r.Id, r.Name, r.Description, r.CreatedBy, r.CreateDate, r.Studios, r.Features }), Json);
        });

        live.MapPost("/models/{id:long}/versions", async (long id, VersionRequest body, HttpContext http, AppDbContext db, CurrentUser me) =>
        {
            var created = await VersionService.CreateAsync(db, me.RequiredId, id, body.Name ?? string.Empty, body.Description, http.RequestAborted);
            return created.NotAllowed ? Results.NotFound()
                : created.Ok ? Results.Json(new { created.Value!.Id, created.Value.Name }, Json)
                : Results.Json(new { error = created.Error }, Json, statusCode: StatusCodes.Status422UnprocessableEntity);
        }).AddEndpointFilter(Antiforgery);

        // ---- the history: every saved change (for the people of the model; the link shows nothing of it) ----
        live.MapGet("/models/{id:long}/history", async (long id, long? studio, int? page, int? size, HttpContext http, AppDbContext db, CurrentUser me) =>
        {
            var (number, take) = (Math.Max(1, page ?? 1), Math.Clamp(size ?? 50, 1, 200));
            var list = await HistoryService.ListAsync(db, ActorOf(http, me), id, new HistoryQuery(studio), number, take, http.RequestAborted);
            http.Response.Headers.CacheControl = "no-store";
            return list is null
                ? Results.NotFound()
                : Results.Json(new { items = list.Rows.Select(r => HistoryJson(r, me)), page = number, size = take, total = list.Total, more = (long)number * take < list.Total }, Json);
        });

        live.MapGet("/models/{id:long}/history/{change:long}", async (long id, long change, HttpContext http, AppDbContext db, CurrentUser me) =>
        {
            var state = await HistoryService.StateAsync(db, ActorOf(http, me), id, change, http.RequestAborted);
            http.Response.Headers.CacheControl = "no-store";
            return state is null
                ? Results.NotFound()
                : Results.Text($"{{\"change\":{JsonSerializer.Serialize(HistoryJson(state.Row, me), Json)},\"content\":{state.Content}}}", "application/json");
        });

        live.MapPost("/models/{id:long}/history/{change:long}/restore", async (long id, long change, HttpContext http, AppDbContext db, CurrentUser me) =>
            Answer(await HistoryService.RestoreAsync(db, me.RequiredId, id, change, http.RequestAborted))).AddEndpointFilter(Antiforgery);
    }

    /// <summary>The person of the cookie (if any) and the secret of the link (if one is given).</summary>
    public static Actor ActorOf(HttpContext http, CurrentUser me)
    {
        var actor = new Actor(me.Id);
        return Guid.TryParse(http.Request.Query["t"], out var token) ? actor.WithLink(token) : actor;
    }

    /// <summary>
    /// The model as the editor reads it, written straight to the answer: the content of each Part Studio is JSON already (it was checked when it was saved), it is neither parsed nor held in
    /// memory a second time. <c>limits</c> tells the editor what the server takes, so it can refuse a file before the work is done.
    /// </summary>
    public static async Task WriteEditorAsync(Stream body, EditorData data, CancellationToken ct)
    {
        await using var json = new Utf8JsonWriter(body, Writer);
        json.WriteStartObject();
        json.WriteNumber("id", data.Id);
        json.WriteString("name", data.Name);
        json.WriteString("units", data.Units);
        json.WriteString("role", data.Role.ToString().ToLowerInvariant());
        json.WriteBoolean("canEdit", data.CanEdit);
        if (data.VersionId is { } version)
        {
            json.WriteNumber("versionId", version);
        }
        else
        {
            json.WriteNull("versionId");
        }

        json.WriteString("versionName", data.VersionName);
        json.WriteStartObject("limits");
        json.WriteNumber("content", StudioContent.MaxBytes);
        json.WriteNumber("features", StudioContent.MaxFeatures);
        json.WriteNumber("tabs", StudioService.MaxTabs);
        json.WriteEndObject();
        json.WriteStartArray("studios");
        foreach (var studio in data.Studios)
        {
            WriteStudio(json, studio);
            await json.FlushAsync(ct);
        }

        json.WriteEndArray();
        json.WriteEndObject();
        await json.FlushAsync(ct);
    }

    private static readonly JsonWriterOptions Writer = new() { Encoder = StudioLinks.Relaxed.Encoder };

    private static void WriteStudio(Utf8JsonWriter json, StudioData studio)
    {
        json.WriteStartObject();
        json.WriteNumber("id", studio.Id);
        json.WriteString("name", studio.Name);
        json.WriteNumber("position", studio.Position);
        json.WriteNumber("revision", studio.Revision);
        if (studio.Problem is not null)
        {
            // a tab of an old version this app cannot read: the page says so instead of showing an empty one
            json.WriteString("problem", Text.T("Versions.Unreadable", studio.Name));
        }

        json.WritePropertyName("content");
        json.WriteRawValue(studio.Content, skipInputValidation: true);
        json.WriteEndObject();
    }

    /// <summary>A step of the history for a script: what changed as data (<c>summary</c>) and as one line in the language of the person (<c>text</c>).</summary>
    private static object HistoryJson(HistoryRow r, CurrentUser me) => new
    {
        r.Id,
        r.StudioId,
        studio = r.StudioName,
        r.StudioDeleted,
        r.Revision,
        kind = r.Kind.ToString().ToLowerInvariant(),
        r.By,
        start = r.StartDate,
        date = r.SavedDate,
        text = DiffText.Line(r.Summary, r.Kind, at => Dates.Stamp(at, me.TimeZone)),
        details = r.Summary.Items.Select(i => new { text = DiffText.Short(i), values = i.Values.Select(v => DiffText.Value(v, DiffText.Scope(i))) }),
        r.Summary.More,
        r.Current,
    };

    private static IResult Answer(Outcome<StudioData> outcome)
    {
        if (outcome.NotAllowed)
        {
            return Results.NotFound();
        }

        if (!outcome.Ok)
        {
            return Results.Json(new { error = outcome.Error }, Json, statusCode: StatusCodes.Status422UnprocessableEntity);
        }

        return Results.Stream(
            async body =>
            {
                await using var json = new Utf8JsonWriter(body, Writer);
                WriteStudio(json, outcome.Value!);
                await json.FlushAsync();
            },
            "application/json");
    }

    /// <summary>413 with what the server takes and what was sent, both in bytes: the editor can say how much too large the Part Studio is.</summary>
    private static IResult TooLarge(long size)
        => Results.Json(new { error = StudioContent.TooLarge, limit = StudioContent.MaxBytes, size, message = Text.T("Studios.TooLarge", Megabytes(size), Megabytes(StudioContent.MaxBytes)) }, Json,
            statusCode: StatusCodes.Status413PayloadTooLarge);

    private static string Megabytes(long bytes) => (bytes / 1_000_000d).ToString("0.0", Languages.UiCulture(Languages.Current));

    /// <summary>The body of a save, or <c>null</c> with its size when no content of an allowed size can be in it.</summary>
    private static async Task<(byte[]? Body, long Size)> ReadBodyAsync(HttpRequest request, CancellationToken ct)
    {
        // the content and a little around it (the revision)
        const int max = StudioContent.MaxBytes + 1000;
        if (request.ContentLength > max)
        {
            return (null, request.ContentLength.Value);
        }

        using var buffer = new MemoryStream((int)(request.ContentLength ?? 0));
        var chunk = new byte[81920];
        int read;
        while ((read = await request.Body.ReadAsync(chunk, ct)) > 0)
        {
            buffer.Write(chunk, 0, read);
            if (buffer.Length > max)
            {
                return (null, buffer.Length);
            }
        }

        return (buffer.ToArray(), buffer.Length);
    }

    /// <summary>A change needs a signed-in person and the anti-forgery token of the page (another site cannot post with the cookie of a person).</summary>
    private static async ValueTask<object?> Antiforgery(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var http = context.HttpContext;
        if (http.User.Identity?.IsAuthenticated != true)
        {
            return Results.Unauthorized();
        }

        try
        {
            await http.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(http);
        }
        catch (AntiforgeryValidationException)
        {
            return Results.BadRequest();
        }

        return await next(context);
    }

    /// <summary>What a save sends: <c>{ "revision": 12, "content": { ... } }</c>. The content stays the text the browser wrote.</summary>
    public sealed record SaveRequest(long Revision, string Content)
    {
        public static SaveRequest? Read(byte[] body)
        {
            try
            {
                using var document = JsonDocument.Parse(body);
                var root = document.RootElement;
                return root.ValueKind == JsonValueKind.Object && root.TryGetProperty("revision", out var revision) && revision.ValueKind == JsonValueKind.Number && revision.TryGetInt64(out var number)
                    ? new SaveRequest(number, root.TryGetProperty("content", out var content) ? content.GetRawText() : string.Empty)
                    : null;
            }
            catch (Exception ex) when (ex is JsonException or InvalidOperationException)
            {
                // the second one: bytes that are no UTF-8
                return null;
            }
        }
    }

    /// <summary>A name; when a tab is added also its kind: null (a Part Studio), "drawing" or "assembly".</summary>
    public sealed record NameRequest(string? Name, string? Kind = null);

    public sealed record MoveRequest(int Step);

    public sealed record VersionRequest(string? Name, string? Description);
}
