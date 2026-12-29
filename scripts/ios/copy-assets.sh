#!/usr/bin/env bash
set -euo pipefail

SOURCE="${COCREATE_APPS_ASSETS:-}"
if [[ -z "$SOURCE" || ! -d "$SOURCE" || ! -f "$SOURCE/app.json" ]]; then
	echo "COCREATE_APPS_ASSETS must point to a prepared web directory containing app.json." >&2
	exit 1
fi
if [[ -n "$(find "$SOURCE" -type l -print -quit)" ]]; then
	echo "Prepared iOS web assets must not contain symbolic links." >&2
	exit 1
fi
if [[ -z "${TARGET_BUILD_DIR:-}" || -z "${UNLOCALIZED_RESOURCES_FOLDER_PATH:-}" ]]; then
	echo "Xcode did not provide the application resource destination." >&2
	exit 1
fi

DESTINATION="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/web"
rm -rf -- "$DESTINATION"
mkdir -p -- "$DESTINATION"
cp -R -- "$SOURCE/." "$DESTINATION/"
