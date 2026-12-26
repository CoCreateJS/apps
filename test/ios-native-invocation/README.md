# Apple runtime invocation fixture

On macOS with Xcode command-line tools installed, build and run the Foundation runtime fixture with:

```sh
xcrun --sdk macosx clang -fobjc-arc \
  -I src/native/ios/App \
  src/native/ios/App/NativeInvocationAdapter.m \
  test/ios-native-invocation/NativeInvocationValidation.m \
  -framework Foundation \
  -o /tmp/apps-native-invocation-validation
/tmp/apps-native-invocation-validation
```

Build and run the evaluator integration fixture against the same production Objective-C adapter with:

```sh
xcrun --sdk macosx clang -fobjc-arc \
  -I src/native/ios/App \
  -c src/native/ios/App/NativeInvocationAdapter.m \
  -o /tmp/apps-native-invocation-adapter.o
xcrun --sdk macosx swiftc -swift-version 5 \
  -import-objc-header src/native/ios/App/NativeInvocationBridgingHeader.h \
  src/native/ios/App/NativeAST.swift \
  src/native/ios/App/NativeResponse.swift \
  src/native/ios/App/NativeAuthorization.swift \
  src/native/ios/App/NativeRequests.swift \
  src/native/ios/App/NativeEvaluate.swift \
  test/ios-native-invocation/NativeInvocationEvaluatorValidation.swift \
  /tmp/apps-native-invocation-adapter.o -framework Foundation \
  -o /tmp/apps-native-invocation-evaluator-validation
/tmp/apps-native-invocation-evaluator-validation
```

The Objective-C fixture uses controlled classes outside production source. The evaluator fixture invokes the actual Swift evaluator and Objective-C adapter. Neither replaces an iOS simulator/device run. The adapter is registered in the iOS application target.
