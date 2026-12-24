#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 10 — Human-error & adversarial-input fuzz battery
=========================================================

Requested by the owner after the crash-consistency fuzz passed:
prove that any human mistake or chaotic input is either rejected
with a clear message or accepted correctly — never a crash, never
corrupt data, never a half-recorded operation, never a negative
number without economic meaning.

Approach (same style as the mega batteries):

* BEHAVIOUR runs on the tests/mega harness: a line-order faithful
  Python mirror of the index.js handlers over the real schema
  extracted from database.js, cross-checked against the
  independent Model and against raw-table recomputations.
* The renderer's real CSV parser (parseCsvText +
  csvRowsToMedicines, extracted verbatim from index.html) runs
  under Node against chaotic files, and its output rows are fed
  into the mirrored medicines:import handler.
* STATIC checks cover the layers a main-process mirror cannot
  execute: the renderer's double-submit guards (the actual
  anti-double-click layer for sales / purchases / payments /
  returns), the strict typeof-number guards the mirror coerces
  past (expenses — production rejects numeric strings, verified
  against the index.js source), and the license gate placement
  (requireValidLicense is called ONLY by auth:setupOwner and
  auth:login, so a licence expiring mid-day can never cut a
  saved operation or a live session).

FINDING fixed by this battery (v1.3.2): the direct money-amount
entry points — expenses:add, expenses:update,
customers:recordPayment, treasury:addManual — had NO upper bound,
unlike prices (capped at 1e9 since the final-fixes batch, whose
own comment warns that absurd float64 magnitudes leak rounding
error into every ledger). Demonstrated before the fix through
this same mirror (identical IEEE-754 doubles as JS): one expense
of 1e17 made the treasury balance wrong by 3.5 EGP against exact
Fraction arithmetic, and a payment of 123456789012345.67 was
silently stored as 123456789012345.69. All four handlers now
reject amounts above 1e9 with «المبلغ أكبر من الحد المعقول
(مليار)», and the mirror carries the same cap.

Seeded barrage: random.Random(20261206) — reproducible.

Run:  python3 tests/phase10_human_error.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import json
import random
import sqlite3
import subprocess
import sys
import tempfile
from datetime import date, timedelta
from fractions import Fraction
from pathlib import Path

sys.path.insert(
    0, str(Path(__file__).resolve().parent / "mega")
)
from harness import *  # noqa: E402,F401,F403
from harness import Sim, new_sim  # noqa: E402

REPO = Path(__file__).resolve().parent.parent
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")

SEED = 20261206
MONEY_CAP = 1e9


# ---------------------------------------------------------------------------
# Shared invariant helpers (raw-table recomputations, model-free)
# ---------------------------------------------------------------------------

MONEY_COLUMNS = {
    "sales": ["total", "discount", "paid_cash", "paid_card",
              "deferred_amount"],
    "sale_items": ["unit_price", "line_total"],
    "sale_returns": ["total_refund", "cash_refund", "card_refund",
                     "deferred_credit"],
    "sale_return_items": ["unit_price", "line_total"],
    "purchases": ["total"],
    "expenses": ["amount"],
    "customer_payments": ["amount"],
    "cashbox_transactions": ["amount"],
    "batches": ["purchase_price", "selling_price"],
    "medicines": ["selling_price"],
}


def cent_exact_scan(sim):
    """Every stored money amount is an exact number of cents.
    (unit_cost columns are excluded on purpose: sale_items.unit_cost
    is a per-unit average — totalCost / quantity — by design.)"""
    bad = []
    for table, columns in MONEY_COLUMNS.items():
        present = [
            r[1] for r in sim.conn.execute(f"PRAGMA table_info({table})")
        ]
        for column in columns:
            if column not in present:
                continue
            for (value,) in sim.conn.execute(
                f"SELECT {column} FROM {table} WHERE {column} IS NOT NULL"
            ):
                cents = value * 100
                if abs(cents - round(cents)) > 0.001:
                    bad.append((table, column, value))
    return bad


def global_invariants(sim, checks, label):
    conn = sim.conn
    checks.eq(
        f"{label}: integrity_check",
        conn.execute("PRAGMA integrity_check").fetchone()[0], "ok",
    )
    checks.eq(
        f"{label}: foreign_key_check empty",
        len(conn.execute("PRAGMA foreign_key_check").fetchall()), 0,
    )
    negative_batches = conn.execute(
        "SELECT COUNT(*) AS c FROM batches WHERE quantity < 0"
    ).fetchone()["c"]
    checks.eq(f"{label}: no negative batch quantity", negative_batches, 0)

    # Per-sale internal consistency: items - discount == total and
    # the stored payment split sums exactly to the total.
    bad_sales = 0
    for sale in conn.execute(
        "SELECT id, total, discount, paid_cash, paid_card,"
        " deferred_amount FROM sales"
    ):
        items_sum = conn.execute(
            "SELECT COALESCE(SUM(line_total), 0) AS s FROM sale_items"
            " WHERE sale_id = ?", (sale["id"],),
        ).fetchone()["s"]
        if abs(items_sum - sale["discount"] - sale["total"]) > 0.005:
            bad_sales += 1
        split = (
            (sale["paid_cash"] or 0) + (sale["paid_card"] or 0)
            + (sale["deferred_amount"] or 0)
        )
        if abs(split - sale["total"]) > 0.005:
            bad_sales += 1
    checks.eq(f"{label}: every sale internally consistent", bad_sales, 0)

    # Per-return consistency: refund never exceeds its sale's
    # total, and return items sum to the stored refund.
    bad_returns = 0
    for ret in conn.execute(
        "SELECT sr.id, sr.total_refund, s.total AS sale_total"
        " FROM sale_returns sr JOIN sales s ON s.id = sr.sale_id"
    ):
        if ret["total_refund"] > ret["sale_total"] + 0.005:
            bad_returns += 1
        items_sum = conn.execute(
            "SELECT COALESCE(SUM(line_total), 0) AS s"
            " FROM sale_return_items WHERE sale_return_id = ?",
            (ret["id"],),
        ).fetchone()["s"]
        if abs(items_sum - ret["total_refund"]) > 0.005:
            bad_returns += 1
    checks.eq(f"{label}: every return internally consistent", bad_returns, 0)

    # Treasury summary equals the raw ledger sum.
    raw_in = conn.execute(
        "SELECT COALESCE(SUM(amount), 0) AS s FROM"
        " cashbox_transactions WHERE direction = 'in'"
    ).fetchone()["s"]
    raw_out = conn.execute(
        "SELECT COALESCE(SUM(amount), 0) AS s FROM"
        " cashbox_transactions WHERE direction = 'out'"
    ).fetchone()["s"]
    summary = sim.treasury_get_summary()
    checks.money(
        f"{label}: treasury balance == raw ledger",
        summary["balance"], raw_in - raw_out,
    )

    # Customer balances equal an independent recomputation from
    # the raw tables (deferred - payments - stored return credits).
    bad_customers = 0
    for cust in sim.customers_get_all():
        cid = cust["id"]
        deferred = conn.execute(
            "SELECT COALESCE(SUM(deferred_amount), 0) AS s FROM sales"
            " WHERE customer_id = ?", (cid,),
        ).fetchone()["s"]
        payments = conn.execute(
            "SELECT COALESCE(SUM(amount), 0) AS s FROM"
            " customer_payments WHERE customer_id = ?", (cid,),
        ).fetchone()["s"]
        credits = conn.execute(
            "SELECT COALESCE(SUM(sr.deferred_credit), 0) AS s"
            " FROM sale_returns sr JOIN sales s ON s.id = sr.sale_id"
            " WHERE s.customer_id = ?", (cid,),
        ).fetchone()["s"]
        if abs(cust["balance"] - (deferred - payments - credits)) > 0.005:
            bad_customers += 1
    checks.eq(
        f"{label}: customer balances recompute exactly", bad_customers, 0
    )

    bad_money = cent_exact_scan(sim)
    checks.eq(
        f"{label}: every stored money amount is cent-exact",
        len(bad_money), 0,
    )


