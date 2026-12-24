#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 2A — Inventory infrastructure test battery
=================================================

Standalone SQLite test (Python stdlib only) covering:

  A) Performance indexes + PRAGMA user_version schema versioning
     introduced in ../database.js.
  B) Migration safety: a database built with the schema of the
     `baseline-before-phase1` tag (pre-Phase-2A) is upgraded by the
     new database.js logic; existing data must survive untouched and
     user_version must become 1.
  C) The `purchases:return` handler (../index.js): partial purchase
     returns, over-return rejection, and rejection of returning
     quantities that were already sold (batch quantity too low).
  D) The `inventory:adjust` / `inventory:getCounts` handlers:
     surplus and deficit counts, mandatory reason on differences.

What is EXTRACTED VERBATIM from the production sources (no re-typing):
  * The database schema is built from the db.exec(...) DDL blocks
    inside database.js, and its conditional
    `ALTER TABLE ... ADD COLUMN` migrations are applied the same way
    database.js applies them (only when `PRAGMA table_info` shows the
    column is missing).
  * Every SQL statement used by the tested handlers is pulled out of
    index.js programmatically (template literals / quoted strings
    inside the handler bodies) and executed as-is.

What is SIMULATED (documented re-implementation, line-order faithful):
  * The JavaScript control flow around those statements: input
    validation, the remaining-quantity and batch-quantity checks,
    the reason requirement, and the transaction boundaries of
    better-sqlite3 `db.transaction()` (BEGIN / COMMIT / ROLLBACK on
    any thrown error).
  * Error messages are reproduced from index.js so rejection reasons
    can be asserted.
  * The user_version step at the end of database.js:
    `if (db.pragma('user_version') < 1) db.pragma('user_version = 1')`.

Run:  python3 tests/phase2a_inventory.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import re
import sqlite3
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")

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
# 1. Schema building from database.js (works for any revision of the file)
# ---------------------------------------------------------------------------

def build_schema(conn, database_js):
    """Execute the DDL of database.js against `conn`, in file order:
    every db.exec(`...`) block, then every conditional ADD COLUMN
    migration whose column is still missing, then the user_version
    step."""
    for block in re.findall(r"db\.exec\(`(.*?)`\s*\)", database_js, re.S):
        # Conditional ADD COLUMN migrations are db.exec blocks too, but
        # database.js only runs them when the column is missing; they
        # are applied by the PRAGMA pass below, not here.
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

    # user_version step (end of the NEW database.js only; older
    # revisions of the file do not contain it and must leave the
    # version at 0, exactly as the old app did).
    if "user_version" in database_js:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version < 1:
            conn.execute("PRAGMA user_version = 1")


def fresh_db(database_js=DATABASE_JS):
    conn = sqlite3.connect(":memory:")
    conn.isolation_level = None  # manual transaction control
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    build_schema(conn, database_js)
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


_RETURN_BLOCK = _section(
    INDEX_JS,
    "ipcMain.handle('purchases:return'",
    "ipcMain.handle('purchases:getReturnDetails'",
)
_DETAILS_BLOCK = _section(
    INDEX_JS,
    "ipcMain.handle('purchases:getReturnDetails'",
    "ipcMain.handle('inventory:adjust'",
)
_ADJUST_BLOCK = _section(
    INDEX_JS,
    "ipcMain.handle('inventory:adjust'",
    "ipcMain.handle('inventory:getCounts'",
)
_COUNTS_BLOCK = _section(
    INDEX_JS,
    "ipcMain.handle('inventory:getCounts'",
    "ipcMain.handle('inventory:getBatches'",
)

