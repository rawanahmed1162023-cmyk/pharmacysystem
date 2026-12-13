#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega 03 — Deferred sales and customers day
============================================
Multiple customers with independent balances: a fully deferred
sale, partial payments and overpayment rejection, a mixed cash/deferred sale with
a return split between drawer cash and debt reduction, payment
deletion with its cashbox reversal (owner-only), delete-customer
guards, statement running balances entry by entry, and payment
rejections. Final cross-check against the model.
"""

import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness import *  # noqa: E402,F401,F403


def balance_of(sim, customer_id):
    rows = {c["id"]: c for c in sim.customers_get_all()}
    return rows[customer_id]["balance"]


def main():
    checks = Checks("mega03_deferred_customers")
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731

    supplier = sim.suppliers_add({"name": "مورد الآجل"})["id"]
    med_p = sim.medicines_add(
        {"name": "دواء ب", "barcode": "P1", "selling_price": 80,
         "min_stock": 0}
    )["id"]
    med_q = sim.medicines_add(
        {"name": "دواء ق", "barcode": "Q1", "selling_price": 25,
         "min_stock": 0}
    )["id"]
    model.add_medicine(med_p, 80, 0)
    model.add_medicine(med_q, 25, 0)
    do_purchase(sim, model, supplier, [
        {"medicineId": med_p, "quantity": 50, "batchNumber": "P1",
         "expiryDate": fut(120), "purchasePrice": 50, "sellingPrice": 80},
        {"medicineId": med_q, "quantity": 80, "batchNumber": "Q1",
         "expiryDate": fut(120), "purchasePrice": 15, "sellingPrice": 25},
    ])

    c1 = sim.customers_add({"name": "عميل أول"})["id"]
    c2 = sim.customers_add({"name": "عميل ثان"})["id"]
    c3 = sim.customers_add({"name": "عميل عابر"})["id"]
    for cid in (c1, c2, c3):
        model.customer_add(cid)

    # --- C1: fully deferred, partial pay, overpay rejected --------
    s1, _r1 = do_sale(
        sim, model, [(med_p, 2)],
        customerId=c1, paidCash=0, paidCard=0, paidDeferred=160,
    )
    checks.money("C1 balance after deferred sale", balance_of(sim, c1), 160)
    sim.customers_record_payment({"customerId": c1, "amount": 60})
    model.customer_payment(c1, 60)
    checks.money("C1 balance after partial pay", balance_of(sim, c1), 100)
    checks.raises(
        "C1 overpayment hard-rejected (owner decision 2.14.8)",
        sim.customers_record_payment,
        {"customerId": c1, "amount": 150},
    )
    checks.money("C1 balance unchanged after rejected overpay",
                 balance_of(sim, c1), 100)
    sim.customers_record_payment({"customerId": c1, "amount": 100})
    model.customer_payment(c1, 100)
    checks.money("C1 settled exactly", balance_of(sim, c1), 0)
    stmt1 = sim.customers_get_statement({"customerId": c1})
    checks.eq(
        "C1 statement entry types",
        [e["type"] for e in stmt1["entries"]],
        ["sale", "payment", "payment"],
    )
    checks.eq(
        "C1 statement running balances",
        [e["balance_after"] for e in stmt1["entries"]],
        [160, 100, 0],
    )

    # --- C2: mixed sale, return split, settle, payment deletion ----
    s2, _r2 = do_sale(
        sim, model, [(med_q, 4)],
        customerId=c2, paidCash=40, paidCard=0, paidDeferred=60,
    )
    checks.money("C2 balance after mixed sale", balance_of(sim, c2), 60)
    r2, exp2 = do_sale_return(sim, model, s2["saleId"], [(0, 1)])
    checks.money("C2 return total", r2["totalRefund"], 25)
    checks.money("C2 return deferred part", r2["deferredRefund"], 15)
    checks.money("C2 return cash part", r2["cashRefund"], 10)
    checks.money("C2 model agrees", r2["deferredRefund"], exp2[2])
    checks.money("C2 balance after return", balance_of(sim, c2), 45)
    extra_pay = sim.customers_record_payment(
        {"customerId": c2, "amount": 20}
    )
    model.customer_payment(c2, 20)
    checks.money("C2 balance after partial pay", balance_of(sim, c2), 25)
    checks.raises(
        "C2 overpayment hard-rejected",
        sim.customers_record_payment,
        {"customerId": c2, "amount": 26},
    )

    # A shift may collect but may NOT delete a payment or edit the
    # customer (customers:manage is owner-only).
    sim.users_create(
        {"username": "m3", "displayName": "صباحية",
         "password": "morningpass3", "role": "morning"}
    )
    sim.logout()
    sim.login({"username": "m3", "password": "morningpass3"})
    checks.raises(
        "shift cannot delete a payment",
        sim.customers_delete_payment, {"paymentId": extra_pay["id"]},
    )
    checks.raises(
        "shift cannot update a customer",
        sim.customers_update, {"id": c2, "name": "اسم جديد"},
    )
    checks.raises(
        "shift cannot delete a customer",
        sim.customers_delete, c2,
    )
    sim.logout()
    sim.login({"username": "owner", "password": "ownerpass123"})

    sim.customers_delete_payment({"paymentId": extra_pay["id"]})
    model.customer_delete_payment(c2, 20)
    checks.money(
        "C2 balance restored after payment deletion",
        balance_of(sim, c2), 45,
    )
    sim.customers_record_payment({"customerId": c2, "amount": 45})
    model.customer_payment(c2, 45)
    checks.money("C2 settled", balance_of(sim, c2), 0)
    stmt2 = sim.customers_get_statement({"customerId": c2})
    checks.money("C2 statement balance", stmt2["balance"], 0)
    checks.money(
        "C2 statement total_paid excludes deleted payment",
        stmt2["totals"]["total_paid"], 45,
    )
    checks.money(
        "C2 statement return credits",
        stmt2["totals"]["return_credits"], 15,
    )

    # --- C3: no-debt payment rejected, then clean deletion ----------
    checks.raises(
        "payment with no debt hard-rejected",
        sim.customers_record_payment,
        {"customerId": c3, "amount": 10},
    )
    checks.raises(
        "customer with sales cannot be deleted",
        sim.customers_delete, c1,
    )
    sim.customers_delete(c3)
    del model.customers[c3]
    checks.check(
        "C3 gone from the list",
        all(c["id"] != c3 for c in sim.customers_get_all()),
    )

    # --- payment rejections -------------------------------------------
    checks.raises(
        "zero payment rejected",
        sim.customers_record_payment, {"customerId": c1, "amount": 0},
    )
    checks.raises(
        "negative payment rejected",
        sim.customers_record_payment, {"customerId": c1, "amount": -5},
    )
    checks.raises(
        "payment for ghost customer rejected",
        sim.customers_record_payment, {"customerId": 9999, "amount": 5},
    )
    checks.raises(
        "deleting a ghost payment rejected",
        sim.customers_delete_payment, {"paymentId": 9999},
    )

    cross_check(sim, model, checks, "mega03 final")
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
