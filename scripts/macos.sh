#!/bin/sh
# Local developer signing on a Mac after stage.py. Does not notarize.
set -eu
app="$1"
case "$app" in */Lume.app) ;; *) echo "Indique a pasta Lume.app";exit 2;; esac
before=$(shasum -a 256 "$app/Contents/Resources/bin/cloudflared")
codesign --force --sign - "$app/Contents/Resources/bin/lume"
# The Intel Electron archive can contain unsigned leaf binaries. Sign these
# before the enclosing framework. Never mutate the pinned cloudflared helper.
frameworks="$app/Contents/Frameworks"
electron="$frameworks/Electron Framework.framework/Versions/Current"
for leaf in "$electron"/Helpers/* "$electron"/Libraries/*.dylib "$frameworks"/Squirrel.framework/Versions/Current/Resources/ShipIt; do
    [ -f "$leaf" ] || continue
    if ! codesign --verify --strict "$leaf" 2>/dev/null; then
        codesign --force --sign - "$leaf"
    fi
done
for f in "$app"/Contents/Frameworks/*.framework "$app"/Contents/Frameworks/*.app; do
    codesign --force --sign - "$f"
done
codesign --force --sign - "$app"
test "$before" = "$(shasum -a 256 "$app/Contents/Resources/bin/cloudflared")"
codesign --verify --strict --deep --verbose=2 "$app"
