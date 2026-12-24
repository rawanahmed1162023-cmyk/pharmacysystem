#!/usr/bin/env python3
"""المرحلة 103: دفعات المورد (1927) ومرتجع البيع (1942)
ونهاية الشهر (1957) من جولات 2026-12-23 — الناجون فقط
بأصغر صورة، بلا حنيكة مقتولة."""
import os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT/"index.js").read_text(encoding="utf-8")
HTML = (ROOT/"index.html").read_text(encoding="utf-8")
GUIDE = (ROOT/"USER_GUIDE.md").read_text(encoding="utf-8")
PRELOAD = (ROOT/"preload.js").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1; print(f"FAIL: {name} :: {detail}")

# ===== المورد =====
check("reverse supplier payment owner+reason server",
      "suppliers:reversePayment" in JS
      and "supplier_payment_reversal" in JS
      and "reverseSupplierPayment" in PRELOAD
      and "عكس الدفعة" in HTML)
check("move purchase supplier audited old/new",
      "purchases:moveSupplier" in JS
      and "purchase_supplier_move" in JS
      and "movePurchaseSupplier" in PRELOAD
      and "نقل الفاتورة للمورد المختار" in HTML)
check("dues table return offset column",
      "مرتجع خُصم من المستحق" in HTML
      and "invoice.due_offset" in HTML)
check("purchase print status/print date/line total",
      "الحالة حتى تاريخ الطباعة" in HTML
      and 'id="printPurchasePrintedAt"' in HTML
      and "إجمالي البند" in HTML)
check("supplier guide corrected, no statement print promise",
      "كشف حساب المورد للعرض على الشاشة فقط" in GUIDE
      and "عكس الدفعة" in GUIDE
      and "ينقلها للمورد الصحيح" in GUIDE)
check("no supplier hanika built",
      "printSupplierStatement" not in HTML
      and "supplierStatementPrint" not in HTML
      and "invoice_discount" not in JS
      and "due_amount_derived" not in JS)

# ===== مرتجع البيع =====
check("return details+confirm customer and date",
      "result.sale.customer_name" in HTML
      and "تاريخ الفاتورة:" in HTML
      and "مرتجع من فاتورة بيع رقم" in HTML)
check("sticky reason cleared on new invoice search",
      "previousReturnSaleId !== saleId" in HTML)
check("success echo number and split",
      "تم تسجيل المرتجع رقم" in HTML
      and "سلّم نقدًا من الدرج" in HTML)
check("duplicate attempt marked with original id/time",
      "markDuplicateSaleReturn" in JS
      and "duplicateAttempt" in JS
      and "originalReturnId" in JS
      and "هو نفسه؟" in HTML
      and "ماتسجلش مرتجع جديد" in HTML)
check("sales register returned badge",
      "منه مرتجع" in HTML and "returned_total" in JS)
check("return receipt cash line permanent",
      "سطر «المسترد نقدًا» دائم" in HTML
      and "cashRow.style.display = '';" in HTML)
check("reason obligation labelled, not mandatory for all",
      "إلزامي لو الفاتورة فيها كاش" in HTML
      and "مرتجع فيزا/آجل خالص بلا فائض مصروف تقدر تسيب سببه فاضي" in GUIDE)

# ===== نهاية الشهر =====
check("net after manual labelled not profit",
      HTML.count("مش ربح") >= 2
      and "الرصيد الافتتاحي ورأس المال والسحب" in HTML
      and "ده **مش ربح**" in GUIDE)
check("report print period dates and print date",
      "reportPeriodDatesText" in HTML
      and 'id="printReportPrintedAt"' in HTML
      and "تاريخ الطباعة:" in HTML)
check("top 20 explicit screen and print",
      "الأكثر مبيعًا (أعلى 20)" in HTML
      and "أعلى 20 صنفًا فقط" in HTML)
report_print = HTML.split('<section id="reportPrint"')[1] \
    .split("</section>")[0]
check("receipt footer dropped from reports",
      "data-print-footer" not in report_print
      and HTML.count("data-print-footer") >= 3)
check("export readme sheet last, columns untouched",
      "buildExportReadmeTable" in JS
      and "'اقرأني'" in JS
      and "[...tables, buildExportReadmeTable(" in JS
      and "expense_movements" in JS)
check("export sensitive warning confirmation",
      "التصدير الشامل فيه بيانات حساسة" in HTML
      and "ملاحظات الورديات" in HTML)
check("guide export tables list complete",
      "كل الجداول الـ31" in GUIDE
      and "دفعات الموردين" in GUIDE
      and "الأرصدة الافتتاحية `opening_balances`" in GUIDE
      and "ورقة «اقرأني»" in GUIDE)
check("no month-end hanika built",
      "period_lock" not in JS
      and "monthly_package" not in JS
      and "toLocaleString" not in HTML.split(
          "function printProfitReport")[1].split(
          "function printMovementCard")[0])

env = dict(os.environ); env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home()/"workspace"/"tools"/"bs3"/"node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH","")
result = subprocess.run(
    ["node", str(ROOT/"tests"/"phase103_supplier_return_month_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0: print(result.stderr.strip())
check("phase103 node battery passes", result.returncode == 0)
print(f"phase103: {checks-failures}/{checks}")
sys.exit(1 if failures else 0)
