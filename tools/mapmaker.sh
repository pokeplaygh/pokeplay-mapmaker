#!/usr/bin/env bash
# Start / stop everything the Map Maker needs, so it opens with one click.
#   bash tools/mapmaker.sh start    editor + game (for Play test); reuses anything already running
#   bash tools/mapmaker.sh stop     stops only what this script started
#   bash tools/mapmaker.sh status
# The game server it starts keeps its saves in local/mapmaker-play/ (throwaway, this PC only),
# never in the real player data. Logs go to local/logs/.
set -uo pipefail
source ~/.nvm/nvm.sh >/dev/null 2>&1
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/local/run"; LOGS="$ROOT/local/logs"; PLAY="$ROOT/local/mapmaker-play"
mkdir -p "$RUN" "$LOGS" "$PLAY"
URL="http://localhost:5173/mapmaker.html"

listening() { ss -ltn 2>/dev/null | grep -qE ":$1\b"; }
alive() { [ -f "$RUN/$1.pid" ] && kill -0 "$(cat "$RUN/$1.pid")" 2>/dev/null; }

start() {
  if listening 2567; then echo "• game server: already running"
  else
    echo "• starting the game server (for Play test)…"
    cd "$ROOT/server"
    PP_DATA_DIR="$PLAY" PP_SHADOW=1 PP_ENFORCE=all PP_OWN=1 setsid nohup npx tsx src/index.ts > "$LOGS/mapmaker-server.log" 2>&1 &
    echo $! > "$RUN/server.pid"
  fi
  if listening 5173; then echo "• editor: already running"
  else
    echo "• starting the editor…"
    cd "$ROOT/client"
    setsid nohup npx vite --port 5173 --strictPort > "$LOGS/mapmaker-vite.log" 2>&1 &
    echo $! > "$RUN/vite.pid"
  fi
  for _ in $(seq 1 60); do
    curl -s -o /dev/null -m 2 "$URL" && listening 2567 && { echo "✅ Map Maker is ready: $URL"; return 0; }
    sleep 1
  done
  echo "⚠ it did not come up within a minute. Logs: local/logs/mapmaker-vite.log, local/logs/mapmaker-server.log"
  return 1
}

stop() {
  for p in vite server; do
    if alive $p; then kill -- -"$(cat "$RUN/$p.pid")" 2>/dev/null || kill "$(cat "$RUN/$p.pid")"; echo "• stopped $p"; fi
    rm -f "$RUN/$p.pid"
  done
}

case "${1:-start}" in
  start) start ;;
  stop) stop ;;
  status) for p in 5173 2567; do listening $p && echo "port $p: running" || echo "port $p: off"; done ;;
  *) echo "usage: tools/mapmaker.sh start|stop|status"; exit 2 ;;
esac
