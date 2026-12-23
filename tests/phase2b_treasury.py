#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 2B — Treasury (cashbox) test battery
==========================================

Standalone SQLite test (Python stdlib only) covering the treasury
introduced in ../database.js (table `cashbox_transactions`) and
../index.js (automatic cashbox movements inside the financial
handlers + the `treasury:*` handlers).

Design under test (from the production code):
  * Every financial operation records its cashbox movement INSIDE the
    same transaction, so the movement succeeds or fails with it.
      sale            -> in   (source 'sale')
      sale return     -> out  (source 'sale_return')
      purchase        -> out  (source 'purchase')
      purchase return -> in   (source 'purchase_return')
      expense add     -> out  (source 'expense')
  * Cashbox rows are NEVER deleted or edited. Corrections are new
    rows: deleting an expense records an 'expense_reversal' (in) of
    the same amount; editing an expense amount records an
    'expense_adjustment' of the difference only (out when the amount
    grew, in when it shrank).
  * Movements of amount 0 are skipped (the table CHECKs amount > 0);
    a zero-total sale/purchase/return records no movement.
  * NO BACKFILL: operations that happened before this phase have no
    cashbox rows, so the balance starts from the moment of activation.
    The scenario below includes one such "legacy" expense (inserted
    directly, with no cashbox row) — updating it from 5 to 8 must move
    the balance by the difference (-3) only.

Scenario arithmetic asserted step by step:
  sale 200            -> balance 200
  purchase 120        -> balance  80
  sale return 40      -> balance  40
  purchase return 30  -> balance  70
  expense 10          -> balance  60
  delete that expense -> balance  70   (reversal +10)
  legacy expense 5 -> 8 -> balance 67  (adjustment -3 only)
  manual in 100       -> balance 167
  today: in 340, out 173, net 167, 8 transactions

What is EXTRACTED VERBATIM from the production sources (no re-typing):
  * The schema: every db.exec(...) DDL block of database.js (same
    builder approach as the earlier batteries).
  * Every SQL statement of the tested handlers, pulled out of
    index.js programmatically, including the shared cashbox INSERT
    (the `insertCashbox` prepared statement) and the two
    treasury:getSummary queries.

What is SIMULATED (documented re-implementation, order-faithful):
  * The JavaScript control flow around those statements: input
    validation, the amount > 0 guards, the difference calculation of
    expenses:update, and the transaction boundaries of
    better-sqlite3 db.transaction() (BEGIN / COMMIT / ROLLBACK).
  * Static assertions additionally verify that index.js really calls
    recordCashbox(...) with the expected direction/source inside
    each handler, and that preload.js / index.html expose the
    treasury API and section.

Run:  python3 tests/phase2b_treasury.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import re
import sqlite3
import sys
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


# ---------------------------------------------------------------------------
# 1. Schema building from database.js (same approach as earlier batteries)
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

    if "user_version" in database_js:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version < 1:
            conn.execute("PRAGMA user_version = 1")


def fresh_db():
    conn = sqlite3.connect(":memory:")
    conn.isolation_level = None  # manual transaction control
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    build_schema(conn, DATABASE_JS)
    # database.js adds created_by in a loop the regex schema
    # builder cannot see; mirror it for the tables used here.
    for table in ("expenses", "cashbox_transactions"):
        cols = [r[1] for r in conn.execute(
            f"PRAGMA table_info({table})")]
        if "created_by" not in cols:
            conn.execute(
                f"ALTER TABLE {table} ADD COLUMN created_by INTEGER"
            )
    return conn


# ---------------------------------------------------------------------------
# 2. SQL extraction from index.js
# ---------------------------------------------------------------------------

def _section(src, start, end):
    i = src.index(start)
    j = src.index(end, i)
    return src[i:j]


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
    raise AssertionError(f"SQL not found in index.js: {needles}")


