#!/usr/bin/env bash

release_ios_build_locks() {
	for lock_path in "${IOS_BUILD_LOCK_PATHS[@]}"; do rmdir -- "$lock_path" 2>/dev/null || true; done
}

acquire_ios_build_lock() {
	local build_root="$1" override_path lock_key
	shift
	IOS_BUILD_LOCK_PATHS=()
	mkdir -p -- "$build_root"
	IOS_BUILD_LOCK_PATHS+=("$build_root/.build-lock")
	for override_path in "$@"; do
		[[ -n "$override_path" ]] || continue
		lock_key="$(node -e 'const path = require("node:path"); process.stdout.write(require("node:crypto").createHash("sha256").update(path.resolve(process.argv[1])).digest("hex"))' "$override_path")"
		IOS_BUILD_LOCK_PATHS+=("${IOS_LOCK_ROOT:-$REPO_ROOT/build/ios/locks}/$lock_key")
	done
	local acquired=()
	for lock_path in "${IOS_BUILD_LOCK_PATHS[@]}"; do
		mkdir -p -- "$(dirname -- "$lock_path")"
		if ! mkdir -- "$lock_path" 2>/dev/null; then
			for acquired_path in "${acquired[@]}"; do rmdir -- "$acquired_path"; done
			echo "An iOS build already owns output lock: $lock_path" >&2
			return 1
		fi
		acquired+=("$lock_path")
	done
	trap 'release_ios_build_locks' EXIT
}
