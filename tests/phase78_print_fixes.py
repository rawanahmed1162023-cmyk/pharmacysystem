#!/usr/bin/env python3
"""المرحلة 78 (2.19.9): عيوب الطباعة المؤكدة 1-10.

فحوص ثابتة لكل جزء + بطارية Node على المعالجات الحقيقية
ودوال الواجهة المستخرجة حرفيًا ورحلة متصلة بأرقام مستقلة.
"""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
JS = (ROOT / "index.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
LOCK = (ROOT / "package-lock.json").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


VERSION = PACKAGE["version"]
check("current version consistent across surfaces",
      LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT
      and "## إصلاحات 2.19.9 (عيوب الطباعة المؤكدة)" in REPORT)

# 1 ارتفاع حراري: تخطيط شاشة=طباعة، لا حصر صامت
check("1 thermal screen fixed table",
      "body.print-thermal .invoice-print table" in HTML
      and "table-layout: fixed" in HTML
      and "#invoicePrint table th:nth-child(1)" in HTML)
check("1 no silent 2m clamp",
      "Math.min(2000000" not in JS
      and "10000000" in JS and "10 أمتار" in JS)
check("1 measure excludes buttons",
      "querySelectorAll('.no-print')" in HTML)

# 2 درج واحد يعكس فترة الملخص المعروضة لا تقفيلًا سابقًا
check("2 single drawer line is displayed period",
      HTML.count("['الدرج',") == 1
      and "printShiftDrawerNet" not in HTML
      and "summary.closing.expected" not in HTML
      and "['الدرج',\n      formatReportMoney(\n        summary.expected_drawer_total"
      in HTML
      and "تقفيل سابق داخل الفترة" in HTML
      and "ليس درج فترة الملخص" in HTML)

# 3 إعادة جلب قبل الطباعة لكل سطح
check("3 refresh before print all surfaces",
      "async function refreshPrintPreview" in HTML
      and "await refreshPrintPreview(visibleId)" in HTML
      and "await refreshPrintPreview(sectionId)" in HTML
      and "api.getSaleReturnPrint" in HTML
      and "loadLabelsPanel()" in HTML
      and "لم تُطبع نسخة" in HTML)

# 3ب كل تقرير يسجل نوعه هو فقط (رحلة Node: معاينة ثم طباعة)
check("3b each report registers only its own kind",
      HTML.count("reportKind: 'profit'") == 1
      and HTML.count("reportKind: 'movement'") == 1
      and HTML.count("reportKind: 'top'") == 1)
check("3c labels rebuild error inside preview",
      'id="labelsPrintMessage"' in HTML
      and "function showLabelsPrintMessage" in HTML
      and "showLabelsPrintMessage(" in HTML)

# 4 سؤال الورقة + تدقيق الطلب + حارس متزامن
check("4 paper came out question",
      "هل خرجت ورقة من الطابعة" in HTML
      and "لن نفتح طباعة ثانية" in HTML)
check("4 audit request at print button not preview",
      "async function logActualPrint" in HTML
      and "api.logSaleReprint" not in HTML
      and "لا تدقيق عند عرض المعاينة" in HTML
      and "طلب إعادة طباعة فاتورة بيع رقم " in JS
      and "طلب إعادة طباعة إيصال مرتجع بيع رقم " in JS
      and "طلب إعادة طباعة فاتورة شراء رقم " in JS
      and "طلبًا مسجلًا بلا ورقة" in HTML
      and "فعل طباعة حقيقي" not in HTML
      and "فعل طباعة حقيقي" not in REPORT)
check("4 concurrent busy explicit",
      "busy: true" in JS and "result.busy" in HTML)

# 5 إعادة طباعة مرتجع/شراء
check("5 return reprint stored",
      "sales:getReturnPrint" in JS
      and "previousReturns" in JS
      and "إعادة طباعة الإيصال" in HTML)
check("5 purchase reprint refetch+audit",
      "api.getPurchaseDetails(result.purchase.id)" in HTML
      and "purchase_reprint" in JS
      and "sale_return_reprint" in JS)

# 6 فترة وردية
check("6 shift period fixed format",
      "function formatShiftPeriodEnd" in HTML
      and "new Date(summary.to).toLocaleString()" not in HTML
      and "formatShiftPeriodEnd(summary.to)" in HTML)

# 7 تركيز
check("7 tab trap print preview",
      "PRINT_SECTION_IDS.includes(scope.id)" in HTML
      and "printReturnFocus" in HTML
      and "target.focus({ preventScroll: true })" in HTML)

# 8 سالب الأكثر مبيعًا (وظيفي في Node)
check("8 sign-aware decomposition",
      "const sign = totalStrips < 0 ? -1 : 1" in HTML
      and "unitsStockLabel(item, value)" in HTML)

# 9 واتساب عربي
check("9 whatsapp arabic both sides",
      "normalizeStoredWhatsApp" in JS
      and HTML.count("0x660") >= 3)

# 10 صغائر
check("10 return receipt meta+discount amount",
      "printReturnDate" in HTML and "printReturnCustomer" in HTML
      and "printReturnCashier" in HTML
      and "printReturnDiscountAmount" in HTML)
check("10 label zero refused + long name wraps",
      "لا يمكن طباعة ملصق بسعر صفر" in HTML
      and "overflow-wrap: anywhere" in HTML
      and ".labels-roll-40 .label-pharmacy-name { font-size: 10px; }"
      in HTML)
check("10 training tag dedupe",
      "'.print-training-tag, #printTrainingTag'" in HTML)
check("10 a4 identity numbering thead",
      "counter(page)" in HTML
      and "display: table-header-group" in HTML)
check("10 guide thermal corrected",
      "كشوف الحساب ومحاضر التقفيل والتقارير فتُطبع **A4 فقط**"
      in GUIDE
      and "**A4** أو **حراري 80mm** من أزرار معاينتها" not in GUIDE)
check("10 thermal preview paper width",
      "THERMAL_PREVIEW_IDS" in HTML
      and "'print-thermal', THERMAL_PREVIEW_IDS.includes(id)" in HTML)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase78_print_fixes_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-3000:])
check("phase78 node battery passes", result.returncode == 0)

print(f"phase78: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
