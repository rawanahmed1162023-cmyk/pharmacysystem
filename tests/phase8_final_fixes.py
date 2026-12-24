#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 8 — Final fixes battery (adversarial-review batch, v1.2.0)
================================================================

Covers, numerically wherever the behaviour is numeric:

  1. Sale-return refund split by the ORIGINAL payment means,
     stored on sale_returns (cash_refund / card_refund /
     deferred_credit): a card invoice's return leaves the drawer
     untouched; a mixed invoice splits cumulatively; a deferred
     return AFTER full payment comes back as cash (no negative
     balance); a deferred return BEFORE payment reduces the debt.
  2. Customer balances read the STORED deferred_credit (the
     getAll/statement SQL is the extracted production SQL).
  3. Top-medicines / movement revenue is discount-factored, so a
     discounted sale's per-medicine profit matches the profit
     report, and a full return unwinds it to exactly zero.
  4. Inventory-count adjustment VALUE joins the profit report.
  5. Profit expenses come from cashbox movements: an old expense
     edited/deleted today counts in TODAY's period (treasury
     timing), not in its original period.
  6. Restore accepts a migratable old backup (missing sales money
     columns, missing customers tables) and still rejects a
     pre-users backup (no users table) with its own message.
  7. Price rounding (medicines add/import), the 1e9 price cap,
     payment-split pinning to the net, purchase-return rounding.
  8. Login lockout: an expired lock resets the failure counter.
  9. Settings caps (expiry_alert_days / low_stock_default).
 10. New lifecycles: supplier/medicine/user/batch updates exist
     with owner guards and audits (handler SQL extracted and
     executed verbatim), suppliers:add is audited, and the
     customer-name snapshot survives a later rename.
 11. Static checks for the local-time display helper and the UI
     labels of this batch, plus the USER_GUIDE corrections.
 12. The real-database.js backfill of the split columns
     (tests/phase8_backfill_node.js, run when better-sqlite3 is
     resolvable).

Behavioural sections drive the mega harness Sim (production SQL
extracted verbatim + mirrored control flow, updated for this
batch) against a fresh database.

