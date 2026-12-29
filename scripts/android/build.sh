#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
ANDROID_PROJECT="$REPO_ROOT/src/native/android"
VARIANT="${1:-release}"
ARTWORK_RESOURCES=""
BUILD_WORKSPACE=""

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
	echo "Android host project template is not available: expected executable $ANDROID_PROJECT/gradlew." >&2
	echo "Install or prepare the Apps Android template before building." >&2
	exit 1
fi

COCREATE_APPS_CONFIG="$(node "$REPO_ROOT/scripts/config-path.mjs")"
export COCREATE_APPS_CONFIG
APP_ROOT="$(node --input-type=module -e 'import { pathToFileURL } from "node:url"; const { resolveAppPaths } = await import(pathToFileURL(process.argv[2])); console.log(resolveAppPaths(process.argv[3], { packageRoot: process.argv[4] }).appRoot)' _resolve_app_paths "$REPO_ROOT/scripts/config-path.mjs" "$COCREATE_APPS_CONFIG" "$REPO_ROOT")"

if [[ -z "${COCREATE_APPS_ASSETS:-}" ]]; then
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

APP_ID="$(node -e 'const app = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")); if (typeof app.appId !== "string" || !/^[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/.test(app.appId)) throw new Error("Prepared app.json has an invalid appId."); process.stdout.write(app.appId)' "$COCREATE_APPS_ASSETS/app.json")"
BUILD_WORKSPACE="${COCREATE_ANDROID_BUILD_DIR:-$APP_ROOT/build/$APP_ID/android}"
DIST_DIRECTORY="${COCREATE_ANDROID_DIST_DIR:-$APP_ROOT/dist/android}"
if [[ "$BUILD_WORKSPACE" != /* ]]; then BUILD_WORKSPACE="$APP_ROOT/$BUILD_WORKSPACE"; fi
if [[ "$DIST_DIRECTORY" != /* ]]; then DIST_DIRECTORY="$APP_ROOT/$DIST_DIRECTORY"; fi
node "$REPO_ROOT/scripts/android/stage-project.mjs" "$ANDROID_PROJECT" "$BUILD_WORKSPACE"

mkdir -p -- "$BUILD_WORKSPACE/app/build/generated"
ARTWORK_RESOURCES="$(mktemp -d "$BUILD_WORKSPACE/app/build/generated/native-artwork.XXXXXX")"
node "$SCRIPT_DIR/prepare-launcher-artwork.mjs" "$COCREATE_APPS_ASSETS" "$ARTWORK_RESOURCES"

source "$SCRIPT_DIR/env.sh"
use_android_jdk

use_android_sdk

cd "$BUILD_WORKSPACE"
./gradlew --no-daemon "-PappsAssets=$COCREATE_APPS_ASSETS" "-PappsArtwork=$ARTWORK_RESOURCES" ":app:$TASK"
if [[ "$VARIANT" == "debug" ]]; then
	BUILD_ARTIFACT="$BUILD_WORKSPACE/app/build/outputs/apk/debug/app-debug.apk"
	DIST_ARTIFACT="$DIST_DIRECTORY/app-debug.apk"
	ARTIFACT_LABEL="Debug APK"
else
	BUILD_ARTIFACT="$BUILD_WORKSPACE/app/build/outputs/bundle/release/app-release.aab"
	DIST_ARTIFACT="$DIST_DIRECTORY/app-release.aab"
	ARTIFACT_LABEL="Release bundle"
fi
if [[ ! -f "$BUILD_ARTIFACT" ]]; then
	echo "Android build completed without the expected artifact: $BUILD_ARTIFACT" >&2
	exit 1
fi
mkdir -p -- "$DIST_DIRECTORY"
cp -p -- "$BUILD_ARTIFACT" "$DIST_ARTIFACT"
echo "$ARTIFACT_LABEL: $DIST_ARTIFACT"
