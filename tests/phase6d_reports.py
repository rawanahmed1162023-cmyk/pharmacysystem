#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 6D — Smart reports test battery
=====================================

Standalone test (Python stdlib only) covering phase 6D:

  * reports:topMedicines {period, limit?} — per medicine in the
    period: sold_qty (sale_items), returned_qty (sale_return_items
    via sale_items), net_qty, revenue = sale line_totals minus
    return line_totals, cost = sale_item_batches cost minus
    sale_return_item_batches cost, profit = revenue - cost.
    Ordered by net_qty DESC then revenue DESC; limit defaults to
    20 and is clamped to 1..100.
  * reports:medicineMovement {medicineId, period} — one medicine:
    purchased_qty / purchase_cost (purchase_items), sold_qty and
    revenue, sales_returned_qty, purchase_returned_qty
    (purchase_return_items via purchase_items), adjustments_net
    (inventory_counts.difference), and the period-free current
    stock split exactly as medicines:getAll computes it
    (non-expired positive batches vs expired positive batches).
    A missing medicine is rejected.
  * Both channels are guarded by 'reports:view' (owner-only, like
    reports:getProfit); shifts are denied.
  * Period filters come from the shared periodFilter() helper in
    index.js, whose condition templates are extracted verbatim
    below and are the same conditions reports:getProfit builds
    inline (today / week / month, plus year in the same style,
    and all = no filter).

What is EXTRACTED VERBATIM from the production sources:
  * The schema: every db.exec(...) DDL block of database.js plus
    its conditional ALTER migrations (same builder as 6B/6C).
  * SHIFT_PERMISSIONS / ALL_PERMISSIONS parsed out of index.js,
    the two handlers' guards, the periodFilter() templates, and
    the handlers' own SQL (run with the extracted period filters
    substituted per period and alias).

What is SIMULATED (documented re-implementation, order-faithful):
  * The handlers' JavaScript control flow (guard, limit clamping,
    medicineId validation, existence check, result shaping)
    mirrored in Python over the extracted SQL. Electron IPC and
    the real DOM are not executed; the UI is covered by static
    checks — the live run on Windows remains part of the final
    acceptance phase.

Run:  python3 tests/phase6d_reports.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import re
import sqlite3
import sys
from datetime import datetime, timedelta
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


# ---------------------------------------------------------------------------
# 1. Schema building from database.js (same approach as phase 6B/6C)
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


def fresh_db():
    conn = sqlite3.connect(":memory:")
    conn.isolation_level = None
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    build_schema(conn, DATABASE_JS)
    return conn


# ---------------------------------------------------------------------------
# 2. Extraction: permissions, guards, periodFilter templates, handler SQL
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


# periodFilter(period, alias) — the shared period-filter builder.
# Its returned templates (in source order: today, week, month,
# year) are extracted verbatim; 'all'/unknown periods return ''.
_pf_start = INDEX_JS.index("function periodFilter")
_pf_end = INDEX_JS.index("ipcMain.handle('reports:topMedicines'")
_pf_body = INDEX_JS[_pf_start:_pf_end]
_pf_templates = [
    " ".join(t.split())
    for t in re.findall(r"`([^`]*)`", _pf_body, re.S)
]
# Performance batch: one raw half-open bounds template
# for every alias/period (local-midnight bounds computed
# in JS), replacing the five date()/strftime templates.
assert len(_pf_templates) == 1, (
    f"expected 1 periodFilter template, got {len(_pf_templates)}"
)
assert "${alias}.created_at >=" in _pf_templates[0]
FILTER_TEMPLATES = {
    "today": _pf_templates[0],
    "week": _pf_templates[0],
    "month": _pf_templates[0],
    "year": _pf_templates[0],
}


def build_filter(period, alias):
    # Performance batch: every alias uses JS-computed raw
    # UTC bounds; mirror the local-midnight bounds.
    if period in FILTER_TEMPLATES:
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
        else:
            start = today.replace(month=1, day=1)
            end = start.replace(year=start.year + 1)
        fmt = lambda d: d.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
        return (f"AND {alias}.created_at >= '{fmt(start)}' "
                f"AND {alias}.created_at < '{fmt(end)}'")
    template = FILTER_TEMPLATES.get(period)
    if template is None:
        return ""
    return template.replace("${alias}", alias)


