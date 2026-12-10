#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 1C — Sales returns & inventory test battery
==================================================

Standalone SQLite test (Python stdlib only) for the production handlers
`sales:complete` and `sales:return` in ../index.js.

What is EXTRACTED VERBATIM from the production sources (no re-typing):
  * Every SQL statement used by the two handlers is pulled out of
    index.js programmatically (template literals / quoted strings
    inside the handler bodies) and executed as-is.
  * The database schema is built from the CREATE TABLE / CREATE INDEX
    blocks inside ../database.js, and its conditional
    `ALTER TABLE ... ADD COLUMN` migrations are applied the same way
    database.js applies them (only when `PRAGMA table_info` shows the
    column is missing).

What is SIMULATED (documented re-implementation, line-order faithful):
  * The JavaScript control flow around those statements: input
    validation, the FEFO allocation loop, the availability checks,
    the per-batch remaining-quantity logic of returns, and the
    transaction boundaries of better-sqlite3 `db.transaction()`
    (BEGIN / COMMIT / ROLLBACK on any thrown error).
  * Error messages are reproduced from index.js so that rejection
    reasons can be asserted.

Phase 6C adaptation (minimal, documented): the production sale
INSERT gained discount/paid_cash/paid_card and the return handler
gained the discount-factor refund. The simulations mirror both;
since no sale here carries a discount, factor == 1, the refund
allowance never binds, and every expected figure is unchanged.

Run:  python3 tests/phase1c_returns_inventory.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import math
import re
import sqlite3
import sys
from datetime import date, timedelta
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")


# ---------------------------------------------------------------------------
# 1. SQL extraction from index.js / database.js
# ---------------------------------------------------------------------------

def _section(src, start, end):
    i = src.index(start)
    j = src.index(end, i)
    return src[i:j]


def _sql_candidates(block):
    """All template literals and single-quoted strings in a code block,
    whitespace-normalised (SQL semantics are whitespace-insensitive)."""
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
    raise AssertionError(f"SQL not found in index.js: {needles}")


_SALE_BLOCK = _section(
    INDEX_JS, "ipcMain.handle('sales:complete'", "ipcMain.handle('sales:return'"
)
_RETURN_BLOCK = _section(
    INDEX_JS, "ipcMain.handle('sales:return'", "ipcMain.handle('sales:getAll'"
)

SQL = {
    # --- sales:complete ---
    "get_medicine": _find_sql(_SALE_BLOCK, "SELECT * FROM medicines"),
    "get_batches": _find_sql(
        _SALE_BLOCK, "FROM batches", "ORDER BY date(expiry_date)"
    ),
    # Phase 6C: the sale INSERT now also stores discount / paid_cash /
    # paid_card. This battery's sales never use them (discount 0,
    # paid_cash = total, paid_card = 0), so every figure below is
    # unchanged; the needle and parameters were updated only to keep
    # extracting the real production statement.
    # Phase 6E: the INSERT also stores customer_id / deferred_amount;
    # this battery's sales have no customer (None) and no deferred
    # part (0), so again only the call parameters changed.
    "insert_sale": _find_sql(
        _SALE_BLOCK,
        "INSERT INTO sales (total, discount, paid_cash, paid_card, customer_id, deferred_amount, paid_wallet, paid_instapay)",
    ),
    "insert_sale_item": _find_sql(_SALE_BLOCK, "INSERT INTO sale_items"),
    "insert_alloc": _find_sql(_SALE_BLOCK, "INSERT INTO sale_item_batches"),
    "update_batch_sale": _find_sql(
        _SALE_BLOCK, "UPDATE batches", "quantity = quantity -"
    ),
    # --- sales:return ---
    # Phase 6C: the return handler now also reads sales.total (net)
    # to compute the discount factor for cash refunds.
    # Phase 6E: the SELECT also reads customer_id / deferred_amount
    # to split the refund between drawer cash and debt reduction;
    # this battery's sales carry no deferred part, so the split is
    # always 100% cash here and no figure changes.
    "sale_exists": _find_sql(
        _RETURN_BLOCK,
        "SELECT id, total, customer_id, deferred_amount FROM sales WHERE id = ?",
    ),
    "sale_items_subtotal": _find_sql(
        _RETURN_BLOCK, "SUM(line_total)", "FROM sale_items"
    ),
    "sale_prev_refunded": _find_sql(
        _RETURN_BLOCK, "SUM(total_refund)", "FROM sale_returns"
    ),
    "insert_return": _find_sql(
        _RETURN_BLOCK, "INSERT INTO sale_returns (sale_id, reason)"
    ),
    # Phase 6C: tightened second needle — the return block now
    # also contains a SUM(line_total) query over sale_items with a
    # lone "sale_id = ?", which the old needle matched first.
    "get_sale_item": _find_sql(
        _RETURN_BLOCK, "FROM sale_items", "id = ? AND sale_id = ?"
    ),
    "get_allocations": _find_sql(
        _RETURN_BLOCK, "remaining_quantity", "FROM sale_item_batches"
    ),
    "insert_return_item": _find_sql(
        _RETURN_BLOCK, "INSERT INTO sale_return_items"
    ),
    "insert_return_batch": _find_sql(
        _RETURN_BLOCK, "INSERT INTO sale_return_item_batches"
    ),
    "update_batch_return": _find_sql(
        _RETURN_BLOCK, "UPDATE batches", "quantity = quantity +"
    ),
    "update_refund": _find_sql(
        _RETURN_BLOCK, "UPDATE sale_returns", "total_refund"
    ),
}


