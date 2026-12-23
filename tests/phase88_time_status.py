#!/usr/bin/env python3
"""المرحلة 88 (2.19.20): رسائل الزمن الصادقة.

ترخيص منتهٍ بلا أيام سالبة، ونسخة مستقبلية الاسم لا تخفي
نسخة اليوم، وبطارية mega10 تؤرخ حركات المصروفات للخلف.
"""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
LOCK = (ROOT / "package-lock.json").read_text(encoding="utf-8")
MEGA10 = (ROOT / "tests/mega/mega10_multiday_shifts.py").read_text(
    encoding="utf-8")

checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


VERSION = PACKAGE["version"]
check("version consistent",
      VERSION >= "2.19.20"
      and LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT
      and "## إصلاحات 2.19.20" in REPORT)
check("license expiry judged by instant, not day sign",
      "const expired = expiryMs < nowMs;" in HTML
      and "expiringSoon: !expired && daysLeft <= 14" in HTML)
check("server expired verdict wins in UI",
      "license.reason === 'expired'" in HTML
      and "التفعيل: انتهى في" in HTML
      and "if (!expired && info.expiringSoon)" in HTML)
check("read-only banner remains the expired explanation",
      'id="readOnlyBanner"' in HTML
      and "وضع القراءة فقط: الترخيص منتهٍ" in HTML)
check("backup future state wired to both surfaces",
      "state: hasFuture ? 'future' : 'none'" in HTML
      and "info.state === 'future'" in HTML
      and HTML.count("backupStatusText(backupStatusInfo(") == 1
      and "badge.textContent = '💾 ' + text;" in HTML
      and "line.textContent = text;" in HTML)
check("guide documents future backup warning",
      "نسخة بتاريخ مستقبلي فراجع ساعة الجهاز" in GUIDE)
check("mega10 backdates expense movements",
      '"expense_movements"' in MEGA10)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
result = subprocess.run(
    ["node", str(ROOT / "tests/phase88_time_status_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=120)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase88 node battery passes", result.returncode == 0)
print(f"phase88: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
