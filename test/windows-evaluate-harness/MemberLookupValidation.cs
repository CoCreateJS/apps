using CoCreate.Apps;
using System.Security;

namespace WindowsEvaluateHarnessFixtures;

public class MemberLookupBase
{
    public string HiddenProperty { get; set; } = "base-property";
    public int HiddenField = 10;
    public string AccessorFallback { get; set; } = "base-setter";
    public string GetterFallback { get; set; } = "base-getter";
    public int InheritedField = 6;
    public string InheritedProperty => "base-inherited";
    public readonly int ReadOnlyField = 9;
    public string PropertyVersusField = "base-field";
    public string FieldVersusProperty { get; set; } = "base-property";
    public static string InheritedStaticMethod(int value) => $"base-static-{value}";
    public string MixedOverload(int value) => $"base-int-{value}";
}

public class MemberLookupMiddle : MemberLookupBase
{
    public new string HiddenProperty { get; set; } = "middle-property";
    public new int HiddenField = 20;
    public new string AccessorFallback { get; private set; } = "middle-private-setter";
    public new string GetterFallback { private get; set; } = "middle-private-getter";
    public new string PropertyVersusField { get; set; } = "middle-property";
    public new string FieldVersusProperty = "middle-field";
    public string MixedOverload(string value) => $"middle-string-{value}";

    public string ReadGetterFallback() => GetterFallback;
}

public sealed class MemberLookupLeaf : MemberLookupMiddle { }

internal static class MemberLookupValidation
{
    private static int checks;

