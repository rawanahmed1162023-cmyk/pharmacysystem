#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 7 — Five-pass review fixes battery
=========================================

Standalone test (Python stdlib only) covering the fix batch that
came out of the five-pass logic review:

  * sales:complete merges duplicate lines of the same medicine
    before the availability check (so the "insufficient quantity"
    message is always truthful) and refuses archived medicines;
    purchases:complete refuses archived medicines too.
  * customers:deletePayment (new; owner-only at birth,
    relaxed in v2.6.0 per و-ك8 to login + an in-handler
    ownership rule): deleting a customer payment reverses
    its cashbox movement ('out', source 'customer_payment',
    same amount) in one transaction, so the customer
    balance and the drawer both return to their
    pre-payment state.
  * Deferred return credits use CUMULATIVE rounding per invoice
    in sales:return, customers:getAll and customers:getStatement:
    credit = ROUND(cumulative refunded x deferred/total), so
    returning an invoice in full credits its deferred amount
    exactly (scenario: total 300, deferred 100, three returns of
    100 -> parts 33.33 / 33.34 / 33.33 = 100.00 exactly; the old
    per-return rounding summed to 99.99).
  * Money is rounded to 2dp at input in expenses:add/update,
    treasury:addManual and purchases:complete (unit prices and
    invoice total), as the sales path already did.
  * reports:getProfit supports the 'year' period.
  * Login lockout state persists in the settings table
    (login_lock:<username> JSON), survives restarts, failed and
    locked attempts are audited, and unknown usernames pay a
    dummy scrypt so timing does not reveal account existence.
  * validateUserFields caps input lengths (50 / 100 / 200).
  * purchases:complete stores the supplier invoice number.
  * medicines:add/delete write audit entries; a duplicate
    barcode gets a friendly Arabic message instead of raw SQLite.
  * Restore hardening: inspection now also requires every
    current system table, critical columns, an empty
    foreign_key_check and at least one ACTIVE owner; schema
    versions above SUPPORTED_USER_VERSION = 2 are refused both
    at restore and at database.js startup; the restore installs
    a verified backup-API snapshot of the source (capturing its
    -wal), re-checks the permission right before replacing,
    appends to a permanent restore-log.txt and prunes
    pre-restore safety backups to the last 3; auto backups are
    built under a temp name, verified, then atomically renamed,
    and an incomplete file under today's name no longer blocks
    the daily retry.
  * UI: a shared `submitting` guard (plus F9 repeat suppression)
    against double submission, full session cleanup on logout,
    the return printout is built from the server response
    (actual per-line refunds, cash vs deferred split), shift
    print reloads fresh data, sale quantity resets to 1,
    the sale cart is repriced on openSales, the min-stock
    setting sync never blanks the field, movement/shift lists
    refill on every open, a live payment-split warning, and
    barcode bars cannot shrink and gained a quiet zone.

What is EXTRACTED VERBATIM from the production sources: the
schema builder of phase 6E (every DDL block + PRAGMA-guarded
ALTERs of database.js), the sale/purchase/customer SQL used by
the simulations, BACKUP_CORE_TABLES / BACKUP_REQUIRED_COLUMNS
parsed out of index.js for the restore-inspection twin.

What is SIMULATED (documented, order-faithful): the handlers'
JS control flow mirrored in Python over the extracted SQL;
Electron IPC, dialogs and the real DOM are not executed — the
UI fixes are covered by static checks, and the live Windows
run remains part of the final acceptance phase.

Run:  python3 tests/phase7_review_fixes.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import json
import math
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")
PRELOAD_JS = (REPO / "preload.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")

PASSED = 0
FAILED = 0
FAILURES = []


def check(name, condition, detail=""):
    global PASSED, FAILED
    if condition:
        PASSED += 1
        print(f"  PASS  {name}")
    else:
        FAILED += 1
        FAILURES.append(name)
        print(f"  FAIL  {name}  {detail}")


def approx(a, b, tol=0.001):
    return a is not None and b is not None and abs(float(a) - float(b)) < tol


def js_round2(x):
    """Mirror of Math.round(x * 100) / 100 for x >= 0 (half-up)."""
    return math.floor(x * 100 + 0.5) / 100


class HandlerError(Exception):
    pass


# ---------------------------------------------------------------------------
# 1. Schema building from database.js (same approach as phase 6E)
# ---------------------------------------------------------------------------

def build_schema(conn, database_js):
    for block in re.findall(r"db\.exec\(`(.*?)`\s*\)", database_js, re.S):
        if block.strip().upper().startswith("ALTER TABLE"):
            continue
        conn.executescript(block)

    seen = set()
    for stmt, table, column in re.findall(
        r"(ALTER TABLE\s+(\w+)\s+ADD COLUMN\s+(\w+)(?:[^'\"`]|(?<=DEFAULT )'[^']*')+)",  # v2.7.1: quoted DEFAULT (payment_method)
        database_js,
    ):
        if (table, column) in seen:
            continue
        seen.add((table, column))
        existing = [
            row[1] for row in conn.execute(f"PRAGMA table_info({table})")
        ]
        if column not in existing:
            conn.execute(" ".join(stmt.split()).rstrip(")"))

    m = re.search(r"const createdByTables = \[(.*?)\];", database_js, re.S)
    assert m, "createdByTables list not found in database.js"
    for table in re.findall(r"'(\w+)'", m.group(1)):
        existing = [
            row[1] for row in conn.execute(f"PRAGMA table_info({table})")
        ]
        if "created_by" not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN created_by INTEGER")

    if "user_version" in database_js:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version < 2:
            conn.execute("PRAGMA user_version = 2")


def fresh_db(database_js=DATABASE_JS, path=None):
    conn = sqlite3.connect(path or ":memory:")
    conn.isolation_level = None
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    build_schema(conn, database_js)
    return conn


