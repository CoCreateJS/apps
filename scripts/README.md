# Build scripts

Run package commands with `npm run <command>` or `yarn <command>` from the repository root.

| Command | Purpose |
| --- | --- |
| `apps:setup` | Set up enabled native platforms. |
| `apps:doctor` | Diagnose enabled native platforms. |
| `apps:build` | Build enabled native platforms. |
| `apps:prepare` | Build the native JS bundle and stage the configured app assets. |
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

Apps commands select configuration in this order: an explicit `--config <path>` option, `COCREATE_APPS_CONFIG`, `CoCreate.config.js` in npm's original invocation directory (or the current directory for direct Node execution), then the Apps demo configuration. Explicit paths are resolved before scripts change to the Apps tooling directory; a selected missing file fails instead of falling back. From an external app directory, `npm --prefix /path/to/CoCreateJS/modules/apps run apps:prepare` discovers that directory's config; use `npm --prefix /path/to/CoCreateJS/modules/apps run apps:prepare -- --config /path/to/application/CoCreate.config.js` to select one explicitly. The dispatcher accepts the same option, such as `npm run apps:build -- android --config /path/to/application/CoCreate.config.js`. Direct platform scripts accept `COCREATE_APPS_CONFIG=/path/to/application/CoCreate.config.js`, for example `COCREATE_APPS_CONFIG=/path/to/application/CoCreate.config.js npm run apps:android:build:debug`. The Apps demo remains the default when no invocation-directory config or explicit selection is present.

For local preparation, explicit `apps.name` and `apps.description` override the linked web manifest's `name` and `description`; description otherwise falls back to the resolved name. Explicit `apps.version` overrides the version in the application-owned `package.json`, which is read beside the selected `CoCreate.config.js` only when no version is configured. Invalid explicit values fail validation instead of being replaced. Remote entries do not fetch a web manifest and still require an explicit name; they may use the adjacent package version. Keep `apps.appId`, `apps.webDir`, and `apps.entry` explicit. Capabilities and native authorization default to empty arrays.

### Native artwork discovery

Native packaging consumers choose and validate only the artwork required by their target. Use `selectManifestResources()` to select an exact-size, purpose-compatible declaration from the prepared manifest's standard `icons` or `screenshots` collection. When no suitable declaration exists, a consumer may construct a declaration for the canonical path below and pass it to `resolveManifestResource()`. Neither helper scans directories. A canonical declaration can also be resolved when `app.json` has no `webManifest` property.

```js
const candidates = selectManifestResources(manifest?.icons, {
	sizes: '512x512', purpose: 'any', type: 'image/png', icon: true
});
const canonical = {
	src: '/assets/images/icons/512x512.png', sizes: '512x512', type: 'image/png'
};
let artwork;
for (const declaration of candidates) {
	artwork = await resolveManifestResource(webRoot, webManifestPath ?? 'app.json', declaration, {
		type: 'image/png', dimensions: { width: 512, height: 512 }
	});
	if (artwork) break;
}
if (!artwork) artwork = await resolveManifestResource(webRoot, 'app.json', canonical, {
	required: true, type: 'image/png', dimensions: { width: 512, height: 512 }
});
```

Use the same resolver for required native-only roles by constructing a root-relative declaration, for example `/assets/images/icons/432x432-foreground.png` or `/assets/images/store/1024x500-google-play-feature.png`, with the role's exact dimensions. Missing optional declarations resolve to `undefined`; missing required files produce an error. Unsafe paths and symlinks remain errors. Resolve one role at a time so unrelated missing artwork does not block another package target.

Canonical standard icon names use `assets/images/icons/{width}x{height}.png` (including 44, 50, 63, 75, 100, 150, 192, 200, 512, and 1024 pixel variants). The existing maskable icon remains `assets/images/icons/512x512-maskable.png`. The specialized Android foreground is `assets/images/icons/432x432-foreground.png`, and the Google Play feature graphic is `assets/images/store/1024x500-google-play-feature.png`. Screenshot conventions retain `screenshot-mobile-1.png`, `screenshot-mobile-2.png`, `screenshot-desktop-1.png`, `screenshot-iphone-1179x2556.png`, and `screenshot-ipad-2064x2752.png` under `assets/images/screenshots/`. Consumers address these paths directly; they do not scan the directory. No platform directory hierarchy or additional artwork configuration is required.

