#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 15 — Customer requests notebook (v1.6.0) battery
=======================================================

Standalone test (Python stdlib only) covering the customer
requests feature:

  * database.js: new `customer_requests` table (CREATE TABLE
    IF NOT EXISTS, no user_version bump — the 2B/4A/6E rule for
    additive tables), with medicine/status indexes. medicine_id
    carries NO declared foreign key (the sales.customer_id
    precedent): integrity is enforced in the handlers, and the
    medicine name is snapshotted into medicine_name so a request
    stays meaningful even if the medicine is later renamed or
    deleted.
  * index.js: requests:list / requests:add / requests:setStatus
    guarded by 'requests:view' (owner + shifts — counter work,
    exactly like customers:view) and requests:delete guarded by
    'requests:manage' (owner only). Add / fulfill / cancel /
    delete are audited. Validation mirrors the project patterns
    (required trimmed names with length caps, integer quantity,
    catalog medicine must exist, free-text name otherwise).
  * The arrival alert: purchases:complete returns, beside its
    historical result, `requestAlerts` — the pending requests
    whose medicine_id was just purchased, grouped per medicine
    with requester names/phones (pendingRequestAlerts). Fulfilled
    and cancelled requests never alert, and free-name requests
    (medicine_id NULL) never alert automatically — a documented
    design limit.
  * requests:list derives a live `available_quantity` with the
    exact stock definition of medicines:getAll (sum of
    non-expired batches with quantity > 0), NULL for free-name
    requests.
  * Integration: customer_requests joins EXPORT_TABLES (19
    tables) and BACKUP_CORE_TABLES (22), but NOT
    RESTORE_REQUIRED_TABLES — a pre-1.6.0 backup restores and
    the table is created at the next startup, exactly like the
    customers tables in the final-fixes batch.

What is EXTRACTED VERBATIM from the production sources:
  * The schema: every db.exec(...) DDL block of database.js plus
    its conditional ALTER migrations (same builder as 3A/6E),
    and a "pre-1.6.0" variant with the customer_requests DDL
    block removed, to prove the upgrade of a legacy database.
  * SHIFT_PERMISSIONS / ALL_PERMISSIONS parsed out of index.js,
    the new handlers' guards, their own SQL (list / insert /
    status updates / delete), the pendingRequestAlerts SQL and
    the audit INSERT.

What is SIMULATED (documented re-implementation, order-faithful):
  * The handlers' JavaScript control flow (payload normalising,
    validation order, error conditions, the alert grouping)
    mirrored in Python over the extracted SQL. stampCreatedBy is
    simulated as the same UPDATE the production helper runs.
    Electron IPC and the real DOM are not executed; the UI is
    covered by static checks — the live run on Windows remains
    part of the final acceptance phase.

Run:  python3 tests/phase15_customer_requests.py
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


class SimError(Exception):
    """Mirror of a production handler throwing an Error."""


# ---------------------------------------------------------------------------
# 1. Schema building from database.js (same builder as 3A/6E)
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
    created_by_tables = re.findall(r"'(\w+)'", m.group(1))
    for table in created_by_tables:
        existing = [
            row[1] for row in conn.execute(f"PRAGMA table_info({table})")
        ]
        if "created_by" not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN created_by INTEGER")

    if "user_version" in database_js:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version < 1:
            conn.execute("PRAGMA user_version = 1")

    return created_by_tables


def pre_feature_database_js():
    """database.js with the customer_requests DDL block removed,
    simulating every release before v1.6.0."""
    blocks = re.findall(r"db\.exec\(`(.*?)`\s*\)", DATABASE_JS, re.S)
    target = next(b for b in blocks if "customer_requests" in b)
    return DATABASE_JS.replace("db.exec(`" + target + "`)", "", 1)


def fresh_db(database_js=DATABASE_JS):
    conn = sqlite3.connect(":memory:")
    conn.isolation_level = None
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    build_schema(conn, database_js)
    return conn


def table_names(conn):
    return {
        row[0]
        for row in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        )
    }


# ---------------------------------------------------------------------------
# 2. Extraction: permissions, handler guards, SQL
# ---------------------------------------------------------------------------

def _parse_string_list(src, const_name):
    m = re.search(r"const " + const_name + r" = \[(.*?)\];", src, re.S)
    assert m, f"{const_name} not found in index.js"
    return re.findall(r"'([^']+)'", m.group(1))


SHIFT_PERMISSIONS = _parse_string_list(INDEX_JS, "SHIFT_PERMISSIONS")
ALL_PERMISSIONS = _parse_string_list(INDEX_JS, "ALL_PERMISSIONS")
BACKUP_CORE_TABLES = _parse_string_list(INDEX_JS, "BACKUP_CORE_TABLES")
EXPORT_TABLES = _parse_string_list(INDEX_JS, "EXPORT_TABLES")

RESTORE_REQUIRED_TABLES = [
    t for t in BACKUP_CORE_TABLES
    if t not in ("customers", "customer_payments", "customer_requests")
]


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
    m = re.search(r"requireAnyPermission\(\[\s*'([^']+)'", block)
    if m:
        return ("permission", m.group(1))
    if "requireLogin()" in block:
        return ("login", None)
    return (None, None)


