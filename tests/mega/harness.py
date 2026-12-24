#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega-test harness — shared simulation library for tests/mega/megaNN_*.py
=========================================================================

Approach (same style as the existing tests/ batteries):

* EXTRACTED VERBATIM from the production sources:
  - The database schema: every CREATE TABLE / CREATE INDEX block in
    ../database.js is executed, and every guarded
    `ALTER TABLE ... ADD COLUMN` migration in database.js is applied
    exactly the way database.js applies it (only when a fresh
    `PRAGMA table_info` shows the column missing), including the
    dynamically-built created_by columns and the user_version bump.
  - The SQL statements of the IPC handlers in ../index.js: each
    statement is pulled out of its handler's source section
    (template literals / quoted strings) and executed as-is.
    The big report queries (profit / top-medicines / movement /
    customers list / treasury summary / medicines list) run verbatim
    with only their `${...}` filter interpolations substituted by
    strings built from the extracted periodFilter() templates.

* SIMULATED (documented, line-order faithful re-implementation):
  - The JavaScript control flow around those statements:
    validation, permission guards (requireLogin / requirePermission
    incl. the is_active session re-check), the FEFO allocation loop,
    discount/payment-split maths, the cumulative deferred-refund
    split, expense reversal/adjustment cashbox entries, the login
    lockout persisted in the settings table, password hashing
    (scrypt, Node defaults N=16384 r=8 p=1, format
    "scrypt:<saltHex>:<hashHex>"), audit logging and created_by
    stamping, and transaction boundaries (BEGIN/COMMIT/ROLLBACK).
  - backup:restore's file-level steps (dialogs excluded): the full
    inspectDatabaseFile() inspection and rejection sequence, the
    pre-restore safety backup, the snapshot via the SQLite backup
    API (Python's Connection.backup, the same API better-sqlite3
    wraps), the permission re-check, the file swap and the app
    "relaunch" (= reopen + database.js startup checks + migrations,
    session cleared).

* MODEL: an independent Python implementation of the business
  rules (its own FEFO, its own cashbox ledger, its own customer
  balances and profit figures). Scenarios drive the simulated
  handlers AND the model with the same operations; cross_check()
  then compares the real database against the model: batch
  quantities, medicines list quantities, the full cashbox movement
  ledger and balance, every customer balance, and the profit
  report — plus integrity_check / foreign_key_check.
"""

import hashlib
import json
import math
import re
import sqlite3
import sys
import tempfile
import time
from datetime import date, datetime, time as dtime, timedelta, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")

LOGIN_LOCK_TIERS = {
    10: 5 * 60 * 1000,
    13: 15 * 60 * 1000,
    16: 30 * 60 * 1000,
    19: 30 * 60 * 1000,
    22: 30 * 60 * 1000,
}
LOGIN_DAILY_MAX_FAILURES = 25
SUPPORTED_USER_VERSION = 4
DUMMY_PASSWORD_HASH = "scrypt:" + "00" * 16 + ":" + "00" * 64


class SimError(Exception):
    """Mirror of a thrown JS Error inside an IPC handler."""


# ---------------------------------------------------------------------------
# Small JS-semantics helpers
# ---------------------------------------------------------------------------

def js_round2(value):
    """JS Math.round(value * 100) / 100 (round half toward +inf)."""
    return math.floor(value * 100 + 0.5) / 100


def has_more_than_two_decimals(value):
    """Mirror of hasMoreThanTwoDecimals() in index.js (part 4)."""
    if not is_num(value):
        return False
    cents = value * 100
    tolerance = max(1e-6, abs(value) * 1e-12)
    return abs(cents - math.floor(cents + 0.5)) > tolerance


def assert_two_decimals(value, label):
    if has_more_than_two_decimals(value):
        raise SimError(
            label + " مكتوب بأكثر من خانتين عشريتين؛ اكتبه "
            "بالقرش (خانتان عشريتان كحد أقصى) — لن يُقرَّب صامتًا"
        )


def is_int(value):
    """JS Number.isInteger (booleans are not integers)."""
    return isinstance(value, int) and not isinstance(value, bool)


def is_num(value):
    """JS typeof number && Number.isFinite."""
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def js_number(value):
    """JS Number(value) for the import handler's toNumber helper."""
    if value is None:
        return None
    if isinstance(value, str) and not value.strip():
        return None
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def now_ms():
    return int(time.time() * 1000)


def iso_now():
    """JS new Date().toISOString() (UTC, milliseconds, 'Z')."""
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def hash_password(password):
    salt = __import__("os").urandom(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"), salt=salt, n=16384, r=8, p=1,
        dklen=64, maxmem=64 * 1024 * 1024,
    )
    return "scrypt:" + salt.hex() + ":" + digest.hex()


def verify_password(password, stored):
    try:
        parts = str(stored or "").split(":")
        if len(parts) != 3 or parts[0] != "scrypt":
            return False
        salt = bytes.fromhex(parts[1])
        expected = bytes.fromhex(parts[2])
        if not expected:
            return False
        actual = hashlib.scrypt(
            password.encode("utf-8"), salt=salt, n=16384, r=8, p=1,
            dklen=len(expected), maxmem=64 * 1024 * 1024,
        )
        import hmac

        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def is_valid_future_expiry(value, today_str):
    """Mirror of isValidFutureExpiryDate() in index.js."""
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return False
    y, m, d = (int(p) for p in value.split("-"))
    try:
        date(y, m, d)
    except ValueError:
        return False
    return value >= today_str


# ---------------------------------------------------------------------------
# SQL extraction from index.js / database.js
# ---------------------------------------------------------------------------

def _section(src, start, end):
    i = src.index(start)
    j = src.index(end, i)
    return src[i:j]


def _expand_shared_sql(cand):
    # 2.19.19: purchase-returnable components live in shared
    # template helpers in index.js; expand their interpolations
    # to the SQL they generate so extracted statements run as-is.
    cand = re.sub(
        r"\$\{purchaseNetSoldSql\('([^']+)'\)\}",
        lambda m: (
            "MAX(0, COALESCE((SELECT SUM(quantity) "
            "FROM sale_item_batches WHERE batch_id = "
            + m.group(1) + "), 0) - COALESCE((SELECT SUM(quantity) "
            "FROM sale_return_item_batches WHERE batch_id = "
            + m.group(1) + "), 0))"
        ),
        cand,
    )
    cand = re.sub(
        r"\$\{purchaseOpenedSql\('([^']+)'\)\}",
        lambda m: (
            "(SELECT COUNT(*) FROM opened_stock "
            "WHERE source_batch_id = " + m.group(1) + ")"
        ),
        cand,
    )
    return cand


def _sql_candidates(block):
    out = []
    for m in re.findall(r"`([^`]*)`", block, re.S):
        out.append(_expand_shared_sql(" ".join(m.split())))
    for m in re.findall(r"'((?:[^'\\]|\\.)*)'", block):
        out.append(" ".join(m.split()))
    return out


def _find_sql(block, *needles):
    for cand in _sql_candidates(block):
        if all(n in cand for n in needles):
            return cand
    raise AssertionError(f"SQL not found in index.js: {needles}")


def _handler(name, next_name):
    start = f"ipcMain.handle('{name}'"
    end = f"ipcMain.handle('{next_name}'" if next_name else None
    if end is None:
        return INDEX_JS[INDEX_JS.index(start):]
    return _section(INDEX_JS, start, end)


_TOP = _section(INDEX_JS, "const insertCashbox", "ipcMain.handle('auth:status'")
_S = {
    "auth_status": _handler("auth:status", "auth:getCurrentUser"),
    "setup_owner": _handler("auth:setupOwner", "auth:login"),
    "login": _handler("auth:login", "auth:logout"),
    "change_pw": _section(INDEX_JS, "function verifyCurrentPasswordWithLimit", "ipcMain.handle('users:list'"),
    "users_list": _handler("users:list", "users:create"),
    "users_create": _handler("users:create", "users:setActive"),
    "users_set_active": _handler("users:setActive", "users:resetPassword"),
    "users_reset_pw": _handler("users:resetPassword", "audit:getLog"),
    "audit_log": _handler("audit:getLog", "settings:getAll"),
    "settings_update": _handler("settings:update", "medicines:getAll"),
    "med_getall": _handler("medicines:getAll", "medicines:add"),
    "med_add": _handler("medicines:add", "medicines:import"),
    "med_import": _handler("medicines:import", "medicines:delete"),
    "med_delete": _handler("medicines:delete", "medicines:setArchived"),
    "med_archive": _handler("medicines:setArchived", "sales:complete"),
    "sales_complete": _handler("sales:complete", "sales:return"),
    "sales_return": _section(INDEX_JS, "function handleSaleReturn", "ipcMain.handle('sales:getAll'"),
    "sales_getall": _handler("sales:getAll", "sales:getReturnDetails"),
    "sales_return_details": _handler(
        "sales:getReturnDetails", "expenses:add"
    ),
    "exp_add": _handler("expenses:add", "expenses:getAll"),
    "exp_delete": _handler("expenses:delete", "expenses:update"),
    "exp_update": _handler("expenses:update", "reports:getProfit"),
    "profit": _handler("reports:getProfit", "reports:topMedicines"),
    "top_meds": _handler("reports:topMedicines", "reports:medicineMovement"),
    "movement": _handler(
        "reports:medicineMovement", "reports:shiftSummary"
    ),
    "shift": _handler("reports:shiftSummary", "sales:getDetails"),
    "sales_details": _handler("sales:getDetails", "suppliers:getAll"),
    "suppliers": _handler("suppliers:add", "purchases:complete"),
    "purch_complete": _handler("purchases:complete", "purchases:getAll"),
    "purch_getall": _handler("purchases:getAll", "purchases:getDetails"),
    "purch_details": _handler(
        "purchases:getDetails", "purchases:return"
    ),
    "purch_return": _section(
        INDEX_JS, "function parsePurchaseReturnInput",
        "ipcMain.handle('purchases:getReturnDetails'"
    ),
    "purch_return_details": _handler(
        "purchases:getReturnDetails", "inventory:adjust"
    ),
    "inv_adjust": _handler("inventory:adjust", "inventory:getCounts"),
    "inv_counts": _handler("inventory:getCounts", "inventory:getBatches"),
    "inv_batches": _handler("inventory:getBatches", "treasury:getSummary"),
    "treasury_summary": _handler(
        "treasury:getSummary", "treasury:getTransactions"
    ),
    "treasury_manual": _handler("treasury:addManual", "customers:getAll"),
    "cust_getall": _handler("customers:getAll", "customers:add"),
    "cust_add": _handler("customers:add", "customers:update"),
    "cust_update": _handler("customers:update", "customers:delete"),
    "cust_delete": _handler("customers:delete", "customers:getStatement"),
    "cust_statement": _handler(
        "customers:getStatement", "customers:recordPayment"
    ),
    "cust_pay": _handler("customers:recordPayment", "customers:deletePayment"),
    "cust_del_pay": _handler("customers:deletePayment", "backup:createManual"),
}

SQL = {
    "insert_cashbox": _find_sql(_TOP, "INSERT INTO cashbox_transactions"),
    "insert_audit": _find_sql(_TOP, "INSERT INTO audit_log"),
    "session_active": _find_sql(
        _TOP, "SELECT is_active FROM users WHERE id = ?"
    ),
    "settings_get": _find_sql(_TOP, "SELECT value FROM settings WHERE key = ?"),
    "settings_upsert_lock": _find_sql(
        _TOP, "INSERT INTO settings (key, value)", "ON CONFLICT"
    ),
    "user_count": _find_sql(_S["auth_status"], "SELECT COUNT(*) AS count FROM users"),
    "insert_owner": _find_sql(_S["setup_owner"], "INSERT INTO users", "'owner'"),
    "user_by_name": _find_sql(_S["login"], "WHERE LOWER(username) = LOWER(?)"),
    "user_by_id": _find_sql(_S["change_pw"], "SELECT * FROM users WHERE id = ?"),
    "update_pw": _find_sql(
        _S["change_pw"], "UPDATE users SET password_hash = ? WHERE id = ?"
    ),
    "users_list": _find_sql(_S["users_list"], "FROM users", "ORDER BY id ASC"),
    "insert_user": _find_sql(_S["users_create"], "INSERT INTO users"),
    "user_target": _find_sql(
        _S["users_set_active"], "SELECT id, username, display_name, role, is_active FROM users WHERE id = ?"
    ),
    "update_user_active": _find_sql(
        _S["users_set_active"], "UPDATE users SET is_active = ? WHERE id = ?"
    ),
    "audit_get": _find_sql(_S["audit_log"], "FROM audit_log", "LIMIT ?"),
    "settings_all": "SELECT key, value FROM settings",
    "settings_upsert": _find_sql(
        _S["settings_update"], "INSERT INTO settings (key, value)", "ON CONFLICT"
    ),
    # medicines
    "med_getall_raw": _find_sql(_S["med_getall"], "AS expired_quantity"),
    "med_dup_barcode": _find_sql(
        _S["med_add"], "SELECT id FROM medicines WHERE barcode = ?"
    ),
    "med_insert": _find_sql(_S["med_add"], "INSERT INTO medicines"),
    "med_import_existing": _find_sql(
        _S["med_import"], "SELECT id, name, barcode", "FROM medicines"
    ),
    "med_import_insert": _find_sql(_S["med_import"], "INSERT INTO medicines"),
    "med_get": _find_sql(_S["med_delete"], "SELECT id, name FROM medicines WHERE id = ?"),
    "med_usage": _find_sql(_S["med_delete"], "AS batches_count"),
    "med_delete": _find_sql(_S["med_delete"], "DELETE FROM medicines WHERE id = ?"),
    "med_set_archived": _find_sql(
        _S["med_archive"], "UPDATE medicines", "SET is_archived = ?"
    ),
    # sales:complete
    "sale_get_medicine": _find_sql(
        _S["sales_complete"], "SELECT * FROM medicines WHERE id = ?"
    ),
    "sale_get_batches": _find_sql(
        _S["sales_complete"], "FROM batches", "ORDER BY date(expiry_date)"
    ),
    "sale_customer_exists": _find_sql(
        _S["sales_complete"], "SELECT id, name FROM customers WHERE id = ?"
    ),
    "sale_insert": _find_sql(
        _S["sales_complete"],
        "INSERT INTO sales (total, discount, paid_cash, paid_card, customer_id, deferred_amount, paid_wallet, paid_instapay, received_cash)",
    ),
    "sale_insert_item": _find_sql(_S["sales_complete"], "INSERT INTO sale_items"),
    "sale_insert_alloc": _find_sql(
        _S["sales_complete"], "INSERT INTO sale_item_batches"
    ),
    "sale_update_batch": _find_sql(
        _S["sales_complete"], "UPDATE batches", "quantity = quantity -"
    ),
    # sales:return
    "ret_sale": _find_sql(
        _S["sales_return"],
        "SELECT id, total, customer_id, deferred_amount FROM sales WHERE id = ?",
    ),
    "ret_subtotal": _find_sql(
        _S["sales_return"], "SUM(line_total)", "FROM sale_items"
    ),
    "ret_prev_refunded": _find_sql(_S["sales_return"], "SUM(total_refund)"),
    "ret_insert": _find_sql(
        _S["sales_return"], "INSERT INTO sale_returns (sale_id, reason)"
    ),
    "ret_get_item": _find_sql(
        _S["sales_return"], "SELECT * FROM sale_items", "sale_id = ?"
    ),
    "ret_get_allocs": _find_sql(
        _S["sales_return"], "FROM sale_item_batches sib"
    ),
    "ret_insert_item": _find_sql(
        _S["sales_return"], "INSERT INTO sale_return_items"
    ),
    "ret_insert_batch": _find_sql(
        _S["sales_return"], "INSERT INTO sale_return_item_batches"
    ),
    "ret_update_batch": _find_sql(
        _S["sales_return"], "UPDATE batches", "quantity = quantity +"
    ),
    "ret_update_total": _find_sql(
        _S["sales_return"], "UPDATE sale_returns", "total_refund"
    ),
    "sales_getall": _find_sql(_S["sales_getall"], "LEFT JOIN customers"),
    # جولة 2026-12-24 18:12: استعلام التفاصيل صار JOIN
    # بأسماء مؤهلة (si.id) فالإبرة القديمة كسرت حزمة mega
    # كلها عند الاستيراد — حدّث الإبرة لصيغة الاستعلام الحالية.
    "sales_details": _find_sql(
        _S["sales_details"], "FROM sale_items si",
        "ORDER BY si.id ASC"
    ),
    "retdet_sale": _find_sql(
        _S["sales_return_details"], "SELECT s.id, s.total, s.created_at"
    ),
    "retdet_items": _find_sql(
        _S["sales_return_details"], "AS remaining_quantity"
    ),
    # expenses
    "exp_insert": _find_sql(_S["exp_add"], "INSERT INTO expenses"),
    "exp_get": _find_sql(_S["exp_delete"], "SELECT e.id, e.title, e.amount"),
    "exp_delete": _find_sql(_S["exp_delete"], "DELETE FROM expenses"),
    "exp_get_upd": _find_sql(_S["exp_update"], "SELECT id, title, amount, category, notes"),
    "exp_update": _find_sql(_S["exp_update"], "UPDATE expenses"),
    # reports
    "profit_sales": _find_sql(_S["profit"], "COUNT(DISTINCT si.sale_id)"),
    "profit_money": _find_sql(_S["profit"], "AS total_discount"),
    "profit_expenses": _find_sql(_S["profit"], "AS total_expenses"),
    # Final-fixes: inventory-count adjustment value in profit.
    "profit_adjustment": _find_sql(
        _S["profit"], "AS total_inventory_adjustment"
    ),
    "profit_returns": _find_sql(_S["profit"], "AS total_returns"),
    "top_meds": _find_sql(_S["top_meds"], "AS net_qty"),
    "movement": _find_sql(_S["movement"], "AS purchased_qty"),
    "movement_med": _find_sql(
        _S["movement"], "SELECT id, name, barcode", "FROM medicines"
    ),
    "shift_sales": _find_sql(_S["shift"], "AS sales_count"),
    "shift_returns": _find_sql(_S["shift"], "AS returns_count"),
    "shift_payments": _find_sql(_S["shift"], "AS payments_count"),
    "shift_cashbox": _find_sql(_S["shift"], "AS movement_count"),
    "shift_audit": _find_sql(_S["shift"], "AS audit_count"),
    "shift_target": _find_sql(
        _S["shift"], "SELECT id, username, display_name, role"
    ),
    # suppliers / purchases
    "supplier_insert": _find_sql(_S["suppliers"], "INSERT INTO suppliers"),
    "purch_supplier": _find_sql(
        _S["purch_complete"], "SELECT id, name FROM suppliers WHERE id = ?"
    ),
    "purch_medicine": _find_sql(
        _S["purch_complete"], "SELECT id, name, is_archived, strips_per_box, tablets_per_box FROM medicines"
    ),
    "purch_insert": _find_sql(
        _S["purch_complete"],
        "INSERT INTO purchases (", "paid_now", "payment_method",
    ),
    "purch_insert_batch": _find_sql(
        _S["purch_complete"], "INSERT INTO batches"
    ),
    "purch_insert_item": _find_sql(
        _S["purch_complete"], "INSERT INTO purchase_items"
    ),
    "purch_update_price": _find_sql(
        _S["purch_complete"], "UPDATE medicines", "selling_price"
    ),
    "purch_details_purchase": _find_sql(
        _S["purch_details"], "supplier_name", "WHERE p.id = ?"
    ),
    "purch_details_items": _find_sql(
        _S["purch_details"], "batch_number", "WHERE pi.purchase_id = ?"
    ),
    "pret_purchase": _find_sql(
        _S["purch_return"],
        "SELECT id, supplier_id, total, is_opening_stock FROM purchases WHERE id = ?",
    ),
    "pret_insert": _find_sql(
        _S["purch_return"], "INSERT INTO purchase_returns (purchase_id, reason)"
    ),
    "pret_get_item": _find_sql(
        _S["purch_return"], "AS medicine_name", "purchase_items pi"
    ),
    "pret_returned_qty": _find_sql(
        _S["purch_return"], "AS returned_quantity", "purchase_return_items"
    ),
    "pret_get_batch": _find_sql(
        _S["purch_return"], "SELECT * FROM batches WHERE id = ?"
    ),
    "pret_insert_item": _find_sql(
        _S["purch_return"], "INSERT INTO purchase_return_items"
    ),
    "pret_update_batch": _find_sql(
        _S["purch_return"], "UPDATE batches", "quantity >= ?"
    ),
    "pret_update_total": _find_sql(
        _S["purch_return"], "UPDATE purchase_returns", "total_refund"
    ),
    "pretdet_items": _find_sql(
        _S["purch_return_details"], "AS opened_quantity"
    ),
    # inventory
    "inv_get_batch": _find_sql(
        _S["inv_adjust"], "AS medicine_name", "FROM batches b"
    ),
    "inv_insert_count": _find_sql(
        _S["inv_adjust"], "INSERT INTO inventory_counts"
    ),
    "inv_update_batch": _find_sql(
        _S["inv_adjust"], "UPDATE batches", "SET quantity = ?"
    ),
    "inv_batches": _find_sql(_S["inv_batches"], "FROM batches b", "ORDER BY m.name ASC"),
    # treasury
    "treasury_totals": _find_sql(_S["treasury_summary"], "AS total_in"),
    "treasury_today": _find_sql(_S["treasury_summary"], "AS today_in"),
    # customers
    "cust_getall": _find_sql(_S["cust_getall"], "AS balance"),
    "cust_insert": _find_sql(_S["cust_add"], "INSERT INTO customers"),
    "cust_exists": _find_sql(_S["cust_update"], "SELECT id FROM customers WHERE id = ?"),
    "cust_update": _find_sql(_S["cust_update"], "UPDATE customers"),
    "cust_get": _find_sql(_S["cust_delete"], "SELECT id, name FROM customers WHERE id = ?"),
    "cust_sales_count": _find_sql(
        _S["cust_delete"], "SELECT COUNT(*) AS count FROM sales WHERE customer_id = ?"
    ),
    "cust_payments_count": _find_sql(
        _S["cust_delete"],
        "SELECT COUNT(*) AS count FROM customer_payments WHERE customer_id = ?",
    ),
    "cust_delete": _find_sql(_S["cust_delete"], "DELETE FROM customers WHERE id = ?"),
    "stmt_customer": _find_sql(
        _S["cust_statement"], "SELECT id, name, phone, notes, created_at"
    ),
    "stmt_sales": _find_sql(
        _S["cust_statement"], "FROM sales", "customer_id = ?", "ORDER BY created_at ASC"
    ),
    "stmt_payments": _find_sql(
        _S["cust_statement"], "FROM customer_payments", "ORDER BY created_at ASC"
    ),
    "stmt_returns": _find_sql(
        _S["cust_statement"], "AS sale_deferred"
    ),
    "pay_customer": _find_sql(
        _S["cust_pay"], "SELECT id, name FROM customers WHERE id = ?"
    ),
    "pay_insert": _find_sql(_S["cust_pay"], "INSERT INTO customer_payments"),
    "delpay_get": _find_sql(_S["cust_del_pay"], "AS customer_name"),
    "delpay_delete": _find_sql(
        _S["cust_del_pay"], "DELETE FROM customer_payments WHERE id = ?"
    ),
}

