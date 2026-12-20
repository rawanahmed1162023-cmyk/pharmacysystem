#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 14 — Percent discount at sale time (v1.5.0) test battery
================================================================

The owner asked for a field to grant a percentage discount
(5%, or any percent) while selling. Design (NO database change):

  * `sales.discount` stays a final EGP amount, now always a
    half-pound multiple (owner decision 2026-12-19: discount
    amounts round UP to the nearest 0.50). The payload also
    carries discountType/discountValue so the server recomputes
    the rounding and checks the shift cap without manual
    exploitation; downstream consumers keep working on the
    stored amount exactly as before.
  * In the sales screen the existing amount/percent toggle now
    converts a percent with EXACT integer-cents arithmetic —
    `percentDiscountCents(subtotalCents, pctHundredths)` =
    round_half_up(subtotalCents * pctHundredths / 10000) — the
    same integer-cents discipline as the 1.3.1 return fix. The
    pre-1.5.0 renderer computed subtotal * pct / 100 in binary
    float and rounded, which drifts a full cent whenever the
    exact result lands on a half cent and the binary product
    falls a hair below it (verified in real JS: 50% of 274.21
    = 137.105 became 137.10; 50% of 19.99 = 9.995 became 9.99).
  * The entered percent is a whole number only (3%, 4%, 5%,
    6%; no 5.1% or 5.01%) and is converted internally to
    integer hundredths of a percent before converting, the
    discount is recomputed live on every cart change, and
    completeSale recomputes it at send time from the current
    percent and the current cart — the payload carries the
    final `discount` amount plus its type and original value.
  * Switching the toggle mid-invoice freezes the currently
    effective discount as a fixed amount (percent -> amount),
    or derives an approximate percent from the current amount
    (amount -> percent, inherently approximate because a
    cent-rounded amount need not correspond to an exact
    percent).

What is EXTRACTED VERBATIM and EXECUTED:
  * percentDiscountCents from index.html, run under Node by
    tests/phase14_percent_discount_node.js over directed cases
    (whole percents, half-cent traps, clamps) plus a
    seeded random sweep, each compared against a Fraction-exact
    round-half-up expectation computed independently here.

What is SIMULATED:
  * The end-to-end money path reuses the mega-test harness
    (tests/mega/harness.py — the line-order-faithful mirror of
    the real handlers over the real schema): sales whose
    discount amount comes from the extracted JS conversion are
    completed and then fully returned; the stored discount, the
    net total and the total refund must match to the cent, with
    the harness model cross-check at the end.
  * The DOM itself (toggle behaviour, live recompute wiring) is
    covered by static checks — the live run on Windows remains
    part of the final acceptance phase.

Run:  python3 tests/phase14_percent_discount.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import json
import math
import random
import re
import subprocess
import sys
import tempfile
from datetime import date, timedelta
from fractions import Fraction
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")

PASSED = 0
FAILED = 0
FAILURES = []


def check(name, condition, detail=""):
    global PASSED, FAILED
    if condition:
        PASSED += 1
        print(f"  PASS  {name}")
    else:
        FAILED += 1
        FAILURES.append(name)
        print(f"  FAIL  {name}  {detail}")


def js_round2(x):
    """Mirror of the pre-1.5.0 float rounding Math.round(x*100)/100."""
    return math.floor(x * 100 + 0.5) / 100


def expected_cents(subtotal_cents, pct_hundredths):
    """Fraction-exact expectation with the documented clamps."""
    sub = max(int(subtotal_cents), 0)
    pct = min(max(int(pct_hundredths), 0), 10000)
    if sub <= 0 or pct <= 0:
        return 0
    if pct >= 10000:
        return sub
    exact = Fraction(sub * pct, 10000)
    return min(math.ceil(exact / 50) * 50, sub)


def section(src, start_marker, end_marker):
    a = src.index(start_marker)
    b = src.index(end_marker, a + len(start_marker))
    return src[a:b]


# ---------------------------------------------------------------------------
# 1. The extracted conversion, executed under Node vs Fraction-exact math
# ---------------------------------------------------------------------------

print("== 1. percentDiscountCents: extracted JS vs Fraction-exact ==")

DIRECTED = [
    # (subtotal_cents, pct_hundredths)
    (0, 500), (10000, 0), (10000, 500), (10000, 10000),
    (10000, 250), (10000, 3333), (10000, 1), (10000, 9999),
    (9999, 5000), (27421, 5000), (1999, 5000),
    (1, 5000), (3, 5000), (2, 2500),
    (7, 3333), (10, 3333), (99, 500), (100, 500), (101, 500),
    (3333, 250), (9999, 250), (1234567, 275), (50000000, 500),
    (50000000, 9999), (10000, 10001), (10000, 15000),
    (10000, -500), (1, 10000), (1, 1), (0, 0),
]

