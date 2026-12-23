#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega 08 — Edges and zeros
===========================
Zero/negative prices refused everywhere (owner 2026-12-20); selling with
no stock; expiry-date boundaries (today allowed and sellable,
yesterday / impossible dates / wrong formats refused at
purchase); huge quantities and prices; barcode oddities
(trimming, Arabic text, 200 characters, repeated NULL barcodes,
duplicate-after-trim); min_stock and price validation edges;
more-than-two-decimals money refused at entry (part 4, 2.19.10)
for expenses, manual treasury entries and customer payments.
"""

import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness import *  # noqa: E402,F401,F403


def main():
    checks = Checks("mega08_edges_zeros")
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731
    past = lambda n: (today - timedelta(days=n)).isoformat()  # noqa: E731

    supplier = sim.suppliers_add({"name": "مورد الحدود"})["id"]

    # --- zero/negative prices refused (owner 2026-12-20) -------------
    checks.raises(
        "zero selling price refused on add",
        sim.medicines_add,
        {"name": "عينة مجانية", "barcode": "FREE", "selling_price": 0,
         "min_stock": 0},
    )
    free_med = sim.medicines_add(
        {"name": "دواء الحدود الصفرية", "barcode": "FREE",
         "selling_price": 10, "min_stock": 0}
    )["id"]
    model.add_medicine(free_med, 10, 0)
    for label, pp, sp in [
        ("zero purchase price", 0, 10),
        ("zero selling price", 5, 0),
        ("negative purchase price", -1, 10),
        ("negative selling price", 5, -1),
    ]:
        checks.raises(
            f"purchase refused: {label}",
            sim.purchases_complete,
            {"supplierId": supplier, "items": [
                {"medicineId": free_med, "quantity": 1,
                 "batchNumber": "Z1", "expiryDate": fut(30),
                 "purchasePrice": pp, "sellingPrice": sp}]},
        )
    # Legacy zero-price row planted directly: sale refused, not free.
    legacy = sim.conn.execute(
        "INSERT INTO medicines (name, barcode, selling_price, min_stock)"
        " VALUES ('قديم صفر', 'LEGACY0', 0, 0)"
    ).lastrowid
    legacy_batch = sim.conn.execute(
        "INSERT INTO batches (medicine_id, batch_number, quantity,"
        " purchase_price, selling_price, expiry_date)"
        " VALUES (?, 'L1', 5, 5, 0, ?)", (legacy, fut(30)),
    ).lastrowid
    sim.conn.commit()
    model.add_medicine(legacy, 0, 0)
    model.register_batch(legacy_batch, legacy, 5, 5, fut(30))
    checks.raises(
        "legacy zero-price sale refused",
        sim.sales_complete, [{"id": legacy, "quantity": 1}],
    )

    # --- no stock at all ------------------------------------------------
    empty_med = sim.medicines_add(
        {"name": "غير متوفر", "barcode": "NONE", "selling_price": 15,
         "min_stock": 0}
    )["id"]
    model.add_medicine(empty_med, 15, 0)
    checks.raises(
        "sale with zero stock refused",
        sim.sales_complete, [{"id": empty_med, "quantity": 1}],
    )
    checks.raises(
        "purchase of zero quantity refused",
        sim.purchases_complete,
        {"supplierId": supplier, "items": [
            {"medicineId": empty_med, "quantity": 0, "batchNumber": "Z",
             "expiryDate": fut(10), "purchasePrice": 1,
             "sellingPrice": 15}]},
    )
    checks.raises(
        "sale of zero quantity refused",
        sim.sales_complete, [{"id": free_med, "quantity": 0}],
    )

    # --- expiry boundaries ------------------------------------------------
    edge_med = sim.medicines_add(
        {"name": "دواء الحدود", "barcode": "EDGE", "selling_price": 10,
         "min_stock": 0}
    )["id"]
    model.add_medicine(edge_med, 10, 0)
    for bad in (past(1), "2027-02-30", "30/01/2027", "not-a-date", ""):
        checks.raises(
            f"purchase expiry {bad!r} refused",
            sim.purchases_complete,
            {"supplierId": supplier, "items": [
                {"medicineId": edge_med, "quantity": 1,
                 "batchNumber": "B", "expiryDate": bad,
                 "purchasePrice": 5, "sellingPrice": 10}]},
        )
    # Expiring today: purchasable and sellable today.
    do_purchase(sim, model, supplier, [
        {"medicineId": edge_med, "quantity": 4, "batchNumber": "TODAY",
         "expiryDate": fut(0), "purchasePrice": 5, "sellingPrice": 10},
    ])
    meds = {m["id"]: m for m in sim.medicines_get_all()}
    checks.eq("expiring today still sellable stock",
              meds[edge_med]["quantity"], 4)
    checks.eq("expiring today not yet expired",
              meds[edge_med]["expired_quantity"], 0)
    do_sale(sim, model, [(edge_med, 4)])

    # --- huge numbers -------------------------------------------------------
    big_med = sim.medicines_add(
        {"name": "دواء بالجملة", "barcode": "BIG", "selling_price": 1,
         "min_stock": 0}
    )["id"]
    model.add_medicine(big_med, 1, 0)
    do_purchase(sim, model, supplier, [
        {"medicineId": big_med, "quantity": 1_000_000,
         "batchNumber": "BULK", "expiryDate": fut(720),
         "purchasePrice": 9999.99, "sellingPrice": 12345.67},
    ])
    big_sale, _ = do_sale(sim, model, [(big_med, 500_000)])
    checks.money(
        "huge sale total",
        big_sale["total"], 500_000 * 12345.67,
    )
    meds = {m["id"]: m for m in sim.medicines_get_all()}
    checks.eq("huge remainder", meds[big_med]["quantity"], 500_000)

    # --- barcode oddities -----------------------------------------------------
    spaced = sim.medicines_add(
        {"name": "باركود بمسافات", "barcode": "  ABC 123 ",
         "selling_price": 5, "min_stock": 0}
    )["id"]
    row = sim.conn.execute(
        "SELECT barcode FROM medicines WHERE id = ?", (spaced,)
    ).fetchone()
    checks.eq("barcode stored trimmed", row[0], "ABC 123")
    checks.raises(
        "duplicate barcode after trim refused",
        sim.medicines_add,
        {"name": "مكرر", "barcode": "ABC 123", "selling_price": 1},
    )
    arabic = sim.medicines_add(
        {"name": "باركود عربي", "barcode": "باركود-١٢٣",
         "selling_price": 5, "min_stock": 0}
    )["id"]
    long_bc = "9" * 200
    long_med = sim.medicines_add(
        {"name": "باركود طويل", "barcode": long_bc,
         "selling_price": 5, "min_stock": 0}
    )["id"]
    no_bc_1 = sim.medicines_add(
        {"name": "بلا باركود 1", "selling_price": 5, "min_stock": 0}
    )["id"]
    no_bc_2 = sim.medicines_add(
        {"name": "بلا باركود 2", "selling_price": 5, "min_stock": 0}
    )["id"]
    for med, price in ((spaced, 5), (arabic, 5), (long_med, 5),
                       (no_bc_1, 5), (no_bc_2, 5)):
        model.add_medicine(med, price, 0)
    checks.check(
        "two NULL barcodes coexist",
        no_bc_1 != no_bc_2,
    )

    # --- validation edges -------------------------------------------------------
    checks.raises(
        "negative selling price refused",
        sim.medicines_add,
        {"name": "سالب", "selling_price": -1},
    )
    checks.raises(
        "fractional min_stock refused",
        sim.medicines_add,
        {"name": "كسر", "selling_price": 1, "min_stock": 2.5},
    )
    checks.raises(
        "negative min_stock refused",
        sim.medicines_add,
        {"name": "سالب الحد", "selling_price": 1, "min_stock": -1},
    )
    checks.raises(
        "negative purchase price refused",
        sim.purchases_complete,
        {"supplierId": supplier, "items": [
            {"medicineId": free_med, "quantity": 1, "batchNumber": "N",
             "expiryDate": fut(5), "purchasePrice": -1,
             "sellingPrice": 10}]},
    )
    checks.raises(
        "ghost supplier refused",
        sim.purchases_complete,
        {"supplierId": 9999, "items": [
            {"medicineId": free_med, "quantity": 1, "batchNumber": "N",
             "expiryDate": fut(5), "purchasePrice": 1,
             "sellingPrice": 10}]},
    )
    checks.raises(
        "ghost medicine in sale refused",
        sim.sales_complete, [{"id": 9999, "quantity": 1}],
    )

    # --- part 4: >2 decimals refused, never silently rounded ---------------------
    checks.raises(
        "expense 33.333 refused (more than two decimals)",
        sim.expenses_add,
        {"title": "مصروف كسور", "amount": 33.333, "category": "عام"},
    )
    exp = sim.expenses_add(
        {"title": "مصروف كسور", "amount": 33.33, "category": "عام"}
    )
    model.expense_add(exp["id"], 33.33)
    stored = sim.conn.execute(
        "SELECT amount FROM expenses WHERE id = ?", (exp["id"],)
    ).fetchone()[0]
    checks.money("expense amount stored as typed 33.33", stored, 33.33)
    checks.raises(
        "manual 10.007 refused (more than two decimals)",
        sim.treasury_add_manual,
        {"direction": "in", "amount": 10.007, "notes": "تقريب يدوي"},
    )
    sim.treasury_add_manual(
        {"direction": "in", "amount": 10.01, "notes": "تقريب يدوي"}
    )
    model.manual("in", 10.01)
    last = sim.raw_cashbox_movements()[-1]
    checks.money("manual amount stored as typed 10.01", last[2], 10.01)

    cust = sim.customers_add({"name": "عميل الكسور"})["id"]
    model.customer_add(cust)
    tiny_med = sim.medicines_add(
        {"name": "دواء قرش", "barcode": "TINY",
         "selling_price": 0.01, "min_stock": 0}
    )["id"]
    model.add_medicine(tiny_med, 0.01, 0)
    do_purchase(sim, model, supplier, [
        {"medicineId": tiny_med, "quantity": 1,
         "batchNumber": "T1", "expiryDate": fut(30),
         "purchasePrice": 0.01, "sellingPrice": 0.01},
    ])
    do_sale(sim, model, [(tiny_med, 1)],
            customerId=cust, paidCash=0, paidDeferred=0.01)
    checks.raises(
        "sub-cent payment 0.004 refused (more than two decimals)",
        sim.customers_record_payment,
        {"customerId": cust, "amount": 0.004},
    )
    checks.raises(
        "half-cent payment 0.005 refused, not rounded up",
        sim.customers_record_payment,
        {"customerId": cust, "amount": 0.005},
    )
    sim.customers_record_payment({"customerId": cust, "amount": 0.01})
    model.customer_payment(cust, 0.01)
    cust_rows = {c["id"]: c for c in sim.customers_get_all()}
    checks.money(
        "one-cent payment stored as typed",
        cust_rows[cust]["total_paid"], 0.01,
    )

    cross_check(sim, model, checks, "mega08 final")
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