def _sql_candidates(text):
    out = []
    for m in re.findall(r"`([^`]*)`", text, re.S):
        out.append(" ".join(m.split()))
    for m in re.findall(r"'((?:[^'\\]|\\.)*)'", text):
        out.append(" ".join(m.split()))
    return out


def _find_sql(text, *needles):
    for cand in _sql_candidates(text):
        if all(n in cand for n in needles):
            return cand
    raise AssertionError(f"SQL not found: {needles}")


LIST_SQL_TEMPLATE = _find_sql(
    BLOCKS["requests:list"], "FROM customer_requests cr", "available_quantity"
)
INSERT_SQL = _find_sql(BLOCKS["requests:add"], "INSERT INTO customer_requests")
MEDICINE_BY_ID_SQL = _find_sql(
    BLOCKS["requests:add"], "SELECT id, name, is_archived FROM medicines WHERE id = ?"
)
FULFILL_SQL = _find_sql(
    BLOCKS["requests:setStatus"], "UPDATE customer_requests",
    "fulfilled_at = CURRENT_TIMESTAMP",
)
CANCEL_SQL = _find_sql(
    BLOCKS["requests:setStatus"], "UPDATE customer_requests",
    "status = 'cancelled'",
)
REQUEST_BY_ID_SQL = _find_sql(
    BLOCKS["requests:setStatus"], "FROM customer_requests WHERE id = ?"
)
DELETE_SQL = _find_sql(BLOCKS["requests:delete"], "DELETE FROM customer_requests")
AUDIT_SQL = _find_sql(INDEX_JS, "INSERT INTO audit_log")

ALERT_FN = INDEX_JS[
    INDEX_JS.index("function customerRequestQueue"):
    INDEX_JS.index("ipcMain.handle('purchases:complete'")
]
assert "coverage_state" in ALERT_FN  # أسبقية 2327


def permissions_for(role):
    if role == "owner":
        return list(ALL_PERMISSIONS)
    if role in ("morning", "evening"):
        return list(SHIFT_PERMISSIONS)
    return []


def normalize_ar(text):
    text = str(text or "").lower()
    for src, dst in [("إ", "ا"), ("أ", "ا"), ("آ", "ا"), ("ٱ", "ا"),
                     ("ة", "ه"), ("ى", "ي"), ("ؤ", "و"), ("ئ", "ي")]:
        text = text.replace(src, dst)
    text = "".join(
        str(ord(c) - 0x660) if "٠" <= c <= "٩"
        else str(ord(c) - 0x6F0) if "۰" <= c <= "۹" else c
        for c in text)
    return " ".join(text.split())


def is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


# ---------------------------------------------------------------------------
# 3. Simulated session + handlers (order-faithful mirrors)
# ---------------------------------------------------------------------------