TOP_BLOCK = BLOCKS["reports:topMedicines"]
MOVEMENT_BLOCK = BLOCKS["reports:medicineMovement"]

SQL = {
    "top": _find_sql(TOP_BLOCK, "sold_qty", "LIMIT ?"),
    "movement": _find_sql(MOVEMENT_BLOCK, "purchased_qty"),
    "medicine_exists": _find_sql(
        MOVEMENT_BLOCK, "SELECT id, name, barcode"
    ),
}


def substitute_filters(sql, period):
    # v2.6.0 (س-م6): the top-medicines query now also carries a
    # whitelisted ${orderBy} interpolation; this battery never
    # passes a sort, so substitute the production default.
    sql = sql.replace("${orderBy}", "net_qty DESC, revenue DESC")
    return re.sub(
        r"\$\{periodFilter\(period, '(\w+)'\)\}",
        lambda m: build_filter(period, m.group(1)),
        sql,
    )


def permissions_for(role):
    if role == "owner":
        return list(ALL_PERMISSIONS)
    if role in ("morning", "evening"):
        return list(SHIFT_PERMISSIONS)
    return []


def require_permission(role, permission):
    if permission not in permissions_for(role):
        raise PermissionError("هذه العملية غير مسموحة لحساب الوردية")


# ---------------------------------------------------------------------------
# 3. Simulated handlers (order-faithful mirrors of production)
# ---------------------------------------------------------------------------

class HandlerError(Exception):
    pass


def top_medicines(conn, role, period="all", limit=None):
    require_permission(role, "reports:view")

    # Mirror of the JS clamp: Number(limit); non-integer or < 1
    # falls back to 20; anything above 100 is clamped to 100.
    try:
        n = float(limit)
        is_int = n.is_integer()
    except (TypeError, ValueError):
        is_int = False
    if not is_int or n < 1:
        n = 20
    if n > 100:
        n = 100

    sql = substitute_filters(SQL["top"], period)
    return conn.execute(sql, (int(n),)).fetchall()


def medicine_movement(conn, role, medicine_id, period="all"):
    require_permission(role, "reports:view")

    if (
        not isinstance(medicine_id, int)
        or isinstance(medicine_id, bool)
        or medicine_id < 1
    ):
        raise HandlerError("رقم الدواء غير صحيح")

    medicine = conn.execute(SQL["medicine_exists"], (medicine_id,)).fetchone()
    if medicine is None:
        raise HandlerError("الدواء غير موجود")

    sql = substitute_filters(SQL["movement"], period)
    # Reports/profit batch: the production query gained a
    # purchase_returned_value subquery, so it takes the
    # medicine id 11 times now.
    row = conn.execute(sql, (medicine_id,) * 11).fetchone()

    return {
        "medicine_id": medicine["id"],
        "name": medicine["name"],
        "barcode": medicine["barcode"],
        "purchased_qty": row["purchased_qty"],
        "purchase_cost": row["purchase_cost"],
        "sold_qty": row["sold_qty"],
        # Final-fixes: the movement revenue is NET — discounted
        # sold revenue minus the returns value — and the card
        # also exposes returns_value and net_qty separately.
        "revenue": row["revenue"] - row["returns_value"],
        "returns_value": row["returns_value"],
        "sales_returned_qty": row["sales_returned_qty"],
        "net_qty": row["sold_qty"] - row["sales_returned_qty"],
        "purchase_returned_qty": row["purchase_returned_qty"],
        "purchase_returned_value": row["purchase_returned_value"],
        "net_purchase_cost": round(
            row["purchase_cost"] - row["purchase_returned_value"], 2),
        "adjustments_net": row["adjustments_net"],
        "current_stock": row["current_stock"],
        "expired_stock": row["expired_stock"],
    }