def stock_of(sim, medicine_id):
    meds = {
        m["id"]: m
        for m in sim.medicines_get_all(include_archived=True)
    }
    return meds[medicine_id]["quantity"]


# ---------------------------------------------------------------------------
# S0 — static production-source checks (layers the mirror cannot run)
# ---------------------------------------------------------------------------

def section_static(checks):
    print("== S0: static guards in the production sources ==")
    html = INDEX_HTML
    js = INDEX_JS

    # The renderer's shared `submitting` flag + per-button disable
    # is the anti-double-click layer for all four money flows.
    checks.check(
        "renderer: submitting guard used by >= 4 flows",
        html.count("if (submitting) return submittingBusyMessage();") >= 4,
        f"count={html.count('if (submitting) return submittingBusyMessage();')}",
    )
    for btn in (
        "completeSaleBtn", "completePurchaseBtn",
        "recordPaymentBtn", "completeReturnBtn",
    ):
        checks.check(
            f"renderer: {btn} disabled while submitting",
            f"{btn}.disabled = true" in html,
        )
    checks.check(
        "renderer: F9 handler ignores key auto-repeat",
        "event.repeat" in html,
    )

    # License gate placement: setupOwner keeps the hard gate.
    # v2.6.0 (و-م11): login no longer calls requireValidLicense
    # directly — it reads computeLicenseStatus() and admits an
    # authentic-but-expired license into the read-only session
    # instead of locking the owner out of his own data, while
    # every other unlicensed state is still refused at login.
    call_sites = js.count("requireValidLicense();")
    checks.eq(
        "license hard gate called only by setupOwner (v2.6.0 login "
        "uses the status gate for read-only expired mode)",
        call_sites, 1,
    )
    checks.check(
        "login gate admits only licensed or expired-authentic states",
        "loginLicenseStatus.reason !== 'expired'" in js
        and "sessionReadOnly =" in js,
    )

    # Strict typeof-number guards (production rejects numeric
    # strings; the mirror's float() coercion is a known, documented
    # simplification — the guard itself is asserted here).
    checks.eq(
        "expenses add+update reject non-number amounts in production",
        js.count("typeof expense.amount !== 'number'"), 2,
    )
    checks.check(
        "recordPayment rejects non-number amounts in production",
        "typeof data.amount !== 'number'" in js,
    )
    checks.check(
        "treasury manual rejects non-finite amounts in production",
        "Number.isFinite(data.amount)" in js,
    )
    # The v1.3.2 money cap exists in all five amount handlers
    # (supplier payment joined in 2.14.13).
    checks.eq(
        "money-amount cap present in all five amount handlers",
        js.count("المبلغ أكبر من الحد المعقول (مليار)"), 5,
    )


# ---------------------------------------------------------------------------
# S1 — double submits and races
# ---------------------------------------------------------------------------

def section_double_submit(checks):
    print("== S1: double submits / repeated completion ==")
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731
    supplier = sim.suppliers_add({"name": "مورد السباق"})["id"]
    med = sim.medicines_add(
        {"name": "دواء السباق", "barcode": "RACE1",
         "selling_price": 40, "min_stock": 0}
    )["id"]
    model.add_medicine(med, 40, 0)
    do_purchase(sim, model, supplier, [
        {"medicineId": med, "quantity": 100, "batchNumber": "R1",
         "expiryDate": fut(90), "purchasePrice": 25, "sellingPrice": 40},
    ])
    cust = sim.customers_add({"name": "عميل السباق"})["id"]
    model.customer_add(cust)

    # The same sale completed twice = two distinct, fully
    # consistent sales at the main-process level (the renderer's
    # submitting guard in S0 is what stops the accidental second
    # click from ever reaching here). Stock must fall by exactly
    # the two quantities — no more, no less.
    sale1, _ = do_sale(sim, model, [(med, 10)])
    sale2, _ = do_sale(sim, model, [(med, 10)])
    checks.check(
        "double completion creates two distinct sales",
        sale1["saleId"] != sale2["saleId"],
    )
    checks.eq("stock fell by exactly 2x the quantity",
              stock_of(sim, med), 80)

    # The same RETURN twice: the second attempt is refused by the
    # main process itself (remaining quantity is zero).
    ret1, _ = do_sale_return(sim, model, sale1["saleId"], [(0, 10)])
    checks.money("first full return refunds in full",
                 ret1["totalRefund"], 400)
    det = sim.sales_get_return_details(sale1["saleId"])
    checks.raises(
        "second identical return refused (nothing left)",
        sim.sales_return,
        {"saleId": sale1["saleId"],
         "items": [{"saleItemId": det["items"][0]["id"], "quantity": 10}]},
    )
    # A return payload repeating the same item twice is refused
    # as a whole — the first line must NOT be applied either.
    sale3, _ = do_sale(sim, model, [(med, 6)])
    det3 = sim.sales_get_return_details(sale3["saleId"])
    item3 = det3["items"][0]["id"]
    checks.raises(
        "return with a duplicated item line refused",
        sim.sales_return,
        {"saleId": sale3["saleId"],
         "items": [{"saleItemId": item3, "quantity": 2},
                   {"saleItemId": item3, "quantity": 2}]},
    )
    det3_after = sim.sales_get_return_details(sale3["saleId"])
    checks.eq(
        "refused duplicated return applied nothing",
        det3_after["items"][0]["remaining_quantity"], 6,
    )

    # The same purchase return twice: second refused.
    purchase, pdet, batch_ids, _ = do_purchase(sim, model, supplier, [
        {"medicineId": med, "quantity": 20, "batchNumber": "R2",
         "expiryDate": fut(90), "purchasePrice": 25, "sellingPrice": 40},
    ])
    pitem = pdet["items"][0]
    pret, _ = do_purchase_return(
        sim, model, purchase["purchaseId"],
        [(pitem["id"], 5, batch_ids[0], 25)],
    )
    checks.money("purchase return refunds correctly", pret["totalRefund"], 125)
    checks.raises(
        "second purchase return beyond purchased refused",
        sim.purchases_return,
        {"purchaseId": purchase["purchaseId"],
         "items": [{"purchaseItemId": pitem["id"], "quantity": 16}]},
    )

    # The same collection recorded twice: the second now exceeds
    # the settled balance and is hard-rejected (owner decision
    # 2.14.8), so no credit balance can be created by a re-send.
    do_sale(sim, model, [(med, 5)],
            customerId=cust, paidDeferred=200, paidCash=0, paidCard=0)
    sim.customers_record_payment({"customerId": cust, "amount": 200})
    model.customer_payment(cust, 200)
    checks.raises(
        "duplicate collection hard-rejected",
        sim.customers_record_payment,
        {"customerId": cust, "amount": 200},
    )
    balances = {c["id"]: c["balance"] for c in sim.customers_get_all()}
    checks.money(
        "duplicate collection leaves exact zero balance",
        balances[cust], 0,
    )

    cross_check(sim, model, checks, "S1")
    global_invariants(sim, checks, "S1")


