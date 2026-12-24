#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 6E — Customers, deferred (credit) sales & statements battery
==================================================================

Standalone test (Python stdlib only) covering phase 6E:

  * database.js: `customers` and `customer_payments` tables
    (CREATE TABLE IF NOT EXISTS, no user_version bump) and two
    additive columns on `sales` applied with the existing
    PRAGMA-guarded ALTER pattern — `customer_id INTEGER`
    (NULL for cash-only and pre-6E invoices) and
    `deferred_amount REAL NOT NULL DEFAULT 0`.
  * A customer's outstanding balance is DERIVED, never stored:
        sum(deferred_amount of his sales)
        - sum(his customer_payments)
        - his return credits,
    where a sale return's credit is the return's total_refund
    (already discount-factored, phase 6C) times the invoice's
    deferred share (deferred_amount / net total). Originally this
    was rounded to 2dp per return; the five-pass review fixes
    changed it to a CUMULATIVE per-invoice rounding —
    ROUND(cumulative refunded of the invoice x share) — computed
    identically in sales:return (per-return part = cumulative
    after - cumulative before), in the getAll balance query and
    in the statement, so returning an invoice in full credits
    its deferred amount exactly. sales:return splits the refund
    by that same share: only the cash part leaves the drawer as
    a cashbox movement; the deferred part silently reduces the
    debt through the balance formula — no intermediate table.
  * sales:complete accepts optional customerId / paidDeferred.
    The split validation of 6C extends to three parts
    (cash + card + deferred == net, ±0.01); a deferred amount
    requires an existing customer; without any split the default
    stays all-cash with deferred 0. The cashbox records paidCash
    only, exactly as in 6C.
  * customers:* handlers: getAll (with the derived balance),
    add / getStatement / recordPayment guarded by
    'customers:view' (owner + shifts — collecting at the counter
    is shift work), update / delete guarded by
    'customers:manage' (owner only). Deleting a customer who has
    sales or payments is refused. recordPayment writes the
    payment AND an 'in' cashbox movement of source
    'customer_payment' inside one transaction.
  * Profit reporting is untouched by deferred sales: a deferred
    invoice counts in revenue/cost exactly like a cash one
    (verified below by comparing two identical databases).

What is EXTRACTED VERBATIM from the production sources:
  * The schema: every db.exec(...) DDL block of database.js plus
    its conditional ALTER migrations (same builder as 6C), and a
    "pre-6E" variant with the two new ALTERs and the customers
    DDL block removed, to prove the migration of a legacy
    database.
  * SHIFT_PERMISSIONS / ALL_PERMISSIONS parsed out of index.js,
    the new handlers' guards, and their own SQL: the complete
    sale/return statement sets of 6C, the customers balance
    query, the statement queries, the customer INSERT / UPDATE /
    DELETE and count checks, the payment INSERT, the cashbox and
    audit INSERTs, and the four profit-report queries (run with
    empty date filters, i.e. the all-time period).

What is SIMULATED (documented re-implementation, order-faithful):
  * The handlers' JavaScript control flow (payload normalising,
    validation order, FEFO allocation, three-part split checks,
    factor-and-cap refund distribution and its deferred split,
    the statement merge with its (created_at, type rank, id)
    ordering and running balance, transaction boundaries)
    mirrored in Python over the extracted SQL. JS Math.round
    (half-up) is mirrored explicitly. stampCreatedBy is not
    simulated (it only stamps the session user id and is
    irrelevant to every figure asserted here). Electron IPC and
    the real DOM are not executed; the UI is covered by static
    checks — the live run on Windows remains part of the final
    acceptance phase. In the statement scenario the created_at
    timestamps of the fixture rows are normalised with UPDATEs
    (test-only) so the chronological assertion does not depend
    on same-second timestamp ties.

Run:  python3 tests/phase6e_customers.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import math
import re
import sqlite3
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")
PRELOAD_JS = (REPO / "preload.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
USER_GUIDE = (REPO / "USER_GUIDE.md").read_text(encoding="utf-8")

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


# ---------------------------------------------------------------------------
# 1. Schema building from database.js (same approach as phase 6C)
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
        # v2.6.0: an ALTER whose table the stripped old schema
        # lacks entirely (customers.phone_normalized against the
        # pre-6E schema) is skipped — in production the main
        # schema exec recreates every table (IF NOT EXISTS)
        # before the guarded ALTER sections run, so the table
        # always exists there; PRAGMA on a missing table yields
        # no rows here, which production would read the same way
        # only after creating the table.
        table_exists = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",
            (table,),
        ).fetchone()
        if column not in existing and table_exists:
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
        if version < 1:
            conn.execute("PRAGMA user_version = 1")


NEW_SALES_ALTERS = [
    "db.exec('ALTER TABLE sales ADD COLUMN customer_id INTEGER');",
    "db.exec('ALTER TABLE sales ADD COLUMN deferred_amount REAL NOT NULL DEFAULT 0');",
]
OLD_DATABASE_JS = DATABASE_JS
for alter in NEW_SALES_ALTERS:
    assert alter in OLD_DATABASE_JS, f"ALTER line not found: {alter}"
    OLD_DATABASE_JS = OLD_DATABASE_JS.replace(alter, "")
# The pre-6E schema also lacks the whole customers DDL block.
OLD_DATABASE_JS = re.sub(
    r"db\.exec\(`[^`]*CREATE TABLE IF NOT EXISTS customers[^`]*`\);",
    "",
    OLD_DATABASE_JS,
    flags=re.S,
)
assert "CREATE TABLE IF NOT EXISTS customers" not in OLD_DATABASE_JS


def fresh_db(database_js=DATABASE_JS):
    conn = sqlite3.connect(":memory:")
    conn.isolation_level = None
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    build_schema(conn, database_js)
    return conn


# ---------------------------------------------------------------------------
# 2. Extraction: permissions, guards, handler SQL
# ---------------------------------------------------------------------------

def parse_string_list(src, const_name):
    m = re.search(r"const " + const_name + r" = \[(.*?)\];", src, re.S)
    assert m, f"{const_name} not found in index.js"
    return re.findall(r"'([^']+)'", m.group(1))


SHIFT_PERMISSIONS = parse_string_list(INDEX_JS, "SHIFT_PERMISSIONS")
ALL_PERMISSIONS = parse_string_list(INDEX_JS, "ALL_PERMISSIONS")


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


def guard_of(channel):
    block = BLOCKS[channel]
    m = re.search(r"requirePermission\('([^']+)'\)", block)
    if m:
        return ("permission", m.group(1))
    m = re.search(r"requireAnyPermission\(\[\s*'([^']+)'", block)
    if m:
        return ("permission", m.group(1))
    if "requireLogin()" in block:
        return ("login", None)
    return (None, None)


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
RETURN_BLOCK = BLOCKS["sales:return"]
PROFIT_BLOCK = BLOCKS["reports:getProfit"]
CUST_ALL_BLOCK = BLOCKS["customers:getAll"]
CUST_ADD_BLOCK = BLOCKS["customers:add"]
CUST_UPDATE_BLOCK = BLOCKS["customers:update"]
CUST_DELETE_BLOCK = BLOCKS["customers:delete"]
CUST_STMT_BLOCK = BLOCKS["customers:getStatement"]
CUST_PAY_BLOCK = BLOCKS["customers:recordPayment"]