    internal static async Task Run()
    {
        checks = 0;
        var leafType = typeof(MemberLookupLeaf);
        var middleType = typeof(MemberLookupMiddle);
        var baseType = typeof(MemberLookupBase);
        var leaf = new MemberLookupLeaf();
        var bindings = new Dictionary<string, object?> { ["leaf"] = leaf };

        var inherited = Allow((leafType, nameof(MemberLookupBase.InheritedProperty)),
            (baseType, nameof(MemberLookupBase.InheritedProperty)),
            (leafType, nameof(MemberLookupBase.InheritedField)),
            (baseType, nameof(MemberLookupBase.InheritedField)));
        await Equal(inherited, bindings, "InheritedProperty", "base-inherited", "inherited property");
        await Equal(inherited, bindings, "InheritedField", 6, "inherited field");

        var inheritedStatic = Allow((leafType, nameof(MemberLookupBase.InheritedStaticMethod)),
            (baseType, nameof(MemberLookupBase.InheritedStaticMethod)));
        var inheritedStaticAst = new Dictionary<string, object?>
        {
            [$"${leafType.FullName}.{nameof(MemberLookupBase.InheritedStaticMethod)}"] = new object?[] { 5 }
        };
        Assert(Equals(await inheritedStatic.EvaluateAsync(inheritedStaticAst), "base-static-5"),
            "inherited static method declaring authorization");

        var mixedOverload = Allow((leafType, nameof(MemberLookupBase.MixedOverload)),
            (baseType, nameof(MemberLookupBase.MixedOverload)));
        var mixedOverloadAst = new Dictionary<string, object?>
        {
            ["$leaf.MixedOverload"] = new object?[] { 3 }
        };
        Assert(Equals(await mixedOverload.EvaluateAsync(mixedOverloadAst, bindings), "base-int-3"),
            "authorized inherited overload survives unauthorized overload candidate");

        var hidden = Allow((leafType, nameof(MemberLookupBase.HiddenProperty)),
            (middleType, nameof(MemberLookupBase.HiddenProperty)),
            (leafType, nameof(MemberLookupBase.HiddenField)),
            (middleType, nameof(MemberLookupBase.HiddenField)));
        await Equal(hidden, bindings, "HiddenProperty", "middle-property", "most-derived property");
        await Equal(hidden, bindings, "HiddenField", 20, "most-derived field");

        var hiddenDenied = Allow((leafType, nameof(MemberLookupBase.HiddenProperty)),
            (baseType, nameof(MemberLookupBase.HiddenProperty)),
            (leafType, nameof(MemberLookupBase.HiddenField)),
            (baseType, nameof(MemberLookupBase.HiddenField)));
        await Throws<SecurityException>(() => Read(hiddenDenied, bindings, "HiddenProperty"),
            "unauthorized hidden property does not fall back");
        await Throws<SecurityException>(() => Read(hiddenDenied, bindings, "HiddenField"),
            "unauthorized hidden field does not fall back");

        var accessors = Allow((leafType, nameof(MemberLookupBase.AccessorFallback)),
            (middleType, nameof(MemberLookupBase.AccessorFallback)),
            (baseType, nameof(MemberLookupBase.AccessorFallback)),
            (leafType, nameof(MemberLookupBase.GetterFallback)),
            (middleType, nameof(MemberLookupBase.GetterFallback)),
            (baseType, nameof(MemberLookupBase.GetterFallback)));
        await Equal(accessors, bindings, "AccessorFallback", "middle-private-setter",
            "public getter with nonpublic setter");
        await Throws<MissingMemberException>(() => Write(accessors, bindings, "AccessorFallback", "changed"),
            "nonpublic selected setter does not fall back");
        await Throws<MissingMemberException>(() => Read(accessors, bindings, "GetterFallback"),
            "nonpublic selected getter does not fall back");
        Assert(Equals(await Write(accessors, bindings, "GetterFallback", "changed"), "changed") &&
            Equals(leaf.ReadGetterFallback(), "changed"), "public setter with nonpublic getter");

        var precedence = Allow((leafType, nameof(MemberLookupBase.PropertyVersusField)),
            (middleType, nameof(MemberLookupBase.PropertyVersusField)),
            (leafType, nameof(MemberLookupBase.FieldVersusProperty)),
            (baseType, nameof(MemberLookupBase.FieldVersusProperty)));
        await Equal(precedence, bindings, "PropertyVersusField", "middle-property", "property over inherited field");
        await Equal(precedence, bindings, "FieldVersusProperty", "base-property", "property over derived field");
        Assert(Equals(await Write(precedence, bindings, "FieldVersusProperty", "updated"), "updated") &&
            Equals(((MemberLookupMiddle)leaf).FieldVersusProperty, "middle-field"),
            "property assignment precedes a derived field");

        var readOnly = Allow((leafType, nameof(MemberLookupBase.ReadOnlyField)),
            (baseType, nameof(MemberLookupBase.ReadOnlyField)));
        await Throws<SecurityException>(() => Write(readOnly, bindings, "ReadOnlyField", 12),
            "readonly inherited field rejection");
        await Throws<SecurityException>(() => Read(new NativeEvaluate(), bindings, "InheritedProperty"),
            "unauthorized runtime type");
        await Throws<SecurityException>(() => Read(Allow((leafType, "Other"),
            (baseType, nameof(MemberLookupBase.InheritedProperty))), bindings, "InheritedProperty"),
            "unauthorized exact runtime member");
        await Throws<SecurityException>(() => Read(Allow((leafType, nameof(MemberLookupBase.InheritedProperty))),
            bindings, "InheritedProperty"), "unauthorized declaring type");
        await Throws<SecurityException>(() => Read(Allow((leafType, nameof(MemberLookupBase.InheritedProperty)),
            (baseType, "Other")), bindings, "InheritedProperty"), "unauthorized exact declaring member");
        await Throws<MissingMemberException>(() => Read(Allow((leafType, "Missing")), bindings, "Missing"),
            "authorized missing member");

        Console.WriteLine($"{checks} focused member lookup checks passed");
    }

    private static NativeEvaluate Allow(params (Type Type, string Member)[] members)
    {
        var entries = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (type, member) in members)
        {
            entries.Add(type.FullName!);
            entries.Add($"{type.FullName}.{member}");
        }
        return new NativeEvaluate(entries);
    }

    private static Task<object?> Read(NativeEvaluate evaluator, IReadOnlyDictionary<string, object?> bindings,
        string member) => evaluator.EvaluateAsync($"$leaf.{member}", bindings).AsTask();

    private static Task<object?> Write(NativeEvaluate evaluator, IReadOnlyDictionary<string, object?> bindings,
        string member, object? value) => evaluator.EvaluateAsync(
        new Dictionary<string, object?> { [$"$leaf.{member}"] = value }, bindings).AsTask();

    private static async Task Equal(NativeEvaluate evaluator, IReadOnlyDictionary<string, object?> bindings,
        string member, object? expected, string name)
    {
        Assert(Equals(await Read(evaluator, bindings, member), expected), name);
    }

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
