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
out=${1:-"$root/target/content-m3.9/CAN CONTENT.app"}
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
swift build --disable-sandbox --package-path apps/desktop -c "$configuration" --product CanContent
swift_bin=$(swift build --disable-sandbox --package-path apps/desktop -c "$configuration" --show-bin-path)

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
    -c 'Set :CFBundleShortVersionString 0.3.57' \
    -c 'Set :CFBundleVersion 60' \
    -c 'Set :CFBundleURLTypes:0:CFBundleURLName app.can.content' \
    -c 'Set :CFBundleURLTypes:0:CFBundleURLSchemes:0 cancontent' \
    -c 'Set :CFBundleDocumentTypes:0:LSHandlerRank Alternate' \
    -c 'Add :CANContentWorkspace bool true' \
    "$bundle/Contents/Info.plist"
python3 - "$bundle/Contents/Info.plist" <<'PLIST'
import sys,plistlib
from pathlib import Path
p=Path(sys.argv[1])
data=plistlib.loads(p.read_bytes())
for t in data['CFBundleDocumentTypes']:
    t.pop('NSDocumentClass',None)
    t['LSHandlerRank']='Alternate'
# The app's own paper file: a .cantent package.
data['UTExportedTypeDeclarations']=[dict(UTTypeIdentifier='app.can.content.cantent',UTTypeDescription='CAN CONTENT 文件',UTTypeConformsTo=['com.apple.package','public.composite-content'],UTTypeTagSpecification={'public.filename-extension':['cantent']})]
data['CFBundleDocumentTypes'].insert(0,dict(CFBundleTypeName='CAN CONTENT 文件',CFBundleTypeRole='Editor',LSHandlerRank='Owner',LSTypeIsPackage=True,LSItemContentTypes=['app.can.content.cantent']))
data['CFBundleDocumentTypes'].append(dict(CFBundleTypeName='PowerPoint',CFBundleTypeRole='Editor',LSHandlerRank='Alternate',CFBundleTypeExtensions=['pptx'],LSItemContentTypes=['org.openxmlformats.presentationml.presentation']))
p.write_bytes(plistlib.dumps(data))
PLIST
cp "$swift_bin/CanContent" "$bundle/Contents/MacOS/CanContent"
if [ "$configuration" = release ]; then
    strip -x "$bundle/Contents/MacOS/CanContent"
fi
cp target/release/canword "$bundle/Contents/MacOS/canword-engine"
swift tools/content_icon.swift "$scratch/Content.iconset"
# Write standard PNG-backed ICNS records without requiring a GUI session for iconutil.
python3 - "$scratch/Content.iconset" "$bundle/Contents/Resources/ContentIcon.icns" <<'ICNS'
from pathlib import Path
import struct,sys
root=Path(sys.argv[1])
records=bytearray()
for name,size,scale in [('icp4',16,1),('ic11',16,2),('icp5',32,1),('ic12',32,2),
                        ('ic07',128,1),('ic13',128,2),('ic08',256,1),('ic14',256,2),('ic09',512,1),('ic10',512,2)]:
    data=(root/('icon_%dx%d%s.png'%(size,size,'@2x' if scale==2 else ''))).read_bytes()
    if not data.startswith(bytes.fromhex('89504e470d0a1a0a')): raise ValueError("invalid icon")
    records.extend(struct.pack(">4sI",name.encode(),len(data)+8)+data)
Path(sys.argv[2]).write_bytes(struct.pack(">4sI",b'icns',len(records)+8)+records)
ICNS

# Signing. Without CAN_SIGN_IDENTITY: ad hoc, which runs on this Mac only (Gatekeeper rejects
# it on others). With a Developer ID Application identity from the keychain, e.g.
#   CAN_SIGN_IDENTITY="Developer ID Application: NAME (TEAMID)"
# signed for distribution: hardened runtime and a secure timestamp. Adding
#   CAN_NOTARY_PROFILE=PROFILE   (made once: xcrun notarytool store-credentials PROFILE ...)
# sends it to Apple to be notarized and staples the ticket to the app.
sign_id=${CAN_SIGN_IDENTITY:--}
if [ "$sign_id" = - ]; then
    codesign --force --sign - "$bundle/Contents/MacOS/canword-engine"
    codesign --force --sign - "$bundle"
else
    codesign --force --options runtime --timestamp --sign "$sign_id" "$bundle/Contents/MacOS/canword-engine"
    codesign --force --options runtime --timestamp --sign "$sign_id" "$bundle"
fi
codesign --verify --deep --strict "$bundle"
if [ -n "${CAN_NOTARY_PROFILE:-}" ]; then
    [ "$sign_id" != - ] || { printf 'Notarizing needs CAN_SIGN_IDENTITY (a Developer ID)\n' >&2; exit 2; }
    ditto -c -k --keepParent "$bundle" "$scratch/notarize.zip"
    xcrun notarytool submit "$scratch/notarize.zip" --keychain-profile "$CAN_NOTARY_PROFILE" --wait
    xcrun stapler staple "$bundle"
    xcrun stapler validate "$bundle"
    spctl --assess --type execute --verbose=2 "$bundle"
fi
mkdir -p "$(dirname "$out")"
ditto "$bundle" "$out"
codesign --verify --deep --strict "$out"
printf 'Built %s\n' "$out"
