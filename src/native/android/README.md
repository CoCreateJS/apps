# Android host

The Android application hosts the prepared web assets in a WebView and advertises the configured `apps.android` capability. `NativeTransport` validates and decodes the MessagePort request, `NativeDispatcher` validates the request and supplies the evaluator with the AST and native Activity/context bindings, `NativeEvaluate` executes the authorized AST, and `NativeResponse` serializes the result or structured error.

Native authorization comes from prepared `app.json` and defaults to deny. The Java evaluator is standalone and does not depend on Android classes; Android-specific objects enter only as caller-supplied bindings and remain subject to runtime-class and member authorization checks.

Use `npm run apps:prepare` to stage the configured web application, then `npm run apps:android:build:debug` or `npm run apps:android:build` to invoke the Android build. These commands require the Android SDK/Gradle environment described in [`scripts/README.md`](../../../scripts/README.md). In this revision, the tracked `gradlew` has mode `100644`, but the build script requires it to be executable; correct that build blocker before running the script. Portable evaluator checks do not replace Android runtime validation on an emulator or device.

Successful APK and AAB files are copied to `<apps.output>/android/`. The shared output root defaults to `./apps/` and resolves relative to the consuming application's project root. Android no longer has a separate distribution-directory override; `COCREATE_ANDROID_BUILD_DIR` still selects the intermediate Gradle workspace. This does not move prepared web assets or the Android build workspace under the distribution root.