# ---------------------------------------------------------------------------
# 4. Static checks: guards, preload, UI, guide
# ---------------------------------------------------------------------------

print("== Static: guards / preload / UI / guide ==")

check(
    "reports:topMedicines is guarded by reports:view",
    guard_of("reports:topMedicines") == ("permission", "reports:view"),
    f"(got {guard_of('reports:topMedicines')})",
)
check(
    "reports:medicineMovement is guarded by reports:view",
    guard_of("reports:medicineMovement") == ("permission", "reports:view"),
    f"(got {guard_of('reports:medicineMovement')})",
)
check(
    "reports:view is owner-only (not in SHIFT_PERMISSIONS)",
    "reports:view" in ALL_PERMISSIONS
    and "reports:view" not in SHIFT_PERMISSIONS,
)
check(
    "preload exposes getTopMedicines -> reports:topMedicines",
    "getTopMedicines" in PRELOAD_JS
    and "reports:topMedicines" in PRELOAD_JS,
)
check(
    "preload exposes getMedicineMovement -> reports:medicineMovement",
    "getMedicineMovement" in PRELOAD_JS
    and "reports:medicineMovement" in PRELOAD_JS,
)
check(
    "extracted 'today' filter template targets the given alias",
    "s.created_at >=" in build_filter("today", "s")
    and "salesPeriodFilter(period)" in INDEX_JS,
)
check(
    "extracted 'month' filter uses raw half-open bounds",
    "sr.created_at >=" in build_filter("month", "sr")
    and "sr.created_at <" in build_filter("month", "sr")
    and "strftime" not in build_filter("month", "sr"),
)
check(
    "'all' period produces no filter (same as getProfit)",
    build_filter("all", "s") == "" and build_filter("nonsense", "s") == "",
)

for token in (
    'id="topMedicinesPeriod"',
    'id="topMedicinesRows"',
    'id="movementMedicine"',
    'id="movementPeriod"',
    'id="movementRows"',
):
    check(f"reports UI contains {token}", token in INDEX_HTML)


def function_body(src, name):
    start = src.index(f"function {name}")
    nxt = src.index("\nasync function", start + 1)
    return src[start:nxt]


for fn in ("loadTopMedicines", "loadMedicineMovement", "fillMovementMedicines"):
    body = function_body(INDEX_HTML, fn)
    if fn == "fillMovementMedicines":
        # Performance batch: rendering split into its own
        # capped renderer; check both bodies together.
        body += function_body(
            INDEX_HTML, "renderMovementMedicineOptions")
    check(
        f"{fn} builds DOM without innerHTML",
        "innerHTML" not in body and "textContent" in body,
    )

check(
    "openReports also fills the movement medicine list",
    "fillMovementMedicines()" in INDEX_HTML,
)
check(
    "user guide documents both smart reports",
    "الأكثر مبيعًا" in USER_GUIDE and "كارت حركة صنف" in USER_GUIDE,
)

# ---------------------------------------------------------------------------
# 5. Scenario — hand-computed numbers
# ---------------------------------------------------------------------------
#
# Medicines: A=1 (barcode 111), B=2 (barcode 222), C=3 (no movement).
#
# Batches (current state):
#   A: batch 1 qty 60 (valid), batch 2 qty 5 (expired)
#   B: batch 3 qty 40 (valid)
#
# Purchases:
#   today:      A 100 @ 10  |  B 50 @ 20
#   400d ago:   A 30 @ 10
#
# Sales:
#   today:      A 15 @ 20 (=300, cost 15x10) + A 10 @ 20 (=200, cost 100)
#               B 30 @ 30 (=900, cost 30x20=600)
#   40d ago:    A 4 @ 20 (=80, cost 40)
#   400d ago:   B 7 @ 30 (=210, cost 140)
#
# Sale return (today): A 5 (line 100, cost 5x10=50)
# Purchase return (today): A 8 @ 10
# Inventory counts (today): A difference -3, B difference +2

print("== Scenario: top medicines ==")

