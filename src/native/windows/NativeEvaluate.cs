using System.Collections;
using System.Globalization;
using System.Linq.Expressions;
using System.Numerics;
using System.Reflection;
using System.Runtime.ExceptionServices;
using System.Security;

namespace CoCreate.Apps;

internal sealed class NativeEvaluate
{
    private readonly record struct PathPart(string Value, bool Index);

    // These collection types mark evaluator-created values; native collections stay on the reflection path.
    private sealed class StructuredDictionary : Dictionary<string, object?>
    {
        internal StructuredDictionary() : base(StringComparer.Ordinal) { }
    }

    private sealed class StructuredList : List<object?>
    {
        internal StructuredList(int capacity) : base(capacity) { }
    }

    private static long assemblyGeneration;
    private readonly object typeCacheLock = new();
    private readonly Dictionary<string, TypeCacheEntry> resolvedTypeCache = new(StringComparer.Ordinal);
    private readonly HashSet<string> authorization;

    static NativeEvaluate() => AppDomain.CurrentDomain.AssemblyLoad += static (_, _) =>
        System.Threading.Interlocked.Increment(ref assemblyGeneration);
    private readonly Func<Func<CancellationToken, ValueTask<object?>>, CancellationToken, ValueTask<object?>>? mainThreadDispatcher;

    internal NativeEvaluate(
        IEnumerable<string>? nativeAuthorization = null,
        Func<Func<CancellationToken, ValueTask<object?>>, CancellationToken, ValueTask<object?>>? mainThreadDispatcher = null)
    {
        authorization = new HashSet<string>(nativeAuthorization ?? Array.Empty<string>(), StringComparer.Ordinal);
        if (authorization.Contains(null!)) throw new ArgumentException("Authorization entries cannot be null.");
        this.mainThreadDispatcher = mainThreadDispatcher;
    }

    internal async ValueTask<object?> Evaluate(
        object? ast,
        IReadOnlyDictionary<string, object?>? initialBindings = null,
        CancellationToken cancellationToken = default)
    {
        var root = new Scope(null, cancellationToken);
        if (initialBindings is not null)
            foreach (var binding in initialBindings)
                root.Add(binding.Key, binding.Value);

        try
        {
            return await ResolveAsyncValueAsync(await EvaluateNode(ast, root).ConfigureAwait(false), root)
                .ConfigureAwait(false);
        }
        catch (ReturnControl result)
        {
            return await ResolveAsyncValueAsync(result.Value, root).ConfigureAwait(false);
        }
    }

    private async ValueTask<object?> EvaluateNode(object? ast, Scope scope)
    {
        scope.CancellationToken.ThrowIfCancellationRequested();
        if (ast is string reference && reference.StartsWith('$'))
            return await ReadPathAsync(reference[1..], scope).ConfigureAwait(scope.CaptureContext);
        if (ast is null || ast is string || ast is bool || IsNumber(ast)) return ast;

        if (ast is IDictionary map)
        {
            if (map.Count == 1 && map.Contains("$await"))
                return await ResolveAsyncValueAsync(await EvaluateNode(map["$await"], scope).ConfigureAwait(scope.CaptureContext), scope)
                    .ConfigureAwait(scope.CaptureContext);
            if (map.Count == 1 && map.Contains("$main"))
                return await EvaluateOnMainAsync(map["$main"], scope).ConfigureAwait(scope.CaptureContext);
            if (map.Count == 1 && map.Contains("$function"))
                return await CreateFunctionAsync(map["$function"], scope, false).ConfigureAwait(scope.CaptureContext);
            if (map.Count == 1 && map.Contains("$async"))
            {
                if (map["$async"] is not IDictionary nested || nested.Count != 1 || !nested.Contains("$function"))
                    throw new ArgumentException("AST '$async' requires a nested '$function' definition.");
                return await CreateFunctionAsync(nested["$function"], scope, true).ConfigureAwait(scope.CaptureContext);
            }

            var local = new Scope(scope);
            var result = new StructuredDictionary();
            foreach (DictionaryEntry entry in map)
            {
                scope.CancellationToken.ThrowIfCancellationRequested();
                if (entry.Key is not string key)
                    throw new ArgumentException("AST object keys must be strings.");
                if (key == "$return")
                    throw new ReturnControl(await EvaluateNode(entry.Value, local).ConfigureAwait(local.CaptureContext));
                if (key.StartsWith('$'))
                {
                    if (key is "$function" or "$async" or "$await" or "$main")
                        throw new ArgumentException($"AST control '{key}' must be the only object entry.");
                    var value = await InvokeOperationAsync(key[1..], entry.Value, local)
                        .ConfigureAwait(local.CaptureContext);
                    if (map.Count == 1) return value;
                    value = await ResolveAsyncValueAsync(value, local).ConfigureAwait(local.CaptureContext);
                    result[key] = value;
                }
                else
                {
                    var value = await ResolveAsyncValueAsync(
                        await EvaluateNode(entry.Value, local).ConfigureAwait(local.CaptureContext), local)
                        .ConfigureAwait(local.CaptureContext);
                    local.Set(key, value);
                    result[key] = value;
                }
            }
            return result;
        }

        if (ast is IList list)
        {
            var result = new StructuredList(list.Count);
            foreach (var item in list)
            {
                scope.CancellationToken.ThrowIfCancellationRequested();
                result.Add(await EvaluateNode(item, scope).ConfigureAwait(scope.CaptureContext));
            }
            for (var i = 0; i < result.Count; i++)
                result[i] = await ResolveAsyncValueAsync(result[i], scope).ConfigureAwait(scope.CaptureContext);
            return result;
        }

        throw new ArgumentException($"Unsupported AST value: {ast.GetType().FullName}");
    }

