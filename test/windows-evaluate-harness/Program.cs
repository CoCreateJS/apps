using System.Collections;
using System.Collections.Concurrent;
using System.Security;
using System.Text.Json;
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
Assert(Equals(await evaluator.EvaluateAsync(new Dictionary<string, object?> { ["$await"] = 5 }), 5),
    "await ordinary value");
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
    (type, "NativeMap"), (type, "NativeList"), (type, "NativeArray"),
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

var structuredReferences = (Dictionary<string, object?>)(await evaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["data"] = new Dictionary<string, object?>
    {
        ["name"] = "Ada",
        ["items"] = new object?[] { new Dictionary<string, object?> { ["name"] = "first" } },
        ["0"] = "zero",
        ["null"] = null
    },
    ["items"] = new object?[] { "zero", "one" },
    ["nullValue"] = null,
    ["root"] = "$data",
    ["name"] = "$data.name",
    ["bracket"] = "$items[0]",
    ["dottedIndex"] = "$items.1",
    ["mixed"] = "$data.items[0].name",
    ["numericKey"] = "$data.0",
    ["missing"] = "$data.missing",
    ["outOfRange"] = "$items[4]",
    ["nullIntermediate"] = "$nullValue.name",
    ["terminalNull"] = "$data.null"
}))!;
Assert(ReferenceEquals(structuredReferences["data"], structuredReferences["root"]),
    "structured reference preserves root identity");
Assert(Equals(structuredReferences["name"], "Ada") && Equals(structuredReferences["bracket"], "zero") &&
       Equals(structuredReferences["dottedIndex"], "one") && Equals(structuredReferences["mixed"], "first") &&
       Equals(structuredReferences["numericKey"], "zero"), "dotted, bracket, nested, and numeric reference paths");
Assert(Equals(structuredReferences["missing"], "$data.missing") &&
       Equals(structuredReferences["outOfRange"], "$items[4]") &&
       Equals(structuredReferences["nullIntermediate"], "$nullValue.name") &&
       structuredReferences["terminalNull"] is null, "structured unresolved and null behavior");
await AssertThrows<ArgumentException>(() => evaluator.EvaluateAsync("$data..name",
    new Dictionary<string, object?> { ["data"] = new Dictionary<string, object?>() }).AsTask(),
    "malformed structured reference");
Console.WriteLine("Windows structured-reference focused checks passed.");

var structuredNative = (Dictionary<string, object?>)(await nativeEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["data"] = new Dictionary<string, object?>
    {
        ["box"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 8 } }
    },
    ["value"] = "$data.box.Value",
    ["sum"] = new Dictionary<string, object?> { ["$data.box.Add"] = new object?[] { 4 } }
}))!;
Assert(Equals(structuredNative["value"], 8) && Equals(structuredNative["sum"], 12),
    "structured-to-native property and method authorization");

await AssertThrows<SecurityException>(() => new NativeEvaluate(new[] { typeName }).EvaluateAsync(
    new Dictionary<string, object?>
    {
        ["data"] = new Dictionary<string, object?>
        {
            ["box"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 8 } }
        },
        ["value"] = "$data.box.Value"
    }).AsTask(), "structured-to-native member default deny");

await AssertThrows<SecurityException>(() => new NativeEvaluate().EvaluateAsync("$native.value",
    new Dictionary<string, object?> { ["native"] = new Dictionary<string, object?> { ["value"] = 8 } }).AsTask(),
    "initial native dictionary is not traversed as structured data");

var nativeCollectionResult = (Dictionary<string, object?>)(await nativeEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 0 } },
    ["nativeMap"] = new Dictionary<string, object?> { ["$fixture.NativeMap"] = Array.Empty<object?>() },
    ["nativeList"] = new Dictionary<string, object?> { ["$fixture.NativeList"] = Array.Empty<object?>() },
    ["nativeArray"] = new Dictionary<string, object?> { ["$fixture.NativeArray"] = Array.Empty<object?>() },
    ["arrayValue"] = "$nativeArray[0].Value"
}))!;
Assert(Equals(nativeCollectionResult["arrayValue"], 7), "native array indexing preserves native member authorization");
await AssertThrows<SecurityException>(() => new NativeEvaluate(Grants((type, "NativeMap")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 0 } },
        ["native"] = new Dictionary<string, object?> { ["$fixture.NativeMap"] = Array.Empty<object?>() },
        ["result"] = "$native.value"
    }).AsTask(), "native-returned dictionary remains behind authorization");
await AssertThrows<SecurityException>(() => new NativeEvaluate(Grants((type, "NativeList")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 0 } },
        ["native"] = new Dictionary<string, object?> { ["$fixture.NativeList"] = Array.Empty<object?>() },
        ["result"] = "$native.Count"
    }).AsTask(), "native-returned list remains behind authorization");
await AssertThrows<SecurityException>(() => new NativeEvaluate().EvaluateAsync("$array.Length",
    new Dictionary<string, object?> { ["array"] = new[] { 1, 2 } }).AsTask(),
    "native array member access remains authorized");

var arrayChecks = 0;
void AssertNativeArray(bool condition, string name)
{
    Assert(condition, name);
    arrayChecks++;
}
async Task<object?> ReadNativeArray(Array array, string reference) =>
    await evaluator.EvaluateAsync(reference, new Dictionary<string, object?> { ["array"] = array });

var positiveLowerArray = Array.CreateInstance(typeof(int), new[] { 3 }, new[] { 5 });
positiveLowerArray.SetValue(10, 5);
positiveLowerArray.SetValue(20, 6);
positiveLowerArray.SetValue(30, 7);
AssertNativeArray(Equals(await ReadNativeArray(positiveLowerArray, "$array[0]"), 10),
    "positive lower bound maps first logical element");
