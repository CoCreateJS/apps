#!/usr/bin/env bash
set -euo pipefail

ACTION="${1:?Build action is required}"
DERIVED_DATA_PATH="${2:?DerivedData path is required}"
ARCHIVE_PATH="${3:?Default archive path is required}"
ARCHIVE_OVERRIDE="${4:-}"
EXPORT_PATH="${5:?Default export path is required}"
EXPORT_OVERRIDE="${6:-}"
ARCHIVE_STAGE_PATH="${7:-}"
EXPORT_STAGE_PATH="${8:-}"

case "$ACTION" in
	simulator|device) rm -rf -- "$DERIVED_DATA_PATH" ;;
	archive)
		rm -rf -- "$DERIVED_DATA_PATH"
		if [[ -n "$ARCHIVE_STAGE_PATH" ]]; then rm -rf -- "$ARCHIVE_STAGE_PATH"; fi
		if [[ -z "$ARCHIVE_OVERRIDE" ]]; then rm -rf -- "$ARCHIVE_PATH"; fi
		;;
	export)
		if [[ -n "$EXPORT_STAGE_PATH" ]]; then rm -rf -- "$EXPORT_STAGE_PATH"; fi
		;;
	*) echo "Unsupported iOS output reset action: $ACTION" >&2; exit 2 ;;
esac
