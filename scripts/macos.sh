#!/bin/sh
# Local developer signing on a Mac after stage.py. Does not notarize.
set -eu
app="$1"
case "$app" in */Lume.app) ;; *) echo "Indique a pasta Lume.app";exit 2;; esac
before=$(shasum -a 256 "$app/Contents/Resources/bin/cloudflared")
codesign --force --sign - "$app/Contents/Resources/bin/lume"
for f in "$app"/Contents/Frameworks/*.framework "$app"/Contents/Frameworks/*.app; do
    codesign --force --sign - "$f"
done
codesign --force --sign - "$app"
test "$before" = "$(shasum -a 256 "$app/Contents/Resources/bin/cloudflared")"
codesign --verify --strict --deep --verbose=2 "$app"
