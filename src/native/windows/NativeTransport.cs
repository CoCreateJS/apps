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
    private bool ready;
    private bool connected;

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

        origin = candidate;
        Handshake();
    }

    private void Handshake()
    {
        if (!ready || connected || origin == null || HttpsOrigin(view.Source) != origin) return;
        var capabilities = config.GetProperty("capabilities").EnumerateArray()
            .Where(value => value.GetString() == "apps.windows")
            .Select(value => value.GetString()).ToArray();
        try
        {
            view.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                protocolVersion = 1,
                capabilities
            }));
            connected = true;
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
        ready = connected = false;
    }

    private void Receive(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        var source = HttpsOrigin(args.Source);
        if (source == null || source != HttpsOrigin(view.Source) ||
            (source != localOrigin && !config.GetProperty("allowedOrigins").EnumerateArray()
                .Any(value => value.GetString() == source))) return;
        string message;
        try { message = args.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }
        if (message == "cocreate:ready")
        {
            ready = true;
            Handshake();
            return;
        }
        if (connected && source == origin) receiver(message);
    }

    public void Send(string message)
    {
        if (connected && origin != null && HttpsOrigin(view.Source) == origin)
            view.PostWebMessageAsString(message);
    }

    public void Dispose()
    {
        origin = null;
        ready = connected = false;
        view.WebMessageReceived -= Receive;
        view.NavigationStarting -= NavigationStarting;
    }
}
