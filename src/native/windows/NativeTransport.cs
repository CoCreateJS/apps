using Microsoft.Web.WebView2.Core;
using System.Text.Json;

namespace CoCreate.Apps;

internal sealed class NativeTransport : IDisposable
{
    private readonly CoreWebView2 view;
    private readonly JsonElement config;
    private readonly Action<string> receiver;
    private readonly string localOrigin;
    private string? origin;

    public NativeTransport(CoreWebView2 view, JsonElement config, string localOrigin, Action<string> receiver)
    {
        this.view = view;
        this.config = config;
        this.localOrigin = localOrigin;
        this.receiver = receiver;
        view.WebMessageReceived += Receive;
        view.NavigationStarting += NavigationStarting;
    }

    private static string? HttpsOrigin(string url)
    {
        return Uri.TryCreate(url, UriKind.Absolute, out var uri) &&
            uri.Scheme == "https" && uri.UserInfo.Length == 0
            ? uri.GetLeftPart(UriPartial.Authority) : null;
    }

    public void Connect(string url)
    {
        origin = null;
        var candidate = HttpsOrigin(url);
        if (candidate == null || candidate != HttpsOrigin(view.Source) ||
            (candidate != localOrigin && !config.GetProperty("allowedOrigins").EnumerateArray()
                .Any(value => value.GetString() == candidate))) return;

        var capabilities = config.GetProperty("capabilities").EnumerateArray()
            .Where(value => value.GetString() == "apps.windows")
            .Select(value => value.GetString()).ToArray();
        origin = candidate;
        try
        {
            view.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                protocolVersion = 1,
                capabilities
            }));
        }
        catch
        {
            origin = null;
            throw;
        }
    }

    private void NavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs args)
    {
        origin = null;
    }

    private void Receive(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (origin == null || HttpsOrigin(args.Source) != origin ||
            HttpsOrigin(view.Source) != origin) return;
        string message;
        try { message = args.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }
        receiver(message);
    }

    public void Send(string message)
    {
        if (origin != null && HttpsOrigin(view.Source) == origin)
            view.PostWebMessageAsString(message);
    }

    public void Dispose()
    {
        origin = null;
        view.WebMessageReceived -= Receive;
        view.NavigationStarting -= NavigationStarting;
    }
}
