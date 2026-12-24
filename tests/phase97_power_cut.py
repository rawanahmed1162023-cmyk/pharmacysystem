#!/usr/bin/env python3
"""المرحلة 97 (2.19.28): دفعة انقطاع الكهرباء 1 و2 و3."""
import os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
DB = (ROOT / "database.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# 1) تعميم المفتاح المعلّق + مسح/تحذير تعارض + مصالحة دخول
check("pending key reuse generalized to all durable kinds",
      "kind === 'sale' || kind === 'purchase'" not in HTML
      and "مفتاح معلّق لأي عملية دائمة" in HTML)
for kind in ["supplier-payment", "supplier-add", "medicine-add",
             "treasury-manual", "customer-payment", "shift-note-add",
             "customer-request-add", "expense-add"]:
    check(f"conflict clear/warn wired: {kind}",
          f"handleAttemptConflict('{kind}'" in HTML)
check("reconcile wired ui+preload+server+login",
      "reconcilePendingAttemptKeys" in HTML
      and "await reconcilePendingAttemptKeys();" in HTML
      and HTML.index("await reconcilePendingAttemptKeys();")
      < HTML.index("applyRoleVisibility();\n  showHome();")
      and "attempts:reconcile" in PRELOAD
      and "ipcMain.handle('attempts:reconcile'" in JS
      and "completed_attempt_requests" in JS.split(
          "ipcMain.handle('attempts:reconcile'")[1].split(
          "ipcMain.handle('auth:setupOwner'")[0])

# 2) ترحيل المصروفات ذرّي + إصلاح فارغ متضرر
migration = DB.split("expenseMovementsExisted", 1)[1].split(
    "CREATE TABLE IF NOT EXISTS users")[0]
check("expense movements create+fill one transaction",
      "db.transaction(() => {" in migration
      and migration.index("db.transaction")
      < migration.index("CREATE TABLE IF NOT EXISTS expense_movements")
      < migration.index("INSERT INTO expense_movements"))
check("damaged empty table repair guarded by count zero",
      "movementsCount === 0" in migration
      and "!expenseMovementsExisted || movementsCount === 0" in migration)

# 3) رسالة استعادة منقطعة والعلامة بعد الإقرار
check("not-completed restore state returned with marker kept",
      "state: 'restore-not-completed'" in JS
      and "markerPath," in JS)
startup = JS.split("const recovery = recoverInterruptedRestore();")[1]
check("startup shows explicit message then clears marker",
      "الاستعادة لم تكتمل" in startup
      and "بياناتك" in startup.split("needs-emergency")[0]
      and startup.index("showMessageBoxSync")
      < startup.index("fs.unlinkSync(recovery.markerPath)"))

check("guide/report document power-cut batch",
      "الاستعادة لم تكتمل" in GUIDE
      and "انقطاع الكهرباء 1 و2 و3" in REPORT)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase97_power_cut_node.js")],
    capture_output=True, text=True, env=env)
print(result.stdout, end="")
if result.returncode != 0:
    print(result.stderr, end="", file=sys.stderr)
check("node battery green", result.returncode == 0)

print(f"phase97: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
