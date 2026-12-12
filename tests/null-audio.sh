set -e
export HOME="$(mktemp -d)" XDG_RUNTIME_DIR="$(mktemp -d)"
port=$(python3 -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1])")
export PULSE_COOKIE="$HOME/test.cookie" XDG_CONFIG_HOME="$HOME" 
head -c 256 /dev/urandom >"$PULSE_COOKIE"
export PULSE_RUNTIME_PATH="$XDG_RUNTIME_DIR" PULSE_SERVER="tcp:127.0.0.1:$port"
pulseaudio -n --daemonize=no --exit-idle-time=10 --use-pid-file=no --disable-shm=yes --load="module-null-sink sink_name=qa" --load="module-native-protocol-tcp listen=127.0.0.1 port=$port auth-cookie=$PULSE_COOKIE" >"$HOME/pa.log" 2>&1 &
apid=$!
trap 'kill $apid 2>/dev/null || true' EXIT
sleep .8
pactl info >/dev/null
node "$(dirname "$0")/tones.cjs"