# periodFilter(): raw half-open local-midnight bounds
# (performance batch) — mirror salesPeriodBounds in JS.
def period_filter(period, alias):
    """Simulated periodFilter(period, alias) from index.js."""
    from datetime import datetime, timedelta, timezone
    now = datetime.now().astimezone()
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if period == "today":
        start, end = today, today + timedelta(days=1)
    elif period == "week":
        start, end = today - timedelta(days=6), today + timedelta(days=1)
    elif period == "month":
        start = today.replace(day=1)
        end = (start + timedelta(days=32)).replace(day=1)
    elif period == "year":
        start = today.replace(month=1, day=1)
        end = start.replace(year=start.year + 1)
    elif isinstance(period, dict) and period.get("from") and period.get("to"):
        f = [int(x) for x in period["from"].split("-")]
        t = [int(x) for x in period["to"].split("-")]
        tz = now.tzinfo
        start = datetime(f[0], f[1], f[2], tzinfo=tz)
        end = datetime(t[0], t[1], t[2], tzinfo=tz) + timedelta(days=1)
    else:
        return ""
    fmt = lambda d: d.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    return (f"AND {alias}.created_at >= '{fmt(start)}' "
            f"AND {alias}.created_at < '{fmt(end)}'")


# Backup constants extracted from index.js.
BACKUP_CORE_TABLES = re.search(
    r"const BACKUP_CORE_TABLES = \[(.*?)\];", INDEX_JS, re.S
).group(1)
BACKUP_CORE_TABLES = re.findall(r"'(\w+)'", BACKUP_CORE_TABLES)

_req_block = re.search(
    r"const BACKUP_REQUIRED_COLUMNS = \{(.*?)\};", INDEX_JS, re.S
).group(1)
BACKUP_REQUIRED_COLUMNS = {}
for _m in re.finditer(r"(\w+): \[([^\]]*)\]", _req_block):
    BACKUP_REQUIRED_COLUMNS[_m.group(1)] = re.findall(r"'([\w.]+)'", _m.group(2))
for _t in list(BACKUP_REQUIRED_COLUMNS):
    BACKUP_REQUIRED_COLUMNS[_t] = [
        c.split(".")[-1] for c in BACKUP_REQUIRED_COLUMNS[_t]
    ]

SETTINGS_KEYS = [
    "pharmacy_name", "pharmacy_address", "pharmacy_phone",
    "pharmacy_logo_text", "receipt_footer", "low_stock_default",
    "expiry_alert_days", "backup_reminder",
]
SETTINGS_DEFAULTS = {
    "pharmacy_name": "", "pharmacy_address": "", "pharmacy_phone": "",
    "pharmacy_logo_text": "", "receipt_footer": "",
    "low_stock_default": "", "expiry_alert_days": "30",
    "backup_reminder": "1",
}
SETTINGS_INTEGER_KEYS = ["low_stock_default", "expiry_alert_days"]

SHIFT_PERMISSIONS = [
    "medicines:view", "sales:create", "sales:view", "sales:return",
    "suppliers:view", "purchases:create", "purchases:view",
    "customers:view", "requests:view", "treasury:manual",
]
ALL_PERMISSIONS = [
    "medicines:view", "medicines:add", "medicines:delete",
    "medicines:archive", "sales:create", "sales:view", "sales:return",
    "suppliers:view", "suppliers:add", "purchases:create",
    "purchases:view", "purchases:return", "expenses:view",
    "expenses:add", "expenses:manage", "reports:view",
    "treasury:view", "treasury:manual", "inventory:adjust",
    "users:manage", "audit:view", "backup:manage",
    "settings:manage", "customers:view", "customers:manage",
]
ROLE_PERMISSIONS = {
    "owner": ALL_PERMISSIONS,
    "morning": SHIFT_PERMISSIONS,
    "evening": SHIFT_PERMISSIONS,
}


# ---------------------------------------------------------------------------
# Schema builder — simulates database.js on a fresh connection
# ---------------------------------------------------------------------------

def build_schema(conn, skip_sales_money_columns=False):
    """Apply database.js: CREATE blocks, guarded ALTERs, user_version.

    skip_sales_money_columns exists only to *craft* defective backup
    files for the restore tests (a pre-6C/6E schema); production
    database.js never skips them.
    """
    # 1. Every CREATE TABLE / CREATE INDEX block (backtick templates
    #    and the one single-quoted CREATE INDEX statement).
    blocks = re.findall(r"`([^`]*)`", DATABASE_JS, re.S)
    blocks += re.findall(r"'((?:[^'\\]|\\.)*)'", DATABASE_JS)
    deferred_blocks = []
    for block in blocks:
        if "CREATE TABLE" in block or "CREATE INDEX" in block:
            # idx_sales_customer is created in database.js AFTER the
            # sales customer_id ALTER, so it must run after step 2.
            if "idx_sales_customer" in block:
                deferred_blocks.append(block)
            else:
                conn.executescript(block)

    # 2. Guarded ALTER TABLE ... ADD COLUMN migrations, in source
    #    order, each applied only when a fresh PRAGMA shows the
    #    column missing (exactly the production guard pattern,
    #    including the duplicated unit_cost/cost_recorded guards).
    skip = (
        {
            ("sales", "discount"), ("sales", "paid_cash"),
            ("sales", "paid_card"), ("sales", "customer_id"),
            ("sales", "deferred_amount"),
        }
        if skip_sales_money_columns
        else set()
    )
    for m in re.finditer(
        # v2.7.1: quoted DEFAULT (payment_method) in the ALTER.
        r"ALTER TABLE\s+(\w+)\s+ADD COLUMN\s+(\w+)((?:[^'`;\"]|(?<=DEFAULT )'[^']*')*)", DATABASE_JS
    ):
        table, column, rest = m.group(1), m.group(2), m.group(3)
        if (table, column) in skip:
            continue
        present = [
            r[1] for r in conn.execute(f"PRAGMA table_info({table})")
        ]
        if column not in present:
            conn.execute(
                f"ALTER TABLE {table} ADD COLUMN {column} "
                + rest.strip()
            )

    # 2a. Bonus pooled-cost columns are added through the
    # guarded bonusAddColumn helper in database.js.
    for m in re.finditer(
        r"(?:bonusAddColumn|groupAAddColumn|groupCAddColumn)\(\s*'(\w+)',\s*'(\w+)',\s*"
        r"'([^']*)'\s*\)",
        DATABASE_JS,
    ):
        table, column, definition = m.groups()
        present = [
            r[1] for r in conn.execute(f"PRAGMA table_info({table})")
        ]
        if column not in present:
            conn.execute(
                f"ALTER TABLE {table} ADD COLUMN {column} "
                + definition
            )

    # Purchase-return split columns are added in database.js
    # through concatenated ALTER strings; mirror them here.
    for column, definition in [
        ("due_offset", "REAL NOT NULL DEFAULT 0"),
        ("cash_refund", "REAL NOT NULL DEFAULT 0"),
        ("refund_method", "TEXT"),
        ("card_refund", "REAL NOT NULL DEFAULT 0"),
        ("wallet_refund", "REAL NOT NULL DEFAULT 0"),
        ("instapay_refund", "REAL NOT NULL DEFAULT 0"),
    ]:
        present = [
            r[1] for r in conn.execute(
                "PRAGMA table_info(purchase_returns)")
        ]
        if column not in present:
            conn.execute(
                "ALTER TABLE purchase_returns ADD COLUMN "
                + column + " " + definition
            )

    # Group C loop-added columns (shift closing method stamps
    # and document executor names) mirror database.js loops.
    for table, column, definition in [
        ("shift_closings", "card_total_cents", "INTEGER"),
        ("shift_closings", "card_count", "INTEGER"),
        ("shift_closings", "wallet_total_cents", "INTEGER"),
        ("shift_closings", "wallet_count", "INTEGER"),
        ("shift_closings", "instapay_total_cents", "INTEGER"),
        ("shift_closings", "instapay_count", "INTEGER"),
        ("sales", "executor_name", "TEXT"),
        ("purchases", "executor_name", "TEXT"),
        ("customer_payments", "executor_name", "TEXT"),
    ]:
        present = [
            r[1] for r in conn.execute(
                f"PRAGMA table_info({table})")
        ]
        if column not in present:
            conn.execute(
                f"ALTER TABLE {table} ADD COLUMN {column} "
                + definition
            )

    # 2b. The deferred CREATE INDEX (needs the ALTERed column) —
    #    skipped too when crafting a pre-6E defective schema.
    if not skip_sales_money_columns:
        for block in deferred_blocks:
            conn.executescript(block)

    # 3. created_by columns (built dynamically in database.js).
    created_by_tables = re.search(
        r"const createdByTables = \[(.*?)\];", DATABASE_JS, re.S
    ).group(1)
    for table in re.findall(r"'(\w+)'", created_by_tables):
        present = [
            r[1] for r in conn.execute(f"PRAGMA table_info({table})")
        ]
        if "created_by" not in present:
            conn.execute(
                f"ALTER TABLE {table} ADD COLUMN created_by INTEGER"
            )

    # 4. Schema version.
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version < SUPPORTED_USER_VERSION:
        conn.execute(
            f"PRAGMA user_version = {SUPPORTED_USER_VERSION}")
    conn.commit()


def startup_check(conn):
    """database.js startup gates: integrity, then schema-version cap.
    Returns an error string, or None when startup would proceed."""
    integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
    if integrity != "ok":
        return f"قاعدة البيانات تالفة ({integrity})"
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version > SUPPORTED_USER_VERSION:
        return (
            f"قاعدة البيانات من إصدار أحدث (user_version={version})"
        )
    return None


# ---------------------------------------------------------------------------
# Check framework
# ---------------------------------------------------------------------------

class Checks:
    def __init__(self, name):
        self.name = name
        self.passed = 0
        self.failed = 0
        self.failures = []

    def check(self, label, condition, detail=""):
        if condition:
            self.passed += 1
        else:
            self.failed += 1
            msg = f"FAIL: {label}" + (f" — {detail}" if detail else "")
            self.failures.append(msg)
            print("  " + msg)

    def eq(self, label, actual, expected):
        self.check(label, actual == expected, f"expected {expected!r}, got {actual!r}")

    def money(self, label, actual, expected):
        ok = (
            actual is not None
            and abs(round(float(actual), 2) - round(float(expected), 2)) < 0.004
        )
        self.check(label, ok, f"expected {expected!r}, got {actual!r}")

    def raises(self, label, fn, *args, **kwargs):
        try:
            fn(*args, **kwargs)
        except SimError:
            self.passed += 1
            return
        except Exception as exc:  # wrong failure mode = a real problem
            self.failed += 1
            msg = f"FAIL: {label} — raised {type(exc).__name__}: {exc}"
            self.failures.append(msg)
            print("  " + msg)
            return
        self.failed += 1
        msg = f"FAIL: {label} — no error raised"
        self.failures.append(msg)
        print("  " + msg)

    def finish(self):
        total = self.passed + self.failed
        print(
            f"TOTAL: {total} checks — {self.passed} passed, "
            f"{self.failed} failed [{self.name}]"
        )
        return 1 if self.failed else 0


# ---------------------------------------------------------------------------
# Sim — simulated main process (session + handlers)
# ---------------------------------------------------------------------------

