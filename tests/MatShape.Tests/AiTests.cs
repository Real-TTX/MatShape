using System.Net;
using System.Text;
using System.Text.Json;
using MatShape.Data;
using MatShape.Localization;
using MatShape.Services;
using MatShape.Services.Ai;
using MatShape.Services.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace MatShape.Tests;

/// <summary>The AI: how an answer is merged into a Part Studio (and what is refused), the settings, and that only administrators manage profiles.</summary>
public sealed class AiTests
{
    private const string Current = """{"features":[{"id":"v","type":"variable","name":"w","params":{"name":"w","value":"10"}}],"parts":{},"rollback":null}""";

    private static JsonElement Answer(string json) => JsonDocument.Parse(json).RootElement;

    [Fact]
    public void Append_adds_at_the_end_and_names_what_changed()
    {
        var (content, changed, _, problem) = ModelAssistant.Merge(Current, Answer("""
            {"message":"ok","mode":"append","features":[
              {"id":"ai_s","type":"sketch","name":"Plate","params":{"plane":{"kind":"std","name":"top"},"entities":[{"id":"r","t":"rect","a":[0,0],"b":[80,40]}]}},
              {"id":"ai_e","type":"extrude","name":"Plate","params":{"sketch":"ai_s","depth":"#w","op":"new"}}],
             "parts":{"ai_e":{"name":"Plate"}}}
            """));
        Assert.Null(problem);
        Assert.Equal(["ai_s", "ai_e"], changed);
        using var doc = JsonDocument.Parse(content!);
        Assert.Equal(3, doc.RootElement.GetProperty("features").GetArrayLength());
        Assert.Equal("Plate", doc.RootElement.GetProperty("parts").GetProperty("ai_e").GetProperty("name").GetString());
    }

    [Fact]
    public void Patch_replaces_in_place()
    {
        var (content, _, _, problem) = ModelAssistant.Merge(Current, Answer("""{"mode":"patch","features":[{"id":"v","type":"variable","name":"w","params":{"name":"w","value":"25"}}]}"""));
        Assert.Null(problem);
        using var doc = JsonDocument.Parse(content!);
        var features = doc.RootElement.GetProperty("features");
        Assert.Equal(1, features.GetArrayLength());
        Assert.Equal("25", features[0].GetProperty("params").GetProperty("value").GetString());
    }

    /// <summary>The answer names what is new about a part; its material, the colours of its faces and its number stay.</summary>
    [Fact]
    public void A_name_from_the_answer_leaves_the_looks_of_a_part_alone()
    {
        const string dressed = """{"features":[{"id":"v","type":"variable","params":{}}],"parts":{"v":{"n":4,"name":"Old","color":"#ff0000","material":"steel","faces":{"v:top":"#00ff00"}}}}""";
        var (content, _, _, problem) = ModelAssistant.Merge(dressed, Answer("""{"mode":"append","features":[],"parts":{"v":{"name":"New"}}}"""));
        Assert.Null(problem);
        using var doc = JsonDocument.Parse(content!);
        Assert.Equal("""{"n":4,"name":"New","color":"#ff0000","material":"steel","faces":{"v:top":"#00ff00"}}""", doc.RootElement.GetProperty("parts").GetProperty("v").GetRawText());
    }

    /// <summary>An imported body is base64: written with an escape for every plus sign it would be up to a tenth longer, and a Part Studio that fits would be refused.</summary>
    [Fact]
    public void An_answer_does_not_make_the_content_longer()
    {
        var big = $$$"""{"features":[{"id":"i","type":"import","name":"Gehäuse","params":{"bodies":[{"p":"{{{new string('+', 9_000_000)}}}"}]}}],"parts":{}}""";
        var (content, _, _, problem) = ModelAssistant.Merge(big, Answer("""{"mode":"append","features":[{"id":"n","type":"variable","params":{}}]}"""));
        Assert.Null(problem);
        Assert.True(StudioContent.SizeOf(content!) < StudioContent.SizeOf(big) + 200);
    }

