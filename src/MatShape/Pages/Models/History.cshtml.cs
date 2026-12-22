using System.Globalization;
using MatShape.Data;
using MatShape.Localization;
using MatShape.Services;
using MatShape.Services.Models;
using Microsoft.AspNetCore.Mvc;

namespace MatShape.Pages.Models;

/// <summary>
/// The history of a model: every saved change, newest first, of one Part Studio or of all. The people of the model see it and can look at a state read-only; editors bring one back. (Named states
/// are the versions, on their own page.) The rights are checked in <see cref="HistoryService"/>.
/// </summary>
public sealed class HistoryModel(AppDbContext db) : AppPageModel
{
    private const int PageSize = 25;

    [BindProperty(SupportsGet = true)] public long Id { get; set; }

    public string ModelName { get; private set; } = string.Empty;

    public bool CanEdit { get; private set; }

    public bool IsOwner { get; private set; }

    public ToolbarModel Toolbar { get; private set; } = null!;

    public PagerModel Pager { get; private set; } = null!;

    public HistoryPage Listing { get; private set; } = new([], 0);

    public string Zone => Me.TimeZone;

    public async Task<IActionResult> OnGetAsync()
    {
        var actor = Actor.Of(UserId);
        if (await ModelAccess.InsideAsync(db, actor, Id) is not { } access)
        {
            return NotFound();
        }

        ModelName = access.Model.Name;
        CanEdit = access.CanEdit;
        IsOwner = access.IsOwner;

        var tabs = await HistoryService.StudiosAsync(db, actor, Id);
        long? tab = long.TryParse(ListQuery.Text(Request, "studio"), out var wanted) && tabs.Any(t => t.Id == wanted) ? wanted : null;
        var page = ListQuery.Page(Request);
        Listing = await HistoryService.ListAsync(db, actor, Id, new HistoryQuery(tab), page, PageSize) ?? Listing;
        Toolbar = new ToolbarModel
        {
            Id = "history",
            Action = "/Models/History",
            Label = Text.T("History.Title"),
            Searchable = false,
            Filters = tabs.Count < 2 ? [] :
            [
                new FilterField("studio", Text.T("History.Col.Tab"),
                    [.. tabs.Select(t => new FilterOption(Key(t.Id), t.Deleted ? $"{t.Name} ({Text.T("History.TabDeleted")})" : t.Name))], tab is { } chosen ? Key(chosen) : null),
            ],
            Keep = new Dictionary<string, string?> { ["id"] = Key(Id) },
            Total = Listing.Total,
            Matching = Listing.Total,
            Noun = Text.T("History.Many"),
            NounOne = Text.T("History.One"),
        };
        Pager = new PagerModel { Page = page, PageSize = PageSize, Total = Listing.Total, Url = Toolbar.UrlWithPage };
        return Page();
    }

    public async Task<IActionResult> OnPostRestoreAsync(long change)
    {
        var state = await HistoryService.StateAsync(db, Actor.Of(UserId), Id, change);
        var restored = await HistoryService.RestoreAsync(db, UserId, Id, change);
        if (state is null || restored.NotAllowed)
        {
            return NotFound();
        }

        if (!restored.Ok)
        {
            FlashError(restored.Error!);
            return LocalRedirect($"/Models/History?id={Id}");
        }

        Flash(Text.T("History.Restored", state.Row.StudioName, Dates.Stamp(state.Row.SavedDate, Zone)));
        return LocalRedirect($"/Models/History?id={Id}");
    }

    /// <summary>What a step did, in one line.</summary>
    public string Line(HistoryRow row) => DiffText.Line(row.Summary, row.Kind, at => Dates.Stamp(at, Zone));

    private static string Key(long id) => id.ToString(CultureInfo.InvariantCulture);
}