class Sim:
    def __init__(self, db_path, migrate=True):
        self.db_path = Path(db_path)
        self.backups_dir = self.db_path.parent / "backups"
        self.backups_dir.mkdir(parents=True, exist_ok=True)
        self.conn = None
        self.current_user = None
        self._open(migrate=migrate)

    # -- connection lifecycle (mirrors database.js startup) --------
    def _open(self, migrate=True):
        self.conn = sqlite3.connect(str(self.db_path))
        self.conn.row_factory = sqlite3.Row
        self.conn.isolation_level = None  # explicit BEGIN/COMMIT
        self.conn.execute("PRAGMA journal_mode = WAL")
        self.conn.execute("PRAGMA foreign_keys = ON")
        self.conn.execute("PRAGMA synchronous = FULL")
        error = startup_check(self.conn)
        if error:
            raise SimError(error)
        if migrate:
            build_schema(self.conn)

    def close(self):
        if self.conn is not None:
            try:
                self.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            except sqlite3.Error:
                pass
            self.conn.close()
            self.conn = None

    def reopen(self):
        """Simulate an app restart: session dies, DB reopens and
        database.js startup checks + migrations run again."""
        self.close()
        self.current_user = None
        self._open(migrate=True)

    @property
    def today(self):
        return self.conn.execute(
            "SELECT date('now', 'localtime')"
        ).fetchone()[0]

    # -- transaction helper (db.transaction semantics) --------------
    def _tx(self, fn):
        self.conn.execute("BEGIN")
        try:
            result = fn()
        except BaseException:
            self.conn.execute("ROLLBACK")
            raise
        self.conn.execute("COMMIT")
        return result

    # -- session / permissions / audit / cashbox primitives ---------
    def _require_login(self):
        if not self.current_user:
            raise SimError("يجب تسجيل الدخول أولًا")
        row = self.conn.execute(
            SQL["session_active"], (self.current_user["id"],)
        ).fetchone()
        if row is None or row["is_active"] != 1:
            self.current_user = None
            raise SimError(
                "انتهت الجلسة لأن الحساب لم يعد نشطًا، سجل الدخول من جديد"
            )
        return self.current_user

    def _require_permission(self, permission):
        user = self._require_login()
        if permission not in ROLE_PERMISSIONS.get(user["role"], []):
            raise SimError("هذه العملية غير مسموحة لحساب الوردية")
        return user

    def _audit(self, action, entity, entity_id, details, user="__session__"):
        actor = self.current_user if user == "__session__" else user
        self.conn.execute(
            SQL["insert_audit"],
            (
                actor["id"] if actor else None,
                actor["username"] if actor else None,
                action,
                entity,
                entity_id,
                details,
                (actor.get("display_name") or actor.get("username"))
                if actor else None,
                actor.get("role") if actor else None,
            ),
        )

    def _stamp(self, table, row_id):
        if not self.current_user or not row_id:
            return
        self.conn.execute(
            f"UPDATE {table} SET created_by = ? WHERE id = ?",
            (self.current_user["id"], row_id),
        )

    def _cashbox(self, direction, source, reference_id, amount, notes=None):
        cur = self.conn.execute(
            SQL["insert_cashbox"],
            (direction, source, reference_id, amount, notes),
        )
        self._stamp("cashbox_transactions", cur.lastrowid)
        return cur.lastrowid

    # -- auth / users ------------------------------------------------
    @staticmethod
    def _validate_user_fields(data):
        username = (
            data.get("username").strip()
            if isinstance((data or {}).get("username"), str)
            else ""
        )
        display_name = (
            data.get("displayName").strip()
            if isinstance((data or {}).get("displayName"), str)
            else ""
        )
        password = (
            data.get("password")
            if isinstance((data or {}).get("password"), str)
            else ""
        )
        if not username or not display_name or len(password) < 8:
            raise SimError(
                "بيانات المستخدم غير صحيحة: اسم المستخدم والاسم "
                "المعروض مطلوبان وكلمة المرور 8 أحرف على الأقل"
            )
        if len(username) > 50 or len(display_name) > 100 or len(password) > 200:
            raise SimError("بيانات المستخدم غير صحيحة: تجاوز حدود الطول")
        return username, display_name, password

    def _public_user(self, user):
        if not user:
            return None
        return {
            "id": user["id"],
            "username": user["username"],
            "display_name": user["display_name"],
            "role": user["role"],
            "permissions": list(ROLE_PERMISSIONS.get(user["role"], [])),
            "started_at": user.get("startedAt"),
        }

    def auth_status(self):
        count = self.conn.execute(SQL["user_count"]).fetchone()["count"]
        return {
            "hasUsers": count > 0,
            "currentUser": self._public_user(self.current_user),
        }

    def setup_owner(self, data):
        count = self.conn.execute(SQL["user_count"]).fetchone()["count"]
        if count > 0:
            raise SimError("تم إعداد حساب المالك من قبل")
        username, display_name, password = self._validate_user_fields(data)
        cur = self.conn.execute(
            SQL["insert_owner"],
            # v2.8.0: security question/answer bindings (NULL =
            # set later from Settings, as in production).
            (username, display_name, hash_password(password),
             None, None),
        )
        owner = {
            "id": cur.lastrowid,
            "username": username,
            "display_name": display_name,
            "role": "owner",
            "startedAt": iso_now(),
        }
        self._audit(
            "setup_owner", "users", owner["id"],
            "إعداد حساب المالك لأول مرة", user=owner,
        )
        return {"success": True, "user": self._public_user(owner)}

    def _login_lock_key(self, username):
        # Mirror: lock key is a SHA-256 fingerprint of the
        # normalized username, never the typed text (a password
        # typed in the username field must not be stored in
        # plaintext), and case variants share one account lock.
        normalized = str(username).strip().lower()
        return "login_lock:" + hashlib.sha256(
            normalized.encode("utf-8")).hexdigest()

    def _read_login_lock(self, username):
        try:
            row = self.conn.execute(
                SQL["settings_get"], (self._login_lock_key(username),)
            ).fetchone()
            if not row or not row["value"]:
                return {"failures": 0, "lockedUntil": 0, "day": None}
            parsed = json.loads(row["value"])
            return {
                "failures": int(parsed.get("failures") or 0),
                "lockedUntil": int(parsed.get("lockedUntil") or 0),
                "day": parsed.get("day")
                if isinstance(parsed.get("day"), str) else None,
            }
        except Exception:
            return {"failures": 0, "lockedUntil": 0, "day": None}

    def _password_attempt_state(self, state, now):
        day = datetime.fromtimestamp(now / 1000).strftime("%Y-%m-%d")
        if not state or (state.get("day") and state["day"] != day):
            return {"failures": 0, "lockedUntil": 0, "day": day}
        return {
            "failures": max(0, int(state.get("failures") or 0)),
            "lockedUntil": max(0, int(state.get("lockedUntil") or 0)),
            "day": day,
        }

    def _password_lock_until(self, failures, now):
        if failures >= LOGIN_DAILY_MAX_FAILURES:
            local = datetime.fromtimestamp(now / 1000)
            midnight = datetime.combine(
                local.date() + timedelta(days=1),
                dtime.min,
            )
            return int(midnight.timestamp() * 1000)
        lock_ms = LOGIN_LOCK_TIERS.get(failures)
        return now + lock_ms if lock_ms else 0

    def _password_lock_message(self, state, now):
        if state["failures"] >= LOGIN_DAILY_MAX_FAILURES:
            return ("وصلت محاولات كلمة المرور لحد النهارده؛ "
                    "جرّب بكرة من جديد")
        minutes = max(1, math.ceil((state["lockedUntil"] - now) / 60000))
        return ("محاولات دخول فاشلة كثيرة؛ انتظر نحو "
                f"{minutes} دقيقة ثم حاول من جديد")

    def _write_login_lock(self, username, state):
        key = self._login_lock_key(username)
        if not state or not state.get("failures", 0) > 0:
            self.conn.execute(
                "DELETE FROM settings WHERE key = ?", (key,)
            )
            return
        self.conn.execute(
            SQL["settings_upsert_lock"], (key, json.dumps(state))
        )

    def login(self, data):
        username = (
            data.get("username").strip()
            if isinstance((data or {}).get("username"), str)
            else ""
        )
        password = (
            data.get("password")
            if isinstance((data or {}).get("password"), str)
            else ""
        )
        if not username or not password:
            raise SimError("اسم المستخدم وكلمة المرور مطلوبان")
        user = self.conn.execute(
            SQL["user_by_name"], (username, username)
        ).fetchone()
        audit_actor = (
            {"id": user["id"], "username": user["username"]}
            if user
            else {"id": None, "username": None}
        )
        login_now = now_ms()
        attempt = self._password_attempt_state(
            self._read_login_lock(username), login_now)
        if attempt["lockedUntil"] > login_now:
            self._audit(
                "login_locked", "users",
                user["id"] if user else None,
                ("محاولة دخول أثناء قفل الحساب مؤقتًا: "
                 + user["username"]) if user else
                "محاولة دخول أثناء القفل المؤقت باسم غير موجود",
                user=audit_actor,
            )
            raise SimError(
                self._password_lock_message(attempt, login_now))
        if user:
            password_ok = verify_password(password, user["password_hash"])
        else:
            verify_password(password, DUMMY_PASSWORD_HASH)
            password_ok = False
        if not password_ok:
            failures = attempt["failures"] + 1
            self._write_login_lock(
                username,
                {
                    "failures": failures,
                    "lockedUntil": self._password_lock_until(
                        failures, login_now),
                    "day": attempt["day"],
                },
            )
            self._audit(
                "login_failed", "users",
                user["id"] if user else None,
                (f"محاولة دخول فاشلة ({failures}): "
                 + user["username"]) if user else
                f"محاولة دخول فاشلة ({failures}) باسم غير موجود",
                user=audit_actor,
            )
            raise SimError("اسم المستخدم أو كلمة المرور غير صحيحة")
        self._write_login_lock(username, None)
        if user["is_active"] != 1:
            raise SimError("هذا الحساب معطّل، راجع مالك النظام")
        self.current_user = {
            "id": user["id"],
            "username": user["username"],
            "display_name": user["display_name"],
            "role": user["role"],
            "startedAt": iso_now(),
        }
        self._audit("login", "users", user["id"], "تسجيل دخول")
        return self._public_user(self.current_user)

    def logout(self):
        # Mirror: session clears even if the audit write fails.
        try:
            if self.current_user:
                self._audit(
                    "logout", "users", self.current_user["id"],
                    "تسجيل خروج"
                )
        except Exception:
            pass
        finally:
            self.current_user = None
        return {"success": True}

    def change_password(self, data):
        user = self._require_login()
        if (
            not isinstance((data or {}).get("currentPassword"), str)
            or not isinstance((data or {}).get("newPassword"), str)
            or len(data["newPassword"]) < 8
        ):
            raise SimError("بيانات كلمة المرور غير صحيحة")
        row = self.conn.execute(
            SQL["user_by_id"], (user["id"],)
        ).fetchone()
        if not row or not verify_password(
            data["currentPassword"], row["password_hash"]
        ):
            raise SimError("كلمة المرور الحالية غير صحيحة")
        self.conn.execute(
            SQL["update_pw"],
            (hash_password(data["newPassword"]), user["id"]),
        )
        self._audit(
            "change_password", "users", user["id"], "تغيير كلمة المرور الخاصة"
        )
        return {"success": True}

    def users_list(self):
        self._require_permission("users:manage")
        return [
            dict(r)
            for r in self.conn.execute(SQL["users_list"]).fetchall()
        ]

    def users_create(self, data):
        self._require_permission("users:manage")
        username, display_name, password = self._validate_user_fields(data)
        if not data or data.get("role") not in ("morning", "evening"):
            raise SimError("يمكن إنشاء حسابات ورديات فقط")
        try:
            cur = self.conn.execute(
                SQL["insert_user"],
                (username, display_name, hash_password(password), data["role"]),
            )
        except sqlite3.IntegrityError:
            raise SimError("اسم المستخدم مستخدم من قبل")
        new_id = cur.lastrowid
        self._audit(
            "user_create", "users", new_id,
            f"إنشاء مستخدم وردية: {username} ({data['role']})",
        )
        return {"success": True, "id": new_id}

    def users_set_active(self, data):
        actor = self._require_permission("users:manage")
        if (
            not data
            or not is_int(data.get("id"))
            or data["id"] < 1
            or not isinstance(data.get("isActive"), bool)
        ):
            raise SimError("بيانات تفعيل المستخدم غير صحيحة")
        if data["id"] == actor["id"]:
            raise SimError("لا يمكنك تعطيل حسابك الحالي")
        target = self.conn.execute(
            SQL["user_target"], (data["id"],)
        ).fetchone()
        if not target:
            raise SimError("المستخدم غير موجود")
        if target["role"] == "owner":
            raise SimError("لا يمكن تعطيل حساب المالك")
        cur = self.conn.execute(
            SQL["update_user_active"],
            (1 if data["isActive"] else 0, data["id"]),
        )
        if cur.rowcount != 1:
            raise SimError("المستخدم غير موجود")
        self._audit(
            "user_activate" if data["isActive"] else "user_deactivate",
            "users", data["id"],
            ("تفعيل مستخدم: " if data["isActive"] else "تعطيل مستخدم: ")
            + target["username"],
        )
        return {"success": True}

    def users_reset_password(self, data):
        self._require_permission("users:manage")
        if (
            not data
            or not is_int(data.get("id"))
            or data["id"] < 1
            or not isinstance(data.get("newPassword"), str)
            or len(data["newPassword"]) < 8
        ):
            raise SimError("بيانات إعادة تعيين كلمة المرور غير صحيحة")
        cur = self.conn.execute(
            SQL["update_pw"],
            (hash_password(data["newPassword"]), data["id"]),
        )
        if cur.rowcount != 1:
            raise SimError("المستخدم غير موجود")
        self._audit(
            "user_reset_password", "users", data["id"],
            "إعادة تعيين كلمة مرور مستخدم",
        )
        return {"success": True}

    def audit_get_log(self, limit=None, offset=None):
        self._require_permission("audit:view")
        effective = 100
        if limit is not None:
            if not is_int(limit) or limit < 1:
                raise SimError("حد عدد سجلات العمليات غير صحيح")
            effective = min(limit, 500)
        # 2.19.22 mirror: show-more offset, same filters/order.
        effective_offset = 0
        if offset is not None:
            if not is_int(offset) or offset < 0:
                raise SimError("إزاحة سجل العمليات غير صحيحة")
            effective_offset = offset
        return [
            dict(r)
            for r in self.conn.execute(
                SQL["audit_get"], (effective, effective_offset))
        ]

    # -- settings -----------------------------------------------------
    def read_all_settings(self):
        result = dict(SETTINGS_DEFAULTS)
        for row in self.conn.execute(SQL["settings_all"]):
            if row["key"] in SETTINGS_KEYS:
                result[row["key"]] = (
                    "" if row["value"] is None else str(row["value"])
                )
        return result

    def settings_get_all(self):
        self._require_login()
        return self.read_all_settings()

    def settings_update(self, data):
        self._require_permission("settings:manage")
        if not data or not isinstance(data, dict):
            raise SimError("بيانات الإعدادات غير صحيحة")
        entries = list(data.items())
        if not entries:
            raise SimError("لا توجد إعدادات لحفظها")

        def work():
            for key, raw in entries:
                if key not in SETTINGS_KEYS:
                    raise SimError("مفتاح إعدادات غير مسموح: " + key)
                if raw is not None and not isinstance(
                    raw, (str, int, float, bool)
                ):
                    raise SimError("قيمة الإعداد غير صحيحة: " + key)
                value = "" if raw is None else str(raw).strip()
                if (
                    value != ""
                    and key in SETTINGS_INTEGER_KEYS
                    and (
                        not re.fullmatch(r"\d+", value)
                        or int(value) > 2**53
                    )
                ):
                    raise SimError(
                        "قيمة الإعداد يجب أن تكون عددًا صحيحًا غير سالب: "
                        + key
                    )
                # Final-fixes mirror: numeric settings caps.
                if (
                    key == "expiry_alert_days" and value != ""
                    and int(value) > 3650
                ):
                    raise SimError(
                        "أيام تنبيه قرب انتهاء الصلاحية لا تتجاوز 3650 يومًا"
                    )
                if (
                    key == "low_stock_default" and value != ""
                    and int(value) > 1000000
                ):
                    raise SimError(
                        "الحد الأدنى الافتراضي للمخزون لا يتجاوز 1000000"
                    )
                self.conn.execute(SQL["settings_upsert"], (key, value))
            self._audit(
                "settings_update", "settings", None,
                "تحديث إعدادات: " + ", ".join(k for k, _ in entries),
            )

        self._tx(work)
        return self.read_all_settings()

    # -- medicines ------------------------------------------------------
    def medicines_get_all(self, include_archived=False):
        self._require_permission("medicines:view")
        query = SQL["med_getall_raw"].replace(
            "${includeArchived ? '' : 'WHERE m.is_archived = 0'}",
            "" if include_archived else "WHERE m.is_archived = 0",
        )
        return [dict(r) for r in self.conn.execute(query).fetchall()]

    def medicines_add(self, medicine):
        self._require_permission("medicines:add")
        if (
            not medicine
            or not isinstance(medicine.get("name"), str)
            or not medicine["name"].strip()
            or not is_num(medicine.get("selling_price"))
            or medicine["selling_price"] <= 0
        ):
            raise SimError("بيانات الدواء غير صحيحة")
        barcode = (
            medicine["barcode"].strip() or None
            if isinstance(medicine.get("barcode"), str)
            else None
        )
        # Final-fixes mirror: selling price rounded to 2dp and
        # capped at 1e9, as in production medicines:add.
        selling_price = js_round2(medicine["selling_price"])
        if selling_price > 1e9:
            raise SimError("سعر البيع أكبر من الحد المعقول (مليار)")
        min_stock = medicine.get("min_stock", 10)
        if not is_int(min_stock) or min_stock < 0:
            raise SimError("الحد الأدنى للمخزون غير صحيح")
        if barcode is not None:
            dup = self.conn.execute(
                SQL["med_dup_barcode"], (barcode,)
            ).fetchone()
            if dup:
                raise SimError("هذا الباركود مسجل مسبقًا لدواء آخر")
        try:
            cur = self.conn.execute(
                SQL["med_insert"],
                (
                    medicine["name"].strip(),
                    (medicine.get("arabic_name") or None),
                    barcode,
                    selling_price,
                    min_stock,
                ),
            )
        except sqlite3.IntegrityError:
            raise SimError("هذا الباركود مسجل مسبقًا لدواء آخر")
        new_id = cur.lastrowid
        self._audit(
            "medicine_add", "medicines", new_id,
            "إضافة دواء: " + medicine["name"].strip(),
        )
        return {"id": new_id}

    def medicines_import(self, rows):
        self._require_permission("medicines:add")
        if not isinstance(rows, list):
            raise SimError("بيانات الاستيراد غير صحيحة")
        settings = self.read_all_settings()
        try:
            parsed_default = int(settings["low_stock_default"])
        except (TypeError, ValueError):
            parsed_default = None
        default_min_stock = (
            parsed_default
            if parsed_default is not None and parsed_default >= 0
            else 10
        )
        # 2.14.13 mirror: identity is (name, barcode) pair;
        # different barcode = different item, no-barcode row
        # skips on name alone (no twins on re-import).
        existing_rows = list(
            self.conn.execute(SQL["med_import_existing"]))
        existing_pairs = {
            (r["name"].strip().lower(), r["barcode"] or "")
            for r in existing_rows
        }
        existing_names = {
            r["name"].strip().lower() for r in existing_rows
        }
        existing_barcode_names = {
            r["barcode"]: r["name"].strip().lower()
            for r in existing_rows if r["barcode"]
        }
        seen_pairs = set()
        seen_names = set()
        seen_barcode_names = {}
        errors, skipped_details = [], []
        inserted = 0
        skipped = 0

        def work():
            nonlocal inserted, skipped
            for index, row in enumerate(rows):
                row_number = index + 2
                if not isinstance(row, dict):
                    errors.append({"row": row_number, "reason": "صف غير صالح"})
                    continue
                name = (
                    row["name"].strip()
                    if isinstance(row.get("name"), str)
                    else ""
                )
                if not name:
                    errors.append(
                        {"row": row_number, "reason": "اسم الدواء فارغ"}
                    )
                    continue
                selling = js_number(row.get("selling_price"))
                if selling is None or selling <= 0:
                    errors.append(
                        {"row": row_number, "reason": "سعر البيع مفقود أو غير صحيح"}
                    )
                    continue
                # Final-fixes mirror: import prices rounded to
                # 2dp and capped at 1e9, as in production.
                selling = js_round2(selling)
                if selling > 1e9:
                    errors.append(
                        {"row": row_number, "reason": "سعر البيع أكبر من الحد المعقول (مليار)"}
                    )
                    continue
                purchase_price = 0
                raw_pp = row.get("purchase_price")
                if raw_pp is not None and not (
                    isinstance(raw_pp, str) and not raw_pp.strip()
                ):
                    purchase_price = js_number(raw_pp)
                    if purchase_price is None or purchase_price <= 0:
                        errors.append(
                            {"row": row_number, "reason": "سعر الشراء غير صحيح"}
                        )
                        continue
                    if has_more_than_two_decimals(purchase_price):
                        errors.append(
                            {"row": row_number,
                             "reason": "سعر الشراء مكتوب بأكثر من خانتين "
                                       "عشريتين؛ اكتبه بالقرش في الملف"}
                        )
                        continue
                    purchase_price = js_round2(purchase_price)
                    if purchase_price > 1e9:
                        errors.append(
                            {"row": row_number, "reason": "سعر الشراء أكبر من الحد المعقول (مليار)"}
                        )
                        continue
                min_stock = default_min_stock
                raw_ms = row.get("min_stock")
                if raw_ms is not None and not (
                    isinstance(raw_ms, str) and not raw_ms.strip()
                ):
                    min_stock = js_number(raw_ms)
                    if (
                        min_stock is None
                        or min_stock != int(min_stock)
                        or min_stock < 0
                    ):
                        errors.append(
                            {"row": row_number, "reason": "الحد الأدنى للمخزون غير صحيح"}
                        )
                        continue
                    min_stock = int(min_stock)
                barcode = (
                    row["barcode"].strip() or None
                    if isinstance(row.get("barcode"), str)
                    else None
                )
                name_key = name.strip().lower()
                pair = (name_key, barcode or "")
                if pair in existing_pairs or pair in seen_pairs:
                    skipped += 1
                    skipped_details.append(
                        {"row": row_number, "reason": "نفس الاسم والباركود مسجلان مسبقًا" if barcode else "الاسم مسجل مسبقًا بلا باركود"}
                    )
                    continue
                if barcode is not None:
                    if barcode in existing_barcode_names:
                        skipped += 1
                        skipped_details.append(
                            {"row": row_number, "reason": "الباركود مسجل مسبقًا لدواء باسم مختلف"}
                        )
                        continue
                    if barcode in seen_barcode_names:
                        skipped += 1
                        skipped_details.append(
                            {"row": row_number, "reason": "الباركود مكرر داخل الملف باسم مختلف"}
                        )
                        continue
                elif (name_key in existing_names
                        or name_key in seen_names):
                    skipped += 1
                    skipped_details.append(
                        {"row": row_number, "reason": "الاسم مسجل مسبقًا وصف الاستيراد بلا باركود يميّزه"}
                    )
                    continue
                seen_pairs.add(pair)
                seen_names.add(name_key)
                if barcode is not None:
                    seen_barcode_names[barcode] = name_key
                strips = row.get("strips_per_box")
                tablets = row.get("tablets_per_box")
                self.conn.execute(
                    SQL["med_import_insert"],
                    (
                        name, None, barcode, purchase_price, selling,
                        min_stock,
                        int(strips) if strips not in (None, "") else None,
                        int(tablets) if tablets not in (None, "") else None,
                    ),
                )
                inserted += 1

        self._tx(work)
        self._audit(
            "medicine_import", "medicines", None,
            f"استيراد أدوية من ملف CSV: أُدخل {inserted}، "
            f"تُخطي {skipped}، أخطاء {len(errors)}",
        )
        return {
            "inserted": inserted,
            "skipped": skipped,
            "errors": errors,
            "skippedDetails": skipped_details,
        }

    def medicines_delete(self, med_id):
        self._require_permission("medicines:delete")
        if not is_int(med_id) or med_id < 1:
            raise SimError("رقم الدواء غير صحيح")
        medicine = self.conn.execute(
            SQL["med_get"], (med_id,)
        ).fetchone()
        if not medicine:
            raise SimError("الدواء غير موجود")
        usage = self.conn.execute(
            SQL["med_usage"], (med_id, med_id, med_id, med_id)
        ).fetchone()
        if usage["pending_requests_count"] > 0:
            raise SimError(
                "لا يمكن حذف هذا الدواء نهائيًا لأن له "
                + str(usage["pending_requests_count"])
                + " طلب عميل معلق منتظر وصوله؛ أتمم الطلبات أو ألغها "
                "أولًا من «طلبات العملاء»، أو استخدم الأرشفة بدلًا "
                "من الحذف لإخفائه مع بقاء طلباته مربوطة به."
            )
        if (
            usage["batches_count"] > 0
            or usage["purchase_items_count"] > 0
            or usage["sale_items_count"] > 0
        ):
            raise SimError(
                "لا يمكن حذف هذا الدواء نهائيًا لأنه مرتبط بتعاملات سابقة"
            )
        self.conn.execute(SQL["med_delete"], (med_id,))
        self._audit(
            "medicine_delete", "medicines", med_id,
            "حذف دواء نهائيًا: " + medicine["name"],
        )
        return {"success": True}

    def medicines_set_archived(self, data):
        self._require_permission("medicines:archive")
        if (
            not data
            or not is_int(data.get("id"))
            or data["id"] < 1
            or not isinstance(data.get("archived"), bool)
        ):
            raise SimError("بيانات الأرشفة غير صحيحة")
        cur = self.conn.execute(
            SQL["med_set_archived"],
            (1 if data["archived"] else 0, data["id"]),
        )
        if cur.rowcount != 1:
            raise SimError("الدواء غير موجود")
        self._audit(
            "medicine_archive" if data["archived"] else "medicine_unarchive",
            "medicines", data["id"],
            "أرشفة دواء" if data["archived"] else "إلغاء أرشفة دواء",
        )
        return {
            "success": True,
            "id": data["id"],
            "is_archived": 1 if data["archived"] else 0,
        }

    # -- suppliers ------------------------------------------------------
    def suppliers_add(self, supplier):
        self._require_permission("suppliers:add")
        if (
            not supplier
            or not isinstance(supplier.get("name"), str)
            or not supplier["name"].strip()
        ):
            raise SimError("اسم المورد مطلوب")
        cur = self.conn.execute(
            SQL["supplier_insert"],
            (
                supplier["name"].strip(),
                supplier.get("phone"),
                supplier.get("address"),
                supplier.get("notes"),
            ),
        )
        supplier_id = cur.lastrowid
        # Final-fixes mirror: supplier creation is audited.
        self._audit(
            "supplier_add", "suppliers", supplier_id,
            "إضافة مورد: " + supplier["name"].strip(),
        )
        return {"success": True, "id": supplier_id}

    # -- direct seeding helpers (test-only; simulate pre-existing /
    #    legacy stock that predates the purchase handler, e.g.
    #    expired batches — purchases:complete refuses past expiries) --
    def seed_batch(self, medicine_id, batch_number, quantity,
                   purchase_price, selling_price, expiry_date):
        cur = self.conn.execute(
            "INSERT INTO batches (medicine_id, batch_number, quantity,"
            " purchase_price, selling_price, expiry_date)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (
                medicine_id, batch_number, quantity,
                purchase_price, selling_price, expiry_date,
            ),
        )
        return cur.lastrowid

    # -- sales ------------------------------------------------------------
    def sales_complete(self, payload):
        self._require_permission("sales:create")
        items = payload
        discount_in = paid_cash_in = paid_card_in = None
        customer_in = paid_def_in = None
        if isinstance(payload, dict):
            items = payload.get("items")
            discount_in = payload.get("discount")
            paid_cash_in = payload.get("paidCash")
            paid_card_in = payload.get("paidCard")
            customer_in = payload.get("customerId")
            paid_def_in = payload.get("paidDeferred")
        if not isinstance(items, list) or not items:
            raise SimError("الفاتورة فارغة")
        if discount_in is not None and (
            not is_num(discount_in) or discount_in < 0
        ):
            raise SimError("بيانات الخصم غير صحيحة")
        has_split = any(
            v is not None
            for v in (paid_cash_in, paid_card_in, paid_def_in)
        )

        def invalid(v):
            return v is not None and (not is_num(v) or v < 0)

        if has_split and (
            invalid(paid_cash_in) or invalid(paid_card_in)
            or invalid(paid_def_in)
        ):
            raise SimError("بيانات الدفع غير صحيحة")
        if customer_in is not None and (
            not is_int(customer_in) or customer_in < 1
        ):
            raise SimError("بيانات العميل غير صحيحة")

        merged, by_id = [], {}
        for item in items:
            if (
                not isinstance(item, dict)
                or not is_int(item.get("id"))
                or item["id"] < 1
                or not is_int(item.get("quantity"))
                or item["quantity"] < 1
            ):
                raise SimError("بيانات الصنف أو الكمية غير صحيحة")
            if item["id"] in by_id:
                by_id[item["id"]]["quantity"] += item["quantity"]
            else:
                copy = {"id": item["id"], "quantity": item["quantity"]}
                by_id[item["id"]] = copy
                merged.append(copy)
        items = merged

        def work():
            total = 0.0
            details = []
            for item in items:
                medicine = self.conn.execute(
                    SQL["sale_get_medicine"], (item["id"],)
                ).fetchone()
                if not medicine:
                    raise SimError("الدواء غير موجود")
                if medicine["is_archived"]:
                    raise SimError(
                        f"الدواء «{medicine['name']}» مؤرشف ولا يمكن بيعه"
                    )
                if medicine["selling_price"] <= 0:
                    raise SimError(
                        f"لا يمكن بيع «{medicine['name']}» لأن سعر بيعه "
                        "غير محدد أو صفر؛ حدّد سعر بيع أكبر من صفر"
                    )
                batches = self.conn.execute(
                    SQL["sale_get_batches"], (medicine["id"],)
                ).fetchall()
                available = sum(b["quantity"] for b in batches)
                if available < item["quantity"]:
                    raise SimError(
                        f" الكمية المتاحة من {medicine['name']} غير كافية "
                    )
                remaining = item["quantity"]
                total_cost = 0.0
                allocations = []
                for batch in batches:
                    if remaining == 0:
                        break
                    taken = min(batch["quantity"], remaining)
                    allocations.append(
                        {
                            "batchId": batch["id"],
                            "quantity": taken,
                            "unitCost": batch["purchase_price"],
                        }
                    )
                    total_cost += taken * batch["purchase_price"]
                    remaining -= taken
                unit_price = medicine["selling_price"]
                # Final-fixes mirror: each sale line total is
                # rounded to 2dp at completion.
                line_total = js_round2(unit_price * item["quantity"])
                total += line_total
                details.append(
                    {
                        "id": medicine["id"],
                        "name": medicine["name"],
                        "quantity": item["quantity"],
                        "unitCost": total_cost / item["quantity"],
                        "unitPrice": unit_price,
                        "lineTotal": line_total,
                        "allocations": allocations,
                    }
                )
            subtotal = total
            discount = 0 if discount_in is None else js_round2(discount_in)
            if discount > subtotal + 1e-9:
                raise SimError("الخصم أكبر من إجمالي الفاتورة")
            net_total = js_round2(subtotal - discount)
            customer_id = customer_in
            if customer_id is not None:
                customer = self.conn.execute(
                    SQL["sale_customer_exists"], (customer_id,)
                ).fetchone()
                if not customer:
                    raise SimError("العميل غير موجود")
            paid_cash, paid_card, paid_deferred = net_total, 0, 0
            if has_split:
                paid_cash = (
                    0 if paid_cash_in is None else js_round2(paid_cash_in)
                )
                paid_card = (
                    0 if paid_card_in is None else js_round2(paid_card_in)
                )
                paid_deferred = (
                    0 if paid_def_in is None else js_round2(paid_def_in)
                )
                if abs(paid_cash + paid_card + paid_deferred - net_total) > 0.01:
                    raise SimError(
                        "مجموع المدفوع كاش وفيزا وآجل يجب أن يساوي صافي الفاتورة"
                    )
                # Final-fixes mirror: after the tolerance passes,
                # the components are PINNED to the net (cash
                # absorbs the difference; then card; then
                # deferred) so the stored split sums exactly.
                paid_cash = js_round2(net_total - paid_card - paid_deferred)
                if paid_cash < 0:
                    paid_card = js_round2(net_total - paid_deferred)
                    paid_cash = 0
                    if paid_card < 0:
                        paid_deferred = net_total
                        paid_card = 0
            if paid_deferred > 0 and customer_id is None:
                raise SimError("البيع الآجل يتطلب اختيار عميل")
            cur = self.conn.execute(
                SQL["sale_insert"],
                (
                    # v2.7.0: paid_wallet/paid_instapay appended.
                    net_total, discount, paid_cash, paid_card,
                    customer_id, paid_deferred, 0, 0, None,
                ),
            )
            sale_id = cur.lastrowid
            self._stamp("sales", sale_id)
            # Final-fixes mirror: snapshot the customer's name
            # onto the sale at sale time (production UPDATE with
            # a subquery), so later renames do not rewrite it.
            if customer_id is not None:
                self.conn.execute(
                    "UPDATE sales SET customer_name = (SELECT name"
                    " FROM customers WHERE id = ?) WHERE id = ?",
                    (customer_id, sale_id),
                )
            for item in details:
                item_cur = self.conn.execute(
                    SQL["sale_insert_item"],
                    (
                        sale_id, item["id"], item["name"],
                        item["quantity"], item["unitPrice"],
                        item["lineTotal"], item["unitCost"], 1,
                    ),
                )
                sale_item_id = item_cur.lastrowid
                for alloc in item["allocations"]:
                    upd = self.conn.execute(
                        SQL["sale_update_batch"],
                        (alloc["quantity"], alloc["batchId"], alloc["quantity"]),
                    )
                    if upd.rowcount != 1:
                        raise SimError("تعذر تحديث الدفعة")
                    self.conn.execute(
                        SQL["sale_insert_alloc"],
                        (
                            sale_item_id, alloc["batchId"],
                            alloc["quantity"], alloc["unitCost"], 0,
                        ),
                    )
            if paid_cash > 0:
                self._cashbox("in", "sale", sale_id, paid_cash)
            self._audit(
                "sale_create", "sales", sale_id,
                f"فاتورة بيع بإجمالي {net_total}",
            )
            return {
                "saleId": sale_id,
                "total": net_total,
                "subtotal": subtotal,
                "discount": discount,
                "paidCash": paid_cash,
                "paidCard": paid_card,
                "paidDeferred": paid_deferred,
                "customerId": customer_id,
            }

        return self._tx(work)

    def sales_return(self, data):
        self._require_permission("sales:return")
        if (
            not data
            or not is_int(data.get("saleId"))
            or data["saleId"] < 1
            or not isinstance(data.get("items"), list)
            or not data["items"]
        ):
            raise SimError("بيانات المرتجع غير صحيحة")

        def work():
            sale = self.conn.execute(
                SQL["ret_sale"], (data["saleId"],)
            ).fetchone()
            if not sale:
                raise SimError("فاتورة البيع غير موجودة")
            subtotal = self.conn.execute(
                SQL["ret_subtotal"], (data["saleId"],)
            ).fetchone()["subtotal"]
            previously = self.conn.execute(
                SQL["ret_prev_refunded"], (data["saleId"],)
            ).fetchone()["refunded"]
            factor = sale["total"] / subtotal if subtotal > 0 else 1
            # Logic-sim mirror (v1.3.1): production computes the
            # factored line value and the cumulative payment-means
            # split in exact integer cents — float64 rounding
            # drifted a whole cent whenever the exact result fell
            # on a half cent. The float path survives only above
            # the safe limit (net/subtotal over 50,000,000 cents).
            net_cents = math.floor(sale["total"] * 100 + 0.5)
            subtotal_cents = math.floor(subtotal * 100 + 0.5)
            use_cents = (
                0 <= net_cents <= 50000000
                and subtotal_cents <= 50000000
            )
            allowance = max(0.0, js_round2(sale["total"] - previously))
            returned_ids = set()
            total_refund = 0.0
            returned_items = []
            reason = (
                data["reason"].strip() or None
                if isinstance(data.get("reason"), str)
                else None
            )
            ret_cur = self.conn.execute(
                SQL["ret_insert"], (data["saleId"], reason)
            )
            return_id = ret_cur.lastrowid
            for item in data["items"]:
                if (
                    not isinstance(item, dict)
                    or not is_int(item.get("saleItemId"))
                    or item["saleItemId"] < 1
                    or not is_int(item.get("quantity"))
                    or item["quantity"] < 1
                    or item["saleItemId"] in returned_ids
                ):
                    raise SimError("بيانات صنف المرتجع غير صحيحة أو مكررة")
                returned_ids.add(item["saleItemId"])
                sale_item = self.conn.execute(
                    SQL["ret_get_item"], (item["saleItemId"], data["saleId"])
                ).fetchone()
                if not sale_item:
                    raise SimError("الصنف غير موجود في فاتورة البيع")
                allocations = self.conn.execute(
                    SQL["ret_get_allocs"], (sale_item["id"],)
                ).fetchall()
                if not allocations or sum(
                    a["quantity"] for a in allocations
                ) != sale_item["quantity"]:
                    raise SimError(
                        "لا يمكن إرجاع هذا الصنف لعدم وجود بيانات التشغيلات الأصلية"
                    )
                available = sum(
                    a["remaining_quantity"] for a in allocations
                )
                if item["quantity"] > available:
                    raise SimError(
                        f" الكمية المرتجعة أكبر من الكمية المتبقية من {sale_item['medicine_name']}"
                    )
                gross = item["quantity"] * sale_item["unit_price"]
                if use_cents and subtotal_cents > 0:
                    gross_cents = math.floor(gross * 100 + 0.5)
                    factored = (
                        (2 * gross_cents * net_cents + subtotal_cents)
                        // (2 * subtotal_cents)
                    ) / 100
                else:
                    factored = js_round2(gross * factor)
                line_total = max(0.0, min(factored, allowance))
                allowance = js_round2(allowance - line_total)
                returned_items.append(
                    {
                        "medicine_name": sale_item["medicine_name"],
                        "quantity": item["quantity"],
                        "unit_price": sale_item["unit_price"],
                        "line_total": line_total,
                    }
                )
                ri_cur = self.conn.execute(
                    SQL["ret_insert_item"],
                    (
                        return_id, sale_item["id"], item["quantity"],
                        sale_item["unit_price"], line_total,
                        sale_item["unit"],
                    ),
                )
                return_item_id = ri_cur.lastrowid
                remaining = item["quantity"]
                for alloc in allocations:
                    if remaining == 0:
                        break
                    can = min(alloc["remaining_quantity"], remaining)
                    if can <= 0:
                        continue
                    upd = self.conn.execute(
                        SQL["ret_update_batch"], (can, alloc["batch_id"])
                    )
                    if upd.rowcount != 1:
                        raise SimError("تعذر إعادة الكمية للمخزون")
                    self.conn.execute(
                        SQL["ret_insert_batch"],
                        (
                            return_item_id, alloc["batch_id"],
                            can, alloc["unit_cost"], 0,
                        ),
                    )
                    remaining -= can
                if remaining != 0:
                    raise SimError("تعذر توزيع كمية المرتجع على التشغيلات")
                total_refund += line_total
            # Logic-sim mirror (v1.3.1): the refund total is
            # rounded to 2dp before the split and storage (the
            # float sum of rounded lines stored sub-cent dust).
            total_refund = js_round2(total_refund)
            # Final-fixes mirror: split the refund across the
            # original invoice's payment means with cumulative
            # rounding and STORE it on the return row; the
            # deferred part is capped at the customer's current
            # outstanding debt (from stored credits), the excess
            # becoming cash. Only the cash part leaves the drawer.
            sale_payment = self.conn.execute(
                "SELECT discount, paid_cash, paid_card, paid_wallet, paid_instapay FROM sales"
                " WHERE id = ?",
                (data["saleId"],),
            ).fetchone()
            net_total = sale["total"]
            deferred_gross_cents = None
            if use_cents:
                previously_cents = math.floor(previously * 100 + 0.5)
                total_cents = math.floor(total_refund * 100 + 0.5)
                card_cents_total = math.floor(
                    (sale_payment["paid_card"] or 0) * 100 + 0.5
                )
                deferred_cents_total = math.floor(
                    (sale["deferred_amount"] or 0) * 100 + 0.5
                )

                def share_cum(cum, part):
                    if net_cents <= 0 or part <= 0 or cum <= 0:
                        return 0
                    return (2 * cum * part + net_cents) // (2 * net_cents)

                card_refund_c = (
                    share_cum(previously_cents + total_cents,
                              card_cents_total)
                    - share_cum(previously_cents, card_cents_total)
                )
                deferred_gross_c = (
                    share_cum(previously_cents + total_cents,
                              deferred_cents_total)
                    - share_cum(previously_cents, deferred_cents_total)
                )
                cash_part_c = (
                    total_cents - card_refund_c - deferred_gross_c
                )
                if cash_part_c < 0:
                    card_refund_c = max(0, card_refund_c + cash_part_c)
                    cash_part_c = (
                        total_cents - card_refund_c - deferred_gross_c
                    )
                    if cash_part_c < 0:
                        deferred_gross_c = total_cents - card_refund_c
                        cash_part_c = 0
                card_refund = card_refund_c / 100
                deferred_gross = deferred_gross_c / 100
                cash_part = cash_part_c / 100
                deferred_gross_cents = deferred_gross_c
            else:
                card_share = deferred_share = 0.0
                if net_total > 0:
                    card_share = (
                        (sale_payment["paid_card"] or 0) / net_total
                    )
                    deferred_share = (
                        (sale["deferred_amount"] or 0) / net_total
                    )
                card_refund = js_round2(
                    js_round2((previously + total_refund) * card_share)
                    - js_round2(previously * card_share)
                )
                deferred_gross = js_round2(
                    js_round2((previously + total_refund) * deferred_share)
                    - js_round2(previously * deferred_share)
                )
                cash_part = js_round2(
                    total_refund - card_refund - deferred_gross
                )
                if cash_part < 0:
                    card_refund = max(
                        0.0, js_round2(card_refund + cash_part)
                    )
                    cash_part = js_round2(
                        total_refund - card_refund - deferred_gross
                    )
                    if cash_part < 0:
                        deferred_gross = js_round2(
                            total_refund - card_refund
                        )
                        cash_part = 0.0
            deferred_credit = deferred_gross
            if sale["customer_id"]:
                debt = self.conn.execute(
                    "SELECT COALESCE((SELECT SUM(deferred_amount)"
                    " FROM sales WHERE customer_id = ?), 0)"
                    " - COALESCE((SELECT SUM(amount)"
                    " FROM customer_payments WHERE customer_id = ?), 0)"
                    " - COALESCE((SELECT SUM(sr.deferred_credit)"
                    " FROM sale_returns sr"
                    " JOIN sales s ON s.id = sr.sale_id"
                    " WHERE s.customer_id = ?), 0) AS balance",
                    (sale["customer_id"],) * 3,
                ).fetchone()["balance"]
                if deferred_gross_cents is not None:
                    current_debt_cents = math.floor(
                        js_round2(debt) * 100 + 0.5
                    )
                    deferred_credit = max(
                        0, min(deferred_gross_cents, current_debt_cents)
                    ) / 100
                else:
                    deferred_credit = max(
                        0.0, min(deferred_gross, js_round2(debt))
                    )
            cash_refund = js_round2(
                cash_part + (deferred_gross - deferred_credit)
            )
            self.conn.execute(
                SQL["ret_update_total"],
                (
                    total_refund, cash_refund, card_refund,
                    deferred_credit, return_id,
                ),
            )
            self._stamp("sale_returns", return_id)
            if cash_refund > 0:
                self._cashbox("out", "sale_return", return_id, cash_refund)
            self._audit(
                "sale_return", "sale_returns", return_id,
                f"مرتجع بيع لفاتورة {data['saleId']} بمبلغ مسترد {total_refund}",
            )
            return {
                "success": True,
                "returnId": return_id,
                "totalRefund": total_refund,
                "cashRefund": cash_refund,
                "cardRefund": card_refund,
                "deferredRefund": deferred_credit,
                "saleDiscount": sale_payment["discount"] or 0,
                "items": returned_items,
            }

        return self._tx(work)

    def sales_get_all(self):
        self._require_permission("sales:view")
        return [dict(r) for r in self.conn.execute(SQL["sales_getall"])]

    def sales_get_details(self, sale_id):
        self._require_permission("sales:view")
        sale_id = int(sale_id)
        if sale_id < 1:
            raise SimError("رقم الفاتورة غير صحيح")
        return [
            dict(r)
            for r in self.conn.execute(SQL["sales_details"], (sale_id,))
        ]

    def sales_get_return_details(self, sale_id):
        self._require_permission("sales:return")
        if not is_int(sale_id) or sale_id < 1:
            raise SimError("رقم الفاتورة غير صحيح")
        sale = self.conn.execute(
            SQL["retdet_sale"], (sale_id,)
        ).fetchone()
        if not sale:
            raise SimError("فاتورة البيع غير موجودة")
        items = [
            dict(r)
            for r in self.conn.execute(SQL["retdet_items"], (sale_id,))
        ]
        return {"sale": dict(sale), "items": items}

    # -- purchases ---------------------------------------------------------
    def purchases_complete(self, purchase):
        self._require_permission("purchases:create")
        if (
            not purchase
            or not is_int(purchase.get("supplierId"))
            or not isinstance(purchase.get("items"), list)
            or not purchase["items"]
        ):
            raise SimError("بيانات فاتورة الشراء غير صحيحة")
        invoice_number = None
        raw_inv = purchase.get("invoiceNumber")
        if raw_inv is not None and raw_inv != "":
            if not isinstance(raw_inv, str):
                raise SimError("رقم فاتورة المورد غير صحيح")
            invoice_number = raw_inv.strip() or None
            if invoice_number and len(invoice_number) > 50:
                raise SimError("رقم فاتورة المورد أطول من اللازم")

        def work():
            supplier = self.conn.execute(
                SQL["purch_supplier"], (purchase["supplierId"],)
            ).fetchone()
            if not supplier:
                raise SimError("المورد غير موجود")
            total = 0.0
            items = []
            for raw_item in purchase["items"]:
                item = dict(raw_item)
                if (
                    not is_int(item.get("medicineId"))
                    or not is_int(item.get("quantity"))
                    or item["quantity"] < 1
                    or not item.get("batchNumber")
                    or not item.get("expiryDate")
                    or not is_num(item.get("purchasePrice"))
                    or item["purchasePrice"] <= 0
                    or not is_num(item.get("sellingPrice"))
                    or item["sellingPrice"] <= 0
                ):
                    raise SimError("بيانات أحد الأصناف غير صحيحة")
                if not is_valid_future_expiry(
                    item["expiryDate"], self.today
                ):
                    raise SimError(
                        "تاريخ صلاحية أحد الأصناف غير صحيح أو منتهٍ"
                    )
                medicine = self.conn.execute(
                    SQL["purch_medicine"], (item["medicineId"],)
                ).fetchone()
                if not medicine:
                    raise SimError("أحد الأدوية غير موجود")
                if medicine["is_archived"]:
                    raise SimError(
                        f"الدواء «{medicine['name']}» مؤرشف ولا يمكن شراؤه"
                    )
                assert_two_decimals(
                    item["purchasePrice"], "سعر شراء أحد الأصناف")
                item["purchasePrice"] = js_round2(item["purchasePrice"])
                item["sellingPrice"] = js_round2(item["sellingPrice"])
                # Final-fixes mirror: the 1e9 price cap.
                if item["purchasePrice"] > 1e9 or item["sellingPrice"] > 1e9:
                    raise SimError(
                        "أسعار أحد الأصناف أكبر من الحد المعقول (مليار)"
                    )
                item["bonusQuantity"] = item.get(
                    "bonusQuantity", item.get("bonus_quantity", 0))
                if not is_int(item["bonusQuantity"]) or item["bonusQuantity"] < 0:
                    raise SimError("بيانات أحد الأصناف غير صحيحة")
                total += item["quantity"] * item["purchasePrice"]
                items.append(item)
            total = js_round2(total)
            # 2.14.13 mirror: absent paidNow/paymentMethod =
            # paid in full in cash (historical behaviour).
            method = purchase.get("paymentMethod") or "cash"
            if method not in ("cash", "card", "wallet", "instapay"):
                raise SimError("وسيلة الدفع غير صحيحة")
            raw_paid = purchase.get("paidNow")
            if raw_paid is None:
                paid_now = total
            elif not is_num(raw_paid) or raw_paid < 0:
                raise SimError("المبلغ المدفوع الآن غير صحيح")
            else:
                assert_two_decimals(raw_paid, "المبلغ المدفوع الآن")
                paid_now = js_round2(raw_paid)
                if paid_now > total:
                    raise SimError(
                        "المبلغ المدفوع الآن أكبر من إجمالي الفاتورة"
                    )
            cur = self.conn.execute(
                SQL["purch_insert"],
                (
                    purchase["supplierId"], invoice_number, total,
                    purchase.get("notes"), paid_now, method,
                    1 if purchase.get("isOpeningStock") else 0,
                    purchase.get("openingCounterpart"),
                ),
            )
            purchase_id = cur.lastrowid
            self._stamp("purchases", purchase_id)
            for item in items:
                received = item["quantity"] + item["bonusQuantity"]
                pool_cents = item["quantity"] * round(
                    item["purchasePrice"] * 100)
                batch_cur = self.conn.execute(
                    SQL["purch_insert_batch"],
                    (
                        item["medicineId"], item["batchNumber"],
                        received, pool_cents / received / 100,
                        item["sellingPrice"], item["expiryDate"],
                        received, pool_cents,
                    ),
                )
                batch_id = batch_cur.lastrowid
                self.conn.execute(
                    SQL["purch_insert_item"],
                    (
                        purchase_id, item["medicineId"], batch_id,
                        item["quantity"], item["bonusQuantity"],
                        item["purchasePrice"],
                        item["sellingPrice"], item["expiryDate"],
                    ),
                )
                self.conn.execute(
                    SQL["purch_update_price"],
                    (item["sellingPrice"], item["medicineId"]),
                )
            if method == "cash" and paid_now > 0:
                self._cashbox("out", "purchase", purchase_id, paid_now)
            self._audit(
                "purchase_create", "purchases", purchase_id,
                f"فاتورة شراء بإجمالي {total} — المدفوع الآن {paid_now} "
                f"— المستحق للمورد {js_round2(total - paid_now)}",
            )
            return {
                "success": True, "purchaseId": purchase_id,
                "total": total, "paidNow": paid_now,
                "paymentMethod": method,
                "due": js_round2(total - paid_now),
            }

        return self._tx(work)

    def purchases_get_details(self, purchase_id):
        self._require_permission("purchases:view")
        if not is_int(purchase_id) or purchase_id < 1:
            raise SimError("رقم الفاتورة غير صحيح")
        purchase = self.conn.execute(
            SQL["purch_details_purchase"], (purchase_id,)
        ).fetchone()
        if not purchase:
            raise SimError("الفاتورة غير موجودة")
        items = [
            dict(r)
            for r in self.conn.execute(
                SQL["purch_details_items"], (purchase_id,)
            )
        ]
        return {"purchase": dict(purchase), "items": items}

    def purchases_return(self, data):
        self._require_permission("purchases:return")
        if (
            not data
            or not is_int(data.get("purchaseId"))
            or data["purchaseId"] < 1
            or not isinstance(data.get("items"), list)
            or not data["items"]
        ):
            raise SimError("بيانات مرتجع الشراء غير صحيحة")

        def work():
            purchase = self.conn.execute(
                SQL["pret_purchase"], (data["purchaseId"],)
            ).fetchone()
            if not purchase:
                raise SimError("فاتورة الشراء غير موجودة")
            returned_ids = set()
            total_refund = 0.0
            reason = (
                data["reason"].strip() or None
                if isinstance(data.get("reason"), str)
                else None
            )
            ret_cur = self.conn.execute(
                SQL["pret_insert"], (data["purchaseId"], reason)
            )
            return_id = ret_cur.lastrowid
            for item in data["items"]:
                if (
                    not isinstance(item, dict)
                    or not is_int(item.get("purchaseItemId"))
                    or item["purchaseItemId"] < 1
                    or not is_int(item.get("quantity"))
                    or item["quantity"] < 1
                    or item["purchaseItemId"] in returned_ids
                ):
                    raise SimError("بيانات صنف مرتجع الشراء غير صحيحة أو مكررة")
                returned_ids.add(item["purchaseItemId"])
                p_item = self.conn.execute(
                    SQL["pret_get_item"],
                    (item["purchaseItemId"], data["purchaseId"]),
                ).fetchone()
                if not p_item:
                    raise SimError("الصنف غير موجود في فاتورة الشراء")
                already = self.conn.execute(
                    SQL["pret_returned_qty"], (p_item["id"],)
                ).fetchone()["returned_quantity"]
                remaining_qty = (
                    p_item["quantity"] +
                    (p_item["bonus_quantity"] or 0) - already)
                if item["quantity"] > remaining_qty:
                    raise SimError(
                        f"الكمية المرتجعة أكبر من الكمية المتبقية من {p_item['medicine_name']}"
                    )
                batch = self.conn.execute(
                    SQL["pret_get_batch"], (p_item["batch_id"],)
                ).fetchone()
                if not batch:
                    raise SimError("تشغيلة الصنف غير موجودة")
                # 2.19.19 mirror: returnable deducts net sold
                # boxes and every opened box of the same batch
                # whatever its lot remainder — complete returned,
                # partial or consumed (purchaseReturnableQuantity).
                sold_row = self.conn.execute(
                    "SELECT MAX(0, COALESCE((SELECT SUM(quantity) "
                    "FROM sale_item_batches WHERE batch_id = ?), 0) "
                    "- COALESCE((SELECT SUM(quantity) "
                    "FROM sale_return_item_batches "
                    "WHERE batch_id = ?), 0)) AS net_sold, "
                    "(SELECT COUNT(*) FROM opened_stock "
                    "WHERE source_batch_id = ?) "
                    "AS opened_quantity",
                    (p_item["batch_id"],) * 3,
                ).fetchone()
                returnable_qty = max(0, min(
                    remaining_qty
                    - sold_row["net_sold"]
                    - sold_row["opened_quantity"],
                    batch["quantity"],
                ))
                if item["quantity"] > returnable_qty:
                    raise SimError(
                        f"لا يمكن إرجاع {item['quantity']} من "
                        f"{p_item['medicine_name']} للمورد: "
                        f"المتبقي القابل للإرجاع {returnable_qty} فقط"
                    )
                if item["quantity"] > batch["quantity"]:
                    raise SimError(
                        f"لا يمكن إرجاع {item['quantity']} من {p_item['medicine_name']} للمورد"
                    )
                upd = self.conn.execute(
                    SQL["pret_update_batch"],
                    (
                        item["quantity"], p_item["batch_id"],
                        item["quantity"],
                    ),
                )
                if upd.rowcount != 1:
                    raise SimError("تعذر خصم الكمية من التشغيلة")
                # Final-fixes mirror: each purchase-return line
                # is rounded to 2dp.
                line_total = js_round2(
                    item["quantity"] * p_item["purchase_price"]
                )
                self.conn.execute(
                    SQL["pret_insert_item"],
                    (
                        return_id, p_item["id"], p_item["batch_id"],
                        item["quantity"], p_item["purchase_price"],
                        line_total, round(line_total * 100),
                        round(line_total * 100),
                    ),
                )
                total_refund += line_total
            # Final-fixes mirror: the purchase-return total is
            # rounded to 2dp before it is stored and paid in.
            total_refund = js_round2(total_refund)
            # 2.14.13 mirror: offset the invoice due first,
            # excess is cash in. (No supplier payments are
            # modelled in the mega harness; due here is
            # total - paid_now - prior offsets.)
            prow = self.conn.execute(
                "SELECT total, paid_now FROM purchases WHERE id = ?",
                (data["purchaseId"],),
            ).fetchone()
            prior_offset = self.conn.execute(
                "SELECT COALESCE(SUM(due_offset), 0) AS s "
                "FROM purchase_returns WHERE purchase_id = ? "
                "AND id <> ?",
                (data["purchaseId"], return_id),
            ).fetchone()["s"]
            paid_now = (
                prow["total"] if prow["paid_now"] is None
                else prow["paid_now"]
            )
            due_before = max(
                0.0, js_round2(
                    prow["total"] - paid_now - prior_offset)
            )
            due_offset = min(total_refund, due_before)
            cash_refund = js_round2(total_refund - due_offset)
            refund_method = data.get(
                "refund_method", data.get("refundMethod", "cash"))
            if refund_method == "visa":
                refund_method = "card"
            refund_by_method = {
                "cash": 0, "card": 0, "wallet": 0, "instapay": 0}
            refund_by_method[refund_method] = cash_refund
            cash_refund = refund_by_method["cash"]
            self.conn.execute(
                SQL["pret_update_total"],
                (total_refund, due_offset, cash_refund,
                 refund_by_method["card"],
                 refund_by_method["wallet"],
                 refund_by_method["instapay"], refund_method,
                 round(total_refund * 100), 0, 0, return_id),
            )
            self._stamp("purchase_returns", return_id)
            if cash_refund > 0:
                self._cashbox(
                    "in", "purchase_return", return_id, cash_refund
                )
            self._audit(
                "purchase_return", "purchase_returns", return_id,
                f"مرتجع شراء لفاتورة {data['purchaseId']} "
                f"بقيمة {total_refund} — خُصم من مستحق الفاتورة "
                f"{due_offset}، ونقد داخل الدرج {cash_refund}",
            )
            return {
                "success": True,
                "returnId": return_id,
                "totalRefund": total_refund,
                "dueOffset": due_offset,
                "cashRefund": cash_refund,
                "dueAfter": js_round2(due_before - due_offset),
            }

        return self._tx(work)

    def purchases_get_return_details(self, purchase_id):
        self._require_permission("purchases:return")
        if not is_int(purchase_id) or purchase_id < 1:
            raise SimError("رقم الفاتورة غير صحيح")
        purchase = self.conn.execute(
            SQL["purch_details_purchase"], (purchase_id,)
        ).fetchone()
        if not purchase:
            raise SimError("الفاتورة غير موجودة")
        items = [
            dict(r)
            for r in self.conn.execute(
                SQL["pretdet_items"], (purchase_id,)
            )
        ]
        # 2.19.19 mirror of purchaseReturnableQuantity():
        # remaining - net sold boxes - every opened box of
        # the same batch whatever its lot remainder, capped
        # by the batch quantity.
        for item in items:
            item["returnable_quantity"] = max(0, min(
                item["remaining_quantity"]
                - item["net_sold_quantity"]
                - item["opened_quantity"],
                item["batch_quantity"],
            ))
        return {"purchase": dict(purchase), "items": items}

    # -- expenses ------------------------------------------------------------
    def expenses_add(self, expense):
        self._require_permission("expenses:add")
        title = str(expense.get("title") or "").strip()
        if is_num(expense.get("amount")):
            assert_two_decimals(expense["amount"], "مبلغ المصروف")
        try:
            amount = js_round2(float(expense.get("amount")))
        except (TypeError, ValueError, OverflowError):
            # OverflowError: Python floor(±inf) raises where JS
            # Math.round(±inf) returns ±inf — production's
            # Number.isFinite guard rejects it, so funnel it into
            # the same NaN path and let the guard below fire.
            amount = float("nan")
        category = str(expense.get("category") or "").strip()
        notes = str(expense.get("notes") or "").strip()
        method = expense.get("payment_method") or expense.get("paymentMethod") or "cash"
        if method not in ("cash","card","wallet","instapay"):
            raise SimError("وسيلة دفع المصروف غير صحيحة")
        if (
            not title or not category
            or not math.isfinite(amount) or amount <= 0
        ):
            raise SimError("بيانات المصروف غير صحيحة")
        # Human-error fuzz mirror (v1.3.2): the 1e9 money-amount
        # cap, as in production expenses:add.
        if amount > 1e9:
            raise SimError("المبلغ أكبر من الحد المعقول (مليار)")

        def work():
            cur = self.conn.execute(
                SQL["exp_insert"], (title, amount, category, notes, method)
            )
            expense_id = cur.lastrowid
            self._stamp("expenses", expense_id)
            self.conn.execute(
                "INSERT INTO expense_movements (expense_id, direction, amount, payment_method) VALUES (?, 'out', ?, ?)",
                (expense_id, amount, method))
            self._stamp("expense_movements", self.conn.execute("SELECT last_insert_rowid()").fetchone()[0])
            if method == "cash":
                self._cashbox("out", "expense", expense_id, amount, title)
            self._audit(
                "expense_add", "expenses", expense_id,
                f"مصروف: {title} — {amount}",
            )
            return expense_id

        return {"success": True, "id": self._tx(work)}

    def expenses_delete(self, expense_id):
        self._require_permission("expenses:manage")
        expense_id = int(expense_id) if is_num(expense_id) else -1
        if expense_id <= 0:
            raise SimError("رقم المصروف غير صحيح")
        expense = self.conn.execute(
            SQL["exp_get"], (expense_id,)
        ).fetchone()
        if not expense:
            raise SimError("المصروف غير موجود")

        def work():
            cur = self.conn.execute(SQL["exp_delete"], (expense_id,))
            if cur.rowcount == 0:
                raise SimError("المصروف غير موجود")
            method = expense["payment_method"] if "payment_method" in expense.keys() and expense["payment_method"] else "cash"
            self.conn.execute(
                "INSERT INTO expense_movements (expense_id, direction, amount, payment_method) VALUES (?, 'in', ?, ?)",
                (expense_id, expense["amount"], method))
            if method == "cash":
                self._cashbox(
                    "in", "expense_reversal", expense_id,
                    expense["amount"],
                    "عكس مصروف محذوف: " + expense["title"],
                )
            self._audit(
                "expense_delete", "expenses", expense_id,
                f"حذف مصروف: {expense['title']} — {expense['amount']}",
            )

        self._tx(work)
        return {"success": True}

    def expenses_update(self, expense):
        self._require_permission("expenses:manage")
        exp_id = int(expense["id"]) if is_num(expense.get("id")) else -1
        title = str(expense.get("title") or "").strip()
        if is_num(expense.get("amount")):
            assert_two_decimals(expense["amount"], "مبلغ المصروف")
        try:
            amount = js_round2(float(expense.get("amount")))
        except (TypeError, ValueError, OverflowError):
            amount = float("nan")
        category = str(expense.get("category") or "").strip()
        notes = str(expense.get("notes") or "").strip()
        if (
            exp_id <= 0 or not title or not category
            or not math.isfinite(amount) or amount <= 0
        ):
            raise SimError("بيانات المصروف غير صحيحة")
        # Human-error fuzz mirror (v1.3.2): the 1e9 cap.
        if amount > 1e9:
            raise SimError("المبلغ أكبر من الحد المعقول (مليار)")
        existing = self.conn.execute(
            SQL["exp_get_upd"], (exp_id,)
        ).fetchone()
        if not existing:
            raise SimError("المصروف غير موجود")
        old_method = existing["payment_method"] if "payment_method" in existing.keys() and existing["payment_method"] else "cash"
        method = expense.get("payment_method") or expense.get("paymentMethod") or old_method
        if method not in ("cash","card","wallet","instapay"):
            raise SimError("وسيلة دفع المصروف غير صحيحة")

        def work():
            cur = self.conn.execute(
                SQL["exp_update"], (title, amount, category, notes, method, exp_id)
            )
            if cur.rowcount == 0:
                raise SimError("المصروف غير موجود")
            # Logic-sim mirror (v1.3.1): the adjustment difference
            # is rounded to 2dp in production (unrounded float
            # subtraction stored sub-cent dust amounts).
            difference = js_round2(amount - existing["amount"])
            def move(direction, amt, meth):
                self.conn.execute(
                    "INSERT INTO expense_movements (expense_id, direction, amount, payment_method) VALUES (?, ?, ?, ?)",
                    (exp_id, direction, amt, meth))
            if method != old_method:
                move("in", existing["amount"], old_method)
                move("out", amount, method)
                if old_method == "cash":
                    self._cashbox("in", "expense_adjustment", exp_id, existing["amount"], "عكس وسيلة دفع مصروف: " + title)
                if method == "cash":
                    self._cashbox("out", "expense_adjustment", exp_id, amount, "تسوية وسيلة دفع مصروف: " + title)
            elif difference > 0:
                move("out", difference, method)
                if method == "cash":
                    self._cashbox(
                        "out", "expense_adjustment", exp_id, difference,
                        "تسوية زيادة مبلغ مصروف: " + title,
                    )
            elif difference < 0:
                move("in", -difference, method)
                if method == "cash":
                    self._cashbox(
                        "in", "expense_adjustment", exp_id, -difference,
                        "تسوية نقص مبلغ مصروف: " + title,
                    )
            self._audit(
                "expense_update", "expenses", exp_id,
                f"تعديل مصروف: {title} — {amount}",
            )

        self._tx(work)
        return {"success": True}

    # -- inventory -----------------------------------------------------------
    def inventory_adjust(self, data):
        self._require_permission("inventory:adjust")
        if (
            not data
            or not is_int(data.get("batchId"))
            or data["batchId"] < 1
            or not is_int(data.get("countedQuantity"))
            or data["countedQuantity"] < 0
        ):
            raise SimError("بيانات الجرد غير صحيحة")
        reason = (
            data["reason"].strip()
            if isinstance(data.get("reason"), str)
            else ""
        )

        def work():
            batch = self.conn.execute(
                SQL["inv_get_batch"], (data["batchId"],)
            ).fetchone()
            if not batch:
                raise SimError("التشغيلة غير موجودة")
            system_quantity = batch["quantity"]
            difference = data["countedQuantity"] - system_quantity
            if difference != 0 and not reason:
                raise SimError(
                    "سبب التسوية مطلوب عند وجود فرق بين العدد الفعلي وكمية النظام"
                )
            # 2.19.21 stamped value mirror: expired surplus 0.
            expired = self.conn.execute(
                "SELECT date(?) < date('now', 'localtime')",
                (batch["expiry_date"],),
            ).fetchone()[0] == 1
            value_cents = (
                0 if difference > 0 and expired
                else difference * round(batch["purchase_price"] * 100)
            )
            cur = self.conn.execute(
                SQL["inv_insert_count"],
                (
                    batch["medicine_id"], batch["id"],
                    data["countedQuantity"], system_quantity,
                    difference, reason or None, value_cents,
                    batch["expiry_date"],
                ),
            )
            upd = self.conn.execute(
                SQL["inv_update_batch"],
                (data["countedQuantity"], batch["id"]),
            )
            if upd.rowcount != 1:
                raise SimError("تعذر تحديث كمية التشغيلة")
            count_id = cur.lastrowid
            self._stamp("inventory_counts", count_id)
            self._audit(
                "inventory_adjust", "inventory_counts", count_id,
                f"جرد تشغيلة {batch['batch_number']} للدواء "
                f"{batch['medicine_name']}: نظام {system_quantity} / "
                f"فعلي {data['countedQuantity']} / فرق {difference}",
            )
            return {
                "success": True,
                "countId": count_id,
                "medicineName": batch["medicine_name"],
                "systemQuantity": system_quantity,
                "countedQuantity": data["countedQuantity"],
                "difference": difference,
            }

        return self._tx(work)

    def inventory_get_batches(self):
        self._require_permission("inventory:adjust")
        return [dict(r) for r in self.conn.execute(SQL["inv_batches"])]

    # -- treasury --------------------------------------------------------------
    def treasury_get_summary(self):
        self._require_permission("treasury:view")
        totals = self.conn.execute(SQL["treasury_totals"]).fetchone()
        _tb = period_filter("today", "x")
        _bounds = re.findall(r"'([^']+)'", _tb)
        today = self.conn.execute(
            SQL["treasury_today"]
            .replace("${todayBounds[0]}", _bounds[0])
            .replace("${todayBounds[1]}", _bounds[1])
        ).fetchone()
        # Final-fixes mirror: all summary outputs rounded to 2dp.
        return {
            "balance": js_round2(totals["total_in"] - totals["total_out"]),
            "total_in": js_round2(totals["total_in"]),
            "total_out": js_round2(totals["total_out"]),
            "today_in": js_round2(today["today_in"]),
            "today_out": js_round2(today["today_out"]),
            "today_balance": js_round2(today["today_in"] - today["today_out"]),
            "transactions_count": totals["transactions_count"],
        }

    def treasury_add_manual(self, data):
        self._require_permission("treasury:manual")
        if data and is_num(data.get("amount")):
            assert_two_decimals(data["amount"], "مبلغ حركة الخزينة")
        amount = (
            js_round2(data["amount"]) if is_num(data.get("amount"))
            else float("nan")
        )
        if (
            not data
            or data.get("direction") not in ("in", "out")
            or not math.isfinite(amount)
            or amount <= 0
            or not isinstance(data.get("notes"), str)
            or not data["notes"].strip()
        ):
            raise SimError("بيانات حركة الخزينة غير صحيحة")
        # Human-error fuzz mirror (v1.3.2): the 1e9 cap.
        if amount > 1e9:
            raise SimError("المبلغ أكبر من الحد المعقول (مليار)")
        cur = self.conn.execute(
            SQL["insert_cashbox"],
            (data["direction"], "manual", None, amount, data["notes"].strip()),
        )
        tx_id = cur.lastrowid
        self._stamp("cashbox_transactions", tx_id)
        self._audit(
            "treasury_manual", "cashbox_transactions", tx_id,
            "حركة خزينة يدوية "
            + ("قبض" if data["direction"] == "in" else "صرف")
            + f" بمبلغ {amount}: " + data["notes"].strip(),
        )
        return {"success": True, "id": tx_id}

    def raw_cashbox_movements(self):
        """Verification-only query (not a handler): the full ledger."""
        return [
            (r["direction"], r["source"], r["amount"])
            for r in self.conn.execute(
                "SELECT direction, source, amount FROM"
                " cashbox_transactions ORDER BY id ASC"
            )
        ]

    # -- customers -------------------------------------------------------------
    def customers_get_all(self):
        self._require_permission("customers:view")
        return [dict(r) for r in self.conn.execute(SQL["cust_getall"])]

    def customers_add(self, data):
        self._require_permission("customers:view")
        name = (
            data["name"].strip() if isinstance((data or {}).get("name"), str)
            else ""
        )
        phone = (
            data["phone"].strip() or None
            if isinstance((data or {}).get("phone"), str)
            else None
        )
        notes = (
            data["notes"].strip() or None
            if isinstance((data or {}).get("notes"), str)
            else None
        )
        if not name:
            raise SimError("اسم العميل مطلوب")
        cur = self.conn.execute(SQL["cust_insert"], (name, phone, notes))
        customer_id = cur.lastrowid
        self._stamp("customers", customer_id)
        self._audit(
            "customer_add", "customers", customer_id, "إضافة عميل: " + name
        )
        return {"success": True, "id": customer_id}

    def customers_update(self, data):
        self._require_permission("customers:manage")
        name = (
            data["name"].strip() if isinstance((data or {}).get("name"), str)
            else ""
        )
        phone = (
            data["phone"].strip() or None
            if isinstance((data or {}).get("phone"), str)
            else None
        )
        notes = (
            data["notes"].strip() or None
            if isinstance((data or {}).get("notes"), str)
            else None
        )
        if (
            not data or not is_int(data.get("id")) or data["id"] < 1
            or not name
        ):
            raise SimError("بيانات العميل غير صحيحة: الاسم مطلوب")
        existing = self.conn.execute(
            SQL["cust_exists"], (data["id"],)
        ).fetchone()
        if not existing:
            raise SimError("العميل غير موجود")
        self.conn.execute(
            SQL["cust_update"], (name, phone, notes, data["id"])
        )
        self._audit(
            "customer_update", "customers", data["id"],
            "تعديل بيانات عميل: " + name,
        )
        return {"success": True}

    def customers_delete(self, customer_id):
        self._require_permission("customers:manage")
        if not is_int(customer_id) or customer_id < 1:
            raise SimError("رقم العميل غير صحيح")
        customer = self.conn.execute(
            SQL["cust_get"], (customer_id,)
        ).fetchone()
        if not customer:
            raise SimError("العميل غير موجود")
        sales_count = self.conn.execute(
            SQL["cust_sales_count"], (customer_id,)
        ).fetchone()["count"]
        payments_count = self.conn.execute(
            SQL["cust_payments_count"], (customer_id,)
        ).fetchone()["count"]
        if sales_count > 0 or payments_count > 0:
            raise SimError("لا يمكن حذف عميل له فواتير أو دفعات مسجلة")
        self.conn.execute(SQL["cust_delete"], (customer_id,))
        self._audit(
            "customer_delete", "customers", customer_id,
            "حذف عميل: " + customer["name"],
        )
        return {"success": True}

    def customers_get_statement(self, data):
        self._require_permission("customers:view")
        customer_id = (
            data.get("customerId")
            if isinstance(data, dict) and is_int(data.get("customerId"))
            else None
        )
        if customer_id is None or customer_id < 1:
            raise SimError("رقم العميل غير صحيح")
        customer = self.conn.execute(
            SQL["stmt_customer"], (customer_id,)
        ).fetchone()
        if not customer:
            raise SimError("العميل غير موجود")
        sales = self.conn.execute(
            SQL["stmt_sales"], (customer_id,)
        ).fetchall()
        payments = self.conn.execute(
            SQL["stmt_payments"], (customer_id,)
        ).fetchall()
        returns = [
            dict(r)
            for r in self.conn.execute(SQL["stmt_returns"], (customer_id,))
        ]
        # Final-fixes mirror: deferred_credit comes from the
        # STORED column on each return row (written by
        # sales_return at return time, capped at the debt then);
        # the statement no longer derives it cumulatively.
        entries = []
        for sale in sales:
            entries.append(
                {
                    "type": "sale", "id": sale["id"],
                    "created_at": sale["created_at"],
                    "total": sale["total"],
                    "deferred": sale["deferred_amount"],
                    "amount": sale["deferred_amount"],
                }
            )
        for ret in returns:
            entries.append(
                {
                    "type": "return", "id": ret["id"],
                    "sale_id": ret["sale_id"],
                    "created_at": ret["created_at"],
                    "total_refund": ret["total_refund"],
                    "deferred_credit": ret["deferred_credit"],
                    "amount": ret["deferred_credit"],
                }
            )
        for payment in payments:
            entries.append(
                {
                    "type": "payment", "id": payment["id"],
                    "created_at": payment["created_at"],
                    "amount": payment["amount"],
                    "notes": payment["notes"],
                    # v2.7.1: repayment method in the statement.
                    "payment_method":
                        payment["payment_method"] or "cash",
                }
            )
        rank = {"sale": 0, "return": 1, "payment": 2}
        entries.sort(
            key=lambda e: (e["created_at"], rank[e["type"]], e["id"])
        )
        balance = 0.0
        for entry in entries:
            delta = entry["amount"] if entry["type"] == "sale" else -entry["amount"]
            balance = js_round2(balance + delta)
            entry["balance_after"] = balance
        total_deferred = sum(s["deferred_amount"] for s in sales)
        total_paid = sum(p["amount"] for p in payments)
        total_credits = sum(r["deferred_credit"] for r in returns)
        return {
            "customer": dict(customer),
            "entries": entries,
            "balance": balance,
            "totals": {
                "total_deferred": js_round2(total_deferred),
                "total_paid": js_round2(total_paid),
                "return_credits": js_round2(total_credits),
            },
        }

    def customers_record_payment(self, data):
        self._require_permission("customers:view")
        if (
            not data
            or not is_int(data.get("customerId"))
            or data["customerId"] < 1
            or not is_num(data.get("amount"))
            or data["amount"] <= 0
        ):
            raise SimError("بيانات الدفعة غير صحيحة")
        assert_two_decimals(data["amount"], "مبلغ دفعة العميل")
        amount = js_round2(data["amount"])
        if amount <= 0:
            raise SimError("بيانات الدفعة غير صحيحة")
        # Human-error fuzz mirror (v1.3.2): the 1e9 cap.
        if amount > 1e9:
            raise SimError("المبلغ أكبر من الحد المعقول (مليار)")
        notes = (
            data["notes"].strip() or None
            if isinstance(data.get("notes"), str)
            else None
        )
        # v2.7.1: repayment payment method; absent = cash,
        # unknown value rejected, drawer only for cash.
        method_labels = {
            "cash": "كاش", "card": "فيزا/كارت",
            "wallet": "محفظة إلكترونية", "instapay": "إنستا باي",
        }
        payment_method = data.get("paymentMethod") or "cash"
        if payment_method not in method_labels:
            raise SimError("وسيلة دفع الدفعة غير صحيحة")

        def work():
            customer = self.conn.execute(
                SQL["pay_customer"], (data["customerId"],)
            ).fetchone()
            if not customer:
                raise SimError("العميل غير موجود")
            # v2.14.8 owner decision: hard reject overpayment.
            balance_cents = self.conn.execute(
                """
                SELECT
                  COALESCE((SELECT SUM(ROUND(deferred_amount * 100))
                    FROM sales WHERE customer_id = ?), 0)
                  - COALESCE((SELECT SUM(ROUND(amount * 100))
                    FROM customer_payments WHERE customer_id = ?), 0)
                  - COALESCE((SELECT SUM(ROUND(sr.deferred_credit * 100))
                    FROM sale_returns sr
                    JOIN sales s ON s.id = sr.sale_id
                    WHERE s.customer_id = ?), 0)
                """,
                (data["customerId"],) * 3,
            ).fetchone()[0]
            balance_cents = max(0, round(balance_cents or 0))
            if round(amount * 100) > balance_cents:
                raise SimError(
                    "مبلغ السداد أكبر من رصيد العميل المستحق"
                )
            cur = self.conn.execute(
                SQL["pay_insert"],
                (data["customerId"], amount, notes, payment_method, None),
            )
            payment_id = cur.lastrowid
            self._stamp("customer_payments", payment_id)
            if payment_method == "cash":
                self._cashbox(
                    "in", "customer_payment", payment_id, amount
                )
            self._audit(
                "customer_payment", "customer_payments", payment_id,
                f"دفعة آجل من العميل {customer['name']} بمبلغ {amount}"
                f" بوسيلة دفع: {method_labels[payment_method]}",
            )
            return {"success": True, "id": payment_id,
                    "paymentMethod": payment_method}

        return self._tx(work)

    def customers_delete_payment(self, data):
        self._require_permission("customers:manage")
        if (
            not data
            or not is_int(data.get("paymentId"))
            or data["paymentId"] < 1
        ):
            raise SimError("رقم الدفعة غير صحيح")

        def work():
            payment = self.conn.execute(
                SQL["delpay_get"], (data["paymentId"],)
            ).fetchone()
            if not payment:
                raise SimError("الدفعة غير موجودة")
            self.conn.execute(SQL["delpay_delete"], (payment["id"],))
            # v2.7.1: reversal only for cash repayments.
            method_labels = {
                "cash": "كاش", "card": "فيزا/كارت",
                "wallet": "محفظة إلكترونية", "instapay": "إنستا باي",
            }
            payment_method = payment["payment_method"] or "cash"
            if payment_method == "cash":
                self._cashbox(
                    "out", "customer_payment", payment["id"],
                    payment["amount"],
                    "عكس تحصيل محذوف من العميل "
                    + payment["customer_name"],
                )
            self._audit(
                "customer_payment_delete", "customer_payments",
                payment["id"],
                f"حذف دفعة عميل {payment['customer_name']} بمبلغ "
                f"{payment['amount']} بوسيلة دفع: "
                f"{method_labels.get(payment_method, payment_method)}"
                + (" (عُكست حركتها في الخزينة)"
                   if payment_method == "cash"
                   else " (غير نقدية — لم تمس الخزينة)"),
            )
            return {"success": True, "id": payment["id"]}

        return self._tx(work)

    # -- reports -----------------------------------------------------------------
    def reports_get_profit(self, period=None):
        self._require_permission("reports:view")
        sales_q = (
            SQL["profit_sales"]
            .replace("${dateFilter}", period_filter(period, "s"))
            .replace("${periodFilter(period, 's2')}",
                     period_filter(period, "s2"))
            .replace("${periodFilter(period, 's3')}",
                     period_filter(period, "s3"))
        )
        money_q = (
            SQL["profit_money"]
            .replace("${dateFilter}", period_filter(period, "s"))
        )
        exp_q = (
            SQL["profit_expenses"]
            .replace(
                "${expenseDateFilter}", period_filter(period, "e")
            )
        )
        ret_q = (
            SQL["profit_returns"]
            .replace(
                "${returnDateFilter}", period_filter(period, "sr")
            )
            .replace("${dateFilter}", period_filter(period, "s"))
        )
        adj_q = (
            SQL["profit_adjustment"]
            .replace(
                "${adjustmentDateFilter}", period_filter(period, "ic")
            )
        )
        sales_report = self.conn.execute(sales_q).fetchone()
        sales_money = self.conn.execute(money_q).fetchone()
        expense_report = self.conn.execute(exp_q).fetchone()
        returns_report = self.conn.execute(ret_q).fetchone()
        adjustment_report = self.conn.execute(adj_q).fetchone()
        total_returns = returns_report["total_returns"]
        total_return_cost = returns_report["total_return_cost"]
        net_sales = (
            sales_report["total_sales"]
            - sales_money["total_discount"]
            - total_returns
        )
        net_cost = sales_report["total_cost"] - total_return_cost
        # Part 6 (2.19.10): displayed uncosted line is the net
        # amount subtracted from profit (after invoice discount
        # and returns), rounded to the piaster — not the gross.
        uncosted_net = js_round2(
            returns_report["uncosted_net_sales"]
            - returns_report["uncosted_returns"]
        )
        gross_profit = (net_sales - uncosted_net) - net_cost
        return {
            "invoice_count": sales_report["invoice_count"],
            "total_sales": net_sales,
            "total_cost": net_cost,
            "gross_profit": gross_profit,
            "uncosted_sales": uncosted_net,
            "total_returns": total_returns,
            "total_return_cost": total_return_cost,
            "total_discount": sales_money["total_discount"],
            "total_card": sales_money["total_card"]
            - returns_report["card_refunds"],
            "total_wallet": sales_money["total_wallet"]
            - returns_report["wallet_refunds"],
            "total_instapay": sales_money["total_instapay"]
            - returns_report["instapay_refunds"],
            "total_expenses": expense_report["total_expenses"],
            "total_inventory_adjustment":
                adjustment_report["total_inventory_adjustment"],
            "net_profit": gross_profit
            - expense_report["total_expenses"]
            + adjustment_report["total_inventory_adjustment"],
        }

    def reports_top_medicines(self, payload=None):
        self._require_permission("reports:view")
        options = (
            {"period": payload} if isinstance(payload, str)
            else (payload or {})
        )
        period = options.get("period")
        limit = options.get("limit")
        if not is_int(limit) and not (
            isinstance(limit, float) and float(limit).is_integer()
        ):
            limit = 20
        limit = int(limit)
        if limit < 1:
            limit = 20
        if limit > 100:
            limit = 100
        query = SQL["top_meds"]
        for alias in ("s", "sr"):
            query = query.replace(
                "${periodFilter(period, '" + alias + "')}",
                period_filter(period, alias),
            )
        # v2.6.0 (س-م6): production interpolates a whitelisted
        # ORDER BY into this query; the sim never passes a
        # sort option, so substitute the production default.
        query = query.replace(
            "${orderBy}", "net_qty DESC, revenue DESC"
        )
        return [
            dict(r) for r in self.conn.execute(query, (limit,))
        ]

    def reports_medicine_movement(self, payload=None):
        self._require_permission("reports:view")
        options = payload or {}
        medicine_id = options.get("medicineId")
        medicine_id = (
            int(medicine_id) if is_num(medicine_id) else -1
        )
        if medicine_id < 1:
            raise SimError("رقم الدواء غير صحيح")
        medicine = self.conn.execute(
            SQL["movement_med"], (medicine_id,)
        ).fetchone()
        if not medicine:
            raise SimError("الدواء غير موجود")
        period = options.get("period")
        query = SQL["movement"]
        for alias in ("p", "s", "sr", "pr", "ic"):
            query = query.replace(
                "${periodFilter(period, '" + alias + "')}",
                period_filter(period, alias),
            )
        # Reports/profit batch: purchase_returned_value
        # bonus_qty subquery takes the medicine id a 12th time.
        # جولة 2026-12-24 18:12: استعلام الإنتاج صار يمرر
        # medicineId 13 مرة (موضع إضافي) والمرآة بقيت 12
        # فانكسرت mega01 — طابِق عدد الإنتاج الحالي.
        movement = self.conn.execute(
            query, (medicine_id,) * 13
        ).fetchone()
        result = {
            "medicine_id": medicine["id"],
            "name": medicine["name"],
            "barcode": medicine["barcode"],
            **{k: movement[k] for k in movement.keys()},
        }
        # Final-fixes mirror: production nets the movement
        # revenue (discounted revenue minus returns value) and
        # adds net_qty.
        result["revenue"] = movement["revenue"] - movement["returns_value"]
        result["net_qty"] = (
            movement["sold_qty"] - movement["sales_returned_qty"]
        )
        result["net_purchase_cost"] = round(
            movement["purchase_cost"]
            - movement["purchase_returned_value"], 2)
        return result

    def reports_shift_summary(self, payload=None):
        actor = self._require_login()
        options = payload or {}
        target_id = actor["id"]
        if (
            actor["role"] == "owner"
            and options.get("userId") not in (None, "")
        ):
            target_id = (
                int(options["userId"])
                if is_num(options["userId"])
                else -1
            )
            if target_id < 1:
                raise SimError("رقم المستخدم غير صحيح")
        target = self.conn.execute(
            SQL["shift_target"], (target_id,)
        ).fetchone()
        if not target:
            raise SimError("المستخدم المطلوب غير موجود")
        now = datetime.now(timezone.utc)
        from_dt = None
        if options.get("from"):
            try:
                from_dt = datetime.fromisoformat(
                    str(options["from"]).replace("Z", "+00:00")
                )
            except ValueError:
                raise SimError("تاريخ بداية الفترة غير صحيح")
        elif target_id == actor["id"] and actor.get("startedAt"):
            from_dt = datetime.fromisoformat(
                actor["startedAt"].replace("Z", "+00:00")
            )
        else:
            local_midnight = datetime.combine(
                date.today(), dtime.min
            ).astimezone(timezone.utc)
            from_dt = local_midnight
        to_dt = now
        if options.get("to"):
            try:
                to_dt = datetime.fromisoformat(
                    str(options["to"]).replace("Z", "+00:00")
                )
            except ValueError:
                raise SimError("تاريخ نهاية الفترة غير صحيح")
        if from_dt.timestamp() > to_dt.timestamp():
            raise SimError("بداية الفترة بعد نهايتها")

        def js_iso(dt):
            return (
                dt.astimezone(timezone.utc)
                .isoformat(timespec="milliseconds")
                .replace("+00:00", "Z")
            )

        from_iso, to_iso = js_iso(from_dt), js_iso(to_dt)
        # Performance batch: extracted shift SQL takes raw
        # bounds in stored created_at format (utcBoundText).
        def bound(dt):
            return dt.astimezone(timezone.utc).strftime(
                "%Y-%m-%d %H:%M:%S")
        from_bound, to_bound = bound(from_dt), bound(to_dt)
        sales = self.conn.execute(
            SQL["shift_sales"], (target_id, from_bound, to_bound)
        ).fetchone()
        returns = self.conn.execute(
            SQL["shift_returns"], (target_id, from_bound, to_bound)
        ).fetchone()
        payments = self.conn.execute(
            SQL["shift_payments"], (target_id, from_bound, to_bound)
        ).fetchone()
        cashbox_rows = [
            dict(r)
            for r in self.conn.execute(
                SQL["shift_cashbox"], (target_id, from_bound, to_bound)
            )
        ]
        total_in = total_out = 0.0
        returns_cash = 0.0
        for row in cashbox_rows:
            if row["direction"] == "in":
                total_in += row["total"]
            else:
                total_out += row["total"]
            if row["source"] == "sale_return" and row["direction"] == "out":
                returns_cash = row["total"]
        audit = self.conn.execute(
            SQL["shift_audit"], (target_id, from_bound, to_bound)
        ).fetchone()
        # Final-fixes mirror: every money output rounded to 2dp,
        # and the summary reports the period's unattributed
        # (NULL created_by) cashbox movements.
        unattributed = self.conn.execute(
            "SELECT COUNT(*) AS c FROM cashbox_transactions"
            " WHERE created_by IS NULL"
            " AND datetime(created_at) >= datetime(?)"
            # v2.6.0 (س-م1): production windows are half-open
            # [from, to) — mirror the same bound here (the other
            # shift queries are extracted from production and
            # already carry it).
            " AND datetime(created_at) < datetime(?)",
            (from_iso, to_iso),
        ).fetchone()["c"]
        for row in cashbox_rows:
            row["total"] = js_round2(row["total"])
        return {
            "user_id": target["id"],
            "username": target["username"],
            "display_name": target["display_name"],
            "role": target["role"],
            "from": from_iso,
            "to": to_iso,
            "sales_count": sales["sales_count"],
            "sales_total": js_round2(sales["sales_total"]),
            # v2.7.1: settlement lines = sales + repayments.
            "card_total": js_round2(
                sales["card_total"] + payments["payments_card_total"]
            ),
            "card_count":
                sales["card_count"] + payments["payments_card_count"],
            "wallet_total": js_round2(
                sales["wallet_total"]
                + payments["payments_wallet_total"]
            ),
            "wallet_count":
                sales["wallet_count"]
                + payments["payments_wallet_count"],
            "instapay_total": js_round2(
                sales["instapay_total"]
                + payments["payments_instapay_total"]
            ),
            "instapay_count":
                sales["instapay_count"]
                + payments["payments_instapay_count"],
            "returns_count": returns["returns_count"],
            "returns_cash_total": js_round2(returns_cash),
            "customer_payments_count": payments["payments_count"],
            "customer_payments_total": js_round2(
                payments["payments_total"]
            ),
            "customer_payments_cash_total": js_round2(
                payments["payments_cash_total"]
            ),
            "customer_payments_card_total": js_round2(
                payments["payments_card_total"]
            ),
            "customer_payments_wallet_total": js_round2(
                payments["payments_wallet_total"]
            ),
            "customer_payments_instapay_total": js_round2(
                payments["payments_instapay_total"]
            ),
            "cashbox": cashbox_rows,
            "total_in": js_round2(total_in),
            "total_out": js_round2(total_out),
            "expected_drawer_net": js_round2(total_in - total_out),
            "audit_count": audit["audit_count"],
            "unattributed_count": unattributed,
        }

    # -- backup / restore ---------------------------------------------------------
    def inspect_db_file(self, file_path):
        """Simulated inspectDatabaseFile() from index.js."""
        other = sqlite3.connect(
            f"file:{file_path}?mode=ro", uri=True
        )
        other.row_factory = sqlite3.Row
        try:
            integrity = other.execute(
                "PRAGMA integrity_check"
            ).fetchone()[0]
            tables = [
                r["name"]
                for r in other.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'table'"
                )
            ]
            suspicious = [
                {"type": r["type"], "name": r["name"]}
                for r in other.execute(
                    "SELECT type, name FROM sqlite_master"
                    " WHERE type IN ('trigger', 'view')"
                )
            ]
            counts = {}
            for table in BACKUP_CORE_TABLES:
                if table in tables:
                    counts[table] = other.execute(
                        f"SELECT COUNT(*) AS c FROM {table}"
                    ).fetchone()["c"]
            missing_columns = []
            for table, required in BACKUP_REQUIRED_COLUMNS.items():
                if table not in tables:
                    continue
                present = [
                    r[1]
                    for r in other.execute(f"PRAGMA table_info({table})")
                ]
                for column in required:
                    if column not in present:
                        missing_columns.append(f"{table}.{column}")
            fk_issues = len(
                other.execute("PRAGMA foreign_key_check").fetchall()
            )
            has_active_owner = False
            if "users" in tables and not any(
                e.startswith("users.") for e in missing_columns
            ):
                user_columns = [
                    r[1]
                    for r in other.execute("PRAGMA table_info(users)")
                ]
                if "role" in user_columns and "is_active" in user_columns:
                    has_active_owner = (
                        other.execute(
                            "SELECT COUNT(*) AS c FROM users WHERE"
                            " role = 'owner' AND is_active = 1"
                        ).fetchone()["c"]
                        > 0
                    )
            return {
                "integrity": integrity,
                "tables": tables,
                "missing": [
                    t for t in BACKUP_CORE_TABLES if t not in tables
                ],
                # Final-fixes mirror: restore requires only the
                # pre-customers core tables (the customers pair
                # is created by startup migration), and a file
                # without a users table is rejected separately.
                "missingForRestore": [
                    t for t in BACKUP_CORE_TABLES
                    if t not in ("customers", "customer_payments")
                    and t not in tables
                ],
                "hasUsersTable": "users" in tables,
                "missingColumns": missing_columns,
                "foreignKeyIssues": fk_issues,
                "hasActiveOwner": has_active_owner,
                "suspicious": suspicious,
                "counts": counts,
                "userVersion": other.execute(
                    "PRAGMA user_version"
                ).fetchone()[0],
            }
        finally:
            other.close()

    def _core_counts(self):
        return {
            table: self.conn.execute(
                f"SELECT COUNT(*) AS c FROM {table}"
            ).fetchone()["c"]
            for table in BACKUP_CORE_TABLES
        }

    def _verified_backup_to(self, dest_path):
        """Simulated createVerifiedBackup(): backup API + verify."""
        dest = Path(dest_path)
        if dest.exists():
            dest.unlink()
        target = sqlite3.connect(str(dest))
        try:
            self.conn.backup(target)
        finally:
            target.close()
        try:
            info = self.inspect_db_file(dest)
            if info["integrity"] != "ok":
                raise SimError(
                    "فشل فحص سلامة النسخة الاحتياطية: " + info["integrity"]
                )
            current = self._core_counts()
            for table in BACKUP_CORE_TABLES:
                if info["counts"].get(table) != current[table]:
                    raise SimError(
                        f"عدد صفوف جدول {table} في النسخة لا يطابق القاعدة الحالية"
                    )
            return info
        except BaseException:
            if dest.exists():
                dest.unlink()
            raise

    def backup_create_manual(self, dest_path):
        self._require_permission("backup:manage")
        try:
            self._verified_backup_to(dest_path)
        except SimError:
            raise
        except Exception as exc:
            raise SimError("فشل إنشاء النسخة الاحتياطية: " + str(exc))
        self._audit(
            "backup_create", "backup", None,
            "نسخة احتياطية يدوية موثقة: " + str(dest_path),
        )
        return {"success": True, "filePath": str(dest_path)}

    @staticmethod
    def _timestamp():
        return datetime.now().strftime("%Y%m%d-%H%M%S")

    def backup_restore(self, source_path):
        """Simulated backup:restore (file dialog excluded)."""
        self._require_permission("backup:manage")
        source_path = str(source_path)
        try:
            info = self.inspect_db_file(source_path)
        except Exception:
            raise SimError(
                "الملف المختار ليس قاعدة بيانات SQLite صالحة للاستعادة"
            )
        if info["integrity"] != "ok":
            raise SimError("الملف المختار تالف ولا يمكن استعادته")
        if not info["hasUsersTable"]:
            raise SimError(
                "الملف المختار نسخة قديمة جدًا من ما قبل إضافة حسابات المستخدمين"
            )
        if info["missingForRestore"]:
            raise SimError(
                "جداول أساسية مفقودة: " + ", ".join(info["missingForRestore"])
            )
        if info["suspicious"]:
            raise SimError(
                "الملف المختار يحتوي على عناصر غير متوقعة داخل قاعدة البيانات"
            )
        if info["missingColumns"]:
            raise SimError(
                "أعمدة أساسية مفقودة: " + ", ".join(info["missingColumns"])
            )
        if info["foreignKeyIssues"] > 0:
            raise SimError(
                "الملف المختار يحتوي على علاقات خارجية مكسورة"
            )
        if not info["hasActiveOwner"]:
            raise SimError(
                "الملف المختار لا يحتوي على حساب مالك نشط"
            )
        if info["userVersion"] > SUPPORTED_USER_VERSION:
            raise SimError(
                "إصدار مخطط الملف المختار أحدث من إصدار البرنامج الحالي"
            )
        # Safety backup of the live DB first.
        safety_path = (
            self.backups_dir
            / f"pre-restore-{self._timestamp()}.db"
        )
        try:
            self._verified_backup_to(safety_path)
        except Exception as exc:
            raise SimError(
                "تعذر إنشاء نسخة أمان من البيانات الحالية: " + str(exc)
            )
        # Snapshot of the source via the backup API (captures -wal).
        snapshot_path = (
            self.backups_dir
            / f"restore-snapshot-{self._timestamp()}.db"
        )
        source = sqlite3.connect(f"file:{source_path}?mode=ro", uri=True)
        try:
            target = sqlite3.connect(str(snapshot_path))
            try:
                source.backup(target)
            finally:
                target.close()
        except Exception:
            raise SimError("تعذر قراءة ملف الاستعادة قراءة كاملة")
        finally:
            source.close()
        if self.inspect_db_file(snapshot_path)["integrity"] != "ok":
            snapshot_path.unlink(missing_ok=True)
            raise SimError("فشل فحص سلامة لقطة الاستعادة")
        restoring_user = self._require_permission("backup:manage")
        self._audit(
            "backup_restore", "backup", None,
            f"استعادة قاعدة البيانات من: {source_path} — "
            f"نسخة أمان قبل الاستعادة: {safety_path}",
        )
        # Swap: close, install snapshot, drop old WAL sidecars,
        # write the permanent restore log, prune, "relaunch".
        username = restoring_user["username"]
        self.close()
        tmp_path = Path(str(self.db_path) + ".restore-tmp")
        import shutil

        shutil.copyfile(snapshot_path, tmp_path)
        tmp_path.replace(self.db_path)
        for suffix in ("-wal", "-shm"):
            sidecar = Path(str(self.db_path) + suffix)
            if sidecar.exists():
                sidecar.unlink()
        with open(
            self.backups_dir / "restore-log.txt", "a", encoding="utf-8"
        ) as fh:
            fh.write(
                f"{iso_now()} | restored from: {source_path} | "
                f"safety backup: {safety_path} | by user: {username}\n"
            )
        snapshot_path.unlink(missing_ok=True)
        pre_restore = sorted(
            self.backups_dir.glob("pre-restore-*.db"), reverse=True
        )
        for old in pre_restore[3:]:
            old.unlink(missing_ok=True)
        self.current_user = None
        self._open(migrate=True)
        return {"success": True, "safetyBackup": str(safety_path)}

    # -- time travel for multi-day scenarios (test-only): production
    #    stamps created_at with CURRENT_TIMESTAMP (real now); a
    #    scenario backdates the rows it just created to simulate the
    #    passage of days, exactly as if the operations had happened
    #    then. Row ids recorded before the day's work identify them.
    def table_max_id(self, table):
        row = self.conn.execute(
            f"SELECT COALESCE(MAX(id), 0) AS m FROM {table}"
        ).fetchone()
        return row["m"]

    def backdate_rows(self, table, after_id, days):
        self.conn.execute(
            f"UPDATE {table} SET created_at ="
            f" datetime(created_at, ?) WHERE id > ?",
            (f"-{days} days", after_id),
        )


