#!/usr/bin/env bash
# Run the integration harness only on a fresh, disposable test copy.
set -eu
electron="${1:?Indique o binário do Electron 45.7.0}"
core="${2:?Indique o binário Rust}"
root="$(cd "$(dirname "$0")/.." && pwd)"
dir="$(mktemp -d)"
trap 'rm -rf "$dir"' EXIT
mkdir -p "$dir/test/runtime/bin" "$dir/profile"
cp "$root"/desktop/{main.cjs,preload.cjs,streams.cjs,updater.cjs,signature.cjs,package.json,icon.png} "$dir/test/"
mkdir -p "$dir/test/node_modules"
cp -R "$root/desktop/node_modules/semver" "$dir/test/node_modules/"
cp "$root/tests/desktop-check.cjs" "$dir/test/"
sed -i '1a require("./desktop-check.cjs");' "$dir/test/main.cjs"
cp "$core" "$dir/test/runtime/bin/lume"
export LUME_QA_DIR="$dir/profile"
timeout 30 "$electron" "$dir/test" --ozone-platform=headless > "$dir/run.log" 2>&1 || { tail -25 "$dir/run.log";exit 1; }
grep 'PASS\|Desktop (PSS' "$dir/run.log"
grep -q 'PASS native UI' "$dir/run.log"
