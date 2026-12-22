#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 30 (الإصدار 2.7.1): دفعة تعديلات المالك الثانية
2026-12-10 — فحوص ساكنة على الواجهة والمخطط (تدقيق سعر
الشراء، وسيلة دفع سداد الآجل في الشاشة والكشف وملخص
الوردية) + بطارية Node بالـ Handlers الحقيقية
(phase30_edit_batch_b_node.js) تغطي البندين حسابيًا.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")
PACKAGE_JSON = json.loads(
    (REPO / "package.json").read_text(encoding="utf-8"))
PACKAGE_LOCK = json.loads(
    (REPO / "package-lock.json").read_text(encoding="utf-8"))

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL:", name, detail)


VERSION = PACKAGE_JSON["version"]
print("== Version consistency (derived from package.json) ==")
check("package.json version is semver", bool(re.fullmatch(r"\d+\.\d+\.\d+", VERSION)), VERSION)
check("package-lock version matches package.json", PACKAGE_LOCK["version"] == VERSION, PACKAGE_LOCK["version"])
check("package-lock root version matches package.json",
      PACKAGE_LOCK["packages"][""]["version"] == VERSION,
      PACKAGE_LOCK["packages"][""]["version"])
check("UI version badge matches package.json", f"— الإصدار {VERSION}" in INDEX_HTML, VERSION)

print("== Item 1: purchase-price audit ==")
check("purchase-price audit action logged in purchase handler",
      "'medicine_purchase_price_change'" in INDEX_JS
      and "تغيّر سعر شراء" in INDEX_JS)
check("last price snapshot taken before invoice insert",
      INDEX_JS.index("lastPurchasePriceByMedicine")
      < INDEX_JS.index("INSERT INTO purchases"))
check("last price = latest purchase_items row (prefill definition)",
      "FROM purchase_items" in INDEX_JS
      and "ORDER BY id DESC" in INDEX_JS)
check("comparison in exact cents",
      "Math.round(lastPurchasePrice * 100)" in INDEX_JS
      and "Math.round(item.purchasePrice * 100)" in INDEX_JS)
check("selling-price audit untouched alongside",
      "'medicine_price_change'" in INDEX_JS
      and "تغيّر سعر بيع" in INDEX_JS)
check("audit label in Arabic in operations log",
      "medicine_purchase_price_change: 'تغيير سعر شراء دواء'"
      in INDEX_HTML)

print("== Item 2: repayment payment method schema ==")
check("payment_method column PRAGMA-guarded",
      "column.name === 'payment_method'" in DATABASE_JS
      and "ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'cash'"
      in DATABASE_JS)

record_start = INDEX_JS.index(
    "ipcMain.handle('customers:recordPayment'")
record_end = INDEX_JS.index(
    "ipcMain.handle('customers:deletePayment'", record_start)
record_fn = INDEX_JS[record_start:record_end]
check("recordPayment validates the method",
      "CUSTOMER_PAYMENT_METHOD_LABELS[paymentMethod]" in record_fn
      and "وسيلة دفع الدفعة غير صحيحة" in record_fn)
check("recordPayment defaults absent method to cash",
      "? 'cash'" in record_fn)
check("recordPayment stores the method",
      "(customer_id, amount, notes, payment_method)" in record_fn)
check("drawer inflow only for cash repayments",
      "if (paymentMethod === 'cash')" in record_fn
      and record_fn.index("if (paymentMethod === 'cash')")
      < record_fn.index("recordCashbox('in', 'customer_payment'"))
check("repayment audit names the method",
      "بوسيلة دفع: " in record_fn)

delete_start = record_end
delete_end = INDEX_JS.index(
    "ipcMain.handle('requests:list'", delete_start)
delete_fn = INDEX_JS[delete_start:delete_end]
check("deletePayment reads stored method",
      "p.payment_method" in delete_fn)
check("drawer reversal only for cash repayments",
      "if (paymentMethod === 'cash')" in delete_fn
      and delete_fn.index("if (paymentMethod === 'cash')")
      < delete_fn.index("recordCashbox("))

print("== Item 2: repayment UI ==")
check("method picker on repayment form, cash default",
      'id="customerPaymentMethod"' in INDEX_HTML
      and '<option value="cash" selected>كاش</option>' in INDEX_HTML
      and '<option value="wallet">محفظة إلكترونية</option>'
      in INDEX_HTML
      and '<option value="instapay">إنستا باي</option>' in INDEX_HTML
      and '<option value="card">فيزا/كارت</option>' in INDEX_HTML)
check("form sends the chosen method",
      "paymentMethod:" in INDEX_HTML
      and "getElementById('customerPaymentMethod').value"
      in INDEX_HTML)
check("method resets to cash after each repayment",
      "getElementById('customerPaymentMethod').value = 'cash'"
      in INDEX_HTML)
check("statement shows repayment method",
      "وسيلة الدفع: " in INDEX_HTML
      and "CUSTOMER_PAYMENT_METHOD_LABELS" in INDEX_HTML)
check("delete confirm is method-aware",
      "هي غير نقدية فلا تمس الخزينة" in INDEX_HTML)
check("no optional label on the new picker",
      "وسيلة الدفع (اختياري)" not in INDEX_HTML)

print("== Item 2: shift summary settlement lines ==")
entries_start = INDEX_HTML.index("function shiftSummaryEntries")
entries_end = INDEX_HTML.index("function fillShiftRows", entries_start)
entries_fn = INDEX_HTML[entries_start:entries_end]
for label in (
    "صافي الفيزا/الكارت (بيع وتحصيل آجل ومرتجع ومدفوعات موردين)",
    "صافي المحفظة الإلكترونية (بيع وتحصيل آجل ومرتجع ومدفوعات موردين)",
    "صافي إنستا باي (بيع وتحصيل آجل ومرتجع ومدفوعات موردين)",
):
    check(f"settlement line: {label}", label in entries_fn)
check("collections line shows method split",
      "customer_payments_cash_total" in entries_fn
      and "customer_payments_wallet_total" in entries_fn
      and "customer_payments_instapay_total" in entries_fn)
check("server joins repayments into settlement totals",
      "payments_wallet_total" in INDEX_JS
      and "payments_instapay_total" in INDEX_JS
      and "payments_card_total" in INDEX_JS)
check("excel export includes customer_payments (method rides along)",
      "'customer_payments'" in INDEX_JS
      and "PRAGMA table_info(' + name + ')" in INDEX_JS)

print("== Node battery (real handlers) ==")
proc = subprocess.run(
    ["node", str(REPO / "tests" / "phase30_edit_batch_b_node.js")],
    capture_output=True, text=True,
    env={"PATH": "/usr/local/bin:/usr/bin:/bin",
         "NODE_PATH": "/tmp/bs3/node_modules"},
)
output = proc.stdout + proc.stderr
match = re.search(r"RESULT checks=(\d+) failures=(\d+)", output)
if not match:
    check("node battery produced a result line", False, output[-500:])
else:
    node_checks, node_failures = int(match.group(1)), int(match.group(2))
    checks += node_checks
    failures += node_failures
    for line in output.splitlines():
        if line.startswith("FAIL:") or line.startswith("DRIVER ERROR"):
            print(line)

print(f"RESULT checks={checks} failures={failures}")
sys.exit(1 if failures else 0)
