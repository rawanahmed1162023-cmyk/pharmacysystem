#!/usr/bin/env python3
"""المرحلة 162: حماية لعب التواريخ بقرار المالك.
السلوك في phase162_clock_jump_node.js بمعالجات حقيقية؛
هنا فحوص توصيل: لا كود بائع ولا «كلّم البائع» في رسائل
الساعة، حدث resume لنوم الجهاز، تصنيف حالة الاشتباه
غير مصدّرة، دمجها عند الاستعادة، وتسميات تدقيق عربية،
والدليل يقول نفس القرار."""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


check("forward jump guard exists",
      "clock_forward_jump_financial_blocked" in JS
      and "clock_jump_state" in JS)
check("no seller exit in clock messages",
      "كلّم البائع وما تقدّمهاش" not in JS
      and "من غير كود بائع" in JS)
check("floor never lowered",
      "return Math.max(realNow, floor)" not in JS
      or "effective: Math.max(realNow, floor)" in JS)
check("resume resets clock anchor",
      "powerMonitor.on('resume', resetClockAnchorAfterResume)" in JS)
check("jump state classified non-export",
      "'clock_jump_state'," in JS.split(
          "NON_EXPORT_SETTINGS_KEYS", 1)[1].split("];", 1)[0])
check("restore merge keeps jump state",
      "mergedClockJumpState" in JS)
for action in [
        "clock_forward_jump_detected",
        "clock_forward_jump_sale_blocked",
        "clock_forward_jump_financial_blocked",
        "clock_jump_cleared",
        "clock_jump_accepted"]:
    check("audit label " + action,
          JS.count(action) >= 2)
check("guide states auto-resume decision",
      "هيشتغل لوحده من غير كود بائع" in GUIDE
      and "لا يقفل نهائيًا بسبب التاريخ" in GUIDE)
check("guide has no seller clock exit",
      "قدّمتها كبيرًا بالغلط وصححتها ولسه واقف كلّم البائع"
      not in GUIDE)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase162_clock_jump_node.js")],
    cwd=ROOT, env=env, capture_output=True, text=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-3000:])
check("phase162 node battery green", result.returncode == 0)

print(f"phase162_clock_jump: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
