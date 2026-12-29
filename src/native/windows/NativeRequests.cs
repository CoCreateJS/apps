using System.Text.Json;

namespace CoCreate.Apps;

internal sealed class NativeRequests : IDisposable
{
    private readonly object gate = new();
    private readonly NativeDispatcher dispatcher;
    private readonly Action<string, string> send;
    private readonly Func<Action, bool> enqueueOnUiThread;
    private readonly HashSet<string> connections = new(StringComparer.Ordinal);
    private readonly Dictionary<(string Connection, string Uuid), Pending> pending = new();
    private bool disposed;

    internal NativeRequests(
        NativeDispatcher dispatcher, Action<string, string> send, Func<Action, bool> enqueueOnUiThread)
    {
        this.dispatcher = dispatcher;
        this.send = send;
        this.enqueueOnUiThread = enqueueOnUiThread;
    }

    internal void OpenConnection(string connectionId)
    {
        lock (gate)
            if (!disposed) connections.Add(connectionId);
    }

    internal void Receive(string connectionId, string message)
    {
        JsonDocument document;
        try { document = JsonDocument.Parse(message); }
        catch (JsonException) { return; }

        using (document)
        {
            var request = document.RootElement;
            if (request.ValueKind != JsonValueKind.Object ||
                !request.TryGetProperty("uuid", out var uuidValue) || uuidValue.ValueKind != JsonValueKind.String ||
                string.IsNullOrWhiteSpace(uuidValue.GetString())) return;

            var uuid = uuidValue.GetString()!;
            var key = (connectionId, uuid);
            if (request.TryGetProperty("cancel", out var cancel) && cancel.ValueKind == JsonValueKind.True)
            {
                Cancel(key);
                return;
            }

            Pending entry;
            lock (gate)
            {
                if (disposed || !connections.Contains(connectionId) || pending.ContainsKey(key)) return;
                entry = new Pending();
                pending.Add(key, entry);
            }
            _ = ExecuteAsync(key, entry, request.Clone());
        }
    }

    private async Task ExecuteAsync((string Connection, string Uuid) key, Pending entry, JsonElement request)
    {
        try
        {
            var result = await dispatcher.ExecuteAsync(request, entry.Cancellation.Token).ConfigureAwait(false);
            QueueFinish(key, entry, request, result, null);
        }
        catch (OperationCanceledException) when (entry.Cancellation.IsCancellationRequested) { }
        catch (NativeDispatchException error)
        {
            QueueFinish(key, entry, request, null, error);
        }
        catch (Exception)
        {
            QueueFinish(key, entry, request, null,
                new NativeDispatchException("Error", "Native execution failed", "NATIVE_ERROR"));
        }
        finally
        {
            entry.Cancellation.Dispose();
        }
    }

    private void QueueFinish(
        (string Connection, string Uuid) key, Pending entry, JsonElement request,
        object? result, NativeDispatchException? error)
    {
        try
        {
            if (enqueueOnUiThread(() => Finish(key, entry, request, result, error))) return;
        }
        catch (Exception) { }
        Remove(key, entry);
    }

    private void Finish(
        (string Connection, string Uuid) key, Pending entry, JsonElement request,
        object? result, NativeDispatchException? error)
    {
        lock (gate)
        {
            if (disposed || !connections.Contains(key.Connection) || !pending.TryGetValue(key, out var current) ||
                !ReferenceEquals(current, entry)) return;
            pending.Remove(key);
        }

        string response;
        try
        {
            response = error is null
                ? NativeResponse.Resolve(request, result)
                : NativeResponse.Reject(request, error.Name, error.Message, error.Code);
        }
        catch (Exception)
        {
            response = NativeResponse.Reject(request, "TypeError", "Native result is not JSON serializable",
                "INVALID_NATIVE_RESULT");
        }
        try { send(key.Connection, response); }
        catch (Exception) { }
    }

    internal void CloseConnection(string connectionId)
    {
        List<KeyValuePair<(string Connection, string Uuid), Pending>> closing;
        lock (gate)
        {
            connections.Remove(connectionId);
            closing = pending.Where(pair => pair.Key.Connection == connectionId).ToList();
            foreach (var pair in closing) pending.Remove(pair.Key);
        }
        foreach (var pair in closing) Cancel(pair.Value);
    }

    private void Cancel((string Connection, string Uuid) key)
    {
        Pending? entry;
        lock (gate)
        {
            if (!pending.Remove(key, out entry)) return;
        }
        Cancel(entry);
    }

    private void Remove((string Connection, string Uuid) key, Pending entry)
    {
        lock (gate)
            if (pending.TryGetValue(key, out var current) && ReferenceEquals(current, entry)) pending.Remove(key);
    }

    private static void Cancel(Pending entry)
    {
        try { entry.Cancellation.Cancel(); }
        catch (ObjectDisposedException) { }
    }

    public void Dispose()
    {
        Pending[] entries;
        lock (gate)
        {
            if (disposed) return;
            disposed = true;
            connections.Clear();
            entries = pending.Values.ToArray();
            pending.Clear();
        }
        foreach (var entry in entries) Cancel(entry);
    }

    private sealed class Pending
    {
        internal CancellationTokenSource Cancellation { get; } = new();
    }
}
