using System.Collections;
using System.Collections.Concurrent;
using CoCreate.Apps;
using WindowsEvaluateHarnessFixtures;

internal static class CapturedScopeConcurrencyValidation
{
    internal static async Task Run()
    {
        var fixtureType = typeof(ConcurrentScopeFixture);
        var evaluator = new NativeEvaluate(
        [
            fixtureType.FullName!,
            $"{fixtureType.FullName}.Run",
            $"{fixtureType.FullName}.Start",
            $"{fixtureType.FullName}.Stop",
            typeof(Action).FullName!,
            $"{typeof(Action).FullName}.Invoke"
        ]);

        var bindings = new Dictionary<string, object?>
        {
            ["fixture"] = new ConcurrentScopeFixture(),
            ["initial"] = 42
        };
        var ast = new Dictionary<string, object?>
        {
            ["left"] = 0,
            ["right"] = 0,
            ["observed"] = null,
            ["first"] = new Dictionary<string, object?>
            {
                ["$function"] = new Dictionary<string, object?>
                {
                    ["body"] = new Dictionary<string, object?> { ["$left"] = 11 }
                }
            },
            ["second"] = new Dictionary<string, object?>
            {
                ["$function"] = new Dictionary<string, object?>
                {
                    ["body"] = new Dictionary<string, object?>
                    {
                        ["$right"] = 22,
                        ["$observed"] = "$left"
                    }
                }
            },
            ["$fixture.Run"] = new object?[] { "$first", "$second", 2000 },
            ["leftResult"] = "$left",
            ["rightResult"] = "$right",
            ["observedResult"] = "$observed"
        };

        var result = (IDictionary)(await evaluator.Evaluate(ast, bindings))!;
        Require(Equals(result["leftResult"], 11), "concurrent callback write to first captured binding");
        Require(Equals(result["rightResult"], 22), "concurrent callback write to second captured binding");
        Require(Equals(result["observedResult"], 0) || Equals(result["observedResult"], 11),
            "concurrent captured read sees an ordinary before-or-after value");

        var growingScopeFixture = new ConcurrentScopeFixture();
        bindings["fixture"] = growingScopeFixture;
        var growingScope = new Dictionary<string, object?>
        {
            ["stable"] = "parent-binding",
            ["reader"] = new Dictionary<string, object?>
            {
                ["$function"] = new Dictionary<string, object?> { ["body"] = "$stable" }
            },
            ["$fixture.Start"] = new object?[] { "$reader", "$reader" }
        };
        for (var index = 0; index < 20_000; index++)
            growingScope[$"added{index}"] = index;
        growingScope["failures"] = new Dictionary<string, object?> { ["$fixture.Stop"] = Array.Empty<object?>() };

        var growingResult = (IDictionary)(await evaluator.Evaluate(growingScope, bindings))!;
        var growthDiagnostic = growingResult["failures"];
        if (!Equals(growthDiagnostic, string.Empty))
            Console.WriteLine($"Captured-scope growth probe diagnostic: {growthDiagnostic}");
        Require(Equals(growingResult["failures"], string.Empty),
            "concurrent parent lookup during captured-scope growth has no exceptions");

        var shadowed = (IDictionary)(await evaluator.Evaluate(new Dictionary<string, object?>
        {
            ["captured"] = 42,
            ["fn"] = new Dictionary<string, object?>
            {
                ["$function"] = new Dictionary<string, object?>
                {
                    ["params"] = new object?[] { "captured" },
                    ["body"] = "$captured"
                }
            },
            ["result"] = new Dictionary<string, object?> { ["$fn"] = new object?[] { null } }
        }))!;
        Require(shadowed["result"] is null, "present-null parameter shadows captured parent binding");

        var nullAndMissing = (IDictionary)(await evaluator.Evaluate(new Dictionary<string, object?>
        {
            ["presentNull"] = null,
            ["presentRead"] = "$presentNull"
        }))!;
        Require(nullAndMissing["presentRead"] is null, "present-null captured binding remains distinguishable");
        try
        {
            _ = await evaluator.Evaluate("$notBound");
            throw new InvalidOperationException("Failed: missing binding remains distinct from present-null");
        }
        catch (ArgumentException) { }

        var independentRoots = await Task.WhenAll(Enumerable.Range(0, 100).Select(index =>
            evaluator.Evaluate("$rootValue", new Dictionary<string, object?> { ["rootValue"] = index }).AsTask()));
        Require(independentRoots.Select(Convert.ToInt32).SequenceEqual(Enumerable.Range(0, 100)),
            "independent root evaluations remain isolated");
        Console.WriteLine("Captured-scope concurrent access checks passed.");
    }

    private static void Require(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"Failed: {name}");
    }
}

public sealed class ConcurrentScopeFixture
{
    private readonly ConcurrentQueue<Exception> errors = new();
    private ManualResetEventSlim? stop;
    private Task[] workers = [];

    public void Run(Action first, Action second, int iterations)
    {
        using var ready = new CountdownEvent(2);
        using var start = new ManualResetEventSlim();
        void Repeat(Action callback)
        {
            ready.Signal();
            start.Wait();
            for (var index = 0; index < iterations; index++) callback();
        }

        var left = Task.Run(() => Repeat(first));
        var right = Task.Run(() => Repeat(second));
        if (!ready.Wait(TimeSpan.FromSeconds(5))) throw new TimeoutException("Concurrent callbacks did not start.");
        start.Set();
        Task.WaitAll(left, right);
    }

    public void Start(Action first, Action second)
    {
        stop = new ManualResetEventSlim();
        using var ready = new CountdownEvent(2);
        var release = new ManualResetEventSlim();
        void Repeat(Action callback)
        {
            ready.Signal();
            release.Wait();
            while (!stop.IsSet)
            {
                try { callback(); }
                catch (Exception error)
                {
                    errors.Enqueue(error);
                    stop.Set();
                }
            }
        }

        workers = [Task.Run(() => Repeat(first)), Task.Run(() => Repeat(second))];
        if (!ready.Wait(TimeSpan.FromSeconds(5)))
        {
            release.Set();
            throw new TimeoutException("Concurrent scope readers did not become ready.");
        }
        release.Set();
    }

    public string Stop()
    {
        stop?.Set();
        Task.WaitAll(workers);
        return errors.TryPeek(out var error) ? $"{error.GetType().FullName}: {error.Message}" : string.Empty;
    }
}
