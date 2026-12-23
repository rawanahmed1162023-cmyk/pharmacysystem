#!/usr/bin/env python3
"""المرحلة 94 (2.19.26): درج الفترة الفعلي وفرق تقفيل داخلها."""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
LOCK = (ROOT / "package-lock.json").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


VERSION = PACKAGE["version"]
check(
    "current version consistent across surfaces",
    LOCK.count(f'"version": "{VERSION}"') == 2
    and f"الإصدار {VERSION}" in HTML
    and f"**الإصدار:** {VERSION}" in REPORT
    and "## إصلاحات 2.19.26" in REPORT,
)
check(
    "server anchors actual drawer at period end",
    "actualChain = shiftChainContext(toIso, toIso" in JS
    and "closing_variance_inside_period" in JS
    and "expected_drawer_total: actualChain.expected_cents / 100" in JS,
)
check(
    "screen/print variance line only nonzero",
    "فرق تقفيل داخل الفترة" in HTML
    and "summary.closing_variance_inside_period" in HTML,
)
check(
    "guide explains actual period drawer",
    "فرق تقفيل داخل الفترة" in GUIDE and "7900 لا 8000" in GUIDE,
)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase94_period_drawer_variance_node.js")],
    cwd=ROOT,
    env=env,
    text=True,
    capture_output=True,
    timeout=180,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase94 node battery passes", result.returncode == 0)
print(f"phase94: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
