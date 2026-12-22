using MatShape.Data;
using MatShape.Localization;
using MatShape.Services;
using MatShape.Services.Models;
using Microsoft.AspNetCore.Mvc;

namespace MatShape.Pages.Models;

/// <summary>The trash: the models the person deleted in the last <see cref="ModelService.TrashDays"/> days, to bring back or to delete for good. Only their owner sees them (<see cref="ModelService"/>).</summary>
public sealed class TrashModel(AppDbContext db) : AppPageModel
{
    private const int PageSize = 25;

    public TrashPage Listing { get; private set; } = new([], 0);

    public PagerModel Pager { get; private set; } = null!;

    public string Zone => Me.TimeZone;

    public async Task OnGetAsync()
    {
        var page = ListQuery.Page(Request);
        Listing = await ModelService.TrashAsync(db, UserId, page, PageSize);
        Pager = new PagerModel { Page = page, PageSize = PageSize, Total = Listing.Total, Url = p => $"/Models/Trash?page={p}" };
    }

    public async Task<IActionResult> OnPostRestoreAsync(long id, string? name)
    {
        if (!await ModelService.RestoreDeletedAsync(db, UserId, id))
        {
            return NotFound();
        }

        Flash(Text.T("Trash.Restored", name ?? string.Empty));
        return LocalRedirect("/Models/Trash");
    }

    public async Task<IActionResult> OnPostDeleteAsync(long id, string? name)
    {
        if (!await ModelService.DeleteForGoodAsync(db, UserId, id))
        {
            return NotFound();
        }

        Flash(Text.T("Trash.Deleted", name ?? string.Empty));
        return LocalRedirect("/Models/Trash");
    }

    /// <summary>"in 12 days": when the housekeeping removes the model.</summary>
    public static string Left(TrashRow row) => (int)Math.Ceiling((row.GoneDate - DateTime.UtcNow).TotalDays) is > 1 and var days ? Text.T("Trash.InDays", days) : Text.T("Trash.Tomorrow");
}
