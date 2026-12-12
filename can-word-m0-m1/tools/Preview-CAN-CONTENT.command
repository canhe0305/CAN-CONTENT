#!/bin/sh
# Start the local preview without upgrading the normal workspace or HUB manifest.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
archive="$root/target/m32-delivery/CAN-CONTENT-0.3.2-macOS-arm64.zip"
expected=1fd9ac29a1b1b12cd871846f6b61717abbe86235c229e01ce8995a5c1438d39a
actual=$(shasum -a 256 "$archive" | cut -d' ' -f1)
if [ "$actual" != "$expected" ]; then
    echo "開發包與已驗證的 0.3.2 不一致，沒有啟動。" >&2
    exit 1
fi
preview=$(mktemp -d "${TMPDIR:-/tmp}/can-content-preview.XXXXXXXX")
ditto -x -k "$archive" "$preview"
app="$preview/CAN CONTENT.app"
codesign --verify --deep --strict "$app"
export CAN_SUITE_HOME="$preview/suite"
export CAN_CONTENT_DEMO_HOME="$preview/sample"
printf '臨時示例目錄 %s\n' "$preview"
if [ "${1:-}" = "--check" ]; then
    "$app/Contents/MacOS/canword-engine" content --help | grep 'content form WORKSPACE'
    exit 0
fi
printf '%s\n' '按 ⇧⌘K 開啟工作空間。這是臨時示例，請勿開啟正式資料或用作長期保存。'
exec "$app/Contents/MacOS/CanContent"