# ---------------------------------------------------------------------------
# 2. Extraction helpers (handler blocks + SQL), as in earlier batteries
# ---------------------------------------------------------------------------

def handler_blocks(src):
    starts = [m.start() for m in re.finditer(r"ipcMain\.handle\('", src)]
    blocks = {}
    for i, start in enumerate(starts):
        end = starts[i + 1] if i + 1 < len(starts) else len(src)
        block = src[start:end]
        channel = block.split("'")[1]
        blocks[channel] = block
    return blocks


BLOCKS = handler_blocks(INDEX_JS)
BLOCKS["sales:return"] += INDEX_JS[INDEX_JS.index("function handleSaleReturn"):INDEX_JS.index("ipcMain.handle('sales:getAll'")]


def _sql_candidates(block):
    out = []
    for m in re.findall(r"`([^`]*)`", block, re.S):
        out.append(" ".join(m.split()))
    for m in re.findall(r"'((?:[^'\\]|\\.)*)'", block):
        out.append(" ".join(m.split()))
    return out


def _find_sql(block, *needles):
    for cand in _sql_candidates(block):
        if all(n in cand for n in needles):
            return cand
    raise AssertionError(f"SQL not found: {needles}")


SALE_BLOCK = BLOCKS["sales:complete"]
PURCHASE_BLOCK = BLOCKS["purchases:complete"]
DELETE_PAYMENT_BLOCK = BLOCKS["customers:deletePayment"]
LOGIN_BLOCK = BLOCKS["auth:login"]
PROFIT_BLOCK = BLOCKS["reports:getProfit"]
MED_ADD_BLOCK = BLOCKS["medicines:add"]
MED_DELETE_BLOCK = BLOCKS["medicines:delete"]

SQL = {
    "get_medicine": _find_sql(SALE_BLOCK, "SELECT * FROM medicines"),
    "get_batches": _find_sql(
        SALE_BLOCK, "FROM batches", "ORDER BY date(expiry_date)"
    ),
    "purchase_medicine": _find_sql(
        PURCHASE_BLOCK, "SELECT id, name, is_archived FROM medicines"
    ),
    "purchase_insert": _find_sql(
        PURCHASE_BLOCK,
        "INSERT INTO purchases (", "paid_now", "payment_method",
    ),
    "purchases_get_all": _find_sql(
        BLOCKS["purchases:getAll"], "invoice_number", "FROM purchases p"
    ),
    "payment_for_delete": _find_sql(
        DELETE_PAYMENT_BLOCK, "FROM customer_payments p", "customer_name"
    ),
    "payment_delete": _find_sql(
        DELETE_PAYMENT_BLOCK, "DELETE FROM customer_payments"
    ),
    "customers_get_all": _find_sql(
        BLOCKS["customers:getAll"], "AS balance", "FROM customers c"
    ),
    "statement_returns": _find_sql(
        BLOCKS["customers:getStatement"], "sale_deferred", "FROM sale_returns"
    ),
    "cashbox_insert": _find_sql(INDEX_JS, "INSERT INTO cashbox_transactions"),
    "audit_insert": _find_sql(INDEX_JS, "INSERT INTO audit_log"),
    "expense_insert": _find_sql(
        BLOCKS["expenses:add"], "INSERT INTO expenses"
    ),
    "settings_upsert": _find_sql(
        INDEX_JS, "INSERT INTO settings (key, value)"
    ),
    "settings_get": "SELECT value FROM settings WHERE key = ?",
    "settings_delete": "DELETE FROM settings WHERE key = ?",
}


def record_cashbox(conn, direction, source, reference_id, amount, notes=None):
    conn.execute(
        SQL["cashbox_insert"], (direction, source, reference_id, amount, notes)
    )


def log_audit(conn, action, entity, entity_id, details,
              user_id=None, username=None):
    conn.execute(
        SQL["audit_insert"],
        (user_id, username, action, entity, entity_id, details),
    )


# ---------------------------------------------------------------------------
# 3. Static checks: main process fixes
# ---------------------------------------------------------------------------

print("== Static checks: sales / purchases ==")

check(
    "sales:complete merges duplicate medicine lines before checking",
    "mergedById" in SALE_BLOCK and "mergedItems" in SALE_BLOCK,
)
check(
    "sales:complete refuses archived medicines with a clear message",
    "medicine.is_archived" in SALE_BLOCK
    and "مؤرشف ولا يمكن بيعه" in SALE_BLOCK,
)
check(
    "purchases:complete refuses archived medicines with a clear message",
    "medicine.is_archived" in PURCHASE_BLOCK
    and "مؤرشف ولا يمكن شراؤه" in PURCHASE_BLOCK,
)
check(
    "purchases:complete validates and stores the supplier invoice number",
    "invoiceNumber" in PURCHASE_BLOCK
    and "invoice_number" in SQL["purchase_insert"],
)
check(
    "purchases:complete rounds unit prices and the total to 2dp",
    "Math.round(item.purchasePrice * 100) / 100" in PURCHASE_BLOCK
    and "item.sellingPrice = roundedSellingPrice(item.sellingPrice)" in PURCHASE_BLOCK
    and "total = Math.round(total * 100) / 100" in PURCHASE_BLOCK,
)
check(
    "expenses:add rounds the amount at input",
    # Final-fixes: production now rejects non-numeric amount
    # types BEFORE rounding, so the coercion Number(...) is gone;
    # the rounding at input itself is unchanged.
    "Math.round(expense.amount * 100) / 100"
    in BLOCKS["expenses:add"],
)
check(
    "expenses:update rounds the amount at input",
    "Math.round(expense.amount * 100) / 100"
    in BLOCKS["expenses:update"],
)
check(
    "treasury:addManual rounds the amount at input",
    "Math.round(data.amount * 100) / 100" in BLOCKS["treasury:addManual"],
)
check(
    "sales:return returns the actual per-line refunded items",
    "returnedItems" in BLOCKS["sales:return"]
    and "items: returnedItems" in BLOCKS["sales:return"],
)
check(
    # v2.7.0: the same cumulative formula now runs in integer
    # cents across all five payment components.
    "sales:return splits the refund by the CUMULATIVE deferred formula",
    "previouslyCents + totalRefundCents" in BLOCKS["sales:return"]
    and "shareCumulativeCents" in BLOCKS["sales:return"]
    and "deferredGrossCentsCalc" in BLOCKS["sales:return"],
)
check(
    # Final-fixes: the balance now reads the STORED per-return
    # deferred_credit column instead of deriving the cumulative
    # share at read time.
    "customers:getAll balance uses the stored deferred_credit column",
    "SUM(sr.deferred_credit)" in BLOCKS["customers:getAll"],
)
check(
    # Final-fixes: the statement reads sr.deferred_credit as
    # stored at return time; no JS derivation remains.
    "customers:getStatement reads the stored deferred_credit column",
    "sr.deferred_credit" in BLOCKS["customers:getStatement"]
    and "cumulativeBySale" not in BLOCKS["customers:getStatement"],
)

