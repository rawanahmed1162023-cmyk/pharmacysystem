#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega 02 — Discounts and payment splits day
===========================================
Amount discount, percentage-style discount on decimal prices,
100% discount, duplicate payload lines (merged), three-way
cash/card/deferred splits, returns against discounted invoices
(discount factor + allowance cap), the cumulative deferred
rounding closing a debt to exactly zero, and a battery of
rejections that must leave no trace. Final cross-check of stock,
cashbox, customer balance and profit against the model.
"""

import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness import *  # noqa: E402,F401,F403


def main():
    checks = Checks("mega02_discounts_splits")
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731

    supplier = sim.suppliers_add({"name": "مورد الخصومات"})["id"]
    med_x = sim.medicines_add(
        {"name": "دواء س", "barcode": "X1", "selling_price": 100,
         "min_stock": 0}
    )["id"]
    med_y = sim.medicines_add(
        {"name": "دواء ص", "barcode": "Y1", "selling_price": 33.33,
         "min_stock": 0}
    )["id"]
    med_z = sim.medicines_add(
        {"name": "دواء ع", "barcode": "Z1", "selling_price": 10,
         "min_stock": 0}
    )["id"]
    model.add_medicine(med_x, 100, 0)
    model.add_medicine(med_y, 33.33, 0)
    model.add_medicine(med_z, 10, 0)
    do_purchase(sim, model, supplier, [
        {"medicineId": med_x, "quantity": 100, "batchNumber": "X1",
         "expiryDate": fut(200), "purchasePrice": 60, "sellingPrice": 100},
        {"medicineId": med_y, "quantity": 100, "batchNumber": "Y1",
         "expiryDate": fut(200), "purchasePrice": 20, "sellingPrice": 33.33},
        {"medicineId": med_z, "quantity": 100, "batchNumber": "Z1",
         "expiryDate": fut(200), "purchasePrice": 4, "sellingPrice": 10},
    ])

    # (a) Amount discount 50 on 200 -> net 150; return 1 of 2 at
    # factor 0.75 -> refund 75.
    sa, _ra = do_sale(sim, model, [(med_x, 2)], discount=50)
    checks.money("a: net after amount discount", sa["total"], 150)
    ra, expa = do_sale_return(sim, model, sa["saleId"], [(0, 1)])
    checks.money("a: factored refund", ra["totalRefund"], 75)
    checks.money("a: model refund agrees", ra["totalRefund"], expa[0])

    # (b) Decimal prices: 3 x 33.33 = 99.99, discount 33.33 ->
    # net 66.66 split cash 33.33 / card 33.33. Only cash enters
    # the drawer.
    moves_before = len(sim.raw_cashbox_movements())
    sb, _rb = do_sale(
        sim, model, [(med_y, 3)], discount=33.33,
        paidCash=33.33, paidCard=33.33, paidDeferred=0,
    )
    checks.money("b: net", sb["total"], 66.66)
    moves = sim.raw_cashbox_movements()
    checks.eq("b: exactly one new movement", len(moves), moves_before + 1)
    checks.eq(
        "b: movement is the cash part only",
        (moves[-1][0], moves[-1][1], round(moves[-1][2], 2)),
        ("in", "sale", 33.33),
    )
    profit_b = sim.reports_get_profit("all")
    checks.money(
        "b: profit reports card total separately",
        profit_b["total_card"], 33.33,
    )

    # (c) 100% discount: net zero, no split, no cashbox movement;
    # a full return refunds zero and still restores stock.
    moves_before = len(sim.raw_cashbox_movements())
    sc, _rc = do_sale(sim, model, [(med_z, 5)], discount=50)
    checks.money("c: full-discount net is zero", sc["total"], 0)
    rc, expc = do_sale_return(sim, model, sc["saleId"], [(0, 5)])
    checks.money("c: full-discount refund is zero", rc["totalRefund"], 0)
    checks.eq(
        "c: no cashbox movement for zero sale/return",
        len(sim.raw_cashbox_movements()), moves_before,
    )
    checks.money("c: model refund agrees", rc["totalRefund"], expc[0])

    # (d) Discount + three-way split + three instalment returns:
    # cumulative deferred rounding must close the debt exactly.
    customer = sim.customers_add({"name": "عميل الأقساط"})["id"]
    model.customer_add(customer)
    sd, _rd = do_sale(
        sim, model, [(med_x, 3)], discount=100,
        customerId=customer, paidCash=50, paidCard=50, paidDeferred=100,
    )
    checks.money("d: net", sd["total"], 200)
    expected_parts = []
    for _ in range(3):
        rd, expd = do_sale_return(sim, model, sd["saleId"], [(0, 1)])
        expected_parts.append((rd["totalRefund"], rd["cashRefund"],
                               rd["deferredRefund"]))
        checks.money("d: refund matches model", rd["totalRefund"], expd[0])
        checks.money("d: cash matches model", rd["cashRefund"], expd[1])
        checks.money(
            "d: deferred matches model", rd["deferredRefund"], expd[2]
        )
    checks.money(
        "d: refunds sum to the net exactly",
        sum(p[0] for p in expected_parts), 200,
    )
    checks.money(
        "d: deferred parts sum to the deferred exactly",
        sum(p[2] for p in expected_parts), 100,
    )
    cust = {c["id"]: c for c in sim.customers_get_all()}
    checks.money(
        "d: customer debt closed to exactly zero",
        cust[customer]["balance"], 0,
    )
    statement = sim.customers_get_statement({"customerId": customer})
    checks.money(
        "d: statement closing balance is zero", statement["balance"], 0
    )

    # (e) Duplicate payload lines are merged into one sale line.
    se, _re = do_sale(sim, model, [(med_x, 1), (med_x, 2)])
    details = sim.sales_get_details(se["saleId"])
    checks.eq("e: merged into a single line", len(details), 1)
    checks.eq("e: merged quantity", details[0]["quantity"], 3)

    # (f) Rejections leave no trace.
    sales_before = sim.conn.execute(
        "SELECT COUNT(*) AS c FROM sales"
    ).fetchone()["c"]
    moves_before = len(sim.raw_cashbox_movements())
    checks.raises(
        "f: discount above subtotal rejected",
        sim.sales_complete,
        {"items": [{"id": med_x, "quantity": 1}], "discount": 100.01},
    )
    checks.raises(
        "f: negative discount rejected",
        sim.sales_complete,
        {"items": [{"id": med_x, "quantity": 1}], "discount": -5},
    )
    checks.raises(
        "f: split not summing to net rejected",
        sim.sales_complete,
        {"items": [{"id": med_x, "quantity": 1}],
         "paidCash": 60, "paidCard": 30},
    )
    checks.raises(
        "f: deferred without customer rejected",
        sim.sales_complete,
        {"items": [{"id": med_x, "quantity": 1}],
         "paidCash": 0, "paidDeferred": 100},
    )
    checks.raises(
        "f: deferred for a ghost customer rejected",
        sim.sales_complete,
        {"items": [{"id": med_x, "quantity": 1}],
         "customerId": 9999, "paidCash": 0, "paidDeferred": 100},
    )
    checks.raises(
        "f: fractional quantity rejected",
        sim.sales_complete, [{"id": med_x, "quantity": 1.5}],
    )
    checks.eq(
        "f: no sale rows leaked",
        sim.conn.execute("SELECT COUNT(*) AS c FROM sales").fetchone()["c"],
        sales_before,
    )
    checks.eq(
        "f: no cashbox rows leaked",
        len(sim.raw_cashbox_movements()), moves_before,
    )

    cross_check(sim, model, checks, "mega02 final")
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