AssertNativeArray(Equals(await ReadNativeArray(positiveLowerArray, "$array[2]"), 30),
    "positive lower bound maps last logical element");
AssertNativeArray(Equals(await ReadNativeArray(positiveLowerArray, "$array.1"), 20),
    "positive lower bound supports dotted logical index");
AssertNativeArray(Equals(await ReadNativeArray(positiveLowerArray, "$array[3]"), "$array[3]"),
    "positive lower bound preserves logical out-of-range reference");
AssertNativeArray(Equals(await ReadNativeArray(positiveLowerArray, "$array[999999999999999999999999]"),
    "$array[999999999999999999999999]"), "native array preserves oversized bracket index reference");
AssertNativeArray(Equals(await ReadNativeArray(positiveLowerArray, "$array.999999999999999999999999"),
    "$array.999999999999999999999999"), "native array preserves oversized dotted index reference");

var negativeLowerArray = Array.CreateInstance(typeof(string), new[] { 2 }, new[] { -4 });
negativeLowerArray.SetValue("first", -4);
negativeLowerArray.SetValue("last", -3);
AssertNativeArray(Equals(await ReadNativeArray(negativeLowerArray, "$array[0]"), "first"),
    "negative lower bound maps first logical element");
AssertNativeArray(Equals(await ReadNativeArray(negativeLowerArray, "$array[1]"), "last"),
    "negative lower bound maps last logical element");

var emptyLowerArray = Array.CreateInstance(typeof(int), new[] { 0 }, new[] { 4 });
AssertNativeArray(Equals(await ReadNativeArray(emptyLowerArray, "$array[0]"), "$array[0]"),
    "empty non-zero-based array preserves unresolved reference");
AssertNativeArray(Equals(await ReadNativeArray(new[] { 3, 4 }, "$array[1]"), 4),
    "zero-based array indexing remains unchanged");
AssertNativeArray(Equals(await ReadNativeArray(new[] { new[] { 6, 7 } }, "$array[0][1]"), 7),
    "jagged array indexing remains unchanged");

var nativeObjectArray = Array.CreateInstance(typeof(NativeFixture), new[] { 1 }, new[] { 8 });
nativeObjectArray.SetValue(new NativeFixture(73), 8);
AssertNativeArray(Equals(await new NativeEvaluate(Grants((type, "Value"))).EvaluateAsync("$array[0].Value",
    new Dictionary<string, object?> { ["array"] = nativeObjectArray }), 73),
    "native array element retains authorized member access");
await AssertThrows<SecurityException>(() => new NativeEvaluate().EvaluateAsync("$array[0].Value",
    new Dictionary<string, object?> { ["array"] = nativeObjectArray }).AsTask(),
    "native array element still rejects unauthorized member access");
arrayChecks++;
Console.WriteLine($"Windows native array lower-bound checks passed: {arrayChecks} checks.");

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

var receiver = new FixtureChild();
var functionEvaluator = new NativeEvaluate();
var functionAst = new Dictionary<string, object?>
{
    ["fn"] = new Dictionary<string, object?>
    {
        ["$function"] = new Dictionary<string, object?>
        {
            ["params"] = new object?[] { "$value" },
            ["bind"] = "$receiver",
            ["body"] = new Dictionary<string, object?>
            {
                ["receiver"] = "$this",
                ["captured"] = "$captured",
                ["value"] = "$value"
            }
        }
    },
    ["first"] = new Dictionary<string, object?> { ["$fn"] = new object?[] { 11 } },
    ["second"] = new Dictionary<string, object?> { ["$fn"] = new object?[] { 22 } }
};
var functionResult = (Dictionary<string, object?>)(await functionEvaluator.EvaluateAsync(functionAst,
    new Dictionary<string, object?> { ["captured"] = 7, ["receiver"] = receiver }))!;
var firstCall = (Dictionary<string, object?>)functionResult["first"]!;
var secondCall = (Dictionary<string, object?>)functionResult["second"]!;
Assert(ReferenceEquals(firstCall["receiver"], receiver) && Equals(firstCall["captured"], 7) &&
       Equals(firstCall["value"], 11), "function bind, lexical capture, and parameter aliases");
Assert(Equals(secondCall["value"], 22), "independent invocation scopes");

var nestedFunctionAst = new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?>
    {
        ["params"] = new object?[] { "value" },
        ["body"] = new Dictionary<string, object?>
        {
            ["inner"] = new Dictionary<string, object?>
            {
                ["$function"] = new Dictionary<string, object?>
                {
                    ["body"] = new Dictionary<string, object?> { ["$return"] = "$value" }
                }
            },
            ["innerResult"] = new Dictionary<string, object?> { ["$inner"] = Array.Empty<object?>() },
            ["afterInnerReturn"] = true,
            ["$return"] = "$innerResult"
        }
    }
};
var nestedCallResult = (Dictionary<string, object?>)(await functionEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["outer"] = nestedFunctionAst,
    ["result"] = new Dictionary<string, object?> { ["$outer"] = new object?[] { 31 } }
}))!;
Assert(Equals(nestedCallResult["result"], 31),
    "nested closure return boundary");

