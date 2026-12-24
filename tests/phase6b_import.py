#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 6B — CSV medicines import test battery
============================================

Standalone test (Python stdlib only) covering phase 6B:

  * index.js: new `medicines:import` handler guarded by
    'medicines:add' (owner-only in practice: shifts lack that
    permission). Rows arrive as an array from the renderer, are
    validated one by one, valid rows are inserted inside a single
    transaction, invalid rows are collected as {row, reason} errors
    without stopping the rest, and barcodes that already exist in
    the database or repeat inside the file are skipped (first
    occurrence wins). A missing min_stock falls back to the
    low_stock_default setting (read through readAllSettings), then
    to 10 — the same default as medicines:add. The import writes a
    'medicine_import' audit entry with the result counts.
  * preload.js: `importMedicines` exposure.
  * index.html: import panel in the inventory section (file input,
    hand-written CSV parser with quoted-field and ';' delimiter
    support, Arabic/English header aliases, result summary, and the
    CSV template shown as copyable text — no Blob download, because
    the page CSP (default-src 'self') allows neither blob: nor
    data: downloads).

What is EXTRACTED VERBATIM from the production sources:
  * The schema: every db.exec(...) DDL block of database.js (same
    builder approach as the phase 3A/4A batteries).
  * SHIFT_PERMISSIONS / ALL_PERMISSIONS and SETTINGS_DEFAULTS
    parsed out of index.js, the handler guard parsed out of the
    medicines:import handler block, and the handler's own SQL:
    the existing-barcodes SELECT, the medicines INSERT and the
    audit INSERT statement.

What is SIMULATED (documented re-implementation, order-faithful):
  * The medicines:import handler flow (validation order, coercion
    of numeric strings, skip/error collection, single transaction,
    audit write) mirrored in Python over the extracted SQL.
    Electron IPC, the real DOM, FileReader and the renderer's CSV
    parser are not executed — the parser is covered by static
    checks only; the live run on Windows remains part of the
    final acceptance phase.

Run:  python3 tests/phase6b_import.py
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
# 1. Schema building from database.js (same approach as phase 3A/4A)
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
# 2. Extraction: permissions, settings defaults, handler guard & SQL
# ---------------------------------------------------------------------------

def parse_string_list(src, const_name):
    m = re.search(
        r"const " + const_name + r" = \[(.*?)\];", src, re.S
    )
    assert m, f"{const_name} not found in index.js"
    return re.findall(r"'([^']+)'", m.group(1))


SHIFT_PERMISSIONS = parse_string_list(INDEX_JS, "SHIFT_PERMISSIONS")
ALL_PERMISSIONS = parse_string_list(INDEX_JS, "ALL_PERMISSIONS")

m = re.search(r"const SETTINGS_DEFAULTS = \{(.*?)\};", INDEX_JS, re.S)
assert m, "SETTINGS_DEFAULTS not found"
SETTINGS_DEFAULTS = dict(re.findall(r"(\w+):\s*'([^']*)'", m.group(1)))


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


IMPORT_BLOCK = BLOCKS["medicines:import"]
SQL = {
    "existing_rows": _find_sql(
        IMPORT_BLOCK, "SELECT name, barcode", "FROM medicines"
    ),
    "medicine_insert": _find_sql(IMPORT_BLOCK, "INSERT INTO medicines"),
    "audit_insert": _find_sql(INDEX_JS, "INSERT INTO audit_log"),
}


def permissions_for(role):
    if role == "owner":
        return list(ALL_PERMISSIONS)
    if role in ("morning", "evening"):
        return list(SHIFT_PERMISSIONS)
    return []


def read_all_settings(conn):
    # Mirror of readAllSettings() in index.js: defaults overlaid with
    # whitelisted keys stored in the settings table.
    result = dict(SETTINGS_DEFAULTS)
    for row in conn.execute("SELECT key, value FROM settings"):
        if row["key"] in result:
            result[row["key"]] = (
                "" if row["value"] is None else str(row["value"])
            )
    return result


