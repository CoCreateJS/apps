# Native runtime

`index.js` is the explicit `@cocreate/apps/native` WebView entry. It installs shared transport listeners and the Android Contacts adapter without replacing the navigator object. Its default export includes the shared Apps API plus `installNativeApps()`, `uninstallNativeApps()`, and `initializationError`.

`runtime.js` owns idempotent installation and teardown. `transport.js` adapts Android MessagePort, iOS WKWebView, and Windows WebView2 messages to the shared JavaScript bridge. Platform hosts validate the request, enforce configured authorization, invoke their native AST evaluator, serialize a response, and preserve request correlation.

The platform source trees contain native host implementations and build tooling. Portable evaluator and transport checks are documented in the repository [README](../../README.md) and [architecture guide](../../docs/architecture.md); they do not by themselves certify each platform's real WebView runtime.