var missingAndExtraAst = new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?>
    {
        ["params"] = new object?[] { "first", "second" },
        ["body"] = new Dictionary<string, object?>
        {
            ["first"] = "$first",
            ["second"] = "$second"
        }
    }
};
var argumentResults = (Dictionary<string, object?>)(await functionEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["fn"] = missingAndExtraAst,
    ["missing"] = new Dictionary<string, object?> { ["$fn"] = new object?[] { 4 } },
    ["extra"] = new Dictionary<string, object?> { ["$fn"] = new object?[] { 4, 5, 6 } }
}))!;
var missingResult = (Dictionary<string, object?>)argumentResults["missing"]!;
var extraResult = (Dictionary<string, object?>)argumentResults["extra"]!;
Assert(Equals(missingResult["first"], 4) && missingResult["second"] is null &&
       Equals(extraResult["first"], 4) && Equals(extraResult["second"], 5),
    "missing arguments default to null and additional arguments are ignored");

await AssertThrows<ArgumentException>(() => functionEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?> { ["params"] = "bad", ["body"] = null }
}).AsTask(), "malformed function parameters");
await AssertThrows<ArgumentException>(() => functionEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?> { ["async"] = false, ["body"] = null }
}).AsTask(), "function async flag rejected");
await AssertThrows<ArgumentException>(() => functionEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$async"] = new Dictionary<string, object?>()
}).AsTask(), "malformed async function wrapper");

var callbackGrants = Grants((type, "Invoke"), (type, "InvokeAction"), (type, "InvokeTwo"),
    (type, "InvokePair"), (type, "Sum"),
    (type, "InvokeThrowing"), (type, "CallbackOverload"), (type, "Add"), (type, "Throw"),
    (typeof(Func<int, int>), "Invoke"), (typeof(Action<int>), "Invoke"),
    (typeof(Func<int, int, int>), "Invoke"), (typeof(Func<long, long>), "Invoke"));
var callbackEvaluator = new NativeEvaluate(callbackGrants);
var callbackFixture = new NativeFixture(0);
var callbackBindings = new Dictionary<string, object?> { ["fixture"] = callbackFixture };
var callbackAstFunction = new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?>
    {
        ["params"] = new object?[] { "value" },
        ["body"] = new Dictionary<string, object?>
        {
            ["$return"] = new Dictionary<string, object?>
            {
                ["$fixture.Add"] = new object?[] { "$value" }
            }
        }
    }
};
var callbackCall = new Dictionary<string, object?>
{
    ["$fixture.Invoke"] = new object?[] { callbackAstFunction, 8 }
};
Assert(Equals(await callbackEvaluator.EvaluateAsync(callbackCall, callbackBindings), 8),
    "Func delegate callback invocation and return conversion");

var callbackPair = new Dictionary<string, object?>
{
    ["$fixture.InvokeTwo"] = new object?[] { callbackAstFunction, callbackAstFunction, 6 }
};
Assert(Equals(await callbackEvaluator.EvaluateAsync(callbackPair, callbackBindings), 12),
    "multiple callback parameters");

var pairFunction = new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?>
    {
        ["params"] = new object?[] { "first", "second" },
        ["body"] = new Dictionary<string, object?>
        {
            ["$return"] = new Dictionary<string, object?>
            {
                ["$fixture.Sum"] = new object?[] { "$first", "$second" }
            }
        }
    }
};
Assert(Equals(await callbackEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.InvokePair"] = new object?[] { pairFunction, 4, 5 }
}, callbackBindings), 9), "multiple callback arguments");

var convertedReturnFunction = new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?>
    {
        ["body"] = new Dictionary<string, object?> { ["$return"] = 8L }
    }
};
Assert(Equals(await callbackEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.Invoke"] = new object?[] { convertedReturnFunction, 0 }
}, callbackBindings), 8), "callback return conversion");

var actionFunction = new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?>
    {
        ["params"] = new object?[] { "value" },
        ["body"] = new Dictionary<string, object?> { ["$fixture.Add"] = new object?[] { "$value" } }
    }
};
Assert(Equals(await callbackEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.InvokeAction"] = new object?[] { actionFunction, 9 }
}, callbackBindings), 9), "Action delegate callback");

await AssertThrows<ArgumentException>(() => callbackEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.CallbackOverload"] = new object?[] { callbackAstFunction }
}, callbackBindings).AsTask(), "ambiguous delegate overload");
await AssertThrows<SecurityException>(() => new NativeEvaluate(Grants((type, "Invoke")))
    .EvaluateAsync(callbackCall, callbackBindings).AsTask(), "delegate authorization");

var throwingCallback = new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?>
    {
        ["body"] = new Dictionary<string, object?> { ["$fixture.Throw"] = Array.Empty<object?>() }
    }
};
await AssertThrows<InvalidOperationException>(() => callbackEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.InvokeThrowing"] = new object?[] { throwingCallback }
}, callbackBindings).AsTask(), "callback exception propagation");

var unauthorizedInsideCallback = new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?>
    {
        ["body"] = new Dictionary<string, object?> { ["$fixture.Throw"] = Array.Empty<object?>() }
    }
};
await AssertThrows<SecurityException>(() => new NativeEvaluate(Grants(
    (type, "InvokeThrowing"), (typeof(Func<int, int>), "Invoke")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["$fixture.InvokeThrowing"] = new object?[] { unauthorizedInsideCallback }
    }, callbackBindings).AsTask(), "authorization remains enforced inside callbacks");

var asyncGrants = Grants((type, "InvokeTask"), (type, "InvokeTaskNoResult"), (type, "CompleteAsync"), (type, "WaitFor"),
    (type, "InvokeValueTask"), (type, "InvokeValueTaskNoResult"), (type, "InvokeSync"),
    (typeof(Func<Task<int>>), "Invoke"), (typeof(Func<ValueTask<int>>), "Invoke"),
    (typeof(Func<Task>), "Invoke"), (typeof(Func<ValueTask>), "Invoke"), (typeof(Func<int>), "Invoke"));
