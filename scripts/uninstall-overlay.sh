#!/usr/bin/env bash
# Removes the dashboard LaunchAgents installed by scripts/install-overlay.sh and stops both programs.
set -euo pipefail
AGENTS="$HOME/Library/LaunchAgents"
UID_NUM="$(id -u)"
for label in com.codingdashboard.overlay com.codingdashboard.server; do
  launchctl bootout "gui/$UID_NUM/$label" 2>/dev/null || true
  rm -f "$AGENTS/$label.plist"
done
python3 "$(cd "$(dirname "$0")" && pwd -P)/cmux-focus-rules.py" remove || true
/Applications/cmux.app/Contents/Resources/bin/cmux automation reload >/dev/null 2>&1 || true
echo "Removed the dashboard server and overlay agents, and their cmux rules."