SQL = {
    # --- purchases:return ---
    "ret_get_purchase": _find_sql(_RETURN_BLOCK, "SELECT id, supplier_id FROM purchases"),
    "ret_insert_return": _find_sql(_RETURN_BLOCK, "INSERT INTO purchase_returns"),
    "ret_get_item": _find_sql(_RETURN_BLOCK, "FROM purchase_items", "medicine_name"),
    "ret_returned_qty": _find_sql(_RETURN_BLOCK, "returned_quantity", "purchase_return_items"),
    "ret_get_batch": _find_sql(_RETURN_BLOCK, "SELECT id, quantity FROM batches"),
    "ret_insert_item": _find_sql(_RETURN_BLOCK, "INSERT INTO purchase_return_items"),
    "ret_update_batch": _find_sql(_RETURN_BLOCK, "UPDATE batches", "quantity -"),
    "ret_update_total": _find_sql(_RETURN_BLOCK, "UPDATE purchase_returns", "total_refund"),
    # --- purchases:getReturnDetails ---
    "det_purchase": _find_sql(_DETAILS_BLOCK, "supplier_name"),
    "det_items": _find_sql(_DETAILS_BLOCK, "returnable_quantity"),
    # --- inventory:adjust / getCounts ---
    "adj_get_batch": _find_sql(_ADJUST_BLOCK, "medicine_name", "FROM batches"),
    "adj_insert_count": _find_sql(_ADJUST_BLOCK, "INSERT INTO inventory_counts"),
    "adj_update_batch": _find_sql(_ADJUST_BLOCK, "UPDATE batches", "SET quantity = ?"),
    "counts_list": _find_sql(_COUNTS_BLOCK, "FROM inventory_counts"),
}


# ---------------------------------------------------------------------------
# 3. Simulated handlers (control flow mirrors index.js)
# ---------------------------------------------------------------------------

class HandlerError(Exception):
    pass


def _is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def purchase_return(conn, data):
    if (
        not isinstance(data, dict)
        or not _is_int(data.get("purchaseId"))
        or data["purchaseId"] < 1
        or not isinstance(data.get("items"), list)
        or len(data["items"]) == 0
    ):
        raise HandlerError("بيانات مرتجع الشراء غير صحيحة")

    conn.execute("BEGIN")
    try:
        purchase = conn.execute(
            SQL["ret_get_purchase"], (data["purchaseId"],)
        ).fetchone()
        if purchase is None:
            raise HandlerError("فاتورة الشراء غير موجودة")

        returned_ids = set()
        total_refund = 0.0

        reason = data.get("reason")
        reason = reason.strip() if isinstance(reason, str) else None
        cur = conn.execute(
            SQL["ret_insert_return"], (data["purchaseId"], reason or None)
        )
        return_id = cur.lastrowid

        for item in data["items"]:
            if (
                not isinstance(item, dict)
                or not _is_int(item.get("purchaseItemId"))
                or item["purchaseItemId"] < 1
                or not _is_int(item.get("quantity"))
                or item["quantity"] < 1
                or item["purchaseItemId"] in returned_ids
            ):
                raise HandlerError("بيانات صنف مرتجع الشراء غير صحيحة أو مكررة")
            returned_ids.add(item["purchaseItemId"])

            purchase_item = conn.execute(
                SQL["ret_get_item"], (item["purchaseItemId"], data["purchaseId"])
            ).fetchone()
            if purchase_item is None:
                raise HandlerError("الصنف غير موجود في فاتورة الشراء")

            returned_qty = conn.execute(
                SQL["ret_returned_qty"], (purchase_item["id"],)
            ).fetchone()["returned_quantity"]
            remaining = purchase_item["quantity"] - returned_qty

            if item["quantity"] > remaining:
                raise HandlerError(
                    f"الكمية المرتجعة أكبر من الكمية المتبقية من {purchase_item['medicine_name']}"
                )

            batch = conn.execute(
                SQL["ret_get_batch"], (purchase_item["batch_id"],)
            ).fetchone()
            if batch is None:
                raise HandlerError("تشغيلة الصنف غير موجودة")

            if item["quantity"] > batch["quantity"]:
                raise HandlerError(
                    f"لا يمكن إرجاع {item['quantity']} من {purchase_item['medicine_name']} للمورد: "
                    f"كمية التشغيلة الحالية {batch['quantity']} فقط، ولا يمكن إرجاع ما تم بيعه أو صرفه"
                )

            cur = conn.execute(
                SQL["ret_update_batch"],
                (item["quantity"], purchase_item["batch_id"], item["quantity"]),
            )
            if cur.rowcount != 1:
                raise HandlerError("تعذر خصم الكمية من التشغيلة")

            line_total = item["quantity"] * purchase_item["purchase_price"]
            conn.execute(
                SQL["ret_insert_item"],
                (
                    return_id,
                    purchase_item["id"],
                    purchase_item["batch_id"],
                    item["quantity"],
                    purchase_item["purchase_price"],
                    line_total,
                ),
            )
            total_refund += line_total

        # 2.14.13: purchases here are fully paid (legacy heal),
        # so the return split is all cash, no due offset.
        conn.execute(
            SQL["ret_update_total"],
            (total_refund, 0, total_refund, return_id),
        )
        conn.execute("COMMIT")
        return {"success": True, "returnId": return_id, "totalRefund": total_refund}
    except Exception:
        conn.execute("ROLLBACK")
        raise


