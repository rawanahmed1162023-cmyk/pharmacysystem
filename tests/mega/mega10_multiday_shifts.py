#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega 10 — Thirty-day mini simulation, three operators
========================================================
Thirty simulated days (each day's rows are backdated afterwards,
as production stamps real time), rotating morning / evening /
owner operators. Every day: sales (some discounted, some split
cash/card, some deferred), same-day returns, restock purchases,
customer collections, and — on owner days — expenses and, on
days 15 and 30, an inventory count. Each day closes with the
operator's shift summary checked against the day's own model
movements. After day 15 and at the end, the full cross-check
runs; day 30 also verifies the 'today' profit report against
the day-30 model delta, and an explicit-range shift summary
re-verifies day 15 from the backdated timestamps.
"""

import copy
import random
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness import *  # noqa: E402,F401,F403

TABLES_TO_BACKDATE = (
    "sales", "sale_returns", "cashbox_transactions",
    "customer_payments", "expenses", "expense_movements", "purchases",
    "purchase_returns", "inventory_counts", "audit_log",
)


def main():
    checks = Checks("mega10_multiday_shifts")
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731

    morning = sim.users_create(
        {"username": "m10", "displayName": "صباحية",
         "password": "morningpass10", "role": "morning"}
    )
    evening = sim.users_create(
        {"username": "e10", "displayName": "مسائية",
         "password": "eveningpass10", "role": "evening"}
    )
    operators = {
        1: ("m10", "morningpass10", morning["id"]),
        2: ("e10", "eveningpass10", evening["id"]),
        0: ("owner", "ownerpass123", 1),
    }
    supplier = sim.suppliers_add({"name": "مورد الشهر"})["id"]
    prices = [30, 45, 12.5, 80, 25, 60]
    costs = [18, 27, 7, 50, 15, 36]
    meds = []
    for i, (price, cost) in enumerate(zip(prices, costs)):
        med = sim.medicines_add(
            {"name": f"دواء شهر {i + 1}", "barcode": f"M10-{i + 1}",
             "selling_price": price, "min_stock": 5}
        )["id"]
        model.add_medicine(med, price, 5)
        meds.append((med, price, cost))
    customers = []
    for name in ("عميل شهري 1", "عميل شهري 2"):
        cid = sim.customers_add({"name": name})["id"]
        model.customer_add(cid)
        customers.append(cid)

    def restock(med, price, cost, qty, day):
        do_purchase(sim, model, supplier, [
            {"medicineId": med, "quantity": qty,
             "batchNumber": f"D{day}-{med}",
             "expiryDate": fut(300), "purchasePrice": cost,
             "sellingPrice": price},
        ])

    # Pre-period setup (users, catalogue, customers, initial
    # stock) is backdated 30 days once stocked: it belongs to the
    # days before this simulated month, and — importantly — the
    # shift summary's session-start boundary has one-second
    # resolution (created_at is stored per second), so setup rows
    # stamped in the run's opening seconds would otherwise leak
    # into the owner's first in-month shift summary.
    setup_markers = {
        t: sim.table_max_id(t) for t in TABLES_TO_BACKDATE
    }
    for med, price, cost in meds:
        restock(med, price, cost, 60, 0)
    for table, marker in setup_markers.items():
        sim.backdate_rows(table, marker, 30)

    day_records = {}   # day -> {sales_total, sales_count, drawer_net}
    day30_snapshot = None
    day30_expenses = 0.0

    for day in range(1, 31):
        rng = random.Random(1000 + day)
        username, password, user_id = operators[day % 3]
        markers = {
            t: sim.table_max_id(t) for t in TABLES_TO_BACKDATE
        }
        moves_before = len(model.movements)
        sim.login({"username": username, "password": password})
        day_sales_total = 0.0
        day_sales_count = 0
        todays_sales = []

        for _ in range(rng.randint(3, 6)):
            med, price, _cost = meds[rng.randrange(len(meds))]
            available, _exp = model.medicine_stock(med)
            if available < 25:
                restock(med, price, _cost, 40, day)
                available, _exp = model.medicine_stock(med)
            qty = rng.randint(1, min(5, available))
            items = [(med, qty)]
            gross = price * qty
            pattern = rng.randrange(4)
            if pattern == 0:
                res, _rec = do_sale(sim, model, items)
            elif pattern == 1:
                discount = js_round2(gross * 0.1)
                cash = js_round2((gross - discount) / 2)
                res, _rec = do_sale(
                    sim, model, items, discount=discount,
                    paidCash=cash,
                    paidCard=js_round2(gross - discount - cash),
                    paidDeferred=0,
                )
            elif pattern == 2:
                cid = customers[rng.randrange(len(customers))]
                deferred = js_round2(gross * 0.5)
                res, _rec = do_sale(
                    sim, model, items, customerId=cid,
                    paidCash=js_round2(gross - deferred),
                    paidDeferred=deferred,
                )
            else:
                discount = js_round2(gross * 0.05)
                res, _rec = do_sale(
                    sim, model, items, discount=discount
                )
            todays_sales.append(res["saleId"])
            day_sales_total += res["total"]
            day_sales_count += 1

        # Same-day returns on up to two of today's sales.
        for sale_id in todays_sales[: rng.randint(0, 2)]:
            record = model.sales[sale_id]
            if record["items"] and record["items"][0]["qty"] >= 1:
                available_ret = sum(
                    a["qty"] - a["returned"]
                    for a in record["items"][0]["allocs"]
                )
                if available_ret >= 1:
                    do_sale_return(sim, model, sale_id, [(0, 1)])

        # Collections from customers with a positive balance.
        for cid in customers:
            balance = model.customer_balance(cid)
            if balance > 0:
                amount = min(balance, 50)
                sim.customers_record_payment(
                    {"customerId": cid, "amount": amount}
                )
                model.customer_payment(cid, amount)

        # Owner-only work on owner days.
        if day % 3 == 0:
            amount = rng.choice([40, 65, 120])
            exp = sim.expenses_add(
                {"title": f"مصروف يوم {day}", "amount": amount,
                 "category": "تشغيل"}
            )
            model.expense_add(exp["id"], amount)
            if day == 30:
                day30_expenses += amount
            if day in (15, 30):
                batch_id = rng.choice(list(model.batches))
                counted = model.batches[batch_id]["qty"]
                sim.inventory_adjust(
                    {"batchId": batch_id, "countedQuantity": counted,
                     "reason": "جرد شهري"}
                )
                model.inventory_adjust(batch_id, counted)

        # Daily shift closing for the operator, on the live day.
        # v2.6.0 (س-م1): shift windows are half-open [from, to)
        # at second granularity (created_at is stored per
        # second), so a summary printed in the same second as
        # the last sale would leave that sale to the next
        # window — the simulated cashier lets a second pass
        # before printing, exactly like the real counter.
        time.sleep(1.05)
        summary = sim.reports_shift_summary({})
        day_moves = model.movements[moves_before:]
        expected_net = sum(
            amt if d == "in" else -amt for d, _s, amt in day_moves
        )
        checks.eq(
            f"day {day}: shift sales count",
            summary["sales_count"], day_sales_count,
        )
        checks.money(
            f"day {day}: shift sales total",
            summary["sales_total"], day_sales_total,
        )
        checks.money(
            f"day {day}: shift drawer net",
            summary["expected_drawer_net"], expected_net,
        )
        day_records[day] = {
            "user_id": user_id,
            "sales_total": day_sales_total,
            "sales_count": day_sales_count,
            "drawer_net": expected_net,
        }
        sim.logout()

        if day == 15:
            # Cross-check needs an owner session (reports/treasury
            # are owner-only); the day operator has logged out.
            sim.login({"username": "owner", "password": "ownerpass123"})
            cross_check(sim, model, checks, "mega10 day-15")
            sim.logout()
        if day == 29:
            day30_snapshot = copy.deepcopy(model)
        if day < 30:
            for table, marker in markers.items():
                sim.backdate_rows(table, marker, 30 - day)

    # --- day 30 'today' profit vs the day-30 model delta ---------------
    sim.login({"username": "owner", "password": "ownerpass123"})
    before = day30_snapshot.expected_profit()
    after = model.expected_profit()
    profit_today = sim.reports_get_profit("today")
    checks.eq(
        "today invoice count",
        profit_today["invoice_count"],
        after["invoice_count"] - before["invoice_count"],
    )
    checks.money(
        "today net sales",
        profit_today["total_sales"],
        (after["items_gross"] - before["items_gross"])
        - (after["total_discount"] - before["total_discount"])
        - (after["total_returns"] - before["total_returns"]),
    )
    checks.money(
        "today net cost",
        profit_today["total_cost"],
        # expected_profit()'s total_cost is already net of return
        # costs, so its day-30 delta is the day's net cost as-is.
        after["total_cost"] - before["total_cost"],
    )
    checks.money(
        "today expenses", profit_today["total_expenses"], day30_expenses
    )
    checks.money(
        "today net profit",
        profit_today["net_profit"],
        profit_today["gross_profit"] - day30_expenses,
    )

    # --- day 15 re-verified from its backdated timestamps ----------------
    utc_today = datetime.now(timezone.utc).date()
    day15_date = utc_today - timedelta(days=15)
    summary15 = sim.reports_shift_summary(
        {
            "userId": day_records[15]["user_id"],
            "from": f"{day15_date.isoformat()}T00:00:00.000Z",
            "to": f"{day15_date.isoformat()}T23:59:59.999Z",
        }
    )
    checks.eq(
        "day 15 (backdated): sales count",
        summary15["sales_count"], day_records[15]["sales_count"],
    )
    checks.money(
        "day 15 (backdated): sales total",
        summary15["sales_total"], day_records[15]["sales_total"],
    )
    checks.money(
        "day 15 (backdated): drawer net",
        summary15["expected_drawer_net"], day_records[15]["drawer_net"],
    )

    cross_check(sim, model, checks, "mega10 final (30 days)")
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
