#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega 04 — Returns storm
=========================
Repeated sale returns across two FEFO batches until the sale is
fully returned and the allowance is exhausted, over-return and
cross-sale and duplicate-line rejections with no side effects,
a purchase-return storm capped by both the purchased remainder
and the physical batch remainder, profit/top/movement figures
after the storm, and — in a separate database — a legacy sale
with no batch allocations whose return is safely rejected.
"""

import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness import *  # noqa: E402,F401,F403


def main():
    checks = Checks("mega04_returns_storm")
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731

    supplier = sim.suppliers_add({"name": "مورد المرتجعات"})["id"]
    med_r = sim.medicines_add(
        {"name": "دواء ر", "barcode": "R1", "selling_price": 40,
         "min_stock": 0}
    )["id"]
    med_s = sim.medicines_add(
        {"name": "دواء ش", "barcode": "S1", "selling_price": 15,
         "min_stock": 0}
    )["id"]
    med_t = sim.medicines_add(
        {"name": "دواء ت", "barcode": "T1", "selling_price": 30,
         "min_stock": 0}
    )["id"]
    for med, price in ((med_r, 40), (med_s, 15), (med_t, 30)):
        model.add_medicine(med, price, 0)

    _r, _d, batches_r, _t = do_purchase(sim, model, supplier, [
        {"medicineId": med_r, "quantity": 30, "batchNumber": "R1",
         "expiryDate": fut(30), "purchasePrice": 20, "sellingPrice": 40},
        {"medicineId": med_r, "quantity": 30, "batchNumber": "R2",
         "expiryDate": fut(60), "purchasePrice": 24, "sellingPrice": 40},
        {"medicineId": med_s, "quantity": 40, "batchNumber": "S1",
         "expiryDate": fut(90), "purchasePrice": 9, "sellingPrice": 15},
    ])
    batch_r1, batch_r2, _batch_s = batches_r

    # Big sale: R x50 spans both batches (30 @R1 + 20 @R2), S x10.
    sale, _rec = do_sale(sim, model, [(med_r, 50), (med_s, 10)])
    checks.money("storm sale total", sale["total"], 2150)

    # Return R in waves: 10 (all R1), 25 (20 R1 + 5 R2), 15 (R2).
    for qty in (10, 25, 15):
        res, exp = do_sale_return(sim, model, sale["saleId"], [(0, qty)])
        checks.money(
            f"wave return {qty} refund", res["totalRefund"], exp[0]
        )
    qty_now = {
        r["id"]: r["quantity"]
        for r in sim.conn.execute("SELECT id, quantity FROM batches")
    }
    checks.eq("R1 fully restored", qty_now[batch_r1], 30)
    checks.eq("R2 fully restored", qty_now[batch_r2], 30)

    # One more unit of R: nothing remains — rejected, no trace.
    returns_before = sim.conn.execute(
        "SELECT COUNT(*) AS c FROM sale_returns"
    ).fetchone()["c"]
    det = sim.sales_get_return_details(sale["saleId"])
    r_item = det["items"][0]
    checks.eq("R remaining is zero", r_item["remaining_quantity"], 0)
    checks.raises(
        "over-return after exhaustion rejected",
        sim.sales_return,
        {"saleId": sale["saleId"],
         "items": [{"saleItemId": r_item["id"], "quantity": 1}]},
    )
    # Duplicate line inside one return payload — rejected.
    s_item = det["items"][1]
    checks.raises(
        "duplicate return line rejected",
        sim.sales_return,
        {"saleId": sale["saleId"],
         "items": [{"saleItemId": s_item["id"], "quantity": 1},
                   {"saleItemId": s_item["id"], "quantity": 1}]},
    )
    # An item of another sale presented against this sale — rejected.
    other_sale, _orec = do_sale(sim, model, [(med_s, 2)])
    other_det = sim.sales_get_return_details(other_sale["saleId"])
    checks.raises(
        "cross-sale return item rejected",
        sim.sales_return,
        {"saleId": sale["saleId"],
         "items": [{"saleItemId": other_det["items"][0]["id"],
                    "quantity": 1}]},
    )
    checks.eq(
        "no return rows leaked",
        sim.conn.execute(
            "SELECT COUNT(*) AS c FROM sale_returns"
        ).fetchone()["c"],
        returns_before,
    )

    # --- purchase-return storm -------------------------------------
    p_t, det_t, batches_t, _tt = do_purchase(sim, model, supplier, [
        {"medicineId": med_t, "quantity": 40, "batchNumber": "T1",
         "expiryDate": fut(150), "purchasePrice": 12, "sellingPrice": 30},
    ])
    batch_t = batches_t[0]
    t_item = det_t["items"][0]
    do_sale(sim, model, [(med_t, 15)])  # batch T now holds 25
    checks.raises(
        "purchase return above physical batch stock rejected",
        sim.purchases_return,
        {"purchaseId": p_t["purchaseId"],
         "items": [{"purchaseItemId": t_item["id"], "quantity": 30}]},
    )
    pr, exp_pr = do_purchase_return(
        sim, model, p_t["purchaseId"],
        [(t_item["id"], 20, batch_t, 12)],
    )
    checks.money("purchase return refund", pr["totalRefund"], exp_pr)
    checks.raises(
        "purchase return above purchased remainder rejected",
        sim.purchases_return,
        {"purchaseId": p_t["purchaseId"],
         "items": [{"purchaseItemId": t_item["id"], "quantity": 21}]},
    )
    pr2, exp_pr2 = do_purchase_return(
        sim, model, p_t["purchaseId"],
        [(t_item["id"], 5, batch_t, 12)],
    )
    checks.money("second purchase return refund", pr2["totalRefund"], exp_pr2)
    rd = sim.purchases_get_return_details(p_t["purchaseId"])
    checks.eq(
        "T returnable now zero",
        rd["items"][0]["returnable_quantity"], 0,
    )

    # --- reports after the storm -------------------------------------
    move_r = sim.reports_medicine_movement(
        {"medicineId": med_r, "period": "all"}
    )
    checks.eq("R sold", move_r["sold_qty"], 50)
    checks.eq("R sales-returned", move_r["sales_returned_qty"], 50)
    checks.eq("R stock restored", move_r["current_stock"], 60)
    top = {
        row["medicine_id"]: row
        for row in sim.reports_top_medicines({"period": "all"})
    }
    checks.eq("R net qty zero after storm", top[med_r]["net_qty"], 0)
    checks.money("R net revenue zero", top[med_r]["revenue"], 0)
    checks.money("R net profit zero", top[med_r]["profit"], 0)

    cross_check(sim, model, checks, "mega04 final")

    # --- legacy sale without allocations (separate database) ---------
    sim2, model2 = fresh_owner_sim()
    med_l = sim2.medicines_add(
        {"name": "دواء قديم", "barcode": "L1", "selling_price": 25,
         "min_stock": 0}
    )["id"]
    # A pre-system sale: items exist, batch allocations do not
    # (inserted directly, as a migrated legacy database would look).
    cur = sim2.conn.execute(
        "INSERT INTO sales (total) VALUES (100)"
    )
    legacy_sale = cur.lastrowid
    item_cur = sim2.conn.execute(
        "INSERT INTO sale_items (sale_id, medicine_id, medicine_name,"
        " quantity, unit_price, line_total) VALUES (?, ?, ?, 4, 25, 100)",
        (legacy_sale, med_l, "دواء قديم"),
    )
    legacy_item = item_cur.lastrowid
    checks.raises(
        "legacy sale return safely rejected",
        sim2.sales_return,
        {"saleId": legacy_sale,
         "items": [{"saleItemId": legacy_item, "quantity": 1}]},
    )
    checks.eq(
        "no return row created for legacy sale",
        sim2.conn.execute(
            "SELECT COUNT(*) AS c FROM sale_returns"
        ).fetchone()["c"],
        0,
    )
    profit2 = sim2.reports_get_profit("all")
    checks.money(
        "legacy sale counted as uncosted",
        profit2["uncosted_sales"], 100,
    )
    checks.eq("legacy invoice counted", profit2["invoice_count"], 1)
    checks.money(
        "legacy sale adds no phantom profit",
        profit2["gross_profit"], 0,
    )
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
