#!/usr/bin/env python3
"""المرحلة 104 (داخل 2.19.28): دفعات الجرد 2012
والتشغيلات/الصلاحية 2112 والنواقص 2342 من جولات
2026-12-23 — الناجون فقط بأصغر صورة، بلا عدّ أعمى
ولا محضر ولا فصل صلاحية ولا حجب سعر شراء عام."""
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

# ===== الجرد 2012 =====
check("opened cap total-sold+returned server",
      "lot.opening_loose_quantity -" in JS
      and "lot.strips_total -" in JS
      and "openedPhysical.sale_returned -" in JS
      and "FROM sale_return_item_opened WHERE opened_id" in JS)
check("opened count value is cost-basis delta F(actual)-F(system)",
      "function openedCountAdjustmentValueCents(lot, difference)" in JS
      and "openedCountAdjustmentValueCents(lot, difference)" in JS)
check("honest permission label both surfaces",
      "'inventory:adjust': 'الجرد وتعديل التشغيلات وتتبعها — التتبع يكشف اسم مشتري التشغيلة وهاتفه'" in JS
      and "'inventory:adjust': 'الجرد وتعديل التشغيلات وتتبعها — التتبع يكشف اسم مشتري التشغيلة وهاتفه'" in HTML
      and "'inventory:adjust': 'الجرد وتسوية المخزون'" not in HTML)
check("no purchase price in inventory lists",
      "شراء: ${Number(batch.purchase_price" not in HTML
      and "previewInventoryCount" in PRELOAD
      and "inventory:previewCount" in JS)
check("count snapshot sent and server rejects change",
      HTML.count("expectedSystemQuantity:") == 2
      and "assertExpectedSystemQuantity" in JS
      and "الكمية اتغيرت أثناء الجرد" in JS
      and "الكمية اتغيرت أثناء الجرد" in HTML)
check("sticky count fields cleared on switch",
      "function clearCountFields" in HTML
      and HTML.count("clearCountFields();") >= 3)
check("confirm diff value and batch number",
      HTML.count("قيمة الفرق: ") == 2
      and "preview.adjustmentValueCents" in HTML
      and "من تشغيلة ' +" in HTML)
check("live tablet conversion",
      "countTabletConversionText" in HTML
      and 'id="countConversionHint"' in HTML
      and "updateCountConversionHint" in HTML)
check("no blind count or count report built",
      "blindCount" not in HTML and "countReport" not in HTML
      and "محضر جرد" not in HTML)
check("net offset column in count display",
      "صافي تسويات الصنف في المعروض (جنيه)" in HTML
      and "netByMedicine" in HTML)

# ===== التشغيلات والصلاحية 2112 =====
check("clock rollback blocks sale audited",
      "assertClockNotRolledBackForSale" in JS
      and "clock_rollback_sale_blocked" in JS
      and "ساعة الجهاز متراجعة" in JS
      and "ساعة الجهاز متراجعة" in GUIDE)
check("purchase cart and confirm expiry",
      "' | الصلاحية: ' + (item.expiryDate" in HTML
      and "'، صلاحية ' + (item.expiryDate" in HTML)
check("month/year guidance no auto conversion",
      "شهر/سنة؟ آخر يوم بالشهر" in HTML
      and "شهر/سنة فاكتب آخر يوم بالشهر" in GUIDE)
check("near expiry badge date and batch",
      "'قرب ينتهي ' + nearest.date" in HTML
      and "expiry_batch_number" in JS
      and "opened_expiry_batch_number" in JS)
check("invoice details batch allocations screen only",
      "batch_allocations" in JS
      and "item.batch_allocations" in HTML
      and "batchRow.className = 'no-print'" in HTML)
check("stock/alert owners before 50000 cut",
      "LIMIT 50000" in JS
      and "أصحاب المخزون أو تنبيه النواقص قبل" in JS)
check("invalid expiry date alert quantity",
      "invalid_expiry_quantity" in JS
      and "medicineIsExpiryAlert" in HTML
      and "تاريخ صلاحية غير صحيح" in HTML)
check("nearest absolute column and expiry list sorted",
      "nearest_expiry_date" in JS
      and "medicineNearestAbsoluteExpiry" in HTML
      and "stockFilter === 'expiry'" in HTML)
check("available zero out/expired label",
      "' — منتهي' : ' — نفد'" in HTML)
check("purchase return expiry column",
      "<th>الصلاحية</th>" in HTML
      and "item.expiry_date || '—'" in HTML)

# ===== النواقص 2342 =====
check("min field protected during edit",
      "!editingMedicineId" in HTML
      and "syncMedMinStockDefault" in HTML)
check("order note closed by any logged-in by name",
      "إنجاز الملاحظة لصاحبها أو المالك بس" not in JS
      and "حذف الملاحظة لصاحبها أو المالك بس" in JS
      and "if (!isDone) {" in HTML)
check("shortages sorted most severe first",
      "medicineLowStockSeverity" in HTML
      and "stockFilter === 'low'" in HTML
      and "الأشد عجزًا أولًا" in GUIDE)
check("equality text corrected and zero hint",
      "يصل مجموع المخزون" in GUIDE
      and "أو ينقص عنه" in GUIDE
      and HTML.count("صفر = بلا تنبيه نواقص") == 2)
check("unit wording in purchase cart and confirm",
      "سعر شراء الوحدة" in HTML
      and "شراء الوحدة" in HTML)
check("archive name and min old/new audit surfaces",
      "medicineArchiveInfoText(info)" in JS
      and "' ← ' + data.min_stock" in JS
      and "low_stock_default: 'الحد الأدنى الافتراضي للمخزون'" in JS)
check("no general purchase price hiding built",
      "purchase_price" in JS.split("medicines:getAll")[1]
      .split("medicineNameKey")[0])

env = dict(os.environ); env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home()/"workspace"/"tools"/"bs3"/"node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH","")
result = subprocess.run(
    ["node", str(ROOT/"tests"/"phase104_count_batches_shortages_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0: print(result.stderr.strip())
check("phase104 node battery passes", result.returncode == 0)
print(f"phase104: {checks-failures}/{checks}")
sys.exit(1 if failures else 0)
