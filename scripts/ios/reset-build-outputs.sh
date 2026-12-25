#!/usr/bin/env bash
set -euo pipefail

ACTION="${1:?Build action is required}"
DERIVED_DATA_PATH="${2:?DerivedData path is required}"
ARCHIVE_PATH="${3:?Default archive path is required}"
ARCHIVE_OVERRIDE="${4:-}"
EXPORT_PATH="${5:?Default export path is required}"
EXPORT_OVERRIDE="${6:-}"

case "$ACTION" in
	simulator|device) rm -rf -- "$DERIVED_DATA_PATH" ;;
	archive)
		rm -rf -- "$DERIVED_DATA_PATH"
		if [[ -z "$ARCHIVE_OVERRIDE" ]]; then rm -rf -- "$ARCHIVE_PATH"; fi
		;;
	export) if [[ -z "$EXPORT_OVERRIDE" ]]; then rm -rf -- "$EXPORT_PATH"; fi ;;
	*) echo "Unsupported iOS output reset action: $ACTION" >&2; exit 2 ;;
esac