# ---------------------------------------------------------------------------
# Model — independent business-rules implementation for cross-checks
# ---------------------------------------------------------------------------

class Model:
    def __init__(self, today_str):
        self.today = today_str
        self.medicines = {}   # id -> {selling_price, min_stock, archived}
        self.batches = {}     # id -> {medicine_id, qty, purchase_price, expiry}
        self.movements = []   # [(direction, source, amount)]
        self.customers = {}   # id -> {deferred, paid}
        self.sales = {}       # sale_id -> sale record (see sale())
        self.sales_count = 0
        self.items_gross = 0.0
        self.items_cost = 0.0
        self.discounts = 0.0
        self.returns_value = 0.0
        self.returns_cost = 0.0
        self.uncosted_gross = 0.0
        self.expenses_current = {}  # expense_id -> current amount

    # -- primitives ---------------------------------------------------
    def _move(self, direction, source, amount):
        self.movements.append((direction, source, amount))

    @property
    def cashbox_balance(self):
        total = 0.0
        for direction, _source, amount in self.movements:
            total += amount if direction == "in" else -amount
        return total

    def add_medicine(self, med_id, selling_price, min_stock=10):
        self.medicines[med_id] = {
            "selling_price": selling_price,
            "min_stock": min_stock,
            "archived": False,
        }

    def register_batch(self, batch_id, medicine_id, qty,
                       purchase_price, expiry):
        self.batches[batch_id] = {
            "medicine_id": medicine_id,
            "qty": qty,
            "purchase_price": purchase_price,
            "expiry": expiry,
        }

    def medicine_stock(self, med_id):
        available = expired = 0
        for batch in self.batches.values():
            if batch["medicine_id"] != med_id:
                continue
            if batch["expiry"] >= self.today:
                available += batch["qty"]
            else:
                expired += batch["qty"]
        return available, expired

    # -- operations (mirror the business outcome, independently) -------
    def purchase(self, items, batch_ids):
        """items: scenario purchase items; batch_ids: ids the DB
        assigned, in item order (learned via purchases_get_details)."""
        total = 0.0
        for item, batch_id in zip(items, batch_ids):
            pp = js_round2(item["purchasePrice"])
            sp = js_round2(item["sellingPrice"])
            total += item["quantity"] * pp
            self.register_batch(
                batch_id, item["medicineId"], item["quantity"],
                pp, item["expiryDate"],
            )
            self.medicines[item["medicineId"]]["selling_price"] = sp
        total = js_round2(total)
        if total > 0:
            self._move("out", "purchase", total)
        return total

    def sale(self, items, discount=0, paid_cash=None, paid_card=0,
             paid_deferred=0, customer_id=None):
        """items: [(medicine_id, qty)]. Returns the expected result
        record; raises ValueError when the sale must be rejected."""
        merged, order = {}, []
        for med_id, qty in items:
            if med_id not in merged:
                merged[med_id] = 0
                order.append(med_id)
            merged[med_id] += qty
        details = []
        subtotal = 0.0
        for med_id in order:
            qty = merged[med_id]
            med = self.medicines[med_id]
            if med["archived"]:
                raise ValueError("archived")
            fefo = sorted(
                (
                    (bid, b) for bid, b in self.batches.items()
                    if b["medicine_id"] == med_id
                    and b["qty"] > 0
                    and b["expiry"] >= self.today
                ),
                key=lambda kv: (kv[1]["expiry"], kv[0]),
            )
            if sum(b["qty"] for _, b in fefo) < qty:
                raise ValueError("insufficient")
            remaining = qty
            allocs = []
            cost = 0.0
            for bid, batch in fefo:
                if remaining == 0:
                    break
                taken = min(batch["qty"], remaining)
                allocs.append(
                    {"batch_id": bid, "qty": taken,
                     "unit_cost": batch["purchase_price"],
                     "returned": 0}
                )
                cost += taken * batch["purchase_price"]
                batch["qty"] -= taken
                remaining -= taken
            line_total = med["selling_price"] * qty
            subtotal += line_total
            details.append(
                {
                    "medicine_id": med_id, "qty": qty,
                    "unit_price": med["selling_price"],
                    "line_total": line_total, "allocs": allocs,
                }
            )
        discount = js_round2(discount)
        if discount > subtotal + 1e-9:
            raise ValueError("discount too big")
        net = js_round2(subtotal - discount)
        if paid_cash is None:
            paid_cash, paid_card, paid_deferred = net, 0, 0
        if abs(paid_cash + paid_card + paid_deferred - net) > 0.01:
            raise ValueError("split mismatch")
        # Final-fixes mirror: pin the split to the net exactly
        # (cash absorbs the tolerance difference, then card).
        paid_cash = js_round2(net - paid_card - paid_deferred)
        if paid_cash < 0:
            paid_card = js_round2(net - paid_deferred)
            paid_cash = 0
            if paid_card < 0:
                paid_deferred = net
                paid_card = 0
        if paid_deferred > 0 and customer_id is None:
            raise ValueError("deferred needs customer")
        record = {
            "items": details, "subtotal": subtotal,
            "discount": discount, "total": net,
            "paid_cash": paid_cash, "paid_card": paid_card,
            "deferred": paid_deferred, "customer_id": customer_id,
            "refunded": 0.0,
        }
        self.sales_count += 1
        self.items_gross += subtotal
        self.items_cost += sum(
            a["qty"] * a["unit_cost"]
            for d in details for a in d["allocs"]
        )
        self.discounts += discount
        if paid_cash > 0:
            self._move("in", "sale", paid_cash)
        if customer_id is not None and paid_deferred:
            self.customers[customer_id]["deferred"] += paid_deferred
        return record

    def sale_return(self, record, returns):
        """returns: [(detail_index, qty)] into record['items'].
        Returns (total_refund, cash_refund, deferred_credit).

        Final-fixes mirror: the split follows the invoice's
        payment means (cash/card/deferred shares of the net) with
        cumulative rounding; the deferred part is capped at the
        customer's outstanding balance at this moment (stored
        credits model), the excess becoming cash."""
        subtotal = record["subtotal"]
        factor = record["total"] / subtotal if subtotal > 0 else 1
        # Logic-sim mirror (v1.3.1): integer-cents factored value
        # and split, exactly as the Sim handler mirror above.
        net_cents = math.floor(record["total"] * 100 + 0.5)
        subtotal_cents = math.floor(subtotal * 100 + 0.5)
        use_cents = (
            0 <= net_cents <= 50000000 and subtotal_cents <= 50000000
        )
        allowance = max(0.0, js_round2(record["total"] - record["refunded"]))
        total_refund = 0.0
        for detail_index, qty in returns:
            detail = record["items"][detail_index]
            available = sum(
                a["qty"] - a["returned"] for a in detail["allocs"]
            )
            if qty > available:
                raise ValueError("return exceeds remaining")
            gross = qty * detail["unit_price"]
            if use_cents and subtotal_cents > 0:
                gross_cents = math.floor(gross * 100 + 0.5)
                factored = (
                    (2 * gross_cents * net_cents + subtotal_cents)
                    // (2 * subtotal_cents)
                ) / 100
            else:
                factored = js_round2(gross * factor)
            line = max(0.0, min(factored, allowance))
            allowance = js_round2(allowance - line)
            remaining = qty
            for alloc in detail["allocs"]:
                if remaining == 0:
                    break
                can = min(alloc["qty"] - alloc["returned"], remaining)
                if can <= 0:
                    continue
                alloc["returned"] += can
                self.batches[alloc["batch_id"]]["qty"] += can
                self.returns_cost += can * alloc["unit_cost"]
                remaining -= can
            total_refund += line
        total_refund = js_round2(total_refund)
        net = record["total"]
        deferred_gross_cents = None
        if use_cents:
            previously_cents = math.floor(record["refunded"] * 100 + 0.5)
            total_cents = math.floor(total_refund * 100 + 0.5)
            card_cents_total = math.floor(record["paid_card"] * 100 + 0.5)
            deferred_cents_total = math.floor(
                record["deferred"] * 100 + 0.5
            )

            def share_cum(cum, part):
                if net_cents <= 0 or part <= 0 or cum <= 0:
                    return 0
                return (2 * cum * part + net_cents) // (2 * net_cents)

            card_part_c = (
                share_cum(previously_cents + total_cents, card_cents_total)
                - share_cum(previously_cents, card_cents_total)
            )
            deferred_gross_c = (
                share_cum(previously_cents + total_cents,
                          deferred_cents_total)
                - share_cum(previously_cents, deferred_cents_total)
            )
            cash_part_c = total_cents - card_part_c - deferred_gross_c
            if cash_part_c < 0:
                card_part_c = max(0, card_part_c + cash_part_c)
                cash_part_c = total_cents - card_part_c - deferred_gross_c
                if cash_part_c < 0:
                    deferred_gross_c = total_cents - card_part_c
                    cash_part_c = 0
            card_part = card_part_c / 100
            deferred_gross = deferred_gross_c / 100
            cash_part = cash_part_c / 100
            deferred_gross_cents = deferred_gross_c
        else:
            card_share = record["paid_card"] / net if net > 0 else 0
            deferred_share = record["deferred"] / net if net > 0 else 0
            card_part = js_round2(
                js_round2((record["refunded"] + total_refund) * card_share)
                - js_round2(record["refunded"] * card_share)
            )
            deferred_gross = js_round2(
                js_round2((record["refunded"] + total_refund)
                          * deferred_share)
                - js_round2(record["refunded"] * deferred_share)
            )
            cash_part = js_round2(total_refund - card_part - deferred_gross)
            if cash_part < 0:
                card_part = max(0.0, js_round2(card_part + cash_part))
                cash_part = js_round2(
                    total_refund - card_part - deferred_gross
                )
                if cash_part < 0:
                    deferred_gross = js_round2(total_refund - card_part)
                    cash_part = 0.0
        deferred_credit = deferred_gross
        if record["customer_id"]:
            balance = self.customer_balance(record["customer_id"])
            if deferred_gross_cents is not None:
                deferred_credit = max(
                    0,
                    min(deferred_gross_cents,
                        math.floor(js_round2(balance) * 100 + 0.5)),
                ) / 100
            else:
                deferred_credit = max(
                    0.0, min(deferred_gross, js_round2(balance))
                )
        cash_refund = js_round2(
            cash_part + (deferred_gross - deferred_credit)
        )
        record["refunded"] += total_refund
        record["credits"] = js_round2(
            record.get("credits", 0.0) + deferred_credit
        )
        self.returns_value += total_refund
        if cash_refund > 0:
            self._move("out", "sale_return", cash_refund)
        return total_refund, cash_refund, deferred_credit

    def purchase_return(self, batch_id, qty, unit_cost):
        self.batches[batch_id]["qty"] -= qty
        # Final-fixes mirror: each purchase-return line rounded.
        refund = js_round2(qty * unit_cost)
        if refund > 0:
            self._move("in", "purchase_return", refund)
        return refund

    def inventory_adjust(self, batch_id, counted):
        # Final-fixes: the adjustment's VALUE (difference x the
        # batch purchase price) feeds the profit report.
        batch = self.batches[batch_id]
        difference = counted - batch["qty"]
        self.inventory_adjustment_value = js_round2(
            getattr(self, "inventory_adjustment_value", 0.0)
            + difference * batch["purchase_price"]
        )
        batch["qty"] = counted

    def expense_add(self, expense_id, amount):
        amount = js_round2(amount)
        self.expenses_current[expense_id] = amount
        self._move("out", "expense", amount)

    def expense_delete(self, expense_id):
        amount = self.expenses_current.pop(expense_id)
        self._move("in", "expense_reversal", amount)

    def expense_update(self, expense_id, new_amount):
        new_amount = js_round2(new_amount)
        difference = js_round2(
            new_amount - self.expenses_current[expense_id]
        )
        self.expenses_current[expense_id] = new_amount
        if difference > 0:
            self._move("out", "expense_adjustment", difference)
        elif difference < 0:
            self._move("in", "expense_adjustment", -difference)

    def manual(self, direction, amount):
        self._move(direction, "manual", js_round2(amount))

    def customer_add(self, customer_id):
        self.customers[customer_id] = {"deferred": 0.0, "paid": 0.0}

    def customer_payment(self, customer_id, amount):
        amount = js_round2(amount)
        self.customers[customer_id]["paid"] += amount
        self._move("in", "customer_payment", amount)

    def customer_delete_payment(self, customer_id, amount):
        self.customers[customer_id]["paid"] -= amount
        self._move("out", "customer_payment", amount)

    def customer_balance(self, customer_id):
        cust = self.customers[customer_id]
        # Final-fixes: credits are the STORED per-return deferred
        # credits accumulated by sale_return, not a re-derived
        # proportional share.
        credits = 0.0
        for record in self.sales.values():
            if record["customer_id"] != customer_id:
                continue
            credits += record.get("credits", 0.0)
        return js_round2(cust["deferred"] - cust["paid"] - credits)

    def expected_profit(self):
        net_sales = self.items_gross - self.discounts - self.returns_value
        net_cost = self.items_cost - self.returns_cost
        gross = (net_sales - self.uncosted_gross) - net_cost
        # Final-fixes: period expenses are the expense-family
        # CASHBOX movements (treasury timing), not the current
        # expense rows; inventory adjustment value joins profit.
        total_expenses = js_round2(sum(
            amount if direction == "out" else -amount
            for direction, source, amount in self.movements
            if source in (
                "expense", "expense_reversal", "expense_adjustment"
            )
        ))
        adjustment = js_round2(
            getattr(self, "inventory_adjustment_value", 0.0)
        )
        return {
            "invoice_count": self.sales_count,
            "items_gross": self.items_gross,
            "total_sales": net_sales,
            "total_cost": net_cost,
            "gross_profit": gross,
            "uncosted_sales": self.uncosted_gross,
            "total_returns": self.returns_value,
            "total_return_cost": self.returns_cost,
            "total_discount": self.discounts,
            "total_expenses": total_expenses,
            "total_inventory_adjustment": adjustment,
            "net_profit": gross - total_expenses + adjustment,
        }