def purchase_return_details(conn, purchase_id):
    if not _is_int(purchase_id) or purchase_id < 1:
        raise HandlerError("رقم الفاتورة غير صحيح")
    purchase = conn.execute(SQL["det_purchase"], (purchase_id,)).fetchone()
    if purchase is None:
        raise HandlerError("فاتورة الشراء غير موجودة")
    items = conn.execute(SQL["det_items"], (purchase_id,)).fetchall()
    return {"purchase": purchase, "items": items}


def inventory_adjust(conn, data):
    if (
        not isinstance(data, dict)
        or not _is_int(data.get("batchId"))
        or data["batchId"] < 1
        or not _is_int(data.get("countedQuantity"))
        or data["countedQuantity"] < 0
    ):
        raise HandlerError("بيانات الجرد غير صحيحة")

    reason = data.get("reason")
    reason = reason.strip() if isinstance(reason, str) else ""

    conn.execute("BEGIN")
    try:
        batch = conn.execute(SQL["adj_get_batch"], (data["batchId"],)).fetchone()
        if batch is None:
            raise HandlerError("التشغيلة غير موجودة")

        system_quantity = batch["quantity"]
        difference = data["countedQuantity"] - system_quantity

        if difference != 0 and not reason:
            raise HandlerError(
                "سبب التسوية مطلوب عند وجود فرق بين العدد الفعلي وكمية النظام"
            )

        cur = conn.execute(
            SQL["adj_insert_count"],
            (
                batch["medicine_id"],
                batch["id"],
                data["countedQuantity"],
                system_quantity,
                difference,
                reason or None,
            ),
        )
        count_id = cur.lastrowid

        cur = conn.execute(
            SQL["adj_update_batch"], (data["countedQuantity"], batch["id"])
        )
        if cur.rowcount != 1:
            raise HandlerError("تعذر تحديث كمية التشغيلة")

        conn.execute("COMMIT")
        return {
            "success": True,
            "countId": count_id,
            "medicineName": batch["medicine_name"],
            "systemQuantity": system_quantity,
            "countedQuantity": data["countedQuantity"],
            "difference": difference,
        }
    except Exception:
        conn.execute("ROLLBACK")
        raise


def expect_reject(name, fn, needle):
    try:
        fn()
    except HandlerError as e:
        check(name, needle in str(e), f"(message: {e})")
        return
    check(name, False, "(no error raised)")


# ---------------------------------------------------------------------------
# 4. Fixtures
# ---------------------------------------------------------------------------

def make_purchase(conn, qty, price, sell_price=20.0):
    """Insert one medicine/batch/purchase/purchase_item fixture and
    return (medicine_id, batch_id, purchase_id, purchase_item_id)."""
    cur = conn.execute(
        "INSERT INTO medicines (name, barcode, selling_price, min_stock) "
        "VALUES ('Panadol', NULL, ?, 10)",
        (sell_price,),
    )
    medicine_id = cur.lastrowid
    cur = conn.execute(
        "INSERT INTO batches (medicine_id, batch_number, quantity, "
        "purchase_price, selling_price, expiry_date) "
        "VALUES (?, 'B-1', ?, ?, ?, '2028-01-01')",
        (medicine_id, qty, price, sell_price),
    )
    batch_id = cur.lastrowid
    cur = conn.execute(
        "INSERT INTO purchases (supplier_id, total) VALUES (1, ?)",
        (qty * price,),
    )
    purchase_id = cur.lastrowid
    cur = conn.execute(
        "INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, "
        "quantity, purchase_price, selling_price, expiry_date) "
        "VALUES (?, ?, ?, ?, ?, ?, '2028-01-01')",
        (purchase_id, medicine_id, batch_id, qty, price, sell_price),
    )
    return medicine_id, batch_id, purchase_id, cur.lastrowid