def build_schema(conn):
    """Create the schema exactly as database.js does on a fresh DB:
    every CREATE TABLE / CREATE INDEX block, then the conditional
    ADD COLUMN migrations guarded by PRAGMA table_info."""
    for block in re.findall(r"`([^`]*)`", DATABASE_JS, re.S):
        if "CREATE TABLE" in block or "CREATE INDEX" in block:
            conn.executescript(block)
    alters = re.findall(
        r"(ALTER TABLE\s+\w+\s+ADD COLUMN\s+\w+\s+[^'`) ;]+)", DATABASE_JS
    )
    for stmt in alters:
        stmt = " ".join(stmt.split())
        m = re.match(r"ALTER TABLE\s+(\w+)\s+ADD COLUMN\s+(\w+)", stmt)
        table, col = m.group(1), m.group(2)
        existing = [r[1] for r in conn.execute(f"PRAGMA table_info({table})")]
        if col not in existing:
            conn.execute(stmt)
    conn.commit()


def fresh_db():
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.isolation_level = None  # explicit BEGIN/COMMIT/ROLLBACK, like db.transaction()
    conn.execute("PRAGMA foreign_keys = ON")  # database.js enables this
    build_schema(conn)
    return conn


# ---------------------------------------------------------------------------
# 2. Simulated handlers (control flow mirrors index.js line by line;
#    all SQL comes from the SQL dict extracted above)
# ---------------------------------------------------------------------------

class HandlerError(Exception):
    """Mirror of `throw new Error(...)` inside an ipcMain handler."""


def _is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def complete_sale(conn, items):
    """Simulation of ipcMain.handle('sales:complete')."""
    if not isinstance(items, list) or len(items) == 0:
        raise HandlerError("الفاتورة فارغة")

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

            medicine = conn.execute(SQL["get_medicine"], (item["id"],)).fetchone()
            if medicine is None:
                raise HandlerError("الدواء غير موجود")

            batches = conn.execute(SQL["get_batches"], (medicine["id"],)).fetchall()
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
                allocations.append(
                    {
                        "batch_id": batch["id"],
                        "quantity": taken,
                        "unit_cost": batch["purchase_price"],
                    }
                )
                total_cost += taken * batch["purchase_price"]
                remaining -= taken

            unit_price = medicine["selling_price"]
            line_total = unit_price * item["quantity"]
            total += line_total
            details.append(
                {
                    "id": medicine["id"],
                    "name": medicine["name"],
                    "quantity": item["quantity"],
                    "unit_cost": total_cost / item["quantity"],
                    "unit_price": unit_price,
                    "line_total": line_total,
                    "allocations": allocations,
                }
            )

        # Phase 6C parameters: (net total, discount, paid_cash,
        # paid_card) — no discount here, so net == total, all cash.
        # Phase 6E parameters appended: (customer_id, deferred_amount)
        # — no customer and no deferred part in this battery.
        # v2.7.0: paid_wallet/paid_instapay appended (0 here).
        cur = conn.execute(SQL["insert_sale"], (total, 0, total, 0, None, 0, 0, 0))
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

        conn.execute("COMMIT")
        return {"saleId": sale_id, "total": total}
    except Exception:
        conn.execute("ROLLBACK")
        raise