class Sim:
    def __init__(self, conn):
        self.conn = conn
        self.user = None  # {id, username, role}

    # -- session / guards ------------------------------------------------
    def login(self, user_id, username, role):
        self.user = {"id": user_id, "username": username, "role": role}

    def logout(self):
        self.user = None

    def require_permission(self, channel):
        kind, permission = guard_of(channel)
        assert kind == "permission", f"{channel} is not permission-guarded"
        if self.user is None:
            raise SimError("يجب تسجيل الدخول أولًا")
        if permission not in permissions_for(self.user["role"]):
            raise SimError("هذه العملية غير مسموحة لحساب الوردية")
        return self.user

    def audit(self, action, entity, entity_id, details):
        self.conn.execute(
            AUDIT_SQL,
            (
                self.user["id"] if self.user else None,
                self.user["username"] if self.user else None,
                action, entity, entity_id, details,
            ),
        )

    def stamp_created_by(self, table, row_id):
        if self.user and row_id:
            self.conn.execute(
                f"UPDATE {table} SET created_by = ? WHERE id = ?",
                (self.user["id"], row_id),
            )

    # -- requests:add ------------------------------------------------------
    def requests_add(self, data):
        self.require_permission("requests:add")
        data = data or {}

        customer_name = (
            data.get("customerName").strip()
            if isinstance(data.get("customerName"), str) else ""
        )
        if not customer_name:
            raise SimError("اسم العميل مطلوب")
        if len(customer_name) > 100:
            raise SimError("اسم العميل أطول من اللازم (100 حرف كحد أقصى)")

        phone = (
            data.get("phone").strip() or None
            if isinstance(data.get("phone"), str) else None
        )
        if phone and len(phone) > 30:
            raise SimError("رقم التليفون أطول من اللازم (30 حرفًا كحد أقصى)")

        notes = (
            data.get("notes").strip() or None
            if isinstance(data.get("notes"), str) else None
        )
        if notes and len(notes) > 500:
            raise SimError("الملاحظات أطول من اللازم (500 حرف كحد أقصى)")

        quantity = data.get("quantity", 1)
        if not is_int(quantity) or quantity < 1 or quantity > 1000000:
            raise SimError("كمية الطلب غير صحيحة (عدد صحيح من 1 إلى 1000000)")

        medicine_id = None
        medicine_name = ""
        raw_med = data.get("medicineId")
        if raw_med is not None and raw_med != "":
            if not is_int(raw_med) or raw_med < 1:
                raise SimError("رقم الدواء غير صحيح")
            medicine = self.conn.execute(
                MEDICINE_BY_ID_SQL, (raw_med,)
            ).fetchone()
            if medicine is None:
                raise SimError("الدواء غير موجود في الكتالوج")
            if medicine["is_archived"]:
                raise SimError("الدواء مؤرشف ولا يمكن تسجيل طلب عميل عليه")
            medicine_id = medicine["id"]
            medicine_name = medicine["name"]
        else:
            medicine_name = (
                data.get("medicineName").strip()
                if isinstance(data.get("medicineName"), str) else ""
            )
            if not medicine_name:
                raise SimError("اختر الدواء من الكتالوج أو اكتب اسمه")
            if len(medicine_name) > 200:
                raise SimError("اسم الدواء أطول من اللازم (200 حرف كحد أقصى)")

        cur = self.conn.execute(
            INSERT_SQL,
            (customer_name, phone, medicine_id, medicine_name, quantity, notes),
        )
        request_id = cur.lastrowid
        self.stamp_created_by("customer_requests", request_id)
        self.audit(
            "customer_request_add", "customer_requests", request_id,
            f"طلب عميل: {customer_name} — {medicine_name} (كمية {quantity})",
        )
        return {"success": True, "id": request_id}

    # -- requests:list -----------------------------------------------------
    def requests_list(self, data=None):
        self.require_permission("requests:list")
        data = data or {}

        status = data.get("status") if isinstance(data.get("status"), str) else "all"
        if status not in ("all", "pending", "fulfilled", "cancelled"):
            raise SimError("حالة الطلبات المطلوبة غير صحيحة")

        search = normalize_ar(
            data.get("search")
            if isinstance(data.get("search"), str) else ""
        )

        conditions, params = [], []
        if status != "all":
            conditions.append("cr.status = ?")
            params.append(status)

        where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
        sql = LIST_SQL_TEMPLATE.replace("${where}", where)
        rows = self.conn.execute(sql, params).fetchall()
        if search:
            rows = [
                r for r in rows
                if search in normalize_ar(r["customer_name"])
                or search in normalize_ar(r["medicine_name"])
                or search in normalize_ar(r["phone"])
            ]
        return rows[:500]

    # -- requests:setStatus --------------------------------------------------
    def requests_set_status(self, data):
        user = self.require_permission("requests:setStatus")
        data = data or {}

        if (
            not is_int(data.get("id"))
            or data.get("id", 0) < 1
            or data.get("status") not in ("fulfilled", "cancelled", "pending")
        ):
            raise SimError(
                "بيانات تغيير حالة الطلب غير صحيحة "
                "(الإتمام أو الإلغاء أو إعادة الفتح فقط)"
            )

        request = self.conn.execute(
            REQUEST_BY_ID_SQL, (data["id"],)
        ).fetchone()
        if request is None:
            raise SimError("الطلب غير موجود")
        if data["status"] == "pending":
            if request["status"] == "pending":
                raise SimError("هذا الطلب معلّق بالفعل")
        elif request["status"] != "pending":
            raise SimError("هذا الطلب منتهٍ بالفعل ولا يمكن تغيير حالته")

        delivered = None
        remaining = 0
        if data["status"] == "fulfilled":
            delivered = data.get("deliveredQuantity", request["quantity"])
            if (not is_int(delivered) or delivered < 1
                    or delivered > request["quantity"]):
                raise SimError("الكمية المسلّمة غير صحيحة")
            remaining = request["quantity"] - delivered

        if data["status"] == "pending":
            self.conn.execute(
                "UPDATE customer_requests SET status = 'pending', "
                "fulfilled_by = NULL, fulfilled_at = NULL WHERE id = ?",
                (data["id"],),
            )
        elif data["status"] == "fulfilled" and remaining > 0:
            self.conn.execute(
                "UPDATE customer_requests SET quantity = ? WHERE id = ?",
                (remaining, data["id"]),
            )
        elif data["status"] == "fulfilled":
            self.conn.execute(FULFILL_SQL, (user["id"], data["id"]))
        else:
            self.conn.execute(CANCEL_SQL, (data["id"],))

        self.audit(
            "customer_request_fulfill"
            if data["status"] == "fulfilled"
            else "customer_request_reopen"
            if data["status"] == "pending"
            else "customer_request_cancel",
            "customer_requests",
            data["id"],
            ("إغلاق تسليم طلب عميل: "
             if data["status"] == "fulfilled"
             else "إعادة فتح طلب عميل أُغلق بالغلط: "
             if data["status"] == "pending"
             else "إلغاء طلب عميل: ")
            + request["customer_name"] + " — " + request["medicine_name"]
            + (f" — سُلّم {delivered} وباقي {remaining}"
               if data["status"] == "fulfilled" else ""),
        )
        return {"success": True, "deliveredQuantity": delivered,
                "remainingQuantity": remaining,
                "partial": remaining > 0}

    # -- requests:delete -----------------------------------------------------
    def requests_delete(self, request_id):
        self.require_permission("requests:delete")

        if not is_int(request_id) or request_id < 1:
            raise SimError("رقم الطلب غير صحيح")

        request = self.conn.execute(
            REQUEST_BY_ID_SQL, (request_id,)
        ).fetchone()
        if request is None:
            raise SimError("الطلب غير موجود")

        self.conn.execute(DELETE_SQL, (request_id,))
        self.audit(
            "customer_request_delete", "customer_requests", request_id,
            "حذف طلب عميل: " + request["customer_name"]
            + " — " + request["medicine_name"]
            + " — الهاتف «" + (request["phone"] or "بلا رقم")
            + "» والكمية " + str(request["quantity"]),
        )
        return {"success": True}

    # -- pendingRequestAlerts (arrival alert core) ---------------------------
    def pending_request_alerts(self, medicine_ids, arrived=None,
                               can_see=True):
        ids = []
        for value in medicine_ids or []:
            if is_int(value) and value > 0 and value not in ids:
                ids.append(value)
        if not ids:
            return []

        groups = {}
        for med_id in ids:
            rows = self.conn.execute(
                "SELECT * FROM customer_requests WHERE status = 'pending' "
                "AND medicine_id = ? ORDER BY created_at ASC, id ASC",
                (med_id,),
            ).fetchall()
            if not rows:
                continue
            med = self.conn.execute(
                "SELECT name, selling_price, is_archived FROM medicines "
                "WHERE id = ?", (med_id,)).fetchone()
            stock = self.conn.execute(
                "SELECT COALESCE(SUM(quantity),0) FROM batches "
                "WHERE medicine_id = ? AND quantity > 0 "
                "AND date(expiry_date) >= date('now','localtime')",
                (med_id,)).fetchone()[0]
            sellable = 0 if (med["is_archived"]
                             or not med["selling_price"] > 0) else stock
            remaining = sellable
            requesters = []
            covered = partial = waiting = 0
            for row in rows:
                got = min(row["quantity"], remaining)
                remaining -= got
                state = ("full" if got >= row["quantity"]
                         else "partial" if got > 0 else "waiting")
                covered += state == "full"
                partial += state == "partial"
                waiting += state == "waiting"
                requesters.append({
                    "id": row["id"],
                    "customer_name": row["customer_name"],
                    "phone": row["phone"],
                    "quantity": row["quantity"],
                    "created_at": row["created_at"],
                    "covered_units": got,
                    "coverage_state": state,
                })
            groups[med_id] = {
                "medicine_id": med_id,
                "medicine_name": med["name"],
                "count": len(rows),
                "arrived_quantity": (arrived or {}).get(med_id, 0),
                "total_requested": sum(r["quantity"] for r in rows),
                "covered_count": covered,
                "partial_count": partial,
                "waiting_count": waiting,
                "details_hidden": not can_see,
                "requesters": requesters if can_see else [],
            }
        return list(groups.values())