SQL = {
    # --- sales:complete ---
    "get_medicine": _find_sql(SALE_BLOCK, "SELECT * FROM medicines"),
    "get_batches": _find_sql(
        SALE_BLOCK, "FROM batches", "ORDER BY date(expiry_date)"
    ),
    "sale_customer_exists": _find_sql(
        SALE_BLOCK, "SELECT id, name FROM customers WHERE id = ?"
    ),
    "insert_sale": _find_sql(
        SALE_BLOCK,
        "INSERT INTO sales (total, discount, paid_cash, paid_card, customer_id, deferred_amount, paid_wallet, paid_instapay)",
    ),
    "insert_sale_item": _find_sql(SALE_BLOCK, "INSERT INTO sale_items"),
    "insert_alloc": _find_sql(SALE_BLOCK, "INSERT INTO sale_item_batches"),
    "update_batch_sale": _find_sql(
        SALE_BLOCK, "UPDATE batches", "quantity = quantity -"
    ),
    # --- sales:return ---
    "sale_exists": _find_sql(
        RETURN_BLOCK,
        "SELECT id, total, customer_id, deferred_amount FROM sales WHERE id = ?",
    ),
    "sale_items_subtotal": _find_sql(
        RETURN_BLOCK, "SUM(line_total)", "FROM sale_items"
    ),
    "sale_prev_refunded": _find_sql(
        RETURN_BLOCK, "SUM(total_refund)", "FROM sale_returns"
    ),
    "insert_return": _find_sql(
        RETURN_BLOCK, "INSERT INTO sale_returns (sale_id, reason)"
    ),
    "get_sale_item": _find_sql(
        RETURN_BLOCK, "FROM sale_items", "id = ? AND sale_id = ?"
    ),
    "get_allocations": _find_sql(
        RETURN_BLOCK, "remaining_quantity", "FROM sale_item_batches"
    ),
    "insert_return_item": _find_sql(
        RETURN_BLOCK, "INSERT INTO sale_return_items"
    ),
    "insert_return_batch": _find_sql(
        RETURN_BLOCK, "INSERT INTO sale_return_item_batches"
    ),
    "update_batch_return": _find_sql(
        RETURN_BLOCK, "UPDATE batches", "quantity = quantity +"
    ),
    "update_refund": _find_sql(
        RETURN_BLOCK, "UPDATE sale_returns", "total_refund"
    ),
    # --- customers ---
    "customers_get_all": _find_sql(
        CUST_ALL_BLOCK, "FROM customers c", "AS balance"
    ),
    "customer_insert": _find_sql(
        CUST_ADD_BLOCK, "INSERT INTO customers (name, phone, notes)"
    ),
    "customer_update": _find_sql(
        CUST_UPDATE_BLOCK, "UPDATE customers", "SET name = ?"
    ),
    "customer_update_exists": _find_sql(
        CUST_UPDATE_BLOCK, "SELECT id FROM customers WHERE id = ?"
    ),
    "customer_delete": _find_sql(
        CUST_DELETE_BLOCK, "DELETE FROM customers"
    ),
    "customer_delete_exists": _find_sql(
        CUST_DELETE_BLOCK, "SELECT id, name FROM customers WHERE id = ?"
    ),
    "customer_sales_count": _find_sql(
        CUST_DELETE_BLOCK,
        "SELECT COUNT(*) AS count FROM sales WHERE customer_id = ?",
    ),
    "customer_payments_count": _find_sql(
        CUST_DELETE_BLOCK,
        "SELECT COUNT(*) AS count FROM customer_payments WHERE customer_id = ?",
    ),
    "statement_customer": _find_sql(
        CUST_STMT_BLOCK, "phone, notes", "FROM customers"
    ),
    "statement_sales": _find_sql(
        CUST_STMT_BLOCK, "FROM sales", "WHERE customer_id = ?"
    ),
    "statement_payments": _find_sql(
        CUST_STMT_BLOCK, "FROM customer_payments", "WHERE customer_id = ?"
    ),
    # Final-fixes: the statement query returns the stored
    # sr.deferred_credit per return; the handler reads it as-is.
    "statement_returns": _find_sql(
        CUST_STMT_BLOCK, "sale_deferred", "FROM sale_returns"
    ),
    "payment_customer_exists": _find_sql(
        CUST_PAY_BLOCK, "SELECT id, name FROM customers WHERE id = ?"
    ),
    "payment_insert": _find_sql(
        CUST_PAY_BLOCK, "INSERT INTO customer_payments"
    ),
    # --- shared ---
    "cashbox_insert": _find_sql(INDEX_JS, "INSERT INTO cashbox_transactions"),
    "audit_insert": _find_sql(INDEX_JS, "INSERT INTO audit_log"),
    # --- reports:getProfit (all-time: date filters stripped) ---
    "profit_sales": _find_sql(
        PROFIT_BLOCK, "SUM(si.line_total)", "FROM sale_items"
    ).replace("${dateFilter}", "")
     .replace("${periodFilter(period, 's2')}", "")
     .replace("${periodFilter(period, 's3')}", ""),
    "profit_money": _find_sql(
        PROFIT_BLOCK, "SUM(s.discount)", "SUM(s.paid_card)"
    ).replace("${dateFilter}", ""),
    # Final-fixes: profit expenses are computed from the
    # expense movements (treasury timing), not from the
    # expenses table. The movements later moved from
    # cashbox_transactions to their own expense_movements
    # table; same signed sum, new source table.
    "profit_expenses": _find_sql(
        PROFIT_BLOCK, "FROM expense_movements", "AS total_expenses"
    ).replace("${expenseDateFilter}", ""),
    "profit_returns": _find_sql(
        PROFIT_BLOCK, "SUM(sri.line_total)", "sale_return_item_batches"
    ).replace("${returnDateFilter}", "").replace("${dateFilter}", ""),
    # --- sales:getAll (print feed) ---
    "get_all_sales": _find_sql(
        BLOCKS["sales:getAll"],
        "SELECT s.id, s.total, s.discount, s.paid_cash, s.paid_card",
    ),
}


def permissions_for(role):
    if role == "owner":
        return list(ALL_PERMISSIONS)
    if role in ("morning", "evening"):
        return list(SHIFT_PERMISSIONS)
    return []


def require_permission(role, permission):
    if permission not in permissions_for(role):
        raise PermissionError("هذه العملية غير مسموحة لحساب الوردية")


def record_cashbox(conn, direction, source, reference_id, amount, notes=None):
    conn.execute(
        SQL["cashbox_insert"], (direction, source, reference_id, amount, notes)
    )


def log_audit(conn, action, entity, entity_id, details,
              user_id=1, username="owner"):
    conn.execute(
        SQL["audit_insert"],
        (user_id, username, action, entity, entity_id, details),
    )


# ---------------------------------------------------------------------------
# 3. Simulated handlers (order-faithful mirrors of production)
# ---------------------------------------------------------------------------

class HandlerError(Exception):
    pass


def _is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def _is_number(v):
    return (
        isinstance(v, (int, float))
        and not isinstance(v, bool)
        and math.isfinite(v)
    )


