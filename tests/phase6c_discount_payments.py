#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 6C — Sale discount & cash/card payment split test battery
================================================================

Standalone test (Python stdlib only) covering phase 6C:

  * database.js: three additive columns on `sales`, applied with
    the existing PRAGMA-guarded ALTER pattern and no user_version
    bump — `discount REAL NOT NULL DEFAULT 0`,
    `paid_cash REAL` (NULL on pre-6C invoices, read as "all cash"),
    `paid_card REAL NOT NULL DEFAULT 0`.
  * sales:complete accepts the legacy bare items array OR
    {items, discount, paidCash, paidCard}. discount is a final
    amount (the renderer converts percent to amount), must be
    >= 0 and <= the items subtotal; the net (subtotal - discount)
    is what lands in sales.total, exactly as reports and the
    treasury have always consumed it. When a payment split is
    present both parts must be >= 0 and sum to the net (±0.01);
    without a split the default is all-cash. The cashbox records
    ONLY paidCash — card money is not drawer cash.
  * sales:return refunds cash at the invoice's discount factor
    (sale.total / items subtotal, 1 when the subtotal is 0),
    rounded to 2dp per line and capped by the invoice's remaining
    net allowance, so repeated returns can never refund more
    than was actually paid. Quantities and costs are restored
    exactly as before.
  * reports:getProfit gains total_discount and total_card.
    NOTE (documented necessity): total_sales in that report is
    summed from sale_items (pre-discount), so the period discount
    is subtracted when deriving net sales — otherwise a discount
    granted to a customer would be counted as profit. For every
    pre-6C invoice discount = 0, so all historical figures are
    bit-identical to the pre-6C report.
  * sales:getAll now also returns discount / paid_cash /
    paid_card (what printSale consumes), and the printed invoice
    shows subtotal/discount/paid rows only when they exist.

What is EXTRACTED VERBATIM from the production sources:
  * The schema: every db.exec(...) DDL block of database.js plus
    its conditional ALTER migrations (same builder as 6B), and a
    "pre-6C" variant with the three new ALTERs removed, to prove
    the migration of a legacy database.
  * SHIFT_PERMISSIONS / ALL_PERMISSIONS parsed out of index.js,
    the three handlers' guards, and their own SQL: the complete
    sale/return statement sets, the cashbox and audit INSERTs,
    and the four profit-report queries (run with empty date
    filters, i.e. the all-time period).

What is SIMULATED (documented re-implementation, order-faithful):
  * The handlers' JavaScript control flow (payload normalising,
    validation order, FEFO allocation, discount/payment checks,
    factor-and-cap refund distribution, transaction boundaries)
    mirrored in Python over the extracted SQL. JS Math.round
    (half-up) is mirrored explicitly — Python's round() is
    banker's rounding and would differ on exact halves.
    stampCreatedBy is not simulated (it only stamps the session
    user id and is irrelevant to every figure asserted here).
    The renderer's percent->amount conversion is simulated with
    its own formula — since 1.5.0 the exact integer-cents
    conversion of percentDiscountCents (index.html): the percent
    is read as integer hundredths of a percent and the result is
    round_half_up(subtotal_cents * pct_hundredths / 10000)
    (before 1.5.0 it was min(round2(subtotal * pct / 100),
    subtotal) in binary float, which could drift a cent on
    exact half-cent results).
    Electron IPC and the real DOM are not executed; the UI is
    covered by static checks — the live run on Windows remains
    part of the final acceptance phase.

Run:  python3 tests/phase6c_discount_payments.py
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
# 1. Schema building from database.js (same approach as phase 6B)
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
        if version < 1:
            conn.execute("PRAGMA user_version = 1")


NEW_SALES_ALTERS = [
    "db.exec('ALTER TABLE sales ADD COLUMN discount REAL NOT NULL DEFAULT 0');",
    "db.exec('ALTER TABLE sales ADD COLUMN paid_cash REAL');",
    "db.exec('ALTER TABLE sales ADD COLUMN paid_card REAL NOT NULL DEFAULT 0');",
]
OLD_DATABASE_JS = DATABASE_JS
for alter in NEW_SALES_ALTERS:
    assert alter in OLD_DATABASE_JS, f"ALTER line not found: {alter}"
    OLD_DATABASE_JS = OLD_DATABASE_JS.replace(alter, "")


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