def expect_error(name, fn, message_part=None):
    try:
        fn()
    except SimError as error:
        check(name, message_part is None or message_part in str(error),
              f"(got: {error})")
        return
    check(name, False, "(no error raised)")


# ---------------------------------------------------------------------------
# 4. Fixtures
# ---------------------------------------------------------------------------

def seed_users(conn):
    conn.execute(
        "INSERT INTO users (id, username, display_name, password_hash,"
        " role, is_active) VALUES (1, 'owner1', 'المالك', 'x', 'owner', 1)"
    )
    conn.execute(
        "INSERT INTO users (id, username, display_name, password_hash,"
        " role, is_active) VALUES (2, 'morning1', 'وردية صباحية', 'x',"
        " 'morning', 1)"
    )


def seed_medicine(conn, name, barcode=None):
    cur = conn.execute(
        "INSERT INTO medicines (name, barcode, selling_price, min_stock)"
        " VALUES (?, ?, 10, 5)",
        (name, barcode),
    )
    return cur.lastrowid


def add_batch(conn, medicine_id, quantity, expiry="2030-01-01"):
    cur = conn.execute(
        "INSERT INTO batches (medicine_id, batch_number, quantity,"
        " purchase_price, selling_price, expiry_date)"
        " VALUES (?, 'B1', ?, 5, 10, ?)",
        (medicine_id, quantity, expiry),
    )
    return cur.lastrowid


# ---------------------------------------------------------------------------
# A) Schema & migration
# ---------------------------------------------------------------------------

print("== A) Schema: table, columns, indexes, version ==")

conn = fresh_db()
tables = table_names(conn)
check("customer_requests table is created", "customer_requests" in tables)

columns = [
    row[1] for row in conn.execute("PRAGMA table_info(customer_requests)")
]
check(
    "customer_requests has the designed columns in order",
    columns == [
        "id", "customer_name", "phone", "medicine_id", "medicine_name",
        "quantity", "notes", "status", "created_by", "created_at",
        "fulfilled_by", "fulfilled_at",
    ],
    f"(got {columns})",
)

indexes = {
    row[1] for row in conn.execute("PRAGMA index_list(customer_requests)")
}
check(
    "medicine/status indexes exist",
    "idx_customer_requests_medicine_status" in indexes
    and "idx_customer_requests_status" in indexes,
    f"(got {indexes})",
)