var asyncEvaluator = new NativeEvaluate(asyncGrants);
var asyncFixture = new NativeFixture(0);
var asyncBindings = new Dictionary<string, object?>
{
    ["fixture"] = asyncFixture,
    ["future"] = Task.FromResult(21),
    ["completed"] = Task.FromResult(13),
    ["nested"] = Task.FromResult<object?>(Task.FromResult(14)),
    ["completedTask"] = Task.CompletedTask,
    ["genericThroughBase"] = (Task)Task.FromResult(19),
    ["nestedVoidTask"] = Task.FromResult<object?>(Task.CompletedTask),
    ["valueTask"] = new ValueTask<int>(15),
    ["emptyTask"] = ValueTask.CompletedTask,
    ["failure"] = Task.FromException<int>(new InvalidOperationException("async failure"))
};
var futureReceiverEvaluator = new NativeEvaluate(Grants((type, "Value"), (type, "Add")));
Assert(Equals(await futureReceiverEvaluator.EvaluateAsync("$fixture.Value", new Dictionary<string, object?>
{
    ["fixture"] = Task.FromResult(new NativeFixture(20))
}), 20), "Future-valued native path receiver");
Assert(Equals(await futureReceiverEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.Add"] = new object?[] { 4 }
}, new Dictionary<string, object?> { ["fixture"] = Task.FromResult(new NativeFixture(20)) }), 24),
    "Future-valued native method receiver");
Assert(Equals(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = 12
}), 12), "$await accepts ordinary values");
Assert(Equals(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = "$completed"
}, asyncBindings), 13), "$await resolves completed Task<T>");
Assert(Equals(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = "$nested"
}, asyncBindings), 14), "$await resolves nested task chains");
Assert(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = "$completedTask"
}, asyncBindings) is null, "$await resolves Task.CompletedTask to null");
Assert(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.CompleteAsync"] = Array.Empty<object?>()
}, asyncBindings) is null, "non-generic async Task method resolves to null");
Assert(Equals(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = "$genericThroughBase"
}, asyncBindings), 19), "generic Task result survives a base Task binding");
Assert(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = "$nestedVoidTask"
}, asyncBindings) is null, "nested non-generic Task resolves to null");
Assert(Equals(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = "$valueTask"
}, asyncBindings), 15), "$await resolves ValueTask<T>");
Assert(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = "$emptyTask"
}, asyncBindings) is null, "$await resolves non-generic ValueTask");
await AssertThrows<InvalidOperationException>(() => asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = "$failure"
}, asyncBindings).AsTask(), "asynchronous exception propagation");
using var cancelledTaskSource = new CancellationTokenSource();
cancelledTaskSource.Cancel();
asyncBindings["cancelledTask"] = Task.FromCanceled<int>(cancelledTaskSource.Token);
await AssertThrows<OperationCanceledException>(() => asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = "$cancelledTask"
}, asyncBindings).AsTask(), "cancelled generic Task propagates cancellation");

var asyncDefinition = new Dictionary<string, object?>
{
    ["$async"] = new Dictionary<string, object?>
    {
        ["$function"] = new Dictionary<string, object?>
        {
            ["params"] = new object?[] { "value" },
            ["body"] = new Dictionary<string, object?> { ["$await"] = "$value" }
        }
    }
};
var asyncFunctionResult = (Dictionary<string, object?>)(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["fn"] = asyncDefinition,
    ["result"] = new Dictionary<string, object?> { ["$fn"] = new object?[] { "$future" } }
}, asyncBindings))!;
Assert(Equals(asyncFunctionResult["result"], 21), "async function invocation and parameter binding");
var failingAsyncFunction = new Dictionary<string, object?>
{
    ["$async"] = new Dictionary<string, object?>
    {
        ["$function"] = new Dictionary<string, object?>
        {
            ["body"] = new Dictionary<string, object?> { ["$fixture.Throw"] = Array.Empty<object?>() }
        }
    }
};
await AssertThrows<InvalidOperationException>(() => new NativeEvaluate(Grants((type, "Throw")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["fn"] = failingAsyncFunction,
        ["result"] = new Dictionary<string, object?> { ["$fn"] = Array.Empty<object?>() }
    }, asyncBindings).AsTask(), "async function exception propagation");

var nestedAsyncDefinition = new Dictionary<string, object?>
{
    ["$async"] = new Dictionary<string, object?>
    {
        ["$function"] = new Dictionary<string, object?>
        {
            ["params"] = new object?[] { "value" },
            ["body"] = new Dictionary<string, object?>
            {
                ["inner"] = new Dictionary<string, object?>
                {
                    ["$async"] = new Dictionary<string, object?>
                    {
                        ["$function"] = new Dictionary<string, object?>
                        {
                            ["body"] = new Dictionary<string, object?> { ["$await"] = "$value" }
                        }
                    }
                },
                ["$return"] = new Dictionary<string, object?> { ["$inner"] = Array.Empty<object?>() }
            }
        }
    }
};
asyncBindings["future"] = Task.FromResult(22);
var nestedAsyncResult = (Dictionary<string, object?>)(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["fn"] = nestedAsyncDefinition,
    ["result"] = new Dictionary<string, object?> { ["$fn"] = new object?[] { "$future" } }
}, asyncBindings))!;
Assert(Equals(nestedAsyncResult["result"], 22), "nested async functions and return propagation");

