#!/usr/bin/env bash
# Print GitHub Release notes for a tag from CHANGELOG.md.
# Usage: scripts/release-notes.sh <tag> [changelog-path]
# Tag vYYYY.MM.DD (or vYYYY.MM.DD-2) maps to the heading "## [YYYY.MM.DD]" (or "-2").
# Exits 1 when the section is missing or empty, so a release is never published blank.
set -euo pipefail

tag="${1:?usage: release-notes.sh <tag> [changelog-path]}"
changelog="${2:-CHANGELOG.md}"
version="${tag#v}"

body="$(awk -v heading="## [${version}]" '
  index($0, "## [") == 1 { active = ($0 == heading || index($0, heading " ") == 1); next }
  active { print }
' "$changelog")"

if ! printf '%s' "$body" | grep -q '[^[:space:]]'; then
  echo "No CHANGELOG section for ${version}" >&2
  exit 1
fi

# $(...) already dropped trailing newlines from $body.
printf '%s\n\nProvided as is, no support, not for sale.\n' "$body"