# ---------------------------------------------------------------------------
# S2 — impossible values in every input
# ---------------------------------------------------------------------------

def section_impossible_values(checks):
    print("== S2: impossible values ==")
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731
    past = lambda n: (today - timedelta(days=n)).isoformat()  # noqa: E731
    supplier = sim.suppliers_add({"name": "مورد القيم"})["id"]
    med = sim.medicines_add(
        {"name": "دواء القيم", "barcode": "VAL1",
         "selling_price": 100, "min_stock": 0}
    )["id"]
    model.add_medicine(med, 100, 0)
    do_purchase(sim, model, supplier, [
        {"medicineId": med, "quantity": 50, "batchNumber": "V1",
         "expiryDate": fut(60), "purchasePrice": 60, "sellingPrice": 100},
    ])
    cust = sim.customers_add({"name": "عميل القيم"})["id"]
    model.customer_add(cust)
    nan, inf = float("nan"), float("inf")

    # --- sale quantities / ids -----------------------------------
    for label, payload in [
        ("qty zero", [{"id": med, "quantity": 0}]),
        ("qty negative", [{"id": med, "quantity": -3}]),
        ("qty fractional", [{"id": med, "quantity": 1.5}]),
        ("qty string", [{"id": med, "quantity": "2"}]),
        ("qty boolean", [{"id": med, "quantity": True}]),
        ("qty None", [{"id": med, "quantity": None}]),
        ("id zero", [{"id": 0, "quantity": 1}]),
        ("id negative", [{"id": -7, "quantity": 1}]),
        ("id unknown", [{"id": 99999, "quantity": 1}]),
        ("qty beyond stock", [{"id": med, "quantity": 51}]),
        ("empty items", []),
        ("payload None", None),
        ("payload empty object", {}),
    ]:
        checks.raises(f"sale refused: {label}", sim.sales_complete, payload)

    # --- discount / split -----------------------------------------
    base = [{"id": med, "quantity": 1}]
    for label, kw in [
        ("discount negative", {"discount": -1}),
        ("discount NaN", {"discount": nan}),
        ("discount string", {"discount": "10"}),
        ("discount above subtotal", {"discount": 100.01}),
        ("split above net", {"paidCash": 101, "paidCard": 0}),
        ("split below net beyond tolerance",
         {"paidCash": 99.98, "paidCard": 0}),
        ("cash alone above net", {"paidCash": 150}),
        ("split negative component", {"paidCash": -5, "paidCard": 105}),
        ("deferred without customer", {"paidDeferred": 100, "paidCash": 0}),
        ("deferred unknown customer",
         {"paidDeferred": 100, "paidCash": 0, "customerId": 99999}),
        ("customer id fractional",
         {"paidDeferred": 100, "paidCash": 0, "customerId": 1.5}),
    ]:
        payload = {"items": base}
        payload.update(kw)
        checks.raises(f"sale refused: {label}", sim.sales_complete, payload)

    # A split inside the ±0.01 tolerance is accepted and PINNED so
    # the stored components sum to the net exactly: the entered
    # cash 20.004 rounds to 20.00 (components sum 99.99), and the
    # stored cash is pinned to 20.01 so the split sums to 100.00.
    pinned, _rec = do_sale(
        sim, model, [(med, 1)], customerId=cust,
        paidCash=20.004, paidCard=20.004, paidDeferred=59.99,
    )
    row = sim.conn.execute(
        "SELECT paid_cash, paid_card, deferred_amount, total FROM"
        " sales WHERE id = ?", (pinned["saleId"],),
    ).fetchone()
    checks.money("pinned split: cash absorbs the rounding", row["paid_cash"], 20.01)
    checks.money(
        "pinned split sums exactly to the net",
        row["paid_cash"] + row["paid_card"] + row["deferred_amount"],
        row["total"],
    )
    # Undo the deferred part's effect on the model-tracked customer
    # by paying it off below in the exact-settlement chain.

    # --- returns ----------------------------------------------------
    sale, _ = do_sale(sim, model, [(med, 4)])
    det = sim.sales_get_return_details(sale["saleId"])
    item_id = det["items"][0]["id"]
    for label, data in [
        ("unknown sale", {"saleId": 99999,
                          "items": [{"saleItemId": item_id, "quantity": 1}]}),
        ("qty beyond sold", {"saleId": sale["saleId"],
                             "items": [{"saleItemId": item_id, "quantity": 5}]}),
        ("qty zero", {"saleId": sale["saleId"],
                      "items": [{"saleItemId": item_id, "quantity": 0}]}),
        ("qty fractional", {"saleId": sale["saleId"],
                            "items": [{"saleItemId": item_id, "quantity": 1.5}]}),
        ("empty items", {"saleId": sale["saleId"], "items": []}),
        ("item of another sale", {"saleId": pinned["saleId"],
                                  "items": [{"saleItemId": item_id,
                                             "quantity": 1}]}),
    ]:
        checks.raises(f"return refused: {label}", sim.sales_return, data)

    # --- purchases --------------------------------------------------
    good_item = {"medicineId": med, "quantity": 5, "batchNumber": "V2",
                 "expiryDate": fut(30), "purchasePrice": 60,
                 "sellingPrice": 100}
    for label, mutate in [
        ("qty zero", {"quantity": 0}),
        ("qty negative", {"quantity": -2}),
        ("qty fractional", {"quantity": 2.5}),
        ("purchase price negative", {"purchasePrice": -1}),
        ("selling price negative", {"sellingPrice": -0.01}),
        ("purchase price above cap", {"purchasePrice": 1e9 + 1}),
        ("selling price above cap", {"sellingPrice": 1e9 + 1}),
        ("expiry yesterday", {"expiryDate": past(1)}),
        ("expiry impossible date", {"expiryDate": "2027-13-40"}),
        ("expiry wrong format", {"expiryDate": "06/12/2027"}),
        ("expiry empty", {"expiryDate": ""}),
    ]:
        item = dict(good_item)
        item.update(mutate)
        checks.raises(
            f"purchase refused: {label}", sim.purchases_complete,
            {"supplierId": supplier, "items": [item]},
        )
    checks.raises(
        "purchase refused: unknown supplier", sim.purchases_complete,
        {"supplierId": 99999, "items": [good_item]},
    )
    checks.raises(
        "purchase refused: empty items", sim.purchases_complete,
        {"supplierId": supplier, "items": []},
    )
    # Zero purchase/selling prices are refused (owner 2026-12-20).
    for label, mutate in [
        ("purchase price zero", {"purchasePrice": 0}),
        ("selling price zero", {"sellingPrice": 0}),
    ]:
        item = dict(good_item)
        item.update(mutate)
        checks.raises(
            f"purchase refused: {label}", sim.purchases_complete,
            {"supplierId": supplier, "items": [item]},
        )

    # Archived medicine: neither sold nor purchased.
    arch = sim.medicines_add(
        {"name": "دواء مؤرشف", "barcode": "VAL-ARCH",
         "selling_price": 10, "min_stock": 0}
    )["id"]
    model.add_medicine(arch, 10, 0)
    sim.medicines_set_archived({"id": arch, "archived": True})
    checks.raises(
        "sale of archived medicine refused", sim.sales_complete,
        [{"id": arch, "quantity": 1}],
    )
    checks.raises(
        "purchase of archived medicine refused", sim.purchases_complete,
        {"supplierId": supplier, "items": [
            {"medicineId": arch, "quantity": 1, "batchNumber": "A1",
             "expiryDate": fut(30), "purchasePrice": 5,
             "sellingPrice": 10}]},
    )

    # Sale from an expired-only batch: stock exists but none is
    # sellable, so the sale is refused as insufficient.
    old_med = sim.medicines_add(
        {"name": "دواء منتهي المخزون", "barcode": "VAL-EXP",
         "selling_price": 10, "min_stock": 0}
    )["id"]
    model.add_medicine(old_med, 10, 0)
    cur = sim.conn.execute(
        "INSERT INTO batches (medicine_id, batch_number, quantity,"
        " purchase_price, selling_price, expiry_date) VALUES"
        " (?, 'OLD', 10, 5, 10, ?)", (old_med, past(10)),
    )
    # Register the hand-made batch in the model under its real id:
    # expired in the model's stock view exactly as in the sim's.
    model.register_batch(cur.lastrowid, old_med, 10, 5, past(10))
    checks.raises(
        "sale with only expired stock refused", sim.sales_complete,
        [{"id": old_med, "quantity": 1}],
    )

    # --- customer payments ------------------------------------------
    for label, data in [
        ("amount zero", {"customerId": cust, "amount": 0}),
        ("amount negative", {"customerId": cust, "amount": -5}),
        ("amount NaN", {"customerId": cust, "amount": nan}),
        ("amount infinite", {"customerId": cust, "amount": inf}),
        ("amount rounds to zero", {"customerId": cust, "amount": 0.001}),
        ("unknown customer", {"customerId": 99999, "amount": 10}),
    ]:
        checks.raises(
            f"payment refused: {label}", sim.customers_record_payment, data
        )

    # Overpayment is hard-rejected (owner decision 2.14.8):
    # exact settlement passes, one piaster above balance fails.
    debt_before = {c["id"]: c["balance"]
                   for c in sim.customers_get_all()}[cust]
    checks.raises(
        "overpayment hard-rejected",
        sim.customers_record_payment,
        {"customerId": cust, "amount": debt_before + 0.01},
    )
    sim.customers_record_payment(
        {"customerId": cust, "amount": debt_before})
    model.customer_payment(cust, debt_before)
    bal = {c["id"]: c["balance"] for c in sim.customers_get_all()}[cust]
    checks.money("exact settlement zeroes balance", bal, 0)
    consume, _ = do_sale(
        sim, model, [(med, 1)], customerId=cust,
        paidDeferred=100, paidCash=0, paidCard=0,
    )
    bal = {c["id"]: c["balance"] for c in sim.customers_get_all()}[cust]
    checks.money("later deferred sale exact", bal, 100)

    # --- expenses / manual treasury / inventory ----------------------
    for label, data in [
        ("amount zero", {"title": "x", "amount": 0, "category": "c"}),
        ("amount negative", {"title": "x", "amount": -1, "category": "c"}),
        ("amount NaN", {"title": "x", "amount": nan, "category": "c"}),
        ("amount garbage string",
         {"title": "x", "amount": "abc", "category": "c"}),
        ("title blank", {"title": "  ", "amount": 5, "category": "c"}),
        ("category blank", {"title": "x", "amount": 5, "category": ""}),
    ]:
        checks.raises(f"expense refused: {label}", sim.expenses_add, data)
    for label, data in [
        ("direction sideways",
         {"direction": "sideways", "amount": 5, "notes": "n"}),
        ("amount negative", {"direction": "in", "amount": -10, "notes": "n"}),
        ("amount zero", {"direction": "in", "amount": 0, "notes": "n"}),
        ("notes blank", {"direction": "in", "amount": 5, "notes": "   "}),
    ]:
        checks.raises(
            f"manual treasury refused: {label}", sim.treasury_add_manual, data
        )
    batch_row = sim.conn.execute(
        "SELECT id, quantity FROM batches WHERE medicine_id = ?"
        " ORDER BY id LIMIT 1", (med,),
    ).fetchone()
    for label, data in [
        ("counted negative",
         {"batchId": batch_row["id"], "countedQuantity": -1}),
        ("counted fractional",
         {"batchId": batch_row["id"], "countedQuantity": 1.5}),
        ("unknown batch", {"batchId": 99999, "countedQuantity": 1}),
        ("difference without reason",
         {"batchId": batch_row["id"],
          "countedQuantity": batch_row["quantity"] + 3}),
    ]:
        checks.raises(
            f"inventory adjust refused: {label}", sim.inventory_adjust, data
        )
    same = sim.inventory_adjust(
        {"batchId": batch_row["id"],
         "countedQuantity": batch_row["quantity"]}
    )
    checks.eq("no-difference count needs no reason",
              same["difference"], 0)

    # --- the v1.3.2 money cap ---------------------------------------
    for label, fn, data in [
        ("expense above cap", sim.expenses_add,
         {"title": "x", "amount": 1e9 + 0.01, "category": "c"}),
        ("payment above cap", sim.customers_record_payment,
         {"customerId": cust, "amount": 1e15}),
        ("manual treasury above cap", sim.treasury_add_manual,
         {"direction": "in", "amount": 1e17, "notes": "n"}),
    ]:
        checks.raises(f"money cap: {label} refused", fn, data)
    exp = sim.expenses_add(
        {"title": "مصروف عند السقف", "amount": 1e9, "category": "c"}
    )
    model.expense_add(exp["id"], 1e9)
    checks.check("expense exactly at the cap accepted", exp["success"])
    checks.raises(
        "money cap: expense update above cap refused",
        sim.expenses_update,
        {"id": exp["id"], "title": "x", "amount": 1e12, "category": "c"},
    )
    sim.expenses_delete(exp["id"])  # owner cleanup: exact reversal
    model.expense_delete(exp["id"])

    # Regression of the original demonstration: after the cap, a
    # normal mixed sequence still sums EXACTLY (Fraction-exact).
    sim.treasury_add_manual(
        {"direction": "in", "amount": 50, "notes": "حركة عادية"}
    )
    model.manual("in", 50)
    sim.treasury_add_manual(
        {"direction": "in", "amount": 25.5, "notes": "حركة عادية"}
    )
    model.manual("in", 25.5)
    exact = Fraction(0)
    for direction, _src, amount in sim.raw_cashbox_movements():
        exact += Fraction(amount).limit_denominator(100) * (
            1 if direction == "in" else -1
        )
    checks.money(
        "ledger still Fraction-exact after cap regression",
        sim.treasury_get_summary()["balance"], float(exact),
    )

    cross_check(sim, model, checks, "S2")
    global_invariants(sim, checks, "S2")


