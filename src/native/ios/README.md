# iOS host

`CoCreateApps.xcodeproj` contains the minimal UIKit application host and the shared `CoCreateApps` scheme. The app delegate owns the window; its root controller owns a programmatically created `WKWebView` that displays a local placeholder page.

The initial deployment target is iOS 16.0. Debug and Release configurations support iOS Simulator and physical device compilation. Simulator builds do not require a developer team. Device signing and provisioning remain build-host settings.

Build entry points are declared in the package scripts: `apps:ios:setup`, `apps:ios:build:simulator`, `apps:ios:build`, and `apps:ios:export`. Full Xcode is required. Linux can dispatch setup and builds over SSH to a Mac using `COCREATE_IOS_SSH_HOST` and `COCREATE_IOS_REMOTE_DIR`.

This checkpoint does not load prepared application assets or remote content and does not install message handlers. Those responsibilities belong to later integration checkpoints.