`selectWebArtwork()` remains the preparation-time compatibility path for `app.json.icon` and `app.json.maskableIcon`; it selects the largest valid standard web icon. Native consumers with exact requirements should use the declaration selector and resolver directly rather than treating those compatibility fields as an inventory. PNG checks inspect the signature and IHDR dimensions, not complete decoding, transparency, or full-file integrity. No artwork is generated or transformed by these discovery helpers.

Android debug and release packaging resolves the required `432x432-foreground.png` from the prepared web root and stages its bytes in a unique temporary generated resource directory. The generated `mipmap-anydpi-v26/ic_launcher.xml` references that `drawable-xxxhdpi` foreground and a generated color resource. The color comes from the prepared web manifest's `background_color`; only opaque `#RGB` and `#RRGGBB` values are accepted. A missing manifest, missing color, or any other color syntax fails Android packaging rather than selecting an implicit default. The staging directory is passed to Gradle with `-PappsArtwork` and removed when that build process exits. General `apps:prepare` does not require Android launcher artwork.

Windows package preparation uses `scripts/windows/prepare-artwork.mjs` to select an exact-size, `any`-purpose PNG from the prepared web manifest, then tries a dimension-compatible legacy `app.json.icon`, then the canonical file under `assets/images/icons/`. It validates through `resolveManifestResource()` and copies bytes unchanged into the isolated package's `Assets` directory. The required base mapping is `44x44.png` → `Square44x44Logo.png`, `150x150.png` → `Square150x150Logo.png`, and `50x50.png` → `StoreLogo.png`. Optional StoreLogo resources map `63x63.png`, `75x75.png`, `100x100.png`, and `200x200.png` to the conventional `.scale-125`, `.scale-150`, `.scale-200`, and `.scale-400` filenames. Missing base artwork fails packaging; missing optional scales are omitted. Store submission completeness is a separate distribution validation responsibility. Each package staging directory is recreated by the Windows build before these resources are copied, so artwork from another app or earlier build is not retained.

### Store listing artwork

The Android, Windows, and iOS build paths prepare APK/AAB, MSIX, and app/archive/IPA artifacts. They do not submit store listings or upload promotional artwork. Store listing assets are independent inputs, not package prerequisites.

| Store | Required listing artwork for the current targets | Optional or device-dependent artwork |
| --- | --- | --- |
| Google Play | A 512×512 32-bit PNG app icon with alpha (maximum 1 MB); a 1024×500 JPEG or 24-bit PNG feature graphic without alpha; and at least two screenshots across device types. For phone listings, upload 2–8 phone screenshots (PNG/JPEG, each side 320–3840 px, maximum 8 MB). | The planned input paths include two phone screenshots but no tablet screenshot, so they do not establish the documented cross-device-type minimum if the listing targets both phone and tablet. Confirm supported categories in Play Console. Foldable, TV, Wear OS, Automotive, and XR targets have additional category-specific requirements. Four 1080px screenshots are required for eligibility in some large recommendation surfaces, not for the basic listing. |
| Microsoft Store | At least one screenshot for a supported device family. For desktop, use PNG at least 1366×768; each screenshot is limited to 50 MB. | Four or more per supported device family are recommended. Microsoft's current guidance conflicts on Store logos: the MSIX listing workflow calls them optional for ordinary apps and says package imagery can be used, while the image guidance FAQ calls a Store logo mandatory. The 300×300 app tile image is strongly recommended and falls back to the package image. Confirm the applicable Partner Center requirement before submission. Xbox artwork has additional requirements. |
| Apple App Store | At least one iPhone screenshot for the required Dynamic Island medium display (1179×2556) and, because the current Xcode target supports iPad, at least one 13-inch iPad screenshot (2064×2752). PNG/JPEG screenshots cannot contain alpha channels or transparency. | Up to 10 screenshots per device size; extra device sizes and localizations are optional when the highest required resolution can represent the UI. |

