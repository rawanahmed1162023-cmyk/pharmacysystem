#!/usr/bin/env python3
"""المرحلة 81 (2.19.12): وسيلة دفع المصروف."""
import json, os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT/"index.js").read_text(encoding="utf-8")
HTML = (ROOT/"index.html").read_text(encoding="utf-8")
DB = (ROOT/"database.js").read_text(encoding="utf-8")
GUIDE = (ROOT/"USER_GUIDE.md").read_text(encoding="utf-8")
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
      and "## إصلاحات 2.19.12" in REPORT)
check("ui method fields default cash",
      'id="expensePaymentMethod"' in HTML
      and 'id="editExpensePaymentMethod"' in HTML
      and HTML.count('<option value="cash" selected>كاش</option>') >= 2)
check("server whitelist + movements",
      "expensePaymentMethodOf" in JS
      and "recordExpenseMovement" in JS
      and "FROM expense_movements e" in JS)
check("migration default cash + backfill",
      "ADD COLUMN payment_method" in DB
      and "expense_movements" in DB)
check("guide documents method", "وسيلة دفع المصروف" in GUIDE)
check("shift summary explains noncash expenses",
      "مصروفات غير نقدية في الفترة" in HTML
      and "مدفوعات موردين + فائض مرتجع شراء − مصروفات" in HTML)
check("delete confirm keeps name and amount",
      "(expense.payment_method &&" in HTML)
env = dict(os.environ); env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home()/"workspace"/"tools"/"bs3"/"node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH","")
result = subprocess.run(["node", str(ROOT/"tests"/"phase81_expense_payment_method_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0: print(result.stderr.strip())
check("phase81 node battery passes", result.returncode == 0)
print(f"phase81: {checks-failures}/{checks}")
sys.exit(1 if failures else 0)
