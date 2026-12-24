using System.Text.Json;

namespace CoCreate.Apps;

internal static class NativeConfig
{
    public static JsonElement Load(string path)
    {
        using var document = JsonDocument.Parse(File.ReadAllText(path));
        if (document.RootElement.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Configuration must be an object.");
        return document.RootElement.Clone();
    }

    public static HashSet<string> ReadNativeAuthorization(JsonElement config)
    {
        if (!config.TryGetProperty("nativeAuthorization", out var entries)) return new(StringComparer.Ordinal);
        if (entries.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("nativeAuthorization must be an array of exact names.");

        var result = new HashSet<string>(StringComparer.Ordinal);
        foreach (var entry in entries.EnumerateArray())
        {
            if (entry.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(entry.GetString()) ||
                entry.GetString()!.Contains('*'))
                throw new InvalidDataException("nativeAuthorization entries must be nonempty exact names.");
            result.Add(entry.GetString()!);
        }
        return result;
    }

    public static bool HasCapability(JsonElement config, string capability) =>
        config.TryGetProperty("capabilities", out var capabilities) &&
        capabilities.ValueKind == JsonValueKind.Array && capabilities.EnumerateArray().Any(value =>
            value.ValueKind == JsonValueKind.String && value.GetString() == capability);
}
