#!/usr/bin/env bash
# Run BY CMUX (an automation rule) whenever the focused workspace or surface changes. Because cmux starts it, it is
# allowed to ask cmux things that a LaunchAgent is refused. It finds the focused workspace's folder and tells the
# dashboard server, which only keeps it when it is inside a repo the dashboard lists.
#   PORT (default 47321) and CMUX_BIN can be overridden.
set -u
CMUX="${CMUX_BIN:-/Applications/cmux.app/Contents/Resources/bin/cmux}"
PORT="${PORT:-47321}"
[ -x "$CMUX" ] || exit 0

REF="$("$CMUX" identify 2>/dev/null | awk '/"focused"/{f=1} f && /"workspace_ref"/{gsub(/[",]/, "", $3); print $3; exit}')"
[ -n "$REF" ] || exit 0
CWD="$("$CMUX" sidebar-state --workspace "$REF" 2>/dev/null | sed -n 's/^focused_cwd=//p' | head -1)"
[ -n "$CWD" ] || exit 0

ESC="${CWD//\\/\\\\}"
ESC="${ESC//\"/\\\"}"
curl -sS -m 3 -X POST \
  -H 'content-type: application/json' -H 'x-coding-dashboard: 1' \
  --data "{\"cwd\":\"$ESC\"}" "http://127.0.0.1:${PORT}/api/focus" >/dev/null 2>&1 || true
