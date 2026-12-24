#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega 06 — Integrated security and permissions
================================================
Every sensitive channel is attempted from a shift session and
must be refused by the main-process guard, while the shift's
legitimate channels work. Then: shift-summary self-forcing,
no-session refusals, a live session killed by deactivation (the
requireLogin re-check), password change/reset flows, owner
protections, and the persistent daily login lockout — ten
failures lock the account for five minutes, the lock survives
an app restart, failed and locked attempts are audited, and
after the lock expires the correct password works and clears
the daily counter.
"""

import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from harness import *  # noqa: E402,F401,F403


def main():
    checks = Checks("mega06_security_permissions")
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731

    morning = sim.users_create(
        {"username": "m6", "displayName": "صباحية",
         "password": "morningpass6", "role": "morning"}
    )
    evening = sim.users_create(
        {"username": "e6", "displayName": "مسائية",
         "password": "eveningpass6", "role": "evening"}
    )
    checks.raises(
        "a second owner cannot be created",
        sim.users_create,
        {"username": "boss2", "displayName": "مالك ثان",
         "password": "bosspass123", "role": "owner"},
    )
    checks.raises(
        "owner setup cannot run twice", sim.setup_owner,
        {"username": "x", "displayName": "x", "password": "xpassword1"},
    )
    checks.raises(
        "the owner cannot be deactivated",
        sim.users_set_active, {"id": 1, "isActive": False},
    )
    checks.raises(
        "a user cannot deactivate himself",
        sim.users_set_active, {"id": 1, "isActive": False},
    )

    # Working dataset (owner).
    supplier = sim.suppliers_add({"name": "مورد الأمن"})["id"]
    med = sim.medicines_add(
        {"name": "دواء أمن", "barcode": "SEC1", "selling_price": 60,
         "min_stock": 0}
    )["id"]
    model.add_medicine(med, 60, 0)
    _r, det_p, _b, _t = do_purchase(sim, model, supplier, [
        {"medicineId": med, "quantity": 60, "batchNumber": "SEC",
         "expiryDate": fut(90), "purchasePrice": 35, "sellingPrice": 60},
    ])
    p_item = det_p["items"][0]
    customer = sim.customers_add({"name": "عميل أمن"})["id"]
    model.customer_add(customer)
    sale0, _ = do_sale(
        sim, model, [(med, 2)],
        customerId=customer, paidCash=60, paidDeferred=60,
    )
    pay0 = sim.customers_record_payment(
        {"customerId": customer, "amount": 20}
    )
    model.customer_payment(customer, 20)
    exp0 = sim.expenses_add(
        {"title": "مصروف تأسيسي", "amount": 30, "category": "عام"}
    )
    model.expense_add(exp0["id"], 30)

    # --- shift session: legitimate channels work ---------------------
    sim.logout()
    sim.login({"username": "m6", "password": "morningpass6"})
    do_sale(sim, model, [(med, 1)])
    do_purchase(sim, model, supplier, [
        {"medicineId": med, "quantity": 5, "batchNumber": "SEC2",
         "expiryDate": fut(90), "purchasePrice": 35, "sellingPrice": 60},
    ])
    cust2 = sim.customers_add({"name": "عميل الوردية"})["id"]
    model.customer_add(cust2)
    do_sale(sim, model, [(med, 1)],
            customerId=cust2, paidCash=55, paidDeferred=5)
    sim.customers_record_payment({"customerId": cust2, "amount": 5})
    model.customer_payment(cust2, 5)
    checks.check(
        "shift reads medicines",
        any(m["id"] == med for m in sim.medicines_get_all()),
    )
    checks.check(
        "shift reads customers",
        any(c["id"] == customer for c in sim.customers_get_all()),
    )
    own = sim.reports_shift_summary({"userId": 1})  # asks for owner
    checks.eq(
        "shift summary is forced to himself",
        own["user_id"], morning["id"],
    )

    # --- shift session: every sensitive channel refused --------------
    forbidden = [
        ("medicines_add", lambda: sim.medicines_add(
            {"name": "ممنوع", "selling_price": 1})),
        ("medicines_import", lambda: sim.medicines_import([])),
        ("medicines_delete", lambda: sim.medicines_delete(med)),
        ("medicines_set_archived", lambda: sim.medicines_set_archived(
            {"id": med, "archived": True})),
        ("purchases_return", lambda: sim.purchases_return(
            {"purchaseId": _r["purchaseId"],
             "items": [{"purchaseItemId": p_item["id"], "quantity": 1}]})),
        ("expenses_add", lambda: sim.expenses_add(
            {"title": "ممنوع", "amount": 1, "category": "x"})),
        ("expenses_delete", lambda: sim.expenses_delete(exp0["id"])),
        ("expenses_update", lambda: sim.expenses_update(
            {"id": exp0["id"], "title": "x", "amount": 1,
             "category": "x"})),
        ("reports_get_profit", lambda: sim.reports_get_profit("all")),
        ("reports_top_medicines",
         lambda: sim.reports_top_medicines({"period": "all"})),
        ("reports_medicine_movement",
         lambda: sim.reports_medicine_movement(
             {"medicineId": med, "period": "all"})),
        ("treasury_get_summary", lambda: sim.treasury_get_summary()),
        ("treasury_add_manual", lambda: sim.treasury_add_manual(
            {"direction": "in", "amount": 1, "notes": "x"})),
        ("users_list", lambda: sim.users_list()),
        ("users_create", lambda: sim.users_create(
            {"username": "zz", "displayName": "z",
             "password": "zzpassword", "role": "morning"})),
        ("users_set_active", lambda: sim.users_set_active(
            {"id": evening["id"], "isActive": False})),
        ("users_reset_password", lambda: sim.users_reset_password(
            {"id": evening["id"], "newPassword": "newpassword1"})),
        ("audit_get_log", lambda: sim.audit_get_log(10)),
        ("settings_update", lambda: sim.settings_update(
            {"pharmacy_name": "مخترق"})),
        ("settings_get_all is allowed but update is not",
         lambda: sim.settings_update({"pharmacy_phone": "0"})),
        ("suppliers_add", lambda: sim.suppliers_add({"name": "ممنوع"})),
        ("customers_update", lambda: sim.customers_update(
            {"id": customer, "name": "مخترق"})),
        ("customers_delete", lambda: sim.customers_delete(customer)),
        ("customers_delete_payment", lambda: sim.customers_delete_payment(
            {"paymentId": pay0["id"]})),
        ("inventory_adjust", lambda: sim.inventory_adjust(
            {"batchId": 1, "countedQuantity": 0, "reason": "x"})),
        ("backup_create_manual", lambda: sim.backup_create_manual(
            Path(sim.db_path).parent / "shift-backup.db")),
        ("backup_restore", lambda: sim.backup_restore(
            Path(sim.db_path).parent / "whatever.db")),
    ]
    for label, fn in forbidden:
        checks.raises(f"shift refused: {label}", fn)
    checks.check(
        "no backup file was created by the shift attempt",
        not (Path(sim.db_path).parent / "shift-backup.db").exists(),
    )
    checks.eq(
        "pharmacy name untouched by shift attempts",
        sim.settings_get_all()["pharmacy_name"], "",
    )

    # --- no session at all ---------------------------------------------
    sim.logout()
    checks.raises(
        "sale without a session refused",
        sim.sales_complete, [{"id": med, "quantity": 1}],
    )
    checks.raises(
        "profit without a session refused",
        sim.reports_get_profit, "all",
    )
    checks.raises(
        "shift summary without a session refused",
        sim.reports_shift_summary, {},
    )

    # --- deactivation kills a live session ------------------------------
    sim.login({"username": "e6", "password": "eveningpass6"})
    do_sale(sim, model, [(med, 1)])
    # The owner's deactivation lands in the database while the
    # evening session is live; requireLogin re-reads is_active on
    # the very next call and must end the session.
    sim.conn.execute(
        "UPDATE users SET is_active = 0 WHERE id = ?", (evening["id"],)
    )
    checks.raises(
        "deactivated user's live session dies on next call",
        sim.sales_complete, [{"id": med, "quantity": 1}],
    )
    checks.raises(
        "and the session is cleared afterwards",
        sim.sales_complete, [{"id": med, "quantity": 1}],
    )

    # --- owner repairs + password flows ----------------------------------
    sim.login({"username": "owner", "password": "ownerpass123"})
    sim.users_set_active({"id": evening["id"], "isActive": True})
    checks.raises(
        "change password with wrong current password",
        sim.change_password,
        {"currentPassword": "wrongwrong", "newPassword": "ownernewpass1"},
    )
    sim.users_reset_password(
        {"id": morning["id"], "newPassword": "morningnewpass1"}
    )
    sim.logout()
    checks.raises(
        "old shift password no longer works",
        sim.login, {"username": "m6", "password": "morningpass6"},
    )
    sim.login({"username": "m6", "password": "morningnewpass1"})
    checks.check("reset password works", sim.current_user is not None)
    sim.logout()

    # --- persistent login lockout -----------------------------------------
    for i in range(10):
        checks.raises(
            f"bad login {i + 1} refused",
            sim.login, {"username": "e6", "password": "wrongpass"},
        )
    checks.raises(
        "correct password still refused while locked",
        sim.login, {"username": "e6", "password": "eveningpass6"},
    )
    sim.reopen()  # app restart: the lock must survive (settings table)
    checks.raises(
        "lock survives an app restart",
        sim.login, {"username": "e6", "password": "eveningpass6"},
    )
    # Simulate the 5 minutes passing: move lockedUntil into the past.
    import json as _json
    row = sim.conn.execute(
        "SELECT value FROM settings WHERE key = 'login_lock:f33422b95e3b98310adedc93655de579f6e311120ea0c27c3e2317b5116d6afb'"
    ).fetchone()
    checks.check("lock state persisted in settings", row is not None)
    state = _json.loads(row[0])
    state["lockedUntil"] = 1
    sim.conn.execute(
        "UPDATE settings SET value = ? WHERE key = 'login_lock:f33422b95e3b98310adedc93655de579f6e311120ea0c27c3e2317b5116d6afb'",
        (_json.dumps(state),),
    )
    sim.login({"username": "e6", "password": "eveningpass6"})
    checks.check("login works after lock expiry", sim.current_user is not None)
    row = sim.conn.execute(
        "SELECT value FROM settings WHERE key = 'login_lock:f33422b95e3b98310adedc93655de579f6e311120ea0c27c3e2317b5116d6afb'"
    ).fetchone()
    checks.check("successful login clears the lock", row is None)
    sim.logout()

    sim.login({"username": "owner", "password": "ownerpass123"})
    actions = [r["action"] for r in sim.audit_get_log(200)]
    checks.check("failed logins audited", "login_failed" in actions)
    checks.check("locked attempts audited", "login_locked" in actions)
    checks.check(
        "at least ten failure entries",
        actions.count("login_failed") >= 10,
    )

    cross_check(sim, model, checks, "mega06 final")
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
