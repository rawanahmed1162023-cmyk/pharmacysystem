#!/usr/bin/env python3
"""المرحلة 124: مجموعة أ — افتتاح/جرد صفري/انتهاء/سحب.
ثابت واجهة وأدلة + بطارية عقدة وظيفية."""
import os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
DBJS = (ROOT / "database.js").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

check("schema version 4 both constants",
      "const SUPPORTED_USER_VERSION = 4;" in JS
      and "const SUPPORTED_USER_VERSION = 4;" in DBJS)
check("opening schema",
      "opening_balances" in DBJS
      and "is_opening_stock" in DBJS
      and "zero_cost_quantity" in DBJS
      and "recalled_at" in DBJS)
check("preload opening recall trace",
      all(name in PRELOAD for name in [
          "recallBatch", "unrecallBatch", "traceBatch",
          "findBatches", "addOpeningBalance",
          "reverseOpeningBalance", "listOpeningBalances",
          "reverseOpeningStock", "getOpeningSummary"]))
check("opening stock UI owner controls",
      'id="purchaseOpeningStock"' in HTML
      and "مخزون افتتاحي" in HTML
      and "syncOpeningStockMode" in HTML
      and "قيدًا افتتاحيًا منفصلًا" in HTML)
check("opening balance panels",
      'id="openingSupplierPanel"' in HTML
      and 'id="openingCustomerPanel"' in HTML
      and 'id="openingSummaryPanel"' in HTML
      and "مطابقة الافتتاح" in HTML)
check("recall panel any user",
      'id="batchRecallPanel"' in HTML
      and "حجر تشغيلة مسحوبة" in HTML
      and "searchRecallBatches" in HTML
      and "RECALL_TWINS_CONFIRM" in HTML)
check("count single active selection",
      "اختيار نشط واحد" in HTML
      and "countOpened').value = ''" in HTML
      and "countBatch').value = ''" in HTML)
check("count search arabic barcode loud",
      "medicineMatchesQuery" in HTML
      and "مفيش دواء بمخزون مطابق" in HTML
      and "medicine_arabic_name" in JS
      and "medicine_barcode" in JS)
check("count filtered no slice",
      "دواء مصفّى: تشغيلاته كلها بلا قصّ" in HTML)
check("batch edit reason conflict",
      'id="batchEditReason"' in HTML
      and "BATCH_EXPIRY_CONFLICT" in HTML
      and "confirmExpiryConflict" in HTML)
check("sale cart badges unit pool",
      "شارات سلة البيع" in HTML
      and "محجورة مسحوبة" in HTML
      and "ما تسلّمش المنتهية" in HTML)
check("nearest batch qty no pound value",
      "الأقرب: تشغيلة" in HTML
      and "قيمة الجنيه ممسوكة" in HTML)
check("calendar expiry limit",
      "expiryAlertLimitString" in HTML
      and "expiryAlertDays() * 86400000" not in HTML)
check("purchase near expiry live",
      "updatePurchaseExpiryLive" in HTML
      and "NEAR_EXPIRY_CONFIRM" in HTML
      and "OPENING_DUPLICATE_CONFIRM" in HTML)
check("sale return batch warnings",
      "batch_allocations" in JS
      and "batchWarnings" in JS
      and "طابق رقم تشغيلة العلبة" in HTML
      and "هتتحجر ومش هتتباع" in HTML)
check("purchase return explicit deduction UI",
      "explicitDeductionNeeded" in HTML
      and "منتهي أو محجور أو صفري" in HTML)
check("printer step opens settings",
      "settingReceiptPrinter" in HTML
      and "خطوة الطابعة/التدريب" in HTML)
check("excel readme warnings",
      "البونص وأساس المخزون — تحذير" in JS
      and "4,117.30" in JS
      and "opening_balances" in JS)
check("guide migration expiry recall support",
      "ترحيل صيدلية شغالة — يوم القطع" in GUIDE
      and "المنتهي على الرف — مسار التصرف" in GUIDE
      and "خبر سحب تشغيلة — الإجراء" in GUIDE
      and "أسئلة دعم شائعة" in GUIDE
      and "مطابقة الافتتاح" in GUIDE)
check("seller pre-promise questions",
      "قبل الوعد بالنقل" in SELLER
      and "حد الوعد الصادق" in SELLER
      and "هننقلك في يوم" in SELLER)
check("held items not built",
      "مرتجع سحب بلا فاتورة" not in JS
      and "قائمة فواتير المباع" not in HTML)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase124_group_a_node.js")],
    env=env, capture_output=True, text=True)
print(result.stdout, end="")
if result.stderr:
    print(result.stderr, end="", file=sys.stderr)
check("node battery", result.returncode == 0,
      f"exit {result.returncode}")
print(f"phase124 static checks={checks} failures={failures}")
sys.exit(1 if failures else 0)
