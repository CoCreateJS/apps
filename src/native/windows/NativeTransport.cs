using Microsoft.Web.WebView2.Core;
using System.Text.Json;

namespace CoCreate.Apps;

internal sealed class NativeTransport : IDisposable
{
    private readonly CoreWebView2 view;
    private readonly JsonElement config;
    private readonly Action<string, string> receiver;
    private readonly string localOrigin;
    private string? origin;
    private bool ready;
    private bool connected;
    private string? connectionId;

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
        connectionId = Guid.NewGuid().ToString("N");
        try
        {
            view.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                protocolVersion = 1,
                capabilities,
                connectionId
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
        connectionId = null;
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
        if (!connected || source != origin || connectionId == null) return;
        try
        {
            using var document = JsonDocument.Parse(message);
            var envelope = document.RootElement;
            if (envelope.ValueKind == JsonValueKind.Object &&
                envelope.TryGetProperty("connectionId", out var id) &&
                id.ValueKind == JsonValueKind.String && id.GetString() == connectionId &&
                envelope.TryGetProperty("message", out var payload) &&
                payload.ValueKind == JsonValueKind.String)
                receiver(connectionId, payload.GetString()!);
        }
        catch (JsonException) { }
    }

    public void Send(string connectionId, string message)
    {
        if (connected && connectionId == this.connectionId && origin != null && HttpsOrigin(view.Source) == origin)
            view.PostWebMessageAsString(JsonSerializer.Serialize(new { connectionId, message }));
    }

    public void Dispose()
    {
        origin = null;
        ready = connected = false;
        connectionId = null;
        view.WebMessageReceived -= Receive;
        view.NavigationStarting -= NavigationStarting;
    }
}
