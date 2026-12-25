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
| `apps:android:build:debug` / `apps:android:build` | Invoke the future Gradle host for APK/AAB builds. |
| `apps:ios:doctor` | Report local Xcode and project status. |
| `apps:ios:setup` | Check full Xcode locally on macOS or over SSH. |
| `apps:ios:build:simulator` / `apps:ios:build` | Build the simulator target or archive locally/on a Mac. |
| `apps:ios:export` | Export an archive with a build-host ExportOptions.plist. |
| `apps:windows:doctor` | Report local Windows tools and project status. |
| `apps:windows:setup` | Provision .NET 10 and validate winapp CLI without modifying app sources. |
| `apps:windows:build:debug` | Build and launch the future Windows app in Debug. |
| `apps:windows:build` | Package the future app as unsigned MSIX. |

Application settings are resolved through `@cocreate/config` using the `apps` property in `CoCreate.config.js`, global configuration and environment values. Preparation and platform dispatch request required settings through Config's prompting interface. Configure `apps.platforms` with per-platform `enabled` flags. Pass an explicit target (for example, `npm run apps:setup -- android`) to override platform selection.

The host projects remain to be implemented under `src/native/<platform>`. Build commands identify missing projects rather than claiming setup has made an app build possible.

Android command-line tools are checksum-pinned in `android/setup-linux.sh`. Setup does not silently accept SDK licenses. Host project SDK/plugin versions will be pinned with the projects. Use `JAVA_HOME`/`ANDROID_SDK_ROOT` to select installed tools; invalid JAVA_HOME is reported explicitly.

iOS project selection excludes internal project workspaces and rejects multiple candidates. `COCREATE_IOS_PROJECT` selects a local app explicitly. Simulator builds and archives read prepared `app.json` metadata and pass per-build settings to Xcode without rewriting the tracked project. Archives require a unique positive integer in `COCREATE_IOS_BUILD_NUMBER`; simulator builds use deterministic build number `1` when it is absent. Remote execution requires matching committed clean checkouts, SSH, and rsync. `COCREATE_APPS_ASSETS` optionally supplies a prepared web directory for metadata and transfer; artifact collection uses `build/ios/`. Prepared web assets are not yet added to the iOS app bundle. Setup checks Xcode; it does not install Xcode.

Windows source and platform SDK references will live in the app project. Tool installation is separate from app initialization. The CLI is in preview and its version is checked. Final signing and Store packaging need a real Windows project and runner.

[App configuration (`apps` property)](../CoCreate.config.js), [review status](../docs/review.md), [roadmap](../docs/roadmap.md).