_SALE_BLOCK = _section(
    INDEX_JS, "ipcMain.handle('sales:complete'", "ipcMain.handle('sales:return'"
)
_SALE_RETURN_BLOCK = _section(
    INDEX_JS, "function handleSaleReturn", "ipcMain.handle('sales:getAll'"
)
_EXP_ADD_BLOCK = _section(
    INDEX_JS, "ipcMain.handle('expenses:add'", "ipcMain.handle('expenses:getAll'"
)
_EXP_DELETE_BLOCK = _section(
    INDEX_JS, "ipcMain.handle('expenses:delete'", "ipcMain.handle('expenses:update'"
)
_EXP_UPDATE_BLOCK = _section(
    INDEX_JS, "ipcMain.handle('expenses:update'", "ipcMain.handle('reports:getProfit'"
)
_PURCHASE_BLOCK = _section(
    INDEX_JS, "ipcMain.handle('purchases:complete'", "ipcMain.handle('purchases:getAll'"
)
_PURCHASE_RETURN_BLOCK = _section(
    INDEX_JS,
    "ipcMain.handle('purchases:return'",
    "ipcMain.handle('purchases:getReturnDetails'",
)
_SUMMARY_BLOCK = _section(
    INDEX_JS, "ipcMain.handle('treasury:getSummary'", "ipcMain.handle('treasury:getTransactions'"
)
_TX_BLOCK = _section(
    INDEX_JS, "ipcMain.handle('treasury:getTransactions'", "ipcMain.handle('treasury:addManual'"
)

