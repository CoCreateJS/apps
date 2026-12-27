#!/usr/bin/env bash
set -euo pipefail

REMOTE_REPO="${1:?Remote repository path is required}"
EXPECTED_REVISION="${2:?Expected source revision is required}"
MODE="${3:?Validation mode is required}"

case "$MODE" in
	swift5|strict5|swift6|optimized5) ;;
	*) echo "Unsupported remote validation mode: $MODE" >&2; exit 2 ;;
esac

if [[ ! -d "$REMOTE_REPO/.git" && ! -f "$REMOTE_REPO/.git" ]]; then
	echo "Remote iOS checkout does not exist: $REMOTE_REPO" >&2
	exit 1
fi
if ! ACTUAL_REVISION="$(git -C "$REMOTE_REPO" rev-parse HEAD 2>/dev/null)"; then
	echo "Remote iOS checkout is not a readable Git repository: $REMOTE_REPO" >&2
	exit 1
fi
if [[ "$ACTUAL_REVISION" != "$EXPECTED_REVISION" ]]; then
	echo "Remote iOS checkout revision mismatch: expected $EXPECTED_REVISION, found $ACTUAL_REVISION." >&2
	exit 1
fi
if [[ -n "$(git -C "$REMOTE_REPO" status --porcelain)" ]]; then
	echo "Remote iOS checkout has tracked or untracked changes: $REMOTE_REPO" >&2
	exit 1
fi

REQUIRED_FILES=(
	scripts/ios/validate-native.sh
	scripts/ios/validate-remote.sh
	src/native/ios/App/NativeAST.swift
	src/native/ios/App/NativeAuthorization.swift
	src/native/ios/App/NativeResponse.swift
	src/native/ios/App/NativeRequests.swift
	src/native/ios/App/NativeEvaluate.swift
	src/native/ios/App/NativeInvocationAdapter.m
	src/native/ios/App/NativeInvocationBridgingHeader.h
	test/ios-native-evaluator/NativeEvaluatorValidation.swift
	test/native-ast-conformance.json
	test/ios-native-authorization/NativeAuthorizationValidation.swift
	test/ios-native-requests/NativeRequestsValidation.swift
	test/ios-native-invocation/NativeInvocationValidation.m
	test/ios-native-invocation/NativeInvocationEvaluatorValidation.swift
)
for relative_path in "${REQUIRED_FILES[@]}"; do
	if [[ ! -f "$REMOTE_REPO/$relative_path" ]]; then
		echo "Remote iOS checkout is missing required validation input: $relative_path" >&2
		exit 1
	fi
done

if [[ "$(uname -s)" != Darwin ]]; then
	echo "Remote Apple-native validation requires a macOS host." >&2
	exit 2
fi
if ! command -v xcrun >/dev/null 2>&1; then
	echo "Remote Apple-native validation requires xcrun from a selected Xcode installation." >&2
	exit 2
fi

exec bash "$REMOTE_REPO/scripts/ios/validate-native.sh" "$MODE"
