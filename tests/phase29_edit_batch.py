#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 29 (الإصدار 2.7.0): دفعة تعديلات المالك
2026-12-10 — فحوص ساكنة على الواجهة والمخطط (تصفير حقول
الاستلام، رسالة المتاح فقط، خانات المحفظة وإنستا باي
وقاعدة الباقي، فلاتر السجل، سطور ملخص الوردية، تأكيد
الخروج، دفتر الملاحظات) + بطارية Node بالـ Handlers
الحقيقية (phase29_edit_batch_node.js) تغطي البنود
السبعة حسابيًا وسلوكيًا.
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
PRELOAD_JS = (REPO / "preload.js").read_text(encoding="utf-8")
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

print("== Item 1: purchase receiving clears everything ==")
add_start = INDEX_HTML.index("function addPurchaseItem")
add_end = INDEX_HTML.index("function renderPurchaseCart", add_start)
add_fn = INDEX_HTML[add_start:add_end]
for field in ("batchNumber", "purchaseQuantity", "purchasePrice",
              "purchaseSellingPrice", "purchaseExpiry"):
    check(f"addPurchaseItem clears {field}",
          f"document.getElementById('{field}').value = '';" in add_fn)
check("price prefill re-runs from the item's own data",
      "prefillPurchasePrices();" in add_fn)
check("focus returns to batch field",
      "document.getElementById('batchNumber').focus();" in add_fn)
check("clearing happens before prefill (nothing carries over)",
      add_fn.index("purchaseExpiry').value = ''")
      < add_fn.index("prefillPurchasePrices();"))

print("== Item 2: wallet + InstaPay schema and sale screen ==")
check("paid_wallet column PRAGMA-guarded",
      "column.name === 'paid_wallet'" in DATABASE_JS
      and "ADD COLUMN paid_wallet REAL NOT NULL DEFAULT 0"
      in DATABASE_JS)
check("paid_instapay column PRAGMA-guarded",
      "column.name === 'paid_instapay'" in DATABASE_JS
      and "ADD COLUMN paid_instapay REAL NOT NULL DEFAULT 0"
      in DATABASE_JS)
check("wallet_refund column stored for return history",
      "ADD COLUMN wallet_refund REAL NOT NULL DEFAULT 0"
      in DATABASE_JS)
check("instapay_refund column stored for return history",
      "ADD COLUMN instapay_refund REAL NOT NULL DEFAULT 0"
      in DATABASE_JS)
check("wallet input on sale screen",
      'id="salePaidWallet"' in INDEX_HTML
      and "المدفوع محفظة إلكترونية" in INDEX_HTML)
check("instapay input on sale screen",
      'id="salePaidInstapay"' in INDEX_HTML
      and "المدفوع إنستا باي" in INDEX_HTML)
check("auto-balance remainder rule documented in code",
      "قاعدة الإكمال التلقائي للباقي" in INDEX_HTML
      and "splitRemainderField" in INDEX_HTML)
check("no invented remainder by default (2.19.27)",
      "let splitRemainderField = null;" in INDEX_HTML
      and "splitRemainderField = 'salePaidCard'" not in INDEX_HTML)
check("wallet/instapay never the remainder field",
      "splitRemainderField = 'salePaidWallet'" not in INDEX_HTML
      and "splitRemainderField = 'salePaidInstapay'" not in INDEX_HTML)
check("completeSale sends wallet and instapay",
      "payload.paidWallet" in INDEX_HTML
      and "payload.paidInstapay" in INDEX_HTML)
check("history date filters exist",
      'id="salesHistoryFrom"' in INDEX_HTML
      and 'id="salesHistoryTo"' in INDEX_HTML)
check("history payment-method filter exists with all methods",
      'id="salesHistoryMethod"' in INDEX_HTML
      and 'value="wallet"' in INDEX_HTML
      and 'value="instapay"' in INDEX_HTML
      and 'value="deferred"' in INDEX_HTML)
check("history deferred part reads deferred_amount",
      "Number(sale.deferred_amount) > 0" in INDEX_HTML
      and "sale.paid_deferred" not in INDEX_HTML)

entries_start = INDEX_HTML.index("function shiftSummaryEntries")
entries_end = INDEX_HTML.index("function fillShiftRows", entries_start)
entries_fn = INDEX_HTML[entries_start:entries_end]
# v2.7.1 adaptation: settlement lines join sale + debt
# repayment; labels say «(بيع وتحصيل آجل ومرتجع)» instead of «منها».
check("wallet line in shift summary entries",
      "صافي المحفظة الإلكترونية (بيع وتحصيل آجل ومرتجع ومدفوعات موردين) — يُراجَع مع تسويتها"
      in entries_fn
      and "summary.wallet_total" in entries_fn
      and "summary.wallet_count" in entries_fn)
check("instapay line in shift summary entries",
      "صافي إنستا باي (بيع وتحصيل آجل ومرتجع ومدفوعات موردين) — يُراجَع مع تسويته" in entries_fn
      and "summary.instapay_total" in entries_fn
      and "summary.instapay_count" in entries_fn)
check("wallet line sits after card line before returns",
      entries_fn.index("صافي الفيزا/الكارت")
      < entries_fn.index("صافي المحفظة الإلكترونية")
      < entries_fn.index("صافي إنستا باي")
      < entries_fn.index("عدد مرتجعات البيع"))
