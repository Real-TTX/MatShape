using System.Net;
using System.Text;
using System.Text.Json;
using MatShape.Data;
using MatShape.Services;
using MatShape.Services.Mail;
using MatShape.Services.Models;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;

namespace MatShape.Tests.Platform;

/// <summary>
/// The addresses of the editor and the pages of a model in the whole app: what a save answers (also when it is too large), the limits the editor is told, the history and the versions over
/// HTTP, who gets a 404, the anti-forgery token – and the pages Verlauf, Papierkorb and the comparison.
/// </summary>
[Collection(AppCollection.Name)]
public sealed partial class EditorApiTests(MatShapeFactory site) : IClassFixture<MatShapeFactory>
{
    private static string Width(string value) => $$$"""{"format":2,"features":[{"id":"v","type":"variable","name":"Width","params":{"name":"w","value":"{{{value}}}"}}],"parts":{},"rollback":null}""";

    [DbFact]
    public async Task The_editor_is_told_the_limits_and_a_content_above_answers_413_with_them()
    {
        var (browser, token, model, studio) = await OpenAsync("Limits");
        var data = await JsonAsync(await browser.GetAsync($"/live/models/{model}"));
        Assert.Equal(StudioContent.MaxBytes, data.GetProperty("limits").GetProperty("content").GetInt32());
        Assert.Equal(StudioContent.MaxFeatures, data.GetProperty("limits").GetProperty("features").GetInt32());
        Assert.Equal(StudioService.MaxTabs, data.GetProperty("limits").GetProperty("tabs").GetInt32());
        Assert.Equal(("owner", true, JsonValueKind.Null), (data.GetProperty("role").GetString(), data.GetProperty("canEdit").GetBoolean(), data.GetProperty("versionId").ValueKind));
        var tab = data.GetProperty("studios")[0];
        Assert.Equal(2, tab.GetProperty("content").GetProperty("format").GetInt32());
        Assert.False(tab.TryGetProperty("problem", out _));

        // a little too large (read, then refused) and far too large (refused by its length)
        foreach (var extra in new[] { 10, 5_000_000 })
        {
            var content = "{\"features\":[],\"note\":\"" + new string('x', StudioContent.MaxBytes + extra) + "\"}";
            var answer = await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, $"{{\"revision\":0,\"content\":{content}}}");
            Assert.Equal(HttpStatusCode.RequestEntityTooLarge, answer.StatusCode);
            var body = await JsonAsync(answer, HttpStatusCode.RequestEntityTooLarge);
            Assert.Equal(StudioContent.TooLarge, body.GetProperty("error").GetString());
            Assert.Equal(StudioContent.MaxBytes, body.GetProperty("limit").GetInt32());
            Assert.True(body.GetProperty("size").GetInt64() > StudioContent.MaxBytes);
            Assert.Contains("12", body.GetProperty("message").GetString());
        }
    }

    [DbFact]
    public async Task A_save_needs_the_token_and_the_newest_revision()
    {
        var (browser, token, _, studio) = await OpenAsync("Save");
        var body = $"{{\"revision\":0,\"content\":{Width("a+b")}}}";
        Assert.Equal(HttpStatusCode.BadRequest, (await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", null, body)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await new Browser(site).JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, body)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, "{\"revision\":")).StatusCode);
        Assert.Equal(1, (await JsonAsync(await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, body))).GetProperty("revision").GetInt64());

        // from an old revision: 409 with the content there is
        var conflict = await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, $"{{\"revision\":0,\"content\":{Width("other")}}}");
        var there = await JsonAsync(conflict, HttpStatusCode.Conflict);
        Assert.Equal((1, "a+b"), (there.GetProperty("revision").GetInt32(), there.GetProperty("content").GetProperty("features")[0].GetProperty("params").GetProperty("value").GetString()));

        // what the server does not know is refused with the reason
        var wrong = await JsonAsync(await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, "{\"revision\":1,\"content\":{\"features\":[{\"id\":\"x\",\"type\":\"hologram\"}]}}"), HttpStatusCode.UnprocessableEntity);
        Assert.Contains("unknown type", wrong.GetProperty("error").GetString());
    }

    [DbFact]
    public async Task The_addresses_of_the_documents_lead_to_the_models()
    {
        var (browser, token, model, studio) = await OpenAsync("Old addresses");
        foreach (var (old, now) in new[]
        {
            ("/Documents", "/Models"), ($"/Documents/Studio/{model}?a=1", $"/Models/Studio/{model}?a=1"), ($"/Documents/Version?documentId={model}&id=9", $"/Models/Version?modelId={model}&id=9"),
        })
        {
            var answer = await browser.GetAsync(old);
            Assert.Equal((HttpStatusCode.Redirect, now), (answer.StatusCode, answer.Headers.Location?.ToString())); // not for good: a browser would keep that
        }

        // a page that stayed open over the update: it saves, and a Part Studio it adds follows the rules it knows
        Assert.Equal(1, (await JsonAsync(await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, $"{{\"revision\":0,\"content\":{Width("1")}}}"))).GetProperty("revision").GetInt64());
        async Task<JsonElement> AddedAsync(string address)
        {
            var id = (await JsonAsync(await browser.JsonAsync(HttpMethod.Post, address, token, """{"name":"New"}"""))).GetProperty("id").GetInt64();
            return (await JsonAsync(await browser.GetAsync($"/live/models/{model}"))).GetProperty("studios").EnumerateArray().Single(s => s.GetProperty("id").GetInt64() == id).GetProperty("content");
        }

        Assert.False((await AddedAsync($"/live/documents/{model}/studios")).TryGetProperty("format", out _));
        Assert.Equal(2, (await AddedAsync($"/live/models/{model}/studios")).GetProperty("format").GetInt32());
    }

    [DbFact]
    public async Task Erasing_an_account_forgets_what_MatIdentity_said_about_the_person()
    {
        using var scope = site.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var people = scope.ServiceProvider.GetRequiredService<global::MatPlatform.MatAccess>();
        var (user, error) = await scope.ServiceProvider.GetRequiredService<MatShape.Services.AccountService>().RegisterAsync("gone@example.com", "Gone", "Start12345");
        Assert.True(user is not null, error?.Message);
        user!.ExternalSubject = "sub-gone";
        await db.SaveChangesAsync();
        await people.RememberAsync(new global::MatPlatform.MatIdentityPerson("sub-gone", null, null, null, "user", null, new System.Security.Claims.ClaimsPrincipal()));
        await people.RememberAsync(new global::MatPlatform.MatIdentityPerson("sub-stays", null, null, null, "user", null, new System.Security.Claims.ClaimsPrincipal()));
        Assert.NotNull(await people.GetAsync("sub-gone"));
        await scope.ServiceProvider.GetRequiredService<MatShape.Services.Auth.AccountDataService>().EraseAsync(user.Id);
        Assert.Null(await people.GetAsync("sub-gone"));
        Assert.NotNull(await people.GetAsync("sub-stays"));
    }

    [DbFact]
    public async Task The_question_for_the_revision_names_the_tabs_there_are()
    {
        var (browser, token, model, studio) = await OpenAsync("Tabs");
        async Task<(string, string)[]> TabsAsync() => [.. (await JsonAsync(await browser.GetAsync($"/live/studios/{studio}/revision"))).GetProperty("tabs").EnumerateArray().Select(x => ($"{x.GetProperty("id").GetInt64()}", x.GetProperty("name").GetString()!))];
        var first = Assert.Single(await TabsAsync());
        Assert.Equal($"{studio}", first.Item1);

        // added, renamed, moved, deleted: seen by whoever asks for another tab
        var added = (await JsonAsync(await browser.JsonAsync(HttpMethod.Post, $"/live/models/{model}/studios", token, """{"name":"Lid"}"""))).GetProperty("id").GetInt64();
        Assert.Equal([first, ($"{added}", "Lid")], await TabsAsync());
        Assert.True((await browser.JsonAsync(HttpMethod.Patch, $"/live/studios/{added}", token, """{"name":"Cover"}""")).IsSuccessStatusCode);
        Assert.True((await browser.JsonAsync(HttpMethod.Post, $"/live/studios/{added}/move", token, """{"step":-1}""")).IsSuccessStatusCode);
        Assert.Equal([($"{added}", "Cover"), first], await TabsAsync());
        Assert.True((await browser.JsonAsync(HttpMethod.Delete, $"/live/studios/{added}", token, "{}")).IsSuccessStatusCode);
        Assert.Equal([first], await TabsAsync());
    }

    [DbFact]
    public async Task The_history_over_HTTP_and_nothing_of_it_with_the_link()
    {
        var (browser, token, model, studio) = await OpenAsync("History");
        foreach (var (revision, value) in new[] { (0, "10"), (1, "20") })
        {
            await JsonAsync(await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, $"{{\"revision\":{revision},\"content\":{Width(value)}}}"));
        }

        var list = await JsonAsync(await browser.GetAsync($"/live/models/{model}/history?page=1&size=1"));
        Assert.Equal((2, 1, true), (list.GetProperty("total").GetInt32(), list.GetProperty("size").GetInt32(), list.GetProperty("more").GetBoolean()));
        var step = list.GetProperty("items")[0];
        Assert.Equal(("edit", 2, true, studio), (step.GetProperty("kind").GetString(), step.GetProperty("revision").GetInt32(), step.GetProperty("current").GetBoolean(), step.GetProperty("studioId").GetInt64()));
        Assert.Contains("Width", step.GetProperty("text").GetString());
        Assert.Equal(1, step.GetProperty("details").GetArrayLength());
        var start = (await JsonAsync(await browser.GetAsync($"/live/models/{model}/history?studio={studio}"))).GetProperty("items")[1];
        Assert.Equal("start", start.GetProperty("kind").GetString());

        var id = start.GetProperty("id").GetInt64();
        var state = await JsonAsync(await browser.GetAsync($"/live/models/{model}/history/{id}"));
        Assert.Equal(0, state.GetProperty("content").GetProperty("features").GetArrayLength());
        Assert.Equal(HttpStatusCode.BadRequest, (await browser.JsonAsync(HttpMethod.Post, $"/live/models/{model}/history/{id}/restore", null)).StatusCode);
        var restored = await JsonAsync(await browser.JsonAsync(HttpMethod.Post, $"/live/models/{model}/history/{id}/restore", token));
        Assert.Equal((studio, 3, 0), (restored.GetProperty("id").GetInt64(), restored.GetProperty("revision").GetInt32(), restored.GetProperty("content").GetProperty("features").GetArrayLength()));
        Assert.Equal(HttpStatusCode.NotFound, (await browser.JsonAsync(HttpMethod.Post, $"/live/models/{model}/history/4711/restore", token)).StatusCode);

        // the view of the state: read-only, with tabs of its own
        var view = await JsonAsync(await browser.GetAsync($"/live/models/{model}?v=-{id}"));
        Assert.Equal((false, -id, -studio), (view.GetProperty("canEdit").GetBoolean(), view.GetProperty("versionId").GetInt64(), view.GetProperty("studios")[0].GetProperty("id").GetInt64()));

        // with the link: the model, but no history and no versions
        string link;
        using (var scope = site.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await db.Models.Where(m => m.Id == model).ExecuteUpdateAsync(s => s.SetProperty(m => m.LinkMode, LinkMode.View));
            link = (await db.Models.Where(m => m.Id == model).Select(m => m.ShareToken).SingleAsync()).ToString();
        }

        var guest = new Browser(site);
        var seen = await JsonAsync(await guest.GetAsync($"/live/models/{model}?t={link}"));
        Assert.Equal("viewer", seen.GetProperty("role").GetString());
        Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync($"/live/models/{model}?t={link}&v=-{id}")).StatusCode);
        foreach (var path in new[] { "history", $"history/{id}", "versions" })
        {
            var answer = await guest.GetAsync($"/live/models/{model}/{path}?t={link}");
            Assert.True(answer.StatusCode is HttpStatusCode.Redirect or HttpStatusCode.Unauthorized or HttpStatusCode.NotFound, $"{path} answered {(int)answer.StatusCode}");
        }
    }

    /// <summary>What the database cannot keep and pages that do not exist: an answer, not an error of the server.</summary>
    [DbFact]
    public async Task Nothing_that_is_asked_ends_in_an_error_of_the_server()
    {
        var (browser, token, model, studio) = await OpenAsync("Odd");
        foreach (var content in new[] { """{"features":[{"id":"a","type":"variable","name":"x\ud83d"}]}""", """{"features":[{"id":"a","type":"variable","params":{"value":1e200000}}]}""", """{"features":[],"\u0000":1}""" })
        {
            var answer = await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, $"{{\"revision\":0,\"content\":{content}}}");
            Assert.True(answer.StatusCode == HttpStatusCode.UnprocessableEntity, $"{content} answered {(int)answer.StatusCode}: {await Browser.ReasonAsync(answer)}");
        }

        foreach (var path in new[]
                 {
                     $"/live/models/{model}/history?page=99999999&size=200", $"/live/models/{model}/history?page=-5&size=-1", "/Models?page=999999999", "/Models/Trash?page=999999999", $"/Models/History?id={model}&page=999999999",
                     $"/Models/Versions?id={model}&page=999999999", "/Admin/Users?page=999999999", "/Admin/Ai/Runs?page=999999999",
                     "/Models?q=%00", $"/Models/Versions?id={model}&q=a%00", "/Admin/Users?q=%00", "/Admin/Ai/Runs?q=a%00b",
                 })
        {
            var answer = await browser.GetAsync(path);
            Assert.True(answer.StatusCode == HttpStatusCode.OK, $"{path} answered {(int)answer.StatusCode}: {await Browser.ReasonAsync(answer)}");
        }

        // the character 0 falls out of a text, half a character is no text
        const string odd = """{"name":"a\u0000b","description":"\u0000","prompt":"\u0000","content":{"features":[]}}""";
        foreach (var (method, path) in new[] { (HttpMethod.Patch, $"/live/studios/{studio}"), (HttpMethod.Post, $"/live/models/{model}/studios"), (HttpMethod.Post, $"/live/models/{model}/versions"), (HttpMethod.Post, $"/live/studios/{studio}/ai") })
        {
            foreach (var (body, allowed) in new[] { (odd, new[] { 200, 422 }), ("""{"name":"a\ud83d","prompt":"\ud83d","content":{"features":[]}}""", [400]) })
            {
                var answer = await browser.JsonAsync(method, path, token, body);
                Assert.True(allowed.Contains((int)answer.StatusCode), $"{method} {path} {body} answered {(int)answer.StatusCode}: {await Browser.ReasonAsync(answer)}");
            }
        }

        Assert.Equal("ab", (await JsonAsync(await browser.GetAsync($"/live/models/{model}"))).GetProperty("studios")[0].GetProperty("name").GetString());
        foreach (var (path, form) in new (string, Dictionary<string, string>)[] { ("/Models/Edit", new() { ["Name"] = "a\0b", ["Units"] = "mm" }), ($"/Models/Members?handler=Add&id={model}", new() { ["Email"] = "a\0@example.com", ["Role"] = "Viewer" }) })
        {
            var answer = await browser.PostAsync(path, new(form) { ["__RequestVerificationToken"] = token });
            Assert.True((int)answer.StatusCode < 500, $"{path} answered {(int)answer.StatusCode}: {await Browser.ReasonAsync(answer)}");
        }
    }

    /// <summary>
    /// Every form with texts far longer than the database keeps, made of characters of two halves: cut to size or refused with a sentence, never an error of the server. (The fields of the
    /// pages have a maxlength; a script, a paste into an old page or a password manager does not ask for it.)
    /// </summary>
    [DbFact]
    public async Task Texts_that_are_too_long_are_no_error_of_the_server()
    {
        var (browser, token, model, studio) = await OpenAsync("Long");
        var text = "x" + string.Concat(Enumerable.Repeat("\U0001F600", 2500));
        var address = "https://example.com/" + new string('a', 5000);
        var failed = new List<string>();
        foreach (var (path, form) in new (string, Dictionary<string, string>)[]
                 {
                     ("/Models/Edit", new() { ["Name"] = text, ["Description"] = text, ["Units"] = text }), ("/Models/Edit", new() { ["Name"] = "ok", ["Description"] = text, ["Units"] = "mm" }), ("/Models/Edit", new() { ["Name"] = text, ["Units"] = "mm" }),
                     ($"/Models/Members?handler=Add&id={model}", new() { ["Email"] = text + "@example.com", ["NewRole"] = "Editor" }), ($"/Models/Share?id={model}", new() { ["Mode"] = text }),
                     ($"/Models/Version?modelId={model}", new() { ["Name"] = text, ["Description"] = text }), ($"/Models/Version?modelId={model}", new() { ["Name"] = "V", ["Description"] = text }), ("/Models/Folder", new() { ["Name"] = text }),
                     ("/Account", new() { ["DisplayName"] = text, ["Language"] = "en", ["TimeZone"] = "Europe/Berlin", ["DefaultUnits"] = "mm", ["Scheme"] = "standard" }),
                     ("/Account", new() { ["DisplayName"] = "Administrator", ["Language"] = text, ["TimeZone"] = text, ["DefaultUnits"] = text, ["Scheme"] = text }), ("/Account?handler=Theme", new() { ["theme"] = text }),
                     ("/Admin/System", new() { ["RegistrationOpen"] = "true", ["PublicUrl"] = address }), ("/Admin/System", new() { ["RegistrationOpen"] = "true", ["PublicUrl"] = "" }),
                     ("/Account/Register", new() { ["DisplayName"] = text, ["Email"] = "long2@example.com", ["Password"] = "Correct-Horse-Battery" }), ("/Admin/System", new() { ["RegistrationOpen"] = "false", ["PublicUrl"] = "" }),
                     ("/Admin/Users/Edit", new() { ["DisplayName"] = text, ["Email"] = "long@example.com", ["Role"] = "User", ["IsActive"] = "true", ["Password"] = "Correct-Horse-Battery" }),
                     ("/Admin/Users/Edit", new() { ["DisplayName"] = "Long", ["Email"] = text + "@example.com", ["Role"] = "User", ["IsActive"] = "true", ["Password"] = "Correct-Horse-Battery" }),
                     ("/Admin/Ai", new() { ["Enabled"] = "true", ["Instruction"] = text }), ("/Admin/Ai/Mesh", new() { ["Enabled"] = "true", ["BaseUrl"] = address, ["Model"] = "latest" }),
                     ("/Admin/Ai/Profiles/Edit", new() { ["Name"] = "Long 1", ["Provider"] = "OpenAiCompatible", ["BaseUrl"] = address, ["Model"] = "m" }),
                     ("/Admin/Ai/Profiles/Edit", new() { ["Name"] = "Long 2", ["Provider"] = "OpenAiCompatible", ["BaseUrl"] = "https://example.com", ["Model"] = text }),
                     ("/Admin/Ai/Profiles/Edit", new() { ["Name"] = "Long 3", ["Provider"] = "OpenAiCompatible", ["BaseUrl"] = "https://example.com", ["Model"] = "m", ["Note"] = text }),
                     ("/Admin/Ai/Profiles/Edit", new() { ["Name"] = text, ["Provider"] = "OpenAiCompatible", ["BaseUrl"] = "https://example.com", ["Model"] = "m" }),
                 })
        {
            var answer = await browser.PostAsync(path, new(form) { ["__RequestVerificationToken"] = token });
            if ((int)answer.StatusCode >= 500)
            {
                failed.Add($"{path} {string.Join(",", form.Where(f => f.Value.Length > 1000).Select(f => f.Key))}: {(await Browser.ReasonAsync(answer)).Split('\n')[0]}");
            }
        }

        foreach (var (method, path) in new[] { (HttpMethod.Patch, $"/live/studios/{studio}"), (HttpMethod.Post, $"/live/models/{model}/studios"), (HttpMethod.Post, $"/live/models/{model}/versions"), (HttpMethod.Post, $"/live/studios/{studio}/ai"), (HttpMethod.Post, $"/live/studios/{studio}/ai/mesh") })
        {
            var answer = await browser.JsonAsync(method, path, token, JsonSerializer.Serialize(new { name = text, description = text, prompt = text, kind = "text", content = new { features = Array.Empty<object>() } }));
            if ((int)answer.StatusCode >= 500)
            {
                failed.Add($"{method} {path}: {(await Browser.ReasonAsync(answer)).Split('\n')[0]}");
            }
        }

        Assert.True(failed.Count == 0, string.Join('\n', failed));
    }

    /// <summary>A link or a list from before to a version that was deleted, or to a step the history no longer has: the list with a word about it, not an editor that says the model is gone.</summary>
    [DbFact]
    public async Task A_version_that_is_gone_leads_to_the_list()
    {
        var (browser, _, model, _) = await OpenAsync("Gone");
        var (_, _, other, _) = await OpenAsync("Other");
        using var scope = site.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var owner = await db.Models.Where(m => m.Id == model).Select(m => m.OwnerId).SingleAsync();
        var mine = (await VersionService.CreateAsync(db, owner, model, "V1", null)).Value!.Id;
        var others = (await VersionService.CreateAsync(db, owner, other, "V1", null)).Value!.Id;
        Assert.Equal(HttpStatusCode.OK, (await browser.GetAsync($"/Models/Studio/{model}?version={mine}")).StatusCode);
        foreach (var (version, list) in new[] { (999999L, "Versions"), (others, "Versions"), (-999999L, "History") })
        {
            var answer = await browser.GetAsync($"/Models/Studio/{model}?version={version}");
            Assert.Equal((HttpStatusCode.Redirect, $"/Models/{list}?id={model}"), (answer.StatusCode, answer.Headers.Location?.ToString()));
            Assert.Contains("data-tone=\"danger\"", await PageAsync(browser, $"/Models/{list}?id={model}"), StringComparison.Ordinal);
        }
    }

    /// <summary>The buttons "test" and "make active" stand under a form: they mean what is typed in it, not what was saved before.</summary>
    [DbFact]
    public async Task Testing_an_AI_connection_takes_what_is_typed()
    {
        var (browser, token, _, _) = await OpenAsync("Ai");
        using var scope = site.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        async Task<HttpResponseMessage> Send(string path, string model) => await browser.PostAsync(path, new()
        {
            ["__RequestVerificationToken"] = token, ["Name"] = "Typed", ["Provider"] = "OpenAiCompatible", ["Preset"] = "custom", ["BaseUrl"] = "http://127.0.0.1:9/v1", ["Model"] = model,
        });

        Assert.Equal(HttpStatusCode.Redirect, (await Send("/Admin/Ai/Profiles/Edit", "first")).StatusCode);
        var id = await db.AiProfiles.Where(p => p.Name == "Typed").Select(p => p.Id).SingleAsync();
        async Task<string> Saved() => await db.AiProfiles.Where(p => p.Id == id).Select(p => p.Model).SingleAsync();

        var tested = await Send($"/Admin/Ai/Profiles/Edit?handler=Test&id={id}", "second");
        Assert.Equal(HttpStatusCode.OK, tested.StatusCode);
        Assert.Equal("second", await Saved());
        Assert.Contains("value=\"second\"", await tested.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.Redirect, (await Send($"/Admin/Ai/Profiles/Edit?handler=Activate&id={id}", "third")).StatusCode);
        Assert.Equal("third", await Saved());

        // what cannot be saved is neither tested nor made active
        Assert.Contains("data-validation-summary", await (await Send($"/Admin/Ai/Profiles/Edit?handler=Test&id={id}", "")).Content.ReadAsStringAsync(), StringComparison.Ordinal);
        Assert.Equal("third", await Saved());

        var mesh = await browser.PostAsync("/Admin/Ai/Mesh?handler=Test", new() { ["__RequestVerificationToken"] = token, ["Enabled"] = "true", ["BaseUrl"] = "http://127.0.0.1:9", ["Model"] = "meshy-6", ["Polycount"] = "5000" });
        Assert.Equal(HttpStatusCode.OK, mesh.StatusCode);
        Assert.Equal(("http://127.0.0.1:9", "meshy-6"), await MatShape.Services.Ai.AiSettings.LoadAsync(db) is { Mesh: var m } ? (m.BaseUrl, m.Model) : default);
    }

    /// <summary>The same request twice in the same moment (two windows, a line that repeats it): the second one gets the sentence for "already there", not an error of the server.</summary>
    [DbFact]
    public async Task The_same_at_the_same_moment_is_no_error()
    {
        var (_, _, model, _) = await OpenAsync("Twice");
        async Task<T[]> AtOnceAsync<T>(Func<IServiceProvider, Task<T>> run) => await Task.WhenAll(Enumerable.Range(0, 6).Select(async _ =>
        {
            using var scope = site.Services.CreateScope();
            return await run(scope.ServiceProvider);
        }));

        var accounts = await AtOnceAsync(s => s.GetRequiredService<AccountService>().RegisterAsync("twice@example.com", "Twice", "Start12345"));
        Assert.Single(accounts, a => a.User is not null);
        Assert.Equal(5, accounts.Count(a => a.Error is { Field: "Email" }));

        using var scope = site.Services.CreateScope();
        var owner = await scope.ServiceProvider.GetRequiredService<AppDbContext>().Models.Where(m => m.Id == model).Select(m => m.OwnerId).SingleAsync();
        var members = await AtOnceAsync(s => ModelService.AddMemberAsync(s.GetRequiredService<AppDbContext>(), owner, model, "twice@example.com", ModelRole.Editor));
        Assert.Single(members, m => m.Ok);
        Assert.Equal(5, members.Count(m => m.Error is { Length: > 0 }));
    }

    /// <summary>A size without a unit means the unit of the model, so another unit makes a plate of 10 mm one of 10 in: that is asked first, except where there is nothing to resize.</summary>
    [DbFact]
    public async Task Another_unit_is_asked_for_when_it_changes_the_parts()
    {
        var (browser, token, model, studio) = await OpenAsync("Units");
        async Task<HttpResponseMessage> Save(string units, string? confirmed = null)
            => await browser.PostAsync($"/Models/Edit?id={model}", new() { ["__RequestVerificationToken"] = token, ["Name"] = "Units", ["Units"] = units, ["UnitsConfirmed"] = confirmed ?? string.Empty });
        async Task<string?> Units() => (await JsonAsync(await browser.GetAsync($"/live/models/{model}"))).GetProperty("units").GetString();

        Assert.Equal(HttpStatusCode.Redirect, (await Save("cm")).StatusCode);
        Assert.Equal("cm", await Units());
        await JsonAsync(await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, $"{{\"revision\":0,\"content\":{Width("10")}}}"));
        Assert.Equal(HttpStatusCode.Redirect, (await Save("cm")).StatusCode);

        var asked = await Save("in");
        Assert.Equal(HttpStatusCode.OK, asked.StatusCode);
        var page = WebUtility.HtmlDecode(await asked.Content.ReadAsStringAsync());
        Assert.Contains("10 cm", page, StringComparison.Ordinal);
        Assert.Contains("name=\"UnitsConfirmed\" value=\"in\"", page, StringComparison.Ordinal);
        Assert.Equal("cm", await Units());

        // confirmed was one unit, not whatever is chosen after it
        Assert.Equal(HttpStatusCode.OK, (await Save("m", "in")).StatusCode);
        Assert.Equal(HttpStatusCode.Redirect, (await Save("in", "in")).StatusCode);
        Assert.Equal("in", await Units());
    }

    /// <summary>
    /// Every address of a model for everybody who might ask: a stranger with an account, the administrator of the installation, somebody who was taken off, a viewer, an editor, and the holder of
    /// the link (with and without an account). What is not for them is not there (404), or asks to sign in.
    /// </summary>
    [DbFact]
    public async Task Everybody_gets_what_is_theirs_and_nothing_else()
    {
        const string password = "Correct-Horse-Battery";
        long model, studio, version, change, membership;
        string link;
        using (var scope = site.Services.CreateScope())
        {
            var (db, accounts) = (scope.ServiceProvider.GetRequiredService<AppDbContext>(), scope.ServiceProvider.GetRequiredService<AccountService>());
            foreach (var name in new[] { "owner", "editor", "looker", "former", "stranger" })
            {
                Assert.Null((await accounts.RegisterAsync($"m-{name}@example.com", name, password)).Error);
            }

            var owner = await db.Users.Where(u => u.Email == "m-owner@example.com").Select(u => u.Id).SingleAsync();
            model = (await ModelService.CreateAsync(db, owner, "Private", null, null)).Value!.Id;
            studio = await db.PartStudios.Where(x => x.ModelId == model).Select(x => x.Id).SingleAsync();
            Assert.Equal(SaveStatus.Saved, (await StudioService.SaveAsync(db, owner, studio, 0, Width("10"))).Status);
            version = (await VersionService.CreateAsync(db, owner, model, "V1", null)).Value!.Id;
            change = await db.StudioChanges.Where(c => c.StudioId == studio && c.Kind == StudioChangeKind.Start).Select(c => c.Id).SingleAsync();
            foreach (var (name, role) in new[] { ("editor", ModelRole.Editor), ("looker", ModelRole.Viewer), ("former", ModelRole.Editor) })
            {
                var added = (await ModelService.AddMemberAsync(db, owner, model, $"m-{name}@example.com", role)).Value!;
                if (name == "former")
                {
                    Assert.True(await ModelService.RemoveMemberAsync(db, owner, model, added.UserId));
                }
            }

            membership = await db.ModelMembers.Where(m => m.ModelId == model && m.Role == ModelRole.Viewer).Select(m => m.Id).SingleAsync();
            await db.Models.Where(m => m.Id == model).ExecuteUpdateAsync(x => x.SetProperty(m => m.LinkMode, LinkMode.View));
            link = (await db.Models.Where(m => m.Id == model).Select(m => m.ShareToken).SingleAsync()).ToString();
        }

        string[] open = [$"/live/models/{model}", $"/live/studios/{studio}/revision"];
        string[] inside = [$"/live/models/{model}/versions", $"/live/models/{model}/history", $"/live/models/{model}/history/{change}", $"/live/models/{model}?v={version}", $"/live/models/{model}?v=-{change}"];
        string[] pages = [$"/Models/Studio/{model}", $"/Models/History?id={model}", $"/Models/Versions?id={model}&a={version}"];
        string[] owners = [$"/Models/Edit?id={model}", $"/Models/Members?id={model}", $"/Models/Share?id={model}"];
        (HttpMethod Method, string Path, string Body)[] changes =
        [
            (HttpMethod.Put, $"/live/studios/{studio}", $"{{\"revision\":1,\"content\":{Width("99")}}}"), (HttpMethod.Patch, $"/live/studios/{studio}", """{"name":"Mine"}"""), (HttpMethod.Post, $"/live/studios/{studio}/duplicate", "{}"),
            (HttpMethod.Post, $"/live/studios/{studio}/move", """{"step":1}"""), (HttpMethod.Post, $"/live/models/{model}/studios", """{"name":"New"}"""), (HttpMethod.Post, $"/live/models/{model}/versions", """{"name":"V2"}"""),
            (HttpMethod.Post, $"/live/models/{model}/history/{change}/restore", "{}"), (HttpMethod.Delete, $"/live/studios/{studio}", "{}"),
        ];

        // the forms of the pages: what only the owner may send, and what editors may
        (string Path, Dictionary<string, string> Form)[] ownersForms =
        [
            ($"/Models/Edit?id={model}", new() { ["Name"] = "Mine", ["Units"] = "in", ["UnitsConfirmed"] = "in" }), ($"/Models/Edit?handler=Delete&id={model}", []),
            ($"/Models/Members?handler=Add&id={model}", new() { ["Email"] = "m-stranger@example.com", ["NewRole"] = "Editor" }), ($"/Models/Members?handler=Role&id={model}", new() { ["memberId"] = $"{membership}", ["role"] = "Editor" }),
            ($"/Models/Members?handler=Remove&id={model}", new() { ["memberId"] = $"{membership}" }), ($"/Models/Share?id={model}", new() { ["Mode"] = "Edit" }), ($"/Models/Share?handler=Renew&id={model}", new() { ["Mode"] = "View" }),
            ($"/Models/Trash?handler=Restore&id={model}", []), ($"/Models/Trash?handler=Delete&id={model}", []),
        ];
        (string Path, Dictionary<string, string> Form)[] editorsForms =
        [
            ($"/Models/Version?modelId={model}", new() { ["Name"] = "V2" }), ($"/Models/Version?modelId={model}&id={version}", new() { ["Name"] = "Mine" }), ($"/Models/Version?handler=Restore&modelId={model}&id={version}", []),
            ($"/Models/Version?handler=Delete&modelId={model}&id={version}", []), ($"/Models/Versions?handler=Restore&id={model}", new() { ["versionId"] = $"{version}" }), ($"/Models/History?handler=Restore&id={model}", new() { ["change"] = $"{change}" }),
        ];

        async Task<(Browser, string)> AsAsync(string email, string secret)
        {
            var browser = new Browser(site);
            await browser.SignInAsync(email, secret);
            return (browser, Browser.Antiforgery(await PageAsync(browser, "/Models/Edit")));
        }

        async Task<string> StateAsync()
        {
            using var scope = site.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var row = await db.Models.IgnoreQueryFilters().Where(m => m.Id == model).Select(m => new { m.Name, m.Units, m.UpdateState, m.LinkMode, m.ShareToken }).SingleAsync();
            var members = await db.ModelMembers.Where(m => m.ModelId == model).OrderBy(m => m.Id).Select(m => m.UserId + ":" + m.Role).ToListAsync();
            var versions = await db.ModelVersions.Where(v => v.ModelId == model).OrderBy(v => v.Id).Select(v => v.Id + v.Name).ToListAsync();
            var tabs = await db.PartStudios.IgnoreQueryFilters().Where(x => x.ModelId == model).OrderBy(x => x.Id).Select(x => x.Id + x.Name + x.Revision + x.UpdateState).ToListAsync();
            return $"{row} {string.Join(',', members)} {string.Join(',', versions)} {string.Join(',', tabs)}";
        }

        async Task CheckAsync(string who, Browser browser, string? token, bool canOpen, bool isInside, bool canChange, string query = "")
        {
            async Task Get(string path, bool allowed)
            {
                var answer = await browser.GetAsync(path + (query.Length == 0 ? "" : (path.Contains('?') ? "&" : "?") + query));
                Assert.True(allowed ? answer.StatusCode == HttpStatusCode.OK : answer.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Unauthorized or HttpStatusCode.Redirect, $"{who}: {path} answered {(int)answer.StatusCode}");
            }

            foreach (var path in open)
            {
                await Get(path, canOpen);
            }

            foreach (var path in inside.Concat(pages))
            {
                await Get(path, isInside);
            }

            foreach (var path in owners)
            {
                await Get(path, false);
            }

            await Get($"/Models/Version?modelId={model}&id={version}", canChange);
            var before = await StateAsync();
            foreach (var (path, form) in canChange ? ownersForms : ownersForms.Concat(editorsForms))
            {
                var answer = await browser.PostAsync(path + (query.Length == 0 ? "" : "&" + query), new(form) { ["__RequestVerificationToken"] = token ?? string.Empty });
                Assert.True(answer.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Forbidden or HttpStatusCode.Redirect || (token is null && answer.StatusCode == HttpStatusCode.BadRequest), $"{who}: the form {path} answered {(int)answer.StatusCode}");
            }

            Assert.Equal(before, await StateAsync());
            if (!canChange)
            {
                foreach (var (method, path, body) in changes)
                {
                    var answer = await browser.JsonAsync(method, path + (query.Length == 0 ? "" : "?" + query), token, body);
                    Assert.True(answer.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Unauthorized, $"{who}: {method} {path} answered {(int)answer.StatusCode}");
                }
            }
        }

        var (looker, lookers) = await AsAsync("m-looker@example.com", password);
        await CheckAsync("a viewer", looker, lookers, true, true, false);
        var (editor, editors) = await AsAsync("m-editor@example.com", password);
        await CheckAsync("an editor", editor, editors, true, true, true);
        foreach (var (name, secret) in new[] { ("m-former@example.com", password), ("m-stranger@example.com", password), (MatShapeFactory.AdminEmail, MatShapeFactory.AdminPassword) })
        {
            var (browser, token) = await AsAsync(name, secret);
            await CheckAsync(name, browser, token, false, false, false);
            await CheckAsync(name + " with the link", browser, token, true, false, false, "t=" + link);
        }

        await CheckAsync("a guest", new Browser(site), null, false, false, false);
        await CheckAsync("a guest with the link", new Browser(site), null, true, false, false, "t=" + link);
        Assert.Equal(1, (await JsonAsync(await looker.GetAsync(open[1]))).GetProperty("revision").GetInt32());

        // the link is switched off, and the model goes into the trash: closed at once, for the members too
        using (var scope = site.Services.CreateScope())
        {
            await scope.ServiceProvider.GetRequiredService<AppDbContext>().Models.Where(m => m.Id == model).ExecuteUpdateAsync(x => x.SetProperty(m => m.LinkMode, LinkMode.Off));
            await CheckAsync("a guest with an old link", new Browser(site), null, false, false, false, "t=" + link);
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.True((await ModelService.DeleteAsync(db, await db.Models.Where(m => m.Id == model).Select(m => m.OwnerId).SingleAsync(), model)));
        }

        await CheckAsync("an editor of a model in the trash", editor, editors, false, false, false);
        Assert.Equal(HttpStatusCode.NotFound, (await editor.PostAsync($"/Models/Trash?handler=Restore&id={model}", new() { ["__RequestVerificationToken"] = editors })).StatusCode);
    }

    /// <summary>A page brings the texts its scripts ask for; the thousand and more of the editor come with the editor only.</summary>
    [DbFact]
    public async Task A_list_does_not_carry_the_texts_of_the_editor()
    {
        var (browser, _, model, _) = await OpenAsync("Texts");
        static HashSet<string> Texts(string html)
        {
            const string start = "id=\"ms-texts\">";
            var from = html.IndexOf(start, StringComparison.Ordinal) + start.Length;
            return [.. JsonSerializer.Deserialize<Dictionary<string, string>>(html[from..html.IndexOf("</script>", from, StringComparison.Ordinal)])!.Keys];
        }

        var asked = Directory.GetFiles(Path.Combine(Repo.Web, "wwwroot", "js"), "*.js").SelectMany(f => ScriptKeyRegex().Matches(File.ReadAllText(f))).Select(m => "Js." + m.Groups[1].Value).ToHashSet();
        Assert.Contains("Js.Offline.Now", asked);
        Assert.Contains("Js.Ai.Free", asked);
        var list = Texts(await PageAsync(browser, "/Models"));
        Assert.Empty(asked.Except(list));
        Assert.True(list.Count < 120, $"{list.Count} texts");
        Assert.True(Texts(await PageAsync(browser, $"/Models/Studio/{model}")).Count > 1000);
    }

    [System.Text.RegularExpressions.GeneratedRegex(@"\bt\('(?:Js\.)?([A-Z][A-Za-z.]+)'")]
    private static partial System.Text.RegularExpressions.Regex ScriptKeyRegex();

    [DbFact]
    public async Task Without_an_account_the_requests_of_an_address_are_counted()
    {
        var guest = new Browser(site);
        for (var i = 0; i < 240; i++)
        {
            Assert.Equal(HttpStatusCode.NotFound, (await guest.GetAsync("/live/models/4711")).StatusCode);
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await guest.GetAsync("/live/models/4711")).StatusCode);

        // somebody with an account at another address goes on
        var (browser, _, model, _) = await OpenAsync("Counted");
        Assert.Equal(HttpStatusCode.OK, (await browser.GetAsync($"/live/models/{model}")).StatusCode);
    }

    [DbFact]
    public async Task The_pages_of_the_history_the_versions_and_the_trash()
    {
        var (browser, token, model, studio) = await OpenAsync("Bracket <1>");
        await JsonAsync(await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, $"{{\"revision\":0,\"content\":{Width("10")}}}"));
        var first = (await JsonAsync(await browser.JsonAsync(HttpMethod.Post, $"/live/models/{model}/versions", token, """{"name":"V1"}"""))).GetProperty("id").GetInt64();
        await JsonAsync(await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, $"{{\"revision\":1,\"content\":{Width("25")}}}"));

        // Verlauf, and restoring a step from it
        var html = await PageAsync(browser, $"/Models/History?id={model}");
        Assert.Contains("Bracket &lt;1&gt;", html);
        Assert.Contains("Width", html);
        long start;
        using (var scope = site.Services.CreateScope())
        {
            start = await scope.ServiceProvider.GetRequiredService<AppDbContext>().StudioChanges.Where(c => c.StudioId == studio && c.Kind == StudioChangeKind.Start).Select(c => c.Id).SingleAsync();
        }

        Assert.Contains($"version=-{start}#studio--{studio}", html);
        await RedirectAsync(await browser.PostAsync($"/Models/History?handler=Restore&id={model}&change={start}", Form(html)), $"/Models/History?id={model}");
        Assert.Equal(0, (await JsonAsync(await browser.GetAsync($"/live/models/{model}"))).GetProperty("studios")[0].GetProperty("content").GetProperty("features").GetArrayLength());
        Assert.Equal(HttpStatusCode.OK, (await browser.GetAsync($"/Models/History?id={model}&studio={studio}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await browser.GetAsync("/Models/History?id=4711")).StatusCode);

        // the comparison: with the model of now, and an unknown version is not found
        html = await PageAsync(browser, $"/Models/Versions?id={model}&a={first}");
        Assert.Contains("ms-compare", html);
        Assert.Contains("Width", html);
        Assert.Contains("ms-compare", await PageAsync(browser, $"/Models/Versions?id={model}&a={first}&b={first}"));

        // into the trash, back out of it, and gone for good
        html = await PageAsync(browser, $"/Models/Edit?id={model}");
        await RedirectAsync(await browser.PostAsync($"/Models/Edit?handler=Delete&id={model}", Form(html)), "/Models");
        Assert.Equal(HttpStatusCode.NotFound, (await browser.GetAsync($"/live/models/{model}")).StatusCode);
        html = await PageAsync(browser, "/Models/Trash");
        Assert.Contains("Bracket &lt;1&gt;", html);
        await RedirectAsync(await browser.PostAsync($"/Models/Trash?handler=Restore&id={model}", Form(html)), "/Models/Trash");
        Assert.Equal(HttpStatusCode.OK, (await browser.GetAsync($"/live/models/{model}")).StatusCode);

        html = await PageAsync(browser, $"/Models/Edit?id={model}");
        await browser.PostAsync($"/Models/Edit?handler=Delete&id={model}", Form(html));
        html = await PageAsync(browser, "/Models/Trash");
        await RedirectAsync(await browser.PostAsync($"/Models/Trash?handler=Delete&id={model}", Form(html)), "/Models/Trash");
        using (var scope = site.Services.CreateScope())
        {
            Assert.False(await scope.ServiceProvider.GetRequiredService<AppDbContext>().Models.IgnoreQueryFilters().AnyAsync(m => m.Id == model));
        }
    }

    /// <summary>A person who may only look: the pages of the history and the versions open without the buttons that change something, and the addresses behind them refuse.</summary>
    [DbFact]
    public async Task A_viewer_sees_the_history_but_brings_nothing_back()
    {
        var (owner, token, model, studio) = await OpenAsync("Shared");
        await JsonAsync(await owner.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, $"{{\"revision\":0,\"content\":{Width("10")}}}"));
        await JsonAsync(await owner.JsonAsync(HttpMethod.Post, $"/live/models/{model}/versions", token, """{"name":"V1"}"""));
        const string password = "Correct-Horse-Battery";
        long start;
        using (var scope = site.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var (_, error) = await scope.ServiceProvider.GetRequiredService<AccountService>().RegisterAsync("viewer@example.com", "Viewer", password);
            Assert.Null(error);
            var admin = await db.Users.Where(u => u.Email == MatShapeFactory.AdminEmail).Select(u => u.Id).SingleAsync();
            await ModelService.AddMemberAsync(db, admin, model, "viewer@example.com", ModelRole.Viewer);
            start = await db.StudioChanges.Where(c => c.StudioId == studio && c.Kind == StudioChangeKind.Start).Select(c => c.Id).SingleAsync();
        }

        var viewer = new Browser(site);
        await viewer.SignInAsync("viewer@example.com", password);
        var html = await PageAsync(viewer, $"/Models/History?id={model}");
        Assert.Contains("Width", html);
        Assert.DoesNotContain("handler=Restore", html);
        Assert.DoesNotContain("handler=Restore", await PageAsync(viewer, $"/Models/Versions?id={model}"));
        var own = Form(await PageAsync(viewer, "/Models/Edit"));
        Assert.Equal(HttpStatusCode.NotFound, (await viewer.PostAsync($"/Models/History?handler=Restore&id={model}&change={start}", own)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await viewer.JsonAsync(HttpMethod.Post, $"/live/models/{model}/history/{start}/restore", own.Values.Single())).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await viewer.PostAsync($"/Models/Trash?handler=Delete&id={model}", own)).StatusCode);
        Assert.Equal(1, (await JsonAsync(await viewer.GetAsync($"/live/models/{model}"))).GetProperty("studios")[0].GetProperty("revision").GetInt32());
    }

    /// <summary>The export is written while it is read: nothing in it may write to the answer synchronously (the server refuses that, a stream in memory does not).</summary>
    [DbFact]
    public async Task The_export_of_the_account_is_a_file_with_everything()
    {
        var (browser, token, model, studio) = await OpenAsync("Gehäuse");
        await JsonAsync(await browser.JsonAsync(HttpMethod.Put, $"/live/studios/{studio}", token, $"{{\"revision\":0,\"content\":{Width("10")}}}"));
        await JsonAsync(await browser.JsonAsync(HttpMethod.Post, $"/live/models/{model}/versions", token, """{"name":"V1"}"""));
        var response = await browser.GetAsync("/Account/Data?handler=Export");
        Assert.Equal("attachment", response.Content.Headers.ContentDisposition?.DispositionType);
        var file = await JsonAsync(response);
        Assert.Equal(MatShapeFactory.AdminEmail, file.GetProperty("account").GetProperty("email").GetString());
        var own = file.GetProperty("models").EnumerateArray().Single(m => m.GetProperty("id").GetInt64() == model);
        Assert.Equal("Gehäuse", own.GetProperty("name").GetString());
        Assert.Equal((1, 1, 2), (own.GetProperty("partStudios").GetArrayLength(), own.GetProperty("versions").GetArrayLength(), own.GetProperty("history").GetArrayLength()));
    }

    [DbFact]
    public async Task The_models_of_an_AI_provider_are_asked_for_by_the_page_only()
    {
        var (browser, token, _, _) = await OpenAsync("Ai");
        const string body = """{"provider":"OpenAiCompatible","baseUrl":"http://127.0.0.1:9/v1","key":"k"}""";
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await browser.GetAsync("/live/ai/models?provider=OpenAiCompatible")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await browser.JsonAsync(HttpMethod.Post, "/live/ai/models", null, body)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await browser.JsonAsync(HttpMethod.Post, "/live/ai/models", token, """{"provider":"Other"}""")).StatusCode);
        var answer = await JsonAsync(await browser.JsonAsync(HttpMethod.Post, "/live/ai/models", token, body));
        Assert.Equal(JsonValueKind.Null, answer.GetProperty("models").ValueKind);
        Assert.False(string.IsNullOrEmpty(answer.GetProperty("error").GetString()));
    }

    [DbFact]
    public async Task Only_the_workers_of_the_geometry_kernel_may_evaluate_script()
    {
        var browser = new Browser(site);
        string Policy(HttpResponseMessage r) => string.Join(' ', r.Headers.GetValues("Content-Security-Policy"));
        Assert.Contains("'unsafe-eval'", Policy(await browser.GetAsync(SecurityHeaders.KernelWorker)));
        Assert.Contains("'unsafe-eval'", Policy(await browser.GetAsync("/lib/occt/anything.js")));
        foreach (var path in new[] { "/Account/Login", "/js/cad/app.js", "/js/cad/kernel/worker.js/x", "/js/cad/kernel/client.js", "/lib/occt-wasm/anything.js" })
        {
            var policy = Policy(await browser.GetAsync(path));
            Assert.DoesNotContain("'unsafe-eval'", policy);
            Assert.DoesNotContain("'unsafe-inline'", policy.Split(';').Single(x => x.TrimStart().StartsWith("script-src", StringComparison.Ordinal)));
        }
    }

    private async Task<(Browser Browser, string Token, long Model, long Studio)> OpenAsync(string name)
    {
        var browser = new Browser(site);
        await browser.SignInAsync(MatShapeFactory.AdminEmail, MatShapeFactory.AdminPassword);
        long model, studio;
        using (var scope = site.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var user = await db.Users.Where(u => u.Email == MatShapeFactory.AdminEmail).Select(u => u.Id).SingleAsync();
            model = (await ModelService.CreateAsync(db, user, name, null, null)).Value!.Id;
            studio = await db.PartStudios.Where(s => s.ModelId == model).Select(s => s.Id).SingleAsync();
        }

        return (browser, Browser.Antiforgery(await PageAsync(browser, $"/Models/Edit?id={model}")), model, studio);
    }

    private static Dictionary<string, string> Form(string html) => new() { ["__RequestVerificationToken"] = Browser.Antiforgery(html) };

    private static async Task<string> PageAsync(Browser browser, string path)
    {
        var response = await browser.GetAsync(path);
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{path} answered {(int)response.StatusCode}: {await Browser.ReasonAsync(response)}");
        return await response.Content.ReadAsStringAsync();
    }

    private static async Task RedirectAsync(HttpResponseMessage response, string to)
    {
        Assert.True(response.StatusCode == HttpStatusCode.Redirect, $"{(int)response.StatusCode}: {await Browser.ReasonAsync(response)}");
        Assert.StartsWith(to, response.Headers.Location!.ToString(), StringComparison.Ordinal);
    }

    private static async Task<JsonElement> JsonAsync(HttpResponseMessage response, HttpStatusCode expected = HttpStatusCode.OK)
    {
        Assert.True(response.StatusCode == expected, $"{(int)response.StatusCode}: {await Browser.ReasonAsync(response)}");
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();
    }
}

