#!/bin/sh
# Builds one CAN CONTENT check (tools/content_*.swift).
#
#   sh tools/content_check_build.sh tools/content_drag_check.swift "$S/drag/check"
#       All of CAN CONTENT's sources and the check as one module, so the check can look at what
#       each module keeps to itself; the modules' imports of one another are answered by empty
#       stand-ins.
#   sh tools/content_check_build.sh --modules tools/content_drag_check.swift "$S/drag/check"
#       Against the modules as the app has them (apps/desktop/Package.swift, built apart by
#       SwiftPM, release), reached with @testable import: what the app ships, measured.
set -eu
modules=no
if [ "${1:-}" = "--modules" ]; then modules=yes; shift; fi
if [ "$#" -ne 2 ]; then
    printf 'Usage: sh tools/content_check_build.sh [--modules] CHECK.swift OUTPUT\n' >&2
    exit 2
fi
check=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
case "$2" in /*) out=$2 ;; *) out=$PWD/$2 ;; esac
cd "$(dirname "$0")/.."
export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-14.0}"
cache="$PWD/target/slides-check/swiftmodules"
export CLANG_MODULE_CACHE_PATH="${CLANG_MODULE_CACHE_PATH:-$cache}" SWIFT_MODULECACHE_PATH="${SWIFT_MODULECACHE_PATH:-$cache}"
mkdir -p "$(dirname "$out")"

if [ "$modules" = yes ]; then
    built="$PWD/target/slides-check/modules"
    swift build --disable-sandbox --package-path apps/desktop -c release --scratch-path "$built" \
        -Xswiftc -enable-testing --target CanContentWorkspace
    main="$built/check-main.swift"
    {
        for module in CanContentKit CanContentCore CanContentWord CanContentSlides CanContentWorkspace; do
            printf '@testable import %s\n' "$module"
        done
        cat "$check"
    } > "$main"
    # shellcheck disable=SC2046
    swiftc -O -parse-as-library -package-name desktop \
        -I "$built/release/Modules" -I apps/desktop/Sources/CCanEngine/include \
        "$main" $(ls "$built"/release/CanContentKit.build/*.o "$built"/release/CanContentCore.build/*.o \
            "$built"/release/CanContentWord.build/*.o "$built"/release/CanContentSlides.build/*.o \
            "$built"/release/CanContentWorkspace.build/*.o) \
        -L target/release -lcan_engine_ffi -o "$out"
    exit 0
fi

stubs="$PWD/target/slides-check/one-module"
mkdir -p "$stubs"
: > "$stubs/empty.swift"
for module in CanContentKit CanContentCore CanContentWord CanContentSlides; do
    [ -f "$stubs/$module.swiftmodule" ] ||
        swiftc -parse-as-library -module-name "$module" -emit-module -emit-module-path "$stubs/$module.swiftmodule" "$stubs/empty.swift"
done
# shellcheck disable=SC2046
swiftc -O -parse-as-library -package-name CanContent \
    -I apps/desktop/Sources/CCanEngine/include -I "$stubs" \
    $(find apps/desktop/Sources/CanContent -name '*.swift' | sort) "$check" \
    -L target/release -lcan_engine_ffi -o "$out"
