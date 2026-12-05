#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega 05 — Inventory counts and settlements day
================================================
An expired batch seeded as pre-existing stock (invisible to
selling, visible as expired), a near-expiry batch, counts with
positive / negative / zero differences and their reason rules,
archive -> sale/purchase refusal -> unarchive cycle, safe delete
rules, and a mixed-validity CSV import (valid rows, database and
in-file duplicate barcodes, four kinds of invalid rows with exact
file row numbers, the settings-driven default min_stock, and a
shift being refused the import). Final cross-check.
"""

import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness import *  # noqa: E402,F401,F403


def main():
    checks = Checks("mega05_inventory_day")
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731
    past = lambda n: (today - timedelta(days=n)).isoformat()  # noqa: E731

    sim.settings_update({"low_stock_default": "7"})
    supplier = sim.suppliers_add({"name": "مورد الجرد"})["id"]
    med_1 = sim.medicines_add(
        {"name": "دواء ج1", "barcode": "J1", "selling_price": 30,
         "min_stock": 5}
    )["id"]
    med_2 = sim.medicines_add(
        {"name": "دواء ج2", "barcode": "J2", "selling_price": 45,
         "min_stock": 5}
    )["id"]
    med_3 = sim.medicines_add(
        {"name": "دواء بلا تاريخ", "barcode": "J3",
         "selling_price": 12, "min_stock": 0}
    )["id"]
    model.add_medicine(med_1, 30, 5)
    model.add_medicine(med_2, 45, 5)
    model.add_medicine(med_3, 12, 0)

    # Expired stock that predates the system (seeded directly —
    # purchases:complete rightly refuses past expiries).
    expired_batch = sim.seed_batch(med_1, "OLD-1", 12, 5, 30, past(1))
    model.register_batch(expired_batch, med_1, 12, 5, past(1))
    _r, _d, batches1, _t = do_purchase(sim, model, supplier, [
        {"medicineId": med_1, "quantity": 10, "batchNumber": "N1",
         "expiryDate": fut(5), "purchasePrice": 18, "sellingPrice": 30},
        {"medicineId": med_2, "quantity": 20, "batchNumber": "M2",
         "expiryDate": fut(60), "purchasePrice": 25, "sellingPrice": 45},
    ])
    batch_n1, batch_m2 = batches1

    meds = {m["id"]: m for m in sim.medicines_get_all()}
    checks.eq("expired excluded from sellable", meds[med_1]["quantity"], 10)
    checks.eq("expired reported separately", meds[med_1]["expired_quantity"], 12)
    checks.raises(
        "cannot sell into the expired stock",
        sim.sales_complete, [{"id": med_1, "quantity": 11}],
    )
    do_sale(sim, model, [(med_1, 10)])
    checks.raises(
        "valid batch drained: only expired remains, sale refused",
        sim.sales_complete, [{"id": med_1, "quantity": 1}],
    )

    # --- counts -----------------------------------------------------
    checks.raises(
        "difference without a reason rejected",
        sim.inventory_adjust,
        {"batchId": batch_m2, "countedQuantity": 18},
    )
    checks.raises(
        "negative counted quantity rejected",
        sim.inventory_adjust,
        {"batchId": batch_m2, "countedQuantity": -1, "reason": "خطأ"},
    )
    checks.raises(
        "ghost batch count rejected",
        sim.inventory_adjust,
        {"batchId": 9999, "countedQuantity": 1, "reason": "خطأ"},
    )
    adj_down = sim.inventory_adjust(
        {"batchId": batch_m2, "countedQuantity": 16, "reason": "كسر وتلف"}
    )
    checks.eq("negative difference", adj_down["difference"], -4)
    model.inventory_adjust(batch_m2, 16)
    adj_up = sim.inventory_adjust(
        {"batchId": batch_m2, "countedQuantity": 19,
         "reason": "وجدت كمية إضافية"}
    )
    checks.eq("positive difference", adj_up["difference"], 3)
    model.inventory_adjust(batch_m2, 19)
    adj_zero = sim.inventory_adjust(
        {"batchId": batch_m2, "countedQuantity": 19}
    )
    checks.eq("zero difference needs no reason", adj_zero["difference"], 0)
    counts = sim.conn.execute(
        "SELECT COUNT(*) AS c FROM inventory_counts"
    ).fetchone()["c"]
    checks.eq("three count rows recorded", counts, 3)

    # --- archive cycle ------------------------------------------------
    sim.medicines_set_archived({"id": med_2, "archived": True})
    model.medicines[med_2]["archived"] = True
    checks.check(
        "archived hidden from default list",
        all(m["id"] != med_2 for m in sim.medicines_get_all()),
    )
    checks.raises(
        "archived medicine cannot be sold",
        sim.sales_complete, [{"id": med_2, "quantity": 1}],
    )
    checks.raises(
        "archived medicine cannot be purchased",
        sim.purchases_complete,
        {"supplierId": supplier, "items": [
            {"medicineId": med_2, "quantity": 1, "batchNumber": "X",
             "expiryDate": fut(30), "purchasePrice": 25,
             "sellingPrice": 45}]},
    )
    sim.medicines_set_archived({"id": med_2, "archived": False})
    model.medicines[med_2]["archived"] = False
    do_sale(sim, model, [(med_2, 2)])

    # --- safe delete ----------------------------------------------------
    checks.raises(
        "medicine with history cannot be deleted",
        sim.medicines_delete, med_2,
    )
    sim.medicines_delete(med_3)
    del model.medicines[med_3]
    checks.raises("deleting a ghost rejected", sim.medicines_delete, 9999)
    checks.raises(
        "duplicate barcode add rejected with a friendly error",
        sim.medicines_add,
        {"name": "مكرر", "barcode": "J1", "selling_price": 1},
    )

    # --- CSV import: a shift is refused, the owner imports ------------
    rows = [
        {"name": "مستورد 1", "barcode": "IM1", "selling_price": "45",
         "purchase_price": "30", "min_stock": "4"},
        {"name": "مستورد 2", "barcode": "IM2", "selling_price": 60},
        {"name": "مكرر قاعدة", "barcode": "J1", "selling_price": 10},
        {"name": "مكرر ملف", "barcode": "IM1", "selling_price": 10},
        {"name": "", "selling_price": 10},
        {"name": "سالب", "selling_price": -1},
        {"name": "كسر", "selling_price": 10, "min_stock": 2.5},
        {"name": "شراء فاسد", "selling_price": 10,
         "purchase_price": "abc"},
    ]
    sim.users_create(
        {"username": "m5", "displayName": "صباحية",
         "password": "morningpass5", "role": "morning"}
    )
    sim.logout()
    sim.login({"username": "m5", "password": "morningpass5"})
    checks.raises(
        "shift cannot import medicines", sim.medicines_import, rows
    )
    sim.logout()
    sim.login({"username": "owner", "password": "ownerpass123"})
    result = sim.medicines_import(rows)
    checks.eq("import inserted", result["inserted"], 2)
    checks.eq("import skipped", result["skipped"], 2)
    checks.eq(
        "import error rows are file rows 6-9",
        [e["row"] for e in result["errors"]], [6, 7, 8, 9],
    )
    imported = {
        m["barcode"]: m
        for m in sim.medicines_get_all(include_archived=True)
        if m["barcode"] in ("IM1", "IM2")
    }
    checks.eq("imported IM1 min_stock from file",
              imported["IM1"]["min_stock"], 4)
    checks.eq(
        "imported IM2 min_stock from settings default",
        imported["IM2"]["min_stock"], 7,
    )
    checks.eq(
        "imported medicines carry no stock yet",
        imported["IM1"]["quantity"], 0,
    )
    model.add_medicine(imported["IM1"]["id"], 45, 4)
    model.add_medicine(imported["IM2"]["id"], 60, 7)

    # Stock the imported medicine through a normal purchase and sell.
    do_purchase(sim, model, supplier, [
        {"medicineId": imported["IM1"]["id"], "quantity": 10,
         "batchNumber": "IM1-B", "expiryDate": fut(45),
         "purchasePrice": 30, "sellingPrice": 45},
    ])
    do_sale(sim, model, [(imported["IM1"]["id"], 3)])

    cross_check(sim, model, checks, "mega05 final")
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