var taskCallback = new Dictionary<string, object?>
{
    ["$async"] = new Dictionary<string, object?>
    {
        ["$function"] = new Dictionary<string, object?>
        {
            ["body"] = new Dictionary<string, object?> { ["$await"] = "$future" }
        }
    }
};
var asyncTaskSource = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
asyncBindings["future"] = asyncTaskSource.Task;
var taskCallbackEvaluation = asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.InvokeTask"] = new object?[] { taskCallback }
}, asyncBindings).AsTask();
asyncTaskSource.SetResult(31);
Assert(Equals(await taskCallbackEvaluation, 31), "Task<T>-returning native delegate");

var valueTaskSource = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
asyncBindings["future"] = new ValueTask<int>(valueTaskSource.Task);
var valueTaskCallback = new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?>
    {
        ["body"] = new Dictionary<string, object?> { ["$await"] = "$future" }
    }
};
var valueTaskCallbackEvaluation = asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.InvokeValueTask"] = new object?[] { valueTaskCallback }
}, asyncBindings).AsTask();
valueTaskSource.SetResult(32);
Assert(Equals(await valueTaskCallbackEvaluation, 32), "ValueTask<T>-returning native delegate");

var noResultCallback = new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?>
    {
        ["body"] = new Dictionary<string, object?> { ["$return"] = null }
    }
};
Assert(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.InvokeTaskNoResult"] = new object?[] { noResultCallback }
}, asyncBindings) is null, "Task-returning void callback");
Assert(await asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.InvokeValueTaskNoResult"] = new object?[] { noResultCallback }
}, asyncBindings) is null, "ValueTask-returning void callback");

var syncCallbackSource = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
asyncBindings["pending"] = syncCallbackSource.Task;
var incompleteSyncCallback = new Dictionary<string, object?>
{
    ["$function"] = new Dictionary<string, object?>
    {
        ["body"] = new Dictionary<string, object?> { ["$await"] = "$pending" }
    }
};
await AssertThrows<NotSupportedException>(() => asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$fixture.InvokeSync"] = new object?[] { incompleteSyncCallback }
}, asyncBindings).AsTask(), "synchronous callback rejects incomplete evaluation");
Assert(!syncCallbackSource.Task.IsCompleted, "synchronous callback did not cancel borrowed task");

var firstArraySource = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
var secondArraySource = Task.FromResult(42);
var arrayEvaluation = asyncEvaluator.EvaluateAsync(new object?[] { "$first", "$second", 43 },
    new Dictionary<string, object?> { ["first"] = firstArraySource.Task, ["second"] = secondArraySource }).AsTask();
firstArraySource.SetResult(41);
var orderedArray = (IList)(await arrayEvaluation)!;
Assert(Equals(orderedArray[0], 41) && Equals(orderedArray[1], 42) && Equals(orderedArray[2], 43),
    "array awaits preserve input order");

NativeFixture.DeferredCount = 0;
var firstGate = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
var secondGate = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
var overlappingArray = asyncEvaluator.EvaluateAsync(new object?[]
{
    new Dictionary<string, object?> { ["$fixture.WaitFor"] = new object?[] { "$firstGate", 1 } },
    new Dictionary<string, object?> { ["$fixture.WaitFor"] = new object?[] { "$secondGate", 2 } }
}, new Dictionary<string, object?>
{
    ["fixture"] = asyncFixture,
    ["firstGate"] = firstGate.Task,
    ["secondGate"] = secondGate.Task
}).AsTask();
Assert(NativeFixture.DeferredCount == 2, "array starts asynchronous operations before resolving results");
secondGate.SetResult(2);
firstGate.SetResult(1);
var overlappingResults = (IList)(await overlappingArray)!;
Assert(Equals(overlappingResults[0], 1) && Equals(overlappingResults[1], 2),
    "concurrent array results retain input ordering");

var borrowedSource = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
using var cancellation = new CancellationTokenSource();
var borrowedBindings = new Dictionary<string, object?> { ["pending"] = borrowedSource.Task };
var cancelledWait = asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = "$pending"
}, borrowedBindings, cancellation.Token).AsTask();
cancellation.Cancel();
await AssertThrows<OperationCanceledException>(() => cancelledWait, "cancellation during await");
Assert(!borrowedSource.Task.IsCanceled, "cancelling a borrowed task wait preserves the task");
var survivingWait = asyncEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$await"] = "$pending"
}, borrowedBindings).AsTask();
borrowedSource.SetResult(51);
Assert(Equals(await survivingWait, 51), "borrowed task remains usable by another evaluation");

using var alreadyCancelled = new CancellationTokenSource();
alreadyCancelled.Cancel();
await AssertThrows<OperationCanceledException>(() => asyncEvaluator.EvaluateAsync(1, null, alreadyCancelled.Token).AsTask(),
    "cancellation before evaluation");

NativeFixture.BumpCount = 0;
var cancelBetweenOperations = new NativeEvaluate(Grants((type, "Bump")));
var operationSource = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
using var operationCancellation = new CancellationTokenSource();
var cancelledOperations = cancelBetweenOperations.EvaluateAsync(new Dictionary<string, object?>
{
    ["wait"] = new Dictionary<string, object?> { ["$await"] = "$pending" },
    ["after"] = new Dictionary<string, object?> { [$"${typeName}.Bump"] = Array.Empty<object?>() }
}, new Dictionary<string, object?> { ["pending"] = operationSource.Task }, operationCancellation.Token).AsTask();
operationCancellation.Cancel();
await AssertThrows<OperationCanceledException>(() => cancelledOperations, "cancellation between AST operations");
Assert(NativeFixture.BumpCount == 0, "cancelled evaluation stopped before the next operation");

var dispatchCount = 0;
var mainEvaluator = new NativeEvaluate(null, async (work, token) =>
{
    dispatchCount++;
    token.ThrowIfCancellationRequested();
    return await work(token);
});
Assert(DeepEquals(await mainEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$main"] = new Dictionary<string, object?> { ["answer"] = 61 }
}), new Dictionary<string, object?> { ["answer"] = 61 }) && dispatchCount == 1,
    "injected UI dispatcher executes and returns values");