# ---------------------------------------------------------------------------
# S3 — text chaos
# ---------------------------------------------------------------------------

def section_text_chaos(checks):
    print("== S3: text chaos / injection ==")
    sim, model = fresh_owner_sim()
    tables_before = {
        r[0] for r in sim.conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        )
    }

    long_name = "أ" * 10000
    med_long = sim.medicines_add(
        {"name": long_name, "barcode": "LONG1",
         "selling_price": 10, "min_stock": 0}
    )["id"]
    stored = sim.conn.execute(
        "SELECT name FROM medicines WHERE id = ?", (med_long,)
    ).fetchone()["name"]
    checks.eq("10,000-char medicine name stored verbatim",
              stored, long_name)

    injection = "'; DROP TABLE sales;--"
    med_inj = sim.medicines_add(
        {"name": injection, "barcode": "x' OR '1'='1",
         "selling_price": 10, "min_stock": 0}
    )["id"]
    stored = sim.conn.execute(
        "SELECT name, barcode FROM medicines WHERE id = ?", (med_inj,)
    ).fetchone()
    checks.eq("SQL injection name stored as inert text",
              stored["name"], injection)
    checks.eq("SQL injection barcode stored as inert text",
              stored["barcode"], "x' OR '1'='1")
    checks.raises(
        "injection barcode still exact-matches as duplicate",
        sim.medicines_add,
        {"name": "نسخة", "barcode": "x' OR '1'='1",
         "selling_price": 1, "min_stock": 0},
    )
    cust_inj = sim.customers_add(
        {"name": "Robert'); DROP TABLE customers;--",
         "phone": "0100", "notes": "ملاحظة '); DELETE FROM sales;--"}
    )["id"]
    checks.check("injection customer created as plain data", cust_inj > 0)
    sim.expenses_add(
        {"title": "مصروف '); DROP TABLE expenses;--",
         "amount": 5, "category": "عام"}
    )
    tables_after = {
        r[0] for r in sim.conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'"
        )
    }
    checks.eq("no table dropped by any injection string",
              tables_after, tables_before)
    sales_count = sim.conn.execute(
        "SELECT COUNT(*) AS c FROM sales"
    ).fetchone()["c"]
    checks.eq("sales table alive and queryable", sales_count, 0)

    fancy = "دواء 💊\u202b مختلط English 123 \u202c"
    med_fancy = sim.medicines_add(
        {"name": fancy, "barcode": "FANCY",
         "selling_price": 3, "min_stock": 0}
    )["id"]
    stored = sim.conn.execute(
        "SELECT name FROM medicines WHERE id = ?", (med_fancy,)
    ).fetchone()["name"]
    checks.eq("emoji + RTL-control name stored verbatim", stored, fancy)

    med_pad = sim.medicines_add(
        {"name": "باركود بأصفار", "barcode": "  00123  ",
         "selling_price": 3, "min_stock": 0}
    )["id"]
    stored = sim.conn.execute(
        "SELECT barcode FROM medicines WHERE id = ?", (med_pad,)
    ).fetchone()["barcode"]
    checks.eq("barcode trimmed, leading zeros preserved", stored, "00123")
    checks.raises(
        "same barcode without padding is a duplicate",
        sim.medicines_add,
        {"name": "مكرر", "barcode": "00123",
         "selling_price": 1, "min_stock": 0},
    )
    sim.medicines_add({"name": "بلا باركود 1", "selling_price": 1,
                       "min_stock": 0})
    sim.medicines_add({"name": "بلا باركود 2", "selling_price": 1,
                       "min_stock": 0})
    null_barcodes = sim.conn.execute(
        "SELECT COUNT(*) AS c FROM medicines WHERE barcode IS NULL"
    ).fetchone()["c"]
    checks.eq("multiple NULL barcodes coexist", null_barcodes, 2)

    c1 = sim.customers_add({"name": "أحمد محمد"})["id"]
    c2 = sim.customers_add({"name": "أحمد محمد"})["id"]
    checks.check("duplicate customer names are two customers", c1 != c2)
    sup = sim.suppliers_add({"name": "م" * 5000})
    checks.check("5,000-char supplier name accepted", sup["id"] > 0)

    global_invariants(sim, checks, "S3")


