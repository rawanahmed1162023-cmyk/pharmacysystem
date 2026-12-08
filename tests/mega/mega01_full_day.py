#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega 01 — A full normal pharmacy day, open to close
====================================================
Owner setup, settings, shift users, suppliers, medicines,
purchases (incl. supplier invoice number and two batches of the
same medicine for FEFO), a morning-shift working session (cash
sales, a purchase, a customer with a part-deferred sale, a
collection, a partial return), owner closing work (expense +
adjustment + manual payout), inventory count, reports (profit /
top medicines / movement / shift summary), a verified manual
backup, audit coverage — and the final cross-check of stock,
cashbox ledger, customer balance and profit against the model.
"""

import sys
import time
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness import *  # noqa: E402,F401,F403


def main():
    checks = Checks("mega01_full_day")
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731

    # --- opening: settings + users --------------------------------
    sim.settings_update(
        {"pharmacy_name": "صيدلية الشفاء", "low_stock_default": "7"}
    )
    checks.eq(
        "settings read back",
        sim.settings_get_all()["pharmacy_name"],
        "صيدلية الشفاء",
    )
    morning = sim.users_create(
        {
            "username": "morning1",
            "displayName": "وردية صباحية",
            "password": "morningpass1",
            "role": "morning",
        }
    )
    evening = sim.users_create(
        {
            "username": "evening1",
            "displayName": "وردية مسائية",
            "password": "eveningpass1",
            "role": "evening",
        }
    )
    checks.eq("two shift users", len(sim.users_list()), 3)

    # --- opening drawer balance (owner) ----------------------------
    sim.treasury_add_manual(
        {"direction": "in", "amount": 1000, "notes": "رصيد افتتاحي"}
    )
    model.manual("in", 1000)

    # --- catalogue + stock -----------------------------------------
    supplier = sim.suppliers_add({"name": "شركة الأدوية المتحدة"})["id"]
    med_a = sim.medicines_add(
        {"name": "باراسيتامول 500", "barcode": "622100000001",
         "selling_price": 50, "min_stock": 10}
    )["id"]
    med_b = sim.medicines_add(
        {"name": "فيتامين سي", "barcode": "622100000002",
         "selling_price": 20, "min_stock": 5}
    )["id"]
    med_c = sim.medicines_add(
        {"name": "مضاد حيوي 250", "barcode": "622100000003",
         "selling_price": 100, "min_stock": 3}
    )["id"]
    for med, price, ms in ((med_a, 50, 10), (med_b, 20, 5), (med_c, 100, 3)):
        model.add_medicine(med, price, ms)

    p1_items = [
        {"medicineId": med_a, "quantity": 100, "batchNumber": "A1",
         "expiryDate": fut(180), "purchasePrice": 30, "sellingPrice": 50},
        {"medicineId": med_b, "quantity": 50, "batchNumber": "B1",
         "expiryDate": fut(90), "purchasePrice": 10, "sellingPrice": 20},
    ]
    res1, _d1, p1_batches, _t = do_purchase(
        sim, model, supplier, p1_items, invoiceNumber="INV-5521"
    )
    checks.eq(
        "invoice number stored",
        sim.purchases_get_details(res1["purchaseId"])["purchase"][
            "invoice_number"
        ],
        "INV-5521",
    )
    batch_a1, batch_b1 = p1_batches

    # A second, sooner-expiring batch of A bought later: FEFO must
    # still sell from it first.
    p2_items = [
        {"medicineId": med_a, "quantity": 50, "batchNumber": "A0",
         "expiryDate": fut(10), "purchasePrice": 32, "sellingPrice": 50},
    ]
    _r2, _d2, p2_batches, _t2 = do_purchase(sim, model, supplier, p2_items)
    batch_a0 = p2_batches[0]

    # --- morning shift session ---------------------------------------
    sim.logout()
    sim.login({"username": "morning1", "password": "morningpass1"})

    s1, _rec1 = do_sale(sim, model, [(med_a, 10)])
    checks.money("S1 total", s1["total"], 500)
    qty = {
        r["id"]: r["quantity"]
        for r in sim.conn.execute("SELECT id, quantity FROM batches")
    }
    checks.eq("FEFO took from sooner batch A0", qty[batch_a0], 40)
    checks.eq("FEFO left A1 untouched", qty[batch_a1], 100)

    s2, _rec2 = do_sale(sim, model, [(med_a, 45), (med_b, 5)])
    checks.money("S2 total", s2["total"], 45 * 50 + 5 * 20)
    qty = {
        r["id"]: r["quantity"]
        for r in sim.conn.execute("SELECT id, quantity FROM batches")
    }
    checks.eq("A0 exhausted before A1", qty[batch_a0], 0)
    checks.eq("A1 dipped by overflow only", qty[batch_a1], 95)

    # The shift may purchase too (purchases:create is a shift right).
    p3_items = [
        {"medicineId": med_c, "quantity": 20, "batchNumber": "C1",
         "expiryDate": fut(365), "purchasePrice": 60, "sellingPrice": 100},
    ]
    do_purchase(sim, model, supplier, p3_items)

    customer = sim.customers_add({"name": "عميل الحي", "phone": "0100"})["id"]
    model.customer_add(customer)
    s3, _rec3 = do_sale(
        sim, model, [(med_c, 4)],
        customerId=customer, paidCash=100, paidCard=0, paidDeferred=300,
    )
    checks.money("S3 net", s3["total"], 400)
    sim.customers_record_payment(
        {"customerId": customer, "amount": 150, "notes": "دفعة أولى"}
    )
    model.customer_payment(customer, 150)
    cust = {c["id"]: c for c in sim.customers_get_all()}
    checks.money(
        "customer balance mid-day", cust[customer]["balance"], 150
    )

    # Partial return of S1 (3 units go back to batch A0).
    r1, exp1 = do_sale_return(sim, model, s1["saleId"], [(0, 3)])
    checks.money("S1 return refund", r1["totalRefund"], exp1[0])
    checks.money("S1 return cash", r1["cashRefund"], 150)

    # --- owner closing work --------------------------------------------
    sim.logout()
    sim.login({"username": "owner", "password": "ownerpass123"})
    exp = sim.expenses_add(
        {"title": "إيجار المحل", "amount": 200, "category": "تشغيل"}
    )
    model.expense_add(exp["id"], 200)
    sim.expenses_update(
        {"id": exp["id"], "title": "إيجار المحل", "amount": 250,
         "category": "تشغيل"}
    )
    model.expense_update(exp["id"], 250)
    sim.treasury_add_manual(
        {"direction": "out", "amount": 50, "notes": "مصروفات نثرية"}
    )
    model.manual("out", 50)

    # Inventory count: B is 2 short.
    adj = sim.inventory_adjust(
        {"batchId": batch_b1, "countedQuantity": 43,
         "reason": "جرد دوري"}
    )
    checks.eq("count difference", adj["difference"], -2)
    model.inventory_adjust(batch_b1, 43)

    # --- reports ---------------------------------------------------------
    profit = sim.reports_get_profit("today")
    expected = model.expected_profit()
    checks.money(
        "today net profit == all-time model (same day)",
        profit["net_profit"], expected["net_profit"],
    )
    top = sim.reports_top_medicines({"period": "today", "limit": 10})
    top_by_med = {row["medicine_id"]: row for row in top}
    checks.eq("top: A net qty", top_by_med[med_a]["net_qty"], 52)
    checks.eq("top: B net qty", top_by_med[med_b]["net_qty"], 5)
    checks.eq("top: C net qty", top_by_med[med_c]["net_qty"], 4)
    move_a = sim.reports_medicine_movement(
        {"medicineId": med_a, "period": "all"}
    )
    checks.eq("movement A purchased", move_a["purchased_qty"], 150)
    checks.eq("movement A sold", move_a["sold_qty"], 55)
    checks.eq("movement A sales-returned", move_a["sales_returned_qty"], 3)
    checks.eq("movement A current stock", move_a["current_stock"], 98)

    # Shift summary for the morning user (owner asking about him).
    # v2.6.0 (س-م1): windows are half-open at second
    # granularity — let a second pass so the day's last
    # operations sit inside the window, as on a real counter.
    time.sleep(1.05)
    summary = sim.reports_shift_summary({"userId": morning["id"]})
    checks.eq("shift sales count", summary["sales_count"], 3)
    checks.money(
        "shift sales total", summary["sales_total"],
        500 + 2350 + 400,
    )
    checks.money(
        "shift collections", summary["customer_payments_total"], 150
    )
    checks.money(
        "shift expected drawer net",
        summary["expected_drawer_net"],
        # cash sales + collection, minus the return refund and
        # minus the shift's own purchase of C (20 x 60 out).
        (500 + 2350 + 100 + 150) - (150 + 1200),
    )

    # --- backup + audit ---------------------------------------------------
    backup_path = Path(sim.db_path).parent / "manual-backup.db"
    sim.backup_create_manual(backup_path)
    info = sim.inspect_db_file(backup_path)
    checks.eq("manual backup integrity", info["integrity"], "ok")
    checks.eq(
        "manual backup sales rows",
        info["counts"]["sales"], model.sales_count,
    )
    actions = {row["action"] for row in sim.audit_get_log(200)}
    for expected_action in (
        "setup_owner", "login", "sale_create", "sale_return",
        "purchase_create", "expense_add", "expense_update",
        "customer_add", "customer_payment", "inventory_adjust",
        "treasury_manual", "backup_create", "settings_update",
        "medicine_add", "user_create",
    ):
        checks.check(
            f"audit covers {expected_action}",
            expected_action in actions,
        )

    cross_check(sim, model, checks, "mega01 final")
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
