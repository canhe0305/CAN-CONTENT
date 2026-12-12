#!/bin/sh
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
configuration=release
if [ "${1:-}" = "--debug" ]; then
    configuration=debug
    shift
fi
if [ "$#" -gt 1 ]; then
    printf 'Usage: sh tools/build_content_demo.sh [--debug] [NEW_APP_PATH]\n' >&2
    exit 2
fi
out=${1:-"$root/target/content-demo/CAN CONTENT.app"}
case "$out" in
    *.app) ;;
    *) printf 'Application path must end in .app\n' >&2; exit 2 ;;
esac
if [ -e "$out" ] || [ -L "$out" ]; then
    printf 'Output already exists: %s\n' "$out" >&2
    exit 2
fi

export MACOSX_DEPLOYMENT_TARGET=${MACOSX_DEPLOYMENT_TARGET:-14.0}
cargo build --release --locked -p can-engine-ffi -p can-cli
swift build --package-path apps/desktop -c "$configuration" --product CanWord
swift_bin=$(swift build --package-path apps/desktop -c "$configuration" --show-bin-path)

scratch=$(mktemp -d /tmp/can-content-build.XXXXXX)
trap 'rm -rf "$scratch"' EXIT
trap 'exit 1' HUP INT TERM
bundle="$scratch/CAN CONTENT.app"
mkdir -p "$bundle/Contents/MacOS" "$bundle/Contents/Resources"
# Derive the variant from the original document type declarations and document class.
cp apps/desktop/Info.plist "$bundle/Contents/Info.plist"
/usr/libexec/PlistBuddy \
    -c 'Set :CFBundleDisplayName CAN CONTENT' \
    -c 'Set :CFBundleName CAN CONTENT' \
    -c 'Set :CFBundleExecutable CanContent' \
    -c 'Set :CFBundleIdentifier app.can.content' \
    -c 'Set :CFBundleIconFile ContentIcon' \
    -c 'Set :CFBundleShortVersionString 0.3.0' \
    -c 'Set :CFBundleVersion 3' \
    -c 'Set :CFBundleURLTypes:0:CFBundleURLName app.can.content' \
    -c 'Set :CFBundleURLTypes:0:CFBundleURLSchemes:0 cancontent' \
    -c 'Set :CFBundleDocumentTypes:0:LSHandlerRank Alternate' \
    -c 'Add :CANContentWorkspace bool true' \
    "$bundle/Contents/Info.plist"
cp "$swift_bin/CanWord" "$bundle/Contents/MacOS/CanContent"
if [ "$configuration" = release ]; then
    strip -x "$bundle/Contents/MacOS/CanContent"
fi
cp target/release/canword "$bundle/Contents/MacOS/canword-engine"
swift tools/content_icon.swift "$scratch/Content.iconset"
iconutil -c icns "$scratch/Content.iconset" -o "$bundle/Contents/Resources/ContentIcon.icns"

codesign --force --sign - "$bundle/Contents/MacOS/canword-engine"
codesign --force --sign - "$bundle"
codesign --verify --deep --strict "$bundle"
mkdir -p "$(dirname "$out")"
ditto "$bundle" "$out"
codesign --verify --deep --strict "$out"
printf 'Built %s\n' "$out"
