# Source layout

```text
src/
  bridge/       Public request validation, transport client, and lifecycle
  browser/      Browser-compatible integrations, including Android Contacts
  native/       Explicit WebView bootstrap, transports, and native host projects
  index.js      Ordinary Apps API and isolated client factory
```

The package root (`@cocreate/apps`) exports the shared API from `index.js`. It does not install navigator shims or dispatch general browser APIs. The separate `@cocreate/apps/native` entry installs native transport listeners and the Contacts adapter when loaded in a browser host. It preserves the navigator object and provides explicit `installNativeApps()` and `uninstallNativeApps()` lifecycle methods.

`bridge/protocol.js` validates canonical `apps.android`, `apps.ios`, and `apps.windows` envelopes. `bridge/client.js` owns request correlation, capability checks, error mapping, timeout, abort, disconnect, and cleanup behavior. `native/transport.js` adapts platform WebView message channels to that shared client.

`browser/contacts/` preserves the original browser Contacts object when Android native capability is unavailable. Its native adapter supports name-only, single-contact Android selection; see [the public Contacts contract](../README.md#contacts-adapter).

Platform evaluators and hosts are kept under `native/android`, `native/ios`, and `native/windows`. These use platform-specific code while sharing the JavaScript envelope. See [native host overview](native/README.md), [architecture](../docs/architecture.md), and [scripts](../scripts/README.md).
