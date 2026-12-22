using System.Text.Json;

namespace CoCreate.Apps;

internal sealed class NativeConfig
{
    public const string LocalOrigin = "https://appassets.cocreate.local";
    public string Name { get; init; } = "";
    public string Entry { get; init; } = "";
    public int ProtocolVersion { get; init; }
    public string[] Capabilities { get; init; } = [];
    public string[] NativeAuthorization { get; init; } = [];
    public string[] AllowedOrigins { get; init; } = [];

    public static NativeConfig Load(string directory)
    {
        var config = JsonSerializer.Deserialize<NativeConfig>(
            File.ReadAllText(Path.Combine(directory, "app.json")),
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
        if (config is null || config.ProtocolVersion != 1 ||
            string.IsNullOrWhiteSpace(config.Name) || string.IsNullOrWhiteSpace(config.Entry))
            throw new InvalidDataException("Invalid app configuration.");
        return config;
    }

    public Uri EntryUri()
    {
        if (Uri.TryCreate(Entry, UriKind.Absolute, out var remote))
        {
            if (remote.Scheme != "https" || remote.UserInfo.Length != 0 ||
                !AllowedOrigins.Contains(remote.GetLeftPart(UriPartial.Authority), StringComparer.Ordinal))
                throw new InvalidDataException("Remote entry origin is not allowed.");
            return remote;
        }
        var uri = new Uri(new Uri(LocalOrigin + "/"), Entry);
        if (uri.GetLeftPart(UriPartial.Authority) != LocalOrigin)
            throw new InvalidDataException("Invalid local entry.");
        return uri;
    }
}