def refund_split(conn, sale_id, previously_refunded, total_refund):
    """Final-fixes mirror: production sales:return splits the
    refund across the original invoice's payment means with
    cumulative rounding and stores cash_refund / card_refund /
    deferred_credit on the return row; the deferred part is
    capped at the customer's outstanding debt (computed from
    stored deferred_credit), the excess becoming cash. Every
    sale in this battery is a plain full-cash sale, so the split
    reduces to all-cash — the general algorithm is mirrored
    anyway so the stored columns stay truthful."""
    sale = conn.execute(
        "SELECT total, customer_id, deferred_amount, paid_cash,"
        " paid_card FROM sales WHERE id = ?",
        (sale_id,),
    ).fetchone()
    net = sale["total"]
    card_share = deferred_share = 0.0
    if net > 0:
        card_share = (sale["paid_card"] or 0) / net
        deferred_share = (sale["deferred_amount"] or 0) / net

    def r2(x):
        return math.floor(x * 100 + 0.5) / 100

    card_refund = r2(
        r2((previously_refunded + total_refund) * card_share)
        - r2(previously_refunded * card_share)
    )
    deferred_gross = r2(
        r2((previously_refunded + total_refund) * deferred_share)
        - r2(previously_refunded * deferred_share)
    )
    cash_part = r2(total_refund - card_refund - deferred_gross)
    if cash_part < 0:
        card_refund = max(0.0, r2(card_refund + cash_part))
        cash_part = r2(total_refund - card_refund - deferred_gross)
        if cash_part < 0:
            deferred_gross = r2(total_refund - card_refund)
            cash_part = 0.0
    deferred_credit = deferred_gross
    if sale["customer_id"]:
        debt = conn.execute(
            "SELECT COALESCE((SELECT SUM(deferred_amount) FROM sales"
            " WHERE customer_id = ?), 0)"
            " - COALESCE((SELECT SUM(amount) FROM customer_payments"
            " WHERE customer_id = ?), 0)"
            " - COALESCE((SELECT SUM(sr.deferred_credit)"
            " FROM sale_returns sr JOIN sales s ON s.id = sr.sale_id"
            " WHERE s.customer_id = ?), 0) AS balance",
            (sale["customer_id"],) * 3,
        ).fetchone()["balance"]
        deferred_credit = max(0.0, min(deferred_gross, r2(debt)))
    cash_refund = r2(cash_part + (deferred_gross - deferred_credit))
    return cash_refund, card_refund, deferred_credit


def complete_return(conn, data):
    """Simulation of ipcMain.handle('sales:return').
    data = {'saleId': int, 'items': [{'saleItemId': int, 'quantity': int}],
            'reason': str | None}"""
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
        sale = conn.execute(SQL["sale_exists"], (data["saleId"],)).fetchone()
        if sale is None:
            raise HandlerError("فاتورة البيع غير موجودة")

        # Phase 6C mirror: discount factor + remaining refund
        # allowance. Every sale in this battery has discount = 0,
        # so factor == 1 and the allowance never binds — refunds
        # below are numerically identical to the pre-6C behaviour.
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
            0.0, round((sale["total"] - previously_refunded) * 100) / 100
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
                or sum(a["quantity"] for a in allocations) != sale_item["quantity"]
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

            # Phase 6C mirror: gross line value × discount factor,
            # rounded to 2dp, capped by the remaining allowance.
            gross_line_total = item["quantity"] * sale_item["unit_price"]
            factored_line_total = (
                round(gross_line_total * discount_factor * 100) / 100
            )
            line_total = max(
                0.0, min(factored_line_total, refund_allowance)
            )
            refund_allowance = (
                round((refund_allowance - line_total) * 100) / 100
            )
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
                    SQL["update_batch_return"], (can_return, alloc["batch_id"])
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

        cash_refund, card_refund, deferred_credit = refund_split(
            conn, data["saleId"], previously_refunded, total_refund
        )
        conn.execute(
            SQL["update_refund"],
            (total_refund, cash_refund, card_refund, deferred_credit,
             return_id),
        )
        conn.execute("COMMIT")
        return {"success": True, "returnId": return_id, "totalRefund": total_refund}
    except Exception:
        conn.execute("ROLLBACK")
        raise