The canonical input paths are `assets/images/icons/512x512.png`, `assets/images/store/1024x500-google-play-feature.png`, and `assets/images/screenshots/screenshot-mobile-1.png`, `screenshot-mobile-2.png`, `screenshot-desktop-1.png`, `screenshot-iphone-1179x2556.png`, and `screenshot-ipad-2064x2752.png`; listing-specific files are not guaranteed to exist in every application. The PWA manifest need not declare every listing-only asset. Select a compatible declared icon or screenshot with `selectManifestResources()` and resolve only that selected declaration with `resolveManifestResource()`. For specialized assets absent from the web manifest, pass a canonical root-relative declaration directly to `resolveManifestResource()`; when there is no web manifest, resolve relative to `app.json`. Do not scan filenames, fetch remote listing assets, or resolve unrelated declarations.

Official requirements: [Google Play preview asset specifications](https://support.google.com/googleplay/android-developer/answer/9866151), [Microsoft Store MSIX listing workflow](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/add-and-edit-store-listing-info) and [screenshots and images guidance](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images), and [App Store Connect screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications).

The shared resolver currently verifies local-path confinement, symlink rejection, PNG signature, IHDR dimensions, declaration compatibility, and exact consumer dimensions. It does not validate complete image decoding, alpha/pixel opacity, color profile, file-size limits, screenshot content or safe zones, device-category completeness, or store certification. Apple and Google also accept some JPEG listing resources, but this shared image resolver validates PNG only. A consumer must not infer listing eligibility from a successful resolution. Store submission remains a separate manual or future distribution integration.

Android, iOS, and Windows host projects and platform build paths are present under `src/native/<platform>`. A configured build can still be blocked by a missing local toolchain, required assets, signing inputs, or platform-specific validation. Setup and doctor commands do not certify runtime compatibility or store readiness.

Android command-line tools are checksum-pinned in `android/setup-linux.sh`. Setup does not silently accept SDK licenses. Host project SDK/plugin versions will be pinned with the projects. Use `JAVA_HOME`/`ANDROID_SDK_ROOT` to select installed tools; invalid JAVA_HOME is reported explicitly.

iOS uses the shared app object in `CoCreate.config.js`. `npm run apps:prepare` builds the native JavaScript bundle and writes `build/<appId>/web/app.json` with the shared identity, version, capabilities, and authorization, then stages the web entry and resources. Xcode packages that prepared web directory into the app at `web/` and consumes a validated 1024×1024 AppIcon from the prepared artwork inventory.

iOS packaging creates the existing universal 1024×1024 `AppIcon.appiconset` and copies an exact-size PNG into it unchanged. It selects an exact `any`-purpose manifest icon, a dimension-compatible legacy `app.json.icon`, or the canonical `assets/images/icons/1024x1024.png` resource in that order. The manifest is optional when canonical artwork exists. Missing required art, unsafe paths, symlinks, non-PNG data, and incorrect dimensions fail preparation. PNG header inspection cannot establish pixel opacity, alpha behavior, complete image integrity, or App Store eligibility; Xcode and App Store validation remain necessary. iOS package preparation does not require Android or Windows artwork or store screenshots.

iOS project selection excludes internal project workspaces and rejects multiple candidates. `COCREATE_IOS_PROJECT` selects a local project or workspace, and `COCREATE_IOS_SCHEME` selects the Xcode scheme. `npm run apps:ios:build` retains the Release archive default. Use `npm run apps:ios:build:simulator` for simulator Debug; the platform dispatcher accepts `npm run apps:build -- ios simulator|device [Debug|Release]` for simulator and physical-device Debug or Release builds. Archives and exports require an explicit positive `COCREATE_IOS_BUILD_NUMBER`; simulator and device builds default it to `1`.

Simulator builds disable code signing. Device builds and archives default to Xcode automatic signing and accept external `COCREATE_IOS_DEVELOPMENT_TEAM`, `COCREATE_IOS_CODE_SIGN_STYLE`, `COCREATE_IOS_CODE_SIGN_IDENTITY`, and `COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER` values. Manual signing requires a profile specifier. These variables do not carry certificates, private keys, keychains, or Apple credentials; those remain on the Mac. Doctor validates the configuration shape but does not claim that Xcode account, certificates, or provisioning are ready.

Build resources are isolated below `build/ios/apps/<appId>/<version>/build-<number>/<configuration>/<destination>/`; remote prepared inputs and per-operation ExportOptions files use unique directories under `build/ios-input/`. Atomic locks reject concurrent builds using the same identity/build/configuration/destination or explicit output. Archives default to that build root's `archive/` directory. IPA output defaults to `dist/ios/<appId>/<version>/build-<number>/`. Remote builds require matching committed clean checkouts, SSH, and rsync. They collect only the requested simulator `.app`, device `.app`, archive, or IPA; they do not copy all of `build/ios/` or unrelated distribution files.

Use `COCREATE_IOS_EXPORT_OPTIONS=/local/path/ExportOptions.plist` for a local export or to transfer that plist to a remote Mac for one export. For a plist already on the remote Mac, set `COCREATE_IOS_REMOTE_EXPORT_OPTIONS` to its absolute remote path instead. Do not set both. Exports reuse the archive matching the app identity, version, and build number; they do not regenerate prepared assets. `COCREATE_IOS_ARCHIVE_PATH` and `COCREATE_IOS_EXPORT_PATH` override output locations. Local iOS builds require macOS, full Xcode with first-launch setup complete, selected developer tools, Swift, and the iPhoneOS and iPhoneSimulator SDKs. A Linux host can use the configured remote Mac through `COCREATE_IOS_SSH_HOST` and `COCREATE_IOS_REMOTE_DIR`; doctor reports this configuration without connecting to it. `apps:ios:setup` checks Xcode locally on macOS or over SSH and does not install system tooling.

The Windows project contains its source and platform SDK references. Tool installation is separate from app initialization. The CLI is in preview and its version is checked. Final signing and Store packaging still require validation on Windows with the intended distribution credentials.

### iOS Native Validation

Run `npm run apps:ios:validate` on macOS to compile and execute the Objective-C adapter, Swift evaluator, authorization, NativeRequests, and adapter-linked evaluator fixtures. On a non-Mac host, set both `COCREATE_IOS_SSH_HOST` and `COCREATE_IOS_REMOTE_DIR` to run the same command on a Mac. Remote validation requires the remote checkout to be clean and at the exact local commit; it does not pull, modify, or synchronize source. Select `swift5` (default), `strict5`, `swift6`, or `optimized5` with `npm run apps:ios:validate -- <mode>`. Validation uses Xcode command-line tools and `xcrun`, and does not require prepared web assets. Fixture binaries and adapter objects use a unique temporary directory and are removed on success or failure. Compiler and fixture output and exit status are preserved. These macOS Foundation tests do not replace an iOS simulator or device build and runtime check. Swift 6 mode requires an installed Swift 6 compiler and fails explicitly when unavailable.

The **iOS Native Validation** workflow can also be started from GitHub Actions. Choose a branch and one mode (`swift5`, `strict5`, `swift6`, `optimized5`) or `all`; each selected mode records its output and status independently. Download the run's `ios-native-validation-diagnostics-<run>-<attempt>` artifact for toolchain and fixture logs. It uses the preinstalled Xcode 16.4 on `macos-15` and does not build or launch the iOS app. GitHub requires a manually dispatched workflow file to exist on the default branch before its Run workflow button is available; this workflow is first added on `dev`, while this repository's default branch is `main`. After the file reaches `main`, choose `dev` in the run dialog to validate that branch. The repository is public, and GitHub currently lists standard hosted runners for public repositories as free and unlimited; verify current [Actions billing and artifact storage terms](https://docs.github.com/en/billing/concepts/product-billing/github-actions) before use.

[App configuration (`apps` property)](../CoCreate.config.js), [review status](../docs/review.md), [roadmap](../docs/roadmap.md).
