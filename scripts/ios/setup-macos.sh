#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
	echo "The iOS setup check must run on macOS. Xcode cannot be installed or run on this Linux host." >&2
	exit 1
fi

if ! command -v xcodebuild >/dev/null 2>&1; then
	echo "Install full Xcode from Apple, launch it once, and accept its license before building iOS apps." >&2
	exit 1
fi

if ! xcode-select --print-path >/dev/null 2>&1; then
	echo "Xcode is installed but not selected. Run: sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer" >&2
	exit 1
fi

xcodebuild -version
if ! xcodebuild -checkFirstLaunchStatus; then
	echo "Complete Xcode first-launch setup on the Mac before building (sudo xcodebuild -runFirstLaunch)." >&2
	exit 1
fi
if ! xcrun --sdk iphoneos --show-sdk-path >/dev/null || ! xcrun --sdk iphonesimulator --show-sdk-path >/dev/null; then
	echo "Install the iOS platform SDKs in Xcode before building." >&2
	exit 1
fi
echo "Xcode and iOS SDKs are ready. iOS host project will live in src/native/ios."