/// <summary>With a mail server (none is asked: the worker that sends is off, the test reads the queue).</summary>
public sealed class MailFactory : MatShapeFactory
{
    public MailFactory() => Environment.SetEnvironmentVariable(MatPlatform.MatSmtpSettings.HostVariable, "mail.invalid");
}

[Collection(AppCollection.Name)]
public sealed class SharingMailTests(MailFactory site) : IClassFixture<MailFactory>
{
    [DbFact]
    public async Task The_mail_about_a_shared_model_names_it_in_the_language_of_the_person()
    {
        var browser = new Browser(site);
        await browser.SignInAsync(MatShapeFactory.AdminEmail, MatShapeFactory.AdminPassword);
        long model;
        using (var scope = site.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Null((await scope.ServiceProvider.GetRequiredService<AccountService>().RegisterAsync("mailed@example.com", "Mailed", "Correct-Horse-Battery", language: "de")).Error);
            model = (await ModelService.CreateAsync(db, await db.Users.Where(u => u.Email == MatShapeFactory.AdminEmail).Select(u => u.Id).SingleAsync(), "Gearbox 7", null, null)).Value!.Id;
        }

        var html = await (await browser.GetAsync($"/Models/Members?id={model}")).Content.ReadAsStringAsync();
        var answer = await browser.PostAsync($"/Models/Members?handler=Add&id={model}", new() { ["__RequestVerificationToken"] = Browser.Antiforgery(html), ["Email"] = "mailed@example.com", ["NewRole"] = "Editor" });
        Assert.True(answer.StatusCode == HttpStatusCode.Redirect, await Browser.ReasonAsync(answer));
        Assert.True(site.Services.GetRequiredService<MailService>().Waiting.TryRead(out var mail));
        Assert.Equal(("mailed@example.com", "Administrator hat das Modell „Gearbox 7“ mit dir geteilt"), (mail.To, mail.Subject));
        Assert.Contains("Gearbox 7", mail.Text);
        Assert.Contains($"/Models/Studio/{model}", mail.Text);
    }
}

