#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 33 (الإصدار 2.9.0): تبسيط الواجهة — فحوص مراسٍ على
index.html تثبت: تجميع الرئيسية، طيّ النادر مع بقاء صلاحية
الإخفاء، شبكة الدفع بنفس ترتيب الحقول والاختصارات، توحيد
التسميات بين الكروت والشاشات، وتمييز وزن الأزرار. لا منطق
حسابي تغيّر؛ التدفقات الأساسية تغطيها البطاريات والميجا.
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
check("package-lock versions match package.json",
      LOCK["version"] == VERSION and LOCK["packages"][""]["version"] == VERSION)
check("UI version badge matches package.json", f"— الإصدار {VERSION}" in H, VERSION)

print("== Home grouping ==")
for g in ["شغل اليوم", "المخزون والمشتريات", "الفلوس والمراجعة", "إدارة النظام"]:
    check("home group: " + g, g in H)
check("sales+shift primary cards", H.count("card card-primary") == 2)
for bid in ["homeNotesBadge", "homeRequestsBadge", "homeStockAlerts", "homeBackupBadge"]:
    check("badge kept: " + bid, f'id="{bid}"' in H)
check("17 home cards kept", H.count('class="card') >= 17)

print("== Matched names card<->screen ==")
for t in ["↩️ مرتجعات المبيعات", "📋 سجل الفواتير", "📦 المشتريات", "📦 الموردون"]:
    check("name: " + t, t in H)
for old in ["إدارة مرتجعات المبيعات", "إدارة المشتريات", "إدارة الموردين",
            "فواتير سابقة (للعرض والطباعة فقط)"]:
    check("old name gone: " + old, old not in H)

print("== Sales: pay grid, order, shortcuts ==")
check("pay-grid exists", 'class="pay-grid"' in H)
order = [H.index(f'id="{i}"') for i in
         ["salePaidCash", "salePaidCard", "salePaidWallet",
          "salePaidInstapay", "salePaidDeferred", "saleReceived"]]
check("payment field order unchanged", order == sorted(order))
for sc in ["F2", "F9", "Alt+U"]:
    check("shortcut kept: " + sc, sc in H)
check("complete sale big", 'id="completeSaleBtn" class="btn-big"' in H)
check("cancel sale secondary", 'id="cancelSaleBtn" class="btn-secondary"' in H)

print("== Folds keep permission hiding ==")
check("import fold carries perm",
      '<details class="fold" data-perm="medicines:add">' in H)
check("purchase return fold carries perm",
      '<details class="fold" data-perm="purchases:return">' in H)
for pid in ["medicineImportPanel", "medicineLabelsPanel", "purchaseReturnPanel",
            "inventoryCountPanel", "medicineAddPanel"]:
    check("panel kept: " + pid, f'id="{pid}"' in H)

print("== Button weights / readonly previews ==")
check("secondary buttons used", H.count("btn-secondary") >= 25)
check("danger delete", 'class="btn-danger"' in H)
check("quiet recovery links", H.count("btn-quiet") >= 2)
check("readonly previews marked", H.count("readonly-preview") >= 3)
check("strips placeholder matches behavior (empty=box only)",
      "اتركه فارغًا = يُباع بالعلبة فقط" in H)

print("== No duplicate ids ==")
ids = re.findall(r'id="([^"]+)"', H)
check("ids unique", len(ids) == len(set(ids)),
      str([i for i in set(ids) if ids.count(i) > 1][:5]))

print(f"\nphase33: {checks} checks, {failures} failures")
raise SystemExit(1 if failures else 0)
