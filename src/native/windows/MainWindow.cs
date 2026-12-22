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
            await webView.EnsureCoreWebView2Async();
        }
        catch (Exception error)
        {
            System.Diagnostics.Debug.WriteLine(error);
            Content = new TextBlock { Text = "WebView2 initialization failed: " + error.Message, TextWrapping = TextWrapping.Wrap };
        }
    }
}