rng = random.Random(1500)
RANDOM_CASES = [
    (rng.randint(0, 5_000_000), rng.randint(-1000, 11000))
    for _ in range(400)
]

ALL_CASES = DIRECTED + RANDOM_CASES

with tempfile.TemporaryDirectory() as tmp:
    cases_path = Path(tmp) / "cases.json"
    cases_path.write_text(json.dumps(ALL_CASES), encoding="utf-8")
    proc = subprocess.run(
        ["node", str(REPO / "tests" / "phase14_percent_discount_node.js"),
         str(cases_path)],
        capture_output=True, text=True, timeout=120,
    )

check("node helper ran", proc.returncode == 0, proc.stderr[-500:])
result_line = next(
    (ln for ln in proc.stdout.splitlines() if ln.startswith("RESULT_JSON ")),
    "",
)
results = json.loads(result_line[len("RESULT_JSON "):])["results"] \
    if result_line else []
check("node helper returned every case", len(results) == len(ALL_CASES))

by_case = dict(zip([tuple(c) for c in ALL_CASES], results))

mismatches = [
    (case, by_case[case], expected_cents(*case))
    for case in by_case
    if by_case[case] != expected_cents(*case)
]
check(
    "all directed + random cases match Fraction-exact ceil-to-50c",
    not mismatches,
    str(mismatches[:5]),
)

over = [
    (case, by_case[case]) for case in by_case
    if not (0 <= by_case[case] <= max(case[0], 0))
]
check("conversion never exceeds the subtotal and never goes negative",
      not over, str(over[:5]))

full = [
    (case, by_case[case]) for case in by_case
    if case[1] >= 10000 and case[0] > 0 and by_case[case] != case[0]
]
check("100% (and above, clamped) always equals the subtotal exactly",
      not full, str(full[:5]))

# Named cases — the documented half-cent traps and headline percents.
check("5% of 100.00 = 5.00", by_case[(10000, 500)] == 500)
check("2.5% of 100.00 = 2.50", by_case[(10000, 250)] == 250)
check("33.33% of 100.00 = 33.50 (rounded up)", by_case[(10000, 3333)] == 3350)
check("0% always yields 0", by_case[(10000, 0)] == 0)
check("100% of 100.00 = the full 100.00", by_case[(10000, 10000)] == 10000)
check(
    "exact half-cent rounds up: 50% of 99.99 = 50.00 (4999.5 -> 5000)",
    by_case[(9999, 5000)] == 5000,
)
check(
    "50% of 274.21 = 137.50 (exact 137.105 rounded up)",
    by_case[(27421, 5000)] == 13750,
)
check(
    "half-cent trap: 50% of 19.99 = 10.00 (exact), not 9.99",
    by_case[(1999, 5000)] == 1000,
)
check(
    "documented: pre-1.5.0 float formula loses the cent on 274.21 @ 50%",
    js_round2(274.21 * 50 / 100) == 137.10,
)
check(
    "documented: pre-1.5.0 float formula loses the cent on 19.99 @ 50%",
    js_round2(19.99 * 50 / 100) == 9.99,
)
check("discount capped at subtotal: 50% of 0.01 = 0.01",
      by_case[(1, 5000)] == 1)
check("150% clamps to the subtotal", by_case[(10000, 15000)] == 10000)
check("negative percent yields 0", by_case[(10000, -500)] == 0)

# ---------------------------------------------------------------------------
# 2. Static checks: wiring, toggle behaviour, send-time recompute
# ---------------------------------------------------------------------------

print("== 2. Static checks on index.html ==")

check(
    "percentDiscountCents is defined with the integer formula",
    "function percentDiscountCents(subtotalCents, pctHundredths)"
    in INDEX_HTML
    and "10000 * 50" in INDEX_HTML,
)

conv_body = section(
    INDEX_HTML,
    "function percentDiscountCents",
    "function saleDiscountFor",
)
check(
    "conversion clamps the percent to [0, 10000] and the subtotal to >= 0",
    "10000" in conv_body and "Math.min" in conv_body
    and "Math.max" in conv_body,
)

