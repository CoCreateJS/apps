using System.Security;
using CoCreate.Apps;

namespace WindowsEvaluateHarnessFixtures;

public delegate int RefCallback(ref int value);

public sealed class DelegateFixture
{
    public int ConstructorValue { get; }
    public int Last { get; private set; }
    public Func<int, int>? CallbackProperty { get; set; }

    public DelegateFixture() { }
    public DelegateFixture(Func<int, int> callback) => ConstructorValue = callback(4);

    public int Call(Func<int, int> callback, int value) => callback(value);
    public int Multiple(Func<int, int> first, Func<int, int> second) => first(2) + second(3);
    public int Params(params Func<int, int>[] callbacks) => callbacks.Sum(callback => callback(1));
    public string Specific(Func<int, int> callback, object value) => "object";
    public string Specific(Func<int, int> callback, int value) => "int";
    public string Compete(Func<int, int> callback, int value) => "delegate";
    public string Compete(object callback, int value) => "object";
    public string Ambiguous(Func<int, int> callback) => "int";
    public string Ambiguous(Func<long, long> callback) => "long";
    public int LongResult(Func<int, long> callback, int value) => (int)callback(value);
    public object? ReferenceResult(Func<int, object?> callback, int value) => callback(value);
    public int? NullableResult(Func<int, int?> callback, int value) => callback(value);
    public int InvalidReturn(Func<int, int> callback) => callback(1);
    public void Action(Action<int> callback, int value) => callback(value);
    public int Apply(int value) => CallbackProperty!(value);
    public int Throw() => throw new InvalidOperationException("callback fixture failure");
    public Task<int> Async(Func<int, Task<int>> callback, int value) => callback(value);
    public Task AsyncNoResult(Func<Task> callback) => callback();
    public ValueTask<int> AsyncValue(Func<int, ValueTask<int>> callback, int value) => callback(value);
    public ValueTask AsyncValueNoResult(Func<ValueTask> callback) => callback();
    public int Ref(RefCallback callback)
    {
        var value = 1;
        return callback(ref value);
    }
}

internal static class DelegateValidation
{
    private static int checks;