def complete_sale(conn, payload, role="owner"):
    """Simulation of ipcMain.handle('sales:complete') with 6E fields."""
    require_permission(role, "sales:create")

    items = payload
    discount_input = None
    paid_cash_input = None
    paid_card_input = None
    customer_id_input = None
    paid_deferred_input = None

    if isinstance(payload, dict):
        items = payload.get("items")
        discount_input = payload.get("discount")
        paid_cash_input = payload.get("paidCash")
        paid_card_input = payload.get("paidCard")
        customer_id_input = payload.get("customerId")
        paid_deferred_input = payload.get("paidDeferred")

    if not isinstance(items, list) or len(items) == 0:
        raise HandlerError("الفاتورة فارغة")

    if discount_input is not None and (
        not _is_number(discount_input) or discount_input < 0
    ):
        raise HandlerError("بيانات الخصم غير صحيحة")

    has_split = (
        paid_cash_input is not None
        or paid_card_input is not None
        or paid_deferred_input is not None
    )

    def payment_invalid(v):
        return v is not None and (not _is_number(v) or v < 0)

    if has_split and (
        payment_invalid(paid_cash_input)
        or payment_invalid(paid_card_input)
        or payment_invalid(paid_deferred_input)
    ):
        raise HandlerError("بيانات الدفع غير صحيحة")

    if customer_id_input is not None and (
        not _is_int(customer_id_input) or customer_id_input < 1
    ):
        raise HandlerError("بيانات العميل غير صحيحة")

    conn.execute("BEGIN")
    try:
        total = 0.0
        details = []

        for item in items:
            if (
                not item
                or not _is_int(item.get("id"))
                or item["id"] < 1
                or not _is_int(item.get("quantity"))
                or item["quantity"] < 1
            ):
                raise HandlerError("بيانات الصنف أو الكمية غير صحيحة")

            medicine = conn.execute(
                SQL["get_medicine"], (item["id"],)
            ).fetchone()
            if medicine is None:
                raise HandlerError("الدواء غير موجود")

            batches = conn.execute(
                SQL["get_batches"], (medicine["id"],)
            ).fetchall()
            available = sum(b["quantity"] for b in batches)
            if available < item["quantity"]:
                raise HandlerError(
                    f" الكمية المتاحة من {medicine['name']} غير كافية "
                )

            remaining = item["quantity"]
            total_cost = 0.0
            allocations = []
            for batch in batches:
                if remaining == 0:
                    break
                taken = min(batch["quantity"], remaining)
                allocations.append({
                    "batch_id": batch["id"],
                    "quantity": taken,
                    "unit_cost": batch["purchase_price"],
                })
                total_cost += taken * batch["purchase_price"]
                remaining -= taken

            unit_price = medicine["selling_price"]
            line_total = unit_price * item["quantity"]
            total += line_total
            details.append({
                "id": medicine["id"],
                "name": medicine["name"],
                "quantity": item["quantity"],
                "unit_cost": total_cost / item["quantity"],
                "unit_price": unit_price,
                "line_total": line_total,
                "allocations": allocations,
            })

        subtotal = total
        discount = (
            0 if discount_input is None else js_round2(discount_input)
        )

        if discount > subtotal + 1e-9:
            raise HandlerError("الخصم أكبر من إجمالي الفاتورة")

        net_total = js_round2(subtotal - discount)

        customer_id = customer_id_input

        if customer_id is not None:
            customer = conn.execute(
                SQL["sale_customer_exists"], (customer_id,)
            ).fetchone()
            if customer is None:
                raise HandlerError("العميل غير موجود")

        paid_cash = net_total
        paid_card = 0
        paid_deferred = 0

        if has_split:
            paid_cash = (
                0 if paid_cash_input is None else js_round2(paid_cash_input)
            )
            paid_card = (
                0 if paid_card_input is None else js_round2(paid_card_input)
            )
            paid_deferred = (
                0
                if paid_deferred_input is None
                else js_round2(paid_deferred_input)
            )

            if abs(paid_cash + paid_card + paid_deferred - net_total) > 0.01:
                raise HandlerError(
                    "مجموع المدفوع كاش وفيزا وآجل يجب أن يساوي صافي الفاتورة"
                )

        if paid_deferred > 0 and customer_id is None:
            raise HandlerError("البيع الآجل يتطلب اختيار عميل")

        cur = conn.execute(
            SQL["insert_sale"],
            (
                # v2.7.0: paid_wallet/paid_instapay appended.
                net_total, discount, paid_cash, paid_card,
                customer_id, paid_deferred, 0, 0,
            ),
        )
        sale_id = cur.lastrowid

        for item in details:
            cur = conn.execute(
                SQL["insert_sale_item"],
                (
                    sale_id,
                    item["id"],
                    item["name"],
                    item["quantity"],
                    item["unit_price"],
                    item["line_total"],
                    item["unit_cost"],
                    1,  # cost_recorded
                ),
            )
            sale_item_id = cur.lastrowid
            for alloc in item["allocations"]:
                cur = conn.execute(
                    SQL["update_batch_sale"],
                    (alloc["quantity"], alloc["batch_id"], alloc["quantity"]),
                )
                if cur.rowcount != 1:
                    raise HandlerError("تعذر تحديث الدفعة")
                conn.execute(
                    SQL["insert_alloc"],
                    (
                        sale_item_id,
                        alloc["batch_id"],
                        alloc["quantity"],
                        alloc["unit_cost"],
                    ),
                )

        if paid_cash > 0:
            record_cashbox(conn, "in", "sale", sale_id, paid_cash)

        log_audit(
            conn, "sale_create", "sales", sale_id,
            "فاتورة بيع بإجمالي " + str(net_total),
        )

        conn.execute("COMMIT")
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
    except Exception:
        conn.execute("ROLLBACK")
        raise


