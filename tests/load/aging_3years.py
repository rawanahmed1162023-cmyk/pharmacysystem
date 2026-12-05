#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
محاكاة شيخوخة 3 سنوات: تشغيل صيدلية متوسطة افتراضيًا من 2027-01-01
إلى 2029-12-31 بنفس مخطط قاعدة البيانات الحقيقي ومنطق FEFO والخزينة،
ثم قياس الأداء والسلامة والتطابق المحاسبي عند كل سنة.
الافتراضات: 800 دواء، ~110 فاتورة بيع/يوم، شراء كل 3 أيام،
مرتجعات مبيعات ~1.5%، مصروفان/يوم.
"""
import os
import random
import re
import sqlite3
import sys
import time
from datetime import date, timedelta

random.seed(20261205)
DB_PATH = "/tmp/aging3/pharmacy.db"
os.makedirs("/tmp/aging3", exist_ok=True)
if os.path.exists(DB_PATH):
    os.remove(DB_PATH)

SRC = open("database.js", encoding="utf-8").read()
stmts = []
for block in re.findall(r"db\.exec\(`(.*?)`\);", SRC, re.S):
    stmts += re.findall(
        r"CREATE TABLE IF NOT EXISTS \w+ \(.*?^\s*\)", block, re.S | re.M
    )
    stmts += re.findall(r"CREATE INDEX IF NOT EXISTS [^;]+;", block, re.S)
schema = ";\n".join(stmts) + ";"

con = sqlite3.connect(DB_PATH)
con.execute("PRAGMA journal_mode = WAL")
con.execute("PRAGMA synchronous = OFF")
con.execute("PRAGMA foreign_keys = ON")
con.executescript(schema)
con.execute("ALTER TABLE medicines ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0")
con.execute("PRAGMA user_version = 1")

N_MED = 800
for i in range(1, N_MED + 1):
    con.execute(
        "INSERT INTO medicines (id, name, barcode, min_stock) VALUES (?, ?, ?, 10)",
        (i, f"دواء {i:04d}", f"622{i:010d}"),
    )
for i in range(1, 31):
    con.execute("INSERT INTO suppliers (id, name) VALUES (?, ?)", (i, f"مورد {i}"))
con.execute(
    "INSERT INTO users (id, username, display_name, password_hash, role)"
    " VALUES (1, 'owner', 'المالك', 'x', 'owner')"
)
con.commit()

# نموذج المخزون في الذاكرة: med_id -> قائمة تشغيلات مرتبة FEFO
stock = {i: [] for i in range(1, N_MED + 1)}
next_batch = 1
next_purchase = 1
expected_cash = 0.0
expected_revenue = 0.0
expected_cogs = 0.0
past_items = []  # (sale_item_id, med, [(batch_id, qty, cost)], price, returned)
stats = {"sales": 0, "returns": 0, "purchases": 0, "expenses": 0}

batch_updates = {}


def flush_batch_updates(cur):
    if batch_updates:
        cur.executemany(
            "UPDATE batches SET quantity = ? WHERE id = ?",
            [(q, bid) for bid, q in batch_updates.items()],
        )
        batch_updates.clear()


def do_purchase(cur, day):
    global next_batch, next_purchase, expected_cash
    supplier = random.randint(1, 30)
    cur.execute(
        "INSERT INTO purchases (id, supplier_id, invoice_number, total, created_at)"
        " VALUES (?, ?, ?, 0, ?)",
        (next_purchase, supplier, f"INV-{next_purchase}", day.isoformat() + " 09:00:00"),
    )
    total = 0.0
    for _ in range(random.randint(12, 20)):
        med = random.randint(1, N_MED)
        qty = random.randint(40, 120)
        cost = round(random.uniform(5, 400) * 2) / 2
        price = round(cost * random.uniform(1.15, 1.45) * 2) / 2
        expiry = day + timedelta(days=random.randint(240, 900))
        cur.execute(
            "INSERT INTO batches (id, medicine_id, batch_number, quantity,"
            " purchase_price, selling_price, expiry_date, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (next_batch, med, f"B{next_batch}", qty, cost, price,
             expiry.isoformat(), day.isoformat() + " 09:00:00"),
        )
        cur.execute(
            "INSERT INTO purchase_items (purchase_id, medicine_id, batch_id,"
            " quantity, purchase_price, selling_price, expiry_date)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (next_purchase, med, next_batch, qty, cost, price, expiry.isoformat()),
        )
        stock[med].append(
            {"id": next_batch, "qty": qty, "expiry": expiry, "cost": cost, "price": price}
        )
        stock[med].sort(key=lambda b: b["expiry"])
        next_batch += 1
        total += qty * cost
    cur.execute("UPDATE purchases SET total = ? WHERE id = ?", (total, next_purchase))
    cur.execute(
        "INSERT INTO cashbox_transactions (direction, source, reference_id, amount, created_at)"
        " VALUES ('out', 'purchase', ?, ?, ?)",
        (next_purchase, total, day.isoformat() + " 09:05:00"),
    )
    cur.execute(
        "INSERT INTO audit_log (user_id, username, action, entity, entity_id, created_at)"
        " VALUES (1, 'owner', 'purchase_create', 'purchases', ?, ?)",
        (next_purchase, day.isoformat() + " 09:05:00"),
    )
    expected_cash -= total
    stats["purchases"] += 1
    next_purchase += 1


def sellable(med, day):
    return [b for b in stock[med] if b["qty"] > 0 and b["expiry"] >= day]


def do_sale(cur, day, seq):
    global expected_cash, expected_revenue, expected_cogs
    ts = day.isoformat() + f" {8 + seq % 12:02d}:{seq % 60:02d}:00"
    items = []
    for _ in range(random.randint(1, 4)):
        for _try in range(6):
            med = random.randint(1, N_MED)
            avail = sellable(med, day)
            if sum(b["qty"] for b in avail) >= 1:
                break
        else:
            continue
        want = random.randint(1, 3)
        allocs = []
        for b in avail:
            if want == 0:
                break
            take = min(b["qty"], want)
            b["qty"] -= take
            batch_updates[b["id"]] = b["qty"]
            allocs.append((b["id"], take, b["cost"]))
            want -= take
        got = sum(a[1] for a in allocs)
        if got == 0:
            continue
        price = avail[0]["price"]
        items.append((med, got, price, allocs))
    if not items:
        return
    total = sum(got * price for _m, got, price, _a in items)
    cur.execute("INSERT INTO sales (total, created_at) VALUES (?, ?)", (total, ts))
    sale_id = cur.lastrowid
    for med, got, price, allocs in items:
        cur.execute(
            "INSERT INTO sale_items (sale_id, medicine_id, medicine_name, quantity,"
            " unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?)",
            (sale_id, med, f"دواء {med:04d}", got, price, got * price),
        )
        si_id = cur.lastrowid
        cur.executemany(
            "INSERT INTO sale_item_batches (sale_item_id, batch_id, quantity, unit_cost)"
            " VALUES (?, ?, ?, ?)",
            [(si_id, bid, q, c) for bid, q, c in allocs],
        )
        expected_cogs += sum(q * c for _b, q, c in allocs)
        past_items.append([si_id, sale_id, med, allocs, price, 0])
    if len(past_items) > 20000:
        del past_items[:10000]
    cur.execute(
        "INSERT INTO cashbox_transactions (direction, source, reference_id, amount, created_at)"
        " VALUES ('in', 'sale', ?, ?, ?)",
        (sale_id, total, ts),
    )
    cur.execute(
        "INSERT INTO audit_log (user_id, username, action, entity, entity_id, created_at)"
        " VALUES (1, 'owner', 'sale_create', 'sales', ?, ?)",
        (sale_id, ts),
    )
    expected_cash += total
    expected_revenue += total
    stats["sales"] += 1


def do_returns(cur, day, count):
    global expected_cash, expected_revenue, expected_cogs
    done = 0
    tries = 0
    while done < count and tries < count * 6 and past_items:
        tries += 1
        it = random.choice(past_items)
        si_id, sale_id, med, allocs, price, returned = it
        sold = sum(a[1] for a in allocs)
        if returned >= sold:
            continue
        qty = random.randint(1, sold - returned)
        it[5] += qty
        refund = qty * price
        ts = day.isoformat() + " 12:00:00"
        cur.execute(
            "INSERT INTO sale_returns (sale_id, total_refund, reason, created_at)"
            " VALUES (?, ?, 'محاكاة', ?)",
            (sale_id, refund, ts),
        )
        rid = cur.lastrowid
        cur.execute(
            "INSERT INTO sale_return_items (sale_return_id, sale_item_id, quantity,"
            " unit_price, line_total) VALUES (?, ?, ?, ?, ?)",
            (rid, si_id, qty, price, refund),
        )
        ri_id = cur.lastrowid
        remaining = qty
        for bid, bq, cost in allocs:
            if remaining == 0:
                break
            back = min(bq, remaining)
            remaining -= back
            for b in stock[med]:
                if b["id"] == bid:
                    b["qty"] += back
                    batch_updates[bid] = b["qty"]
            cur.execute(
                "INSERT INTO sale_return_item_batches (sale_return_item_id, batch_id,"
                " quantity, unit_cost) VALUES (?, ?, ?, ?)",
                (ri_id, bid, back, cost),
            )
            expected_cogs -= back * cost
        cur.execute(
            "INSERT INTO cashbox_transactions (direction, source, reference_id, amount, created_at)"
            " VALUES ('out', 'sale_return', ?, ?, ?)",
            (rid, refund, ts),
        )
        expected_cash -= refund
        expected_revenue -= refund
        stats["returns"] += 1
        done += 1


def do_expenses(cur, day):
    global expected_cash
    for _ in range(2):
        amt = round(random.uniform(20, 800) * 2) / 2
        cur.execute(
            "INSERT INTO expenses (title, amount, category, created_at)"
            " VALUES ('مصروف', ?, 'تشغيل', ?)",
            (amt, day.isoformat() + " 10:00:00"),
        )
        eid = cur.lastrowid
        cur.execute(
            "INSERT INTO cashbox_transactions (direction, source, reference_id, amount, created_at)"
            " VALUES ('out', 'expense', ?, ?, ?)",
            (eid, amt, day.isoformat() + " 10:00:00"),
        )
        expected_cash -= amt
        stats["expenses"] += 1


GETALL_SQL = """
SELECT m.*,
  COALESCE((SELECT SUM(b.quantity) FROM batches b WHERE b.medicine_id = m.id
            AND b.quantity > 0 AND date(b.expiry_date) >= date(?)), 0) AS quantity,
  COALESCE((SELECT SUM(b.quantity) FROM batches b WHERE b.medicine_id = m.id
            AND b.quantity > 0 AND date(b.expiry_date) < date(?)), 0) AS expired_quantity