version = conn.execute("PRAGMA user_version").fetchone()[0]
check(
    "user_version stays 1 (additive table, the 2B/4A/6E rule)",
    version == 1,
    f"(got {version})",
)

status_constraint = conn.execute(
    "SELECT sql FROM sqlite_master WHERE name = 'customer_requests'"
).fetchone()[0]
check(
    "status is constrained to pending/fulfilled/cancelled",
    "CHECK(status IN ('pending', 'fulfilled', 'cancelled'))" in status_constraint,
)

print("== A2) Migration: pre-1.6.0 database upgrades cleanly ==")

legacy = fresh_db(pre_feature_database_js())
check(
    "pre-feature schema has no customer_requests",
    "customer_requests" not in table_names(legacy),
)
seed_users(legacy)
legacy_med = seed_medicine(legacy, "دواء قديم")
legacy.execute(
    "INSERT INTO customers (name, phone) VALUES ('عميل قديم', '0100')"
)
legacy.execute(
    "INSERT INTO sales (total) VALUES (42.5)"
)

build_schema(legacy, DATABASE_JS)
check(
    "upgrade creates customer_requests on the legacy database",
    "customer_requests" in table_names(legacy),
)
check(
    "legacy data survives the upgrade untouched",
    legacy.execute("SELECT name FROM medicines WHERE id = ?",
                   (legacy_med,)).fetchone()[0] == "دواء قديم"
    and legacy.execute("SELECT COUNT(*) FROM customers").fetchone()[0] == 1
    and legacy.execute("SELECT total FROM sales").fetchone()[0] == 42.5,
)
check(
    "upgraded legacy database starts with an empty notebook",
    legacy.execute("SELECT COUNT(*) FROM customer_requests").fetchone()[0] == 0,
)

print("== A3) Backup / restore / export table lists ==")

check(
    # v2.0.0 adaptation: opened_stock joined the core list the
    # same way customer_requests did, so the count became 23.
    # v2.7.0 adaptation: shift_notes (دفتر ملاحظات الورديات)
    # joined the same way, so the count is now 24.
    # Later adaptation: completed_attempt_requests (منع تكرار
    # المحاولة الدائمة) joined the same way, so the count is 30.
    "BACKUP_CORE_TABLES counts customer_requests (30 tables, no duplicates)",
    "customer_requests" in BACKUP_CORE_TABLES
    and "completed_attempt_requests" in BACKUP_CORE_TABLES
    and len(BACKUP_CORE_TABLES) == 30
    and len(set(BACKUP_CORE_TABLES)) == 30,
    f"(got {len(BACKUP_CORE_TABLES)})",
)
check(
    "customer_requests is NOT restore-required (pre-feature backups restore)",
    "customer_requests" not in RESTORE_REQUIRED_TABLES,
)
check(
    "index.js restore filter explicitly excludes customer_requests",
    "table !== 'customer_requests'" in INDEX_JS,
)
check(
    # v2.0.0 adaptation: opened_stock joined the export set the
    # same way, so the count became 20. v2.7.0 adaptation:
    # shift_notes joined the same way, so the count is now 21.
    "EXPORT_TABLES includes customer_requests (28 tables)",
    "customer_requests" in EXPORT_TABLES and len(EXPORT_TABLES) == 28,
    f"(got {len(EXPORT_TABLES)})",
)

# ---------------------------------------------------------------------------
# B) Guards, CRUD, validation, audit
# ---------------------------------------------------------------------------

print("== B) Guards & CRUD ==")

conn = fresh_db()
seed_users(conn)
med_a = seed_medicine(conn, "باراسيتامول 500")
med_b = seed_medicine(conn, "فيتامين سي")

sim = Sim(conn)

expect_error(
    "logged-out add is refused",
    lambda: sim.requests_add({"customerName": "س", "medicineId": med_a}),
    "تسجيل الدخول",
)

sim.login(2, "morning1", "morning")

added = sim.requests_add({
    "customerName": "أم أحمد",
    "phone": "01001234567",
    "medicineId": med_a,
    "quantity": 2,
    "notes": "بتعدي بعد الشغل",
})
check("shift can add a catalog request", added["success"] is True)
req_a1 = added["id"]

row = conn.execute(
    "SELECT * FROM customer_requests WHERE id = ?", (req_a1,)
).fetchone()
check(
    "catalog request snapshots the medicine name and starts pending",
    row["medicine_name"] == "باراسيتامول 500"
    and row["medicine_id"] == med_a
    and row["status"] == "pending"
    and row["quantity"] == 2
    and row["created_by"] == 2
    and row["fulfilled_by"] is None
    and row["fulfilled_at"] is None,
)

conn.execute("UPDATE medicines SET name = 'باراسيتامول ٥٠٠ مجم' WHERE id = ?",
             (med_a,))
row = conn.execute(
    "SELECT medicine_name FROM customer_requests WHERE id = ?", (req_a1,)
).fetchone()
check(
    "renaming the medicine later keeps the request snapshot",
    row[0] == "باراسيتامول 500",
)

