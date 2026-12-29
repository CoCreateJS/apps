#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ACTION="${1:-archive}"
CONFIGURATION="${2:-}"
SCHEME="${COCREATE_IOS_SCHEME:-CoCreateApps}"

if [[ "$(uname -s)" == "Darwin" ]]; then
	exec bash "$SCRIPT_DIR/build-local.sh" "$ACTION" "$CONFIGURATION"
fi

if [[ -z "${COCREATE_IOS_SSH_HOST:-}" || -z "${COCREATE_IOS_REMOTE_DIR:-}" ]]; then
	echo "iOS builds require macOS or both COCREATE_IOS_SSH_HOST and COCREATE_IOS_REMOTE_DIR for a remote Mac." >&2
	exit 1
fi

REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
COCREATE_APPS_CONFIG="$(node "$REPO_ROOT/scripts/config-path.mjs")"
export COCREATE_APPS_CONFIG
if [[ -n "${COCREATE_APPS_ASSETS:-}" && "$COCREATE_APPS_ASSETS" != /* ]]; then
	COCREATE_APPS_ASSETS="$REPO_ROOT/$COCREATE_APPS_ASSETS"
fi
REMOTE_REPO="$(node -e 'process.stdout.write(require("node:path").resolve(process.argv[1]))' "$COCREATE_IOS_REMOTE_DIR")"
if ! command -v rsync >/dev/null 2>&1; then echo "rsync is required to stage inputs and collect iOS artifacts." >&2; exit 1; fi
if ! REVISION="$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null)" || [[ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]]; then
	echo "Remote builds require committed source and a clean local checkout." >&2
	exit 1
fi

RUN_ID="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
METADATA_SCRIPT="$SCRIPT_DIR/build-metadata.mjs"
build_path() { node -e 'process.stdout.write(JSON.parse(process.argv[1])[process.argv[2]])' "$1" "$2"; }
remote_path() { node -e 'const path=require("node:path");process.stdout.write(path.resolve(process.argv[1],path.relative(process.argv[2],process.argv[3])))' "$REMOTE_REPO" "$REPO_ROOT" "$1"; }
LOCAL_ASSET_STAGE=""
LOCAL_COLLECTION_DIR=""
REMOTE_OPERATION_DIR=""
REMOTE_OPERATION_CREATED=0
REMOTE_OUTPUT_DIR=""
cleanup_local_assets() {
	if [[ -n "$LOCAL_ASSET_STAGE" ]]; then rm -rf -- "$LOCAL_ASSET_STAGE"; fi
	if [[ -n "$LOCAL_COLLECTION_DIR" ]]; then rm -rf -- "$LOCAL_COLLECTION_DIR"; fi
	if [[ -n "$REMOTE_OUTPUT_DIR" ]]; then rm -rf -- "$REMOTE_OUTPUT_DIR"; fi
}
cleanup_remote_operation() {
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
		if [[ "$COCREATE_IOS_EXPORT_OPTIONS" != /* ]]; then COCREATE_IOS_EXPORT_OPTIONS="$REPO_ROOT/$COCREATE_IOS_EXPORT_OPTIONS"; fi
		if [[ ! -f "$COCREATE_IOS_EXPORT_OPTIONS" ]]; then echo "Local ExportOptions.plist does not exist: $COCREATE_IOS_EXPORT_OPTIONS" >&2; exit 1; fi
		if [[ "$COCREATE_IOS_EXPORT_OPTIONS" != *.plist ]]; then echo "COCREATE_IOS_EXPORT_OPTIONS must point to an ExportOptions.plist file." >&2; exit 2; fi
	fi
	if [[ -n "${COCREATE_IOS_REMOTE_EXPORT_OPTIONS:-}" && "$COCREATE_IOS_REMOTE_EXPORT_OPTIONS" != /* ]]; then
		echo "COCREATE_IOS_REMOTE_EXPORT_OPTIONS must be an absolute path on the Mac build host." >&2
		exit 2
	fi
	if [[ -n "${COCREATE_IOS_REMOTE_EXPORT_OPTIONS:-}" && "$COCREATE_IOS_REMOTE_EXPORT_OPTIONS" != *.plist ]]; then
		echo "COCREATE_IOS_REMOTE_EXPORT_OPTIONS must point to an ExportOptions.plist file." >&2
		exit 2
	fi
elif [[ -n "${COCREATE_IOS_REMOTE_EXPORT_OPTIONS:-}" ]]; then
	echo "COCREATE_IOS_REMOTE_EXPORT_OPTIONS is only valid for export actions." >&2
	exit 2
fi

if [[ "$ACTION" == "export" && -n "${COCREATE_APPS_ASSETS:-}" ]]; then
	BUILD_PATHS="$(node "$METADATA_SCRIPT" --paths "$COCREATE_APPS_ASSETS/app.json" "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$REMOTE_REPO" "$CONFIGURATION")"
elif [[ "$ACTION" == "export" ]]; then
	BUILD_PATHS="$(node "$METADATA_SCRIPT" --paths-config "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$REMOTE_REPO" "$CONFIGURATION")"
elif [[ -z "${COCREATE_APPS_ASSETS:-}" ]]; then
	BUILD_PATHS="$(node "$METADATA_SCRIPT" --paths-config "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$REMOTE_REPO" "$CONFIGURATION")"
	LOCAL_ASSET_STAGE="$(build_path "$BUILD_PATHS" localStagingPath)"
	COCREATE_APPS_ASSETS="$(cd -- "$REPO_ROOT" && node scripts/prepare.mjs --config "$COCREATE_APPS_CONFIG" --output "$LOCAL_ASSET_STAGE")"
else
	BUILD_PATHS="$(node "$METADATA_SCRIPT" --paths "$COCREATE_APPS_ASSETS/app.json" "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$REMOTE_REPO" "$CONFIGURATION")"
fi

BUILD_ROOT="$(build_path "$BUILD_PATHS" buildRoot)"
IOS_LOCK_ROOT="$(build_path "$BUILD_PATHS" lockRoot)"
LOCAL_COLLECTION_DIR="$BUILD_ROOT/remote-collection/$RUN_ID"
REMOTE_OPERATION_DIR="$(build_path "$BUILD_PATHS" remoteStageRoot)"
BUILD_CONFIGURATION="$(build_path "$BUILD_PATHS" configuration)"
DEFAULT_ARCHIVE_PATH="$(build_path "$BUILD_PATHS" archivePath)"
DEFAULT_EXPORT_PATH="$(build_path "$BUILD_PATHS" exportPath)"
if [[ -n "${COCREATE_APPS_ASSETS:-}" ]]; then
	REMOTE_BUILD_PATHS="$(COCREATE_IOS_REMOTE_BUILD=1 node "$METADATA_SCRIPT" --paths "$COCREATE_APPS_ASSETS/app.json" "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$REMOTE_REPO" "$CONFIGURATION")"
else
	REMOTE_BUILD_PATHS="$(COCREATE_IOS_REMOTE_BUILD=1 node "$METADATA_SCRIPT" --paths-config "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$REMOTE_REPO" "$CONFIGURATION")"
fi
REMOTE_DEFAULT_ARCHIVE_PATH="$(build_path "$REMOTE_BUILD_PATHS" archivePath)"
REMOTE_DEFAULT_EXPORT_PATH="$(build_path "$REMOTE_BUILD_PATHS" exportPath)"
source "$SCRIPT_DIR/build-lock.sh"
acquire_ios_build_lock "$BUILD_ROOT" "${COCREATE_IOS_ARCHIVE_PATH:-}" "${COCREATE_IOS_EXPORT_PATH:-}"
trap 'cleanup_local_assets; cleanup_remote_operation; release_ios_build_locks' EXIT

REMOTE_ASSETS=""
REMOTE_EXPORT_OPTIONS="${COCREATE_IOS_REMOTE_EXPORT_OPTIONS:-}"
REMOTE_CONFIG_PATH=""
if [[ "$ACTION" == "export" && -z "${COCREATE_APPS_ASSETS:-}" ]]; then
	REMOTE_CONFIG_PATH="$REMOTE_OPERATION_DIR/application-CoCreate.config.js"
fi
if [[ -n "${COCREATE_APPS_ASSETS:-}" ]]; then
	if [[ "$COCREATE_APPS_ASSETS" != /* ]]; then COCREATE_APPS_ASSETS="$REPO_ROOT/$COCREATE_APPS_ASSETS"; fi
	if [[ ! -f "$COCREATE_APPS_ASSETS/app.json" ]]; then echo "Prepared app assets are missing app.json." >&2; exit 1; fi
	COCREATE_APPS_ASSETS="$(cd -- "$COCREATE_APPS_ASSETS" && pwd -P)"
	REMOTE_ASSETS="$(build_path "$BUILD_PATHS" remoteAssetsPath)"
fi
if [[ "$ACTION" == "export" && -n "${COCREATE_IOS_EXPORT_OPTIONS:-}" ]]; then
	REMOTE_EXPORT_OPTIONS="$REMOTE_OPERATION_DIR/ExportOptions.plist"
fi
if [[ -n "$REMOTE_ASSETS" || -n "$REMOTE_CONFIG_PATH" || ( "$ACTION" == "export" && -n "${COCREATE_IOS_EXPORT_OPTIONS:-}" ) ]]; then
	printf -v CREATE_OPERATION 'mkdir -p -- %q' "$REMOTE_OPERATION_DIR"
	ssh "$COCREATE_IOS_SSH_HOST" "$CREATE_OPERATION"
	REMOTE_OPERATION_CREATED=1
	if [[ -n "$REMOTE_ASSETS" ]]; then rsync -a --delete --protect-args -- "$COCREATE_APPS_ASSETS/" "$COCREATE_IOS_SSH_HOST:$REMOTE_ASSETS/"; fi
	if [[ -n "$REMOTE_CONFIG_PATH" ]]; then rsync -a --protect-args -- "$COCREATE_APPS_CONFIG" "$COCREATE_IOS_SSH_HOST:$REMOTE_CONFIG_PATH"; fi
	if [[ "$ACTION" == "export" && -n "${COCREATE_IOS_EXPORT_OPTIONS:-}" ]]; then
		rsync -a --protect-args -- "$COCREATE_IOS_EXPORT_OPTIONS" "$COCREATE_IOS_SSH_HOST:$REMOTE_EXPORT_OPTIONS"
	fi
fi

printf -v REMOTE_COMMAND 'bash -s -- %q %q %q %q %q %q %q %q %q %q %q %q %q %q %q %q' \
	"$REMOTE_REPO" "$ACTION" "$SCHEME" \
	"${COCREATE_IOS_ARCHIVE_PATH:-}" "$REMOTE_EXPORT_OPTIONS" \
	"${COCREATE_IOS_EXPORT_PATH:-}" "$REVISION" "$REMOTE_ASSETS" "${COCREATE_IOS_BUILD_NUMBER:-}" "$CONFIGURATION" \
	"${COCREATE_IOS_DEVELOPMENT_TEAM:-}" "${COCREATE_IOS_CODE_SIGN_STYLE:-}" \
	"${COCREATE_IOS_CODE_SIGN_IDENTITY:-}" "${COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER:-}" "$REMOTE_OPERATION_DIR" "$REMOTE_CONFIG_PATH"
REMOTE_OUTPUT_DIR="$(mktemp -d "${TMPDIR:-/tmp}/cocreate-ios-remote-output.XXXXXX")"
REMOTE_STDOUT_FILE="$REMOTE_OUTPUT_DIR/stdout"
set +e
ssh "$COCREATE_IOS_SSH_HOST" "$REMOTE_COMMAND" < "$SCRIPT_DIR/build-remote.sh" | tee "$REMOTE_STDOUT_FILE"
REMOTE_PIPE_STATUS=("${PIPESTATUS[@]}")
set -e
REMOTE_STATUS="${REMOTE_PIPE_STATUS[0]}"
TEE_STATUS="${REMOTE_PIPE_STATUS[1]}"
if [[ "$TEE_STATUS" != 0 ]]; then
	echo "Unable to preserve remote iOS build output (tee exit $TEE_STATUS)." >&2
	exit "$TEE_STATUS"
fi
if [[ "$REMOTE_STATUS" != 0 ]]; then
	echo "Remote iOS operation failed (exit $REMOTE_STATUS)." >&2
	exit "$REMOTE_STATUS"
fi
ARTIFACT_PATHS=()
while IFS= read -r artifact_path; do ARTIFACT_PATHS+=("$artifact_path"); done < <(sed -n 's/^IOS_ARTIFACT_PATH=//p' "$REMOTE_STDOUT_FILE")
if [[ ${#ARTIFACT_PATHS[@]} -ne 1 ]]; then echo "Remote operation did not report exactly one artifact path." >&2; exit 1; fi
REMOTE_ARTIFACT_PATH="${ARTIFACT_PATHS[0]}"
case "$REMOTE_ARTIFACT_PATH" in
	"$REMOTE_REPO/build/ios/"*|"$REMOTE_REPO/dist/ios/"*) ;;
	*) echo "Remote artifact path is outside the allowed iOS output directories." >&2; exit 1 ;;
esac
RELATIVE_ARTIFACT_PATH="${REMOTE_ARTIFACT_PATH#"$REMOTE_REPO"/}"
case "/$RELATIVE_ARTIFACT_PATH/" in */../*|*/./*) echo "Remote artifact path contains traversal segments." >&2; exit 1 ;; esac
case "$ACTION" in
	simulator|device)
		SDK_NAME="iphoneos"
		[[ "$ACTION" == simulator ]] && SDK_NAME="iphonesimulator"
		EXPECTED_APP_PRODUCTS="$REMOTE_REPO/build/ios/apps/$(build_path "$BUILD_PATHS" appId)/$(build_path "$BUILD_PATHS" version)/build-$(build_path "$BUILD_PATHS" buildNumber)/$BUILD_CONFIGURATION/$(build_path "$BUILD_PATHS" destination)/DerivedData/Build/Products/$BUILD_CONFIGURATION-$SDK_NAME/"
		case "$REMOTE_ARTIFACT_PATH" in "$EXPECTED_APP_PRODUCTS"*.app) ;; *) echo "Remote app bundle does not match this build's isolated products directory." >&2; exit 1 ;; esac
		[[ "$REMOTE_ARTIFACT_PATH" == *.app ]] || { echo "Remote app artifact is not an .app bundle." >&2; exit 1; }
		;;
	archive)
		EXPECTED_ARCHIVE_PATH="${COCREATE_IOS_ARCHIVE_PATH:-$(remote_path "$REMOTE_DEFAULT_ARCHIVE_PATH")}"
		[[ "$REMOTE_ARTIFACT_PATH" == "$EXPECTED_ARCHIVE_PATH" ]] || { echo "Remote archive path '$REMOTE_ARTIFACT_PATH' does not match requested archive '$EXPECTED_ARCHIVE_PATH'." >&2; exit 1; }
		;;
	export)
		EXPECTED_EXPORT_PATH="${COCREATE_IOS_EXPORT_PATH:-$(remote_path "$REMOTE_DEFAULT_EXPORT_PATH")}"
		case "$REMOTE_ARTIFACT_PATH" in "$EXPECTED_EXPORT_PATH"/*.ipa) ;; *) echo "Remote IPA is outside the requested export directory." >&2; exit 1 ;; esac
		;;
esac
if [[ "$ACTION" == archive && -z "${COCREATE_IOS_ARCHIVE_PATH:-}" ]]; then
	LOCAL_ARTIFACT_PATH="$DEFAULT_ARCHIVE_PATH"
elif [[ "$ACTION" == export && -z "${COCREATE_IOS_EXPORT_PATH:-}" ]]; then
	LOCAL_ARTIFACT_PATH="$DEFAULT_EXPORT_PATH/$(basename -- "$REMOTE_ARTIFACT_PATH")"
else
	LOCAL_ARTIFACT_PATH="$REPO_ROOT/$RELATIVE_ARTIFACT_PATH"
fi

case "$ACTION" in
	simulator|device)
		LOCAL_APP_DIR="$BUILD_ROOT/artifacts"
		mkdir -p -- "$LOCAL_COLLECTION_DIR" "$LOCAL_APP_DIR"
		LOCAL_COLLECTED_APP="$LOCAL_COLLECTION_DIR/$(basename -- "$REMOTE_ARTIFACT_PATH")"
		rsync -a --protect-args -- "$COCREATE_IOS_SSH_HOST:$REMOTE_ARTIFACT_PATH" "$LOCAL_COLLECTION_DIR/"
		LOCAL_APP_PATH="$LOCAL_APP_DIR/$(basename -- "$REMOTE_ARTIFACT_PATH")"
		rm -rf -- "$LOCAL_APP_PATH"
		mv -- "$LOCAL_COLLECTED_APP" "$LOCAL_APP_PATH"
		echo "Collected iOS app bundle: $LOCAL_APP_PATH"
		;;
	archive)
		mkdir -p -- "$LOCAL_COLLECTION_DIR/$(basename -- "$LOCAL_ARTIFACT_PATH")"
		rsync -a --delete --protect-args -- "$COCREATE_IOS_SSH_HOST:$REMOTE_ARTIFACT_PATH/" "$LOCAL_COLLECTION_DIR/$(basename -- "$LOCAL_ARTIFACT_PATH")/"
		mkdir -p -- "$(dirname -- "$LOCAL_ARTIFACT_PATH")"
		rm -rf -- "$LOCAL_ARTIFACT_PATH"
		mv -- "$LOCAL_COLLECTION_DIR/$(basename -- "$LOCAL_ARTIFACT_PATH")" "$LOCAL_ARTIFACT_PATH"
		echo "Collected iOS archive: $LOCAL_ARTIFACT_PATH"
		;;
	export)
		mkdir -p -- "$LOCAL_COLLECTION_DIR" "$(dirname -- "$LOCAL_ARTIFACT_PATH")"
		LOCAL_COLLECTED_IPA="$LOCAL_COLLECTION_DIR/$(basename -- "$REMOTE_ARTIFACT_PATH")"
		rsync -a --protect-args -- "$COCREATE_IOS_SSH_HOST:$REMOTE_ARTIFACT_PATH" "$LOCAL_COLLECTED_IPA"
		if [[ -z "${COCREATE_IOS_EXPORT_PATH:-}" ]]; then
			for previous_ipa in "$(dirname -- "$LOCAL_ARTIFACT_PATH")"/*.ipa; do [[ -f "$previous_ipa" ]] && rm -f -- "$previous_ipa"; done
		fi
		mv -f -- "$LOCAL_COLLECTED_IPA" "$LOCAL_ARTIFACT_PATH"
		echo "Collected exported IPA: $LOCAL_ARTIFACT_PATH"
		;;
esac
