using System.Reflection;
using System.Security;
using System.Text.Json;
using CoCreate.Apps;

internal static class AsyncResultValidation
{
    private static int checks;

    internal static async Task Run()
    {
        checks = 0;
        var evaluator = new NativeEvaluate();
        var privateTask = AsyncResultFixtures.PrivateTask();
        var bindings = new Dictionary<string, object?>
        {
            ["completed"] = Task.CompletedTask,
            ["asyncTask"] = AsyncResultFixtures.CompleteAsync(),
            ["valueTask"] = ValueTask.CompletedTask,
            ["internal"] = AsyncResultFixtures.InternalTask(),
            ["private"] = privateTask,
            ["privateValueTask"] = AsyncResultFixtures.PrivateValueTask(),
            ["baseTask"] = AsyncResultFixtures.GenericTaskThroughBase(),
            ["nestedTask"] = AsyncResultFixtures.NestedPrivateTask(),
            ["nestedValueTask"] = AsyncResultFixtures.NestedPrivateValueTask(),
            ["nullResult"] = AsyncResultFixtures.NullTask()
        };

        await IsNull(evaluator, bindings, "completed", "Task.CompletedTask normalizes to null");
        await IsNull(evaluator, bindings, "asyncTask", "non-generic async Task normalizes to null");
        await IsNull(evaluator, bindings, "valueTask", "non-generic ValueTask normalizes to null");
        await IsNull(evaluator, bindings, "nullResult", "generic null Task result remains null");
        await IsValue(evaluator, bindings, "internal", 31, "internal generic Task result is preserved");
        await IsValue(evaluator, bindings, "private", 32, "private nested Task result is preserved through Task binding");
        await IsValue(evaluator, bindings, "privateValueTask", 33,
            "private nested generic ValueTask result is preserved");
        await IsValue(evaluator, bindings, "baseTask", 34, "generic Task referenced through Task is preserved");
        await IsValue(evaluator, bindings, "nestedTask", 32, "nested private Task result is recursively preserved");
        await IsValue(evaluator, bindings, "nestedValueTask", 33,
            "nested private ValueTask result is recursively preserved");

        var privateResult = await evaluator.EvaluateAsync(new Dictionary<string, object?>
        {
            ["$await"] = "$private"
        }, bindings);
        await Throws<SecurityException>(() => evaluator.EvaluateAsync("$private.Value", bindings).AsTask(),
            "preserved non-public result does not bypass member authorization");

        using var request = JsonDocument.Parse("""{"uuid":"async-result","execute":"apps.windows"}""");
        await Throws<InvalidDataException>(() => Task.Run(() => NativeResponse.Resolve(request.RootElement, privateResult)),
            "preserved native object remains rejected by response serialization");

        var fault = new NativeEvaluate();
        await Throws<InvalidOperationException>(() => fault.EvaluateAsync(new Dictionary<string, object?>
        {
            ["$await"] = "$failed"
        }, new Dictionary<string, object?> { ["failed"] = Task.FromException<int>(new InvalidOperationException("failed")) })
            .AsTask(), "faulted generic Task still propagates");
        using var cancelled = new CancellationTokenSource();
        cancelled.Cancel();
        await Throws<OperationCanceledException>(() => fault.EvaluateAsync(new Dictionary<string, object?>
        {
            ["$await"] = "$cancelled"
        }, new Dictionary<string, object?>
        {
            ["cancelled"] = Task.FromCanceled<int>(cancelled.Token)
        }).AsTask(), "cancelled generic Task still propagates");

        Console.WriteLine($"{checks} focused asynchronous result checks passed.");
    }

    private static async Task IsNull(NativeEvaluate evaluator, IReadOnlyDictionary<string, object?> bindings,
        string name, string description)
    {
        var value = await evaluator.EvaluateAsync(new Dictionary<string, object?> { ["$await"] = "$" + name }, bindings);
        Assert(value is null, description);
    }

    private static async Task IsValue(NativeEvaluate evaluator, IReadOnlyDictionary<string, object?> bindings,
        string name, int expected, string description)
    {
        var value = await evaluator.EvaluateAsync(new Dictionary<string, object?> { ["$await"] = "$" + name }, bindings);
        var property = value?.GetType().GetProperty("Value", BindingFlags.Public | BindingFlags.Instance);
        Assert(Equals(property?.GetValue(value), expected), description);
    }

    private static void Assert(bool condition, string name)
    {
        checks++;
        if (!condition) throw new InvalidOperationException($"Failed: {name}");
    }

    private static async Task Throws<T>(Func<Task> action, string name) where T : Exception
    {
        try { await action(); }
        catch (T) { checks++; return; }
        throw new InvalidOperationException($"Expected {typeof(T).Name}: {name}");
    }
}

internal sealed class InternalAsyncResult(int value)
{
    public int Value { get; } = value;
}

internal static class AsyncResultFixtures
{
    private sealed class PrivateResult(int value)
    {
        public int Value { get; } = value;
    }

    internal static Task InternalTask() => Task.FromResult(new InternalAsyncResult(31));
    internal static Task PrivateTask() => Task.FromResult(new PrivateResult(32));
    internal static object PrivateValueTask() => new ValueTask<PrivateResult>(new PrivateResult(33));
    internal static Task GenericTaskThroughBase() => Task.FromResult(new InternalAsyncResult(34));
    internal static Task NestedPrivateTask() => Task.FromResult<object?>(PrivateTask());
    internal static object NestedPrivateValueTask() => new ValueTask<object?>(PrivateValueTask());
    internal static Task<string?> NullTask() => Task.FromResult<string?>(null);
    internal static async Task CompleteAsync() => await Task.Yield();
}
