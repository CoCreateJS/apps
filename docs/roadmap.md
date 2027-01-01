# Remaining Apps work

The shared JavaScript API, prepared-asset pipeline, platform transports, native evaluators, and initial Android Contacts flow are implemented. The remaining work is validation and scoped platform features, not creation of the original host scaffold.

## Platform validation

- Run Android runtime checks for the latest accepted revision on API 23 and a current Android target.
- Build and exercise the Windows WinUI/WebView2 host on a Windows system; portable evaluator tests are not host certification.
- Complete iOS simulator/runtime validation. Portable Swift/Foundation validation is not WKWebView certification, and iOS platform builds remain disabled for this validation scope.
- Validate the shared entry and integrations in real browsers, in addition to Node-based regression coverage.

## Deferred evaluator and native capabilities

- Add the deferred iOS `$main`, native constructor, and native completion-callback behavior through separately validated checkpoints.
- Define subscription handles and cancellation/cleanup contracts before adding long-lived APIs such as geolocation watch or wake lock.
- Keep each platform's native operations behind its transport, evaluator, authorization rules, and platform API constraints.

## Distribution

- Complete platform-specific signing, store-listing inputs, and release certification on their respective native toolchains.
- Keep artwork as developer-supplied web application assets. Platform packaging selects and validates required resources; it does not infer store certification from manifest declarations.

See [the runtime architecture](architecture.md) for the current request path and [the review status](review.md) for validation boundaries.
