#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
IOS_PROJECT="$REPO_ROOT/src/native/ios"
ACTION="${1:-archive}"
SCHEME="${COCREATE_IOS_SCHEME:-CoCreateApps}"

if [[ "$(uname -s)" != "Darwin" ]]; then
	echo "iOS builds require macOS and Xcode." >&2
	exit 1
fi
if ! command -v xcodebuild >/dev/null 2>&1; then
	echo "xcodebuild is unavailable. Run apps:ios:setup on this Mac first." >&2
	exit 1
fi
if [[ ! -d "$IOS_PROJECT" ]]; then
	echo "iOS host project directory is not present: $IOS_PROJECT" >&2
	exit 1
fi

PROJECT_ARGS=()
if [[ "$ACTION" != "export" ]]; then
	if [[ -z "${COCREATE_APPS_ASSETS:-}" ]]; then
		(cd -- "$REPO_ROOT" && npm run build:native)
		COCREATE_APPS_ASSETS="$(cd -- "$REPO_ROOT" && node scripts/prepare.mjs)"
	fi
	if [[ "$COCREATE_APPS_ASSETS" != /* ]]; then COCREATE_APPS_ASSETS="$REPO_ROOT/$COCREATE_APPS_ASSETS"; fi
	if [[ ! -f "$COCREATE_APPS_ASSETS/app.json" ]]; then
		echo "Prepared iOS app metadata is missing: $COCREATE_APPS_ASSETS/app.json" >&2
		echo "Run npm run apps:prepare or set COCREATE_APPS_ASSETS to a prepared web directory." >&2
		exit 1
	fi
	COCREATE_APPS_ASSETS="$(cd -- "$COCREATE_APPS_ASSETS" && pwd -P)"
	METADATA_FILE="$(node "$SCRIPT_DIR/build-metadata.mjs" "$COCREATE_APPS_ASSETS/app.json" "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}")"
	BUILD_SETTINGS=()
	while IFS= read -r -d '' setting; do BUILD_SETTINGS+=("$setting"); done < <(
		node "$SCRIPT_DIR/build-metadata.mjs" --xcodebuild "$METADATA_FILE"
	)
	node "$SCRIPT_DIR/prepare-icon.mjs" "$METADATA_FILE"
 source "$SCRIPT_DIR/project.sh"
 select_ios_project "$IOS_PROJECT"
fi
ARCHIVE_PATH="${COCREATE_IOS_ARCHIVE_PATH:-$REPO_ROOT/build/ios/CoCreateApps.xcarchive}"

case "$ACTION" in
	simulator)
		xcodebuild "${PROJECT_ARGS[@]}" -scheme "$SCHEME" -configuration Debug \
			-destination 'generic/platform=iOS Simulator' -derivedDataPath "$REPO_ROOT/build/ios/DerivedData" \
			"${BUILD_SETTINGS[@]}" build
		;;
	archive)
		mkdir -p "$(dirname -- "$ARCHIVE_PATH")"
		xcodebuild "${PROJECT_ARGS[@]}" -scheme "$SCHEME" -configuration Release \
			-destination 'generic/platform=iOS' -archivePath "$ARCHIVE_PATH" \
			"${BUILD_SETTINGS[@]}" archive
		echo "iOS archive: $ARCHIVE_PATH"
		;;
	export)
		if [[ -z "${COCREATE_IOS_EXPORT_OPTIONS:-}" || ! -f "$COCREATE_IOS_EXPORT_OPTIONS" ]]; then
			echo "Set COCREATE_IOS_EXPORT_OPTIONS to an ExportOptions.plist for signed IPA export." >&2
			exit 1
		fi
		EXPORT_PATH="${COCREATE_IOS_EXPORT_PATH:-$REPO_ROOT/build/ios/export}"
		mkdir -p "$EXPORT_PATH"
		xcodebuild -exportArchive -archivePath "$ARCHIVE_PATH" \
			-exportOptionsPlist "$COCREATE_IOS_EXPORT_OPTIONS" -exportPath "$EXPORT_PATH"
		echo "Exported iOS package: $EXPORT_PATH"
		;;
	*) echo "Usage: $0 [simulator|archive|export]" >&2; exit 2 ;;
esac