print("== Static checks: auth hardening ==")

check(
    "login lock state persists in settings (login_lock:<username>)",
    "login_lock:" in INDEX_JS
    and "readLoginLock" in LOGIN_BLOCK
    and "writeLoginLock" in LOGIN_BLOCK,
)
check(
    "failed and locked login attempts are audited",
    "login_failed" in LOGIN_BLOCK and "login_locked" in LOGIN_BLOCK,
)
check(
    "unknown usernames pay a dummy scrypt (timing equalisation)",
    "DUMMY_PASSWORD_HASH" in LOGIN_BLOCK
    and "verifyPassword(password, DUMMY_PASSWORD_HASH)" in LOGIN_BLOCK,
)
check(
    "the old in-memory loginAttempts Map is gone",
    "new Map()" not in LOGIN_BLOCK
    and "const loginAttempts" not in INDEX_JS,
)
check(
    "validateUserFields caps username/display/password lengths",
    "username.length > 50" in INDEX_JS
    and "displayName.length > 100" in INDEX_JS
    and "password.length > 200" in INDEX_JS,
)

print("== Static checks: profit year, medicine audit, deletePayment ==")

# المبيعات بحدود خام مكافئة عبر salesPeriodFilter (2.19.2) بدل
# strftime داخل المعالج؛ المصروفات/المرتجعات تبقى strftime.
SALES_FILTER_REGION = INDEX_JS[
    INDEX_JS.index("function salesPeriodBounds"):
    INDEX_JS.index("function periodFilter")
]
check(
    "reports:getProfit supports the 'year' period",
    "period === 'year'" in PROFIT_BLOCK
    and "salesPeriodFilter('year')" in PROFIT_BLOCK
    and "strftime('%Y', e.created_at, 'localtime')" in PROFIT_BLOCK
    and "period === 'year'" in SALES_FILTER_REGION
    and "new Date(now.getFullYear(), 0, 1)" in SALES_FILTER_REGION
    and "new Date(now.getFullYear() + 1, 0, 1)" in SALES_FILTER_REGION,
)
check(
    "reports:getProfit refuses unknown period (2.14.12)",
    "قيمة غير معروفة" in PROFIT_BLOCK
    and "فترة تقرير الأرباح غير صحيحة" in PROFIT_BLOCK,
)
check(
    "medicines:add audits and pre-checks duplicate barcodes kindly",
    "medicine_add" in MED_ADD_BLOCK
    and "مسجل مسبقًا لدواء آخر" in MED_ADD_BLOCK,
)
check(
    "medicines:delete writes an audit entry",
    "medicine_delete" in MED_DELETE_BLOCK,
)
check(
    # v2.6.0 (و-ك8): the guard changed on purpose — login +
    # an in-handler rule (managers: any payment, old ones
    # need a reason; shift accounts: only their own same-day
    # payment). The cashbox reversal contract is unchanged.
    "customers:deletePayment exists, customers-permission-gated "
    "with the in-handler ownership rule, reverses the cashbox",
    "requireAnyPermission" in DELETE_PAYMENT_BLOCK
    and "'customers:view'" in DELETE_PAYMENT_BLOCK
    and "hasPermission(actor, 'customers:manage')" in DELETE_PAYMENT_BLOCK
    and "recordCashbox(" in DELETE_PAYMENT_BLOCK
    and "'out'" in DELETE_PAYMENT_BLOCK
    and "'customer_payment'" in DELETE_PAYMENT_BLOCK
    and "customer_payment_delete" in DELETE_PAYMENT_BLOCK,
)
check(
    "preload exposes deleteCustomerPayment",
    "deleteCustomerPayment" in PRELOAD_JS
    and "customers:deletePayment" in PRELOAD_JS,
)

print("== Static checks: backup / restore hardening ==")

