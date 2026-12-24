#!/usr/bin/env python3
"""المرحلة 125: مجموعة ب — خانات أرقام/أسماء/طباعة/أسعار.
ثابت واجهة وأدلة + بطارية عقدة وظيفية."""
import os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
README = (ROOT / "README.md").read_text(encoding="utf-8")
DBJS = (ROOT / "database.js").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# خانات الأرقام 1-6
check("raw input value no thousands in number field",
      "function rawInputValue" in HTML
      and "rawInputValue(Number(supplier.balance_due))" in HTML
      and "rawInputValue(net)" in HTML)
check("treasury raw balance",
      "treasuryBalanceRaw" in HTML)
check("strict paste parser",
      "function parsePastedNumberText" in HTML)
check("typed comma thousands",
      "typedCommaPending" in HTML and "thousandsChain" in HTML)
check("badInput guard",
      "function rejectBadNumberInput" in HTML
      and "validity.badInput" in HTML)
check("purchase draft survives search",
      "prefillPurchaseMedicineId" in HTML
      and "purchasePriceDraft" in HTML)
check("held numeral 7-9 not built",
      "selectAllOnFocus" not in HTML
      and "wheel" not in HTML.lower().split("parsepasted")[0][-2000:])

# أسماء/هواتف/بحث
check("customer suffix search guard",
      "customerMatchesSearch" in HTML)
check("namesake confirm server+ui",
      "DUPLICATE_CUSTOMER_CONFIRM" in JS
      and "confirmDuplicateCustomer" in HTML)
check("customer display id",
      "customerDisplayName" in HTML
      and "name_is_duplicate" in JS)
check("supplier normalized duplicate",
      "duplicateSupplierWarning" in JS)
check("supplier details hidden",
      "details_hidden" in JS)
check("invoice search normalized",
      "بحث فواتير مطبّع" in JS)

# طباعة 1-3
check("first print server all docs",
      "documentPrintedBefore" in JS
      and "'sale_print'" in JS
      and "'sale_return_print'" in JS
      and "'customer_payment_print'" in JS
      and "lastCompletedSalePrinted" not in HTML
      and "lastCompletedReturnPrinted" not in HTML)
check("deferred at sale time wording",
      "الآجل وقت البيع" in HTML
      and "المتبقي آجل على العميل" not in HTML)
check("statement منها surplus",
      "منها فائض رُدّ للعميل" in HTML)
check("received columns nullable",
      "received_cash" in DBJS
      and "ADD COLUMN received_cash REAL" in DBJS)
check("received rows invoice+payment",
      "printInvoiceReceivedRow" in HTML
      and "printPaymentReceivedRow" in HTML
      and 'id="customerPaymentReceived"' in HTML)
check("purchase print 7 columns",
      "#purchasePrint table th:nth-child(7)" in HTML)
check("80mm label + busy button",
      "طابعة الإيصالات الحرارية 80مم" in HTML
      and "setPrintButtonsBusy" in HTML
      and "جارٍ الطباعة" in HTML)
check("guide printing offline queue",
      "طابور ويندوز" in GUIDE and "80مم" in GUIDE)
check("seller training print step",
      "وضع التدريب قبل أول بيع حقيقي" in SELLER)

# أسعار
check("price permission split",
      "'medicines:price'" in JS
      and "'medicines:price'" in HTML
      and "تغيير سعر البيع" in JS)
check("finger guard + stale",
      "PRICE_CONFIRM_REQUIRED" in JS
      and "PRICE_STALE" in JS
      and "assertPriceJumpConfirmed" in JS)
check("import diff no apply",
      "priceDifferences" in JS
      and "لا يحدّث أسعار الموجود" in HTML
      and "priceDifferenceLines" in HTML)
check("badge carry + pending alert",
      "شارة تغير السعر لا تضيع" in HTML
      and "الصنف المعلّق" in HTML)
check("guide price rule",
      "قاعدة سعر البيع" in GUIDE
      and "الاستيراد لا يحدّث أسعار الموجود" in GUIDE)
check("readme shelf price",
      "سعر بيع الرف واحد على الدواء" in README)
check("held pricing decisions not built",
      "إعادة تسعير جماعية" not in JS
      and "bulkReprice" not in JS)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase125_group_b_node.js")],
    env=env, capture_output=True, text=True)
print(result.stdout, end="")
if result.stderr:
    print(result.stderr, end="", file=sys.stderr)
print(f"phase125 static checks={checks} failures={failures}")
sys.exit(1 if failures or result.returncode else 0)