# ---------------------------------------------------------------------------
# 3. Simulated medicines:import handler (order-faithful mirror)
# ---------------------------------------------------------------------------

class HandlerError(Exception):
    pass


def _to_number(value):
    # Mirror of the handler's toNumber(): absent/blank -> None,
    # numeric strings coerced, anything else -> None.
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, str) and not value.strip():
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number in (float("inf"), float("-inf")):
        return None
    return number


def _is_absent(value):
    return (
        value is None
        or (isinstance(value, str) and not value.strip())
    )


def import_medicines(conn, rows, role, user_id=1, username="owner"):
    # requirePermission('medicines:add')
    if "medicines:add" not in permissions_for(role):
        raise PermissionError("هذه العملية غير مسموحة لحساب الوردية")

    if not isinstance(rows, list):
        raise HandlerError("بيانات الاستيراد غير صحيحة")

    settings = read_all_settings(conn)
    try:
        parsed_default = int(str(settings["low_stock_default"]).strip(), 10)
    except (TypeError, ValueError):
        parsed_default = None
    default_min_stock = (
        parsed_default
        if parsed_default is not None and parsed_default >= 0
        else 10
    )

    # 2.14.13 mirror: identity is (name, barcode) pair; a
    # different barcode is a different item even with the
    # same name, and a no-barcode row skips on name alone.
    existing = list(conn.execute(SQL["existing_rows"]))
    existing_pairs = {
        (row["name"].strip().lower(), row["barcode"] or "")
        for row in existing
    }
    existing_names = {
        row["name"].strip().lower() for row in existing
    }
    existing_barcode_names = {
        row["barcode"]: row["name"].strip().lower()
        for row in existing if row["barcode"]
    }

    seen_pairs_in_file = set()
    seen_names_in_file = set()
    seen_barcode_names_in_file = {}
    errors = []
    skipped_details = []
    inserted = 0
    skipped = 0

    conn.execute("BEGIN")
    try:
        for index, row in enumerate(rows):
            row_number = index + 2

            if not isinstance(row, dict):
                errors.append({"row": row_number, "reason": "صف غير صالح"})
                continue

            name = row.get("name").strip() if isinstance(
                row.get("name"), str
            ) else ""

            if not name:
                errors.append(
                    {"row": row_number, "reason": "اسم الدواء فارغ"}
                )
                continue

            selling_price = _to_number(row.get("selling_price"))
            if selling_price is None or selling_price < 0:
                errors.append({
                    "row": row_number,
                    "reason": "سعر البيع مفقود أو غير صحيح",
                })
                continue

            purchase_price = 0
            if not _is_absent(row.get("purchase_price")):
                purchase_price = _to_number(row.get("purchase_price"))
                if purchase_price is None or purchase_price < 0:
                    errors.append({
                        "row": row_number,
                        "reason": "سعر الشراء غير صحيح",
                    })
                    continue

            min_stock = default_min_stock
            if not _is_absent(row.get("min_stock")):
                min_stock = _to_number(row.get("min_stock"))
                if (
                    min_stock is None
                    or min_stock != int(min_stock)
                    or min_stock < 0
                ):
                    errors.append({
                        "row": row_number,
                        "reason": "الحد الأدنى للمخزون غير صحيح",
                    })
                    continue
                min_stock = int(min_stock)

            barcode = (
                row.get("barcode").strip()
                if isinstance(row.get("barcode"), str)
                else ""
            ) or None
            name_key = name.strip().lower()
            pair = (name_key, barcode or "")

            if pair in existing_pairs or pair in seen_pairs_in_file:
                skipped += 1
                skipped_details.append({
                    "row": row_number,
                    "reason": (
                        "نفس الاسم والباركود مكرران داخل الملف"
                        if pair in seen_pairs_in_file
                        and pair not in existing_pairs
                        else "نفس الاسم والباركود مسجلان مسبقًا"
                        if barcode else
                        "الاسم مسجل مسبقًا بلا باركود"
                    ),
                })
                continue
            if barcode is not None:
                if barcode in existing_barcode_names:
                    skipped += 1
                    skipped_details.append({
                        "row": row_number,
                        "reason": "الباركود مسجل مسبقًا لدواء باسم مختلف",
                    })
                    continue
                if barcode in seen_barcode_names_in_file:
                    skipped += 1
                    skipped_details.append({
                        "row": row_number,
                        "reason": "الباركود مكرر داخل الملف باسم مختلف",
                    })
                    continue
            elif (name_key in existing_names
                  or name_key in seen_names_in_file):
                skipped += 1
                skipped_details.append({
                    "row": row_number,
                    "reason": "الاسم مسجل مسبقًا وصف الاستيراد "
                              "بلا باركود يميّزه",
                })
                continue
            seen_pairs_in_file.add(pair)
            seen_names_in_file.add(name_key)
            if barcode is not None:
                seen_barcode_names_in_file[barcode] = name_key

            conn.execute(
                SQL["medicine_insert"],
                (name, None, barcode, purchase_price, selling_price, min_stock, None, None),
            )
            inserted += 1
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise

    conn.execute(
        SQL["audit_insert"],
        (
            user_id,
            username,
            "medicine_import",
            "medicines",
            None,
            "استيراد أدوية من ملف CSV: "
            f"أُدخل {inserted}، تُخطي {skipped}، أخطاء {len(errors)}",
        ),
    )

    return {
        "inserted": inserted,
        "skipped": skipped,
        "errors": errors,
        "skippedDetails": skipped_details,
    }


