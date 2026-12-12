#!/bin/sh
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
if [ "$#" -gt 1 ]; then
    printf 'Usage: sh tools/build_content_demo.sh [NEW_APP_PATH]\n' >&2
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

cargo build --release --locked -p can-cli
swift build --package-path apps/desktop -c release --product CanContent
swift_bin=$(swift build --package-path apps/desktop -c release --show-bin-path)

scratch=$(mktemp -d /tmp/can-content-build.XXXXXX)
trap 'rm -rf "$scratch"' EXIT
trap 'exit 1' HUP INT TERM
bundle="$scratch/CAN CONTENT.app"
mkdir -p "$bundle/Contents/MacOS" "$bundle/Contents/Resources"
cp apps/desktop/CanContent-Info.plist "$bundle/Contents/Info.plist"
cp "$swift_bin/CanContent" "$bundle/Contents/MacOS/CanContent"
cp target/release/canword "$bundle/Contents/MacOS/can-content-engine"
swift tools/content_icon.swift "$scratch/Content.iconset"
iconutil -c icns "$scratch/Content.iconset" -o "$bundle/Contents/Resources/ContentIcon.icns"

codesign --force --sign - "$bundle/Contents/MacOS/can-content-engine"
codesign --force --sign - "$bundle"
codesign --verify --deep --strict "$bundle"
mkdir -p "$(dirname "$out")"
ditto "$bundle" "$out"
codesign --verify --deep --strict "$out"
printf 'Built %s\n' "$out"
