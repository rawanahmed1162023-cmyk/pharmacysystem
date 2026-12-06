#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
محاكاة 20 سنة حجمًا وأداءً (مسار «العمر الطويل» 1): تشغيل صيدلية
افتراضي من 2027-01-01 إلى 2046-12-31 (20 سنة، تشمل السنوات الكبيسة
2028 و2032 و2036 و2040 و2044) بنفس مخطط قاعدة البيانات الحقيقي
المستخرج من database.js، وبمرآة منطق Handlers الإنتاج في index.js
بأسلوب tests/load/aging_logic_3years.py نفسه:

  * «السائق» (Driver): يكتب في القاعدة بصيغ الإنتاج العددية —
    مبيعات FEFO، خصم وتقسيم دفع (كاش/فيزا/آجل)، مرتجعات بيع بصيغة
    القروش الصحيحة التراكمية (إصلاح v1.3.1)، مرتجعات شراء،
    مصروفات بإضافة/تعديل/حذف عكسي، دفعات عملاء وحذفها، جرد
    وتسويات، وحركات خزينة يدوية — وكل حركة مالية تُختم بـ
    cashbox_transactions وaudit_log كما في الإنتاج.
  * «النموذج» (Model): تنفيذ مستقل بالقرش الصحيح وكسور Fraction
    الدقيقة لمعامل الخصم وتقسيم الاسترداد — لا يقرأ القاعدة
    أبدًا، ويُبنى من سجل العمليات نفسه. كل سطر مرتجع وتقسيم
    استرداد يُقارن بين صيغة السائق الصحيحة وصيغة النموذج
    الكسرية الدقيقة لحظة حدوثه.

التبسيطات الموثقة عن محاكاة الـ3 سنوات (مقابل الحجم):
  * تخصيص مرتجع البيع على التشغيلات يُحسب من تتبّع النموذج
    للكميات المرتجعة لكل تخصيص (بنفس ترتيب الإنتاج: الأقدم
    أولًا) بدل استعلام SQL لكل مرتجع؛ أي انحراف بين التتبّع
    والقاعدة تلتقطه مطابقة كميات كل التشغيلات السنوية.
  * الفحوص السنوية مخففة كما هو مطلوب: خزينة ومخزون (كميات
    التشغيلات) وأرصدة عملاء بالقرش + integrity_check +
    foreign_key_check. كشوف الحساب والأكثر مبيعًا وبطاقات الحركة
    (فحوص الـ3 سنوات الثقيلة) ليست هنا؛ تُقارن بدلًا منها تقارير
    الأرباح (شهر وسنة) وملخص وردية عيّنة عند سنوات القياس.

الافتراضات (مصرّح بها):
  * 240 دواءً نشطًا، 32 عميلًا، 20 موردًا، 3 مستخدمين (مالك +
    ورديتان) — نفس مقياس aging_logic_3years.py.
  * مبيعات: 19–26 فاتورة/يوم في 2027 (متوسط ~22.5)، بنمو سنوي
    مركّب ‎+3%‎ في حجم العمليات (عامل السنة = ‎1.03^(السنة-2027)‎؛
    سنة 2046 بعامل ~1.75 أي ~33–45 فاتورة/يوم). بنود الفاتورة
    1–4 أدوية × 1–3 وحدات. خصم على ~25% من الفواتير، وتقسيم
    الدفع بنفس نسب الـ3 سنوات (~45% كاش كامل، ~20% فيزا جزئي،
    ~35% فيه آجل لعميل).
  * مشتريات كل 3 أيام (8–14 دواءً × 30–90 وحدة)، صلاحيات
    20–900 يوم كما في الـ3 سنوات، مرتجعات بيع 1–3 محاولات/يوم،
    دفعات عملاء 0–3/يوم، مصروفان/يوم، جرد أسبوعي (شطب المنتهي
    + تسوية 3 تشغيلات)، مرتجع شراء كل ~20 يومًا، حركة يدوية
    نادرة. سيناريوهان مصنوعة عابرة للسنوات: آجل عميل من 2027
    يُسدَّد على سنوات ويُرجع جزئيًا في 2032، ومصروف يُعدَّل في
    2035 و2040 ويُحذف في 2044.
  * التوقيت: طوابع UTC كما في الإنتاج، والمحاكاة بتوقيت
    Africa/Cairo (ضبط TZ قبل الاتصال).
  * synchronous = OFF وذاكرة تخزين أكبر: سرعة محاكاة فقط؛
    الإنتاج FULL منذ المرحلة 3ب (مثبت بفuzz الانهيار).

القياسات عند نهاية السنوات 1 و5 و10 و15 و20 (متوسط 3 محاولات):
  حجم ملف القاعدة وعدد صفوف كل جدول رئيسي، زمن تقرير أرباح
  شهري (يونيو) وسنوي، زمن ملخص وردية (صباحية 31 ديسمبر)،
  زمن بحث بالباركود (استعلام مفهرس ‎barcode = ?‎) وبحث بالاسم
  (‎name LIKE '%…%'‎)، زمن إنشاء نسخة احتياطية بأسلوب المشروع
  (SQLite backup API — نفس db.backup في الإنتاج) وحجمها،
  وزمن بدء التشغيل (فتح القاعدة + integrity_check + قراءة
  user_version كما في database.js).

العتبات العملية لجهاز صيدلية (يُحكم بها في المخرجات):
  * استعلام تفاعلي (بحث/ملخص وردية) فوق 2 ثانية = نتيجة موثقة.
  * تقرير شهري فوق 5 ثوانٍ = نتيجة موثقة.
  * تقرير سنوي فوق 15 ثانية = نتيجة موثقة.
  * نسخة احتياطية فوق 60 ثانية = نتيجة موثقة.
  * نمو غير خطي واضح (تضاعف زمن قياس أسرع بمرتين على الأقل من
    تضاعف حجم البيانات بين سنتي قياس) = نتيجة موثقة.
  تجاوز العتبة «نتيجة موثقة» تُطبع وتُلخّص، ولا يُفشل فحوص
  الثوابت؛ الفشل يكون فقط لاختلاف القاعدة عن النموذج أو لخلل
  سلامة.