check(
    "BACKUP_CORE_TABLES covers every current system table",
    all(
        t in INDEX_JS.split("const BACKUP_CORE_TABLES = [")[1].split("];")[0]
        for t in (
            "cashbox_transactions", "audit_log", "settings",
            "customers", "customer_payments", "sale_item_batches",
            "purchase_returns", "inventory_counts",
        )
    ),
)
check(
    "inspectDatabaseFile reports columns/FK/active-owner",
    "missingColumns" in INDEX_JS
    and "foreignKeyIssues" in INDEX_JS
    and "hasActiveOwner" in INDEX_JS
    and "foreign_key_check" in INDEX_JS,
)
check(
    "SUPPORTED_USER_VERSION = 2 in both index.js and database.js",
    "const SUPPORTED_USER_VERSION = 2;" in INDEX_JS
    and "const SUPPORTED_USER_VERSION = 2;" in DATABASE_JS,
)
check(
    "database.js refuses startup on a newer schema",
    "startupUserVersion > SUPPORTED_USER_VERSION" in DATABASE_JS,
)
RESTORE_BLOCK = BLOCKS["backup:restore"]
# الرفض واللقطة انتقلا لدالتين مساعدتين خارج كتلة المعالج؛
# تُستخرجان حرفيًا ويُتحقق أن المعالج يستدعيهما فعلًا.
VALIDATE_REGION = INDEX_JS[
    INDEX_JS.index("function validateRestoreCandidate"):
    INDEX_JS.index("function inspectRestoreCandidate")
]
SNAPSHOT_REGION = INDEX_JS[
    INDEX_JS.index("async function createRestoreSnapshot"):
    INDEX_JS.index("function currentCoreCounts")
]
check(
    "restore rejects missing columns / FK issues / no active owner",
    "inspectRestoreCandidate(sourcePath)" in RESTORE_BLOCK
    and "info.missingColumns.length > 0" in VALIDATE_REGION
    and "info.foreignKeyIssues > 0" in VALIDATE_REGION
    and "!info.hasActiveOwner" in VALIDATE_REGION
    and "info.userVersion > SUPPORTED_USER_VERSION" in VALIDATE_REGION,
)
check(
    "restore installs a backup-API snapshot, not the raw source file",
    "createRestoreSnapshot(sourcePath, dir)" in RESTORE_BLOCK
    and "await sourceDb.backup(snapshotPath)" in SNAPSHOT_REGION
    and "validateRestoreCandidate(inspectDatabaseFile(snapshotPath))"
        in SNAPSHOT_REGION
    and "fs.copyFileSync(snapshotPath, restoreTmpPath)" in RESTORE_BLOCK
    and "fs.copyFileSync(sourcePath, restoreTmpPath)" not in RESTORE_BLOCK,
)
check(
    "restore re-checks permission, logs permanently, prunes to 3",
    "restoringUser" in RESTORE_BLOCK
    and "restore-log.txt" in RESTORE_BLOCK
    and "prunePreRestoreBackups(dir)" in RESTORE_BLOCK
    and "files.slice(3)" in INDEX_JS,
)
AUTO_FN = INDEX_JS.split("async function runAutoBackup")[1] \
    .split("function prunePreRestoreBackups")[0]
check(
    "auto backup: temp name + verify + atomic rename; a corrupt "
    "file under today's name is verified before it blocks a retry",
    "await db.backup(tmpPath)" in AUTO_FN
    and "fs.renameSync(tmpPath, destPath)" in AUTO_FN
    and "inspectDatabaseFile(todaysFiles[0].fullPath)" in AUTO_FN,
)

# ---------------------------------------------------------------------------
# 4. Functional: merged duplicate sale lines + archived refusal
# ---------------------------------------------------------------------------

print("== Functional: sale merge + archived ==")

conn = fresh_db()
med_id = conn.execute(
    "INSERT INTO medicines (name, barcode, selling_price, min_stock) "
    "VALUES ('Panadol', '111', 20, 10)"
).lastrowid
conn.execute(
    "INSERT INTO batches (medicine_id, batch_number, quantity, "
    "purchase_price, selling_price, expiry_date) "
    "VALUES (?, 'B1', 50, 12, 20, '2027-06-01')",
    (med_id,),
)
archived_id = conn.execute(
    "INSERT INTO medicines (name, barcode, selling_price, min_stock, "
    "is_archived) VALUES ('OldMed', '222', 5, 10, 1)"
).lastrowid
conn.execute(
    "INSERT INTO batches (medicine_id, batch_number, quantity, "
    "purchase_price, selling_price, expiry_date) "
    "VALUES (?, 'B2', 10, 3, 5, '2027-06-01')",
    (archived_id,),
)


def simulate_sale_check(conn, items):
    """Mirror of sales:complete after the fix: merge duplicates,
    then per merged line fetch the medicine, refuse archived,
    and check FEFO availability against the merged quantity."""
    merged = {}
    order = []
    for item in items:
        if item["id"] in merged:
            merged[item["id"]]["quantity"] += item["quantity"]
        else:
            entry = {"id": item["id"], "quantity": item["quantity"]}
            merged[item["id"]] = entry
            order.append(entry)

    details = []
    for item in order:
        medicine = conn.execute(
            SQL["get_medicine"], (item["id"],)
        ).fetchone()
        if medicine is None:
            raise HandlerError("الدواء غير موجود")
        if medicine["is_archived"]:
            raise HandlerError(
                "الدواء «" + medicine["name"] + "» مؤرشف ولا يمكن بيعه"
            )
        batches = conn.execute(
            SQL["get_batches"], (medicine["id"],)
        ).fetchall()
        available = sum(b["quantity"] for b in batches)
        if available < item["quantity"]:
            raise HandlerError(
                f" الكمية المتاحة من {medicine['name']} غير كافية "
            )
        details.append(
            {"id": medicine["id"], "quantity": item["quantity"]}
        )
    return details


try:
    simulate_sale_check(
        conn, [{"id": med_id, "quantity": 30}, {"id": med_id, "quantity": 30}]
    )
    check("duplicate lines 30+30 vs stock 50 are refused", False)
except HandlerError as error:
    check(
        "duplicate lines 30+30 vs stock 50 are refused",
        "Panadol" in str(error) and "غير كافية" in str(error),
        str(error),
    )

details = simulate_sale_check(
    conn, [{"id": med_id, "quantity": 30}, {"id": med_id, "quantity": 20}]
)
check(
    "duplicate lines 30+20 merge into ONE line of 50 that passes",
    len(details) == 1 and details[0]["quantity"] == 50,
    str(details),
)

try:
    simulate_sale_check(conn, [{"id": archived_id, "quantity": 1}])
    check("selling an archived medicine is refused", False)
except HandlerError as error:
    check(
        "selling an archived medicine is refused",
        "مؤرشف" in str(error),
        str(error),
    )

