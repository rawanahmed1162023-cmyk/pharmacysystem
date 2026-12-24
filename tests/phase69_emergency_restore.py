#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""استعادة الطوارئ الآمنة (2.19.2)."""
import json, os, subprocess, sys
from pathlib import Path
REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
VERSION = json.loads((REPO / "package.json").read_text(encoding="utf-8"))["version"]
checks = failures = 0
def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))
check("version badge matches package.json",
      f"الإصدار {VERSION}" in INDEX_HTML, VERSION)
check("emergency uses shared restore gate",
      "inspectRestoreCandidate(sourcePath)" in INDEX_JS
      and "validateRestoreCandidate" in INDEX_JS
      and "runEmergencyRestore" in INDEX_JS)
check("identity before confirm",
      # الاستدعاء متعدد الأسطر وبوسيط لقطة إضافي؛
      # التطبيع يفحص الشكل الفعلي لا تنسيق السطر.
      "restoreIdentityLines( sourcePath, info, true, null,"
      in " ".join(INDEX_JS.split())
      and "آخر نشاط مسجل" in INDEX_JS)
check("atomic emergency install",
      "installEmergencySnapshot" in INDEX_JS
      and "restore-pending.json" in INDEX_JS
      and "corrupt-" in INDEX_JS)
check("auto integrity error recorded and cleared",
      INDEX_JS.count("lastAutoBackupError = null") >= 2
      and "فشل فحص سلامة النسخة التلقائية" in INDEX_JS)
check("old invoices permission untouched",
      "['sales:view', 'sales:return', 'sales:create']" in INDEX_JS)
env = dict(os.environ)
env["TZ"] = "Africa/Cairo"  # فحص الوقت المحلي يفترض توقيت القاهرة
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(["node", str(REPO / "tests" / "phase69_emergency_restore_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase69 node battery passes", result.returncode == 0)
print(f"phase69: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
