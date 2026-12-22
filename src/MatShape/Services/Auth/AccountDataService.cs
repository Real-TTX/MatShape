using System.Text.Json;
using System.Text.Json.Serialization;
using MatShape.Data;
using MatShape.Services.Models;
using Microsoft.EntityFrameworkCore;

namespace MatShape.Services.Auth;

/// <summary>
/// The data of a person under the GDPR: the export of everything that is about them (Art. 15 and 20, a JSON file), and the erasure of the account (Art. 17).
/// <para>
/// The export holds the account and its settings, the folders of the person, the models the person owns with everything in them, also the ones in the trash (every Part Studio and version, the
/// steps of the history with what each of them changed, the people the model is shared with), the models shared with them (name, role and what they changed there) and the sessions (and
/// whether the account is linked with a person of MatIdentity). No secret: no password hash, no token of a session or of a link, no ID token. The pictures of the list are left out (they
/// are made from the content), and so are the full states behind the steps of the history. It is written model by model: a large one must not fill the memory of the server.
/// </para>
/// <para>
/// The erasure deletes for good (the account is not just hidden, and nothing goes to the trash): the models the person owns with everything in them, what anybody asked the AI about them,
/// their folders, memberships and sessions. What they changed in a model of somebody else stays there, also in its history, without their name (the audit columns are cleared).
/// </para>
/// </summary>
public sealed class AccountDataService(AppDbContext db, MatPlatform.MatAccess? people = null)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Converters = { new JsonStringEnumConverter() },
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    /// <summary>Writes the export as JSON (UTF-8).</summary>
    public async Task ExportAsync(long userId, Stream to, CancellationToken ct = default)
    {
        var user = await db.Users.AsNoTracking().FirstAsync(u => u.Id == userId, ct);
        await using var json = new Utf8JsonWriter(to, new JsonWriterOptions { Indented = true, Encoder = StudioLinks.Relaxed.Encoder });
        json.WriteStartObject();
        json.WriteString("format", "MatShape export 1");
        json.WriteString("exportedAt", DateTime.UtcNow);
        Write(json, "account", new
        {
            user.Email,
            user.DisplayName,
            user.Role,
            user.TimeZone,
            user.Language,
            user.Theme,
            user.Scheme,
            user.DefaultUnits,
            user.MailOnShare,
            user.CreateDate,
            user.LastLoginDate,
            LinkedWithMatIdentity = user.ExternalSubject != null,
        });
        Write(json, "folders", await db.Folders.AsNoTracking().Where(f => f.OwnerId == userId).OrderBy(f => f.Id).Select(f => new { f.Id, f.Name, f.ParentId, f.CreateDate }).ToListAsync(ct));

        json.WriteStartArray("models");
        foreach (var id in await db.Models.IgnoreQueryFilters().Where(d => d.OwnerId == userId).OrderBy(d => d.Id).Select(d => d.Id).ToListAsync(ct))
        {
            await WriteModelAsync(json, id, ct);
        }

        json.WriteEndArray();

        var shared = await db.ModelMembers.AsNoTracking().Where(m => m.UserId == userId).Select(m => new { m.ModelId, m.Model!.Name, m.Role, m.CreateDate, m.FolderId }).ToListAsync(ct);
        var sharedIds = shared.Select(s => s.ModelId).ToList();
        var changes = await db.StudioChanges.AsNoTracking().Where(c => c.UserId == userId && sharedIds.Contains(c.ModelId)).OrderBy(c => c.Id)
            .Select(c => new { c.ModelId, c.SavedDate, c.Kind, c.Summary }).ToListAsync(ct);
        Write(json, "sharedWithYou", shared.Select(s => new
        {
            s.Name,
            s.Role,
            Since = s.CreateDate,
            s.FolderId,
            YourChanges = changes.Where(c => c.ModelId == s.ModelId).Select(c => new { Date = c.SavedDate, c.Kind, Changes = JsonSerializer.Deserialize<JsonElement>(c.Summary) }).ToList(),
        }).ToList());
        Write(json, "aiRequests", await db.AiRuns.AsNoTracking().Where(r => r.UserId == userId).OrderBy(r => r.Id)
            .Select(r => new { r.StartDate, r.Action, r.Status, r.Prompt, r.ProfileName, r.Model, Tokens = r.PromptTokens + r.CompletionTokens }).ToListAsync(ct));
        Write(json, "sessions", await db.Sessions.AsNoTracking().Where(s => s.UserId == userId)
            .Select(s => new { s.CreateDate, s.LastSeenDate, s.ExpiresDate, s.IsRevoked, s.UserAgent, s.IpAddress }).ToListAsync(ct));
        json.WriteEndObject();
        await json.FlushAsync(ct);
    }

    /// <summary>One model of the person; its contents go into the file as they are in the database, one after the other.</summary>
    private async Task WriteModelAsync(Utf8JsonWriter json, long modelId, CancellationToken ct)
    {
        var model = await db.Models.IgnoreQueryFilters().AsNoTracking().FirstAsync(d => d.Id == modelId, ct);
        json.WriteStartObject();
        json.WriteNumber("id", model.Id);
        json.WriteString("name", model.Name);
        Write(json, "folderId", model.FolderId);
        json.WriteString("description", model.Description);
        json.WriteString("units", model.Units);
        Write(json, "linkMode", model.LinkMode);
        json.WriteString("createDate", model.CreateDate);
        json.WriteString("updateDate", model.UpdateDate);
        if (model.UpdateState == SoftEntity.Deleted)
        {
            json.WriteBoolean("deleted", true);
        }

        Write(json, "members", await db.ModelMembers.AsNoTracking().Where(m => m.ModelId == modelId).Select(m => new { Name = m.User!.DisplayName, m.Role }).ToListAsync(ct));

        json.WriteStartArray("partStudios");
        foreach (var id in await db.PartStudios.Where(s => s.ModelId == modelId).OrderBy(s => s.Position).ThenBy(s => s.Id).Select(s => s.Id).ToListAsync(ct))
        {
            var studio = await db.PartStudios.AsNoTracking().FirstAsync(s => s.Id == id, ct);
            json.WriteStartObject();
            json.WriteNumber("id", studio.Id);
            json.WriteString("name", studio.Name);
            json.WriteNumber("revision", studio.Revision);
            json.WriteString("updateDate", studio.UpdateDate);
            json.WritePropertyName("content");
            json.WriteRawValue(studio.Content);
            json.WriteEndObject();
            await json.FlushAsync(ct);
        }

        json.WriteEndArray();
        json.WriteStartArray("versions");
        foreach (var id in await db.ModelVersions.Where(v => v.ModelId == modelId).OrderBy(v => v.Id).Select(v => v.Id).ToListAsync(ct))
        {
            var version = await db.ModelVersions.AsNoTracking().FirstAsync(v => v.Id == id, ct);
            json.WriteStartObject();
            json.WriteString("name", version.Name);
            json.WriteString("description", version.Description);
            json.WriteString("createDate", version.CreateDate);
            json.WritePropertyName("content");
            json.WriteRawValue(version.Content);
            json.WriteEndObject();
            await json.FlushAsync(ct);
        }

        json.WriteEndArray();
        json.WriteStartArray("history");
        await foreach (var step in db.StudioChanges.AsNoTracking().Where(c => c.ModelId == modelId).OrderBy(c => c.Id)
            .Select(c => new { c.StudioId, c.Revision, c.Kind, c.SavedDate, By = db.Users.Where(u => u.Id == c.UserId).Select(u => u.DisplayName).FirstOrDefault(), c.Summary }).AsAsyncEnumerable().WithCancellation(ct))
        {
            json.WriteStartObject();
            json.WriteNumber("partStudio", step.StudioId);
            json.WriteNumber("revision", step.Revision);
            Write(json, "kind", step.Kind);
            json.WriteString("date", step.SavedDate);
            json.WriteString("by", step.By);
            json.WritePropertyName("changes");
            json.WriteRawValue(step.Summary);
            json.WriteEndObject();
        }

        json.WriteEndArray();
        json.WriteEndObject();
        await json.FlushAsync(ct);
    }

    private static void Write<T>(Utf8JsonWriter json, string name, T value)
    {
        // not Serialize(json, ...): it flushes the writer at once, and the answer of a request must not be written synchronously
        json.WritePropertyName(name);
        JsonSerializer.SerializeToElement(value, Json).WriteTo(json);
    }

    /// <summary>Erases the account for good (see the class). The caller checks the password and that it is not the last administrator.</summary>
    public async Task EraseAsync(long userId, CancellationToken ct = default)
    {
        var subject = await db.Users.IgnoreQueryFilters().Where(u => u.Id == userId).Select(u => u.ExternalSubject).FirstOrDefaultAsync(ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);

        // what the person changed in other people's models stays, without their name
        await db.PartStudios.IgnoreQueryFilters().Where(s => s.CreateUserId == userId).ExecuteUpdateAsync(s => s.SetProperty(x => x.CreateUserId, (long?)null), ct);
        await db.PartStudios.IgnoreQueryFilters().Where(s => s.UpdateUserId == userId).ExecuteUpdateAsync(s => s.SetProperty(x => x.UpdateUserId, (long?)null), ct);
        await db.ModelVersions.Where(v => v.CreateUserId == userId).ExecuteUpdateAsync(s => s.SetProperty(x => x.CreateUserId, (long?)null), ct);
        await db.ModelVersions.Where(v => v.UpdateUserId == userId).ExecuteUpdateAsync(s => s.SetProperty(x => x.UpdateUserId, (long?)null), ct);
        await db.StudioChanges.Where(c => c.UserId == userId || c.CreateUserId == userId || c.UpdateUserId == userId).ExecuteUpdateAsync(s => s
            .SetProperty(x => x.UserId, x => x.UserId == userId ? null : x.UserId)
            .SetProperty(x => x.CreateUserId, x => x.CreateUserId == userId ? null : x.CreateUserId)
            .SetProperty(x => x.UpdateUserId, x => x.UpdateUserId == userId ? null : x.UpdateUserId), ct);
        await db.Models.IgnoreQueryFilters().Where(d => d.UpdateUserId == userId && d.OwnerId != userId).ExecuteUpdateAsync(s => s.SetProperty(x => x.UpdateUserId, (long?)null), ct);

        // the requests to the AI (with what was sent) go with the account, and what others asked about its models with the models
        await db.AiRuns.Where(r => r.UserId == userId).ExecuteDeleteAsync(ct);
        await ModelService.RemoveForGoodAsync(db, db.Models.IgnoreQueryFilters().Where(d => d.OwnerId == userId), ct);

        // the account: the database deletes its sessions, its folders and its memberships with it
        await db.Users.IgnoreQueryFilters().Where(u => u.Id == userId).ExecuteDeleteAsync(ct);
        await tx.CommitAsync(ct);

        // what MatIdentity said about the person at the last sign-in is a file beside the database (after the commit, and also when the browser is gone by now)
        if (subject is not null && people is not null)
        {
            await people.ForgetAsync(subject, CancellationToken.None);
        }
    }

    /// <summary>Is the person the last active administrator (who must not go, or nobody can run the installation)?</summary>
    public async Task<bool> IsLastAdminAsync(long userId)
        => await db.Users.AnyAsync(u => u.Id == userId && u.Role == UserRole.Admin && u.IsActive)
           && !await db.Users.AnyAsync(u => u.Id != userId && u.Role == UserRole.Admin && u.IsActive);
}
