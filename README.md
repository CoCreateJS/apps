# CoCreate Apps

CoCreate Apps provides one JavaScript API and request protocol for native Android, iOS, and Windows capabilities. The ordinary package entry exposes the shared bridge API. The explicit native entry installs native transport and browser-compatible integrations in a WebView. Platform hosts and evaluators remain platform-specific.

## Public JavaScript API

```js
import Apps, { createApps, createEnvelope } from "@cocreate/apps";

const supported = Apps.isSupported("apps.windows");
if (supported) {
	const response = await Apps.execute({
		execute: "apps.windows",
		windows: { "$return": { "$System.Math.Max": [10, 20] } }
	});
	console.log(response.windows); // 20
}

const isolatedApps = createApps({ globalObject: window });
```

The default export is the shared Apps singleton. The named exports include `createApps`, `createEnvelope`, and the singleton methods `configure`, `disconnect`, `dispose`, `execute`, `isSupported`, `receive`, and `setNativeTransport`. An instance returned by `createApps()` has those methods plus `protocolVersion`. `createApps()` accepts `globalObject` and an optional bridge; it does not accept a navigator object.

`execute(request, options)` takes a platform envelope and supports `{ signal, timeout }`. `timeout` is in milliseconds; `0` disables the deadline. `configure()` accepts string `clientId` and `frameId` context, a default `timeout`, and per-execute `timeouts`. The default timeout is 30 seconds. The Android Contacts adapter explicitly disables the picker deadline.

The supported execute names are `apps.android`, `apps.ios`, and `apps.windows`. Each request includes its matching AST property (`android`, `ios`, or `windows`). `createEnvelope()` validates that shape and assigns a UUID when one is not supplied. A successful response has `response: true`, the matching `execute` and `uuid`, and a value under the platform property. Error responses reject the promise; standard exception names become JavaScript errors or DOMExceptions, and a native error code is exposed as `deviceCode`.

## Native capabilities and authorization

An Apps request runs only when a native transport is available, that transport advertises the execute name, and the host evaluator supports the operation. Native member access is also subject to the host's exact-name authorization configuration. Native execution is default-deny; Apps does not grant arbitrary reflection or browser APIs through `execute()`.

```js
await Apps.execute({
	execute: "apps.android",
	android: { "$return": { "$java.lang.Math.max": [10, 20] } }
});

await Apps.execute({
	execute: "apps.ios",
	ios: { "$return": { "$NSString.stringWithString:": ["CoCreate"] } }
});
```

The examples require the relevant type and member names in native authorization. Windows uses the same envelope structure with a Windows AST:

```js
await Apps.execute({
	execute: "apps.windows",
	windows: { "$return": { "$System.Math.Max": [10, 20] } }
});
```

## Application configuration

Configure Apps in the consuming application's existing `CoCreate.config.js`. The minimal setup is:

```js
module.exports = {
	host: "app.example.com",
	apps: {
		scope: "./src/",
		output: "./apps/",
		android: {},
		ios: {},
		windows: {}
	}
};
```

Preparation reads shared metadata from the selected application configuration, its web manifest, and its adjacent `package.json`:

- Name: `apps.name` → `manifest.name` → `package.json.name`.
- Description: `apps.description` → `manifest.description` → `package.json.description` → resolved application name.
- Version: `apps.version` → `package.json.version`.
- Publisher display name: `apps.publisherDisplayName` → package author name.
- Application ID: `apps.id` → resolved host hostname plus `.app`.
- Entry: `apps.start_url` → web manifest `start_url` → `index.html` inside `apps.scope`.

The top-level `host` and a valid web manifest are required. Explicit values take precedence; invalid values produce an error instead of falling back. Shared paths resolve from the consuming project root.

For Chrome, the shared application normalizer supplies the source scope, launch URL, application identity, and output root. A consuming project can declare only the Chrome-specific object alongside its required top-level host:

```js
module.exports = {
	host: "dev.cocreatejs.com",
	apps: { chrome: {} }
};
```

An explicit `apps.start_url` may be project-relative (for example, `./src/admin/index.html`) or relative to the configured source scope. The original source `manifest.webmanifest` remains unchanged; native preparation may augment only its staged copy with selected artwork declarations. Android, iOS, and Windows platform generators retain their legacy input contract until their separate migrations, so complete platform builds may temporarily require compatible legacy `apps.appId` and `apps.webDir` values.

The web manifest supplies web artwork declarations. Platform-specific artwork also comes from the consuming app's `CoCreate.icons.js` inventory. Apps prepares and validates those resources; it does not invent artwork or compensate for the source image.

