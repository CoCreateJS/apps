# Apps runtime architecture

CoCreate Apps exposes a shared JavaScript request API and envelope. It does not implement a generic dispatcher for browser APIs. Browser APIs remain accessible through their standard interfaces. Native execution uses platform-specific transport, authorization, and AST evaluator implementations.

## Entry points

The package root exports the shared `Apps` singleton and `createApps()` factory. This entry validates requests and manages their promise lifecycle; it does not install navigator integrations.

The explicit `@cocreate/apps/native` entry initializes the WebView runtime. It installs platform transport listeners and the Android Contacts adapter while preserving the existing navigator object. `installNativeApps()` is idempotent per target; `uninstallNativeApps()` restores the prior Contacts property descriptor, removes listeners, and disconnects pending requests. A host can also use `@cocreate/apps/native/runtime` to manage that lifecycle directly.

## Request path

```text
application
  → Apps.execute({ execute, <platform>: ast }, options)
  → createEnvelope() and bridge pending-request tracking
  → shared JavaScript native transport
  → Android NativeDispatcher / iOS NativeRequests / Windows NativeDispatcher
  → platform AST evaluator and authorized native operations
  → platform response serialization
  → Apps.receive() correlation and promise settlement
```

The canonical execute names are `apps.android`, `apps.ios`, and `apps.windows`, each paired with the corresponding `android`, `ios`, or `windows` AST property. The envelope contains a UUID. Hosts preserve the original execute and UUID and echo `clientId` and `frameId` when supplied. A response must set `response: true`, match the outstanding execute, UUID, optional correlation fields, and active transport, and provide its platform result property on success. Error responses reject the request and preserve public exception names and transport error codes.

## Transport contract and lifecycle

`setNativeTransport()` accepts an object with `protocolVersion: 1`, a `capabilities` array, and either `send(envelope)` or `postMessage(value)`. Capability checks require an advertised execute name or a synchronous `supports(execute)` result of exactly `true`. Promise-returning support checks are not treated as support.

The bridge tracks requests by UUID, rejects duplicate in-flight UUIDs, and validates response correlation. `execute()` accepts an optional AbortSignal and timeout in milliseconds; zero disables timeout. The default timeout is 30 seconds. Abort, timeout, disconnect, and transport replacement settle pending requests; if the transport provides `cancel(envelope)`, the bridge also notifies the host. `disconnect()` rejects pending requests. `dispose()` additionally closes the client until another transport is set.

Android uses a trusted MessagePort handshake. Windows WebView2 uses a per-document connection identity, rejects stale connection traffic, and restricts connection establishment to a trusted top-level document. iOS uses a WKWebView script-message handler and connection identity. Each host owns its platform-specific message framing and cleanup.

## Capabilities and native authorization

`apps.capabilities` declares which platform execute routes are available to the application. Build commands explicitly select one platform; optional `apps.platforms` settings do not select builds. The prepared `app.json` carries application identity, capabilities, allowed origins, native authorization, and web asset metadata to the platform host.

Native authorization is default-deny and contains exact class/type and member names. Each native evaluator checks authorization during native resolution and invocation, including chained values. A supported transport capability alone does not authorize a native member. The evaluator grammar is shared across platforms where supported, but reflection, type conversion, UI dispatch, and platform APIs remain implementation-specific.

## Browser-compatible Contacts integration

Only the Android native Contacts adapter is currently implemented. It defines a configurable `navigator.contacts` accessor without replacing the navigator object. If `apps.android` is unavailable, the accessor returns the original browser Contacts object (or `undefined` when none existed), and browser calls keep their original receiver.

When Android is available, `getProperties()` returns `["name"]` without a native request. `select()` accepts `name` and single-contact selection only. It requires active transient user activation; an unavailable UserActivation API fails closed. Concurrent picker requests reject. The adapter disables the arbitrary request timeout, requires an array in the Android response, propagates native errors, and always releases its active-selection guard. It does not provide native Contacts for Windows or iOS.

## Configuration and prepared assets

`CoCreate.config.js` is the application configuration source. `apps:prepare` builds the native bootstrap, stages the configured web directory, inserts the script into the packaged local HTML entry, preserves web assets, and writes `app.json` plus an asset digest. Remote entries are not fetched or rewritten during preparation.

The web application supplies artwork and its web manifest. Platform packaging selects and validates the resources it needs from those inputs. Apps does not generate or resize artwork. Signing, permissions, exact native authorization, and distribution settings remain platform concerns and are not inferred from artwork metadata.

## Validation and limits

The Apps Node suite has 109 passing tests at the PAR05.1.2 checkpoint. That verifies portable JavaScript bridge behavior, tests, and preparation; it is not real-browser validation. Portable Windows evaluator tests do not certify a WinUI host, and portable Swift/Foundation tests do not certify Apple-native runtime behavior. Android runtime validation remains outstanding for the latest accepted revision.

The current validation scope keeps iOS platform builds disabled. iOS `$main`, native constructors, and native completion callbacks remain deferred. No full cross-platform production certification is claimed. See [the public API](../README.md), [review status](review.md), and [roadmap](roadmap.md).