    [Fact]
    public void Append_goes_before_a_moved_rollback_bar()
    {
        const string rolled = """{"features":[{"id":"a","type":"variable"},{"id":"b","type":"variable"}],"parts":{},"rollback":1}""";
        var (content, _, _, _) = ModelAssistant.Merge(rolled, Answer("""{"mode":"append","features":[{"id":"n","type":"variable"}]}"""));
        using var doc = JsonDocument.Parse(content!);
        Assert.Equal("n", doc.RootElement.GetProperty("features")[1].GetProperty("id").GetString());
        Assert.Equal(2, doc.RootElement.GetProperty("rollback").GetInt32());
    }

    [Theory]
    [InlineData("""{"message":"no"}""")]
    [InlineData("""{"features":[{"type":"sketch"}]}""")]
    [InlineData("""{"mode":"append","features":[{"id":"v","type":"variable"}]}""")]
    [InlineData("""{"features":[{"id":"x","type":"script"}]}""")]
    public void Answers_that_do_not_fit_are_refused(string json)
    {
        var (content, _, _, problem) = ModelAssistant.Merge(Current, Answer(json));
        Assert.Null(content);
        Assert.NotNull(problem);
    }

    [Fact]
    public void Replace_takes_the_list_as_it_is()
    {
        var (content, _, _, problem) = ModelAssistant.Merge(Current, Answer("""{"mode":"replace","features":[]}"""));
        Assert.Null(problem);
        Assert.Equal(0, StudioContent.CountFeatures(content));
    }

    [Theory]
    [InlineData("append")]
    [InlineData("patch")]
    [InlineData("replace")]
    public void The_format_and_everything_the_answer_does_not_name_stays(string mode)
    {
        const string current = """
            {"format":2,"features":[],"parts":{"p":{"name":"Plate","material":"steel"}},"rollback":null,"views":[{"id":"v1","name":"Front"}],"configurations":[{"id":"c1"}],"configuration":"c1"}
            """;
        var answer = Answer($$$"""{"mode":"{{{mode}}}","format":1,"features":[{"id":"f","type":"fmirror","params":{"features":[]}}]}""");
        var (content, _, _, problem) = ModelAssistant.Merge(current, answer);
        Assert.Null(problem);
        using var doc = JsonDocument.Parse(content!);
        Assert.Equal(2, doc.RootElement.GetProperty("format").GetInt32());
        Assert.Equal("steel", doc.RootElement.GetProperty("parts").GetProperty("p").GetProperty("material").GetString());
        Assert.Equal("c1", doc.RootElement.GetProperty("configuration").GetString());
        Assert.Equal(1, doc.RootElement.GetProperty("views").GetArrayLength());

        // an old Part Studio does not get a format by it
        Assert.DoesNotContain("format", ModelAssistant.Merge(Current, answer).Content, StringComparison.Ordinal);
    }

    [Fact]
    public void Remove_deletes_features_with_any_mode_and_keeps_the_rollback_bar_after_the_same_ones()
    {
        const string three = """
            {"features":[{"id":"a","type":"variable","name":"a","params":{"name":"a","value":"1"}},{"id":"b","type":"variable","name":"b","params":{"name":"b","value":"2"}},
            {"id":"c","type":"variable","name":"c","params":{"name":"c","value":"3"}}],"parts":{},"rollback":2}
            """;

        // only a removal: "features" may be missing
        var (content, changed, removed, problem) = ModelAssistant.Merge(three, Answer("""{"remove":["a","nothing"]}"""));
        Assert.Null(problem);
        Assert.Equal(["a"], removed);
        Assert.Empty(changed);
        Assert.Equal(2, StudioContent.CountFeatures(content));
        Assert.Contains("\"rollback\":1", content, StringComparison.Ordinal);

        // a patch and a removal together; what is removed is not "changed"
        (content, changed, removed, problem) = ModelAssistant.Merge(three, Answer("""
            {"mode":"patch","features":[{"id":"b","type":"variable","name":"b","params":{"name":"b","value":"20"}},{"id":"c","type":"variable","name":"c","params":{}}],"remove":["c"]}
            """));
        Assert.Null(problem);
        Assert.Equal(["b"], changed);
        Assert.Equal(["c"], removed);
        Assert.DoesNotContain("\"id\":\"c\"", content, StringComparison.Ordinal);
        Assert.Contains("\"value\":\"20\"", content, StringComparison.Ordinal);

        // without features and without a removal it is no answer
        Assert.NotNull(ModelAssistant.Merge(three, Answer("""{"message":"hi"}""")).Problem);
    }

