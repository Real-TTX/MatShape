using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Html;

namespace MatShape.Localization;

/// <summary>
/// The texts the browser needs: the attributes of &lt;html&gt; that MatUi reads for its own dialogs and messages (lang, data-dlg-*, data-msg-*, data-pk-*), and every key
/// that starts with <c>Js.</c> as a JSON block for the scripts (read with <c>t('the key')</c>; never executed, the CSP stays strict).
/// </summary>
public static class ClientTexts
{
    public static IHtmlContent RootAttributes()
    {
        var attributes = new (string Name, string Key)[]
        {
            ("data-dlg-ok", "Common.Dialog.Ok"), ("data-dlg-cancel", "Common.Dialog.Cancel"), ("data-dlg-close", "Common.Dialog.Close"),
            ("data-dlg-confirm", "Common.Dialog.Confirm"), ("data-dlg-notice", "Common.Dialog.Notice"), ("data-dlg-input", "Common.Dialog.Input"),
            ("data-msg-required", "Common.Validation.Required"), ("data-copied", "Common.Copied"),
        };
        var html = new StringBuilder($"lang=\"{Languages.Current}\"");
        foreach (var (name, key) in attributes)
        {
            html.Append(' ').Append(name).Append("=\"").Append(WebUtility.HtmlEncode(Text.T(key))).Append('"');
        }

        return new HtmlString(html.ToString());
    }

    /// <summary>The groups the scripts outside of the editor read (wwwroot/js/*.js): the sign in the top bar, signing out, the models of an AI profile, an editor that did not load.</summary>
    private static readonly string[] PageGroups = ["Js.Offline.", "Js.SignOut.", "Js.Ai.", "Js.Save.", "Js.Studio.Fail."];

    /// <summary>The texts as a block of the page: all of them for the editor, for every other page only the groups its scripts read – the editor has far more text than such a page itself.</summary>
    public static IHtmlContent Script(bool editor = false)
    {
        var language = Languages.Current;
        var texts = TextCatalog.Entries.Where(e => e.Key.StartsWith("Js.", StringComparison.Ordinal) && (editor || PageGroups.Any(g => e.Key.StartsWith(g, StringComparison.Ordinal))))
            .ToDictionary(e => e.Key, e => TextCatalog.Find(e.Key, language) ?? e.Key, StringComparer.Ordinal);

        // "<" is written as < by the serializer, so the block cannot close itself.
        return new HtmlString($"<script type=\"application/json\" id=\"ms-texts\">{JsonSerializer.Serialize(texts)}</script>");
    }
}