# ---------------------------------------------------------------------------
# Cross-checks: real DB vs the independent model
# ---------------------------------------------------------------------------

def cross_check(sim, model, checks, label):
    conn = sim.conn
    integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
    checks.eq(f"{label}: integrity_check", integrity, "ok")
    fk = conn.execute("PRAGMA foreign_key_check").fetchall()
    checks.eq(f"{label}: foreign_key_check empty", len(fk), 0)

    db_batches = {
        r["id"]: r["quantity"]
        for r in conn.execute("SELECT id, quantity FROM batches")
    }
    checks.eq(
        f"{label}: batch count", len(db_batches), len(model.batches)
    )
    for batch_id, batch in model.batches.items():
        checks.eq(
            f"{label}: batch {batch_id} qty",
            db_batches.get(batch_id), batch["qty"],
        )

    meds = {
        m["id"]: m
        for m in sim.medicines_get_all(include_archived=True)
    }
    for med_id in model.medicines:
        available, expired = model.medicine_stock(med_id)
        checks.eq(
            f"{label}: medicine {med_id} available",
            meds[med_id]["quantity"], available,
        )
        checks.eq(
            f"{label}: medicine {med_id} expired",
            meds[med_id]["expired_quantity"], expired,
        )

    db_movements = sim.raw_cashbox_movements()
    checks.eq(
        f"{label}: cashbox movement count",
        len(db_movements), len(model.movements),
    )
    for i, (db_move, model_move) in enumerate(
        zip(db_movements, model.movements)
    ):
        checks.eq(
            f"{label}: movement {i + 1} kind",
            (db_move[0], db_move[1]), (model_move[0], model_move[1]),
        )
        checks.money(
            f"{label}: movement {i + 1} amount",
            db_move[2], model_move[2],
        )
    summary = sim.treasury_get_summary()
    checks.money(
        f"{label}: treasury balance", summary["balance"],
        model.cashbox_balance,
    )
    checks.eq(
        f"{label}: treasury count",
        summary["transactions_count"], len(model.movements),
    )

    db_customers = {c["id"]: c for c in sim.customers_get_all()}
    for customer_id in model.customers:
        checks.money(
            f"{label}: customer {customer_id} balance",
            db_customers[customer_id]["balance"],
            model.customer_balance(customer_id),
        )

    profit = sim.reports_get_profit("all")
    expected = model.expected_profit()
    checks.eq(
        f"{label}: profit invoice_count",
        profit["invoice_count"], expected["invoice_count"],
    )
    for field in (
        "total_sales", "total_cost", "gross_profit", "uncosted_sales",
        "total_returns", "total_return_cost", "total_discount",
        "total_expenses", "total_inventory_adjustment", "net_profit",
    ):
        checks.money(
            f"{label}: profit {field}", profit[field], expected[field]
        )


