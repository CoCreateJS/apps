# Android NativeEvaluate harness

Run the production Java evaluator and shared AST fixture on a JDK 17 or newer:

```sh
bash test/android-evaluate-harness/run.sh
```

The runner compiles the actual `src/native/android/app/src/main/java/com/cocreate/apps/NativeEvaluate.java` source and this harness with `javac --release 17`, then executes them with the shared `test/native-ast-conformance.json` input. It uses a small ordered JSON reader because the JDK does not include a JSON parser. No Android framework classes, emulator, third-party dependency, or duplicate AST definitions are required. Class files are written to a unique temporary directory and removed on success or failure.

The report separates current fixture cases, current expected errors, proposed structured-reference successes, expected Android structured-reference gaps, and unexpected failures. The proposed cases derive expected pass/failure status from the existing shared fixture; Android reports the actual exception class for each expected gap.

Additional portable checks cover authorized static and instance calls, constructor invocation, authorized field access and assignment, default-deny access, a Java functional-interface callback with primitive return conversion, asynchronous function execution and awaiting, cancellation through the production `Tasks` owner, and independent roots. Android framework integration and device behavior remain outside this host harness.
