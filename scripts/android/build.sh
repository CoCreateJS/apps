#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
ANDROID_PROJECT="$REPO_ROOT/src/native/android"
VARIANT="${1:-release}"
ARTWORK_RESOURCES=""

cleanup_artwork() {
	if [[ -n "$ARTWORK_RESOURCES" ]]; then
		rm -rf -- "$ARTWORK_RESOURCES"
	fi
}
trap cleanup_artwork EXIT

case "$VARIANT" in
	debug) TASK=assembleDebug ;;
	release) TASK=bundleRelease ;;
	*) echo "Usage: $0 [debug|release]" >&2; exit 2 ;;
esac

if [[ "$(uname -s)" != "Linux" && "$(uname -s)" != "Darwin" ]]; then
	echo "Android build script expects Linux or macOS." >&2
	exit 1
fi

if [[ ! -x "$ANDROID_PROJECT/gradlew" ]]; then
	echo "Android host project is not scaffolded yet: expected executable $ANDROID_PROJECT/gradlew." >&2
	echo "Run apps:android:setup for toolchain setup; add the Gradle host project before building." >&2
	exit 1
fi

COCREATE_APPS_CONFIG="$(node "$REPO_ROOT/scripts/config-path.mjs")"
export COCREATE_APPS_CONFIG

if [[ -z "${COCREATE_APPS_ASSETS:-}" ]]; then
	(cd -- "$REPO_ROOT" && npm run build:native)
	COCREATE_APPS_ASSETS="$(cd -- "$REPO_ROOT" && node scripts/prepare.mjs --config "$COCREATE_APPS_CONFIG")"
fi
if [[ "$COCREATE_APPS_ASSETS" != /* ]]; then
	COCREATE_APPS_ASSETS="$REPO_ROOT/$COCREATE_APPS_ASSETS"
fi
if [[ ! -d "$COCREATE_APPS_ASSETS" || ! -f "$COCREATE_APPS_ASSETS/app.json" ]]; then
	echo "Prepared Android app assets are missing or invalid: $COCREATE_APPS_ASSETS (expected app.json)." >&2
	echo "Run npm run apps:prepare or set COCREATE_APPS_ASSETS to a prepared web directory." >&2
	exit 1
fi
COCREATE_APPS_ASSETS="$(cd -- "$COCREATE_APPS_ASSETS" && pwd -P)"

mkdir -p -- "$ANDROID_PROJECT/app/build/generated"
ARTWORK_RESOURCES="$(mktemp -d "$ANDROID_PROJECT/app/build/generated/native-artwork.XXXXXX")"
node "$SCRIPT_DIR/prepare-launcher-artwork.mjs" "$COCREATE_APPS_ASSETS" "$ARTWORK_RESOURCES"

source "$SCRIPT_DIR/env.sh"
use_android_jdk

use_android_sdk

cd "$ANDROID_PROJECT"
./gradlew --no-daemon "-PappsAssets=$COCREATE_APPS_ASSETS" "-PappsArtwork=$ARTWORK_RESOURCES" ":app:$TASK"
if [[ "$VARIANT" == "debug" ]]; then
	echo "Debug APK: $ANDROID_PROJECT/app/build/outputs/apk/debug/app-debug.apk"
else
	echo "Release bundle: $ANDROID_PROJECT/app/build/outputs/bundle/release/app-release.aab"
fi
