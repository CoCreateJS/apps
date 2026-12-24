using System.Reflection;
using System.Reflection.Emit;
using System.Runtime.CompilerServices;
using System.Security;
using CoCreate.Apps;
using WindowsEvaluateHarnessFixtures;

internal static class TypeResolutionValidation
{
    internal static async Task Run()
    {
        var evaluator = new NativeEvaluate(["System.Math", "System.Math.Max"]);
        var first = Resolve(evaluator, "System.Math");
        Equal(first, Resolve(evaluator, "System.Math"), "repeated authorized type resolution");
        Equal(CacheCount(evaluator), 1, "one cache entry for repeated type name");

        var invocation = await evaluator.EvaluateAsync(new Dictionary<string, object?>
        {
            ["$System.Math.Max"] = new object?[] { 11, 17 }
        });
        Equal(invocation, 17, "cached type static method invocation");

        var fixtureType = typeof(NativeFixture);
        var constructor = new NativeEvaluate([fixtureType.FullName!, "System.Math"]);
        var instance = (NativeFixture)(await constructor.EvaluateAsync(new Dictionary<string, object?>
        {
            [$"${fixtureType.FullName}"] = new object?[] { 8 }
        }))!;
        Equal(instance.Value, 8, "authorized constructor after type resolution");
        Equal(Resolve(constructor, "System.Math"), typeof(Math), "second authorized type name");
        Equal(CacheCount(constructor), 2, "cache holds multiple successful names");

        var denied = new NativeEvaluate();
        await Throws<SecurityException>(() => Task.Run(() => Resolve(denied, "System.Math")),
            "unauthorized type is rejected before cache lookup");
        Equal(CacheCount(denied), 0, "unauthorized type does not populate cache");

        var missingName = "WindowsEvaluateHarnessFixtures.MissingCacheType";
        var missing = new NativeEvaluate([missingName]);
        Equal(Resolve(missing, missingName), null, "missing type remains unresolved");
        Equal(CacheCount(missing), 0, "missing type is not cached");

        var initiallyAmbiguousName = "WindowsEvaluateHarnessFixtures.InitiallyAmbiguousCacheType";
        var initiallyAmbiguous = new NativeEvaluate([initiallyAmbiguousName]);
        CreateType(initiallyAmbiguousName, "Win09CacheInitiallyAmbiguousA");
        CreateType(initiallyAmbiguousName, "Win09CacheInitiallyAmbiguousB");
        await Throws<SecurityException>(() => Task.Run(() => Resolve(initiallyAmbiguous, initiallyAmbiguousName)),
            "initially ambiguous type is rejected");
        Equal(CacheCount(initiallyAmbiguous), 0, "initially ambiguous type is not cached");

        var lateName = "WindowsEvaluateHarnessFixtures.LateCacheType";
        var late = new NativeEvaluate([lateName]);
        Equal(Resolve(late, lateName), null, "type absent at evaluator creation");
        CreateType(lateName, "Win09CacheLate");
        Equal(Resolve(late, lateName)?.FullName, lateName, "type loaded after evaluator creation");

        var duplicateName = "WindowsEvaluateHarnessFixtures.DuplicateCacheType";
        var duplicate = new NativeEvaluate([duplicateName]);
        CreateType(duplicateName, "Win09CacheDuplicateA");
        Equal(Resolve(duplicate, duplicateName)?.FullName, duplicateName, "initially unique type resolves");
        CreateType(duplicateName, "Win09CacheDuplicateB");
        await Throws<SecurityException>(() => Task.Run(() => Resolve(duplicate, duplicateName)),
            "new duplicate invalidates prior successful entry");
        Equal(CacheCount(duplicate), 0, "ambiguity clears the stale successful entry");

        var concurrentName = "WindowsEvaluateHarnessFixtures.ConcurrentCacheType";
        var concurrent = new NativeEvaluate([concurrentName]);
        var readers = Enumerable.Range(0, 8).Select(index => Task.Run(() =>
        {
            for (var i = 0; i < 100; i++)
            {
                try { Resolve(concurrent, concurrentName); }
                catch (SecurityException) { }
            }
        })).ToArray();
        CreateType(concurrentName, "Win09CacheConcurrentA");
        await Task.WhenAll(readers);
        Equal(Resolve(concurrent, concurrentName)?.FullName, concurrentName,
            "concurrent resolution observes loaded type");
        CreateType(concurrentName, "Win09CacheConcurrentB");
        await Throws<SecurityException>(() => Task.Run(() => Resolve(concurrent, concurrentName)),
            "concurrent load invalidates warm cache");

        var isolated = new NativeEvaluate();
        await Throws<SecurityException>(() => Task.Run(() => Resolve(isolated, "System.Math")),
            "separate authorization configuration is independent");
        Equal(CacheCount(isolated), 0, "separate denied evaluator has no cache entry");

        var shared = new NativeEvaluate(["System.Math", "System.Math.Max"]);
        var calls = Enumerable.Range(0, 100).Select(async i => await shared.EvaluateAsync(
            new Dictionary<string, object?> { ["$System.Math.Max"] = new object?[] { i, i + 1 } })).ToArray();
        var results = await Task.WhenAll(calls);
        Equal(results.Length, 100, "concurrent evaluations share evaluator safely");
        Assert(results.Select((result, i) => Equals(result, i + 1)).All(value => value),
            "concurrent evaluation results remain independent");

        var collectibleName = "WindowsEvaluateHarnessFixtures.CollectibleCacheType";
        var collectibleEvaluator = new NativeEvaluate([collectibleName]);
        var collectibleAssembly = CreateAndCacheCollectible(collectibleEvaluator, collectibleName);
        CollectUntilDead(collectibleAssembly);
        Assert(!collectibleAssembly.IsAlive, "weak cache entry does not retain collectible assembly");
        Equal(Resolve(collectibleEvaluator, collectibleName), null, "expired weak entry is re-resolved");
        Equal(CacheCount(collectibleEvaluator), 0, "expired weak entry is removed");

        var evaluatorReference = CreateEvaluatorWeakReference();
        CollectUntilDead(evaluatorReference);
        Assert(!evaluatorReference.IsAlive, "assembly lifecycle tracking does not retain evaluator");
        Console.WriteLine("28 focused type-resolution checks passed.");
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference CreateAndCacheCollectible(NativeEvaluate evaluator, string name)
    {
        var assembly = AssemblyBuilder.DefineDynamicAssembly(
            new AssemblyName("Win09CacheCollectible"), AssemblyBuilderAccess.RunAndCollect);
        assembly.DefineDynamicModule("main").DefineType(name, TypeAttributes.Public).CreateType();
        Equal(Resolve(evaluator, name)?.FullName, name, "collectible type resolves");
        return new WeakReference(assembly);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static WeakReference CreateEvaluatorWeakReference()
    {
        var evaluator = new NativeEvaluate(["System.Math"]);
        Resolve(evaluator, "System.Math");
        return new WeakReference(evaluator);
    }

    private static Type? Resolve(NativeEvaluate evaluator, string name)
    {
        try
        {
            return (Type?)typeof(NativeEvaluate).GetMethod("ResolveType", BindingFlags.NonPublic | BindingFlags.Instance)!
                .Invoke(evaluator, [name]);
        }
        catch (TargetInvocationException exception) when (exception.InnerException is not null)
        {
            System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(exception.InnerException).Throw();
            throw;
        }
    }

    private static int CacheCount(NativeEvaluate evaluator) =>
        ((System.Collections.IDictionary)typeof(NativeEvaluate)
            .GetField("resolvedTypeCache", BindingFlags.NonPublic | BindingFlags.Instance)!
            .GetValue(evaluator)!).Count;

    private static void CreateType(string fullName, string assemblyName)
    {
        var assembly = AssemblyBuilder.DefineDynamicAssembly(new AssemblyName(assemblyName), AssemblyBuilderAccess.Run);
        assembly.DefineDynamicModule("main").DefineType(fullName, TypeAttributes.Public).CreateType();
    }

    private static void CollectUntilDead(WeakReference reference)
    {
        for (var i = 0; i < 20 && reference.IsAlive; i++)
        {
            GC.Collect();
            GC.WaitForPendingFinalizers();
            GC.Collect();
            Thread.Sleep(10);
        }
    }

    private static void Equal<T>(T actual, T expected, string name)
    {
        if (!EqualityComparer<T>.Default.Equals(actual, expected))
            throw new InvalidOperationException($"Failed: {name}");
    }

    private static void Assert(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"Failed: {name}");
    }

    private static async Task Throws<T>(Func<Task> action, string name) where T : Exception
    {
        try { await action(); }
        catch (T) { return; }
        throw new InvalidOperationException($"Expected {typeof(T).Name}: {name}");
    }
}