def batch_qty(conn, batch_id):
    return conn.execute(
        "SELECT quantity FROM batches WHERE id = ?", (batch_id,)
    ).fetchone()[0]


# ---------------------------------------------------------------------------
# 5. Tests — A) indexes & versioning on a fresh database
# ---------------------------------------------------------------------------

print("== A) Fresh database: indexes, new tables, user_version ==")
conn = fresh_db()
conn.execute("INSERT INTO suppliers (name) VALUES ('مورد تجريبي')")

version = conn.execute("PRAGMA user_version").fetchone()[0]
check("user_version is 2 on a fresh database", version == 2, f"(got {version})")

index_names = {
    row[0]
    for row in conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'index'"
    )
}
for idx in [
    "idx_batches_medicine_expiry",
    "idx_sale_items_sale",
    "idx_purchase_items_purchase",
    "idx_sale_item_batches_sale_item",
    "idx_expenses_created",
    "idx_purchase_returns_purchase",
    "idx_purchase_return_items_purchase_item",
    "idx_inventory_counts_batch",
]:
    check(f"index exists: {idx}", idx in index_names)

table_names = {
    row[0]
    for row in conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table'"
    )
}
for tbl in ["purchase_returns", "purchase_return_items", "inventory_counts"]:
    check(f"table exists: {tbl}", tbl in table_names)

# ---------------------------------------------------------------------------
# 6. Tests — C) purchase returns
# ---------------------------------------------------------------------------

print("== C) Purchase returns ==")
med_id, batch_id, purchase_id, item_id = make_purchase(conn, 100, 12.0)

details = purchase_return_details(conn, purchase_id)
it = details["items"][0]
check(
    "details before any return: purchased/returned/remaining/batch/returnable = 100/0/100/100/100",
    (
        it["purchased_quantity"],
        it["returned_quantity"],
        it["remaining_quantity"],
        it["batch_quantity"],
        it["returnable_quantity"],
    )
    == (100, 0, 100, 100, 100),
    f"(got {tuple(it[k] for k in ('purchased_quantity','returned_quantity','remaining_quantity','batch_quantity','returnable_quantity'))})",
)

result = purchase_return(
    conn,
    {
        "purchaseId": purchase_id,
        "items": [{"purchaseItemId": item_id, "quantity": 30}],
        "reason": "قرب انتهاء الصلاحية",
    },
)
check("partial return of 30 succeeds", result["success"] is True)
check(
    "partial return refund = 30 x 12 = 360",
    result["totalRefund"] == 360.0,
    f"(got {result['totalRefund']})",
)
check(
    "batch quantity deducted: 100 -> 70",
    batch_qty(conn, batch_id) == 70,
    f"(got {batch_qty(conn, batch_id)})",
)

details = purchase_return_details(conn, purchase_id)
it = details["items"][0]
check(
    "details after return: returned/remaining/returnable = 30/70/70",
    (it["returned_quantity"], it["remaining_quantity"], it["returnable_quantity"])
    == (30, 70, 70),
    f"(got {it['returned_quantity']}/{it['remaining_quantity']}/{it['returnable_quantity']})",
)

returns_before = conn.execute(
    "SELECT COUNT(*) FROM purchase_returns"
).fetchone()[0]
expect_reject(
    "returning 80 > remaining 70 is rejected",
    lambda: purchase_return(
        conn,
        {
            "purchaseId": purchase_id,
            "items": [{"purchaseItemId": item_id, "quantity": 80}],
        },
    ),
    "أكبر من الكمية المتبقية",
)
check(
    "rejected return left no return record (rollback)",
    conn.execute("SELECT COUNT(*) FROM purchase_returns").fetchone()[0]
    == returns_before,
)
check(
    "rejected return did not touch the batch (still 70)",
    batch_qty(conn, batch_id) == 70,
)

# Second purchase whose stock was partially SOLD: batch drops to 20 of 50.
med2, batch2, purchase2, item2 = make_purchase(conn, 50, 10.0)
conn.execute("UPDATE batches SET quantity = 20 WHERE id = ?", (batch2,))