    private async ValueTask<object?> InvokeOperationAsync(string path, object? argument, Scope scope)
    {
        scope.CancellationToken.ThrowIfCancellationRequested();
        var parts = ParsePath(path);

        if (scope.TryFind(path, out var binding, out var boundValue))
        {
            if (boundValue is ASTFunction function)
            {
                var functionArguments = await EvaluateArgumentsAsync(argument, scope).ConfigureAwait(scope.CaptureContext);
                if (function.Async) return InvokeFunctionAsync(function, functionArguments);
                return await InvokeFunctionAsync(function, functionArguments).ConfigureAwait(scope.CaptureContext);
            }
            var assigned = await EvaluateNode(argument, scope).ConfigureAwait(scope.CaptureContext);
            binding!.Set(path, assigned);
            return assigned;
        }

        if (authorization.Contains(path))
        {
            var type = ResolveType(path);
            if (type is not null)
            {
                var args = await EvaluateArgumentsAsync(argument, scope).ConfigureAwait(scope.CaptureContext);
                scope.CancellationToken.ThrowIfCancellationRequested();
                return InvokeBest(type.GetConstructors(BindingFlags.Public | BindingFlags.Instance), null, args);
            }
            if (!path.Contains('.')) throw new TypeLoadException($"Authorized native type was not found: {path}");
        }

        if (!path.Contains('.')) throw new SecurityException($"Unauthorized constructor: {path}");
        var target = await ResolveTargetAsync(path, scope, parts).ConfigureAwait(scope.CaptureContext);
        RequireMember(target.Type, target.Name);

        var methods = new List<MethodBase>();
        var unauthorizedMethod = false;
        foreach (var method in target.Type.GetMethods(BindingFlags.Public | BindingFlags.Instance |
                     BindingFlags.Static | BindingFlags.FlattenHierarchy))
        {
            if (method.ContainsGenericParameters || method.Name != target.Name ||
                method.IsStatic != (target.Receiver is null)) continue;
            if (IsAuthorizedDeclaringMember(method)) methods.Add(method);
            else unauthorizedMethod = true;
        }
        if (methods.Count != 0)
        {
            var args = await EvaluateArgumentsAsync(argument, scope).ConfigureAwait(scope.CaptureContext);
            scope.CancellationToken.ThrowIfCancellationRequested();
            return InvokeBest(methods, target.Receiver, args);
        }

        var property = FindProperty(target, write: true, out var unauthorizedProperty);
        var unauthorizedField = false;
        var field = property is null ? FindField(target, out unauthorizedField) : null;
        if (property is null && field is null)
        {
            if (unauthorizedMethod || unauthorizedProperty || unauthorizedField)
                throw new SecurityException($"Unauthorized member: {path}");
            throw new MissingMemberException($"No public writable member: {path}");
        }
        if (field is { IsInitOnly: true } or { IsLiteral: true })
            throw new SecurityException($"Field is read-only: {path}");

        var assignedValue = await EvaluateNode(argument, scope).ConfigureAwait(scope.CaptureContext);
        scope.CancellationToken.ThrowIfCancellationRequested();
        if (property is not null)
        {
            var converted = ConvertValue(assignedValue, property.PropertyType);
            InvokeMember(property.GetSetMethod()!, target.Receiver, [converted.Value]);
            return converted.Value;
        }
        var convertedField = ConvertValue(assignedValue, field!.FieldType);
        field.SetValue(target.Receiver, convertedField.Value);
        return convertedField.Value;
    }

    private async ValueTask<object?[]> EvaluateArgumentsAsync(object? argument, Scope scope)
    {
        if (argument is not IList list)
            return [await EvaluateNode(argument, scope).ConfigureAwait(scope.CaptureContext)];
        var values = new object?[list.Count];
        for (var i = 0; i < values.Length; i++)
            values[i] = await EvaluateNode(list[i], scope).ConfigureAwait(scope.CaptureContext);
        return values;
    }

    private async ValueTask<object?> ResolveAsyncValueAsync(object? value, Scope scope)
    {
        while (true)
        {
            scope.CancellationToken.ThrowIfCancellationRequested();
            if (value is Task task)
            {
                await task.WaitAsync(scope.CancellationToken).ConfigureAwait(scope.CaptureContext);
                value = GetTaskResult(task);
                continue;
            }
            if (value is ValueTask valueTask)
            {
                await valueTask.AsTask().WaitAsync(scope.CancellationToken).ConfigureAwait(scope.CaptureContext);
                value = null;
                continue;
            }

            var type = value?.GetType();
            if (type is { IsGenericType: true } && type.GetGenericTypeDefinition() == typeof(ValueTask<>))
            {
                var taskValue = (Task)type.GetMethod("AsTask")!.Invoke(value, null)!;
                await taskValue.WaitAsync(scope.CancellationToken).ConfigureAwait(scope.CaptureContext);
                value = GetTaskResult(taskValue);
                continue;
            }
            return value;
        }
    }