Capabilities describe native execute routes. Build commands select one platform explicitly; the optional `apps.platforms` object is reserved for platform-specific settings and does not select builds. Native authorization is separate and defaults to an empty set. Wildcards are not supported. For example, opt into Android and authorize only the exact members needed by an application:

```js
apps: {
	id: "app.example.com.app",
	scope: "./src/",
	capabilities: ["apps.android"],
	nativeAuthorization: ["java.lang.Math", "java.lang.Math.max"]
}
```

Additional remote origins belong in `apps.allowedOrigins` and must be explicitly listed. They do not authorize native members or expand the packaged local entry.

## Browser and native entries

The ordinary `@cocreate/apps` entry provides the bridge and protocol. Browser APIs remain available on their standard interfaces, such as `navigator.contacts`; Apps is not a generic browser API dispatcher.

The `@cocreate/apps/native` entry is the explicit WebView bootstrap. It installs platform transport listeners and the Android Contacts adapter without replacing the navigator object. Its default export exposes `installNativeApps()`, `uninstallNativeApps()`, and `initializationError`; the runtime functions are also available from that entry. The bootstrap preserves the original browser Contacts implementation whenever `apps.android` is unavailable.

The native request path is shared at the protocol boundary: JavaScript validates and sends a platform envelope, the native transport delivers it to the platform dispatcher and evaluator, and a correlated response settles the JavaScript promise. Android uses its Java evaluator, Windows its C# evaluator, and iOS its Swift evaluator with an Objective-C invocation adapter.

## Contacts adapter

The native bootstrap adds a browser-compatible `navigator.contacts` adapter for Android only. When `apps.android` is unavailable it returns the original browser Contacts object, or `undefined` if the browser has none. When available, `getProperties()` resolves locally to `["name"]`; `select()` accepts only name and one contact. Native selection requires `navigator.userActivation.isActive === true`; if UserActivation is unavailable, it fails closed with `SecurityError`. An overlapping picker rejects with `InvalidStateError`.

The native response must contain an array under `response.android`. That array is returned unchanged; malformed results reject with `DataError`, and native errors propagate without browser retry. The adapter sets timeout to zero because a user may leave the picker open. Installation is idempotent; teardown removes transport listeners and restores the original Contacts property descriptor. This adapter does not provide native Contacts integrations for Windows or iOS.

## Artwork generation

Artwork configuration and master files belong to each consuming app. Put `CoCreate.icons.js` beside that app's `CoCreate.config.js`. Add the `"apps": "cocreate-apps"` npm script and run:

```sh
npm run apps -- generate icons
```

Generation creates the declared PNG resources. `apps prepare` consumes existing artwork; it does not generate it. See [asset-generation.md](asset-generation.md) for configuration, composition and platform behavior.

The interactive [iOS native execution example](docs/examples/ios-execution.html) shows an `Apps.execute()` request. It requires the Apps native WebView host; native-only APIs do not run in an ordinary browser.

## Preparation and builds

```sh
npm run build                 # ordinary browser package
npm run build:native          # native bootstrap bundle
npm run apps:prepare          # native bundle plus prepared web assets
npm test                      # Apps regression suite
```

`apps:prepare` copies the configured web assets to `build/<appId>/web`, inserts the native bootstrap, preserves the web manifest and artwork files, and writes prepared `app.json` metadata and an asset digest. Artwork is supplied by the web application and consumed by platform packaging; Apps does not generate or resize it. See [asset-generation.md](asset-generation.md) for the full lifecycle and cross-platform resource details.

Run `npm run apps:setup -- android|windows|ios` to set up one platform, `npm run apps:doctor` to inspect all platforms, or `npm run apps:build -- android|windows|ios` to build one platform. Platform-specific commands and environment requirements are in [scripts/README.md](scripts/README.md). Native hosts and build scripts exist, but portable checks are not a substitute for each platform's runtime validation.

## Validation status and limitations

The Apps Node suite has 177 passing tests at the AG01.10.6 checkpoint. Portable Windows evaluator validation does not certify the WinUI host. Portable Swift/Foundation checks do not certify Apple-native runtime behavior. Android runtime validation remains outstanding for the latest accepted revision. iOS `$main`, native constructors, and native completion callbacks remain deferred. No full cross-platform production certification is claimed.

See [source layout](src/README.md), [runtime architecture](docs/architecture.md), and [the implementation roadmap](docs/roadmap.md).