for_body = section(
    INDEX_HTML,
    "function saleDiscountFor",
    "function currentSaleDiscount",
)
check(
    "percent path accepts whole percent only and converts in cents",
    "Number.isInteger(raw)" in for_body
    and "percentDiscountCents(subtotalCents, raw * 100)" in for_body
    and "type === 'percent'" in for_body,
)
check(
    "amount path rounds up to half pound, capped at subtotal",
    "roundedDiscountCents(Math.round(raw * 100))" in for_body
    and "subtotalCents" in for_body,
)

cur_body = section(
    INDEX_HTML,
    "function currentSaleDiscount",
    "function onSaleDiscountTypeChange",
)
check(
    "currentSaleDiscount delegates to saleDiscountFor with the live fields",
    "saleDiscountFor(subtotal, raw, type)" in cur_body,
)

check(
    "toggle offers amount and percent with the spec labels",
    '<option value="amount">مبلغ (جنيه)</option>' in INDEX_HTML
    and '<option value="percent">نسبة (%)</option>' in INDEX_HTML,
)

switch_body = section(
    INDEX_HTML,
    "function onSaleDiscountTypeChange",
    "function saleMoneySummary",
)
check(
    "switch handler freezes the effective discount when going to amount",
    "effective.toFixed(2)" in switch_body,
)
check(
    "switch handler derives a whole percent when going to percent",
    "Math.round((effective / subtotal) * 100)" in switch_body,
)
check(
    "switch handler refreshes the summary after converting",
    "updateSaleSummary()" in switch_body,
)
check(
    "toggle change is wired to the switch handler",
    "addEventListener('change', onSaleDiscountTypeChange)" in INDEX_HTML,
)

render_body = section(
    INDEX_HTML, "function renderSaleItems(", "function saleSubtotal(",
)
check(
    "cart changes recompute the summary (percent follows the cart live)",
    "updateSaleSummary();" in render_body,
)
check(
    "discount typing recomputes the summary live",
    re.search(
        r"saleDiscountValue'\)\s*\.addEventListener\('input',"
        r" updateSaleSummary\)",
        INDEX_HTML,
    ) is not None,
)

complete_body = section(
    INDEX_HTML,
    "async function completeSale(",
    "async function openSalesHistory(",
)
check(
    "completeSale recomputes the money summary at send time",
    "const { discount, net } = saleMoneySummary();" in complete_body,
)
check(
    "the payload carries the final discount amount (6C contract)",
    re.search(r"payload = \{\s*items:.*?\bdiscount\b",
              complete_body, re.S) is not None,
)
check(
    "logout cleanup resets the discount type to amount",
    "clearValue('saleDiscountType', 'amount')" in INDEX_HTML,
)
check(
    "post-sale reset restores amount mode",
    "getElementById('saleDiscountType').value = 'amount'" in INDEX_HTML,
)

# ---------------------------------------------------------------------------
# 3. Static checks: the server contract and the schema did not move
# ---------------------------------------------------------------------------

print("== 3. Server contract / schema unchanged ==")

check(
    "sales.discount is still the 6C amount column",
    "ALTER TABLE sales ADD COLUMN discount REAL NOT NULL DEFAULT 0"
    in DATABASE_JS,
)
check(
    "no percent column was added anywhere in the schema",
    "discount_percent" not in DATABASE_JS
    and "discount_pct" not in DATABASE_JS,
)
check(
    "the server still validates the discount as an amount vs the subtotal",
    "الخصم أكبر من إجمالي الفاتورة" in INDEX_JS,
)
check(
    "server recomputes percent discount with the same rounding",
    "function percentDiscountCents" in INDEX_JS
    and "discountTypeInput" in INDEX_JS,
)

# ---------------------------------------------------------------------------
# 4. End-to-end mirror: percent-derived discounts through sale + full return
# ---------------------------------------------------------------------------

print("== 4. End-to-end mirror (mega harness): sale + full return ==")

sys.path.insert(0, str(REPO / "tests" / "mega"))
import harness  # noqa: E402

mchecks = harness.Checks("phase14_percent_discount_e2e")
sim, model = harness.fresh_owner_sim()
today = date.fromisoformat(sim.today)
fut = lambda n: (today + timedelta(days=n)).isoformat()  # noqa: E731

