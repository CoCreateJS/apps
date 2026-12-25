#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
IOS_PROJECT="$REPO_ROOT/src/native/ios"
ACTION="${1:-archive}"
CONFIGURATION="${2:-}"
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
case "$ACTION" in
	simulator|device)
		CONFIGURATION="${CONFIGURATION:-Debug}"
		if [[ "$CONFIGURATION" != Debug && "$CONFIGURATION" != Release ]]; then echo "Configuration must be Debug or Release." >&2; exit 2; fi
		;;
	archive|export)
		if [[ -n "$CONFIGURATION" && "$CONFIGURATION" != Release ]]; then echo "$ACTION requires Release configuration." >&2; exit 2; fi
		CONFIGURATION=Release
		;;
	*) echo "Usage: $0 [simulator|device [Debug|Release]|archive|export]" >&2; exit 2 ;;
esac
RUN_ID="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
if [[ "$ACTION" == "export" ]]; then
	BUILD_PATHS="$(node "$SCRIPT_DIR/build-metadata.mjs" --paths-config "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "" "$CONFIGURATION")"
	BUILD_ROOT="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).buildRoot)' "$BUILD_PATHS")"
	DEFAULT_ARCHIVE_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).archivePath)' "$BUILD_PATHS")"
	DEFAULT_EXPORT_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).exportPath)' "$BUILD_PATHS")"
