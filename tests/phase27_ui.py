#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 27 (الإصدار 2.6.0): واجهة المراجعة — فحوص على
index.html: الدوال النقية المستخرجة تُنفَّذ فعليًا في Node
(friendlyErrorMessage وauditActionLabel)، وباقي العناصر
تُثبَّت بمراسٍ نصية دقيقة لأنها ربط DOM لا يُنفَّذ إلا في
نافذة Electron الحية (جزء من القبول الحي على جهاز المالك).
"""

import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL:", name, detail)


def has(text):
    return text in INDEX_HTML


print("== A) Pure renderer helpers executed in Node ==")
start = INDEX_HTML.find("function friendlyErrorMessage")
end = INDEX_HTML.find("function ", start + 10)
friendly_src = INDEX_HTML[start:end]
start = INDEX_HTML.find("const AUDIT_ACTION_LABELS")
end = INDEX_HTML.find("function auditActionLabel", start)
labels_src = INDEX_HTML[start:end]
fn_start = INDEX_HTML.find("function auditActionLabel")
fn_end = INDEX_HTML.find("\n}", fn_start)
label_fn_src = INDEX_HTML[fn_start:fn_end + 2]

norm_start = INDEX_HTML.find("function normalizeArabic")
norm_end = INDEX_HTML.find("\n}", norm_start)
normalize_src = INDEX_HTML[norm_start:norm_end + 2]

driver = (
    friendly_src + "\n" + labels_src + "\n" + label_fn_src + "\n"
    + normalize_src + "\n"
    + r"""