med_row = conn.execute(
    SQL["purchase_medicine"], (archived_id,)
).fetchone()
check(
    "purchases medicine lookup exposes is_archived for the refusal",
    med_row is not None and med_row["is_archived"] == 1,
)

# ---------------------------------------------------------------------------
# 5. Functional: supplier invoice number is stored and listed
# ---------------------------------------------------------------------------

print("== Functional: supplier invoice number ==")

supplier_id = conn.execute(
    "INSERT INTO suppliers (name) VALUES ('مورد')"
).lastrowid
cur = conn.execute(
    SQL["purchase_insert"], (supplier_id, "INV-2026-77", 600.0, None, 600.0, "cash")
)
purchase_id = cur.lastrowid
stored = conn.execute(
    "SELECT invoice_number FROM purchases WHERE id = ?", (purchase_id,)
).fetchone()["invoice_number"]
check("invoice number is stored on the purchase", stored == "INV-2026-77")

listed = conn.execute(
    SQL["purchases_get_all"].replace("${where}", "")
).fetchall()
check(
    "purchases:getAll lists the stored invoice number",
    any(r["invoice_number"] == "INV-2026-77" for r in listed),
)

# ---------------------------------------------------------------------------
# 6. Functional: money rounding at input
# ---------------------------------------------------------------------------

print("== Functional: money rounding at input ==")

conn.execute(
    SQL["expense_insert"], ("كهرباء", js_round2(19.999), "كهرباء", "")
)
expense_amount = conn.execute(
    "SELECT amount FROM expenses"
).fetchone()["amount"]
check(
    "expense amount 19.999 is stored rounded to 20.00",
    approx(expense_amount, 20.0),
    str(expense_amount),
)

record_cashbox(conn, "in", "manual", None, js_round2(33.333), "يدوي")
manual_amount = conn.execute(
    "SELECT amount FROM cashbox_transactions WHERE source = 'manual'"
).fetchone()["amount"]
check(
    "manual treasury amount 33.333 is stored rounded to 33.33",
    approx(manual_amount, 33.33),
    str(manual_amount),
)

# ---------------------------------------------------------------------------
# 7. Functional: cumulative deferred rounding closes exactly at zero
# ---------------------------------------------------------------------------

print("== Functional: cumulative deferred rounding ==")

conn2 = fresh_db()
customer_id = conn2.execute(
    "INSERT INTO customers (name) VALUES ('عميل آجل')"
).lastrowid
# Invoice: net total 300, fully split 200 cash + 100 deferred.
sale_id = conn2.execute(
    "INSERT INTO sales (total, discount, paid_cash, paid_card, "
    "customer_id, deferred_amount) VALUES (300, 0, 200, 0, ?, 100)",
    (customer_id,),
).lastrowid

REFUNDS = [100.0, 100.0, 100.0]
previously = 0.0
parts = []
for refund in REFUNDS:
    return_id = conn2.execute(
        "INSERT INTO sale_returns (sale_id, total_refund) VALUES (?, ?)",
        (sale_id, refund),
    ).lastrowid
    ratio = 100.0 / 300.0
    part = js_round2(
        js_round2((previously + refund) * ratio)
        - js_round2(previously * ratio)
    )
    parts.append(part)
    previously += refund
    # Final-fixes: production sales:return STORES the split on
    # the return row (and the database.js backfill fills legacy
    # rows with exactly these cumulative parts), so the fixture
    # writes them too; getAll/getStatement read the stored
    # column. The invoice is 200 cash + 100 deferred with no
    # payments, so the debt always covers the deferred part:
    # deferred_credit = part, card = 0, cash = refund - part.
    conn2.execute(
        "UPDATE sale_returns SET cash_refund = ?, card_refund = 0,"
        " deferred_credit = ? WHERE id = ?",
        (refund - part, part, return_id),
    )

check(
    "cumulative parts are 33.33 / 33.34 / 33.33",
    parts == [33.33, 33.34, 33.33],
    str(parts),
)
check(
    "cumulative parts sum to the deferred amount EXACTLY (100.00)",
    approx(sum(parts), 100.0, tol=0.0001),
    str(sum(parts)),
)
old_style = sum(js_round2(r * (100.0 / 300.0)) for r in REFUNDS)
check(
    "the old per-return rounding would have drifted (99.99)",
    approx(old_style, 99.99, tol=0.0001),
    str(old_style),
)

balance_row = conn2.execute(SQL["customers_get_all"]).fetchone()
check(
    "getAll: return_credits == 100 and balance closes at exactly 0",
    approx(balance_row["return_credits"], 100.0, tol=0.0001)
    and approx(balance_row["balance"], 0.0, tol=0.0001),
    str(dict(balance_row)),
)

stmt_rows = conn2.execute(SQL["statement_returns"], (customer_id,)).fetchall()
# Final-fixes: the statement query returns the stored
# sr.deferred_credit per return; it must equal the parts that
# sales:return stored (the cumulative figures above).
stmt_credits = [row["deferred_credit"] for row in stmt_rows]
check(
    "getStatement stored credits match sales:return parts",
    stmt_credits == parts,
    str(stmt_credits),
)

# ---------------------------------------------------------------------------
# 8. Functional: customers:deletePayment reverses everything
# ---------------------------------------------------------------------------

print("== Functional: deletePayment ==")

conn3 = fresh_db()
cust3 = conn3.execute(
    "INSERT INTO customers (name) VALUES ('عميل')"
).lastrowid
conn3.execute(
    "INSERT INTO sales (total, discount, paid_cash, paid_card, "
    "customer_id, deferred_amount) VALUES (300, 0, 200, 0, ?, 100)",
    (cust3,),
)
payment_id = conn3.execute(
    "INSERT INTO customer_payments (customer_id, amount, notes) "
    "VALUES (?, 40, 'دفعة')",
    (cust3,),
).lastrowid
record_cashbox(conn3, "in", "customer_payment", payment_id, 40.0)

