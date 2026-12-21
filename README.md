# CoCreate Apps

CoCreate Apps wraps a built CoCreate website as a native app for Android, iOS, and Windows. It stages the site assets, adds a shared browser-to-native capability bridge, and coordinates platform builds. The reusable host projects are still pending, so this repository currently provides the runtime and preparation scaffold rather than installable platform builds.

The shared JavaScript runtime, native bundle selection, asset preparation, and platform scripts are implemented. Android, iOS, and Windows host projects are still pending; this repository cannot produce a native app yet.

- [Architecture](docs/architecture.md)
- [Review and remediation status](docs/review.md)
- [Implementation roadmap](docs/roadmap.md)

## Install and browser API

```sh
yarn add @cocreate/apps
```

The normal entry captures the original browser implementations for Contacts and Badging without installing a navigator facade:

```js
import Apps from "@cocreate/apps";

const response = await Apps.execute({
  execute: "contacts.select",
  device: {
    properties: ["name", "email", "tel"],
    options: { multiple: true }
  }
});
```

The envelope preserves caller metadata. `uuid` correlates the response, and the capability payload stays under `device`.

## Native bootstrap and transport

Use `@cocreate/apps/native` or the native distribution before other CoCreate modules initialize. It captures the navigator once, forwards unchanged members, and exposes shims only for advertised native methods. When the browser route is chosen, the original method runs immediately with its original receiver.

The host must establish protocol compatibility and supported execute operations before application feature checks. For an injected transport:

```js
Apps.setNativeTransport({
  protocolVersion: 1,
  capabilities: ["device.contacts.select", "device.contacts.getProperties"],
  send(envelope) {
    // Translate to the platform's WebView messaging channel.
    nativeChannel.postMessage(JSON.stringify(envelope));
  }
});
```

The host returns a matching envelope through `Apps.receive()`:

```js
Apps.receive({
  execute: "contacts.select",
  uuid: request.uuid,
  response: true,
  device: { contacts: [] }
});
```

Echo `clientId` and `frameId` when supplied. An injected `send` receives an object. A global `CoCreateAppsBridge` may instead expose `postMessage`: it receives JSON text by default, or an object with `encoding: "object"`. That global also requires `protocolVersion: 1` and advertised `capabilities` or a synchronous `supports(execute)` returning `true`.

`isSupported(execute)` and `isNativeSupported(execute)` report available routes. Hosts must validate origin and execute access on their side. `initializationError` on the native distribution reports a runtime that prevents replacing navigator; ordinary browser APIs remain available in that case.

## Request lifecycle

`execute(envelope, { signal, timeout })` supports native cancellation and per-request timeouts. The host can implement `cancel(envelope)` to receive abort, timeout, and disconnect notifications. Otherwise cancellation only releases the local request. `disconnect()` rejects pending native calls; `dispose()` also prevents further native requests until a transport is explicitly attached again.

The default timeout is 30 seconds; contact selection disables automatic timeout because a user may leave the picker open. Configure execute-specific timeouts with `configure({ timeouts: { "device.contacts.select": 120000 } })`.

Native cancellation, permission denial, and ordinary operation errors are returned without retry. Standard exception names map to DOMException or JavaScript error types; the transport code is available as `deviceCode` without overwriting DOMException.code. For noninteractive calls, an explicit `error.code: "UNSUPPORTED_CAPABILITY"` can take a browser fallback. Contacts selects its route up front and never retries after a native reply, preserving consent and browser user-activation behavior.

Use the named `createApps({ navigatorObject, globalObject })` export for an isolated runtime. Browser handlers can be extended with `registerBrowserProvider(execute, handler)`; its returned disposer removes only the registration it owns.

## JavaScript and app assets

```sh
yarn build                 # browser distribution
npm run build:native       # native entry → dist/native/
npm test                   # regression tests; no SDK installation
```

Local bundles do not upload files. Upload integration requires explicit `--env upload=true`.

