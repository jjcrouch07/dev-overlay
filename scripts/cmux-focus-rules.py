#!/usr/bin/env python3
"""Adds or removes the dashboard's cmux automation rules in ~/.cmuxterm/automations.json.

  cmux-focus-rules.py add <script path> <port>
  cmux-focus-rules.py remove

Only rules whose id starts with "coding-dashboard-" are ever touched. An existing file is backed up first.
"""
import json, os, shutil, sys, time

PATH = os.path.expanduser("~/.cmuxterm/automations.json")
PREFIX = "coding-dashboard-"
EVENTS = {"coding-dashboard-focus-workspace": "workspace.selected", "coding-dashboard-focus-surface": "surface.focused"}

def load():
    if not os.path.exists(PATH):
        return {"version": 1, "rules": []}
    with open(PATH) as f:
        data = json.load(f)
    if not isinstance(data, dict) or not isinstance(data.get("rules", []), list):
        sys.exit(f"{PATH} is not in the expected shape; leaving it alone.")
    data.setdefault("version", 1)
    data.setdefault("rules", [])
    return data

def save(data):
    os.makedirs(os.path.dirname(PATH), exist_ok=True)
    if os.path.exists(PATH):
        shutil.copy2(PATH, f"{PATH}.bak-{time.strftime('%Y%m%d-%H%M%S')}")
    with open(PATH, "w") as f:
        json.dump(data, f, indent=2)
        f.write("\n")

def strip(data):
    data["rules"] = [r for r in data["rules"] if not str(r.get("id", "")).startswith(PREFIX)]

def main(argv):
    if not argv or argv[0] not in ("add", "remove"):
        sys.exit(__doc__)
    data = load()
    strip(data)
    if argv[0] == "add":
        if len(argv) != 3:
            sys.exit(__doc__)
        script, port = argv[1], argv[2]
        for rule_id, event in EVENTS.items():
            data["rules"].append({
                "id": rule_id,
                "when": {"event": event},
                "rate_limit": {"interval_seconds": 1, "maximum": 5},
                "then": [{"action": "run", "command": f"PORT={port} '{script}'", "timeout_seconds": 10}],
            })
    save(data)
    print(f"{'Added' if argv[0] == 'add' else 'Removed'} the dashboard rules in {PATH}")

main(sys.argv[1:])
