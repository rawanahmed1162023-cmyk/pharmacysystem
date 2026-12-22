# -*- coding: utf-8 -*-
"""
المرحلة 24 (الإصدار 2.5.0): تصلية تجربة الاستخدام — تنفيذ
نتائج تدقيق «ما بين السطور» الست عشرة كلها:

#1 Enter في بحث البيع يضيف أول نتيجة مطابقة بدل لا شيء.
#2 توحيد الحروف العربية في بحث البيع والأدوية (مطابقة فقط).
#3 رسالة تجاوز المخزون تذكر المتاح حاليًا مفككًا.
#4 الإعدادات: شرح فرق الهاتف/الواتساب، رفض واتساب غير صالح
   عند الحفظ بالرسالة المحددة، وتنبيه إكمال إعداد في الرئيسية
   قابل للإخفاء ولا يظهر في وضع التدريب.
#5 سجل المبيعات: بحث وفلاتر يومية وسقف عرض 200 + «عرض المزيد».
#6 المرتجعات: اختيار من آخر 20 عملية بدل كتابة الرقم.
#7 استلام المشتريات: بحث في قائمة الأدوية + تعبئة آخر الأسعار
   + رسائل تحقق لكل حقل على حدة + آخر سعر شراء من الخادم.
#8 النسخ الاحتياطي: سطر حالة باشتقاق حقيقي في اللوحة وبطاقة
   الرئيسية + إخفاء خانة التذكير الميتة + نص عادي بلا WAL.
#9 نجاح البيع سطر داخل الشاشة بلا «+» شاردة وبلا تنبيه.
#10 حالة التفعيل ظاهرة دائمًا + تحذير رئيسية عند ≤14 يومًا.
#11 جرد المخزون: فلتر حسب الدواء فوق التشغيلات والأصناف المفتوحة.
#12 العملاء: خانة بحث بالاسم أو الهاتف.
#13 الدخول: تركيز تلقائي + Enter من أي حقل (دخول وإعداد أول).
#14 طابعة محفوظة مفقودة: ملحوظة في الإعدادات باسمها وحلها.
#15 المصروفات: خانة تاريخ (افتراضي اليوم) تُحترم طرفًا بطرف.
#16 زر «قفل الشاشة» في شريط المستخدم يمر بمسار الخروج القائم.

السلوكيات تُختبر في بطارية Node بدوال الإنتاج الحقيقية
(phase24_ux_hardening_node.js)؛ وهنا المراسي الساكنة لباقي
النتائج + تشغيل بطارية Node.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
PACKAGE_JSON = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
PACKAGE_LOCK = json.loads((REPO / "package-lock.json").read_text(encoding="utf-8"))
# الإصدار يُشتق من package.json ويُتحقق من اتساق badge/lock، لا يُثبَّت برقم تاريخي
VERSION = PACKAGE_JSON["version"]

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))


def region(source, start, end):
    i = source.index(start)
    j = source.index(end, i + len(start))
    return source[i:j]


print("== Version ==")
check("package-lock version matches package.json", PACKAGE_LOCK["version"] == VERSION and PACKAGE_LOCK["packages"][""]["version"] == VERSION)
check("UI version badge matches package.json version", f"— الإصدار {VERSION}" in INDEX_HTML)

print("== #1 Sales Enter adds the first match ==")
enter_region = region(
    INDEX_HTML,
    "document.getElementById('salesSearch').addEventListener('keydown'",
    "document.getElementById('salesQty').addEventListener('keydown'",
)
check("Enter handler picks the first match when nothing is selected",
      "selectFirstSalesMatch()" in enter_region)
check("Enter handler still proceeds to add the item",
      "addSaleItem()" in enter_region)
check("selectFirstSalesMatch helper exists",
      "function selectFirstSalesMatch()" in INDEX_HTML)

print("== #2 Arabic search normalization ==")
check("normalizeArabic helper exists",
      "function normalizeArabic(text)" in INDEX_HTML)
check("sales search matches on the normalized name",
      "normalizeArabic(m.name).includes(query)" in INDEX_HTML)
check("medicines list filter matches on the normalized name",
      "normalizeArabic(m.name || '').includes(query)" in INDEX_HTML)
check("barcode matching is literal first, then leading-zero differences only (stored barcode never rewritten)",
      "barcodeMatchesSearch(m.barcode, rawQuery)" in INDEX_HTML
      and "function exactBarcodeMatches(medicinesList, rawQuery)" in INDEX_HTML
      and "if (literal.length > 0) return literal;" in INDEX_HTML
      and "barcodeZeroNormalized(medicine.barcode) === queryKey" in INDEX_HTML)

print("== #3 Exceeds-stock states the available amount ==")
# v2.7.0 adaptation: owner ordered the shortage message
# simplified to medicine name + available only («خلي يظهر
# المتاح وخلاص») — requested/shortfall text removed.
check("both addSaleItem stock alerts state name + available only",
      INDEX_HTML.count("المتاح من «' + medicine.name") >= 2
      and "الكمية المطلوبة أكبر من المتاح" not in INDEX_HTML,
      INDEX_HTML.count("المتاح من «' + medicine.name"))
check("unitsStockLabel helper exists",
      "function unitsStockLabel(medicine, totalUnits)" in INDEX_HTML)

print("== #4 Settings: phone/WhatsApp clarity + validation + setup notice ==")
save_region = region(
    INDEX_HTML,
    "async function savePharmacySettings()",
    "function loadPharmacySettings()",
)
check("settings save validates the WhatsApp number BEFORE writing any setting",
      save_region.index("normalizeWhatsAppNumber") < save_region.index("api.updateSettings"))
check("invalid WhatsApp refuses the save with the specific Arabic message",
      "رقم الواتساب مكتوب بصيغة غير صحيحة" in save_region
      and "فلن يظهر رمز QR" in save_region
      and "لم تُحفظ الإعدادات" in save_region)
check("phone field carries the not-the-WhatsApp-number note",
      "غير رقم الواتساب اللي تحته" in INDEX_HTML)
check("home setup notice element exists with a dismiss action",
      'id="homeSetupNotice"' in INDEX_HTML
      and "dismissSetupNotice()" in INDEX_HTML)
notices_region = region(
    INDEX_HTML,
    "function refreshHomeNotices()",
    "function dismissSetupNotice()",
)
check("setup notice never nags in training mode",
      "!trainingModeActive" in notices_region)
check("setup notice requires the settings permission",
      "hasPerm('settings:manage')" in notices_region)
check("setup notice checks the two fields that matter (name and phone)",
      "pharmacy_name" in notices_region and "pharmacy_phone" in notices_region)

print("== #5 Sales history: search + day filters + render cap ==")
check("history search input exists",
      'id="salesHistorySearch"' in INDEX_HTML)
check("history page size is a named 200 cap",
      "const SALES_HISTORY_PAGE = 200" in INDEX_HTML)
check("history shows a visible count line and a show-more button",
      'id="salesHistoryCount"' in INDEX_HTML
      and 'id="salesHistoryMoreBtn"' in INDEX_HTML)
check("history day filters exist (all / today / yesterday)",
      "setSalesHistoryRange('all')" in INDEX_HTML
      and "setSalesHistoryRange('today')" in INDEX_HTML
      and "setSalesHistoryRange('yesterday')" in INDEX_HTML)
check("history render slices to the current cap",
      "filtered.slice(0, salesHistoryLimit)" in INDEX_HTML)

print("== #6 Returns: pick from recent operations ==")
check("sale returns have a recent-sales picker",
      'id="returnRecentSales"' in INDEX_HTML
      and "function loadRecentReturnSales()" in INDEX_HTML)
check("opening returns loads the recent sales",
      "loadRecentReturnSales()" in region(
          INDEX_HTML, "function openReturns()", "async function searchReturnSale()"))
check("purchase returns have a recent-purchases picker",
      'id="purchaseReturnRecent"' in INDEX_HTML
      and "function loadRecentReturnPurchases()" in INDEX_HTML)
check("picking fills the id and runs the existing search",
      "pickRecentReturnSale()" in INDEX_HTML
      and "searchReturnSale()" in INDEX_HTML
      and "pickRecentReturnPurchase()" in INDEX_HTML
      and "searchPurchaseReturn()" in INDEX_HTML)

print("== #7 Purchase receiving: search + prefill + per-field messages ==")
check("purchase medicine search input exists",
      'id="purchaseMedicineSearch"' in INDEX_HTML)
check("purchase medicine options render from a cache through the filter",
      "function renderPurchaseMedicineOptions()" in INDEX_HTML
      and "purchaseMedicinesCache" in INDEX_HTML)
check("selecting a medicine prefills its prices",
      "function prefillPurchasePrices()" in INDEX_HTML
      and "addEventListener('change', prefillPurchasePrices)" in INDEX_HTML)
check("the one vague purchase alert is gone (only the historical comment mentions it)",
      INDEX_HTML.count("راجع بيانات الصنف") == 1,
      INDEX_HTML.count("راجع بيانات الصنف"))
for fragment in [
    "اختر الدواء الأول من قائمة الأدوية",
    "اكتب رقم التشغيلة — كل صنف يدخل المخزون برقم تشغيلته",
    "اكتب كمية صحيحة — عدد صحيح أكبر من صفر",
    "اكتب سعر شراء صحيح — أكبر من صفر",
    "اكتب سعر بيع صحيح — أكبر من صفر",
    "اختر تاريخ انتهاء الصلاحية من خانة التاريخ",
]:
    check("per-field purchase message present: " + fragment,
          fragment in INDEX_HTML)
check("server getAll returns the latest purchase price per medicine",
      # v2.6.0 (و-ب7): the correlated subquery became a
      # MAX(id) pre-aggregation join; the differential proof
      # that the new query equals the old one lives in
      # phase26 — here the anchor follows the new mechanism.
      "MAX(id) AS max_item_id" in INDEX_JS
      and "AS purchase_price" in INDEX_JS)

print("== #8 Backup visibility + dead checkbox hidden ==")
check("backup status line exists on the backup panel",
      'id="backupStatusLine"' in INDEX_HTML)
check("backup status badge exists on the home backup card",
      'id="homeBackupBadge"' in INDEX_HTML)
check("backup status refresh runs from home badges and from the backup panel",
      INDEX_HTML.count("refreshBackupUi()") >= 3,
      INDEX_HTML.count("refreshBackupUi()"))
check("backup status derives from the real listBackups files",
      "backupStatusInfo(files, new Date())" in INDEX_HTML)
check("the dead backup-reminder checkbox is hidden, not deleted",
      '<label class="hidden">\n      <input id="settingBackupReminder"' in INDEX_HTML)
check("the WAL jargon sentence is gone from the backup panel",
      "لا حاجة لأي إجراء" not in INDEX_HTML)
check("plain cadence wording replaced it",
      "كل 12 ساعة" in INDEX_HTML
      and "آخر 14 نسخة" in INDEX_HTML)
check("flash-drive hint sits under the manual backup button",
      "احفظ النسخة اليدوية على فلاشة" in INDEX_HTML)

print("== #9 Sale success is an inline line, not a broken alert ==")
check("inline last-sale line exists next to the print button",
      'id="lastSaleInfo"' in INDEX_HTML)
check("completeSale writes the success line inline",
      "تم البيع بنجاح — فاتورة رقم" in INDEX_HTML)
check("no stray '+ line' garbage remains in completeSale",
      region(INDEX_HTML, "async function completeSale()", "async function printLastSale()")
      .count("\\n +") == 0)
logout_idx = INDEX_HTML.index("async function doLogout()")
check("logout clears the inline sale line too",
      "lastSaleInfo" in INDEX_HTML[logout_idx:logout_idx + 3000])

print("== #10 License status is visible ==")
check("user-bar license label exists", 'id="licenseStatusLabel"' in INDEX_HTML)
check("home license notice exists", 'id="homeLicenseNotice"' in INDEX_HTML)
check("permanent licenses show no header wording (owner 2.12.1)",
      "التفعيل: دائم" not in INDEX_HTML
      and "التفعيل: ينتهي في" in INDEX_HTML)
badges_idx = INDEX_HTML.index("async function loadHomeBadges()")
check("license UI refresh runs with the home badges",
      "refreshLicenseUi()" in INDEX_HTML[badges_idx:badges_idx + 4000])
check("license warning threshold is 14 days",
      "daysLeft <= 14" in INDEX_HTML)

print("== #11 Inventory count filters by medicine ==")
check("count medicine filter exists above the batch select",
      'id="countMedicine"' in INDEX_HTML
      and INDEX_HTML.index('id="countMedicine"') < INDEX_HTML.index('id="countBatch"'))
check("count filter re-renders both option lists",
      "function filterCountPanel()" in INDEX_HTML
      and "renderCountBatchOptions()" in INDEX_HTML
      and "renderCountOpenedOptions()" in INDEX_HTML)

print("== #12 Customers search ==")
check("customer search input exists above the table",
      'id="customerSearch"' in INDEX_HTML
      and "oninput=\"renderCustomers()\"" in INDEX_HTML)
check("customers render from a cache through the filter",
      "function renderCustomers()" in INDEX_HTML
      and "customersCache" in INDEX_HTML)

print("== #13 Login: autofocus + Enter everywhere ==")
check("login username is focused when the login screen shows",
      "focusLoginUsername()" in INDEX_HTML)
check("Enter in the login fields logs in",
      "['loginUsername', 'loginPassword'].forEach(id => {" in INDEX_HTML)
check("Enter in the setup fields creates the owner",
      "['setupUsername', 'setupDisplayName', 'setupPassword'].forEach(id => {"
      in INDEX_HTML)
check("setup screen focuses its first field",
      "setupUsername.focus()" in INDEX_HTML)

print("== #14 Stale saved printer gets a visible note ==")
check("printer-missing note element exists",
      'id="printerMissingNote"' in INDEX_HTML)
check("printer list refresh consults the staleness helper",
      "savedPrinterMissing(\n          current," in INDEX_HTML)
check("the note names the consequence and the fix",
      "الويندوز دلوقتي — راجع توصيلها أو اختار طابعة تانية" in INDEX_HTML
      and "من القايمة واحفظ، وإلا هتتطبع الفواتير من نافذة الطباعة" in INDEX_HTML)

print("== #15 Expense stamped now + writer, no date choice (2.14.4) ==")
check("expense form has no date input",
      'id="expenseDate"' not in INDEX_HTML)
check("renderer sends no date with the expense",
      "expenseDate" not in INDEX_HTML)
check("server ignores any sent date (no date parsing left)",
      "expenseCreatedAt" not in INDEX_JS
      and "تاريخ المصروف لا يمكن" not in INDEX_JS)
check("expense list shows time and writer columns",
      "<th>الوقت</th>" in INDEX_HTML
      and "<th>كتبه</th>" in INDEX_HTML
      and "created_by_name" in INDEX_HTML)
check("getAll joins writer name",
      "u.username AS created_by_name" in INDEX_JS)

print("== #16 Lock screen button ==")
check("lock button exists in the user bar",
      '<button type="button" id="lockScreenBtn">🔒 قفل الشاشة</button>'
      in INDEX_HTML)
check("lock button is wired to the logout path via the v2.6.0 cart guard",
      "getElementById('lockScreenBtn')\n  .addEventListener('click', doLockWithCartGuard)"
      in INDEX_HTML
      and "await doLogout();" in INDEX_HTML)

print("== D) Node battery (real production functions) ==")
proc = subprocess.run(
    ["node", str(REPO / "tests" / "phase24_ux_hardening_node.js")],
    capture_output=True, text=True,
    env={"PATH": "/usr/local/bin:/usr/bin:/bin", "NODE_PATH": "/tmp/bs3/node_modules"},
)
output = proc.stdout + proc.stderr
match = re.search(r"RESULT checks=(\d+) failures=(\d+)", output)
if not match:
    check("node battery produced a result line", False, output[-500:])
else:
    node_checks, node_failures = int(match.group(1)), int(match.group(2))
    checks += node_checks
    failures += node_failures
    for line in output.splitlines():
        if line.startswith("FAIL:") or line.startswith("DRIVER ERROR"):
            print(line)

print(f"RESULT checks={checks} failures={failures}")
sys.exit(1 if failures else 0)