Configure the `apps` property in `CoCreate.config.js` with your application identity, version, entry, capabilities, allowed origins, and optional `nativeAuthorization` entries. Native authorization entries are exact fully qualified Java class or member names, for example `com.cocreate.apps.NativeExample` and `com.cocreate.apps.NativeExample.run`. Wildcards are not accepted. The set defaults to empty, so native evaluator operations remain denied until explicitly listed. Point `apps.webDir` at your app's built HTML/CSS/JS (relative to the configuration file), then run:

```sh
npm run apps:prepare
```

This builds the native JavaScript bundle, copies the app into `build/<appId>/web`, inserts the bootstrap before app scripts, and writes `app.json` with the app identity, source revision when available, and an asset digest. Shared host sources remain under `src/native/`. The future host projects must consume this prepared directory; that platform integration remains pending. The app's content security policy must permit its local bootstrap script.

Preparation uses `@cocreate/config` to resolve application settings from the repository's `CoCreate.config.js`, global configuration and environment values. Required settings are requested through Config's prompting interface; supply them in advance for automated builds. `apps:prepare:assets` stages assets using an existing native bundle.

## Platform environment commands

Use `npm run apps:setup`, `npm run apps:doctor` or `npm run apps:build` to execute the platforms enabled in `apps.platforms`. An explicit target, such as `npm run apps:setup -- android`, selects that platform regardless of its enabled flag.

| Platform | Check environment | Setup | Build |
| --- | --- | --- | --- |
| Android | `apps:android:doctor` | `apps:android:setup` | `apps:android:build:debug`, `apps:android:build` |
| iOS | `apps:ios:doctor` | `apps:ios:setup` | `apps:ios:build:simulator`, `apps:ios:build`, `apps:ios:export` |
| Windows | `apps:windows:doctor` | `apps:windows:setup` | `apps:windows:build:debug`, `apps:windows:build` |

Invoke these as `npm run <command>` or `yarn <command>`. Doctor commands are read-only. Build commands require their platform projects, which are not yet included.

Android setup targets Debian/Ubuntu x86_64, installs JDK 17 and checksum-verified command-line tools, and presents SDK licenses interactively. Set `ANDROID_SDK_ROOT` for a custom SDK directory or `ANDROID_COMPILE_SDK` to preinstall a platform. Gradle project versions and release signing belong to the future Android host. The shell build runner supports Linux and macOS.

iOS setup checks full Xcode on a Mac. From Linux, set `COCREATE_IOS_SSH_HOST` and `COCREATE_IOS_REMOTE_DIR` to dispatch to a Mac. Remote builds require clean checkouts at the same committed revision and `rsync` on both hosts. They can transfer prepared assets from `COCREATE_APPS_ASSETS` and collect output under local `build/ios`. Custom remote archive/export paths must stay under the remote checkout's `build/ios/`. `COCREATE_IOS_EXPORT_OPTIONS` points to an ExportOptions.plist on the Mac. Use `COCREATE_IOS_PROJECT` for local selection when multiple projects exist. Remote execution uses automatic unambiguous project discovery.

Windows setup installs .NET 10 and validates winapp CLI 0.6 or newer. It prepares tools without initializing files in shared sources. The future project will pin and restore its SDK references. The CLI remains a preview dependency; final Windows distribution packaging requires platform validation. `apps:windows:build:debug` uses Debug, and the package command creates unsigned MSIX output. `COCREATE_WINDOWS_PROJECT` selects a specific app project.

Signing credentials stay on the build host. Native builds, signing, WebView compatibility, and platform Store submission have not been validated. See [scripts/README.md](scripts/README.md) and [src/README.md](src/README.md).


### Remote application runtime

A remote application uses an HTTPS URL as `apps.entry` and explicitly lists its origin in `apps.allowedOrigins`. The web server delivers the native JavaScript runtime as part of the application, before application code that consumes native capabilities. Unlike packaged HTML, remote HTML is not rewritten during preparation.

The runtime can be updated with the web application independently of the installed native host. The host remains responsible for the protocol version, capability authorization and native permissions. A remote document must establish an authorized native transport before relying on native capability availability; loading the JavaScript runtime alone does not grant native access.

The Android transport must bind communication to an authorized main-frame document, use an exact target origin and invalidate the connection when the document changes. Navigation allowlists alone are not bridge authorization. Remote runtime initialization and transport establishment are pending native bridge implementation.
