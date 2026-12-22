using System.Text.Json;
using MatShape.Data;
using MatShape.Services.Auth;
using MatShape.Services.Models;
using Microsoft.EntityFrameworkCore;

namespace MatShape.Tests;

/// <summary>
/// The end of a model: the trash its owner brings it back from, deleting for good, what the housekeeping does after a month – and the erasure of an account, after which nothing of the
/// person may be left anywhere.
/// </summary>
public sealed class TrashTests
{
    private const string Plate = """{"features":[{"id":"v","type":"variable","name":"w","params":{"name":"w","value":"10"}}],"parts":{},"rollback":null}""";

    [DbFact]
    public async Task A_deleted_model_comes_back_with_everything_it_had()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, bob, model) = await ModelAsync(t);
        Assert.True(await ModelService.DeleteAsync(t.Db, ada.Id, model.Id));
        t.Db.ChangeTracker.Clear();
        Assert.Null(await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id));

        // only the owner sees it in the trash
        Assert.Equal(0, await ModelService.TrashCountAsync(t.Db, bob.Id));
        Assert.False(await ModelService.RestoreDeletedAsync(t.Db, bob.Id, model.Id));
        Assert.False(await ModelService.DeleteForGoodAsync(t.Db, bob.Id, model.Id));
        var row = Assert.Single((await ModelService.TrashAsync(t.Db, ada.Id, 1, 10)).Rows);
        Assert.Equal(("Plate", 1, 1), (row.Name, row.Studios, row.Members));
        Assert.Equal(TimeSpan.FromDays(ModelService.TrashDays), row.GoneDate - row.DeletedDate);

        Assert.True(await ModelService.RestoreDeletedAsync(t.Db, ada.Id, model.Id));
        Assert.Equal(0, await ModelService.TrashCountAsync(t.Db, ada.Id));
        Assert.Contains("\"w\"", (await StudioService.OpenAsync(t.Db, Actor.Of(bob.Id), model.Id))!.Studios[0].Content);
        Assert.Equal(1, (await VersionService.ListAsync(t.Db, Actor.Of(ada.Id), model.Id, new VersionQuery(null, "created", true), 1, 10))!.Total);
        Assert.Equal(2, (await HistoryService.ListAsync(t.Db, Actor.Of(ada.Id), model.Id, new HistoryQuery(), 1, 10))!.Total);
        Assert.False(await ModelService.RestoreDeletedAsync(t.Db, ada.Id, model.Id)); // it is not in the trash any more
    }

    [DbFact]
    public async Task Deleted_for_good_leaves_nothing_but_the_numbers_of_the_ai()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, _, model) = await ModelAsync(t);
        var run = await RunAsync(t, ada.Id, model.Id);
        var other = (await ModelService.CreateAsync(t.Db, ada.Id, "Other", null, null)).Value!;
        Assert.False(await ModelService.DeleteForGoodAsync(t.Db, ada.Id, model.Id)); // not from the list, only out of the trash

        Assert.True(await ModelService.DeleteAsync(t.Db, ada.Id, model.Id));
        Assert.True(await ModelService.DeleteForGoodAsync(t.Db, ada.Id, model.Id));
        t.Db.ChangeTracker.Clear();
        await NothingLeftAsync(t, model.Id);
        var left = await t.Db.AiRuns.AsNoTracking().Include(r => r.Steps).SingleAsync(r => r.Id == run);
        Assert.Equal((null, null, null, 120, 0), (left.ModelId, left.StudioId, left.Prompt, left.TotalTokens, left.Steps.Count));
        Assert.NotNull(await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), other.Id));
    }

    [DbFact]
    public async Task The_housekeeping_empties_the_trash_after_a_month()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, _, model) = await ModelAsync(t);
        var recent = (await ModelService.CreateAsync(t.Db, ada.Id, "Recent", null, null)).Value!;
        await ModelService.DeleteAsync(t.Db, ada.Id, model.Id);
        await ModelService.DeleteAsync(t.Db, ada.Id, recent.Id);
        await t.Db.Models.IgnoreQueryFilters().Where(m => m.Id == model.Id).ExecuteUpdateAsync(s => s.SetProperty(m => m.UpdateDate, DateTime.UtcNow.AddDays(-ModelService.TrashDays - 1)));
        var stuck = await RunAsync(t, ada.Id, recent.Id);
        await t.Db.AiRuns.Where(r => r.Id == stuck).ExecuteUpdateAsync(s => s.SetProperty(r => r.Status, AiRunStatus.Running).SetProperty(r => r.StartDate, DateTime.UtcNow.AddDays(-2)));

        var result = await new Services.InstanceService(t.Db, null!, null!).CleanUpAsync();
        Assert.Equal(1, result.Models);
        t.Db.ChangeTracker.Clear();
        await NothingLeftAsync(t, model.Id);
        Assert.Equal("Recent", Assert.Single((await ModelService.TrashAsync(t.Db, ada.Id, 1, 10)).Rows).Name);
        Assert.Equal(AiRunStatus.Error, await t.Db.AiRuns.Where(r => r.Id == stuck).Select(r => r.Status).SingleAsync());
    }

    [DbFact]
    public async Task Erasing_an_account_leaves_nothing_of_the_person()
    {
        await using var t = await TestDatabase.CreateAsync();
        var (ada, bob, model) = await ModelAsync(t);
        var trashed = (await ModelService.CreateAsync(t.Db, ada.Id, "In the trash", null, null)).Value!;
        await ModelService.DeleteAsync(t.Db, ada.Id, trashed.Id);

        // Bob asked the AI about the model of Ada, and Ada worked in a model of Bob
        var bobsRun = await RunAsync(t, bob.Id, model.Id);
        var bobs = (await ModelService.CreateAsync(t.Db, bob.Id, "Bob's", null, null)).Value!;
        await ModelService.AddMemberAsync(t.Db, bob.Id, bobs.Id, ada.Email, ModelRole.Editor);
        var studio = (await StudioService.OpenAsync(t.Db, Actor.Of(bob.Id), bobs.Id))!.Studios[0];
        Assert.Equal(SaveStatus.Saved, (await StudioService.SaveAsync(t.Db, ada.Id, studio.Id, studio.Revision, Plate)).Status);
        await VersionService.CreateAsync(t.Db, ada.Id, bobs.Id, "By Ada", null);

        // the export has it all: the models with history and trash, and what Ada did at Bob's
        var data = new AccountDataService(t.Db);
        using var file = new MemoryStream();
        await data.ExportAsync(ada.Id, file);
        using var export = JsonDocument.Parse(file.ToArray());
        var root = export.RootElement;
        Assert.Equal("ada@example.com", root.GetProperty("account").GetProperty("email").GetString());
        var models = root.GetProperty("models").EnumerateArray().ToList();
        Assert.Equal(["Plate", "In the trash"], models.Select(m => m.GetProperty("name").GetString()));
        Assert.True(models[1].GetProperty("deleted").GetBoolean());
        Assert.Equal("w", models[0].GetProperty("partStudios")[0].GetProperty("content").GetProperty("features")[0].GetProperty("name").GetString());
        Assert.Equal(1, models[0].GetProperty("versions").GetArrayLength());
        Assert.Equal(2, models[0].GetProperty("history").GetArrayLength());
        Assert.Equal(1, root.GetProperty("sharedWithYou")[0].GetProperty("yourChanges").GetArrayLength());

        t.Db.ChangeTracker.Clear();
        await data.EraseAsync(ada.Id);
        await NothingLeftAsync(t, model.Id);
        await NothingLeftAsync(t, trashed.Id);
        Assert.False(await t.Db.Users.IgnoreQueryFilters().AnyAsync(u => u.Id == ada.Id));
        Assert.Null(await t.Db.AiRuns.Where(r => r.Id == bobsRun).Select(r => r.Prompt).SingleAsync());

        // what she did at Bob's is still there, without her
        var steps = (await HistoryService.ListAsync(t.Db, Actor.Of(bob.Id), bobs.Id, new HistoryQuery(), 1, 10))!.Rows;
        Assert.Equal((2, null), (steps.Count, steps[0].By));
        Assert.False(await t.Db.StudioChanges.AnyAsync(c => c.UserId == ada.Id || c.CreateUserId == ada.Id || c.UpdateUserId == ada.Id));
        Assert.False(await t.Db.ModelVersions.AnyAsync(v => v.CreateUserId == ada.Id || v.UpdateUserId == ada.Id));
        Assert.False(await t.Db.PartStudios.IgnoreQueryFilters().AnyAsync(s => s.CreateUserId == ada.Id || s.UpdateUserId == ada.Id));
        Assert.False(await t.Db.Models.IgnoreQueryFilters().AnyAsync(m => m.UpdateUserId == ada.Id));
    }

    private static async Task NothingLeftAsync(TestDatabase t, long modelId)
    {
        Assert.False(await t.Db.Models.IgnoreQueryFilters().AnyAsync(m => m.Id == modelId));
        Assert.False(await t.Db.PartStudios.IgnoreQueryFilters().AnyAsync(s => s.ModelId == modelId));
        Assert.False(await t.Db.StudioChanges.IgnoreQueryFilters().AnyAsync(c => c.ModelId == modelId));
        Assert.False(await t.Db.ModelVersions.IgnoreQueryFilters().AnyAsync(v => v.ModelId == modelId));
        Assert.False(await t.Db.ModelMembers.IgnoreQueryFilters().AnyAsync(m => m.ModelId == modelId));
        Assert.False(await t.Db.AiRuns.AnyAsync(r => r.ModelId == modelId));
    }

    private static async Task<long> RunAsync(TestDatabase t, long userId, long modelId)
    {
        var run = new AiRun
        {
            Action = AiAction.Model, Status = AiRunStatus.Done, ModelId = modelId, UserId = userId, PromptTokens = 100, CompletionTokens = 20, StartDate = DateTime.UtcNow, Prompt = "a plate",
            Steps = [new AiRunStep { Number = 1, Kind = AiStepKind.Message, Text = "secret", OccurredDate = DateTime.UtcNow }],
        };
        t.Db.AiRuns.Add(run);
        await t.Db.SaveChangesAsync();
        t.Db.ChangeTracker.Clear();
        return run.Id;
    }

    /// <summary>A model of Ada with one saved change and a version, shared with Bob as an editor.</summary>
    private static async Task<(User Ada, User Bob, Model Model)> ModelAsync(TestDatabase t)
    {
        var ada = await t.AddUserAsync("Ada");
        var bob = await t.AddUserAsync("Bob");
        var model = (await ModelService.CreateAsync(t.Db, ada.Id, "Plate", null, null)).Value!;
        await ModelService.AddMemberAsync(t.Db, ada.Id, model.Id, bob.Email, ModelRole.Editor);
        var studio = (await StudioService.OpenAsync(t.Db, Actor.Of(ada.Id), model.Id))!.Studios[0];
        Assert.Equal(SaveStatus.Saved, (await StudioService.SaveAsync(t.Db, ada.Id, studio.Id, studio.Revision, Plate)).Status);
        Assert.True((await VersionService.CreateAsync(t.Db, ada.Id, model.Id, "V1", null)).Ok);
        return (ada, bob, model);
    }
}