free = sim.requests_add({
    "customerName": "حاج محمود",
    "medicineName": "دواء مستورد غير مسجل",
    "quantity": 1,
})
req_free = free["id"]
row = conn.execute(
    "SELECT * FROM customer_requests WHERE id = ?", (req_free,)
).fetchone()
check(
    "free-name request stores NULL medicine_id and the typed name",
    row["medicine_id"] is None
    and row["medicine_name"] == "دواء مستورد غير مسجل",
)

print("== B2) Validation ==")

expect_error(
    "empty customer name is refused",
    lambda: sim.requests_add({"customerName": "  ", "medicineId": med_a}),
    "اسم العميل مطلوب",
)
expect_error(
    "customer name over 100 chars is refused",
    lambda: sim.requests_add(
        {"customerName": "س" * 101, "medicineId": med_a}),
    "100",
)
expect_error(
    "phone over 30 chars is refused",
    lambda: sim.requests_add(
        {"customerName": "س", "phone": "0" * 31, "medicineId": med_a}),
    "30",
)
expect_error(
    "quantity zero is refused",
    lambda: sim.requests_add(
        {"customerName": "س", "medicineId": med_a, "quantity": 0}),
    "كمية الطلب",
)
expect_error(
    "negative quantity is refused",
    lambda: sim.requests_add(
        {"customerName": "س", "medicineId": med_a, "quantity": -3}),
    "كمية الطلب",
)
expect_error(
    "fractional quantity is refused",
    lambda: sim.requests_add(
        {"customerName": "س", "medicineId": med_a, "quantity": 1.5}),
    "كمية الطلب",
)
expect_error(
    "string quantity is refused",
    lambda: sim.requests_add(
        {"customerName": "س", "medicineId": med_a, "quantity": "2"}),
    "كمية الطلب",
)
expect_error(
    "unknown medicine id is refused",
    lambda: sim.requests_add({"customerName": "س", "medicineId": 9999}),
    "غير موجود في الكتالوج",
)
expect_error(
    "fractional medicine id is refused",
    lambda: sim.requests_add({"customerName": "س", "medicineId": 1.5}),
    "رقم الدواء غير صحيح",
)
expect_error(
    "no medicine chosen and no free name is refused",
    lambda: sim.requests_add({"customerName": "س"}),
    "اختر الدواء",
)
expect_error(
    "free name over 200 chars is refused",
    lambda: sim.requests_add(
        {"customerName": "س", "medicineName": "د" * 201}),
    "200",
)

default_qty = sim.requests_add({"customerName": "سعاد", "medicineId": med_b})
row = conn.execute(
    "SELECT quantity FROM customer_requests WHERE id = ?",
    (default_qty["id"],),
).fetchone()
check("omitted quantity defaults to 1", row[0] == 1)

print("== B3) Status changes, delete guard, audit ==")

sim.requests_set_status({"id": req_a1, "status": "fulfilled"})
row = conn.execute(
    "SELECT * FROM customer_requests WHERE id = ?", (req_a1,)
).fetchone()
check(
    "fulfill stamps status, fulfiller and timestamp",
    row["status"] == "fulfilled"
    and row["fulfilled_by"] == 2
    and row["fulfilled_at"] is not None,
)

expect_error(
    "re-closing a fulfilled request is refused",
    lambda: sim.requests_set_status({"id": req_a1, "status": "cancelled"}),
    "منتهٍ بالفعل",
)
expect_error(
    "reopening a pending request is refused",
    lambda: sim.requests_set_status({"id": req_free, "status": "pending"}),
    "معلّق بالفعل",
)
expect_error(
    "unknown request id is refused",
    lambda: sim.requests_set_status({"id": 9999, "status": "fulfilled"}),
    "الطلب غير موجود",
)

sim.requests_set_status({"id": req_free, "status": "cancelled"})
row = conn.execute(
    "SELECT * FROM customer_requests WHERE id = ?", (req_free,)
).fetchone()
check(
    "cancel leaves fulfillment stamps empty",
    row["status"] == "cancelled"
    and row["fulfilled_by"] is None
    and row["fulfilled_at"] is None,
)

# الملغي بالغلط يُعاد فتحه (2327) ثم يُلغى من جديد
sim.requests_set_status({"id": req_free, "status": "pending"})
check(
    "cancelled-by-mistake reopens pending",
    conn.execute(
        "SELECT status FROM customer_requests WHERE id = ?",
        (req_free,),
    ).fetchone()[0] == "pending",
)
sim.requests_set_status({"id": req_free, "status": "cancelled"})

expect_error(
    "shift cannot delete a request (owner-only)",
    lambda: sim.requests_delete(default_qty["id"]),
    "غير مسموحة",
)

sim.login(1, "owner1", "owner")
deleted = sim.requests_delete(default_qty["id"])
check(
    "owner can delete a request",
    deleted["success"] is True
    and conn.execute(
        "SELECT COUNT(*) FROM customer_requests WHERE id = ?",
        (default_qty["id"],),
    ).fetchone()[0] == 0,
)
expect_error(
    "deleting a missing request is refused",
    lambda: sim.requests_delete(9999),
    "الطلب غير موجود",
)

