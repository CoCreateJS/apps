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
    private readonly HashSet<string> authorization;

    internal NativeEvaluate(IEnumerable<string>? nativeAuthorization = null)
    {
        authorization = new HashSet<string>(nativeAuthorization ?? Array.Empty<string>(), StringComparer.Ordinal);
        if (authorization.Contains(null!)) throw new ArgumentException("Authorization entries cannot be null.");
    }

    internal ValueTask<object?> EvaluateAsync(object? ast) => EvaluateAsync(ast, null);

    internal async ValueTask<object?> EvaluateAsync(
        object? ast, IReadOnlyDictionary<string, object?>? initialBindings)
    {
        var root = new Scope(null);
        if (initialBindings is not null)
            foreach (var binding in initialBindings)
                root.Values.Add(binding.Key, binding.Value);

        try
        {
            return await EvaluateNodeAsync(ast, root).ConfigureAwait(false);
        }
        catch (ReturnControl result)
        {
            return result.Value;
        }
    }

    private async ValueTask<object?> EvaluateNodeAsync(object? ast, Scope scope)
    {
        if (ast is string reference && reference.StartsWith('$')) return ReadPath(reference[1..], scope);
        if (ast is null || ast is string || ast is bool || IsNumber(ast)) return ast;

        if (ast is IDictionary map)
        {
            if (map.Count == 1 && map.Contains("$function"))
                return await CreateFunctionAsync(map["$function"], scope).ConfigureAwait(false);
            if (map.Count == 1 && map.Contains("$async"))
                throw new NotSupportedException("AST '$async' is not implemented yet.");

            var local = new Scope(scope);
            var result = new Dictionary<string, object?>(StringComparer.Ordinal);
            foreach (DictionaryEntry entry in map)
            {
                if (entry.Key is not string key)
                    throw new ArgumentException("AST object keys must be strings.");
                if (key == "$return")
                    throw new ReturnControl(await EvaluateNodeAsync(entry.Value, local).ConfigureAwait(false));
                if (key.StartsWith('$'))
                {
                    if (key is "$function" or "$async" or "$await" or "$main")
                        throw new NotSupportedException($"AST operation '{key}' is not implemented yet.");
                    var value = await InvokeOperationAsync(key[1..], entry.Value, local).ConfigureAwait(false);
                    if (map.Count == 1) return value;
                    result[key] = value;
                }
                else
                {
                    var value = await EvaluateNodeAsync(entry.Value, local).ConfigureAwait(false);
                    local.Values[key] = value;
                    result[key] = value;
                }
            }
            return result;
        }

        if (ast is IList list)
        {
            var result = new List<object?>(list.Count);
            foreach (var item in list)
                result.Add(await EvaluateNodeAsync(item, scope).ConfigureAwait(false));
            return result;
        }

        throw new ArgumentException($"Unsupported AST value: {ast.GetType().FullName}");
    }

    private async ValueTask<object?> InvokeOperationAsync(string path, object? argument, Scope scope)
    {
        if (!IsMemberPath(path)) throw new ArgumentException($"Invalid native member path: {path}");

        var binding = scope.Find(path);
        if (binding is not null)
        {
            if (binding.Values[path] is ASTFunction function)
            {
                var functionArguments = await EvaluateArgumentsAsync(argument, scope).ConfigureAwait(false);
                return await ExecuteFunctionAsync(function, functionArguments).ConfigureAwait(false);
            }
            var assigned = await EvaluateArgumentAsync(argument, scope).ConfigureAwait(false);
            binding.Values[path] = assigned;
            return assigned;
        }

        if (authorization.Contains(path))
        {
            var type = ResolveType(path);
            if (type is not null)
            {
                var args = await EvaluateArgumentsAsync(argument, scope).ConfigureAwait(false);
                return InvokeBest(type.GetConstructors(BindingFlags.Public | BindingFlags.Instance), null, args);
            }
            if (!path.Contains('.')) throw new TypeLoadException($"Authorized native type was not found: {path}");
        }

        if (!path.Contains('.')) throw new SecurityException($"Unauthorized constructor: {path}");
        var target = ResolveTarget(path, scope);
        RequireMember(target.Type, target.Name);

        var methods = new List<MethodBase>();
        var unauthorizedMethod = false;
        foreach (var method in target.Type.GetMethods(BindingFlags.Public | BindingFlags.Instance |
                     BindingFlags.Static | BindingFlags.FlattenHierarchy))
        {
            if (method.ContainsGenericParameters || method.Name != target.Name ||
                method.IsStatic != (target.Receiver is null)) continue;
            if (IsAuthorizedMember(target.Type, method)) methods.Add(method);
            else unauthorizedMethod = true;
        }
        if (methods.Count != 0)
        {
            var args = await EvaluateArgumentsAsync(argument, scope).ConfigureAwait(false);
            return InvokeBest(methods.ToArray(), target.Receiver, args);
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

        var assignedValue = await EvaluateArgumentAsync(argument, scope).ConfigureAwait(false);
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

    private async ValueTask<object?> EvaluateArgumentAsync(object? argument, Scope scope) =>
        await EvaluateNodeAsync(argument, scope).ConfigureAwait(false);

    private async ValueTask<object?[]> EvaluateArgumentsAsync(object? argument, Scope scope)
    {
        if (argument is not IList list)
            return [await EvaluateNodeAsync(argument, scope).ConfigureAwait(false)];
        var values = new object?[list.Count];
        for (var i = 0; i < values.Length; i++)
            values[i] = await EvaluateNodeAsync(list[i], scope).ConfigureAwait(false);
        return values;
    }

    private object? ReadPath(string path, Scope scope)
    {
        if (!path.Contains('.'))
        {
            if (scope.TryGet(path, out var value)) return value;
            throw new ArgumentException($"Unknown scope reference: ${path}");
        }
        if (!IsMemberPath(path)) throw new ArgumentException($"Invalid native member path: {path}");

        var target = ResolveTarget(path, scope);
        return ReadMember(target);
    }

    private async ValueTask<ASTFunction> CreateFunctionAsync(object? definition, Scope scope)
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
            ? await EvaluateNodeAsync(map["bind"], scope).ConfigureAwait(false)
            : null;
        return new ASTFunction(parameters, map["body"], scope, receiver);
    }

    private async ValueTask<object?> ExecuteFunctionAsync(ASTFunction function, object?[] arguments)
    {
        var local = new Scope(function.Scope)
        {
            Values =
            {
                ["this"] = function.Receiver,
                ["$this"] = function.Receiver
            }
        };
        for (var i = 0; i < function.Parameters.Count; i++)
        {
            var name = function.Parameters[i];
            var value = i < arguments.Length ? arguments[i] : null;
            local.Values[name] = value;
            local.Values["$" + name] = value;
        }

        try
        {
            return await EvaluateNodeAsync(function.Body, local).ConfigureAwait(false);
        }
        catch (ReturnControl result)
        {
            return result.Value;
        }
    }

    private object? InvokeFunctionFromDelegate(ASTFunction function, object?[] arguments, Type returnType)
    {
        var result = ExecuteFunctionAsync(function, arguments);
        if (!result.IsCompleted)
            throw new NotSupportedException("A synchronous native delegate cannot wait for asynchronous AST evaluation.");
        var value = result.GetAwaiter().GetResult();
        return returnType == typeof(void) ? null : ConvertValue(value, returnType).Value;
    }

    private Delegate CreateDelegate(ASTFunction function, Type delegateType)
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

        var parameters = invoke.GetParameters()
            .Select(parameter => Expression.Parameter(parameter.ParameterType, parameter.Name)).ToArray();
        var values = Expression.NewArrayInit(typeof(object), parameters.Select(parameter =>
            Expression.Convert(parameter, typeof(object))));
        var call = Expression.Call(Expression.Constant(this),
            typeof(NativeEvaluate).GetMethod(nameof(InvokeFunctionFromDelegate), BindingFlags.Instance | BindingFlags.NonPublic)!,
            Expression.Constant(function), values, Expression.Constant(invoke.ReturnType));
        Expression body = invoke.ReturnType == typeof(void)
            ? Expression.Block(call, Expression.Empty())
            : Expression.Convert(call, invoke.ReturnType);
        return Expression.Lambda(delegateType, body, parameters).Compile();
    }

    private Target ResolveTarget(string path, Scope scope)
    {
        var parts = path.Split('.');
        object? receiver = null;
        Type? type = null;
        var next = 1;
        var binding = scope.Find(parts[0]);
        if (binding is not null)
        {
            receiver = binding.Values[parts[0]];
            if (receiver is null) throw new NullReferenceException($"Null native receiver: {parts[0]}");
        }
        else
        {
            for (var count = parts.Length - 1; count > 0; count--)
            {
                var typeName = string.Join(".", parts, 0, count);
                if (!authorization.Contains(typeName)) continue;
                type = ResolveType(typeName);
                if (type is null) continue;
                next = count;
                break;
            }
            if (type is null) throw new SecurityException($"Unauthorized class path: {path}");
        }

        for (var i = next; i < parts.Length; i++)
        {
            var target = new Target(type ?? receiver!.GetType(), receiver, parts[i]);
            if (i == parts.Length - 1) return target;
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
        var candidates = target.Type.GetProperties(BindingFlags.Public | BindingFlags.Instance |
                BindingFlags.Static | BindingFlags.FlattenHierarchy)
            .Where(property => property.Name == target.Name && property.GetIndexParameters().Length == 0)
            .Select(property => (Property: property,
                Accessor: write ? property.GetSetMethod(nonPublic: true) : property.GetGetMethod(nonPublic: true)))
            .Where(candidate => candidate.Accessor is not null && candidate.Accessor.IsStatic == (target.Receiver is null))
            .OrderByDescending(candidate => InheritanceDepth(candidate.Property.DeclaringType));
        var candidate = candidates.FirstOrDefault().Property;
        if (candidate is null) return null;
        if ((write ? candidate.GetSetMethod() : candidate.GetGetMethod()) is null) return null;
        if (!IsAuthorizedMember(target.Type, candidate)) unauthorized = true;
        return unauthorized ? null : candidate;
    }

    private FieldInfo? FindField(Target target, out bool unauthorized)
    {
        unauthorized = false;
        var field = target.Type.GetFields(BindingFlags.Public | BindingFlags.Instance |
                BindingFlags.Static | BindingFlags.FlattenHierarchy)
            .Where(field => field.Name == target.Name && field.IsStatic == (target.Receiver is null))
            .OrderByDescending(field => InheritanceDepth(field.DeclaringType)).FirstOrDefault();
        if (field is null) return null;
        if (!IsAuthorizedMember(target.Type, field)) unauthorized = true;
        return unauthorized ? null : field;
    }

    private object? InvokeBest(MethodBase[] candidates, object? receiver, object?[] args)
    {
        var match = Select(candidates, args, expandParams: false) ?? Select(candidates, args, expandParams: true);
        if (match is null) throw new ArgumentException("No compatible native overload.");
        return InvokeMember(match.Method, receiver, match.Arguments);
    }

    private Candidate? Select(MethodBase[] methods, object?[] args, bool expandParams)
    {
        var matches = new List<Candidate>();
        foreach (var method in methods)
        {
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
                    var array = (Array)converted[^1]!;
                    array.SetValue(conversion.Value, i - fixedCount);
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
            conversion = ConvertValue(value, target);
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

    private bool IsAuthorizedMember(Type runtimeType, MemberInfo member)
    {
        var declaringType = member.DeclaringType;
        return runtimeType.IsVisible && declaringType is { IsVisible: true } &&
            authorization.Contains(TypeName(runtimeType)) &&
            authorization.Contains($"{TypeName(runtimeType)}.{member.Name}") &&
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

    private static bool IsMemberPath(string path)
    {
        if (path.Length == 0) return false;
        foreach (var part in path.Split('.'))
        {
            if (part.Length == 0 || !IsIdentifierStart(part[0])) return false;
            for (var i = 1; i < part.Length; i++)
                if (!IsIdentifierPart(part[i])) return false;
        }
        return true;
    }

    private static bool IsIdentifierStart(char value) =>
        value is >= 'A' and <= 'Z' or >= 'a' and <= 'z' or '_' or '$';

    private static bool IsIdentifierPart(char value) => IsIdentifierStart(value) || value is >= '0' and <= '9';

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

    private sealed class Scope(Scope? parent)
    {
        internal readonly Dictionary<string, object?> Values = new(StringComparer.Ordinal);
        private Scope? Parent { get; } = parent;

        internal Scope? Find(string name)
        {
            for (Scope? current = this; current is not null; current = current.Parent)
                if (current.Values.ContainsKey(name)) return current;
            return null;
        }

        internal bool TryGet(string name, out object? value)
        {
            var scope = Find(name);
            if (scope is not null)
            {
                value = scope.Values[name];
                return true;
            }
            value = null;
            return false;
        }
    }

    private sealed class ReturnControl(object? value) : Exception
    {
        internal object? Value { get; } = value;
    }

    private sealed record ASTFunction(IReadOnlyList<string> Parameters, object? Body, Scope Scope, object? Receiver);
    private sealed record Target(Type Type, object? Receiver, string Name);
    private readonly record struct Conversion(object? Value, int Rank);
    private sealed record Candidate(MethodBase Method, object?[] Arguments, int[] Ranks, Type[] ParameterTypes);
}
