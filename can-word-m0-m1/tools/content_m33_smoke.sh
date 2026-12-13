#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-14.0}"
cargo build --release --locked -p can-engine-ffi
src=apps/desktop/Sources
swiftc -swift-version 6 -I "$src/CCanEngine/include" -L target/release -lcan_engine_ffi \
  "$src/CanContent/NativeContentSession.swift" "$src/CanContent/ContentEngine.swift" "$src/CanContent/FreeSheet.swift" \
  "$src/CanContent/ManagedProjection.swift" "$src/CanContent/DemoWorkspace.swift" "$src/CanContent/SlidePlan.swift" "$src/CanContent/DraftImages.swift" "$src/CanContent/Formatting.swift" tools/content_m${1:-33}_smoke.swift \
  -o target/content-m${1:-33}-smoke
target/content-m${1:-33}-smoke
