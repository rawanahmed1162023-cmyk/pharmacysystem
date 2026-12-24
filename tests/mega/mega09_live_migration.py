#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega 09 — Live migration from a pre-phases database
=====================================================
A database is built by hand with the ORIGINAL pre-development
schema (no is_archived, no sale money/customer columns, no
unit_cost/cost_recorded, and no users / audit / settings /
cashbox / purchase-returns / inventory-counts / customers /
sale_item_batches tables at all, user_version = 0) and realistic
legacy data: stock in two batches (one expired), a legacy
purchase, a legacy sale whose items have no batch allocations,
and a legacy expense.

Opening it with the current system (Sim = database.js startup +
migrations) must add everything without losing a row. Then a
full modern day runs on the migrated data: owner setup, a new
purchase, a FEFO sale drawing the legacy batch first, a deferred
sale + payment + return, a purchase return, an inventory count,
an import, a shift session, reports and a backup — while the
legacy sale stays return-proof (no allocations) and is reported
as uncosted, exactly as designed.
"""

import sqlite3
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness import *  # noqa: E402,F401,F403

LEGACY_DDL = """
CREATE TABLE medicines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  barcode TEXT UNIQUE,
  quantity INTEGER NOT NULL DEFAULT 0,
  purchase_price REAL NOT NULL DEFAULT 0,
  selling_price REAL NOT NULL DEFAULT 0,
  expiry_date TEXT,
  min_stock INTEGER NOT NULL DEFAULT 10,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  medicine_id INTEGER NOT NULL,
  batch_number TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  purchase_price REAL NOT NULL DEFAULT 0,
  selling_price REAL NOT NULL DEFAULT 0,
  expiry_date TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (medicine_id) REFERENCES medicines(id)
);
CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, phone TEXT, address TEXT, notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER, invoice_number TEXT,
  total REAL NOT NULL DEFAULT 0, notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
);
CREATE TABLE purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL, medicine_id INTEGER NOT NULL,
  batch_id INTEGER NOT NULL, quantity INTEGER NOT NULL,
  purchase_price REAL NOT NULL, selling_price REAL NOT NULL,
  expiry_date TEXT NOT NULL,
  FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  FOREIGN KEY (medicine_id) REFERENCES medicines(id),
  FOREIGN KEY (batch_id) REFERENCES batches(id)
);
CREATE TABLE sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  total REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE sale_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL, medicine_id INTEGER NOT NULL,
  medicine_name TEXT NOT NULL, quantity INTEGER NOT NULL,
  unit_price REAL NOT NULL, line_total REAL NOT NULL,
  FOREIGN KEY (sale_id) REFERENCES sales(id),
  FOREIGN KEY (medicine_id) REFERENCES medicines(id)
);
CREATE TABLE sale_returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL, total_refund REAL NOT NULL DEFAULT 0,
  reason TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (sale_id) REFERENCES sales(id)
);
CREATE TABLE sale_return_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_return_id INTEGER NOT NULL, sale_item_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price REAL NOT NULL, line_total REAL NOT NULL,
  FOREIGN KEY (sale_return_id) REFERENCES sale_returns(id),
  FOREIGN KEY (sale_item_id) REFERENCES sale_items(id)
);
CREATE TABLE sale_return_item_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_return_item_id INTEGER NOT NULL, batch_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost REAL NOT NULL,
  FOREIGN KEY (sale_return_item_id) REFERENCES sale_return_items(id),
  FOREIGN KEY (batch_id) REFERENCES batches(id)
);
CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, amount REAL NOT NULL CHECK(amount > 0),
  category TEXT NOT NULL, notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
