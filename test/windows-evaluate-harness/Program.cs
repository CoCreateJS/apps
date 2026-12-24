using System.Collections;
using System.Security;
using CoCreate.Apps;
using WindowsEvaluateHarnessFixtures;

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
    new Dictionary<string, object?> { ["$await"] = "$value" }).AsTask(), "deferred await operation");
await AssertThrows<SecurityException>(() => evaluator.EvaluateAsync(
    new Dictionary<string, object?> { ["$sample.call"] = Array.Empty<object?>() }).AsTask(), "unauthorized operation");
await AssertThrows<SecurityException>(() => evaluator.EvaluateAsync("$native.member").AsTask(),
    "unauthorized member reference");
var malformed = new Hashtable { [1] = "invalid" };
await AssertThrows<ArgumentException>(() => evaluator.EvaluateAsync(malformed).AsTask(), "non-string key");

var type = typeof(NativeFixture);
var typeName = type.FullName!;
var constructorEvaluator = new NativeEvaluate(new[] { typeName });
var constructed = (NativeFixture)(await constructorEvaluator.EvaluateAsync(
    new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 5 } }))!;
Assert(Equals(constructed.Value, 5), "constructor invocation");
await AssertThrows<SecurityException>(() => new NativeEvaluate().EvaluateAsync(
    new Dictionary<string, object?> { [$"${typeName}"] = Array.Empty<object?>() }).AsTask(), "constructor default deny");

var nativeEvaluator = new NativeEvaluate(Grants(
    (type, "Value"), (type, "Field"), (type, "StaticProperty"), (type, "StaticField"),
    (type, "Add"), (type, "StaticEcho"), (type, "Choose"), (type, "Widen"), (type, "Narrow"),
    (type, "Nullable"), (type, "Ambiguous"), (type, "Pack"), (type, "ParamsOnly"),
    (type, "First"), (type, "ArraySum"), (type, "Mode"), (type, "Throw"), (type, "ReadOnly"),
    (type, "WriteOnly"), (type, "CreateChild"), (type, "Child"),
    (typeof(FixtureBase), "Inherited"), (type, "Inherited"),
    (typeof(FixtureBase), "BaseValue"), (type, "BaseValue"),
    (typeof(FixtureChild), "Name")));

var callAst = new Dictionary<string, object?>
{
    ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 10 } },
    ["sum"] = new Dictionary<string, object?> { ["$fixture.Add"] = new object?[] { 7 } },
    ["static"] = new Dictionary<string, object?> { [$"${typeName}.StaticEcho"] = new object?[] { "ok" } },
    ["picked"] = new Dictionary<string, object?> { ["$fixture.Choose"] = new object?[] { 2 } },
    ["widened"] = new Dictionary<string, object?> { ["$fixture.Widen"] = new object?[] { 2 } },
    ["inherited"] = new Dictionary<string, object?> { ["$fixture.Inherited"] = Array.Empty<object?>() }
};
var callResult = (Dictionary<string, object?>)(await nativeEvaluator.EvaluateAsync(callAst))!;
Assert(Equals(callResult["sum"], 17), "instance method");
Assert(Equals(callResult["static"], "ok"), "static method");
Assert(Equals(callResult["picked"], "int"), "exact overload");
Assert(Equals(callResult["widened"], "long"), "widening conversion");
Assert(Equals(callResult["inherited"], "base"), "inherited method");
Assert(Equals(await nativeEvaluator.EvaluateAsync("$fixture.BaseValue", callResult), "base-property"),
    "inherited property read");

var assignments = new Dictionary<string, object?>
{
    ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 1 } },
    ["$fixture.Value"] = 14,
    ["$fixture.Field"] = 20,
    [$"${typeName}.StaticProperty"] = "changed",
    [$"${typeName}.StaticField"] = 9,
    ["property"] = "$fixture.Value",
    ["field"] = "$fixture.Field",
    ["staticProperty"] = $"${typeName}.StaticProperty",
    ["staticField"] = $"${typeName}.StaticField"
};
var assignmentResult = (Dictionary<string, object?>)(await nativeEvaluator.EvaluateAsync(assignments))!;
Assert(Equals(assignmentResult["property"], 14) && Equals(assignmentResult["field"], 20),
    "property and field assignment");
Assert(Equals(assignmentResult["staticProperty"], "changed") && Equals(assignmentResult["staticField"], 9),
    "static property and field access");

var chained = new Dictionary<string, object?>
{
    ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 1 } },
    ["child"] = new Dictionary<string, object?> { [$"${typeName}.CreateChild"] = Array.Empty<object?>() },
    ["childName"] = "$child.Name",
    ["directChildName"] = "$fixture.Child.Name"
};
var chainResult = (Dictionary<string, object?>)(await nativeEvaluator.EvaluateAsync(chained))!;
Assert(Equals(chainResult["childName"], "child"), "chained native references");
Assert(Equals(chainResult["directChildName"], "child"), "multi-step native member chain");

var deniedEvaluator = new NativeEvaluate(new[] { typeName });
await AssertThrows<SecurityException>(() => deniedEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 1 } },
    ["value"] = "$fixture.Value"
}).AsTask(), "member default deny");
await AssertThrows<SecurityException>(() => new NativeEvaluate(Grants((type, "Bump")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 1 } },
        ["result"] = new Dictionary<string, object?> { ["$fixture.Add"] = new object?[]
        {
            new Dictionary<string, object?> { [$"${typeName}.Bump"] = Array.Empty<object?>() }
        } }
    }).AsTask(), "authorization before argument evaluation");