    [Fact]
    public void A_repair_names_the_overlapping_parts_and_the_level_of_detail_is_asked_for()
    {
        var model = new Model { Name = "Box", Units = "mm" };
        var text = ModelAssistant.Situation(model, "Part Studio 1", Current, "a box with a lid", null,
            [new ModelAssistant.Overlap("ai_box", "Box", "ai_lid", "Lid", 125.5)], "fine");
        Assert.Contains("REPAIR", text, StringComparison.Ordinal);
        Assert.Contains("part ai_box (Box) and part ai_lid (Lid): 125.5 mm³", text, StringComparison.Ordinal);
        Assert.Contains("op \"add\"", text, StringComparison.Ordinal);
        Assert.Contains(ModelAssistant.Details["fine"], text, StringComparison.Ordinal);

        // no repair: the request, at the normal level when nothing (or something unknown) is chosen
        var plain = ModelAssistant.Situation(model, "Part Studio 1", Current, "a box", null, null, "whatever");
        Assert.DoesNotContain("REPAIR", plain, StringComparison.Ordinal);
        Assert.Contains(ModelAssistant.Details["normal"], plain, StringComparison.Ordinal);
    }

    [Fact]
    public void The_instruction_describes_every_kind_of_feature()
    {
        var text = ModelAssistant.SystemText(new AiSettings { Instruction = "Wall thickness at least 2 mm" }, "de");
        foreach (var type in StudioContent.FeatureTypes)
        {
            Assert.Contains($"- {type}:", text.Replace("- deletepart:{", "- deletepart: {"), StringComparison.Ordinal);
        }

        Assert.Contains("Wall thickness at least 2 mm", text, StringComparison.Ordinal);
        Assert.Contains("German", text, StringComparison.Ordinal);

        // deleting, one solid per part, and the sizes of a designer are part of it
        Assert.Contains("\"remove\"", text, StringComparison.Ordinal);
        Assert.Contains("must NEVER overlap", text, StringComparison.Ordinal);
        Assert.Contains("clearance holes M3 3.4", text, StringComparison.Ordinal);
    }

    /// <summary>The kinds of features the assistant is told about have the parameters of today: the ones the exact kernel brought.</summary>
    [Theory]
    [InlineData("extrude", "second")]
    [InlineData("extrude", "draft")]
    [InlineData("extrude", "thin")]
    [InlineData("extrude", "face")]
    [InlineData("fillet", "variable")]
    [InlineData("chamfer", "angle")]
    [InlineData("moveface", "faces")]
    [InlineData("deleteface", "faces")]
    [InlineData("fpattern", "features")]
    [InlineData("fmirror", "features")]
    [InlineData("curvepattern", "curves")]
    [InlineData("replaceface", "target")]
    [InlineData("thicken", "thickness2")]
    [InlineData("axis", "base2")]
    [InlineData("point", "dx")]
    [InlineData("helix", "pitchturns")]
    [InlineData("curve", "projected")]
    [InlineData("sweep", "twist")]
    public void The_instruction_knows_the_parameters_of_today(string type, string parameter)
    {
        var text = ModelAssistant.SystemText(new AiSettings(), "en");
        var start = text.IndexOf($"\n- {type}:", StringComparison.Ordinal);
        Assert.True(start >= 0, $"No line for {type}");
        var end = text.IndexOf("\n- ", start + 3, StringComparison.Ordinal);
        Assert.Contains(parameter, text[start..end], StringComparison.Ordinal);
    }