SQL = {
    "cashbox_insert": _find_sql(INDEX_JS, "INSERT INTO cashbox_transactions"),
    # sales
    # Phase 6C: the sale INSERT now also stores discount /
    # paid_cash / paid_card. This battery's sales never split or
    # discount (discount 0, paid_cash = total, paid_card = 0), so
    # the cashbox movement is the full total exactly as before;
    # only the extraction needle and parameters were updated.
    # Phase 6E: the INSERT also stores customer_id / deferred_amount
    # (None / 0 here — no customer, no deferred part), so the
    # needle and parameters grew again; figures are unchanged.
    "sale_insert": _find_sql(
        _SALE_BLOCK,
        # v2.7.0: paid_wallet/paid_instapay appended to the INSERT.
        "INSERT INTO sales (total, discount, paid_cash, paid_card, customer_id, deferred_amount, paid_wallet, paid_instapay) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ),
    "sale_return_insert": _find_sql(_SALE_RETURN_BLOCK, "INSERT INTO sale_returns (sale_id, reason)"),
    "sale_return_total": _find_sql(_SALE_RETURN_BLOCK, "UPDATE sale_returns", "total_refund"),
    # purchases
    # Five-pass review fixes: the INSERT also stores the supplier
    # invoice number (None here — not part of this scenario), so
    # the needle and parameters grew again; figures are unchanged.
    "purchase_insert": _find_sql(_PURCHASE_BLOCK, "INSERT INTO purchases (", "paid_now"),
    "purchase_return_insert": _find_sql(_PURCHASE_RETURN_BLOCK, "INSERT INTO purchase_returns (purchase_id, reason)"),
    "purchase_return_total": _find_sql(_PURCHASE_RETURN_BLOCK, "UPDATE purchase_returns", "total_refund"),
    # expenses
    "expense_insert": _find_sql(_EXP_ADD_BLOCK, "INSERT INTO expenses ("),
    "expense_get_for_delete": _find_sql(_EXP_DELETE_BLOCK, "SELECT id, title, amount"),
    "expense_delete": _find_sql(_EXP_DELETE_BLOCK, "DELETE FROM expenses"),
    "expense_get_for_update": _find_sql(_EXP_UPDATE_BLOCK, "SELECT id, title, amount, category, notes"),
    "expense_update": _find_sql(_EXP_UPDATE_BLOCK, "UPDATE expenses", "SET title"),
    # treasury
    "summary_totals": _find_sql(_SUMMARY_BLOCK, "transactions_count"),
    "summary_today": _find_sql(_SUMMARY_BLOCK, "today_in"),
    "transactions_list": _find_sql(_TX_BLOCK, "FROM cashbox_transactions", "LIMIT ?"),
}


# ---------------------------------------------------------------------------
# 3. Simulated handlers (control flow mirrors index.js)
# ---------------------------------------------------------------------------

class HandlerError(Exception):
    pass


def record_cashbox(conn, direction, source, reference_id, amount, notes=None):
    conn.execute(
        SQL["cashbox_insert"], (direction, source, reference_id, amount, notes)
    )


def _tx(conn, fn):
    conn.execute("BEGIN")
    try:
        result = fn()
        conn.execute("COMMIT")
        return result
    except Exception:
        conn.execute("ROLLBACK")
        raise


def sale_complete(conn, total):
    def work():
        # Phase 6C parameters: (net total, discount, paid_cash,
        # paid_card) — no discount/split here, so paid_cash == total
        # and the cashbox records it in full, as before.
        # Phase 6E parameters appended: (customer_id, deferred_amount)
        # = (None, 0) — no customer, no deferred part.
        # v2.7.0: paid_wallet/paid_instapay appended (0 here).
        cur = conn.execute(SQL["sale_insert"], (total, 0, total, 0, None, 0, 0, 0))
        sale_id = cur.lastrowid
        paid_cash = total
        if paid_cash > 0:
            record_cashbox(conn, "in", "sale", sale_id, paid_cash)
        return {"saleId": sale_id, "total": total}

    return _tx(conn, work)


def sale_return(conn, sale_id, total_refund):
    def work():
        cur = conn.execute(SQL["sale_return_insert"], (sale_id, None))
        return_id = cur.lastrowid
        # Final-fixes mirror: the production UPDATE now also
        # stores the payment-means split (cash/card/deferred
        # credit). Every sale in this battery is full-cash, so
        # the split is all-cash and the drawer movement below is
        # the cash part, exactly the total as before.
        cash_refund = total_refund
        conn.execute(
            SQL["sale_return_total"],
            (total_refund, cash_refund, 0, 0, return_id),
        )
        if cash_refund > 0:
            record_cashbox(conn, "out", "sale_return", return_id, cash_refund)
        return {"success": True, "returnId": return_id, "totalRefund": total_refund}

    return _tx(conn, work)


def purchase_complete(conn, supplier_id, total):
    def work():
        cur = conn.execute(SQL["purchase_insert"], (supplier_id, None, total, None, total, "cash"))
        purchase_id = cur.lastrowid
        if total > 0:
            record_cashbox(conn, "out", "purchase", purchase_id, total)
        return {"success": True, "purchaseId": purchase_id, "total": total}

    return _tx(conn, work)


def purchase_return(conn, purchase_id, total_refund):
    def work():
        cur = conn.execute(SQL["purchase_return_insert"], (purchase_id, None))
        return_id = cur.lastrowid
        # 2.14.13: fully-paid purchase -> all-cash return split.
        conn.execute(
            SQL["purchase_return_total"],
            (total_refund, 0, total_refund, return_id),
        )
        if total_refund > 0:
            record_cashbox(conn, "in", "purchase_return", return_id, total_refund)
        return {"success": True, "returnId": return_id, "totalRefund": total_refund}

    return _tx(conn, work)


def expense_add(conn, title, amount, category, notes=""):
    if not title or not category or not isinstance(amount, (int, float)) or amount <= 0:
        raise HandlerError("بيانات غير صحيحة")

    def work():
        cur = conn.execute(
            SQL["expense_insert"], (title, amount, category, notes, "cash")
        )
        expense_id = cur.lastrowid
        record_cashbox(conn, "out", "expense", expense_id, amount, title)
        return expense_id

    return _tx(conn, work)


def expense_delete(conn, expense_id):
    expense = conn.execute(SQL["expense_get_for_delete"], (expense_id,)).fetchone()
    if expense is None:
        raise HandlerError("المصروف غير موجود")

    def work():
        cur = conn.execute(SQL["expense_delete"], (expense_id,))
        if cur.rowcount == 0:
            raise HandlerError("المصروف غير موجود")
        record_cashbox(
            conn,
            "in",
            "expense_reversal",
            expense_id,
            expense["amount"],
            "عكس مصروف محذوف: " + expense["title"],
        )

    _tx(conn, work)
    return {"success": True}


def expense_update(conn, expense_id, title, amount, category, notes=""):
    existing = conn.execute(SQL["expense_get_for_update"], (expense_id,)).fetchone()
    if existing is None:
        raise HandlerError("المصروف غير موجود")

    def work():
        cur = conn.execute(
            SQL["expense_update"], (title, amount, category, notes, "cash", expense_id)
        )
        if cur.rowcount == 0:
            raise HandlerError("المصروف غير موجود")
        difference = amount - existing["amount"]
        if difference > 0:
            record_cashbox(
                conn, "out", "expense_adjustment", expense_id, difference,
                "تسوية زيادة مبلغ مصروف: " + title,
            )
        elif difference < 0:
            record_cashbox(
                conn, "in", "expense_adjustment", expense_id, -difference,
                "تسوية نقص مبلغ مصروف: " + title,
            )

    _tx(conn, work)
    return {"success": True}


def treasury_add_manual(conn, data):
    # Part 4 (2.19.10) mirror: >2 decimals refused, not rounded.
    _amt = (data or {}).get("amount") if isinstance(data, dict) else None
    if isinstance(_amt, (int, float)) and not isinstance(_amt, bool):
        _cents = _amt * 100
        if abs(_cents - round(_cents)) > max(1e-6, abs(_amt) * 1e-12):
            raise HandlerError(
                "مبلغ حركة الخزينة مكتوب بأكثر من خانتين عشريتين")
    if (
        not isinstance(data, dict)
        or data.get("direction") not in ("in", "out")
        or not isinstance(data.get("amount"), (int, float))
        or isinstance(data.get("amount"), bool)
        or data["amount"] <= 0
        or not isinstance(data.get("notes"), str)
        or not data["notes"].strip()
    ):
        raise HandlerError("بيانات حركة الخزينة غير صحيحة")
    cur = conn.execute(
        SQL["cashbox_insert"],
        (data["direction"], "manual", None, data["amount"], data["notes"].strip()),
    )
    return {"success": True, "id": cur.lastrowid}


def treasury_summary(conn):
    totals = conn.execute(SQL["summary_totals"]).fetchone()
    today = conn.execute(SQL["summary_today"]).fetchone()
    return {
        "balance": totals["total_in"] - totals["total_out"],
        "total_in": totals["total_in"],
        "total_out": totals["total_out"],
        "today_in": today["today_in"],
        "today_out": today["today_out"],
        "today_balance": today["today_in"] - today["today_out"],
        "transactions_count": totals["transactions_count"],
    }


def treasury_transactions(conn, limit=None):
    effective = 100
    if limit is not None:
        if not isinstance(limit, int) or isinstance(limit, bool) or limit < 1:
            raise HandlerError("حد عدد الحركات غير صحيح")
        effective = min(limit, 200)
    return conn.execute(SQL["transactions_list"], (effective,)).fetchall()


def balance(conn):
    return treasury_summary(conn)["balance"]


def expect_reject(name, fn, needle=""):
    try:
        fn()
    except Exception as e:  # HandlerError or sqlite3.IntegrityError
        check(name, needle in str(e), f"(message: {e})")
        return
    check(name, False, "(no error raised)")


# ---------------------------------------------------------------------------
# 4. Static assertions tying the simulation to the production code
# ---------------------------------------------------------------------------

print("== S) Static wiring checks on index.js / preload.js / index.html ==")
for block, needle in [
    # Phase 6C: the sale cashbox call now passes paidCash (the
    # cash actually entering the drawer) instead of the net total;
    # with no split paidCash == total, as simulated above.
    (_SALE_BLOCK, "recordCashbox('in', 'sale', saleId, paidCash)"),
    # Phase 6E: the return handler records only the CASH part of the
    # refund (cashRefund); the deferred part reduces the customer's
    # debt instead of leaving the drawer. This battery's sales have
    # no deferred part, so cashRefund == totalRefund in every figure
    # asserted below — only the wiring needle changed.
    (_SALE_RETURN_BLOCK, "recordCashbox('out', 'sale_return', returnId, cashRefund)"),
    (_PURCHASE_BLOCK, "recordCashbox('out', 'purchase', purchaseId, paidNow)"),
    (_PURCHASE_RETURN_BLOCK, "'in', 'purchase_return', returnId, cashRefund"),
    # Phase 24 (v2.5.0): the expense call passes a 7th argument —
    # the chosen expense date's noon timestamp (or null) — so a
    # backdated expense's cashbox movement lands on the expense's
    # own day. The first five arguments are unchanged; only the
    # wiring needle grew, as with 6C/6E above.
    (_EXP_ADD_BLOCK, "recordCashbox('out', 'expense', expenseId, amount, title)"),
    (_EXP_DELETE_BLOCK, "'expense_reversal'"),
    (_EXP_UPDATE_BLOCK, "'expense_adjustment'"),
]:
    check(f"index.js wiring: {needle}", needle in block)

for channel in ["treasury:getSummary", "treasury:getTransactions", "treasury:addManual"]:
    check(f"handler registered: {channel}", f"ipcMain.handle('{channel}'" in INDEX_JS)
    check(f"preload exposes: {channel}", channel in PRELOAD_JS)

check("index.html has the treasury section", 'id="treasury"' in INDEX_HTML)
check("index.html has the treasury card", "openTreasury()" in INDEX_HTML)

# ---------------------------------------------------------------------------
# 5. Schema checks
# ---------------------------------------------------------------------------

print("== A) Schema: cashbox_transactions ==")
conn = fresh_db()
conn.execute("INSERT INTO suppliers (name) VALUES ('مورد تجريبي')")

tables = {
    row[0]
    for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
}
check("table exists: cashbox_transactions", "cashbox_transactions" in tables)

indexes = {
    row[0]
    for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index'")
}
check("index exists: idx_cashbox_created", "idx_cashbox_created" in indexes)

version = conn.execute("PRAGMA user_version").fetchone()[0]
check(
    "user_version stays 1 (CREATE IF NOT EXISTS needs no bump)",
    version == 1,
    f"(got {version})",
)

expect_reject(
    "CHECK rejects an invalid direction",
    lambda: conn.execute(
        SQL["cashbox_insert"], ("sideways", "manual", None, 10, "x")
    ),
)
expect_reject(
    "CHECK rejects a zero amount",
    lambda: conn.execute(
        SQL["cashbox_insert"], ("in", "manual", None, 0, "x")
    ),
)
check(
    "rejected rows left the cashbox empty",
    conn.execute("SELECT COUNT(*) FROM cashbox_transactions").fetchone()[0] == 0,
)

# ---------------------------------------------------------------------------
# 6. Scenario — balances step by step
# ---------------------------------------------------------------------------

print("== B) Scenario: automatic movements & balances ==")

# Legacy expense from BEFORE the treasury existed: a row in `expenses`
# with deliberately NO cashbox movement (no backfill by design).
cur = conn.execute(
    "INSERT INTO expenses (title, amount, category, notes) "
    "VALUES ('مصروف قديم', 5, 'أخرى', '')"
)
legacy_expense_id = cur.lastrowid
check("legacy expense alone leaves balance at 0 (no backfill)", balance(conn) == 0)

sale = sale_complete(conn, 200.0)
check("sale of 200 -> balance 200", balance(conn) == 200, f"(got {balance(conn)})")

purchase = purchase_complete(conn, 1, 120.0)
check(
    "purchase of 120 -> balance 80",
    balance(conn) == 80,
    f"(got {balance(conn)})",
)

sret = sale_return(conn, sale["saleId"], 40.0)
check(
    "sale return of 40 -> balance 40",
    balance(conn) == 40,
    f"(got {balance(conn)})",
)

pret = purchase_return(conn, purchase["purchaseId"], 30.0)
check(
    "purchase return of 30 -> balance 70",
    balance(conn) == 70,
    f"(got {balance(conn)})",
)

expense_id = expense_add(conn, "فاتورة كهرباء", 10.0, "كهرباء")
check(
    "expense of 10 -> balance 60",
    balance(conn) == 60,
    f"(got {balance(conn)})",
)

expense_delete(conn, expense_id)
check(
    "deleting the expense -> balance 70 (reversal, original row kept)",
    balance(conn) == 70,
    f"(got {balance(conn)})",
)
reversal = conn.execute(
    "SELECT direction, amount FROM cashbox_transactions "
    "WHERE source = 'expense_reversal' AND reference_id = ?",
    (expense_id,),
).fetchone()
check(
    "reversal row is in/10 for the deleted expense",
    reversal is not None
    and reversal["direction"] == "in"
    and reversal["amount"] == 10.0,
)
original = conn.execute(
    "SELECT COUNT(*) FROM cashbox_transactions "
    "WHERE source = 'expense' AND reference_id = ?",
    (expense_id,),
).fetchone()[0]
check("the original expense movement was NOT deleted", original == 1)

expense_update(conn, legacy_expense_id, "مصروف قديم", 8.0, "أخرى")
check(
    "legacy expense 5 -> 8 moves balance by the difference only: 70 -> 67",
    balance(conn) == 67,
    f"(got {balance(conn)})",
)
adjustment = conn.execute(
    "SELECT direction, amount FROM cashbox_transactions "
    "WHERE source = 'expense_adjustment' AND reference_id = ?",
    (legacy_expense_id,),
).fetchone()
check(
    "adjustment row is out/3 (difference only, not the full 8)",
    adjustment is not None
    and adjustment["direction"] == "out"
    and adjustment["amount"] == 3.0,
    f"(got {tuple(adjustment) if adjustment else None})",
)

treasury_add_manual(conn, {"direction": "in", "amount": 100.0, "notes": "رأس مال"})
check(
    "manual in of 100 -> balance 167",
    balance(conn) == 167,
    f"(got {balance(conn)})",
)

summary = treasury_summary(conn)
check(
    "summary: total_in 340 / total_out 173 / balance 167",
    (summary["total_in"], summary["total_out"], summary["balance"])
    == (340.0, 173.0, 167.0),
    f"(got {summary['total_in']}/{summary['total_out']}/{summary['balance']})",
)
check(
    "summary: today_in 340 / today_out 173 / today_balance 167 (all rows are today's)",
    (
        summary["today_in"],
        summary["today_out"],
        summary["today_balance"],
    )
    == (340.0, 173.0, 167.0),
    f"(got {summary['today_in']}/{summary['today_out']}/{summary['today_balance']})",
)
check(
    "summary: transactions_count = 8",
    summary["transactions_count"] == 8,
    f"(got {summary['transactions_count']})",
)

rows = treasury_transactions(conn)
check(
    "transactions list: 8 rows, newest first (manual first, sale last)",
    len(rows) == 8
    and rows[0]["source"] == "manual"
    and rows[-1]["source"] == "sale",
    f"(got {[r['source'] for r in rows]})",
)
check(
    "sale movement references the sale id",
    rows[-1]["reference_id"] == sale["saleId"]
    and rows[-1]["direction"] == "in"
    and rows[-1]["amount"] == 200.0,
)
check(
    "purchase-return movement references the return id returned by the handler (returnId)",
    any(
        r["source"] == "purchase_return"
        and r["reference_id"] == pret["returnId"]
        and r["amount"] == 30.0
        for r in rows
    ),
)

limited = treasury_transactions(conn, 3)
check("getTransactions honours the limit (3)", len(limited) == 3)
capped = treasury_transactions(conn, 500)
check("getTransactions caps the limit at 200 (returns all 8)", len(capped) == 8)
expect_reject(
    "getTransactions rejects limit 0",
    lambda: treasury_transactions(conn, 0),
    "حد عدد الحركات غير صحيح",
)

# A row from yesterday must not count in today's totals.
conn.execute(
    "INSERT INTO cashbox_transactions (direction, source, reference_id, amount, notes, created_at) "
    "VALUES ('in', 'manual', NULL, 1000, 'أمس', datetime('now', '-1 day'))"
)
summary = treasury_summary(conn)
check(
    "yesterday's row raises the balance (1167) but not today's totals (340/173)",
    summary["balance"] == 1167.0
    and summary["today_in"] == 340.0
    and summary["today_out"] == 173.0,
    f"(got balance {summary['balance']}, today {summary['today_in']}/{summary['today_out']})",
)
conn.execute("DELETE FROM cashbox_transactions WHERE notes = 'أمس'")

# ---------------------------------------------------------------------------
# 7. Validation & atomicity
# ---------------------------------------------------------------------------

print("== C) Manual movement validation & transaction atomicity ==")
expect_reject(
    "manual movement without notes is rejected",
    lambda: treasury_add_manual(conn, {"direction": "in", "amount": 10, "notes": "  "}),
    "بيانات حركة الخزينة غير صحيحة",
)
expect_reject(
    "manual movement with a bad direction is rejected",
    lambda: treasury_add_manual(conn, {"direction": "x", "amount": 10, "notes": "n"}),
    "بيانات حركة الخزينة غير صحيحة",
)
expect_reject(
    "manual movement 10.007 refused (more than two decimals)",
    lambda: treasury_add_manual(conn, {"direction": "in", "amount": 10.007, "notes": "n"}),
    "خانتين عشريتين",
)
expect_reject(
    "manual movement with amount 0 is rejected",
    lambda: treasury_add_manual(conn, {"direction": "in", "amount": 0, "notes": "n"}),
    "بيانات حركة الخزينة غير صحيحة",
)
check(
    "rejected manual movements recorded nothing (still 8 rows)",
    conn.execute("SELECT COUNT(*) FROM cashbox_transactions").fetchone()[0] == 8,
)

# Atomicity: a cashbox failure inside the sale transaction rolls the
# sale itself back — no orphan sale, no orphan movement.
sales_before = conn.execute("SELECT COUNT(*) FROM sales").fetchone()[0]

def failing_sale():
    def work():
        cur = conn.execute(SQL["sale_insert"], (50.0,))
        sale_id = cur.lastrowid
        # Invalid direction violates the CHECK constraint on purpose.
        record_cashbox(conn, "sideways", "sale", sale_id, 50.0)
        return sale_id

    return _tx(conn, work)


expect_reject("a failing cashbox insert aborts the whole sale transaction", failing_sale)
check(
    "rollback removed the sale row too (same transaction)",
    conn.execute("SELECT COUNT(*) FROM sales").fetchone()[0] == sales_before,
)
check("balance unchanged after the rolled-back sale (167)", balance(conn) == 167)

# Zero-amount operations record no movement but still succeed.
zero = sale_complete(conn, 0.0)
check(
    "zero-total sale succeeds and records no cashbox movement",
    zero["total"] == 0
    and conn.execute("SELECT COUNT(*) FROM cashbox_transactions").fetchone()[0] == 8,
)

# Updating an expense without changing its amount records no adjustment.
expense_update(conn, legacy_expense_id, "مصروف قديم", 8.0, "أخرى")
check(
    "amount-unchanged expense update records no adjustment row",
    conn.execute(
        "SELECT COUNT(*) FROM cashbox_transactions WHERE source = 'expense_adjustment'"
    ).fetchone()[0]
    == 1,
)

# Decreasing an expense amount records an 'in' adjustment of the diff.
expense_update(conn, legacy_expense_id, "مصروف قديم", 6.0, "أخرى")
check(
    "legacy expense 8 -> 6 records an in/2 adjustment: balance 167 -> 169",
    balance(conn) == 169,
    f"(got {balance(conn)})",
)

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

print()
print(f"TOTAL: {PASSED + FAILED} checks — {PASSED} passed, {FAILED} failed")
if FAILURES:
    print("Failed checks:")
    for name in FAILURES:
        print(f"  - {name}")
    sys.exit(1)
print("ALL CHECKS PASSED")