check("invoice print carries wallet/instapay parts",
      'id="printInvoicePaidWallet"' in INDEX_HTML
      and 'id="printInvoicePaidInstapay"' in INDEX_HTML)
check("return print carries wallet/instapay rows",
      'id="printReturnWalletRow"' in INDEX_HTML
      and 'id="printReturnInstapayRow"' in INDEX_HTML)
check("profit report carries wallet/instapay totals",
      'id="reportWallet"' in INDEX_HTML
      and 'id="reportInstapay"' in INDEX_HTML
      and "total_wallet" in INDEX_JS
      and "total_instapay" in INDEX_JS)

print("== Item 3: shortage message is available-only ==")
check("no requested/shortfall shortage text in renderer",
      "الكمية المطلوبة أكبر من المتاح" not in INDEX_HTML)
check("no requested shortage text in main process",
      "والمطلوب" not in INDEX_JS)
check("renderer shortage message names medicine + available",
      INDEX_HTML.count("المتاح من «' + medicine.name") == 4,
      INDEX_HTML.count("المتاح من «' + medicine.name"))
check("server shortage message names medicine + available",
      INDEX_JS.count("المتاح من «' + medicine.name") == 4,
      INDEX_JS.count("المتاح من «' + medicine.name"))

print("== Item 4: past-period closing UI ==")
close_start = INDEX_HTML.index("async function closeShiftCounted")
close_end = INDEX_HTML.index("async function loadShiftClosings",
                             close_start)
close_fn = INDEX_HTML[close_start:close_end]
check("closing sends period end",
      "to: toValue" in close_fn)
check("closing sends selected user for owner",
      "payload.userId" in close_fn)
check("late closing warns drawer must be untouched",
      "الدرج ما اتلمسش" in close_fn)
check("server refuses overlapping closing",
      "متداخلة مع تقفيل مسجل" in INDEX_JS)

print("== Item 5: exit confirmation ==")
check("exit modal exists with exact choices",
      'id="exitConfirmOverlay"' in INDEX_HTML
      and "متأكد إنك هتغادر؟" in INDEX_HTML
      and "الرجوع للسلة" in INDEX_HTML
      and "إكمال الإغلاق" in INDEX_HTML)
check("logout and lock go through confirmExit",
      INDEX_HTML.count("await confirmExit()") == 2)
check("idle timeout does not confirm (lock, not exit)",
      "onIdleTimeout" in INDEX_HTML
      and "confirmExit" not in INDEX_HTML[
          INDEX_HTML.index("async function onIdleTimeout"):
          INDEX_HTML.index("async function onIdleTimeout") + 700])
check("cart state reported from renderSaleItems",
      "reportCartStateToMain();" in INDEX_HTML
      and "purchase: purchaseCart.length" in INDEX_HTML)
check("preload exposes cart state reporting",
      "reportCartState" in PRELOAD_JS
      and "app:cartState" in PRELOAD_JS)
check("main process intercepts window close",
      "handleWindowCloseRequest" in INDEX_JS
      and "win.on('close'" in INDEX_JS)
check("cart count resets on page load",
      "did-finish-load" in INDEX_JS)
check("internal restore quit bypasses confirmation",
      INDEX_JS.count("internalQuit = true;") == 2)
check("shutdown backup still in before-quit",
      "runAutoBackup('shutdown')" in INDEX_JS)

print("== Item 6: per-debt aging UI ==")
check("totals line sums server aging buckets",
      "customer.aging_current" in INDEX_HTML
      and "customer.aging_over30" in INDEX_HTML
      and "customer.aging_over60" in INDEX_HTML)
check("customer row shows oldest OPEN debt",
      "customer.oldest_open_debt_at" in INDEX_HTML)
check("statement lists open debts individually",
      'id="statementOpenDebts"' in INDEX_HTML
      and "statement.open_debts" in INDEX_HTML)
check("FIFO allocation helper in main process",
      "function allocateCustomerOpenDebts" in INDEX_JS)

print("== Item 7: shift notes notebook ==")
check("shift_notes table created additively",
      "CREATE TABLE IF NOT EXISTS shift_notes" in DATABASE_JS)
check("notes home card with open count badge",
      "دفتر الملاحظات" in INDEX_HTML
      and 'id="homeNotesBadge"' in INDEX_HTML)
check("notes section with add box and list",
      'id="notes"' in INDEX_HTML
      and 'id="shiftNoteText"' in INDEX_HTML
      and 'id="shiftNotesList"' in INDEX_HTML)
check("notes section registered for navigation",
      "'notes'," in INDEX_HTML)
check("preload exposes notes API",
      "getShiftNotes" in PRELOAD_JS
      and "addShiftNote" in PRELOAD_JS
      and "setShiftNoteDone" in PRELOAD_JS
      and "deleteShiftNote" in PRELOAD_JS)
check("note deletion audit-logged in main process",
      "shift_note_delete" in INDEX_JS)
check("notes join export and backup core lists",
      INDEX_JS.count("'shift_notes'") >= 3)
check("notes not restore-required (old backups restore)",
      "table !== 'shift_notes'" in INDEX_JS)

print("== Node battery (real handlers) ==")
proc = subprocess.run(
    ["node", str(REPO / "tests" / "phase29_edit_batch_node.js")],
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
