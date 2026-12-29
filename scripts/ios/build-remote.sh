#!/usr/bin/env bash
set -euo pipefail

REMOTE_ROOT="${1:?Remote workspace root is required}"
REMOTE_APP_ROOT="${2:?Remote application workspace is required}"
OPERATION_DIR="${3:?Remote operation directory is required}"
ACTION="${4:-archive}"
SCHEME="${5:-CoCreateApps}"
ARCHIVE_PATH="${6:-}"
EXPORT_OPTIONS="${7:-}"
EXPORT_PATH="${8:-}"
ASSETS="${9:?Prepared web assets are required}"
BUILD_NUMBER="${10:-}"
CONFIGURATION="${11:-}"
DEVELOPMENT_TEAM="${12:-}"
CODE_SIGN_STYLE="${13:-}"
CODE_SIGN_IDENTITY="${14:-}"
PROVISIONING_PROFILE_SPECIFIER="${15:-}"
PACKAGE_VERSION="${16:?Apps package version is required}"
ASSET_DIGEST="${17:?Prepared app metadata digest is required}"
TOOLCHAIN="$OPERATION_DIR/toolchain"
EXPECTED_ASSETS="$OPERATION_DIR/assets"

cleanup() {
	case "$OPERATION_DIR" in
		"$REMOTE_APP_ROOT"/.cocreate/ios-operations/*) rm -rf -- "$OPERATION_DIR" ;;
		*) echo "Refusing to clean an operation directory outside the application workspace." >&2 ;;
	esac
}
trap cleanup EXIT

case "$REMOTE_APP_ROOT" in "$REMOTE_ROOT"/applications/*) ;; *) echo "Remote application workspace is outside the configured remote workspace." >&2; exit 1 ;; esac
case "$OPERATION_DIR" in "$REMOTE_APP_ROOT"/.cocreate/ios-operations/*) ;; *) echo "Remote operation directory is outside its application workspace." >&2; exit 1 ;; esac
[[ -f "$TOOLCHAIN/scripts/ios/build-local.sh" && -f "$TOOLCHAIN/src/native/ios/CoCreateApps.xcodeproj/project.pbxproj" ]] || {
	echo "Transferred iOS toolchain is incomplete; refusing to build." >&2
	exit 1
}
[[ "$ASSETS" == "$EXPECTED_ASSETS" && -f "$ASSETS/app.json" ]] || {
	echo "Transferred prepared iOS assets are incomplete; refusing to build." >&2
	exit 1
}
ACTUAL_DIGEST="$(shasum -a 256 "$ASSETS/app.json" | awk '{print $1}')"
[[ "$ACTUAL_DIGEST" == "$ASSET_DIGEST" ]] || {
	echo "Transferred prepared application metadata digest does not match the staged input." >&2
	exit 1
}
EXPECTED_ASSETS_DIGEST="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).assetsSha256 || "")' "$ASSETS/app.json")"
if [[ -n "$EXPECTED_ASSETS_DIGEST" ]]; then
	ACTUAL_ASSETS_DIGEST="$(node - "$ASSETS" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = process.argv[2];
const files = [];
function walk(directory, prefix = '') {
	for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
		const name = prefix ? `${prefix}/${item.name}` : item.name;
		const absolute = path.join(directory, item.name);
		if (item.isSymbolicLink()) throw new Error(`Prepared iOS assets contain a symbolic link: ${name}`);
		if (item.isDirectory()) walk(absolute, name);
		else if (item.isFile() && name !== 'app.json') files.push([name, absolute]);
	}
}
walk(root);
const hash = crypto.createHash('sha256');
for (const [name, absolute] of files.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))
	hash.update(name).update('\0').update(fs.readFileSync(absolute));
process.stdout.write(hash.digest('hex'));
NODE
	)"
	[[ "$ACTUAL_ASSETS_DIGEST" == "$EXPECTED_ASSETS_DIGEST" ]] || {
		echo "Transferred prepared web assets do not match app.json assetsSha256." >&2
		exit 1
	}
fi

APP_ID="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).appId)' "$ASSETS/app.json")"
[[ "$REMOTE_APP_ROOT" == "$REMOTE_ROOT/applications/$APP_ID" ]] || {
	echo "Transferred app.json identity does not match its remote workspace." >&2
	exit 1
}
REMOTE_BUILD_DIR="$REMOTE_APP_ROOT/build/$APP_ID/ios"
REMOTE_DIST_DIR="$REMOTE_APP_ROOT/dist/ios"
for output in "$ARCHIVE_PATH" "$EXPORT_PATH"; do
	if [[ -n "$output" ]] && ! node -e '
const path = require("node:path");
const roots = [path.resolve(process.argv[1]), path.resolve(process.argv[2])];
const output = path.resolve(process.argv[3]);
if (!roots.some(root => { const relative = path.relative(root, output); return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); })) process.exit(1);
' "$REMOTE_BUILD_DIR" "$REMOTE_DIST_DIR" "$output"; then
		echo "Remote custom iOS outputs must be absolute paths under $REMOTE_BUILD_DIR or $REMOTE_DIST_DIR." >&2
		exit 1
	fi
done
if [[ "$ACTION" == "export" && ( "$EXPORT_OPTIONS" != /* || "$EXPORT_OPTIONS" != *.plist || ! -f "$EXPORT_OPTIONS" ) ]]; then
	echo "ExportOptions.plist is missing on the Mac build host: $EXPORT_OPTIONS" >&2
	exit 1
fi

echo "Using @cocreate/apps $PACKAGE_VERSION with prepared metadata $ASSET_DIGEST"
COCREATE_IOS_SCHEME="$SCHEME" COCREATE_IOS_ARCHIVE_PATH="$ARCHIVE_PATH" \
	COCREATE_IOS_EXPORT_OPTIONS="$EXPORT_OPTIONS" COCREATE_IOS_EXPORT_PATH="$EXPORT_PATH" \
	COCREATE_IOS_BUILD_NUMBER="$BUILD_NUMBER" COCREATE_IOS_DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM" \
	COCREATE_IOS_CODE_SIGN_STYLE="$CODE_SIGN_STYLE" COCREATE_IOS_CODE_SIGN_IDENTITY="$CODE_SIGN_IDENTITY" \
	COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER="$PROVISIONING_PROFILE_SPECIFIER" \
	COCREATE_IOS_REMOTE_BUILD=1 COCREATE_IOS_BUILD_DIR="$REMOTE_BUILD_DIR" \
	COCREATE_IOS_REMOTE_EXPORT_OPTIONS="" COCREATE_IOS_DIST_DIR="$REMOTE_DIST_DIR" COCREATE_APPS_ASSETS="$ASSETS" \
	bash "$TOOLCHAIN/scripts/ios/build-local.sh" "$ACTION" "$CONFIGURATION"
