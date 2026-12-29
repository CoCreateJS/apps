#!/usr/bin/env bash

is_android_jdk() {
	local version
	[[ -x "$1/java" && -x "$1/javac" ]] || return 1
	version="$("$1/javac" -version 2>&1)" || return 1
	[[ "$version" =~ ^javac[[:space:]]17([.]|$) ]]
}

use_android_jdk() {
	local candidate javac
	if [[ -n "${JAVA_HOME:-}" ]]; then
		if ! is_android_jdk "$JAVA_HOME/bin"; then
			echo "JAVA_HOME must point to a complete JDK 17 installation." >&2
			return 1
		fi
	else
		for candidate in /usr/lib/jvm/java-17-openjdk-*; do
			if is_android_jdk "$candidate/bin"; then
				export JAVA_HOME="$candidate"
				break
			fi
		done
		if [[ -z "${JAVA_HOME:-}" ]]; then
			if [[ "$(uname -s)" == "Darwin" ]] && [[ -x /usr/libexec/java_home ]]; then
				candidate="$(/usr/libexec/java_home -v 17 2>/dev/null)" || candidate=""
			else
				javac="$(command -v javac || true)"
				candidate=""
				if [[ -n "$javac" ]]; then
					javac="$(readlink -f "$javac")" || return 1
					candidate="$(dirname -- "$(dirname -- "$javac")")"
				fi
			fi
			if [[ -z "$candidate" ]] || ! is_android_jdk "$candidate/bin"; then
				echo "JDK 17 is missing. Run apps:android:setup or set JAVA_HOME." >&2
				return 1
			fi
			export JAVA_HOME="$candidate"
		fi
	fi
	export PATH="$JAVA_HOME/bin:$PATH"
}

use_android_sdk() {
	export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Android/Sdk}}"
	export ANDROID_HOME="$ANDROID_SDK_ROOT"
	export PATH="$ANDROID_SDK_ROOT/platform-tools:$ANDROID_SDK_ROOT/cmdline-tools/latest/bin:$PATH"
}
