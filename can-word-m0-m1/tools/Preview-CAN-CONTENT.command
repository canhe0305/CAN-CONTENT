#!/bin/sh
# Open the installed edition by default. --check verifies a clean unpacked build.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
app="/Applications/CAN CONTENT.app"
if [ "${1:-}" = "--check" ] || [ ! -d "$app" ]; then
    archive="$root/target/current/CAN-CONTENT-0.3.58-macOS-arm64.zip"
    expected=2c2c1e14c017ef4481e6f54355d3a490f30e135fa14db711913bf79501c9d364
    [ "$(shasum -a 256 "$archive" | cut -d' ' -f1)" = "$expected" ] || exit 1
    preview=$(mktemp -d /tmp/can-content-preview.XXXXXXXX)
    trap 'rm -rf "$preview"' EXIT
    ditto -x -k "$archive" "$preview"
    app="$preview/CAN CONTENT.app"
fi
codesign --verify --deep --strict "$app"
if [ "${1:-}" = "--check" ]; then
    "$app/Contents/MacOS/canword-engine" content slides --help
    exit 0
fi
if [ -n "${preview:-}" ]; then
    echo "請將壓縮包中的 CAN CONTENT.app 放進「應用程式」後再啟動。"
    open -R "$archive"
    exit 0
fi
open "$app"