NOW = datetime.utcnow()  # UTC, matching the app's CURRENT_TIMESTAMP writes
TODAY = NOW.strftime("%Y-%m-%d %H:%M:%S")
D40 = (NOW - timedelta(days=40)).strftime("%Y-%m-%d %H:%M:%S")
D400 = (NOW - timedelta(days=400)).strftime("%Y-%m-%d %H:%M:%S")
FUTURE_EXP = (NOW + timedelta(days=365)).strftime("%Y-%m-%d")
PAST_EXP = (NOW - timedelta(days=10)).strftime("%Y-%m-%d")
SAME_YEAR_40 = (NOW - timedelta(days=40)).year == NOW.year

conn = fresh_db()
conn.execute("INSERT INTO suppliers (id, name) VALUES (1, 'مورد')")
conn.executemany(
    "INSERT INTO medicines (id, name, barcode) VALUES (?, ?, ?)",
    [(1, "دواء ألف", "111"), (2, "دواء باء", "222"), (3, "دواء جيم", "333")],
)
conn.executemany(
    "INSERT INTO batches (id, medicine_id, batch_number, quantity,"
    " purchase_price, selling_price, expiry_date)"
    " VALUES (?, ?, ?, ?, ?, ?, ?)",
    [
        (1, 1, "A-1", 60, 10, 20, FUTURE_EXP),
        (2, 1, "A-2", 5, 10, 20, PAST_EXP),
        (3, 2, "B-1", 40, 20, 30, FUTURE_EXP),
    ],
)
conn.executemany(
    "INSERT INTO purchases (id, supplier_id, total, created_at)"
    " VALUES (?, 1, ?, ?)",
    [(1, 1000, TODAY), (2, 1000, TODAY), (3, 300, D400)],
)
conn.executemany(
    "INSERT INTO purchase_items (id, purchase_id, medicine_id, batch_id,"
    " quantity, purchase_price, selling_price, expiry_date)"
    " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [
        (1, 1, 1, 1, 100, 10, 20, FUTURE_EXP),
        (2, 2, 2, 3, 50, 20, 30, FUTURE_EXP),
        (3, 3, 1, 1, 30, 10, 20, FUTURE_EXP),
    ],
)
conn.executemany(
    "INSERT INTO sales (id, total, created_at) VALUES (?, ?, ?)",
    [(1, 300, TODAY), (2, 1100, TODAY), (3, 80, D40), (4, 210, D400)],
)
conn.executemany(
    "INSERT INTO sale_items (id, sale_id, medicine_id, medicine_name,"
    " quantity, unit_price, line_total, unit_cost, cost_recorded)"
    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)",
    [
        (1, 1, 1, "دواء ألف", 15, 20, 300, 10),
        (2, 2, 1, "دواء ألف", 10, 20, 200, 10),
        (3, 2, 2, "دواء باء", 30, 30, 900, 20),
        (4, 3, 1, "دواء ألف", 4, 20, 80, 10),
        (5, 4, 2, "دواء باء", 7, 30, 210, 20),
    ],
)
conn.executemany(
    "INSERT INTO sale_item_batches (id, sale_item_id, batch_id, quantity,"
    " unit_cost) VALUES (?, ?, ?, ?, ?)",
    [
        (1, 1, 1, 15, 10),
        (2, 2, 1, 10, 10),
        (3, 3, 3, 30, 20),
        (4, 4, 1, 4, 10),
        (5, 5, 3, 7, 20),
    ],
)
conn.execute(
    "INSERT INTO sale_returns (id, sale_id, total_refund, reason, created_at)"
    " VALUES (1, 1, 100, 'سبب', ?)",
    (TODAY,),
)
conn.execute(
    "INSERT INTO sale_return_items (id, sale_return_id, sale_item_id,"
    " quantity, unit_price, line_total) VALUES (1, 1, 1, 5, 20, 100)"
)
conn.execute(
    "INSERT INTO sale_return_item_batches (id, sale_return_item_id,"
    " batch_id, quantity, unit_cost) VALUES (1, 1, 1, 5, 10)"
)
conn.execute(
    "INSERT INTO purchase_returns (id, purchase_id, total_refund, reason,"
    " created_at) VALUES (1, 1, 80, 'سبب', ?)",
    (TODAY,),
)
conn.execute(
    "INSERT INTO purchase_return_items (id, purchase_return_id,"
    " purchase_item_id, batch_id, quantity, unit_cost, line_total)"
    " VALUES (1, 1, 1, 1, 8, 10, 80)"
)
conn.executemany(
    "INSERT INTO inventory_counts (id, medicine_id, batch_id,"
    " counted_quantity, system_quantity, difference, reason, created_at)"
    " VALUES (?, ?, ?, ?, ?, ?, 'جرد', ?)",
    [
        (1, 1, 1, 57, 60, -3, TODAY),
        (2, 2, 3, 42, 40, 2, TODAY),
    ],
)


