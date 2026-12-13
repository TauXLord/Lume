#!/usr/bin/env bash
# Integration test only. Do not point this at a real display or an existing
# audio server. Requires Xvfb, xauth, PulseAudio, pulseaudio-utils and openssl.
set -eu
electron="${1:?Indique o caminho do Electron original}"
core="${2:?Indique o binário do núcleo Rust}"
src="$(cd "$(dirname "$0")/.." && pwd)"
dir="$(mktemp -d)"
finish(){
 for pid in "${sound:-}" "${display:-}";do
  if [ -n "$pid" ];then kill "$pid" 2>/dev/null || true;fi
 done
 rm -rf "$dir"
}
trap finish EXIT
unset WAYLAND_DISPLAY XDG_SESSION_TYPE
export LUME_QA_DIR="$dir" XAUTHORITY="$dir/qa.cookie" DISPLAY=127.0.0.1:133
export HOME="$dir/home" XDG_RUNTIME_DIR="$dir/run" PULSE_RUNTIME_PATH="$dir/run" XDG_CONFIG_HOME="$dir/home"
mkdir -m700 "$dir/home" "$dir/run" "$dir/profile"
touch "$XAUTHORITY"
chmod 600 "$XAUTHORITY"
xauth -f "$XAUTHORITY" add "$DISPLAY" . "$(openssl rand -hex 16)"
Xvfb :133 -listen tcp -nolisten unix -nolisten local -nolisten inet6 -auth "$XAUTHORITY" -screen 0 1920x1080x24 -extension MIT-SHM -noreset >"$dir/display.log" 2>&1 &
display=$!
export LUME_X_PID=$display
port=$(python3 -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1])")
export PULSE_COOKIE="$dir/test.cookie" PULSE_SERVER="tcp:127.0.0.1:$port"
head -c 256 /dev/urandom >"$PULSE_COOKIE"
pulseaudio -n --daemonize=no --exit-idle-time=45 --use-pid-file=no --disable-shm=yes --load="module-null-sink sink_name=qa" --load="module-native-protocol-tcp listen=127.0.0.1 port=$port auth-cookie=$PULSE_COOKIE" >"$dir/audio.log" 2>&1 &
sound=$!
sleep 1
kill -0 "$display"
kill -0 "$sound"
xdpyinfo > "$dir/geometry"
grep -q '1920x1080 pixels' "$dir/geometry"
test "$(pactl get-default-sink)" = qa
mkdir -p "$dir/test/runtime/bin"
cp "$src"/desktop/{main.cjs,preload.cjs,package.json,streams.cjs,updater.cjs,signature.cjs,icon.png} "$dir/test/"
mkdir -p "$dir/test/node_modules"
cp -R "$src/desktop/node_modules/semver" "$dir/test/node_modules/"
cp "$src/tests/screen-x11.cjs" "$dir/test/"
sed -i '1a require("./screen-x11.cjs");' "$dir/test/main.cjs"
cp "$core" "$dir/test/runtime/bin/lume"
timeout 35 "$electron" "$dir/test" --ozone-platform=x11 --allow-loopback-in-peer-connection > "$dir/out" 2>&1 || { tail -22 "$dir/out";exit 1; }
grep -v 'ERROR:\|ERR: Display' "$dir/out" |tail -29
grep -q 'PASS isolated' "$dir/out"