# ---------------------------------------------------------------------------
# S4 — CSV chaos through the REAL renderer parser (Node) + import handler
# ---------------------------------------------------------------------------

def run_csv_parser(cases):
    """Extract parseCsvText + csvRowsToMedicines verbatim from
    index.html and run them under Node. Returns {name: result}
    where result is {'rows': [...]} or {'error': message}."""
    start = INDEX_HTML.index("function parseCsvText")
    end_marker = INDEX_HTML.index("return medicines;", start)
    end = INDEX_HTML.index("}", end_marker) + 1
    source = INDEX_HTML[start:end]
    driver = (
        source
        + "\nconst fs = require('fs');"
        + "\nconst cases = JSON.parse(fs.readFileSync(0, 'utf8'));"
        + "\nconst out = {};"
        + "\nfor (const [name, text] of Object.entries(cases)) {"
        # دفعة Excel (109): أخطاء خانات الصف والأعمدة
        # المتجاهلة خصائص على المصفوفة تضيع في JSON؛ تُنقل
        # صراحة كما ترسلها الواجهة في meta.
        + "\n  try { const rows = csvRowsToMedicines(text);"
        + " out[name] = { rows, rowErrors: rows.rowErrors || [],"
        + " ignoredColumns: rows.ignoredColumns || [] }; }"
        + "\n  catch (e) { out[name] = { error: String(e.message || e) }; }"
        + "\n}"
        + "\nprocess.stdout.write(JSON.stringify(out));"
    )
    with tempfile.NamedTemporaryFile(
        "w", suffix=".js", delete=False, encoding="utf-8"
    ) as handle:
        handle.write(driver)
        driver_path = handle.name
    proc = subprocess.run(
        ["node", driver_path],
        input=json.dumps(cases), capture_output=True, text=True,
        timeout=120,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"node CSV driver failed: {proc.stderr[:500]}")
    return json.loads(proc.stdout)


