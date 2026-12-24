# Windows host

The WinUI 3 host uses WebView2 and .NET 10. The Windows machine requires the WebView2 Runtime.

```powershell
yarn apps:windows:setup
yarn apps:windows:build:debug
yarn apps:windows:build
```

The build script builds the native JavaScript bootstrap and prepares web assets from CoCreate.config.js before invoking winapp. The project consumes the prepared directory through CoCreateWebDir. Shared `apps.description`, `apps.publisher`, `apps.publisherDisplayName`, and optional `apps.icon` values are normalized into `app.json` for package preparation. Windows logos are generated from the configured raster icon or use the generated name-based fallback.

When `apps.publisher` is absent, package preparation retains the manifest's development placeholder `CN=CoCreate` and emits a warning. Production signing requires a configured publisher that matches the signing certificate subject. The Windows App Development CLI is in public preview.

See [scripts/windows](../../../scripts/windows/) and [scripts/README.md](../../../scripts/README.md).
