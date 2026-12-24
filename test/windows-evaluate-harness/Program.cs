using System.Collections;
using CoCreate.Apps;

var evaluator = new NativeEvaluate();
await Check("null", null, null);
await Check("scalar", 12, 12);
await Check("nested array", new List<object?> { 1, new List<object?> { true, null } },
    new List<object?> { 1, new List<object?> { true, null } });

var orderedAst = new Dictionary<string, object?>
{
    ["first"] = 7,
    ["nested"] = new Dictionary<string, object?> { ["copy"] = "$first" },
    ["last"] = "$first"
};
var ordered = (Dictionary<string, object?>)(await evaluator.EvaluateAsync(orderedAst))!;
Assert(ordered.Keys.SequenceEqual(["first", "nested", "last"]), "object key order");
var nested = (Dictionary<string, object?>)ordered["nested"]!;
Assert(Equals(nested["copy"], 7), "parent scope resolution");
Assert(Equals(ordered["last"], 7), "named intermediate binding");

var native = new object();
var bindingResult = await evaluator.EvaluateAsync("$native", new Dictionary<string, object?>
{
    ["native"] = native
});
Assert(ReferenceEquals(bindingResult, native), "initial binding identity");
await AssertThrows<ArgumentException>(() => evaluator.EvaluateAsync("$native").AsTask(),
    "fresh root scope");

var returnAst = new Dictionary<string, object?>
{
    ["before"] = 3,
    ["$return"] = "$before",
    ["after"] = new Dictionary<string, object?> { ["$unsupported"] = true }
};
Assert(Equals(await evaluator.EvaluateAsync(returnAst), 3), "return value and termination");
Assert(await evaluator.EvaluateAsync(new Dictionary<string, object?> { ["$return"] = null }) is null,
    "null return");
Assert(DeepEquals(await evaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$return"] = new List<object?> { "done", null }
}), new List<object?> { "done", null }), "structured return");

var isolated = new NativeEvaluate();
await AssertThrows<ArgumentException>(() => isolated.EvaluateAsync("$native").AsTask(), "root isolation");
await AssertThrows<NotSupportedException>(() => evaluator.EvaluateAsync(
    new Dictionary<string, object?> { ["$sample.call"] = Array.Empty<object?>() }).AsTask(), "unsupported operation");
await AssertThrows<NotSupportedException>(() => evaluator.EvaluateAsync("$native.member").AsTask(),
    "unsupported member reference");
var malformed = new Hashtable { [1] = "invalid" };
await AssertThrows<ArgumentException>(() => evaluator.EvaluateAsync(malformed).AsTask(), "non-string key");

Console.WriteLine("Windows native evaluator harness passed.");

static async Task Check(string name, object? ast, object? expected)
{
    var actual = await new NativeEvaluate().EvaluateAsync(ast);
    Assert(DeepEquals(actual, expected), name);
}

static bool DeepEquals(object? left, object? right)
{
    if (left is IList leftList && right is IList rightList)
    {
        if (leftList.Count != rightList.Count) return false;
        for (var i = 0; i < leftList.Count; i++)
            if (!DeepEquals(leftList[i], rightList[i])) return false;
        return true;
    }
    return Equals(left, right);
}

static void Assert(bool condition, string name)
{
    if (!condition) throw new InvalidOperationException($"Failed: {name}");
}

static async Task AssertThrows<T>(Func<Task> action, string name) where T : Exception
{
    try { await action(); }
    catch (T) { return; }
    throw new InvalidOperationException($"Expected {typeof(T).Name}: {name}");
}
