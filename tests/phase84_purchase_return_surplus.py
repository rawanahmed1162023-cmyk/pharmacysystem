#!/usr/bin/env python3
"""المرحلة 84 (2.19.15): فائض مرتجع الشراء بمبلغه ووسيلته واتجاهه."""
import json, os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT/"index.js").read_text(encoding="utf-8")
HTML = (ROOT/"index.html").read_text(encoding="utf-8")
REPORT = (ROOT/"SYSTEM_REPORT.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT/"package.json").read_text(encoding="utf-8"))
LOCK = (ROOT/"package-lock.json").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1; print(f"FAIL: {name} :: {detail}")
VERSION = PACKAGE["version"]
check("current version consistent across surfaces",
      LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT
      and "## إصلاحات 2.19.15" in REPORT)
check("server canonical refund amount",
      "refund_amount:" in JS and "total_refund_amount" in JS)
check("screen statement print direction",
      HTML.count("رُدّ من المورد") >= 4
      and "رُدت للمورد" not in HTML
      and "هيترد للمورد" not in HTML)
env = dict(os.environ); env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home()/"workspace"/"tools"/"bs3"/"node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH","")
result = subprocess.run(
    ["node", str(ROOT/"tests"/"phase84_purchase_return_surplus_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0: print(result.stderr.strip())
check("phase84 node battery passes", result.returncode == 0)
print(f"phase84: {checks-failures}/{checks}")
sys.exit(1 if failures else 0)