Assert(NativeFixture.BumpCount == 0, "denied member arguments were not evaluated");
await AssertThrows<SecurityException>(() => new NativeEvaluate(Grants((type, "Inherited")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 1 } },
        ["result"] = new Dictionary<string, object?> { ["$fixture.Inherited"] = Array.Empty<object?>() }
    }).AsTask(), "declaring type authorization");
await AssertThrows<SecurityException>(() => new NativeEvaluate(Grants((type, "CreateChild"), (type, "Child")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 1 } },
        ["child"] = new Dictionary<string, object?> { [$"${typeName}.CreateChild"] = Array.Empty<object?>() },
        ["name"] = "$child.Name"
    }).AsTask(), "chained runtime type authorization");
await AssertThrows<SecurityException>(() => new NativeEvaluate(Grants((type, "GetType"), (typeof(object), "GetType")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 1 } },
        ["runtimeType"] = new Dictionary<string, object?> { ["$fixture.GetType"] = Array.Empty<object?>() },
        ["name"] = "$runtimeType.Name"
    }).AsTask(), "type metadata chain authorization");

var conversionEvaluator = new NativeEvaluate(Grants(
    (type, "Nullable"), (type, "Narrow"), (type, "Ambiguous"), (type, "Pack"),
    (type, "ParamsOnly"), (type, "Collect"), (type, "First"), (type, "ArraySum"), (type, "Mode")));
var conversionFixture = new Dictionary<string, object?>
{
    ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 0 } },
    ["nullable"] = new Dictionary<string, object?> { ["$fixture.Nullable"] = new object?[] { null } },
    ["fixed"] = new Dictionary<string, object?> { ["$fixture.Pack"] = new object?[] { "one" } },
    ["params"] = new Dictionary<string, object?> { ["$fixture.ParamsOnly"] = new object?[] { "a", "b" } },
    ["emptyParams"] = new Dictionary<string, object?> { ["$fixture.ParamsOnly"] = Array.Empty<object?>() },
    ["specificEmptyParams"] = new Dictionary<string, object?> { ["$fixture.Collect"] = Array.Empty<object?>() },
    ["collection"] = new Dictionary<string, object?> { ["$fixture.First"] = new object?[] { new object?[] { 2, 3 } } },
    ["array"] = new Dictionary<string, object?> { ["$fixture.ArraySum"] = new object?[] { new object?[] { 2, 3 } } },
    ["enum"] = new Dictionary<string, object?> { ["$fixture.Mode"] = new object?[] { "Ready" } }
};
var conversions = (Dictionary<string, object?>)(await conversionEvaluator.EvaluateAsync(conversionFixture))!;
Assert(conversions["nullable"] is null, "nullable null conversion");
Assert(Equals(conversions["fixed"], "fixed:one"), "fixed overload before params");
Assert(Equals(conversions["params"], "a,b") && Equals(conversions["emptyParams"], ""), "params expansion");
Assert(Equals(conversions["specificEmptyParams"], "string"), "params specificity with no arguments");
Assert(Equals(conversions["collection"], 5) && Equals(conversions["array"], 5), "array and collection conversion");
Assert(Equals(conversions["enum"], "Ready"), "enum conversion");

await AssertThrows<ArgumentException>(() => conversionEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 0 } },
    ["value"] = new Dictionary<string, object?> { ["$fixture.Narrow"] = new object?[] { int.MaxValue } }
}).AsTask(), "numeric overflow");
await AssertThrows<ArgumentException>(() => conversionEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 0 } },
    ["value"] = new Dictionary<string, object?> { ["$fixture.Ambiguous"] = new object?[] { null } }
}).AsTask(), "ambiguous overload");
await AssertThrows<ArgumentException>(() => new NativeEvaluate(new[] { typeName }).EvaluateAsync(
    new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { null } }).AsTask(),
    "ambiguous constructor overload");
await AssertThrows<ArgumentException>(() => conversionEvaluator.EvaluateAsync("$fixture..Value").AsTask(),
    "invalid member path");
await AssertThrows<MissingMemberException>(() => new NativeEvaluate(Grants((type, "ReadOnly")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 0 } },
        ["$fixture.ReadOnly"] = 4
    }).AsTask(), "read-only property write");
await AssertThrows<MissingMemberException>(() => new NativeEvaluate(Grants((type, "WriteOnly")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 0 } },
        ["value"] = "$fixture.WriteOnly"
    }).AsTask(), "write-only property read");
await AssertThrows<InvalidOperationException>(() => new NativeEvaluate(Grants((type, "Throw")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 0 } },
        ["error"] = new Dictionary<string, object?> { ["$fixture.Throw"] = Array.Empty<object?>() }
    }).AsTask(), "unwrapped invocation exception");

static IEnumerable<string> Grants(params (Type Type, string Member)[] members)
{
    foreach (var group in members.GroupBy(item => item.Type))
    {
        yield return group.Key.FullName!;
        foreach (var item in group) yield return $"{group.Key.FullName}.{item.Member}";
    }
}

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