    internal static async Task Run()
    {
        checks = 0;
        var fixtureType = typeof(DelegateFixture);
        var delegateTypes = new[]
        {
            typeof(Func<int, int>), typeof(Func<long, long>), typeof(Func<int, long>),
            typeof(Func<int, object>), typeof(Func<int, int?>), typeof(Action<int>),
            typeof(Func<int, Task<int>>), typeof(Func<Task>), typeof(Func<int, ValueTask<int>>),
            typeof(Func<ValueTask>), typeof(RefCallback)
        };
        var authorization = Authorize(fixtureType, delegateTypes,
            nameof(DelegateFixture.Call), nameof(DelegateFixture.Multiple), nameof(DelegateFixture.Params),
            nameof(DelegateFixture.Specific), nameof(DelegateFixture.Compete), nameof(DelegateFixture.Ambiguous),
            nameof(DelegateFixture.LongResult), nameof(DelegateFixture.ReferenceResult),
            nameof(DelegateFixture.NullableResult), nameof(DelegateFixture.InvalidReturn),
            nameof(DelegateFixture.Action), nameof(DelegateFixture.CallbackProperty), nameof(DelegateFixture.Apply),
            nameof(DelegateFixture.Throw), nameof(DelegateFixture.Async), nameof(DelegateFixture.AsyncNoResult),
            nameof(DelegateFixture.AsyncValue), nameof(DelegateFixture.AsyncValueNoResult), nameof(DelegateFixture.Ref),
            nameof(DelegateFixture.ConstructorValue));
        var fixture = new DelegateFixture();
        var bindings = new Dictionary<string, object?> { ["fixture"] = fixture };
        var evaluator = new NativeEvaluate(authorization);

        await Equal(evaluator, bindings, "Call", new object?[] { Function("$value", "value"), 6 }, 6,
            "Func callback");
        await Equal(evaluator, bindings, "Action", new object?[] { Function("$value", "value"), 8 }, null,
            "Action callback void return");
        await Equal(evaluator, bindings, "Multiple",
            new object?[] { Function("$value", "value"), Function("$value", "value") }, 5,
            "multiple callback arguments");
        await Equal(evaluator, bindings, "LongResult", new object?[] { Function(13, "value"), 1 }, 13,
            "numeric callback return conversion");
        await Equal(evaluator, bindings, "ReferenceResult", new object?[] { Function("reference", "value"), 1 },
            "reference", "reference callback return conversion");
        await Equal(evaluator, bindings, "NullableResult", new object?[] { Function(null, "value"), 1 }, null,
            "nullable callback return");
        await Throws<ArgumentException>(() => Call(evaluator, bindings, "InvalidReturn",
            Function("bad", "value")), "invalid callback return conversion");
        await Throws<InvalidOperationException>(() => Call(evaluator, bindings, "Call",
            Function(new Dictionary<string, object?> { ["$fixture.Throw"] = Array.Empty<object?>() }, "value"), 1),
            "callback exception");

        await Equal(evaluator, bindings, "Specific", new object?[] { Function("$value", "value"), 4 }, "int",
            "more specific delegate overload");
        await Equal(evaluator, bindings, "Compete", new object?[] { Function("$value", "value"), 4 }, "object",
            "nondelegate overload retains conversion rank");
        await Throws<ArgumentException>(() => Call(evaluator, bindings, "Ambiguous", Function("$value", "value")),
            "ambiguous delegate overload");
        await Throws<ArgumentException>(() => Call(evaluator, bindings, "Ref", Function("$value", "value")),
            "unsupported byref delegate signature");
        await Throws<SecurityException>(() => Call(new NativeEvaluate(Authorize(fixtureType, Array.Empty<Type>(),
            nameof(DelegateFixture.Call))), bindings, "Call", Function("$value", "value"), 1),
            "delegate type authorization");

        var paramsAst = Op("Params", Function("$value", "value"), Function("$value", "value"));
        Assert(Equals(await evaluator.EvaluateAsync(paramsAst, bindings), 2), "expanded params callbacks");
        var constructorAst = new Dictionary<string, object?>
        {
            ["created"] = new Dictionary<string, object?>
            {
                [$"${fixtureType.FullName}"] = new object?[] { Function("$value", "value") }
            },
            ["value"] = "$created.ConstructorValue"
        };
        var constructorResult = (Dictionary<string, object?>)(await evaluator.EvaluateAsync(constructorAst))!;
        Assert(Equals(constructorResult["value"], 4), $"constructor callback argument: {constructorResult["value"] ?? "null"}");

        var directAst = new Dictionary<string, object?>
        {
            ["fixture"] = new Dictionary<string, object?>
            {
                [$"${fixtureType.FullName}"] = Array.Empty<object?>()
            },
            ["$fixture.CallbackProperty"] = Function("$value", "value"),
            ["result"] = new Dictionary<string, object?> { ["$fixture.Apply"] = new object?[] { 9 } }
        };
        Assert(Equals(((Dictionary<string, object?>)(await evaluator.EvaluateAsync(directAst))!)["result"], 9),
            "direct delegate conversion outside overload selection");

        await Equal(evaluator, bindings, "Async", new object?[] { AsyncFunction("$value", "value"), 17 }, 17,
            "Task<T> callback");
        await Equal(evaluator, bindings, "AsyncValue",
            new object?[] { AsyncFunction("$value", "value"), 19 }, 19, "ValueTask<T> callback");
        await Equal(evaluator, bindings, "AsyncNoResult", new object?[] { AsyncFunction(null) }, null,
            "Task callback");
        await Equal(evaluator, bindings, "AsyncValueNoResult", new object?[] { AsyncFunction(null) }, null,
            "ValueTask callback");

        Console.WriteLine($"{checks} focused delegate checks passed");
    }

    private static HashSet<string> Authorize(Type fixture, IEnumerable<Type> delegates, params string[] members)
    {
        var entries = new HashSet<string>(StringComparer.Ordinal) { fixture.FullName! };
        foreach (var member in members) entries.Add($"{fixture.FullName}.{member}");
        foreach (var delegateType in delegates)
        {
            entries.Add(delegateType.FullName!);
            entries.Add($"{delegateType.FullName}.Invoke");
            if (delegateType.GetMethod("Invoke")?.DeclaringType is { } declaring)
            {
                entries.Add(declaring.FullName!);
                entries.Add($"{declaring.FullName}.Invoke");
            }
        }
        return entries;
    }

    private static object Function(object? body, params string[] parameters) => new Dictionary<string, object?>
    {
        ["$function"] = new Dictionary<string, object?> { ["params"] = parameters, ["body"] = body }
    };

    private static object AsyncFunction(object? body, params string[] parameters) => new Dictionary<string, object?>
    {
        ["$async"] = Function(body, parameters)
    };

    private static Dictionary<string, object?> Op(string member, params object?[] arguments) => new()
    {
        ["$fixture." + member] = arguments
    };

    private static Task<object?> Call(NativeEvaluate evaluator, IReadOnlyDictionary<string, object?> bindings,
        string member, params object?[] arguments) => evaluator.EvaluateAsync(Op(member, arguments), bindings).AsTask();

    private static async Task Equal(NativeEvaluate evaluator, IReadOnlyDictionary<string, object?> bindings,
        string member, object?[] arguments, object? expected, string name) =>
        Assert(Equals(await Call(evaluator, bindings, member, arguments), expected), name);

    private static async Task Throws<T>(Func<Task<object?>> action, string name) where T : Exception
    {
        try { await action(); }
        catch (T) { checks++; return; }
        throw new InvalidOperationException($"Expected {typeof(T).Name}: {name}");
    }

    private static void Assert(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"Failed: {name}");
        checks++;
    }
}
