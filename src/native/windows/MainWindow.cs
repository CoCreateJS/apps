using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Dispatching;
using Microsoft.Web.WebView2.Core;
using System.Text.Json;

namespace CoCreate.Apps;

public sealed class MainWindow : Window
{
    private const string LocalOrigin = "https://appassets.cocreate.local";
    private readonly WebView2 webView = new();
    private readonly DispatcherQueue uiDispatcher;
    private NativeTransport? transport;
    private NativeRequests? requests;
    private Windows.Foundation.TypedEventHandler<CoreWebView2, CoreWebView2NavigationCompletedEventArgs>? navigationCompleted;
    private bool closed;

    public MainWindow()
    {
        uiDispatcher = DispatcherQueue.GetForCurrentThread()
            ?? throw new InvalidOperationException("WinUI UI dispatcher is unavailable.");
        Title = "CoCreate Apps";
        Content = webView;
        webView.Loaded += InitializeWebView;
        Closed += (_, _) =>
        {
            closed = true;
            CleanupTransport();
            webView.Close();
        };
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
            if (closed) return;
            webView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                new Uri(LocalOrigin).Host, directory,
                Microsoft.Web.WebView2.Core.CoreWebView2HostResourceAccessKind.DenyCors);
            var hostBindings = new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["window"] = this,
                ["webView"] = webView
            };
            var dispatcher = new NativeDispatcher(config, hostBindings, DispatchMainAsync);
            var requestManager = new NativeRequests(dispatcher,
                (connectionId, message) => transport?.Send(connectionId, message),
                action => uiDispatcher.TryEnqueue(() => action()));
            requests = requestManager;
            transport = new NativeTransport(webView.CoreWebView2, config, LocalOrigin, ReceiveNativeMessage);
            transport.ConnectionOpened += requestManager.OpenConnection;
            transport.ConnectionClosed += requestManager.CloseConnection;
            navigationCompleted = (_, navigation) =>
            {
                if (navigation.IsSuccess && !closed)
                    transport?.Connect(webView.CoreWebView2.Source);
            };
            webView.CoreWebView2.NavigationCompleted += navigationCompleted;
            webView.Source = entry;
        }
        catch (Exception error)
        {
            CleanupTransport();
            if (closed) return;
            System.Diagnostics.Debug.WriteLine(error);
            Content = new TextBlock { Text = "WebView2 initialization failed: " + error.Message, TextWrapping = TextWrapping.Wrap };
        }
    }

    private void ReceiveNativeMessage(string connectionId, string message)
    {
        requests?.Receive(connectionId, message);
    }

    private ValueTask<object?> DispatchMainAsync(
        Func<CancellationToken, ValueTask<object?>> work, CancellationToken cancellationToken)
    {
        var queue = uiDispatcher;
        cancellationToken.ThrowIfCancellationRequested();
        if (queue.HasThreadAccess)
        {
            var previous = SynchronizationContext.Current;
            SynchronizationContext.SetSynchronizationContext(
                new DispatcherQueueSynchronizationContext(queue, cancellationToken));
            try { return work(cancellationToken); }
            finally { SynchronizationContext.SetSynchronizationContext(previous); }
        }

        var completion = new TaskCompletionSource<object?>(TaskCreationOptions.RunContinuationsAsynchronously);
        var registration = cancellationToken.Register(() => completion.TrySetCanceled(cancellationToken));
        if (!queue.TryEnqueue(() =>
        {
            if (cancellationToken.IsCancellationRequested)
            {
                completion.TrySetCanceled(cancellationToken);
                registration.Dispose();
                return;
            }
            _ = RunMainWorkAsync(work, cancellationToken, completion, registration);
        }))
        {
            registration.Dispose();
            completion.TrySetException(new InvalidOperationException("WinUI UI dispatcher is shutting down."));
        }
        return new ValueTask<object?>(completion.Task);
    }

    private async Task RunMainWorkAsync(
        Func<CancellationToken, ValueTask<object?>> work,
        CancellationToken cancellationToken,
        TaskCompletionSource<object?> completion,
        CancellationTokenRegistration registration)
    {
        var previous = SynchronizationContext.Current;
        SynchronizationContext.SetSynchronizationContext(new DispatcherQueueSynchronizationContext(uiDispatcher, cancellationToken));
        try
        {
            cancellationToken.ThrowIfCancellationRequested();
            completion.TrySetResult(await work(cancellationToken).ConfigureAwait(true));
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            completion.TrySetCanceled(cancellationToken);
        }
        catch (Exception error)
        {
            completion.TrySetException(error);
        }
        finally
        {
            SynchronizationContext.SetSynchronizationContext(previous);
            registration.Dispose();
        }
    }

    private void CleanupTransport()
    {
        if (webView.CoreWebView2 is { } core && navigationCompleted is not null)
            core.NavigationCompleted -= navigationCompleted;
        navigationCompleted = null;
        if (transport is not null && requests is not null)
        {
            transport.ConnectionOpened -= requests.OpenConnection;
            transport.ConnectionClosed -= requests.CloseConnection;
        }
        transport?.Dispose();
        transport = null;
        requests?.Dispose();
        requests = null;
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
        if (!Uri.TryCreate(entry, UriKind.Relative, out var relative) ||
            relative.OriginalString.StartsWith("//", StringComparison.Ordinal))
            throw new InvalidDataException("Invalid local entry.");
        for (var index = 0; index < entry.Length; index++)
        {
            if (entry[index] != '%') continue;
            if (!Uri.IsHexEncoding(entry, index)) throw new InvalidDataException("Invalid local entry.");
            index += 2;
        }
        var validationBase = new Uri(LocalOrigin + "/__cocreate_entry_root__/");
        var validated = new Uri(validationBase, relative);
        const string pathPrefix = "/__cocreate_entry_root__/";
        if (!string.Equals(validated.GetLeftPart(UriPartial.Authority), LocalOrigin, StringComparison.OrdinalIgnoreCase) ||
            !validated.AbsolutePath.StartsWith(pathPrefix, StringComparison.Ordinal))
            throw new InvalidDataException("Invalid local entry.");
        var path = validated.AbsolutePath[pathPrefix.Length..];
        if (string.IsNullOrEmpty(path) || path.Split('/').Any(segment =>
            {
                var decoded = Uri.UnescapeDataString(segment);
                return decoded.Length == 0 || decoded is "." or ".." || decoded.Contains('/') ||
                    decoded.Contains('\\') || decoded.Contains(':') || decoded.Contains('\0');
            }))
            throw new InvalidDataException("Invalid local entry.");
        var resolved = new Uri(new Uri(LocalOrigin + "/"), relative);
        if (!string.Equals(resolved.GetLeftPart(UriPartial.Authority), LocalOrigin, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Invalid local entry.");
        return resolved;
    }

    private sealed class DispatcherQueueSynchronizationContext(
        DispatcherQueue queue, CancellationToken cancellationToken) : SynchronizationContext
    {
        public override void Post(SendOrPostCallback callback, object? state)
        {
            DispatcherQueueHandler handler = () => callback(state);
            if (queue.TryEnqueue(handler)) return;
            if (cancellationToken.IsCancellationRequested)
            {
                ThreadPool.QueueUserWorkItem(_ => callback(state));
                return;
            }
            throw new InvalidOperationException("WinUI UI dispatcher is shutting down.");
        }

        public override void Send(SendOrPostCallback callback, object? state)
        {
            if (!queue.HasThreadAccess)
                throw new InvalidOperationException("Synchronous dispatch to the UI thread is not supported.");
            callback(state);
        }

        public override SynchronizationContext CreateCopy() => this;
    }
}