# ---------------------------------------------------------------------------
# 3. Test scaffolding
# ---------------------------------------------------------------------------

TODAY = date.today()
EXPIRED = "2020-01-01"
NEAR = (TODAY + timedelta(days=30)).isoformat()
MID = (TODAY + timedelta(days=60)).isoformat()
FAR = (TODAY + timedelta(days=90)).isoformat()

RESULTS = []  # (scenario, label, expected, actual, ok)


def check(scenario, label, expected, actual):
    if isinstance(expected, float) or isinstance(actual, float):
        try:
            ok = abs(float(expected) - float(actual)) < 1e-9
        except (TypeError, ValueError):
            ok = False
    else:
        ok = expected == actual
    RESULTS.append((scenario, label, expected, actual, ok))
    return ok


def expect_error(scenario, label, fn, needle):
    """fn must raise HandlerError whose message contains `needle`."""
    try:
        fn()
    except HandlerError as e:
        check(scenario, label + " — رُفض", True, needle in str(e))
        check(scenario, label + " — رسالة الرفض", needle, _short(str(e), needle))
        return str(e)
    except Exception as e:  # wrong exception type is a failure
        check(scenario, label + " — رُفض", "HandlerError", type(e).__name__)
        return None
    check(scenario, label + " — رُفض", "HandlerError", "no error raised")
    return None


def _short(msg, needle):
    return needle if needle in msg else msg


def seed_medicine(conn, name, selling_price):
    cur = conn.execute(
        "INSERT INTO medicines (name, selling_price, min_stock) VALUES (?, ?, 10)",
        (name, selling_price),
    )
    return cur.lastrowid