Run:  python3 tests/phase8_final_fixes.py
Exit code 0 = every check passed, 1 = at least one failure.
"""

import os
import re
import sqlite3
import subprocess
import sys
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE / "mega"))

from harness import *  # noqa: E402,F401,F403
from harness import SimError  # noqa: E402

INDEX_JS = (ROOT / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD_JS = (ROOT / "preload.js").read_text(encoding="utf-8")
USER_GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")

checks = Checks("phase8_final_fixes")


def handler_block(source, channel):
    start = source.index(f"ipcMain.handle('{channel}'")
    nxt = source.find("ipcMain.handle('", start + 10)
    return source[start:nxt if nxt != -1 else len(source)]


def find_update_sql(block, table):
    m = re.search(
        r"`(\s*UPDATE\s+" + table + r"\b.*?)`", block, re.S
    )
    assert m, f"UPDATE {table} not found in handler block"
    return " ".join(m.group(1).split())


def cashbox_rows(conn, source, reference_id):
    return conn.execute(
        "SELECT direction, amount FROM cashbox_transactions"
        " WHERE source = ? AND reference_id = ? ORDER BY id",
        (source, reference_id),
    ).fetchall()


def split_row(conn, return_id):
    return conn.execute(
        "SELECT cash_refund, card_refund, deferred_credit"
        " FROM sale_returns WHERE id = ?",
        (return_id,),
    ).fetchone()


def customer_balance(conn, customer_id):
    row = next(
        r for r in sim_customers(conn) if r["id"] == customer_id
    )
    return row["balance"]


def sim_customers(conn):
    return conn.execute(SQL_CUST_GETALL).fetchall()


# The customers:getAll SQL is extracted from production (the same
# query the Sim executes), so balances below are production SQL.
SQL_CUST_GETALL = None  # filled after harness import below


# ---------------------------------------------------------------------------
# Setup
# ---------------------------------------------------------------------------

sim, model = fresh_owner_sim()
conn = sim.conn
SQL_CUST_GETALL = SQL["cust_getall"]

supplier = sim.suppliers_add({"name": "مورد المرحلة 8"})["id"]
checks.check(
    "suppliers:add writes a supplier_add audit entry",
    conn.execute(
        "SELECT COUNT(*) c FROM audit_log WHERE action = 'supplier_add'"
        " AND entity_id = ?",
        (supplier,),
    ).fetchone()["c"] == 1,
)

med_a = sim.medicines_add(
    {"name": "دواء أ", "barcode": "A8", "selling_price": 100,
     "min_stock": 0}
)["id"]
med_b = sim.medicines_add(
    {"name": "دواء ب", "barcode": "B8", "selling_price": 50,
     "min_stock": 0}
)["id"]
model.add_medicine(med_a, 100, 0)
model.add_medicine(med_b, 50, 0)

today = date.fromisoformat(sim.today)
fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731

_, _, batches_a, _ = do_purchase(sim, model, supplier, [
    {"medicineId": med_a, "quantity": 20, "batchNumber": "A-8",
     "expiryDate": fut(90), "purchasePrice": 60, "sellingPrice": 100},
])
_, _, batches_b, _ = do_purchase(sim, model, supplier, [
    {"medicineId": med_b, "quantity": 20, "batchNumber": "B-8",
     "expiryDate": fut(90), "purchasePrice": 20, "sellingPrice": 50},
])
batch_a, batch_b = batches_a[0], batches_b[0]


def sale_and_return_id(sale_id, index=0):
    det = sim.sales_get_return_details(sale_id)
    return det["items"][index]["id"]


# ---------------------------------------------------------------------------
# 1. Card invoice return: the drawer does not move
# ---------------------------------------------------------------------------

print("== 1. Return split: card invoice ==")

balance_before = sim.treasury_get_summary()["balance"]
sale1 = sim.sales_complete({
    "items": [{"id": med_a, "quantity": 2}],
    "paidCash": 0, "paidCard": 200,
})
ret1 = sim.sales_return({
    "saleId": sale1["saleId"],
    "items": [{"saleItemId": sale_and_return_id(sale1["saleId"]),
               "quantity": 1}],
})
checks.money("card return: total refund 100", ret1["totalRefund"], 100)
checks.money("card return: cardRefund 100", ret1["cardRefund"], 100)
checks.money("card return: cashRefund 0", ret1["cashRefund"], 0)
checks.eq(
    "card return: no cashbox movement at all",
    len(cashbox_rows(conn, "sale_return", ret1["returnId"])), 0,
)
checks.money(
    "card return: drawer balance unchanged",
    sim.treasury_get_summary()["balance"], balance_before,
)
row = split_row(conn, ret1["returnId"])
checks.check(
    "card return: stored split is cash 0 / card 100 / deferred 0",
    abs(row["cash_refund"]) < 1e-9 and abs(row["card_refund"] - 100) < 1e-9
    and abs(row["deferred_credit"]) < 1e-9,
    str(dict(row)),
)

print("== 1b. Return split: mixed cash/card invoice ==")

sale2 = sim.sales_complete({
    "items": [{"id": med_a, "quantity": 2}],
    "paidCash": 120, "paidCard": 80,
})
item2 = sale_and_return_id(sale2["saleId"])
ret2a = sim.sales_return({
    "saleId": sale2["saleId"],
    "items": [{"saleItemId": item2, "quantity": 1}],
})
checks.money("mixed return 1: cash 60", ret2a["cashRefund"], 60)
checks.money("mixed return 1: card 40", ret2a["cardRefund"], 40)
rows = cashbox_rows(conn, "sale_return", ret2a["returnId"])
checks.check(
    "mixed return 1: drawer out is the cash part only (60)",
    len(rows) == 1 and rows[0]["direction"] == "out"
    and abs(rows[0]["amount"] - 60) < 1e-9,
    str([dict(r) for r in rows]),
)
ret2b = sim.sales_return({
    "saleId": sale2["saleId"],
    "items": [{"saleItemId": item2, "quantity": 1}],
})
checks.money("mixed return 2: cash 60 again", ret2b["cashRefund"], 60)
checks.money("mixed return 2: card 40 again", ret2b["cardRefund"], 40)
totals = conn.execute(
    "SELECT SUM(cash_refund) c, SUM(card_refund) k FROM sale_returns"
    " WHERE sale_id = ?",
    (sale2["saleId"],),
).fetchone()
checks.check(
    "mixed invoice fully returned: splits sum to the original means",
    abs(totals["c"] - 120) < 1e-9 and abs(totals["k"] - 80) < 1e-9,
    str(dict(totals)),
)

# ---------------------------------------------------------------------------
# 2/3. Deferred returns: after full payment vs before payment
# ---------------------------------------------------------------------------

print("== 2. Deferred return AFTER full payment comes back as cash ==")

cust1 = sim.customers_add({"name": "عميل سدد"})["id"]
sale3 = sim.sales_complete({
    "items": [{"id": med_b, "quantity": 2}],
    "customerId": cust1, "paidCash": 0, "paidDeferred": 100,
})
checks.money(
    "deferred sale: balance 100", customer_balance(conn, cust1), 100
)
sim.customers_record_payment({"customerId": cust1, "amount": 100})
checks.money(
    "after full payment: balance 0", customer_balance(conn, cust1), 0
)
ret3 = sim.sales_return({
    "saleId": sale3["saleId"],
    "items": [{"saleItemId": sale_and_return_id(sale3["saleId"]),
               "quantity": 1}],
})
checks.money("return after payment: deferredRefund 0",
             ret3["deferredRefund"], 0)
checks.money("return after payment: cashRefund 50 (excess is cash)",
             ret3["cashRefund"], 50)
rows = cashbox_rows(conn, "sale_return", ret3["returnId"])
checks.check(
    "return after payment: drawer out 50",
    len(rows) == 1 and abs(rows[0]["amount"] - 50) < 1e-9,
)
checks.money(
    "return after payment: balance stays 0 (never negative)",
    customer_balance(conn, cust1), 0,
)

print("== 3. Deferred return BEFORE payment reduces the debt ==")

cust2 = sim.customers_add({"name": "عميل لم يسدد"})["id"]
sale4 = sim.sales_complete({
    "items": [{"id": med_b, "quantity": 2}],
    "customerId": cust2, "paidCash": 0, "paidDeferred": 100,
})
ret4 = sim.sales_return({
    "saleId": sale4["saleId"],
    "items": [{"saleItemId": sale_and_return_id(sale4["saleId"]),
               "quantity": 1}],
})
checks.money("return before payment: deferredRefund 50",
             ret4["deferredRefund"], 50)
checks.money("return before payment: cashRefund 0",
             ret4["cashRefund"], 0)
checks.eq(
    "return before payment: no drawer movement",
    len(cashbox_rows(conn, "sale_return", ret4["returnId"])), 0,
)
checks.money(
    "return before payment: balance reduced to 50",
    customer_balance(conn, cust2), 50,
)
stmt = sim.customers_get_statement({"customerId": cust2})
checks.money(
    "statement agrees: balance 50 from stored credits",
    stmt["balance"], 50,
)
checks.money(
    "statement totals: return credits 50",
    stmt["totals"]["return_credits"], 50,
)

# ---------------------------------------------------------------------------
# 4. Top-medicines profit == profit report (discount + full return)
# ---------------------------------------------------------------------------

print("== 4. Discounted revenue in top medicines / profit ==")

med_e = sim.medicines_add(
    {"name": "دواء هـ", "barcode": "E8", "selling_price": 100,
     "min_stock": 0}
)["id"]
model.add_medicine(med_e, 100, 0)
do_purchase(sim, model, supplier, [
    {"medicineId": med_e, "quantity": 4, "batchNumber": "E-8",
     "expiryDate": fut(90), "purchasePrice": 60, "sellingPrice": 100},
])
profit_before = sim.reports_get_profit("all")
sale5 = sim.sales_complete({
    "items": [{"id": med_e, "quantity": 2}],
    "discount": 50, "paidCash": 150,
})
top = {
    r["medicine_id"]: r
    for r in sim.reports_top_medicines({"period": "all", "limit": 100})
}
checks.money(
    "top medicines: discounted revenue 150 (200 x 0.75)",
    top[med_e]["revenue"], 150,
)
checks.money(
    "top medicines: profit 30 matches the profit-report logic",
    top[med_e]["profit"], 30,
)
mv = sim.reports_medicine_movement(
    {"medicineId": med_e, "period": "all"}
)
checks.money("movement: net revenue 150", mv["revenue"], 150)
checks.eq("movement: net qty 2", mv["net_qty"], 2)

item5 = sale_and_return_id(sale5["saleId"])
sim.sales_return({
    "saleId": sale5["saleId"],
    "items": [{"saleItemId": item5, "quantity": 2}],
})
top = {
    r["medicine_id"]: r
    for r in sim.reports_top_medicines({"period": "all", "limit": 100})
}
checks.money(
    "after full return: top revenue 0", top[med_e]["revenue"], 0
)
checks.money(
    "after full return: top profit exactly 0", top[med_e]["profit"], 0
)
profit_after = sim.reports_get_profit("all")
checks.money(
    "after full return: profit-report gross back to its pre-sale value",
    profit_after["gross_profit"], profit_before["gross_profit"],
)
mv = sim.reports_medicine_movement(
    {"medicineId": med_e, "period": "all"}
)
checks.money("movement after return: returns value 150",
             mv["returns_value"], 150)
checks.money("movement after return: net revenue 0", mv["revenue"], 0)

# ---------------------------------------------------------------------------
# 5. Inventory adjustment value in profit
# ---------------------------------------------------------------------------

print("== 5. Inventory adjustment value in profit ==")

profit0 = sim.reports_get_profit("all")
checks.money(
    "adjustment starts at 0", profit0["total_inventory_adjustment"], 0
)
qty_e = conn.execute(
    "SELECT quantity FROM batches WHERE medicine_id = ?", (med_e,)
).fetchone()["quantity"]
batch_e = conn.execute(
    "SELECT id FROM batches WHERE medicine_id = ?", (med_e,)
).fetchone()["id"]
sim.inventory_adjust({
    "batchId": batch_e, "countedQuantity": qty_e - 3,
    "reason": "جرد المرحلة 8",
})
profit1 = sim.reports_get_profit("all")
checks.money(
    "shortage of 3 @ 60 = -180 adjustment",
    profit1["total_inventory_adjustment"], -180,
)
checks.money(
    "net profit moved by exactly the adjustment",
    profit1["net_profit"], profit0["net_profit"] - 180,
)
qty_b = conn.execute(
    "SELECT quantity FROM batches WHERE id = ?", (batch_b,)
).fetchone()["quantity"]
sim.inventory_adjust({
    "batchId": batch_b, "countedQuantity": qty_b + 2,
    "reason": "فائض جرد",
})
profit2 = sim.reports_get_profit("all")
checks.money(
    "surplus of 2 @ 20 offsets it: total adjustment -140",
    profit2["total_inventory_adjustment"], -140,
)

# ---------------------------------------------------------------------------
# 6. Profit expenses follow treasury timing
# ---------------------------------------------------------------------------

print("== 6. Profit expenses from cashbox movements ==")

base_month = sim.reports_get_profit("month")["total_expenses"]
base_all = sim.reports_get_profit("all")["total_expenses"]
exp = sim.expenses_add(
    {"title": "مصروف قديم", "amount": 100, "category": "تشغيل"}
)
exp_id = exp["id"]
conn.execute(
    "UPDATE expenses SET created_at = datetime('now', '-40 days')"
    " WHERE id = ?",
    (exp_id,),
)
conn.execute(
    "UPDATE cashbox_transactions SET created_at ="
    " datetime('now', '-40 days') WHERE source = 'expense'"
    " AND reference_id = ?",
    (exp_id,),
)
conn.commit()
month0 = sim.reports_get_profit("month")
all0 = sim.reports_get_profit("all")
checks.money(
    "backdated expense: this month unchanged (treasury timing)",
    month0["total_expenses"], base_month,
)
checks.money(
    "backdated expense: all-time carries its 100",
    all0["total_expenses"], base_all + 100,
)

sim.expenses_update({
    "id": exp_id, "title": "مصروف قديم", "amount": 130,
    "category": "تشغيل", "notes": "",
})
month1 = sim.reports_get_profit("month")
all1 = sim.reports_get_profit("all")
checks.money(
    "editing it today puts the +30 difference in THIS month",
    month1["total_expenses"], base_month + 30,
)
checks.money(
    "all-time expenses now carry the new amount (+130 total)",
    all1["total_expenses"], base_all + 130,
)
sim.expenses_delete(exp_id)
month2 = sim.reports_get_profit("month")
all2 = sim.reports_get_profit("all")
checks.money(
    "deleting it today reverses 130 in THIS month",
    month2["total_expenses"], base_month + 30 - 130,
)
checks.money(
    "all-time expenses back to the pre-expense baseline",
    all2["total_expenses"], base_all,
)

# ---------------------------------------------------------------------------
# 7. Rounding, caps, pinning, purchase-return rounding
# ---------------------------------------------------------------------------

print("== 7. Numbers: rounding / caps / pinning ==")

med_r = sim.medicines_add(
    {"name": "دواء تقريب", "selling_price": 10.015, "min_stock": 0}
)["id"]
stored_price = conn.execute(
    "SELECT selling_price FROM medicines WHERE id = ?", (med_r,)
).fetchone()["selling_price"]
checks.money("medicines:add rounds 10.015 to 10.02", stored_price, 10.02)
checks.raises(
    "medicines:add refuses a price above 1e9",
    sim.medicines_add,
    {"name": "دواء عبثي", "selling_price": 1000000001, "min_stock": 0},
)
# Part 4 (2.19.10): imported purchase price with >2 decimals is a
# row error, never silently rounded; corrected row then imports.
imp_bad = sim.medicines_import([
    {"name": "دواء مستورد", "barcode": "IMP8",
     "selling_price": "20.015", "purchase_price": "7.777"},
])
checks.eq("import rejects >2dp purchase price row",
          imp_bad["inserted"], 0)
checks.check(
    "import row error names two decimals",
    len(imp_bad["errors"]) == 1
    and "خانتين عشريتين" in imp_bad["errors"][0]["reason"],
    str(imp_bad),
)
imp = sim.medicines_import([
    {"name": "دواء مستورد", "barcode": "IMP8",
     "selling_price": "20.015", "purchase_price": "7.77"},
])
checks.eq("import accepts the corrected row", imp["inserted"], 1)
imp_price = conn.execute(
    "SELECT selling_price FROM medicines WHERE barcode = 'IMP8'"
).fetchone()["selling_price"]
checks.money("import rounds 20.015 to 20.02", imp_price, 20.02)
checks.raises(
    "purchases refuse a price above 1e9",
    sim.purchases_complete,
    {"supplierId": supplier, "items": [
        {"medicineId": med_b, "quantity": 1, "batchNumber": "CAP",
         "expiryDate": fut(30), "purchasePrice": 2000000000,
         "sellingPrice": 50},
    ]},
)

sale_pin = sim.sales_complete({
    "items": [{"id": med_b, "quantity": 3}],
    "paidCash": 50.336, "paidCard": 99.666,
})
pin_row = conn.execute(
    "SELECT paid_cash, paid_card FROM sales WHERE id = ?",
    (sale_pin["saleId"],),
).fetchone()
checks.check(
    "split pinned: components sum to the net 150.00 exactly",
    abs(pin_row["paid_cash"] + pin_row["paid_card"] - 150) < 1e-9,
    str(dict(pin_row)),
)
checks.money("split pinned: card kept at its rounded 99.67",
             pin_row["paid_card"], 99.67)
checks.money("split pinned: cash absorbed the phantom cent (50.33)",
             pin_row["paid_cash"], 50.33)

print("== 7b. Purchase-return rounding on a legacy price ==")

legacy_batch = sim.seed_batch(med_b, "LEGACY-8", 10, 10.005, 50, fut(60))
legacy_purchase = conn.execute(
    "INSERT INTO purchases (supplier_id, total, created_at)"
    " VALUES (?, 100.05, CURRENT_TIMESTAMP)",
    (supplier,),
).lastrowid
legacy_item = conn.execute(
    "INSERT INTO purchase_items (purchase_id, medicine_id, batch_id,"
    " quantity, purchase_price, selling_price, expiry_date)"
    " VALUES (?, ?, ?, 10, 10.005, 50, ?)",
    (legacy_purchase, med_b, legacy_batch, fut(60)),
).lastrowid
conn.commit()
pret = sim.purchases_return({
    "purchaseId": legacy_purchase,
    "items": [{"purchaseItemId": legacy_item, "quantity": 3}],
})
checks.money(
    "purchase return of 3 x 10.005 refunds 30.02 (rounded)",
    pret["totalRefund"], 30.02,
)
line = conn.execute(
    "SELECT line_total FROM purchase_return_items"
    " WHERE purchase_return_id = ?",
    (pret["returnId"],),
).fetchone()
checks.money("purchase return line stored rounded", line["line_total"], 30.02)
rows = cashbox_rows(conn, "purchase_return", pret["returnId"])
checks.check(
    "purchase return cashbox-in equals the rounded total",
    len(rows) == 1 and abs(rows[0]["amount"] - 30.02) < 1e-9,
)

# ---------------------------------------------------------------------------
# 8. Lockout after an expired lock + settings caps
# ---------------------------------------------------------------------------

print("== 8. Lockout reset / settings caps ==")

shift_user = sim.users_create({
    "username": "shift8", "displayName": "وردية 8",
    "password": "shiftpass8", "role": "morning",
})
sim.logout()
import time as _time

past_ms = int(_time.time() * 1000) - 60_000
conn.execute(
    "INSERT INTO settings (key, value) VALUES (?, ?)"
    " ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ("login_lock:250352f3a46748cef48f8f05a03efe28e32fedb178c2d853d9ec7b5f6e41a621",
     '{"failures": 10, "lockedUntil": ' + str(past_ms) + "}"),
)
conn.commit()
try:
    sim.login({"username": "shift8", "password": "wrong-password"})
    checks.check("wrong password after expired lock is refused", False)
except SimError as error:
    checks.check(
        "expired lock: first wrong attempt is a normal failure, not a lockout",
        "غير صحيحة" in str(error) and "انتظر" not in str(error),
        str(error),
    )
lock_state = conn.execute(
    "SELECT value FROM settings WHERE key = 'login_lock:250352f3a46748cef48f8f05a03efe28e32fedb178c2d853d9ec7b5f6e41a621'"
).fetchone()
checks.check(
    "expired lock: daily failure counter continues at 11",
    lock_state is not None and '"failures": 11' in lock_state["value"],
    str(lock_state),
)
sim.login({"username": "shift8", "password": "shiftpass8"})
checks.check(
    "correct password logs in right after (no phantom lock)",
    sim.current_user is not None
    and sim.current_user["username"] == "shift8",
)
sim.logout()
sim.login({"username": "owner", "password": "ownerpass123"})

checks.raises(
    "settings: expiry_alert_days above 3650 refused",
    sim.settings_update, {"expiry_alert_days": "3651"},
)
sim.settings_update({"expiry_alert_days": "3650"})
checks.check(
    "settings: expiry_alert_days 3650 accepted",
    sim.read_all_settings()["expiry_alert_days"] == "3650",
)
checks.raises(
    "settings: low_stock_default above 1000000 refused",
    sim.settings_update, {"low_stock_default": "1000001"},
)
sim.settings_update({"low_stock_default": "1000000"})
checks.check(
    "settings: low_stock_default 1000000 accepted",
    sim.read_all_settings()["low_stock_default"] == "1000000",
)

# ---------------------------------------------------------------------------
# 9. New lifecycles: guards, audits, extracted UPDATE SQL, snapshot
# ---------------------------------------------------------------------------

print("== 9. Lifecycles: updates + customer-name snapshot ==")

for channel, perm in [
    ("suppliers:update", "suppliers:add"),
    ("medicines:update", None),  # add=بيانات أو price=سعر موجود فقط
    ("users:update", None),  # v2.13.2: owner-only via requireOwner()
    ("batches:update", "inventory:adjust"),
]:
    block = handler_block(INDEX_JS, channel)
    checks.check(
        f"{channel} exists, owner-guarded by {perm or 'requireOwner'}, and audits",
        (f"requirePermission('{perm}')" in block if perm
         else ("requireOwner()" in block or
               ("requireAnyPermission" in block and
                "'medicines:add'" in block and
                "'medicines:price'" in block))) and
        "logAudit(" in block,
    )
for action in [
    "supplier_add", "supplier_update", "medicine_update",
    "user_update", "batch_update",
]:
    checks.check(
        f"audit action {action} is written by production code",
        f"'{action}'" in INDEX_JS,
    )
for fn_name, channel in [
    ("updateSupplier", "suppliers:update"),
    ("updateMedicine", "medicines:update"),
    ("updateUser", "users:update"),
    ("updateBatch", "batches:update"),
]:
    checks.check(
        f"preload exposes {fn_name} -> {channel}",
        fn_name in PRELOAD_JS and f"'{channel}'" in PRELOAD_JS,
    )

# Execute the extracted production UPDATE statements verbatim.
sup_block = handler_block(INDEX_JS, "suppliers:update")
conn.execute(
    find_update_sql(sup_block, "suppliers"),
    ("مورد معدل", "0100", "عنوان معدل", "ملحوظة", supplier),
)
checks.eq(
    "suppliers:update SQL renames the supplier",
    conn.execute(
        "SELECT name FROM suppliers WHERE id = ?", (supplier,)
    ).fetchone()["name"],
    "مورد معدل",
)
med_block = handler_block(INDEX_JS, "medicines:update")
conn.execute(
    find_update_sql(med_block, "medicines"),
    ("دواء أ معدل", "A8-NEW", 111.11, 3, med_a),
)
med_row = conn.execute(
    "SELECT name, barcode, selling_price, min_stock FROM medicines"
    " WHERE id = ?",
    (med_a,),
).fetchone()
checks.check(
    "medicines:update SQL applies name/barcode/price/min_stock",
    med_row["name"] == "دواء أ معدل" and med_row["barcode"] == "A8-NEW"
    and abs(med_row["selling_price"] - 111.11) < 1e-9
    and med_row["min_stock"] == 3,
    str(dict(med_row)),
)
usr_block = handler_block(INDEX_JS, "users:update")
shift_id = conn.execute(
    "SELECT id FROM users WHERE username = 'shift8'"
).fetchone()["id"]
conn.execute(
    find_update_sql(usr_block, "users"),
    ("وردية معدلة", "evening", shift_id),
)
usr_row = conn.execute(
    "SELECT display_name, role FROM users WHERE id = ?", (shift_id,)
).fetchone()
checks.check(
    "users:update SQL applies display name + shift role",
    usr_row["display_name"] == "وردية معدلة"
    and usr_row["role"] == "evening",
    str(dict(usr_row)),
)
bat_block = handler_block(INDEX_JS, "batches:update")
checks.check(
    "batches:update validates expiry via parseStrictExpiryDate",
    "parseStrictExpiryDate" in bat_block,
)
conn.execute(
    find_update_sql(bat_block, "batches"),
    ("A-8-RENAMED", fut(120), batch_a),
)
bat_row = conn.execute(
    "SELECT batch_number, expiry_date FROM batches WHERE id = ?",
    (batch_a,),
).fetchone()
checks.check(
    "batches:update SQL applies number + expiry only",
    bat_row["batch_number"] == "A-8-RENAMED"
    and bat_row["expiry_date"] == fut(120),
    str(dict(bat_row)),
)
conn.commit()

cust3 = sim.customers_add({"name": "اسم أصلي"})["id"]
sale_snap = sim.sales_complete({
    "items": [{"id": med_b, "quantity": 1}],
    "customerId": cust3, "paidCash": 50,
})
sim.customers_update({"id": cust3, "name": "اسم جديد"})
snap_row = next(
    r for r in sim.sales_get_all() if r["id"] == sale_snap["saleId"]
)
checks.eq(
    "sales list shows the sale-time name snapshot after a rename",
    snap_row["customer_name"], "اسم أصلي",
)
checks.eq(
    "sales.customer_name column holds the snapshot",
    conn.execute(
        "SELECT customer_name FROM sales WHERE id = ?",
        (sale_snap["saleId"],),
    ).fetchone()["customer_name"],
    "اسم أصلي",
)

# ---------------------------------------------------------------------------
# 10. Restore: migratable accepted, pre-users rejected
# ---------------------------------------------------------------------------

print("== 10. Restore: migratable vs pre-users ==")

sim2 = new_sim()
sim2.setup_owner({
    "username": "owner", "displayName": "المالك",
    "password": "ownerpass123",
})
sim2.login({"username": "owner", "password": "ownerpass123"})
workdir = Path(sim2.db_path).parent


def craft(path, skip_money=False, mutate=None):
    c = sqlite3.connect(str(path))
    c.row_factory = sqlite3.Row
    build_schema(c, skip_sales_money_columns=skip_money)
    c.execute(
        "INSERT INTO users (username, display_name, password_hash, role)"
        " VALUES ('owner', 'المالك', ?, 'owner')",
        (hash_password("ownerpass123"),),
    )
    if mutate:
        mutate(c)
    c.commit()
    c.close()
    return path


def drop_customers(c):
    c.execute("PRAGMA foreign_keys = OFF")
    c.execute("DROP TABLE customer_payments")
    c.execute("DROP TABLE customers")


migratable = craft(
    workdir / "migratable.db", skip_money=True, mutate=drop_customers
)
info = sim2.inspect_db_file(migratable)
checks.eq("migratable file: no restore-required table missing",
          info["missingForRestore"], [])
checks.check("migratable file: users table present",
             info["hasUsersTable"] is True)
result = sim2.backup_restore(migratable)
checks.check("migratable old backup is ACCEPTED",
             result["success"] is True)
sim2.login({"username": "owner", "password": "ownerpass123"})
migrated_tables = {
    r["name"] for r in sim2.conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table'"
    )
}
checks.check(
    "startup migration recreated the customers tables",
    {"customers", "customer_payments"} <= migrated_tables,
)
migrated_cols = {
    r[1] for r in sim2.conn.execute("PRAGMA table_info(sales)")
}
checks.check(
    "startup migration re-added the sales money columns",
    {"discount", "paid_cash", "paid_card", "customer_id",
     "deferred_amount", "customer_name"} <= migrated_cols,
)


def drop_users(c):
    c.execute("PRAGMA foreign_keys = OFF")
    c.execute("DROP TABLE users")


pre_users = craft(workdir / "pre-users.db", mutate=drop_users)
info = sim2.inspect_db_file(pre_users)
checks.check("pre-users file: hasUsersTable is False",
             info["hasUsersTable"] is False)
try:
    sim2.backup_restore(pre_users)
    checks.check("pre-users backup is rejected", False)
except SimError as error:
    checks.check(
        "pre-users backup rejected with the explanatory message",
        "ما قبل إضافة حسابات المستخدمين" in str(error),
        str(error),
    )

# ---------------------------------------------------------------------------
# 11. Static checks: local time + UI labels + guide corrections
# ---------------------------------------------------------------------------

print("== 11. Static: UI / local time / guide ==")

checks.check(
    "one local-time display helper exists in index.html",
    "function formatLocalDateTime(value)" in INDEX_HTML
    and "function localDateString(date)" in INDEX_HTML,
)
checks.check(
    "helper used across the eight surfaces (sales/purchases/treasury/"
    "audit/expenses/users/counts/print)",
    INDEX_HTML.count("formatLocalDateTime(") >= 9,
    str(INDEX_HTML.count("formatLocalDateTime(")),
)
checks.check(
    "home badges + medicine status use the local date helper",
    "toISOString().slice(0, 10)" not in INDEX_HTML,
)
checks.check(
    "shift 'to' field refreshes on every panel open",
    "toInput.value = toLocalInputValue(new Date());" in INDEX_HTML,
)
checks.check(
    "shift summary clarifies the sales total + warns on unattributed",
    # v2.7.0: label extended with wallet/InstaPay.
    "شامل فيزا ومحفظة وإنستا باي وآجل — ليس نقد درج" in INDEX_HTML
    and "unattributed_count" in INDEX_HTML,
)
checks.check(
    "no credit-balance wording anywhere (2.14.11 owner rule)",
    INDEX_HTML.count("له رصيد دائن") == 0,
    str(INDEX_HTML.count("له رصيد دائن")),
)
checks.check(
    "return printout shows the card refund + discount note",
    "المسترد فيزا/كارت" in INDEX_HTML
    and "printReturnCard" in INDEX_HTML
    and "printReturnDiscountNote" in INDEX_HTML,
)
checks.check(
    "treasury log notes the last-200 display limit",
    "آخر 200 حركة" in INDEX_HTML,
)
checks.check(
    "purchase printout shows the supplier invoice number",
    "printPurchaseInvoiceNumber" in INDEX_HTML,
)
checks.check(
    "profit panel shows discount, card and inventory adjustment rows",
    all(
        marker in INDEX_HTML
        for marker in (
            "reportDiscount", "reportCard", "reportInventoryAdjustment",
            "الإيراد بعد الخصم والمرتجعات",
        )
    ),
)
checks.check(
    "movement medicine list marks archived medicines",
    "(مؤرشف)" in INDEX_HTML and "includeArchived: true" in INDEX_HTML,
)
checks.check(
    # Was "version badge is 1.2.0" in the v1.2.0 batch; the badge
    # tracks the current release, bumped to 1.3.0 by the
    # licensing + idle-lock batch (phase 9), then to 1.3.1 by
    # the 3-year logic-simulation fixes (exact integer-cents
    # return arithmetic), then to 1.3.2 by the human-error
    # fuzz fixes (the 1e9 money-amount cap), then to 1.4.0 by
    # the long-life package (Excel import/export feature),
    # then to 1.5.0 by the percent-discount batch (exact
    # integer-cents percent conversion in the sales screen),
    # then to 1.6.0 by the customer-requests notebook feature,
    # then to 2.0.0 by the strip-selling feature (البيع
    # بالشريط), then to 2.0.1 by the derived strip-price
    # correction (the strip price is computed from the box
    # price, rounded up to a half pound — no stored field).
    # The check targets the login badge line itself so a
    # stray comment mention cannot satisfy it.
    "version badge is 2.0.1",
    "الإصدار 2.0.1" in INDEX_HTML,
)
checks.check(
    "guide: profit periods include the year",
    "السنة الحالية" in USER_GUIDE,
)
checks.check(
    "guide: zero-quantity medicine still appears in sales search",
    "كمية صفر" in USER_GUIDE or "بكمية صفر" in USER_GUIDE,
)
checks.check(
    "guide: return refund wording is cash-only from the drawer",
    "المسترد نقدًا" in USER_GUIDE,
)
checks.check(
    "guide: labels are pharmacy name + price, no barcode needed",
    "اسم الصيدلية وسعر البيع بس" in USER_GUIDE
    and "الدواء بلا باركود يطبع ملصقه عادي" in USER_GUIDE,
)

# ---------------------------------------------------------------------------
# 12. Real database.js backfill (Node companion)
# ---------------------------------------------------------------------------

print("== 12. Real backfill under Node ==")

candidates = []
if os.environ.get("NODE_PATH"):
    candidates += os.environ["NODE_PATH"].split(os.pathsep)
candidates += [
    os.path.join(ROOT, "node_modules"),
    "/tmp/bs3/node_modules",
]
node_modules = next(
    (c for c in candidates
     if os.path.isdir(os.path.join(c, "better-sqlite3"))),
    None,
)
if node_modules is None:
    checks.check(
        "Node backfill battery runs (better-sqlite3 resolvable)", False,
        "better-sqlite3 not found in any candidate path",
    )
else:
    env = dict(os.environ)
    env["NODE_PATH"] = node_modules
    proc = subprocess.run(
        ["node", str(HERE / "phase8_backfill_node.js")],
        capture_output=True, text=True, env=env, timeout=120,
    )
    m = re.search(r"TOTAL: (\d+) checks", proc.stdout)
    checks.check(
        "Node backfill battery passes"
        + (f" ({m.group(1)} checks)" if m else ""),
        proc.returncode == 0,
        (proc.stdout + proc.stderr)[-500:],
    )

sys.exit(checks.finish())
