using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using MatShape.Data;
using MatShape.Services;
using Microsoft.EntityFrameworkCore;

namespace MatShape;

/// <summary>
/// Docker <c>HEALTHCHECK</c> without curl: the app asks its own <c>/api/health</c> (platform contract: 200 for ok and degraded, 503 for down, so a degraded app is not
/// restarted) and answers with an exit code.
/// </summary>
public static partial class HealthCheck
{
    [GeneratedRegex(@":(\d+)")]
    private static partial Regex PortRegex();

    public static async Task<int> RunAsync()
    {
        var urls = Environment.GetEnvironmentVariable("ASPNETCORE_URLS");
        var match = PortRegex().Match(urls ?? string.Empty);
        var port = match.Success ? match.Groups[1].Value : "3939";

        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
            var response = await http.GetAsync($"http://localhost:{port}/api/health");
            return response.IsSuccessStatusCode ? 0 : 1;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return 1;
        }
    }
}

public static class Database
{
    /// <summary>The variable whose value seeds the first administrator (<see cref="SeedAdminAsync(WebApplication)"/>).</summary>
    public const string AdminPasswordVariable = "MATSHAPE_ADMIN_PASSWORD";

    /// <summary>The address the seeded administrator signs in with (the local form, <c>/Account/Login?local=1</c>).</summary>
    public const string SeededAdminEmail = "admin@matshape.local";

    /// <summary>
    /// A headless install (Mattiverse sets <c>MATSHAPE_ADMIN_PASSWORD</c> to a generated value): while there is no user at all, the administrator
    /// <see cref="SeededAdminEmail"/> is created with that password. Then nobody has to register first, and the registration is closed from the start
    /// (it is open only while there is no user). Without the variable nothing changes; the password of an existing account is never changed from here.
    /// </summary>
    public static async Task SeedAdminAsync(WebApplication app)
    {
        using var scope = app.Services.CreateScope();
        await SeedAdminAsync(scope.ServiceProvider.GetRequiredService<AccountService>(), app.Configuration[AdminPasswordVariable], app.Logger);
    }

    /// <summary>The work of <see cref="SeedAdminAsync(WebApplication)"/>; true when the administrator was created.</summary>
    public static async Task<bool> SeedAdminAsync(AccountService accounts, string? password, ILogger logger)
    {
        if (string.IsNullOrWhiteSpace(password) || await accounts.AnyUserAsync())
        {
            return false;
        }

        var (user, error) = await accounts.RegisterAsync(SeededAdminEmail, "Administrator", password, role: UserRole.Admin);
        if (user is null)
        {
            logger.LogError("The administrator of {Variable} was not created: {Error}", AdminPasswordVariable, error);
            return false;
        }

        logger.LogInformation("Administrator {Email} created from {Variable}.", SeededAdminEmail, AdminPasswordVariable);
        return true;
    }

    /// <summary>Creates and updates the tables. The database container may still be starting: try again for a while before giving up.</summary>
    public static async Task MigrateWithRetryAsync(WebApplication app)
    {
        const int attempts = 30;
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                using var scope = app.Services.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                await db.Database.MigrateAsync();
                app.Logger.LogInformation("The database is up to date.");
                return;
            }
            catch (Exception ex) when (attempt < attempts)
            {
                app.Logger.LogWarning("The database is not ready yet (attempt {Attempt}/{Attempts}): {Message}", attempt, attempts, ex.Message);
                await Task.Delay(TimeSpan.FromSeconds(3));
            }
        }
    }
}

/// <summary>The texts in the JSON a script sends (names, the question to the AI): the character 0 falls out, the database cannot keep it. (Contents are checked by StudioContent.)</summary>
public sealed class SentTextConverter : JsonConverter<string>
{
    public override string? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) => reader.GetString()?.Replace("\0", string.Empty);

    public override void Write(Utf8JsonWriter writer, string value, JsonSerializerOptions options) => writer.WriteStringValue(value);
}

/// <summary>Headers every response carries: no inline script or style (the toolkit needs none), nothing from another site, no guessing of types. The geometry kernel is WebAssembly ('wasm-unsafe-eval' allows compiling it, not eval of script).</summary>
public sealed class SecurityHeaders(RequestDelegate next)
{
    private const string Policy =
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; " +
        "frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

    /// <summary>
    /// Only for the scripts of the two Web Workers that run OpenCascade as WebAssembly (the kernel of the editor, <see cref="KernelWorker"/>, and the IGES reader in /lib/occt):
    /// its embind code builds functions at run time, so these workers may evaluate script. A worker takes the policy of its own script, so every page keeps the strict policy above.
    /// </summary>
    private const string OcctWorkerPolicy =
        "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

    /// <summary>The worker of the geometry kernel (wwwroot/js/cad/kernel/worker.js).</summary>
    public const string KernelWorker = "/js/cad/kernel/worker.js";

    public Task InvokeAsync(HttpContext context)
    {
        var headers = context.Response.Headers;
        var path = context.Request.Path;

        headers["Content-Security-Policy"] = path.StartsWithSegments("/lib/occt", StringComparison.Ordinal) || path.Equals(KernelWorker, StringComparison.Ordinal) ? OcctWorkerPolicy : Policy;
        headers["X-Content-Type-Options"] = "nosniff";
        headers["X-Frame-Options"] = "DENY";
        headers["Referrer-Policy"] = "same-origin";
        headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
        return next(context);
    }
}

