# Build scripts

Run package commands with `npm run <command>` or `yarn <command>` from the repository root.

| Command | Purpose |
| --- | --- |
| `apps:setup` | Set up enabled native platforms. |
| `apps:doctor` | Diagnose enabled native platforms. |
| `apps:build` | Build enabled native platforms. |
| `cocreate-apps` | Invoke `prepare`, `build`, or `doctor` from an application directory. |
| `build:native` | Compile the Apps native bridge; npm runs it through `prepack` before packaging. |
| `apps:prepare` | Stage the configured app assets using the compiled native bridge. |
| `apps:prepare:assets` | Stage app assets with an existing native bundle. |
| `apps:android:doctor` | Report local tools, configuration, and project status without installing. |
| `apps:android:setup` | Install JDK/SDK tools on Debian/Ubuntu x86_64 and present SDK licenses. |
| `apps:android:build:debug` / `apps:android:build` | Build the Android host as a debug APK or release AAB. |
| `apps:ios:doctor` | Report local macOS/Xcode prerequisites, project/assets, signing configuration, and remote configuration without contacting a remote host. |
| `apps:ios:setup` | Check full Xcode locally on macOS or over SSH. |
| `apps:ios:build:simulator` / `apps:ios:build` | Build the simulator target or archive locally/on a Mac. |
| `apps:ios:validate` | Compile and run the native iOS validation fixtures on macOS with Xcode. |
| `apps:ios:export` | Export an archive with a build-host ExportOptions.plist. |
| `apps:windows:doctor` | Report local Windows tools and project status. |
| `apps:windows:setup` | Provision .NET 10 and validate winapp CLI without modifying app sources. |
| `apps:windows:build:debug` | Build and launch the Windows app in Debug. |
| `apps:windows:build` | Package the Windows app as an unsigned MSIX. |

Application settings are resolved through `@cocreate/config` using the `apps` property in `CoCreate.config.js`, global configuration and environment values. Preparation and platform dispatch request required settings through Config's prompting interface. Configure `apps.platforms` with per-platform `enabled` flags. Pass an explicit target (for example, `npm run apps:setup -- android`) to override platform selection.

In a consuming application, add `"apps": "cocreate-apps"` to its npm scripts, then run `npm run apps -- prepare`, `npm run apps -- build android`, or `npm run apps -- doctor`. The executable forwards preparation options and platform selection to the existing Apps scripts.

Apps commands select configuration in this order: an explicit `--config <path>` option, `COCREATE_APPS_CONFIG`, `CoCreate.config.js` in npm's original invocation directory (or the current directory for direct Node execution), then the Apps demo configuration. Explicit paths are resolved before scripts change to the Apps tooling directory; a selected missing file fails instead of falling back. From an external app directory, `npm --prefix /path/to/CoCreateJS/modules/apps run apps:prepare` discovers that directory's config; use `npm --prefix /path/to/CoCreateJS/modules/apps run apps:prepare -- --config /path/to/application/CoCreate.config.js` to select one explicitly. The dispatcher accepts the same option, such as `npm run apps:build -- android --config /path/to/application/CoCreate.config.js`. Direct platform scripts accept `COCREATE_APPS_CONFIG=/path/to/application/CoCreate.config.js`, for example `COCREATE_APPS_CONFIG=/path/to/application/CoCreate.config.js npm run apps:android:build:debug`. The Apps demo remains the default when no invocation-directory config or explicit selection is present.

For local preparation, explicit `apps.name` and `apps.description` override the linked web manifest's `name` and `description`; description otherwise falls back to the resolved name. Explicit `apps.version` overrides the version in the application-owned `package.json`, which is read beside the selected `CoCreate.config.js` only when no version is configured. Invalid explicit values fail validation instead of being replaced. Remote entries do not fetch a web manifest and still require an explicit name; they may use the adjacent package version. Keep `apps.appId`, `apps.webDir`, and `apps.entry` explicit. Capabilities and native authorization default to empty arrays.

