# Apple runtime invocation fixtures

Run the unified suite on macOS with Xcode command-line tools, or from another host using the configured remote Mac:

```sh
npm run apps:ios:validate
```

Select `strict5`, `swift6`, or `optimized5` with `npm run apps:ios:validate -- <mode>`; the default is `swift5`. Remote execution uses `COCREATE_IOS_SSH_HOST` and `COCREATE_IOS_REMOTE_DIR` and requires a clean remote checkout at the same commit. The runner compiles the production Objective-C adapter with ARC, executes this Foundation fixture, and executes the Swift evaluator integration fixture linked to that adapter. It also runs the evaluator, authorization, and NativeRequests fixtures. See the iOS host README for the full coverage and the difference between macOS Foundation validation and simulator validation.

The Objective-C fixture uses controlled classes outside production source. These macOS tests do not replace an iOS simulator/device run. The adapter is registered in the iOS application target.
