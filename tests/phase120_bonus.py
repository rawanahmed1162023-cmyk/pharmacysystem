#!/usr/bin/env python3
"""المرحلة 120: البونص — حقل واحد، تكلفة مخففة مجمعة،
فصل خصم المورد في مرتجع الشراء، شاشة ومطبوعة ودليل."""
import os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
DBJS = (ROOT / "database.js").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

check("bonus field and labels",
      'id="purchaseBonusQuantity"' in HTML
      and "الكمية المدفوعة (علب)" in HTML
      and "بونص (علب)" in HTML
      and "سعر شراء العلبة في فاتورة المورد" in HTML)
check("live summary received total effective",
      "updatePurchaseBonusSummary" in HTML
      and "المستلم: ' + received + ' علبة (مدفوعة '" in HTML
      and "تكلفة العلبة الفعلية" in HTML)
check("bonus clears and enter chain",
      "document.getElementById('purchaseBonusQuantity').value = ''" in HTML
      and "enterNext('purchaseQuantity', 'purchaseBonusQuantity')" in HTML
      and "enterNext('purchaseBonusQuantity', 'purchasePrice')" in HTML)
check("cart confirmation details print bonus",
      HTML.count("مدفوعة ' +") >= 2
      and "مدفوعة + بونص = مستلمة" in HTML
      and "سعر فاتورة المورد / التكلفة الفعلية" in HTML)
check("return deduction field and preview",
      'id="purchaseReturnSupplierDeduction"' in HTML
      and "خصم المورد الفعلي من ورقته" in HTML
      and "api.previewPurchaseReturn" in HTML
      and "previewPurchaseReturn" in PRELOAD
      and "purchases:previewReturn" in JS)
check("return confirm separates money",
      "قيمة المخزون الخارجة بالتكلفة الفعلية" in HTML
      and "فرق التسوية (خصم المورد − قيمة المخزون)" in HTML
      and "preparePurchaseReturn" in JS
      and "settlement_pnl_cents" in JS)
check("pooled cost server",
      "cost_pool_cents" in JS and "batchOutCostCents" in JS
      and "recordBatchCostOut" in JS
      and "bonus_quantity" in DBJS)
check("profit settlement surface",
      "purchase_return_settlement_pnl" in JS
      and "reportPurchaseReturnSettlement" in HTML
      and "فرق تسوية مرتجعات الشراء غير الممتص" in HTML)
check("guide bonus example",
      "مدفوعة 100 وبونص 10" in GUIDE
      and "3,743 جنيه بس لا 4,117.30" in GUIDE
      and "34.03" in GUIDE
      and "رجوع الـ10 بونص بس من غير خصم" in GUIDE
      and "علب البونص داخلة في المستلم" in GUIDE)
check("split expiry and effective alert",
      "مدفوعة صفر وبونص 10" in GUIDE
      and "purchaseGroupEffectiveCost" in HTML
      and "تكلفته الفعلية بعد البونص" in HTML
      and "bonusOnlyWithoutPaid" in HTML)
check("schema version 4 both constants (group A opening/recall/zero)",
      "const SUPPORTED_USER_VERSION = 4;" in JS
      and "const SUPPORTED_USER_VERSION = 4;" in DBJS)
check("no old bonus wording",
      "علب البونص تدخل ضمن كمية فاتورة الشراء الأصلية" not in GUIDE
      and "الكمية الكلية شاملة البونص" not in GUIDE)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase120_bonus_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase120 node battery passes", result.returncode == 0)
print(f"phase120: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
