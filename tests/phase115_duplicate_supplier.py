#!/usr/bin/env python3
"""المرحلة 115 (2.19.29): تحذير المورد مكرر الاسم (جزء 5)."""
import json, os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT/"index.js").read_text(encoding="utf-8")
HTML = (ROOT/"index.html").read_text(encoding="utf-8")
REPORT = (ROOT/"SYSTEM_REPORT.md").read_text(encoding="utf-8")
GUIDE = (ROOT/"USER_GUIDE.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT/"package.json").read_text(encoding="utf-8"))
LOCK = (ROOT/"package-lock.json").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1; print(f"FAIL: {name} :: {detail}")
VERSION = PACKAGE["version"]
check("version 2.19.30 consistent, 2.19.29 section kept",
      VERSION == "2.19.30"
      and LOCK.count('"version": "2.19.30"') == 2
      and "الإصدار 2.19.30" in HTML
      and "**الإصدار:** 2.19.30" in REPORT
      and "## إصلاحات 2.19.29" in REPORT)
check("server warning + flag outside identity",
      "duplicateSupplierWarning" in JS
      and "'confirmDuplicateSupplier'" in JS
      and "DUPLICATE_SUPPLIER_CONFIRM" in JS)
check("ui confirm retry add+edit",
      HTML.count("DUPLICATE_SUPPLIER_CONFIRM:") == 4
      and HTML.count("confirmDuplicateSupplier = true") == 2
      and "delete copy.confirmDuplicateSupplier" in HTML)
check("guide explains warning", "هيحذرك البرنامج" in GUIDE)
check("phone beside name in purchase picker kept",
      "supplier.name + ' — ' + supplier.phone" in HTML)
env = dict(os.environ); env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home()/"workspace"/"tools"/"bs3"/"node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH","")
result = subprocess.run(["node", str(ROOT/"tests"/"phase115_duplicate_supplier_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0: print(result.stderr.strip())
check("phase115 node battery passes", result.returncode == 0)
print(f"phase115: {checks-failures}/{checks}")
sys.exit(1 if failures else 0)