else
	if [[ -n "${COCREATE_APPS_ASSETS:-}" ]]; then
		if [[ "$COCREATE_APPS_ASSETS" != /* ]]; then COCREATE_APPS_ASSETS="$REPO_ROOT/$COCREATE_APPS_ASSETS"; fi
		if [[ ! -f "$COCREATE_APPS_ASSETS/app.json" ]]; then
			echo "Prepared iOS app metadata is missing: $COCREATE_APPS_ASSETS/app.json" >&2
			echo "Run npm run apps:prepare or set COCREATE_APPS_ASSETS to a prepared web directory." >&2
			exit 1
		fi
		COCREATE_APPS_ASSETS="$(cd -- "$COCREATE_APPS_ASSETS" && pwd -P)"
		BUILD_PATHS="$(node "$SCRIPT_DIR/build-metadata.mjs" --paths "$COCREATE_APPS_ASSETS/app.json" "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "" "$CONFIGURATION")"
	else
		BUILD_PATHS="$(node "$SCRIPT_DIR/build-metadata.mjs" --paths-config "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "" "$CONFIGURATION")"
	fi
	BUILD_ROOT="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).buildRoot)' "$BUILD_PATHS")"
	DEFAULT_PREPARED_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).preparedAssetsPath)' "$BUILD_PATHS")"
	DEFAULT_ARCHIVE_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).archivePath)' "$BUILD_PATHS")"
	DEFAULT_EXPORT_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).exportPath)' "$BUILD_PATHS")"
	DERIVED_DATA_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).derivedDataPath)' "$BUILD_PATHS")"
	source "$SCRIPT_DIR/build-lock.sh"
	acquire_ios_build_lock "$BUILD_ROOT" "${COCREATE_IOS_ARCHIVE_PATH:-}"
	if [[ -z "${COCREATE_APPS_ASSETS:-}" ]]; then
		(cd -- "$REPO_ROOT" && npm run build:native)
		COCREATE_APPS_ASSETS="$(cd -- "$REPO_ROOT" && node scripts/prepare.mjs --output "$DEFAULT_PREPARED_PATH")"
	fi
	if [[ "$COCREATE_APPS_ASSETS" != /* ]]; then COCREATE_APPS_ASSETS="$REPO_ROOT/$COCREATE_APPS_ASSETS"; fi
	if [[ ! -f "$COCREATE_APPS_ASSETS/app.json" ]]; then
		echo "Prepared iOS app metadata is missing: $COCREATE_APPS_ASSETS/app.json" >&2
		echo "Run npm run apps:prepare or set COCREATE_APPS_ASSETS to a prepared web directory." >&2
		exit 1
	fi
	COCREATE_APPS_ASSETS="$(cd -- "$COCREATE_APPS_ASSETS" && pwd -P)"
	METADATA_FILE="$(node "$SCRIPT_DIR/build-metadata.mjs" "$COCREATE_APPS_ASSETS/app.json" "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$CONFIGURATION")"
	BUILD_ROOT="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).COCREATE_IOS_BUILD_ROOT)' "$(cat "$METADATA_FILE")")"
	DERIVED_DATA_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).COCREATE_IOS_DERIVED_DATA)' "$(cat "$METADATA_FILE")")"
	if [[ -z "${COCREATE_IOS_ARCHIVE_PATH:-}" ]]; then DEFAULT_ARCHIVE_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).COCREATE_IOS_ARCHIVE_PATH)' "$(cat "$METADATA_FILE")")"; fi
	if [[ -z "${COCREATE_IOS_EXPORT_PATH:-}" ]]; then DEFAULT_EXPORT_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).COCREATE_IOS_EXPORT_PATH)' "$(cat "$METADATA_FILE")")"; fi
	BUILD_SETTINGS=()
	while IFS= read -r -d '' setting; do BUILD_SETTINGS+=("$setting"); done < <(
		node "$SCRIPT_DIR/build-metadata.mjs" --xcodebuild "$METADATA_FILE"
	)
	node "$SCRIPT_DIR/prepare-icon.mjs" "$METADATA_FILE"
fi
if [[ "$ACTION" == "export" ]]; then
	source "$SCRIPT_DIR/build-lock.sh"
	acquire_ios_build_lock "$BUILD_ROOT" "${COCREATE_IOS_ARCHIVE_PATH:-}" "${COCREATE_IOS_EXPORT_PATH:-}"
	DERIVED_DATA_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).derivedDataPath)' "$BUILD_PATHS")"
fi
source "$SCRIPT_DIR/project.sh"
select_ios_project "$IOS_PROJECT"
ARCHIVE_PATH="${COCREATE_IOS_ARCHIVE_PATH:-$DEFAULT_ARCHIVE_PATH}"
EXPORT_PATH="${COCREATE_IOS_EXPORT_PATH:-$DEFAULT_EXPORT_PATH}"

bash "$SCRIPT_DIR/reset-build-outputs.sh" "$ACTION" "$DERIVED_DATA_PATH" \
	"$ARCHIVE_PATH" "${COCREATE_IOS_ARCHIVE_PATH:-}" "$EXPORT_PATH" "${COCREATE_IOS_EXPORT_PATH:-}"

case "$ACTION" in
	simulator)
		xcodebuild "${PROJECT_ARGS[@]}" -scheme "$SCHEME" -configuration "$CONFIGURATION" -sdk iphonesimulator \
			-destination 'generic/platform=iOS Simulator' -derivedDataPath "$DERIVED_DATA_PATH" \
			"${BUILD_SETTINGS[@]}" build
		;;
	device)
		xcodebuild "${PROJECT_ARGS[@]}" -scheme "$SCHEME" -configuration "$CONFIGURATION" -sdk iphoneos \
			-destination 'generic/platform=iOS' -derivedDataPath "$DERIVED_DATA_PATH" \
			"${BUILD_SETTINGS[@]}" build
		;;
	archive)
		mkdir -p "$(dirname -- "$ARCHIVE_PATH")"
		xcodebuild "${PROJECT_ARGS[@]}" -scheme "$SCHEME" -configuration "$CONFIGURATION" -sdk iphoneos \
			-destination 'generic/platform=iOS' -derivedDataPath "$DERIVED_DATA_PATH" -archivePath "$ARCHIVE_PATH" \
			"${BUILD_SETTINGS[@]}" archive
		echo "iOS archive: $ARCHIVE_PATH"
		;;
	export)
		if [[ -z "${COCREATE_IOS_EXPORT_OPTIONS:-}" || ! -f "$COCREATE_IOS_EXPORT_OPTIONS" ]]; then
			echo "Set COCREATE_IOS_EXPORT_OPTIONS to an ExportOptions.plist for signed IPA export." >&2
			exit 1
		fi
		mkdir -p "$EXPORT_PATH"
		xcodebuild -exportArchive -archivePath "$ARCHIVE_PATH" \
			-exportOptionsPlist "$COCREATE_IOS_EXPORT_OPTIONS" -exportPath "$EXPORT_PATH"
		echo "Exported iOS package: $EXPORT_PATH"
		;;
esac