/// <summary>
/// The static files as the publish step compressed them (<c>app.js.br</c> beside <c>app.js</c>): a browser that takes Brotli gets the small one – the geometry kernel is 21 MB as it is
/// and 5 MB this way. Nothing is compressed while the app runs, and without the small files (a build for development) the plain ones are sent.
/// </summary>
public sealed class PrecompressedFiles(RequestDelegate next, IWebHostEnvironment env)
{
    /// <summary>Where the address that was asked for is kept: the type of the file follows from it.</summary>
    public const string OriginalPath = "PrecompressedFiles.Path";

    public Task InvokeAsync(HttpContext context)
    {
        var request = context.Request;
        if ((HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method)) && request.Path.Value is { } path && Path.HasExtension(path) && !path.EndsWith(".br", StringComparison.OrdinalIgnoreCase)
            && env.WebRootFileProvider.GetFileInfo(path + ".br") is { Exists: true, IsDirectory: false })
        {
            context.Response.Headers.Append("Vary", "Accept-Encoding");
            if (request.Headers.AcceptEncoding.ToString().Split(',').Any(x => x.Trim().Split(';') is [var name, .. var rest] && name.Equals("br", StringComparison.OrdinalIgnoreCase) && !rest.Any(q => q.Replace(" ", "") is "q=0" or "q=0.0")))
            {
                context.Items[OriginalPath] = path;
                request.Path = path + ".br";
            }
        }

        return next(context);
    }
}

/// <summary>
/// The addresses from the time models were called documents: a page (<c>/Documents/...</c>, bookmarks, the installed app) is sent to <c>/Models/...</c> (not for good: a browser would keep that even when an older version runs again); a request of
/// an editor that was still open (<c>/live/documents/...</c>) is answered by the new address directly, so its changes are not lost.
/// </summary>
public sealed class OldAddresses(RequestDelegate next)
{
    /// <summary>Whether the request came from an editor of that time (a page that stayed open over the update): a tab it adds follows the rules it knows.</summary>
    public static bool FromOldEditor(HttpContext context) => context.Items.ContainsKey(typeof(OldAddresses));

    public Task InvokeAsync(HttpContext context)
    {
        var request = context.Request;
        if (request.Path.StartsWithSegments("/Documents", StringComparison.OrdinalIgnoreCase, out var rest))
        {
            var query = request.QueryString.ToString().Replace("documentId=", "modelId=", StringComparison.OrdinalIgnoreCase);
            context.Response.Redirect("/Models" + rest + query, permanent: false, preserveMethod: !HttpMethods.IsGet(request.Method));
            return Task.CompletedTask;
        }

        if (request.Path.StartsWithSegments("/live/documents", StringComparison.OrdinalIgnoreCase, out var live))
        {
            request.Path = "/live/models" + live;
            context.Items[typeof(OldAddresses)] = true;
        }

        return next(context);
    }
}

/// <summary>The housekeeping that runs by itself (<see cref="InstanceService.CleanUpAsync"/>): old sessions go, a model that was deleted more than 30 days ago is removed for good, the history is thinned out.</summary>
public sealed class MaintenanceService(IServiceScopeFactory scopes, ILogger<MaintenanceService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken);
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    await RunOnceAsync(stoppingToken);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logger.LogWarning(ex, "The housekeeping failed; it tries again later.");
                }

                await Task.Delay(TimeSpan.FromHours(6), stoppingToken);
            }
        }
        catch (OperationCanceledException)
        {
            // the app stops
        }
    }

    public async Task RunOnceAsync(CancellationToken ct)
    {
        using var scope = scopes.CreateScope();
        var result = await scope.ServiceProvider.GetRequiredService<InstanceService>().CleanUpAsync(ct);
        logger.LogInformation("Housekeeping: {Sessions} old sessions, {Models} models and {Steps} steps of the history removed.", result.Sessions, result.Models, result.Steps);
    }
}

/// <summary>
/// A text that is posted empty is an empty string, not <c>null</c>: the properties of the page models are not nullable, so the code never meets a null in a text.
/// </summary>
public sealed class EmptyStringBinderProvider : Microsoft.AspNetCore.Mvc.ModelBinding.IModelBinderProvider
{
    public Microsoft.AspNetCore.Mvc.ModelBinding.IModelBinder? GetBinder(Microsoft.AspNetCore.Mvc.ModelBinding.ModelBinderProviderContext context)
        => context.Metadata.ModelType == typeof(string) ? new EmptyStringBinder() : null;

    private sealed class EmptyStringBinder : Microsoft.AspNetCore.Mvc.ModelBinding.IModelBinder
    {
        public Task BindModelAsync(Microsoft.AspNetCore.Mvc.ModelBinding.ModelBindingContext bindingContext)
        {
            var result = bindingContext.ValueProvider.GetValue(bindingContext.ModelName);
            if (result == Microsoft.AspNetCore.Mvc.ModelBinding.ValueProviderResult.None)
            {
                return Task.CompletedTask;
            }

            bindingContext.ModelState.SetModelValue(bindingContext.ModelName, result);
            bindingContext.Result = Microsoft.AspNetCore.Mvc.ModelBinding.ModelBindingResult.Success(result.FirstValue ?? string.Empty);
            return Task.CompletedTask;
        }
    }
}
