#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
محاكاة منطق 3 سنوات (تدقيق منطقي طويل الأمد): تشغيل صيدلية افتراضي
من 2027-01-01 إلى 2029-12-31 (تشمل 29 فبراير 2028) بثلاث ورديات،
بتركيز على أخطاء المنطق التي لا تظهر إلا عبر الزمن:

  * انجراف التقريب التراكمي في المرتجعات الجزئية المتكررة
  * مرتجعات عابرة للسنوات بترتيبات سداد/إرجاع مختلفة
  * حدود زمنية: آخر/أول ثانية من اليوم والشهر والسنة، 29 فبراير،
    ورديات تعبر منتصف الليل والشهر والسنة، وتغيّر التوقيت الصيفي
  * صلاحية تنتهي أثناء التشغيل: استبعاد FEFO، شطب بالجرد،
    وإرجاع بضاعة إلى تشغيلة منتهية
  * آجل طويل الأمد: ديون تعبر السنوات، سداد زائد (رصيد دائن)،
    حذف دفعة قديمة في فترة لاحقة بعكس خزينة
  * مصروفات تُعدَّل/تُحذف في فترات لاحقة لإنشائها
  * اتساق كل التقارير (أرباح/أكثر مبيعًا/حركة صنف/كشوف عملاء/
    ملخصات ورديات) مع نموذج مستقل — بالقرش

المنهج (بأسلوب aging_3years.py وبطاريات المشروع):
  * المخطط الحقيقي مستخرج من database.js كما هو.
  * «السائق» (Driver): مرآة وفية سطرًا بسطر لمنطق Handlers في
    index.js — بحساب float64 وتقريب JS نفسه — تكتب في القاعدة.
    الفروق الوحيدة الموثقة عن الإنتاج: الطوابع الزمنية صريحة
    (المحاكاة تقود الساعة بدل 'now')، وdate('now','localtime')
    في استعلام FEFO تُستبدل بتاريخ المحاكاة المحلي، وفلاتر
    فترات التقارير «الحالية» تُستبدل بنطاقات صريحة مكافئة
    (strftime('%Y-%m') على شهر ما هو نفسه نطاق أيامه).
  * «النموذج» (Model): تنفيذ مستقل تمامًا بالقرش الصحيح
    (int cents) وبكسور Fraction الدقيقة لمعامل الخصم — لا يقرأ
    القاعدة أبدًا، ويُبنى من سجل العمليات نفسه.
  * كل اختلاف بين القاعدة والنموذج — حتى قرش واحد أو تصنيف
    فترة واحد — يُسجَّل كملاحظة مرقمة بحكم نهائي.