def seed_batch(conn, med_id, number, qty, purchase_price, selling_price, expiry):
    cur = conn.execute(
        """INSERT INTO batches
             (medicine_id, batch_number, quantity, purchase_price,
              selling_price, expiry_date)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (med_id, number, qty, purchase_price, selling_price, expiry),
    )
    return cur.lastrowid


def batch_qty(conn, batch_id):
    return conn.execute(
        "SELECT quantity FROM batches WHERE id = ?", (batch_id,)
    ).fetchone()[0]


def stock_total(conn, med_id):
    return conn.execute(
        "SELECT COALESCE(SUM(quantity), 0) FROM batches WHERE medicine_id = ?",
        (med_id,),
    ).fetchone()[0]


def stock_check(from_scenario, conn, med_id, expected):
    """Scenario 8: physical batch-sum must match the hand-computed value."""
    check(
        "S8",
        f"بعد {from_scenario}: مجموع كميات التشغيلات",
        expected,
        stock_total(conn, med_id),
    )


def count(conn, table):
    return conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]


def sale_item_of(conn, sale_id):
    return conn.execute(
        "SELECT * FROM sale_items WHERE sale_id = ?", (sale_id,)
    ).fetchone()


def alloc_rows(conn, sale_item_id):
    return [
        (r["batch_id"], r["quantity"], r["unit_cost"])
        for r in conn.execute(
            """SELECT batch_id, quantity, unit_cost FROM sale_item_batches
               WHERE sale_item_id = ? ORDER BY id ASC""",
            (sale_item_id,),
        )
    ]


def return_batch_rows(conn, return_id):
    return [
        (r["batch_id"], r["quantity"], r["unit_cost"])
        for r in conn.execute(
            """SELECT srib.batch_id, srib.quantity, srib.unit_cost
               FROM sale_return_item_batches srib
               JOIN sale_return_items sri
                 ON sri.id = srib.sale_return_item_id
               WHERE sri.sale_return_id = ? ORDER BY srib.id ASC""",
            (return_id,),
        )
    ]


# ---------------------------------------------------------------------------
# 4. Scenarios
# ---------------------------------------------------------------------------

def scenario_1_fefo_across_two_batches():
    """S1: sale of 7 spans B1 (5 @10, nearer expiry) then B2 (10 @12)."""
    conn = fresh_db()
    med = seed_medicine(conn, "MedA", 20.0)
    b1 = seed_batch(conn, med, "A-1", 5, 10.0, 20.0, NEAR)
    b2 = seed_batch(conn, med, "A-2", 10, 12.0, 20.0, FAR)

    res = complete_sale(conn, [{"id": med, "quantity": 7}])
    check("S1", "إجمالي الفاتورة (7×20)", 140.0, res["total"])
    check("S1", "تشغيلة B1 بعد البيع (5-5)", 0, batch_qty(conn, b1))
    check("S1", "تشغيلة B2 بعد البيع (10-2)", 8, batch_qty(conn, b2))

    item = sale_item_of(conn, res["saleId"])
    check("S1", "sale_items.quantity", 7, item["quantity"])
    check("S1", "sale_items.line_total", 140.0, item["line_total"])
    check(
        "S1",
        "sale_items.unit_cost = (5×10+2×12)/7",
        74.0 / 7.0,
        item["unit_cost"],
    )
    check("S1", "sale_items.cost_recorded", 1, item["cost_recorded"])
    check(
        "S1",
        "sale_item_batches (FEFO: B1 أولًا)",
        [(b1, 5, 10.0), (b2, 2, 12.0)],
        alloc_rows(conn, item["id"]),
    )
    stock_check("S1", conn, med, 8)
    conn.close()


def scenario_2_oversell_full_rollback():
    """S2: second line oversells -> whole sale rejected, nothing changes
    (the valid first line must not be deducted either)."""
    conn = fresh_db()
    med_a = seed_medicine(conn, "MedA", 20.0)
    ba = seed_batch(conn, med_a, "A-1", 5, 10.0, 20.0, NEAR)
    med_b = seed_medicine(conn, "MedB", 30.0)
    bb = seed_batch(conn, med_b, "B-1", 3, 15.0, 30.0, NEAR)

    expect_error(
        "S2",
        "بيع 2 من A و 99 من B (المتاح 3)",
        lambda: complete_sale(
            conn,
            [
                {"id": med_a, "quantity": 2},
                {"id": med_b, "quantity": 99},
            ],
        ),
        "غير كافية",
    )
    check("S2", "لا صف في sales", 0, count(conn, "sales"))
    check("S2", "لا صف في sale_items", 0, count(conn, "sale_items"))
    check("S2", "لا صف في sale_item_batches", 0, count(conn, "sale_item_batches"))
    check("S2", "تشغيلة A لم تُخصم", 5, batch_qty(conn, ba))
    check("S2", "تشغيلة B لم تُخصم", 3, batch_qty(conn, bb))
    stock_check("S2 (A)", conn, med_a, 5)
    stock_check("S2 (B)", conn, med_b, 3)
    conn.close()


def scenario_3_expired_batch_ignored():
    """S3: an expired batch holding 100 units is invisible to sales;
    only the 4 valid units can be sold, and only from the valid batch."""
    conn = fresh_db()
    med = seed_medicine(conn, "MedC", 15.0)
    b_exp = seed_batch(conn, med, "C-OLD", 100, 5.0, 15.0, EXPIRED)
    b_ok = seed_batch(conn, med, "C-NEW", 4, 8.0, 15.0, NEAR)

    expect_error(
        "S3",
        "بيع 5 (المتاح غير المنتهي 4 فقط)",
        lambda: complete_sale(conn, [{"id": med, "quantity": 5}]),
        "غير كافية",
    )
    res = complete_sale(conn, [{"id": med, "quantity": 4}])
    check("S3", "إجمالي بيع 4×15", 60.0, res["total"])
    check("S3", "التشغيلة المنتهية لم تُمس", 100, batch_qty(conn, b_exp))
    check("S3", "التشغيلة الصالحة صُرفت كلها", 0, batch_qty(conn, b_ok))
    item = sale_item_of(conn, res["saleId"])
    check(
        "S3",
        "التخصيص من التشغيلة الصالحة فقط",
        [(b_ok, 4, 8.0)],
        alloc_rows(conn, item["id"]),
    )
    stock_check("S3", conn, med, 100)
    conn.close()


def scenario_4_and_5_partial_then_exhausting_returns():
    """S4: partial return of 3 goes back to the original batch only.
    S5: a second return of the remaining 4 restores the original stock;
    any further return is rejected and changes nothing."""
    conn = fresh_db()
    med = seed_medicine(conn, "MedA", 20.0)
    b1 = seed_batch(conn, med, "A-1", 5, 10.0, 20.0, NEAR)
    b2 = seed_batch(conn, med, "A-2", 10, 12.0, 20.0, FAR)

    sale = complete_sale(conn, [{"id": med, "quantity": 7}])
    item = sale_item_of(conn, sale["saleId"])

    # --- S4: return 3 -> all 3 land on B1 (first allocation, FEFO order)
    r1 = complete_return(
        conn,
        {"saleId": sale["saleId"],
         "items": [{"saleItemId": item["id"], "quantity": 3}],
         "reason": "test"},
    )
    check("S4", "المبلغ المسترد (3×20)", 60.0, r1["totalRefund"])
    check("S4", "B1 بعد المرتجع (0+3)", 3, batch_qty(conn, b1))
    check("S4", "B2 لم تتغير", 8, batch_qty(conn, b2))
    check(
        "S4",
        "sale_return_item_batches للمرتجع الأول",
        [(b1, 3, 10.0)],
        return_batch_rows(conn, r1["returnId"]),
    )
    stock_check("S4", conn, med, 11)

    # --- S5: return the remaining 4 -> B1 +2 (full), B2 +2
    r2 = complete_return(
        conn,
        {"saleId": sale["saleId"],
         "items": [{"saleItemId": item["id"], "quantity": 4}],
         "reason": None},
    )
    check("S5", "المبلغ المسترد (4×20)", 80.0, r2["totalRefund"])
    check("S5", "B1 عادت كاملة (3+2)", 5, batch_qty(conn, b1))
    check("S5", "B2 عادت كاملة (8+2)", 10, batch_qty(conn, b2))
    check(
        "S5",
        "sale_return_item_batches للمرتجع الثاني",
        [(b1, 2, 10.0), (b2, 2, 12.0)],
        return_batch_rows(conn, r2["returnId"]),
    )
    stock_check("S5", conn, med, 15)

    # --- S5b: one more unit must be rejected; the sale_returns header
    # inserted before the check must be rolled back too.
    expect_error(
        "S5",
        "مرتجع إضافي بعد استنفاد الكمية",
        lambda: complete_return(
            conn,
            {"saleId": sale["saleId"],
             "items": [{"saleItemId": item["id"], "quantity": 1}],
             "reason": None},
        ),
        "أكبر من الكمية المتبقية",
    )
    check("S5", "عدد sale_returns لم يزد (rollback)", 2, count(conn, "sale_returns"))
    check("S5", "B1 لم تتغير بعد الرفض", 5, batch_qty(conn, b1))
    check("S5", "B2 لم تتغير بعد الرفض", 10, batch_qty(conn, b2))
    stock_check("S5-الرفض", conn, med, 15)
    conn.close()


def scenario_6_return_more_than_sold_first_time():
    """S6: returning 4 of a 3-unit sale is rejected on the first attempt;
    stock and return tables stay untouched."""
    conn = fresh_db()
    med = seed_medicine(conn, "MedD", 10.0)
    b = seed_batch(conn, med, "D-1", 10, 5.0, 10.0, NEAR)

    sale = complete_sale(conn, [{"id": med, "quantity": 3}])
    item = sale_item_of(conn, sale["saleId"])
    check("S6", "التشغيلة بعد البيع (10-3)", 7, batch_qty(conn, b))

    expect_error(
        "S6",
        "مرتجع 4 من بيع 3",
        lambda: complete_return(
            conn,
            {"saleId": sale["saleId"],
             "items": [{"saleItemId": item["id"], "quantity": 4}],
             "reason": None},
        ),
        "أكبر من الكمية المتبقية",
    )
    check("S6", "لا صف في sale_returns", 0, count(conn, "sale_returns"))
    check("S6", "لا صف في sale_return_items", 0, count(conn, "sale_return_items"))
    check("S6", "المخزون لم يتغير", 7, batch_qty(conn, b))
    stock_check("S6", conn, med, 7)
    conn.close()


def scenario_7_legacy_sale_item_without_allocations():
    """S7: a legacy sale item with no sale_item_batches rows (pre-batch
    tracking) must be refused safely, exactly as the handler designs it."""
    conn = fresh_db()
    med = seed_medicine(conn, "MedE", 10.0)
    b = seed_batch(conn, med, "E-1", 10, 5.0, 10.0, NEAR)

    # Hand-built legacy sale: sale_items row exists, allocations do not.
    cur = conn.execute("INSERT INTO sales (total) VALUES (20)")
    legacy_sale_id = cur.lastrowid
    cur = conn.execute(
        """INSERT INTO sale_items
             (sale_id, medicine_id, medicine_name, quantity, unit_price,
              line_total, unit_cost, cost_recorded)
           VALUES (?, ?, 'MedE', 2, 10, 20, 0, 0)""",
        (legacy_sale_id, med),
    )
    legacy_item_id = cur.lastrowid

    expect_error(
        "S7",
        "مرتجع صنف بلا sale_item_batches",
        lambda: complete_return(
            conn,
            {"saleId": legacy_sale_id,
             "items": [{"saleItemId": legacy_item_id, "quantity": 1}],
             "reason": None},
        ),
        "عدم وجود بيانات التشغيلات الأصلية",
    )
    check("S7", "لا صف في sale_returns", 0, count(conn, "sale_returns"))
    check("S7", "المخزون لم يتغير", 10, batch_qty(conn, b))
    stock_check("S7", conn, med, 10)
    conn.close()


# ---------------------------------------------------------------------------
# 5. Runner
# ---------------------------------------------------------------------------

def main():
    # Sanity: schema built from database.js must contain the core tables.
    probe = fresh_db()
    tables = {
        r[0]
        for r in probe.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        )
    }
    probe.close()
    missing = {"medicines", "batches", "sales", "sale_items",
               "sale_item_batches", "sale_returns", "sale_return_items",
               "sale_return_item_batches"} - tables
    if missing:
        print(f"SCHEMA EXTRACTION FAILED — missing tables: {missing}")
        return 1

    scenario_1_fefo_across_two_batches()
    scenario_2_oversell_full_rollback()
    scenario_3_expired_batch_ignored()
    scenario_4_and_5_partial_then_exhausting_returns()
    scenario_6_return_more_than_sold_first_time()
    scenario_7_legacy_sale_item_without_allocations()

    print(f"{'سيناريو':<6} {'الفحص':<58} {'متوقع':<26} {'فعلي':<26} نتيجة")
    print("-" * 130)
    failed = 0
    for scenario, label, expected, actual, ok in RESULTS:
        if not ok:
            failed += 1
        print(
            f"{scenario:<6} {label:<58} {str(expected):<26} "
            f"{str(actual):<26} {'PASS' if ok else 'FAIL'}"
        )
    print("-" * 130)
    print(f"Total checks: {len(RESULTS)} | Passed: {len(RESULTS) - failed} "
          f"| Failed: {failed}")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
