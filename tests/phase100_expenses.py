#!/usr/bin/env python3
"""المرحلة 100: دفعة المصروفات (4 دفعات معتمدة من أحمد)."""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


check("1 Enter navigates never saves expense",
      "submitOnEnter('expenseTitle'" not in HTML
      and "submitOnEnter('expenseAmount'" not in HTML
      and "expenseEnterNext('expenseTitle', 'expenseAmount')" in HTML
      and "expenseEnterNext('expenseAmount', 'expenseCategory')" in HTML
      and "expenseEnterNext('expenseCategory', 'expensePaymentMethod')" in HTML
      and "expenseEnterNext('expensePaymentMethod', 'expenseNotes')" in HTML)
check("1 category resets and named success",
      "document.getElementById('expenseCategory').value = 'أخرى'" in HTML
      and "تم حفظ مصروف «' + title" in HTML
      and "formatExpenseMoney(amount)" in HTML)
check("2 summary from movements same basis as profit",
      "FROM expense_movements" in JS.split("expenses:getSummary")[1][:1200]
      and "direction = 'out'" in JS.split("expenses:getSummary")[1][:1200]
      and "!summary.monthTotal && !summary.total" in HTML)
check("2 guide owner draw manual treasury not expense",
      "سحب المالك لنفسه ليس مصروفًا" in GUIDE
      and "حركة خزينة يدوية خارجة ببيان «سحب مالك»" in GUIDE
      and "سحب المالك المسجل مصروفًا" not in GUIDE
      and "Enter في خانات المصروف ينقّل" in GUIDE)
check("3 delete audit snapshot and notes column and confirm identity",
      "التصنيف «' + (expense.category" in JS
      and "الملاحظات «' + (expense.notes" in JS
      and "expense.created_by_name" in JS
      and "<th>ملاحظات</th>" in HTML
      and "expense.notes || '—'" in HTML
      and "formatLocalDateTime(expense.created_at)" in HTML
      and "expense.created_by_name || '—'" in HTML)
check("3 busy guard add edit delete and legacy category option",
      HTML.count("if (expenseBusy) return;") >= 3
      and "legacyExpenseCategory" in HTML)
check("4 cap announced thousands contract unified",
      "معروض ' + expenses.length + ' من '" in HTML
      and "total_matching" in HTML
      and "toLocaleString('en-US'" in HTML
      and "u.username AS created_by_name" not in
          JS.split("expenses:getAll")[1][:900])
check("no killed hanika built",
      "expenses:search" not in JS
      and "مسحوبات المالك" not in HTML)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase100_expenses_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase100 node battery passes", result.returncode == 0)
print(f"phase100: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