def seed(conn, low_stock_default="7"):
    conn.execute(
        "INSERT INTO users (username, display_name, password_hash, role)"
        " VALUES ('owner', 'المالك', 'x', 'owner')"
    )
    conn.execute(
        "INSERT INTO users (username, display_name, password_hash, role)"
        " VALUES ('morning1', 'وردية', 'x', 'morning')"
    )
    if low_stock_default is not None:
        conn.execute(
            "INSERT INTO settings (key, value)"
            " VALUES ('low_stock_default', ?)",
            (low_stock_default,),
        )
    # دواء موجود مسبقًا بباركود 111 (يُدخل بنفس عبارة إدخال الاستيراد)
    conn.execute(
        SQL["medicine_insert"],
        ("دواء موجود", None, "111", 8, 10, 10, None, None),
    )


# ---------------------------------------------------------------------------
# 4. Static checks
# ---------------------------------------------------------------------------

print("== S) Static checks: handler, preload, UI ==")
check(
    "guard of medicines:import == ('permission', 'medicines:add')",
    guard_of("medicines:import") == ("permission", "medicines:add"),
    f"(got {guard_of('medicines:import')})",
)
check(
    "shift lacks medicines:add (import is owner-only in practice)",
    "medicines:add" not in SHIFT_PERMISSIONS,
)
check(
    "handler inserts run inside db.transaction",
    "db.transaction" in IMPORT_BLOCK,
)
check(
    "handler reads low_stock_default via readAllSettings",
    "defaultMinStockFromSettings()" in IMPORT_BLOCK
    and "function defaultMinStockFromSettings" in INDEX_JS
    and "readAllSettings()" in INDEX_JS.split(
        "function defaultMinStockFromSettings")[1][:400]
    and "low_stock_default" in INDEX_JS.split(
        "function defaultMinStockFromSettings")[1][:400],
)
check(
    "handler writes a medicine_import audit entry",
    "'medicine_import'" in IMPORT_BLOCK or '"medicine_import"' in IMPORT_BLOCK,
)
check(
    "preload exposes importMedicines -> medicines:import",
    "importMedicines" in PRELOAD_JS and "medicines:import" in PRELOAD_JS,
)
for marker in [
    'id="medicineImportPanel"',
    'id="importCsvFile"',
    'id="importCsvBtn"',
    'id="showCsvTemplateBtn"',
    'id="csvTemplateText"',
    'accept=".csv',
    "function parseCsvText(",
    "function csvRowsToMedicines(",
    "api.importMedicines(",
    # دفعة Excel (109): قراءة CSV بـUTF-8 صارمة ثم
    # Windows-1256 عبر TextDecoder بدل readAsText.
    "new TextDecoder('windows-1256')",
    "['medicineImportPanel', 'medicines:add']",
]:
    check(f"index.html contains {marker}", marker in INDEX_HTML)
