#!/usr/bin/env bash
# Installs two macOS LaunchAgents so the dashboard survives restarts and logins:
#   com.codingdashboard.server   runs dist/server.cjs on the dashboard port (restarted if it dies)
#   com.codingdashboard.overlay  runs dist/DashboardOverlay, which shows only while cmux is the front app
# Both run from THIS checkout, so install from the checkout you keep (main). Re-run after moving it.
# It also adds two cmux automation rules (~/.cmuxterm/automations.json, backed up first) that run
# scripts/cmux-report-focus.sh when the focused workspace changes, so #follow works: cmux only answers programs it
# started itself, and a LaunchAgent is not one of them.
#   scripts/install-overlay.sh [--dry-run] [--no-build] [--rules-only]
# Remove with scripts/uninstall-overlay.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
PORT="${PORT:-47321}"
AGENTS="$HOME/Library/LaunchAgents"
LOGS="$HOME/Library/Logs"
SERVER_LABEL="com.codingdashboard.server"
OVERLAY_LABEL="com.codingdashboard.overlay"
DRY_RUN=0
BUILD=1
RULES_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --no-build) BUILD=0 ;;
    --rules-only) RULES_ONLY=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

add_rules() {
  python3 "$ROOT/scripts/cmux-focus-rules.py" add "$ROOT/scripts/cmux-report-focus.sh" "$PORT"
  CMUX="/Applications/cmux.app/Contents/Resources/bin/cmux"
  [ -x "$CMUX" ] && "$CMUX" automation reload >/dev/null 2>&1 || echo "Run 'cmux automation reload' (or restart cmux) to pick the rules up."
}
if [ "$RULES_ONLY" = 1 ]; then add_rules; exit 0; fi

NODE="$(command -v node || true)"
if [ -z "$NODE" ]; then
  echo "node not found on PATH. Install it (or load nvm), then run this again." >&2
  exit 1
fi
CLAUDE_DIR=""
# cmux puts per-terminal shim folders first on PATH; those vanish with the terminal, so never bake one in.
if CLAUDE_BIN="$(command -v claude 2>/dev/null)" && [[ "$CLAUDE_BIN" != *cmux-cli-shims* ]]; then CLAUDE_DIR="$(dirname "$CLAUDE_BIN"):"; fi
# Agents do not read your shell setup, so give them the folders node, claude and git live in.
AGENT_PATH="$(dirname "$NODE"):${CLAUDE_DIR}$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin"

plist() { # label, then the program arguments
  local label="$1"; shift
  local args=""
  for a in "$@"; do args="$args    <string>$a</string>"$'\n'; done
  cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
$args  </array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$AGENT_PATH</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOGS/$label.log</string>
  <key>StandardErrorPath</key><string>$LOGS/$label.log</string>
</dict>
</plist>
PLIST
}

SERVER_PLIST="$(plist "$SERVER_LABEL" "$NODE" "$ROOT/dist/server.cjs" --port "$PORT")"
OVERLAY_PLIST="$(plist "$OVERLAY_LABEL" "$ROOT/dist/DashboardOverlay" --url "http://127.0.0.1:${PORT}/#follow")"

if [ "$DRY_RUN" = 1 ]; then
  echo "== $AGENTS/$SERVER_LABEL.plist"; echo "$SERVER_PLIST"
  echo "== $AGENTS/$OVERLAY_LABEL.plist"; echo "$OVERLAY_PLIST"
  echo "== cmux rules (~/.cmuxterm/automations.json): run PORT=$PORT '$ROOT/scripts/cmux-report-focus.sh' on workspace.selected and surface.focused"
  exit 0
fi

if [ "$BUILD" = 1 ]; then
  (cd "$ROOT" && npm run --silent build:web && ./scripts/build-overlay.sh)
fi
for f in "$ROOT/dist/server.cjs" "$ROOT/dist/DashboardOverlay"; do
  [ -e "$f" ] || { echo "Missing $f. Run without --no-build." >&2; exit 1; }
done

mkdir -p "$AGENTS" "$LOGS"
UID_NUM="$(id -u)"
for label in "$OVERLAY_LABEL" "$SERVER_LABEL"; do
  launchctl bootout "gui/$UID_NUM/$label" 2>/dev/null || true
done
# Anything started by hand would hold the port or draw a second panel.
pkill -f "dist/server.cjs --port $PORT" 2>/dev/null || true
pkill -x DashboardOverlay 2>/dev/null || true
sleep 1

echo "$SERVER_PLIST" > "$AGENTS/$SERVER_LABEL.plist"
echo "$OVERLAY_PLIST" > "$AGENTS/$OVERLAY_LABEL.plist"
plutil -lint "$AGENTS/$SERVER_LABEL.plist" "$AGENTS/$OVERLAY_LABEL.plist" >/dev/null
launchctl bootstrap "gui/$UID_NUM" "$AGENTS/$SERVER_LABEL.plist"
launchctl bootstrap "gui/$UID_NUM" "$AGENTS/$OVERLAY_LABEL.plist"
add_rules
echo "Installed. The server and overlay now start at login and restart if they quit."
echo "Running from: $ROOT"
echo "Logs: $LOGS/$SERVER_LABEL.log and $LOGS/$OVERLAY_LABEL.log"
echo "Remove with: $ROOT/scripts/uninstall-overlay.sh"
