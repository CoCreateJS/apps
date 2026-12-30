# iOS host

`CoCreateApps.xcodeproj` contains the UIKit host, shared `CoCreateApps` scheme, and a `WKWebView`. The deployment target is iOS 16.0. Debug and Release configurations build for simulator and physical device.

## Prepared application and artwork

The iOS host consumes the shared `apps` application configuration from `CoCreate.config.js`. Run `npm run apps:prepare` to build the native JavaScript bundle and prepare the web entry, resources, and `app.json`. The prepared metadata maps `appId`, `name`, and `version` to the Xcode bundle identifier, display name, and marketing version. Xcode copies the complete prepared web directory into the app at `web/`; the host reads `web/app.json` and loads its safe relative local `entry`. Remote entry points remain unsupported until IOS02.

The build creates the universal `Assets.xcassets/AppIcon.appiconset` metadata and copies an exact 1024 × 1024 PNG into it byte-for-byte. It selects a compatible `any`-purpose manifest icon first, then a legacy prepared `app.json` `icon` when its actual PNG dimensions match, then `assets/images/icons/1024x1024.png`. Missing or incompatible artwork fails packaging; no image is resized and no fallback is generated. Existing PNG metadata inspection verifies the signature and IHDR dimensions, but not pixel opacity, alpha-channel behavior, full image integrity, or App Store eligibility. Xcode asset compilation and App Store validation remain responsible for those checks.

## Build commands

Local builds require macOS with full Xcode selected and first-launch setup complete, Swift, and both the iPhoneOS and iPhoneSimulator SDKs. `npm run apps:ios:doctor` reports host, Xcode/tool availability, SDKs, simulator runtimes, project/scheme, prepared assets, artwork tooling, signing configuration, and remote configuration. It does not contact a remote host. `npm run apps:ios:setup` checks Xcode locally or over the configured SSH connection; it does not install tooling.

## Native validation fixtures

On a Mac with Xcode command-line tools, run `npm run apps:ios:validate` to compile and execute the Objective-C Foundation invocation fixture, portable Swift evaluator and authorization fixtures, NativeRequests lifecycle fixture, and the Swift evaluator linked to the production Objective-C adapter. From another host, the same command can use `COCREATE_IOS_SSH_HOST` and `COCREATE_IOS_REMOTE_DIR` to invoke validation on a Mac. The remote checkout must be clean and match the local commit; the runner will not update or modify it. Optional modes are `strict5`, `swift6`, and `optimized5`; `swift5` is the default. The runner uses an isolated temporary directory, removes it after success or failure, and preserves compiler, fixture, and exit-status diagnostics. It needs no prepared web assets. These macOS Foundation tests do not build or launch the UIKit/WKWebView app; use the simulator build command below and launch the resulting app with `simctl` for that validation.

