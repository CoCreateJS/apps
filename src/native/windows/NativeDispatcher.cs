using System.Collections.Specialized;
using System.Text.Json;

namespace CoCreate.Apps;

internal sealed class NativeDispatcher
{
    private const string Execute = "apps.windows";
    private readonly JsonElement config;
    private readonly NativeEvaluate evaluator;
    private readonly IReadOnlyDictionary<string, object?> hostBindings;

    internal NativeDispatcher(
        JsonElement config,
        IReadOnlyDictionary<string, object?> hostBindings,
        Func<Func<CancellationToken, ValueTask<object?>>, CancellationToken, ValueTask<object?>>? mainThreadDispatcher = null)
    {
        this.config = config.Clone();
        this.hostBindings = new Dictionary<string, object?>(hostBindings, StringComparer.Ordinal);
        evaluator = new NativeEvaluate(NativeConfig.ReadNativeAuthorization(config), mainThreadDispatcher);
    }

    internal async Task<object?> ExecuteAsync(JsonElement request, CancellationToken cancellationToken)
    {
        Validate(request);
        var payload = request.GetProperty("windows").Clone();
        return await Task.Run(async () =>
        {
            var bindings = new Dictionary<string, object?>(hostBindings, StringComparer.Ordinal);
            return await evaluator.EvaluateAsync(Decode(payload), bindings, cancellationToken).ConfigureAwait(false);
        }, cancellationToken).ConfigureAwait(false);
    }

    private void Validate(JsonElement request)
    {
        if (request.ValueKind != JsonValueKind.Object ||
            !request.TryGetProperty("uuid", out var uuid) || uuid.ValueKind != JsonValueKind.String ||
            string.IsNullOrWhiteSpace(uuid.GetString()))
            throw new NativeDispatchException("TypeError", "Invalid native request envelope", "INVALID_REQUEST");
        if (request.TryGetProperty("response", out var response) && response.ValueKind == JsonValueKind.True)
            throw new NativeDispatchException("TypeError", "Invalid native request envelope", "INVALID_REQUEST");
        foreach (var field in new[] { "clientId", "frameId" })
            if (request.TryGetProperty(field, out var value) && value.ValueKind != JsonValueKind.String)
                throw new NativeDispatchException("TypeError", "Invalid native request envelope", "INVALID_REQUEST");
        if (!request.TryGetProperty("execute", out var execute) || execute.ValueKind != JsonValueKind.String)
            throw new NativeDispatchException("TypeError", "Invalid native request envelope", "INVALID_REQUEST");
        if (execute.GetString() != Execute)
            throw new NativeDispatchException("NotSupportedError", "Windows execution is unavailable", "UNSUPPORTED_PLATFORM");
        if (!NativeConfig.HasCapability(config, Execute))
            throw new NativeDispatchException("NotAllowedError", "Windows execution is not authorized", "CAPABILITY_DENIED");
        if (!request.TryGetProperty("windows", out _))
            throw new NativeDispatchException("TypeError", "Invalid native request envelope", "INVALID_REQUEST");
    }

    private static object? Decode(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.Object => DecodeObject(value),
        JsonValueKind.Array => DecodeArray(value),
        JsonValueKind.String => value.GetString(),
        JsonValueKind.Number => DecodeNumber(value),
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        JsonValueKind.Null => null,
        _ => throw new ArgumentException("Unsupported JSON AST value.")
    };

    private static OrderedDictionary DecodeObject(JsonElement value)
    {
        var result = new OrderedDictionary(StringComparer.Ordinal);
        foreach (var property in value.EnumerateObject())
        {
            var decoded = Decode(property.Value);
            if (result.Contains(property.Name)) result[property.Name] = decoded;
            else result.Add(property.Name, decoded);
        }
        return result;
    }

    private static List<object?> DecodeArray(JsonElement value)
    {
        var result = new List<object?>(value.GetArrayLength());
        foreach (var item in value.EnumerateArray()) result.Add(Decode(item));
        return result;
    }

    private static object DecodeNumber(JsonElement value)
    {
        if (value.TryGetInt64(out var signed)) return signed;
        if (value.TryGetUInt64(out var unsigned)) return unsigned;
        if (value.TryGetDecimal(out var decimalValue)) return decimalValue;
        var number = value.GetDouble();
        if (!double.IsFinite(number)) throw new ArgumentException("JSON AST number is outside the supported range.");
        return number;
    }
}

internal sealed class NativeDispatchException(string name, string message, string code) : Exception(message)
{
    internal string Name { get; } = name;
    internal string Code { get; } = code;
}
