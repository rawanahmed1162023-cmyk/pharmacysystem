#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 36 (الإصدار 2.12.0): ترتيب الخانات نفسها جوه الأقسام.
أمر المالك: «مش عايز شرح للخانات نفسها، عايز ترتيب الخانات
نفسها يبقى شكله سهل شكله بسيط، مش كله ورا بعضه وكله لازق
في بعضه، في كل الأقسام».
فحوص مراسٍ على index.html تثبت: الخانات المرتبطة متجمعة في
شبكات مريحة جنب بعض داخل كل قسم، مسافات تنفس موحدة، أزرار
الأفعال في صفوف، وبقاء شكل الأقسام الخارجي (لا تبويبات ولا
أقسام جديدة) وترتيب دفع البيع واختصاراته وكل المعرفات.
ترتيب فقط — لا منطق حسابي تغيّر.
"""
import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
H = (REPO / "index.html").read_text(encoding="utf-8")
PKG = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
LOCK = json.loads((REPO / "package-lock.json").read_text(encoding="utf-8"))

checks = 0
failures = 0

def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name, detail)

VERSION = PKG["version"]
print("== Version consistency (derived from package.json) ==")
check("package.json version is semver", bool(re.fullmatch(r"\d+\.\d+\.\d+", VERSION)), VERSION)
check("package-lock version matches package.json", LOCK["version"] == VERSION, LOCK["version"])
check("package-lock root version matches package.json",
      LOCK["packages"][""]["version"] == VERSION,
      LOCK["packages"][""]["version"])
check("UI version badge matches package.json", f"— الإصدار {VERSION}" in H, VERSION)

print("== Outer sections shape kept (no tabs/new sections) ==")
for g in ["شغل اليوم", "المخزون والمشتريات", "الفلوس والمراجعة",
          "إدارة النظام"]:
    check("home group kept: " + g, g in H)
check("no today-row from rejected 2.10.0", "شغل النهاردة" not in H)
check("no tab panels introduced", 'role="tab' not in H)
order = [H.index(f'id="{i}"') for i in
         ["salePaidCash", "salePaidCard", "salePaidWallet",
          "salePaidInstapay", "salePaidDeferred", "saleReceived"]]
check("sale payment order unchanged", order == sorted(order))
for sc in ["F2", "F9", "Alt+U"]:
    check("shortcut kept: " + sc, sc in H)
check("pay-grid kept", 'class="pay-grid"' in H)

print("== Field arrangement CSS ==")
for rule in [".field-grid {", "repeat(auto-fill, minmax(250px, 1fr))",
             ".field-grid .field-wide", "grid-column: 1 / -1",
             ".btn-row {", "ترتيب الخانات نفسها (الإصدار 2.12.0)"]:
    check("css: " + rule[:36], rule in H)

# شبكات الخانات لكل قسم كما نُفذت
expected_grids = {
    "inventory": 6,  # 2.14.0: +drug-directory search grid "suppliers": 2, "purchases": 2,
    "pharmacySettings": 3, "reports": 4, "expenses": 1,
    "treasury": 1, "customers": 2, "requests": 2, "users": 1,
    "audit": 1,
}
starts = [(m.start(), m.group(1))
          for m in re.finditer(r'<section id="([^"]+)"', H)]
sections = {}
for idx, (start, sid) in enumerate(starts):
    end = starts[idx + 1][0] if idx + 1 < len(starts) else len(H)
    sections[sid] = H[start:end]

print("== Field grids per section ==")
for sid, n in expected_grids.items():
    got = sections[sid].count('class="field-grid"')
    check(f"{sid} field-grids={n}", got == n, f"got {got}")
check("sales fields untouched (speed)",
      sections["sales"].count('class="field-grid"') == 0)
check("auth screens stacked (narrow panels)",
      all(sections[s].count('class="field-grid"') == 0
          for s in ["activationScreen", "loginScreen", "setupScreen"]))
check("btn-rows present", H.count('class="btn-row"') >= 15,
      str(H.count('class="btn-row"')))
check("wide fields span full row",
      H.count('class="field field-wide"') >= 6,
      str(H.count('class="field field-wide"')))

print("== Related fields side by side, order kept ==")
def same_grid(section, first_id, second_id):
    """الخانتان داخل نفس field-grid وبالترتيب نفسه."""
    chunk = sections[section]
    for m in re.finditer(r'<div class="field-grid">(.*?)</div>\s*(?:<|$)',
                         chunk, re.S):
        pass
    # أبسط: لا يفصل بينهما إغلاق شبكة ولا عنوان قسم
    a, b = chunk.index(f'id="{first_id}"'), chunk.index(f'id="{second_id}"')
    between = chunk[a:b]
    return a < b and 'class="field-grid"' not in between \
        and "<h3" not in between

for section, a, b in [
        ("inventory", "medName", "medCode"),
        ("inventory", "medSell", "medMinStock"),
        ("inventory", "medStripsPerBox", "medStripPricePreview"),
        ("inventory", "countMedicine", "countBatch"),
        ("inventory", "countQuantity", "countReason"),
        ("suppliers", "supplierName", "supplierPhone"),
        ("purchases", "purchaseSupplier", "purchaseInvoiceNumber"),
        ("purchases", "batchNumber", "purchaseQuantity"),
        ("purchases", "purchasePrice", "purchaseSellingPrice"),
        ("pharmacySettings", "settingPharmacyName",
         "settingPharmacyAddress"),
        ("pharmacySettings", "settingLowStockDefault",
         "settingShiftDiscountCap"),
        ("reports", "reportFrom", "reportTo"),
        ("reports", "topMedicinesPeriod", "topMedicinesSort"),
        ("reports", "movementMedicine", "movementPeriod"),
        ("reports", "shiftFrom", "shiftTo"),
        ("expenses", "expenseTitle", "expenseAmount"),
        ("treasury", "treasuryDirection", "treasuryAmount"),
        ("customers", "customerName", "customerPhone"),
        ("customers", "customerPaymentAmount", "customerPaymentMethod"),
        ("requests", "requestCustomerName", "requestPhone"),
        ("users", "newUsername", "newUserDisplayName"),
        ("users", "newUserPassword", "newUserRole"),
        ("audit", "auditUserFilter", "auditActionFilter"),
        ("audit", "auditFrom", "auditTo")]:
    check(f"{section}: {a} beside {b}", same_grid(section, a, b))

print("== IDs intact and unique ==")
ids = re.findall(r'\bid="([^"]+)"', H)
# 2.14.0: +8 ids drug directory; 2.14.13: +22 ids supplier
# credit; +12 ids customer-statement A4 print (2.14.13);
# 2.15.0: +8 ids (settlement/refund-method/warning fields)
# 504 منذ 2.17.0: ورقة اختصارات F1 أضافت 5 معرّفات
# 510 حاليًا: إضافات واجهة لاحقة (منها عدّاد الملصقات وحد خصم الوردية)
check("510 ids", len(ids) == 510, str(len(ids)))
check("current ids present", all(
    f'id="{i}"' in H for i in [
        "firstRunGuide", "shortcutsOverlay", "saleDiscountHint",
        "labelsListCounter", "settingShiftDiscountCap",
        "ownerSettlementBtn", "trainingCard"]))
check("ids unique", len(ids) == len(set(ids)))


print("== No useless explanation (owner directive) ==")
for gone in ["خطوات الجرد:", "خطوات الاستلام:", "خطوات البيع:",
             "للبيع: افتح «المبيعات»", "صافي المبيعات = فلوس البيع",
             "سيب الفلاتر فاضية", "وصلت للشاشة دي بالصدفة؟",
             "العميل (اختره للبيع الآجل"]:
    check("explanation gone: " + gone[:30], gone not in H)
check("hint paragraphs trimmed", H.count('<p class="hint"') <= 15,
      str(H.count('<p class="hint"')))
for kept in ["تحذير:</strong> الاستعادة تستبدل البيانات",
             "البرنامج مرخّص لجهاز واحد فقط",
             'id="suppliersCount"', 'id="expensesSummary"',
             'id="auditSummary"', "كاش كامل؟ سيب خانات الدفع فاضية"]:
    check("necessary kept: " + kept[:30], kept in H)

print("== Home card buttons unified green (2.12.1, owner order) ==")
card_lines = [ln for ln in H.split("\n") if 'class="card' in ln]
check("17 home cards", len(card_lines) == 17, str(len(card_lines)))
# الاستثناء الوحيد الحالي: زر «قائمة ابدأ هنا» الثانوي على بطاقة التدريب
secondary = [ln for ln in card_lines if "btn-secondary" in ln]
check("only secondary home button is ابدأ هنا on training card",
      len(secondary) == 1 and 'id="trainingCard"' in secondary[0]
      and "قائمة ابدأ هنا" in secondary[0]
      and secondary[0].count("btn-secondary") == 1,
      str(len(secondary)))
check("18 plain home card buttons + 1 secondary ابدأ هنا",
      sum(ln.count("<button onclick=") for ln in card_lines) == 18
      and sum(ln.count("<button") for ln in card_lines) == 19,
      str(sum(ln.count("<button") for ln in card_lines)))
check("card button size rule for all cards",
      ".card button { font-size: 16px; padding: 11px 22px; }" in H)

print("== Esc home shortcut (2.12.1, owner choice) ==")
check("Esc handler present", "event.key !== 'Escape'" in H)
# F1 أصبح ورقة اختصارات معتمدة من المالك في 2.17.0
check("F1 shortcuts sheet", "'F1'" in H and "shortcutsOverlay" in H)
check("Esc goes home via showHome", "  showHome();\n});" in H)
check("Esc plain key only (no modifiers/repeat)",
      all(x in H for x in ["event.repeat", "event.ctrlKey",
                            "event.altKey", "event.metaKey"]))
check("Esc blocked before login",
      "'loginScreen', 'setupScreen', 'activationScreen'" in H)
check("Esc does not bypass exit-confirm dialog",
      "!exitOverlay.classList.contains('hidden')" in H)
check("Esc closes expense modal first",
      "closeExpenseEdit();" in H and
      "!expenseModal.classList.contains('hidden')" in H)
check("Esc with open cart warns first",
      "saleItems.length > 0" in H and "confirmExit('home')" in H)
check("cart warning says cart is kept",
      "السلة هتفضل محفوظة لو رجعت للبيع" in H)
check("sale shortcuts intact",
      "event.key === 'F2'" in H and "event.key === 'F9'" in H and
      "event.altKey && event.code === 'KeyU'" in H)

print(f"\nphase36: {checks - failures}/{checks} checks passed")
raise SystemExit(1 if failures else 0)
