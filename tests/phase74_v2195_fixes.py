#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 74 (2.19.5): إصلاحات قفل النسخة — مرتجع علبة
ثانية من رصيد مفتوح، مرتجع كامل بالقرش، طباعة بمقاس كل
طبعة وقياس بعد التضييق، شاشة=مطبوعة مرتجع شراء، توأم
باركود أصفار بادئة، معاينة طباعة مع Esc والتنقل والكيبورد،
زوم واجهة، تسمية «الدرج» في الدليل، حد تخمين كلمة المرور
الحالية بأرضية الساعة، مسار bs3 للبطاريات الست، ووصف
FEFO الحقيقي في README. الفحص الفعلي للمال والمخزون في
بطارية node."""
import json
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
JS = (REPO / "index.js").read_text(encoding="utf-8")
HTML = (REPO / "index.html").read_text(encoding="utf-8")
GUIDE = (REPO / "USER_GUIDE.md").read_text(encoding="utf-8")
README = (REPO / "README.md").read_text(encoding="utf-8")
PACKAGE = json.loads((REPO / "package.json").read_text(encoding="utf-8"))

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name +
              ((" :: " + str(detail)[:220]) if detail else ""))


VERSION = PACKAGE["version"]
check("current version consistent across surfaces",
      f"الإصدار {VERSION}" in HTML)

# 1+2) تجميع التخصيصات والتقريب التراكمي في الخادم
check("return allocations grouped per lot/batch",
      "GROUP BY sib.batch_id" in JS
      and "GROUP BY sio.opened_id" in JS
      and "SUM(sib.quantity) - COALESCE" in JS
      and "SUM(sio.quantity) - COALESCE" in JS)
check("refund rounding cumulative on returned gross",
      "previouslyReturnedGross" in JS
      and "cumulativeTargetCents" in JS
      and "cumulativeGrossCents" in JS)

# 3) طباعة: مقاس كل طبعة ومسح ستايلها وقياس بعد التضييق
check("print page styles cleared/set per print",
      "function clearPrintPageStyles()" in HTML
      and "function setPrintPageStyle(" in HTML
      and "'@page { size: A4; margin: 14mm 10mm; '" in HTML
      and "clearPrintPageStyles();" in HTML.split(
          "addEventListener('afterprint'")[1][:200])
receipt = HTML[HTML.index("async function printReceiptDirect"):]
receipt = receipt[:receipt.index("function normalizeWhatsAppNumber")]
check("thermal class added before measuring receipt height",
      receipt.index("classList.add('print-thermal')")
      < receipt.index("measureThermalHeightMicrons(section)"))
check("thermal narrowing applies on screen for measurement",
      HTML.index("body.print-thermal #invoicePrint")
      < HTML.index("@media print"))
check("labels roll size re-set on every print",
      "labels-roll" in HTML.split("function printDocument")[1]
      .split("function printReceiptDirect")[0])

# 4) شاشة مرتجع الشراء كالمطبوعة: كل الوسائل
screen = HTML[HTML.index("مرتجعات رُدّ من المورد") - 1500:
              HTML.index("مرتجعات رُدّ من المورد") + 900]
check("purchase return screen sums all refund methods",
      "purchaseReturnRefundBreakdown(result.purchase)" in screen
      and "source.card_refund" in HTML
      and "source.wallet_refund" in HTML
      and "source.instapay_refund" in HTML)

# 5) توأم باركود أصفار بادئة: إنشاء/استيراد/دليل
check("zero-barcode twin guard on create/import/directory",
      "function findZeroBarcodeTwin" in JS
      and "zeroBarcodeKey(barcode)" in JS
      and "barcodeZeroNormalized(item.barcode)" in JS)

# 6) معاينة طباعة: Esc أولًا، إخفاء عند التنقل، كيبورد
esc = HTML[HTML.index("Esc: رجوع للقائمة الرئيسية"):]
esc = esc[:esc.index("تنقل الأسهم")]
check("Esc closes print preview first",
      "visiblePrintSectionId()" in esc
      and "hidePrintSection(openPrintId)" in esc
      and esc.index("hidePrintSection(openPrintId)")
      < esc.index("showHome()"))
show_section = HTML[HTML.index("function showSection(id)"):]
show_section = show_section[:show_section.index("function openInventory")]
check("section change hides print preview",
      "hidePrintSection(printId)" in show_section)
kb_scope = HTML[HTML.index("function kbScope()"):]
kb_scope = kb_scope[:kb_scope.index("function kbCandidates")]
check("arrow scope is open print preview",
      "visiblePrintSectionId()" in kb_scope)
check("print preview does not steal focus to print button",
      "querySelector('.no-print button')" not in HTML)

# 7) زوم واجهة وقائمة عرض
check("view menu with zoom roles and Ctrl accelerators",
      "label: 'عرض'" in JS
      and "role: 'zoomIn'" in JS
      and "role: 'zoomOut'" in JS
      and "role: 'resetZoom'" in JS
      and "CommandOrControl+Plus" in JS
      and "CommandOrControl+-" in JS
      and "CommandOrControl+0" in JS)

# 8) الدليل: الدرج فقط
check("guide closing label is الدرج only",
      "متوقعه" not in GUIDE and "والدرج المسجل" in GUIDE)

# 9) حد تخمين كلمة المرور الحالية بأرضية الساعة
pw = JS[JS.index("function verifyCurrentPasswordWithLimit"):]
pw = pw[:pw.index("ipcMain.handle('auth:setSecurityQuestion'")]
check("current-password limit uses effectiveNowMs",
      "effectiveNowMs()" in pw and "Date.now()" not in pw)

# 10) مسار bs3 الاحتياطي للبطاريات الست
for name in ("phase19_duplicate_customers.py",
             "phase20_training_name.py",
             "phase31_edit_batch_c.py",
             "phase32_lot_cap.py",
             "phase37_sale_firstrun.py",
             "phase57_server_batch.py"):
    text = (REPO / "tests" / name).read_text(encoding="utf-8")
    check("bs3 fallback in " + name,
          'Path.home() / "workspace" / "tools" / "bs3"' in text
          and "env=env" in text)

# 11) FEFO: قرار مقصود موثق، README يعكس الحقيقة
check("README FEFO describes opened-first/sealed-box truth",
      "بواقي الشرائط والبرشامات تُصرف من الرصيد المفتوح أولًا"
      in README
      and "العلب الكاملة تُصرف من التشغيلات المقفلة" in README)

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase74_v2195_fixes_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=180,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase74 node battery passes", result.returncode == 0)

print(f"phase74: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
