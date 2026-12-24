#!/usr/bin/env python3
"""المرحلة 116 (2.19.30): ملصقات خزينة عربية + معرف مورد
مكرر في الجدول + خام/مطروح/صافي بلا تكلفة."""
import json, os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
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
check("version 2.19.30 consistent",
      PACKAGE["version"] == "2.19.30"
      and LOCK.count('"version": "2.19.30"') == 2
      and "الإصدار 2.19.30" in HTML
      and "**الإصدار:** 2.19.30" in REPORT
      and "## إصلاحات 2.19.30" in REPORT)
check("withdrawn accountant number corrected in report",
      "غير موثقين عندنا ومسحوبان صراحة" in REPORT
      and "جاهزية المحاسب مبنية على الموثق فقط" in REPORT)
check("guide documents gross/deductions/net",
      "الخام ناقص المطروح يساوي الصافي" in GUIDE)
env = dict(os.environ); env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home()/"workspace"/"tools"/"bs3"/"node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH","")
result = subprocess.run(
    ["node", str(ROOT/"tests"/"phase116_labels_supplier_uncosted_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0: print(result.stderr.strip())
check("phase116 node battery passes", result.returncode == 0)
print(f"phase116: {checks-failures}/{checks}")
sys.exit(1 if failures else 0)