The manually triggered **iOS Native Validation** GitHub Actions workflow runs the same fixtures on `macos-15` with its preinstalled Xcode 16.4. Its mode selector accepts each validation mode or `all`, and uploads logs even when validation fails. It is Foundation runtime validation, not simulator or device validation. GitHub only exposes manual dispatch after the workflow file exists on the repository default branch; see [workflow instructions](../../../scripts/README.md#ios-native-validation) for branch selection and usage details.

Commands:

- Simulator Debug: `npm run apps:ios:build:simulator`
- Simulator Release: `npm run apps:build -- ios simulator Release`
- Physical device Debug: `npm run apps:build -- ios device Debug`
- Physical device Release: `npm run apps:build -- ios device Release`
- Release archive: `COCREATE_IOS_BUILD_NUMBER=42 npm run apps:ios:build`
- IPA export: `COCREATE_IOS_BUILD_NUMBER=42 COCREATE_IOS_EXPORT_OPTIONS=/path/ExportOptions.plist npm run apps:ios:export`

Simulator and device builds default the build number to `1`. Archives and exports require the same explicit positive integer in `COCREATE_IOS_BUILD_NUMBER`; export then resolves the matching archive. The iOS project template is staged into the application-owned workspace before local builds. The default archive is below that workspace, and the default IPA output is `<apps.output>/ios/<appId>/<version>/build-<number>/`. Export staging requires one fresh IPA and reports its actual filename and output path.

`COCREATE_IOS_PROJECT` selects a project or workspace, and `COCREATE_IOS_SCHEME` selects the scheme. `COCREATE_IOS_BUILD_DIR` overrides the application-owned iOS workspace (default `build/<appId>/ios`); `apps.output` selects the shared local distribution root (default `./dist`, relative to `CoCreate.config.js`), and `COCREATE_IOS_DIST_DIR` overrides the iOS platform directory. Relative platform overrides are resolved from the application root. `COCREATE_IOS_ARCHIVE_PATH` and `COCREATE_IOS_EXPORT_PATH` continue to override individual outputs. Generated project snapshots, metadata, artwork catalogs, DerivedData, archives, and export intermediates are isolated under `build/<appId>/ios/<version>/build-<number>/<configuration>/<destination>/`. For SSH builds, a minimal toolchain copy is assembled in a unique local temporary directory and transferred with the prepared app assets to the remote application's `.cocreate/ios-operations/<runId>/`; persistent remote build and distribution files stay below `applications/<appId>/`. Atomic locks reject simultaneous work using the same build identity or explicit output.

## Signing and remote builds

Simulator builds disable signing and need no signing configuration. Device builds and archives default to Xcode automatic signing. Optional inputs are:

- `COCREATE_IOS_DEVELOPMENT_TEAM`
- `COCREATE_IOS_CODE_SIGN_STYLE` (`Automatic` or `Manual`)
- `COCREATE_IOS_CODE_SIGN_IDENTITY`
- `COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER`

Manual signing requires a profile specifier. These settings are validated by the shared iOS metadata helper. A configured team or profile does not prove that Xcode has usable certificates, provisioning, or Apple account access. The build does not transfer certificates, private keys, keychains, or Apple credentials.

On Linux, configure `COCREATE_IOS_SSH_HOST` and `COCREATE_IOS_REMOTE_DIR` for a Mac with Xcode and rsync. `COCREATE_IOS_REMOTE_DIR` is a writable workspace base, not an Apps checkout; the runner creates an isolated `applications/<appId>/` workspace below it. If the value currently points to an Apps checkout, that checkout is left untouched and used only as the workspace base; remote build outputs now live below its `applications/` directory. A build transfers the installed Apps package's iOS template and required scripts together with the prepared web assets. An export with no `COCREATE_APPS_ASSETS` override transfers only minimal application metadata needed to resolve its existing archive. No operation transfers Git metadata, consumer source, dependencies, unrelated platform templates, or signing credentials. The remote build runs from that staged toolchain without Git metadata or an Apps checkout. Existing content outside the operation directory is preserved, and operation staging is removed after success or failure. Remote readiness is not verified by ordinary doctor execution. For export, `COCREATE_IOS_EXPORT_OPTIONS` names a plist on the local machine; the remote build transfers it into the isolated operation directory and removes it after completion. Or set `COCREATE_IOS_REMOTE_EXPORT_OPTIONS` to an absolute plist path already on the Mac. Set exactly one. SSH failures and transfer failures fail the local operation.

Remote builds collect only the requested simulator app bundle, device app bundle, archive, or exported IPA into the consuming application's build or configured `<apps.output>/ios/` directory. App bundle and archive directory structures are preserved; unrelated builds, DerivedData, generated artwork, metadata, and distribution files are not copied. The remote archive remains available for a later export. Remote workspace and distribution isolation remain under the configured remote workspace base; locally collected outputs use `apps.output` unless `COCREATE_IOS_DIST_DIR` overrides it. Existing individual archive/export output overrides retain their established behavior.

The Xcode build phase validates that prepared assets include `app.json` and contain no symbolic links. The host confines local entry access to `web/` and uses the WKWebView message-handler transport. WKWebView file-origin, module, fetch, storage, and service-worker behavior still requires simulator validation.
