#!/usr/bin/env python3
"""المرحلة 102: دفعتا الآجل والتسعير (جولتا 2026-12-23)."""
import os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT/"index.js").read_text(encoding="utf-8")
HTML = (ROOT/"index.html").read_text(encoding="utf-8")
GUIDE = (ROOT/"USER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1; print(f"FAIL: {name} :: {detail}")

# هوية الدفعة وسباق التحميل ومسح الخانات
check("displayed statement identity bound",
      "displayedStatementCustomerId" in HTML
      and "customerId: paymentCustomerId" in HTML
      and "loadSeq !== statementLoadSeq" in HTML)
check("payment form disabled while loading",
      "refreshCustomerPaymentAvailability" in HTML
      and "جارٍ تحميل كشف العميل" in HTML)
check("payment form cleared on switch and logout",
      HTML.count("clearCustomerPaymentForm()") >= 4)
check("collection success line + receipt",
      "المتبقي عليه" in HTML
      and 'id="customerPaymentPrint"' in HTML
      and 'id="printCustomerPaymentBtn"' in HTML
      and "customer_payment_reprint" in JS
      and "customer_payment_reprint" in HTML)
check("deferred label renamed everywhere",
      "المدفوع آجل" not in HTML and "المدفوع آجل" not in JS
      and "المدفوع آجل" not in GUIDE
      and "آجل على العميل" in HTML and "آجل على العميل" in GUIDE)
check("profit method labels net after period refunds",
      HTML.count("بعد استردادات مرتجعات الفترة") >= 6
      and "من مبيعات الفترة فقط" not in HTML)
check("shift lines screen/print single source",
      "آجل جديد في الفترة" in HTML
      and "تخفيض دين بالمرتجع في الفترة" in HTML
      and "deferred_new_total" in JS
      and "return_deferred_credit_total" in JS)
check("customer search phone normalization ui",
      "normalizePhoneForSearch" in HTML
      and 'id="saleCustomerSearch"' in HTML
      and "customerMatchesSearch" in HTML)
check("delete payment button server rule",
      "hasPerm('customers:view') && currentUserInfo" in HTML
      and "text.replace(' ', 'T') + 'Z'" in HTML)
check("cart price change marked old to new",
      "priceChangedFrom" in HTML and "السعر اتغير: " in HTML)
check("guide facts corrected",
      "يكمل البرنامج الباقي في خانة الكاش وحدها" in GUIDE
      and "السبب إلزامي دائمًا" in GUIDE
      and "حتى لو كان الدين القائم من فاتورة تانية" in GUIDE
      and "إيصالًا حراريًا" in GUIDE)
check("no hanika built",
      "رصيد سابق" not in HTML.split("customerPaymentPrint")[1][:2000]
      and "mergeCustomers" not in JS
      and "credit_limit" not in JS)

env = dict(os.environ); env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home()/"workspace"/"tools"/"bs3"/"node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH","")
result = subprocess.run(
    ["node", str(ROOT/"tests"/"phase102_credit_pricing_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0: print(result.stderr.strip())
check("phase102 node battery passes", result.returncode == 0)
print(f"phase102: {checks-failures}/{checks}")
sys.exit(1 if failures else 0)
