using System.Collections;
using System.Numerics;

namespace CoCreate.Apps;

internal sealed class NativeEvaluate
{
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

    private static async ValueTask<object?> EvaluateNodeAsync(object? ast, Scope scope)
    {
        if (ast is string reference && reference.StartsWith('$'))
        {
            var path = reference[1..];
            if (path.Contains('.'))
                throw new NotSupportedException($"Native member reference '{reference}' is not implemented.");
            if (scope.TryGet(path, out var value)) return value;
            throw new ArgumentException($"Unknown scope reference: {reference}");
        }

        if (ast is null || ast is string || ast is bool || IsNumber(ast)) return ast;

        if (ast is IDictionary map)
        {
            var local = new Scope(scope);
            var result = new Dictionary<string, object?>(StringComparer.Ordinal);
            foreach (DictionaryEntry entry in map)
            {
                if (entry.Key is not string key)
                    throw new ArgumentException("AST object keys must be strings.");

                if (key == "$return")
                    throw new ReturnControl(await EvaluateNodeAsync(entry.Value, local).ConfigureAwait(false));
                if (key.StartsWith('$'))
                    throw new NotSupportedException($"AST operation '{key}' is not implemented.");

                var value = await EvaluateNodeAsync(entry.Value, local).ConfigureAwait(false);
                local.Values[key] = value;
                result[key] = value;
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

    private static bool IsNumber(object value) => value is
        byte or sbyte or short or ushort or int or uint or long or ulong or
        float or double or decimal or BigInteger;

    private sealed class Scope(Scope? parent)
    {
        internal readonly Dictionary<string, object?> Values = new(StringComparer.Ordinal);

        internal bool TryGet(string name, out object? value)
        {
            for (Scope? current = this; current is not null; current = current.Parent)
                if (current.Values.TryGetValue(name, out value)) return true;
            value = null;
            return false;
        }

        private Scope? Parent { get; } = parent;
    }

    private sealed class ReturnControl(object? value) : Exception
    {
        internal object? Value { get; } = value;
    }
}