def section_csv_chaos(checks):
    print("== S4: CSV chaos (real parser under Node) ==")
    arabic_header = "الاسم,الباركود,سعر البيع,سعر الشراء,الحد الأدنى"
    good_ar = (
        arabic_header + "\n"
        "بانادول,111,25.5,18,10\n"
        "فيتامين سي,222,40,30,5\n"
    )
    cp1256_text = (
        arabic_header + "\n" + "بانادول,111,25.5,18,10\n"
    )
    mojibake = cp1256_text.encode("cp1256").decode(
        "utf-8", errors="replace"
    )
    cp1256_en = (
        "name,barcode,selling_price\n"
        "بانادول,111,25.5\n"
    ).encode("cp1256").decode("utf-8", errors="replace")
    big_rows = ["name,barcode,selling_price"]
    for i in range(3000):
        big_rows.append(f"دواء {i},B{i:05d},{10 + (i % 50)}")
    cases = {
        "bom_arabic_semicolon": (
            "\ufeffالاسم;الباركود;سعر البيع\n"
            "بانادول;111;25.5\nفيتامين;222;40\n"
        ),
        "utf8_arabic": good_ar,
        "quoted_fields": (
            'name,barcode,selling_price\n'
            '"دواء, بفاصلة",333,15\n'
            '"سطر\nمكسور",444,20\n'
        ),
        "cp1256_arabic_headers": mojibake,
        "cp1256_english_headers": cp1256_en,
        "mixed_delimiters": (
            "name;barcode;selling_price\n"
            "بانادول,111,25.5\n"
        ),
        "unterminated_quote": (
            'name,barcode,selling_price\n'
            '"بانادول,111,25.5\nفيتامين,222,40\n'
        ),
        "extra_columns": (
            "name,barcode,selling_price,extra,junk\n"
            "بانادول,111,25.5,x,y\n"
        ),
        "missing_price_value": (
            "name,barcode,selling_price\n"
            "بانادول,111,\nفيتامين,222,40\n"
        ),
        "dup_barcodes_in_file": (
            "name,barcode,selling_price\n"
            "أول,555,10\nثاني,555,20\nثالث,556,30\n"
        ),
        "empty_file": "",
        "headers_only": "name,barcode,selling_price\n",
        "crlf": "name,barcode,selling_price\r\nبانادول,111,25.5\r\n\r\n",
        "big_file": "\n".join(big_rows),
    }
    results = run_csv_parser(cases)

    def import_into(rows):
        sim, _model = fresh_owner_sim()
        return sim, sim.medicines_import(rows)

    # BOM + ';' + Arabic headers parse fully.
    res = results["bom_arabic_semicolon"]
    checks.eq("BOM/semicolon/Arabic headers: 2 rows parsed",
              len(res.get("rows", [])), 2)
    sim, out = import_into(res["rows"])
    checks.eq("BOM file imports both rows", out["inserted"], 2)

    res = results["utf8_arabic"]
    sim, out = import_into(res.get("rows", []))
    checks.eq("UTF-8 Arabic file imports both rows", out["inserted"], 2)

    # Quoted commas/newlines stay inside their fields.
    res = results["quoted_fields"]
    checks.eq("quoted fields: 2 rows parsed", len(res.get("rows", [])), 2)
    checks.eq("quoted comma stays in the name",
              res["rows"][0]["name"], "دواء, بفاصلة")
    checks.eq("quoted newline stays in the name",
              res["rows"][1]["name"], "سطر\nمكسور")

    # A Windows-1256 file read as UTF-8 (what the renderer does)
    # garbles the Arabic headers -> clean rejection, no import.
    res = results["cp1256_arabic_headers"]
    checks.check(
        "cp1256 Arabic headers rejected cleanly (mojibake)",
        "error" in res, f"got {res}",
    )
    # With English (ASCII) headers the same file parses; the
    # garbled names are stored as inert text — documented.
    res = results["cp1256_english_headers"]
    checks.eq("cp1256 with English headers still parses",
              len(res.get("rows", [])), 1)
    sim, out = import_into(res["rows"])
    checks.eq("mojibake row imports as inert text", out["inserted"], 1)

    # Delimiter is detected from the header line only: ';' header
    # with ',' data rows collapses each row into one field, so the
    # price is missing and every row errors — nothing phantom.
    res = results["mixed_delimiters"]
    sim, out = import_into(res.get("rows", []))
    checks.eq("mixed delimiters import nothing", out["inserted"], 0)
    # دفعة Excel (109): الصف المنهار خانة واحدة خطأ خانات
    # برقمه في rowErrors يصل النتيجة عبر meta.
    checks.check("mixed delimiters produce row errors",
                 len(out["errors"]) + len(res.get("rowErrors", [])) >= 1)

    # An unterminated quote swallows the rest of the file into one
    # field: the parser must not crash, and the import must not
    # create phantom medicines.
    res = results["unterminated_quote"]
    sim, out = import_into(res.get("rows", []))
    med_count = sim.conn.execute(
        "SELECT COUNT(*) AS c FROM medicines"
    ).fetchone()["c"]
    checks.eq("unterminated quote creates no phantom medicines",
              med_count, out["inserted"])
    checks.check("unterminated quote does not crash the parser",
                 "rows" in res or "error" in res)

    res = results["extra_columns"]
    sim, out = import_into(res.get("rows", []))
    checks.eq("extra columns ignored, valid row imports",
              out["inserted"], 1)

    res = results["missing_price_value"]
    sim, out = import_into(res.get("rows", []))
    checks.eq("row with missing price errors, the rest import",
              (out["inserted"], len(out["errors"])), (1, 1))

    res = results["dup_barcodes_in_file"]
    sim, out = import_into(res.get("rows", []))
    checks.eq("in-file duplicate barcodes: first wins",
              (out["inserted"], out["skipped"]), (2, 1))
    checks.eq("skip reason names the in-file duplication",
              out["skippedDetails"][0]["reason"], "الباركود مكرر داخل الملف باسم مختلف")

    checks.check("empty file rejected by the parser",
                 "error" in results["empty_file"])
    res = results["headers_only"]
    checks.eq("headers-only file yields zero rows",
              len(res.get("rows", [])), 0)
    sim, out = import_into(res["rows"])
    checks.eq("headers-only import is a clean no-op",
              (out["inserted"], len(out["errors"])), (0, 0))

    res = results["crlf"]
    sim, out = import_into(res.get("rows", []))
    checks.eq("CRLF + trailing blank lines import cleanly",
              out["inserted"], 1)

    res = results["big_file"]
    sim, out = import_into(res.get("rows", []))
    checks.eq("3,000-row file imports completely",
              out["inserted"], 3000)
    global_invariants(sim, checks, "S4-big")


# ---------------------------------------------------------------------------
# S5 — workflow chaos
# ---------------------------------------------------------------------------

