#!/usr/bin/env bash
# Builds the floating dashboard overlay (macOS) to dist/DashboardOverlay. Needs swiftc (Xcode Command Line Tools).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
swiftc -O overlay/DashboardOverlay.swift -o dist/DashboardOverlay -framework Cocoa -framework WebKit -framework Carbon
echo "Built dist/DashboardOverlay"