await AssertThrows<SecurityException>(() => mainEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$main"] = new Dictionary<string, object?> { ["$notAuthorized"] = true }
}).AsTask(), "exception propagation from dispatched evaluation");
await AssertThrows<InvalidOperationException>(() => new NativeEvaluate(null,
    (work, token) => ValueTask.FromException<object?>(new InvalidOperationException("dispatcher stopped")))
    .EvaluateAsync(new Dictionary<string, object?> { ["$main"] = 1 }).AsTask(), "dispatcher failure propagation");

var queuedWork = new TaskCompletionSource<Func<CancellationToken, ValueTask<object?>>>(
    TaskCreationOptions.RunContinuationsAsynchronously);
using var queuedCancellation = new CancellationTokenSource();
var queuedEvaluator = new NativeEvaluate(null, async (work, token) =>
{
    queuedWork.TrySetResult(work);
    await Task.Delay(Timeout.Infinite, token);
    return await work(token);
});
var queuedEvaluation = queuedEvaluator.EvaluateAsync(new Dictionary<string, object?>
{
    ["$main"] = new Dictionary<string, object?> { ["unrun"] = true }
}, null, queuedCancellation.Token).AsTask();
await queuedWork.Task;
queuedCancellation.Cancel();
await AssertThrows<OperationCanceledException>(() => queuedEvaluation, "cancellation of queued UI work");

var asyncUnauthorizedFunction = new Dictionary<string, object?>
{
    ["$async"] = new Dictionary<string, object?>
    {
        ["$function"] = new Dictionary<string, object?>
        {
            ["body"] = new Dictionary<string, object?> { ["$fixture.Throw"] = Array.Empty<object?>() }
        }
    }
};
await AssertThrows<SecurityException>(() => new NativeEvaluate(Grants(
    (type, "InvokeTask"), (typeof(Func<Task<int>>), "Invoke")))
    .EvaluateAsync(new Dictionary<string, object?>
    {
        ["$fixture.InvokeTask"] = new object?[] { asyncUnauthorizedFunction }
    }, asyncBindings).AsTask(), "authorization remains enforced in async callbacks");

using var windowsConfigDocument = JsonDocument.Parse("""{"capabilities":["apps.windows"]}""");
var windowsConfig = windowsConfigDocument.RootElement.Clone();
Assert(NativeConfig.ReadNativeAuthorization(windowsConfig).Count == 0, "native authorization defaults to deny");
var dispatchResponses = new ConcurrentQueue<(string Connection, string Message)>();
var requestDispatcher = new NativeDispatcher(windowsConfig, new Dictionary<string, object?>());
using var nativeRequests = new NativeRequests(requestDispatcher,
    (connection, message) => dispatchResponses.Enqueue((connection, message)),
    action => { action(); return true; });
nativeRequests.OpenConnection("connection-one");
nativeRequests.Receive("connection-one", """{"uuid":"request-one","execute":"apps.windows","clientId":"client-a","frameId":"frame-b","windows":{"answer":17,"items":[null,true,"ok"]}}""");
var nativeResponse = await NextNativeResponseAsync(dispatchResponses);
using (var nativeResponseDocument = JsonDocument.Parse(nativeResponse.Message))
{
    var envelope = nativeResponseDocument.RootElement;
    Assert(nativeResponse.Connection == "connection-one" && envelope.GetProperty("uuid").GetString() == "request-one" &&
           envelope.GetProperty("execute").GetString() == "apps.windows" &&
           envelope.GetProperty("clientId").GetString() == "client-a" &&
           envelope.GetProperty("frameId").GetString() == "frame-b" &&
           envelope.GetProperty("windows").GetProperty("answer").GetInt64() == 17 &&
           envelope.GetProperty("windows").GetProperty("items").GetArrayLength() == 3,
        "request decoding, ordered JSON result and correlation response");
}

var cyclicResult = new Dictionary<string, object?>();
cyclicResult["self"] = cyclicResult;
using var responseRequestDocument = JsonDocument.Parse("""{"uuid":"cycle","execute":"apps.windows","clientId":"c"}""");
await AssertThrows<InvalidDataException>(() => Task.Run(() => NativeResponse.Resolve(
    responseRequestDocument.RootElement, cyclicResult)), "cyclic response rejection");
await AssertThrows<InvalidDataException>(() => Task.Run(() => NativeResponse.Resolve(
    responseRequestDocument.RootElement, new Hashtable { [1] = "invalid" })), "invalid response key rejection");

var nativeMapForResponse = await new NativeEvaluate(Grants((type, "NativeMap"))).EvaluateAsync(
    new Dictionary<string, object?>
    {
        ["fixture"] = new Dictionary<string, object?> { [$"${typeName}"] = new object?[] { 0 } },
        ["$return"] = new Dictionary<string, object?> { ["$fixture.NativeMap"] = Array.Empty<object?>() }
    });
var nativeMapResponse = NativeResponse.Resolve(responseRequestDocument.RootElement, nativeMapForResponse);
using (var nativeMapResponseDocument = JsonDocument.Parse(nativeMapResponse))
    Assert(nativeMapResponseDocument.RootElement.GetProperty("windows").GetProperty("value").GetInt32() == 8,
        "supported native dictionary serializes at response boundary");

var nestedCollectionResponse = NativeResponse.Resolve(responseRequestDocument.RootElement,
    new Dictionary<string, object?>
    {
        ["items"] = new List<object?> { new[] { 2, 3 }, new Dictionary<string, object?> { ["ok"] = true } }
    });
