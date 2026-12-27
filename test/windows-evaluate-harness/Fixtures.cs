namespace WindowsEvaluateHarnessFixtures;

public enum FixtureMode { Ready, Other }

public class FixtureBase
{
    public string Inherited() => "base";
    public string BaseValue => "base-property";
}

public sealed class NativeFixture : FixtureBase
{
    public NativeFixture(int value) => Value = value;
    public NativeFixture(long value) => Value = checked((int)value);
    public NativeFixture(string? value) => Value = value?.Length ?? 0;
    public NativeFixture(Uri? value) => Value = value?.AbsolutePath.Length ?? 0;

    public int Value { get; set; }
    public int Field;
    public int ReadOnly => Value;
    private int writeOnly;
    public int WriteOnly { set => writeOnly = value; }
    public static string StaticProperty { get; set; } = "initial";
    public static int StaticField;
    public static int BumpCount;
    public static int DeferredCount;

    public int Add(int value) => Value + value;
    public static string StaticEcho(string value) => value;
    public string Choose(int value) => "int";
    public string Choose(long value) => "long";
    public string Widen(long value) => "long";
    public int Narrow(short value) => value;
    public string? Nullable(string? value) => value;
    public string Ambiguous(string? value) => "string";
    public string Ambiguous(Uri? value) => "uri";
    public string Pack(string value) => $"fixed:{value}";
    public string Pack(params string[] values) => string.Join(',', values);
    public string Collect(params string[] values) => "string";
    public string Collect(params object[] values) => "object";
    public string ParamsOnly(params string[] values) => string.Join(',', values);
    public int First(IReadOnlyList<int> values) => values[0] + values[1];
    public int ArraySum(int[] values) => values.Sum();
    public string Mode(FixtureMode value) => value.ToString();
    public void Throw() => throw new InvalidOperationException("fixture exception");
    public int Invoke(Func<int, int> callback, int value) => callback(value);
    public int InvokeAction(Action<int> callback, int value)
    {
        callback(value);
        return value;
    }
    public int InvokeTwo(Func<int, int> first, Func<int, int> second, int value) => first(value) + second(value);
    public int InvokePair(Func<int, int, int> callback, int first, int second) => callback(first, second);
    public int InvokeThrowing(Func<int, int> callback) => callback(1);
    public Task<int> InvokeTask(Func<Task<int>> callback) => callback();
    public Task InvokeTaskNoResult(Func<Task> callback) => callback();
    public async Task CompleteAsync() { await Task.Yield(); }
    public ValueTask<int> InvokeValueTask(Func<ValueTask<int>> callback) => callback();
    public ValueTask InvokeValueTaskNoResult(Func<ValueTask> callback) => callback();
    public int InvokeSync(Func<int> callback) => callback();
    public async Task<int> WaitFor(Task<int> signal, int value)
    {
        Interlocked.Increment(ref DeferredCount);
        await signal.ConfigureAwait(false);
        return value;
    }
    public int Sum(int first, int second) => first + second;
    public string CallbackOverload(Func<int, int> callback) => "int callback";
    public string CallbackOverload(Func<long, long> callback) => "long callback";
    public static int Bump() => ++BumpCount;
    public static FixtureChild CreateChild() => new();
    public FixtureChild Child => new();
    public Dictionary<string, object?> NativeMap() => new(StringComparer.Ordinal) { ["value"] = 8 };
    public List<int> NativeList() => [3, 7];
    public NativeFixture[] NativeArray() => [new(7)];
}

public sealed class FixtureChild
{
    public string Name => "child";
}
