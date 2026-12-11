#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 34 (الإصدار 2.10.0): واجهة «ملمومة وواضحة» بتصحيح
المالك — بلا تبويبات وبلا أقسام جديدة؛ كل شاشة حاجتها فيها
منظمة في مجموعات جنب بعض. فحوص مراسٍ على index.html تثبت:
شغل النهاردة حسب الدور، بطاقة قابلة للضغط، شبكات ملمومة،
تقفيل بثلاث خطوات في مكانه، أسئلة سجل جاهزة فوق نفس الفلاتر،
تنبيه نجاح هادئ للروتين مع بقاء التأكيدات، وعدم لمس سرعة
البيع أو الصلاحيات أو أي منطق حسابي.
"""
import json
import re
from html.parser import HTMLParser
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

def pos(needle):
    return H.index(needle)

print("== Version 2.10.0 ==")
check("package.json version 2.10.0", PKG["version"] == "2.10.0")
check("package-lock version 2.10.0", LOCK["version"] == "2.10.0")
check("package-lock root version 2.10.0",
      LOCK["packages"][""]["version"] == "2.10.0")
check("UI badge 2.10.0", "— الإصدار 2.10.0" in H)

print("== Owner correction: gathered, no tabs/new sections ==")
check("no tab role", 'role="tab"' not in H)
check("no tabs class", 'class="tabs"' not in H and "class='tabs'" not in H)
check("no Ctrl+K deferred feature", "Ctrl+K" not in H)
check("gathered grids used broadly",
      len(re.findall(r'class="[^"]*gathered-grid', H)) >= 14,
      str(len(re.findall(r'class="[^"]*gathered-grid', H))))
check("screen intros used broadly", H.count('class="screen-intro"') >= 12)
check("group boxes used broadly", H.count('class="group-box"') >= 12)
check("responsive gathered fallback", "@media (max-width: 1080px)" in H)

print("== Home: today by role + whole cards ==")
for needle in ['id="todayStrip"', 'id="todayActions"', "شغل النهاردة",
               "function renderTodayActions()", "function wireHomeCards()",
               "currentUserInfo.role === 'owner'",
               "ابدأ من هنا: بيع، تقفيل، أرباح، ومخزون",
               "ابدأ من هنا: بيع، مرتجع، ملاحظات الوردية، وتقفيل"]:
    check("home today: " + needle[:38], needle in H)
check("17 cards clickable", H.count('data-open="') == 17,
      str(H.count('data-open="')))
check("card click ignores inner button",
      "event.target.closest('button')" in H)
check("card keyboard opening", "event.key === 'Enter'" in H)
check("today actions respect permissions",
      "if (permission && !hasPerm(permission)) return;" in H)
check("home groups kept", all(g in H for g in
      ["شغل اليوم", "المخزون والمشتريات", "الفلوس والمراجعة", "إدارة النظام"]))
check("home metrics kept", all(f'id="{i}"' in H for i in
      ["homeTodaySales", "homeDrawerBalance", "homeReceivables",
       "homeTodayPurchases"]))

print("== Inventory / purchases / returns gathered ==")
order = [pos('id="medicineAddPanel"'), pos('id="inventoryCountPanel"'),
         pos('id="medicineImportPanel"'), pos('id="medicineLabelsPanel"')]
check("inventory add+count before rare folds", order == sorted(order))
for needle in ["بيانات الدواء الأساسية", "البيع بالشريط والبرشامة",
               "جرد الرصيد المفتوح (الشرائط)"]:
    check("inventory group: " + needle, needle in H)
check("import fold permission kept",
      '<details class="fold" data-perm="medicines:add">' in H)
check("purchase two gathered steps",
      "بيانات الفاتورة والصنف" in H and "أصناف الفاتورة والحفظ" in H)
purchase_order = [pos(f'id="{i}"') for i in
                  ["purchaseSupplier", "purchaseMedicine", "batchNumber",
                   "purchaseItems", "purchaseNotes", "completePurchaseBtn"]]
check("purchase flow order kept", purchase_order == sorted(purchase_order))
check("purchase return fold permission kept",
      '<details class="fold" data-perm="purchases:return">' in H)
for needle in ["هات فاتورة البيع", "راجع وبعدين أكّد",
               "سبب المرتجع والتأكيد"]:
    check("return step: " + needle, needle in H)
return_order = [pos('id="returnSaleId"'), pos('id="returnSaleDetails"'),
                pos('id="returnReason"'), pos('id="completeReturnBtn"')]
check("return review before confirm", return_order == sorted(return_order))

print("== Reports + shift closing in place ==")
report_order = [pos('id="profitPanel"'), pos('id="movementPanel"'),
                pos('id="topMedicinesPanel"'), pos('id="shiftPanel"')]
check("reports gathered order", report_order == sorted(report_order))
for needle in ["💰 أرباح الصيدلية", "مدفوعات مش نقد درج",
               "راجع الملخص", "عدّ الدرج", "قفّل وراجع الفرق"]:
    check("report/shift: " + needle, needle in H)
check("shift steps numbered", H.count('class="step-card"') == 3)
check("shift counted not prefilled",
      'id="shiftCountedAmount" type="number" min="0" step="0.01">' in H)
for pid in ["profitPanel", "topMedicinesPanel", "movementPanel", "shiftPanel",
            "shiftSummaryRows", "shiftCountedAmount", "shiftClosingsRows"]:
    check("report panel/id kept: " + pid, f'id="{pid}"' in H)
check("owner report permissions kept",
      "['profitPanel', 'reports:view']" in H and
      "['movementPanel', 'reports:view']" in H)

print("== Audit quick questions over same filters ==")
for needle in ["مرتجعات النهاردة", "تغيّرات أسعار البيع",
               "تغيّرات أسعار الشراء", "تسويات الجرد",
               "تقفيلات الورديات", "function setAuditQuickFilter(kind)",
               "sale_return", "medicine_purchase_price_change",
               "stock_adjust", "shift_close"]:
    check("audit quick: " + needle, needle in H)
check("audit filters kept", all(f'id="{i}"' in H for i in
      ["auditUserFilter", "auditActionFilter", "auditFrom", "auditTo"]))

print("== Quiet success, explicit danger ==")
check("toast region aria-live", 'id="toastRegion" aria-live="polite"' in H)
check("showToast defined", "function showToast(message)" in H)
check("toast uses textContent", "toast.textContent = message;" in H)
for old in ["alert('تم حفظ تعديل المورد')", "alert('تمت إضافة المورد بنجاح')",
            "alert('تم حفظ الدواء", "alert('تم حفظ حركة الخزينة بنجاح')",
            "alert('تم حفظ المصروف بنجاح')", "alert('تم حذف المصروف بنجاح')"]:
    check("routine alert replaced: " + old[:28], old not in H)
check("toast replacements present", H.count("showToast('تم") >= 11)
check("confirmations remain", H.count("confirm(") >= 15,
      str(H.count("confirm(")))
check("restore warning remains", "الاستعادة من ملف تستبدل البيانات" in H)
check("restore button danger", 'id="restoreBackupBtn" class="btn-danger"' in H)
check("manual backup prominent", 'id="manualBackupBtn" class="btn-big"' in H)
check("export folded with visible title",
      "📤 تصدير شامل للبيانات (للمالك)</summary>" in H)

print("== Settings / other screens gathered ==")
for needle in ["بيانات الصيدلية والفاتورة", "الطباعة والحدود والتنبيهات",
               "حالة النسخ الاحتياطي", "أسئلة سريعة"]:
    check("grouped screen: " + needle, needle in H)
for sid in ["pharmacySettings", "reports", "expenses", "treasury",
            "customers", "requests", "notes", "users", "audit", "backup"]:
    check("section kept: " + sid, f'id="{sid}"' in H)

print("== Sales speed untouched ==")
pay_order = [pos(f'id="{i}"') for i in
             ["salePaidCash", "salePaidCard", "salePaidWallet",
              "salePaidInstapay", "salePaidDeferred", "saleReceived"]]
check("payment field order unchanged", pay_order == sorted(pay_order))
for shortcut in ["F2", "F9", "Alt+U"]:
    check("shortcut kept: " + shortcut, shortcut in H)
check("complete sale still big", 'id="completeSaleBtn" class="btn-big"' in H)

print("== HTML integrity ==")
ids = re.findall(r'id="([^"]+)"', H)
check("ids unique", len(ids) == len(set(ids)),
      str([i for i in set(ids) if ids.count(i) > 1][:5]))

class Balance(HTMLParser):
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input",
            "link", "meta", "param", "source", "track", "wbr"}
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.errors = []
    def handle_starttag(self, tag, attrs):
        if tag not in self.VOID:
            self.stack.append(tag)
    def handle_endtag(self, tag):
        if tag in self.VOID:
            return
        if self.stack and self.stack[-1] == tag:
            self.stack.pop()
        elif tag in self.stack:
            while self.stack and self.stack[-1] != tag:
                self.errors.append("unclosed " + self.stack.pop())
            self.stack.pop()
        else:
            self.errors.append("extra close " + tag)

parser = Balance()
parser.feed(H)
parser.close()
check("HTML tags balanced", not parser.errors and not parser.stack,
      str(parser.errors[:5]) + str(parser.stack[-5:]))

print(f"\nphase34: {checks} checks, {failures} failures")
raise SystemExit(1 if failures else 0)