/// <summary>The files the publish step compressed (no database): who gets the small one, and as what.</summary>
public sealed class PrecompressedFilesTests : IDisposable
{
    private readonly DirectoryInfo _root = Directory.CreateTempSubdirectory("matshape-br-");

    public PrecompressedFilesTests()
    {
        File.WriteAllText(Path.Combine(_root.FullName, "app.js"), "plain");
        File.WriteAllText(Path.Combine(_root.FullName, "app.js.br"), "small");
        File.WriteAllText(Path.Combine(_root.FullName, "lonely.js"), "plain");
    }

    [Theory]
    [InlineData("GET", "/app.js", "gzip, deflate, br", "/app.js.br", true)]
    [InlineData("HEAD", "/app.js", "br;q=0.5", "/app.js.br", true)]
    [InlineData("GET", "/app.js", "gzip, br;q=0", "/app.js", true)]
    [InlineData("GET", "/app.js", "", "/app.js", true)]
    [InlineData("POST", "/app.js", "br", "/app.js", false)]
    [InlineData("GET", "/lonely.js", "br", "/lonely.js", false)]
    [InlineData("GET", "/app.js.br", "br", "/app.js.br", false)]
    [InlineData("GET", "/Models/Index", "br", "/Models/Index", false)]
    public async Task The_small_file_goes_to_who_takes_it(string method, string path, string accept, string served, bool varies)
    {
        var http = new DefaultHttpContext();
        http.Request.Method = method;
        http.Request.Path = path;
        http.Request.Headers.AcceptEncoding = accept;
        var next = string.Empty;
        await new PrecompressedFiles(
            c =>
            {
                next = c.Request.Path;
                return Task.CompletedTask;
            },
            new Environment(_root.FullName)).InvokeAsync(http);
        Assert.Equal(served, next);
        Assert.Equal(varies, http.Response.Headers.Vary.Contains("Accept-Encoding"));
        Assert.Equal(served != path ? path : null, http.Items[PrecompressedFiles.OriginalPath]);
    }

    public void Dispose() => _root.Delete(recursive: true);

    private sealed class Environment(string root) : Microsoft.AspNetCore.Hosting.IWebHostEnvironment
    {
        public string WebRootPath { get; set; } = root;

        public IFileProvider WebRootFileProvider { get; set; } = new PhysicalFileProvider(root);

        public string ApplicationName { get; set; } = "test";

        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();

        public string ContentRootPath { get; set; } = root;

        public string EnvironmentName { get; set; } = "test";
    }
}
