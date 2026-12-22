# Windows host

The WinUI 3 host uses WebView2 and .NET 10. The Windows machine requires the WebView2 Runtime.

```powershell
yarn apps:windows:setup
yarn apps:windows:build:debug
yarn apps:windows:build
```

The build script builds the native JavaScript bootstrap and prepares web assets from CoCreate.config.js before invoking winapp. The project consumes the prepared directory through CoCreateWebDir.

The package manifest currently uses provisional identity and logo paths. Package identity mapping, logo assets and signing must be completed before packaging validation. The Windows App Development CLI is in public preview.

See [scripts/windows](../../../scripts/windows/) and [scripts/README.md](../../../scripts/README.md).
