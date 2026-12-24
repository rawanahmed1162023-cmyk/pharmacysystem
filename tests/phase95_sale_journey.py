#!/usr/bin/env python3
"""المرحلة 95 (2.19.27): دفعة رحلة البيع على الكاونتر."""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
LOCK = (ROOT / "package-lock.json").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


VERSION = PACKAGE["version"]
check("version consistent surfaces, batch in 2.19.27",
      LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT
      and "## إصلاحات 2.19.27" in REPORT)
check("qty commit before complete and shortcut",
      "commitFocusedCartQuantity" in HTML
      and HTML.count("commitFocusedCartQuantity()") >= 3
      and "cart-qty-input" in HTML)
check("manual empty cart clears invoice fields",
      "clearSaleInvoiceFields" in HTML
      and HTML.count("clearSaleInvoiceFields()") >= 2)
check("no invented payment method",
      "splitRemainderField = 'salePaidCard'" not in HTML
      and "paymentMethodIntentField" in HTML
      and "explicitSplitFields" in HTML)
check("received less than cash due refuses",
      "أقل من الكاش المستحق" in HTML
      and "البيع ما اتمش" in HTML)
check("excess default cash server",
      "const defaultExcessRefundMethod = 'cash';" in JS
      and "defaultExcessRefundMethod: 'cash'" in JS)
check("receipt cash with deferred and no unregistered",
      "saleDeferredForPaid > 0 && salePaidCash > 0" in HTML
      and "'غير مسجل'" not in HTML.split("function fillPrintHeader")[1][:1200])
check("discount over total refused on screen",
      "amountDiscountTooBig" in HTML
      and "الخصم أكبر من إجمالي الفاتورة" in HTML)
check("logout clears received draft (Karim gate)",
      "clearValue('saleReceived', '')" in HTML)
check("guide cashier not seller for returns",
      "الكاشير يرجّع بأي مبلغ" in GUIDE
      and "وسيلة رد الفائض الافتراضية كاش" in GUIDE
      and "لا يخترع وسيلة دفع" in GUIDE)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase95_sale_journey_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase95 node battery passes", result.returncode == 0)
print(f"phase95: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
