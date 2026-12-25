#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ACTION="${1:-archive}"
CONFIGURATION="${2:-}"
SCHEME="${COCREATE_IOS_SCHEME:-CoCreateApps}"

if [[ "$(uname -s)" == "Darwin" ]]; then
	exec bash "$SCRIPT_DIR/build-local.sh" "$ACTION" "$CONFIGURATION"
fi

if [[ -z "${COCREATE_IOS_SSH_HOST:-}" ]]; then
	echo "iOS builds require macOS. Set COCREATE_IOS_SSH_HOST and COCREATE_IOS_REMOTE_DIR to use a remote Mac host." >&2
	exit 1
fi
if [[ -z "${COCREATE_IOS_REMOTE_DIR:-}" ]]; then
	echo "Set COCREATE_IOS_REMOTE_DIR to the CoCreate-apps checkout path on the Mac build host." >&2
	exit 1
fi

REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
if ! command -v rsync >/dev/null 2>&1; then echo "rsync is required to collect remote artifacts." >&2; exit 1; fi
if ! REVISION="$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null)" || [[ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]]; then
 echo "Remote builds require committed source and a clean local checkout." >&2; exit 1
fi
RUN_ID="$(node -e 'process.stdout.write(require("node:crypto").randomUUID())')"
METADATA_SCRIPT="$SCRIPT_DIR/build-metadata.mjs"
build_path() { node -e 'process.stdout.write(JSON.parse(process.argv[1])[process.argv[2]])' "$1" "$2"; }
LOCAL_ASSET_STAGE=""
cleanup_local_assets() { if [[ -n "$LOCAL_ASSET_STAGE" ]]; then rm -rf -- "$LOCAL_ASSET_STAGE"; fi; }
if [[ "$ACTION" == "export" ]]; then
	BUILD_PATHS="$(node "$METADATA_SCRIPT" --paths-config "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$COCREATE_IOS_REMOTE_DIR" "$CONFIGURATION")"
elif [[ -z "${COCREATE_APPS_ASSETS:-}" ]]; then
	BUILD_PATHS="$(node "$METADATA_SCRIPT" --paths-config "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$COCREATE_IOS_REMOTE_DIR" "$CONFIGURATION")"
	(cd -- "$REPO_ROOT" && npm run build:native)
	LOCAL_ASSET_STAGE="$(build_path "$BUILD_PATHS" localStagingPath)"
	COCREATE_APPS_ASSETS="$(cd -- "$REPO_ROOT" && node scripts/prepare.mjs --output "$LOCAL_ASSET_STAGE")"
else
	if [[ "$COCREATE_APPS_ASSETS" != /* ]]; then COCREATE_APPS_ASSETS="$REPO_ROOT/$COCREATE_APPS_ASSETS"; fi
	BUILD_PATHS="$(node "$METADATA_SCRIPT" --paths "$COCREATE_APPS_ASSETS/app.json" "$ACTION" "${COCREATE_IOS_BUILD_NUMBER:-}" "$RUN_ID" "$COCREATE_IOS_REMOTE_DIR" "$CONFIGURATION")"
fi
BUILD_ROOT="$(build_path "$BUILD_PATHS" buildRoot)"
source "$SCRIPT_DIR/build-lock.sh"
acquire_ios_build_lock "$BUILD_ROOT" "${COCREATE_IOS_ARCHIVE_PATH:-}" "${COCREATE_IOS_EXPORT_PATH:-}"
trap 'cleanup_local_assets; for lock_path in "${IOS_BUILD_LOCK_PATHS[@]}"; do rmdir -- "$lock_path" 2>/dev/null || true; done' EXIT
REMOTE_ASSETS=""
if [[ -n "${COCREATE_APPS_ASSETS:-}" ]]; then
	if [[ "$COCREATE_APPS_ASSETS" != /* ]]; then COCREATE_APPS_ASSETS="$REPO_ROOT/$COCREATE_APPS_ASSETS"; fi
 if [[ ! -f "$COCREATE_APPS_ASSETS/app.json" ]]; then echo "Prepared app assets are missing app.json." >&2; exit 1; fi
	COCREATE_APPS_ASSETS="$(cd -- "$COCREATE_APPS_ASSETS" && pwd -P)"
 REMOTE_ASSETS="$(build_path "$BUILD_PATHS" remoteAssetsPath)"
 printf -v CREATE_ASSETS 'mkdir -p -- %q' "$REMOTE_ASSETS"
 ssh "$COCREATE_IOS_SSH_HOST" "$CREATE_ASSETS"
 rsync -a --delete --protect-args -- "$COCREATE_APPS_ASSETS/" "$COCREATE_IOS_SSH_HOST:$REMOTE_ASSETS/"
fi
printf -v REMOTE_COMMAND 'bash -s -- %q %q %q %q %q %q %q %q %q %q %q %q %q %q' \
 "$COCREATE_IOS_REMOTE_DIR" "$ACTION" "$SCHEME" \
 "${COCREATE_IOS_ARCHIVE_PATH:-}" "${COCREATE_IOS_EXPORT_OPTIONS:-}" \
 "${COCREATE_IOS_EXPORT_PATH:-}" "$REVISION" "$REMOTE_ASSETS" "${COCREATE_IOS_BUILD_NUMBER:-}" "$CONFIGURATION" \
 "${COCREATE_IOS_DEVELOPMENT_TEAM:-}" "${COCREATE_IOS_CODE_SIGN_STYLE:-}" \
 "${COCREATE_IOS_CODE_SIGN_IDENTITY:-}" "${COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER:-}"
ssh "$COCREATE_IOS_SSH_HOST" "$REMOTE_COMMAND" < "$SCRIPT_DIR/build-remote.sh"
mkdir -p "$REPO_ROOT/build/ios"
rsync -a --protect-args -- "$COCREATE_IOS_SSH_HOST:$COCREATE_IOS_REMOTE_DIR/build/ios/" "$REPO_ROOT/build/ios/"
echo "Collected iOS artifacts under $REPO_ROOT/build/ios."