    [Fact]
    public void The_log_of_the_runs_keeps_no_model()
    {
        var model = new Model { Name = "Box", Units = "mm" };
        const string svg = "<svg><path d=\"M0 0L10 10\"/></svg>";
        var sent = ModelAssistant.Situation(model, "Part Studio 1", Current, "a box", null) + "\n" + svg;
        Assert.Contains(Current, sent, StringComparison.Ordinal);
        var logged = ModelAssistant.LogOf(Current, [("logo.svg", svg)])(sent);
        Assert.DoesNotContain("variable", logged, StringComparison.Ordinal);
        Assert.DoesNotContain("<path", logged, StringComparison.Ordinal);
        Assert.Contains("1 features", logged, StringComparison.Ordinal);
        Assert.Contains("a box", logged, StringComparison.Ordinal);
    }

    [Fact]
    public void Settings_survive_bad_json()
    {
        Assert.True(AiSettings.Parse("not json").Enabled);
        var s = AiSettings.Parse(new AiSettings { Enabled = false, RepairRounds = 4 }.ToJson());
        Assert.False(s.Enabled);
        Assert.Equal(4, s.RepairRounds);
    }

    [DbFact]
    public async Task Only_administrators_manage_profiles_and_the_assistant_needs_the_editor_right()
    {
        await using var t = await TestDatabase.CreateAsync();
        var admin = await t.AddUserAsync("Ada", UserRole.Admin);
        var bob = await t.AddUserAsync("Bob");
        var services = Services();

        var asBob = new AiContext(t.Db, services, bob.Id);
        Assert.Null(await AiAdmin.ProfilesAsync(asBob));
        Assert.True((await AiAdmin.SaveAsync(asBob, null, new AiProfileInput("X", AiProvider.OpenAiCompatible, "openrouter", "https://openrouter.ai/api/v1", "m", "k", false, null))).Denied);

        var asAda = new AiContext(t.Db, services, admin.Id);
        var (saved, errors, _) = await AiAdmin.SaveAsync(asAda, null, new AiProfileInput("OpenRouter free", AiProvider.OpenAiCompatible, "openrouter", "https://openrouter.ai/api/v1", "deepseek/x:free", null, false, null));
        Assert.Empty(errors);
        Assert.True(saved!.IsActive);
        Assert.False(await AiService.IsAvailableAsync(t.Db, services)); // no key yet

        // the model of Ada: Bob may not use the assistant on it
        var model = (await ModelService.CreateAsync(t.Db, admin.Id, "Plate", null, null)).Value!;
        var studio = (await StudioService.OpenAsync(t.Db, Actor.Of(admin.Id), model.Id))!.Studios[0];
        var (result, failure) = await ModelAssistant.AssistAsync(t.Db, services, bob.Id, studio.Id, new ModelAssistant.Request("a plate", Answer(StudioContent.Empty), null, "en"), "127.0.0.1", false);
        Assert.Null(result);
        Assert.Equal("denied", failure!.Code);

        // Ada may, but without a key nothing is sent: the run says why
        (result, failure) = await ModelAssistant.AssistAsync(t.Db, services, admin.Id, studio.Id, new ModelAssistant.Request("a plate", Answer(StudioContent.Empty), null, "en"), "127.0.0.1", true);
        Assert.Null(result);
        Assert.Equal(AiService.Codes.NotConfigured, failure!.Code);
        Assert.Equal("/Admin/Ai/Profiles", failure.SettingsUrl);
        Assert.Single(t.Db.AiRuns);
    }

