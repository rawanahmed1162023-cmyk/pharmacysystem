#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 37 (الإصدار 2.13.0): بندا المالك «اعمل ٢ و ٤» —
شاشة بيع أوضح وأسرع + أول تشغيل موجّه.
فحوص ساكنة على الترتيب والاختصارات وعدد ضغطات بيعة عادية
(قبل/بعد: مسح/Enter للإضافة ثم F9 أو Enter في المستلم
للإتمام — ضغطتان في الحالتين، لا زيادة) + بطارية Node
بالـ Handlers الحقيقية لحالة بدء التشغيل."""
import json
import re
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
H = (REPO / "index.html").read_text(encoding="utf-8")
JS = (REPO / "index.js").read_text(encoding="utf-8")
PKG = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
LOCK = json.loads((REPO / "package-lock.json").read_text(encoding="utf-8"))
checks = failures = 0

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
check("package-lock root version matches package.json", LOCK["packages"][""]["version"] == VERSION)
check("UI version badge matches package.json", f"— الإصدار {VERSION}" in H, VERSION)

sales = H[H.index('<section id="sales"'):H.index('<section id="salesHistory"')]
print("== Sale screen clearer ==")
for marker in ['class="sale-layout"', 'class="sale-main"', 'class="sale-pay"',
               'class="sale-find"', 'sale-add-row', 'sale-cart-wrap',
               'id="salesCartTitle"', 'id="saleNetMirror"',
               'id="saleChangeMirror"', 'sale-action-bar']:
    check("sale marker " + marker, marker in sales)
check("wide two-column, narrow stacks",
      "grid-template-columns: minmax(0, 1.35fr) minmax(340px, .85fr)" in H
      and "@media (max-width: 980px)" in H)
check("payment column sticky on wide screens",
      ".sale-pay { position: sticky;" in H)
check("action bar sticky with net/change mirrors",
      ".sale-action-bar { position: sticky;" in H
      and "netMirror.textContent" in H
      and "changeMirror.textContent = changeDueEl.textContent" in H)
check("empty cart row", "السلة فاضية" in H)
check("cart count in title", "'تفاصيل الفاتورة (' + saleItems.length" in H)
order = [sales.index(f'id="{i}"') for i in
         ["salesSearch", "salesMedicine", "salesQty", "salesUnit",
          "salesRows", "salesTotal", "saleDiscountValue", "saleNetTotal",
          "saleCustomer", "salePaidCash", "salePaidCard", "salePaidWallet",
          "salePaidInstapay", "salePaidDeferred", "saleReceived",
          "completeSaleBtn"]]
check("DOM/Tab order unchanged", order == sorted(order))
check("no tabs/new sections in sales", 'role="tab' not in sales)

print("== Sale speed: same presses, shortcuts intact ==")
# بيعة عادية قبل: Enter في البحث يضيف + F9 يتمم = ضغطتان.
# بعد: نفسها، أو Enter في المستلم يتمم = ضغطتان. لا زيادة.
for marker in ["event.key === 'F2'", "event.key === 'F9'",
               "event.altKey && !event.ctrlKey && !event.metaKey &&",
               "event.key !== 'Escape'",
               "selectFirstSalesMatch()",
               "document.getElementById('saleReceived')"]:
    check("shortcut/flow kept " + marker[:28], marker in H)
check("Enter on received completes (one key, like F9)",
      "Enter في «المستلم من العميل» يتمم البيع" in H
      and H.count("completeSale();") >= 2)
check("mouse add refocuses search for next item",
      "function addSaleItemAndRefocus()" in H
      and 'onclick="addSaleItemAndRefocus()"' in sales)
check("cash-full needs no payment typing (hint kept)",
      "كاش كامل؟ سيب خانات الدفع فاضية" in sales)
check("split remainder cash only, never invented card",
      "splitRemainderField = 'salePaidCard'" not in H
      and ": 'salePaidCash'" in H)

print("== First run guide ==")
home = H[H.index('<section id="home"'):H.index('<section id="sales"')]
for marker in ['id="firstRunGuide"', 'id="firstRunSteps"',
               "finishFirstRunGuide('skipped')", "ابدأ هنا"]:
    check("guide marker " + marker, marker in home)
check("guide hidden by default",
      'id="firstRunGuide" class="panel first-run-panel hidden"' in home)
check("owner only, never training",
      "currentUserInfo.role === 'owner'" in H
      and "!trainingModeActive" in H
      and "appSettings.first_run_guide_state === 'pending'" in H)
for step in ["اسم الصيدلية", "استيراد دليل الأدوية",
             "أول أصناف برصيدها", "حسابات الشيفت",
             "نسخة احتياطية يدوية", "سؤال الأمان"]:
    check("step " + step, step in H)
check("steps open real sections",
      "openInventory()" in H and "openBackup()" in H
      and "openSettings()" in H
      and "settingSecurityQuestion" in H)
check("refresh on home return and settings load",
      H.count("refreshFirstRunGuide();") >= 3)
check("backend key + done default for existing installs",
      "'first_run_guide_state'" in JS
      and "first_run_guide_state: 'done'" in JS)
check("setup sets pending transactionally",
      "const createOwner = db.transaction" in JS
      and "VALUES ('first_run_guide_state', 'pending')" in JS)
check("invalid guide state rejected in settings update",
      "!['pending', 'done', 'skipped'].includes(value)" in JS)
check("no guide explanation paragraphs",
      "بدء التشغيل الموجّه" not in home)

ids = re.findall(r'\bid="([^"]+)"', H)
# 556 قبل دفعة أول يوم + تأكيدا إعداد المالك + تأكيد كاشير + زر الدليل = 560
check("560 ids unique", len(ids) == 560 and len(ids) == len(set(ids)),
      str(len(ids)))
check("current ids present", all(
    f'id="{i}"' in H for i in [
        "firstRunGuide", "shortcutsOverlay", "saleDiscountHint",
        "labelsListCounter", "settingShiftDiscountCap",
        "ownerSettlementBtn", "trainingCard"]))

print("== Node battery (real handlers) ==")
env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase37_sale_firstrun_node.js")],
    env=env, capture_output=True, text=True, timeout=600)
sys.stdout.write(result.stdout)
sys.stderr.write(result.stderr)
node_checks = 0
for line in result.stdout.splitlines():
    if line.startswith("phase37 node:"):
        node_checks = int(line.split(":")[1].split("checks")[0])
check("node battery passes", result.returncode == 0,
      f"exit={result.returncode}")
checks += node_checks

print(f"phase37: {checks} checks, {failures} failures")
sys.exit(1 if failures else 0)
