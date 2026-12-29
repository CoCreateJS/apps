#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
IOS_PROJECT="$REPO_ROOT/src/native/ios"
ACTION="${1:-archive}"
CONFIGURATION="${2:-}"
SCHEME="${COCREATE_IOS_SCHEME:-CoCreateApps}"
if [[ "${COCREATE_IOS_REMOTE_BUILD:-0}" != 1 ]]; then
	COCREATE_APPS_CONFIG="$(node "$SCRIPT_DIR/../config-path.mjs")"
	export COCREATE_APPS_CONFIG
fi
if [[ -n "${COCREATE_APPS_ASSETS:-}" && "$COCREATE_APPS_ASSETS" != /* ]]; then
	COCREATE_APPS_ASSETS="$REPO_ROOT/$COCREATE_APPS_ASSETS"
fi

if [[ "$(uname -s)" != "Darwin" ]]; then
	echo "iOS builds require macOS and Xcode." >&2
	exit 1
fi
if ! command -v xcodebuild >/dev/null 2>&1; then
	echo "xcodebuild is unavailable. Run apps:ios:setup on this Mac first." >&2
	exit 1
fi
if [[ ! -d "$IOS_PROJECT" ]]; then
	echo "iOS host project template is not present: $IOS_PROJECT" >&2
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
	if [[ -n "${COCREATE_APPS_ASSETS:-}" ]]; then
		BUILD_PATHS="$(node "$SCRIPT_DIR/build-metadata.mjs" --paths "$COCREATE_APPS_ASSETS/app.json" "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "" "$CONFIGURATION")"
	else
		BUILD_PATHS="$(node "$SCRIPT_DIR/build-metadata.mjs" --paths-config "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "" "$CONFIGURATION")"
	fi
	BUILD_ROOT="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).buildRoot)' "$BUILD_PATHS")"
	IOS_LOCK_ROOT="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).lockRoot)' "$BUILD_PATHS")"
	PROJECT_WORKSPACE="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).projectPath)' "$BUILD_PATHS")"
	DEFAULT_ARCHIVE_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).archivePath)' "$BUILD_PATHS")"
	ARCHIVE_STAGE_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).archiveStagePath)' "$BUILD_PATHS")"
	DEFAULT_EXPORT_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).exportPath)' "$BUILD_PATHS")"
	EXPORT_STAGE_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).exportStagePath)' "$BUILD_PATHS")"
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
	IOS_LOCK_ROOT="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).lockRoot)' "$BUILD_PATHS")"
	PROJECT_WORKSPACE="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).projectPath)' "$BUILD_PATHS")"
	DEFAULT_PREPARED_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).preparedAssetsPath)' "$BUILD_PATHS")"
	DEFAULT_ARCHIVE_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).archivePath)' "$BUILD_PATHS")"
	ARCHIVE_STAGE_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).archiveStagePath)' "$BUILD_PATHS")"
	DEFAULT_EXPORT_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).exportPath)' "$BUILD_PATHS")"
	EXPORT_STAGE_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).exportStagePath)' "$BUILD_PATHS")"
	DERIVED_DATA_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).derivedDataPath)' "$BUILD_PATHS")"
	source "$SCRIPT_DIR/build-lock.sh"
	acquire_ios_build_lock "$BUILD_ROOT" "${COCREATE_IOS_ARCHIVE_PATH:-}"
	if [[ -z "${COCREATE_APPS_ASSETS:-}" ]]; then
		COCREATE_APPS_ASSETS="$(node "$REPO_ROOT/scripts/prepare.mjs" --config "$COCREATE_APPS_CONFIG" --output "$DEFAULT_PREPARED_PATH")"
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
	ARCHIVE_STAGE_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).archiveStagePath)' "$BUILD_PATHS")"
	if [[ -z "${COCREATE_IOS_ARCHIVE_PATH:-}" ]]; then DEFAULT_ARCHIVE_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).COCREATE_IOS_ARCHIVE_PATH)' "$(cat "$METADATA_FILE")")"; fi
	if [[ -z "${COCREATE_IOS_EXPORT_PATH:-}" ]]; then DEFAULT_EXPORT_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).COCREATE_IOS_EXPORT_PATH)' "$(cat "$METADATA_FILE")")"; fi
	BUILD_SETTINGS=()
	while IFS= read -r -d '' setting; do BUILD_SETTINGS+=("$setting"); done < <(
		node "$SCRIPT_DIR/build-metadata.mjs" --xcodebuild "$METADATA_FILE"
	)
	node "$REPO_ROOT/scripts/stage-template.mjs" "$IOS_PROJECT" "$PROJECT_WORKSPACE" --exclude-dir DerivedData --exclude-dir .swiftpm --exclude-dir xcuserdata
	PROJECT_ASSET_SCRIPT="$PROJECT_WORKSPACE/../../../scripts/ios/copy-assets.sh"
	mkdir -p -- "$(dirname -- "$PROJECT_ASSET_SCRIPT")"
	cp -p "$SCRIPT_DIR/copy-assets.sh" "$PROJECT_ASSET_SCRIPT"
	node "$SCRIPT_DIR/prepare-icon.mjs" "$METADATA_FILE"
fi
if [[ "$ACTION" == "export" ]]; then
	source "$SCRIPT_DIR/build-lock.sh"
	acquire_ios_build_lock "$BUILD_ROOT" "${COCREATE_IOS_ARCHIVE_PATH:-}" "${COCREATE_IOS_EXPORT_PATH:-}"
	DERIVED_DATA_PATH="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).derivedDataPath)' "$BUILD_PATHS")"
fi
source "$SCRIPT_DIR/project.sh"
if [[ "$ACTION" != "export" ]]; then select_ios_project "$PROJECT_WORKSPACE"; fi
ARCHIVE_PATH="${COCREATE_IOS_ARCHIVE_PATH:-$DEFAULT_ARCHIVE_PATH}"
EXPORT_PATH="${COCREATE_IOS_EXPORT_PATH:-$DEFAULT_EXPORT_PATH}"
if [[ "$ARCHIVE_PATH" != /* ]]; then ARCHIVE_PATH="$PWD/$ARCHIVE_PATH"; fi
if [[ "$EXPORT_PATH" != /* ]]; then EXPORT_PATH="$PWD/$EXPORT_PATH"; fi
cleanup_build_operation() {
	if [[ -n "${ARCHIVE_STAGE_PATH:-}" ]]; then rm -rf -- "$ARCHIVE_STAGE_PATH"; fi
	if [[ -n "${EXPORT_STAGE_PATH:-}" ]]; then rm -rf -- "$EXPORT_STAGE_PATH"; fi
	release_ios_build_locks
}
trap cleanup_build_operation EXIT

if [[ "$ACTION" == "export" ]]; then
	if [[ -n "${COCREATE_IOS_REMOTE_EXPORT_OPTIONS:-}" ]]; then
		echo "COCREATE_IOS_REMOTE_EXPORT_OPTIONS is only for the SSH build wrapper; set COCREATE_IOS_EXPORT_OPTIONS for a local export." >&2
		exit 2
	fi
	if [[ -z "${COCREATE_IOS_EXPORT_OPTIONS:-}" || ! -f "$COCREATE_IOS_EXPORT_OPTIONS" ]]; then
		echo "Set COCREATE_IOS_EXPORT_OPTIONS to an existing ExportOptions.plist file." >&2
		exit 1
	fi
	if [[ "$COCREATE_IOS_EXPORT_OPTIONS" != *.plist ]]; then echo "COCREATE_IOS_EXPORT_OPTIONS must point to an ExportOptions.plist file." >&2; exit 2; fi
	if [[ "$COCREATE_IOS_EXPORT_OPTIONS" != /* ]]; then COCREATE_IOS_EXPORT_OPTIONS="$PWD/$COCREATE_IOS_EXPORT_OPTIONS"; fi
	if [[ ! -d "$ARCHIVE_PATH" || ! -f "$ARCHIVE_PATH/Info.plist" ]]; then
		echo "The intended iOS archive is missing or invalid: $ARCHIVE_PATH" >&2
		exit 1
	fi
fi

bash "$SCRIPT_DIR/reset-build-outputs.sh" "$ACTION" "$DERIVED_DATA_PATH" \
	"$ARCHIVE_PATH" "${COCREATE_IOS_ARCHIVE_PATH:-}" "$EXPORT_PATH" "${COCREATE_IOS_EXPORT_PATH:-}" \
	"${ARCHIVE_STAGE_PATH:-}" "${EXPORT_STAGE_PATH:-}"

case "$ACTION" in
	simulator)
		xcodebuild "${PROJECT_ARGS[@]}" -scheme "$SCHEME" -configuration "$CONFIGURATION" -sdk iphonesimulator \
			-destination 'generic/platform=iOS Simulator' -derivedDataPath "$DERIVED_DATA_PATH" \
			"${BUILD_SETTINGS[@]}" build
		APP_PRODUCTS="$DERIVED_DATA_PATH/Build/Products/$CONFIGURATION-iphonesimulator"
		APP_PATHS=()
		for app_path in "$APP_PRODUCTS"/*.app; do [[ -d "$app_path" ]] && APP_PATHS+=("$app_path"); done
		if [[ ${#APP_PATHS[@]} -ne 1 ]]; then echo "Expected one simulator app bundle under $APP_PRODUCTS; found ${#APP_PATHS[@]}." >&2; exit 1; fi
		echo "Built iOS app: ${APP_PATHS[0]}"
		echo "IOS_ARTIFACT_PATH=${APP_PATHS[0]}"
		;;
	device)
		xcodebuild "${PROJECT_ARGS[@]}" -scheme "$SCHEME" -configuration "$CONFIGURATION" -sdk iphoneos \
			-destination 'generic/platform=iOS' -derivedDataPath "$DERIVED_DATA_PATH" \
			"${BUILD_SETTINGS[@]}" build
		APP_PRODUCTS="$DERIVED_DATA_PATH/Build/Products/$CONFIGURATION-iphoneos"
		APP_PATHS=()
		for app_path in "$APP_PRODUCTS"/*.app; do [[ -d "$app_path" ]] && APP_PATHS+=("$app_path"); done
		if [[ ${#APP_PATHS[@]} -ne 1 ]]; then echo "Expected one device app bundle under $APP_PRODUCTS; found ${#APP_PATHS[@]}." >&2; exit 1; fi
		echo "Built iOS app: ${APP_PATHS[0]}"
		echo "IOS_ARTIFACT_PATH=${APP_PATHS[0]}"
		;;
	archive)
		mkdir -p "$(dirname -- "$ARCHIVE_STAGE_PATH")"
		xcodebuild "${PROJECT_ARGS[@]}" -scheme "$SCHEME" -configuration "$CONFIGURATION" -sdk iphoneos \
			-destination 'generic/platform=iOS' -derivedDataPath "$DERIVED_DATA_PATH" -archivePath "$ARCHIVE_STAGE_PATH" \
			"${BUILD_SETTINGS[@]}" archive
		if [[ ! -d "$ARCHIVE_STAGE_PATH" || ! -f "$ARCHIVE_STAGE_PATH/Info.plist" ]]; then echo "Xcode completed without producing a valid archive: $ARCHIVE_STAGE_PATH" >&2; exit 1; fi
		mkdir -p "$(dirname -- "$ARCHIVE_PATH")"
		rm -rf -- "$ARCHIVE_PATH"
		mv -- "$ARCHIVE_STAGE_PATH" "$ARCHIVE_PATH"
		echo "iOS archive: $ARCHIVE_PATH"
		echo "IOS_ARTIFACT_PATH=$ARCHIVE_PATH"
		;;
	export)
		mkdir -p "$EXPORT_STAGE_PATH"
		xcodebuild -exportArchive -archivePath "$ARCHIVE_PATH" \
			-exportOptionsPlist "$COCREATE_IOS_EXPORT_OPTIONS" -exportPath "$EXPORT_STAGE_PATH"
		IPA_PATHS=()
		for ipa_path in "$EXPORT_STAGE_PATH"/*.ipa; do [[ -f "$ipa_path" ]] && IPA_PATHS+=("$ipa_path"); done
		if [[ ${#IPA_PATHS[@]} -ne 1 ]]; then echo "Expected one IPA from this export; found ${#IPA_PATHS[@]} under $EXPORT_STAGE_PATH." >&2; exit 1; fi
		mkdir -p "$EXPORT_PATH"
		IPA_PATH="$EXPORT_PATH/$(basename -- "${IPA_PATHS[0]}")"
		for previous_ipa in "$EXPORT_PATH"/*.ipa; do [[ -f "$previous_ipa" && "$previous_ipa" != "$IPA_PATH" ]] && rm -f -- "$previous_ipa"; done
		cp -p -- "${IPA_PATHS[0]}" "$IPA_PATH"
		echo "Exported iOS package: $IPA_PATH"
		echo "IOS_ARTIFACT_PATH=$IPA_PATH"
		;;
esac