using (var nestedCollectionResponseDocument = JsonDocument.Parse(nestedCollectionResponse))
{
    var items = nestedCollectionResponseDocument.RootElement.GetProperty("windows").GetProperty("items");
    Assert(items[0][1].GetInt32() == 3 && items[1].GetProperty("ok").GetBoolean(),
        "nested native collections serialize recursively");
}
await AssertThrows<InvalidDataException>(() => Task.Run(() => NativeResponse.Resolve(
    responseRequestDocument.RootElement,
    new List<object?> { new Dictionary<string, object?> { ["unsupported"] = new object() } })),
    "unsupported native object nested in collection rejects response serialization");

var unsupportedBindings = new Dictionary<string, object?> { ["unsupported"] = new object() };
var resultRequests = new NativeRequests(new NativeDispatcher(windowsConfig, unsupportedBindings),
    (connection, message) => dispatchResponses.Enqueue((connection, message)),
    action => { action(); return true; });
resultRequests.OpenConnection("connection-two");
resultRequests.Receive("connection-two", """{"uuid":"unsupported","execute":"apps.windows","windows":"$unsupported"}""");
var unsupportedResponse = await NextNativeResponseAsync(dispatchResponses);
using (var unsupportedDocument = JsonDocument.Parse(unsupportedResponse.Message))
    Assert(unsupportedDocument.RootElement.GetProperty("error").GetProperty("code").GetString() == "INVALID_NATIVE_RESULT",
        "unsupported native result uses structured rejection");
resultRequests.Dispose();

var sharedTask = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
var cancellationRequests = new NativeRequests(
    new NativeDispatcher(windowsConfig, new Dictionary<string, object?> { ["pending"] = sharedTask.Task }),
    (connection, message) => dispatchResponses.Enqueue((connection, message)),
    action => { action(); return true; });
cancellationRequests.OpenConnection("connection-three");
cancellationRequests.Receive("connection-three", """{"uuid":"cancelled","execute":"apps.windows","windows":{"$await":"$pending"}}""");
cancellationRequests.Receive("connection-three", """{"uuid":"survivor","execute":"apps.windows","windows":{"$await":"$pending"}}""");
cancellationRequests.Receive("connection-three", """{"uuid":"cancelled","cancel":true}""");
sharedTask.SetResult(71);
var survivingResponse = await NextNativeResponseAsync(dispatchResponses);
using (var survivingDocument = JsonDocument.Parse(survivingResponse.Message))
    Assert(survivingDocument.RootElement.GetProperty("uuid").GetString() == "survivor" &&
           survivingDocument.RootElement.GetProperty("windows").GetInt32() == 71,
        "request cancellation does not cancel a borrowed task used by another request");
await Task.Delay(20);
Assert(dispatchResponses.IsEmpty, "cancelled request and late completion are suppressed");
cancellationRequests.Dispose();

var duplicateGate = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
var duplicateRequests = new NativeRequests(
    new NativeDispatcher(windowsConfig, new Dictionary<string, object?> { ["pending"] = duplicateGate.Task }),
    (connection, message) => dispatchResponses.Enqueue((connection, message)),
    action => { action(); return true; });
duplicateRequests.OpenConnection("connection-duplicate");
duplicateRequests.Receive("connection-duplicate", """{"uuid":"duplicate","execute":"apps.windows","windows":{"$await":"$pending"}}""");
duplicateRequests.Receive("connection-duplicate", """{"uuid":"duplicate","execute":"apps.windows","windows":99}""");
duplicateGate.SetResult(73);
var duplicateResponse = await NextNativeResponseAsync(dispatchResponses);
using (var duplicateDocument = JsonDocument.Parse(duplicateResponse.Message))
    Assert(duplicateDocument.RootElement.GetProperty("uuid").GetString() == "duplicate" &&
           duplicateDocument.RootElement.GetProperty("windows").GetInt32() == 73,
        "duplicate active request does not replace the original request");
await Task.Delay(20);
Assert(dispatchResponses.IsEmpty, "duplicate active request does not produce a second terminal response");
duplicateRequests.Dispose();

var closedTask = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
var closeRequests = new NativeRequests(
    new NativeDispatcher(windowsConfig, new Dictionary<string, object?> { ["pending"] = closedTask.Task }),
    (connection, message) => dispatchResponses.Enqueue((connection, message)),
    action => { action(); return true; });
closeRequests.OpenConnection("old-connection");
closeRequests.Receive("old-connection", """{"uuid":"late","execute":"apps.windows","windows":{"$await":"$pending"}}""");
closeRequests.CloseConnection("old-connection");
closeRequests.OpenConnection("new-connection");
closedTask.SetResult(72);
await Task.Delay(20);
Assert(dispatchResponses.IsEmpty, "connection closure suppresses stale completion after reconnect");
closeRequests.Dispose();

var deniedRequests = new NativeRequests(
    new NativeDispatcher(JsonDocument.Parse("""{"capabilities":[]}""").RootElement,
        new Dictionary<string, object?>()),
    (connection, message) => dispatchResponses.Enqueue((connection, message)),
    action => { action(); return true; });
deniedRequests.OpenConnection("connection-four");
deniedRequests.Receive("connection-four", """{"uuid":"denied","execute":"apps.windows","windows":null}""");
var deniedResponse = await NextNativeResponseAsync(dispatchResponses);
using (var deniedDocument = JsonDocument.Parse(deniedResponse.Message))
    Assert(deniedDocument.RootElement.GetProperty("error").GetProperty("code").GetString() == "CAPABILITY_DENIED",
        "configured capability is enforced before evaluator invocation");