check(
    "no Blob download anywhere (template is copyable text instead)",
    "URL.createObjectURL" not in INDEX_HTML,
)

# ---------------------------------------------------------------------------
# 5. Behaviour: mixed batch
# ---------------------------------------------------------------------------

print("== B) Mixed import batch: valid / skipped / errors ==")
conn = fresh_db()
seed(conn)

rows = [
    # row 2 — valid, everything given
    {"name": "باراسيتامول 500", "barcode": "222",
     "selling_price": 20, "purchase_price": 12, "min_stock": 5},
    # row 3 — valid, numeric-string price, defaults elsewhere
    {"name": "دواء بلا باركود", "selling_price": "15.5"},
    # row 4 — barcode already in the database -> skipped
    {"name": "مكرر قاعدة", "barcode": "111", "selling_price": 10},
    # row 5 — first occurrence of barcode 333 wins
    {"name": "أول ورود", "barcode": "333", "selling_price": 10},
    # row 6 — same barcode again inside the file -> skipped
    {"name": "ثاني ورود", "barcode": "333", "selling_price": 12},
    # row 7 — empty name -> error
    {"name": "  ", "barcode": "444", "selling_price": 10},
    # row 8 — negative selling price -> error
    {"name": "سعر سالب", "selling_price": -5},
    # row 9 — fractional min_stock -> error
    {"name": "حد كسري", "selling_price": 10, "min_stock": 2.5},
    # row 10 — negative purchase price -> error
    {"name": "شراء سالب", "selling_price": 10, "purchase_price": -1},
    # row 11 — valid row AFTER the errors: must still be inserted
    {"name": "بعد الأخطاء", "barcode": "555", "selling_price": 30},
]

result = import_medicines(conn, rows, "owner")
check("inserted == 4", result["inserted"] == 4, f"(got {result})")
check("skipped == 2", result["skipped"] == 2, f"(got {result})")
check(
    "errors are rows 7, 8, 9, 10 in order",
    [e["row"] for e in result["errors"]] == [7, 8, 9, 10],
    f"(got {result['errors']})",
)
check(
    "skip reasons distinguish database vs in-file duplicates",
    [s["row"] for s in result["skippedDetails"]] == [4, 6]
    and "باسم مختلف" in result["skippedDetails"][0]["reason"]
    and "داخل الملف" in result["skippedDetails"][1]["reason"],
    f"(got {result['skippedDetails']})",
)

total = conn.execute("SELECT COUNT(*) AS c FROM medicines").fetchone()["c"]
check("database holds seed + 4 imported medicines", total == 5,
      f"(got {total})")

med = conn.execute(
    "SELECT * FROM medicines WHERE barcode = '222'"
).fetchone()
check(
    "fully-specified row stored verbatim",
    med["name"] == "باراسيتامول 500"
    and med["selling_price"] == 20
    and med["purchase_price"] == 12
    and med["min_stock"] == 5,
    f"(got {dict(med)})",
)

med = conn.execute(
    "SELECT * FROM medicines WHERE name = 'دواء بلا باركود'"
).fetchone()
check(
    "defaults applied: barcode NULL, purchase_price 0, "
    "min_stock from low_stock_default setting (7)",
    med["barcode"] is None
    and med["purchase_price"] == 0
    and med["min_stock"] == 7,
    f"(got {dict(med)})",
)

med = conn.execute(
    "SELECT * FROM medicines WHERE barcode = '333'"
).fetchone()
check(
    "first in-file occurrence wins (price 10, not 12)",
    med["name"] == "أول ورود" and med["selling_price"] == 10,
    f"(got {dict(med)})",
)

