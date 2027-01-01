# Runtime review status

This page records the current shared Apps runtime and validation boundaries. The public contract is documented in [README.md](../README.md); the request path and platform responsibilities are in [architecture.md](architecture.md).

## Shared JavaScript runtime

At PAR05.1.2, the complete Apps Node suite passed 109/109 tests. Coverage includes canonical platform envelopes, request/response correlation, concurrent requests, malformed frames, errors, cancellation, timeout, transport replacement, page lifecycle cleanup, Contacts integration, and application preparation. The browser runtime regression tests now use the current platform API and no longer import deleted provider or navigator-facade modules.

## Platform validation boundaries

| Platform | Implemented | Remaining validation or work |
| --- | --- | --- |
| Android | WebView transport, dispatcher, Java evaluator, configured authorization, request lifecycle, response serialization, and Contacts integration. | Android runtime validation for the latest accepted revision remains outstanding. The tracked Gradle wrapper is non-executable, while the build script currently requires an executable wrapper. |
| Windows | WebView2 transport and C# evaluator are present; portable evaluator validation is available. | Portable checks do not certify a WinUI host on Windows. |
| iOS | WKWebView transport, Swift evaluator, Objective-C invocation adapter, and native request lifecycle are present. | Portable Swift/Foundation validation does not certify Apple-native runtime behavior. iOS platform builds remain disabled for this validation scope. |

Real-browser validation remains outstanding. The current iOS evaluator also defers `$main`, native constructors, and native completion callbacks. No full cross-platform production certification is claimed.

## Deferred capabilities

Long-lived native subscriptions and native operation-handle mapping for APIs such as geolocation watching and wake lock require separate lifecycle contracts. These are not implied by the one-shot request API.
