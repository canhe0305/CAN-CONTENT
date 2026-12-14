#!/bin/sh
# Builds one CAN CONTENT check (tools/content_*.swift) together with all of CAN CONTENT's sources,
# as one module, so the check can look at what each module keeps to itself. In the app the modules
# are built apart by SwiftPM (apps/desktop/Package.swift), which keeps their dependencies one way;
# here their imports of one another are answered by empty stand-ins.
#
#   sh tools/content_check_build.sh tools/content_drag_check.swift "$S/drag/check"
set -eu
if [ "$#" -ne 2 ]; then
    printf 'Usage: sh tools/content_check_build.sh CHECK.swift OUTPUT\n' >&2
    exit 2
fi
check=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
case "$2" in /*) out=$2 ;; *) out=$PWD/$2 ;; esac
cd "$(dirname "$0")/.."
export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-14.0}"
cache="$PWD/target/slides-check/swiftmodules"
export CLANG_MODULE_CACHE_PATH="${CLANG_MODULE_CACHE_PATH:-$cache}" SWIFT_MODULECACHE_PATH="${SWIFT_MODULECACHE_PATH:-$cache}"
stubs="$PWD/target/slides-check/one-module"
mkdir -p "$stubs" "$(dirname "$out")"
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
