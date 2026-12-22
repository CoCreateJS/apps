using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace CoCreate.Apps;

public sealed class MainWindow : Window
{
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
            var config = NativeConfig.Load(directory);
            Title = config.Name;
            await webView.EnsureCoreWebView2Async();
            webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                new Uri(NativeConfig.LocalOrigin).Host, directory,
                Microsoft.Web.WebView2.Core.CoreWebView2HostResourceAccessKind.DenyCors);
            webView.Source = config.EntryUri();
        }
        catch (Exception error)
        {
            System.Diagnostics.Debug.WriteLine(error);
            Content = new TextBlock { Text = "WebView2 initialization failed: " + error.Message, TextWrapping = TextWrapping.Wrap };
        }
    }
}