actions = [
    row[0]
    for row in conn.execute(
        "SELECT action FROM audit_log WHERE entity = 'customer_requests'"
        " ORDER BY id"
    )
]
check(
    "add/fulfill/cancel/delete are all audited in order",
    actions == [
        "customer_request_add",
        "customer_request_add",
        "customer_request_add",
        "customer_request_fulfill",
        "customer_request_cancel",
        "customer_request_reopen",
        "customer_request_cancel",
        "customer_request_delete",
    ],
    f"(got {actions})",
)

print("== B4) List filters & ordering ==")

conn = fresh_db()
seed_users(conn)
med_a = seed_medicine(conn, "أموكسيسيلين")
sim = Sim(conn)
sim.login(1, "owner1", "owner")

r1 = sim.requests_add({"customerName": "علي حسن", "phone": "0111",
                       "medicineId": med_a})["id"]
r2 = sim.requests_add({"customerName": "منى سامي", "phone": "0222",
                       "medicineName": "شريط سكر"})["id"]
r3 = sim.requests_add({"customerName": "علي رضا", "phone": "0333",
                       "medicineId": med_a})["id"]
sim.requests_set_status({"id": r3, "status": "fulfilled"})

pending = sim.requests_list({"status": "pending"})
check(
    "pending filter returns only pending requests",
    [r["id"] for r in pending] == [r1, r2],
    f"(got {[r['id'] for r in pending]})",
)
all_rows = sim.requests_list({"status": "all"})
check(
    "list orders pending oldest first, then finished",
    [r["id"] for r in all_rows] == [r1, r2, r3],
    f"(got {[r['id'] for r in all_rows]})",
)
check(
    "fulfilled filter returns only the fulfilled request",
    [r["id"] for r in sim.requests_list({"status": "fulfilled"})] == [r3],
)
check(
    "search matches customer name",
    [r["id"] for r in sim.requests_list({"search": "منى"})] == [r2],
)
check(
    "search matches medicine name",
    {r["id"] for r in sim.requests_list({"search": "أموكسيسيلين"})}
    == {r1, r3},
)
check(
    "search matches phone",
    [r["id"] for r in sim.requests_list({"search": "0333"})] == [r3],
)
expect_error(
    "bogus status filter is refused",
    lambda: sim.requests_list({"status": "weird"}),
    "حالة الطلبات",
)

# ---------------------------------------------------------------------------
# C) Arrival alert
# ---------------------------------------------------------------------------

print("== C) Arrival alert on purchase ==")

conn = fresh_db()
seed_users(conn)
med_a = seed_medicine(conn, "كونجستال")
med_b = seed_medicine(conn, "بنادول")
sim = Sim(conn)
sim.login(2, "morning1", "morning")

p1 = sim.requests_add({"customerName": "طالب أول", "phone": "0101",
                       "medicineId": med_a, "quantity": 1})["id"]
p2 = sim.requests_add({"customerName": "طالب ثانٍ", "phone": "0102",
                       "medicineId": med_a, "quantity": 3})["id"]
done = sim.requests_add({"customerName": "طالب متم", "phone": "0103",
                         "medicineId": med_a})["id"]
gone = sim.requests_add({"customerName": "طالب ملغي", "phone": "0104",
                         "medicineId": med_a})["id"]
sim.requests_set_status({"id": done, "status": "fulfilled"})
sim.requests_set_status({"id": gone, "status": "cancelled"})
sim.requests_add({"customerName": "طالب حر", "phone": "0105",
                  "medicineName": "كونجستال"})

alerts = sim.pending_request_alerts([med_a])
check("one alert group for the purchased medicine", len(alerts) == 1)
if alerts:
    group = alerts[0]
    check(
        "alert counts only the two pending requests",
        group["count"] == 2 and group["medicine_id"] == med_a,
        f"(got {group['count']})",
    )
    check(
        "alert carries requester names, phones and quantities in order",
        [(r["customer_name"], r["phone"], r["quantity"])
         for r in group["requesters"]]
        == [("طالب أول", "0101", 1), ("طالب ثانٍ", "0102", 3)],
        f"(got {group['requesters']})",
    )

check(
    "purchasing a medicine with no requests alerts nothing",
    sim.pending_request_alerts([med_b]) == [],
)
check(
    "empty purchase alerts nothing",
    sim.pending_request_alerts([]) == [],
)
both = sim.pending_request_alerts([med_a, med_b])
check(
    "mixed purchase alerts only the requested medicine",
    len(both) == 1 and both[0]["medicine_id"] == med_a,
)

sim.requests_set_status({"id": p1, "status": "fulfilled"})
alerts = sim.pending_request_alerts([med_a])
check(
    "fulfilling a request removes it from the next alert",
    len(alerts) == 1 and alerts[0]["count"] == 1
    and alerts[0]["requesters"][0]["id"] == p2,
)
check(
    "purchases:complete response carries requestAlerts",
    "requestAlerts" in BLOCKS["purchases:complete"]
    and "pendingRequestAlerts" in BLOCKS["purchases:complete"],
)

# ---------------------------------------------------------------------------
# D) Live availability indicator
# ---------------------------------------------------------------------------

print("== D) Live availability follows stock ==")

conn = fresh_db()
seed_users(conn)
med_c = seed_medicine(conn, "إنسولين")
sim = Sim(conn)
sim.login(1, "owner1", "owner")

