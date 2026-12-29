#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != "Linux" ]]; then
	echo "Android setup script expects Linux. On another OS, install Android command-line tools using the platform-specific instructions and set ANDROID_SDK_ROOT." >&2
	exit 1
fi

if [[ "$(uname -m)" != "x86_64" ]]; then
	echo "This Android Linux setup pins the x86_64 tool archive. Configure an appropriate SDK manually for this architecture." >&2
	exit 1
fi

if ! command -v apt-get >/dev/null 2>&1; then
	echo "Automatic system dependency setup supports Debian/Ubuntu (apt-get). Install JDK 17, curl, unzip, and zip manually on this Linux distribution." >&2
	exit 1
fi

PACKAGES=()
for package in openjdk-17-jdk curl unzip zip; do
	if [[ "$(dpkg-query -W -f='${Status}' "$package" 2>/dev/null || true)" != "install ok installed" ]]; then
		PACKAGES+=("$package")
	fi
done

if (( ${#PACKAGES[@]} )); then
	echo "Installing missing Android setup dependencies: ${PACKAGES[*]}"
	sudo apt-get update
	sudo apt-get install -y "${PACKAGES[@]}"
fi

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/env.sh"
use_android_jdk

use_android_sdk
SDK_ROOT="$ANDROID_SDK_ROOT"
CMDLINE_TOOLS="$SDK_ROOT/cmdline-tools/latest"
SDKMANAGER="$CMDLINE_TOOLS/bin/sdkmanager"
TOOLS_VERSION="15859902"
TOOLS_SHA256="4e4c464f145a7512b57d088ac6c278c03c9eea610886b35a5e0804e74eedf583"
TOOLS_URL="https://dl.google.com/android/repository/commandlinetools-linux-${TOOLS_VERSION}_latest.zip"

mkdir -p "$SDK_ROOT/cmdline-tools"
if [[ ! -x "$SDKMANAGER" ]]; then
	if [[ -e "$CMDLINE_TOOLS" ]]; then
		echo "Found $CMDLINE_TOOLS but sdkmanager is missing. Move the incomplete directory aside, then rerun setup." >&2
		exit 1
	fi
	TMP_DIR="$(mktemp -d)"
	trap 'rm -r -- "$TMP_DIR"' EXIT
	echo "Downloading Android command-line tools $TOOLS_VERSION."
	curl --fail --location --retry 3 "$TOOLS_URL" --output "$TMP_DIR/android-command-line-tools.zip"
	echo "$TOOLS_SHA256  $TMP_DIR/android-command-line-tools.zip" | sha256sum --check --status || {
		echo "Android command-line tools checksum verification failed." >&2
		exit 1
	}
	unzip -q "$TMP_DIR/android-command-line-tools.zip" -d "$TMP_DIR"
	mv "$TMP_DIR/cmdline-tools" "$CMDLINE_TOOLS"
fi

echo "Review and accept the Android SDK license agreements when prompted."
"$SDKMANAGER" --sdk_root="$SDK_ROOT" --licenses
"$SDKMANAGER" --sdk_root="$SDK_ROOT" --install "platform-tools"

if [[ -n "${ANDROID_COMPILE_SDK:-}" ]]; then
	"$SDKMANAGER" --sdk_root="$SDK_ROOT" --install "platforms;android-${ANDROID_COMPILE_SDK}"
fi

echo "Android command-line tools are ready at $SDK_ROOT."
echo "Build scripts will use ANDROID_SDK_ROOT for this process."
ANDROID_PROJECT="$(cd "$SCRIPT_DIR/../../src/native/android" && pwd)"
WRAPPER_JAR="$ANDROID_PROJECT/gradle/wrapper/gradle-wrapper.jar"
GRADLE_VERSION="8.11.1"
WRAPPER_URL="https://services.gradle.org/distributions/gradle-${GRADLE_VERSION}-wrapper.jar"
WRAPPER_TMP="$(mktemp -d)"
trap 'rm -rf -- "$WRAPPER_TMP"; if [[ -n "${TMP_DIR:-}" ]]; then rm -rf -- "$TMP_DIR"; fi' EXIT

curl --fail --location --retry 3 "$WRAPPER_URL.sha256" --output "$WRAPPER_TMP/checksum"
WRAPPER_SHA256="$(tr -d '[:space:]' < "$WRAPPER_TMP/checksum")"
if [[ ! "$WRAPPER_SHA256" =~ ^[a-fA-F0-9]{64}$ ]]; then
	echo "Invalid Gradle wrapper checksum." >&2
	exit 1
fi
if [[ ! -f "$WRAPPER_JAR" ]] || ! printf '%s  %s\n' "$WRAPPER_SHA256" "$WRAPPER_JAR" | sha256sum --check --status; then
	curl --fail --location --retry 3 "https://raw.githubusercontent.com/gradle/gradle/v${GRADLE_VERSION}/gradle/wrapper/gradle-wrapper.jar" --output "$WRAPPER_TMP/gradle-wrapper.jar"
	printf '%s  %s\n' "$WRAPPER_SHA256" "$WRAPPER_TMP/gradle-wrapper.jar" | sha256sum --check --status || {
		echo "Gradle wrapper checksum verification failed." >&2
		exit 1
	}
	mv "$WRAPPER_TMP/gradle-wrapper.jar" "$WRAPPER_JAR"
fi
chmod +x "$ANDROID_PROJECT/gradlew"
echo "Gradle wrapper is ready."
