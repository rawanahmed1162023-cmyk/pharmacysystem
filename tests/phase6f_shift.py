#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 6F — Shift closing summary (تقفيل الوردية) battery
=========================================================

Standalone test (Python stdlib only) covering phase 6F:

  * index.js records the session start on the session object:
    auth:login sets currentUser.startedAt to an ISO timestamp
    (auth:setupOwner stamps the same field on its owner object),
    and publicUser exposes it as `started_at` so the renderer
    can default the closing period to the session start.
  * recordCashbox now stamps created_by on EVERY cashbox row
    (via stampCreatedBy), not just manual treasury entries, so
    automatic drawer movements (sale / sale_return / expense /
    purchase / purchase_return / customer_payment / reversals)
    are attributable to their actor — the aggregation source of
    the shift summary. treasury:addManual keeps its own stamp.
  * New handler reports:shiftSummary {userId?, from?, to?},
    guarded by login only. A non-owner is ALWAYS summarised for
    himself (any userId he sends is ignored); the owner may pick
    any user. Default period: from the target's session start
    when the target is the session user, otherwise from local
    midnight today, always until now. Explicit from/to values
    are validated as dates and from must not exceed to.
  * The summary returns the target's sales count/total
    (sales.created_by), sale-return count (sale_returns
    .created_by) with the CASH refund total taken from the
    (out, sale_return) cashbox group itself, customer payment
    count/total (customer_payments.created_by), his cashbox
    movements grouped by (source, direction), total in/out, the
    expected drawer net = his in - his out exactly, and his
    audit_log row count for the period.

What is EXTRACTED VERBATIM from the production sources:
  * The schema: every db.exec(...) DDL block of database.js plus
    its conditional ALTER migrations and the created_by table
    list (same builder as phases 6B-6E).
  * SHIFT_PERMISSIONS / ALL_PERMISSIONS parsed out of index.js,
    the new handler's guard, and its five SQL statements (target
    user lookup, sales aggregate, returns count, customer
    payments aggregate, grouped cashbox movements, audit count),
    plus the shared cashbox INSERT used by recordCashbox.

What is SIMULATED (documented re-implementation, order-faithful):
  * The handler's JavaScript control flow (target forcing for
    non-owners, userId/from/to validation, default-period
    resolution, cashbox group folding and 2dp rounding) mirrored
    in Python over the extracted SQL. The wall clock is an
    injectable simulation parameter (the handler reads
    `new Date()`; the mirror reads a fixed `now` set by the
    scenario) so the default-period checks are deterministic.
    JS Math.round (half-up) is mirrored explicitly.
    stampCreatedBy is simulated as an UPDATE of created_by with
    the session user id right after each insert, exactly like
    production. Electron IPC and the real DOM are not executed;
    the UI is covered by static checks — the live run on
    Windows remains part of the final acceptance phase.

Run:  python3 tests/phase6f_shift.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import math
import re
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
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
# 1. Schema building from database.js (same approach as phase 6B-6E)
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
# 2. Extraction: permissions, handler guards, handler SQL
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


SHIFT_BLOCK = BLOCKS["reports:shiftSummary"]

SQL = {
    "target_user": _find_sql(
        SHIFT_BLOCK, "SELECT id, username, display_name, role", "FROM users"
    ),
    "sales": _find_sql(SHIFT_BLOCK, "sales_count"),
    "returns_count": _find_sql(SHIFT_BLOCK, "returns_count"),
    "payments": _find_sql(SHIFT_BLOCK, "payments_count"),
    "cashbox_grouped": _find_sql(SHIFT_BLOCK, "movement_count"),
    "audit_count": _find_sql(SHIFT_BLOCK, "audit_count"),
    "cashbox_insert": _find_sql(INDEX_JS, "INSERT INTO cashbox_transactions"),
}


def permissions_for(role):
    if role == "owner":
        return list(ALL_PERMISSIONS)
    if role in ("morning", "evening"):
        return list(SHIFT_PERMISSIONS)
    return []


# ---------------------------------------------------------------------------
# 3. Simulated session + handlers (mirror index.js order & rules)
# ---------------------------------------------------------------------------

class HandlerError(Exception):
    pass