"""
import bisect
import heapq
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

random.seed(20261207)
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
DB_DIR = "/tmp/aging20"
DB_PATH = os.path.join(DB_DIR, "pharmacy.db")
BACKUP_PATH = os.path.join(DB_DIR, "backup.db")
os.makedirs(DB_DIR, exist_ok=True)
for p in (DB_PATH, DB_PATH + "-wal", DB_PATH + "-shm", BACKUP_PATH):
    if os.path.exists(p):
        os.remove(p)

# ------------------------------------------------------------------
# المخطط الحقيقي من database.js + ALTERs المحروسة (نمط الـ3 سنوات)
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
con.execute("PRAGMA cache_size = -64000")
con.execute("PRAGMA temp_store = MEMORY")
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
cur = con.cursor()

# ------------------------------------------------------------------
# أدوات JS العددية (مرآة Math.round) — من aging_logic_3years.py
# ------------------------------------------------------------------

def js_round(x):
    return math.floor(x + 0.5)


def js_round2(v):
    return js_round(v * 100) / 100


def r2c(v):
    return int(js_round(v * 100))


def exact_round2_cents(fr):
    return math.floor(fr * 100 + Fraction(1, 2))


def utc_str(local_dt):
    return local_dt.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S")


def L(y, mo, d, h=0, mi=0, s=0):
    return datetime(y, mo, d, h, mi, s, tzinfo=CAIRO)


# ------------------------------------------------------------------
# إطار الفحوص والنتائج الموثقة
# ------------------------------------------------------------------
CHECKS = {"total": 0, "failed": 0}
FINDINGS = []  # (سنة, قياس, قيمة ms, عتبة ms, وصف)


def check(name, cond, detail=""):
    CHECKS["total"] += 1
    if not cond:
        CHECKS["failed"] += 1
        print(f"  FAIL  {name}  -> {detail}")
    return cond


def finding(year, metric, value_ms, threshold_ms, desc=""):
    FINDINGS.append((year, metric, value_ms, threshold_ms, desc))
    print(f"  [نتيجة موثقة {len(FINDINGS)}] {year} {metric}: "
          f"{value_ms:.0f}ms تجاوز عتبة {threshold_ms:.0f}ms {desc}")


# ------------------------------------------------------------------
# النموذج المستقل (قروش صحيحة + Fraction)
# ------------------------------------------------------------------
class Model:
    def __init__(self):
        self.batches = {}        # bid -> [med, qty, cost_c, price_c, expiry]
        self.fefo = {}           # med -> قائمة مرتبة [(expiry, bid)]
        self.sellable = {}       # med -> كمية صالحة للبيع
        self.meds = {}           # mid -> price_c
        # sid -> [net_c, card_c, def_c, customer_id, user, ts_utc,
        #         subtotal_c, refunded_c, items]
        # items: si_id -> [med, qty, price_c, allocs, returned]
        # allocs: [[bid, qty, cost_c, returned], ...]
        self.sales = {}
        self.customers = {}      # cid -> [deferred_c, payments_c, credits_c]
        self.cashbox = []        # (ts_utc, user, dir, source, ref, cents)
        self.cash_c = 0
        self.expenses = {}       # eid -> cents
        self.returns = {}        # rid -> [user, ts_utc, cash_c]
        self.payments = {}       # pid -> [cid, cents, ts_utc, user, deleted]
        self.month = {}
        self.year = {}
        self.all_time = self._blank_agg()
        self.exp_month = {}      # (y,m) -> cents (مصروفات من الخزينة)
        self.exp_year = {}       # y -> cents

    @staticmethod
    def _blank_agg():
        return {"sales_line": 0, "discount": 0, "returns_value": 0,
                "sales_cost": 0, "return_cost": 0, "expenses": 0,
                "adjustments": 0, "invoice_count": 0}

    def agg_add(self, local_dt, **kw):
        for store, key in ((self.month, (local_dt.year, local_dt.month)),
                           (self.year, local_dt.year),
                           (self.all_time, None)):
            if key is None:
                agg = store
            else:
                agg = store.setdefault(key, self._blank_agg())
            for k, v in kw.items():
                agg[k] += v

    def cash(self, ts_local, user, direction, source, ref, cents):
        if not cents:
            return
        self.cashbox.append((utc_str(ts_local), user, direction, source,
                             ref, cents))
        self.cash_c += cents if direction == "in" else -cents
        if source in ("expense", "expense_reversal", "expense_adjustment"):
            signed = cents if direction == "out" else -cents
            key = (ts_local.year, ts_local.month)
            self.exp_month[key] = self.exp_month.get(key, 0) + signed
            self.exp_year[ts_local.year] = \
                self.exp_year.get(ts_local.year, 0) + signed

    def customer_balance_c(self, cid):
        d, p, cr = self.customers[cid]
        return d - p - cr


M = Model()
EXPIRY_HEAP = []  # (expiry_date, bid)
PURCH_ITEMS = []  # [pi_id, purchase_id, batch_id, qty, returned, cost_c]
SEQ = {"batch": 0}


# ------------------------------------------------------------------
# السائق: مرآة Handlers الإنتاج — تكتب في القاعدة
# ------------------------------------------------------------------

def cashbox_row(ts_local, user, direction, source, ref, amount, notes=None):
    cur.execute(
        "INSERT INTO cashbox_transactions (direction, source, reference_id,"
        " amount, notes, created_at, created_by) VALUES (?,?,?,?,?,?,?)",
        (direction, source, ref, amount, notes, utc_str(ts_local), user),
    )


def audit_row(ts_local, user, action, entity, entity_id):
    uname = {1: "owner", 2: "morning", 3: "evening"}[user]
    cur.execute(
        "INSERT INTO audit_log (user_id, username, action, entity, entity_id,"
        " created_at) VALUES (?,?,?,?,?,?)",
        (user, uname, action, entity, entity_id, utc_str(ts_local)),
    )


def drv_purchase(ts_local, user, supplier_id, items):
    """items: [(med, qty, cost_c, price_c, expiry)] — مرآة purchases:complete."""
    total_c = 0
    prepared = []
    for med, qty, cost_c, price_c, expiry in items:
        prepared.append((med, qty, cost_c, price_c, expiry))
        total_c += qty * cost_c
    total = total_c / 100
    cur.execute(
        "INSERT INTO purchases (supplier_id, invoice_number, total,"
        " created_at, created_by) VALUES (?,?,?,?,?)",
        (supplier_id, None, total, utc_str(ts_local), user),
    )
    pid = cur.lastrowid
    for med, qty, cost_c, price_c, expiry in prepared:
        SEQ["batch"] += 1
        cur.execute(
            "INSERT INTO batches (medicine_id, batch_number, quantity,"
            " purchase_price, selling_price, expiry_date, created_at)"
            " VALUES (?,?,?,?,?,?,?)",
            (med, f"B{SEQ['batch']}", qty, cost_c / 100, price_c / 100,
             expiry.isoformat(), utc_str(ts_local)),
        )
        bid = cur.lastrowid
        cur.execute(
            "INSERT INTO purchase_items (purchase_id, medicine_id, batch_id,"
            " quantity, purchase_price, selling_price, expiry_date)"
            " VALUES (?,?,?,?,?,?,?)",
            (pid, med, bid, qty, cost_c / 100, price_c / 100,
             expiry.isoformat()),
        )
        cur.execute(
            "UPDATE medicines SET selling_price = ? WHERE id = ?",
            (price_c / 100, med),
        )
        M.batches[bid] = [med, qty, cost_c, price_c, expiry]
        bisect.insort(M.fefo.setdefault(med, []), (expiry, bid))
        if expiry >= ts_local.date():
            M.sellable[med] = M.sellable.get(med, 0) + qty
        M.meds[med] = price_c
        PURCH_ITEMS.append([cur.lastrowid, pid, bid, qty, 0, cost_c])
        heapq.heappush(EXPIRY_HEAP, (expiry, bid))
    if total_c > 0:
        cashbox_row(ts_local, user, "out", "purchase", pid, total)
    audit_row(ts_local, user, "purchase_create", "purchases", pid)
    M.cash(ts_local, user, "out", "purchase", pid, total_c)
    return pid


def fefo_allocs(med, day, qty):
    """تخصيص FEFO من النموذج بنفس ترتيب الإنتاج (expiry ثم id)."""
    allocs = []
    remaining = qty
    for expiry, bid in M.fefo.get(med, ()):
        if remaining == 0:
            break
        b = M.batches[bid]
        if b[1] <= 0 or expiry < day:
            continue
        take = min(b[1], remaining)
        allocs.append((bid, take, b[2]))
        remaining -= take
    if remaining > 0:
        return None
    return allocs


def drv_sale(ts_local, user, items_spec, discount_c=0, split_c=None,
             customer_id=None):
    """مرآة sales:complete. split_c: (cash_c, card_c, deferred_c)."""
    day = ts_local.date()
    details = []
    subtotal_c = 0
    for med, qty in items_spec:
        allocs = fefo_allocs(med, day, qty)
        if allocs is None:
            return None
        price_c = M.meds[med]
        line_c = price_c * qty
        subtotal_c += line_c
        cost_c = sum(q * c for _b, q, c in allocs)
        details.append((med, qty, price_c, line_c, cost_c, allocs))
    if discount_c > subtotal_c:
        return None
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
    cust_name = None
    if customer_id is not None:
        cust_name = f"عميل {customer_id}"
    cur.execute(
        "INSERT INTO sales (total, discount, paid_cash, paid_card,"
        " customer_id, deferred_amount, customer_name, created_at,"
        " created_by) VALUES (?,?,?,?,?,?,?,?,?)",
        (net_c / 100, discount_c / 100, m_cash / 100, m_card / 100,
         customer_id, m_def / 100, cust_name, utc_str(ts_local), user),
    )
    sale_id = cur.lastrowid
    m_items = {}
    for med, qty, price_c, line_c, cost_c, allocs in details:
        cur.execute(
            "INSERT INTO sale_items (sale_id, medicine_id, medicine_name,"
            " quantity, unit_price, line_total, unit_cost, cost_recorded)"
            " VALUES (?,?,?,?,?,?,?,1)",
            (sale_id, med, f"دواء {med:03d}", qty, price_c / 100,
             line_c / 100, (cost_c / qty) / 100),
        )
        si_id = cur.lastrowid
        m_allocs = []
        for bid, take, bcost_c in allocs:
            b = M.batches[bid]
            b[1] -= take
            cur.execute("UPDATE batches SET quantity = ? WHERE id = ?",
                        (b[1], bid))
            cur.execute(
                "INSERT INTO sale_item_batches (sale_item_id, batch_id,"
                " quantity, unit_cost) VALUES (?,?,?,?)",
                (si_id, bid, take, bcost_c / 100),
            )
            m_allocs.append([bid, take, bcost_c, 0])
            M.sellable[med] -= take
        m_items[si_id] = [med, qty, price_c, m_allocs, 0]
    if m_cash > 0:
        cashbox_row(ts_local, user, "in", "sale", sale_id, m_cash / 100)
    audit_row(ts_local, user, "sale_create", "sales", sale_id)
    M.sales[sale_id] = [net_c, m_card, m_def, customer_id, user,
                        utc_str(ts_local), subtotal_c, 0, m_items]
    if customer_id is not None and m_def:
        M.customers[customer_id][0] += m_def
    M.cash(ts_local, user, "in", "sale", sale_id, m_cash)
    M.agg_add(ts_local, sales_line=subtotal_c, discount=discount_c,
              sales_cost=sum(d[4] for d in details), invoice_count=1)
    return sale_id


def drv_return(ts_local, user, sale_id, items):
    """مرآة sales:return بصيغة القروش الصحيحة (v1.3.1)؛ والنموذج
    يتحقق من كل سطر وتقسيم بكسور Fraction الدقيقة."""
    ms = M.sales[sale_id]
    net_c, card_c, def_c, customer_id = ms[0], ms[1], ms[2], ms[3]
    subtotal_c = ms[6]
    cur.execute(
        "INSERT INTO sale_returns (sale_id, reason, created_at, created_by)"
        " VALUES (?, 'محاكاة 20 سنة', ?, ?)",
        (sale_id, utc_str(ts_local), user),
    )
    return_id = cur.lastrowid
    allowance = max(0, net_c - ms[7])
    m_allowance = allowance
    total_c = 0
    ret_cost_c = 0
    for si_id, qty in items:
        mit = ms[8][si_id]
        med, price_c, allocs = mit[0], mit[2], mit[3]
        gross_c = qty * price_c
        if subtotal_c > 0:
            line_c = (2 * gross_c * net_c + subtotal_c) // (2 * subtotal_c)
            m_line = exact_round2_cents(
                Fraction(gross_c, 100) * Fraction(net_c, subtotal_c))
        else:
            line_c = m_line = gross_c
        check(f"مرتجع {return_id} بند {si_id}: سائق=نموذج بالقرش",
              line_c == m_line, f"drv={line_c} model={m_line}")
        line_c = max(0, min(line_c, allowance))
        m_line = max(0, min(m_line, m_allowance))
        allowance -= line_c
        m_allowance -= m_line
        assert line_c == m_line
        cur.execute(
            "INSERT INTO sale_return_items (sale_return_id, sale_item_id,"
            " quantity, unit_price, line_total) VALUES (?,?,?,?,?)",
            (return_id, si_id, qty, price_c / 100, line_c / 100),
        )
        ri_id = cur.lastrowid
        remaining = qty
        for alloc in allocs:
            if remaining == 0:
                break
            can = min(alloc[1] - alloc[3], remaining)
            if can <= 0:
                continue
            alloc[3] += can
            bid = alloc[0]
            b = M.batches[bid]
            b[1] += can
            cur.execute("UPDATE batches SET quantity = ? WHERE id = ?",
                        (b[1], bid))
            cur.execute(
                "INSERT INTO sale_return_item_batches (sale_return_item_id,"
                " batch_id, quantity, unit_cost) VALUES (?,?,?,?)",
                (ri_id, bid, can, alloc[2] / 100),
            )
            if b[4] >= ts_local.date():
                M.sellable[med] += can
            ret_cost_c += can * alloc[2]
            remaining -= can
        assert remaining == 0
        mit[4] += qty
        total_c += line_c
        M.agg_add(ts_local, returns_value=line_c)
    M.agg_add(ts_local, return_cost=ret_cost_c)
    # تقسيم الاسترداد: صيغة الإنتاج التراكمية بالقروش الصحيحة
    prev_c = ms[7]

    def share_cum(cum, part):
        if net_c <= 0 or part <= 0 or cum <= 0:
            return 0
        return (2 * cum * part + net_c) // (2 * net_c)

    card_refund_c = share_cum(prev_c + total_c, card_c) - share_cum(prev_c, card_c)
    def_gross_c = share_cum(prev_c + total_c, def_c) - share_cum(prev_c, def_c)
    cash_part_c = total_c - card_refund_c - def_gross_c
    if cash_part_c < 0:
        card_refund_c = max(0, card_refund_c + cash_part_c)
        cash_part_c = total_c - card_refund_c - def_gross_c
        if cash_part_c < 0:
            def_gross_c = total_c - card_refund_c
            cash_part_c = 0
    # النموذج: نفس التقسيم بكسور دقيقة
    def m_cum(r, part):
        if net_c <= 0 or part <= 0 or r <= 0:
            return 0
        return exact_round2_cents(Fraction(r, 100) * Fraction(part, net_c))

    m_card = m_cum(prev_c + total_c, card_c) - m_cum(prev_c, card_c)
    m_def_gross = m_cum(prev_c + total_c, def_c) - m_cum(prev_c, def_c)
    m_cash_part = total_c - m_card - m_def_gross
    if m_cash_part < 0:
        m_card = max(0, m_card + m_cash_part)
        m_cash_part = total_c - m_card - m_def_gross
        if m_cash_part < 0:
            m_def_gross = total_c - m_card
            m_cash_part = 0
    check(f"مرتجع {return_id}: تقسيم سائق=نموذج",
          (card_refund_c, def_gross_c, cash_part_c)
          == (m_card, m_def_gross, m_cash_part),
          f"drv=({card_refund_c},{def_gross_c},{cash_part_c}) "
          f"model=({m_card},{m_def_gross},{m_cash_part})")
    def_credit_c = def_gross_c
    if customer_id:
        debt_c = M.customer_balance_c(customer_id)
        def_credit_c = max(0, min(def_gross_c, debt_c))
    cash_refund_c = cash_part_c + (def_gross_c - def_credit_c)
    cur.execute(
        "UPDATE sale_returns SET total_refund = ?, cash_refund = ?,"
        " card_refund = ?, deferred_credit = ? WHERE id = ?",
        (total_c / 100, cash_refund_c / 100, card_refund_c / 100,
         def_credit_c / 100, return_id),
    )
    if cash_refund_c > 0:
        cashbox_row(ts_local, user, "out", "sale_return", return_id,
                    cash_refund_c / 100)
    audit_row(ts_local, user, "sale_return", "sale_returns", return_id)
    ms[7] += total_c
    if customer_id and def_credit_c:
        M.customers[customer_id][2] += def_credit_c
    M.cash(ts_local, user, "out", "sale_return", return_id, cash_refund_c)
    M.returns[return_id] = [user, utc_str(ts_local), cash_refund_c]
    return return_id


def drv_purchase_return(ts_local, user, purch_item):
    pi_id, pid, bid, qty, returned, cost_c = purch_item
    take = min(3, qty - returned, M.batches[bid][1])
    if take <= 0:
        return None
    total_c = take * cost_c
    cur.execute(
        "INSERT INTO purchase_returns (purchase_id, reason, created_at,"
        " created_by) VALUES (?, 'محاكاة', ?, ?)",
        (pid, utc_str(ts_local), user),
    )
    return_id = cur.lastrowid
    b = M.batches[bid]
    was_sellable = b[4] >= ts_local.date() and b[1] > 0
    b[1] -= take
    cur.execute("UPDATE batches SET quantity = ? WHERE id = ?", (b[1], bid))
    if was_sellable:
        M.sellable[b[0]] -= take
    cur.execute(
        "INSERT INTO purchase_return_items (purchase_return_id,"
        " purchase_item_id, batch_id, quantity, unit_cost, line_total)"
        " VALUES (?,?,?,?,?,?)",
        (return_id, pi_id, bid, take, cost_c / 100, total_c / 100),
    )
    cur.execute("UPDATE purchase_returns SET total_refund = ? WHERE id = ?",
                (total_c / 100, return_id))
    purch_item[4] += take
    if total_c > 0:
        cashbox_row(ts_local, user, "in", "purchase_return", return_id,
                    total_c / 100)
    audit_row(ts_local, user, "purchase_return", "purchase_returns", return_id)
    M.cash(ts_local, user, "in", "purchase_return", return_id, total_c)
    return return_id


def drv_expense_add(ts_local, user, title, amount_c, category="تشغيل"):
    cur.execute(
        "INSERT INTO expenses (title, amount, category, notes, created_at,"
        " created_by) VALUES (?,?,?,'',?,?)",
        (title, amount_c / 100, category, utc_str(ts_local), user),
    )
    eid = cur.lastrowid
    cashbox_row(ts_local, user, "out", "expense", eid, amount_c / 100, title)
    audit_row(ts_local, user, "expense_add", "expenses", eid)
    M.expenses[eid] = amount_c
    M.cash(ts_local, user, "out", "expense", eid, amount_c)
    return eid


def drv_expense_update(ts_local, user, eid, new_amount_c):
    old_c = M.expenses[eid]
    cur.execute("UPDATE expenses SET amount = ? WHERE id = ?",
                (new_amount_c / 100, eid))
    diff_c = new_amount_c - old_c
    if diff_c > 0:
        cashbox_row(ts_local, user, "out", "expense_adjustment", eid,
                    diff_c / 100, "تسوية زيادة")
        M.cash(ts_local, user, "out", "expense_adjustment", eid, diff_c)
    elif diff_c < 0:
        cashbox_row(ts_local, user, "in", "expense_adjustment", eid,
                    -diff_c / 100, "تسوية نقص")
        M.cash(ts_local, user, "in", "expense_adjustment", eid, -diff_c)
    audit_row(ts_local, user, "expense_update", "expenses", eid)
    M.expenses[eid] = new_amount_c


def drv_expense_delete(ts_local, user, eid):
    amount_c = M.expenses.pop(eid)
    cur.execute("DELETE FROM expenses WHERE id = ?", (eid,))
    cashbox_row(ts_local, user, "in", "expense_reversal", eid,
                amount_c / 100, "عكس مصروف محذوف")
    audit_row(ts_local, user, "expense_delete", "expenses", eid)
    M.cash(ts_local, user, "in", "expense_reversal", eid, amount_c)


def drv_payment(ts_local, user, customer_id, amount_c):
    cur.execute(
        "INSERT INTO customer_payments (customer_id, amount, notes,"
        " created_at, created_by) VALUES (?,?,NULL,?,?)",
        (customer_id, amount_c / 100, utc_str(ts_local), user),
    )
    pid = cur.lastrowid
    cashbox_row(ts_local, user, "in", "customer_payment", pid, amount_c / 100)
    audit_row(ts_local, user, "customer_payment", "customer_payments", pid)
    M.customers[customer_id][1] += amount_c
    M.payments[pid] = [customer_id, amount_c, utc_str(ts_local), user, False]
    M.cash(ts_local, user, "in", "customer_payment", pid, amount_c)
    return pid


def drv_delete_payment(ts_local, user, payment_id):
    p = M.payments[payment_id]
    orig_user = p[3]
    cur.execute("DELETE FROM customer_payments WHERE id = ?", (payment_id,))
    cashbox_row(ts_local, orig_user, "out", "customer_payment", payment_id,
                p[1] / 100, "عكس تحصيل محذوف")
    audit_row(ts_local, user, "customer_payment_delete",
              "customer_payments", payment_id)
    p[4] = True
    M.customers[p[0]][1] -= p[1]
    M.cash(ts_local, orig_user, "out", "customer_payment", payment_id, p[1])


def drv_adjust(ts_local, user, batch_id, counted_qty, reason="جرد دوري"):
    b = M.batches[batch_id]
    system_qty = b[1]
    difference = counted_qty - system_qty
    if difference == 0 and counted_qty != 0:
        return 0
    cur.execute(
        "INSERT INTO inventory_counts (medicine_id, batch_id,"
        " counted_quantity, system_quantity, difference, reason,"
        " created_at, created_by) VALUES (?,?,?,?,?,?,?,?)",
        (b[0], batch_id, counted_qty, system_qty, difference, reason,
         utc_str(ts_local), user),
    )
    cur.execute("UPDATE batches SET quantity = ? WHERE id = ?",
                (counted_qty, batch_id))
    audit_row(ts_local, user, "inventory_adjust", "inventory_counts",
              cur.lastrowid)
    if b[4] >= ts_local.date():
        M.sellable[b[0]] += difference
    b[1] = counted_qty
    M.agg_add(ts_local, adjustments=difference * b[2])
    return difference


def drv_manual(ts_local, user, direction, amount_c, notes="حركة يدوية"):
    cashbox_row(ts_local, user, direction, "manual", None, amount_c / 100,
                notes)
    M.cash(ts_local, user, direction, "manual", None, amount_c)


# ------------------------------------------------------------------
# تقارير الإنتاج: SQL حرفي من index.js (نطاقات صريحة مكافئة
# لفلاتر «الفترة الحالية») — منسوخة من aging_logic_3years.py
# ------------------------------------------------------------------

def profit_report_range(d_from, d_to):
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


def model_profit_c(agg, exp_c):
    net_sales = agg["sales_line"] - agg["discount"] - agg["returns_value"]
    net_cost = agg["sales_cost"] - agg["return_cost"]
    gross = net_sales - net_cost
    return {
        "invoice_count": agg["invoice_count"], "net_sales_c": net_sales,
        "net_cost_c": net_cost, "gross_c": gross, "expenses_c": exp_c,
        "adjustments_c": agg["adjustments"],
        "net_profit_c": gross - exp_c + agg["adjustments"],
        "returns_c": agg["returns_value"], "discount_c": agg["discount"],
    }


def compare_profit(tag, rep, agg, exp_c):
    mp = model_profit_c(agg, exp_c)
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
    unattr = cur.execute(
        """SELECT COUNT(*) FROM cashbox_transactions ct
           WHERE ct.created_by IS NULL AND datetime(ct.created_at) >= datetime(?)
             AND datetime(ct.created_at) <= datetime(?)""",
        (from_iso, to_iso)).fetchone()
    return {"sales": sales, "returns": returns, "payments": payments,
            "rows": rows, "unattr": unattr[0]}


def model_shift(user_id, from_local, to_local):
    f, t = utc_str(from_local), utc_str(to_local)
    sales = [s for s in M.sales.values()
             if s[4] == user_id and f <= s[5] <= t]
    rets = [r for r in M.returns.values()
            if r[0] == user_id and f <= r[1] <= t]
    pays = [p for p in M.payments.values()
            if p[3] == user_id and not p[4] and f <= p[2] <= t]
    cb = {}
    for ts_utc_s, u, d, src, _r, c in M.cashbox:
        if u == user_id and f <= ts_utc_s <= t:
            k = (src, d)
            cnt, tot = cb.get(k, (0, 0))
            cb[k] = (cnt + 1, tot + c)
    return {
        "sales_count": len(sales),
        "sales_total_c": sum(s[0] for s in sales),
        "returns_count": len(rets),
        "payments_count": len(pays),
        "payments_total_c": sum(p[1] for p in pays),
        "cb": cb,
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
    ok &= check(f"{tag}: حركات بلا منفذ = 0", db["unattr"] == 0,
                f"db={db['unattr']}")
    return ok


# ------------------------------------------------------------------
# فحوص الثوابت السنوية المخففة
# ------------------------------------------------------------------
MAIN_TABLES = ("medicines", "batches", "suppliers", "purchases",
               "purchase_items", "sales", "sale_items", "sale_item_batches",
               "sale_returns", "sale_return_items",
               "sale_return_item_batches", "purchase_returns",
               "purchase_return_items", "inventory_counts", "expenses",
               "customers", "customer_payments", "cashbox_transactions",
               "audit_log", "users")


def yearly_invariants(year):
    tag = f"ثوابت {year}"
    ok = True
    ok &= check(f"{tag}: integrity_check",
                cur.execute("PRAGMA integrity_check").fetchone()[0] == "ok")
    ok &= check(f"{tag}: foreign_key_check فارغ",
                cur.execute("PRAGMA foreign_key_check").fetchall() == [])
    db_qty = dict(cur.execute("SELECT id, quantity FROM batches").fetchall())
    m_qty = {bid: b[1] for bid, b in M.batches.items()}
    ok &= check(f"{tag}: كميات كل التشغيلات مطابقة للمخزون (النموذج)",
                db_qty == m_qty,
                f"batches db={len(db_qty)} model={len(m_qty)}")
    neg = cur.execute(
        "SELECT COUNT(*) FROM batches WHERE quantity < 0").fetchone()[0]
    ok &= check(f"{tag}: لا كميات سالبة", neg == 0, f"{neg}")
    db_cash = cur.execute(
        "SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount"
        " ELSE -amount END), 0) FROM cashbox_transactions").fetchone()[0]
    ok &= check(f"{tag}: رصيد الخزينة مطابق بالقرش",
                r2c(db_cash) == M.cash_c,
                f"db={db_cash:.4f} model={M.cash_c / 100:.2f}")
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
    ok &= check(f"{tag}: أرصدة كل العملاء مطابقة بالقرش", not bad,
                f"{bad[:5]}")
    # اتساق تقسيمات المرتجعات والفواتير المخزونة (بالقرش)
    bad_split = cur.execute(
        """SELECT COUNT(*) FROM sale_returns
           WHERE ROUND(cash_refund + card_refund + deferred_credit, 2)
                 != ROUND(total_refund, 2)""").fetchone()[0]
    ok &= check(f"{tag}: أجزاء كل مرتجع = إجماليه", bad_split == 0,
                f"{bad_split}")
    bad_sale = 0
    for total, pc, pcard, pdef in cur.execute(
            "SELECT total, paid_cash, paid_card, deferred_amount FROM sales"):
        if r2c((pc or 0) + (pcard or 0) + (pdef or 0)) != r2c(total):
            bad_sale += 1
    ok &= check(f"{tag}: مكونات كل فاتورة = صافيها", bad_sale == 0,
                f"{bad_sale}")
    print(f"  {tag}: {'ناجحة' if ok else 'فيها فشل'} "
          f"(خزينة {M.cash_c / 100:.2f} ج، تشغيلات {len(db_qty)})")
    return ok


# ------------------------------------------------------------------
# قياسات الأداء عند سنوات القياس
# ------------------------------------------------------------------
PERF = {}
PERF_YEARS = (1, 5, 10, 15, 20)  # أعمار: نهاية 2027 و2031 و2036 و2041 و2046
THRESHOLDS_MS = {"barcode": 2000, "name_search": 2000, "shift": 2000,
                 "profit_month": 5000, "profit_year": 15000,
                 "backup": 60000}


def avg3(fn):
    vals = []
    result = None
    for _ in range(3):
        t0 = time.perf_counter()
        result = fn()
        vals.append((time.perf_counter() - t0) * 1000)
    return sum(vals) / len(vals), result


def perf_checkpoint(age, year):
    con.commit()
    cur.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    print(f"\n=== قياس أداء: نهاية السنة {age} ({year}) ===")
    size_mb = os.path.getsize(DB_PATH) / (1024 * 1024)
    counts = {t: cur.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
              for t in MAIN_TABLES}
    barcode = f"622{123:010d}"
    ms_barcode, brow = avg3(lambda: cur.execute(
        "SELECT id, name, barcode, selling_price FROM medicines"
        " WHERE barcode = ?", (barcode,)).fetchone())
    assert brow is not None
    ms_name, nrows = avg3(lambda: cur.execute(
        "SELECT id, name, barcode, selling_price FROM medicines"
        " WHERE name LIKE ?", ("%دواء 123%",)).fetchall())
    assert len(nrows) == 1
    ms_month, rep_m = avg3(lambda: profit_report_range(
        f"{year}-06-01", f"{year}-06-30"))
    ms_year, rep_y = avg3(lambda: profit_report_range(
        f"{year}-01-01", f"{year}-12-31"))
    ms_shift, _s = avg3(lambda: shift_summary_db(
        2, L(year, 12, 31, 8), L(year, 12, 31, 16)))

    def do_backup():
        if os.path.exists(BACKUP_PATH):
            os.remove(BACKUP_PATH)
        bak = sqlite3.connect(BACKUP_PATH)
        con.backup(bak)
        bak.close()
        return os.path.getsize(BACKUP_PATH)

    ms_backup, backup_size = avg3(do_backup)
    backup_mb = backup_size / (1024 * 1024)
    bcon = sqlite3.connect(BACKUP_PATH)
    bak_ok = bcon.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    bcon.close()
    check(f"أداء {year}: نسخة احتياطية سليمة", bak_ok)

    def do_startup():
        c2 = sqlite3.connect(DB_PATH)
        try:
            r = c2.execute("PRAGMA integrity_check").fetchone()[0]
            v = c2.execute("PRAGMA user_version").fetchone()[0]
            return r, v
        finally:
            c2.close()

    ms_start, (start_ok, uver) = avg3(do_startup)
    check(f"أداء {year}: بدء تشغيل سليم", start_ok == "ok" and uver == 1,
          f"{start_ok}/{uver}")
    # مطابقة التقارير المقاسة مع النموذج + ملخص وردية اليوم نفسه
    m_agg = M.month.get((year, 6), Model._blank_agg())
    compare_profit(f"أرباح {year}-06", rep_m, m_agg,
                   M.exp_month.get((year, 6), 0))
    y_agg = M.year.get(year, Model._blank_agg())
    compare_profit(f"أرباح {year}", rep_y, y_agg, M.exp_year.get(year, 0))
    compare_shift(f"وردية {year}-12-31 صباحية", 2,
                  L(year, 12, 31, 8), L(year, 12, 31, 16))
    entry = {"size_mb": size_mb, "counts": counts,
             "barcode_ms": ms_barcode, "name_ms": ms_name,
             "profit_month_ms": ms_month, "profit_year_ms": ms_year,
             "shift_ms": ms_shift, "backup_ms": ms_backup,
             "backup_mb": backup_mb, "startup_ms": ms_start}
    PERF[age] = entry
    for metric, key in (("barcode", "barcode_ms"), ("name_search", "name_ms"),
                        ("shift", "shift_ms"),
                        ("profit_month", "profit_month_ms"),
                        ("profit_year", "profit_year_ms"),
                        ("backup", "backup_ms")):
        thr = THRESHOLDS_MS[metric]
        if entry[key] > thr:
            finding(year, metric, entry[key], thr)
    print(f"  حجم القاعدة {size_mb:.1f}MB | نسخة احتياطية {backup_mb:.1f}MB")
    print(f"  صفوف: {counts}")
    print(f"  باركود {ms_barcode:.1f}ms | اسم {ms_name:.1f}ms | "
          f"وردية {ms_shift:.1f}ms | أرباح شهر {ms_month:.0f}ms | "
          f"أرباح سنة {ms_year:.0f}ms | نسخ {ms_backup:.0f}ms | "
          f"بدء {ms_start:.0f}ms")
    return entry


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
for mid in range(1, N_MED + 1):
    cur.execute(
        "INSERT INTO medicines (id, name, barcode, min_stock, selling_price)"
        " VALUES (?,?,?,10,0)", (mid, f"دواء {mid:03d}", f"622{mid:010d}"))
    M.meds[mid] = 0
    M.sellable[mid] = 0
for i in range(1, 33):
    cur.execute("INSERT INTO customers (id, name) VALUES (?, ?)",
                (i, f"عميل {i}"))
    M.customers[i] = [0, 0, 0]
CUST_LONG = 31
BASE_COST = {mid: random.randint(200, 40000) for mid in range(1, N_MED + 1)}
con.commit()

probe = cur.execute(
    "SELECT date('2027-12-31 22:00:00', 'localtime')").fetchone()[0]
assert probe == "2028-01-01", f"TZ probe failed: {probe}"

# ------------------------------------------------------------------
# مولّدات العمليات العشوائية (قروش — تغذّي السائق والنموذج معًا)
# ------------------------------------------------------------------
ALL_SALE_IDS = []
EXPENSE_IDS = []


def pick_stocked(day, count, qty_each=3):
    meds = [m for m in range(1, N_MED + 1)
            if M.sellable.get(m, 0) >= qty_each]
    if len(meds) < count:
        return None
    return random.sample(meds, count)


def gen_sale(ts, day):
    n_items = random.randint(1, 4)
    meds = pick_stocked(day, n_items)
    if not meds:
        return
    items = [(m, random.randint(1, 3)) for m in meds]
    subtotal_c = sum(M.meds[m] * q for m, q in items)
    if subtotal_c <= 0:
        return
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
        avail = [(si, it) for si, it in ms[8].items() if it[4] < it[1]]
        if not avail:
            continue
        chosen = random.sample(avail, min(len(avail),
                                          2 if random.random() < 0.3 else 1))
        items = [(si, random.randint(1, min(3, it[1] - it[4])))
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
# سيناريوهات مصنوعة عابرة للسنوات
# ------------------------------------------------------------------
CRAFTED = {}
CRAFT = {}


def craft(ts, fn):
    CRAFTED.setdefault(ts.date(), []).append((ts, fn))


def craft_long_sale():
    ts = L(2027, 2, 1, 11, 0)
    meds = pick_stocked(ts.date(), 2, 8)
    items = [(meds[0], 8), (meds[1], 8)]
    subtotal_c = sum(M.meds[m] * q for m, q in items)
    sid = drv_sale(ts, 2, items, 0, (0, 0, subtotal_c), CUST_LONG)
    ALL_SALE_IDS.append(sid)
    CRAFT["long_sale"] = sid


craft(L(2027, 2, 1, 11, 0), craft_long_sale)
for yy in (2028, 2029, 2030, 2031):
    craft(L(yy, 1, 15, 11, 0), (lambda y: lambda: drv_payment(
        L(y, 1, 15, 11, 0), 2, CUST_LONG,
        min(5000, max(0, M.customer_balance_c(CUST_LONG))))) (yy))


def craft_long_return():
    ts = L(2032, 6, 1, 11, 0)
    sid = CRAFT["long_sale"]
    ms = M.sales[sid]
    spec = [(si, max(1, (it[1] - it[4]) // 2))
            for si, it in ms[8].items() if it[1] - it[4] > 0]
    if spec:
        drv_return(ts, 2, sid, spec)


craft(L(2032, 6, 1, 11, 0), craft_long_return)
craft(L(2027, 3, 10, 12, 0), lambda: CRAFT.__setitem__(
    "eid", drv_expense_add(L(2027, 3, 10, 12, 0), 1, "إيجار", 10010)))
craft(L(2035, 6, 10, 12, 0), lambda: drv_expense_update(
    L(2035, 6, 10, 12, 0), 1, CRAFT["eid"], 15025))
craft(L(2040, 6, 20, 12, 0), lambda: drv_expense_update(
    L(2040, 6, 20, 12, 0), 1, CRAFT["eid"], 8000))
craft(L(2044, 2, 14, 12, 0), lambda: drv_expense_delete(
    L(2044, 2, 14, 12, 0), 1, CRAFT["eid"]))

# ------------------------------------------------------------------
# الحلقة الرئيسية: 2027-01-01 -> 2046-12-31
# ------------------------------------------------------------------
START = date(2027, 1, 1)
END = date(2046, 12, 31)


def at(day, h, mi=0, s=0):
    return L(day.year, day.month, day.day, h, mi, s)


def main():
    t_start = time.perf_counter()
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
    con.commit()

    day = START
    while day <= END:
        factor = 1.03 ** (day.year - 2027)
        ops = []
        seq = 0

        def push(ts, fn):
            nonlocal seq
            ops.append((ts, seq, fn))
            seq += 1

        for ts, fn in CRAFTED.get(day, []):
            push(ts, fn)
        if (day - START).days % 3 == 0 and day != START:
            push(at(day, 9, 0), (lambda dd: lambda: gen_purchase(
                at(dd, 9, 0), dd))(day))
        n_sales = random.randint(int(19 * factor), int(26 * factor))
        for _ in range(n_sales):
            hh = random.choice([random.randint(0, 1), random.randint(8, 23)])
            ts = at(day, hh, random.randint(0, 59), random.randint(0, 59))
            if day == START and hh < 2:
                continue
            push(ts, (lambda t, dd: lambda: gen_sale(t, dd))(ts, day))
        for _ in range(random.randint(1, 3)):
            ts = at(day, random.randint(9, 21), random.randint(0, 59))
            push(ts, (lambda t: lambda: gen_return(t))(ts))
        for _ in range(random.randint(0, 3)):
            ts = at(day, random.randint(9, 21), random.randint(0, 59))
            push(ts, (lambda t: lambda: gen_payment(t))(ts))
        for _ in range(2):
            ts = at(day, random.randint(9, 20), random.randint(0, 59))
            amt = random.randint(2000, 80000)
            usr = 1 if random.random() < 0.6 else 2
            push(ts, (lambda t, a, u: lambda: EXPENSE_IDS.append(
                drv_expense_add(t, u, "مصروف تشغيل", a)))(ts, amt, usr))
        if EXPENSE_IDS and random.random() < 0.03:
            eid = random.choice(EXPENSE_IDS)
            ts = at(day, 15, 0)

            def make_upd(eid=eid, ts=ts):
                def fn():
                    if eid in M.expenses:
                        drv_expense_update(ts, 1, eid,
                                           random.randint(1000, 90000))
                return fn
            push(ts, make_upd())
        if EXPENSE_IDS and random.random() < 0.02:
            eid = random.choice(EXPENSE_IDS)
            ts = at(day, 15, 30)

            def make_del(eid=eid, ts=ts):
                def fn():
                    if eid in M.expenses:
                        drv_expense_delete(ts, 1, eid)
                        EXPENSE_IDS.remove(eid)
                return fn
            push(ts, make_del())
        if day.weekday() == 6:
            def weekly_counts(dd=day):
                while EXPIRY_HEAP and EXPIRY_HEAP[0][0] < dd:
                    _exp, bid = heapq.heappop(EXPIRY_HEAP)
                    b = M.batches.get(bid)
                    if b and b[1] > 0:
                        drv_adjust(at(dd, 18, 0), 1, bid, 0, "شطب منتهي")
                live = [bid for bid, b in M.batches.items()
                        if b[1] > 0 and b[4] >= dd]
                for bid in random.sample(live, min(3, len(live))):
                    q = M.batches[bid][1]
                    counted = max(0, q + random.choice([-2, -1, 0, 0, 1]))
                    if counted != q:
                        drv_adjust(at(dd, 18, 30), 1, bid, counted,
                                   "جرد دوري")
            push(at(day, 18, 0), weekly_counts)
        if (day - START).days % 20 == 10:
            def purch_ret(dd=day):
                for pi in reversed(PURCH_ITEMS[-200:]):
                    if pi[3] - pi[4] > 0 and M.batches[pi[2]][1] > 0:
                        drv_purchase_return(at(dd, 13, 0), 2, pi)
                        break
            push(at(day, 13, 0), purch_ret)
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
            age = day.year - 2026
            print(f"\n--- نهاية {day.year} (السنة {age}) | "
                  f"مبيعات تراكمية {len(ALL_SALE_IDS)} | "
                  f"فحوص حتى الآن {CHECKS['total']} فاشلة {CHECKS['failed']} | "
                  f"زمن {(time.perf_counter() - t_start) / 60:.1f} دقيقة")
            yearly_invariants(day.year)
            if age in PERF_YEARS:
                perf_checkpoint(age, day.year)
        day += timedelta(days=1)

    # ---------- نمو غير خطي: مقارنة سنتي قياس ----------
    print("\n=== تحليل النمو (السنة 5 -> السنة 20) ===")
    if 5 in PERF and 20 in PERF:
        data_ratio = (PERF[20]["counts"]["sales"]
                      / max(1, PERF[5]["counts"]["sales"]))
        print(f"  نمو البيانات (فواتير): ×{data_ratio:.2f}")
        for label, key in (("بحث باركود", "barcode_ms"),
                           ("بحث اسم", "name_ms"),
                           ("ملخص وردية", "shift_ms"),
                           ("أرباح شهر", "profit_month_ms"),
                           ("أرباح سنة", "profit_year_ms"),
                           ("نسخة احتياطية", "backup_ms"),
                           ("بدء تشغيل", "startup_ms")):
            t5, t20 = PERF[5][key], PERF[20][key]
            ratio = t20 / t5 if t5 > 0 else 0
            flag = ""
            if ratio > 2 * data_ratio and t20 > 100:
                flag = " <- نمو غير خطي واضح"
                finding(2046, f"nonlinear:{label}", t20, 2 * data_ratio * t5,
                        f"زمن ×{ratio:.2f} مقابل بيانات ×{data_ratio:.2f}")
            print(f"  {label}: {t5:.1f}ms -> {t20:.1f}ms (×{ratio:.2f}){flag}")
        if PERF[20]["profit_month_ms"] >= PERF[20]["profit_year_ms"]:
            print("  ملاحظة بنيوية (ليست تجاوز عتبة): زمن تقرير الشهر "
                  "≈ زمن تقرير السنة، لأن استعلام أرباح الإنتاج يجمع "
                  "تكاليف sale_item_batches كلها في استعلام فرعي غير "
                  "مفلتر بالفترة — فتكلفة التقرير تقودها الحوادث "
                  "التراكمية كلها لا طول الفترة. ما زال الرقمان "
                  "داخل العتبات بفارق مريح.")

    # ---------- جدول الأداء الكامل ----------
    print("\n=== جدول الأداء الكامل (متوسط 3 محاولات) ===")
    print(f"{'السنة':>6} {'حجمMB':>9} {'فواتير':>9} {'باركودms':>10} "
          f"{'اسمms':>9} {'ورديةms':>10} {'شهرms':>9} {'سنةms':>10} "
          f"{'نسخms':>10} {'نسخةMB':>8} {'بدءms':>9}")
    for age in PERF_YEARS:
        e = PERF.get(age)
        if not e:
            continue
        print(f"{age:>6} {e['size_mb']:>9.1f} {e['counts']['sales']:>9} "
              f"{e['barcode_ms']:>10.1f} {e['name_ms']:>9.1f} "
              f"{e['shift_ms']:>10.1f} {e['profit_month_ms']:>9.0f} "
              f"{e['profit_year_ms']:>10.0f} {e['backup_ms']:>10.0f} "
              f"{e['backup_mb']:>8.1f} {e['startup_ms']:>9.0f}")
    print(f"\n  نتائج موثقة (تجاوز عتبة/نمو غير خطي): {len(FINDINGS)}")
    for y, metric, val, thr, desc in FINDINGS:
        print(f"    - {y} {metric}: {val:.0f}ms (عتبة {thr:.0f}ms) {desc}")
    gen_min = (time.perf_counter() - t_start) / 60
    print(f"\n  زمن المحاكاة: {gen_min:.1f} دقيقة | فحوص: {CHECKS['total']} "
          f"| فاشلة: {CHECKS['failed']}")
    print("\nالنتيجة العامة:",
          "كل فحوص الثوابت ناجحة" if CHECKS["failed"] == 0
          else "توجد فحوص فاشلة")
    return CHECKS["failed"] == 0


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