deniedRequests.Dispose();

await MemberLookupValidation.Run();
await DelegateValidation.Run();
await TypeResolutionValidation.Run();
await AsyncResultValidation.Run();
await RunSharedConformanceAsync();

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

static async Task<(string Connection, string Message)> NextNativeResponseAsync(
    ConcurrentQueue<(string Connection, string Message)> responses)
{
    for (var i = 0; i < 5000; i++)
    {
        if (responses.TryDequeue(out var response)) return response;
        await Task.Delay(1);
    }
    throw new TimeoutException("Native request did not produce a response.");
}

static bool DeepEquals(object? left, object? right)
{
    if (left is IDictionary leftMap && right is IDictionary rightMap)
    {
        if (leftMap.Count != rightMap.Count) return false;
        foreach (DictionaryEntry entry in leftMap)
            if (!rightMap.Contains(entry.Key) || !DeepEquals(entry.Value, rightMap[entry.Key])) return false;
        return true;
    }
    if (left is IList leftList && right is IList rightList)
    {
        if (leftList.Count != rightList.Count) return false;
        for (var i = 0; i < leftList.Count; i++)
            if (!DeepEquals(leftList[i], rightList[i])) return false;
        return true;
    }
    return Equals(left, right);
}

static string DescribeFixtureValue(object? value) => value switch
{
    IDictionary map => "object keys [" + string.Join(",", map.Keys.Cast<object>()) + "]",
    IList list => $"array length {list.Count}",
    string text => "string " + JsonSerializer.Serialize(text),
    null => "null",
    _ => value.GetType().Name
};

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

static async Task RunSharedConformanceAsync()
{
    using var document = JsonDocument.Parse(await File.ReadAllTextAsync(
        Path.Combine(AppContext.BaseDirectory, "native-ast-conformance.json")));
    var root = document.RootElement;
    Assert(root.GetProperty("format").GetString() == "cocreate-native-ast-conformance/v1",
        "shared conformance fixture format");
    var evaluator = new NativeEvaluate();
    var passed = 0;
    var expectedErrors = 0;
    var proposedPassed = 0;
    var proposedErrors = 0;
    var failures = new List<string>();
    foreach (var item in root.GetProperty("cases").EnumerateArray())
    {
        var name = item.GetProperty("id").GetString()!;
        var ast = FixtureValue(item.GetProperty("ast"));
        IReadOnlyDictionary<string, object?> bindings = item.TryGetProperty("initialBindings", out var bindingElement)
            ? (IReadOnlyDictionary<string, object?>)FixtureValue(bindingElement)!
            : new Dictionary<string, object?>();
        try
        {
            var actual = await evaluator.EvaluateAsync(ast, bindings);
            if (item.TryGetProperty("expectedError", out var errorElement))
            {
                failures.Add($"{name}: expected {errorElement.GetProperty("windows").GetString()}, got success");
                continue;
            }
            if (DeepEquals(actual, FixtureValue(item.GetProperty("expected")))) passed++;
            else failures.Add($"{name}: expected {DescribeFixtureValue(FixtureValue(item.GetProperty("expected")))}, " +
                $"got {DescribeFixtureValue(actual)}");
        }
        catch (Exception error)
        {
            if (item.TryGetProperty("expectedError", out var errorElement) &&
                error.GetType().Name == errorElement.GetProperty("windows").GetString()) expectedErrors++;
            else failures.Add($"{name}: {error.GetType().Name}: {error.Message}");
        }
    }

    foreach (var item in root.GetProperty("proposedStructuredReferences").EnumerateArray())
    {
        var name = item.GetProperty("id").GetString()!;
        var ast = FixtureValue(item.GetProperty("ast"));
        try
        {
            var actual = await evaluator.EvaluateAsync(ast);
            if (item.TryGetProperty("expectedError", out var errorElement))
            {
                failures.Add($"{name}: expected {errorElement.GetProperty("windows").GetString()}, got success");
                continue;
            }
            var expected = FixtureValue(item.GetProperty("expected"));
            if (DeepEquals(actual, expected)) proposedPassed++;
            else failures.Add($"{name}: expected {DescribeFixtureValue(expected)}, got {DescribeFixtureValue(actual)}");
        }
        catch (Exception error)
        {
            if (item.TryGetProperty("expectedError", out var errorElement) &&
                error.GetType().Name == errorElement.GetProperty("windows").GetString()) proposedErrors++;
            else failures.Add($"{name}: {error.GetType().Name}: {error.Message}");
        }
    }
    Console.WriteLine($"Shared AST fixture: {passed} current cases passed, {expectedErrors} expected current errors, " +
        $"{proposedPassed} structured-reference cases passed, " +
        $"{proposedErrors} expected structured errors, " +
        $"{failures.Count} failures.");
    if (failures.Count != 0)
        throw new InvalidOperationException("Shared AST fixture failures: " + string.Join(" | ", failures));
}

static object? FixtureValue(JsonElement value) => value.ValueKind switch
{
    JsonValueKind.Null => null,
    JsonValueKind.True => true,
    JsonValueKind.False => false,
    JsonValueKind.String => value.GetString(),
    JsonValueKind.Number when value.TryGetInt64(out var integer) => integer,
    JsonValueKind.Number => value.GetDouble(),
    JsonValueKind.Array => value.EnumerateArray().Select(FixtureValue).ToList(),
    JsonValueKind.Object => value.EnumerateObject().ToDictionary(
        item => item.Name, item => FixtureValue(item.Value), StringComparer.Ordinal),
    _ => throw new InvalidOperationException($"Unsupported fixture JSON token: {value.ValueKind}")
};
