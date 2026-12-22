using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using System.Text.Json;

namespace CoCreate.Apps;

public sealed class MainWindow : Window
{
    private const string LocalOrigin = "https://appassets.cocreate.local";
    private readonly WebView2 webView = new();

    public MainWindow()
    {
        Title = "CoCreate Apps";
        Content = webView;
        webView.Loaded += InitializeWebView;
        Closed += (_, _) => webView.Close();
    }

    private async void InitializeWebView(object sender, RoutedEventArgs args)
    {
        webView.Loaded -= InitializeWebView;
        try
        {
            var directory = Path.Combine(AppContext.BaseDirectory, "web");
            var config = NativeConfig.Load(Path.Combine(directory, "app.json"));
            if (config.GetProperty("protocolVersion").GetInt32() != 1)
                throw new InvalidDataException("Unsupported app protocol version.");
            Title = config.GetProperty("name").GetString()
                ?? throw new InvalidDataException("Missing application name.");
            var entry = EntryUri(config);
            await webView.EnsureCoreWebView2Async();
            webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                new Uri(LocalOrigin).Host, directory,
                Microsoft.Web.WebView2.Core.CoreWebView2HostResourceAccessKind.DenyCors);
            webView.Source = entry;
        }
        catch (Exception error)
        {
            System.Diagnostics.Debug.WriteLine(error);
            Content = new TextBlock { Text = "WebView2 initialization failed: " + error.Message, TextWrapping = TextWrapping.Wrap };
        }
    }

    private static Uri EntryUri(JsonElement config)
    {
        var entry = config.GetProperty("entry").GetString();
        if (string.IsNullOrWhiteSpace(entry))
            throw new InvalidDataException("Missing application entry.");
        if (Uri.TryCreate(entry, UriKind.Absolute, out var remote))
        {
            if (remote.Scheme != "https" || remote.UserInfo.Length != 0 ||
                !config.GetProperty("allowedOrigins").EnumerateArray().Any(
                    origin => origin.GetString() == remote.GetLeftPart(UriPartial.Authority)))
                throw new InvalidDataException("Remote entry origin is not allowed.");
            return remote;
        }
        var segments = entry.Split('/');
        if (segments.Any(segment => segment.Length == 0 || segment is "." or ".." ||
                segment.Contains('\\') || segment.Contains(':') || segment.Contains('\0')))
            throw new InvalidDataException("Invalid local entry.");
        return new Uri(LocalOrigin + "/" + string.Join("/", segments.Select(Uri.EscapeDataString)));
    }
}