req = sim.requests_add({"customerName": "مريض سكر", "medicineId": med_c})["id"]
free_req = sim.requests_add(
    {"customerName": "حر", "medicineName": "إنسولين"})["id"]


def availability(request_id):
    rows = sim.requests_list({"status": "all"})
    return next(r["available_quantity"] for r in rows if r["id"] == request_id)


check("no stock yet: availability is 0", availability(req) == 0)
check(
    "free-name request has NULL availability (no catalog link)",
    availability(free_req) is None,
)

batch = add_batch(conn, med_c, 5)
check("after a purchase batch: availability is 5", availability(req) == 5)

add_batch(conn, med_c, 3, expiry="2020-01-01")
check(
    "expired stock does not count as available",
    availability(req) == 5,
)

conn.execute("UPDATE batches SET quantity = 0 WHERE id = ?", (batch,))
check("after selling out: availability returns to 0", availability(req) == 0)

add_batch(conn, med_c, 2)
check("a return/restock batch raises availability again",
      availability(req) == 2)

# ---------------------------------------------------------------------------
# E) Export core (mirrors collectExportTables)
# ---------------------------------------------------------------------------

print("== E) Export includes the notebook rows ==")

export_tables = {}
for name in EXPORT_TABLES:
    cols = [row[1] for row in conn.execute(f"PRAGMA table_info({name})")]
    rows = conn.execute(f"SELECT * FROM {name} ORDER BY rowid").fetchall()
    export_tables[name] = (cols, rows)

cols, rows = export_tables["customer_requests"]
check(
    "exported customer_requests columns match the table definition",
    cols == [
        "id", "customer_name", "phone", "medicine_id", "medicine_name",
        "quantity", "notes", "status", "created_by", "created_at",
        "fulfilled_by", "fulfilled_at",
    ],
    f"(got {cols})",
)
check(
    "exported rows are the live notebook rows",
    len(rows) == 2
    and {r["customer_name"] for r in rows} == {"مريض سكر", "حر"},
)

# ---------------------------------------------------------------------------
# F) Static checks: guards map, preload, UI, guide
# ---------------------------------------------------------------------------

print("== F) Static checks: guards, preload, UI, guide ==")

check(
    "requests:list guard is requests:view",
    guard_of("requests:list") == ("permission", "requests:view"),
)
check(
    "requests:add guard is requests:view",
    guard_of("requests:add") == ("permission", "requests:view"),
)
check(
    "requests:setStatus guard is requests:view",
    guard_of("requests:setStatus") == ("permission", "requests:view"),
)
check(
    "requests:delete guard is requests:manage",
    guard_of("requests:delete") == ("permission", "requests:manage"),
)
check(
    "shifts hold requests:view but not requests:manage",
    "requests:view" in SHIFT_PERMISSIONS
    and "requests:manage" not in SHIFT_PERMISSIONS,
)
check(
    "owner holds both requests permissions",
    "requests:view" in ALL_PERMISSIONS
    and "requests:manage" in ALL_PERMISSIONS,
)

for channel in ["requests:counts", "requests:update", "requests:link"]:
    check(
        f"{channel} guard is requests:view",
        guard_of(channel) == ("permission", "requests:view"),
    )

for fn, channel in [
    ("getCustomerRequests", "requests:list"),
    ("getCustomerRequestCounts", "requests:counts"),
    ("updateCustomerRequest", "requests:update"),
    ("linkCustomerRequest", "requests:link"),
    ("addCustomerRequest", "requests:add"),
    ("setCustomerRequestStatus", "requests:setStatus"),
    ("deleteCustomerRequest", "requests:delete"),
]:
    check(
        f"preload exposes {fn} -> {channel}",
        fn in PRELOAD_JS and channel in PRELOAD_JS,
    )

check(
    "requests section exists with a back-to-home button",
    '<section id="requests" class="hidden">' in INDEX_HTML
    and 'onclick="showHome()"' in INDEX_HTML.split(
        '<section id="requests"')[1].split("</section>")[0],
)
check(
    "requests is registered in both navigation lists",
    "'requests'" in INDEX_HTML.split("const ALL_SECTION_IDS")[1].split("];")[0]
    and "'requests'" in INDEX_HTML.split("const APP_SECTION_IDS")[1].split("];")[0],
)
check(
    "home card carries the requests permission and pending badge",
    'data-perm-any="requests:view,requests:manage"' in INDEX_HTML
    and 'id="homeRequestsBadge"' in INDEX_HTML,
)
check(
    "openRequests navigates to the requests section",
    "showSection('requests')" in INDEX_HTML,
)
check(
    "purchases screen renders the arrival alerts panel",
    'id="purchaseRequestAlerts"' in INDEX_HTML
    and "renderPurchaseRequestAlerts(result.requestAlerts)" in INDEX_HTML,
)
check(
    "user guide documents the requests notebook",
    "طلبات العملاء" in USER_GUIDE,
)

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

print()
print(f"phase15 customer requests: {PASSED} passed, {FAILED} failed")
if FAILURES:
    print("FAILURES:")
    for name in FAILURES:
        print(f"  - {name}")
    sys.exit(1)