before = conn3.execute(SQL["customers_get_all"]).fetchone()
check(
    "before deletion: balance is 60 (100 deferred - 40 paid)",
    approx(before["balance"], 60.0),
    str(dict(before)),
)


def delete_payment(conn, payment_id):
    """Mirror of customers:deletePayment (guard checked statically)."""
    conn.execute("BEGIN")
    try:
        payment = conn.execute(
            SQL["payment_for_delete"], (payment_id,)
        ).fetchone()
        if payment is None:
            raise HandlerError("الدفعة غير موجودة")
        conn.execute(SQL["payment_delete"], (payment["id"],))
        record_cashbox(
            conn, "out", "customer_payment", payment["id"],
            payment["amount"],
            "عكس تحصيل محذوف من العميل " + payment["customer_name"],
        )
        log_audit(
            conn, "customer_payment_delete", "customer_payments",
            payment["id"],
            "حذف دفعة عميل " + payment["customer_name"],
        )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise


delete_payment(conn3, payment_id)

after = conn3.execute(SQL["customers_get_all"]).fetchone()
check(
    "after deletion: balance returns to the full deferred 100",
    approx(after["balance"], 100.0) and approx(after["total_paid"], 0.0),
    str(dict(after)),
)
drawer = conn3.execute(
    "SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount "
    "ELSE -amount END), 0) AS net FROM cashbox_transactions"
).fetchone()["net"]
check(
    "after deletion: drawer net effect of the payment is zero",
    approx(drawer, 0.0),
    str(drawer),
)
audit_rows = conn3.execute(
    "SELECT COUNT(*) AS c FROM audit_log "
    "WHERE action = 'customer_payment_delete'"
).fetchone()["c"]
check("the deletion is audited", audit_rows == 1)

try:
    delete_payment(conn3, 9999)
    check("deleting a missing payment is refused", False)
except HandlerError:
    check("deleting a missing payment is refused", True)

# ---------------------------------------------------------------------------
# 9. Functional: login lock persists across a restart
# ---------------------------------------------------------------------------

print("== Functional: persistent login lock ==")

tmpdir = tempfile.mkdtemp(prefix="pharmacy-phase7-")
lock_db_path = os.path.join(tmpdir, "lock.db")
conn4 = fresh_db(path=lock_db_path)
conn4.execute(
    "INSERT INTO users (username, display_name, password_hash, role) "
    "VALUES ('morning1', 'وردية', 'scrypt:aa:bb', 'morning')"
)


def read_login_lock(conn, username):
    row = conn.execute(
        SQL["settings_get"], ("login_lock:" + username,)
    ).fetchone()
    if row is None or not row[0]:
        return {"failures": 0, "lockedUntil": 0}
    parsed = json.loads(row[0])
    return {
        "failures": int(parsed.get("failures") or 0),
        "lockedUntil": int(parsed.get("lockedUntil") or 0),
        "day": parsed.get("day"),
    }


def write_login_lock(conn, username, state):
    if not state or not state["failures"] > 0:
        conn.execute(SQL["settings_delete"], ("login_lock:" + username,))
        return
    conn.execute(
        SQL["settings_upsert"],
        ("login_lock:" + username, json.dumps(state)),
    )


import time

now_ms = int(time.time() * 1000)
state = {"failures": 0, "lockedUntil": 0}
for _ in range(10):
    state = read_login_lock(conn4, "morning1")
    failures = state["failures"] + 1
    state = {
        "failures": failures,
        "lockedUntil": now_ms + 5 * 60 * 1000 if failures >= 10 else 0,
        "day": time.strftime("%Y-%m-%d"),
    }
    write_login_lock(conn4, "morning1", state)

conn4.close()

# Simulated restart: a brand-new connection/process state.
conn4 = fresh_db(path=lock_db_path)
after_restart = read_login_lock(conn4, "morning1")
check(
    "after 10 failures + restart the lock is still in force",
    after_restart["failures"] == 10
    and after_restart["lockedUntil"] > int(time.time() * 1000),
    str(after_restart),
)
write_login_lock(conn4, "morning1", None)
check(
    "a successful login clears the persisted lock",
    read_login_lock(conn4, "morning1")["failures"] == 0,
)
conn4.close()

# ---------------------------------------------------------------------------
# 10. Functional: profit report 'year' period
# ---------------------------------------------------------------------------

print("== Functional: profit 'year' period ==")

conn5 = fresh_db()
conn5.execute(
    "INSERT INTO sales (total, created_at) VALUES (500, '2020-06-15 10:00:00')"
)
conn5.execute("INSERT INTO sales (total) VALUES (700)")
# الفرع الحالي حدود خام [أول السنة المحلي، أول السنة التالية)
# بصيغة UTC؛ يُنفَّذ كود الإنتاج المستخرج نفسه للحصول على الشريحة.
year_proc = subprocess.run(
    ["node", "-e",
     SALES_FILTER_REGION
     + "\nconsole.log(salesPeriodFilter('year'));"],
    capture_output=True, text=True, timeout=60,
    env={**os.environ, "TZ": "Africa/Cairo"},
)
year_fragment = " ".join(year_proc.stdout.split())
check(
    "the year fragment used here is the one in reports:getProfit",
    year_proc.returncode == 0
    and "salesPeriodFilter('year')" in PROFIT_BLOCK
    and re.fullmatch(
        r"AND s\.created_at >= '\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}' "
        r"AND s\.created_at < '\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}'",
        year_fragment,
    ) is not None,
    year_fragment or year_proc.stderr.strip()[-200:],
)
count = conn5.execute(
    "SELECT COUNT(*) AS c FROM sales s WHERE 1 = 1 " + year_fragment
).fetchone()["c"]
check(
    "year filter counts only the current-year invoice",
    count == 1,
    str(count),
)