FROM medicines m WHERE m.is_archived = 0 ORDER BY m.name
"""

PROFIT_MONTH_SQL = """
SELECT
  (SELECT COALESCE(SUM(total), 0) FROM sales
   WHERE date(created_at) BETWEEN date(?) AND date(?)) AS rev,
  (SELECT COALESCE(SUM(sib.quantity * sib.unit_cost), 0)
   FROM sale_item_batches sib
   JOIN sale_items si ON si.id = sib.sale_item_id
   JOIN sales s ON s.id = si.sale_id
   WHERE date(s.created_at) BETWEEN date(?) AND date(?)) AS cost,
  (SELECT COALESCE(SUM(total_refund), 0) FROM sale_returns
   WHERE date(created_at) BETWEEN date(?) AND date(?)) AS ret,
  (SELECT COALESCE(SUM(amount), 0) FROM expenses
   WHERE date(created_at) BETWEEN date(?) AND date(?)) AS exp
"""


def timed(label, fn):
    t = time.perf_counter()
    r = fn()
    ms = (time.perf_counter() - t) * 1000
    print(f"    {label}: {ms:.1f} ms")
    return r, ms


def checkpoint(year_end):
    con.commit()
    flush = con.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
    size = os.path.getsize(DB_PATH) / (1024 * 1024)
    counts = {
        t: con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        for t in ("sales", "sale_items", "batches", "cashbox_transactions", "audit_log")
    }
    print(f"\n=== نهاية {year_end.year} | حجم القاعدة {size:.1f} MB | {counts}")
    d = year_end.isoformat()
    rows, ms1 = timed("قائمة الأدوية كاملة (800 دواء بمجاميع التشغيلات)",
                      lambda: con.execute(GETALL_SQL, (d, d)).fetchall())
    mstart = date(year_end.year, 6, 1).isoformat()
    mend = date(year_end.year, 6, 30).isoformat()
    _r, ms2 = timed("تقرير أرباح شهر كامل",
                    lambda: con.execute(PROFIT_MONTH_SQL, (mstart, mend) * 4).fetchone())
    _r, ms3 = timed("أحدث 100 فاتورة بيع",
                    lambda: con.execute("SELECT * FROM sales ORDER BY id DESC LIMIT 100").fetchall())
    _r, ms4 = timed("أحدث 100 سجل عمليات",
                    lambda: con.execute("SELECT * FROM audit_log ORDER BY id DESC LIMIT 100").fetchall())
    exp, ms5 = timed("التشغيلات المنتهية المتبقية",
                     lambda: con.execute(
                         "SELECT COUNT(*) FROM batches WHERE quantity > 0 AND date(expiry_date) < date(?)",
                         (d,)).fetchone())
    print(f"    تشغيلات منتهية فيها رصيد: {exp[0]}")
    return {"getall_ms": ms1, "profit_ms": ms2, "size_mb": size, "counts": counts}


start = date(2027, 1, 1)
end = date(2029, 12, 31)
results = {}
day = start
cur = con.cursor()
t0 = time.perf_counter()
while day <= end:
    if (day - start).days % 3 == 0:
        do_purchase(cur, day)
    n_sales = random.randint(90, 130)
    for s in range(n_sales):
        do_sale(cur, day, s)
    do_returns(cur, day, max(1, int(n_sales * 0.015)))
    do_expenses(cur, day)
    flush_batch_updates(cur)
    if day.day == 1:
        con.commit()
    if day == date(day.year, 12, 31):
        results[day.year] = checkpoint(day)
    day += timedelta(days=1)
con.commit()
gen_minutes = (time.perf_counter() - t0) / 60

print(f"\n=== التحقق النهائي بعد 3 سنوات (توليد المحاكاة: {gen_minutes:.1f} دقيقة)")
print("إحصائيات:", stats)
ok = True


def verdict(name, cond, detail=""):
    global ok
    print(("  PASS  " if cond else "  FAIL  ") + name + (f"  -> {detail}" if detail else ""))
    ok = ok and cond


verdict("integrity_check", con.execute("PRAGMA integrity_check").fetchone()[0] == "ok")
verdict("foreign_key_check فارغ",
        con.execute("PRAGMA foreign_key_check").fetchall() == [])
db_qty = dict(con.execute("SELECT id, quantity FROM batches").fetchall())
mem_qty = {b["id"]: b["qty"] for lst in stock.values() for b in lst}
verdict("كميات كل التشغيلات مطابقة للنموذج", db_qty == mem_qty,
        f"batches={len(db_qty)}")
cash = con.execute(
    "SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount ELSE -amount END), 0)"
    " FROM cashbox_transactions"
).fetchone()[0]
verdict("رصيد الخزينة مطابق", abs(cash - expected_cash) < 5,
        f"db={cash:.2f} expected={expected_cash:.2f}")
rev = con.execute("SELECT COALESCE(SUM(total), 0) FROM sales").fetchone()[0]
ret = con.execute("SELECT COALESCE(SUM(total_refund), 0) FROM sale_returns").fetchone()[0]
verdict("إيراد المبيعات بعد المرتجعات مطابق", abs((rev - ret) - expected_revenue) < 5,
        f"net={rev - ret:.2f} expected={expected_revenue:.2f}")
t = time.perf_counter()
bak = sqlite3.connect("/tmp/aging3/backup.db")
con.backup(bak)
bak.close()
bms = (time.perf_counter() - t) * 1000
bsize = os.path.getsize("/tmp/aging3/backup.db") / (1024 * 1024)
bcon = sqlite3.connect("/tmp/aging3/backup.db")
verdict("نسخة احتياطية سليمة", bcon.execute("PRAGMA integrity_check").fetchone()[0] == "ok",
        f"{bms:.0f} ms, {bsize:.1f} MB")
neg = con.execute("SELECT COUNT(*) FROM batches WHERE quantity < 0").fetchone()[0]
verdict("لا كميات سالبة في أي تشغيلة", neg == 0)
print("\nالنتيجة العامة:", "كل الفحوص ناجحة" if ok else "توجد فحوص فاشلة")
sys.exit(0 if ok else 1)
