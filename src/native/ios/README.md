# iOS host

`CoCreateApps.xcodeproj` contains the minimal UIKit application host and the shared `CoCreateApps` scheme. The app delegate owns the window; its root controller owns a programmatically created `WKWebView` that displays a local placeholder page.

The initial deployment target is iOS 16.0. Debug and Release configurations support iOS Simulator and physical device compilation. Simulator builds do not require a developer team. Device signing and provisioning remain build-host settings.

Before a simulator build or archive, the build script reads the prepared `app.json` and supplies its `appId`, `name`, and `version` as `PRODUCT_BUNDLE_IDENTIFIER`, `APP_DISPLAY_NAME`, and `MARKETING_VERSION`. iOS packaging accepts only Apple-compatible bundle identifiers and stable three-component numeric versions; shared metadata is rejected rather than rewritten. Simulator builds default `CURRENT_PROJECT_VERSION` to `1`. Release archives require `COCREATE_IOS_BUILD_NUMBER` to be set to a unique positive integer for each distribution build. The default is only for deterministic development builds.

Build entry points are declared in the package scripts: `apps:ios:setup`, `apps:ios:build:simulator`, `apps:ios:build`, and `apps:ios:export`. Full Xcode is required. Linux can dispatch setup and builds over SSH to a Mac using `COCREATE_IOS_SSH_HOST` and `COCREATE_IOS_REMOTE_DIR`.

Prepared web assets are used only as the source of `app.json` metadata in this checkpoint. The host still displays its placeholder page; asset loading and message handlers belong to later integration checkpoints.
