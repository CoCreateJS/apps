#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ACTION="${1:-archive}"
CONFIGURATION="${2:-}"
SCHEME="${COCREATE_IOS_SCHEME:-CoCreateApps}"
PACKAGE_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"

if [[ "$(uname -s)" == "Darwin" ]]; then
	exec bash "$SCRIPT_DIR/build-local.sh" "$ACTION" "$CONFIGURATION"
fi
if [[ -z "${COCREATE_IOS_SSH_HOST:-}" || -z "${COCREATE_IOS_REMOTE_DIR:-}" ]]; then
	echo "iOS builds require macOS or both COCREATE_IOS_SSH_HOST and COCREATE_IOS_REMOTE_DIR for a remote Mac." >&2
	exit 1
fi
if ! command -v rsync >/dev/null 2>&1; then echo "rsync is required to stage inputs and collect iOS artifacts." >&2; exit 1; fi

COCREATE_APPS_CONFIG="$(node "$PACKAGE_ROOT/scripts/config-path.mjs")"
export COCREATE_APPS_CONFIG
if [[ -n "${COCREATE_APPS_ASSETS:-}" && "$COCREATE_APPS_ASSETS" != /* ]]; then COCREATE_APPS_ASSETS="$PACKAGE_ROOT/$COCREATE_APPS_ASSETS"; fi
REMOTE_ROOT="$(node -e 'process.stdout.write(require("node:path").resolve(process.argv[1]))' "$COCREATE_IOS_REMOTE_DIR")"
RUN_ID="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
METADATA_SCRIPT="$SCRIPT_DIR/build-metadata.mjs"
build_path() { node -e 'process.stdout.write(JSON.parse(process.argv[1])[process.argv[2]])' "$1" "$2"; }
resolve_remote_path() { node -e 'process.stdout.write(require("node:path").resolve(process.argv[1], process.argv[2]))' "$1" "$2"; }
LOCAL_ASSET_STAGE=""
LOCAL_COLLECTION_DIR=""
LOCAL_TOOLCHAIN_DIR=""
REMOTE_OPERATION_DIR=""
REMOTE_OPERATION_CREATED=0
REMOTE_OUTPUT_DIR=""
cleanup_local() {
	if [[ -n "$LOCAL_ASSET_STAGE" ]]; then rm -rf -- "$LOCAL_ASSET_STAGE"; fi
	if [[ -n "$LOCAL_COLLECTION_DIR" ]]; then rm -rf -- "$LOCAL_COLLECTION_DIR"; fi
	if [[ -n "$LOCAL_TOOLCHAIN_DIR" ]]; then rm -rf -- "$LOCAL_TOOLCHAIN_DIR"; fi
	if [[ -n "$REMOTE_OUTPUT_DIR" ]]; then rm -rf -- "$REMOTE_OUTPUT_DIR"; fi
}
cleanup_remote() {
	if [[ "$REMOTE_OPERATION_CREATED" == 1 && -n "$REMOTE_OPERATION_DIR" ]]; then
		printf -v CLEANUP_COMMAND 'rm -rf -- %q' "$REMOTE_OPERATION_DIR"
		ssh "$COCREATE_IOS_SSH_HOST" "$CLEANUP_COMMAND" >/dev/null 2>&1 || true
	fi
}

if [[ "$ACTION" == "export" ]]; then
	if [[ -n "${COCREATE_IOS_EXPORT_OPTIONS:-}" && -n "${COCREATE_IOS_REMOTE_EXPORT_OPTIONS:-}" ]]; then
		echo "Set either COCREATE_IOS_EXPORT_OPTIONS (local plist) or COCREATE_IOS_REMOTE_EXPORT_OPTIONS (remote plist), not both." >&2
		exit 2
	fi
	if [[ -z "${COCREATE_IOS_EXPORT_OPTIONS:-}" && -z "${COCREATE_IOS_REMOTE_EXPORT_OPTIONS:-}" ]]; then
		echo "Set COCREATE_IOS_EXPORT_OPTIONS to a local plist or COCREATE_IOS_REMOTE_EXPORT_OPTIONS to a plist already on the Mac." >&2
		exit 1
	fi
	if [[ -n "${COCREATE_IOS_EXPORT_OPTIONS:-}" ]]; then
		if [[ "$COCREATE_IOS_EXPORT_OPTIONS" != /* ]]; then COCREATE_IOS_EXPORT_OPTIONS="$PACKAGE_ROOT/$COCREATE_IOS_EXPORT_OPTIONS"; fi
		if [[ ! -f "$COCREATE_IOS_EXPORT_OPTIONS" ]]; then echo "Local ExportOptions.plist does not exist: $COCREATE_IOS_EXPORT_OPTIONS" >&2; exit 1; fi
		if [[ "$COCREATE_IOS_EXPORT_OPTIONS" != *.plist ]]; then echo "COCREATE_IOS_EXPORT_OPTIONS must point to an ExportOptions.plist file." >&2; exit 2; fi
	fi
	if [[ -n "${COCREATE_IOS_REMOTE_EXPORT_OPTIONS:-}" && ( "$COCREATE_IOS_REMOTE_EXPORT_OPTIONS" != /* || "$COCREATE_IOS_REMOTE_EXPORT_OPTIONS" != *.plist ) ]]; then
		echo "COCREATE_IOS_REMOTE_EXPORT_OPTIONS must be an absolute remote .plist path." >&2
		exit 2
	fi
elif [[ -n "${COCREATE_IOS_REMOTE_EXPORT_OPTIONS:-}" ]]; then
	echo "COCREATE_IOS_REMOTE_EXPORT_OPTIONS is only valid for export actions." >&2
	exit 2
fi

if [[ -z "${COCREATE_APPS_ASSETS:-}" ]]; then
	INITIAL_PATHS="$(node "$METADATA_SCRIPT" --paths-config "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$REMOTE_ROOT" "$CONFIGURATION")"
	LOCAL_ASSET_STAGE="$(build_path "$INITIAL_PATHS" localStagingPath)"
	if [[ "$ACTION" == "export" ]]; then
		mkdir -p -- "$LOCAL_ASSET_STAGE"
		node -e 'const fs = require("node:fs"); const paths = JSON.parse(process.argv[1]); fs.writeFileSync(process.argv[2], JSON.stringify({ appId: paths.appId, name: paths.appId, version: paths.version, entry: "index.html" }));' \
			"$INITIAL_PATHS" "$LOCAL_ASSET_STAGE/app.json"
		COCREATE_APPS_ASSETS="$LOCAL_ASSET_STAGE"
	else
		COCREATE_APPS_ASSETS="$(node "$PACKAGE_ROOT/scripts/prepare.mjs" --config "$COCREATE_APPS_CONFIG" --output "$LOCAL_ASSET_STAGE")"
	fi
fi
if [[ "$COCREATE_APPS_ASSETS" != /* ]]; then COCREATE_APPS_ASSETS="$PACKAGE_ROOT/$COCREATE_APPS_ASSETS"; fi
if [[ ! -f "$COCREATE_APPS_ASSETS/app.json" ]]; then echo "Prepared iOS assets are missing app.json: $COCREATE_APPS_ASSETS" >&2; exit 1; fi
if [[ -n "$(find "$COCREATE_APPS_ASSETS" -type l -print -quit)" ]]; then echo "Prepared iOS web assets must not contain symbolic links." >&2; exit 1; fi
COCREATE_APPS_ASSETS="$(cd -- "$COCREATE_APPS_ASSETS" && pwd -P)"
BUILD_PATHS="$(node "$METADATA_SCRIPT" --paths "$COCREATE_APPS_ASSETS/app.json" "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$REMOTE_ROOT" "$CONFIGURATION")"
APP_ID="$(build_path "$BUILD_PATHS" appId)"
BUILD_ROOT="$(build_path "$BUILD_PATHS" buildRoot)"
IOS_LOCK_ROOT="$(build_path "$BUILD_PATHS" lockRoot)"
BUILD_CONFIGURATION="$(build_path "$BUILD_PATHS" configuration)"
DEFAULT_ARCHIVE_PATH="$(build_path "$BUILD_PATHS" archivePath)"
DEFAULT_EXPORT_PATH="$(build_path "$BUILD_PATHS" exportPath)"
LOCAL_COLLECTION_DIR="$BUILD_ROOT/remote-collection/$RUN_ID"
LOCAL_APP_ROOT="$(dirname -- "$COCREATE_APPS_CONFIG")"
REMOTE_APP_ROOT="$REMOTE_ROOT/applications/$APP_ID"
REMOTE_OPERATION_DIR="$REMOTE_APP_ROOT/.cocreate/ios-operations/$RUN_ID"
REMOTE_TOOLCHAIN="$REMOTE_OPERATION_DIR/toolchain"
REMOTE_ASSETS="$REMOTE_OPERATION_DIR/assets"
REMOTE_BUILD_DIR="$REMOTE_APP_ROOT/build/$APP_ID/ios"
REMOTE_DIST_DIR="$REMOTE_APP_ROOT/dist/ios"

REMOTE_ENV=(COCREATE_IOS_REMOTE_BUILD=1 "COCREATE_IOS_BUILD_DIR=$REMOTE_BUILD_DIR" "COCREATE_IOS_DIST_DIR=$REMOTE_DIST_DIR")
REMOTE_BUILD_PATHS="$(env "${REMOTE_ENV[@]}" node "$METADATA_SCRIPT" --paths "$COCREATE_APPS_ASSETS/app.json" "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$REMOTE_ROOT" "$CONFIGURATION")"
REMOTE_BUILD_ROOT="$(build_path "$REMOTE_BUILD_PATHS" buildRoot)"
REMOTE_DEFAULT_ARCHIVE_PATH="$(build_path "$REMOTE_BUILD_PATHS" archivePath)"
REMOTE_DEFAULT_EXPORT_PATH="$(build_path "$REMOTE_BUILD_PATHS" exportPath)"
source "$SCRIPT_DIR/build-lock.sh"
acquire_ios_build_lock "$BUILD_ROOT" "${COCREATE_IOS_ARCHIVE_PATH:-}" "${COCREATE_IOS_EXPORT_PATH:-}"
trap 'cleanup_local; cleanup_remote; release_ios_build_locks' EXIT

LOCAL_EXPORT_OPTIONS="${COCREATE_IOS_EXPORT_OPTIONS:-}"
REMOTE_EXPORT_OPTIONS="${COCREATE_IOS_REMOTE_EXPORT_OPTIONS:-}"
if [[ -n "$LOCAL_EXPORT_OPTIONS" ]]; then REMOTE_EXPORT_OPTIONS="$REMOTE_OPERATION_DIR/ExportOptions.plist"; fi
LOCAL_ASSET_DIGEST="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(process.argv[1])).digest("hex"))' "$COCREATE_APPS_ASSETS/app.json")"
PACKAGE_VERSION="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).version)' "$PACKAGE_ROOT/package.json")"

LOCAL_TOOLCHAIN_DIR="$(mktemp -d "${TMPDIR:-/tmp}/cocreate-apps-ios-toolchain.XXXXXX")"
mkdir -p "$LOCAL_TOOLCHAIN_DIR/toolchain"
mkdir -p "$LOCAL_TOOLCHAIN_DIR/toolchain/src/native"
for file in scripts/config-path.mjs scripts/stage-template.mjs scripts/web-manifest.mjs \
	scripts/ios/build-local.sh scripts/ios/build-lock.sh scripts/ios/build-metadata.mjs \
	scripts/ios/copy-assets.sh scripts/ios/prepare-icon.mjs scripts/ios/project.sh \
	scripts/ios/reset-build-outputs.sh; do
	mkdir -p "$LOCAL_TOOLCHAIN_DIR/toolchain/$(dirname -- "$file")"
	cp -p "$PACKAGE_ROOT/$file" "$LOCAL_TOOLCHAIN_DIR/toolchain/$file"
done
node "$PACKAGE_ROOT/scripts/stage-template.mjs" "$PACKAGE_ROOT/src/native/ios" "$LOCAL_TOOLCHAIN_DIR/toolchain/src/native/ios" \
	--exclude-dir DerivedData --exclude-dir .swiftpm --exclude-dir xcuserdata --exclude-dir Pods
rm -f -- "$LOCAL_TOOLCHAIN_DIR/toolchain/src/native/ios/README.md" "$LOCAL_TOOLCHAIN_DIR/toolchain/src/native/ios/.cocreate-template-files.json" \
	"$LOCAL_TOOLCHAIN_DIR/toolchain/src/native/ios/.DS_Store"

printf -v CREATE_OPERATION 'mkdir -p -- %q' "$REMOTE_OPERATION_DIR"
ssh "$COCREATE_IOS_SSH_HOST" "$CREATE_OPERATION"
REMOTE_OPERATION_CREATED=1
rsync -a --delete --protect-args -- "$LOCAL_TOOLCHAIN_DIR/toolchain/" "$COCREATE_IOS_SSH_HOST:$REMOTE_TOOLCHAIN/"
rsync -a --delete --protect-args -- "$COCREATE_APPS_ASSETS/" "$COCREATE_IOS_SSH_HOST:$REMOTE_ASSETS/"
if [[ -n "$LOCAL_EXPORT_OPTIONS" ]]; then rsync -a --protect-args -- "$LOCAL_EXPORT_OPTIONS" "$COCREATE_IOS_SSH_HOST:$REMOTE_EXPORT_OPTIONS"; fi

printf -v REMOTE_COMMAND 'bash -s -- %q %q %q %q %q %q %q %q %q %q %q %q %q %q %q %q %q' \
	"$REMOTE_ROOT" "$REMOTE_APP_ROOT" "$REMOTE_OPERATION_DIR" "$ACTION" "$SCHEME" \
	"${COCREATE_IOS_ARCHIVE_PATH:-}" "$REMOTE_EXPORT_OPTIONS" "${COCREATE_IOS_EXPORT_PATH:-}" "$REMOTE_ASSETS" \
	"${COCREATE_IOS_BUILD_NUMBER:-}" "$CONFIGURATION" "${COCREATE_IOS_DEVELOPMENT_TEAM:-}" \
	"${COCREATE_IOS_CODE_SIGN_STYLE:-}" "${COCREATE_IOS_CODE_SIGN_IDENTITY:-}" \
	"${COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER:-}" "$PACKAGE_VERSION" "$LOCAL_ASSET_DIGEST"
REMOTE_OUTPUT_DIR="$(mktemp -d "${TMPDIR:-/tmp}/cocreate-ios-remote-output.XXXXXX")"
REMOTE_STDOUT_FILE="$REMOTE_OUTPUT_DIR/stdout"
set +e
ssh "$COCREATE_IOS_SSH_HOST" "$REMOTE_COMMAND" < "$SCRIPT_DIR/build-remote.sh" | tee "$REMOTE_STDOUT_FILE"
REMOTE_PIPE_STATUS=("${PIPESTATUS[@]}")
set -e
if [[ "${REMOTE_PIPE_STATUS[1]}" != 0 ]]; then echo "Unable to preserve remote iOS build output (tee exit ${REMOTE_PIPE_STATUS[1]})." >&2; exit "${REMOTE_PIPE_STATUS[1]}"; fi
if [[ "${REMOTE_PIPE_STATUS[0]}" != 0 ]]; then echo "Remote iOS operation failed (exit ${REMOTE_PIPE_STATUS[0]})." >&2; exit "${REMOTE_PIPE_STATUS[0]}"; fi
ARTIFACT_PATHS=()
while IFS= read -r artifact_path; do ARTIFACT_PATHS+=("$artifact_path"); done < <(sed -n 's/^IOS_ARTIFACT_PATH=//p' "$REMOTE_STDOUT_FILE")
if [[ ${#ARTIFACT_PATHS[@]} -ne 1 ]]; then echo "Remote operation did not report exactly one artifact path." >&2; exit 1; fi
REMOTE_ARTIFACT_PATH="${ARTIFACT_PATHS[0]}"
case "$REMOTE_ARTIFACT_PATH" in "$REMOTE_BUILD_DIR/"*|"$REMOTE_DIST_DIR/"*) ;; *) echo "Remote artifact path is outside the application-owned iOS outputs." >&2; exit 1 ;; esac

case "$ACTION" in
	simulator|device)
		SDK_NAME=iphoneos; [[ "$ACTION" == simulator ]] && SDK_NAME=iphonesimulator
		EXPECTED_APP_PRODUCTS="$REMOTE_BUILD_ROOT/DerivedData/Build/Products/$BUILD_CONFIGURATION-$SDK_NAME/"
		case "$REMOTE_ARTIFACT_PATH" in "$EXPECTED_APP_PRODUCTS"*.app) ;; *) echo "Remote app bundle does not match this build's isolated products directory." >&2; exit 1 ;; esac
		[[ "$REMOTE_ARTIFACT_PATH" == *.app ]] || { echo "Remote app artifact is not an .app bundle." >&2; exit 1; }
		LOCAL_APP_DIR="$BUILD_ROOT/artifacts"; mkdir -p -- "$LOCAL_COLLECTION_DIR" "$LOCAL_APP_DIR"
		LOCAL_COLLECTED_APP="$LOCAL_COLLECTION_DIR/$(basename -- "$REMOTE_ARTIFACT_PATH")"
		rsync -a --protect-args -- "$COCREATE_IOS_SSH_HOST:$REMOTE_ARTIFACT_PATH" "$LOCAL_COLLECTION_DIR/"
		LOCAL_APP_PATH="$LOCAL_APP_DIR/$(basename -- "$REMOTE_ARTIFACT_PATH")"
		rm -rf -- "$LOCAL_APP_PATH"; mv -- "$LOCAL_COLLECTED_APP" "$LOCAL_APP_PATH"
		echo "Collected iOS app bundle: $LOCAL_APP_PATH"
		;;
	archive)
		EXPECTED_ARCHIVE_PATH="${COCREATE_IOS_ARCHIVE_PATH:-$REMOTE_DEFAULT_ARCHIVE_PATH}"
		[[ "$REMOTE_ARTIFACT_PATH" == "$EXPECTED_ARCHIVE_PATH" ]] || { echo "Remote archive path '$REMOTE_ARTIFACT_PATH' does not match requested archive '$EXPECTED_ARCHIVE_PATH'." >&2; exit 1; }
		LOCAL_ARTIFACT_PATH="$DEFAULT_ARCHIVE_PATH"
		if [[ -n "${COCREATE_IOS_ARCHIVE_PATH:-}" ]]; then
			LOCAL_RELATIVE="$(node -e 'process.stdout.write(require("node:path").relative(process.argv[1], process.argv[2]))' "$REMOTE_APP_ROOT" "$REMOTE_ARTIFACT_PATH")"
			LOCAL_ARTIFACT_PATH="$(resolve_remote_path "$LOCAL_APP_ROOT" "$LOCAL_RELATIVE")"
		fi
		mkdir -p -- "$LOCAL_COLLECTION_DIR/$(basename -- "$LOCAL_ARTIFACT_PATH")"
		rsync -a --delete --protect-args -- "$COCREATE_IOS_SSH_HOST:$REMOTE_ARTIFACT_PATH/" "$LOCAL_COLLECTION_DIR/$(basename -- "$LOCAL_ARTIFACT_PATH")/"
		mkdir -p -- "$(dirname -- "$LOCAL_ARTIFACT_PATH")"; rm -rf -- "$LOCAL_ARTIFACT_PATH"
		mv -- "$LOCAL_COLLECTION_DIR/$(basename -- "$LOCAL_ARTIFACT_PATH")" "$LOCAL_ARTIFACT_PATH"
		echo "Collected iOS archive: $LOCAL_ARTIFACT_PATH"
		;;
	export)
		EXPECTED_EXPORT_PATH="${COCREATE_IOS_EXPORT_PATH:-$REMOTE_DEFAULT_EXPORT_PATH}"
		case "$REMOTE_ARTIFACT_PATH" in "$EXPECTED_EXPORT_PATH"/*.ipa) ;; *) echo "Remote IPA is outside the requested export directory." >&2; exit 1 ;; esac
		LOCAL_ARTIFACT_PATH="$DEFAULT_EXPORT_PATH/$(basename -- "$REMOTE_ARTIFACT_PATH")"
		if [[ -n "${COCREATE_IOS_EXPORT_PATH:-}" ]]; then
			LOCAL_RELATIVE="$(node -e 'process.stdout.write(require("node:path").relative(process.argv[1], process.argv[2]))' "$REMOTE_APP_ROOT" "$REMOTE_ARTIFACT_PATH")"
			LOCAL_ARTIFACT_PATH="$(resolve_remote_path "$LOCAL_APP_ROOT" "$LOCAL_RELATIVE")"
		fi
		mkdir -p -- "$LOCAL_COLLECTION_DIR" "$(dirname -- "$LOCAL_ARTIFACT_PATH")"
		LOCAL_COLLECTED_IPA="$LOCAL_COLLECTION_DIR/$(basename -- "$REMOTE_ARTIFACT_PATH")"
		rsync -a --protect-args -- "$COCREATE_IOS_SSH_HOST:$REMOTE_ARTIFACT_PATH" "$LOCAL_COLLECTED_IPA"
		if [[ -z "${COCREATE_IOS_EXPORT_PATH:-}" ]]; then for previous_ipa in "$(dirname -- "$LOCAL_ARTIFACT_PATH")"/*.ipa; do [[ -f "$previous_ipa" ]] && rm -f -- "$previous_ipa"; done; fi
		mv -f -- "$LOCAL_COLLECTED_IPA" "$LOCAL_ARTIFACT_PATH"
		echo "Collected exported IPA: $LOCAL_ARTIFACT_PATH"
		;;
esac
