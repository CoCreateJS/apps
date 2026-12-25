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

The fixture uses controlled Objective-C classes outside production source and Foundation class-cluster instances. It is not a substitute for an iOS simulator/device run. The adapter is also registered in the iOS application target, but this Linux environment cannot build that target.
