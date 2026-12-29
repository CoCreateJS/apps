#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
SDK_ROOT="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"

if ! command -v javac >/dev/null 2>&1 || ! command -v java >/dev/null 2>&1; then
	echo "Android request validation harness requires a JDK 17 or newer (javac and java)." >&2
	exit 2
fi
if [[ -z "$SDK_ROOT" || ! -f "$SDK_ROOT/platforms/android-35/android.jar" ]]; then
	echo "Set ANDROID_SDK_ROOT or ANDROID_HOME to an SDK containing platforms/android-35/android.jar." >&2
	exit 2
fi

BUILD_DIR="$(mktemp -d "${TMPDIR:-/tmp}/cocreate-android-requests.XXXXXX")"
trap 'rm -rf -- "$BUILD_DIR"' EXIT
ANDROID_JAR="$SDK_ROOT/platforms/android-35/android.jar"
mapfile -d '' SOURCES < <(find "$REPO_ROOT/src/native/android/app/src/main/java" -name '*.java' -print0)

printf 'Compiling actual Android production Java sources and request validation harness against SDK 35.\n'
javac --release 17 -Xlint:all -classpath "$ANDROID_JAR" -d "$BUILD_DIR" \
	"${SOURCES[@]}" "$SCRIPT_DIR/AndroidRequestValidationHarness.java"

printf 'Executing the production request classification method; Android framework methods are not invoked.\n'
java -cp "$BUILD_DIR:$ANDROID_JAR" com.cocreate.apps.AndroidRequestValidationHarness