def row_for(rows, medicine_id):
    for r in rows:
        if r["medicine_id"] == medicine_id:
            return r
    return None


rows = top_medicines(conn, "owner", "all")
check("topMedicines(all) returns exactly the 2 moved medicines",
      len(rows) == 2, f"(got {len(rows)})")
check("topMedicines(all) excludes the never-moved medicine C",
      row_for(rows, 3) is None)
check("topMedicines(all) orders by net_qty DESC (B 37 before A 24)",
      len(rows) == 2 and rows[0]["medicine_id"] == 2
      and rows[1]["medicine_id"] == 1)

b = row_for(rows, 2)
check("B(all): sold 37, returned 0, net 37",
      b["sold_qty"] == 37 and b["returned_qty"] == 0 and b["net_qty"] == 37,
      f"(got {dict(b)})")
check("B(all): revenue 1110, cost 740, profit 370",
      approx(b["revenue"], 1110) and approx(b["cost"], 740)
      and approx(b["profit"], 370),
      f"(got {dict(b)})")
check("B(all): name and barcode returned",
      b["name"] == "دواء باء" and b["barcode"] == "222")

a = row_for(rows, 1)
check("A(all): sold 29, returned 5, net 24",
      a["sold_qty"] == 29 and a["returned_qty"] == 5 and a["net_qty"] == 24,
      f"(got {dict(a)})")
check("A(all): revenue 480, cost 240, profit 240",
      approx(a["revenue"], 480) and approx(a["cost"], 240)
      and approx(a["profit"], 240),
      f"(got {dict(a)})")

rows = top_medicines(conn, "owner", "today")
a = row_for(rows, 1)
b = row_for(rows, 2)
check("topMedicines(today): A sold 25 / net 20, B sold 30 / net 30",
      a["sold_qty"] == 25 and a["net_qty"] == 20
      and b["sold_qty"] == 30 and b["net_qty"] == 30,
      f"(A {dict(a)}, B {dict(b)})")
check("topMedicines(today): A rev 400 cost 200 profit 200; B rev 900/600/300",
      approx(a["revenue"], 400) and approx(a["cost"], 200)
      and approx(a["profit"], 200) and approx(b["revenue"], 900)
      and approx(b["cost"], 600) and approx(b["profit"], 300))
check("topMedicines(today) orders B before A",
      rows[0]["medicine_id"] == 2)

for period in ("week", "month"):
    rows = top_medicines(conn, "owner", period)
    a = row_for(rows, 1)
    check(
        f"topMedicines({period}) excludes the 40-day and 400-day sales",
        a["sold_qty"] == 25,
        f"(got {a['sold_qty']})",
    )

rows = top_medicines(conn, "owner", "year")
a = row_for(rows, 1)
b = row_for(rows, 2)
expected_a_year = 29 if SAME_YEAR_40 else 25
check("topMedicines(year) excludes the 400-day sale for both medicines",
      a["sold_qty"] == expected_a_year and b["sold_qty"] == 30,
      f"(A {a['sold_qty']} expected {expected_a_year}, B {b['sold_qty']})")