expect_reject(
    "returning 30 when only 20 remain in batch (rest sold) is rejected",
    lambda: purchase_return(
        conn,
        {
            "purchaseId": purchase2,
            "items": [{"purchaseItemId": item2, "quantity": 30}],
        },
    ),
    "لا يمكن إرجاع",
)
check(
    "sold-stock rejection did not touch the batch (still 20)",
    batch_qty(conn, batch2) == 20,
)

result = purchase_return(
    conn,
    {
        "purchaseId": purchase2,
        "items": [{"purchaseItemId": item2, "quantity": 20}],
    },
)
check(
    "returning the 20 still in stock succeeds, refund = 20 x 10 = 200",
    result["success"] is True and result["totalRefund"] == 200.0,
    f"(got {result})",
)
check("batch emptied: 20 -> 0", batch_qty(conn, batch2) == 0)

details = purchase_return_details(conn, purchase2)
it = details["items"][0]
check(
    "details: returned/remaining/batch/returnable = 20/30/0/0",
    (
        it["returned_quantity"],
        it["remaining_quantity"],
        it["batch_quantity"],
        it["returnable_quantity"],
    )
    == (20, 30, 0, 0),
    f"(got {it['returned_quantity']}/{it['remaining_quantity']}/{it['batch_quantity']}/{it['returnable_quantity']})",
)

expect_reject(
    "return for a non-existent purchase is rejected",
    lambda: purchase_return(
        conn,
        {"purchaseId": 9999, "items": [{"purchaseItemId": item_id, "quantity": 1}]},
    ),
    "فاتورة الشراء غير موجودة",
)

# ---------------------------------------------------------------------------
# 7. Tests — D) inventory counts / adjustments (batch A currently holds 70)
# ---------------------------------------------------------------------------

print("== D) Inventory counts ==")
result = inventory_adjust(
    conn, {"batchId": batch_id, "countedQuantity": 75, "reason": "جرد دوري"}
)
check(
    "surplus count: system 70 -> counted 75, difference +5",
    result["systemQuantity"] == 70
    and result["countedQuantity"] == 75
    and result["difference"] == 5,
    f"(got {result})",
)
check("batch adjusted to counted quantity (75)", batch_qty(conn, batch_id) == 75)

result = inventory_adjust(
    conn, {"batchId": batch_id, "countedQuantity": 72, "reason": "كسر"}
)
check(
    "deficit count: system 75 -> counted 72, difference -3",
    result["difference"] == -3,
    f"(got {result})",
)
check("batch adjusted down (72)", batch_qty(conn, batch_id) == 72)

expect_reject(
    "difference without a reason is rejected",
    lambda: inventory_adjust(
        conn, {"batchId": batch_id, "countedQuantity": 70, "reason": ""}
    ),
    "سبب التسوية مطلوب",
)
check(
    "rejected count did not touch the batch (still 72)",
    batch_qty(conn, batch_id) == 72,
)

result = inventory_adjust(
    conn, {"batchId": batch_id, "countedQuantity": 72, "reason": ""}
)
check(
    "no-difference count without reason succeeds, difference 0",
    result["success"] is True and result["difference"] == 0,
)

expect_reject(
    "negative counted quantity is rejected",
    lambda: inventory_adjust(
        conn, {"batchId": batch_id, "countedQuantity": -1, "reason": "x"}
    ),
    "بيانات الجرد غير صحيحة",
)

counts = conn.execute(SQL["counts_list"]).fetchall()
check(
    "counts log holds the 3 successful counts, newest first",
    len(counts) == 3 and counts[0]["difference"] == 0,
    f"(got {len(counts)} rows)",
)
check(
    "count rows store system/counted/difference correctly (oldest = 70/75/+5)",
    (
        counts[-1]["system_quantity"],
        counts[-1]["counted_quantity"],
        counts[-1]["difference"],
    )
    == (70, 75, 5),
    f"(got {counts[-1]['system_quantity']}/{counts[-1]['counted_quantity']}/{counts[-1]['difference']})",
)

# ---------------------------------------------------------------------------
# 8. Tests — B) migration of a pre-Phase-2A (baseline) database
# ---------------------------------------------------------------------------