التوقيت: الطوابع مخزنة UTC كما في الإنتاج (CURRENT_TIMESTAMP)،
والمحاكاة بتوقيت Africa/Cairo (ضبط TZ قبل الاتصال حتى تعمل
'localtime' في SQLite كما على جهاز المالك في مصر).
"""
import math
import os
import random
import re
import sqlite3
import sys
import time
from datetime import date, datetime, timedelta, timezone
from fractions import Fraction
from zoneinfo import ZoneInfo

os.environ["TZ"] = "Africa/Cairo"
time.tzset()
CAIRO = ZoneInfo("Africa/Cairo")
UTC = timezone.utc

random.seed(20261206)
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
DB_PATH = "/tmp/aging_logic/pharmacy.db"
os.makedirs("/tmp/aging_logic", exist_ok=True)
if os.path.exists(DB_PATH):
    os.remove(DB_PATH)
for suffix in ("-wal", "-shm"):
    if os.path.exists(DB_PATH + suffix):
        os.remove(DB_PATH + suffix)

# ------------------------------------------------------------------
# المخطط الحقيقي من database.js (بأسلوب aging_3years.py) + ALTERs
# المحروسة التي يطبقها database.js عند بدء التشغيل على قاعدة جديدة
# ------------------------------------------------------------------
SRC = open(os.path.join(REPO, "database.js"), encoding="utf-8").read()
stmts = []
for block in re.findall(r"db\.exec\(`(.*?)`\);", SRC, re.S):
    stmts += re.findall(
        r"CREATE TABLE IF NOT EXISTS \w+ \(.*?^\s*\)", block, re.S | re.M
    )
    stmts += re.findall(r"CREATE INDEX IF NOT EXISTS [^;]+;", block, re.S)
schema = ";\n".join(stmts) + ";"

con = sqlite3.connect(DB_PATH)
con.execute("PRAGMA journal_mode = WAL")
con.execute("PRAGMA synchronous = OFF")  # سرعة محاكاة فقط؛ الإنتاج FULL
con.execute("PRAGMA foreign_keys = ON")
con.executescript(schema)
for alter in (
    "ALTER TABLE medicines ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE sale_items ADD COLUMN unit_cost REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sale_items ADD COLUMN cost_recorded INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN discount REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN paid_cash REAL",
    "ALTER TABLE sales ADD COLUMN paid_card REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN customer_id INTEGER",
    "ALTER TABLE sales ADD COLUMN deferred_amount REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN customer_name TEXT",
    "ALTER TABLE sale_returns ADD COLUMN cash_refund REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sale_returns ADD COLUMN card_refund REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sale_returns ADD COLUMN deferred_credit REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN created_by INTEGER",
    "ALTER TABLE purchases ADD COLUMN created_by INTEGER",
    "ALTER TABLE expenses ADD COLUMN created_by INTEGER",
    "ALTER TABLE sale_returns ADD COLUMN created_by INTEGER",
    "ALTER TABLE purchase_returns ADD COLUMN created_by INTEGER",
    "ALTER TABLE inventory_counts ADD COLUMN created_by INTEGER",
    "ALTER TABLE cashbox_transactions ADD COLUMN created_by INTEGER",
):
    con.execute(alter)
con.execute("PRAGMA user_version = 1")

# ------------------------------------------------------------------
# أدوات JS العددية (مرآة Math.round)
# ------------------------------------------------------------------

def js_round(x):
    return math.floor(x + 0.5)


def js_round2(v):
    return js_round(v * 100) / 100


def r2c(v):
    """قيمة float مقربة لخانتين -> قروش صحيحة (للمقارنة بالنموذج)."""
    return int(js_round(v * 100))


def exact_round2_cents(fr):
    """تقريب Fraction لعدد قروش صحيح (نصف لأعلى) — حساب عشري دقيق."""
    return math.floor(fr * 100 + Fraction(1, 2))


def round_frac_int(fr):
    """تقريب Fraction (بوحدة القروش) لأقرب عدد صحيح، نصف لأعلى."""
    return math.floor(fr + Fraction(1, 2))


# ------------------------------------------------------------------
# أدوات زمنية: المحاكاة تعمل بالتوقيت المحلي (القاهرة) وتخزن UTC
# ------------------------------------------------------------------

def utc_str(local_dt):
    return local_dt.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S")


def L(y, mo, d, h=0, mi=0, s=0):
    return datetime(y, mo, d, h, mi, s, tzinfo=CAIRO)


# ------------------------------------------------------------------
# إطار الفحوص والملاحظات
# ------------------------------------------------------------------
CHECKS = {"total": 0, "failed": 0}
NOTES = []  # (رقم, عنوان, حكم, تفاصيل)


def check(name, cond, detail=""):
    CHECKS["total"] += 1
    if not cond:
        CHECKS["failed"] += 1
        print(f"  FAIL  {name}  -> {detail}")
    return cond


def note(title, verdict, detail):
    NOTES.append((len(NOTES) + 1, title, verdict, detail))
    print(f"  [ملاحظة {len(NOTES)}] {title} — {verdict}: {detail}")


# ------------------------------------------------------------------
# النموذج المستقل (قروش صحيحة + Fraction)
# ------------------------------------------------------------------
class Model:
    def __init__(self):
        self.batches = {}       # bid -> {med, qty, cost_c, price_c, expiry}
        self.batches_by_med = {}  # mid -> [bid]
        self.meds = {}           # mid -> {price_c, min_stock}
        self.sales = {}          # sid -> header+items (cents)
        self.customers = {}      # cid -> {deferred_c, payments_c, credits_c}
        self.cashbox = []        # (utc_str, user, dir, source, ref, cents)
        self.expenses = {}       # eid -> cents (الحالي)
        self.month = {}          # (y,m) -> aggregates cents
        self.year = {}           # y -> aggregates cents
        self.all_time = self._blank_agg()
        self.med_all = {}        # mid -> {rev Fraction cents, cost_c, ret_val_c, ret_cost_c, sold_qty, ret_qty}
        self.oplog = []          # أحداث للورديات والكشوف: dicts
        self.returns = {}        # rid -> {sale_id, total_c, cash_c, card_c, def_c, ts_utc, user}
        self.payments = {}       # pid -> {cid, cents, ts_utc, user, deleted}
        self.counts_adj = []     # (utc_str, diff, cost_c)

    @staticmethod
    def _blank_agg():
        return {
            "sales_line": 0, "discount": 0, "returns_value": 0,
            "sales_cost": 0, "return_cost": 0, "expenses": 0,
            "adjustments": 0, "invoice_count": 0,
        }

    def _agg(self, local_dt):
        key_m = (local_dt.year, local_dt.month)
        key_y = local_dt.year
        for store, key in ((self.month, key_m), (self.year, key_y)):
            if key not in store:
                store[key] = self._blank_agg()
        return self.month[key_m], self.year[key_y], self.all_time

    def agg_add(self, local_dt, **kw):
        m, y, a = self._agg(local_dt)
        for store in (m, y, a):
            for k, v in kw.items():
                store[k] += v

    def cash(self, ts_utc_s, user, direction, source, ref, cents):
        if cents:
            self.cashbox.append((ts_utc_s, user, direction, source, ref, cents))

    def cash_balance_c(self):
        return sum(c if d == "in" else -c
                   for _t, _u, d, _s, _r, c in self.cashbox)

    def customer_balance_c(self, cid):
        c = self.customers[cid]
        return c["deferred_c"] - c["payments_c"] - c["credits_c"]


M = Model()

# ------------------------------------------------------------------
# السائق: مرآة Handlers الإنتاج (float) — تكتب في القاعدة
# ------------------------------------------------------------------
cur = con.cursor()
SEQ = {"batch": 0, "purchase": 0}


def cashbox_row(ts_local, user, direction, source, ref, amount, notes=None):
    """recordCashbox في الإنتاج تستخدم الطابع الافتراضي (الآن UTC)
    وتختم created_by بصاحب الجلسة؛ هنا الطابع والمستخدم صريحان."""
    cur.execute(
        "INSERT INTO cashbox_transactions (direction, source, reference_id,"
        " amount, notes, created_at, created_by) VALUES (?,?,?,?,?,?,?)",
        (direction, source, ref, amount, notes, utc_str(ts_local), user),
    )


def audit_row(ts_local, user, action, entity, entity_id, details=None):
    uname = {1: "owner", 2: "morning", 3: "evening"}[user]
    cur.execute(
        "INSERT INTO audit_log (user_id, username, action, entity, entity_id,"
        " details, created_at) VALUES (?,?,?,?,?,?,?)",
        (user, uname, action, entity, entity_id, details, utc_str(ts_local)),
    )


def drv_purchase(ts_local, user, supplier_id, items):
    """مرآة purchases:complete. items: [(med, qty, cost_c, price_c, expiry)]"""
    total = 0.0
    prepared = []
    for med, qty, cost_c, price_c, expiry in items:
        cp = js_round2(cost_c / 100)
        sp = js_round2(price_c / 100)
        prepared.append((med, qty, cp, sp, expiry))
        total += qty * cp
    total = js_round2(total)
    cur.execute(
        "INSERT INTO purchases (supplier_id, invoice_number, total, created_at,"
        " created_by) VALUES (?,?,?,?,?)",
        (supplier_id, None, total, utc_str(ts_local), user),
    )
    pid = cur.lastrowid
    for med, qty, cp, sp, expiry in prepared:
        SEQ["batch"] += 1
        cur.execute(
            "INSERT INTO batches (medicine_id, batch_number, quantity,"
            " purchase_price, selling_price, expiry_date, created_at)"
            " VALUES (?,?,?,?,?,?,?)",
            (med, f"B{SEQ['batch']}", qty, cp, sp, expiry.isoformat(),
             utc_str(ts_local)),
        )
        bid = cur.lastrowid
        cur.execute(
            "INSERT INTO purchase_items (purchase_id, medicine_id, batch_id,"
            " quantity, purchase_price, selling_price, expiry_date)"
            " VALUES (?,?,?,?,?,?,?)",
            (pid, med, bid, qty, cp, sp, expiry.isoformat()),
        )
        cur.execute(
            "UPDATE medicines SET selling_price = ? WHERE id = ?", (sp, med)
        )
        M.batches[bid] = {
            "med": med, "qty": qty,
            "cost_c": int(js_round(cp * 100)), "price_c": int(js_round(sp * 100)),
            "expiry": expiry,
        }
        M.batches_by_med.setdefault(med, []).append(bid)
        M.meds[med]["price_c"] = int(js_round(sp * 100))
    if total > 0:
        cashbox_row(ts_local, user, "out", "purchase", pid, total)
    audit_row(ts_local, user, "purchase_create", "purchases", pid)
    M.cash(utc_str(ts_local), user, "out", "purchase", pid, r2c(total))
    return pid


def drv_sale(ts_local, user, items_spec, discount_c=0, split_c=None,
             customer_id=None):
    """مرآة sales:complete. items_spec: [(med, qty)] بلا تكرار دواء.
    split_c: (cash_c, card_c, deferred_c) بالقروش أو None = كاش كامل."""
    local_date = ts_local.date().isoformat()
    details = []
    total = 0.0
    for med, qty in items_spec:
        med_row = cur.execute(
            "SELECT * FROM medicines WHERE id = ?", (med,)
        ).fetchone()
        batches = cur.execute(
            "SELECT * FROM batches WHERE medicine_id = ? AND quantity > 0"
            " AND date(expiry_date) >= date(?)"
            " ORDER BY date(expiry_date) ASC, id ASC",
            (med, local_date),
        ).fetchall()
        avail = sum(b[3] for b in batches)
        if avail < qty:
            return None  # الإنتاج يرفض؛ المولّد يختار المتاح فقط
        remaining = qty
        allocs = []
        total_cost = 0.0
        for b in batches:
            if remaining == 0:
                break
            take = min(b[3], remaining)
            allocs.append((b[0], take, b[4]))
            total_cost += take * b[4]
            remaining -= take
        unit_price = med_row[5]
        line_total = js_round2(unit_price * qty)
        total += line_total
        details.append({
            "med": med, "name": med_row[1], "qty": qty,
            "unit_price": unit_price, "line_total": line_total,
            "unit_cost_avg": total_cost / qty, "allocs": allocs,
        })
    subtotal = total
    discount = js_round2(discount_c / 100)
    if discount > subtotal + 1e-9:
        return None
    net = js_round2(subtotal - discount)
    if split_c is None:
        paid_cash, paid_card, paid_def = net, 0.0, 0.0
    else:
        paid_cash = js_round2(split_c[0] / 100)
        paid_card = js_round2(split_c[1] / 100)
        paid_def = js_round2(split_c[2] / 100)
        if abs(paid_cash + paid_card + paid_def - net) > 0.01:
            raise AssertionError("تقسيم دفع غير متسق من المولّد")
        paid_cash = js_round2(net - paid_card - paid_def)
        if paid_cash < 0:
            paid_card = js_round2(net - paid_def)
            paid_cash = 0.0
            if paid_card < 0:
                paid_def = net
                paid_card = 0.0
    if paid_def > 0 and customer_id is None:
        raise AssertionError("آجل بلا عميل")
    cust_name = None
    if customer_id is not None:
        cust_name = cur.execute(
            "SELECT name FROM customers WHERE id = ?", (customer_id,)
        ).fetchone()[0]
    cur.execute(
        "INSERT INTO sales (total, discount, paid_cash, paid_card, customer_id,"
        " deferred_amount, customer_name, created_at, created_by)"
        " VALUES (?,?,?,?,?,?,?,?,?)",
        (net, discount, paid_cash, paid_card, customer_id, paid_def,
         cust_name, utc_str(ts_local), user),
    )
    sale_id = cur.lastrowid
    model_items = {}
    for d in details:
        cur.execute(
            "INSERT INTO sale_items (sale_id, medicine_id, medicine_name,"
            " quantity, unit_price, line_total, unit_cost, cost_recorded)"
            " VALUES (?,?,?,?,?,?,?,1)",
            (sale_id, d["med"], d["name"], d["qty"], d["unit_price"],
             d["line_total"], d["unit_cost_avg"]),
        )
        si_id = cur.lastrowid
        m_allocs = []
        for bid, take, cost in d["allocs"]:
            upd = cur.execute(
                "UPDATE batches SET quantity = quantity - ?"
                " WHERE id = ? AND quantity >= ?",
                (take, bid, take),
            )
            assert upd.rowcount == 1
            cur.execute(
                "INSERT INTO sale_item_batches (sale_item_id, batch_id,"
                " quantity, unit_cost) VALUES (?,?,?,?)",
                (si_id, bid, take, cost),
            )
            M.batches[bid]["qty"] -= take
            m_allocs.append((bid, take, int(js_round(cost * 100))))
        model_items[si_id] = {
            "med": d["med"], "qty": d["qty"],
            "price_c": int(js_round(d["unit_price"] * 100)),
            "line_c": r2c(d["line_total"]), "allocs": m_allocs, "returned": 0,
        }
    if paid_cash > 0:
        cashbox_row(ts_local, user, "in", "sale", sale_id, paid_cash)
    audit_row(ts_local, user, "sale_create", "sales", sale_id)
    # ---- النموذج ----
    subtotal_c = sum(it["line_c"] for it in model_items.values())
    net_c = subtotal_c - discount_c
    if split_c is None:
        m_cash, m_card, m_def = net_c, 0, 0
    else:
        m_card, m_def = split_c[1], split_c[2]
        m_cash = net_c - m_card - m_def
        if m_cash < 0:
            m_card = net_c - m_def
            m_cash = 0
            if m_card < 0:
                m_def = net_c
                m_card = 0
    assert r2c(net) == net_c and r2c(paid_cash) == m_cash \
        and r2c(paid_card) == m_card and r2c(paid_def) == m_def, \
        "انحراف بيع بين السائق والنموذج"
    M.sales[sale_id] = {
        "ts": ts_local, "ts_utc": utc_str(ts_local), "user": user,
        "customer_id": customer_id, "subtotal_c": subtotal_c,
        "discount_c": discount_c, "net_c": net_c, "cash_c": m_cash,
        "card_c": m_card, "def_c": m_def, "items": model_items,
        "refunded_c": 0,
    }
    if customer_id is not None and m_def:
        M.customers[customer_id]["deferred_c"] += m_def
    M.cash(utc_str(ts_local), user, "in", "sale", sale_id, m_cash)
    cost_c = sum(q * c for it in model_items.values() for _b, q, c in it["allocs"])
    M.agg_add(ts_local, sales_line=subtotal_c, discount=discount_c,
              sales_cost=cost_c, invoice_count=1)
    for it in model_items.values():
        ma = M.med_all.setdefault(it["med"], {
            "rev": Fraction(0), "cost_c": 0, "ret_val_c": 0,
            "ret_cost_c": 0, "sold_qty": 0, "ret_qty": 0})
        if subtotal_c > 0:
            ma["rev"] += Fraction(it["line_c"] * net_c, subtotal_c)
        ma["cost_c"] += sum(q * c for _b, q, c in it["allocs"])
        ma["sold_qty"] += it["qty"]
    M.oplog.append({"kind": "sale", "ts": ts_local, "ts_utc": utc_str(ts_local),
                    "user": user, "id": sale_id, "net_c": net_c})
    return sale_id


# سجل انحرافات float المرصودة أثناء التشغيل (تُحسم في نقاط الفحص)
FLOAT_DRIFT = []  # (وصف, قيمة السائق, قيمة النموذج الدقيقة)


def drv_return(ts_local, user, sale_id, items):
    """مرآة sales:return حرفيًا — items: [(sale_item_id, qty)].
    يعيد (return_id, dict نتائج السائق, dict نتائج النموذج)."""
    sale = cur.execute(
        "SELECT id, total, customer_id, deferred_amount FROM sales WHERE id = ?",
        (sale_id,),
    ).fetchone()
    items_subtotal = cur.execute(
        "SELECT COALESCE(SUM(line_total), 0) FROM sale_items WHERE sale_id = ?",
        (sale_id,),
    ).fetchone()[0]
    previously = cur.execute(
        "SELECT COALESCE(SUM(total_refund), 0) FROM sale_returns"
        " WHERE sale_id = ?",
        (sale_id,),
    ).fetchone()[0]
    factor = sale[1] / items_subtotal if items_subtotal > 0 else 1
    # مسار القروش الصحيحة في الإنتاج بعد إصلاح محاكاة المنطق
    net_cents = int(js_round(sale[1] * 100))
    subtotal_cents = int(js_round(items_subtotal * 100))
    use_cents = 0 <= net_cents <= 50000000 and subtotal_cents <= 50000000
    allowance = max(0.0, js_round2(sale[1] - previously))
    cur.execute(
        "INSERT INTO sale_returns (sale_id, reason, created_at, created_by)"
        " VALUES (?, 'محاكاة منطق', ?, ?)",
        (sale_id, utc_str(ts_local), user),
    )
    return_id = cur.lastrowid
    total_refund = 0.0
    # ---- النموذج: نفس الصيغة بحساب دقيق ----
    msale = M.sales[sale_id]
    m_factor = (Fraction(msale["net_c"], msale["subtotal_c"])
                if msale["subtotal_c"] > 0 else Fraction(1))
    m_allowance = max(0, msale["net_c"] - msale["refunded_c"])
    m_total = 0
    m_lines = {}
    for si_id, qty in items:
        sale_item = cur.execute(
            "SELECT * FROM sale_items WHERE id = ? AND sale_id = ?",
            (si_id, sale_id),
        ).fetchone()
        allocations = cur.execute(
            """
            SELECT sib.id, sib.batch_id, sib.quantity, sib.unit_cost,
              sib.quantity - COALESCE((
                SELECT SUM(srib.quantity) FROM sale_return_item_batches srib
                JOIN sale_return_items sri ON sri.id = srib.sale_return_item_id
                WHERE sri.sale_item_id = sib.sale_item_id
                  AND srib.batch_id = sib.batch_id), 0) AS remaining_quantity
            FROM sale_item_batches sib
            WHERE sib.sale_item_id = ? ORDER BY sib.id ASC
            """,
            (si_id,),
        ).fetchall()
        available = sum(a[4] for a in allocations)
        assert qty <= available, "مرتجع أكبر من المتاح"
        gross = qty * sale_item[5]
        if use_cents and subtotal_cents > 0:
            gross_c = int(js_round(gross * 100))
            factored = ((2 * gross_c * net_cents + subtotal_cents)
                        // (2 * subtotal_cents)) / 100
        else:
            factored = js_round2(gross * factor)
        line_total = max(0.0, min(factored, allowance))
        allowance = js_round2(allowance - line_total)
        cur.execute(
            "INSERT INTO sale_return_items (sale_return_id, sale_item_id,"
            " quantity, unit_price, line_total) VALUES (?,?,?,?,?)",
            (return_id, si_id, qty, sale_item[5], line_total),
        )
        ri_id = cur.lastrowid
        remaining = qty
        for a in allocations:
            if remaining == 0:
                break
            can = min(a[4], remaining)
            if can <= 0:
                continue
            cur.execute(
                "UPDATE batches SET quantity = quantity + ? WHERE id = ?",
                (can, a[1]),
            )
            cur.execute(
                "INSERT INTO sale_return_item_batches (sale_return_item_id,"
                " batch_id, quantity, unit_cost) VALUES (?,?,?,?)",
                (ri_id, a[1], can, a[3]),
            )
            M.batches[a[1]]["qty"] += can
            remaining -= can
        assert remaining == 0
        total_refund += line_total
        # النموذج للبند نفسه
        mit = msale["items"][si_id]
        m_gross_c = qty * mit["price_c"]
        m_factored = exact_round2_cents(
            Fraction(m_gross_c, 100) * m_factor)
        m_line = max(0, min(m_factored, m_allowance))
        m_allowance -= m_line
        m_total += m_line
        m_lines[si_id] = m_line
        if r2c(line_total) != m_line:
            FLOAT_DRIFT.append((
                f"بند مرتجع فاتورة {sale_id} صنف {si_id} كمية {qty} "
                f"بتاريخ {ts_local.date()}",
                line_total, m_line / 100))
        # نموذج: إعادة التخزين بنفس ترتيب التشغيلات (الأقدم أولًا)
        rem = qty
        ret_cost_c = 0
        for bid, bq, bc in mit["allocs"]:
            if rem == 0:
                break
            already = sum(
                r["qty"] for r in mit.setdefault("ret_allocs", [])
                if r["bid"] == bid)
            can = min(bq - already, rem)
            if can <= 0:
                continue
            mit.setdefault("ret_allocs", []).append({"bid": bid, "qty": can})
            ret_cost_c += can * bc
            rem -= can
        mit["returned"] += qty
        ma = M.med_all[mit["med"]]
        ma["ret_val_c"] += m_line
        ma["ret_cost_c"] += ret_cost_c
        ma["ret_qty"] += qty
        M.agg_add(ts_local, returns_value=m_line, return_cost=ret_cost_c)
    total_refund = js_round2(total_refund)  # تقريب الإنتاج قبل التقسيم
    # ---- تقسيم الاسترداد: مرآة الإنتاج (قروش صحيحة بعد الإصلاح) ----
    sp = cur.execute(
        "SELECT discount, paid_cash, paid_card FROM sales WHERE id = ?",
        (sale_id,),
    ).fetchone()
    net_total = sale[1]
    cash_share = card_share = def_share = 0.0
    if net_total > 0:
        eff_cash = net_total if sp[1] is None else sp[1]
        cash_share = eff_cash / net_total
        card_share = (sp[2] or 0) / net_total
        def_share = (sale[3] or 0) / net_total
    def_gross_cents = None
    if use_cents:
        prev_c2 = int(js_round(previously * 100))
        tot_c2 = int(js_round(total_refund * 100))
        card_c2 = int(js_round((sp[2] or 0) * 100))
        def_c2 = int(js_round((sale[3] or 0) * 100))

        def share_cum(cum, part):
            if net_cents <= 0 or part <= 0 or cum <= 0:
                return 0
            return (2 * cum * part + net_cents) // (2 * net_cents)

        card_refund_c = share_cum(prev_c2 + tot_c2, card_c2) \
            - share_cum(prev_c2, card_c2)
        def_gross_c = share_cum(prev_c2 + tot_c2, def_c2) \
            - share_cum(prev_c2, def_c2)
        cash_part_c = tot_c2 - card_refund_c - def_gross_c
        if cash_part_c < 0:
            card_refund_c = max(0, card_refund_c + cash_part_c)
            cash_part_c = tot_c2 - card_refund_c - def_gross_c
            if cash_part_c < 0:
                def_gross_c = tot_c2 - card_refund_c
                cash_part_c = 0
        card_refund = card_refund_c / 100
        def_gross = def_gross_c / 100
        cash_part = cash_part_c / 100
        def_gross_cents = def_gross_c
    else:
        card_before = js_round2(previously * card_share)
        card_after = js_round2((previously + total_refund) * card_share)
        card_refund = js_round2(card_after - card_before)
        def_before = js_round2(previously * def_share)
        def_after = js_round2((previously + total_refund) * def_share)
        def_gross = js_round2(def_after - def_before)
        cash_part = js_round2(total_refund - card_refund - def_gross)
        if cash_part < 0:
            card_refund = max(0.0, js_round2(card_refund + cash_part))
            cash_part = js_round2(total_refund - card_refund - def_gross)
            if cash_part < 0:
                def_gross = js_round2(total_refund - card_refund)
                cash_part = 0.0
    def_credit = def_gross
    if sale[2]:
        debt_row = cur.execute(
            """
            SELECT COALESCE((SELECT SUM(deferred_amount) FROM sales
                             WHERE customer_id = ?), 0)
                 - COALESCE((SELECT SUM(amount) FROM customer_payments
                             WHERE customer_id = ?), 0)
                 - COALESCE((SELECT SUM(sr.deferred_credit) FROM sale_returns sr
                             JOIN sales s ON s.id = sr.sale_id
                             WHERE s.customer_id = ?), 0)
            """,
            (sale[2], sale[2], sale[2]),
        ).fetchone()
        current_debt = js_round2(debt_row[0] if debt_row else 0)
        if def_gross_cents is not None:
            def_credit = max(
                0, min(def_gross_cents,
                       int(js_round(current_debt * 100)))) / 100
        else:
            def_credit = js_round2(max(0.0, min(def_gross, current_debt)))
    def_excess = js_round2(def_gross - def_credit)
    cash_refund = js_round2(cash_part + def_excess)
    cur.execute(
        "UPDATE sale_returns SET total_refund = ?, cash_refund = ?,"
        " card_refund = ?, deferred_credit = ? WHERE id = ?",
        (total_refund, cash_refund, card_refund, def_credit, return_id),
    )
    if cash_refund > 0:
        cashbox_row(ts_local, user, "out", "sale_return", return_id, cash_refund)
    audit_row(ts_local, user, "sale_return", "sale_returns", return_id)
    # ---- تقسيم النموذج (كسور دقيقة + سقف الدين من النموذج) ----
    prev_c = msale["refunded_c"]
    tot_c = m_total
    if msale["net_c"] > 0:
        def card_cum(r):
            return exact_round2_cents(
                Fraction(r, 100) * Fraction(msale["card_c"], msale["net_c"]))
        def def_cum(r):
            return exact_round2_cents(
                Fraction(r, 100) * Fraction(msale["def_c"], msale["net_c"]))
        m_card = card_cum(prev_c + tot_c) - card_cum(prev_c)
        m_def_gross = def_cum(prev_c + tot_c) - def_cum(prev_c)
    else:
        m_card = m_def_gross = 0
    m_cash_part = tot_c - m_card - m_def_gross
    if m_cash_part < 0:
        m_card = max(0, m_card + m_cash_part)
        m_cash_part = tot_c - m_card - m_def_gross
        if m_cash_part < 0:
            m_def_gross = tot_c - m_card
            m_cash_part = 0
    m_def_credit = m_def_gross
    if sale[2]:
        debt_c = M.customer_balance_c(sale[2])
        m_def_credit = max(0, min(m_def_gross, debt_c))
    m_cash = m_cash_part + (m_def_gross - m_def_credit)
    msale["refunded_c"] += tot_c
    if sale[2] and m_def_credit:
        M.customers[sale[2]]["credits_c"] += m_def_credit
    M.cash(utc_str(ts_local), user, "out", "sale_return", return_id, m_cash)
    M.returns[return_id] = {
        "sale_id": sale_id, "total_c": tot_c, "cash_c": m_cash,
        "card_c": m_card, "def_c": m_def_credit, "user": user,
        "ts": ts_local, "ts_utc": utc_str(ts_local),
    }
    M.oplog.append({"kind": "return", "ts": ts_local,
                    "ts_utc": utc_str(ts_local), "user": user,
                    "id": return_id, "cash_c": m_cash})
    drv = {"total": total_refund, "cash": cash_refund, "card": card_refund,
           "def": def_credit}
    mdl = {"total_c": tot_c, "cash_c": m_cash, "card_c": m_card,
           "def_c": m_def_credit}
    if (r2c(total_refund) != tot_c or r2c(cash_refund) != m_cash
            or r2c(card_refund) != m_card or r2c(def_credit) != m_def_credit):
        FLOAT_DRIFT.append((
            f"تقسيم مرتجع {return_id} لفاتورة {sale_id} "
            f"بتاريخ {ts_local.date()}",
            (total_refund, cash_refund, card_refund, def_credit),
            (tot_c / 100, m_cash / 100, m_card / 100, m_def_credit / 100)))
    return return_id, drv, mdl


def drv_purchase_return(ts_local, user, purchase_id, items):
    """مرآة purchases:return. items: [(purchase_item_id, qty)]"""
    total_refund = 0.0
    m_total = 0
    cur.execute(
        "INSERT INTO purchase_returns (purchase_id, reason, created_at,"
        " created_by) VALUES (?, 'محاكاة', ?, ?)",
        (purchase_id, utc_str(ts_local), user),
    )
    return_id = cur.lastrowid
    for pi_id, qty in items:
        pi = cur.execute(
            "SELECT * FROM purchase_items WHERE id = ? AND purchase_id = ?",
            (pi_id, purchase_id),
        ).fetchone()
        line_total = js_round2(qty * pi[5])
        upd = cur.execute(
            "UPDATE batches SET quantity = quantity - ?"
            " WHERE id = ? AND quantity >= ?",
            (qty, pi[3], qty),
        )
        assert upd.rowcount == 1
        cur.execute(
            "INSERT INTO purchase_return_items (purchase_return_id,"
            " purchase_item_id, batch_id, quantity, unit_cost, line_total)"
            " VALUES (?,?,?,?,?,?)",
            (return_id, pi_id, pi[3], qty, pi[5], line_total),
        )
        total_refund += line_total
        M.batches[pi[3]]["qty"] -= qty
        m_total += qty * int(js_round(pi[5] * 100))
    total_refund = js_round2(total_refund)
    cur.execute(
        "UPDATE purchase_returns SET total_refund = ? WHERE id = ?",
        (total_refund, return_id),
    )
    if total_refund > 0:
        cashbox_row(ts_local, user, "in", "purchase_return", return_id,
                    total_refund)
    audit_row(ts_local, user, "purchase_return", "purchase_returns", return_id)
    M.cash(utc_str(ts_local), user, "in", "purchase_return", return_id, m_total)
    return return_id


def drv_expense_add(ts_local, user, title, amount_c, category="تشغيل"):
    amount = js_round2(amount_c / 100)
    cur.execute(
        "INSERT INTO expenses (title, amount, category, notes, created_at,"
        " created_by) VALUES (?,?,?,'',?,?)",
        (title, amount, category, utc_str(ts_local), user),
    )
    eid = cur.lastrowid
    cashbox_row(ts_local, user, "out", "expense", eid, amount, title)
    audit_row(ts_local, user, "expense_add", "expenses", eid)
    M.expenses[eid] = amount_c
    M.cash(utc_str(ts_local), user, "out", "expense", eid, amount_c)
    return eid


def drv_expense_update(ts_local, user, eid, new_amount_c):
    """مرآة expenses:update — الفرق float غير مقرب كما في الإنتاج."""
    existing = cur.execute(
        "SELECT amount FROM expenses WHERE id = ?", (eid,)
    ).fetchone()[0]
    amount = js_round2(new_amount_c / 100)
    cur.execute(
        "UPDATE expenses SET amount = ? WHERE id = ?", (amount, eid))
    difference = js_round2(amount - existing)  # مقرب في الإنتاج بعد الإصلاح
    if difference > 0:
        cashbox_row(ts_local, user, "out", "expense_adjustment", eid,
                    difference, "تسوية زيادة")
        M.cash(utc_str(ts_local), user, "out", "expense_adjustment", eid,
               new_amount_c - M.expenses[eid])
    elif difference < 0:
        cashbox_row(ts_local, user, "in", "expense_adjustment", eid,
                    -difference, "تسوية نقص")
        M.cash(utc_str(ts_local), user, "in", "expense_adjustment", eid,
               M.expenses[eid] - new_amount_c)
    audit_row(ts_local, user, "expense_update", "expenses", eid)
    M.expenses[eid] = new_amount_c


def drv_expense_delete(ts_local, user, eid):
    row = cur.execute(
        "SELECT title, amount FROM expenses WHERE id = ?", (eid,)
    ).fetchone()
    cur.execute("DELETE FROM expenses WHERE id = ?", (eid,))
    cashbox_row(ts_local, user, "in", "expense_reversal", eid, row[1],
                "عكس مصروف محذوف")
    audit_row(ts_local, user, "expense_delete", "expenses", eid)
    M.cash(utc_str(ts_local), user, "in", "expense_reversal", eid,
           M.expenses.pop(eid))


def drv_payment(ts_local, user, customer_id, amount_c):
    amount = js_round2(amount_c / 100)
    cur.execute(
        "INSERT INTO customer_payments (customer_id, amount, notes,"
        " created_at, created_by) VALUES (?,?,NULL,?,?)",
        (customer_id, amount, utc_str(ts_local), user),
    )
    pid = cur.lastrowid
    cashbox_row(ts_local, user, "in", "customer_payment", pid, amount)
    audit_row(ts_local, user, "customer_payment", "customer_payments", pid)
    M.customers[customer_id]["payments_c"] += amount_c
    M.payments[pid] = {"cid": customer_id, "cents": amount_c,
                       "ts": ts_local, "ts_utc": utc_str(ts_local),
                       "user": user, "deleted": False}
    M.cash(utc_str(ts_local), user, "in", "customer_payment", pid, amount_c)
    M.oplog.append({"kind": "payment", "ts": ts_local,
                    "ts_utc": utc_str(ts_local), "user": user, "id": pid,
                    "customer_id": customer_id, "amount_c": amount_c})
    return pid


def drv_delete_payment(ts_local, user, payment_id):
    """مرآة customers:deletePayment — العكس يُختم بجامع الدفعة الأصلي."""
    p = cur.execute(
        "SELECT customer_id, amount, created_by FROM customer_payments"
        " WHERE id = ?",
        (payment_id,),
    ).fetchone()
    cur.execute("DELETE FROM customer_payments WHERE id = ?", (payment_id,))
    cashbox_row(ts_local, p[2], "out", "customer_payment", payment_id, p[1],
                "عكس تحصيل محذوف")
    audit_row(ts_local, user, "customer_payment_delete", "customer_payments",
              payment_id)
    mp = M.payments[payment_id]
    mp["deleted"] = True
    M.customers[p[0]]["payments_c"] -= mp["cents"]
    M.cash(utc_str(ts_local), p[2], "out", "customer_payment", payment_id,
           mp["cents"])
    M.oplog.append({"kind": "payment_delete", "ts": ts_local,
                    "ts_utc": utc_str(ts_local), "user": p[2],
                    "id": payment_id, "customer_id": p[0],
                    "amount_c": mp["cents"]})


def drv_adjust(ts_local, user, batch_id, counted_qty, reason="جرد دوري"):
    """مرآة inventory:adjust."""
    batch = cur.execute(
        "SELECT * FROM batches WHERE id = ?", (batch_id,)
    ).fetchone()
    system_qty = batch[3]
    difference = counted_qty - system_qty
    cur.execute(
        "INSERT INTO inventory_counts (medicine_id, batch_id,"
        " counted_quantity, system_quantity, difference, reason, created_at,"
        " created_by) VALUES (?,?,?,?,?,?,?,?)",
        (batch[1], batch_id, counted_qty, system_qty, difference, reason,
         utc_str(ts_local), user),
    )
    cur.execute(
        "UPDATE batches SET quantity = ? WHERE id = ?",
        (counted_qty, batch_id),
    )
    audit_row(ts_local, user, "inventory_adjust", "inventory_counts",
              cur.lastrowid)
    mb = M.batches[batch_id]
    mb["qty"] = counted_qty
    adj_c = difference * mb["cost_c"]
    M.agg_add(ts_local, adjustments=adj_c)
    M.counts_adj.append((utc_str(ts_local), difference, mb["cost_c"]))
    return difference


def drv_manual(ts_local, user, direction, amount_c, notes="حركة يدوية"):
    amount = js_round2(amount_c / 100)
    cashbox_row(ts_local, user, direction, "manual", None, amount, notes)
    M.cash(utc_str(ts_local), user, direction, "manual", None, amount_c)


# ------------------------------------------------------------------
# تقارير الإنتاج: SQL حرفي من index.js؛ فلاتر «الفترة الحالية»
# وحدها تُستبدل بنطاق تاريخ محلي صريح مكافئ (موثق في الترويسة)
# ------------------------------------------------------------------

def profit_report_range(d_from, d_to):
    """reports:getProfit بنطاق [d_from, d_to] محلي شامل."""
    f = "AND date({a}.created_at, 'localtime') BETWEEN date(?) AND date(?)"
    sales = cur.execute(
        f"""
        SELECT COUNT(DISTINCT si.sale_id) AS invoice_count,
          COALESCE(SUM(si.line_total), 0) AS total_sales,
          COALESCE(SUM(CASE WHEN si.cost_recorded = 1
            THEN COALESCE(batch_costs.total_cost, si.quantity * si.unit_cost)
            ELSE 0 END), 0) AS total_cost,
          COALESCE(SUM(CASE WHEN si.cost_recorded = 0
            THEN si.line_total ELSE 0 END), 0) AS uncosted_sales
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        LEFT JOIN (SELECT sale_item_id, SUM(quantity * unit_cost) AS total_cost
                   FROM sale_item_batches GROUP BY sale_item_id) batch_costs
          ON batch_costs.sale_item_id = si.id
        WHERE 1 = 1 {f.format(a='s')}
        """, (d_from, d_to)).fetchone()
    money = cur.execute(
        f"""SELECT COALESCE(SUM(s.discount), 0), COALESCE(SUM(s.paid_card), 0)
            FROM sales s WHERE 1 = 1 {f.format(a='s')}""",
        (d_from, d_to)).fetchone()
    exp = cur.execute(
        f"""SELECT COALESCE(SUM(CASE WHEN e.direction = 'out'
              THEN e.amount ELSE -e.amount END), 0)
            FROM cashbox_transactions e
            WHERE e.source IN ('expense', 'expense_reversal',
                               'expense_adjustment')
            {f.format(a='e')}""", (d_from, d_to)).fetchone()
    adj = cur.execute(
        f"""SELECT COALESCE(SUM(ic.difference * b.purchase_price), 0)
            FROM inventory_counts ic JOIN batches b ON b.id = ic.batch_id
            WHERE 1 = 1 {f.format(a='ic')}""", (d_from, d_to)).fetchone()
    rets = cur.execute(
        f"""
        SELECT
          (SELECT COALESCE(SUM(sri.line_total), 0) FROM sale_return_items sri
           JOIN sale_returns sr ON sr.id = sri.sale_return_id
           WHERE 1 = 1 {f.format(a='sr')}),
          (SELECT COALESCE(SUM(srib.quantity * srib.unit_cost), 0)
           FROM sale_return_item_batches srib
           JOIN sale_return_items sri ON sri.id = srib.sale_return_item_id
           JOIN sale_returns sr ON sr.id = sri.sale_return_id
           WHERE 1 = 1 {f.format(a='sr')})
        """, (d_from, d_to, d_from, d_to)).fetchone()
    net_sales = sales[1] - money[0] - rets[0]
    net_cost = sales[2] - rets[1]
    gross = (net_sales - sales[3]) - net_cost
    return {
        "invoice_count": sales[0], "net_sales": net_sales,
        "net_cost": net_cost, "gross": gross,
        "uncosted": sales[3], "returns": rets[0], "return_cost": rets[1],
        "discount": money[0], "card": money[1], "expenses": exp[0],
        "adjustments": adj[0],
        "net_profit": gross - exp[0] + adj[0],
    }


def model_expenses_c(d_from, d_to):
    """مصروفات النموذج لفترة محلية من سجل خزينته (كتعريف الإنتاج)."""
    total = 0
    for ts_utc_s, _u, d, src, _r, c in M.cashbox:
        if src not in ("expense", "expense_reversal", "expense_adjustment"):
            continue
        local_d = datetime.strptime(ts_utc_s, "%Y-%m-%d %H:%M:%S") \
            .replace(tzinfo=UTC).astimezone(CAIRO).date().isoformat()
        if d_from <= local_d <= d_to:
            total += c if d == "out" else -c
    return total


def model_profit_c(agg, d_from, d_to):
    net_sales = agg["sales_line"] - agg["discount"] - agg["returns_value"]
    net_cost = agg["sales_cost"] - agg["return_cost"]
    gross = net_sales - net_cost
    exp = model_expenses_c(d_from, d_to)
    return {
        "invoice_count": agg["invoice_count"], "net_sales_c": net_sales,
        "net_cost_c": net_cost, "gross_c": gross, "expenses_c": exp,
        "adjustments_c": agg["adjustments"],
        "net_profit_c": gross - exp + agg["adjustments"],
        "returns_c": agg["returns_value"], "discount_c": agg["discount"],
    }


def compare_profit(tag, rep, agg, d_from, d_to):
    mp = model_profit_c(agg, d_from, d_to)
    ok = True
    ok &= check(f"{tag}: عدد الفواتير",
                rep["invoice_count"] == mp["invoice_count"],
                f"db={rep['invoice_count']} model={mp['invoice_count']}")
    for key, mk in (("net_sales", "net_sales_c"), ("net_cost", "net_cost_c"),
                    ("gross", "gross_c"), ("expenses", "expenses_c"),
                    ("adjustments", "adjustments_c"),
                    ("net_profit", "net_profit_c"),
                    ("returns", "returns_c"), ("discount", "discount_c")):
        ok &= check(f"{tag}: {key}", r2c(rep[key]) == mp[mk],
                    f"db={rep[key]:.4f} model={mp[mk] / 100:.2f}")
    ok &= check(f"{tag}: مبيعات غير مكلفة = 0", r2c(rep["uncosted"]) == 0,
                f"db={rep['uncosted']}")
    return ok


def shift_summary_db(user_id, from_local, to_local):
    """reports:shiftSummary — SQL حرفي بمعاملات الفترة نفسها."""
    from_iso = from_local.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    to_iso = to_local.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    sales = cur.execute(
        """SELECT COUNT(*), COALESCE(SUM(s.total), 0) FROM sales s
           WHERE s.created_by = ? AND datetime(s.created_at) >= datetime(?)
             AND datetime(s.created_at) <= datetime(?)""",
        (user_id, from_iso, to_iso)).fetchone()
    returns = cur.execute(
        """SELECT COUNT(*) FROM sale_returns sr
           WHERE sr.created_by = ? AND datetime(sr.created_at) >= datetime(?)
             AND datetime(sr.created_at) <= datetime(?)""",
        (user_id, from_iso, to_iso)).fetchone()
    payments = cur.execute(
        """SELECT COUNT(*), COALESCE(SUM(cp.amount), 0) FROM customer_payments cp
           WHERE cp.created_by = ? AND datetime(cp.created_at) >= datetime(?)
             AND datetime(cp.created_at) <= datetime(?)""",
        (user_id, from_iso, to_iso)).fetchone()
    rows = cur.execute(
        """SELECT ct.source, ct.direction, COUNT(*),
                  COALESCE(SUM(ct.amount), 0)
           FROM cashbox_transactions ct
           WHERE ct.created_by = ? AND datetime(ct.created_at) >= datetime(?)
             AND datetime(ct.created_at) <= datetime(?)
           GROUP BY ct.source, ct.direction""",
        (user_id, from_iso, to_iso)).fetchall()
    audit = cur.execute(
        """SELECT COUNT(*) FROM audit_log al
           WHERE al.user_id = ? AND datetime(al.created_at) >= datetime(?)
             AND datetime(al.created_at) <= datetime(?)""",
        (user_id, from_iso, to_iso)).fetchone()
    unattr = cur.execute(
        """SELECT COUNT(*) FROM cashbox_transactions ct
           WHERE ct.created_by IS NULL AND datetime(ct.created_at) >= datetime(?)
             AND datetime(ct.created_at) <= datetime(?)""",
        (from_iso, to_iso)).fetchone()
    return {"sales": sales, "returns": returns, "payments": payments,
            "rows": rows, "audit": audit[0], "unattr": unattr[0]}


def model_shift(user_id, from_local, to_local):
    f, t = utc_str(from_local), utc_str(to_local)
    sales = [s for s in M.sales.values()
             if s["user"] == user_id and f <= s["ts_utc"] <= t]
    rets = [r for r in M.returns.values()
            if r["user"] == user_id and f <= r["ts_utc"] <= t]
    pays = [p for p in M.payments.values()
            if p["user"] == user_id and not p["deleted"]
            and f <= p["ts_utc"] <= t]
    cb = {}
    tin = tout = 0
    for ts_utc_s, u, d, src, _r, c in M.cashbox:
        if u == user_id and f <= ts_utc_s <= t:
            k = (src, d)
            cnt, tot = cb.get(k, (0, 0))
            cb[k] = (cnt + 1, tot + c)
            if d == "in":
                tin += c
            else:
                tout += c
    return {
        "sales_count": len(sales),
        "sales_total_c": sum(s["net_c"] for s in sales),
        "returns_count": len(rets),
        "returns_cash_c": sum(r["cash_c"] for r in rets),
        "payments_count": len(pays),
        "payments_total_c": sum(p["cents"] for p in pays),
        "cb": cb, "in_c": tin, "out_c": tout,
    }


def compare_shift(tag, user_id, from_local, to_local):
    db = shift_summary_db(user_id, from_local, to_local)
    md = model_shift(user_id, from_local, to_local)
    ok = True
    ok &= check(f"{tag}: مبيعات", db["sales"][0] == md["sales_count"]
                and r2c(db["sales"][1]) == md["sales_total_c"],
                f"db={db['sales']} model={md['sales_count']}/{md['sales_total_c']}")
    ok &= check(f"{tag}: مرتجعات", db["returns"][0] == md["returns_count"],
                f"db={db['returns'][0]} model={md['returns_count']}")
    ok &= check(f"{tag}: دفعات", db["payments"][0] == md["payments_count"]
                and r2c(db["payments"][1]) == md["payments_total_c"],
                f"db={db['payments']} model={md['payments_count']}/{md['payments_total_c']}")
    db_cb = {(r[0], r[1]): (r[2], r2c(r[3])) for r in db["rows"]}
    ok &= check(f"{tag}: حركات الدرج", db_cb == md["cb"],
                f"db={db_cb} model={md['cb']}")
    ret_cash = db_cb.get(("sale_return", "out"), (0, 0))[1]
    ok &= check(f"{tag}: نقد المرتجعات", ret_cash == md["returns_cash_c"],
                f"db={ret_cash} model={md['returns_cash_c']}")
    tin = sum(v[1] for (s, d), v in db_cb.items() if d == "in")
    tout = sum(v[1] for (s, d), v in db_cb.items() if d == "out")
    ok &= check(f"{tag}: صافي الدرج المتوقع", tin - tout == md["in_c"] - md["out_c"],
                f"db={tin - tout} model={md['in_c'] - md['out_c']}")
    ok &= check(f"{tag}: حركات بلا منفذ = 0", db["unattr"] == 0,
                f"db={db['unattr']}")
    return ok


def statement_db(customer_id):
    """customers:getStatement — نقل حرفي لخوارزمية الدمج والرصيد الجاري."""
    sales = cur.execute(
        "SELECT id, total, discount, paid_cash, paid_card, deferred_amount,"
        " created_at FROM sales WHERE customer_id = ?"
        " ORDER BY created_at ASC, id ASC", (customer_id,)).fetchall()
    payments = cur.execute(
        "SELECT id, amount, notes, created_at FROM customer_payments"
        " WHERE customer_id = ? ORDER BY created_at ASC, id ASC",
        (customer_id,)).fetchall()
    returns = cur.execute(
        """SELECT sr.id, sr.sale_id, sr.total_refund, sr.deferred_credit,
                  sr.created_at
           FROM sale_returns sr JOIN sales s ON s.id = sr.sale_id
           WHERE s.customer_id = ? ORDER BY sr.id ASC""",
        (customer_id,)).fetchall()
    entries = []
    for s in sales:
        entries.append({"type": "sale", "id": s[0], "created_at": s[6],
                        "amount": s[5]})
    for r in returns:
        entries.append({"type": "return", "id": r[0], "created_at": r[4],
                        "amount": r[3]})
    for p in payments:
        entries.append({"type": "payment", "id": p[0], "created_at": p[3],
                        "amount": p[1]})
    rank = {"sale": 0, "return": 1, "payment": 2}
    entries.sort(key=lambda e: (e["created_at"], rank[e["type"]], e["id"]))
    balance = 0.0
    for e in entries:
        delta = e["amount"] if e["type"] == "sale" else -e["amount"]
        balance = js_round2(balance + delta)
        e["balance_after"] = balance
    totals = {
        "deferred": js_round2(sum(s[5] for s in sales)),
        "paid": js_round2(sum(p[1] for p in payments)),
        "credits": js_round2(sum(r[3] for r in returns)),
    }
    return entries, balance, totals


def model_statement(customer_id):
    ev = []
    for sid, s in M.sales.items():
        if s["customer_id"] == customer_id:
            ev.append((s["ts_utc"], 0, sid, s["def_c"]))
    for rid, r in M.returns.items():
        s = M.sales[r["sale_id"]]
        if s["customer_id"] == customer_id:
            ev.append((r["ts_utc"], 1, rid, -r["def_c"]))
    for pid, p in M.payments.items():
        if p["cid"] == customer_id and not p["deleted"]:
            ev.append((p["ts_utc"], 2, pid, -p["cents"]))
    ev.sort(key=lambda e: (e[0], e[1], e[2]))
    out = []
    bal = 0
    for ts, _rank, eid, delta in ev:
        bal += delta
        out.append((eid, bal))
    return out


# ------------------------------------------------------------------
# نقاط الفحص السنوية وفحوص الثوابت العامة
# ------------------------------------------------------------------
PERF = {}


def invariant_scans(year):
    tag = f"ثوابت {year}"
    dusty_cb = dusty_ret = dusty_sale = 0
    split_mismatch_cent = 0
    split_dust_bit = 0
    for (amt,) in cur.execute("SELECT amount FROM cashbox_transactions"):
        if amt != js_round2(amt):
            dusty_cb += 1
    for total, c1, c2, c3 in cur.execute(
            "SELECT total_refund, cash_refund, card_refund, deferred_credit"
            " FROM sale_returns"):
        if total != js_round2(total):
            dusty_ret += 1
        if r2c(c1 + c2 + c3) != r2c(total):
            split_mismatch_cent += 1
        elif (c1 + c2 + c3) != total:
            split_dust_bit += 1
    for total, pc, pcard, pdef in cur.execute(
            "SELECT total, paid_cash, paid_card, deferred_amount FROM sales"):
        if r2c((pc or 0) + (pcard or 0) + (pdef or 0)) != r2c(total):
            dusty_sale += 1
    neg_batch = cur.execute(
        "SELECT COUNT(*) FROM batches WHERE quantity < 0").fetchone()[0]
    neg_split = cur.execute(
        "SELECT COUNT(*) FROM sale_returns WHERE cash_refund < 0"
        " OR card_refund < 0 OR deferred_credit < 0 OR total_refund < 0"
    ).fetchone()[0]
    check(f"{tag}: لا كميات سالبة", neg_batch == 0, f"{neg_batch}")
    check(f"{tag}: لا أجزاء استرداد سالبة", neg_split == 0, f"{neg_split}")
    check(f"{tag}: مكونات كل فاتورة = صافيها (بالقرش)", dusty_sale == 0,
          f"{dusty_sale} فاتورة")
    check(f"{tag}: أجزاء كل مرتجع = إجماليه (بالقرش)",
          split_mismatch_cent == 0, f"{split_mismatch_cent} مرتجع")
    return {"dusty_cb": dusty_cb, "dusty_ret": dusty_ret,
            "split_dust_bit": split_dust_bit}


def checkpoint(year):
    con.commit()
    print(f"\n=== نقطة فحص نهاية {year} ===")
    t0 = time.perf_counter()
    ok = True
    ok &= check("integrity_check",
                cur.execute("PRAGMA integrity_check").fetchone()[0] == "ok")
    ok &= check("foreign_key_check فارغ",
                cur.execute("PRAGMA foreign_key_check").fetchall() == [])
    # كميات التشغيلات
    db_qty = dict(cur.execute("SELECT id, quantity FROM batches").fetchall())
    m_qty = {bid: b["qty"] for bid, b in M.batches.items()}
    ok &= check(f"{year}: كميات كل التشغيلات مطابقة", db_qty == m_qty,
                f"batches={len(db_qty)}")
    # الخزينة
    db_cash = cur.execute(
        "SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount"
        " ELSE -amount END), 0) FROM cashbox_transactions").fetchone()[0]
    ok &= check(f"{year}: رصيد الخزينة مطابق بالقرش",
                r2c(db_cash) == M.cash_balance_c(),
                f"db={db_cash:.4f} model={M.cash_balance_c() / 100:.2f}")
    # أرصدة العملاء بصيغة customers:getAll
    rows = cur.execute(
        """
        SELECT c.id,
          ROUND(COALESCE(d.total_deferred, 0) - COALESCE(p.total_paid, 0)
                - COALESCE(cr.return_credits, 0), 2)
        FROM customers c
        LEFT JOIN (SELECT customer_id, SUM(deferred_amount) AS total_deferred
                   FROM sales WHERE customer_id IS NOT NULL
                   GROUP BY customer_id) d ON d.customer_id = c.id
        LEFT JOIN (SELECT customer_id, SUM(amount) AS total_paid
                   FROM customer_payments GROUP BY customer_id) p
          ON p.customer_id = c.id
        LEFT JOIN (SELECT s.customer_id AS customer_id,
                          SUM(sr.deferred_credit) AS return_credits
                   FROM sale_returns sr JOIN sales s ON s.id = sr.sale_id
                   WHERE s.customer_id IS NOT NULL
                   GROUP BY s.customer_id) cr ON cr.customer_id = c.id
        """).fetchall()
    bad = [(cid, bal) for cid, bal in rows
           if r2c(bal) != M.customer_balance_c(cid)]
    ok &= check(f"{year}: أرصدة كل العملاء مطابقة", not bad, f"{bad[:5]}")
    # كشوف الحساب: الرصيد النهائي وكل رصيد جارٍ
    stmt_bad = []
    for cid in M.customers:
        entries, bal, _totals = statement_db(cid)
        m_entries = model_statement(cid)
        if r2c(bal) != M.customer_balance_c(cid) \
                or len(entries) != len(m_entries) \
                or any(r2c(e["balance_after"]) != b
                       for e, (_i, b) in zip(entries, m_entries)):
            stmt_bad.append(cid)
    ok &= check(f"{year}: كشوف حسابات كل العملاء (جارٍ ونهائي)",
                not stmt_bad, f"{stmt_bad[:5]}")
    # أرباح السنة وكل شهر فيها + الكل
    y0, y1 = f"{year}-01-01", f"{year}-12-31"
    rep = profit_report_range(y0, y1)
    ok &= compare_profit(f"أرباح {year}", rep,
                         M.year.get(year, Model._blank_agg()), y0, y1)
    for mth in range(1, 13):
        if year == 2029 or True:
            mdays = [31, 29 if (year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)) else 28,
                     31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mth - 1]
            d0, d1 = f"{year}-{mth:02d}-01", f"{year}-{mth:02d}-{mdays:02d}"
            mrep = profit_report_range(d0, d1)
            ok &= compare_profit(
                f"أرباح {year}-{mth:02d}", mrep,
                M.month.get((year, mth), Model._blank_agg()), d0, d1)
    # الأكثر مبيعًا (كل الفترات): مجموع الإيراد والربح مقابل النموذج
    top = cur.execute(
        """
        SELECT m.id,
          COALESCE(sold.revenue, 0) - COALESCE(ret.revenue, 0) AS revenue,
          (COALESCE(sold.revenue, 0) - COALESCE(ret.revenue, 0)) -
          (COALESCE(sold_cost.cost, 0) - COALESCE(ret_cost.cost, 0)) AS profit
        FROM medicines m
        LEFT JOIN (
          SELECT si.medicine_id AS medicine_id,
            SUM(si.line_total * s.total / NULLIF((
              SELECT SUM(si2.line_total) FROM sale_items si2
              WHERE si2.sale_id = si.sale_id), 0)) AS revenue
          FROM sale_items si JOIN sales s ON s.id = si.sale_id
          GROUP BY si.medicine_id) sold ON sold.medicine_id = m.id
        LEFT JOIN (
          SELECT si.medicine_id AS medicine_id,
            SUM(sib.quantity * sib.unit_cost) AS cost
          FROM sale_item_batches sib
          JOIN sale_items si ON si.id = sib.sale_item_id
          JOIN sales s ON s.id = si.sale_id
          GROUP BY si.medicine_id) sold_cost ON sold_cost.medicine_id = m.id
        LEFT JOIN (
          SELECT si.medicine_id AS medicine_id,
            SUM(sri.line_total) AS revenue
          FROM sale_return_items sri
          JOIN sale_items si ON si.id = sri.sale_item_id
          JOIN sale_returns sr ON sr.id = sri.sale_return_id
          GROUP BY si.medicine_id) ret ON ret.medicine_id = m.id
        LEFT JOIN (
          SELECT si.medicine_id AS medicine_id,
            SUM(srib.quantity * srib.unit_cost) AS cost
          FROM sale_return_item_batches srib
          JOIN sale_return_items sri ON sri.id = srib.sale_return_item_id
          JOIN sale_items si ON si.id = sri.sale_item_id
          JOIN sale_returns sr ON sr.id = sri.sale_return_id
          GROUP BY si.medicine_id) ret_cost ON ret_cost.medicine_id = m.id
        WHERE COALESCE(sold.revenue, 0) > 0 OR COALESCE(ret.revenue, 0) > 0
        """).fetchall()
    top_bad = []
    for mid, rev, prof in top:
        ma = M.med_all.get(mid)
        if ma is None:
            top_bad.append((mid, "غير موجود بالنموذج"))
            continue
        exp_rev_c = round_frac_int(ma["rev"] - ma["ret_val_c"])
        exp_prof_c = exp_rev_c - (ma["cost_c"] - ma["ret_cost_c"])
        if r2c(rev) != exp_rev_c or r2c(prof) != exp_prof_c:
            top_bad.append((mid, rev, exp_rev_c / 100))
    ok &= check(f"{year}: الأكثر مبيعًا لكل دواء (إيراد وربح)",
                not top_bad, f"{top_bad[:5]}")
    # بطاقة حركة لعينة أدوية (كل الفترات)
    mv_bad = []
    sample = random.sample(sorted(M.med_all), min(12, len(M.med_all)))
    for mid in sample:
        mv = cur.execute(
            """
            SELECT
              (SELECT COALESCE(SUM(si.quantity), 0) FROM sale_items si
               JOIN sales s ON s.id = si.sale_id WHERE si.medicine_id = ?),
              (SELECT COALESCE(SUM(si.line_total * s.total / NULLIF((
                 SELECT SUM(si2.line_total) FROM sale_items si2
                 WHERE si2.sale_id = si.sale_id), 0)), 0)
               FROM sale_items si JOIN sales s ON s.id = si.sale_id
               WHERE si.medicine_id = ?),
              (SELECT COALESCE(SUM(sri.line_total), 0) FROM sale_return_items sri
               JOIN sale_items si ON si.id = sri.sale_item_id
               JOIN sale_returns sr ON sr.id = sri.sale_return_id
               WHERE si.medicine_id = ?),
              (SELECT COALESCE(SUM(b.quantity), 0) FROM batches b
               WHERE b.medicine_id = ? AND b.quantity > 0
                 AND date(b.expiry_date) >= date(?)),
              (SELECT COALESCE(SUM(b.quantity), 0) FROM batches b
               WHERE b.medicine_id = ? AND b.quantity > 0
                 AND date(b.expiry_date) < date(?))
            """, (mid, mid, mid, mid, f"{year}-12-31", mid,
                  f"{year}-12-31")).fetchone()
        ma = M.med_all[mid]
        exp_rev = round_frac_int(ma["rev"] - ma["ret_val_c"])
        sellable = sum(b["qty"] for b in M.batches.values()
                       if b["med"] == mid and b["qty"] > 0
                       and b["expiry"] >= date(year, 12, 31))
        expired = sum(b["qty"] for b in M.batches.values()
                      if b["med"] == mid and b["qty"] > 0
                      and b["expiry"] < date(year, 12, 31))
        if not (mv[0] == ma["sold_qty"] and r2c(mv[1] - mv[2]) == exp_rev
                and mv[3] == sellable and mv[4] == expired):
            mv_bad.append((mid, mv, ma["sold_qty"], exp_rev, sellable,
                           expired))
    ok &= check(f"{year}: بطاقات حركة عينة أدوية", not mv_bad,
                f"{mv_bad[:3]}")
    # ورديات: عينة من جلسات المناوبة المنتهية هذا العام + الجلسات المصنوعة
    shift_ok = True
    sampled = 0
    for (uid, f_local, t_local, label) in SHIFT_REGISTRY:
        if t_local.year == year and (label or sampled < 14):
            shift_ok &= compare_shift(f"وردية {label or ''} {f_local.date()}",
                                      uid, f_local, t_local)
            sampled += 1
    ok &= shift_ok
    scans = invariant_scans(year)
    # أداء وحجم
    con.commit()
    size_mb = os.path.getsize(DB_PATH) / (1024 * 1024)
    counts = {t: cur.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
              for t in ("sales", "sale_items", "sale_returns", "purchases",
                        "cashbox_transactions", "customer_payments",
                        "expenses", "inventory_counts", "audit_log")}
    tp = time.perf_counter()
    profit_report_range(f"{year}-06-01", f"{year}-06-30")
    perf_profit = (time.perf_counter() - tp) * 1000
    tp = time.perf_counter()
    shift_summary_db(2, L(year, 12, 31, 8), L(year, 12, 31, 16))
    perf_shift = (time.perf_counter() - tp) * 1000
    PERF[year] = {"size_mb": size_mb, "counts": counts,
                  "profit_month_ms": perf_profit, "shift_ms": perf_shift,
                  "scans": scans}
    print(f"  حجم القاعدة {size_mb:.1f}MB | صفوف {counts}")
    print(f"  أداء: تقرير أرباح شهر {perf_profit:.1f}ms | ملخص وردية "
          f"{perf_shift:.1f}ms | زمن نقطة الفحص "
          f"{(time.perf_counter() - t0):.1f}s")
    return ok


# سجل الورديات: (user, from_local, to_local, label أو None)
SHIFT_REGISTRY = []


def register_day_shifts(d):
    SHIFT_REGISTRY.append((2, L(d.year, d.month, d.day, 8),
                           L(d.year, d.month, d.day, 16), None))
    nxt = d + timedelta(days=1)
    SHIFT_REGISTRY.append((3, L(d.year, d.month, d.day, 16),
                           L(nxt.year, nxt.month, nxt.day, 2), None))


# ------------------------------------------------------------------
# بيانات أولية
# ------------------------------------------------------------------
for uid, uname, role in ((1, "owner", "owner"), (2, "morning", "morning"),
                         (3, "evening", "evening")):
    cur.execute(
        "INSERT INTO users (id, username, display_name, password_hash, role)"
        " VALUES (?,?,?,'x',?)", (uid, uname, uname, role))
for i in range(1, 21):
    cur.execute("INSERT INTO suppliers (id, name) VALUES (?, ?)",
                (i, f"مورد {i}"))
N_MED = 240
DRIFT_MEDS = {241: 290, 242: 1015, 243: 1026, 244: 11319, 245: 335, 246: 2745}
for mid in range(1, N_MED + 1):
    cur.execute(
        "INSERT INTO medicines (id, name, barcode, min_stock, selling_price)"
        " VALUES (?,?,?,10,0)", (mid, f"دواء {mid:03d}", f"622{mid:010d}"))
    M.meds[mid] = {"price_c": 0, "min_stock": 10}
for mid, price_c in DRIFT_MEDS.items():
    cur.execute(
        "INSERT INTO medicines (id, name, barcode, min_stock, selling_price)"
        " VALUES (?,?,?,5,?)", (mid, f"دواء انجراف {mid}", f"622{mid:010d}",
                               price_c / 100))
    M.meds[mid] = {"price_c": price_c, "min_stock": 5}
for mid in (247, 248, 249):
    cur.execute(
        "INSERT INTO medicines (id, name, barcode, min_stock, selling_price)"
        " VALUES (?,?,?,5,0)", (mid, f"دواء صلاحية {mid}", f"622{mid:010d}"))
    M.meds[mid] = {"price_c": 0, "min_stock": 5}
BASE_COST = {mid: random.randint(200, 40000) for mid in range(1, N_MED + 1)}


def drv_customer(name):
    cur.execute("INSERT INTO customers (name) VALUES (?)", (name,))
    cid = cur.lastrowid
    M.customers[cid] = {"deferred_c": 0, "payments_c": 0, "credits_c": 0}
    return cid


for i in range(1, 33):
    drv_customer(f"عميل {i}")
CUST_LONG = 31   # سيناريو الآجل الطويل
CUST_OVER = 32   # سيناريو السداد الزائد ثم الإرجاع
con.commit()

# فحص سلامة بيئة التوقيت: منتصف ليل القاهرة = 22:00 UTC شتاءً
probe = cur.execute(
    "SELECT date('2027-12-31 22:00:00', 'localtime')").fetchone()[0]
assert probe == "2028-01-01", f"TZ probe failed: {probe}"

# ------------------------------------------------------------------
# مولّدات العمليات العشوائية (تعمل بالقروش وتغذي السائق والنموذج)
# ------------------------------------------------------------------
ALL_SALE_IDS = []
EXPENSE_IDS = []


def model_sellable(med, day):
    return sum(M.batches[bid]["qty"] for bid in M.batches_by_med.get(med, ())
               if M.batches[bid]["qty"] > 0
               and M.batches[bid]["expiry"] >= day)


def pick_stocked(day, count, qty_each=3):
    meds = [m for m in range(1, N_MED + 1)
            if model_sellable(m, day) >= qty_each]
    if len(meds) < count:
        return None
    return random.sample(meds, count)


def gen_sale(ts, day):
    n_items = random.randint(1, 4)
    meds = pick_stocked(day, n_items)
    if not meds:
        return
    items = [(m, random.randint(1, 3)) for m in meds]
    subtotal_c = sum(M.meds[m]["price_c"] * q for m, q in items)
    discount_c = 0
    if random.random() < 0.25 and subtotal_c > 500:
        discount_c = random.randint(100, max(101, subtotal_c // 3))
    net_c = subtotal_c - discount_c
    customer = None
    split = None
    r = random.random()
    if r < 0.45:
        split = None
    elif r < 0.65:
        card = random.randint(0, net_c)
        split = (net_c - card, card, 0)
    else:
        customer = random.randint(1, 30)
        if r < 0.90:
            deferred = random.randint(net_c // 3, net_c)
            rest = net_c - deferred
            card = random.randint(0, rest) if rest else 0
            split = (rest - card, card, deferred)
        else:
            deferred = random.randint(1, net_c // 2)
            card = random.randint(0, net_c - deferred)
            split = (net_c - deferred - card, card, deferred)
    user = 2 if 8 <= ts.hour < 16 else (3 if ts.hour >= 16 or ts.hour < 2
                                        else 1)
    sid = drv_sale(ts, user, items, discount_c, split, customer)
    if sid:
        ALL_SALE_IDS.append(sid)


def gen_return(ts):
    if not ALL_SALE_IDS:
        return
    for _try in range(10):
        r = random.random()
        if r < 0.55:
            pool = ALL_SALE_IDS[-1500:]
        elif r < 0.85:
            pool = ALL_SALE_IDS[-15000:]
        else:
            pool = ALL_SALE_IDS
        sid = random.choice(pool)
        ms = M.sales[sid]
        avail = [(si, it) for si, it in ms["items"].items()
                 if it["returned"] < it["qty"]]
        if not avail:
            continue
        chosen = random.sample(avail, min(len(avail),
                                          2 if random.random() < 0.3 else 1))
        items = [(si, random.randint(1, min(3, it["qty"] - it["returned"])))
                 for si, it in chosen]
        user = 2 if 8 <= ts.hour < 16 else 3
        drv_return(ts, user, sid, items)
        return


def gen_payment(ts):
    debtors = [c for c in range(1, 31) if M.customer_balance_c(c) > 0]
    if not debtors:
        return
    cid = random.choice(debtors)
    debt = M.customer_balance_c(cid)
    if random.random() < 0.05:
        amount = debt + random.randint(500, 5000)
    else:
        amount = min(debt, random.randint(1000, 30000))
    user = 2 if 8 <= ts.hour < 16 else 3
    drv_payment(ts, user, cid, amount)


def gen_purchase(ts, day):
    items = []
    for med in random.sample(range(1, N_MED + 1), random.randint(8, 14)):
        base = BASE_COST[med]
        cost_c = int(js_round(base * random.uniform(0.95, 1.05) / 5.0)) * 5
        bps = random.randint(11800, 14200)
        price_c = (cost_c * bps + 5000) // 10000
        rr = random.random()
        if rr < 0.15:
            expiry = day + timedelta(days=random.randint(20, 75))
        elif rr < 0.35:
            expiry = day + timedelta(days=random.randint(120, 300))
        else:
            expiry = day + timedelta(days=random.randint(400, 900))
        items.append((med, random.randint(30, 90), cost_c, price_c, expiry))
    drv_purchase(ts, 2 if random.random() < 0.8 else 1,
                 random.randint(1, 20), items)


# ------------------------------------------------------------------
# سيناريوهات مصنوعة (Craft) بمواعيد دقيقة
# ------------------------------------------------------------------
CRAFTED = {}


def craft(ts, fn):
    CRAFTED.setdefault(ts.date(), []).append((ts, fn))


def ret_items_spec(sale_id, per_item):
    ms = M.sales[sale_id]
    return [(si, min(per_item, it["qty"] - it["returned"]))
            for si, it in ms["items"].items()
            if it["qty"] - it["returned"] > 0]


def ret_all(sale_id, ts, user=2):
    spec = ret_items_spec(sale_id, 10 ** 9)
    if spec:
        return drv_return(ts, user, sale_id, spec)


def ret_fraction(sale_id, frac, ts, user=2):
    ms = M.sales[sale_id]
    spec = []
    for si, it in ms["items"].items():
        rem = it["qty"] - it["returned"]
        if rem > 0:
            q = max(1, int(rem * frac))
            spec.append((si, min(q, rem)))
    if spec:
        return drv_return(ts, user, sale_id, spec)


def two_med_sale(ts, user, customer, discount_c, split_fn, qty=10):
    meds = pick_stocked(ts.date(), 2, qty)
    items = [(meds[0], qty), (meds[1], qty)]
    subtotal_c = sum(M.meds[m]["price_c"] * q for m, q in items)
    net_c = subtotal_c - discount_c
    split = split_fn(net_c)
    sid = drv_sale(ts, user, items, discount_c, split, customer)
    ALL_SALE_IDS.append(sid)
    return sid


S2 = {}
DRIFT = []  # {sale_id, si_id, next: date}


def s2_create(key, ts, customer, discount_frac, split_fracs, qty=10):
    meds = pick_stocked(ts.date(), 2, qty)
    items = [(meds[0], qty), (meds[1], qty)]
    subtotal_c = sum(M.meds[m]["price_c"] * q for m, q in items)
    discount_c = int(subtotal_c * discount_frac)
    net_c = subtotal_c - discount_c
    cash = int(net_c * split_fracs[0])
    card = int(net_c * split_fracs[1])
    deferred = int(net_c * split_fracs[2])
    cash += net_c - (cash + card + deferred)  # تثبيت الباقي كاشًا
    sid = drv_sale(ts, 2, items, discount_c, (cash, card, deferred),
                   customer)
    ALL_SALE_IDS.append(sid)
    S2[key] = sid
    return sid


# --- حدود زمنية: مبيعات في آخر/أول ثانية ---
BOUNDARY = [
    (L(2027, 1, 31, 23, 59, 59), 2), (L(2027, 2, 1, 0, 0, 0), 3),
    (L(2027, 4, 29, 23, 30, 0), 3), (L(2027, 4, 30, 0, 30, 0), 3),
    (L(2027, 10, 28, 23, 30, 0), 3), (L(2027, 10, 29, 0, 30, 0), 3),
    (L(2027, 12, 31, 23, 59, 59), 3), (L(2028, 1, 1, 0, 0, 0), 3),
    (L(2028, 2, 29, 23, 59, 59), 3), (L(2028, 3, 1, 0, 0, 0), 3),
    (L(2028, 12, 31, 23, 59, 59), 3), (L(2029, 1, 1, 0, 0, 0), 3),
    (L(2029, 12, 31, 23, 59, 59), 3),
]
for bts, buser in BOUNDARY:
    def make_boundary(ts=bts, user=buser):
        def fn():
            meds = pick_stocked(ts.date(), 1, 1)
            sid = drv_sale(ts, user, [(meds[0], 1)])
            ALL_SALE_IDS.append(sid)
            row = cur.execute(
                "SELECT date(created_at, 'localtime'),"
                " strftime('%Y-%m', created_at, 'localtime'),"
                " strftime('%Y', created_at, 'localtime')"
                " FROM sales WHERE id = ?", (sid,)).fetchone()
            exp = (ts.date().isoformat(), f"{ts.year}-{ts.month:02d}",
                   str(ts.year))
            check(f"حد زمني {ts.isoformat()}: تصنيف محلي",
                  tuple(row) == exp, f"db={row} expected={exp}")
        return fn
    craft(bts, make_boundary())

# --- S2: مرتجعات عابرة للسنوات ---
craft(L(2027, 11, 15, 11, 0), lambda: s2_create("A", L(2027, 11, 15, 11, 0), 1, 0.10, (0.4, 0.3, 0.3)))
craft(L(2027, 11, 15, 12, 0), lambda: s2_create("B", L(2027, 11, 15, 12, 0), 2, 0.0, (1.0, 0.0, 0.0)))
craft(L(2027, 11, 15, 13, 0), lambda: s2_create("E", L(2027, 11, 15, 13, 0), 5, 0.0, (0.5, 0.0, 0.5)))
craft(L(2027, 12, 20, 11, 0), lambda: s2_create("C", L(2027, 12, 20, 11, 0), 3, 0.05, (0.0, 0.0, 1.0)))
craft(L(2027, 12, 20, 12, 0), lambda: s2_create("D", L(2027, 12, 20, 12, 0), 4, 0.0, (0.0, 1.0, 0.0)))
craft(L(2027, 12, 20, 13, 0), lambda: s2_create("F", L(2027, 12, 20, 13, 0), None, 0.125, (0.6, 0.4, 0.0)))


def pay_customer(cid, amount_c, ts, user=2):
    if amount_c > 0:
        return drv_payment(ts, user, cid, amount_c)


craft(L(2028, 2, 1, 10, 0), lambda: pay_customer(
    1, M.sales[S2["A"]]["def_c"] // 2, L(2028, 2, 1, 10, 0)))
craft(L(2028, 3, 10, 10, 0), lambda: ret_fraction(S2["A"], 0.3, L(2028, 3, 10, 10, 0)))
craft(L(2028, 5, 1, 10, 0), lambda: pay_customer(
    1, max(0, M.customer_balance_c(1)), L(2028, 5, 1, 10, 0)))
craft(L(2029, 4, 18, 10, 0), lambda: ret_all(S2["A"], L(2029, 4, 18, 10, 0)))
craft(L(2028, 1, 20, 10, 0), lambda: ret_fraction(S2["B"], 0.5, L(2028, 1, 20, 10, 0)))
craft(L(2029, 1, 20, 10, 0), lambda: ret_all(S2["B"], L(2029, 1, 20, 10, 0)))
craft(L(2028, 9, 5, 10, 0), lambda: ret_fraction(S2["C"], 0.4, L(2028, 9, 5, 10, 0)))
craft(L(2029, 11, 30, 10, 0), lambda: ret_all(S2["C"], L(2029, 11, 30, 10, 0)))
craft(L(2029, 2, 2, 10, 0), lambda: ret_all(S2["D"], L(2029, 2, 2, 10, 0)))
craft(L(2028, 4, 1, 10, 0), lambda: pay_customer(
    5, M.sales[S2["E"]]["def_c"] + 3000, L(2028, 4, 1, 10, 0)))
craft(L(2028, 10, 10, 10, 0), lambda: ret_all(S2["E"], L(2028, 10, 10, 10, 0)))
craft(L(2028, 6, 15, 10, 0), lambda: ret_fraction(S2["F"], 0.34, L(2028, 6, 15, 10, 0)))
craft(L(2029, 6, 15, 10, 0), lambda: ret_fraction(S2["F"], 0.5, L(2029, 6, 15, 10, 0)))
craft(L(2029, 12, 15, 10, 0), lambda: ret_all(S2["F"], L(2029, 12, 15, 10, 0)))

# --- S3: فواتير انجراف تقريب (وحدة بوحدة عبر أشهر) ---
def drift_invoice(ts, med, qty, discount_c, split, customer):
    def fn():
        sid = drv_sale(ts, 2, [(med, qty)], discount_c, split, customer)
        ALL_SALE_IDS.append(sid)
        si_id = next(iter(M.sales[sid]["items"]))
        DRIFT.append({"sale_id": sid, "si_id": si_id,
                      "next": ts.date() + timedelta(days=18)})
    return fn


def drift_stock(ts, med, qty):
    def fn():
        price_c = DRIFT_MEDS[med]
        cost_c = int(price_c * 0.8)
        drv_purchase(ts, 1, 1, [(med, qty, cost_c, price_c,
                                 ts.date() + timedelta(days=700))])
    return fn


craft(L(2027, 2, 1, 9, 0), drift_stock(L(2027, 2, 1, 9, 0), 241, 30))
craft(L(2027, 2, 1, 9, 5), drift_stock(L(2027, 2, 1, 9, 5), 242, 20))
craft(L(2027, 2, 1, 9, 10), drift_stock(L(2027, 2, 1, 9, 10), 243, 25))
craft(L(2027, 2, 10, 10, 0), drift_invoice(L(2027, 2, 10, 10, 0), 241, 20, 145, None, None))
craft(L(2027, 2, 10, 10, 5), drift_invoice(L(2027, 2, 10, 10, 5), 242, 12, 4060, (4060, 4060, 0), None))
craft(L(2027, 2, 10, 10, 10), drift_invoice(L(2027, 2, 10, 10, 10), 243, 15, 0, (7695, 7695, 0), None))
craft(L(2028, 5, 1, 9, 0), drift_stock(L(2028, 5, 1, 9, 0), 244, 15))
craft(L(2028, 5, 1, 9, 5), drift_stock(L(2028, 5, 1, 9, 5), 245, 40))
craft(L(2028, 5, 1, 9, 10), drift_stock(L(2028, 5, 1, 9, 10), 246, 30))
craft(L(2028, 5, 12, 10, 0), drift_invoice(L(2028, 5, 12, 10, 0), 244, 8, 0, None, None))
craft(L(2028, 5, 12, 10, 5), drift_invoice(L(2028, 5, 12, 10, 5), 245, 24, 335, (5025, 2680, 0), None))
craft(L(2028, 5, 12, 10, 10), drift_invoice(L(2028, 5, 12, 10, 10), 246, 18, 618, (24396, 0, 24396), 6))

# --- S4: آجل طويل الأمد ---
S4 = {}
craft(L(2027, 2, 1, 11, 0), lambda: S4.__setitem__(
    "sale1", two_med_sale(L(2027, 2, 1, 11, 0), 2, CUST_LONG, 0,
                          lambda net: (0, 0, net), qty=8)))
for mth in (3, 4, 5, 6, 7):
    craft(L(2027, mth, 1, 11, 0), (lambda mm: lambda: (
        S4.__setitem__("pay_" + str(mm), drv_payment(
            L(2027, mm, 1, 11, 0), 2, CUST_LONG, 5000))))(mth))
craft(L(2027, 8, 1, 11, 0), lambda: S4.__setitem__(
    "sale2", two_med_sale(L(2027, 8, 1, 11, 0), 3, CUST_LONG, 0,
                          lambda net: (0, 0, net), qty=6)))
for mth in (9, 10, 11, 12):
    craft(L(2027, mth, 1, 11, 0), (lambda mm: lambda: pay_customer(
        CUST_LONG, min(5000, max(0, M.customer_balance_c(CUST_LONG))),
        L(2027, mm, 1, 11, 0)))(mth))
craft(L(2028, 6, 15, 11, 0), lambda: drv_payment(
    L(2028, 6, 15, 11, 0), 2, CUST_LONG,
    max(0, M.customer_balance_c(CUST_LONG)) + 12000))
craft(L(2029, 3, 3, 11, 0), lambda: two_med_sale(
    L(2029, 3, 3, 11, 0), 2, CUST_LONG, 0, lambda net: (0, 0, net), qty=5))
craft(L(2029, 5, 20, 11, 0), lambda: drv_delete_payment(
    L(2029, 5, 20, 11, 0), 1, S4["pay_3"]))

# --- S5: دورة حياة مصروف عبر السنوات ---
S5 = {}
craft(L(2027, 3, 10, 12, 0), lambda: S5.__setitem__(
    "eid", drv_expense_add(L(2027, 3, 10, 12, 0), 1, "إيجار", 10010)))
craft(L(2028, 6, 10, 12, 0), lambda: drv_expense_update(
    L(2028, 6, 10, 12, 0), 1, S5["eid"], 15025))
craft(L(2028, 6, 20, 12, 0), lambda: drv_expense_update(
    L(2028, 6, 20, 12, 0), 1, S5["eid"], 8000))
craft(L(2029, 2, 14, 12, 0), lambda: drv_expense_delete(
    L(2029, 2, 14, 12, 0), 1, S5["eid"]))

# --- S6: صلاحية ---
S6 = {}
craft(L(2027, 1, 10, 9, 0), lambda: drv_purchase(
    L(2027, 1, 10, 9, 0), 1, 1,
    [(247, 50, 1000, 1500, date(2027, 6, 15)),
     (248, 30, 1000, 1500, date(2027, 6, 15)),
     (249, 20, 1000, 1500, date(2027, 6, 10))]))
craft(L(2027, 3, 1, 10, 0), lambda: S6.__setitem__(
    "s247", drv_sale(L(2027, 3, 1, 10, 0), 2, [(247, 10)])))
craft(L(2027, 6, 1, 10, 0), lambda: S6.__setitem__(
    "s249", drv_sale(L(2027, 6, 1, 10, 0), 2, [(249, 6)])))


def s6_writeoff_247():
    bid = next(b for b, v in M.batches.items() if v["med"] == 247)
    drv_adjust(L(2027, 6, 20, 10, 0), 1, bid, 0, "شطب منتهي الصلاحية")
    _ts, diff, cost_c = M.counts_adj[-1]
    check("S6: شطب 247 فرقه -40 وحدة × 10.00 تكلفة",
          diff == -40 and cost_c == 1000, f"diff={diff} cost={cost_c}")


craft(L(2027, 6, 20, 10, 0), s6_writeoff_247)
craft(L(2027, 6, 25, 10, 0), lambda: ret_all(S6["s249"], L(2027, 6, 25, 10, 0)))


def s6_check_249():
    bid = next(b for b, v in M.batches.items() if v["med"] == 249)
    row = cur.execute(
        "SELECT quantity FROM batches WHERE id = ?", (bid,)).fetchone()
    qty_row = cur.execute(
        "SELECT COALESCE(SUM(quantity), 0) FROM batches WHERE medicine_id = 249"
        " AND quantity > 0 AND date(expiry_date) >= date('2027-06-25')",
    ).fetchone()
    exp_row = cur.execute(
        "SELECT COALESCE(SUM(quantity), 0) FROM batches WHERE medicine_id = 249"
        " AND quantity > 0 AND date(expiry_date) < date('2027-06-25')",
    ).fetchone()
    check("S6: مرتجع إلى تشغيلة منتهية يعود للمخزون المنتهي لا الصالح",
          row[0] == 20 and qty_row[0] == 0 and exp_row[0] == 20,
          f"batch={row[0]} sellable={qty_row[0]} expired={exp_row[0]}")


craft(L(2027, 6, 25, 10, 5), s6_check_249)
craft(L(2027, 7, 1, 9, 0), lambda: drv_purchase(
    L(2027, 7, 1, 9, 0), 1, 1,
    [(248, 30, 1100, 1600, date(2029, 1, 31))]))


def s6_sale_248():
    sid = drv_sale(L(2027, 7, 2, 10, 0), 2, [(248, 5)])
    allocs = [a for it in M.sales[sid]["items"].values() for a in it["allocs"]]
    new_bid = max(b for b, v in M.batches.items() if v["med"] == 248)
    check("S6: FEFO يستبعد التشغيلة المنتهية ويبيع من الجديدة فقط",
          all(a[0] == new_bid for a in allocs), f"allocs={allocs}")


craft(L(2027, 7, 2, 10, 0), s6_sale_248)

# --- S8: سداد زائد ثم إرجاع ---
S8 = {}
craft(L(2027, 5, 5, 11, 0), lambda: S8.__setitem__(
    "sale", two_med_sale(L(2027, 5, 5, 11, 0), 2, CUST_OVER, 0,
                         lambda net: (0, 0, net), qty=6)))
craft(L(2027, 5, 20, 11, 0), lambda: drv_payment(
    L(2027, 5, 20, 11, 0), 2, CUST_OVER,
    max(0, M.customer_balance_c(CUST_OVER))))
craft(L(2027, 5, 21, 11, 0), lambda: drv_payment(
    L(2027, 5, 21, 11, 0), 2, CUST_OVER, 7500))


def s8_return():
    rid, drv, _mdl = ret_fraction(S8["sale"], 0.5, L(2027, 6, 1, 11, 0))
    check("S8: مرتجع بعد سداد زائد — تخفيض الدين صفر والكل نقد",
          r2c(drv["def"]) == 0 and r2c(drv["cash"]) == r2c(drv["total"]),
          f"drv={drv}")
    check("S8: الرصيد الدائن باقٍ -75.00 بعد المرتجع",
          M.customer_balance_c(CUST_OVER) == -7500,
          f"{M.customer_balance_c(CUST_OVER)}")


craft(L(2027, 6, 1, 11, 0), s8_return)


# ------------------------------------------------------------------
# الحلقة الرئيسية: 2027-01-01 -> 2029-12-31
# ------------------------------------------------------------------
START = date(2027, 1, 1)
END = date(2029, 12, 31)


def at(day, h, mi=0, s=0):
    return L(day.year, day.month, day.day, h, mi, s)


def main():
    t_start = time.perf_counter()
    # رصيد افتتاحي + مخزون أولي
    drv_manual(L(2027, 1, 1, 7, 0), 1, "in", 500000, "رصيد افتتاحي")
    init_items = []
    for med in range(1, N_MED + 1):
        base = BASE_COST[med]
        price_c = (base * 13000 + 5000) // 10000
        rr = random.random()
        if rr < 0.10:
            expiry = START + timedelta(days=random.randint(30, 90))
        elif rr < 0.30:
            expiry = START + timedelta(days=random.randint(120, 300))
        else:
            expiry = START + timedelta(days=random.randint(400, 900))
        init_items.append((med, random.randint(60, 120), base, price_c,
                           expiry))
    drv_purchase(L(2027, 1, 1, 7, 30), 1, 1, init_items)

    day = START
    while day <= END:
        register_day_shifts(day)
        ops = []  # (ts, seq, fn)
        seq = 0

        def push(ts, fn):
            nonlocal seq
            ops.append((ts, seq, fn))
            seq += 1

        for ts, fn in CRAFTED.get(day, []):
            push(ts, fn)
        # انجراف التقريب: وحدة واحدة كل ~18 يومًا لكل فاتورة انجراف
        for d in DRIFT:
            if day >= d["next"]:
                ms = M.sales[d["sale_id"]]
                it = ms["items"][d["si_id"]]
                if it["returned"] < it["qty"]:
                    d["next"] = day + timedelta(days=18)
                    push(at(day, 14, 30),
                         (lambda dd, ss: lambda: drv_return(
                             at(day, 14, 30), 2, ss,
                             [(dd["si_id"], 1)]))(d, d["sale_id"]))
        # مشتريات كل يومين
        if (day - START).days % 2 == 0 and day != START:
            push(at(day, 9, 0), (lambda dd: lambda: gen_purchase(
                at(dd, 9, 0), dd))(day))
        # مبيعات اليوم
        for _ in range(random.randint(34, 50)):
            hh = random.choice(
                [random.randint(0, 1), random.randint(8, 23)])
            ts = at(day, hh, random.randint(0, 59), random.randint(0, 59))
            if day == START and hh < 2:
                continue
            push(ts, (lambda t, dd: lambda: gen_sale(t, dd))(ts, day))
        # مرتجعات ودفعات عشوائية
        for _ in range(random.randint(1, 4)):
            ts = at(day, random.randint(9, 21), random.randint(0, 59))
            push(ts, (lambda t: lambda: gen_return(t))(ts))
        for _ in range(random.randint(0, 3)):
            ts = at(day, random.randint(9, 21), random.randint(0, 59))
            push(ts, (lambda t: lambda: gen_payment(t))(ts))
        # مصروفات يومية
        for _ in range(2):
            ts = at(day, random.randint(9, 20), random.randint(0, 59))
            amt = random.randint(2000, 80000)
            usr = 1 if random.random() < 0.6 else 2
            push(ts, (lambda t, a, u: lambda: EXPENSE_IDS.append(
                drv_expense_add(t, u, "مصروف تشغيل", a)))(ts, amt, usr))
        # تعديل/حذف مصروف قديم أحيانًا (عابر للفترات غالبًا)
        if EXPENSE_IDS and random.random() < 0.03:
            eid = random.choice(EXPENSE_IDS)
            ts = at(day, 15, 0)

            def make_upd(eid=eid, ts=ts):
                def fn():
                    if eid in EXPENSE_IDS:
                        drv_expense_update(ts, 1, eid,
                                           random.randint(1000, 90000))
                return fn
            push(ts, make_upd())
        if EXPENSE_IDS and random.random() < 0.02:
            eid = random.choice(EXPENSE_IDS)
            ts = at(day, 15, 30)

            def make_del(eid=eid, ts=ts):
                def fn():
                    if eid in EXPENSE_IDS:
                        drv_expense_delete(ts, 1, eid)
                        EXPENSE_IDS.remove(eid)
                return fn
            push(ts, make_del())
        # جرد أسبوعي + شطب منتهيات (عدا أدوية S6 المحفوظة لسيناريوها)
        if day.weekday() == 6:
            def weekly_counts(dd=day):
                expired = [b for b, v in M.batches.items()
                           if v["qty"] > 0 and v["expiry"] < dd
                           and v["med"] <= N_MED]
                for bid in expired:
                    drv_adjust(at(dd, 18, 0), 1, bid, 0, "شطب منتهي")
                live = [b for b, v in M.batches.items()
                        if v["qty"] > 0 and v["expiry"] >= dd
                        and v["med"] <= N_MED]
                for bid in random.sample(live, min(3, len(live))):
                    q = M.batches[bid]["qty"]
                    counted = max(0, q + random.choice([-2, -1, 0, 0, 1]))
                    if counted != q:
                        drv_adjust(at(dd, 18, 30), 1, bid, counted,
                                   "جرد دوري")
            push(at(day, 18, 0), weekly_counts)
        # مرتجع شراء عرضي
        if (day - START).days % 20 == 10:
            def purch_ret(dd=day):
                rows = cur.execute(
                    """SELECT pi.id, pi.purchase_id, pi.quantity,
                              COALESCE((SELECT SUM(pri.quantity)
                                        FROM purchase_return_items pri
                                        WHERE pri.purchase_item_id = pi.id), 0),
                              b.quantity
                       FROM purchase_items pi
                       JOIN batches b ON b.id = pi.batch_id
                       WHERE b.quantity > 0 ORDER BY pi.id DESC LIMIT 60"""
                ).fetchall()
                for pi_id, pur_id, qty, ret, bqty in rows:
                    rem = qty - ret
                    if rem > 0 and bqty > 0:
                        drv_purchase_return(at(dd, 13, 0), 2, pur_id,
                                            [(pi_id, min(3, rem, bqty))])
                        break
            push(at(day, 13, 0), purch_ret)
        # حركة خزينة يدوية عرضية
        if random.random() < 0.01:
            ts = at(day, 12, 0)
            push(ts, (lambda t: lambda: drv_manual(
                t, 1, random.choice(["in", "out"]),
                random.randint(1000, 20000), "تسوية درج"))(ts))

        ops.sort(key=lambda o: (o[0], o[1]))
        for _ts, _seq, fn in ops:
            fn()
        if day.day == 1:
            con.commit()
        if day == date(day.year, 12, 31):
            checkpoint(day.year)
        day += timedelta(days=1)

    # ---------- فحوص ختامية عابرة للسنوات ----------
    print("\n=== فحوص ختامية ===")
    # S2: كل فاتورة أُرجعت كاملة تساوي مرتجعاتها صافيها تمامًا
    for key, sid in S2.items():
        ms = M.sales[sid]
        fully = all(it["returned"] == it["qty"] for it in ms["items"].values())
        if not fully:
            continue
        row = cur.execute(
            "SELECT COALESCE(SUM(total_refund), 0),"
            " COALESCE(SUM(cash_refund), 0), COALESCE(SUM(card_refund), 0),"
            " COALESCE(SUM(deferred_credit), 0) FROM sale_returns"
            " WHERE sale_id = ?", (sid,)).fetchone()
        m_card = sum(r["card_c"] for r in M.returns.values()
                     if r["sale_id"] == sid)
        m_def = sum(r["def_c"] for r in M.returns.values()
                    if r["sale_id"] == sid)
        m_cash = sum(r["cash_c"] for r in M.returns.values()
                     if r["sale_id"] == sid)
        check(f"S2-{key}: مجموع المرتجعات = الصافي ومقسمة كنموذج",
              r2c(row[0]) == ms["net_c"] and r2c(row[1]) == m_cash
              and r2c(row[2]) == m_card and r2c(row[3]) == m_def,
              f"db={row} model net={ms['net_c']} cash={m_cash} "
              f"card={m_card} def={m_def}")
    # فواتير الانجراف المكتملة الإرجاع
    drift_done = 0
    for d in DRIFT:
        ms = M.sales[d["sale_id"]]
        it = ms["items"][d["si_id"]]
        if it["returned"] == it["qty"]:
            drift_done += 1
            row = cur.execute(
                "SELECT COALESCE(SUM(total_refund), 0) FROM sale_returns"
                " WHERE sale_id = ?", (d["sale_id"],)).fetchone()
            m_tot = sum(r["total_c"] for r in M.returns.values()
                        if r["sale_id"] == d["sale_id"])
            check(f"انجراف فاتورة {d['sale_id']}: مجموع مرتجعاتها",
                  r2c(row[0]) == m_tot,
                  f"db={row[0]:.4f} model={m_tot / 100:.2f} net={ms['net_c']}")
    print(f"  فواتير انجراف اكتمل إرجاعها: {drift_done} من {len(DRIFT)}")
    # وردية عبور السنة (S7) — تُقارن هنا بعد اكتمال نافذتها
    compare_shift("S7 وردية مسائية عابرة للسنة", 3,
                  L(2027, 12, 31, 16), L(2028, 1, 1, 2))
    compare_shift("S7 وردية مسائية عابرة للشهر", 3,
                  L(2028, 2, 29, 16), L(2028, 3, 1, 2))
    # نظافة القروش المخزونة عبر السنوات الثلاث كلها
    scans29 = PERF[2029]["scans"]
    check("نهائي: لا مبالغ خزينة بكسور أدق من القرش",
          scans29["dusty_cb"] == 0, f"{scans29['dusty_cb']} حركة")
    check("نهائي: لا إجماليات مرتجعات بكسور أدق من القرش",
          scans29["dusty_ret"] == 0, f"{scans29['dusty_ret']} مرتجع")
    check("نهائي: لا انحراف سائق/نموذج في أي مرتجع من 3 سنوات",
          len(FLOAT_DRIFT) == 0, f"{len(FLOAT_DRIFT)} انحراف")
    # انحرافات float المرصودة أثناء التشغيل
    print(f"\n  انحرافات سائق/نموذج مرصودة: {len(FLOAT_DRIFT)}")
    for desc, dv, mv in FLOAT_DRIFT[:12]:
        print(f"    - {desc}: سائق={dv} نموذج={mv}")
    gen_min = (time.perf_counter() - t_start) / 60
    print(f"\n  زمن المحاكاة: {gen_min:.1f} دقيقة | فحوص: {CHECKS['total']} "
          f"| فاشلة: {CHECKS['failed']}")
    print("\nالنتيجة العامة:",
          "كل الفحوص ناجحة" if CHECKS["failed"] == 0 else "توجد فحوص فاشلة")
    return CHECKS["failed"] == 0


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