# ---------------------------------------------------------------------------
# 11. Functional: restore inspection twin (new fields)
# ---------------------------------------------------------------------------

print("== Functional: restore inspection ==")

m = re.search(r"const BACKUP_CORE_TABLES = \[(.*?)\];", INDEX_JS, re.S)
CORE_TABLES = re.findall(r"'([^']+)'", m.group(1))
m2 = re.search(
    r"const BACKUP_REQUIRED_COLUMNS = \{(.*?)\};", INDEX_JS, re.S
)
REQUIRED_COLUMNS = {}
for table, cols in re.findall(r"(\w+): \[(.*?)\]", m2.group(1), re.S):
    REQUIRED_COLUMNS[table] = re.findall(r"'([^']+)'", cols)

check(
    # v1.6.0 adaptation: customer_requests joined the core list
    # (counted/verified in backups, still not restore-required),
    # so the current table count is 22, not 21.
    # v2.0.0 adaptation: opened_stock joined the core list the
    # same way (counted/verified, not restore-required), so the
    # count became 23. v2.7.0 adaptation: shift_notes joined
    # the same way, so the current table count is 24.
    # completed_attempt_requests (بصمة المحاولة الدائمة) آخر
    # المنضمين، فالعدد الحالي 30.
    "parsed BACKUP_CORE_TABLES has all 30 current tables",
    len(CORE_TABLES) == 30
    and "completed_attempt_requests" in CORE_TABLES,
    str(len(CORE_TABLES)),
)
check(
    # Final-fixes: the sales money columns are migratable at
    # startup, so they left the required-columns list; only the
    # columns no migration creates remain required.
    "parsed required columns are the non-migratable ones only",
    REQUIRED_COLUMNS == {
        "users": ["password_hash"],
        "batches": ["expiry_date"],
    },
    str(REQUIRED_COLUMNS),
)


def inspect_twin(path):
    """Python twin of the extended inspectDatabaseFile()."""
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
        tables = [
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            )
        ]
        missing = [t for t in CORE_TABLES if t not in tables]
        missing_columns = []
        for table, required in REQUIRED_COLUMNS.items():
            if table not in tables:
                continue
            present = [
                r[1] for r in conn.execute(f"PRAGMA table_info({table})")
            ]
            for column in required:
                if column not in present:
                    missing_columns.append(f"{table}.{column}")
        fk_issues = len(
            conn.execute("PRAGMA foreign_key_check").fetchall()
        )
        has_owner = False
        if "users" in tables:
            has_owner = conn.execute(
                "SELECT COUNT(*) FROM users "
                "WHERE role = 'owner' AND is_active = 1"
            ).fetchone()[0] > 0
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        return {
            "integrity": integrity,
            "missing": missing,
            "missing_columns": missing_columns,
            "fk_issues": fk_issues,
            "has_active_owner": has_owner,
            "user_version": version,
        }
    finally:
        conn.close()


def make_backup_file(name, mutate=None, database_js=DATABASE_JS):
    path = os.path.join(tmpdir, name)
    conn = fresh_db(database_js=database_js, path=path)
    conn.execute(
        "INSERT INTO users (username, display_name, password_hash, role) "
        "VALUES ('owner', 'المالك', 'scrypt:aa:bb', 'owner')"
    )
    if mutate:
        mutate(conn)
    conn.close()
    return path


valid = make_backup_file("valid.db")
info = inspect_twin(valid)
check(
    "a genuine system backup passes every new inspection field",
    info["integrity"] == "ok"
    and info["missing"] == []
    and info["missing_columns"] == []
    and info["fk_issues"] == 0
    and info["has_active_owner"]
    and info["user_version"] == 2,
    str(info),
)


def deactivate_owner(conn):
    conn.execute("UPDATE users SET is_active = 0 WHERE role = 'owner'")


info = inspect_twin(make_backup_file("no-owner.db", deactivate_owner))
check(
    "a backup with no ACTIVE owner is flagged for rejection",
    not info["has_active_owner"],
)


def drop_customers(conn):
    conn.execute("PRAGMA foreign_keys = OFF")
    conn.execute("DROP TABLE customers")


info = inspect_twin(make_backup_file("missing-table.db", drop_customers))
check(
    "a backup missing a current table (customers) is flagged",
    "customers" in info["missing"],
    str(info["missing"]),
)

OLD_DB_JS = DATABASE_JS.replace(
    "db.exec('ALTER TABLE sales ADD COLUMN deferred_amount "
    "REAL NOT NULL DEFAULT 0');",
    "",
)
assert OLD_DB_JS != DATABASE_JS
info = inspect_twin(
    make_backup_file("missing-column.db", database_js=OLD_DB_JS)
)
check(
    # Final-fixes: a missing sales.deferred_amount is a
    # MIGRATABLE older backup now — startup adds the column —
    # so the inspection no longer flags it.
    "a backup missing sales.deferred_amount is migratable (not flagged)",
    "sales.deferred_amount" not in info["missing_columns"],
    str(info["missing_columns"]),
)


def bump_version(conn):
    conn.execute("PRAGMA user_version = 3")


info = inspect_twin(make_backup_file("future.db", bump_version))
check(
    "a backup with user_version 3 exceeds SUPPORTED_USER_VERSION 2",
    info["user_version"] == 3 and info["user_version"] > 2,
)


def break_fk(conn):
    conn.execute("PRAGMA foreign_keys = OFF")
    conn.execute(
        "INSERT INTO sale_items (sale_id, medicine_id, medicine_name, "
        "quantity, unit_price, line_total) "
        "VALUES (9999, 9999, 'شبح', 1, 1, 1)"
    )


info = inspect_twin(make_backup_file("broken-fk.db", break_fk))
check(
    "a backup with broken foreign keys is flagged",
    info["fk_issues"] > 0,
    str(info["fk_issues"]),
)