### Artwork requirements

See [asset-generation.md](../asset-generation.md) for the authoritative cross-platform artwork inventory, package and store requirements, Windows historical variants, and platform-specific composition guidance. Consumers select only the resources they need through `selectManifestResources()` and `resolveManifestResource()`; the shared preparation path does not require unrelated or missing artwork.

The current behavior remains platform-specific: Android stages its exact 432×432 adaptive foreground and manifest background color; Windows selects exact-size 44×44, 150×150, and 50×50 package images, plus available StoreLogo scales; iOS stages one exact-size 1024×1024 AppIcon. These paths copy image bytes without transformation. Header checks do not establish full image integrity or store eligibility. Store-listing assets remain separate from package prerequisites.

Android, iOS, and Windows host projects and platform build paths are present under `src/native/<platform>`. A configured build can still be blocked by a missing local toolchain, required assets, signing inputs, or platform-specific validation. Setup and doctor commands do not certify runtime compatibility or store readiness.

Android command-line tools are checksum-pinned in `android/setup-linux.sh`. Setup does not silently accept SDK licenses. Host project SDK/plugin versions will be pinned with the projects. Use `JAVA_HOME`/`ANDROID_SDK_ROOT` to select installed tools; invalid JAVA_HOME is reported explicitly.

iOS uses the shared app object in `CoCreate.config.js`. `npm run apps:prepare` requires the native JavaScript bundle to have been compiled with `npm run build:native`; it writes `build/<appId>/web/app.json` with the shared identity, version, capabilities, and authorization, then stages the web entry and resources. Xcode packages that prepared web directory into the app at `web/` and consumes a validated 1024×1024 AppIcon from the prepared artwork inventory.

iOS packaging creates the existing universal 1024×1024 `AppIcon.appiconset` and copies an exact-size PNG into it unchanged. It selects an exact `any`-purpose manifest icon, a dimension-compatible legacy `app.json.icon`, or the canonical `assets/images/icons/1024x1024.png` resource in that order. The manifest is optional when canonical artwork exists. Missing required art, unsafe paths, symlinks, non-PNG data, and incorrect dimensions fail preparation. PNG header inspection cannot establish pixel opacity, alpha behavior, complete image integrity, or App Store eligibility; Xcode and App Store validation remain necessary. iOS package preparation does not require Android or Windows artwork or store screenshots.

iOS project selection excludes internal project workspaces and rejects multiple candidates. `COCREATE_IOS_PROJECT` selects a local project or workspace, and `COCREATE_IOS_SCHEME` selects the Xcode scheme. `npm run apps:ios:build` retains the Release archive default. Use `npm run apps:ios:build:simulator` for simulator Debug; the platform dispatcher accepts `npm run apps:build -- ios simulator|device [Debug|Release]` for simulator and physical-device Debug or Release builds. Archives and exports require an explicit positive `COCREATE_IOS_BUILD_NUMBER`; simulator and device builds default it to `1`.

Simulator builds disable code signing. Device builds and archives default to Xcode automatic signing and accept external `COCREATE_IOS_DEVELOPMENT_TEAM`, `COCREATE_IOS_CODE_SIGN_STYLE`, `COCREATE_IOS_CODE_SIGN_IDENTITY`, and `COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER` values. Manual signing requires a profile specifier. These variables do not carry certificates, private keys, keychains, or Apple credentials; those remain on the Mac. Doctor validates the configuration shape but does not claim that Xcode account, certificates, or provisioning are ready.

