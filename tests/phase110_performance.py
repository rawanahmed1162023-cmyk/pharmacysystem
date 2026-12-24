#!/usr/bin/env python3
"""المرحلة 110 (داخل 2.19.28): دفعة الأداء والسعة 1-4.

السلوك الحقيقي في phase110_performance_node.js؛ هنا
فحوص توصيل نصية: تحميلة واحدة بعد البيع، حدود خام،
سقوف عرض وإجماليات كل، فهارس مسماة، فحص سلامة في
عملية منفصلة ومساحة قبل النسخ، تقسيم XLSX، وغياب
الحنيكة المقتولة (تقليم مفاتيح المحاولات، تخفيف
synchronous، FTS/Redis، قصّ صامت).
"""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
DBJS = (ROOT / "database.js").read_text(encoding="utf-8")
XLSX = (ROOT / "xlsx.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


# 1) تحميلة كتالوج واحدة بعد البيع
check("no duplicate catalog load after sale",
      "await loadMedicines();\n    await openSales();" not in HTML
      and "await loadMedicines();\n          await openSales();"
      not in HTML
      and HTML.count("await openSales();") >= 2)

# 1) حدود تاريخ خام: لا لف date/datetime على created_at
# إلا جداول صغيرة بختم ISO (تسويات/تقفيلات)
import re
wrapped = re.findall(r"\b(?:date|datetime)\([^)]*created_at", JS)
check("created_at wrapping only small ISO tables",
      len(wrapped) <= 4, str(len(wrapped)))
check("periodFilter raw half-open bounds",
      "${alias}.created_at >= '${bounds[0]}'" in JS
      and "${alias}.created_at < '${bounds[1]}'" in JS
      and "function utcBoundText" in JS)
check("profit filters via periodFilter",
      "periodFilter('today', 'e')" in JS
      and "periodFilter(period, 'sr')" in JS
      and "periodFilter(period, 'ic')" in JS)

# 3) تكلفة الربح مقيدة بالفترة + بديل باقٍ
check("profit alloc period-restricted cross join",
      "CROSS JOIN sale_item_batches sib" in JS
      and "CROSS JOIN sale_item_opened sio" in JS
      and "si.quantity * si.unit_cost" in JS)

# 3) فهارس مسماة
for idx in ("idx_sale_items_medicine", "idx_purchase_items_medicine",
            "idx_purchases_supplier_created",
            "idx_sale_returns_created",
            "idx_inventory_counts_created"):
    check(f"index {idx}", idx in DBJS)

# 1) سقوف عرض + معروض X من Y + إجماليات كل
check("purchase history cap + totals of all",
      "limit: 200" in HTML and "total_matching" in JS
      and "total_amount" in JS and "إجمالي الكل" in HTML)
check("expenses cap + search reaches old",
      "expenseSearch" in HTML and "options.search" in JS
      and "معروض ' + expenses.length + ' من '" in HTML)
check("customers cap, totals from all cache",
      "visible.slice(0, 200)" in HTML
      and "updateCustomerTotalsLine" in HTML)
check("sale customers cap 100",
      "shownCustomers >= 100" in HTML)
check("requests render cap 200",
      "requests.slice(0, 200)" in HTML)
# ملخص الطلبات: «وصل دورها» من المعروض (200) نفسه لا من
# المحمّل (حتى 500)، والصياغة تقول «من المعروض» صراحة،
# وعدد كل المطابق معلن ولو تجاوز سقف التحميل؛ السلوك
# بالأرقام في بطارية Node (500 محمّلة من 750 مطابقة).
check("requests summary counts displayed only",
      "const displayedRequests = requests.slice(0, 200);" in HTML
      and HTML.count("displayedRequests.filter(request =>") == 2
      and "displayedRequests.forEach(request => {" in HTML
      and "من المعروض" in HTML
      and "من المعروض" in GUIDE)
check("movement/count medicine search + cap",
      "movementMedicineSearch" in HTML
      and "countMedicineSearch" in HTML
      and "renderMovementMedicineOptions" in HTML
      and "renderCountMedicineOptions" in HTML)
check("count batches/opened cap 200",
      "matchingBatches.slice(0, 200)" in HTML
      and "matchingLots.slice(0, 200)" in HTML)
check("recent return purchases fetch 20",
      "api.getPurchases({ limit: 20 })" in HTML)

# 3) مفاتيح بحث محفوظة
check("cached search keys WeakMap",
      "medicineKeysCache = new WeakMap()" in HTML
      and "function medicineKeys" in HTML
      and "searchQueryParts" in HTML)

# 4) فحص سلامة في عملية منفصلة + مساحة
check("child process integrity inspect",
      "inspectDatabaseFileInChild" in JS
      and "ELECTRON_RUN_AS_NODE" in JS
      and "app.asar.unpacked" in JS
      and "await inspectBackupFile(tmpPath)" in JS)
_vb = JS[JS.index("async function createVerifiedBackup"):]
_vb = _vb[:_vb.index("\nfunction backupFileMtimeMs")]
check("no success before integrity result",
      _vb.index("await inspectBackupFile(tmpPath)") <
      _vb.index("fs.renameSync(tmpPath, destPath)"))
check("disk space before backup + owner warning",
      "assertBackupSpace(path.dirname(destPath))" in JS
      and "assertBackupSpace(dir)" in JS
      and "space_warning" in JS and "space_warning" in HTML
      and "لم تُحذف أي" in JS)

# 4) تقسيم XLSX
check("xlsx split at sheet limit",
      "XLSX_MAX_ROWS_PER_SHEET = 1048576" in XLSX
      and "splitSheetsForRowLimit" in XLSX
      and "تقسيم الأوراق الكبيرة" in JS)

# حنيكة مقتولة غائبة + إصدار ثابت
check("no killed hanika built",
      "pruneAttempt" not in JS
      and "pragma('synchronous = NORMAL')" not in DBJS
      and "pragma('synchronous = FULL')" in DBJS
      and "CREATE VIRTUAL TABLE" not in DBJS
      and "require('redis')" not in JS)
check("version untouched",
      '"version": "2.19.28"' in
      (ROOT / "package.json").read_text(encoding="utf-8"))
check("docs mention performance batch",
      "دفعة الأداء والسعة" in REPORT
      and "معروض" in GUIDE)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase110_performance_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase110 node battery passes", result.returncode == 0)
print(f"phase110: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