def section_workflow_chaos(checks):
    print("== S5: workflow chaos ==")
    tmp = tempfile.mkdtemp(prefix="phase10-")
    db_path = Path(tmp) / "pharmacy.db"
    sim_a = Sim(db_path)
    sim_a.setup_owner(
        {"username": "owner", "displayName": "المالك",
         "password": "ownerpass123"}
    )
    sim_a.login({"username": "owner", "password": "ownerpass123"})
    evening = sim_a.users_create(
        {"username": "evening", "displayName": "وردية مسائية",
         "password": "eveningpass1", "role": "evening"}
    )
    supplier = sim_a.suppliers_add({"name": "مورد سير العمل"})["id"]
    med = sim_a.medicines_add(
        {"name": "دواء سير العمل", "barcode": "WF1",
         "selling_price": 20, "min_stock": 0}
    )["id"]
    today = date.fromisoformat(sim_a.today)
    sim_a.purchases_complete({
        "supplierId": supplier,
        "items": [{"medicineId": med, "quantity": 30,
                   "batchNumber": "W1",
                   "expiryDate": (today + timedelta(days=60)).isoformat(),
                   "purchasePrice": 12, "sellingPrice": 20}],
    })

    # A second live session (the evening user) on the same file.
    sim_b = Sim(db_path)
    sim_b.login({"username": "evening", "password": "eveningpass1"})
    # The owner deactivates the evening account mid-shift: the
    # live session's very next call dies, and nothing is recorded.
    sim_a.users_set_active({"id": evening["id"], "isActive": False})
    sales_before = sim_b.conn.execute(
        "SELECT COUNT(*) AS c FROM sales"
    ).fetchone()["c"]
    checks.raises(
        "deactivated mid-shift: completion attempt refused",
        sim_b.sales_complete, [{"id": med, "quantity": 1}],
    )
    sales_after = sim_b.conn.execute(
        "SELECT COUNT(*) AS c FROM sales"
    ).fetchone()["c"]
    checks.eq("deactivated mid-shift: no sale recorded",
              sales_after, sales_before)
    checks.eq("deactivated mid-shift: stock untouched",
              stock_of(sim_a, med), 30)
    checks.raises(
        "deactivated user cannot log in again",
        sim_b.login, {"username": "evening", "password": "eveningpass1"},
    )
    sim_b.close()

    # Logout with a "full cart": a cart lives only in the renderer,
    # so an un-completed sale leaves no trace whatsoever.
    sim_a.logout()
    checks.raises(
        "sale while logged out refused", sim_a.sales_complete,
        [{"id": med, "quantity": 1}],
    )
    sim_a.login({"username": "owner", "password": "ownerpass123"})
    checks.eq("no phantom sale after re-login",
              sim_a.conn.execute(
                  "SELECT COUNT(*) AS c FROM sales").fetchone()["c"], 0)

    # Login lockout boundary: 4 failures do not lock; the 5th
    # does; while locked even the correct password is refused;
    # after the lock expires the counter restarts from zero.
    sim_a.logout()
    for i in range(4):
        checks.raises(
            f"wrong password {i + 1}/4 refused", sim_a.login,
            {"username": "owner", "password": "wrongpass"},
        )
    sim_a.login({"username": "owner", "password": "ownerpass123"})
    checks.check("not locked after only 4 failures", True)
    sim_a.logout()
    for i in range(5):
        checks.raises(
            f"wrong password {i + 1}/5 refused", sim_a.login,
            {"username": "owner", "password": "wrongpass"},
        )
    checks.raises(
        "correct password refused while locked", sim_a.login,
        {"username": "owner", "password": "ownerpass123"},
    )
    lock_row = sim_a.conn.execute(
        "SELECT value FROM settings WHERE key = 'login_lock:4c1029697ee358715d3a14a2add817c4b01651440de808371f78165ac90dc581'"
    ).fetchone()
    lock = json.loads(lock_row["value"])
    lock["lockedUntil"] = 1  # the lock's 5 minutes have passed
    sim_a.conn.execute(
        "UPDATE settings SET value = ? WHERE key = 'login_lock:4c1029697ee358715d3a14a2add817c4b01651440de808371f78165ac90dc581'",
        (json.dumps(lock),),
    )
    sim_a.login({"username": "owner", "password": "ownerpass123"})
    checks.check("login succeeds the moment the lock expires", True)
    sim_a.logout()
    checks.raises(
        "one wrong attempt after expiry refused", sim_a.login,
        {"username": "owner", "password": "wrongpass"},
    )
    lock_row = sim_a.conn.execute(
        "SELECT value FROM settings WHERE key = 'login_lock:4c1029697ee358715d3a14a2add817c4b01651440de808371f78165ac90dc581'"
    ).fetchone()
    checks.eq("failure counter restarted from 1 after expiry",
              json.loads(lock_row["value"])["failures"], 1)
    sim_a.login({"username": "owner", "password": "ownerpass123"})

    # Clock chaos: rows stamped in the future / past by a jumping
    # device clock are classified by their stored timestamps;
    # reports never crash on them.
    conn = sim_a.conn
    conn.execute(
        "INSERT INTO sales (total, discount, paid_cash, paid_card,"
        " deferred_amount, created_at) VALUES"
        " (100, 0, 100, 0, 0, '2999-01-01 00:00:00')"
    )
    future_sale = conn.execute("SELECT last_insert_rowid() AS id").fetchone()["id"]
    conn.execute(
        "INSERT INTO sale_items (sale_id, medicine_id, medicine_name,"
        " quantity, unit_price, line_total, unit_cost, cost_recorded)"
        " VALUES (?, ?, 'دواء سير العمل', 1, 100, 100, 12, 1)",
        (future_sale, med),
    )
    all_profit = sim_a.reports_get_profit("all")
    today_profit = sim_a.reports_get_profit("today")
    checks.eq(
        "future-stamped sale counted in 'all' but not 'today'",
        (all_profit["invoice_count"], today_profit["invoice_count"]),
        (1, 0),
    )
    summary = sim_a.reports_shift_summary({})
    checks.check("shift summary survives clock chaos",
                 summary is not None)

    # Truncated / corrupt restore files: every one refused, and
    # the live database is byte-for-byte the same afterwards.
    backup_path = Path(tmp) / "good-backup.db"
    sim_a.backup_create_manual(backup_path)
    counts_before = sim_a._core_counts()
    raw = backup_path.read_bytes()
    variants = {
        "truncated to half": raw[: len(raw) // 2],
        "truncated to 100 bytes": raw[:100],
        "empty file": b"",
        "header zeroed": b"\x00" * 16 + raw[16:],
        "random garbage": bytes(random.Random(7).randrange(256)
                                for _ in range(4096)),
    }
    for label, blob in variants.items():
        bad_path = Path(tmp) / ("bad-" + label.replace(" ", "-") + ".db")
        bad_path.write_bytes(blob)
        checks.raises(
            f"restore refused: {label}", sim_a.backup_restore, bad_path
        )
        checks.eq(
            f"live DB untouched after: {label}",
            sim_a._core_counts(), counts_before,
        )
    # A restore lands on the BACKUP's contents, which predate the
    # 'backup_create' audit row written into the live DB after the
    # file was made — so compare against the file's own counts.
    backup_counts = sim_a.inspect_db_file(backup_path)["counts"]
    sim_a.backup_restore(backup_path)
    checks.eq("valid restore still works after the refusals",
              sim_a._core_counts(), backup_counts)
    # The restore relaunches the app: the session is gone and the
    # owner logs in again before any further handler runs.
    sim_a.login({"username": "owner", "password": "ownerpass123"})
    global_invariants(sim_a, checks, "S5")
    sim_a.close()


# ---------------------------------------------------------------------------
# S6 — seeded random barrage
# ---------------------------------------------------------------------------

def section_barrage(checks):
    print("== S6: seeded random barrage ==")
    rng = random.Random(SEED)
    sim, model = fresh_owner_sim()
    today = date.fromisoformat(sim.today)
    fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731
    past = lambda n: (today - timedelta(days=n)).isoformat()  # noqa: E731
    supplier = sim.suppliers_add({"name": "مورد القصف"})["id"]
    med_ids = []
    for i in range(6):
        med_id = sim.medicines_add(
            {"name": f"دواء قصف {i}", "barcode": f"FUZZ{i}",
             "selling_price": 10 + i * 7, "min_stock": 0}
        )["id"]
        med_ids.append(med_id)
        sim.purchases_complete({
            "supplierId": supplier,
            "items": [{"medicineId": med_id, "quantity": 400,
                       "batchNumber": f"F{i}", "expiryDate": fut(120),
                       "purchasePrice": 5 + i, "sellingPrice": 10 + i * 7}],
        })
    cust = sim.customers_add({"name": "عميل القصف"})["id"]
    seed_sale = sim.sales_complete(
        [{"id": med_ids[0], "quantity": 20}]
    )
    seed_det = sim.sales_get_return_details(seed_sale["saleId"])
    seed_item = seed_det["items"][0]["id"]

    evil_numbers = [
        0, -1, -0.5, 1, 2, 3, 0.01, 0.001, 99.99, 1e6, 1e9, 1e12,
        float("nan"), float("inf"), -float("inf"), None, "5", "abc",
        "", True, False, 2.5, -0.0, 1e15, 1e17,
    ]
    evil_ids = [0, -3, 1, 99999, None, "1", 1.5, True]
    attempts = 0
    accepted = 0
    crashes = []

    def attempt(fn, payload):
        nonlocal attempts, accepted
        attempts += 1
        try:
            fn(payload)
            accepted += 1
        except SimError:
            pass
        except Exception as exc:  # any other failure mode = a bug
            crashes.append(
                f"{fn.__name__} {payload!r:.120} -> "
                f"{type(exc).__name__}: {exc}"
            )

    for _ in range(3000):
        kind = rng.randrange(9)
        if kind == 0:
            attempt(sim.sales_complete, [
                {"id": rng.choice(med_ids + evil_ids),
                 "quantity": rng.choice(evil_numbers)}
                for _ in range(rng.randrange(1, 4))
            ])
        elif kind == 1:
            attempt(sim.sales_complete, {
                "items": [{"id": rng.choice(med_ids),
                           "quantity": rng.choice([1, 2, 3])}],
                "discount": rng.choice(evil_numbers),
                "paidCash": rng.choice(evil_numbers),
                "paidCard": rng.choice(evil_numbers),
                "paidDeferred": rng.choice(evil_numbers),
                "customerId": rng.choice([cust, None, 99999]),
            })
        elif kind == 2:
            attempt(sim.sales_return, {
                "saleId": rng.choice(
                    [seed_sale["saleId"], 99999, 0, -1, None]
                ),
                "items": [{"saleItemId": rng.choice(
                    [seed_item, 99999, 0, None]),
                    "quantity": rng.choice(evil_numbers)}],
            })
        elif kind == 3:
            attempt(sim.purchases_complete, {
                "supplierId": rng.choice([supplier, 99999, None]),
                "items": [{
                    "medicineId": rng.choice(med_ids + evil_ids),
                    "quantity": rng.choice(evil_numbers),
                    "batchNumber": rng.choice(["B1", "", None, "x" * 500]),
                    "expiryDate": rng.choice(
                        [fut(30), past(1), "2027-13-40", "", None,
                         "06/12/2027"]
                    ),
                    "purchasePrice": rng.choice(evil_numbers),
                    "sellingPrice": rng.choice(evil_numbers),
                }],
            })
        elif kind == 4:
            attempt(sim.customers_record_payment, {
                "customerId": rng.choice([cust, 99999, 0, None]),
                "amount": rng.choice(evil_numbers),
            })
        elif kind == 5:
            attempt(sim.expenses_add, {
                "title": rng.choice(["مصروف", "", "  ", "x" * 3000,
                                     "'; DROP TABLE expenses;--"]),
                "amount": rng.choice(evil_numbers),
                "category": rng.choice(["عام", "", None]),
            })
        elif kind == 6:
            attempt(sim.treasury_add_manual, {
                "direction": rng.choice(["in", "out", "sideways", None]),
                "amount": rng.choice(evil_numbers),
                "notes": rng.choice(["بيان", "", "  ", None]),
            })
        elif kind == 7:
            attempt(sim.medicines_add, {
                "name": rng.choice(["دواء", "", "  ", "د" * 5000,
                                    "'; DROP TABLE medicines;--", None]),
                "barcode": rng.choice([None, "", "FUZZ0", "جديد",
                                       "  777  ", "x" * 1000]),
                "selling_price": rng.choice(evil_numbers),
                "min_stock": rng.choice([0, 10, -1, 1.5, None, "5"]),
            })
        else:
            batch = sim.conn.execute(
                "SELECT id FROM batches ORDER BY RANDOM() LIMIT 1"
            ).fetchone()
            attempt(sim.inventory_adjust, {
                "batchId": batch["id"] if batch else 99999,
                "countedQuantity": rng.choice(
                    [0, 1, 5, 400, -1, 10**9, "3", None, 2.5]
                ),
                "reason": rng.choice(["جرد", "", None]),
            })

    print(f"  barrage: {attempts} attempts, {accepted} accepted, "
          f"{attempts - accepted - len(crashes)} cleanly refused, "
          f"{len(crashes)} crashes")
    checks.eq("barrage produced zero non-SimError crashes",
              len(crashes), 0)
    for crash in crashes[:10]:
        print("  CRASH: " + crash)
    checks.check("barrage actually exercised acceptances", accepted > 30,
                 f"accepted={accepted}")
    audit_count = sim.conn.execute(
        "SELECT COUNT(*) AS c FROM audit_log"
    ).fetchone()["c"]
    checks.check("audit log kept recording through the barrage",
                 audit_count > 50, f"audit rows={audit_count}")
    global_invariants(sim, checks, "S6")


# ---------------------------------------------------------------------------

def main():
    checks = Checks("phase10_human_error")
    section_static(checks)
    section_double_submit(checks)
    section_impossible_values(checks)
    section_text_chaos(checks)
    section_csv_chaos(checks)
    section_workflow_chaos(checks)
    section_barrage(checks)
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
