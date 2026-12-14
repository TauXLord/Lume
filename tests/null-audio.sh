# Runs the native bridge test, and with a display the browser test, against a
# private PulseAudio server with a null output. Never touches the user's sound.
# Usage: bash tests/null-audio.sh target/debug/lume [target/release/lume]
set -e
debug="${1:?Indique o núcleo de depuração, por exemplo target/debug/lume}"
release="${2:-}"
root="$(cd "$(dirname "$0")" && pwd)"
export NODE_PATH="$root/node_modules${NODE_PATH:+:$NODE_PATH}"
# Playwright looks for its browsers under HOME, which changes below.
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
export HOME="$(mktemp -d)" XDG_RUNTIME_DIR="$(mktemp -d)"
port=$(python3 -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1])")
export PULSE_COOKIE="$HOME/test.cookie" XDG_CONFIG_HOME="$HOME"
head -c 256 /dev/urandom >"$PULSE_COOKIE"
export PULSE_RUNTIME_PATH="$XDG_RUNTIME_DIR" PULSE_SERVER="tcp:127.0.0.1:$port"
pulseaudio -n --daemonize=no --exit-idle-time=-1 --use-pid-file=no --disable-shm=yes --load="module-null-sink sink_name=qa" --load="module-native-protocol-tcp listen=127.0.0.1 port=$port auth-cookie=$PULSE_COOKIE" >"$HOME/pa.log" 2>&1 &
apid=$!
trap 'kill $apid 2>/dev/null || true' EXIT
sleep .8
pactl info >/dev/null
test "$(pactl get-default-sink)" = qa
node "$root/bridge.mjs" "$debug"
if [ -n "$release" ]; then node "$root/browser.mjs" "$release"; fi
