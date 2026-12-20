#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""آخر حتة في الجزء الخامس: منع تكرار دائم خزينة/مصروف."""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))


check("durable attempt table migration is idempotent",
      "CREATE TABLE IF NOT EXISTS completed_attempt_requests" in DATABASE_JS
      and "attempt_key TEXT PRIMARY KEY" in DATABASE_JS)
check("server stores attempt inside operation transaction",
      "function runWithDurableAttemptKey" in INDEX_JS
      and "INSERT INTO completed_attempt_requests" in INDEX_JS
      and "'expense-add', expenseActor, expense" in INDEX_JS
      and "'treasury-manual', treasuryActor, data" in INDEX_JS)
check("UI persists pending key before send and clears after success",
      "bershama-pending-attempt:" in INDEX_HTML
      and "durableAttemptKeyFor('expense-add', payload)" in INDEX_HTML
      and "durableAttemptKeyFor('treasury-manual', payload)" in INDEX_HTML
      and "clearDurableAttemptKey('expense-add')" in INDEX_HTML
      and "clearDurableAttemptKey('treasury-manual')" in INDEX_HTML)
check("rejected fifth-part items were not added",
      "owner_alert" not in INDEX_JS
      and "owner_alert" not in INDEX_HTML)

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase67_durable_attempt_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=180,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase67 node battery passes", result.returncode == 0)

print(f"phase67: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
