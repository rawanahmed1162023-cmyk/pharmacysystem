#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega 07 — Disasters and restore
=================================
A verified manual backup is taken mid-day; the shop keeps
working; the backup is then restored and every figure must be
back at the backup point (stock, cashbox, customer balance,
profit — checked against a deep copy of the model). Then six
poisoned files are offered to restore and each must be refused
for its documented reason while the live database stays intact:
a corrupted file, a schema missing a core table, a newer
user_version (also refused at app startup), a database with no
active owner, a planted trigger, and broken foreign keys.
Finally (final-fixes batch): an older MIGRATABLE backup — one
predating the sales money columns — is ACCEPTED, and startup
migration re-adds the missing columns; a backup merely missing
the customers tables is migratable by the same rule (covered
numerically in the phase-8 battery).
"""

import copy
import sqlite3
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness import *  # noqa: E402,F401,F403


def craft_db(path, mutate=None, skip_money_columns=False, user_version=None):
    """Build a standalone database file with the production schema
    (optionally defective) plus an active owner, then mutate it."""
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    build_schema(conn, skip_sales_money_columns=skip_money_columns)
    conn.execute(
        "INSERT INTO users (username, display_name, password_hash, role)"
        " VALUES ('owner', 'المالك', ?, 'owner')",
        (hash_password("ownerpass123"),),
    )
    if mutate:
        mutate(conn)
    if user_version is not None:
        conn.execute(f"PRAGMA user_version = {int(user_version)}")
    conn.commit()
    conn.close()
    return path


def main():
    checks = Checks("mega07_disasters_restore")
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731
    workdir = Path(sim.db_path).parent

    supplier = sim.suppliers_add({"name": "مورد الكوارث"})["id"]
    med = sim.medicines_add(
        {"name": "دواء ك", "barcode": "D1", "selling_price": 70,
         "min_stock": 0}
    )["id"]
    model.add_medicine(med, 70, 0)
    do_purchase(sim, model, supplier, [
        {"medicineId": med, "quantity": 40, "batchNumber": "D1",
         "expiryDate": fut(100), "purchasePrice": 40, "sellingPrice": 70},
    ])
    customer = sim.customers_add({"name": "عميل النسخ"})["id"]
    model.customer_add(customer)
    do_sale(
        sim, model, [(med, 5)],
        customerId=customer, paidCash=210, paidDeferred=140,
    )
    sim.customers_record_payment({"customerId": customer, "amount": 40})
    model.customer_payment(customer, 40)
    exp = sim.expenses_add(
        {"title": "مصروف قبل النسخ", "amount": 25, "category": "عام"}
    )
    model.expense_add(exp["id"], 25)

    # --- backup point --------------------------------------------------
    backup_path = workdir / "good-backup.db"
    sim.backup_create_manual(backup_path)
    info = sim.inspect_db_file(backup_path)
    checks.eq("backup integrity", info["integrity"], "ok")
    checks.eq("backup has active owner", info["hasActiveOwner"], True)
    checks.eq("backup schema version", info["userVersion"], 1)
    model_at_backup = copy.deepcopy(model)
    balance_at_backup = sim.treasury_get_summary()["balance"]

    # --- the shop keeps working after the backup ------------------------
    do_sale(sim, model, [(med, 10)])
    exp2 = sim.expenses_add(
        {"title": "مصروف بعد النسخ", "amount": 90, "category": "عام"}
    )
    model.expense_add(exp2["id"], 90)
    checks.check(
        "live data diverged from the backup",
        sim.treasury_get_summary()["balance"] != balance_at_backup,
    )

    # --- restore rolls everything back to the backup point ---------------
    result = sim.backup_restore(backup_path)
    checks.check("restore succeeded", result["success"] is True)
    checks.check(
        "safety backup was created",
        Path(result["safetyBackup"]).exists(),
    )
    checks.check(
        "session cleared by the restore relaunch",
        sim.current_user is None,
    )
    checks.check(
        "restore log written",
        (sim.backups_dir / "restore-log.txt").exists(),
    )
    sim.login({"username": "owner", "password": "ownerpass123"})
    checks.money(
        "treasury back at the backup point",
        sim.treasury_get_summary()["balance"], balance_at_backup,
    )
    cross_check(sim, model_at_backup, checks, "mega07 restored state")
    model = model_at_backup

    # --- poisoned files: all refused, live data untouched ------------------
    live_balance = sim.treasury_get_summary()["balance"]

    corrupt = workdir / "corrupt.db"
    corrupt.write_bytes(b"this is not a sqlite database at all" * 8)
    checks.raises("corrupted file refused", sim.backup_restore, corrupt)
    try:
        bad_conn = sqlite3.connect(str(corrupt))
        startup_err = startup_check(bad_conn)
        bad_conn.close()
    except sqlite3.Error:
        startup_err = "not a database"
    checks.check("startup also refuses the corrupt file", startup_err is not None)

    # Final-fixes: dropping the customers table alone no longer
    # makes a backup unrestorable (startup recreates it), so the
    # refused fixture drops a pre-customers CORE table instead.
    missing_table = craft_db(
        workdir / "missing-table.db",
        mutate=lambda c: c.execute("DROP TABLE expenses"),
    )
    checks.raises(
        "schema missing a core table refused",
        sim.backup_restore, missing_table,
    )

    # Final-fixes: a backup predating the sales money columns is
    # MIGRATABLE now — it is offered at the end of the scenario
    # and must be ACCEPTED (see the closing segment below).
    missing_columns = craft_db(
        workdir / "missing-columns.db", skip_money_columns=True
    )

    newer = craft_db(workdir / "newer.db", user_version=2)
    checks.raises(
        "newer schema version refused at restore",
        sim.backup_restore, newer,
    )
    new_conn = sqlite3.connect(str(newer))
    checks.check(
        "startup refuses a newer schema too",
        startup_check(new_conn) is not None,
    )
    new_conn.close()

    def deactivate_owner(c):
        c.execute("UPDATE users SET is_active = 0 WHERE role = 'owner'")

    no_owner = craft_db(workdir / "no-owner.db", mutate=deactivate_owner)
    checks.raises(
        "database without an active owner refused",
        sim.backup_restore, no_owner,
    )

    triggered = workdir / "triggered.db"
    import shutil

    shutil.copyfile(backup_path, triggered)
    trig_conn = sqlite3.connect(str(triggered))
    trig_conn.execute(
        "CREATE TRIGGER evil AFTER INSERT ON sales"
        " BEGIN UPDATE batches SET quantity = 0; END"
    )
    trig_conn.commit()
    trig_conn.close()
    checks.raises(
        "planted trigger refused", sim.backup_restore, triggered
    )

    def break_fk(c):
        c.execute("PRAGMA foreign_keys = OFF")
        c.execute(
            "INSERT INTO sale_items (sale_id, medicine_id,"
            " medicine_name, quantity, unit_price, line_total)"
            " VALUES (9999, 1, 'شبح', 1, 1, 1)"
        )

    broken_fk = craft_db(workdir / "broken-fk.db", mutate=break_fk)
    checks.raises(
        "broken foreign keys refused", sim.backup_restore, broken_fk
    )

    # The live database survived every refusal untouched.
    checks.money(
        "live balance unchanged after all refusals",
        sim.treasury_get_summary()["balance"], live_balance,
    )
    do_sale(sim, model, [(med, 1)])
    cross_check(sim, model, checks, "mega07 final")

    # --- final-fixes: the migratable old backup is accepted -----
    result = sim.backup_restore(missing_columns)
    checks.check(
        "migratable old backup (no sales money columns) accepted",
        result["success"] is True,
    )
    sim.login({"username": "owner", "password": "ownerpass123"})
    sales_columns = [
        r[1] for r in sim.conn.execute("PRAGMA table_info(sales)")
    ]
    checks.check(
        "startup migration re-added the sales money columns",
        all(
            column in sales_columns
            for column in (
                "discount", "paid_cash", "paid_card",
                "customer_id", "deferred_amount",
            )
        ),
    )
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
