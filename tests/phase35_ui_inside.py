#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 35 (الإصدار 2.11.0): تظبيط داخل الأقسام نفسها.
أمر المالك: الأقسام والبيانات اللي جواها تتظبط أكتر، من جوه
القسم نفسه — وشكل الأقسام الخارجي يفضل كما هو (لا تبويبات،
لا أقسام جديدة، لا نقل بين الأقسام؛ توزيع 2.10.0 مرفوض).
فحوص مراسٍ على index.html تثبت: ملخصات العدد/الإجمالي داخل
الأقسام، الحالات الفارغة الموجهة، أمثلة الخانات وinputmode،
دليل ألوان حالة الدواء، افتراضي تصنيف المصروف الآمن، وبقاء
شكل 2.9.0 (مجموعات الرئيسية، ترتيب دفع البيع واختصاراته).
لا منطق حسابي تغيّر؛ التدفقات تغطيها البطاريات والميجا.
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

print("== Outer sections shape kept (2.9.0, no tabs/new sections) ==")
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

print("== Inside summaries (display from loaded data) ==")
for sid in ["suppliersCount", "purchaseHistoryCount", "expensesSummary",
            "requestsSummary", "shiftNotesSummary", "usersSummary",
            "auditSummary", "backupsSummary", "shiftClosingsSummary",
            "salesHistoryCount", "customerTotalsLine", "backupStatusLine"]:
    check("summary element: " + sid, f'id="{sid}"' in H)
    check("summary filled: " + sid,
          f"getElementById('{sid}')" in H or sid in
          ("salesHistoryCount", "customerTotalsLine", "backupStatusLine"))
for txt in ["عدد الموردين:", "عدد فواتير الشراء المعروضة:",
            "مصروفات الشهر الحالي:", "متوفر الآن، كلّم أصحابها",
            "ملاحظات مفتوحة مستنية التنفيذ:", "عدد الحسابات:",
            "المعروض الآن:", "عدد النسخ المحفوظة في المجلد:",
            "فيها فرق زيادة أو عجز يستاهل مراجعة"]:
    check("summary wording: " + txt[:28], txt in H)

print("== Guiding empty states ==")
for txt in ["لا موردين بعد — أضف أول مورد من فوق.",
            "لا فواتير شراء بعد — أول فاتورة تستلمها تظهر هنا.",
            "لا مصروفات بعد — أول مصروف يظهر هنا.",
            "لا عملاء بعد — أضف أول عميل من فوق.",
            "لا ملاحظات مفتوحة — اكتب ملاحظة لمن بعدك من فوق.",
            "وسّع الفترة أو امسح فلترًا",
            "لا نسخ محفوظة بعد — اعمل نسخة يدوية على فلاشة من فوق.",
            "لا تقفيلات بعد — أول تقفيل يظهر هنا بفرقه.",
            "لا أدوية مطابقة — راجع الاسم أو الباركود."]:
    check("empty guidance: " + txt[:28], txt in H)

print("== Field examples / input modes / required marks ==")
check("inputmode decimal used", H.count('inputmode="decimal"') >= 12)
check("inputmode numeric used", H.count('inputmode="numeric"') >= 8)
check("inputmode tel used", H.count('inputmode="tel"') >= 5)
check("autocomplete username", H.count('autocomplete="username"') >= 2)
check("autocomplete new-password",
      H.count('autocomplete="new-password"') >= 4)
check("required marks", H.count('class="req-mark"') >= 8)
for txt in ["الحد الأدنى للمخزون (بالعلب)",
            "الباركود (الرقم المطبوع على العلبة)",
            "رقم التليفون:",
            "كاش كامل؟ سيب خانات الدفع فاضية",
]:
    check("inside hint: " + txt[:28], txt in H)

print("== Inventory status legend + clearer columns ==")
for txt in ["status-legend", "legend-normal", "legend-low",
            "legend-expiring", "legend-expired",
            "الكمية المتاحة", "آخر سعر شراء للعلبة", "سعر بيع العلبة"]:
    check("inventory clarity: " + txt[:28], txt in H)

print("== Safe defaults / emphasis ==")
check("expense category defaults to other",
      '<option value="أخرى" selected>أخرى</option>' in H)
check("expense category other appears once in add form",
      H.split('id="expenseCategory"')[1].split('</select>')[0]
       .count('value="أخرى"') == 1)
check("key numbers emphasized", H.count('class="key-number"') >= 6)
check("summary lines styled", H.count('class="summary-line"') >= 10)
check("tabular numbers", "font-variant-numeric: tabular-nums" in H)
check("sticky table headers", ".table-wrap thead th" in H)
check("uncosted sales explained",
      "ربحها مش دقيق" in H)

print("== No duplicate ids / no optional wording added ==")
ids = re.findall(r'id="([^"]+)"', H)
check("ids unique", len(ids) == len(set(ids)),
      str([i for i in set(ids) if ids.count(i) > 1][:5]))

print(f"\nphase35: {checks} checks, {failures} failures")
raise SystemExit(1 if failures else 0)
