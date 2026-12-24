#!/usr/bin/env python3
"""المرحلة 93 (2.19.25): مبلغ تأكيد تسوية المالك يُجلب
طازجًا من مصدر التسوية نفسه، وفشل الجلب يوقف التسوية."""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
INDEX_JS = (ROOT / "index.js").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
VERSION = json.loads(
    (ROOT / "package.json").read_text(encoding="utf-8"))["version"]

checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


def version_tuple(value):
    return tuple(int(part) for part in value.split("."))


check("version at least 2.19.25",
      version_tuple(VERSION) >= (2, 19, 25), VERSION)
check("preview handler owner-only from settlement source",
      "reports:ownerSettlementPreview" in INDEX_JS
      and "{ forSettlement: true }" in INDEX_JS)
check("preload exposes preview",
      "ownerSettlementPreview" in PRELOAD
      and "reports:ownerSettlementPreview" in PRELOAD)

fn_start = HTML.index("async function ownerSettlement()")
fn_end = HTML.index("// سجل التقفيلات (الإصدار", fn_start)
fn = HTML[fn_start:fn_end]
check("confirmation fetches fresh preview",
      "await api.ownerSettlementPreview()" in fn)
check("confirmation no longer reads stale summary",
      "lastShiftSummary" not in fn)
check("fetch failure stops before confirm and settle",
      fn.index("ownerSettlementPreview") < fn.index("confirm(")
      and "ما اتنفذتش التسوية" in fn)
check("guide documents fresh amount and stop on failure",
      "يُجلب طازجًا لحظة الضغط" in GUIDE
      and "ما تتنفذش التسوية" in GUIDE)
check("system report records 2.19.25",
      "## إصلاحات 2.19.25 (مبلغ تأكيد تسوية المالك طازج)" in REPORT)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" /
                 "phase93_owner_settlement_preview_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase93 node battery passes", result.returncode == 0)
print(f"phase93: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