    private static object? GetTaskResult(Task task)
    {
        // Non-generic Task instances use the same private result sentinel as Task.CompletedTask.
        var voidResultType = GetTaskResultType(Task.CompletedTask.GetType());
        for (var type = task.GetType(); type is not null; type = type.BaseType)
            if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(Task<>))
                return type.GenericTypeArguments[0] == voidResultType
                    ? null
                    : type.GetProperty("Result")!.GetValue(task);
        return null;
    }

    private static Type? GetTaskResultType(Type? type)
    {
        for (; type is not null; type = type.BaseType)
            if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(Task<>))
                return type.GenericTypeArguments[0];
        return null;
    }

    private async ValueTask<object?> EvaluateOnMainAsync(object? ast, Scope scope)
    {
        var dispatcher = mainThreadDispatcher ??
            throw new InvalidOperationException("Main-thread dispatcher is not configured.");
        scope.CancellationToken.ThrowIfCancellationRequested();
        var result = await dispatcher(async token =>
        {
            token.ThrowIfCancellationRequested();
            var mainScope = new Scope(scope, token, captureContext: true);
            var value = await EvaluateNode(ast, mainScope).ConfigureAwait(true);
            return await ResolveAsyncValueAsync(value, mainScope).ConfigureAwait(true);
        }, scope.CancellationToken).ConfigureAwait(scope.CaptureContext);
        return await ResolveAsyncValueAsync(result, scope).ConfigureAwait(scope.CaptureContext);
    }

    private async ValueTask<object?> ReadPathAsync(string path, Scope scope)
    {
        if (path.Length == 0) throw new ArgumentException("Invalid native reference path: $");
        if (!path.Contains('.') && !path.Contains('[') && !path.Contains(']'))
        {
            if (scope.TryGet(path, out var direct)) return direct;
            throw new ArgumentException($"Unknown scope reference: ${path}");
        }
        var parts = ParsePath(path);
        if (scope.TryFind(parts[0].Value, out _, out var value))
        {
            if (value is null && parts.Count > 1) return "$" + path;
            for (var i = 1; i < parts.Count; i++)
            {
                scope.CancellationToken.ThrowIfCancellationRequested();
                value = await ResolveAsyncValueAsync(value, scope).ConfigureAwait(scope.CaptureContext);
                var part = parts[i];
                if (value is StructuredDictionary or StructuredList)
                {
                    if (!TryReadStructured(value, part, out var next)) return "$" + path;
                    value = next;
                    if (value is null && i + 1 < parts.Count) return "$" + path;
                }
                else if (value is Array && (part.Index || part.Value.All(char.IsAsciiDigit)))
                {
                    if (!TryReadStructured(value, part, out var next)) return "$" + path;
                    value = next;
                    if (value is null && i + 1 < parts.Count) return "$" + path;
                }
                else if (value is null)
                    throw new NullReferenceException($"Null native receiver in path: {path}");
                else if (part.Index)
                    throw new ArgumentException($"Invalid native reference path: ${path}");
                else
                    value = ReadMember(new Target(value.GetType(), value, part.Value));
            }
            return value;
        }
        if (!path.Contains('.')) throw new ArgumentException($"Unknown scope reference: ${path}");
        if (parts.Any(part => part.Index)) throw new ArgumentException($"Invalid native reference path: ${path}");

        var target = await ResolveTargetAsync(path, scope, parts).ConfigureAwait(scope.CaptureContext);
        return ReadMember(target);
    }

    private static bool TryReadStructured(object? value, PathPart part, out object? result)
    {
        if (value is StructuredDictionary map && !part.Index)
            return map.TryGetValue(part.Value, out result);
        if (value is StructuredList list && TryIndex(part, out var listIndex))
        {
            if ((uint)listIndex < (uint)list.Count) { result = list[listIndex]; return true; }
            result = null;
            return false;
        }
        if (value is Array { Rank: 1 } array && TryIndex(part, out var arrayIndex))
        {
            if ((uint)arrayIndex < (uint)array.Length)
            {
                result = array.GetValue(array.GetLowerBound(0) + arrayIndex);
                return true;
            }
            result = null;
            return false;
        }
        result = null;
        return false;
    }

    private static bool IsStructuredValue(object? value) =>
        value is StructuredDictionary or StructuredList;

    private static bool TryIndex(PathPart part, out int index)
    {
        index = 0;
        return (part.Index || part.Value.Length != 0 && part.Value.All(char.IsAsciiDigit)) &&
            int.TryParse(part.Value, NumberStyles.None, CultureInfo.InvariantCulture, out index);
    }

    private static List<PathPart> ParsePath(string path)
    {
        var parts = new List<PathPart>();
        if (path.Length == 0) throw new ArgumentException("Invalid native reference path: $");
        var position = 0;
        while (position < path.Length)
        {
            var start = position;
            while (position < path.Length && IsPathCharacter(path[position])) position++;
            if (position == start)
                throw new ArgumentException($"Invalid native reference path: ${path}");
            parts.Add(new PathPart(path[start..position], false));
            while (position < path.Length && path[position] == '[')
            {
                var number = ++position;
                while (position < path.Length && char.IsAsciiDigit(path[position])) position++;
                if (number == position || position == path.Length || path[position++] != ']')
                    throw new ArgumentException($"Invalid native reference path: ${path}");
                parts.Add(new PathPart(path[number..(position - 1)], true));
            }
            if (position == path.Length) break;
            if (path[position++] != '.' || position == path.Length)
                throw new ArgumentException($"Invalid native reference path: ${path}");
        }
        return parts;
    }

    private static bool IsPathCharacter(char value) => value is >= 'A' and <= 'Z' or >= 'a' and <= 'z' or
        >= '0' and <= '9' or '_' or '$' or '-';

    private async ValueTask<ASTFunction> CreateFunctionAsync(object? definition, Scope scope, bool isAsync)
    {
        if (definition is not IDictionary map || !map.Contains("body") || map.Contains("async"))
            throw new ArgumentException("Invalid AST function definition.");

        var parameters = new List<string>();
        if (map.Contains("params") && map["params"] is not null)
        {
            if (map["params"] is not IList values)
                throw new ArgumentException("AST function params must be an array.");
            foreach (var value in values)
            {
                if (value is not string name)
                    throw new ArgumentException("AST function parameter must be a string.");
                parameters.Add(name.StartsWith('$') ? name[1..] : name);
            }
        }

        var receiver = map.Contains("bind")
            ? await EvaluateNode(map["bind"], scope).ConfigureAwait(scope.CaptureContext)
            : null;
        scope.EnableConcurrentAccess();
        return new ASTFunction(parameters, map["body"], scope, receiver, isAsync);
    }

    private async ValueTask<object?> ExecuteFunctionAsync(
        ASTFunction function, object?[] arguments, CancellationToken? cancellationToken = null)
    {
        var local = cancellationToken is { } token
            ? new Scope(function.Scope, token, function.Scope.CaptureContext)
            : new Scope(function.Scope);
        local.Set("this", function.Receiver);
        local.Set("$this", function.Receiver);
        for (var i = 0; i < function.Parameters.Count; i++)
        {
            var name = function.Parameters[i];
            var value = i < arguments.Length ? arguments[i] : null;
            local.Set(name, value);
            local.Set("$" + name, value);
        }

        try
        {
            return await EvaluateNode(function.Body, local).ConfigureAwait(local.CaptureContext);
        }
        catch (ReturnControl result)
        {
            return result.Value;
        }
    }

    private ValueTask<object?> InvokeFunctionAsync(ASTFunction function, object?[] arguments) => function.Async
        ? new ValueTask<object?>(Task.Run(async () =>
            await ExecuteFunctionAsync(function, arguments).ConfigureAwait(false), function.Scope.CancellationToken))
        : ExecuteFunctionAsync(function, arguments);

    private object? InvokeFunctionFromDelegate(ASTFunction function, object?[] arguments, Type returnType)
    {
        if (function.Async)
            throw new NotSupportedException("An asynchronous AST function requires an asynchronous native delegate.");
        using var callbackCancellation = function.Scope.CancellationToken.CanBeCanceled
            ? CancellationTokenSource.CreateLinkedTokenSource(function.Scope.CancellationToken)
            : new CancellationTokenSource();
        var result = ExecuteFunctionAsync(function, arguments, callbackCancellation.Token);
        if (!result.IsCompleted)
        {
            callbackCancellation.Cancel();
            throw new NotSupportedException("A synchronous native delegate cannot wait for asynchronous AST evaluation.");
        }
        var value = result.GetAwaiter().GetResult();
        return returnType == typeof(void) ? null : ConvertValue(value, returnType).Value;
    }

    private async Task InvokeTaskCallback(ASTFunction function, object?[] arguments)
    {
        var value = await InvokeFunctionAsync(function, arguments).ConfigureAwait(function.Scope.CaptureContext);
        await ResolveAsyncValueAsync(value, function.Scope).ConfigureAwait(function.Scope.CaptureContext);
    }

    private async Task<T> InvokeTaskOfTCallback<T>(ASTFunction function, object?[] arguments)
    {
        var value = await InvokeFunctionAsync(function, arguments).ConfigureAwait(function.Scope.CaptureContext);
        value = await ResolveAsyncValueAsync(value, function.Scope).ConfigureAwait(function.Scope.CaptureContext);
        return (T)ConvertValue(value, typeof(T)).Value!;
    }

    private ValueTask InvokeValueTaskCallback(ASTFunction function, object?[] arguments) =>
        new(InvokeTaskCallback(function, arguments));

    private ValueTask<T> InvokeValueTaskOfTCallback<T>(ASTFunction function, object?[] arguments) =>
        new(InvokeTaskOfTCallback<T>(function, arguments));

    private Delegate CreateDelegate(ASTFunction function, Type delegateType, bool validated = false)
    {
        var invoke = validated
            ? delegateType.GetMethod("Invoke", BindingFlags.Public | BindingFlags.Instance)!
            : ValidateDelegate(function, delegateType);
        var returnType = invoke.ReturnType;
        var taskType = returnType.IsGenericType ? returnType.GetGenericTypeDefinition() : null;
        var parameters = invoke.GetParameters()
            .Select(parameter => Expression.Parameter(parameter.ParameterType, parameter.Name)).ToArray();
        var values = Expression.NewArrayInit(typeof(object), parameters.Select(parameter =>
            Expression.Convert(parameter, typeof(object))));
        Expression call;
        if (returnType == typeof(Task))
            call = Expression.Call(Expression.Constant(this), DelegateMethod(nameof(InvokeTaskCallback)),
                Expression.Constant(function), values);
        else if (returnType == typeof(ValueTask))
            call = Expression.Call(Expression.Constant(this), DelegateMethod(nameof(InvokeValueTaskCallback)),
                Expression.Constant(function), values);
        else if (taskType == typeof(Task<>))
            call = Expression.Call(Expression.Constant(this),
                DelegateMethod(nameof(InvokeTaskOfTCallback)).MakeGenericMethod(returnType.GetGenericArguments()[0]),
                Expression.Constant(function), values);
        else if (taskType == typeof(ValueTask<>))
            call = Expression.Call(Expression.Constant(this),
                DelegateMethod(nameof(InvokeValueTaskOfTCallback)).MakeGenericMethod(returnType.GetGenericArguments()[0]),
                Expression.Constant(function), values);
        else
            call = Expression.Call(Expression.Constant(this),
                DelegateMethod(nameof(InvokeFunctionFromDelegate)), Expression.Constant(function), values,
                Expression.Constant(returnType));
        Expression body = returnType == typeof(void)
            ? Expression.Block(call, Expression.Empty())
            : call.Type == returnType ? call : Expression.Convert(call, returnType);
        return Expression.Lambda(delegateType, body, parameters).Compile();
    }

    private MethodInfo ValidateDelegate(ASTFunction function, Type delegateType)
    {
        var invoke = delegateType.GetMethod("Invoke", BindingFlags.Public | BindingFlags.Instance);
        if (!typeof(Delegate).IsAssignableFrom(delegateType) || invoke is null ||
            !delegateType.IsVisible || invoke.ReturnType.IsByRef || invoke.ReturnType.IsPointer ||
            invoke.GetParameters().Any(parameter => parameter.ParameterType.IsByRef || parameter.ParameterType.IsPointer))
            throw new ArgumentException("AST functions require a supported concrete delegate type.");

        var declaringType = invoke.DeclaringType;
        if (declaringType is null || !declaringType.IsVisible ||
            !authorization.Contains(TypeName(delegateType)) ||
            !authorization.Contains($"{TypeName(delegateType)}.Invoke") ||
            !authorization.Contains(TypeName(declaringType)) ||
            !authorization.Contains($"{TypeName(declaringType)}.Invoke"))
            throw new SecurityException($"Unauthorized callback delegate: {TypeName(delegateType)}");

        var returnType = invoke.ReturnType;
        var taskType = returnType.IsGenericType ? returnType.GetGenericTypeDefinition() : null;
        var asynchronous = returnType == typeof(Task) || returnType == typeof(ValueTask) ||
            taskType == typeof(Task<>) || taskType == typeof(ValueTask<>);
        if (function.Async && !asynchronous)
            throw new NotSupportedException("An asynchronous AST function requires an asynchronous native delegate.");
        return invoke;
    }

    private static MethodInfo DelegateMethod(string name) =>
        typeof(NativeEvaluate).GetMethod(name, BindingFlags.Instance | BindingFlags.NonPublic)!;

    private async ValueTask<Target> ResolveTargetAsync(string path, Scope scope, IReadOnlyList<PathPart> parts)
    {
        object? receiver = null;
        Type? type = null;
        var next = 1;
        if (!scope.TryFind(parts[0].Value, out _, out receiver))
        {
            if (parts.Any(part => part.Index))
                throw new ArgumentException($"Invalid native member path: {path}");
            for (var count = parts.Count - 1; count > 0; count--)
            {
                var typeName = string.Join(".", parts.Take(count).Select(part => part.Value));
                if (!authorization.Contains(typeName)) continue;
                type = ResolveType(typeName);
                if (type is null) continue;
                next = count;
                break;
            }
            if (type is null) throw new SecurityException($"Unauthorized class path: {path}");
        }

        for (var i = next; i < parts.Count; i++)
        {
            scope.CancellationToken.ThrowIfCancellationRequested();
            var part = parts[i];
            if (i == parts.Count - 1 && part.Index)
                throw new ArgumentException($"Invalid native member path: {path}");
            if (type is null)
            {
                receiver = await ResolveAsyncValueAsync(receiver, scope).ConfigureAwait(scope.CaptureContext);
                if (receiver is null) throw new NullReferenceException($"Null native receiver in path: {path}");
                if (i == parts.Count - 1) return new Target(receiver.GetType(), receiver, part.Value);
                if (IsStructuredValue(receiver) || receiver is Array && TryIndex(part, out _))
                {
                    if (!TryReadStructured(receiver, part, out var structuredValue))
                        throw new MissingMemberException($"No structured value at path: {path}");
                    receiver = structuredValue;
                    if (receiver is null) throw new NullReferenceException($"Null native receiver in path: {path}");
                    continue;
                }
                if (part.Index) throw new ArgumentException($"Invalid native member path: {path}");
            }

            var target = new Target(type ?? receiver!.GetType(), receiver, part.Value);
            if (i == parts.Count - 1) return target;
            receiver = ReadMember(target);
            if (receiver is null) throw new NullReferenceException($"Null native receiver in path: {path}");
            type = null;
        }
        throw new ArgumentException($"Expected native member path: {path}");
    }

    private object? ReadMember(Target target)
    {
        RequireMember(target.Type, target.Name);
        var property = FindProperty(target, write: false, out var unauthorizedProperty);
        if (property is not null)
            return InvokeMember(property.GetGetMethod()!, target.Receiver, []);

        var field = FindField(target, out var unauthorizedField);
        if (field is not null) return field.GetValue(target.Receiver);
        if (unauthorizedProperty || unauthorizedField)
            throw new SecurityException($"Unauthorized member: {target.Type.FullName}.{target.Name}");
        throw new MissingMemberException($"No public readable member: {target.Type.FullName}.{target.Name}");
    }

    private PropertyInfo? FindProperty(Target target, bool write, out bool unauthorized)
    {
        unauthorized = false;
        PropertyInfo? candidate = null;
        var depth = int.MinValue;
        foreach (var property in target.Type.GetProperties(BindingFlags.Public | BindingFlags.Instance |
                     BindingFlags.Static | BindingFlags.FlattenHierarchy))
        {
            if (property.Name != target.Name || property.GetIndexParameters().Length != 0) continue;
            var accessor = write ? property.GetSetMethod(nonPublic: true) : property.GetGetMethod(nonPublic: true);
            if (accessor is null || accessor.IsStatic != (target.Receiver is null)) continue;
            var propertyDepth = InheritanceDepth(property.DeclaringType);
            if (propertyDepth <= depth) continue;
            candidate = property;
            depth = propertyDepth;
        }
        if (candidate is null) return null;
        if ((write ? candidate.GetSetMethod() : candidate.GetGetMethod()) is null) return null;
        if (!IsAuthorizedDeclaringMember(candidate)) unauthorized = true;
        return unauthorized ? null : candidate;
    }

    private FieldInfo? FindField(Target target, out bool unauthorized)
    {
        unauthorized = false;
        FieldInfo? field = null;
        var depth = int.MinValue;
        foreach (var candidate in target.Type.GetFields(BindingFlags.Public | BindingFlags.Instance |
                     BindingFlags.Static | BindingFlags.FlattenHierarchy))
        {
            if (candidate.Name != target.Name || candidate.IsStatic != (target.Receiver is null)) continue;
            var fieldDepth = InheritanceDepth(candidate.DeclaringType);
            if (fieldDepth <= depth) continue;
            field = candidate;
            depth = fieldDepth;
        }
        if (field is null) return null;
        if (!IsAuthorizedDeclaringMember(field)) unauthorized = true;
        return unauthorized ? null : field;
    }

    private object? InvokeBest(IReadOnlyList<MethodBase> candidates, object? receiver, object?[] args)
    {
        var match = Select(candidates, args, expandParams: false) ?? Select(candidates, args, expandParams: true);
        if (match is null) throw new ArgumentException("No compatible native overload.");
        MaterializeDelegates(match, args);
        return InvokeMember(match.Method, receiver, match.Arguments);
    }

    private Candidate? Select(IReadOnlyList<MethodBase> methods, object?[] args, bool expandParams)
    {
        var matches = new List<Candidate>();
        for (var methodIndex = 0; methodIndex < methods.Count; methodIndex++)
        {
            var method = methods[methodIndex];
            var parameters = method.GetParameters();
            var expanded = expandParams && parameters.Length != 0 &&
                parameters[^1].GetCustomAttribute<ParamArrayAttribute>() is not null;
            if (expandParams && !expanded) continue;
            var fixedCount = parameters.Length - (expanded ? 1 : 0);
            if (expanded ? args.Length < fixedCount : args.Length != fixedCount) continue;

            var converted = new object?[parameters.Length];
            var ranks = new int[args.Length];
            var effectiveTypes = new Type[expanded ? args.Length + 1 : args.Length];
            if (expanded)
                converted[^1] = Array.CreateInstance(parameters[^1].ParameterType.GetElementType()!, args.Length - fixedCount);
            var valid = true;
            for (var i = 0; i < args.Length; i++)
            {
                var parameterType = i < fixedCount || !expanded
                    ? parameters[i].ParameterType
                    : parameters[^1].ParameterType.GetElementType()!;
                effectiveTypes[i] = parameterType;
                if (!TryConvert(args[i], parameterType, out var conversion))
                {
                    valid = false;
                    break;
                }
                ranks[i] = conversion.Rank;
                if (expanded && i >= fixedCount)
                {
                    if (conversion.Value is not ASTFunction || !typeof(Delegate).IsAssignableFrom(parameterType))
                        ((Array)converted[^1]!).SetValue(conversion.Value, i - fixedCount);
                }
                else converted[i] = conversion.Value;
            }
            if (valid && expanded)
                effectiveTypes[^1] = parameters[^1].ParameterType.GetElementType()!;
            if (valid) matches.Add(new Candidate(method, converted, ranks, effectiveTypes));
        }

        Candidate? best = null;
        foreach (var match in matches)
        {
            if (matches.Any(other => !ReferenceEquals(other, match) && IsBetter(other, match))) continue;
            if (best is not null) throw new ArgumentException("Ambiguous native overload.");
            best = match;
        }
        return best;
    }

    private void MaterializeDelegates(Candidate candidate, object?[] sourceArguments)
    {
        var expandedParams = candidate.ParameterTypes.Length != candidate.Ranks.Length;
        var fixedCount = expandedParams ? candidate.Arguments.Length - 1 : sourceArguments.Length;
        for (var i = 0; i < sourceArguments.Length; i++)
        {
            if (sourceArguments[i] is not ASTFunction function) continue;
            var target = candidate.ParameterTypes[i];
            if (!typeof(Delegate).IsAssignableFrom(target)) continue;
            var callback = CreateDelegate(function, target, validated: true);
            if (expandedParams && i >= fixedCount)
                ((Array)candidate.Arguments[^1]!).SetValue(callback, i - fixedCount);
            else candidate.Arguments[i] = callback;
        }
    }

    private static bool IsBetter(Candidate left, Candidate right)
    {
        var strict = false;
        for (var i = 0; i < left.Ranks.Length; i++)
        {
            if (left.Ranks[i] > right.Ranks[i]) return false;
            strict |= left.Ranks[i] < right.Ranks[i];
        }
        if (strict) return true;
        for (var i = 0; i < left.ParameterTypes.Length; i++)
        {
            var leftType = Nullable.GetUnderlyingType(left.ParameterTypes[i]) ?? left.ParameterTypes[i];
            var rightType = Nullable.GetUnderlyingType(right.ParameterTypes[i]) ?? right.ParameterTypes[i];
            if (leftType == rightType) continue;
            if (!rightType.IsAssignableFrom(leftType) && !IsWidening(leftType, rightType)) return false;
            strict = true;
        }
        return strict;
    }

    private bool TryConvert(object? value, Type target, out Conversion conversion)
    {
        try
        {
            if (value is ASTFunction function && typeof(Delegate).IsAssignableFrom(target))
            {
                ValidateDelegate(function, target);
                conversion = new Conversion(function, 4);
            }
            else conversion = ConvertValue(value, target);
            return true;
        }
        catch (Exception error) when (error is ArgumentException or InvalidCastException or
                                       OverflowException or FormatException or NotSupportedException)
        {
            conversion = default;
            return false;
        }
    }

    private Conversion ConvertValue(object? value, Type target)
    {
        var nullable = Nullable.GetUnderlyingType(target);
        var effective = nullable ?? target;
        if (value is null)
        {
            if (!target.IsValueType || nullable is not null) return new Conversion(null, 2);
            throw new ArgumentException($"Null cannot convert to {target.FullName}.");
        }

        var source = value.GetType();
        if (source == target) return new Conversion(value, 0);
        if (nullable is not null && source == effective) return new Conversion(value, 1);
        if (target.IsInstanceOfType(value) || effective.IsInstanceOfType(value))
            return new Conversion(value, 2);

        if (value is ASTFunction function && typeof(Delegate).IsAssignableFrom(target))
            return new Conversion(CreateDelegate(function, target), 4);

        if (effective.IsEnum)
        {
            if (value is string name && Enum.TryParse(effective, name, ignoreCase: false, out var parsed))
                return new Conversion(parsed, 4);
            if (IsNumber(value))
            {
                var underlying = Enum.GetUnderlyingType(effective);
                var numeric = ConvertNumeric(value, underlying);
                return new Conversion(Enum.ToObject(effective, numeric), 4);
            }
        }

        if (effective.IsArray && value is IList items)
        {
            var elementType = effective.GetElementType()!;
            var array = Array.CreateInstance(elementType, items.Count);
            for (var i = 0; i < items.Count; i++) array.SetValue(ConvertValue(items[i], elementType).Value, i);
            return new Conversion(array, 4);
        }

        if (value is IList list && TryListType(effective, out var element))
        {
            var listType = typeof(List<>).MakeGenericType(element);
            if (effective.IsAssignableFrom(listType))
            {
                var converted = (IList)Activator.CreateInstance(listType)!;
                foreach (var item in list) converted.Add(ConvertValue(item, element).Value);
                return new Conversion(converted, 4);
            }
        }

        if (IsNumber(value) && IsNumberType(effective))
        {
            var converted = ConvertNumeric(value, effective);
            return new Conversion(converted, IsWidening(source, effective) ? 3 : 4);
        }

        throw new ArgumentException($"Cannot convert {source.FullName} to {target.FullName}.");
    }

    private static bool TryListType(Type target, out Type element)
    {
        if (target.IsGenericType)
        {
            var definition = target.GetGenericTypeDefinition();
            if (definition == typeof(List<>) || definition == typeof(IEnumerable<>) ||
                definition == typeof(ICollection<>) || definition == typeof(IList<>) ||
                definition == typeof(IReadOnlyCollection<>) || definition == typeof(IReadOnlyList<>))
            {
                element = target.GetGenericArguments()[0];
                return true;
            }
        }
        element = null!;
        return false;
    }

    private static object ConvertNumeric(object value, Type target)
    {
        if (value is BigInteger integer)
        {
            if (target == typeof(BigInteger)) return integer;
            if (target == typeof(decimal)) return checked((decimal)integer);
            if (target == typeof(double))
            {
                var result = (double)integer;
                if (!double.IsFinite(result)) throw new OverflowException();
                return result;
            }
            if (target == typeof(float))
            {
                var floating = (float)integer;
                if (!float.IsFinite(floating)) throw new OverflowException();
                return floating;
            }
            return target == typeof(byte) ? checked((byte)integer) :
                target == typeof(sbyte) ? checked((sbyte)integer) :
                target == typeof(short) ? checked((short)integer) :
                target == typeof(ushort) ? checked((ushort)integer) :
                target == typeof(int) ? checked((int)integer) :
                target == typeof(uint) ? checked((uint)integer) :
                target == typeof(long) ? checked((long)integer) :
                target == typeof(ulong) ? checked((ulong)integer) :
                throw new InvalidCastException();
        }
        if (target == typeof(BigInteger))
        {
            if (value is decimal decimalValue && decimalValue != decimal.Truncate(decimalValue))
                throw new ArgumentException("Fractional value cannot convert to BigInteger.");
            if (value is double doubleValue && (!double.IsFinite(doubleValue) || doubleValue != Math.Truncate(doubleValue)))
                throw new ArgumentException("Non-integral value cannot convert to BigInteger.");
            if (value is float floatValue && (!float.IsFinite(floatValue) || floatValue != MathF.Truncate(floatValue)))
                throw new ArgumentException("Non-integral value cannot convert to BigInteger.");
            return new BigInteger(Convert.ToDecimal(value, CultureInfo.InvariantCulture));
        }
        if (value is float single && target == typeof(double)) return (double)single;
        if (value is double or float)
        {
            var number = Convert.ToDouble(value, CultureInfo.InvariantCulture);
            if (!double.IsFinite(number)) throw new OverflowException();
            if (target == typeof(float))
            {
                var result = (float)number;
                if (!float.IsFinite(result)) throw new OverflowException();
                return result;
            }
            if (target == typeof(double)) return number;
            if (number != Math.Truncate(number)) throw new ArgumentException("Fractional numeric conversion.");
            if (target == typeof(decimal)) return checked((decimal)number);
            return Convert.ChangeType(number, target, CultureInfo.InvariantCulture)!;
        }
        if (IsIntegralType(target) && value is decimal fractional && fractional != decimal.Truncate(fractional))
            throw new ArgumentException("Fractional numeric conversion.");
        if (target == typeof(float))
        {
            var result = Convert.ToSingle(value, CultureInfo.InvariantCulture);
            if (!float.IsFinite(result)) throw new OverflowException();
            return result;
        }
        if (target == typeof(double)) return Convert.ToDouble(value, CultureInfo.InvariantCulture);
        if (target == typeof(decimal)) return Convert.ToDecimal(value, CultureInfo.InvariantCulture);
        return Convert.ChangeType(value, target, CultureInfo.InvariantCulture)!;
    }

    private static bool IsNumberType(Type type) =>
        type == typeof(byte) || type == typeof(sbyte) || type == typeof(short) || type == typeof(ushort) ||
        type == typeof(int) || type == typeof(uint) || type == typeof(long) || type == typeof(ulong) ||
        type == typeof(float) || type == typeof(double) || type == typeof(decimal) || type == typeof(BigInteger);

    private static bool IsNumber(object value) => IsNumberType(value.GetType());

    private static bool IsIntegralType(Type type) => type == typeof(byte) || type == typeof(sbyte) ||
        type == typeof(short) || type == typeof(ushort) || type == typeof(int) || type == typeof(uint) ||
        type == typeof(long) || type == typeof(ulong) || type == typeof(BigInteger);

    private static bool IsWidening(Type source, Type target)
    {
        source = Nullable.GetUnderlyingType(source) ?? source;
        target = Nullable.GetUnderlyingType(target) ?? target;
        if (source == target) return false;
        if (source == typeof(sbyte)) return target == typeof(short) || target == typeof(int) || target == typeof(long) || target == typeof(float) || target == typeof(double) || target == typeof(decimal);
        if (source == typeof(byte)) return target == typeof(short) || target == typeof(ushort) || target == typeof(int) || target == typeof(uint) || target == typeof(long) || target == typeof(ulong) || target == typeof(float) || target == typeof(double) || target == typeof(decimal);
        if (source == typeof(short)) return target == typeof(int) || target == typeof(long) || target == typeof(float) || target == typeof(double) || target == typeof(decimal);
        if (source == typeof(ushort)) return target == typeof(int) || target == typeof(uint) || target == typeof(long) || target == typeof(ulong) || target == typeof(float) || target == typeof(double) || target == typeof(decimal);
        if (source == typeof(int)) return target == typeof(long) || target == typeof(float) || target == typeof(double) || target == typeof(decimal);
        if (source == typeof(uint)) return target == typeof(long) || target == typeof(ulong) || target == typeof(float) || target == typeof(double) || target == typeof(decimal);
        if (source == typeof(long) || source == typeof(ulong)) return target == typeof(float) || target == typeof(double) || target == typeof(decimal);
        return source == typeof(float) && target == typeof(double);
    }

    private Type? ResolveType(string name)
    {
        if (!authorization.Contains(name)) throw new SecurityException($"Unauthorized type: {name}");
        lock (typeCacheLock)
        {
            var generation = System.Threading.Volatile.Read(ref assemblyGeneration);
            if (resolvedTypeCache.TryGetValue(name, out var cached) && cached.Generation == generation &&
                cached.Type.TryGetTarget(out var cachedType)) return cachedType;
            resolvedTypeCache.Remove(name);
        }

        var resolutionGeneration = System.Threading.Volatile.Read(ref assemblyGeneration);
        var resolved = Type.GetType(name, throwOnError: false, ignoreCase: false);
        foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
        {
            var candidate = assembly.GetType(name, throwOnError: false, ignoreCase: false);
            if (candidate is null) continue;
            if (resolved is not null && resolved != candidate)
                throw new SecurityException($"Native type name is ambiguous across loaded assemblies: {name}");
            resolved = candidate;
        }
        if (resolved is not null && !resolved.IsVisible)
            throw new SecurityException($"Native type is not public: {name}");
        if (resolved is not null && resolutionGeneration == System.Threading.Volatile.Read(ref assemblyGeneration))
            lock (typeCacheLock)
                if (resolutionGeneration == System.Threading.Volatile.Read(ref assemblyGeneration))
                    resolvedTypeCache[name] = new TypeCacheEntry(resolutionGeneration, new WeakReference<Type>(resolved));
        return resolved;
    }

    private void RequireMember(Type type, string name)
    {
        RequireType(type);
        if (!authorization.Contains($"{TypeName(type)}.{name}"))
            throw new SecurityException($"Unauthorized member: {TypeName(type)}.{name}");
    }

    private void RequireType(Type type)
    {
        if (!type.IsVisible) throw new SecurityException($"Native type is not public: {TypeName(type)}");
        if (!authorization.Contains(TypeName(type)))
            throw new SecurityException($"Unauthorized type: {TypeName(type)}");
    }

    private bool IsAuthorizedDeclaringMember(MemberInfo member)
    {
        var declaringType = member.DeclaringType;
        return declaringType is { IsVisible: true } &&
            authorization.Contains(TypeName(declaringType)) &&
            authorization.Contains($"{TypeName(declaringType)}.{member.Name}");
    }

    private static string TypeName(Type type) => type.FullName ?? type.Name;

    private static int InheritanceDepth(Type? type)
    {
        var depth = 0;
        for (; type is not null; type = type.BaseType) depth++;
        return depth;
    }

    private static object? InvokeMember(MethodBase method, object? receiver, object?[] arguments)
    {
        try
        {
            return method switch
            {
                ConstructorInfo constructor => constructor.Invoke(arguments),
                MethodInfo member => member.Invoke(receiver, arguments),
                _ => throw new NotSupportedException("Unsupported reflected member.")
            };
        }
        catch (TargetInvocationException error) when (error.InnerException is not null)
        {
            ExceptionDispatchInfo.Capture(error.InnerException).Throw();
            throw;
        }
    }

    private sealed class Scope(Scope? parent, CancellationToken cancellationToken, bool captureContext = false)
    {
        private readonly Dictionary<string, object?> values = new(StringComparer.Ordinal);
        private object? valuesLock;
        private Scope? Parent { get; } = parent;
        internal CancellationToken CancellationToken { get; } = cancellationToken;
        internal bool CaptureContext { get; } = captureContext;

        internal Scope(Scope parent) : this(parent, parent.CancellationToken, parent.CaptureContext) { }

        internal void EnableConcurrentAccess()
        {
            for (Scope? current = this; current is not null; current = current.Parent)
                Interlocked.CompareExchange(ref current.valuesLock, current.values, null);
        }

        internal void Add(string name, object? value)
        {
            var gate = Volatile.Read(ref valuesLock);
            if (gate is null) values.Add(name, value);
            else lock (gate) values.Add(name, value);
        }

        internal void Set(string name, object? value)
        {
            var gate = Volatile.Read(ref valuesLock);
            if (gate is null) values[name] = value;
            else lock (gate) values[name] = value;
        }

        private bool TryGetLocal(string name, out object? value)
        {
            var gate = Volatile.Read(ref valuesLock);
            if (gate is null) return values.TryGetValue(name, out value);
            lock (gate) return values.TryGetValue(name, out value);
        }

        internal bool TryFind(string name, out Scope? owner, out object? value)
        {
            for (Scope? current = this; current is not null; current = current.Parent)
            {
                if (current.TryGetLocal(name, out value))
                {
                    owner = current;
                    return true;
                }
            }
            owner = null;
            value = null;
            return false;
        }

        internal bool TryGet(string name, out object? value) => TryFind(name, out _, out value);
    }

    private sealed class ReturnControl(object? value) : Exception
    {
        internal object? Value { get; } = value;
    }

    private sealed record ASTFunction(
        IReadOnlyList<string> Parameters, object? Body, Scope Scope, object? Receiver, bool Async);
    private sealed record Target(Type Type, object? Receiver, string Name);
    private readonly record struct TypeCacheEntry(long Generation, WeakReference<Type> Type);
    private readonly record struct Conversion(object? Value, int Rank);
    private sealed record Candidate(MethodBase Method, object?[] Arguments, int[] Ranks, Type[] ParameterTypes);
}
