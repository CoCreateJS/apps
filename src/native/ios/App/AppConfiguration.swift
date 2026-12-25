import Foundation

struct AppConfiguration {
    let webDirectory: URL
    let entry: URL
    let nativeAuthorization: NativeAuthorization

    static func load(bundle: Bundle = .main) throws -> AppConfiguration {
        guard let resources = bundle.resourceURL else {
            throw ConfigurationError.missingResources
        }
        let webDirectory = resources.appendingPathComponent("web", isDirectory: true)
            .resolvingSymlinksInPath().standardizedFileURL
        let manifestURL = webDirectory.appendingPathComponent("app.json")
        guard FileManager.default.fileExists(atPath: manifestURL.path) else {
            throw ConfigurationError.missingManifest
        }
        let data = try Data(contentsOf: manifestURL)
        guard let manifest = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let value = manifest["entry"] as? String,
              !value.isEmpty,
              let components = URLComponents(string: value),
              components.scheme == nil,
              components.host == nil,
              !value.contains("\\"),
              let relativePath = components.percentEncodedPath.removingPercentEncoding,
              !relativePath.isEmpty,
              !relativePath.hasPrefix("/"),
              !relativePath.split(separator: "/", omittingEmptySubsequences: false).contains("..") else {
            throw ConfigurationError.invalidEntry
        }

        let nativeAuthorization = try Self.nativeAuthorization(from: manifest)

        let file = URL(fileURLWithPath: webDirectory.path + "/" + relativePath)
            .resolvingSymlinksInPath().standardizedFileURL
        let prefix = webDirectory.path.hasSuffix("/") ? webDirectory.path : webDirectory.path + "/"
        guard file.path.hasPrefix(prefix) else { throw ConfigurationError.invalidEntry }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory), !isDirectory.boolValue else {
            throw ConfigurationError.missingEntry
        }
        var entry = URLComponents(url: file, resolvingAgainstBaseURL: false)!
        entry.query = components.query
        entry.fragment = components.fragment
        guard let entryURL = entry.url else { throw ConfigurationError.invalidEntry }
        return AppConfiguration(webDirectory: webDirectory, entry: entryURL, nativeAuthorization: nativeAuthorization)
    }

    static func nativeAuthorization(from manifest: [String: Any]) throws -> NativeAuthorization {
        guard let value = manifest["nativeAuthorization"] else { return try NativeAuthorization() }
        guard let entries = value as? [String] else { throw ConfigurationError.invalidNativeAuthorization }
        do {
            return try NativeAuthorization(entries: entries)
        } catch {
            throw ConfigurationError.invalidNativeAuthorization
        }
    }

    enum ConfigurationError: LocalizedError {
        case missingResources
        case missingManifest
        case invalidEntry
        case missingEntry
        case invalidNativeAuthorization

        var errorDescription: String? {
            switch self {
            case .missingResources: return "The application resource directory is unavailable."
            case .missingManifest: return "The packaged web directory is missing app.json."
            case .invalidEntry: return "app.json must contain a safe relative local entry path. Remote entries are not supported yet."
            case .missingEntry: return "The configured application entry file is missing."
            case .invalidNativeAuthorization: return "app.json contains invalid native authorization entries."
            }
        }
    }
}