supplier = sim.suppliers_add({"name": "مورد النسبة"})["id"]
med_y = sim.medicines_add(
    {"name": "دواء ص", "barcode": "PY1", "selling_price": 33.33,
     "min_stock": 0}
)["id"]
med_p = sim.medicines_add(
    {"name": "دواء ف", "barcode": "PP1", "selling_price": 274.21,
     "min_stock": 0}
)["id"]
med_x = sim.medicines_add(
    {"name": "دواء س", "barcode": "PX1", "selling_price": 100,
     "min_stock": 0}
)["id"]
model.add_medicine(med_y, 33.33, 0)
model.add_medicine(med_p, 274.21, 0)
model.add_medicine(med_x, 100, 0)
harness.do_purchase(sim, model, supplier, [
    {"medicineId": med_y, "quantity": 100, "batchNumber": "YB",
     "expiryDate": fut(200), "purchasePrice": 20, "sellingPrice": 33.33},
    {"medicineId": med_p, "quantity": 50, "batchNumber": "PB",
     "expiryDate": fut(200), "purchasePrice": 150, "sellingPrice": 274.21},
    {"medicineId": med_x, "quantity": 50, "batchNumber": "XB",
     "expiryDate": fut(200), "purchasePrice": 60, "sellingPrice": 100},
])


def stored_sale(sale_id):
    return sim.conn.execute(
        "SELECT discount, total FROM sales WHERE id = ?", (sale_id,)
    ).fetchone()


def egp(cents):
    return cents / 100


# A) 3 x 33.33 = 99.99 at 50% -> discount 50.00, net 49.99,
#    full return refunds the whole net to the cent.
disc_a = egp(by_case[(9999, 5000)])
sa, _ = harness.do_sale(sim, model, [(med_y, 3)], discount=disc_a)
row_a = stored_sale(sa["saleId"])
mchecks.money("A: stored discount is the percent conversion (50.00)",
              row_a[0], 50.00)
mchecks.money("A: stored net is 49.99", row_a[1], 49.99)
ra, expa = harness.do_sale_return(sim, model, sa["saleId"], [(0, 3)])
mchecks.money("A: full return refunds the net exactly (49.99)",
              ra["totalRefund"], 49.99)
mchecks.money("A: model refund agrees", ra["totalRefund"], expa[0])

# B) 1 x 274.21 at 50% -> discount 137.50 (rounded up),
#    net 136.71, refunded exactly.
disc_b = egp(by_case[(27421, 5000)])
sb, _ = harness.do_sale(sim, model, [(med_p, 1)], discount=disc_b)
row_b = stored_sale(sb["saleId"])
mchecks.money("B: stored discount rounded up (137.50)",
              row_b[0], 137.50)
mchecks.money("B: stored net is 136.71", row_b[1], 136.71)
rb, expb = harness.do_sale_return(sim, model, sb["saleId"], [(0, 1)])
mchecks.money("B: full return refunds the net exactly (136.71)",
              rb["totalRefund"], 136.71)
mchecks.money("B: model refund agrees", rb["totalRefund"], expb[0])

# C) 100% discount: net zero, sale completes, return refunds zero.
disc_c = egp(by_case[(10000, 10000)])
sc, _ = harness.do_sale(sim, model, [(med_x, 1)], discount=disc_c)
row_c = stored_sale(sc["saleId"])
mchecks.money("C: stored discount is the full subtotal (100.00)",
              row_c[0], 100.00)
mchecks.money("C: stored net is zero", row_c[1], 0)
rc, expc = harness.do_sale_return(sim, model, sc["saleId"], [(0, 1)])
mchecks.money("C: full return of a 100%-discounted sale refunds zero",
              rc["totalRefund"], 0)
mchecks.money("C: model refund agrees", rc["totalRefund"], expc[0])

# D) 3 x 33.33 at 2.5% -> discount 2.50, net 97.49; two partial
#    returns must close on the net exactly (cumulative rounding).
disc_d = egp(by_case[(9999, 250)])
sd, _ = harness.do_sale(sim, model, [(med_y, 3)], discount=disc_d)
row_d = stored_sale(sd["saleId"])
mchecks.money("D: stored discount is 2.50", row_d[0], 2.50)
mchecks.money("D: stored net is 97.49", row_d[1], 97.49)
rd1, _ = harness.do_sale_return(sim, model, sd["saleId"], [(0, 1)])
rd2, _ = harness.do_sale_return(sim, model, sd["saleId"], [(0, 2)])
mchecks.money(
    "D: partial refunds sum to the net exactly (97.49)",
    round(rd1["totalRefund"] + rd2["totalRefund"], 2), 97.49,
)

harness.cross_check(sim, model, mchecks, "phase14 final")
sim.close()

PASSED += mchecks.passed
FAILED += mchecks.failed
FAILURES.extend(mchecks.failures)

# ---------------------------------------------------------------------------

print()
print(f"TOTAL: {PASSED + FAILED} checks — {PASSED} passed, {FAILED} failed")
if FAILURES:
    print("Failures:")
    for name in FAILURES:
        print(f"  - {name}")
sys.exit(1 if FAILED else 0)