def complete_return(conn, data, role="owner"):
    """Simulation of ipcMain.handle('sales:return') with the 6E split."""
    require_permission(role, "sales:return")

    if (
        not data
        or not _is_int(data.get("saleId"))
        or data["saleId"] < 1
        or not isinstance(data.get("items"), list)
        or len(data["items"]) == 0
    ):
        raise HandlerError("بيانات المرتجع غير صحيحة")

    conn.execute("BEGIN")
    try:
        sale = conn.execute(
            SQL["sale_exists"], (data["saleId"],)
        ).fetchone()
        if sale is None:
            raise HandlerError("فاتورة البيع غير موجودة")

        items_subtotal = conn.execute(
            SQL["sale_items_subtotal"], (data["saleId"],)
        ).fetchone()["subtotal"]
        previously_refunded = conn.execute(
            SQL["sale_prev_refunded"], (data["saleId"],)
        ).fetchone()["refunded"]

        discount_factor = (
            sale["total"] / items_subtotal if items_subtotal > 0 else 1
        )
        refund_allowance = max(
            0.0, js_round2(sale["total"] - previously_refunded)
        )

        reason = data.get("reason")
        reason = reason.strip() or None if isinstance(reason, str) else None

        cur = conn.execute(SQL["insert_return"], (data["saleId"], reason))
        return_id = cur.lastrowid

        returned_ids = set()
        total_refund = 0.0

        for item in data["items"]:
            if (
                not item
                or not _is_int(item.get("saleItemId"))
                or item["saleItemId"] < 1
                or not _is_int(item.get("quantity"))
                or item["quantity"] < 1
                or item["saleItemId"] in returned_ids
            ):
                raise HandlerError("بيانات صنف المرتجع غير صحيحة أو مكررة")
            returned_ids.add(item["saleItemId"])

            sale_item = conn.execute(
                SQL["get_sale_item"], (item["saleItemId"], data["saleId"])
            ).fetchone()
            if sale_item is None:
                raise HandlerError("الصنف غير موجود في فاتورة البيع")

            allocations = conn.execute(
                SQL["get_allocations"], (sale_item["id"],)
            ).fetchall()

            if (
                len(allocations) == 0
                or sum(a["quantity"] for a in allocations)
                != sale_item["quantity"]
            ):
                raise HandlerError(
                    "لا يمكن إرجاع هذا الصنف لعدم وجود بيانات التشغيلات الأصلية"
                )

            available = sum(a["remaining_quantity"] for a in allocations)
            if item["quantity"] > available:
                raise HandlerError(
                    f" الكمية المرتجعة أكبر من الكمية المتبقية من "
                    f"{sale_item['medicine_name']}"
                )

            gross_line_total = item["quantity"] * sale_item["unit_price"]
            factored_line_total = js_round2(
                gross_line_total * discount_factor
            )
            line_total = max(
                0.0, min(factored_line_total, refund_allowance)
            )
            refund_allowance = js_round2(refund_allowance - line_total)

            cur = conn.execute(
                SQL["insert_return_item"],
                (
                    return_id,
                    sale_item["id"],
                    item["quantity"],
                    sale_item["unit_price"],
                    line_total,
                ),
            )
            return_item_id = cur.lastrowid

            remaining = item["quantity"]
            for alloc in allocations:
                if remaining == 0:
                    break
                can_return = min(alloc["remaining_quantity"], remaining)
                if can_return <= 0:
                    continue
                cur = conn.execute(
                    SQL["update_batch_return"],
                    (can_return, alloc["batch_id"]),
                )
                if cur.rowcount != 1:
                    raise HandlerError("تعذر إعادة الكمية للمخزون")
                conn.execute(
                    SQL["insert_return_batch"],
                    (
                        return_item_id,
                        alloc["batch_id"],
                        can_return,
                        alloc["unit_cost"],
                    ),
                )
                remaining -= can_return

            if remaining != 0:
                raise HandlerError("تعذر توزيع كمية المرتجع على التشغيلات")

            total_refund += line_total

        # Final-fixes mirror: the refund is split across the
        # ORIGINAL invoice's payment means (cash/card/deferred
        # shares of the net total) with cumulative rounding, and
        # the split is STORED on the return row. The deferred
        # part is capped at the customer's outstanding debt right
        # now (deferred - payments - stored return credits); any
        # excess over the debt becomes cash. Only the cash part
        # leaves the drawer; the card part never touches it.
        payment = conn.execute(
            "SELECT discount, paid_cash, paid_card, paid_wallet, paid_instapay FROM sales"
            " WHERE id = ?",
            (data["saleId"],),
        ).fetchone()
        net_total = sale["total"]
        card_share = deferred_share = 0.0
        if net_total > 0:
            card_share = (payment["paid_card"] or 0) / net_total
            deferred_share = (sale["deferred_amount"] or 0) / net_total
        card_refund = js_round2(
            js_round2((previously_refunded + total_refund) * card_share)
            - js_round2(previously_refunded * card_share)
        )
        deferred_gross = js_round2(
            js_round2(
                (previously_refunded + total_refund) * deferred_share
            )
            - js_round2(previously_refunded * deferred_share)
        )
        cash_part = js_round2(
            total_refund - card_refund - deferred_gross
        )
        if cash_part < 0:
            card_refund = max(0.0, js_round2(card_refund + cash_part))
            cash_part = js_round2(
                total_refund - card_refund - deferred_gross
            )
            if cash_part < 0:
                deferred_gross = js_round2(total_refund - card_refund)
                cash_part = 0.0
        deferred_credit = deferred_gross
        if sale["customer_id"]:
            debt = conn.execute(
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
            deferred_credit = max(
                0.0, min(deferred_gross, js_round2(debt))
            )
        cash_refund = js_round2(
            cash_part + (deferred_gross - deferred_credit)
        )

        conn.execute(
            SQL["update_refund"],
            (total_refund, cash_refund, card_refund, deferred_credit,
             return_id),
        )

        if cash_refund > 0:
            record_cashbox(conn, "out", "sale_return", return_id, cash_refund)

        log_audit(
            conn, "sale_return", "sale_returns", return_id,
            "مرتجع بيع لفاتورة " + str(data["saleId"])
            + " بمبلغ مسترد " + str(total_refund),
        )

        conn.execute("COMMIT")
        return {
            "success": True,
            "returnId": return_id,
            "totalRefund": total_refund,
            "cashRefund": cash_refund,
            "cardRefund": card_refund,
            "deferredRefund": deferred_credit,
        }
    except Exception:
        conn.execute("ROLLBACK")
        raise


def customers_get_all(conn, role="owner"):
    """Simulation of ipcMain.handle('customers:getAll')."""
    require_permission(role, "customers:view")
    return conn.execute(SQL["customers_get_all"]).fetchall()


def customers_add(conn, data, role="owner"):
    """Simulation of ipcMain.handle('customers:add')."""
    require_permission(role, "customers:view")

    name = (
        data["name"].strip()
        if data and isinstance(data.get("name"), str)
        else ""
    )
    phone = (
        data["phone"].strip() or None
        if data and isinstance(data.get("phone"), str)
        else None
    )
    notes = (
        data["notes"].strip() or None
        if data and isinstance(data.get("notes"), str)
        else None
    )

    if not name:
        raise HandlerError("اسم العميل مطلوب")

    cur = conn.execute(SQL["customer_insert"], (name, phone, notes))
    customer_id = cur.lastrowid

    log_audit(conn, "customer_add", "customers", customer_id,
              "إضافة عميل: " + name)

    return {"success": True, "id": customer_id}


def customers_update(conn, data, role="owner"):
    """Simulation of ipcMain.handle('customers:update')."""
    require_permission(role, "customers:manage")

    name = (
        data["name"].strip()
        if data and isinstance(data.get("name"), str)
        else ""
    )
    phone = (
        data["phone"].strip() or None
        if data and isinstance(data.get("phone"), str)
        else None
    )
    notes = (
        data["notes"].strip() or None
        if data and isinstance(data.get("notes"), str)
        else None
    )

    if (
        not data
        or not _is_int(data.get("id"))
        or data["id"] < 1
        or not name
    ):
        raise HandlerError("بيانات العميل غير صحيحة: الاسم مطلوب")

    existing = conn.execute(
        SQL["customer_update_exists"], (data["id"],)
    ).fetchone()
    if existing is None:
        raise HandlerError("العميل غير موجود")

    conn.execute(
        SQL["customer_update"], (name, phone, notes, data["id"])
    )

    log_audit(conn, "customer_update", "customers", data["id"],
              "تعديل بيانات عميل: " + name)

    return {"success": True}


def customers_delete(conn, customer_id, role="owner"):
    """Simulation of ipcMain.handle('customers:delete')."""
    require_permission(role, "customers:manage")

    if not _is_int(customer_id) or customer_id < 1:
        raise HandlerError("رقم العميل غير صحيح")

    customer = conn.execute(
        SQL["customer_delete_exists"], (customer_id,)
    ).fetchone()
    if customer is None:
        raise HandlerError("العميل غير موجود")

    sales_count = conn.execute(
        SQL["customer_sales_count"], (customer_id,)
    ).fetchone()["count"]
    payments_count = conn.execute(
        SQL["customer_payments_count"], (customer_id,)
    ).fetchone()["count"]

    if sales_count > 0 or payments_count > 0:
        raise HandlerError("لا يمكن حذف عميل له فواتير أو دفعات مسجلة")

    conn.execute(SQL["customer_delete"], (customer_id,))

    log_audit(conn, "customer_delete", "customers", customer_id,
              "حذف عميل: " + customer["name"])

    return {"success": True}


def customers_get_statement(conn, data, role="owner"):
    """Simulation of ipcMain.handle('customers:getStatement')."""
    require_permission(role, "customers:view")

    customer_id = (
        data["customerId"]
        if data and _is_int(data.get("customerId"))
        else None
    )
    if customer_id is None or customer_id < 1:
        raise HandlerError("رقم العميل غير صحيح")

    customer = conn.execute(
        SQL["statement_customer"], (customer_id,)
    ).fetchone()
    if customer is None:
        raise HandlerError("العميل غير موجود")

    sales = conn.execute(
        SQL["statement_sales"], (customer_id,)
    ).fetchall()
    payments = conn.execute(
        SQL["statement_payments"], (customer_id,)
    ).fetchall()
    returns = conn.execute(
        SQL["statement_returns"], (customer_id,)
    ).fetchall()

    # Final-fixes: each return's deferred credit is read from
    # the STORED sr.deferred_credit column (written by
    # sales:return at return time, debt-capped), exactly as the
    # production handler does now — no derivation at read time.
    returns = [dict(row) for row in returns]

    entries = []
    for sale in sales:
        entries.append({
            "type": "sale",
            "id": sale["id"],
            "created_at": sale["created_at"],
            "total": sale["total"],
            "deferred": sale["deferred_amount"],
            "amount": sale["deferred_amount"],
        })
    for sale_return in returns:
        entries.append({
            "type": "return",
            "id": sale_return["id"],
            "sale_id": sale_return["sale_id"],
            "created_at": sale_return["created_at"],
            "total_refund": sale_return["total_refund"],
            "deferred_credit": sale_return["deferred_credit"],
            "amount": sale_return["deferred_credit"],
        })
    for payment in payments:
        entries.append({
            "type": "payment",
            "id": payment["id"],
            "created_at": payment["created_at"],
            "amount": payment["amount"],
            "notes": payment["notes"],
            # v2.7.1: repayment method in the statement.
            "payment_method": payment["payment_method"] or "cash",
        })

    type_rank = {"sale": 0, "return": 1, "payment": 2}
    entries.sort(
        key=lambda e: (e["created_at"], type_rank[e["type"]], e["id"])
    )

    balance = 0.0
    for entry in entries:
        delta = entry["amount"] if entry["type"] == "sale" else -entry["amount"]
        balance = js_round2(balance + delta)
        entry["balance_after"] = balance

    totals = {
        "total_deferred": js_round2(
            sum(s["deferred_amount"] for s in sales)
        ),
        "total_paid": js_round2(sum(p["amount"] for p in payments)),
        "return_credits": js_round2(
            sum(r["deferred_credit"] for r in returns)
        ),
    }

    return {
        "customer": dict(customer),
        "entries": entries,
        "balance": balance,
        "totals": totals,
    }


def customers_record_payment(conn, data, role="owner"):
    """Simulation of ipcMain.handle('customers:recordPayment')."""
    require_permission(role, "customers:view")

    if (
        not data
        or not _is_int(data.get("customerId"))
        or data["customerId"] < 1
        or not _is_number(data.get("amount"))
        or data["amount"] <= 0
    ):
        raise HandlerError(
            "بيانات الدفعة غير صحيحة: العميل والمبلغ (أكبر من صفر) مطلوبان"
        )

    # Part 4 (2.19.10) mirror: >2 decimals refused, not rounded.
    _cents = data["amount"] * 100
    if abs(_cents - math.floor(_cents + 0.5)) > max(
            1e-6, abs(data["amount"]) * 1e-12):
        raise HandlerError(
            "مبلغ دفعة العميل مكتوب بأكثر من خانتين عشريتين")
    amount = js_round2(data["amount"])
    if amount <= 0:
        raise HandlerError(
            "بيانات الدفعة غير صحيحة: العميل والمبلغ (أكبر من صفر) مطلوبان"
        )

    notes = (
        data["notes"].strip() or None
        if isinstance(data.get("notes"), str)
        else None
    )

    # v2.7.1: repayment payment method; absent = cash,
    # unknown rejected, drawer movement only for cash.
    method_labels = {
        "cash": "كاش", "card": "فيزا/كارت",
        "wallet": "محفظة إلكترونية", "instapay": "إنستا باي",
    }
    payment_method = data.get("paymentMethod") or "cash"
    if payment_method not in method_labels:
        raise HandlerError("وسيلة دفع الدفعة غير صحيحة")

    conn.execute("BEGIN")
    try:
        customer = conn.execute(
            SQL["payment_customer_exists"], (data["customerId"],)
        ).fetchone()
        if customer is None:
            raise HandlerError("العميل غير موجود")

        cur = conn.execute(
            SQL["payment_insert"],
            (data["customerId"], amount, notes, payment_method),
        )
        payment_id = cur.lastrowid

        if payment_method == "cash":
            record_cashbox(
                conn, "in", "customer_payment", payment_id, amount
            )

        log_audit(
            conn, "customer_payment", "customer_payments", payment_id,
            "دفعة آجل من العميل " + customer["name"]
            + " بمبلغ " + str(amount)
            + " بوسيلة دفع: " + method_labels[payment_method],
        )

        conn.execute("COMMIT")
        return {"success": True, "id": payment_id,
                "paymentMethod": payment_method}
    except Exception:
        conn.execute("ROLLBACK")
        raise


def get_profit(conn, role="owner"):
    """Simulation of ipcMain.handle('reports:getProfit') — all-time."""
    require_permission(role, "reports:view")

    sales_report = conn.execute(SQL["profit_sales"]).fetchone()
    money = conn.execute(SQL["profit_money"]).fetchone()
    expense_report = conn.execute(SQL["profit_expenses"]).fetchone()
    returns_report = conn.execute(SQL["profit_returns"]).fetchone()

    total_returns = returns_report["total_returns"]
    total_return_cost = returns_report["total_return_cost"]

    net_sales = (
        sales_report["total_sales"] - money["total_discount"] - total_returns
    )
    net_cost = sales_report["total_cost"] - total_return_cost
    # Part 6 (2.19.10): displayed uncosted line is the net
    # subtracted amount, rounded to the piaster — not gross.
    uncosted_net = js_round2(returns_report["uncosted_net_sales"]
                             - returns_report["uncosted_returns"])
    gross_profit = (net_sales - uncosted_net) - net_cost

    return {
        "invoice_count": sales_report["invoice_count"],
        "total_sales": net_sales,
        "total_cost": net_cost,
        "gross_profit": gross_profit,
        "uncosted_sales": uncosted_net,
        "total_returns": total_returns,
        "total_return_cost": total_return_cost,
        "total_discount": money["total_discount"],
        "total_card": money["total_card"] - returns_report["card_refunds"],
        "total_expenses": expense_report["total_expenses"],
        "net_profit": gross_profit - expense_report["total_expenses"],
    }


# ---------------------------------------------------------------------------
# 4. Fixtures & helpers
# ---------------------------------------------------------------------------

FAR = "2099-01-01"


def seed_catalog(conn):
    """Medicines A (100/60), B (50/20), C (33.33/10) with batches."""
    conn.execute(
        "INSERT INTO medicines (id, name, barcode, purchase_price,"
        " selling_price, min_stock) VALUES (1, 'دواء أ', 'A1', 60, 100, 10)"
    )
    conn.execute(
        "INSERT INTO medicines (id, name, barcode, purchase_price,"
        " selling_price, min_stock) VALUES (2, 'دواء ب', 'B1', 20, 50, 10)"
    )
    conn.execute(
        "INSERT INTO medicines (id, name, barcode, purchase_price,"
        " selling_price, min_stock) VALUES (3, 'دواء ج', 'C1', 10, 33.33, 10)"
    )
    conn.execute(
        "INSERT INTO batches (id, medicine_id, batch_number, quantity,"
        " purchase_price, selling_price, expiry_date)"
        " VALUES (1, 1, 'BA', 50, 60, 100, ?)", (FAR,)
    )
    conn.execute(
        "INSERT INTO batches (id, medicine_id, batch_number, quantity,"
        " purchase_price, selling_price, expiry_date)"
        " VALUES (2, 2, 'BB', 50, 20, 50, ?)", (FAR,)
    )
    conn.execute(
        "INSERT INTO batches (id, medicine_id, batch_number, quantity,"
        " purchase_price, selling_price, expiry_date)"
        " VALUES (3, 3, 'BC', 10, 10, 33.33, ?)", (FAR,)
    )


def batch_qty(conn, batch_id):
    return conn.execute(
        "SELECT quantity FROM batches WHERE id = ?", (batch_id,)
    ).fetchone()["quantity"]


def sale_row(conn, sale_id):
    return conn.execute(
        "SELECT * FROM sales WHERE id = ?", (sale_id,)
    ).fetchone()


def sale_item_id(conn, sale_id, medicine_id):
    return conn.execute(
        "SELECT id FROM sale_items WHERE sale_id = ? AND medicine_id = ?",
        (sale_id, medicine_id),
    ).fetchone()["id"]


def cashbox_rows(conn, source=None, reference_id=None):
    q = "SELECT * FROM cashbox_transactions WHERE 1 = 1"
    params = []
    if source is not None:
        q += " AND source = ?"
        params.append(source)
    if reference_id is not None:
        q += " AND reference_id = ?"
        params.append(reference_id)
    return conn.execute(q + " ORDER BY id ASC", params).fetchall()


def balance_of(conn, customer_id, role="owner"):
    for row in customers_get_all(conn, role):
        if row["id"] == customer_id:
            return row
    return None


def snapshot(conn):
    return {
        "sales": conn.execute("SELECT COUNT(*) c FROM sales").fetchone()["c"],
        "payments": conn.execute(
            "SELECT COUNT(*) c FROM customer_payments"
        ).fetchone()["c"],
        "cashbox": conn.execute(
            "SELECT COUNT(*) c FROM cashbox_transactions"
        ).fetchone()["c"],
        "batches": [
            tuple(r)
            for r in conn.execute("SELECT id, quantity FROM batches ORDER BY id")
        ],
    }


def expect_handler_error(name, fn, needle):
    try:
        fn()
    except HandlerError as e:
        check(name, needle in str(e), f"(message: {e})")
        return
    except Exception as e:  # wrong exception type is a failure
        check(name, False, f"(wrong exception: {type(e).__name__}: {e})")
        return
    check(name, False, "(no error raised)")


def expect_permission_error(name, fn):
    try:
        fn()
    except PermissionError:
        check(name, True)
        return
    except Exception as e:
        check(name, False, f"(wrong exception: {type(e).__name__}: {e})")
        return
    check(name, False, "(no error raised)")


# ---------------------------------------------------------------------------
# 5. Static checks
# ---------------------------------------------------------------------------

print("== S) Static checks: schema, guards, permissions, wiring, UI, guide ==")
for alter in NEW_SALES_ALTERS:
    check(f"database.js contains: {alter[9:60]}...", alter in DATABASE_JS)
check(
    "database.js creates customers & customer_payments tables",
    "CREATE TABLE IF NOT EXISTS customers" in DATABASE_JS
    and "CREATE TABLE IF NOT EXISTS customer_payments" in DATABASE_JS,
)
check(
    "guards: view channels use customers:view, manage channels customers:manage",
    guard_of("customers:getAll") == ("permission", "customers:view")
    and guard_of("customers:add") == ("permission", "customers:view")
    and guard_of("customers:getStatement") == ("permission", "customers:view")
    and guard_of("customers:recordPayment") == ("permission", "customers:view")
    and guard_of("customers:update") == ("permission", "customers:manage")
    and guard_of("customers:delete") == ("permission", "customers:manage"),
)
check(
    "guards unchanged: sales:complete / sales:return / reports:getProfit",
    guard_of("sales:complete") == ("permission", "sales:create")
    and guard_of("sales:return") == ("permission", "sales:return")
    and guard_of("reports:getProfit") == ("permission", "reports:view"),
)
check(
    "shifts HAVE customers:view but LACK customers:manage",
    "customers:view" in SHIFT_PERMISSIONS
    and "customers:manage" not in SHIFT_PERMISSIONS,
)
check(
    "owner has both customers permissions",
    "customers:view" in ALL_PERMISSIONS
    and "customers:manage" in ALL_PERMISSIONS,
)
check(
    "recordPayment writes an 'in' customer_payment cashbox movement",
    "recordCashbox('in', 'customer_payment', paymentId, amount)"
    in CUST_PAY_BLOCK,
)
check(
    "sale cashbox still records paidCash only",
    "recordCashbox('in', 'sale', saleId, paidCash)" in SALE_BLOCK,
)
check(
    "return cashbox records the cash part only (cashRefund)",
    "recordCashbox('out', 'sale_return', returnId, cashRefund)"
    in RETURN_BLOCK,
)
for fn_name, channel in [
    ("getCustomers", "customers:getAll"),
    ("addCustomer", "customers:add"),
    ("updateCustomer", "customers:update"),
    ("deleteCustomer", "customers:delete"),
    ("getCustomerStatement", "customers:getStatement"),
    ("recordCustomerPayment", "customers:recordPayment"),
]:
    check(
        f"preload exposes {fn_name} -> {channel}",
        fn_name in PRELOAD_JS and channel in PRELOAD_JS,
    )
for marker in [
    'id="customers"',
    'id="saleCustomer"',
    'id="salePaidDeferred"',
    'id="customerRows"',
    'id="customerStatementPanel"',
    'id="statementRows"',
    "openCustomers()",
    "payload.customerId",
    "payload.paidDeferred",
    'id="printInvoiceCustomer"',
    'id="printInvoiceDeferred"',
    "customer_payment: 'دفعة عميل آجل'",
    "data-perm-any=\"customers:view,customers:manage\"",
]:
    check(f"index.html contains {marker}", marker in INDEX_HTML)
check(
    "user guide documents customers & deferred sales",
    "العملاء والبيع الآجل" in USER_GUIDE,
)

# ---------------------------------------------------------------------------
# 6. Behaviour: fully deferred sale
# ---------------------------------------------------------------------------

print("== A) Fully deferred sale: balance accrues, drawer untouched ==")
conn = fresh_db()
seed_catalog(conn)

cust_a = customers_add(conn, {"name": "عميل أ", "phone": "0100"})["id"]
check("customer added with id 1", cust_a == 1)

sale_a = complete_sale(conn, {
    "items": [{"id": 1, "quantity": 2}],
    "customerId": cust_a,
    "paidCash": 0,
    "paidCard": 0,
    "paidDeferred": 200,
})
check(
    "result: net 200, deferred 200, cash 0, customer linked",
    approx(sale_a["total"], 200) and approx(sale_a["paidDeferred"], 200)
    and approx(sale_a["paidCash"], 0) and sale_a["customerId"] == cust_a,
    f"(got {sale_a})",
)
row = sale_row(conn, sale_a["saleId"])
check(
    "sales row stores customer_id and deferred_amount",
    row["customer_id"] == cust_a and approx(row["deferred_amount"], 200),
    f"(got {dict(row)})",
)
check(
    "no cashbox movement for a fully deferred sale",
    len(cashbox_rows(conn, "sale", sale_a["saleId"])) == 0
    and len(cashbox_rows(conn)) == 0,
)
bal = balance_of(conn, cust_a)
check(
    "derived balance: deferred 200, paid 0, credits 0, balance 200",
    approx(bal["total_deferred"], 200) and approx(bal["total_paid"], 0)
    and approx(bal["return_credits"], 0) and approx(bal["balance"], 200),
    f"(got {dict(bal)})",
)
stmt = customers_get_statement(conn, {"customerId": cust_a})
check(
    "statement: one sale entry with balance_after 200",
    len(stmt["entries"]) == 1
    and stmt["entries"][0]["type"] == "sale"
    and approx(stmt["entries"][0]["balance_after"], 200)
    and approx(stmt["balance"], 200),
    f"(got {stmt['entries']})",
)

# ---------------------------------------------------------------------------
# 7. Behaviour: partial deferred + discount, then a payment
# ---------------------------------------------------------------------------

print("== B/C) Partial deferred sale (with discount), then a payment ==")
conn = fresh_db()
seed_catalog(conn)

cust_b = customers_add(conn, {"name": "عميلة ب"})["id"]
sale_b = complete_sale(conn, {
    "items": [{"id": 1, "quantity": 2}, {"id": 2, "quantity": 1}],
    "discount": 50,
    "customerId": cust_b,
    "paidCash": 120,
    "paidDeferred": 80,
})
check(
    "result: subtotal 250, discount 50, net 200, cash 120, deferred 80",
    approx(sale_b["subtotal"], 250) and approx(sale_b["discount"], 50)
    and approx(sale_b["total"], 200) and approx(sale_b["paidCash"], 120)
    and approx(sale_b["paidDeferred"], 80),
    f"(got {sale_b})",
)
sale_cash = cashbox_rows(conn, "sale", sale_b["saleId"])
check(
    "cashbox records the cash part only (120)",
    len(sale_cash) == 1 and sale_cash[0]["direction"] == "in"
    and approx(sale_cash[0]["amount"], 120),
)
bal = balance_of(conn, cust_b)
check(
    "balance after partial sale is the deferred 80",
    approx(bal["balance"], 80) and approx(bal["total_deferred"], 80),
    f"(got {dict(bal)})",
)

pay = customers_record_payment(conn, {
    "customerId": cust_b, "amount": 50, "notes": "دفعة أولى",
})
pay_cash = cashbox_rows(conn, "customer_payment", pay["id"])
check(
    "payment writes an 'in' customer_payment cashbox movement of 50",
    len(pay_cash) == 1 and pay_cash[0]["direction"] == "in"
    and approx(pay_cash[0]["amount"], 50),
)
bal = balance_of(conn, cust_b)
check(
    "balance drops to 30 after the payment",
    approx(bal["balance"], 30) and approx(bal["total_paid"], 50),
    f"(got {dict(bal)})",
)
stmt = customers_get_statement(conn, {"customerId": cust_b})
check(
    "statement order & running balance: sale 80 -> payment 30",
    [e["type"] for e in stmt["entries"]] == ["sale", "payment"]
    and approx(stmt["entries"][0]["balance_after"], 80)
    and approx(stmt["entries"][1]["balance_after"], 30)
    and approx(stmt["balance"], 30)
    and approx(stmt["totals"]["total_deferred"], 80)
    and approx(stmt["totals"]["total_paid"], 50)
    and approx(stmt["totals"]["return_credits"], 0),
    f"(got {stmt['entries']})",
)
audit_actions = [
    r["action"]
    for r in conn.execute(
        "SELECT action FROM audit_log ORDER BY id ASC"
    ).fetchall()
]
check(
    "audit trail records customer_add, sale_create, customer_payment",
    audit_actions == ["customer_add", "sale_create", "customer_payment"],
    f"(got {audit_actions})",
)

# ---------------------------------------------------------------------------
# 8. Behaviour: return against a partially deferred invoice
# ---------------------------------------------------------------------------

print("== D) Return split: cash part to the drawer, deferred part to debt ==")
conn = fresh_db()
seed_catalog(conn)

cust_d = customers_add(conn, {"name": "عميل د"})["id"]
sale_d = complete_sale(conn, {
    "items": [{"id": 1, "quantity": 2}, {"id": 2, "quantity": 1}],
    "discount": 50,
    "customerId": cust_d,
    "paidCash": 120,
    "paidDeferred": 80,
})
item_b = sale_item_id(conn, sale_d["saleId"], 2)
ret_d = complete_return(conn, {
    "saleId": sale_d["saleId"],
    "items": [{"saleItemId": item_b, "quantity": 1}],
})
check(
    "refund 40 (50 x 0.8 discount factor) splits 24 cash / 16 deferred",
    approx(ret_d["totalRefund"], 40)
    and approx(ret_d["cashRefund"], 24)
    and approx(ret_d["deferredRefund"], 16),
    f"(got {ret_d})",
)
ret_row = conn.execute(
    "SELECT total_refund FROM sale_returns WHERE id = ?",
    (ret_d["returnId"],),
).fetchone()
check(
    "sale_returns.total_refund keeps the FULL refund (40)",
    approx(ret_row["total_refund"], 40),
)
out_rows = cashbox_rows(conn, "sale_return", ret_d["returnId"])
check(
    "cashbox 'out' is the cash part only (24)",
    len(out_rows) == 1 and out_rows[0]["direction"] == "out"
    and approx(out_rows[0]["amount"], 24),
)
bal = balance_of(conn, cust_d)
check(
    "balance: 80 deferred - 16 return credit = 64",
    approx(bal["balance"], 64) and approx(bal["return_credits"], 16),
    f"(got {dict(bal)})",
)
check(
    "returned quantity is back in batch B (49 -> 50)",
    batch_qty(conn, 2) == 50,
)

# ---------------------------------------------------------------------------
# 9. Behaviour: full statement chronology (timestamps normalised)
# ---------------------------------------------------------------------------

print("== E) Statement: sale -> payment -> return with running balance ==")
conn = fresh_db()
seed_catalog(conn)

cust_e = customers_add(conn, {"name": "عميل هـ"})["id"]
sale_e = complete_sale(conn, {
    "items": [{"id": 1, "quantity": 2}, {"id": 2, "quantity": 1}],
    "discount": 50,
    "customerId": cust_e,
    "paidCash": 120,
    "paidDeferred": 80,
})
pay_e = customers_record_payment(conn, {
    "customerId": cust_e, "amount": 50,
})
item_b_e = sale_item_id(conn, sale_e["saleId"], 2)
ret_e = complete_return(conn, {
    "saleId": sale_e["saleId"],
    "items": [{"saleItemId": item_b_e, "quantity": 1}],
})
# Test-only timestamp normalisation so chronology does not depend
# on same-second ties (production orders by created_at first).
conn.execute(
    "UPDATE sales SET created_at = '2026-01-01 10:00:00' WHERE id = ?",
    (sale_e["saleId"],),
)
conn.execute(
    "UPDATE customer_payments SET created_at = '2026-01-02 10:00:00'"
    " WHERE id = ?",
    (pay_e["id"],),
)
conn.execute(
    "UPDATE sale_returns SET created_at = '2026-01-03 10:00:00'"
    " WHERE id = ?",
    (ret_e["returnId"],),
)
stmt = customers_get_statement(conn, {"customerId": cust_e})
check(
    "entries in chronological order: sale, payment, return",
    [e["type"] for e in stmt["entries"]] == ["sale", "payment", "return"],
    f"(got {[e['type'] for e in stmt['entries']]})",
)
check(
    "running balances: 80 -> 30 -> 14",
    approx(stmt["entries"][0]["balance_after"], 80)
    and approx(stmt["entries"][1]["balance_after"], 30)
    and approx(stmt["entries"][2]["balance_after"], 14),
    f"(got {[e['balance_after'] for e in stmt['entries']]})",
)
check(
    "return entry carries its deferred credit (16) and sale link",
    approx(stmt["entries"][2]["deferred_credit"], 16)
    and stmt["entries"][2]["sale_id"] == sale_e["saleId"],
)
check(
    "statement totals & final balance match customers:getAll",
    approx(stmt["totals"]["total_deferred"], 80)
    and approx(stmt["totals"]["total_paid"], 50)
    and approx(stmt["totals"]["return_credits"], 16)
    and approx(stmt["balance"], 14)
    and approx(balance_of(conn, cust_e)["balance"], 14),
)

# ---------------------------------------------------------------------------
# 10. Behaviour: return against a fully deferred invoice
# ---------------------------------------------------------------------------

print("== K) Fully deferred return: no cash leaves the drawer ==")
conn = fresh_db()
seed_catalog(conn)

cust_k = customers_add(conn, {"name": "عميل ك"})["id"]
sale_k = complete_sale(conn, {
    "items": [{"id": 1, "quantity": 2}],
    "customerId": cust_k,
    "paidCash": 0,
    "paidCard": 0,
    "paidDeferred": 200,
})
item_a_k = sale_item_id(conn, sale_k["saleId"], 1)
ret_k = complete_return(conn, {
    "saleId": sale_k["saleId"],
    "items": [{"saleItemId": item_a_k, "quantity": 1}],
})
check(
    "refund 100 splits 0 cash / 100 deferred",
    approx(ret_k["totalRefund"], 100)
    and approx(ret_k["cashRefund"], 0)
    and approx(ret_k["deferredRefund"], 100),
    f"(got {ret_k})",
)
check(
    "no cashbox movement at all for the fully deferred return",
    len(cashbox_rows(conn)) == 0,
)
check(
    "balance halves to 100",
    approx(balance_of(conn, cust_k)["balance"], 100),
)

# ---------------------------------------------------------------------------
# 11. Behaviour: rejections leave no trace
# ---------------------------------------------------------------------------

print("== F) Rejections: deferred without customer, bad splits, bad data ==")
conn = fresh_db()
seed_catalog(conn)
cust_f = customers_add(conn, {"name": "عميل و"})["id"]
before = snapshot(conn)

expect_handler_error(
    "deferred amount without a customer is rejected",
    lambda: complete_sale(conn, {
        "items": [{"id": 1, "quantity": 2}],
        "paidCash": 100, "paidDeferred": 100,
    }),
    "البيع الآجل يتطلب اختيار عميل",
)
expect_handler_error(
    "split that does not sum to the net is rejected",
    lambda: complete_sale(conn, {
        "items": [{"id": 1, "quantity": 2}],
        "customerId": cust_f, "paidCash": 100, "paidDeferred": 50,
    }),
    "مجموع المدفوع كاش وفيزا وآجل",
)
expect_handler_error(
    "deferred sale for a nonexistent customer is rejected",
    lambda: complete_sale(conn, {
        "items": [{"id": 1, "quantity": 1}],
        "customerId": 999, "paidDeferred": 100,
    }),
    "العميل غير موجود",
)
expect_handler_error(
    "negative deferred amount is rejected",
    lambda: complete_sale(conn, {
        "items": [{"id": 1, "quantity": 1}],
        "customerId": cust_f, "paidDeferred": -5,
    }),
    "بيانات الدفع غير صحيحة",
)
expect_handler_error(
    "payment 10.005 refused (more than two decimals)",
    lambda: customers_record_payment(conn, {
        "customerId": cust_f, "amount": 10.005,
    }),
    "خانتين عشريتين",
)
expect_handler_error(
    "payment of zero is rejected",
    lambda: customers_record_payment(conn, {
        "customerId": cust_f, "amount": 0,
    }),
    "بيانات الدفعة غير صحيحة",
)
expect_handler_error(
    "payment for a nonexistent customer is rejected",
    lambda: customers_record_payment(conn, {
        "customerId": 999, "amount": 10,
    }),
    "العميل غير موجود",
)
expect_handler_error(
    "customer with an empty name is rejected",
    lambda: customers_add(conn, {"name": "   "}),
    "اسم العميل مطلوب",
)
expect_handler_error(
    "statement for a nonexistent customer is rejected",
    lambda: customers_get_statement(conn, {"customerId": 999}),
    "العميل غير موجود",
)
check(
    "no rejection left any trace (sales/payments/cashbox/batches)",
    snapshot(conn) == before,
    f"(before {before}, after {snapshot(conn)})",
)

# ---------------------------------------------------------------------------
# 12. Behaviour: update & delete rules
# ---------------------------------------------------------------------------

print("== G) Update works; delete refuses any customer with history ==")
conn = fresh_db()
seed_catalog(conn)

cust_g1 = customers_add(conn, {"name": "بلا تاريخ"})["id"]
customers_delete(conn, cust_g1)
check(
    "customer with no history can be deleted",
    balance_of(conn, cust_g1) is None
    and len(customers_get_all(conn)) == 0,
)

cust_g2 = customers_add(conn, {"name": "له دفعة فقط"})["id"]
customers_record_payment(conn, {"customerId": cust_g2, "amount": 25})
expect_handler_error(
    "delete refused for a customer with payments only",
    lambda: customers_delete(conn, cust_g2),
    "لا يمكن حذف عميل له فواتير أو دفعات مسجلة",
)

cust_g3 = customers_add(conn, {"name": "له فاتورة كاش"})["id"]
complete_sale(conn, {
    "items": [{"id": 1, "quantity": 1}],
    "customerId": cust_g3,
    "paidCash": 100,
})
expect_handler_error(
    "delete refused for a customer with a (cash) sale attached",
    lambda: customers_delete(conn, cust_g3),
    "لا يمكن حذف عميل له فواتير أو دفعات مسجلة",
)

customers_update(conn, {
    "id": cust_g2, "name": "اسم محدث", "phone": "0123", "notes": "ملحوظة",
})
updated = balance_of(conn, cust_g2)
check(
    "owner update changes name/phone/notes",
    updated["name"] == "اسم محدث" and updated["phone"] == "0123"
    and updated["notes"] == "ملحوظة",
    f"(got {dict(updated)})",
)
expect_handler_error(
    "update of a nonexistent customer is rejected",
    lambda: customers_update(conn, {"id": 999, "name": "شبح"}),
    "العميل غير موجود",
)

# ---------------------------------------------------------------------------
# 13. Behaviour: shift permissions in practice
# ---------------------------------------------------------------------------

print("== H) Shifts add/collect/sell on credit; manage stays owner-only ==")
conn = fresh_db()
seed_catalog(conn)

cust_h = customers_add(conn, {"name": "عميل الوردية"}, role="morning")["id"]
check("shift CAN add a customer", cust_h == 1)
customers_record_payment(
    conn, {"customerId": cust_h, "amount": 10}, role="morning"
)
check("shift CAN record a payment", True)
sale_h = complete_sale(conn, {
    "items": [{"id": 1, "quantity": 1}],
    "customerId": cust_h,
    "paidDeferred": 100,
    "paidCash": 0,
    "paidCard": 0,
}, role="morning")
check(
    "shift CAN complete a deferred sale",
    approx(sale_h["paidDeferred"], 100),
)
check(
    "shift CAN read balances and statements",
    approx(balance_of(conn, cust_h, role="morning")["balance"], 90)
    and customers_get_statement(
        conn, {"customerId": cust_h}, role="evening"
    )["customer"]["name"] == "عميل الوردية",
)
expect_permission_error(
    "shift is REJECTED from customers:update",
    lambda: customers_update(
        conn, {"id": cust_h, "name": "تعديل"}, role="morning"
    ),
)
expect_permission_error(
    "shift is REJECTED from customers:delete",
    lambda: customers_delete(conn, cust_h, role="evening"),
)
expect_permission_error(
    "no session is REJECTED from customers:getAll",
    lambda: customers_get_all(conn, None),
)

# ---------------------------------------------------------------------------
# 14. Behaviour: profit report is indifferent to deferred sales
# ---------------------------------------------------------------------------

print("== I) Profit: a deferred invoice counts exactly like a cash one ==")
conn_cash = fresh_db()
seed_catalog(conn_cash)
complete_sale(conn_cash, {
    "items": [{"id": 1, "quantity": 2}, {"id": 2, "quantity": 1}],
    "discount": 50,
    "paidCash": 200,
})

conn_def = fresh_db()
seed_catalog(conn_def)
cust_i = customers_add(conn_def, {"name": "عميل آجل"})["id"]
complete_sale(conn_def, {
    "items": [{"id": 1, "quantity": 2}, {"id": 2, "quantity": 1}],
    "discount": 50,
    "customerId": cust_i,
    "paidCash": 0,
    "paidCard": 0,
    "paidDeferred": 200,
})

profit_cash = get_profit(conn_cash)
profit_def = get_profit(conn_def)
check(
    "every profit figure is identical (sales 200, cost 140, gross 60)",
    all(
        approx(profit_cash[key], profit_def[key])
        for key in profit_cash
    )
    and approx(profit_def["total_sales"], 200)
    and approx(profit_def["total_cost"], 140)
    and approx(profit_def["gross_profit"], 60),
    f"(cash {profit_cash}, deferred {profit_def})",
)
cash_in_cash = sum(
    r["amount"] for r in cashbox_rows(conn_cash) if r["direction"] == "in"
)
cash_in_def = sum(
    r["amount"] for r in cashbox_rows(conn_def) if r["direction"] == "in"
)
check(
    "only the drawer differs: cash DB took 200 in, deferred DB took 0",
    approx(cash_in_cash, 200) and approx(cash_in_def, 0),
)

# ---------------------------------------------------------------------------
# 15. Behaviour: migration of a pre-6E database
# ---------------------------------------------------------------------------

print("== J) Migration: legacy database gains tables/columns, data intact ==")
conn = fresh_db(OLD_DATABASE_JS)
tables_before = {
    r["name"]
    for r in conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table'"
    ).fetchall()
}
check(
    "pre-6E schema has no customers tables and no new sales columns",
    "customers" not in tables_before
    and "customer_payments" not in tables_before
    and "customer_id" not in [
        r["name"] for r in conn.execute("PRAGMA table_info(sales)")
    ],
)
legacy_sale = conn.execute(
    "INSERT INTO sales (total) VALUES (150)"
).lastrowid

