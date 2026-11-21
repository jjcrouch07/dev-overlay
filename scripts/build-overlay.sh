#!/usr/bin/env bash
# Builds the floating dashboard overlay (macOS) to dist/DashboardOverlay. Needs swiftc (Xcode Command Line Tools).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
swiftc -O overlay/DashboardOverlay.swift -o dist/DashboardOverlay -framework Cocoa -framework WebKit -framework Carbon
echo "Built dist/DashboardOverlay"
# Moves a folder to the Trash for the server's Delete repo, without needing permission to control Finder.
swiftc -O overlay/trash.swift -o dist/trash-helper
echo "Built dist/trash-helper"