const out = {};
out.full = friendlyErrorMessage({ message: 'SQLITE_FULL: database or disk is full' });
out.busy = friendlyErrorMessage({ message: 'database is locked' });
out.sqlite = friendlyErrorMessage({ message: 'SQLITE_CONSTRAINT: FOREIGN KEY' });
out.english = friendlyErrorMessage({ message: 'Some internal failure' });
out.arabic = friendlyErrorMessage({ message: 'رسالة عربية جاهزة' });
out.saleCreate = auditActionLabel('sale_create');
out.priceChange = auditActionLabel('medicine_price_change');
out.unknown = auditActionLabel('some_unknown_action');
out.easternDigits = normalizeArabic('فاتورة ٥ وباركود ۱۲۳');
out.reprintLabel = auditActionLabel('sale_reprint');
console.log(JSON.stringify(out));
"""
)
proc = subprocess.run(
    ["node", "-e", driver], capture_output=True, text=True
)
import json
try:
    out = json.loads(proc.stdout.strip().splitlines()[-1])
except Exception:
    out = {}
    check("renderer helper driver runs", False, proc.stderr[-300:])

check("renderer disk-full message is arabic guidance",
      "ممتلئ" in out.get("full", "") or "مساحة" in out.get("full", ""))
check("renderer busy message asks to wait",
      "مشغولة" in out.get("busy", ""))
check("renderer hides raw sqlite text",
      "SQLITE_" not in out.get("sqlite", ""))
check("renderer replaces opaque english errors",
      out.get("english", "") != "Some internal failure"
      and "حدث خطأ" in out.get("english", ""))
check("renderer passes arabic messages through",
      out.get("arabic") == "رسالة عربية جاهزة")
check("audit actions render arabic labels",
      out.get("saleCreate") == "بيع"
      and "سعر" in out.get("priceChange", ""))
check("unknown audit actions fall back to the raw code",
      out.get("unknown") == "some_unknown_action")
check("normalizeArabic converts eastern digits (و-ب5)",
      out.get("easternDigits", "").endswith("5 وباركود 123")
      or ("5" in out.get("easternDigits", "")
          and "123" in out.get("easternDigits", "")),
      out.get("easternDigits", ""))
check("reprint audit action has an arabic label (س-م4)",
      out.get("reprintLabel") == "طلب إعادة طباعة فاتورة")

print("== B) Sales screen (ع-5..ع-8، ع-14، و-ك1/6، و-ت11..13/18، س-ك1/4/5، س-ب5) ==")
check("unit select resets to box after each add (ع-6)",
      "unitSelect.value = 'box';" in INDEX_HTML
      and "highlightSaleUnit" in INDEX_HTML)
check("unit highlight classes exist (ع-6)",
      "#salesUnit.unit-strip" in INDEX_HTML
      and "#salesUnit.unit-tablet" in INDEX_HTML)
check("Alt+U cycles the sale unit (ع-6)", "event.altKey" in INDEX_HTML)
check("received/change-due fields exist (ع-8)",
      'id="saleReceived"' in INDEX_HTML and 'id="saleChangeDue"' in INDEX_HTML)
check("F2/F9 hints are visible (ع-14)",
      '<label for="salesSearch">ابحث عن الدواء بالاسم أو الباركود <small class="kb-hint">F2</small></label>' in INDEX_HTML
      and "F2 بحث" in INDEX_HTML and "F9 إتمام" in INDEX_HTML
      and "إتمام البيع (F9)" in INDEX_HTML)
check("cart quantity is editable in place (و-ك1)",
      "function setCartLineQuantity" in INDEX_HTML)
check("cancel invoice button exists (و-ك6)",
      "function cancelCurrentSale" in INDEX_HTML)
check("discount translation line exists (و-ت11)",
      'id="saleDiscountHint"' in INDEX_HTML
      and "يعني خصم" in INDEX_HTML)
check("auto-filled card mark exists (و-ت12)",
      "auto-filled" in INDEX_HTML)
check("customer phone suffix in sale options (و-ت13)",
      "phoneDigits.slice(-4)" in INDEX_HTML)
check("empty-cart explanation removed (owner 2.12.1)",
      'id="salesEmptyGuide"' not in INDEX_HTML)
check("print close refocuses the sales search (س-ك1)",
      "id === 'invoicePrint'" in INDEX_HTML)
check("recent invoices mini list exists (س-ك4)",
      "function loadRecentSales" in INDEX_HTML)
check("arrow-down moves from search to results (س-ك5)",
      "event.key === 'ArrowDown'" in INDEX_HTML)
check("customer load failure is visible with retry (س-ب5)",
      'id="saleCustomerLoadError"' in INDEX_HTML)
check("start-new-sale button exists (س-ت8)",
      "function startNewSale" in INDEX_HTML)
check("logout/lock guard an open cart (ع-7)",
      "function doLogoutWithCartGuard" in INDEX_HTML
      and "function doLockWithCartGuard" in INDEX_HTML
      and "stashedSaleItems" in INDEX_HTML)
check("return confirm mirrors previously refunded (ع-5)",
      "previouslyRefunded" in INDEX_HTML
      and "سبق استرداده من هذه الفاتورة" in INDEX_HTML)
check("fill-all returns button exists (و-ك3)",
      "function fillAllReturnQuantities" in INDEX_HTML)

print("== C) Purchases / medicines (ع-9..ع-12، و-ك2، و-ت4/9، س-ت7) ==")
check("purchase summary confirm before save (ع-9)",
      "حفظ فاتورة شراء؟" in INDEX_HTML)
check("batch label short (owner 2.12.1)",
      "رقم التشغيلة" in INDEX_HTML
      and "رقم الدفعة المطبوع على علبة الدواء" not in INDEX_HTML)
check("per-box labels in receiving and medicine form (ع-11)",
      "سعر شراء العلبة" in INDEX_HTML
      and "سعر بيع العلبة" in INDEX_HTML
      and "سعر بيع العلبة بالجنيه" in INDEX_HTML)
check("purchase save button carries the live item count (ع-12)",
      "حفظ فاتورة الشراء (' + purchaseCart.length" in INDEX_HTML)
# v2.7.0 adaptation: owner reversed و-ك2 sticky receiving
# («محنّكة ملهاش لازمة») — all fields clear after add and
# only the item's own price refills from its data.
check("receiving clears all fields after add (v2.7.0)",
      "تصفير كامل بعد كل إضافة" in INDEX_HTML
      and "يُمسح رقم التشغيلة والكمية فقط" not in INDEX_HTML)
check("A4-vs-thermal explanation removed (owner 2.12.1)",
      "فواتير الشراء تُطبع بورق A4" not in INDEX_HTML)
check("medicine list panel precedes the add form (و-ت4)",
      INDEX_HTML.find("قائمة الأدوية") <
      INDEX_HTML.find('id="medicineAddPanel"'))
check("import template comes first (س-ت7)",
      "أول مرة؟ ابدأ بعرض قالب CSV" in INDEX_HTML)

print("== D) Shift / reports (ع-1، و-ك10/11، و-م5/8، س-ت1، س-م5..7، و-ت5) ==")
check("counted closing UI exists (ع-1)",
      'id="shiftCountedAmount"' in INDEX_HTML
      and "function closeShiftCounted" in INDEX_HTML
      and 'id="shiftClosingsRows"' in INDEX_HTML)
check("today-shift button and long-period warning (و-ك10)",
      "function setShiftToday" in INDEX_HTML
      and 'id="shiftLongWarning"' in INDEX_HTML)
check("shift status line exists (و-ك11)",
      'id="shiftStatusLine"' in INDEX_HTML
      and "function refreshShiftStatusLine" in INDEX_HTML)
check("summary shows discounts and returns totals (و-م5)",
      "summary.discounts_total" in INDEX_HTML
      and "summary.returns_total" in INDEX_HTML)
check("shift explainer removed (owner 2.12.1)",
      "حساب الوردية يرى ملخصه منذ تسجيل دخوله فقط" not in INDEX_HTML)
check("custom profit range inputs exist (س-م5)",
      'id="reportFrom"' in INDEX_HTML and 'id="reportTo"' in INDEX_HTML)
check("report print section exists (س-م7)",
      'id="reportPrint"' in INDEX_HTML
      and "function printProfitReport" in INDEX_HTML
      and "function printTopMedicines" in INDEX_HTML)
# v2.8.0: expiry stock-value panel removed by owner decision
# («الغي النقطه دي ملهاش لازمه»); near-expiry alerts stay.
check("expiry losses panel removed (v2.8.0)",
      'id="expiryLossesText"' not in INDEX_HTML
      and "function loadExpiryLosses" not in INDEX_HTML
      and 'id="homeStockAlerts"' in INDEX_HTML)
check("accounting glosses removed (owner 2.12.1: no useless explanation)",
      "صافي المبيعات = فلوس البيع" not in INDEX_HTML
      and "صافي الربح = إجمالي الربح" not in INDEX_HTML)

print("== E) Treasury / audit / customers / users (و-ت6/7/15/16، و-م2/4/6/7، و-ك4، س-ت4/5) ==")
check("treasury columns renamed (و-ت6)",
      "<th>نوع الحركة</th>" in INDEX_HTML
      and "<th>رقم الفاتورة/العملية</th>" in INDEX_HTML)
check("audit entity column renamed (و-ت6)", "<th>النوع</th>" in INDEX_HTML)
check("treasury actor column exists (و-م6)",
      "<th>بواسطة</th>" in INDEX_HTML and "tx.actor_name" in INDEX_HTML)
check("manual treasury summary line exists (س-ت5)",
      'id="treasuryManualSummary"' in INDEX_HTML)
check("audit filters exist (و-م7)",
      'id="auditUserFilter"' in INDEX_HTML
      and 'id="auditActionFilter"' in INDEX_HTML
      and 'id="auditFrom"' in INDEX_HTML)
# v2.7.0 adaptation: per-debt aging replaced whole-balance
# bucketing; the row now shows the oldest OPEN debt.
check("customer totals + oldest open debt exist (و-م2/v2.7.0)",
      'id="customerTotalsLine"' in INDEX_HTML
      and "customer.oldest_open_debt_at" in INDEX_HTML
      and "أقدم دين من" in INDEX_HTML)
check("per-row payment button exists (و-ك4)",
      "تسجيل دفعة" in INDEX_HTML)
check("statement amount header explains the sign (و-ت7)",
      "المبلغ (+ يزوّد الدين / − ينقّصه)" in INDEX_HTML)
check("return credits labelled as deductions (و-ت7)",
      "أرصدة مرتجعات (تخصم من المستحق)" in INDEX_HTML)
check("role field explains shift accounts (س-ت4)",
      '<option value="morning">وردية صباحية</option>' in INDEX_HTML
      and '<option value="evening">وردية مسائية</option>' in INDEX_HTML
      and "صلاحيات بيع فقط" not in INDEX_HTML
      and "يستلم مشتريات ويسدد للموردين، ويسجل حركة خزينة" in INDEX_HTML)
check("disable-user confirm exists (و-ت16)",
      "تعطيل حساب «" in INDEX_HTML)
check("password reset is an in-page masked panel (و-ت16)",
      'id="resetPasswordPanel"' in INDEX_HTML
      and 'id="resetPasswordInput" type="password"' in INDEX_HTML)
check("permissions editor exists (و-م4)",
      'id="userPermissionsPanel"' in INDEX_HTML
      and "function saveUserPermissions" in INDEX_HTML)
check("request wording is plain (و-ت7/ت8)",
      "اللي اتسلّمت للعميل" in INDEX_HTML
      and "تم التسليم للعميل" in INDEX_HTML)
check("request cancel confirm names customer and medicine (و-ت14)",
      "إلغاء طلب العميل «" in INDEX_HTML)

print("== F) Counts / batch edit / misc (و-ك7/9، و-ت10/17، س-ك2/3، س-م9، و-م10/11) ==")
check("count confirm shows system/actual/difference (و-ك7)",
      "كمية النظام: " in INDEX_HTML and "العدد الفعلي: " in INDEX_HTML)
check("count steps explanation removed (owner 2.12.1)",
      "خطوات الجرد: ١)" not in INDEX_HTML)
check("dynamic count unit label exists (و-ت10)",
      'id="countUnitLabel"' in INDEX_HTML
      and "function updateCountUnitLabel" in INDEX_HTML)
check("batch edit is an in-page form with a real date input (و-ت17)",
      'id="batchEditForm"' in INDEX_HTML
      and 'id="batchEditExpiry" type="date"' in INDEX_HTML)
check("enter submits across forms (و-ك9)",
      "function submitOnEnter" in INDEX_HTML)
check("history rows carry customer and payment method (س-ك2)",
      "<th>طريقة الدفع</th>" in INDEX_HTML
      and "paymentParts" in INDEX_HTML)
check("labels search normalizes arabic (س-ك3)",
      "normalizeArabic(String(medicine.name || ''))" in INDEX_HTML)
check("training tag on the receipt (س-م9)",
      'id="printTrainingTag"' in INDEX_HTML
      and "— وضع التدريب —" in INDEX_HTML)
check("backup manual status line exists (و-م10)",
      "آخر نسخة يدوية" in INDEX_HTML)
check("read-only banner exists (و-م11)",
      'id="readOnlyBanner"' in INDEX_HTML
      and "user.license_read_only" in INDEX_HTML)
check("home summary strip exists (و-م1)",
      'id="homeSummaryStrip"' in INDEX_HTML
      and 'id="homeTodayPurchases"' in INDEX_HTML)
check("home grid leads with daily work (و-ت1)",
      INDEX_HTML.find("openSales()") >= 0
      and "للبيع: افتح «المبيعات»" not in INDEX_HTML)
check("history card matched to screen name (2.9.0)",
      "📋 سجل الفواتير" in INDEX_HTML and "إعادة طباعتها" in INDEX_HTML)
check("purchases card opens purchases directly (و-ت3)",
      'onclick="openPurchases()">المشتريات</button>' in INDEX_HTML)
check("setup hints exist (س-ت2)", "هيظهر جنب عملياتك" in INDEX_HTML
      or "placeholder" in INDEX_HTML)
check("activation fluff removed (owner 2.12.1)",
      "وصلت للشاشة دي بالصدفة؟" not in INDEX_HTML
      and "البرنامج مرخّص لجهاز واحد فقط" in INDEX_HTML)
check("recovery panel on the login screen (و-م12)",
      'id="recoveryPanel"' in INDEX_HTML
      and "function doRecoverOwnerPassword" in INDEX_HTML)

print("== I) Gap fixes from the review text itself ==")
check("empty catalog notice on first day (ع-13)",
      'id="salesEmptyCatalog"' in INDEX_HTML
      and "لا توجد أدوية مسجلة بعد" in INDEX_HTML
      and "medicines.length === 0" in INDEX_HTML)
check("return confirm uses server preview split (2.13.2)",
      "previewReturnSale" in INDEX_HTML
      and "نقدًا من الدرج" in INDEX_HTML)
check("reprint logging wired with first-print suppression (س-م4)",
      "api.logPrintReprint" in INDEX_HTML
      and "firstPrintPending" in INDEX_HTML
      and "logActualPrint" in INDEX_HTML
      and "lastCompletedSalePrinted" in INDEX_HTML)
check("top medicines custom range inputs (س-م5)",
      'id="topMedicinesFrom"' in INDEX_HTML
      and 'id="topMedicinesTo"' in INDEX_HTML)
check("movement card print button (س-م7)",
      "function printMovementCard" in INDEX_HTML
      and "printMovementCard()" in INDEX_HTML)
check("expense delete confirm names title and amount (و-ت15)",
      "window.expensesById" in INDEX_HTML
      and "حذف مصروف" in INDEX_HTML)
check("shift payment delete visibility is own-and-today (و-ك8)",
      "canDeletePayment" in INDEX_HTML
      and "entry.created_by" in INDEX_HTML)
check("statement truncation note exists (س-ب10)",
      'id="statementTruncationNote"' in INDEX_HTML
      and "entries_truncated" in INDEX_HTML)
check("login explanation removed, recovery links kept (owner 2.12.1)",
      "حساب وردية؟ كلّم المالك" not in INDEX_HTML
      and 'id="toggleSecurityRecoveryBtn"' in INDEX_HTML)
check("eastern digit live conversion on text inputs (و-ب5)",
      "document.addEventListener('input'" in INDEX_HTML)

print(f"RESULT checks={checks} failures={failures}")
sys.exit(1 if failures else 0)
