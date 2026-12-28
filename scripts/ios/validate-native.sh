#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
MODE="${1:-swift5}"
if [[ $# -gt 1 ]]; then
	echo "Usage: npm run apps:ios:validate -- [swift5|strict5|swift6|optimized5]" >&2
	exit 2
fi

SWIFT_FLAGS=(-swift-version 5)
case "$MODE" in
	swift5) ;;
	strict5) SWIFT_FLAGS+=(-strict-concurrency=complete) ;;
	swift6)
		SWIFT_FLAGS=(-swift-version 6)
		;;
	optimized5) SWIFT_FLAGS+=(-O) ;;
	*)
		echo "Unknown validation mode '$MODE'. Choose swift5, strict5, swift6, or optimized5." >&2
		exit 2
		;;
esac

if [[ "$(uname -s)" != Darwin ]]; then
	SSH_HOST="${COCREATE_IOS_SSH_HOST:-}"
	REMOTE_DIR="${COCREATE_IOS_REMOTE_DIR:-}"
	if [[ -z "$SSH_HOST" && -z "$REMOTE_DIR" ]]; then
		echo "Apple-native validation requires macOS or both COCREATE_IOS_SSH_HOST and COCREATE_IOS_REMOTE_DIR for a remote Mac." >&2
		exit 2
	fi
	if [[ -z "$SSH_HOST" || -z "$REMOTE_DIR" ]]; then
		echo "Remote iOS validation requires both COCREATE_IOS_SSH_HOST and COCREATE_IOS_REMOTE_DIR." >&2
		exit 2
	fi
	if ! command -v ssh >/dev/null 2>&1; then
		echo "ssh is required for remote Apple-native validation." >&2
		exit 2
	fi
	if ! REVISION="$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null)" || [[ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]]; then
		echo "Remote validation requires a committed source revision and a clean local checkout." >&2
		exit 2
	fi
	REMOTE_REPO="$(node -e 'process.stdout.write(require("node:path").resolve(process.argv[1]))' "$REMOTE_DIR")"
	printf -v REMOTE_COMMAND 'bash -s -- %q %q %q' "$REMOTE_REPO" "$REVISION" "$MODE"
	printf 'Running Apple-native validation on %s at %s (%s)\n' "$SSH_HOST" "$REVISION" "$MODE"
	ssh "$SSH_HOST" "$REMOTE_COMMAND" < "$SCRIPT_DIR/validate-remote.sh"
	exit $?
fi

if ! command -v xcrun >/dev/null 2>&1; then
	echo "Apple-native validation requires xcrun from a selected Xcode installation." >&2
	exit 2
fi

if [[ "$MODE" != swift6 ]]; then
	if ! SWIFT_VERSION_OUTPUT="$(xcrun --sdk macosx swiftc --version)"; then
		printf '%s\n' "$SWIFT_VERSION_OUTPUT" >&2
		echo "Unable to query the selected Apple Swift compiler." >&2
		exit 2
	fi
fi
if [[ "$MODE" == swift6 ]]; then
	if ! SWIFT_VERSION_OUTPUT="$(xcrun --sdk macosx swiftc --version)"; then
		printf '%s\n' "$SWIFT_VERSION_OUTPUT" >&2
		echo "Unable to query the selected Apple Swift compiler." >&2
		exit 2
	fi
	SWIFT_MAJOR="$(printf '%s\n' "$SWIFT_VERSION_OUTPUT" | sed -nE 's/.*Swift version ([0-9]+)\..*/\1/p' | head -n 1)"
	if [[ ! "$SWIFT_MAJOR" =~ ^[0-9]+$ || "$SWIFT_MAJOR" -lt 6 ]]; then
		printf '%s\n' "$SWIFT_VERSION_OUTPUT"
		echo "Swift 6 validation was requested, but the selected Apple compiler is not Swift 6 or newer." >&2
		exit 2
	fi
fi
printf 'Apple-native validation mode: %s\n%s\n' "$MODE" "$(printf '%s\n' "$SWIFT_VERSION_OUTPUT" | head -n 1)"

TEMP_ROOT="${TMPDIR:-/tmp}"
TEMP_ROOT="${TEMP_ROOT%/}"
WORK_DIR="$(mktemp -d "$TEMP_ROOT/cocreate-ios-validation.XXXXXX")"
trap 'rm -rf -- "$WORK_DIR"' EXIT

APP_DIR="$REPO_ROOT/src/native/ios/App"
EVALUATOR_SOURCES=(
	"$APP_DIR/NativeAST.swift"
	"$APP_DIR/NativeAuthorization.swift"
	"$APP_DIR/NativeResponse.swift"
	"$APP_DIR/NativeRequests.swift"
	"$APP_DIR/NativeEvaluate.swift"
)
ADAPTER_OBJECT="$WORK_DIR/NativeInvocationAdapter.o"
PASSED=0
TOTAL=5