def parse_js_date(value):
    """Mirror `new Date(value)` for ISO strings / epoch numbers.

    Returns an aware datetime, or None for an Invalid Date."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value / 1000, tz=timezone.utc)
    if not isinstance(value, str):
        return None
    text = value.strip()
    try:
        if text.endswith("Z"):
            parsed = datetime.fromisoformat(text[:-1] + "+00:00")
        else:
            parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        # JS parses an offset-less ISO string as local time.
        parsed = parsed.astimezone()
    return parsed


def to_iso(dt):
    """Mirror Date.toISOString(): UTC with milliseconds and Z."""
    utc = dt.astimezone(timezone.utc)
    return utc.strftime("%Y-%m-%dT%H:%M:%S.") + f"{utc.microsecond // 1000:03d}Z"


class Sim:
    """A session over one connection, mirroring the module state
    of index.js (currentUser) with an injectable clock."""

    def __init__(self, conn):
        self.conn = conn
        self.current_user = None
        self.now = datetime.now(timezone.utc)

    def login(self, user_row, started_at=None):
        self.current_user = {
            "id": user_row["id"],
            "username": user_row["username"],
            "display_name": user_row["display_name"],
            "role": user_row["role"],
            "startedAt": started_at,
        }

    def logout(self):
        self.current_user = None

    def require_login(self):
        if not self.current_user:
            raise HandlerError("يجب تسجيل الدخول أولًا")
        return self.current_user

    def stamp_created_by(self, table, row_id):
        if not self.current_user or not row_id:
            return
        self.conn.execute(
            f"UPDATE {table} SET created_by = ? WHERE id = ?",
            (self.current_user["id"], row_id),
        )

    def record_cashbox(self, direction, source, reference_id,
                       amount, notes=None):
        cur = self.conn.execute(
            SQL["cashbox_insert"],
            (direction, source, reference_id, amount, notes),
        )
        # Phase 6F: recordCashbox stamps the actor on every row.
        self.stamp_created_by("cashbox_transactions", cur.lastrowid)
        return cur.lastrowid

    def shift_summary(self, payload=None):
        actor = self.require_login()
        options = payload or {}

        target_id = actor["id"]
        if actor["role"] == "owner" and \
                options.get("userId") not in (None, ""):
            raw = options["userId"]
            try:
                target_id = int(raw)
                if float(raw) != target_id:
                    raise ValueError
            except (TypeError, ValueError):
                raise HandlerError("رقم المستخدم غير صحيح")
            if target_id < 1:
                raise HandlerError("رقم المستخدم غير صحيح")

        target = self.conn.execute(
            SQL["target_user"], (target_id,)
        ).fetchone()
        if target is None:
            raise HandlerError("المستخدم المطلوب غير موجود")

        now = self.now
        if options.get("from"):
            from_date = parse_js_date(options["from"])
            if from_date is None:
                raise HandlerError("تاريخ بداية الفترة غير صحيح")
        elif target_id == actor["id"] and actor.get("startedAt"):
            from_date = parse_js_date(actor["startedAt"])
        else:
            local_now = now.astimezone()
            from_date = local_now.replace(
                hour=0, minute=0, second=0, microsecond=0
            )

        if options.get("to"):
            to_date = parse_js_date(options["to"])
            if to_date is None:
                raise HandlerError("تاريخ نهاية الفترة غير صحيح")
        else:
            to_date = now

        if from_date > to_date:
            raise HandlerError("بداية الفترة بعد نهايتها")

        from_iso = to_iso(from_date)
        to_iso_str = to_iso(to_date)
        # Performance batch: production passes raw bounds in
        # stored created_at format (utcBoundText, ms floored
        # like datetime() did), not ISO strings.
        def bound(dt):
            return dt.astimezone(timezone.utc).strftime(
                "%Y-%m-%d %H:%M:%S")
        args = (target_id, bound(from_date), bound(to_date))

        sales = self.conn.execute(SQL["sales"], args).fetchone()
        returns = self.conn.execute(
            SQL["returns_count"], args
        ).fetchone()
        payments = self.conn.execute(SQL["payments"], args).fetchone()
        cashbox_rows = self.conn.execute(
            SQL["cashbox_grouped"], args
        ).fetchall()
        audit = self.conn.execute(SQL["audit_count"], args).fetchone()

        total_in = 0.0
        total_out = 0.0
        returns_cash = 0.0
        cashbox = []
        for row in cashbox_rows:
            cashbox.append({
                "source": row["source"],
                "direction": row["direction"],
                "movement_count": row["movement_count"],
                "total": row["total"],
            })
            if row["direction"] == "in":
                total_in += row["total"]
            else:
                total_out += row["total"]
            if row["source"] == "sale_return" and \
                    row["direction"] == "out":
                returns_cash = row["total"]

        return {
            "user_id": target["id"],
            "username": target["username"],
            "display_name": target["display_name"],
            "role": target["role"],
            "from": from_iso,
            "to": to_iso_str,
            "sales_count": sales["sales_count"],
            "sales_total": sales["sales_total"],
            "returns_count": returns["returns_count"],
            "returns_cash_total": js_round2(returns_cash),
            "customer_payments_count": payments["payments_count"],
            "customer_payments_total": payments["payments_total"],
            "cashbox": cashbox,
            "total_in": js_round2(total_in),
            "total_out": js_round2(total_out),
            "expected_drawer_net": js_round2(total_in - total_out),
            "audit_count": audit["audit_count"],
        }


def expect_reject(name, fn, needle=""):
    try:
        fn()
    except Exception as e:
        check(name, needle in str(e), f"(message: {e})")
        return
    check(name, False, "(no error raised)")


# ---------------------------------------------------------------------------
# 4. Static checks: guard, session stamp, recordCashbox, UI, guide
# ---------------------------------------------------------------------------

print("== S) Static checks ==")
check(
    "guard of reports:shiftSummary is login-only",
    guard_of("reports:shiftSummary") == ("login", None),
    f"(got {guard_of('reports:shiftSummary')})",
)

_record_fn = re.search(
    r"function recordCashbox\(.*?\n\}", INDEX_JS, re.S
)
check(
    "recordCashbox stamps created_by on cashbox rows",
    _record_fn is not None
    and "stampCreatedBy(" in _record_fn.group(0)
    and "'cashbox_transactions'" in _record_fn.group(0),
)
check(
    "auth:login stamps startedAt as ISO on the session object",
    "startedAt: new Date().toISOString()"
    in BLOCKS["auth:login"],
)
check(
    "auth:setupOwner stamps startedAt the same way",
    "startedAt: new Date().toISOString()"
    in BLOCKS["auth:setupOwner"],
)
check(
    "publicUser exposes started_at",
    "started_at: user.startedAt || null" in INDEX_JS,
)
check(
    "preload exposes getShiftSummary -> reports:shiftSummary",
    "getShiftSummary" in PRELOAD_JS
    and "reports:shiftSummary" in PRELOAD_JS,
)
check(
    "UI has the shift panel with user picker and datetime range",
    'id="shiftPanel"' in INDEX_HTML
    and 'id="shiftUser"' in INDEX_HTML
    and 'id="shiftFrom" type="datetime-local"' in INDEX_HTML
    and 'id="shiftTo" type="datetime-local"' in INDEX_HTML
    and "loadShiftSummary()" in INDEX_HTML,
)
check(
    "owner report panels are hidden from shifts in the section",
    "['profitPanel', 'reports:view']" in INDEX_HTML
    and "['topMedicinesPanel', 'reports:view']" in INDEX_HTML
    and "['movementPanel', 'reports:view']" in INDEX_HTML,
)
check(
    "shift print section reuses the print machinery (A4 + هandover)",
    'id="shiftPrint"' in INDEX_HTML
    and "'shiftPrint'" in INDEX_HTML
    and "#shiftPrint" in INDEX_HTML
    and "printShiftSummary()" in INDEX_HTML
    and "سلّم" in INDEX_HTML and "استلم" in INDEX_HTML,
)
check(
    "home has an all-users shift-closing card",
    "openShiftClosing()" in INDEX_HTML
    and "تقفيل الوردية" in INDEX_HTML,
)
check(
    "user guide documents shift closing",
    "تقفيل الوردية" in USER_GUIDE,
)

# ---------------------------------------------------------------------------
# 5. Scenario: two active users, one idle, fixed window
# ---------------------------------------------------------------------------

print("== Scenario: shift summaries ==")

WIN_FROM = "2026-03-10T08:00:00.000Z"
WIN_TO = "2026-03-10T20:00:00.000Z"

conn = fresh_db()
sim = Sim(conn)
sim.now = parse_js_date(WIN_TO)


def add_user(username, display_name, role):
    cur = conn.execute(
        "INSERT INTO users (username, display_name, password_hash, role)"
        " VALUES (?, ?, 'x', ?)",
        (username, display_name, role),
    )
    return cur.lastrowid


owner_id = add_user("owner1", "مالك الصيدلية", "owner")
morning_id = add_user("morning1", "صيدلي الصباح", "morning")
evening_id = add_user("evening1", "صيدلي المساء", "evening")

owner_row = conn.execute(
    "SELECT * FROM users WHERE id = ?", (owner_id,)
).fetchone()
morning_row = conn.execute(
    "SELECT * FROM users WHERE id = ?", (morning_id,)
).fetchone()
evening_row = conn.execute(
    "SELECT * FROM users WHERE id = ?", (evening_id,)
).fetchone()

customer_id = conn.execute(
    "INSERT INTO customers (name) VALUES ('عميل آجل')"
).lastrowid


def insert_sale(total, created_by, ts):
    return conn.execute(
        "INSERT INTO sales (total, created_at, created_by)"
        " VALUES (?, ?, ?)",
        (total, ts, created_by),
    ).lastrowid


def cashbox_as(user_row, direction, source, ref, amount, ts):
    """A cashbox movement written by the given user at a fixture
    time (created_at normalised afterwards, test-only)."""
    sim.login(user_row, started_at=WIN_FROM)
    row_id = sim.record_cashbox(direction, source, ref, amount)
    conn.execute(
        "UPDATE cashbox_transactions SET created_at = ? WHERE id = ?",
        (ts, row_id),
    )
    return row_id


def insert_audit(user_id, username, ts):
    conn.execute(
        "INSERT INTO audit_log (user_id, username, action, created_at)"
        " VALUES (?, ?, 'sale_create', ?)",
        (user_id, username, ts),
    )


# --- morning shift activity inside the window -------------------
s1 = insert_sale(500, morning_id, "2026-03-10 09:00:00")
cashbox_as(morning_row, "in", "sale", s1, 500, "2026-03-10 09:00:00")
s2 = insert_sale(300, morning_id, "2026-03-10 10:00:00")
cashbox_as(morning_row, "in", "sale", s2, 300, "2026-03-10 10:00:00")
# Third sale is split: 150 cash in the drawer + 50 by card.
s3 = insert_sale(200, morning_id, "2026-03-10 11:00:00")
cashbox_as(morning_row, "in", "sale", s3, 150, "2026-03-10 11:00:00")

conn.execute(
    "INSERT INTO sale_returns (sale_id, total_refund, created_at,"
    " created_by) VALUES (?, 80, '2026-03-10 12:00:00', ?)",
    (s1, morning_id),
)
cashbox_as(morning_row, "out", "sale_return", 1, 80,
           "2026-03-10 12:00:00")

for amount, ts in ((120, "2026-03-10 13:00:00"),
                   (80, "2026-03-10 14:00:00")):
    pay_id = conn.execute(
        "INSERT INTO customer_payments (customer_id, amount,"
        " created_at, created_by) VALUES (?, ?, ?, ?)",
        (customer_id, amount, ts, morning_id),
    ).lastrowid
    cashbox_as(morning_row, "in", "customer_payment", pay_id,
               amount, ts)

cashbox_as(morning_row, "out", "purchase", 1, 400,
           "2026-03-10 15:00:00")

for ts in ("2026-03-10 09:00:00", "2026-03-10 12:30:00",
           "2026-03-10 13:30:00", "2026-03-10 16:00:00"):
    insert_audit(morning_id, "morning1", ts)

# --- morning activity OUTSIDE the window ------------------------
s5 = insert_sale(999, morning_id, "2026-03-09 22:00:00")
cashbox_as(morning_row, "in", "sale", s5, 999, "2026-03-09 22:00:00")
s6 = insert_sale(888, morning_id, "2026-03-11 09:00:00")
cashbox_as(morning_row, "in", "sale", s6, 888, "2026-03-11 09:00:00")
insert_audit(morning_id, "morning1", "2026-03-09 22:05:00")

# A legacy (pre-6F style) unattributed cashbox row in the window:
# it belongs to nobody and must not leak into any summary.
conn.execute(
    "INSERT INTO cashbox_transactions (direction, source,"
    " reference_id, amount, created_at, created_by)"
    " VALUES ('in', 'sale', ?, 555, '2026-03-10 10:30:00', NULL)",
    (s2,),
)

# --- owner activity inside the window ---------------------------
s4 = insert_sale(700, owner_id, "2026-03-10 09:30:00")
cashbox_as(owner_row, "in", "sale", s4, 700, "2026-03-10 09:30:00")
cashbox_as(owner_row, "out", "expense", 1, 90, "2026-03-10 10:30:00")
cashbox_as(owner_row, "in", "manual", None, 1000,
           "2026-03-10 08:05:00")
insert_audit(owner_id, "owner1", "2026-03-10 09:30:00")
insert_audit(owner_id, "owner1", "2026-03-10 10:30:00")

# Stamping proof: automatic cashbox rows carry their actor now.
stamped = conn.execute(
    "SELECT created_by FROM cashbox_transactions"
    " WHERE source = 'sale' AND reference_id = ?",
    (s1,),
).fetchone()
check(
    "automatic sale cashbox row is stamped with its actor",
    stamped is not None and stamped["created_by"] == morning_id,
    f"(got {stamped['created_by'] if stamped else None})",
)

# --- no session ---------------------------------------------------
sim.logout()
expect_reject(
    "shift summary without a session is rejected",
    lambda: sim.shift_summary({}),
    "تسجيل الدخول",
)

# --- morning user, explicit window --------------------------------
sim.login(morning_row, started_at=WIN_FROM)
mine = sim.shift_summary({"from": WIN_FROM, "to": WIN_TO})
check("morning summary targets himself",
      mine["user_id"] == morning_id and mine["username"] == "morning1")
check("morning sales count/total",
      mine["sales_count"] == 3 and approx(mine["sales_total"], 1000),
      f"(got {mine['sales_count']}/{mine['sales_total']})")
check("morning returns count and cash refund",
      mine["returns_count"] == 1
      and approx(mine["returns_cash_total"], 80),
      f"(got {mine['returns_count']}/{mine['returns_cash_total']})")
check("morning customer payments count/total",
      mine["customer_payments_count"] == 2
      and approx(mine["customer_payments_total"], 200))
groups = {
    (r["direction"], r["source"]): (r["movement_count"], r["total"])
    for r in mine["cashbox"]
}
check(
    "morning cashbox groups match hand-computed figures",
    groups == {
        ("in", "sale"): (3, 950),
        ("in", "customer_payment"): (2, 200),
        ("out", "sale_return"): (1, 80),
        ("out", "purchase"): (1, 400),
    },
    f"(got {groups})",
)
check("morning totals in/out",
      approx(mine["total_in"], 1150) and approx(mine["total_out"], 480),
      f"(got {mine['total_in']}/{mine['total_out']})")

independent_net = conn.execute(
    "SELECT COALESCE(SUM(CASE WHEN direction = 'in'"
    " THEN amount ELSE -amount END), 0) AS net"
    " FROM cashbox_transactions WHERE created_by = ?"
    " AND datetime(created_at) >= datetime(?)"
    " AND datetime(created_at) <= datetime(?)",
    (morning_id, WIN_FROM, WIN_TO),
).fetchone()["net"]
check("expected drawer net == independent in-out of his rows exactly",
      approx(mine["expected_drawer_net"], independent_net)
      and approx(mine["expected_drawer_net"], 670),
      f"(got {mine['expected_drawer_net']} vs {independent_net})")
check("morning audit count in window", mine["audit_count"] == 4,
      f"(got {mine['audit_count']})")

# --- a shift user cannot see anyone else --------------------------
forced = sim.shift_summary(
    {"userId": owner_id, "from": WIN_FROM, "to": WIN_TO}
)
check("shift user sending owner's userId is forced to himself",
      forced["user_id"] == morning_id
      and forced["sales_count"] == mine["sales_count"]
      and approx(forced["expected_drawer_net"], 670))

# --- idle user: all zeros ------------------------------------------
sim.login(evening_row, started_at=WIN_FROM)
idle = sim.shift_summary({"from": WIN_FROM, "to": WIN_TO})
check("idle user summary is all zeros with no cashbox groups",
      idle["sales_count"] == 0 and idle["returns_count"] == 0
      and idle["customer_payments_count"] == 0
      and idle["cashbox"] == []
      and approx(idle["expected_drawer_net"], 0))

# --- default period: session start -> now -------------------------
sim.login(morning_row, started_at=WIN_FROM)
defaulted = sim.shift_summary({})
check("default period == explicit session-start window",
      defaulted["from"] == WIN_FROM and defaulted["to"] == WIN_TO
      and defaulted["sales_count"] == mine["sales_count"]
      and approx(defaulted["expected_drawer_net"], 670),
      f"(got from={defaulted['from']} to={defaulted['to']})")

# --- owner views ----------------------------------------------------
sim.login(owner_row, started_at=WIN_FROM)
owners = sim.shift_summary({"from": WIN_FROM, "to": WIN_TO})
check("owner self summary figures",
      owners["user_id"] == owner_id
      and owners["sales_count"] == 1
      and approx(owners["sales_total"], 700)
      and approx(owners["total_in"], 1700)
      and approx(owners["total_out"], 90)
      and approx(owners["expected_drawer_net"], 1610)
      and owners["audit_count"] == 2,
      f"(got in={owners['total_in']} out={owners['total_out']}"
      f" net={owners['expected_drawer_net']})")

picked = sim.shift_summary(
    {"userId": morning_id, "from": WIN_FROM, "to": WIN_TO}
)
check("owner may summarise another user",
      picked["user_id"] == morning_id
      and picked["sales_count"] == 3
      and approx(picked["expected_drawer_net"], 670))

# Owner viewing another user without `from`: the default is the
# start of today (local), NOT the owner's session start.
midnight_local = sim.now.astimezone().replace(
    hour=0, minute=0, second=0, microsecond=0
)
other_default = sim.shift_summary({"userId": morning_id})
explicit_midnight = sim.shift_summary(
    {"userId": morning_id, "from": to_iso(midnight_local),
     "to": WIN_TO}
)
check("owner viewing another user defaults from local midnight",
      other_default["from"] == to_iso(midnight_local)
      and other_default["from"] != WIN_FROM
      and other_default["sales_count"]
      == explicit_midnight["sales_count"]
      and approx(other_default["expected_drawer_net"],
                 explicit_midnight["expected_drawer_net"]),
      f"(got from={other_default['from']})")

# --- wide range catches everything ----------------------------------
wide = sim.shift_summary({
    "userId": morning_id,
    "from": "2026-03-01T00:00:00.000Z",
    "to": "2026-03-31T23:59:59.000Z",
})
check("wide range includes out-of-window activity",
      wide["sales_count"] == 5
      and approx(wide["sales_total"], 2887)
      and approx(wide["total_in"], 3037)
      and approx(wide["total_out"], 480)
      and approx(wide["expected_drawer_net"], 2557)
      and wide["audit_count"] == 5,
      f"(got count={wide['sales_count']} total={wide['sales_total']}"
      f" net={wide['expected_drawer_net']})")

# --- narrow range excludes everything outside it --------------------
narrow = sim.shift_summary({
    "userId": morning_id,
    "from": "2026-03-10T09:30:00.000Z",
    "to": "2026-03-10T10:30:00.000Z",
})
check("narrow range keeps only the 10:00 sale and its cash",
      narrow["sales_count"] == 1
      and approx(narrow["sales_total"], 300)
      and narrow["returns_count"] == 0
      and narrow["customer_payments_count"] == 0
      and approx(narrow["expected_drawer_net"], 300)
      and narrow["audit_count"] == 0,
      f"(got count={narrow['sales_count']}"
      f" net={narrow['expected_drawer_net']})")

# --- validation -------------------------------------------------------
expect_reject(
    "owner asking for a missing user is rejected",
    lambda: sim.shift_summary({"userId": 999}),
    "غير موجود",
)
expect_reject(
    "owner asking with a non-numeric userId is rejected",
    lambda: sim.shift_summary({"userId": "abc"}),
    "غير صحيح",
)
expect_reject(
    "invalid from date is rejected",
    lambda: sim.shift_summary({"from": "not-a-date"}),
    "بداية الفترة",
)
expect_reject(
    "invalid to date is rejected",
    lambda: sim.shift_summary({"to": "not-a-date"}),
    "نهاية الفترة",
)
expect_reject(
    "from after to is rejected",
    lambda: sim.shift_summary({"from": WIN_TO, "to": WIN_FROM}),
    "بعد نهايتها",
)

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

print()
print(f"TOTAL: {PASSED + FAILED} checks — {PASSED} passed, "
      f"{FAILED} failed")
if FAILURES:
    print("FAILURES:")
    for name in FAILURES:
        print(f"  - {name}")
    sys.exit(1)
print("ALL CHECKS PASSED")
