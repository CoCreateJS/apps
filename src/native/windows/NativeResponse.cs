using System.Collections;
using System.Globalization;
using System.Numerics;
using System.Text.Json;

namespace CoCreate.Apps;

internal static class NativeResponse
{
    internal static string Resolve(JsonElement request, object? result)
    {
        var response = Envelope(request);
        response["windows"] = Normalize(result, new HashSet<object>(ReferenceEqualityComparer.Instance));
        return JsonSerializer.Serialize(response);
    }

    internal static string Reject(JsonElement request, string name, string message, string code)
    {
        var response = Envelope(request);
        response["error"] = new Dictionary<string, object?>
        {
            ["name"] = name,
            ["message"] = message,
            ["code"] = code
        };
        return JsonSerializer.Serialize(response);
    }

    private static Dictionary<string, object?> Envelope(JsonElement request)
    {
        var response = new Dictionary<string, object?>(StringComparer.Ordinal);
        foreach (var field in new[] { "uuid", "execute", "clientId", "frameId" })
            if (request.ValueKind == JsonValueKind.Object && request.TryGetProperty(field, out var value) &&
                value.ValueKind == JsonValueKind.String)
                response[field] = value.GetString();
        response["response"] = true;
        return response;
    }

    private static object? Normalize(object? value, HashSet<object> active)
    {
        if (value is null || value is string || value is bool) return value;
        if (value is char character) return character.ToString();
        if (value is byte or sbyte or short or ushort or int or uint or long or ulong or decimal) return value;
        if (value is float single)
        {
            if (!float.IsFinite(single)) throw new InvalidDataException("Nonfinite native result number.");
            return single;
        }
        if (value is double number)
        {
            if (!double.IsFinite(number)) throw new InvalidDataException("Nonfinite native result number.");
            return number;
        }
        if (value is BigInteger integer)
        {
            using var document = JsonDocument.Parse(integer.ToString(CultureInfo.InvariantCulture));
            return document.RootElement.Clone();
        }

        if (!active.Add(value)) throw new InvalidDataException("Cyclic native result.");
        try
        {
            if (value is IDictionary map)
            {
                var result = new Dictionary<string, object?>(StringComparer.Ordinal);
                foreach (DictionaryEntry entry in map)
                {
                    if (entry.Key is not string key)
                        throw new InvalidDataException("Native result object keys must be strings.");
                    result.Add(key, Normalize(entry.Value, active));
                }
                return result;
            }
            if (value is Array array)
            {
                if (array.Rank != 1) throw new InvalidDataException("Only one-dimensional native arrays are supported.");
                var result = new List<object?>(array.Length);
                var lower = array.GetLowerBound(0);
                for (var i = 0; i < array.Length; i++) result.Add(Normalize(array.GetValue(lower + i), active));
                return result;
            }
            if (value is IList list)
            {
                var result = new List<object?>(list.Count);
                foreach (var item in list) result.Add(Normalize(item, active));
                return result;
            }
            throw new InvalidDataException("Unsupported native result type.");
        }
        finally
        {
            active.Remove(value);
        }
    }
}