    [DbFact]
    public async Task A_stored_key_goes_only_to_the_server_it_was_saved_for()
    {
        await using var t = await TestDatabase.CreateAsync();
        var admin = await t.AddUserAsync("Ada", UserRole.Admin);
        var provider = new FakeProvider();
        var c = new AiContext(t.Db, Services(provider), admin.Id);
        var input = new AiProfileInput("Mine", AiProvider.OpenAiCompatible, null, "https://api.provider.test/v1", "m", "sk-secret", false, null);
        var profile = (await AiAdmin.SaveAsync(c, null, input)).Saved!;

        // the same server (another path is fine): the stored key is used
        var (models, error) = await AiAdmin.ModelsAsync(c, profile.Id, AiProvider.OpenAiCompatible, "https://api.provider.test/v2", null);
        Assert.Null(error);
        Assert.Single(models!);
        Assert.Equal("Bearer sk-secret", provider.Keys[^1]);

        // another server, port or scheme: nothing is sent, the key has to be typed
        var before = provider.Keys.Count;
        foreach (var url in new[] { "https://evil.test/v1", "https://api.provider.test:8443/v1", "http://api.provider.test/v1", "https://api.provider.test@evil.test/v1", "https://api.provider.test.evil.test/v1" })
        {
            (models, error) = await AiAdmin.ModelsAsync(c, profile.Id, AiProvider.OpenAiCompatible, url, null);
            Assert.Null(models);
            Assert.Equal(Text.T("Ai.Models.TypeKey"), error);
        }

        Assert.Equal(before, provider.Keys.Count);
        await AiAdmin.ModelsAsync(c, profile.Id, AiProvider.OpenAiCompatible, "https://other.test/v1", "typed");
        Assert.Equal("Bearer typed", provider.Keys[^1]);

        // the address is changed without a new key: the old one is gone, it is not taken along to the new server
        Assert.True(AiAdmin.HasSecret(c, profile));
        await AiAdmin.SaveAsync(c, profile.Id, input with { BaseUrl = "https://api.provider.test/v2", ApiKey = null });
        Assert.True(AiAdmin.HasSecret(c, profile));
        await AiAdmin.SaveAsync(c, profile.Id, input with { BaseUrl = "https://evil.test/v1", ApiKey = null });
        Assert.False(AiAdmin.HasSecret(c, profile));
    }

    [DbFact]
    public async Task Requests_at_the_same_time_do_not_go_past_the_limit()
    {
        await using var t = await TestDatabase.CreateAsync();
        var admin = await t.AddUserAsync("Ada", UserRole.Admin);
        var provider = new FakeProvider { Delay = TimeSpan.FromMilliseconds(400) };
        var services = Services(provider);
        await AiAdmin.SaveAsync(new AiContext(t.Db, services, admin.Id), null, new AiProfileInput("Mine", AiProvider.OpenAiCompatible, null, "https://api.provider.test/v1", "m", "sk-secret", false, null));
        var model = (await ModelService.CreateAsync(t.Db, admin.Id, "Plate", null, null)).Value!;
        var studio = (await StudioService.OpenAsync(t.Db, Actor.Of(admin.Id), model.Id))!.Studios[0];

        // the day has room for one request: what the first one sends counts from the moment it is sent
        t.Db.SystemSettings.Add(new SystemSetting { Id = 1, AiSettings = new AiSettings { UserDailyTokens = 100 }.ToJson() });
        await t.Db.SaveChangesAsync();

        var request = new ModelAssistant.Request("a plate", Answer(StudioContent.Empty), null, "en");
        var answers = await Task.WhenAll(Enumerable.Range(0, 5).Select(async _ =>
        {
            await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(t.ConnectionString).Options);
            return await ModelAssistant.AssistAsync(db, services, admin.Id, studio.Id, request, null, false);
        }));
        Assert.Single(answers, a => a.Result is not null);
        Assert.All(answers.Where(a => a.Result is null), a => Assert.Equal(AiService.Codes.Limit, a.Failure!.Code));
        Assert.Equal(1, provider.Asked);