Build resources are isolated below `build/<appId>/ios/<version>/build-<number>/<configuration>/<destination>/`; remote inputs and per-operation ExportOptions files use unique directories under the remote application's `.cocreate/ios-operations/`. Atomic locks reject concurrent builds using the same identity/build/configuration/destination or explicit output. Archives default to that build root's `archive/` directory. IPA output defaults to `dist/ios/<appId>/<version>/build-<number>/`. Remote builds need SSH and rsync, but no Git checkout or metadata. They collect only the requested simulator `.app`, device `.app`, archive, or IPA; they do not copy all of `build/ios/` or unrelated distribution files.

Use `COCREATE_IOS_EXPORT_OPTIONS=/local/path/ExportOptions.plist` for a local export or to transfer that plist to a remote Mac for one export. For a plist already on the remote Mac, set `COCREATE_IOS_REMOTE_EXPORT_OPTIONS` to its absolute remote path instead. Do not set both. Exports reuse the archive matching the app identity, version, and build number; without a `COCREATE_APPS_ASSETS` override, an SSH export stages only minimal application metadata and does not prepare the web assets. `COCREATE_IOS_ARCHIVE_PATH` and `COCREATE_IOS_EXPORT_PATH` override output locations. Local iOS builds require macOS, full Xcode with first-launch setup complete, selected developer tools, Swift, and the iPhoneOS and iPhoneSimulator SDKs. A Linux host can use the configured remote Mac through `COCREATE_IOS_SSH_HOST` and `COCREATE_IOS_REMOTE_DIR`; this directory is a writable workspace base, not a required Apps Git checkout. If the value points at an existing Apps checkout, it is left untouched and the new per-app workspaces are created below it. Remote builds transfer only the installed Apps package's iOS template and required scripts, plus prepared web assets. Remote operation staging is isolated and cleaned after success or failure; application-owned remote build and distribution outputs remain for later export or collection. Doctor reports remote configuration without connecting. `apps:ios:setup` checks Xcode locally on macOS or over SSH and does not install system tooling.

The Windows project contains its source and platform SDK references. Tool installation is separate from app initialization. The CLI is in preview and its version is checked. Final signing and Store packaging still require validation on Windows with the intended distribution credentials.

### iOS Native Validation

Run `npm run apps:ios:validate` on macOS to compile and execute the Objective-C adapter, Swift evaluator, authorization, NativeRequests, and adapter-linked evaluator fixtures. On a non-Mac host, set both `COCREATE_IOS_SSH_HOST` and `COCREATE_IOS_REMOTE_DIR` to run the same command on a Mac. Remote validation requires the remote checkout to be clean and at the exact local commit; it does not pull, modify, or synchronize source. Select `swift5` (default), `strict5`, `swift6`, or `optimized5` with `npm run apps:ios:validate -- <mode>`. Validation uses Xcode command-line tools and `xcrun`, and does not require prepared web assets. Fixture binaries and adapter objects use a unique temporary directory and are removed on success or failure. Compiler and fixture output and exit status are preserved. These macOS Foundation tests do not replace an iOS simulator or device build and runtime check. Swift 6 mode requires an installed Swift 6 compiler and fails explicitly when unavailable.

The **iOS Native Validation** workflow can also be started from GitHub Actions. Choose a branch and one mode (`swift5`, `strict5`, `swift6`, `optimized5`) or `all`; each selected mode records its output and status independently. Download the run's `ios-native-validation-diagnostics-<run>-<attempt>` artifact for toolchain and fixture logs. It uses the preinstalled Xcode 16.4 on `macos-15` and does not build or launch the iOS app. GitHub requires a manually dispatched workflow file to exist on the default branch before its Run workflow button is available; this workflow is first added on `dev`, while this repository's default branch is `main`. After the file reaches `main`, choose `dev` in the run dialog to validate that branch. The repository is public, and GitHub currently lists standard hosted runners for public repositories as free and unlimited; verify current [Actions billing and artifact storage terms](https://docs.github.com/en/billing/concepts/product-billing/github-actions) before use.

[App configuration (`apps` property)](../CoCreate.config.js), [review status](../docs/review.md), [roadmap](../docs/roadmap.md).