build_schema(conn, DATABASE_JS)  # the migration pass of the new build
cols = [r["name"] for r in conn.execute("PRAGMA table_info(sales)")]
legacy = sale_row(conn, legacy_sale)
check(
    "migration adds customer_id/deferred_amount; legacy row is NULL/0",
    "customer_id" in cols and "deferred_amount" in cols
    and legacy["customer_id"] is None
    and approx(legacy["deferred_amount"], 0)
    and approx(legacy["total"], 150),
    f"(got {dict(legacy)})",
)
tables_after = {
    r["name"]
    for r in conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table'"
    ).fetchall()
}
check(
    "migration creates the customers tables",
    "customers" in tables_after and "customer_payments" in tables_after,
)
all_sales = conn.execute(SQL["get_all_sales"]).fetchall()
check(
    "sales:getAll (print feed) works on the legacy invoice",
    len(all_sales) == 1 and all_sales[0]["customer_name"] is None
    and approx(all_sales[0]["deferred_amount"], 0),
)
check(
    "customers:getAll runs on the migrated database (empty)",
    customers_get_all(conn) == [],
)

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

print()
print(f"TOTAL: {PASSED + FAILED} checks — {PASSED} passed, {FAILED} failed")
if FAILURES:
    print("FAILURES:")
    for name in FAILURES:
        print(f"  - {name}")
    sys.exit(1)
print("ALL CHECKS PASSED")
