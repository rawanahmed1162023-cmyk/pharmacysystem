#!/usr/bin/env python3
"""المرحلة 114 (داخل 2.19.28): تعميم حارس الساعة
المتراجعة على كل منفذ ترحيل مالي وبذرة تدريب صباحية
بلا ختم مستقبلي. السلوك في phase114_clock_guard_node.js
(كل منفذ يُمنع ويُدقَّق باسمه هناك، فلا قائمة أسماء
نصية مكررة هنا)؛ هنا فحوص توصيل: الحارس يستخدم
effectiveNowMs فيجدد الأرضية عند كل ترحيل، بلا حد
تسامح ولا تجاوز مالك ولا كود بائع جديد."""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


check("generalized guard exists",
      "function assertClockNotRolledBackForFinancial" in JS
      and "clock_rollback_financial_blocked" in JS)
# الحارس يجدد الأرضية عبر effectiveNowMs ولا يقرأ
# clock_floor_ms بنفسه، فيتجدد عند كل ترحيل مالي ولو
# جلسة مفتوحة أيامًا بترخيص دائم.
guard = JS.split(
    "function assertClockNotRolledBackForFinancial", 1)[1].split(
    "function loginLockKey", 1)[0]
check("guard evaluates clock state",
      "evaluateClockState()" in guard)
check("guard does not read clock floor itself",
      "clock_floor_ms" not in guard)
check("zero tolerance kept",
      "realNow >= effectiveFloor" in guard)
check("forward jump blocks temporarily",
      "clock_forward_jump_financial_blocked" in guard
      and "موقوف مؤقتًا" in guard)
check("block message auto-resumes, no seller code",
      guard.count("من غير كود بائع") == 3
      and "كلّم البائع" not in guard)
check("no tolerance or override built",
      "clockRollbackTolerance" not in JS
      and "clock_rollback_override" not in JS)
check("seed stamp clamped to now in UTC",
      "now.getTime() - 60000" in JS
      and "stamped.toISOString()" in JS)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase114_clock_guard_node.js")],
    cwd=ROOT, env=env, capture_output=True, text=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-3000:])
check("phase114 node battery green", result.returncode == 0)

print(f"phase114_clock_guard: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
