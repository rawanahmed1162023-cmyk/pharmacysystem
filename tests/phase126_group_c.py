#!/usr/bin/env python3
"""المرحلة 126: مجموعة ج — تدقيق/نزاع + نهاية سنة + دعم/يوم عطل.
ثابت واجهة وأدلة + بطارية عقدة وظيفية. غير المشروط فقط."""
import os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
DBJS = (ROOT / "database.js").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# تدقيق 1: تصحيحات ونسبة وسبب مصروف
check("payment corrections table", "payment_corrections" in DBJS and "payment_corrections" in JS)
check("correction statement ui", "سطر تصحيح" in HTML)
check("treasury corrected by ui", "صحّحها" in HTML and "corrected_by" in JS)
check("expense reason server", "سبب حذف المصروف" in JS and "سبب تعديل المصروف" in JS)
check("expense reason ui prompt", "expenseReason" in HTML or "سبب الحذف" in HTML)

# تدقيق 2: تجميد تقفيل ولقطة منفذ
check("closing noncash stamp", "card_total_cents" in DBJS and "instapay_count" in DBJS)
check("closing print identity", "printShiftClosingId" in HTML
      and "إعادة توليد" in HTML and "وقت الطباعة" in HTML)
check("audit actor stamp", "actor_display_name" in DBJS and "actor_role" in DBJS)
check("executor print lines", "printInvoiceExecutor" in HTML
      and "printPurchaseExecutor" in HTML and "printPaymentExecutor" in HTML)
check("executor_name columns", "executor_name" in DBJS)

# تدقيق 3: استرجاع
check("audit search ui+server", "auditSearch" in HTML and "opts.search" in JS)
check("audit filtered print owner", "audit:logPrint" in JS and "logAuditPrint" in PRELOAD
      and "printAuditLog" in HTML)
check("audit print kind not profit",
      "reportKind: 'audit'" in HTML
      and "context.reportKind === 'audit'" in HTML
      and "context.reportKind === 'profit'" in HTML)
check("treasury date+more ui", "treasuryFrom" in HTML and "treasuryMoreBtn" in HTML)
check("movement timeline ui", "movementTimeline" in HTML and "timeline" in JS)

# نهاية سنة
check("expense category snapshot", "category_snapshot" in DBJS
      and "expenses_by_category" in JS)
check("closings variance total ui", "إجمالي فروق التقفيلات" in HTML)
check("export readme year lines",
      "كل السنوات" in JS and "حدّ السنة" in JS and "opened_stock" in JS)
check("profit print basis lines",
      "أساس التوقيت" in HTML and "ربح الآجل يوم البيع" in HTML
      and "للعلم — داخل" in HTML)
check("year-end guide section", "نهاية السنة" in GUIDE and "31/12" in GUIDE)

# دعم / يوم عطل (نصي، بلا حدود تجارية ولا قرارات)
check("support never-send rule", "متبعتش أبدًا" in GUIDE
      and "لن يطلب كلمة مرورك" in GUIDE)
check("support five-line report", "بلاغ العطل في خمسة سطور" in GUIDE)
check("paper counter plan", "بيع ورقي" in GUIDE and "أُدخلت" in GUIDE)
check("printer scanner checklist", "البيع اتسجل" in GUIDE and "الماسح" in GUIDE)
check("corrupt db order", "ما تحذفش مجلد البيانات" in GUIDE)
check("update safety", "لا تحديث غير مطلوب" in GUIDE)
check("seller client page + incident log", "صفحة عميل" in SELLER
      and "سجل حوادث" in SELLER)
check("seller support section", "قسم الدعم" in SELLER)
check("export/backup never-send sentence",
      "ما تبعتهوش لأي حد" in HTML)

# ممسوكات: مشروط/مقتول لا يُبنى
check("held supplier signed paper", "إقرار استلام" not in HTML)
check("held stale list", "بلا بيع منذ" not in HTML)
check("held diagnostic button", "بلاغ تشخيصي" not in HTML)
check("no version bump", '"version": "2.19.30"' in (ROOT / "package.json").read_text(encoding="utf-8"))

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase126_group_c_node.js")],
    env=env, capture_output=True, text=True)
print(result.stdout, end="")
if result.stderr:
    print(result.stderr, end="", file=sys.stderr)
print(f"phase126 static checks={checks} failures={failures}")
sys.exit(1 if failures or result.returncode else 0)
