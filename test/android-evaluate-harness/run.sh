#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"

if ! command -v javac >/dev/null 2>&1 || ! command -v java >/dev/null 2>&1; then
	echo "Android evaluator harness requires a JDK 17 or newer (javac and java)." >&2
	exit 2
fi

BUILD_DIR="$(mktemp -d "${TMPDIR:-/tmp}/cocreate-android-evaluator.XXXXXX")"
trap 'rm -rf -- "$BUILD_DIR"' EXIT

printf 'Compiling production NativeEvaluate.java and Android evaluator harness with Java 17 API compatibility.\n'
javac --release 17 -d "$BUILD_DIR" \
	"$REPO_ROOT/src/native/android/app/src/main/java/com/cocreate/apps/NativeEvaluate.java" \
	"$SCRIPT_DIR/AndroidEvaluateHarness.java"

printf 'Running shared fixture and Android evaluator regressions.\n'
java -cp "$BUILD_DIR" com.cocreate.apps.AndroidEvaluateHarness \
	"$REPO_ROOT/test/native-ast-conformance.json"
