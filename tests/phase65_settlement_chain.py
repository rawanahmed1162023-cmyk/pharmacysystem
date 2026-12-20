#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""الجزء الثالث: تسوية المالك تقطع سلسلة الدرج بحدثها نفسه."""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))


check("settlement event order decides chain cut",
      "action = 'owner_settlement'" in INDEX_JS
      and "Number(settlementAudit.id) > Number(closingAudit.id)" in INDEX_JS)
check("equal movement cutoffs no longer block settlement cut",
      "settlement.cashbox_cutoff_id >\n        previous.cashbox_cutoff_id;" not in INDEX_JS)
check("home drawer balance comes from settlement chain",
      "drawer_balance: drawerChain.expected_cents / 100" in INDEX_JS)
check("past zero-length closing refused",
      "فترة التقفيل صفرية وفي الماضي" in INDEX_JS)
check("no counted amount added to owner settlement",
      "reports:ownerSettlement" in INDEX_JS
      and "const amountCents = Math.max(expectedCents, 0);" in INDEX_JS)

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase65_settlement_chain_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=180,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase65 node battery passes", result.returncode == 0)

print(f"phase65: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
