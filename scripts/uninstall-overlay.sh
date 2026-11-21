#!/usr/bin/env bash
# Removes the dashboard LaunchAgents installed by scripts/install-overlay.sh and stops both programs.
set -euo pipefail
AGENTS="$HOME/Library/LaunchAgents"
UID_NUM="$(id -u)"
for label in com.codingdashboard.overlay com.codingdashboard.server; do
  launchctl bootout "gui/$UID_NUM/$label" 2>/dev/null || true
  rm -f "$AGENTS/$label.plist"
done
echo "Removed the dashboard server and overlay agents."