def new_sim():
    tmp = tempfile.mkdtemp(prefix="mega-pharmacy-")
    return Sim(Path(tmp) / "pharmacy.db")


def fresh_owner_sim(owner_password="ownerpass123"):
    """A Sim with the owner set up and logged in, plus a Model."""
    sim = new_sim()
    sim.setup_owner(
        {
            "username": "owner",
            "displayName": "المالك",
            "password": owner_password,
        }
    )
    sim.login({"username": "owner", "password": owner_password})
    model = Model(sim.today)
    return sim, model


# ---------------------------------------------------------------------------
# Scenario helpers — drive Sim and Model with the same operation
# ---------------------------------------------------------------------------

def do_purchase(sim, model, supplier_id, items, **extra):
    payload = {"supplierId": supplier_id, "items": items}
    payload.update(extra)
    res = sim.purchases_complete(payload)
    det = sim.purchases_get_details(res["purchaseId"])
    det_items = sorted(det["items"], key=lambda it: it["id"])
    batch_ids = [it["batch_id"] for it in det_items]
    expected_total = model.purchase(items, batch_ids)
    return res, det, batch_ids, expected_total


def do_sale(sim, model, items, **kw):
    """items: [(medicine_id, qty)]. kw mirrors the payload object
    form (discount / paidCash / paidCard / paidDeferred / customerId).
    Returns (handler_result, model_record)."""
    payload_items = [{"id": m, "quantity": q} for m, q in items]
    if kw:
        payload = {"items": payload_items}
        payload.update(kw)
        res = sim.sales_complete(payload)
        if any(
            k in kw for k in ("paidCash", "paidCard", "paidDeferred")
        ):
            record = model.sale(
                items,
                discount=kw.get("discount") or 0,
                paid_cash=kw.get("paidCash", 0),
                paid_card=kw.get("paidCard", 0),
                paid_deferred=kw.get("paidDeferred", 0),
                customer_id=kw.get("customerId"),
            )
        else:
            record = model.sale(
                items,
                discount=kw.get("discount") or 0,
                customer_id=kw.get("customerId"),
            )
    else:
        res = sim.sales_complete(payload_items)
        record = model.sale(items)
    model.sales[res["saleId"]] = record
    return res, record


def do_sale_return(sim, model, sale_id, returns, reason=None):
    """returns: [(detail_index, qty)] in the model record's item
    order (== sale_items id order)."""
    record = model.sales[sale_id]
    det = sim.sales_get_return_details(sale_id)
    payload_items = [
        {
            "saleItemId": det["items"][idx]["id"],
            "quantity": qty,
        }
        for idx, qty in returns
    ]
    data = {"saleId": sale_id, "items": payload_items}
    if reason is not None:
        data["reason"] = reason
    res = sim.sales_return(data)
    expected = model.sale_return(record, returns)
    return res, expected


def do_purchase_return(sim, model, purchase_id, items):
    """items: [(purchase_item_id, qty, batch_id, unit_cost)]."""
    payload = {
        "purchaseId": purchase_id,
        "items": [
            {"purchaseItemId": pid, "quantity": qty}
            for pid, qty, _b, _c in items
        ],
    }
    res = sim.purchases_return(payload)
    expected_total = 0.0
    for _pid, qty, batch_id, unit_cost in items:
        expected_total += model.purchase_return(batch_id, qty, unit_cost)
    return res, expected_total
