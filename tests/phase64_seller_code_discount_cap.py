#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""الجزء الثاني: كود بائع قانوني الشكل + سقف خصم فارغ يُرفض."""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))


check("seller code canonical base64url only",
      "/^[A-Za-z0-9_-]+$/.test(part)" in INDEX_JS
      and "toString('base64url') !== part" in INDEX_JS
      and "/\\s/.test(code)" in INDEX_JS)
check("seller recovery attempts rate-limited (5 failures lock)",
      "assertSyntheticAttemptAllowed(" in INDEX_JS
      and "'seller-recovery-code'" in INDEX_JS
      and "recordSyntheticFailure('seller-recovery-code')" in INDEX_JS)
check("used seller codes not truncated to last 20",
      "usedCodes.slice(-20)" not in INDEX_JS
      and "expiresAt: payload.expiresAt" in INDEX_JS)
check("empty discount cap refused on server",
      "سقف خصم الوردية مطلوب؛ اكتب نسبة صحيحة" in INDEX_JS)
check("empty discount cap refused in UI with focus",
      "'settingShiftDiscountCap'" in INDEX_HTML
      and "سقف خصم الوردية مطلوب ونسبة صحيحة بين 0 و100" in INDEX_HTML
      and "أو 0 لإغلاق خصم الوردية. لم تُحفظ الإعدادات." in INDEX_HTML
      and "document.getElementById(id).focus();" in INDEX_HTML)

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase64_seller_code_discount_cap_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=120,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase64 node battery passes", result.returncode == 0)

print(f"phase64: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
