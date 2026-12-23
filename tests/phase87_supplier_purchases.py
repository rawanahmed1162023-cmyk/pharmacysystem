#!/usr/bin/env python3
"""المرحلة 87 (2.19.18، وامتداد 2.19.19): الموردون
والمشتريات — مانع تحويل رد مرتجع الشراء غير النقدي نقدًا
وهميًا عند إعادة التشغيل وإصلاح الصفوف الفاسدة، والراكب:
القابل للإرجاع وسعر بيع الوحدة في سلة الشراء وتسمية
المورد ومسح كشفه. امتداد بوابة كريم: القابل للإرجاع
يخصم كل علبة مفتوحة للفرط أيًا كان متبقي دفعتها،
بما فيها كاملة أعادها مرتجع بيع (3/3)."""
import json, os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
DB = (ROOT/"database.js").read_text(encoding="utf-8")
JS = (ROOT/"index.js").read_text(encoding="utf-8")
HTML = (ROOT/"index.html").read_text(encoding="utf-8")
REPORT = (ROOT/"SYSTEM_REPORT.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT/"package.json").read_text(encoding="utf-8"))
LOCK = (ROOT/"package-lock.json").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1; print(f"FAIL: {name} :: {detail}")
VERSION = PACKAGE["version"]
check("current version consistent across surfaces",
      LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT
      and "## إصلاحات 2.19.19" in REPORT
      and "## إصلاحات 2.19.18" in REPORT)
check("startup heal checks non-cash columns",
      "ROUND(card_refund * 100) + " in DB
      and "ROUND(wallet_refund * 100) + " in DB
      and "ROUND(instapay_refund * 100) = 0" in DB)
check("startup repair zeroes phantom cash only",
      "UPDATE purchase_returns SET cash_refund = 0 " in DB)
check("returnable deducts net sold server-side",
      "net_sold_quantity" in JS
      and "sale_return_item_batches" in JS)
check("returnable shared definition deducts opened boxes",
      JS.count("purchaseReturnableQuantity({") == 2
      and JS.count("purchaseOpenedSql") == 3
      and "strips_remaining < strips_total" not in JS
      and "source_batch_id = ${batchExpr}" in JS
      and "opened_quantity" in JS
      and "opened_incomplete" not in JS
      and "item.opened_quantity," in HTML
      and "علب مفتوحة للفرط" in HTML)
check("cart and confirm show unit selling price",
      "سعر بيع الوحدة: " in HTML
      and "purchaseItemLines" in HTML)
check("supplier confirm names supplier and statement clears",
      "تسجيل دفعة سداد للمورد «" in HTML
      and HTML.count("clearSupplierStatement()") >= 3)
env = dict(os.environ); env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home()/"workspace"/"tools"/"bs3"/"node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH","")
result = subprocess.run(
    ["node", str(ROOT/"tests"/"phase87_supplier_purchases_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0: print(result.stderr.strip())
check("phase87 node battery passes", result.returncode == 0)
print(f"phase87: {checks-failures}/{checks}")
sys.exit(1 if failures else 0)