SQL = {
    # --- sales:complete ---
    "get_medicine": _find_sql(SALE_BLOCK, "SELECT * FROM medicines"),
    "get_batches": _find_sql(
        SALE_BLOCK, "FROM batches", "ORDER BY date(expiry_date)"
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
    # Phase 6E: the SELECT also reads customer_id / deferred_amount
    # (refund split between drawer cash and debt reduction). This
    # battery's sales never carry a deferred part, so the split is
    # always 100% cash and no figure below changes.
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
    # --- shared ---
    "cashbox_insert": _find_sql(INDEX_JS, "INSERT INTO cashbox_transactions"),
    "audit_insert": _find_sql(INDEX_JS, "INSERT INTO audit_log"),
    # --- reports:getProfit (all-time: date filters stripped) ---
    "profit_sales": _find_sql(
        PROFIT_BLOCK, "SUM(si.line_total)", "FROM sale_items"
    ).replace("${dateFilter}", ""),
    "profit_money": _find_sql(
        PROFIT_BLOCK, "SUM(s.discount)", "SUM(s.paid_card)"
    ).replace("${dateFilter}", ""),
    # Final-fixes: profit expenses are computed from the
    # expense-family cashbox movements (treasury timing), not
    # from the expenses table.
    "profit_expenses": _find_sql(
        PROFIT_BLOCK, "FROM expense_movements", "AS total_expenses"
    ).replace("${expenseDateFilter}", ""),
    "profit_returns": _find_sql(
        PROFIT_BLOCK, "SUM(sri.line_total)", "sale_return_item_batches"
    ).replace("${returnDateFilter}", "").replace("${dateFilter}", ""),
    # --- sales:getAll (print feed) ---
    # Phase 6E: the query now LEFT JOINs customers for the printed
    # customer name and also returns customer_id / deferred_amount.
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
    """Simulation of ipcMain.handle('sales:complete')."""
    require_permission(role, "sales:create")

    items = payload
    discount_input = None
    paid_cash_input = None
    paid_card_input = None

    if isinstance(payload, dict):
        items = payload.get("items")
        discount_input = payload.get("discount")
        paid_cash_input = payload.get("paidCash")
        paid_card_input = payload.get("paidCard")

    if not isinstance(items, list) or len(items) == 0:
        raise HandlerError("الفاتورة فارغة")

    if discount_input is not None and (
        not _is_number(discount_input) or discount_input < 0
    ):
        raise HandlerError("بيانات الخصم غير صحيحة")

    has_split = paid_cash_input is not None or paid_card_input is not None

    def payment_invalid(v):
        return v is not None and (not _is_number(v) or v < 0)

    if has_split and (
        payment_invalid(paid_cash_input) or payment_invalid(paid_card_input)
    ):
        raise HandlerError("بيانات الدفع غير صحيحة")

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

        paid_cash = net_total
        paid_card = 0

        if has_split:
            paid_cash = (
                0 if paid_cash_input is None else js_round2(paid_cash_input)
            )
            paid_card = (
                0 if paid_card_input is None else js_round2(paid_card_input)
            )

            if abs(paid_cash + paid_card - net_total) > 0.01:
                raise HandlerError(
                    "مجموع المدفوع كاش وفيزا يجب أن يساوي صافي الفاتورة"
                )

        # Phase 6E: two more parameters (customer_id, deferred_amount)
        # — always (None, 0) in this battery: no customer, no deferred.
        cur = conn.execute(
            SQL["insert_sale"],
            # v2.7.0: paid_wallet/paid_instapay appended (0 here).
            (net_total, discount, paid_cash, paid_card, None, 0, 0, 0),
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
        }
    except Exception:
        conn.execute("ROLLBACK")
        raise


def complete_return(conn, data, role="owner"):
    """Simulation of ipcMain.handle('sales:return')."""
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
        # shares of the net total) with cumulative rounding and
        # STORED on the return row; the deferred part is capped
        # at the customer's outstanding debt, the excess becoming
        # cash. Only the cash part leaves the drawer. (Before
        # this batch the mirror split off only a deferred share,
        # which is 0 for every sale in this battery — but sale 1
        # paid 80 by card, so its returns now split 60/40
        # cash/card and the drawer sees only the cash part.)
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
        }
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


def renderer_percent_discount(subtotal, percent):
    """The renderer's percent -> amount conversion (index.html).

    Mirrors percentDiscountCents (1.5.0): integer hundredths of a
    percent, round_half_up(subtotal_cents * pct / 10000), clamped
    to [0, subtotal]. (Pre-1.5.0 this mirror simulated the float
    formula min(round2(subtotal * pct / 100), subtotal); the
    (100, 10) case exercised below yields 10.00 under both.)
    """
    if not math.isfinite(percent) or percent <= 0:
        return 0
    subtotal_cents = math.floor(subtotal * 100 + 0.5)
    pct_hundredths = min(max(math.floor(percent * 100 + 0.5), 0), 10000)
    if subtotal_cents <= 0 or pct_hundredths <= 0:
        return 0
    if pct_hundredths >= 10000:
        return subtotal_cents / 100
    return ((2 * subtotal_cents * pct_hundredths + 10000) // 20000) / 100


# ---------------------------------------------------------------------------
# 4. Fixtures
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


def cashbox_rows(conn, source=None, reference_id=None):
    q = "SELECT * FROM cashbox_transactions WHERE 1 = 1"
    params = []
    if source is not None:
        q += " AND source = ?"
        params.append(source)
    if reference_id is not None:
        q += " AND reference_id = ?"
        params.append(reference_id)
    return conn.execute(q, params).fetchall()


def snapshot(conn):
    return {
        "sales": conn.execute("SELECT COUNT(*) c FROM sales").fetchone()["c"],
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


# ---------------------------------------------------------------------------
# 5. Static checks
# ---------------------------------------------------------------------------

print("== S) Static checks: schema, handlers, preload, UI, guide ==")
for alter in NEW_SALES_ALTERS:
    check(f"database.js contains: {alter[9:60]}...", alter in DATABASE_JS)
check(
    "guards unchanged: sales:complete='sales:create', "
    "sales:return='sales:return', reports:getProfit='reports:view'",
    guard_of("sales:complete") == ("permission", "sales:create")
    and guard_of("sales:return") == ("permission", "sales:return")
    and guard_of("reports:getProfit") == ("permission", "reports:view"),
)
check(
    "shifts keep sales:create/sales:return but not reports:view",
    "sales:create" in SHIFT_PERMISSIONS
    and "sales:return" in SHIFT_PERMISSIONS
    and "reports:view" not in SHIFT_PERMISSIONS,
)
check(
    "cashbox in sales:complete records paidCash only",
    "recordCashbox('in', 'sale', saleId, paidCash)" in SALE_BLOCK,
)
check(
    "net sales subtract the period discount (documented necessity)",
    "salesReport.total_sales - salesMoney.total_discount - totalReturns"
    in " ".join(INDEX_JS.split()),
)
check(
    "preload completeSale forwards the payload to sales:complete",
    "completeSale: (payload)" in PRELOAD_JS
    and "sales:complete" in PRELOAD_JS,
)
for marker in [
    'id="saleDiscountValue"',
    'id="saleDiscountType"',
    'id="salePaidCash"',
    'id="salePaidCard"',
    'id="saleNetTotal"',
    "paidSplitTouched",
    "api.completeSale(payload)",
    'id="printInvoiceSubtotal"',
    'id="printInvoiceDiscount"',
    'id="printInvoicePaidCash"',
    'id="printInvoicePaidCard"',
    "sale.paid_card",
]:
    check(f"index.html contains {marker}", marker in INDEX_HTML)
check(
    "user guide documents discount & payment split",
    "الخصم وتقسيم الدفع" in USER_GUIDE,
)

# ---------------------------------------------------------------------------
# 6. Behaviour: discount + split sale, percent sale, legacy payload
# ---------------------------------------------------------------------------

print("== A) Amount discount + cash/card split ==")
conn = fresh_db()
seed_catalog(conn)

sale1 = complete_sale(conn, {
    "items": [{"id": 1, "quantity": 2}, {"id": 2, "quantity": 1}],
    "discount": 50,
    "paidCash": 120,
    "paidCard": 80,
})
check(
    "result fields: subtotal 250, discount 50, net 200, cash 120, card 80",
    approx(sale1["subtotal"], 250) and approx(sale1["discount"], 50)
    and approx(sale1["total"], 200) and approx(sale1["paidCash"], 120)
    and approx(sale1["paidCard"], 80),
    f"(got {sale1})",
)
row = sale_row(conn, sale1["saleId"])
check(
    "sales row stores net total + discount + paid_cash + paid_card",
    approx(row["total"], 200) and approx(row["discount"], 50)
    and approx(row["paid_cash"], 120) and approx(row["paid_card"], 80),
    f"(got {dict(row)})",
)
rows = cashbox_rows(conn, "sale", sale1["saleId"])
check(
    "cashbox records exactly one 'in' row of the cash part (120)",
    len(rows) == 1 and rows[0]["direction"] == "in"
    and approx(rows[0]["amount"], 120),
    f"(got {[dict(r) for r in rows]})",
)
check(
    "no cashbox row anywhere carries the card amount for this sale",
    conn.execute(
        "SELECT COUNT(*) c FROM cashbox_transactions"
        " WHERE source = 'sale' AND amount = 80"
    ).fetchone()["c"] == 0,
)
check(
    "stock deducted: batch A 48, batch B 49",
    batch_qty(conn, 1) == 48 and batch_qty(conn, 2) == 49,
)

print("== B) Percent discount (renderer formula), default all-cash ==")
discount_b = renderer_percent_discount(100, 10)
check("renderer converts 10% of 100 to a 10.00 amount",
      approx(discount_b, 10), f"(got {discount_b})")
sale2 = complete_sale(conn, {
    "items": [{"id": 2, "quantity": 2}],
    "discount": discount_b,
})
check(
    "net 90 stored, paid_cash defaults to the full net, paid_card 0",
    approx(sale2["total"], 90) and approx(sale2["paidCash"], 90)
    and approx(sale2["paidCard"], 0),
    f"(got {sale2})",
)
rows = cashbox_rows(conn, "sale", sale2["saleId"])
check(
    "cashbox 'in' 90 for the percent-discount sale",
    len(rows) == 1 and approx(rows[0]["amount"], 90),
)
check("batch B down to 47", batch_qty(conn, 2) == 47)

print("== C) Legacy bare-array payload still works ==")
sale3 = complete_sale(conn, [{"id": 2, "quantity": 1}])
row = sale_row(conn, sale3["saleId"])
check(
    "legacy sale: total 50, discount 0, paid_cash 50, paid_card 0",
    approx(row["total"], 50) and approx(row["discount"], 0)
    and approx(row["paid_cash"], 50) and approx(row["paid_card"], 0),
    f"(got {dict(row)})",
)

# Expense fixture for the profit report (row + its cashbox movement,
# exactly as expenses:add records it).
conn.execute(
    "INSERT INTO expenses (title, amount, category, notes)"
    " VALUES ('إيجار', 30, 'تشغيل', NULL)"
)
expense_id = conn.execute("SELECT MAX(id) x FROM expenses").fetchone()["x"]
record_cashbox(conn, "out", "expense", expense_id, 30, "إيجار")
conn.execute(
    "INSERT INTO expense_movements "
    "(expense_id, direction, amount, payment_method) "
    "VALUES (?, 'out', 30, 'cash')", (expense_id,))

print("== D) Profit report with discount & card totals ==")
report = get_profit(conn)
check(
    "total_discount 60 and total_card 80 for the period",
    approx(report["total_discount"], 60)
    and approx(report["total_card"], 80),
    f"(got {report})",
)
check(
    "net total_sales 340 (= 400 gross - 60 discount), cost 200",
    approx(report["total_sales"], 340) and approx(report["total_cost"], 200),
    f"(got {report})",
)
check(
    "gross profit 140, net profit 110 after the 30 expense, 3 invoices",
    approx(report["gross_profit"], 140)
    and approx(report["net_profit"], 110)
    and report["invoice_count"] == 3,
    f"(got {report})",
)
check(
    "net sales equal the cash+card actually collected (290+... = 340)",
    approx(report["total_sales"], 200 + 90 + 50),
)

# ---------------------------------------------------------------------------
# 7. Behaviour: returns at the discount factor
# ---------------------------------------------------------------------------

print("== E) Returns from the discounted invoice (factor 0.8) ==")
sale1_items = conn.execute(
    "SELECT id, medicine_id FROM sale_items WHERE sale_id = ? ORDER BY id",
    (sale1["saleId"],),
).fetchall()
item_a = next(r["id"] for r in sale1_items if r["medicine_id"] == 1)
item_b = next(r["id"] for r in sale1_items if r["medicine_id"] == 2)

ret1 = complete_return(conn, {
    "saleId": sale1["saleId"],
    "items": [{"saleItemId": item_a, "quantity": 1}],
})
check(
    # Final-fixes: the refund total is still the factored 80,
    # but it now splits by the invoice's payment means: sale 1
    # paid 120 cash / 80 card of its 200 net, so this return is
    # 48 cash + 32 card.
    "first return refunds 100 x 0.8 = 80 (48 cash + 32 card)",
    approx(ret1["totalRefund"], 80),
    f"(got {ret1})",
)
split_row = conn.execute(
    "SELECT cash_refund, card_refund, deferred_credit"
    " FROM sale_returns WHERE id = ?",
    (ret1["returnId"],),
).fetchone()
check(
    "stored split of the first return: cash 48, card 32, deferred 0",
    approx(split_row["cash_refund"], 48)
    and approx(split_row["card_refund"], 32)
    and approx(split_row["deferred_credit"], 0),
    f"(got {dict(split_row)})",
)
ret_row = conn.execute(
    "SELECT * FROM sale_return_items WHERE sale_return_id = ?",
    (ret1["returnId"],),
).fetchone()
check(
    "return item keeps unit_price 100 but line_total is the factored 80",
    approx(ret_row["unit_price"], 100)
    and approx(ret_row["line_total"], 80),
    f"(got {dict(ret_row)})",
)
rows = cashbox_rows(conn, "sale_return", ret1["returnId"])
check(
    # Final-fixes: only the CASH part of the split leaves the
    # drawer; the card part (32) is refunded to the card.
    "cashbox 'out' equals the cash part of the split (48)",
    len(rows) == 1 and rows[0]["direction"] == "out"
    and approx(rows[0]["amount"], 48),
)
check("batch A restored to 49", batch_qty(conn, 1) == 49)

report = get_profit(conn)
check(
    "profit after return: returns 80 / return cost 60, "
    "net sales 260, net profit 90",
    approx(report["total_returns"], 80)
    and approx(report["total_return_cost"], 60)
    and approx(report["total_sales"], 260)
    and approx(report["net_profit"], 90),
    f"(got {report})",
)

ret2 = complete_return(conn, {
    "saleId": sale1["saleId"],
    "items": [
        {"saleItemId": item_a, "quantity": 1},
        {"saleItemId": item_b, "quantity": 1},
    ],
})
total_refunded_sale1 = conn.execute(
    "SELECT COALESCE(SUM(total_refund), 0) s FROM sale_returns"
    " WHERE sale_id = ?",
    (sale1["saleId"],),
).fetchone()["s"]
check(
    "second return refunds 80 + 40 = 120; cumulative refunds equal "
    "the net 200 exactly, never more",
    approx(ret2["totalRefund"], 120)
    and approx(total_refunded_sale1, 200),
    f"(got ret2={ret2}, cumulative={total_refunded_sale1})",
)
check(
    "stock fully restored for invoice 1: batch A 50, batch B 47",
    batch_qty(conn, 1) == 50 and batch_qty(conn, 2) == 47,
)

print("== F) Return from an undiscounted invoice refunds in full ==")
sale3_item = conn.execute(
    "SELECT id FROM sale_items WHERE sale_id = ?", (sale3["saleId"],)
).fetchone()["id"]
ret3 = complete_return(conn, {
    "saleId": sale3["saleId"],
    "items": [{"saleItemId": sale3_item, "quantity": 1}],
})
check(
    "factor 1: refund equals the gross 50",
    approx(ret3["totalRefund"], 50),
    f"(got {ret3})",
)
check("batch B back to 48", batch_qty(conn, 2) == 48)

print("== G) Rounding: the cap absorbs the missing cent ==")
sale_c = complete_sale(conn, {
    "items": [{"id": 3, "quantity": 3}],
    "discount": 0.01,
})
check(
    "subtotal 99.99, discount 0.01, net 99.98, all cash by default",
    approx(sale_c["subtotal"], 99.99) and approx(sale_c["discount"], 0.01)
    and approx(sale_c["total"], 99.98)
    and approx(sale_c["paidCash"], 99.98),
    f"(got {sale_c})",
)
item_c = conn.execute(
    "SELECT id FROM sale_items WHERE sale_id = ?", (sale_c["saleId"],)
).fetchone()["id"]
refunds = []
for _ in range(3):
    r = complete_return(conn, {
        "saleId": sale_c["saleId"],
        "items": [{"saleItemId": item_c, "quantity": 1}],
    })
    refunds.append(round(r["totalRefund"], 2))
check(
    "three unit returns refund 33.33 + 33.33 + 33.32 (cap) = net 99.98",
    refunds == [33.33, 33.33, 33.32]
    and approx(sum(refunds), 99.98),
    f"(got {refunds})",
)
check("batch C fully restored to 10", batch_qty(conn, 3) == 10)

# ---------------------------------------------------------------------------
# 8. Behaviour: rejections leave no trace; full discount edge
# ---------------------------------------------------------------------------

print("== H) Rejections are side-effect free ==")
before = snapshot(conn)
expect_handler_error(
    "discount above the subtotal is rejected",
    lambda: complete_sale(conn, {
        "items": [{"id": 1, "quantity": 1}], "discount": 300,
    }),
    "الخصم أكبر من إجمالي الفاتورة",
)
expect_handler_error(
    "negative discount is rejected",
    lambda: complete_sale(conn, {
        "items": [{"id": 1, "quantity": 1}], "discount": -5,
    }),
    "بيانات الخصم غير صحيحة",
)
expect_handler_error(
    "non-numeric discount is rejected",
    lambda: complete_sale(conn, {
        "items": [{"id": 1, "quantity": 1}], "discount": "50",
    }),
    "بيانات الخصم غير صحيحة",
)
expect_handler_error(
    "payment split not summing to the net is rejected",
    lambda: complete_sale(conn, {
        "items": [{"id": 2, "quantity": 2}],
        "paidCash": 60, "paidCard": 30,
    }),
    "مجموع المدفوع كاش وفيزا يجب أن يساوي صافي الفاتورة",
)
expect_handler_error(
    "negative payment component is rejected",
    lambda: complete_sale(conn, {
        "items": [{"id": 2, "quantity": 2}],
        "paidCash": -10, "paidCard": 110,
    }),
    "بيانات الدفع غير صحيحة",
)
check("no sale, cashbox or stock trace from any rejection",
      snapshot(conn) == before)

print("== I) Full discount: net zero, no cashbox movement ==")
cashbox_before = conn.execute(
    "SELECT COUNT(*) c FROM cashbox_transactions"
).fetchone()["c"]
sale_full = complete_sale(conn, {
    "items": [{"id": 2, "quantity": 1}], "discount": 50,
})
row = sale_row(conn, sale_full["saleId"])
check(
    "full-discount sale stored with total 0, paid 0/0",
    approx(row["total"], 0) and approx(row["discount"], 50)
    and approx(row["paid_cash"], 0) and approx(row["paid_card"], 0),
    f"(got {dict(row)})",
)
check(
    "no cashbox row for a zero-cash sale",
    conn.execute(
        "SELECT COUNT(*) c FROM cashbox_transactions"
    ).fetchone()["c"] == cashbox_before,
)

# ---------------------------------------------------------------------------
# 9. Guards behaviour (fresh DB)
# ---------------------------------------------------------------------------

print("== J) Guards: shifts sell & return, only the owner sees profit ==")
conn = fresh_db()
seed_catalog(conn)
shift_sale = complete_sale(
    conn, [{"id": 2, "quantity": 1}], role="morning"
)
check("morning shift can complete a sale",
      shift_sale["saleId"] >= 1 and approx(shift_sale["total"], 50))
shift_item = conn.execute(
    "SELECT id FROM sale_items WHERE sale_id = ?", (shift_sale["saleId"],)
).fetchone()["id"]
shift_ret = complete_return(conn, {
    "saleId": shift_sale["saleId"],
    "items": [{"saleItemId": shift_item, "quantity": 1}],
}, role="morning")
check("morning shift can process a return",
      approx(shift_ret["totalRefund"], 50))

denied = False
try:
    get_profit(conn, role="morning")
except PermissionError:
    denied = True
check("morning shift is denied the profit report", denied)

denied = False
try:
    complete_sale(conn, [{"id": 2, "quantity": 1}], role=None)
except PermissionError:
    denied = True
check("no session is denied a sale", denied)

# ---------------------------------------------------------------------------
# 10. Migration of a pre-6C database
# ---------------------------------------------------------------------------

print("== K) Legacy database migration ==")
conn = fresh_db(OLD_DATABASE_JS)
cols = [r["name"] for r in conn.execute("PRAGMA table_info(sales)")]
check(
    "pre-6C schema has none of the new columns",
    "discount" not in cols and "paid_cash" not in cols
    and "paid_card" not in cols,
    f"(got {cols})",
)
seed_catalog(conn)
cur = conn.execute("INSERT INTO sales (total) VALUES (150)")
legacy_sale = cur.lastrowid
cur = conn.execute(
    "INSERT INTO sale_items (sale_id, medicine_id, medicine_name,"
    " quantity, unit_price, line_total, unit_cost, cost_recorded)"
    " VALUES (?, 2, 'دواء ب', 3, 50, 150, 20, 1)",
    (legacy_sale,),
)
legacy_item = cur.lastrowid
batch2 = conn.execute(
    "SELECT id FROM batches WHERE medicine_id = 2"
).fetchone()["id"]
conn.execute(
    "INSERT INTO sale_item_batches (sale_item_id, batch_id, quantity,"
    " unit_cost) VALUES (?, ?, 3, 20)",
    (legacy_item, batch2),
)
conn.execute("UPDATE batches SET quantity = 47 WHERE id = ?", (batch2,))

build_schema(conn, DATABASE_JS)  # the migration pass of the new build
cols = [r["name"] for r in conn.execute("PRAGMA table_info(sales)")]
row = sale_row(conn, legacy_sale)
check(
    "migration adds the columns; legacy row gets discount 0, "
    "paid_cash NULL, paid_card 0",
    "discount" in cols and "paid_cash" in cols and "paid_card" in cols
    and approx(row["discount"], 0) and row["paid_cash"] is None
    and approx(row["paid_card"], 0),
    f"(got {dict(row)})",
)
all_sales = conn.execute(SQL["get_all_sales"]).fetchall()
check(
    "sales:getAll (print feed) works on the migrated legacy invoice",
    len(all_sales) == 1 and all_sales[0]["paid_cash"] is None
    and approx(all_sales[0]["total"], 150),
)
ret = complete_return(conn, {
    "saleId": legacy_sale,
    "items": [{"saleItemId": legacy_item, "quantity": 1}],
})
check(
    "return on a legacy invoice refunds the full gross 50 (factor 1)",
    approx(ret["totalRefund"], 50),
    f"(got {ret})",
)
check("legacy batch restored 47 -> 48", batch_qty(conn, batch2) == 48)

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
