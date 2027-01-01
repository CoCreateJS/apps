# Windows host

The WinUI 3 host uses WebView2 and .NET 10. The Windows machine requires the WebView2 Runtime.

```powershell
yarn apps:windows:setup
yarn apps:windows:build:debug
yarn apps:windows:build
```

The build script builds the native JavaScript bootstrap and prepares web assets from CoCreate.config.js before invoking winapp. The project consumes the prepared directory through CoCreateWebDir. Shared `apps.description`, `apps.publisher`, `apps.publisherDisplayName`, and optional `apps.icon` values are normalized into `app.json` for package preparation. Windows package artwork is selected and validated from exact-size PNG files, then copied byte-for-byte into the isolated package's `Assets` directory. Raster artwork is never resized or generated; see the Windows artwork mapping in the scripts guide.

## Package identity and version

The exact shared `apps.appId` becomes the MSIX `Identity/Name`. Windows package names must be 3–50 ASCII letters, digits, periods, or dashes and must not use reserved device names or IDN labels. Preparation rejects invalid names instead of silently rewriting an identity. Keep both `apps.appId` and `apps.publisher` unchanged across updates to preserve the package family.

The shared semantic version remains unchanged in `app.json` and Android metadata. Windows maps stable `major.minor.patch` to `major.minor.patch.0`; the major must be 1–65535 and minor/patch 0–65535. Prerelease and build-metadata versions are rejected for Windows packaging because adding or discarding their text could collapse distinct versions or misstate update ordering. Choose a stable version for a Windows distribution build.

## Publisher and signing

`apps.publisher` is the full X.500 distinguished name used in MSIX `Identity/Publisher`; it must match the signing certificate subject. `apps.publisherDisplayName` is the separate user-facing publisher label and does not establish package identity. When `apps.publisher` is absent, preparation retains the template placeholder `CN=CoCreate` and warns. A consuming application must configure a publisher identity that matches its signing certificate before creating a trusted distribution package.

`npm run apps:windows:build` invokes WinApp CLI with `--no-sign`. It writes an unsigned package for Microsoft Store submission or an external signing pipeline; the Store signs packages it accepts. It is not an install-ready local development package. For local testing, a developer can explicitly generate a development certificate whose subject matches the prepared manifest and use WinApp CLI to sign the package. For example, after the normal build has prepared the staged project:

```powershell
$project = "build/<appId>/windows/x64/Release/CoCreateApps.csproj"
$manifest = Join-Path (Split-Path $project) "Package.appxmanifest"
$certificate = Join-Path $env:LOCALAPPDATA "CoCreateApps/devcert.pfx"
if (-not $env:COCREATE_WINDOWS_CERT_PASSWORD) { throw "Set COCREATE_WINDOWS_CERT_PASSWORD in the secure environment first." }
winapp cert generate --manifest $manifest --output $certificate --password $env:COCREATE_WINDOWS_CERT_PASSWORD
winapp pack $project -c Release --arch x64 --cert $certificate --cert-password $env:COCREATE_WINDOWS_CERT_PASSWORD --output "<apps.output>/windows/<appId>-<version>-x64-release.msix"
```

The development certificate must be explicitly trusted on machines that install the package; the build does not install it. For distribution outside the Store, use a trusted code-signing certificate or Azure Trusted Signing. Keep private keys and passwords outside the repository and pass secrets through the operator's secure environment. The build does not generate, install, or select a certificate automatically.

## Output and reproducibility

Generated Windows project copies and intermediate build output remain under `build/<appId>/windows/<architecture>/<configuration>`. Final packages are written under `<apps.output>/windows/` with this deterministic name. `apps.output` defaults to `./dist` and relative paths resolve from the selected `CoCreate.config.js`; `COCREATE_WINDOWS_DIST_DIR` remains an explicit platform-directory override:

```text
<appId>-<semantic-version>-<architecture>-<configuration>.msix
```

The current `Microsoft.WindowsAppSDK` reference is `1.8.*`. It floats to the newest matching package available at restore time, so different restores can select different patch releases. There is no NuGet lock file or pinned package version in this project. Pinning or locking that dependency is a separate reproducibility decision; this checkpoint does not change it.

The Windows App Development CLI is in public preview. See the [WinApp CLI packaging options](https://learn.microsoft.com/windows/apps/dev-tools/winapp-cli/usage), [package identity requirements](https://learn.microsoft.com/en-gb/windows/apps/desktop/modernize/package-identity-overview), and [signing guidance](https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/security).

See [scripts/windows](../../../scripts/windows/) and [scripts/README.md](../../../scripts/README.md).
