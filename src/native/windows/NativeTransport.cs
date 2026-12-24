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
    private string? challengeId;
    private string? connectionId;

    public event Action<string>? ConnectionOpened;
    public event Action<string>? ConnectionClosed;

    public NativeTransport(CoreWebView2 view, JsonElement config, string localOrigin, Action<string, string> receiver)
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
        var candidate = HttpsOrigin(url);
        if (candidate == null || candidate != HttpsOrigin(view.Source) ||
            (candidate != localOrigin && !config.GetProperty("allowedOrigins").EnumerateArray()
                .Any(value => value.GetString() == candidate))) return;
        if (candidate == origin && (challengeId != null || connectionId != null)) return;

        InvalidateConnection();
        challengeId = null;
        origin = candidate;
        BeginHandshake();
    }

    private void BeginHandshake()
    {
        if (connectionId != null || challengeId != null || origin == null || HttpsOrigin(view.Source) != origin) return;
        challengeId = Guid.NewGuid().ToString("N");
        try
        {
            view.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                type = "cocreate:challenge",
                challengeId
            }));
        }
        catch
        {
            origin = null;
            challengeId = null;
            throw;
        }
    }

    private void Handshake()
    {
        if (connectionId != null || challengeId == null || origin == null || HttpsOrigin(view.Source) != origin) return;
        var capabilities = config.GetProperty("capabilities").EnumerateArray()
            .Where(value => value.GetString() == "apps.windows")
            .Select(value => value.GetString()).ToArray();
        var id = Guid.NewGuid().ToString("N");
        try
        {
            view.PostWebMessageAsJson(JsonSerializer.Serialize(new
            {
                protocolVersion = 1,
                capabilities,
                connectionId = id
            }));
            connectionId = id;
            challengeId = null;
            ConnectionOpened?.Invoke(id);
        }
        catch
        {
            origin = null;
            connectionId = null;
            challengeId = null;
            throw;
        }
    }

    private void NavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs args)
    {
        InvalidateConnection();
        origin = null;
        challengeId = null;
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
        try
        {
            using var document = JsonDocument.Parse(message);
            var envelope = document.RootElement;
            if (envelope.ValueKind == JsonValueKind.Object &&
                envelope.TryGetProperty("type", out var type) && type.ValueKind == JsonValueKind.String &&
                type.GetString() == "cocreate:connect")
            {
                if (origin == null) origin = source;
                if (source == origin) BeginHandshake();
                return;
            }
            if (connectionId == null && source == origin && challengeId != null &&
                envelope.ValueKind == JsonValueKind.Object &&
                envelope.TryGetProperty("type", out type) && type.ValueKind == JsonValueKind.String &&
                type.GetString() == "cocreate:ready" &&
                envelope.TryGetProperty("challengeId", out var challenge) &&
                challenge.ValueKind == JsonValueKind.String && challenge.GetString() == challengeId)
            {
                Handshake();
                return;
            }
            if (source != origin || connectionId == null || envelope.ValueKind != JsonValueKind.Object ||
                !envelope.TryGetProperty("connectionId", out var id) ||
                id.ValueKind != JsonValueKind.String || id.GetString() != connectionId) return;
            if (envelope.TryGetProperty("close", out var close) && close.ValueKind == JsonValueKind.True)
            {
                InvalidateConnection();
                origin = null;
                challengeId = null;
                return;
            }
            if (envelope.TryGetProperty("message", out var payload) &&
                payload.ValueKind == JsonValueKind.String)
                receiver(connectionId, payload.GetString()!);
        }
        catch (JsonException) { }
    }

    public void Send(string connectionId, string message)
    {
        if (this.connectionId != null && connectionId == this.connectionId &&
            origin != null && HttpsOrigin(view.Source) == origin)
            view.PostWebMessageAsString(JsonSerializer.Serialize(new { connectionId, message }));
    }

    private void InvalidateConnection()
    {
        var previous = connectionId;
        connectionId = null;
        if (previous is not null) ConnectionClosed?.Invoke(previous);
    }

    public void Dispose()
    {
        InvalidateConnection();
        origin = null;
        challengeId = null;
        view.WebMessageReceived -= Receive;
        view.NavigationStarting -= NavigationStarting;
    }
}