compile_fixture() {
	local name="$1"
	shift
	local status=0
	printf '\n==> Compile %s\n' "$name"
	if "$@"; then return 0; else status=$?; fi
	printf 'FAILED compiling %s (exit %s)\n' "$name" "$status" >&2
	exit "$status"
}

run_fixture() {
	local name="$1"
	local executable="$2"
	shift 2
	local status=0
	printf '\n==> Run %s\n' "$name"
	if "$executable" "$@"; then
		PASSED=$((PASSED + 1))
		return 0
	else
		status=$?
	fi
	printf 'FAILED running %s (exit %s)\n' "$name" "$status" >&2
	exit "$status"
}

compile_fixture "Objective-C invocation adapter object" \
	xcrun --sdk macosx clang -fobjc-arc -I "$APP_DIR" \
	-c "$APP_DIR/NativeInvocationAdapter.m" -o "$ADAPTER_OBJECT"

OBJC_FIXTURE="$WORK_DIR/native-invocation-validation"
compile_fixture "Objective-C Foundation invocation fixture" \
	xcrun --sdk macosx clang -fobjc-arc -I "$APP_DIR" \
	"$APP_DIR/NativeInvocationAdapter.m" \
	"$REPO_ROOT/test/ios-native-invocation/NativeInvocationValidation.m" \
	-framework Foundation -o "$OBJC_FIXTURE"
run_fixture "Objective-C Foundation invocation fixture" "$OBJC_FIXTURE"

EVALUATOR_FIXTURE="$WORK_DIR/evaluator-validation"
compile_fixture "Swift evaluator fixture" \
	xcrun --sdk macosx swiftc "${SWIFT_FLAGS[@]}" \
	-import-objc-header "$APP_DIR/NativeInvocationBridgingHeader.h" \
	"${EVALUATOR_SOURCES[@]}" \
	"$REPO_ROOT/test/ios-native-evaluator/NativeEvaluatorValidation.swift" \
	"$ADAPTER_OBJECT" -framework Foundation -o "$EVALUATOR_FIXTURE"
run_fixture "Swift evaluator fixture" "$EVALUATOR_FIXTURE" \
	"$REPO_ROOT/test/native-ast-conformance.json"

AUTHORIZATION_FIXTURE="$WORK_DIR/authorization-validation"
compile_fixture "Swift authorization fixture" \
	xcrun --sdk macosx swiftc "${SWIFT_FLAGS[@]}" \
	"$APP_DIR/NativeAuthorization.swift" "$APP_DIR/AppConfiguration.swift" \
	"$REPO_ROOT/test/ios-native-authorization/NativeAuthorizationValidation.swift" \
	-framework Foundation -o "$AUTHORIZATION_FIXTURE"
run_fixture "Swift authorization fixture" "$AUTHORIZATION_FIXTURE"

REQUESTS_FIXTURE="$WORK_DIR/requests-validation"
compile_fixture "NativeRequests lifecycle fixture" \
	xcrun --sdk macosx swiftc "${SWIFT_FLAGS[@]}" \
	-import-objc-header "$APP_DIR/NativeInvocationBridgingHeader.h" \
	"${EVALUATOR_SOURCES[@]}" "$APP_DIR/AppConfiguration.swift" \
	"$REPO_ROOT/test/ios-native-requests/NativeRequestsValidation.swift" \
	"$ADAPTER_OBJECT" -framework Foundation -o "$REQUESTS_FIXTURE"
run_fixture "NativeRequests lifecycle fixture" "$REQUESTS_FIXTURE"

INTEGRATION_FIXTURE="$WORK_DIR/invocation-evaluator-validation"
compile_fixture "Objective-C adapter-linked Swift evaluator fixture" \
	xcrun --sdk macosx swiftc "${SWIFT_FLAGS[@]}" \
	-import-objc-header "$APP_DIR/NativeInvocationBridgingHeader.h" \
	"${EVALUATOR_SOURCES[@]}" \
	"$REPO_ROOT/test/ios-native-invocation/NativeInvocationEvaluatorValidation.swift" \
	"$ADAPTER_OBJECT" -framework Foundation -o "$INTEGRATION_FIXTURE"
run_fixture "Objective-C adapter-linked Swift evaluator fixture" "$INTEGRATION_FIXTURE"

printf '\nApple-native validation passed: %s/%s fixtures (%s mode).\n' "$PASSED" "$TOTAL" "$MODE"