"""


def build_legacy_db(path, fut, past):
    conn = sqlite3.connect(str(path))
    conn.executescript(LEGACY_DDL)
    conn.execute(
        "INSERT INTO suppliers (id, name) VALUES (1, 'مورد قديم')"
    )
    conn.execute(
        "INSERT INTO medicines (id, name, barcode, quantity,"
        " purchase_price, selling_price, min_stock)"
        " VALUES (1, 'دواء تراثي', 'OLD1', 58, 20, 50, 5)"
    )
    conn.execute(
        "INSERT INTO medicines (id, name, barcode, quantity,"
        " purchase_price, selling_price, min_stock)"
        " VALUES (2, 'دواء تراثي 2', 'OLD2', 0, 8, 18, 5)"
    )
    conn.execute(
        "INSERT INTO batches (id, medicine_id, batch_number,"
        " quantity, purchase_price, selling_price, expiry_date)"
        " VALUES (1, 1, 'LEG-A', 50, 20, 50, ?)",
        (fut(30),),
    )
    conn.execute(
        "INSERT INTO batches (id, medicine_id, batch_number,"
        " quantity, purchase_price, selling_price, expiry_date)"
        " VALUES (2, 1, 'LEG-EXP', 8, 20, 50, ?)",
        (past(10),),
    )
    conn.execute(
        "INSERT INTO purchases (id, supplier_id, invoice_number,"
        " total) VALUES (1, 1, 'OLD-INV-1', 1000)"
    )
    conn.execute(
        "INSERT INTO purchase_items (id, purchase_id, medicine_id,"
        " batch_id, quantity, purchase_price, selling_price,"
        " expiry_date) VALUES (1, 1, 1, 1, 50, 20, 50, ?)",
        (fut(30),),
    )
    # Legacy sale: 4 x 50 = 200, items only — no allocations exist.
    conn.execute("INSERT INTO sales (id, total) VALUES (1, 200)")
    conn.execute(
        "INSERT INTO sale_items (id, sale_id, medicine_id,"
        " medicine_name, quantity, unit_price, line_total)"
        " VALUES (1, 1, 1, 'دواء تراثي', 4, 50, 200)"
    )
    conn.execute(
        "INSERT INTO expenses (id, title, amount, category)"
        " VALUES (1, 'مصروف قديم', 75, 'عام')"
    )
    conn.execute("PRAGMA user_version = 0")
    conn.commit()
    conn.close()


def main():
    checks = Checks("mega09_live_migration")
    tmp = Path(tempfile.mkdtemp(prefix="mega09-"))
    db_path = tmp / "pharmacy.db"

    # "Today" for the legacy builder = the machine's local today,
    # the same reference SQLite/production use.
    probe = sqlite3.connect(":memory:")
    today = date.fromisoformat(
        probe.execute("SELECT date('now', 'localtime')").fetchone()[0]
    )
    probe.close()
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731
    past = lambda n: (today - timedelta(days=n)).isoformat()  # noqa: E731

    build_legacy_db(db_path, fut, past)

    # Opening with the current system runs startup + migrations.
    sim = Sim(db_path)
    conn = sim.conn
    tables = {
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        )
    }
    for table in BACKUP_CORE_TABLES:
        checks.check(f"migration created {table}", table in tables)
    sales_cols = {
        r[1] for r in conn.execute("PRAGMA table_info(sales)")
    }
    for col in ("discount", "paid_cash", "paid_card",
                "customer_id", "deferred_amount", "created_by"):
        checks.check(f"sales.{col} added", col in sales_cols)
    item_cols = {
        r[1] for r in conn.execute("PRAGMA table_info(sale_items)")
    }
    checks.check("sale_items.unit_cost added", "unit_cost" in item_cols)
    checks.check(
        "sale_items.cost_recorded added", "cost_recorded" in item_cols
    )
    med_cols = {
        r[1] for r in conn.execute("PRAGMA table_info(medicines)")
    }
    checks.check("medicines.is_archived added", "is_archived" in med_cols)
    checks.eq(
        "schema version raised to 4 (group A)",
        conn.execute("PRAGMA user_version").fetchone()[0], 4,
    )

    # Legacy data intact.
    checks.eq(
        "legacy batches intact",
        conn.execute(
            "SELECT COUNT(*) FROM batches WHERE quantity IN (50, 8)"
        ).fetchone()[0],
        2,
    )
    checks.eq(
        "legacy sale intact",
        conn.execute("SELECT total FROM sales WHERE id = 1").fetchone()[0],
        200,
    )
    checks.eq(
        "no users yet on migrated DB",
        sim.auth_status()["hasUsers"], False,
    )

    # Model seeded with the legacy state: the legacy sale is
    # uncosted revenue. The legacy expense has NO cashbox
    # movement (the treasury starts empty — the documented
    # opening-balance caveat). Final-fixes consequence: the
    # profit report now computes expenses from the expense
    # cashbox movements (treasury timing), so the movement-less
    # legacy expense no longer appears in total_expenses; it
    # would enter profit only through a later edit/delete,
    # which records an adjustment/reversal movement then.
    model = Model(sim.today)
    model.add_medicine(1, 50, 5)
    model.add_medicine(2, 18, 5)
    model.register_batch(1, 1, 50, 20, fut(30))
    model.register_batch(2, 1, 8, 20, past(10))
    model.sales_count = 1
    model.items_gross = 200
    model.uncosted_gross = 200
    model.expenses_current[1] = 75

    # --- a full modern day on the migrated database -------------------
    sim.setup_owner(
        {"username": "owner", "displayName": "المالك",
         "password": "ownerpass123"}
    )
    sim.login({"username": "owner", "password": "ownerpass123"})
    profit0 = sim.reports_get_profit("all")
    checks.money("legacy sale is uncosted", profit0["uncosted_sales"], 200)
    checks.money(
        # Final-fixes: profit expenses come from cashbox
        # movements; the legacy expense has none, so it is 0.
        "legacy expense absent from profit (no cashbox movement)",
        profit0["total_expenses"], 0,
    )
    checks.money(
        "treasury starts empty (no legacy movements)",
        sim.treasury_get_summary()["balance"], 0,
    )
    checks.raises(
        "legacy sale return still safely refused",
        sim.sales_return,
        {"saleId": 1, "items": [{"saleItemId": 1, "quantity": 1}]},
    )

    supplier = 1  # the legacy supplier keeps working
    _r, _d, new_batches, _t = do_purchase(sim, model, supplier, [
        {"medicineId": 1, "quantity": 30, "batchNumber": "NEW-A",
         "expiryDate": fut(90), "purchasePrice": 22, "sellingPrice": 50},
        {"medicineId": 2, "quantity": 25, "batchNumber": "NEW-B",
         "expiryDate": fut(60), "purchasePrice": 9, "sellingPrice": 18},
    ])
    new_batch_a = new_batches[0]

    # FEFO draws the legacy batch (expires sooner) first.
    sale, _rec = do_sale(sim, model, [(1, 55)])
    qty = {
        r["id"]: r["quantity"]
        for r in conn.execute("SELECT id, quantity FROM batches")
    }
    checks.eq("legacy batch consumed first", qty[1], 0)
    checks.eq("new batch dipped by the overflow", qty[new_batch_a], 25)

    customer = sim.customers_add({"name": "عميل ما بعد الترحيل"})["id"]
    model.customer_add(customer)
    s2, _r2 = do_sale(
        sim, model, [(2, 5)],
        customerId=customer, paidCash=40, paidDeferred=50,
    )
    sim.customers_record_payment({"customerId": customer, "amount": 50})
    model.customer_payment(customer, 50)
    r2, _e2 = do_sale_return(sim, model, s2["saleId"], [(0, 1)])
    checks.money("modern return on migrated DB", r2["totalRefund"], 18)

    pr_items = sim.purchases_get_details(_r["purchaseId"])["items"]
    pr, _exp = do_purchase_return(
        sim, model, _r["purchaseId"],
        [(pr_items[1]["id"], 5, new_batches[1], 9)],
    )
    checks.money("purchase return on migrated DB", pr["totalRefund"], 45)

    adj = sim.inventory_adjust(
        {"batchId": new_batch_a, "countedQuantity": 24,
         "reason": "جرد بعد الترحيل"}
    )
    checks.eq("count on migrated DB", adj["difference"], -1)
    model.inventory_adjust(new_batch_a, 24)

    imp = sim.medicines_import(
        [{"name": "دواء مستورد جديد", "barcode": "NEW-IMP",
          "selling_price": 33}]
    )
    checks.eq("import works on migrated DB", imp["inserted"], 1)
    imp_id = [
        m for m in sim.medicines_get_all() if m["barcode"] == "NEW-IMP"
    ][0]["id"]
    model.add_medicine(imp_id, 33, 10)

    sim.users_create(
        {"username": "shift9", "displayName": "وردية",
         "password": "shiftpass9", "role": "evening"}
    )
    sim.logout()
    sim.login({"username": "shift9", "password": "shiftpass9"})
    do_sale(sim, model, [(2, 2)])
    sim.logout()
    sim.login({"username": "owner", "password": "ownerpass123"})

    backup_path = tmp / "migrated-backup.db"
    sim.backup_create_manual(backup_path)
    info = sim.inspect_db_file(backup_path)
    checks.eq("migrated DB backs up cleanly", info["integrity"], "ok")
    checks.eq(
        "backup carries all legacy + modern sales",
        info["counts"]["sales"], 4,
    )

    cross_check(sim, model, checks, "mega09 final")
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