check(
    "error rows inserted nothing (barcodes 444 absent, no bad names)",
    conn.execute(
        "SELECT COUNT(*) AS c FROM medicines WHERE barcode = '444'"
    ).fetchone()["c"] == 0
    and conn.execute(
        "SELECT COUNT(*) AS c FROM medicines"
        " WHERE name IN ('سعر سالب', 'حد كسري', 'شراء سالب')"
    ).fetchone()["c"] == 0,
)

check(
    "imported medicines have no batches and zero quantity",
    conn.execute(
        "SELECT COUNT(*) AS c FROM batches"
    ).fetchone()["c"] == 0
    and conn.execute(
        "SELECT COUNT(*) AS c FROM medicines WHERE quantity != 0"
    ).fetchone()["c"] == 0,
)

audit = conn.execute(
    "SELECT * FROM audit_log WHERE action = 'medicine_import'"
).fetchall()
check(
    "exactly one medicine_import audit entry with the counts",
    len(audit) == 1
    and "أُدخل 4" in audit[0]["details"]
    and "تُخطي 2" in audit[0]["details"]
    and "أخطاء 4" in audit[0]["details"]
    and audit[0]["username"] == "owner",
    f"(got {[dict(a) for a in audit]})",
)

# ---------------------------------------------------------------------------
# 6. Behaviour: min_stock fallback chain
# ---------------------------------------------------------------------------

print("== C) min_stock fallback: setting -> 10 ==")
conn = fresh_db()
seed(conn, low_stock_default=None)
result = import_medicines(
    conn, [{"name": "بلا حد", "selling_price": 5}], "owner"
)
med = conn.execute(
    "SELECT min_stock FROM medicines WHERE name = 'بلا حد'"
).fetchone()
check(
    "no setting row -> min_stock falls back to 10",
    result["inserted"] == 1 and med["min_stock"] == 10,
    f"(got {result}, {dict(med) if med else None})",
)

conn = fresh_db()
seed(conn, low_stock_default="0")
result = import_medicines(
    conn, [{"name": "حد صفر", "selling_price": 5}], "owner"
)
med = conn.execute(
    "SELECT min_stock FROM medicines WHERE name = 'حد صفر'"
).fetchone()
check(
    "setting '0' is honoured (valid non-negative), not replaced by 10",
    result["inserted"] == 1 and med["min_stock"] == 0,
    f"(got {result}, {dict(med) if med else None})",
)

conn = fresh_db()
seed(conn)
result = import_medicines(
    conn,
    [{"name": "حد صريح", "selling_price": 5, "min_stock": "3"}],
    "owner",
)
med = conn.execute(
    "SELECT min_stock FROM medicines WHERE name = 'حد صريح'"
).fetchone()
check(
    "explicit min_stock (numeric string) beats the setting",
    result["inserted"] == 1 and med["min_stock"] == 3,
    f"(got {result}, {dict(med) if med else None})",
)

# ---------------------------------------------------------------------------
# 7. Behaviour: guards and input shape
# ---------------------------------------------------------------------------

print("== D) Guards & input shape ==")
conn = fresh_db()
seed(conn)
before = conn.execute("SELECT COUNT(*) AS c FROM medicines").fetchone()["c"]

denied = False
try:
    import_medicines(
        conn, [{"name": "ممنوع", "selling_price": 1}], "morning",
        user_id=2, username="morning1",
    )
except PermissionError:
    denied = True
after = conn.execute("SELECT COUNT(*) AS c FROM medicines").fetchone()["c"]
check(
    "shift session is denied and inserts nothing",
    denied and after == before,
    f"(denied={denied}, before={before}, after={after})",
)
check(
    "denied attempt writes no audit entry",
    conn.execute(
        "SELECT COUNT(*) AS c FROM audit_log"
        " WHERE action = 'medicine_import'"
    ).fetchone()["c"] == 0,
)

rejected = False
try:
    import_medicines(conn, {"not": "an array"}, "owner")
except HandlerError:
    rejected = True
check("non-array payload is rejected outright", rejected)

empty = import_medicines(conn, [], "owner")
check(
    "empty array imports nothing and reports zeros",
    empty == {"inserted": 0, "skipped": 0, "errors": [],
              "skippedDetails": []},
    f"(got {empty})",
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
