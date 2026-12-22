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
}
