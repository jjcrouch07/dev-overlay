#!/usr/bin/env bash
# Opens the Coding Dashboard in cmux.
#   dashboard                typed in a cmux terminal: starts the server in the background if it isn't running and
#                            opens (or reuses) a browser pane in THIS workspace.
#   dashboard --new-workspace  makes a new workspace: the server in a terminal beside a browser pane. This is what
#                            Obsidian uses, since it isn't inside a cmux workspace.
#   dashboard --stop         stops the background server.
# PORT and CMUX_BIN can be overridden.
set -euo pipefail

# Where the command was typed, before we move into the project folder below.
CALLER_DIR="$PWD"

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

# Is our server answering? (Check it is our page, not some other program on that port.)
server_up() {
  curl -fsS -m 2 "$URL/" 2>/dev/null | grep -q "Coding Dashboard"
}

if [ "${1:-}" = "--stop" ]; then
  # With the LaunchAgent installed, macOS would restart a killed server at once, so unload it first.
  if launchctl bootout "gui/$(id -u)/com.codingdashboard.server" 2>/dev/null; then
    echo "Stopped the dashboard server agent (it starts again at your next login; scripts/uninstall-overlay.sh removes it)."
    exit 0
  fi
  pkill -f "dist/server.cjs --port ${PORT}" && echo "Stopped the dashboard server on port ${PORT}." || echo "No dashboard server running on port ${PORT}."
  exit 0
fi

# The page to open: the repo you typed the command in, when the dashboard lists it (its linked worktree is
# preselected when you're in one); otherwise the list of all repos.
page_url() {
  local common repo top query
  common=$(git -C "$CALLER_DIR" rev-parse --git-common-dir 2>/dev/null) || {
    echo "Not inside a git repo; showing all repos." >&2
    echo "$URL"
    return
  }
  [[ "$common" = /* ]] || common="$(cd "$CALLER_DIR" && cd "$common" && pwd)"
  repo=$(dirname "$common")
  top=$(git -C "$CALLER_DIR" rev-parse --show-toplevel 2>/dev/null) || top="$repo"
  # Only link to a repo the dashboard actually lists (it hides some, and skips repos outside its folder).
  if ! curl -fsS -m 5 "$URL/api/repos" 2>/dev/null | grep -qF "\"path\":\"$repo\""; then
    echo "$repo isn't on the dashboard (hidden in Obsidian, outside the scanned folder, or nested deeper than <folder>/<repo>); showing all repos." >&2
    echo "$URL"
    return
  fi
  echo "Opening $(basename "$repo")${top:+$([ "$top" != "$repo" ] && echo " (worktree $(basename "$top"))")}." >&2
  query="repo=$(node -p 'encodeURIComponent(process.argv[1])' "$repo")"
  if [ "$top" != "$repo" ]; then
    query="$query&worktree=$(node -p 'encodeURIComponent(process.argv[1])' "$top")"
  fi
  echo "$URL/#$query"
}

# Typed in a cmux terminal (cmux sets CMUX_WORKSPACE_ID there): put the browser in this workspace.
if [ -n "${CMUX_WORKSPACE_ID:-}" ] && [ "${1:-}" != "--new-workspace" ]; then
  if ! server_up; then
    npm run --silent build:web
    LOG="${TMPDIR:-/tmp}/coding-dashboard-${PORT}.log"
    # Detached, so it outlives this terminal; `dashboard --stop` ends it.
    nohup node dist/server.cjs --port "$PORT" >"$LOG" 2>&1 &
    disown
    for _ in $(seq 1 40); do
      server_up && break
      sleep 0.25
    done
    if ! server_up; then
      echo "The server did not start within 10 seconds. Log: $LOG" >&2
      exit 1
    fi
  fi
  PAGE=$(page_url)
  # Reuse a dashboard pane already open in this workspace instead of stacking another.
  EXISTING=$("$CMUX" tree --workspace "$CMUX_WORKSPACE_ID" 2>/dev/null | grep '\[browser\]' | grep "127.0.0.1:${PORT}" | grep -o 'surface:[0-9]*' | head -1 || true)
  if [ -n "$EXISTING" ]; then
    "$CMUX" browser --surface "$EXISTING" goto "$PAGE" >/dev/null
    echo "Dashboard pane already open in this workspace ($EXISTING); showing ${PAGE#"$URL"}."
  else
    "$CMUX" browser open "$PAGE"
  fi
  exit 0
fi

# Not in a cmux workspace (Obsidian, Finder): make a new workspace with the server and the page side by side.
if server_up; then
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