rows = top_medicines(conn, "owner", "all", limit=1)
check("topMedicines(all, limit=1) returns only the top medicine",
      len(rows) == 1 and rows[0]["medicine_id"] == 2)

print("== Scenario: medicine movement ==")

mv = medicine_movement(conn, "owner", 1, "all")
check("A movement(all): purchased 130 / cost 1300",
      mv["purchased_qty"] == 130 and approx(mv["purchase_cost"], 1300),
      f"(got {mv})")
check("A movement(all): sold 29 / net revenue 480 (580 - 100 returns)",
      mv["sold_qty"] == 29 and approx(mv["revenue"], 480)
      and approx(mv["returns_value"], 100) and mv["net_qty"] == 24)
check("A movement(all): sales returns 5, purchase returns 8, adj -3",
      mv["sales_returned_qty"] == 5 and mv["purchase_returned_qty"] == 8
      and mv["adjustments_net"] == -3)
check("A movement(all): current stock 60, expired stock 5",
      mv["current_stock"] == 60 and mv["expired_stock"] == 5)
check("A movement(all): identity fields",
      mv["medicine_id"] == 1 and mv["name"] == "دواء ألف"
      and mv["barcode"] == "111")

mv = medicine_movement(conn, "owner", 1, "today")
check("A movement(today): purchased 100 / cost 1000 (400d purchase out)",
      mv["purchased_qty"] == 100 and approx(mv["purchase_cost"], 1000))
check("A movement(today): sold 25 / net revenue 400, returns 5/8, adj -3",
      mv["sold_qty"] == 25 and approx(mv["revenue"], 400)
      and mv["sales_returned_qty"] == 5
      and mv["purchase_returned_qty"] == 8
      and mv["adjustments_net"] == -3)
check("A movement(today): stock figures are period-free (60 / 5)",
      mv["current_stock"] == 60 and mv["expired_stock"] == 5)

mv = medicine_movement(conn, "owner", 1, "month")
check("A movement(month): purchased 100, sold 25 (old rows excluded)",
      mv["purchased_qty"] == 100 and mv["sold_qty"] == 25)

mv = medicine_movement(conn, "owner", 2, "all")
check("B movement(all): purchased 50/1000, sold 37, revenue 1110",
      mv["purchased_qty"] == 50 and approx(mv["purchase_cost"], 1000)
      and mv["sold_qty"] == 37 and approx(mv["revenue"], 1110))
check("B movement(all): returns 0/0, adj +2, stock 40, expired 0",
      mv["sales_returned_qty"] == 0 and mv["purchase_returned_qty"] == 0
      and mv["adjustments_net"] == 2 and mv["current_stock"] == 40
      and mv["expired_stock"] == 0)

mv = medicine_movement(conn, "owner", 2, "today")
check("B movement(today): sold 30 / revenue 900 (400d sale excluded)",
      mv["sold_qty"] == 30 and approx(mv["revenue"], 900))

mv = medicine_movement(conn, "owner", 3, "all")
check("C movement(all): every figure is zero",
      mv["purchased_qty"] == 0 and mv["sold_qty"] == 0
      and mv["current_stock"] == 0 and mv["expired_stock"] == 0
      and approx(mv["revenue"], 0))

print("== Scenario: validation and guards ==")

try:
    medicine_movement(conn, "owner", 999, "all")
    check("movement for a missing medicine is rejected", False)
except HandlerError as e:
    check("movement for a missing medicine is rejected",
          str(e) == "الدواء غير موجود", f"(got: {e})")

try:
    medicine_movement(conn, "owner", 0, "all")
    check("movement with medicineId 0 is rejected", False)
except HandlerError:
    check("movement with medicineId 0 is rejected", True)

for role in ("morning", "evening", None):
    try:
        top_medicines(conn, role, "all")
        check(f"topMedicines denied for role {role}", False)
    except PermissionError:
        check(f"topMedicines denied for role {role}", True)
    try:
        medicine_movement(conn, role, 1, "all")
        check(f"medicineMovement denied for role {role}", False)
    except PermissionError:
        check(f"medicineMovement denied for role {role}", True)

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