        var run = await t.Db.AiRuns.AsNoTracking().Include(r => r.Steps).SingleAsync(r => r.Status == AiRunStatus.Done);
        Assert.Equal((700, 50, false), (run.PromptTokens, run.CompletionTokens, run.TokensEstimated)); // the numbers of the provider took the place of the estimate
        Assert.DoesNotContain(run.Steps, x => x.Text.Contains("\"features\":[],\"parts\"", StringComparison.Ordinal));
        Assert.Equal(4, await t.Db.AiRuns.CountAsync(r => r.Status == AiRunStatus.LimitReached && r.PromptTokens == 0));
    }

    /// <summary>What a person asks and a provider answers can hold characters the database refuses, or be cut in the middle of one: the run is written down in any case, and the person gets an answer.</summary>
    [DbFact]
    public async Task Odd_characters_do_not_break_a_run()
    {
        const string fine = """{"message":"ok","mode":"append","features":[]}""";
        var smileys = "x" + string.Concat(Enumerable.Repeat("\U0001F600", 40_000));
        await using var t = await TestDatabase.CreateAsync();
        var admin = await t.AddUserAsync("Ada", UserRole.Admin);
        var model = (await ModelService.CreateAsync(t.Db, admin.Id, "Plate", null, null)).Value!;
        var studio = (await StudioService.OpenAsync(t.Db, Actor.Of(admin.Id), model.Id))!.Studios[0];
        var failed = new List<string>();
        foreach (var (name, prompt, answer) in new[]
                 {
                     ("a null character in the answer", "a plate", """{"message":"a\u0000b","mode":"append","features":[]}"""), ("half a character in the answer", "a plate", """{"message":"a\ud83d","mode":"append","features":[]}"""),
                     ("a null character around the answer", "a plate", "\0 " + fine), ("a long answer", "a plate", fine + smileys), ("a long request", smileys, fine),
                 })
        {
            var services = Services(new FakeProvider { Content = answer });
            await t.Db.AiRuns.ExecuteDeleteAsync();
            await t.Db.AiProfiles.IgnoreQueryFilters().ExecuteDeleteAsync();
            t.Db.ChangeTracker.Clear();
            await AiAdmin.SaveAsync(new AiContext(t.Db, services, admin.Id), null, new AiProfileInput("Mine", AiProvider.OpenAiCompatible, null, "https://api.provider.test/v1", "m", "sk-secret", false, null));
            try
            {
                var (result, failure) = await ModelAssistant.AssistAsync(t.Db, services, admin.Id, studio.Id, new ModelAssistant.Request(prompt, Answer(StudioContent.Empty), null, "en"), null, false);
                Assert.True(result is not null || failure is not null);
                t.Db.ChangeTracker.Clear();
                var run = await t.Db.AiRuns.Include(r => r.Steps).SingleAsync();
                Assert.True(run.EndDate is not null && run.Steps.Count >= 2 && run.PromptTokens == 700, $"status {run.Status}, {run.Steps.Count} steps, {run.PromptTokens} tokens");
            }
            catch (Exception ex)
            {
                t.Db.ChangeTracker.Clear();
                failed.Add($"{name}: {ex.GetType().Name} {ex.InnerException?.Message ?? ex.Message}");
            }
        }

        Assert.True(failed.Count == 0, string.Join('\n', failed));
    }

    /// <summary>A key that cannot be removed (the volume is full or read-only) keeps the profile at the server it belongs to: at no moment does the old key stand next to the new address.</summary>
    [DbFact]
    public async Task The_new_address_is_saved_only_when_the_old_key_is_gone()
    {
        await using var t = await TestDatabase.CreateAsync();
        var admin = await t.AddUserAsync("Ada", UserRole.Admin);
        var services = Services(new FakeProvider(), t.Db);
        var c = new AiContext(t.Db, services, admin.Id);
        var input = new AiProfileInput("Mine", AiProvider.OpenAiCompatible, null, "https://api.provider.test/v1", "m", "sk-secret", false, null);
        var profile = (await AiAdmin.SaveAsync(c, null, input)).Saved!;
        await MeshService.SaveAsync(c, new MeshSettings(), "msy-secret", false);
        var data = services.GetRequiredService<Microsoft.Extensions.Configuration.IConfiguration>()["DataDirectory"]!;
        var keys = Directory.GetFiles(Path.Combine(data, "secrets", "ai"));
        Assert.Equal(2, keys.Length);

        // a folder in the place of the file: neither deleting nor replacing it works, on every system
        foreach (var key in keys)
        {
            File.Move(key, key + ".kept");
            Directory.CreateDirectory(key);
        }

        await Assert.ThrowsAnyAsync<Exception>(() => AiAdmin.SaveAsync(c, profile.Id, input with { BaseUrl = "https://evil.test/v1", ApiKey = "sk-other" }));
        await Assert.ThrowsAnyAsync<Exception>(() => MeshService.SaveAsync(c, new MeshSettings { BaseUrl = "https://evil.test" }, "msy-other", false));
        t.Db.ChangeTracker.Clear();
        Assert.Equal("https://api.provider.test/v1", (await t.Db.AiProfiles.SingleAsync()).BaseUrl);
        Assert.Equal(MeshyClient.DefaultBaseUrl, (await AiSettings.LoadAsync(t.Db)).Mesh.BaseUrl);
    }

    [DbFact]
    public async Task A_copy_of_a_profile_with_a_long_name_has_a_name_of_its_own()
    {
        await using var t = await TestDatabase.CreateAsync();
        var admin = await t.AddUserAsync("Ada", UserRole.Admin);
        var c = new AiContext(t.Db, Services(new FakeProvider()), admin.Id);
        var profile = (await AiAdmin.SaveAsync(c, null, new AiProfileInput(new string('a', 80), AiProvider.OpenAiCompatible, null, "https://api.provider.test/v1", "m", null, false, null))).Saved!;
        await AiAdmin.DuplicateAsync(c, profile.Id, "copy");
        await AiAdmin.DuplicateAsync(c, profile.Id, "copy");
        var names = await t.Db.AiProfiles.Select(p => p.Name).ToListAsync();
        Assert.Equal(3, names.Distinct().Count());
        Assert.All(names, n => Assert.Equal(80, n.Length));
    }

    /// <summary>What went wrong at a provider is told in the language of the person: these sentences stand in the chat of the editor and on the pages of the administrator.</summary>
    [Fact]
    public async Task What_goes_wrong_at_a_provider_is_told_in_the_language_of_the_person()
    {
        static AiRequest Ask(bool stream = false) => new() { Messages = [AiMessage.User("a plate")], OnDelta = stream ? _ => { } : null };
        static async Task<List<string?>> TellAsync()
        {
            var told = new List<string?>();
            foreach (var (status, body, type, stream) in new[]
            {
                (401, "{}", "application/json", false), (404, """{"error":{"message":"no such model"}}""", "application/json", false), (200, "no json", "application/json", false),
                (200, """{"choices":[{"message":{"content":""},"finish_reason":"length"}]}""", "application/json", false), (200, """{"choices":[{"message":{"content":""},"finish_reason":"stop"}]}""", "application/json", false),
                (200, "data: {\"choices\":[]}\n\n", "text/event-stream", true), (200, "data: {\"error\":{\"code\":7}}\n\n", "text/event-stream", true),
            })
            {
                using var client = new HttpClient(new Answers(status, body, type));
                told.Add((await ChatCompletionsClient.CompleteAsync(client, "http://ai.test/v1", "k", "m", Ask(stream), 1000)).Error);
            }

            using (var cut = new HttpClient(new Answers(200, """{"choices":[{"message":{"content":"half"},"finish_reason":"length"}]}""", "application/json")))
            {
                told.Add((await ChatCompletionsClient.CompleteAsync(cut, "http://ai.test/v1", "k", "m", Ask(), 1000)).Note);
            }

            foreach (var (status, body) in new[] { (401, "{}"), (500, "{}"), (200, "{}"), (200, "no json") })
            {
                using var client = new HttpClient(new Answers(status, body, "application/json"));
                told.Add((await ChatCompletionsClient.ListModelsAsync(client, "http://ai.test/v1", "k")).error);
            }

            ChatGptAccount Account(int status, string body, TokenStore store, string type = "application/json")
                => new(store, () => new HttpClient(new Answers(status, body, type)), ChatGptEndpoints.Default, new ChatGptLoginState(), "MatShape", "matshape", Text.T("Ai.ChatGpt.Where"));
            foreach (var (status, body) in new[] { (404, "{}"), (429, "{}"), (500, "{}"), (200, "{}") })
            {
                told.Add((await Account(status, body, new TokenStore()).StartLoginAsync()).Error);
            }

            string Signed(DateTime until) => JsonSerializer.Serialize(new ChatGptAccount.TokenSet { AccessToken = "a", RefreshToken = "r", ExpiresAt = until });
            var valid = Signed(DateTime.UtcNow.AddHours(1));
            var over = Signed(DateTime.UtcNow.AddHours(-1));
            told.Add((await Account(200, "{}", new TokenStore()).GetAccessTokenAsync()).Error);
            told.Add((await Account(400, """{"error":"invalid_grant"}""", new TokenStore { Json = over }).GetAccessTokenAsync()).Error);
            told.Add((await Account(400, """{"error":"refresh_token_reused"}""", new TokenStore { Json = over }).GetAccessTokenAsync()).Error);
            told.Add((await Account(503, "{}", new TokenStore { Json = over }).GetAccessTokenAsync()).Error);
            foreach (var (status, body) in new[] { (403, "{}"), (429, "{}"), (500, "{}"), (200, ""), (200, "data: {\"type\":\"response.completed\"}\n\n"), (200, "data: {\"type\":\"response.incomplete\"}\n\n"), (200, "data: {\"type\":\"response.failed\"}\n\n") })
            {
                told.Add((await Account(status, body, new TokenStore { Json = valid }, "text/event-stream").CompleteAsync("m", [AiMessage.User("a plate")])).Error);
            }

            return told;
        }

        var (english, german) = (await Languages.In("en", TellAsync), await Languages.In("de", TellAsync));
        Assert.All(english, text => Assert.False(string.IsNullOrWhiteSpace(text)));
        Assert.All(english.Zip(german), x => Assert.NotEqual(x.First, x.Second));
        Assert.All(english, text => Assert.DoesNotMatch("[äöüßÄÖÜ]| (nicht|hat|wurde|ist|bitte|keine?) |fehlgeschlagen|unbekannt", text));
    }

    private sealed class TokenStore : IChatGptTokenStore
    {
        public string? Json { get; set; }

        public Task<string?> LoadAsync(CancellationToken ct) => Task.FromResult(Json);

        public Task SaveAsync(string? json, CancellationToken ct)
        {
            Json = json;
            return Task.CompletedTask;
        }
    }

    /// <summary>A server that says the same to everything.</summary>
    private sealed class Answers(int status, string body, string type) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => Task.FromResult(new HttpResponseMessage((HttpStatusCode)status) { Content = new StringContent(body, Encoding.UTF8, type) });
    }

    /// <summary>A provider with an OpenAI-compatible interface: a list of one model, and an empty change as the answer to everything.</summary>
    private sealed class FakeProvider : HttpMessageHandler
    {
        private int _asked;

        public TimeSpan Delay { get; init; }

        public string Content { get; init; } = """{"message":"ok","mode":"append","features":[{"id":"n","type":"variable","params":{}}]}""";

        public List<string?> Keys { get; } = [];

        public int Asked => _asked;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            lock (Keys)
            {
                Keys.Add(request.Headers.Authorization?.ToString());
            }

            if (request.Method == HttpMethod.Get)
            {
                return Json("""{"data":[{"id":"m"}]}""");
            }

            Interlocked.Increment(ref _asked);
            await Task.Delay(Delay, cancellationToken);
            return Json($$$"""{"choices":[{"message":{"role":"assistant","content":{{{JsonSerializer.Serialize(Content)}}}},"finish_reason":"stop"}],"usage":{"prompt_tokens":700,"completion_tokens":50}}""");
        }

        private static HttpResponseMessage Json(string json) => new(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
    }

    private static ServiceProvider Services(HttpMessageHandler? provider = null, AppDbContext? db = null)
    {
        var data = Path.Combine(Path.GetTempPath(), "matshape-ai-" + Guid.NewGuid().ToString("N"));
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDataProtection();
        if (provider is null)
        {
            services.AddHttpClient();
        }
        else
        {
            services.AddHttpClient("ai").ConfigurePrimaryHttpMessageHandler(() => provider);
        }

        services.AddSingleton<Microsoft.Extensions.Configuration.IConfiguration>(new Microsoft.Extensions.Configuration.ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["DataDirectory"] = data }).Build());
        if (db is not null)
        {
            services.AddSingleton(new AccountService(db, new PasswordService()));
        }

        services.AddSingleton<AiSecretStore>();
        services.AddSingleton<AiRateLimiter>();
        services.AddSingleton<ChatGptLoginStates>();
        return services.BuildServiceProvider();
    }
}
