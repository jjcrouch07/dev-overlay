#!/usr/bin/env bash
# Opens the Coding Dashboard in cmux: a workspace with the server in a terminal next to a browser pane on it.
# If the server is already running, it only opens a browser pane on it. PORT and CMUX_BIN can be overridden.
set -euo pipefail

# Follow symlinks (so a `dashboard` link on the PATH works) to find the project folder.
SOURCE="${BASH_SOURCE[0]}"
while [ -L "$SOURCE" ]; do
  DIR="$(cd "$(dirname "$SOURCE")" && pwd)"
  SOURCE="$(readlink "$SOURCE")"
  [[ "$SOURCE" != /* ]] && SOURCE="$DIR/$SOURCE"
done
cd "$(dirname "$SOURCE")/.."
PORT="${PORT:-47321}"
URL="http://127.0.0.1:${PORT}"
CMUX="${CMUX_BIN:-/Applications/cmux.app/Contents/Resources/bin/cmux}"
[ -x "$CMUX" ] || CMUX="$(command -v cmux || true)"
if [ -z "$CMUX" ]; then
  echo "cmux not found. Install it, or run: npm run serve" >&2
  exit 1
fi
export CMUX_QUIET=1

# Already up? (Check it is our page, not some other program on that port.)
if curl -fsS -m 2 "$URL/" 2>/dev/null | grep -q "Coding Dashboard"; then
  echo "Dashboard already running at $URL; opening a browser pane."
  "$CMUX" browser open "$URL"
  exit 0
fi

npm run --silent build:web

LAYOUT=$(cat <<JSON
{"direction":"horizontal","split":0.3,"children":[
  {"pane":{"surfaces":[{"type":"terminal","name":"Dashboard server","command":"node dist/server.cjs --port ${PORT}"}]}},
  {"pane":{"surfaces":[{"type":"browser","name":"Dashboard","url":"${URL}"}]}}
]}
JSON
)

CREATED=$("$CMUX" new-workspace --name "Coding Dashboard" --cwd "$PWD" --layout "$LAYOUT" --focus true)
echo "$CREATED"
WORKSPACE=$(echo "$CREATED" | grep -o 'workspace:[0-9]*' | head -1)

# The browser pane can load before the server is listening and then sits on a blank page,
# so wait for the server, then point the pane at it.
for _ in $(seq 1 40); do
  if curl -fsS -m 1 "$URL/" 2>/dev/null | grep -q "Coding Dashboard"; then
    BROWSER=$("$CMUX" tree --workspace "$WORKSPACE" | grep '\[browser\]' | grep -o 'surface:[0-9]*' | head -1)
    [ -n "$BROWSER" ] && "$CMUX" browser --surface "$BROWSER" goto "$URL" >/dev/null
    exit 0
  fi
  sleep 0.25
done
echo "The server did not start within 10 seconds; check the Dashboard server pane." >&2
exit 1
