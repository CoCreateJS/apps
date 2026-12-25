# iOS host

`CoCreateApps.xcodeproj` contains the minimal UIKit application host and the shared `CoCreateApps` scheme. The app delegate owns the window; its root controller owns a programmatically created `WKWebView`.

The initial deployment target is iOS 16.0. Debug and Release configurations support iOS Simulator and physical device compilation. Simulator builds do not require a developer team. Device signing and provisioning remain build-host settings.

Before a simulator build or archive, the build script reads the prepared `app.json` and supplies its `appId`, `name`, and `version` as `PRODUCT_BUNDLE_IDENTIFIER`, `APP_DISPLAY_NAME`, and `MARKETING_VERSION`. The prepared web directory is passed to the Xcode target and copied into the built app at `web/` by a build phase, replacing any stale destination. The host reads that packaged `app.json` and loads its safe relative local `entry` with file access confined to `web/`. Remote entry points remain unsupported until IOS02. iOS packaging accepts only Apple-compatible bundle identifiers and stable three-component numeric versions; shared metadata is rejected rather than rewritten. Simulator builds default `CURRENT_PROJECT_VERSION` to `1`. Release archives require `COCREATE_IOS_BUILD_NUMBER` to be set to a unique positive integer for each distribution build. The default is only for deterministic development builds.

Build entry points are declared in the package scripts: `apps:ios:setup`, `apps:ios:build:simulator`, `apps:ios:build`, and `apps:ios:export`. Full Xcode is required. Linux can dispatch setup and builds over SSH to a Mac using `COCREATE_IOS_SSH_HOST` and `COCREATE_IOS_REMOTE_DIR`.

The build phase validates that prepared assets include `app.json` and contain no symbolic links. It copies the directory contents unchanged, including hidden files and nested resources. WKWebView file-origin, module, fetch, storage, and service-worker behavior still requires simulator validation. Native message handlers belong to later integration checkpoints.