print("== B) Migration from baseline-before-phase1 schema ==")
old_database_js = subprocess.run(
    ["git", "show", "baseline-before-phase1:database.js"],
    cwd=REPO,
    capture_output=True,
    text=True,
    check=True,
).stdout

old = fresh_db(old_database_js)
old_version = old.execute("PRAGMA user_version").fetchone()[0]
check(
    "baseline database starts at user_version 0",
    old_version == 0,
    f"(got {old_version})",
)

old.execute("INSERT INTO suppliers (name) VALUES ('مورد قديم')")
cur = old.execute(
    "INSERT INTO medicines (name, barcode, selling_price, min_stock) "
    "VALUES ('دواء قديم', '111', 25.0, 5)"
)
old_med = cur.lastrowid
cur = old.execute(
    "INSERT INTO batches (medicine_id, batch_number, quantity, "
    "purchase_price, selling_price, expiry_date) "
    "VALUES (?, 'OLD-1', 40, 15.0, 25.0, '2027-06-01')",
    (old_med,),
)
old_batch = cur.lastrowid
cur = old.execute(
    "INSERT INTO purchases (supplier_id, total) VALUES (1, 600.0)"
)
old_purchase = cur.lastrowid
old.execute(
    "INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, "
    "quantity, purchase_price, selling_price, expiry_date) "
    "VALUES (?, ?, ?, 40, 15.0, 25.0, '2027-06-01')",
    (old_purchase, old_med, old_batch),
)
cur = old.execute("INSERT INTO sales (total) VALUES (50.0)")
old_sale = cur.lastrowid
old.execute(
    "INSERT INTO sale_items (sale_id, medicine_id, medicine_name, quantity, "
    "unit_price, line_total) VALUES (?, ?, 'دواء قديم', 2, 25.0, 50.0)",
    (old_sale, old_med),
)

# Upgrade: run the NEW database.js logic over the old database.
build_schema(old, DATABASE_JS)

new_version = old.execute("PRAGMA user_version").fetchone()[0]
check(
    "user_version upgraded to 1",
    new_version == 1,
    f"(got {new_version})",
)

med_cols = [row[1] for row in old.execute("PRAGMA table_info(medicines)")]
check("is_archived column added by migration", "is_archived" in med_cols)
row = old.execute(
    "SELECT name, is_archived FROM medicines WHERE id = ?", (old_med,)
).fetchone()
check(
    "existing medicine survived with is_archived = 0",
    row["name"] == "دواء قديم" and row["is_archived"] == 0,
    f"(got {tuple(row)})",
)
check(
    "existing batch quantity survived (40)",
    batch_qty(old, old_batch) == 40,
)
check(
    "existing purchase item survived (quantity 40)",
    old.execute(
        "SELECT quantity FROM purchase_items WHERE purchase_id = ?",
        (old_purchase,),
    ).fetchone()[0]
    == 40,
)
check(
    "existing sale survived (total 50)",
    old.execute("SELECT total FROM sales WHERE id = ?", (old_sale,)).fetchone()[0]
    == 50.0,
)

old_tables = {
    r[0]
    for r in old.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
}
check(
    "new tables created on migrated database",
    {"purchase_returns", "purchase_return_items", "inventory_counts"}
    <= old_tables,
)
old_indexes = {
    r[0]
    for r in old.execute("SELECT name FROM sqlite_master WHERE type = 'index'")
}
check(
    "performance indexes created on migrated database",
    {
        "idx_batches_medicine_expiry",
        "idx_sale_items_sale",
        "idx_purchase_items_purchase",
        "idx_sale_item_batches_sale_item",
        "idx_expenses_created",
    }
    <= old_indexes,
)

# Migrated database is fully usable by the new handlers.
result = purchase_return(
    old,
    {
        "purchaseId": old_purchase,
        "items": [
            {
                "purchaseItemId": old.execute(
                    "SELECT id FROM purchase_items WHERE purchase_id = ?",
                    (old_purchase,),
                ).fetchone()[0],
                "quantity": 5,
            }
        ],
    },
)
check(
    "purchase return works on migrated database (refund 5 x 15 = 75, batch 40 -> 35)",
    result["totalRefund"] == 75.0 and batch_qty(old, old_batch) == 35,
    f"(got {result}, batch {batch_qty(old, old_batch)})",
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