# ---------------------------------------------------------------------------
# 12. Static checks: UI fixes
# ---------------------------------------------------------------------------

print("== Static checks: UI ==")


def js_function_body(name):
    start = INDEX_HTML.find("function " + name + "(")
    if start < 0:
        start = INDEX_HTML.find("async function " + name + "(")
    assert start >= 0, f"function {name} not found in index.html"
    nxt = INDEX_HTML.find("\nfunction ", start + 10)
    nxt_async = INDEX_HTML.find("\nasync function ", start + 10)
    ends = [p for p in (nxt, nxt_async) if p > 0]
    end = min(ends) if ends else len(INDEX_HTML)
    return INDEX_HTML[start:end]


check(
    "a shared submitting flag exists",
    "let submitting = false;" in INDEX_HTML,
)
for fn, btn in (
    ("completeSale", "completeSaleBtn"),
    ("completePurchase", "completePurchaseBtn"),
    ("completeReturn", "completeReturnBtn"),
    ("recordCustomerPaymentFromForm", "recordPaymentBtn"),
):
    body = js_function_body(fn)
    check(
        f"{fn} is double-submit guarded and disables its button",
        "if (submitting) return submittingBusyMessage();" in body
        and "submitting = true;" in body
        and "submitting = false;" in body
        and btn in body,
    )
check(
    "F9 repeat events are ignored",
    "event.key === 'F9'" in INDEX_HTML and "event.repeat" in INDEX_HTML,
)

logout_body = js_function_body("doLogout")
check(
    "logout clears carts, last operations, print sections, labels",
    "saleItems = []" in logout_body
    and "purchaseCart = []" in logout_body
    and "window.lastCompletedSaleId = null" in logout_body
    and "window.lastCompletedReturn = null" in logout_body
    and "PRINT_SECTION_IDS.forEach" in logout_body
    and "selectedLabelMedicineIds.clear()" in logout_body
    and "currentReturnSaleData = null" in logout_body,
)

add_item_body = js_function_body("addSaleItem")
check(
    "addSaleItem returns success/failure and resets quantity to 1",
    "return true;" in add_item_body
    and "return false;" in add_item_body
    and "salesQty').value = '1'" in add_item_body,
)
open_sales_body = js_function_body("openSales")
check(
    # v2.0.0 adaptation: repricing is unit-aware now — a kept
    # strip line reprices from the strip price, a box line from
    # fresh.selling_price; both are fresh-data repricing.
    # v2.0.1 adaptation: the strip price is no longer a stored
    # field — the kept strip line reprices from the derived
    # strip price of the fresh medicine data
    # (derivedStripPrice(fresh)).
    "openSales resets quantity and reprices the kept cart",
    "salesQty').value = '1'" in open_sales_body
    and "item.price = " in open_sales_body
    and "roundedSellingPrice(fresh.selling_price)" in open_sales_body
    and "derivedStripPrice(fresh)" in open_sales_body
    and "removedNames" in open_sales_body,
)
check(
    "the return printout is built from the server response",
    "items: response.items" in js_function_body("completeReturnInner")
    and "printReturnCashRow" in INDEX_HTML
    and "printReturnDeferredRow" in INDEX_HTML
    and "deferredRefund" in js_function_body("showPrintableReturn"),
)
check(
    "shift print reloads the summary fresh before printing",
    "await loadShiftSummary();" in js_function_body("printShiftSummary"),
)
check(
    "changing the shift user resets the period and reloads",
    "dataset.changeWired" in js_function_body("prepareShiftPanel"),
)
check(
    "no dataset.filled one-shot list guards remain",
    "dataset.filled" not in INDEX_HTML,
)
check(
    "labels panel refreshes after add/import/archive too",
    INDEX_HTML.count("loadLabelsPanel();") >= 4,
    str(INDEX_HTML.count("loadLabelsPanel();")),
)
check(
    "live payment-split warning is wired into updateSaleSummary",
    "saleSplitWarning" in js_function_body("updateSaleSummary")
    and 'id="saleSplitWarning"' in INDEX_HTML,
)
check(
    "min-stock setting sync: empty means 10, focused field untouched",
    "syncMedMinStockDefault" in INDEX_HTML
    and "configured === '' ? '10' : configured" in INDEX_HTML
    and "document.activeElement !== minStockInput" in INDEX_HTML
    and "syncMedMinStockDefault();" in js_function_body(
        "savePharmacySettings"
    ),
)
check(
    "legacy settings migration merges field-by-field",
    "merge.pharmacy_name" in js_function_body(
        "migrateLegacySettingsIfNeeded"
    )
    and "merge.pharmacy_phone" in js_function_body(
        "migrateLegacySettingsIfNeeded"
    ),
)
check(
    "labels print pharmacy name + price only, no barcode (2.14.4)",
    "label-pharmacy-name" in INDEX_HTML
    and "code39" not in INDEX_HTML.lower()
    and "barcode-bars" not in INDEX_HTML,
)
check(
    "statement shows a delete-payment button for owners",
    "deleteCustomerPayment" in INDEX_HTML
    and "حذف الدفعة" in INDEX_HTML,
)
check(
    "purchase form has the supplier invoice number field",
    'id="purchaseInvoiceNumber"' in INDEX_HTML
    and "invoiceNumber:" in js_function_body("completePurchase"),
)
check(
    "profit period select offers the year",
    'id="reportPeriod"' in INDEX_HTML
    and '<option value="year">السنة الحالية</option>' in INDEX_HTML,
)

# ---------------------------------------------------------------------------

print()
print(f"TOTAL: {PASSED + FAILED} checks — {PASSED} passed, {FAILED} failed")

if FAILURES:
    print("FAILURES:")
    for name in FAILURES:
        print("  - " + name)
    sys.exit(1)

print("ALL CHECKS PASSED")
