#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
محاكاة منطق 5 سنوات «للسيستم كله» (بأمر المالك، 2026-12-06):
الخليفة المباشرة لمحاكاة aging_logic_3years.py — تشغيل صيدلية
افتراضي من 2030-01-01 إلى 2034-12-31 (تشمل 29 فبراير 2032)
بثلاث ورديات، وهوسُها صحة المنطق لا الحجم: كل ما في السيستم
الحالي بلا استثناء — قلبُ ما غطّته محاكاة الثلاث سنوات (بيع
ومرتجعاته بتقسيم وسائل الدفع، مشتريات ومرتجعات شراء، مصروفات
بدورة حياتها، خزينة يدوية، جرد وتسويات، شطب صلاحية، FEFO،
كشوف عملاء، أكثر مبيعًا، بطاقات حركة، ملخصات ورديات بحدود
جلساتها) وكل ما أُضيف منذها حتى 2.0.1:

  * البيع بالشريط (2.0.0 وسعر الشريط المشتق 2.0.1) — محور
    المحاكاة: كتالوج أغلبه معرّف الشرائط بعدد شرائط متنوع
    (2،3،4،5،6،10) وأسعار علب تصيب كل حالات السعر المشتق
    (نصف دقيق، قسمة دقيقة على نصف جنيه، تقريب لأعلى من كسر
    عشري 10.00/3، تقريب لأعلى من قروش دقيقة 9.30/3)، وسلال
    مختلطة يوميًا (علب + شرائط + إدخالات تتحلل لعلبة وشريط)،
    فتح تلقائي متسلسل عبر تشغيلات FEFO، ضغط صلاحيات (تشغيلات
    قصيرة العمر تُفتح أولًا والمنتهي لا يُفتح ولا يُباع أبدًا)،
    مرتجعات شرائط (جزئية وكاملة وبعد استنفاد الدفعة وإحيائها
    وعابرة للسنوات)، تغيّرات سعر علبة في منتصف التيار بعزل
    لقطات البنود القديمة ومرتجعاتها، جرد شرائط بتسويات،
    ومحاولات تغيير تعريف أثناء وجود رصيد مفتوح (تُرفض) وبعد
    فراغه (تُقبل).
  * دفتر طلبات العملاء (1.6.0): تيار ثابت من الطلبات (مرتبطة
    بالكتالوج وحرة النص)، ومشتريات تُطلق تنبيهات وصول تُطابَق
    تمامًا لكل عملية شراء، ودورات إتمام/إلغاء/حذف، وصدق مؤشر
    التوفر ضد مخزون النموذج عند كل نهاية شهر.
  * خصم النسبة (1.5.0): خصومات نسبة ومبلغ متداخلة مع سلال
    علب/شرائط ودفع مقسّم، ومرتجعات تُغلق على الصافي بالقرش.

  * مجسّات حدودية مصنوعة: أول/آخر ثانية من اليوم والشهر
    والسنة، يوم الكبيسة، عمليات في ثانية بداية/نهاية الوردية
    بالضبط، تراكم خصومات ومرتجعات في آخر دقائق الشهر، ومصفوفة
    مرتجعات عابرة للسنوات (شراء في السنة N وإرجاع في
    N+1..N+4) وأقواس آجل طويلة وحذف دفعة بعد سنوات بعكسها.

المنهج (بأسلوب aging_logic_3years.py وaging_20years.py):
  * المخطط الحقيقي مستخرج من database.js كما هو + ALTERs
    المحروسة الحالية كاملة، وفحوص مراسٍ ساكنة تربط صيغ المرآة
    الحرجة (السعر المشتق، التحليل، التكلفة التراكمية، تحويل
    النسبة) بنصوص index.js/index.html حرفيًا فتصرخ عند أي
    انحراف مستقبلي بين المرآة والإنتاج.
  * «السائق» (Driver): مرآة Handlers الإنتاج — يقرأ التخصيصات
    باستعلامات SQL الإنتاج نفسها (FEFO بالصلاحية ثم الرقم،
    وتاريخ «اليوم» هو تاريخ المحاكاة بدل date('now')) ويكتب
    في القاعدة بصيغ float نفسها، بلا أي كتابة عند الرفض
    (ذرّية المعاملة في الإنتاج).
  * «النموذج» (Model): تنفيذ مستقل تمامًا — يحاكي كل عملية
    أولًا من حالته الخاصة (قروش صحيحة وكسور Fraction الدقيقة
    لقيم المرتجعات والتقسيمات والخصومات)، ويتنبأ بنتيجتها
    (قبول/رفض وبنود وتخصيصات وتكاليف وتنبيهات)، ثم تُقارن
    كتابات القاعدة الفعلية بتنبؤه عمليةً عملية.
  * مطابقة شاملة عند كل نهاية شهر (60 مرة): كميات كل
    التشغيلات، وكل دفعات الرصيد المفتوح (متبقٍّ وتكلفة خارجة
    وسلامة إغلاق)، ومخزون كل دواء بالشرائط، والخزينة وأرصدة
    العملاء بالقرش، وتقرير أرباح الشهر بصيغة إنتاج SQL
    الحالية، وحالة دفتر الطلبات وتوفره. وعند كل نهاية سنة
    (5 مرات) فوق ذلك: أرباح السنة، وكشوف حسابات كل العملاء
    بكل أرصدتها الجارية، والأكثر مبيعًا لكل دواء وبطاقات
    حركة عيّنة بكل حقولها (ومنها تقسيم العلب/الشرائط)،
    وملخصات ورديات عيّنة بنوافذ الإنتاج الشاملة الطرفين،
    ومسح كسور القرش في كل الأعمدة المالية ومسح بيع من
    دفعة/تشغيلة منتهية وسلامة التخصيصات وintegrity.
  * أي غرابة «حسّية» ليست خطأً رقميًا تُوثَّق ملاحظةً في
    التقرير ولا تُصلَح سلوكيًا بصمت.

الافتراضات (مصرّح بها):
  * 240 دواءً (8 «مراسٍ» بأسعار مثبتة تصيب حالات السعر المشتق
    حتميًا + 232 عشوائية ~56% منها معرّفة الشرائط)، 32 عميلًا،
    20 موردًا، 3 مستخدمين (مالك + ورديتان).
  * مبيعات 19–26 فاتورة/يوم في 2030 بنمو مركّب ‎+3%‎ سنويًا
    (سنة 2034 بعامل ~1.13)، بنودها 1–4 أدوية؛ الشرائط حاضرة
    في أغلب السلال. مشتريات كل ~3 أيام (8–14 دواءً × 20–80
    علبة) بصلاحيات 20–900 يوم (15% قصيرة لضغط الانتهاء)،
    مرتجعات بيع 1–3 محاولات/يوم بذيل طويل عابر للسنوات،
    مرتجع شراء كل ~20 يومًا، طلبات عملاء 0–4/يوم، دفعات
    عملاء 0–3/يوم وحذف دفعة نادر، مصروفان/يوم، حركة خزينة
    يدوية نادرة، جرد أسبوعي (شطب منتهٍ + تسويات تشغيلات
    ودفعات مفتوحة). دواء محجوز (201) لسيناريو الصلاحية
    المصنوع مستبعَد من كل التيارات العشوائية.
  * التوقيت: الطوابع مخزنة UTC كما في الإنتاج (CURRENT_TIMESTAMP)،
    والمحاكاة بتوقيت Africa/Cairo (ضبط TZ قبل الاتصال).
  * synchronous = OFF وذاكرة تخزين أكبر: سرعة محاكاة فقط؛
    الإنتاج FULL منذ المرحلة 3ب (مثبت بفuzz الانهيار).

العتبات العملية (بأسلوب 1.4.0، عند سنتي القياس 3 و5): بحث
ووردية فوق ثانيتين، تقرير شهر فوق 5 ثوانٍ، تقرير سنة فوق
15 ثانية، نسخة احتياطية فوق 60 ثانية — تجاوزها «نتيجة موثقة»
تُطبع وتُلخّص ولا تُفشل فحوص الثوابت.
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
DB_DIR = os.environ.get("AGING_LOGIC5_DIR", "/tmp/aging_logic5")
DB_PATH = os.path.join(DB_DIR, "pharmacy.db")
BACKUP_PATH = os.path.join(DB_DIR, "backup.db")
os.makedirs(DB_DIR, exist_ok=True)
for p in (DB_PATH, DB_PATH + "-wal", DB_PATH + "-shm", BACKUP_PATH):
    if os.path.exists(p):
        os.remove(p)

# ------------------------------------------------------------------
# إطار الفحوص والنتائج الموثقة
# ------------------------------------------------------------------
CHECKS = {"total": 0, "failed": 0}
FINDINGS = []  # (سنة, قياس, قيمة ms, عتبة ms, وصف)


def check(name, cond, detail=""):
    CHECKS["total"] += 1
    if not cond:
        CHECKS["failed"] += 1
        print(f"  FAIL  {name}  -> {str(detail)[:300]}")
    return cond


def finding(year, metric, value_ms, threshold_ms, desc=""):
    FINDINGS.append((year, metric, value_ms, threshold_ms, desc))
    print(f"  [نتيجة موثقة] {year} {metric}: "
          f"{value_ms:.0f}ms تجاوز عتبة {threshold_ms:.0f}ms {desc}")


# ------------------------------------------------------------------
# المخطط الحقيقي من database.js + ALTERs المحروسة الحالية كاملة
# ------------------------------------------------------------------
SRC_DB = open(os.path.join(REPO, "database.js"), encoding="utf-8").read()
SRC_JS = open(os.path.join(REPO, "index.js"), encoding="utf-8").read()
SRC_HTML = open(os.path.join(REPO, "index.html"), encoding="utf-8").read()

stmts = []
for block in re.findall(r"db\.exec\(`(.*?)`\);", SRC_DB, re.S):
    stmts += re.findall(
        r"CREATE TABLE IF NOT EXISTS \w+ \(.*?^\s*\)", block, re.S | re.M
    )
    stmts += re.findall(r"CREATE INDEX IF NOT EXISTS [^;]+;", block, re.S)
schema = ";\n".join(stmts) + ";"

con = sqlite3.connect(DB_PATH)
con.row_factory = sqlite3.Row
con.execute("PRAGMA journal_mode = WAL")
con.execute("PRAGMA synchronous = OFF")  # سرعة محاكاة فقط؛ الإنتاج FULL
con.execute("PRAGMA foreign_keys = ON")
con.execute("PRAGMA cache_size = -64000")
con.execute("PRAGMA temp_store = MEMORY")
con.executescript(schema)
for alter in (
    "ALTER TABLE medicines ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE medicines ADD COLUMN strips_per_box INTEGER",
    "ALTER TABLE medicines ADD COLUMN strip_price REAL",
    "ALTER TABLE sale_items ADD COLUMN unit_cost REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sale_items ADD COLUMN cost_recorded INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE sale_items ADD COLUMN unit INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN discount REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN paid_cash REAL",
    "ALTER TABLE sales ADD COLUMN paid_card REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN customer_id INTEGER",
    "ALTER TABLE sales ADD COLUMN deferred_amount REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN customer_name TEXT",
    "ALTER TABLE sale_returns ADD COLUMN cash_refund REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sale_returns ADD COLUMN card_refund REAL NOT NULL DEFAULT 0",
    "ALTER TABLE sale_returns ADD COLUMN deferred_credit REAL NOT NULL DEFAULT 0",
    "ALTER TABLE inventory_counts ADD COLUMN opened_id INTEGER",
    "ALTER TABLE inventory_counts ADD COLUMN unit INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE sales ADD COLUMN created_by INTEGER",
    "ALTER TABLE purchases ADD COLUMN created_by INTEGER",
    "ALTER TABLE expenses ADD COLUMN created_by INTEGER",
    "ALTER TABLE sale_returns ADD COLUMN created_by INTEGER",
    "ALTER TABLE purchase_returns ADD COLUMN created_by INTEGER",
    "ALTER TABLE inventory_counts ADD COLUMN created_by INTEGER",
    "ALTER TABLE cashbox_transactions ADD COLUMN created_by INTEGER",
):
    # v2.6.0: production guards every ALTER with a PRAGMA table_info
    # check; newer CREATE TABLEs may already carry the column (e.g.
    # cashbox_transactions.created_by). Mirror the guard here.
    _m = re.match(r"ALTER TABLE (\w+) ADD COLUMN (\w+)", alter)
    _cols = {r[1] for r in con.execute(f"PRAGMA table_info({_m.group(1)})")}
    if _m.group(2) not in _cols:
        con.execute(alter)
con.execute("PRAGMA user_version = 1")
cur = con.cursor()

EXPECTED_TABLES = {
    "medicines", "batches", "suppliers", "purchases", "purchase_items",
    "sales", "sale_items", "sale_item_batches", "expenses",
    "sale_returns", "sale_return_items", "sale_return_item_batches",
    "purchase_returns", "purchase_return_items", "inventory_counts",
    "cashbox_transactions", "users", "audit_log", "settings",
    "customers", "customer_payments", "customer_requests",
    "opened_stock", "sale_item_opened", "sale_return_item_opened",
}
db_tables = {r[0] for r in cur.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'")}
check("المخطط المستخرج يضم كل الجداول المتوقعة",
      EXPECTED_TABLES <= db_tables,
      f"missing={EXPECTED_TABLES - db_tables}")

# ------------------------------------------------------------------
# فحوص مراسٍ ساكنة: صيغ المرآة الحرجة مربوطة بنصوص الإنتاج حرفيًا
# ------------------------------------------------------------------
def anchor(name, needle, source):
    check(f"مرساة مصدر: {name}", needle in source,
          f"not found: {needle[:80]}")


anchor("صيغة السعر المشتق (خطوة نصف الجنيه)",
       "const step = stripsPerBox * 50;", SRC_JS)
anchor("صيغة السعر المشتق (تقريب لأعلى بعدّ صحيح)",
       "Math.floor((sellingCents + step - 1) / step) * 50", SRC_JS)
# v2.4.0 generalized the decomposition: demand is aggregated
# in the medicine's smallest unit (demandUnits) and split by
# unitsPerBox — for strip-only medicines this reduces exactly
# to the old stripQuantity formulas these anchors pinned.
anchor("تحليل الطلب لعلب كاملة في الخادم",
       "Math.floor(demandUnits / unitsPerBox)", SRC_JS)
anchor("باقي الطلب بعد العلب بمعامل القسمة",
       "demandUnits % unitsPerBox", SRC_JS)
anchor("التكلفة التراكمية الدقيقة لدفعة الفرط",
       "(2 * outCount * lot.box_cost_cents + lot.strips_total) /",
       SRC_JS)
anchor("حارس تغيير التعريف مع رصيد مفتوح",
       "function assertStripDefinitionChangeable", SRC_JS)
anchor("تحويل خصم النسبة في الواجهة (عدّ صحيح)",
       "Math.floor((2 * subtotal * pct + 10000) / (2 * 10000))",
       SRC_HTML)
anchor("جدول الرصيد المفتوح في المخطط",
       "CREATE TABLE IF NOT EXISTS opened_stock", SRC_DB)
anchor("جدول تخصيصات الفرط في المخطط",
       "CREATE TABLE IF NOT EXISTS sale_item_opened", SRC_DB)
anchor("تنبيه وصول الطلبات في المشتريات",
       "requestAlerts: pendingRequestAlerts(", SRC_JS)
anchor("توفر الطلبات بالشرائط للمعرّفة",
       "row.available_quantity * info.strips_per_box +", SRC_JS)
anchor("مرتجع شراء: تقريب سطر المرتجع لخانتين",
       "item.quantity * purchaseItem.purchase_price * 100", SRC_JS)
anchor("حذف دفعة: عكس التحصيل بختم الجامع الأصلي",
       "'عكس تحصيل محذوف من العميل '", SRC_JS)
anchor("ملخص وردية: حدود datetime شاملة الطرفين",
       "datetime(s.created_at) >= datetime(?)", SRC_JS)
anchor("كشف حساب: رتبة الدمج بيع ثم مرتجع ثم دفعة",
       "const typeRank = { sale: 0, return: 1, payment: 2 };", SRC_JS)
# v2.4.0: box lines convert by tablets_per_box when defined
# (falling back to strips_per_box) — the current-definition
# conversion this anchor pins.
anchor("أكثر مبيعًا: كمية العلبة بأصغر وحدة تعريفها الحالي",
       "med.tablets_per_box, med.strips_per_box, 1)",
       SRC_JS)

# ------------------------------------------------------------------
# أدوات JS العددية (مرآة Math.round) + صيغ القروش الدقيقة
# ------------------------------------------------------------------

def js_round(x):
    return math.floor(x + 0.5)


def js_round2(v):
    return js_round(v * 100) / 100


def r2c(v):
    """قيمة float مقربة لخانتين -> قروش صحيحة (للمقارنة بالنموذج)."""
    return int(js_round(v * 100))


def exact_round_frac(fr):
    """تقريب Fraction (بوحدة القروش) لأقرب عدد صحيح، نصف لأعلى."""
    return math.floor(fr + Fraction(1, 2))


def derived_strip_price_c(selling_c, spb):
    """قاعدة المالك (2.0.1): حصة الشريط الدقيقة مقرّبة لأعلى
    دائمًا إلى أقرب نصف جنيه — بعدّ صحيح خالص."""
    if not spb or spb < 2 or selling_c <= 0:
        return 0
    step = spb * 50
    return ((selling_c + step - 1) // step) * 50


def strip_cum_c(box_cost_c, strips_total, out_count):
    """التكلفة التراكمية الدقيقة لأول out_count شريطًا من دفعة:
    round_half_up(out × box_cost / total) بعدّ صحيح (مسار
    الإنتاج تحت حد الأمان؛ كل علب محاكاتنا تحته بكثير)."""
    return (2 * out_count * box_cost_c + strips_total) // (2 * strips_total)


def percent_discount_c(subtotal_c, pct_hundredths):
    """مرآة percentDiscountCents في الواجهة بعدّ صحيح."""
    subtotal = max(int(subtotal_c), 0)
    pct = min(max(int(pct_hundredths), 0), 10000)
    if subtotal <= 0 or pct <= 0:
        return 0
    if pct >= 10000:
        return subtotal
    return (2 * subtotal * pct + 10000) // (2 * 10000)


# ------------------------------------------------------------------
# أدوات زمنية: المحاكاة بالتوقيت المحلي (القاهرة) وتخزن UTC
# ------------------------------------------------------------------

def utc_str(local_dt):
    return local_dt.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S")


def L(y, mo, d, h=0, mi=0, s=0):
    return datetime(y, mo, d, h, mi, s, tzinfo=CAIRO)


# ------------------------------------------------------------------
# النموذج المستقل (قروش صحيحة + Fraction) — يحاكي كل عملية من
# حالته الخاصة ويتنبأ بنتيجتها قبل أن ينفّذها السائق على القاعدة
# ------------------------------------------------------------------
class Model:
    def __init__(self):
        self.meds = {}         # mid -> {"price_c", "spb", "min_stock"}
        self.batches = {}      # bid -> {"med","qty","cost_c","expiry"}
        self.batches_by_med = {}
        self.lots = {}         # oid -> {"med","src","expiry","total",
                               #         "remaining","box_cost_c","cost_out_c"}
        self.lots_by_med = {}
        self.sales = {}        # sid -> سجل فاتورة كامل (انظر apply_sale)
        self.customers = {}    # cid -> [deferred_c, payments_c, credits_c]
        self.cashbox = []      # (ts_utc, user, dir, source, ref, cents)
        self.cash_c = 0
        self.expenses = {}     # eid -> cents
        self.expense_events = []  # (ts_utc, user, cents) عند الإضافة
        self.payments = {}     # pid -> [cid, cents, ts_utc, user, deleted]
        self.returns = {}      # rid -> [user, ts_utc, cash_c]
        self.returns_full = {}  # rid -> {sale_id,total_c,cash_c,card_c,
                                #         def_c,ts_utc,user}
        self.purchase_items = {}  # pi_id -> {purchase_id,med,batch_id,
                                  #           qty,cost_c,returned}
        self.counts_log = []   # (med, unit, diff) — لتوقعات بطاقة الحركة
        self.requests = {}     # rid -> {"med","status","ts_utc","qty"}
        self.month = {}
        self.year = {}
        self.all_time = self._blank_agg()
        self.exp_month = {}    # (y,m) -> cents (مصروفات من الخزينة)
        self.exp_year = {}     # y -> cents
        self.seq = {"batch": 0, "sale": 0, "item": 0, "lot": 0,
                    "return": 0, "purchase": 0, "request": 0,
                    "payment": 0, "expense": 0, "count": 0}
        self.strip_case_census = {
            "exact_half": 0, "exact_on_half": 0,
            "roundup_piasters": 0, "roundup_fraction": 0}
        self.spb_sold = set()  # أعداد شرائط بيعت شرائطُها فعلًا
        self.alerts_total = 0  # مجموع تنبيهات الوصول المتوقعة

    @staticmethod
    def _blank_agg():
        return {"sales_line": 0, "discount": 0, "returns_value": 0,
                "sales_cost": 0, "return_cost": 0,
                "adjustments": Fraction(0), "invoice_count": 0}

    def agg_add(self, local_dt, **kw):
        for store, key in ((self.month, (local_dt.year, local_dt.month)),
                           (self.year, local_dt.year),
                           (self.all_time, None)):
            agg = store if key is None else store.setdefault(
                key, self._blank_agg())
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

    def expected_report(self, year=None, month=None):
        """توقع تقرير الربح من مجاميع النموذج: صافي الربح Fraction
        (تسويات جرد الفرط قد تحمل كسور قرش)، والباقي قروش صحيحة."""
        if year is None:
            agg = self.all_time
            exp_c = sum(self.exp_year.values())
        elif month is None:
            agg = self.year.get(year, self._blank_agg())
            exp_c = self.exp_year.get(year, 0)
        else:
            agg = self.month.get((year, month), self._blank_agg())
            exp_c = self.exp_month.get((year, month), 0)
        net_rev = agg["sales_line"] - agg["discount"] \
            - agg["returns_value"]
        net_profit = Fraction(net_rev) \
            - (agg["sales_cost"] - agg["return_cost"]) \
            - exp_c + agg["adjustments"]
        return {"net_revenue_c": net_rev, "cost_c": agg["sales_cost"],
                "net_profit_c": net_profit}

    def med_replay_all(self):
        """إعادة بناء مجاميع كل دواء من مبيعات النموذج وحدها
        (للمقارنة بالأكثر مبيعًا وبطاقات الحركة بصيغ الإنتاج):
        الكميات بتعريف الدواء الحالي كما في SQL الإنتاج،
        والإيراد كسر دقيق بمعامل خصم كل فاتورة."""
        out = {}
        for sid, s in self.sales.items():
            for si_id, it in s["items"].items():
                mid = it["med"]
                a = out.setdefault(mid, {
                    "sold_qty": 0, "ret_qty": 0, "rev": Fraction(0),
                    "ret_val_c": 0, "cost_c": 0, "ret_cost_c": 0,
                    "sold_boxes": 0, "sold_strips": 0,
                    "ret_boxes": 0, "ret_strips": 0,
                    "sold_raw": 0, "ret_raw": 0})
                spb_now = self.meds[mid]["spb"] or 1
                conv = 1 if it["unit"] == 1 else spb_now
                a["sold_qty"] += it["qty"] * conv
                a["ret_qty"] += it["returned"] * conv
                a["sold_raw"] += it["qty"]
                a["ret_raw"] += it["returned"]
                if it["unit"] == 1:
                    a["sold_strips"] += it["qty"]
                    a["ret_strips"] += it["returned"]
                else:
                    a["sold_boxes"] += it["qty"]
                    a["ret_boxes"] += it["returned"]
                if s["subtotal_c"] > 0:
                    a["rev"] += Fraction(it["line_c"] * s["net_c"],
                                         s["subtotal_c"])
                a["ret_val_c"] += it.get("ret_val_c", 0)
                for _b, q, c, rq in it["b_allocs"]:
                    a["cost_c"] += q * c
                    a["ret_cost_c"] += rq * c
                for _o, q, c, _spb, rq, rc in it["o_allocs"]:
                    a["cost_c"] += c
                    a["ret_cost_c"] += rc
        return out

    def model_statement(self, cid):
        """أحداث كشف حساب النموذج مرتبة (طابع، رتبة، رقم) مع
        الرصيد الجاري بالقرش — مرآة دمج الإنتاج."""
        ev = []
        for sid, s in self.sales.items():
            if s["customer_id"] == cid:
                ev.append((s["ts_utc"], 0, sid, s["def_c"]))
        for rid, r in self.returns_full.items():
            if self.sales[r["sale_id"]]["customer_id"] == cid:
                ev.append((r["ts_utc"], 1, rid, -r["def_c"]))
        for pid, p in self.payments.items():
            if p[0] == cid and not p[4]:
                ev.append((p[2], 2, pid, -p[1]))
        ev.sort(key=lambda e: (e[0], e[1], e[2]))
        out = []
        bal = 0
        for _ts, _rank, eid, delta in ev:
            bal += delta
            out.append((eid, bal))
        return out

    # ---------- لقطات مخزون ----------
    def sealed_qty(self, mid, day):
        """علب مقفلة صالحة (غير منتهية) — تعريف getBatches."""
        return sum(b["qty"] for b in
                   (self.batches[bid] for bid in
                    self.batches_by_med.get(mid, ()))
                   if b["qty"] > 0 and b["expiry"] >= day)

    def opened_qty(self, mid, day):
        """شرائط مفتوحة صالحة (غير منتهية) — تعريف getOpenedLots."""
        return sum(l["remaining"] for l in
                   (self.lots[oid] for oid in
                    self.lots_by_med.get(mid, ()))
                   if l["remaining"] > 0 and l["expiry"] >= day)

    def opened_qty_all(self, mid):
        """كل الشرائط المفتوحة المتبقية بأي صلاحية — تعريف حارس
        تغيير التعريف في الإنتاج (بلا مرشح صلاحية: الدفعة المنتهية
        غير المشطوبة تمنع التغيير حتى تُباع أو تُسوّى بالجرد)."""
        return sum(l["remaining"] for l in
                   (self.lots[oid] for oid in
                    self.lots_by_med.get(mid, ()))
                   if l["remaining"] > 0)

    def available_units(self, mid, day):
        """المتاح بوحدة البيع: شرائط للمعرّفة وعلب لغيرها."""
        med = self.meds[mid]
        if med["spb"]:
            return self.sealed_qty(mid, day) * med["spb"] + \
                self.opened_qty(mid, day)
        return self.sealed_qty(mid, day)

    def request_availability(self, mid, day):
        """مؤشر توفر الطلبات: None للحر، علب لغير المعرّفة،
        وشرائط (مقفلة×شرائطها + مفتوحة) للمعرّفة — كما في الإنتاج."""
        if mid is None:
            return None
        med = self.meds[mid]
        if med["spb"]:
            return self.sealed_qty(mid, day) * med["spb"] + \
                self.opened_qty(mid, day)
        return self.sealed_qty(mid, day)

    # ---------- محاكاة بيع (تنبؤ كامل بالتخصيصات) ----------
    def sim_sale(self, day, groups):
        """groups: [(mid, box_qty, strip_qty)] بترتيب أول ظهور.
        يعيد تنبؤًا كاملًا أو None عند الرفض (لا يغيّر الحالة)."""
        lines = []
        subtotal_c = 0
        b_delta = {}       # bid -> خصم كمية
        l_state = {}       # oid -> [remaining, cost_out_c]
        new_lots = []      # {"med","src","expiry","total","box_cost_c",
                           #  "remaining","cost_out_c"}
        for mid, box_q, strip_q in groups:
            med = self.meds[mid]
            spb = med["spb"]
            # دفعات صالحة FEFO (صلاحية ثم رقم) بكميات العمل
            blist = []
            for bid in self.batches_by_med.get(mid, ()):
                b = self.batches[bid]
                q = b["qty"] - b_delta.get(bid, 0)
                if q > 0 and b["expiry"] >= day:
                    blist.append([bid, q, b["cost_c"], b["expiry"]])
            blist.sort(key=lambda r: (r[3], r[0]))
            sealed = sum(r[1] for r in blist)
            if strip_q == 0 and (not spb or sealed >= box_q):
                # مسار العلب الخالص
                if sealed < box_q:
                    return None
                allocs = []
                cost_c = 0
                rem = box_q
                for r in blist:
                    if rem == 0:
                        break
                    take = min(r[1], rem)
                    allocs.append([r[0], take, r[2]])
                    cost_c += take * r[2]
                    b_delta[r[0]] = b_delta.get(r[0], 0) + take
                    rem -= take
                line_c = med["price_c"] * box_q
                lines.append({"med": mid, "unit": 0, "qty": box_q,
                              "price_c": med["price_c"], "line_c": line_c,
                              "cost_c": cost_c, "b_allocs": allocs,
                              "o_allocs": []})
                subtotal_c += line_c
                continue
            # مسار الشريط
            if not spb:
                return None
            total_boxes = box_q + strip_q // spb
            rem_strips = strip_q % spb
            strip_price_c = derived_strip_price_c(
                med["price_c"], spb) if rem_strips > 0 else 0
            if rem_strips > 0 and strip_price_c <= 0:
                return None
            # دفعات فرط صالحة FEFO بحالة عمل
            llist = []
            for oid in self.lots_by_med.get(mid, ()):
                l = self.lots[oid]
                st = l_state.get(oid)
                remaining = st[0] if st else l["remaining"]
                cost_out = st[1] if st else l["cost_out_c"]
                if remaining > 0 and l["expiry"] >= day:
                    llist.append({"kind": "old", "oid": oid,
                                  "expiry": l["expiry"],
                                  "total": l["total"],
                                  "box_cost_c": l["box_cost_c"],
                                  "remaining": remaining,
                                  "cost_out_c": cost_out})
            llist.sort(key=lambda r: (r["expiry"], r["oid"]))
            opened_avail = sum(r["remaining"] for r in llist)
            if sealed * spb + opened_avail < \
                    total_boxes * spb + rem_strips:
                return None

            def take_from_lot(lot, take, sink):
                out_before = lot["total"] - lot["remaining"]
                cost = strip_cum_c(lot["box_cost_c"], lot["total"],
                                   out_before + take) - lot["cost_out_c"]
                cost = max(0, cost)
                lot["remaining"] -= take
                lot["cost_out_c"] += cost
                sink.append([lot, take, cost])
                return cost

            def open_one_box():
                for r in blist:
                    if r[1] > 0:
                        r[1] -= 1
                        b_delta[r[0]] = b_delta.get(r[0], 0) + 1
                        nl = {"kind": "new", "idx": len(new_lots),
                              "med": mid, "src": r[0], "expiry": r[3],
                              "total": spb, "box_cost_c": r[2],
                              "remaining": spb, "cost_out_c": 0}
                        new_lots.append(nl)
                        # إدخال بترتيب الصلاحية (ثبات الفرز كما في
                        # الإنتاج: الجديد بعد متساويي الصلاحية)
                        llist.append(nl)
                        llist.sort(key=lambda x: x["expiry"])
                        return nl
                return None

            strip_allocs = []
            strip_cost_c = 0
            need = rem_strips
            while need > 0:
                lot = next((x for x in llist if x["remaining"] > 0),
                           None)
                if lot is None:
                    lot = open_one_box()
                    if lot is None:
                        return None
                take = min(lot["remaining"], need)
                strip_cost_c += take_from_lot(lot, take, strip_allocs)
                need -= take
            box_b_allocs = []
            box_o_allocs = []
            box_cost_c = 0
            boxes_left = total_boxes
            for r in blist:
                if boxes_left == 0:
                    break
                take = min(r[1], boxes_left)
                if take <= 0:
                    continue
                box_b_allocs.append([r[0], take, r[2]])
                box_cost_c += take * r[2]
                b_delta[r[0]] = b_delta.get(r[0], 0) + take
                r[1] -= take
                boxes_left -= take
            while boxes_left > 0:
                need_s = spb
                while need_s > 0:
                    lot = next((x for x in llist
                                if x["remaining"] > 0), None)
                    if lot is None:
                        return None
                    take = min(lot["remaining"], need_s)
                    box_cost_c += take_from_lot(lot, take, box_o_allocs)
                    need_s -= take
                boxes_left -= 1
            # تثبيت حالات الدفعات القديمة المعدّلة
            for lot in llist:
                if lot["kind"] == "old":
                    l_state[lot["oid"]] = [lot["remaining"],
                                           lot["cost_out_c"]]
            if total_boxes > 0:
                line_c = med["price_c"] * total_boxes
                lines.append({"med": mid, "unit": 0, "qty": total_boxes,
                              "price_c": med["price_c"], "line_c": line_c,
                              "cost_c": box_cost_c,
                              "b_allocs": box_b_allocs,
                              "o_allocs": [[a[0], a[1], a[2], spb]
                                           for a in box_o_allocs]})
                subtotal_c += line_c
            if rem_strips > 0:
                line_c = strip_price_c * rem_strips
                lines.append({"med": mid, "unit": 1, "qty": rem_strips,
                              "price_c": strip_price_c, "line_c": line_c,
                              "cost_c": strip_cost_c, "b_allocs": [],
                              "o_allocs": [[a[0], a[1], a[2], spb]
                                           for a in strip_allocs]})
                subtotal_c += line_c
                # إحصاء حالات السعر المشتق من هذه الحصة
                share = Fraction(med["price_c"], spb)
                if strip_price_c == share:
                    if spb == 2:
                        self.strip_case_census["exact_half"] += 1
                    else:
                        self.strip_case_census["exact_on_half"] += 1
                elif share.denominator == 1:
                    self.strip_case_census["roundup_piasters"] += 1
                else:
                    self.strip_case_census["roundup_fraction"] += 1
                self.spb_sold.add(spb)
        return {"lines": lines, "subtotal_c": subtotal_c,
                "b_delta": b_delta, "l_state": l_state,
                "new_lots": new_lots}

    def apply_sale(self, ts, user, pred, sale_id, item_ids, lot_ids,
                   discount_c, split_c, customer_id):
        """تثبيت تنبؤ بيع ناجح في حالة النموذج. split_c:
        (cash_c, card_c, deferred_c) النهائية بعد التثبيت."""
        cash_c, card_c, def_c = split_c
        net_c = pred["subtotal_c"] - discount_c
        for bid, dq in pred["b_delta"].items():
            self.batches[bid]["qty"] -= dq
        for oid, (remaining, cost_out) in pred["l_state"].items():
            self.lots[oid]["remaining"] = remaining
            self.lots[oid]["cost_out_c"] = cost_out
        lot_id_iter = iter(lot_ids)
        new_lot_objs = {}
        for nl in pred["new_lots"]:
            oid = next(lot_id_iter)
            obj = {"med": nl["med"], "src": nl["src"],
                   "expiry": nl["expiry"], "total": nl["total"],
                   "remaining": nl["remaining"],
                   "box_cost_c": nl["box_cost_c"],
                   "cost_out_c": nl["cost_out_c"]}
            self.lots[oid] = obj
            self.lots_by_med.setdefault(nl["med"], []).append(oid)
            new_lot_objs[nl["idx"]] = oid
        items = {}
        for line, si_id in zip(pred["lines"], item_ids):
            o_allocs = []
            for lotref, qty, cost_c, spb in line["o_allocs"]:
                if lotref.get("kind") == "new":
                    oid = new_lot_objs[lotref["idx"]]
                else:
                    oid = lotref["oid"]
                o_allocs.append([oid, qty, cost_c, spb, 0, 0])
            items[si_id] = {
                "med": line["med"], "qty": line["qty"],
                "unit": line["unit"], "price_c": line["price_c"],
                "line_c": line["line_c"],
                "b_allocs": [[b, q, c, 0] for b, q, c
                             in line["b_allocs"]],
                "o_allocs": o_allocs, "returned": 0, "ret_val_c": 0}
        self.sales[sale_id] = {
            "net_c": net_c, "card_c": card_c, "def_c": def_c,
            "customer_id": customer_id, "user": user,
            "ts_utc": utc_str(ts), "subtotal_c": pred["subtotal_c"],
            "refunded_c": 0, "items": items}
        if customer_id is not None and def_c:
            self.customers[customer_id][0] += def_c
        self.cash(ts, user, "in", "sale", sale_id, cash_c)
        self.agg_add(ts, sales_line=pred["subtotal_c"],
                     discount=discount_c,
                     sales_cost=sum(l["cost_c"] for l in pred["lines"]),
                     invoice_count=1)
        return sale_id

    # ---------- محاكاة مرتجع (قيمة وتقسيم بكسور دقيقة) ----------
    def sim_return(self, sale_id, items):
        """items: [(si_id, qty)] — تنبؤ كامل أو None عند الرفض."""
        ms = self.sales[sale_id]
        net_c, subtotal_c = ms["net_c"], ms["subtotal_c"]
        allowance = max(0, net_c - ms["refunded_c"])
        lines = []
        total_c = 0
        restore_b = {}     # bid -> qty
        restore_o = {}     # oid -> [strips, cost_c]
        ret_cost_c = 0
        work = {}          # si_id -> نسخة تخصيصات للعمل
        for si_id, qty in items:
            it = ms["items"][si_id]
            b_allocs = [list(a) for a in it["b_allocs"]]
            o_allocs = [list(a) for a in it["o_allocs"]]
            work[si_id] = (b_allocs, o_allocs)
            is_strip = it["unit"] == 1
            b_avail = sum(a[1] - a[3] for a in b_allocs)
            o_avail = sum(a[1] - a[4] for a in o_allocs)
            o_spb = o_allocs[0][3] if o_allocs else None
            if is_strip:
                avail = o_avail
            else:
                avail = b_avail + (o_avail // o_spb if o_spb else 0)
            if qty > avail:
                return None
            gross_c = qty * it["price_c"]
            if subtotal_c > 0:
                line_c = (2 * gross_c * net_c + subtotal_c) // \
                    (2 * subtotal_c)
                m_line = exact_round_frac(
                    Fraction(gross_c * net_c, subtotal_c))
            else:
                line_c = m_line = gross_c
            check(f"نموذج مرتجع فاتورة {sale_id} بند {si_id}: "
                  f"عدّ صحيح = كسر دقيق", line_c == m_line,
                  f"int={line_c} frac={m_line}")
            line_c = max(0, min(line_c, allowance))
            allowance -= line_c
            total_c += line_c
            lines.append((si_id, qty, line_c))
        # خطة الإعادة (ترتيب الإنتاج: تشغيلات أولًا ثم فرط)
        for si_id, qty, _lc in lines:
            b_allocs, o_allocs = work[si_id]
            it = ms["items"][si_id]
            is_strip = it["unit"] == 1
            o_spb = o_allocs[0][3] if o_allocs else None
            remaining = qty
            for a in b_allocs:
                if remaining == 0:
                    break
                can = min(a[1] - a[3], remaining)
                if can <= 0:
                    continue
                a[3] += can
                restore_b[a[0]] = restore_b.get(a[0], 0) + can
                ret_cost_c += can * a[2]
                remaining -= can
            for a in o_allocs:
                if remaining == 0:
                    break
                per = 1 if is_strip else o_spb
                can_units = min((a[1] - a[4]) // per, remaining)
                if can_units <= 0:
                    continue
                strips = can_units * per
                ret_before = a[4]
                cum_after = (2 * (ret_before + strips) * a[2]
                             + a[1]) // (2 * a[1])
                cost = cum_after - a[5]
                a[4] += strips
                a[5] += cost
                cur_o = restore_o.setdefault(a[0], [0, 0])
                cur_o[0] += strips
                cur_o[1] += cost
                ret_cost_c += cost
                remaining -= can_units
            if remaining != 0:
                return None
        # تقسيم الاسترداد: عدّ صحيح (سائق) مقابل كسر دقيق (نموذج)
        prev_c = ms["refunded_c"]

        def share_int(cum, part):
            if net_c <= 0 or part <= 0 or cum <= 0:
                return 0
            return (2 * cum * part + net_c) // (2 * net_c)

        def share_frac(cum, part):
            if net_c <= 0 or part <= 0 or cum <= 0:
                return 0
            return exact_round_frac(Fraction(cum * part, net_c))

        def split_with(fn):
            card = fn(prev_c + total_c, ms["card_c"]) - \
                fn(prev_c, ms["card_c"])
            defg = fn(prev_c + total_c, ms["def_c"]) - \
                fn(prev_c, ms["def_c"])
            cash_part = total_c - card - defg
            if cash_part < 0:
                card = max(0, card + cash_part)
                cash_part = total_c - card - defg
                if cash_part < 0:
                    defg = total_c - card
                    cash_part = 0
            return card, defg, cash_part

        s_int = split_with(share_int)
        s_frac = split_with(share_frac)
        check(f"نموذج مرتجع فاتورة {sale_id}: تقسيم عدّي = كسري",
              s_int == s_frac, f"int={s_int} frac={s_frac}")
        card_c, def_gross_c, cash_part_c = s_int
        def_credit_c = def_gross_c
        if ms["customer_id"]:
            debt_c = self.customer_balance_c(ms["customer_id"])
            def_credit_c = max(0, min(def_gross_c, debt_c))
        cash_c = cash_part_c + (def_gross_c - def_credit_c)
        return {"lines": lines, "total_c": total_c, "cash_c": cash_c,
                "card_c": card_c, "def_credit_c": def_credit_c,
                "restore_b": restore_b, "restore_o": restore_o,
                "ret_cost_c": ret_cost_c, "work": work}

    def apply_return(self, ts, user, sale_id, pred, return_id):
        ms = self.sales[sale_id]
        for si_id, qty, line_c in pred["lines"]:
            b_allocs, o_allocs = pred["work"][si_id]
            ms["items"][si_id]["b_allocs"] = b_allocs
            ms["items"][si_id]["o_allocs"] = o_allocs
            ms["items"][si_id]["returned"] += qty
            ms["items"][si_id]["ret_val_c"] = \
                ms["items"][si_id].get("ret_val_c", 0) + line_c
        self.returns_full[return_id] = {
            "sale_id": sale_id, "total_c": pred["total_c"],
            "cash_c": pred["cash_c"], "card_c": pred["card_c"],
            "def_c": pred["def_credit_c"], "ts_utc": utc_str(ts),
            "user": user}
        for bid, q in pred["restore_b"].items():
            self.batches[bid]["qty"] += q
        for oid, (strips, cost_c) in pred["restore_o"].items():
            lot = self.lots[oid]
            lot["remaining"] += strips
            lot["cost_out_c"] -= cost_c
        ms["refunded_c"] += pred["total_c"]
        if ms["customer_id"] and pred["def_credit_c"]:
            self.customers[ms["customer_id"]][2] += pred["def_credit_c"]
        self.cash(ts, user, "out", "sale_return", return_id,
                  pred["cash_c"])
        self.returns[return_id] = [user, utc_str(ts), pred["cash_c"]]
        self.agg_add(ts, returns_value=pred["total_c"],
                     return_cost=pred["ret_cost_c"])

    # ---------- طلبات العملاء ----------
    def pending_alerts(self, med_ids):
        """تنبؤ تنبيه الوصول: {mid: [rid,...]} للمعلّقة المرتبطة
        فقط، بترتيب (الزمن، الرقم) كما في الإنتاج."""
        out = {}
        for rid, r in self.requests.items():
            if r["status"] == "pending" and r["med"] is not None \
                    and r["med"] in med_ids:
                out.setdefault(r["med"], []).append(rid)
        for mid in out:
            out[mid].sort(key=lambda rid: (self.requests[rid]["ts_utc"],
                                           rid))
        return out


M = Model()
EXPIRY_HEAP = []  # (expiry, bid) — مرشحو الشطب عند انتهاء الصلاحية


# ------------------------------------------------------------------
# السائق: مرآة Handlers الإنتاج — يقرأ التخصيصات باستعلامات
# الإنتاج نفسها ويكتب في القاعدة بصيغ float نفسها؛ الرفض يعني
# صفر كتابات (ذرّية معاملة الإنتاج)
# ------------------------------------------------------------------
class Refused(Exception):
    pass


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


SEQ = {"batch": 0}


def drv_purchase(ts_local, user, supplier_id, items):
    """items: [(med, qty, cost_c, price_c, expiry)] — مرآة
    purchases:complete + تنبيه الوصول باستعلام الإنتاج حرفيًا."""
    total_c = sum(q * c for _m, q, c, _p, _e in items)
    total = total_c / 100
    cur.execute(
        "INSERT INTO purchases (supplier_id, invoice_number, total,"
        " created_at, created_by) VALUES (?,?,?,?,?)",
        (supplier_id, None, total, utc_str(ts_local), user),
    )
    pid = cur.lastrowid
    batch_ids = []
    for med, qty, cost_c, price_c, expiry in items:
        SEQ["batch"] += 1
        cur.execute(
            "INSERT INTO batches (medicine_id, batch_number, quantity,"
            " purchase_price, selling_price, expiry_date, created_at)"
            " VALUES (?,?,?,?,?,?,?)",
            (med, f"B{SEQ['batch']}", qty, cost_c / 100, price_c / 100,
             expiry.isoformat(), utc_str(ts_local)),
        )
        bid = cur.lastrowid
        batch_ids.append(bid)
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
    if total_c > 0:
        cashbox_row(ts_local, user, "out", "purchase", pid, total)
    audit_row(ts_local, user, "purchase_create", "purchases", pid)
    # تنبيه الوصول: استعلام pendingRequestAlerts حرفيًا
    med_ids = sorted({m for m, _q, _c, _p, _e in items})
    alerts = {}
    if med_ids:
        ph = ", ".join("?" * len(med_ids))
        rows = cur.execute(
            f"SELECT id, medicine_id FROM customer_requests"
            f" WHERE status = 'pending' AND medicine_id IN ({ph})"
            f" ORDER BY medicine_id ASC, created_at ASC, id ASC",
            med_ids).fetchall()
        for rid, mid in rows:
            alerts.setdefault(mid, []).append(rid)
    return {"purchase_id": pid, "batch_ids": batch_ids,
            "alerts": alerts, "total_c": total_c}


def apply_purchase_model(ts_local, user, items, drv):
    """تثبيت شراء في النموذج بمعرّفات القاعدة الفعلية."""
    check("شراء: رقم الفاتورة المتوقع يطابق القاعدة",
          drv["purchase_id"] == M.seq["purchase"] + 1,
          f"db={drv['purchase_id']} model_next={M.seq['purchase'] + 1}")
    M.seq["purchase"] = drv["purchase_id"]
    exp_alerts = M.pending_alerts({m for m, _q, _c, _p, _e in items})
    check("شراء: تنبيه الوصول يطابق النموذج تمامًا",
          drv["alerts"] == exp_alerts,
          f"db={drv['alerts']} model={exp_alerts}")
    M.alerts_total += sum(len(v) for v in exp_alerts.values())
    pi_rows = cur.execute(
        "SELECT id, batch_id FROM purchase_items"
        " WHERE purchase_id = ? ORDER BY id ASC",
        (drv["purchase_id"],)).fetchall()
    for (med, qty, cost_c, price_c, expiry), bid, pi_row in zip(
            items, drv["batch_ids"], pi_rows):
        M.seq["batch"] = bid
        M.batches[bid] = {"med": med, "qty": qty, "cost_c": cost_c,
                          "expiry": expiry}
        M.batches_by_med.setdefault(med, []).append(bid)
        M.meds[med]["price_c"] = price_c
        heapq.heappush(EXPIRY_HEAP, (expiry, bid))
        M.purchase_items[pi_row[0]] = {
            "purchase_id": drv["purchase_id"], "med": med,
            "batch_id": pi_row[1], "qty": qty, "cost_c": cost_c,
            "returned": 0}
    M.cash(ts_local, user, "out", "purchase", drv["purchase_id"],
           drv["total_c"])


# ---------- بيع ----------
def _drv_sale_allocate(day, groups):
    """تشغيل جاف لتخصيص الإنتاج من القاعدة (بلا كتابات).
    groups: [(mid, box_qty, strip_qty)] — يعيد (details, new_lots,
    touched_batches, touched_lots) أو None عند الرفض."""
    details = []
    new_lots = []        # قواميس عمل بترتيب الإنشاء
    touched_batches = {}  # bid -> كمية نهائية
    touched_lots = {}     # oid -> (remaining, cost_out_cents)
    for mid, box_q, strip_q in groups:
        med = cur.execute(
            "SELECT * FROM medicines WHERE id = ?", (mid,)).fetchone()
        if med is None or med["is_archived"]:
            return None
        spb = med["strips_per_box"]
        batches = [dict(r) for r in cur.execute(
            "SELECT * FROM batches WHERE medicine_id = ?"
            " AND quantity > 0 AND date(expiry_date) >= date(?)"
            " ORDER BY date(expiry_date) ASC, id ASC",
            (mid, day.isoformat()))]
        for b in batches:
            if b["id"] in touched_batches:
                b["quantity"] = touched_batches[b["id"]]
        sealed = sum(b["quantity"] for b in batches)
        if strip_q == 0 and (not spb or sealed >= box_q):
            if sealed < box_q:
                return None
            allocs = []
            total_cost = 0.0
            rem = box_q
            for b in batches:
                if rem == 0:
                    break
                take = min(b["quantity"], rem)
                allocs.append({"batch_id": b["id"], "quantity": take,
                               "unit_cost": b["purchase_price"]})
                total_cost += take * b["purchase_price"]
                b["quantity"] -= take
                touched_batches[b["id"]] = b["quantity"]
                rem -= take
            unit_price = med["selling_price"]
            line_total = js_round2(unit_price * box_q)
            details.append({
                "med": mid, "unit": 0, "qty": box_q,
                "unit_price": unit_price, "line_total": line_total,
                "unit_cost": total_cost / box_q,
                "b_allocs": allocs, "o_allocs": []})
            continue
        # مسار الشريط
        if not spb:
            return None
        total_boxes = box_q + strip_q // spb
        rem_strips = strip_q % spb
        strip_price_c = derived_strip_price_c(
            r2c(med["selling_price"]), spb) if rem_strips > 0 else 0
        if rem_strips > 0 and strip_price_c <= 0:
            return None
        lots = [dict(r) for r in cur.execute(
            "SELECT * FROM opened_stock WHERE medicine_id = ?"
            " AND strips_remaining > 0 AND date(expiry_date) >= date(?)"
            " ORDER BY date(expiry_date) ASC, id ASC",
            (mid, day.isoformat()))]
        for l in lots:
            if l["id"] in touched_lots:
                l["strips_remaining"], l["cost_out_cents"] = \
                    touched_lots[l["id"]]
        opened_avail = sum(l["strips_remaining"] for l in lots)
        if sealed * spb + opened_avail < total_boxes * spb + rem_strips:
            return None

        def take_from_lot(lot, take, sink):
            out_before = lot["strips_total"] - lot["strips_remaining"]
            cost_c = max(0, strip_cum_c(
                lot["box_cost_cents"], lot["strips_total"],
                out_before + take) - lot["cost_out_cents"])
            lot["strips_remaining"] -= take
            lot["cost_out_cents"] += cost_c
            if "temp" not in lot:
                touched_lots[lot["id"]] = (lot["strips_remaining"],
                                           lot["cost_out_cents"])
            sink.append({"lot": lot, "quantity": take,
                         "cost_c": cost_c, "spb": spb})
            return cost_c / 100

        def open_one_box():
            for b in batches:
                if b["quantity"] > 0:
                    b["quantity"] -= 1
                    touched_batches[b["id"]] = b["quantity"]
                    lot = {"temp": len(new_lots), "medicine_id": mid,
                           "source_batch_id": b["id"],
                           "expiry_date": b["expiry_date"],
                           "strips_total": spb, "strips_remaining": spb,
                           "box_cost_cents": js_round(
                               b["purchase_price"] * 100),
                           "cost_out_cents": 0}
                    new_lots.append(lot)
                    lots.append(lot)
                    lots.sort(key=lambda x: x["expiry_date"])
                    return lot
            return None

        strip_allocs = []
        strip_cost = 0.0
        need = rem_strips
        while need > 0:
            lot = next((x for x in lots if x["strips_remaining"] > 0),
                       None)
            if lot is None:
                lot = open_one_box()
                if lot is None:
                    return None
            take = min(lot["strips_remaining"], need)
            strip_cost += take_from_lot(lot, take, strip_allocs)
            need -= take
        box_b_allocs = []
        box_o_allocs = []
        box_cost = 0.0
        boxes_left = total_boxes
        for b in batches:
            if boxes_left == 0:
                break
            take = min(b["quantity"], boxes_left)
            if take <= 0:
                continue
            box_b_allocs.append({"batch_id": b["id"], "quantity": take,
                                 "unit_cost": b["purchase_price"]})
            box_cost += take * b["purchase_price"]
            b["quantity"] -= take
            touched_batches[b["id"]] = b["quantity"]
            boxes_left -= take
        while boxes_left > 0:
            need_s = spb
            while need_s > 0:
                lot = next((x for x in lots
                            if x["strips_remaining"] > 0), None)
                if lot is None:
                    return None
                take = min(lot["strips_remaining"], need_s)
                box_cost += take_from_lot(lot, take, box_o_allocs)
                need_s -= take
            boxes_left -= 1
        if total_boxes > 0:
            unit_price = med["selling_price"]
            line_total = js_round2(unit_price * total_boxes)
            details.append({
                "med": mid, "unit": 0, "qty": total_boxes,
                "unit_price": unit_price, "line_total": line_total,
                "unit_cost": box_cost / total_boxes,
                "b_allocs": box_b_allocs, "o_allocs": box_o_allocs})
        if rem_strips > 0:
            unit_price = strip_price_c / 100
            line_total = js_round2(unit_price * rem_strips)
            details.append({
                "med": mid, "unit": 1, "qty": rem_strips,
                "unit_price": unit_price, "line_total": line_total,
                "unit_cost": strip_cost / rem_strips,
                "b_allocs": [], "o_allocs": strip_allocs})
    return details, new_lots, touched_batches, touched_lots


def drv_sale(ts_local, user, payload, discount_c, split_c, customer_id):
    """payload: [(mid, qty, 'box'|'strip')] خام — مرآة sales:complete
    كاملة (دمج، تخصيص، خصم، تثبيت تقسيم). split_c:
    (cash_c, card_c, deferred_c) المطلوبة قبل التثبيت أو None."""
    day = ts_local.date()
    merged = []
    by_key = {}
    for mid, qty, unit in payload:
        key = (mid, unit)
        if key in by_key:
            by_key[key][1] += qty
        else:
            entry = [mid, qty, unit]
            by_key[key] = entry
            merged.append(entry)
    groups = []
    gpos = {}
    for mid, qty, unit in merged:
        if mid not in gpos:
            gpos[mid] = len(groups)
            groups.append([mid, 0, 0])
        g = groups[gpos[mid]]
        if unit == "strip":
            g[2] += qty
        else:
            g[1] += qty
    groups = [tuple(g) for g in groups]
    allocated = _drv_sale_allocate(day, groups)
    if allocated is None:
        return None
    details, new_lots, touched_batches, touched_lots = allocated
    subtotal = 0.0
    for d in details:
        subtotal += d["line_total"]
    discount = discount_c / 100
    if discount > subtotal + 1e-9:
        return None
    net = js_round2(subtotal - discount)
    if split_c is None:
        paid_cash, paid_card, paid_def = net, 0.0, 0.0
    else:
        _c, card_in, def_in = split_c
        paid_card = card_in / 100
        paid_def = def_in / 100
        paid_cash = js_round2(net - paid_card - paid_def)
        if paid_cash < 0:
            paid_card = js_round2(net - paid_def)
            paid_cash = 0.0
            if paid_card < 0:
                paid_def = net
                paid_card = 0.0
    if paid_def > 0 and customer_id is None:
        return None
    # ---- الكتابات ----
    lot_id_by_temp = {}
    for lot in new_lots:
        cur.execute(
            "INSERT INTO opened_stock (medicine_id, source_batch_id,"
            " expiry_date, strips_total, strips_remaining,"
            " box_cost_cents, cost_out_cents, created_by)"
            " VALUES (?,?,?,?,?,?,?,?)",
            (lot["medicine_id"], lot["source_batch_id"],
             lot["expiry_date"], lot["strips_total"],
             lot["strips_remaining"], lot["box_cost_cents"],
             lot["cost_out_cents"], user),
        )
        lot_id_by_temp[lot["temp"]] = cur.lastrowid
    for oid, (remaining, cost_out) in touched_lots.items():
        cur.execute(
            "UPDATE opened_stock SET strips_remaining = ?,"
            " cost_out_cents = ? WHERE id = ?",
            (remaining, cost_out, oid),
        )
    for bid, qty in touched_batches.items():
        cur.execute("UPDATE batches SET quantity = ? WHERE id = ?",
                    (qty, bid))
    cust_name = None
    if customer_id is not None:
        row = cur.execute("SELECT name FROM customers WHERE id = ?",
                          (customer_id,)).fetchone()
        cust_name = row[0] if row else None
    cur.execute(
        "INSERT INTO sales (total, discount, paid_cash, paid_card,"
        " customer_id, deferred_amount, customer_name, created_at,"
        " created_by) VALUES (?,?,?,?,?,?,?,?,?)",
        (net, discount, paid_cash, paid_card, customer_id, paid_def,
         cust_name, utc_str(ts_local), user),
    )
    sale_id = cur.lastrowid
    truth_lines = []
    for d in details:
        cur.execute(
            "INSERT INTO sale_items (sale_id, medicine_id, medicine_name,"
            " quantity, unit_price, line_total, unit_cost, cost_recorded)"
            " VALUES (?,?,?,?,?,?,?,1)",
            (sale_id, d["med"],
             cur.execute("SELECT name FROM medicines WHERE id = ?",
                         (d["med"],)).fetchone()[0],
             d["qty"], d["unit_price"], d["line_total"], d["unit_cost"]),
        )
        si_id = cur.lastrowid
        if d["unit"] == 1:
            cur.execute("UPDATE sale_items SET unit = 1 WHERE id = ?",
                        (si_id,))
        b_truth = []
        for a in d["b_allocs"]:
            cur.execute(
                "INSERT INTO sale_item_batches (sale_item_id, batch_id,"
                " quantity, unit_cost) VALUES (?,?,?,?)",
                (si_id, a["batch_id"], a["quantity"], a["unit_cost"]),
            )
            b_truth.append([a["batch_id"], a["quantity"],
                            r2c(a["unit_cost"])])
        o_truth = []
        for a in d["o_allocs"]:
            lot = a["lot"]
            oid = lot_id_by_temp[lot["temp"]] if "temp" in lot \
                else lot["id"]
            cur.execute(
                "INSERT INTO sale_item_opened (sale_item_id, opened_id,"
                " quantity, total_cost, strips_per_box)"
                " VALUES (?,?,?,?,?)",
                (si_id, oid, a["quantity"], a["cost_c"] / 100, a["spb"]),
            )
            o_truth.append([oid, a["quantity"], a["cost_c"], a["spb"]])
        cost_c = sum(q * c for _b, q, c in b_truth) + \
            sum(c for _o, _q, c, _s in o_truth)
        truth_lines.append({
            "si_id": si_id, "med": d["med"], "unit": d["unit"],
            "qty": d["qty"], "price_c": r2c(d["unit_price"]),
            "line_c": r2c(d["line_total"]), "cost_c": cost_c,
            "b_allocs": b_truth, "o_allocs": o_truth})
    if paid_cash > 0:
        cashbox_row(ts_local, user, "in", "sale", sale_id, paid_cash)
    audit_row(ts_local, user, "sale_create", "sales", sale_id)
    return {"sale_id": sale_id, "subtotal_c": r2c(subtotal),
            "discount_c": discount_c, "net_c": r2c(net),
            "cash_c": r2c(paid_cash), "card_c": r2c(paid_card),
            "def_c": r2c(paid_def), "lines": truth_lines,
            "new_lots": [lot_id_by_temp[l["temp"]] for l in new_lots],
            "new_lot_srcs": [l["source_batch_id"] for l in new_lots]}


def compare_sale(pred, drv, discount_c, split_c_final, customer_id):
    """مقارنة تنبؤ النموذج بحقيقة القاعدة لفاتورة واحدة."""
    ok = True
    ok &= check("بيع: رقم الفاتورة المتوقع يطابق القاعدة",
                drv["sale_id"] == M.seq["sale"] + 1,
                f"db={drv['sale_id']} model_next={M.seq['sale'] + 1}")
    M.seq["sale"] = drv["sale_id"]
    ok &= check("بيع: الإجمالي والصافي والخصم يطابق النموذج",
                (drv["subtotal_c"], drv["net_c"]) ==
                (pred["subtotal_c"],
                 pred["subtotal_c"] - discount_c),
                f"db=({drv['subtotal_c']},{drv['net_c']}) "
                f"model={pred['subtotal_c']}")
    ok &= check("بيع: تقسيم الدفع المثبّت يطابق النموذج",
                (drv["cash_c"], drv["card_c"], drv["def_c"])
                == split_c_final,
                f"db=({drv['cash_c']},{drv['card_c']},{drv['def_c']}) "
                f"model={split_c_final}")
    ok &= check("بيع: دفعات الفرط الجديدة من التشغيلات المتوقعة",
                drv["new_lot_srcs"] ==
                [nl["src"] for nl in pred["new_lots"]],
                f"db={drv['new_lot_srcs']} "
                f"model={[nl['src'] for nl in pred['new_lots']]}")
    exp_lot_ids = [M.seq["lot"] + 1 + i
                   for i in range(len(drv["new_lots"]))]
    ok &= check("بيع: أرقام دفعات الفرط الجديدة متسلسلة كما توقع النموذج",
                drv["new_lots"] == exp_lot_ids,
                f"db={drv['new_lots']} expected={exp_lot_ids}")
    if drv["new_lots"]:
        M.seq["lot"] = drv["new_lots"][-1]
    exp_item_ids = [M.seq["item"] + 1 + i
                    for i in range(len(drv["lines"]))]
    ok &= check("بيع: أرقام البنود متسلسلة كما توقع النموذج",
                [tl["si_id"] for tl in drv["lines"]] == exp_item_ids,
                f"db={[tl['si_id'] for tl in drv['lines']]} "
                f"expected={exp_item_ids}")
    if drv["lines"]:
        M.seq["item"] = drv["lines"][-1]["si_id"]
    # البنود: بناء بنية قابلة للمقارنة من الطرفين
    def norm_model(line, si_id):
        o = []
        for lotref, q, c, spb in line["o_allocs"]:
            o.append((lotref, q, c, spb))
        return (line["med"], line["unit"], line["qty"],
                line["price_c"], line["line_c"], line["cost_c"],
                tuple((b, q, c) for b, q, c in line["b_allocs"]),
                tuple(o))
    m_lines = []
    item_ids = []
    for line, tl in zip(pred["lines"], drv["lines"]):
        item_ids.append(tl["si_id"])
        m_lines.append(norm_model(line, tl["si_id"]))
    d_lines = []
    lot_iter = iter(drv["new_lots"])
    new_oid_by_idx = {}
    for nl in pred["new_lots"]:
        new_oid_by_idx[nl["idx"]] = next(lot_iter)
    for tl in drv["lines"]:
        o = []
        for oid, q, c, spb in tl["o_allocs"]:
            o.append((oid, q, c, spb))
        d_lines.append((tl["med"], tl["unit"], tl["qty"],
                        tl["price_c"], tl["line_c"], tl["cost_c"],
                        tuple((b, q, c) for b, q, c in tl["b_allocs"]),
                        tuple(o)))
    # تحويل مراجع دفعات النموذج إلى أرقام قاعدة للمقارنة
    m_norm = []
    for (med, unit, qty, price_c, line_c, cost_c, ba, oa) in m_lines:
        o2 = []
        for lotref, q, c, spb in oa:
            if lotref.get("kind") == "new":
                o2.append((new_oid_by_idx[lotref["idx"]], q, c, spb))
            else:
                o2.append((lotref["oid"], q, c, spb))
        m_norm.append((med, unit, qty, price_c, line_c, cost_c, ba,
                       tuple(o2)))
    ok &= check("بيع: البنود والتخصيصات والتكاليف تطابق النموذج",
                m_norm == d_lines,
                f"model={m_norm} db={d_lines}")
    return ok, item_ids


# ---------- مرتجع بيع ----------
def drv_return(ts_local, user, sale_id, items):
    """items: [(si_id, qty)] — مرآة sales:return بمسار القروش
    الصحيحة كاملًا؛ None عند الرفض (بلا كتابات)."""
    sale = cur.execute(
        "SELECT id, total, customer_id, deferred_amount FROM sales"
        " WHERE id = ?", (sale_id,)).fetchone()
    if sale is None:
        return None
    items_subtotal = cur.execute(
        "SELECT COALESCE(SUM(line_total), 0) AS s FROM sale_items"
        " WHERE sale_id = ?", (sale_id,)).fetchone()["s"]
    prev_refunded = cur.execute(
        "SELECT COALESCE(SUM(total_refund), 0) AS s FROM sale_returns"
        " WHERE sale_id = ?", (sale_id,)).fetchone()["s"]
    net_c = js_round(sale["total"] * 100)
    subtotal_c = js_round(items_subtotal * 100)
    allowance_c = max(0, net_c - js_round(prev_refunded * 100))
    plan = []          # (si_id, qty, line_c, batch_plan, opened_plan)
    total_c = 0
    for si_id, qty in items:
        sale_item = cur.execute(
            "SELECT * FROM sale_items WHERE id = ? AND sale_id = ?",
            (si_id, sale_id)).fetchone()
        if sale_item is None:
            return None
        allocs = cur.execute(
            """
            SELECT sib.id, sib.batch_id, sib.quantity, sib.unit_cost,
              sib.quantity - COALESCE((
                SELECT SUM(srib.quantity)
                FROM sale_return_item_batches srib
                JOIN sale_return_items sri
                  ON sri.id = srib.sale_return_item_id
                WHERE sri.sale_item_id = sib.sale_item_id
                  AND srib.batch_id = sib.batch_id
              ), 0) AS remaining_quantity
            FROM sale_item_batches sib
            WHERE sib.sale_item_id = ?
            ORDER BY sib.id ASC
            """, (si_id,)).fetchall()
        o_allocs = cur.execute(
            """
            SELECT sio.id, sio.opened_id, sio.quantity, sio.total_cost,
              sio.strips_per_box,
              sio.quantity - COALESCE((
                SELECT SUM(srio.quantity)
                FROM sale_return_item_opened srio
                JOIN sale_return_items sri
                  ON sri.id = srio.sale_return_item_id
                WHERE sri.sale_item_id = sio.sale_item_id
                  AND srio.opened_id = sio.opened_id
              ), 0) AS remaining_quantity,
              COALESCE((
                SELECT SUM(srio.total_cost)
                FROM sale_return_item_opened srio
                JOIN sale_return_items sri
                  ON sri.id = srio.sale_return_item_id
                WHERE sri.sale_item_id = sio.sale_item_id
                  AND srio.opened_id = sio.opened_id
              ), 0) AS returned_cost
            FROM sale_item_opened sio
            WHERE sio.sale_item_id = ?
            ORDER BY sio.id ASC
            """, (si_id,)).fetchall()
        is_strip = sale_item["unit"] == 1
        b_alloc_total = sum(a["quantity"] for a in allocs)
        o_alloc_total = sum(a["quantity"] for a in o_allocs)
        o_spb = o_allocs[0]["strips_per_box"] if o_allocs else None
        if is_strip:
            complete = len(o_allocs) > 0 and b_alloc_total == 0 and \
                o_alloc_total == sale_item["quantity"]
        else:
            complete = (len(allocs) > 0 or len(o_allocs) > 0) and \
                o_alloc_total % (o_spb or 1) == 0 and \
                b_alloc_total + (o_alloc_total // o_spb if o_spb else 0) \
                == sale_item["quantity"]
        if not complete:
            return None
        b_avail = sum(a["remaining_quantity"] for a in allocs)
        o_avail = sum(a["remaining_quantity"] for a in o_allocs)
        avail = o_avail if is_strip else \
            b_avail + (o_avail // o_spb if o_spb else 0)
        if qty > avail:
            return None
        gross_c = qty * r2c(sale_item["unit_price"])
        if subtotal_c > 0:
            factored_c = (2 * gross_c * net_c + subtotal_c) // \
                (2 * subtotal_c)
        else:
            factored_c = gross_c
        line_c = max(0, min(factored_c, allowance_c))
        allowance_c -= line_c
        total_c += line_c
        remaining = qty
        batch_plan = []
        for a in allocs:
            if remaining == 0:
                break
            can = min(a["remaining_quantity"], remaining)
            if can <= 0:
                continue
            batch_plan.append((a["batch_id"], can, a["unit_cost"]))
            remaining -= can
        opened_plan = []
        for a in o_allocs:
            if remaining == 0:
                break
            per = 1 if is_strip else o_spb
            can_units = min(a["remaining_quantity"] // per, remaining)
            if can_units <= 0:
                continue
            strips = can_units * per
            ret_before = a["quantity"] - a["remaining_quantity"]
            alloc_cost_c = js_round(a["total_cost"] * 100)
            ret_cost_before_c = js_round(a["returned_cost"] * 100)
            cum_after = (2 * (ret_before + strips) * alloc_cost_c
                         + a["quantity"]) // (2 * a["quantity"])
            cost_c = cum_after - ret_cost_before_c
            opened_plan.append((a["opened_id"], strips, cost_c))
            remaining -= can_units
        if remaining != 0:
            return None
        plan.append((si_id, qty, line_c, batch_plan, opened_plan,
                     sale_item))
    # تقسيم الاسترداد (مسار القروش في الإنتاج)
    prev_c = js_round(prev_refunded * 100)

    def share_cum(cum, part):
        if net_c <= 0 or part <= 0 or cum <= 0:
            return 0
        return (2 * cum * part + net_c) // (2 * net_c)

    sale_pay = cur.execute(
        "SELECT discount, paid_cash, paid_card FROM sales WHERE id = ?",
        (sale_id,)).fetchone()
    card_total_c = js_round((sale_pay["paid_card"] or 0) * 100)
    def_total_c = js_round((sale["deferred_amount"] or 0) * 100)
    card_c = share_cum(prev_c + total_c, card_total_c) - \
        share_cum(prev_c, card_total_c)
    def_gross_c = share_cum(prev_c + total_c, def_total_c) - \
        share_cum(prev_c, def_total_c)
    cash_part_c = total_c - card_c - def_gross_c
    if cash_part_c < 0:
        card_c = max(0, card_c + cash_part_c)
        cash_part_c = total_c - card_c - def_gross_c
        if cash_part_c < 0:
            def_gross_c = total_c - card_c
            cash_part_c = 0
    def_credit_c = def_gross_c
    if sale["customer_id"]:
        debt = cur.execute(
            """
            SELECT COALESCE((SELECT SUM(deferred_amount) FROM sales
                             WHERE customer_id = ?), 0)
                 - COALESCE((SELECT SUM(amount) FROM customer_payments
                             WHERE customer_id = ?), 0)
                 - COALESCE((SELECT SUM(sr.deferred_credit)
                             FROM sale_returns sr
                             JOIN sales s ON s.id = sr.sale_id
                             WHERE s.customer_id = ?), 0) AS balance
            """, (sale["customer_id"],) * 3).fetchone()["balance"]
        debt_c = js_round(debt * 100)
        def_credit_c = max(0, min(def_gross_c, debt_c))
    cash_c = cash_part_c + (def_gross_c - def_credit_c)
    # ---- الكتابات ----
    cur.execute(
        "INSERT INTO sale_returns (sale_id, reason, created_at,"
        " created_by) VALUES (?, 'محاكاة 10 سنوات', ?, ?)",
        (sale_id, utc_str(ts_local), user),
    )
    return_id = cur.lastrowid
    restore_b = {}
    restore_o = {}
    for si_id, qty, line_c, batch_plan, opened_plan, sale_item in plan:
        cur.execute(
            "INSERT INTO sale_return_items (sale_return_id, sale_item_id,"
            " quantity, unit_price, line_total) VALUES (?,?,?,?,?)",
            (return_id, si_id, qty, sale_item["unit_price"],
             line_c / 100),
        )
        ri_id = cur.lastrowid
        for bid, can, ucost in batch_plan:
            cur.execute(
                "UPDATE batches SET quantity = quantity + ? WHERE id = ?",
                (can, bid))
            cur.execute(
                "INSERT INTO sale_return_item_batches"
                " (sale_return_item_id, batch_id, quantity, unit_cost)"
                " VALUES (?,?,?,?)", (ri_id, bid, can, ucost))
            restore_b[bid] = restore_b.get(bid, 0) + can
        for oid, strips, cost_c in opened_plan:
            cur.execute(
                "UPDATE opened_stock SET strips_remaining ="
                " strips_remaining + ?, cost_out_cents ="
                " cost_out_cents - ? WHERE id = ?",
                (strips, cost_c, oid))
            cur.execute(
                "INSERT INTO sale_return_item_opened"
                " (sale_return_item_id, opened_id, quantity, total_cost)"
                " VALUES (?,?,?,?)", (ri_id, oid, strips, cost_c / 100))
            cur_o = restore_o.setdefault(oid, [0, 0])
            cur_o[0] += strips
            cur_o[1] += cost_c
    cur.execute(
        "UPDATE sale_returns SET total_refund = ?, cash_refund = ?,"
        " card_refund = ?, deferred_credit = ? WHERE id = ?",
        (total_c / 100, cash_c / 100, card_c / 100, def_credit_c / 100,
         return_id),
    )
    if cash_c > 0:
        cashbox_row(ts_local, user, "out", "sale_return", return_id,
                    cash_c / 100)
    audit_row(ts_local, user, "sale_return", "sale_returns", return_id)
    return {"return_id": return_id, "total_c": total_c,
            "cash_c": cash_c, "card_c": card_c,
            "def_credit_c": def_credit_c,
            "lines": [(p[0], p[1], p[2]) for p in plan],
            "restore_b": restore_b, "restore_o": restore_o}


def compare_return(pred, drv):
    ok = True
    ok &= check("مرتجع: رقم المرتجع المتوقع يطابق القاعدة",
                drv["return_id"] == M.seq["return"] + 1,
                f"db={drv['return_id']} model_next={M.seq['return'] + 1}")
    M.seq["return"] = drv["return_id"]
    ok &= check("مرتجع: قيم البنود تطابق النموذج بالقرش",
                drv["lines"] == pred["lines"],
                f"db={drv['lines']} model={pred['lines']}")
    ok &= check("مرتجع: الإجمالي والتقسيم يطابقان النموذج بالقرش",
                (drv["total_c"], drv["cash_c"], drv["card_c"],
                 drv["def_credit_c"]) ==
                (pred["total_c"], pred["cash_c"], pred["card_c"],
                 pred["def_credit_c"]),
                f"db=({drv['total_c']},{drv['cash_c']},{drv['card_c']},"
                f"{drv['def_credit_c']}) model=({pred['total_c']},"
                f"{pred['cash_c']},{pred['card_c']},"
                f"{pred['def_credit_c']})")
    ok &= check("مرتجع: الإعادات للتشغيلات والدفعات تطابق النموذج",
                drv["restore_b"] == pred["restore_b"] and
                drv["restore_o"] == pred["restore_o"],
                f"db_b={drv['restore_b']} model_b={pred['restore_b']} "
                f"db_o={drv['restore_o']} model_o={pred['restore_o']}")
    return ok


# ---------- جرد ----------
def drv_count_batch(ts_local, user, batch_id, counted, reason="جرد دوري"):
    b = cur.execute(
        "SELECT b.*, m.name AS medicine_name FROM batches b"
        " JOIN medicines m ON m.id = b.medicine_id WHERE b.id = ?",
        (batch_id,)).fetchone()
    if b is None:
        return None
    system_qty = b["quantity"]
    diff = counted - system_qty
    cur.execute(
        "INSERT INTO inventory_counts (medicine_id, batch_id,"
        " counted_quantity, system_quantity, difference, reason,"
        " created_at, created_by) VALUES (?,?,?,?,?,?,?,?)",
        (b["medicine_id"], batch_id, counted, system_qty, diff,
         reason if diff != 0 else None, utc_str(ts_local), user),
    )
    count_id = cur.lastrowid
    cur.execute("UPDATE batches SET quantity = ? WHERE id = ?",
                (counted, batch_id))
    audit_row(ts_local, user, "inventory_adjust", "inventory_counts",
              count_id)
    return {"count_id": count_id, "system": system_qty,
            "counted": counted, "diff": diff}


def drv_count_opened(ts_local, user, opened_id, counted,
                     reason="جرد دوري"):
    lot = cur.execute(
        "SELECT * FROM opened_stock WHERE id = ?",
        (opened_id,)).fetchone()
    if lot is None or counted > lot["strips_total"]:
        return None
    system_qty = lot["strips_remaining"]
    diff = counted - system_qty
    cur.execute(
        "INSERT INTO inventory_counts (medicine_id, batch_id,"
        " counted_quantity, system_quantity, difference, reason,"
        " opened_id, unit, created_at, created_by)"
        " VALUES (?,?,?,?,?,?,?,?,?,?)",
        (lot["medicine_id"], lot["source_batch_id"], counted,
         system_qty, diff, reason if diff != 0 else None, opened_id, 1,
         utc_str(ts_local), user),
    )
    count_id = cur.lastrowid
    out_after = lot["strips_total"] - counted
    cost_out_after = strip_cum_c(lot["box_cost_cents"],
                                 lot["strips_total"], out_after)
    cur.execute(
        "UPDATE opened_stock SET strips_remaining = ?,"
        " cost_out_cents = ? WHERE id = ?",
        (counted, cost_out_after, opened_id),
    )
    audit_row(ts_local, user, "inventory_adjust", "inventory_counts",
              count_id)
    return {"count_id": count_id, "system": system_qty,
            "counted": counted, "diff": diff}


def apply_count_batch_model(ts_local, batch_id, counted):
    b = M.batches[batch_id]
    diff = counted - b["qty"]
    b["qty"] = counted
    M.counts_log.append((b["med"], 0, diff))
    if diff:
        M.agg_add(ts_local, adjustments=Fraction(diff * b["cost_c"]))
    return diff


def apply_count_opened_model(ts_local, opened_id, counted):
    lot = M.lots[opened_id]
    diff = counted - lot["remaining"]
    lot["remaining"] = counted
    lot["cost_out_c"] = strip_cum_c(lot["box_cost_c"], lot["total"],
                                    lot["total"] - counted)
    M.counts_log.append((lot["med"], 1, diff))
    if diff:
        M.agg_add(ts_local, adjustments=Fraction(
            diff * lot["box_cost_c"], lot["total"]))
    return diff


# ---------- دفعات ومصروفات وحركات يدوية (مرايا aging) ----------
def drv_payment(ts_local, user, customer_id, amount_c):
    cur.execute(
        "INSERT INTO customer_payments (customer_id, amount, notes,"
        " created_at, created_by) VALUES (?,?,NULL,?,?)",
        (customer_id, amount_c / 100, utc_str(ts_local), user),
    )
    pid = cur.lastrowid
    cashbox_row(ts_local, user, "in", "customer_payment", pid,
                amount_c / 100)
    audit_row(ts_local, user, "customer_payment", "customer_payments",
              pid)
    M.customers[customer_id][1] += amount_c
    M.payments[pid] = [customer_id, amount_c, utc_str(ts_local), user,
                       False]
    M.cash(ts_local, user, "in", "customer_payment", pid, amount_c)
    return pid


def drv_expense_add(ts_local, user, title, amount_c, category="تشغيل"):
    cur.execute(
        "INSERT INTO expenses (title, amount, category, notes,"
        " created_at, created_by) VALUES (?,?,?,'',?,?)",
        (title, amount_c / 100, category, utc_str(ts_local), user),
    )
    eid = cur.lastrowid
    cashbox_row(ts_local, user, "out", "expense", eid, amount_c / 100,
                title)
    audit_row(ts_local, user, "expense_add", "expenses", eid)
    M.expenses[eid] = amount_c
    M.expense_events.append((utc_str(ts_local), user, amount_c))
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


def drv_manual(ts_local, user, direction, amount_c, notes="حركة يدوية"):
    cashbox_row(ts_local, user, direction, "manual", None,
                amount_c / 100, notes)
    M.cash(ts_local, user, direction, "manual", None, amount_c)


def drv_purchase_return(ts_local, user, purchase_id, items):
    """items: [(purchase_item_id, qty)] — مرآة purchases:return
    حرفيًا (باقي البند وباقي التشغيلة حارسان، وسطر المرتجع
    مقرب لخانتين). None عند الرفض بلا أي كتابة."""
    pur = cur.execute("SELECT id FROM purchases WHERE id = ?",
                      (purchase_id,)).fetchone()
    if pur is None:
        return None
    plan = []
    total = 0.0
    for pi_id, qty in items:
        pi = cur.execute(
            "SELECT * FROM purchase_items WHERE id = ?"
            " AND purchase_id = ?", (pi_id, purchase_id)).fetchone()
        if pi is None:
            return None
        returned = cur.execute(
            "SELECT COALESCE(SUM(quantity), 0) AS s"
            " FROM purchase_return_items WHERE purchase_item_id = ?",
            (pi_id,)).fetchone()["s"]
        if qty > pi["quantity"] - returned:
            return None
        batch = cur.execute(
            "SELECT id, quantity FROM batches WHERE id = ?",
            (pi["batch_id"],)).fetchone()
        if batch is None or qty > batch["quantity"]:
            return None
        line_total = js_round2(qty * pi["purchase_price"])
        plan.append((pi, qty, line_total))
        total += line_total
    total = js_round2(total)
    cur.execute(
        "INSERT INTO purchase_returns (purchase_id, reason, created_at,"
        " created_by) VALUES (?, 'محاكاة منطق', ?, ?)",
        (purchase_id, utc_str(ts_local), user),
    )
    return_id = cur.lastrowid
    for pi, qty, line_total in plan:
        upd = cur.execute(
            "UPDATE batches SET quantity = quantity - ?"
            " WHERE id = ? AND quantity >= ?",
            (qty, pi["batch_id"], qty))
        assert upd.rowcount == 1
        cur.execute(
            "INSERT INTO purchase_return_items (purchase_return_id,"
            " purchase_item_id, batch_id, quantity, unit_cost,"
            " line_total) VALUES (?,?,?,?,?,?)",
            (return_id, pi["id"], pi["batch_id"], qty,
             pi["purchase_price"], line_total))
    cur.execute(
        "UPDATE purchase_returns SET total_refund = ? WHERE id = ?",
        (total, return_id))
    if total > 0:
        cashbox_row(ts_local, user, "in", "purchase_return", return_id,
                    total)
    audit_row(ts_local, user, "purchase_return", "purchase_returns",
              return_id)
    return {"return_id": return_id, "total_c": r2c(total)}


def do_purchase_return(ts, user, purchase_id, items):
    """مرتجع شراء كامل: توقع النموذج ثم السائق ثم مقارنة وتثبيت."""
    exp_total_c = 0
    for pi_id, qty in items:
        mpi = M.purchase_items[pi_id]
        if qty > mpi["qty"] - mpi["returned"] or \
                qty > M.batches[mpi["batch_id"]]["qty"]:
            check("مرتجع شراء: المولّد اختار كمية غير قابلة للتنفيذ",
                  False, f"pi={pi_id} qty={qty}")
            return False
        exp_total_c += qty * mpi["cost_c"]
    drv = drv_purchase_return(ts, user, purchase_id, items)
    if drv is None:
        check("مرتجع شراء: النموذج قبل والسائق رفض (خلل جسيم)", False,
              f"purchase={purchase_id} items={items}")
        return False
    ok = check("مرتجع شراء: الإجمالي المسترد يطابق النموذج بالقرش",
               drv["total_c"] == exp_total_c,
               f"db={drv['total_c']} model={exp_total_c}")
    if ok:
        for pi_id, qty in items:
            mpi = M.purchase_items[pi_id]
            mpi["returned"] += qty
            M.batches[mpi["batch_id"]]["qty"] -= qty
        M.cash(ts, user, "in", "purchase_return", drv["return_id"],
               exp_total_c)
        STATS["purchase_returns"] += 1
        STATS["purchase_returns_total_c"] += exp_total_c
    return ok


def drv_delete_payment(ts_local, user, payment_id):
    """مرآة customers:deletePayment: حذف الصف وعكس التحصيل
    بحركة خزينة مختومة بجامع الدفعة الأصلي لا بالحاذف."""
    p = cur.execute(
        "SELECT customer_id, amount, created_by FROM customer_payments"
        " WHERE id = ?", (payment_id,)).fetchone()
    if p is None:
        return False
    cur.execute("DELETE FROM customer_payments WHERE id = ?",
                (payment_id,))
    cashbox_row(ts_local, p["created_by"], "out", "customer_payment",
                payment_id, p["amount"], "عكس تحصيل محذوف")
    audit_row(ts_local, user, "customer_payment_delete",
              "customer_payments", payment_id)
    mp = M.payments[payment_id]
    mp[4] = True
    M.customers[p["customer_id"]][1] -= mp[1]
    M.cash(ts_local, p["created_by"], "out", "customer_payment",
           payment_id, mp[1])
    STATS["payments_deleted"] += 1
    return True


# ---------- طلبات العملاء ----------
def drv_request_add(ts_local, user, customer_name, med_id, med_name,
                    qty):
    cur.execute(
        "INSERT INTO customer_requests (customer_name, phone,"
        " medicine_id, medicine_name, quantity, notes, status,"
        " created_at, created_by) VALUES (?,?,?,?,?,NULL,'pending',?,?)",
        (customer_name, "01000000000", med_id, med_name, qty,
         utc_str(ts_local), user),
    )
    rid = cur.lastrowid
    audit_row(ts_local, user, "customer_request_add",
              "customer_requests", rid)
    exp = M.seq["request"] + 1
    check("طلب: رقم الطلب المتوقع يطابق القاعدة", rid == exp,
          f"db={rid} model_next={exp}")
    M.seq["request"] = rid
    M.requests[rid] = {"med": med_id, "status": "pending",
                       "ts_utc": utc_str(ts_local), "qty": qty}
    return rid


def drv_request_set_status(ts_local, user, rid, status):
    r = M.requests[rid]
    if status == "fulfilled":
        cur.execute(
            "UPDATE customer_requests SET status = 'fulfilled',"
            " fulfilled_by = ?, fulfilled_at = ? WHERE id = ?",
            (user, utc_str(ts_local), rid),
        )
    else:
        cur.execute(
            "UPDATE customer_requests SET status = 'cancelled'"
            " WHERE id = ?", (rid,))
    audit_row(ts_local, user,
              "customer_request_fulfill" if status == "fulfilled"
              else "customer_request_cancel",
              "customer_requests", rid)
    r["status"] = status


def drv_request_delete(ts_local, user, rid):
    cur.execute("DELETE FROM customer_requests WHERE id = ?", (rid,))
    audit_row(ts_local, user, "customer_request_delete",
              "customer_requests", rid)
    del M.requests[rid]


# ---------- تعديل دواء (سعر/تعريف) ----------
KEEP = object()


def drv_medicine_update(ts_local, user, mid, new_price_c=KEEP,
                        spb_change=KEEP):
    """مرآة medicines:update في جزأي السعر وتعريف الشريط.
    يرفع Refused عند منع تغيير التعريف (رصيد مفتوح قائم)."""
    existing = cur.execute(
        "SELECT * FROM medicines WHERE id = ?", (mid,)).fetchone()
    if existing is None:
        raise Refused("medicine missing")
    if spb_change is not KEEP:
        if spb_change is not None and (
                not isinstance(spb_change, int)
                or spb_change < 2 or spb_change > 10000):
            raise Refused("invalid strips definition")
        existing_spb = existing["strips_per_box"]
        if existing_spb and spb_change != existing_spb:
            opened = cur.execute(
                "SELECT COALESCE(SUM(strips_remaining), 0) AS s"
                " FROM opened_stock WHERE medicine_id = ?",
                (mid,)).fetchone()["s"]
            if opened > 0:
                raise Refused("opened stock remains")
    price = existing["selling_price"] if new_price_c is KEEP \
        else new_price_c / 100
    cur.execute(
        "UPDATE medicines SET selling_price = ? WHERE id = ?",
        (price, mid))
    if spb_change is not KEEP:
        cur.execute(
            "UPDATE medicines SET strips_per_box = ? WHERE id = ?",
            (spb_change, mid))
    audit_row(ts_local, user, "medicine_update", "medicines", mid)
    if new_price_c is not KEEP:
        M.meds[mid]["price_c"] = new_price_c
    if spb_change is not KEEP:
        M.meds[mid]["spb"] = spb_change
    return True


# ------------------------------------------------------------------
# مرايا التقارير: SQL الإنتاج الحالي بعينه مع حدود تواريخ المحاكاة
# ------------------------------------------------------------------
def profit_report_range(date_from, date_to):
    def agg(sql):
        return cur.execute(sql, (date_from, date_to)).fetchone()[0] or 0.0
    gross = agg("""
        SELECT COALESCE(SUM(si.line_total), 0)
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        WHERE date(s.created_at, 'localtime') BETWEEN ? AND ?""")
    cost = agg("""
        SELECT COALESCE(SUM(
          COALESCE(bc.batch_cost, 0) + COALESCE(oc.opened_cost, 0)
          + CASE WHEN bc.batch_cost IS NULL AND oc.opened_cost IS NULL
                 THEN si.quantity * COALESCE(si.unit_cost, 0) ELSE 0 END
        ), 0)
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        LEFT JOIN (
          SELECT sale_item_id, SUM(quantity * unit_cost) AS batch_cost
          FROM sale_item_batches GROUP BY sale_item_id
        ) bc ON bc.sale_item_id = si.id
        LEFT JOIN (
          SELECT sale_item_id, SUM(total_cost) AS opened_cost
          FROM sale_item_opened GROUP BY sale_item_id
        ) oc ON oc.sale_item_id = si.id
        WHERE date(s.created_at, 'localtime') BETWEEN ? AND ?""")
    discounts = agg("""
        SELECT COALESCE(SUM(discount), 0) FROM sales
        WHERE date(created_at, 'localtime') BETWEEN ? AND ?""")
    returns = agg("""
        SELECT COALESCE(SUM(sri.line_total), 0)
        FROM sale_return_items sri
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE date(sr.created_at, 'localtime') BETWEEN ? AND ?""")
    return_cost = agg("""
        SELECT COALESCE(SUM(
          COALESCE(bc.batch_cost, 0) + COALESCE(oc.opened_cost, 0)
        ), 0)
        FROM sale_return_items sri
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        LEFT JOIN (
          SELECT sale_return_item_id,
                 SUM(quantity * unit_cost) AS batch_cost
          FROM sale_return_item_batches GROUP BY sale_return_item_id
        ) bc ON bc.sale_return_item_id = sri.id
        LEFT JOIN (
          SELECT sale_return_item_id, SUM(total_cost) AS opened_cost
          FROM sale_return_item_opened GROUP BY sale_return_item_id
        ) oc ON oc.sale_return_item_id = sri.id
        WHERE date(sr.created_at, 'localtime') BETWEEN ? AND ?""")
    expenses = agg("""
        SELECT COALESCE(SUM(
          CASE WHEN direction = 'out' THEN amount ELSE -amount END
        ), 0)
        FROM cashbox_transactions
        WHERE source IN ('expense', 'expense_reversal',
                         'expense_adjustment')
          AND date(created_at, 'localtime') BETWEEN ? AND ?""")
    adj_rows = cur.execute("""
        SELECT ic.difference,
               CASE WHEN ic.unit = 1 THEN os.box_cost_cents * 1.0
                          / os.strips_total / 100.0
                    ELSE b.purchase_price END AS unit_cost
        FROM inventory_counts ic
        LEFT JOIN batches b ON b.id = ic.batch_id
        LEFT JOIN opened_stock os ON os.id = ic.opened_id
        WHERE date(ic.created_at, 'localtime') BETWEEN ? AND ?""",
        (date_from, date_to)).fetchall()
    adjustments = sum(r[0] * r[1] for r in adj_rows)
    net_revenue = gross - discounts - returns
    gross_profit = net_revenue - (cost - return_cost)
    net_profit = gross_profit - expenses + adjustments
    return {"net_revenue": net_revenue, "cost": cost,
            "gross_profit": gross_profit, "expenses": expenses,
            "adjustments": adjustments, "net_profit": net_profit,
            "returns": returns, "return_cost": return_cost}


def shift_summary_quick(start_utc, end_utc, user_id):
    """قياس أداء فقط (استعلام خفيف على فهارس الوردية) — التحقق
    المنطقي من ملخص الوردية يتم بمرآة shift_summary_db الوفية
    أدناه بصيغة reports:shiftSummary الحالية حرفيًا."""
    row = cur.execute("""
        SELECT
          (SELECT COALESCE(SUM(paid_cash), 0) FROM sales
           WHERE created_by = ? AND created_at >= ? AND created_at < ?)
          - (SELECT COALESCE(SUM(cash_refund), 0) FROM sale_returns
             WHERE created_by = ? AND created_at >= ?
               AND created_at < ?) AS sales_cash,
          (SELECT COALESCE(SUM(amount), 0) FROM customer_payments
           WHERE created_by = ? AND created_at >= ?
             AND created_at < ?) AS collections,
          (SELECT COALESCE(SUM(amount), 0) FROM expenses
           WHERE created_by = ? AND created_at >= ?
             AND created_at < ?) AS expenses
        """, (user_id, start_utc, end_utc) * 4).fetchone()
    return {"sales_cash": r2c(row[0]), "collections": r2c(row[1]),
            "expenses": r2c(row[2]),
            "expected": r2c(row[0]) + r2c(row[1]) - r2c(row[2])}


def requests_list_db(day):
    """مرآة requests:list باستبدال تاريخ اليوم بتاريخ المحاكاة."""
    rows = cur.execute("""
        SELECT cr.id, cr.medicine_id,
          CASE
            WHEN cr.medicine_id IS NULL THEN NULL
            WHEN m.strips_per_box IS NOT NULL THEN
              (SELECT COALESCE(SUM(quantity), 0) FROM batches
               WHERE medicine_id = cr.medicine_id AND quantity > 0
                 AND date(expiry_date) >= date(?)) * m.strips_per_box
              + (SELECT COALESCE(SUM(strips_remaining), 0)
                 FROM opened_stock
                 WHERE medicine_id = cr.medicine_id
                   AND strips_remaining > 0
                   AND date(expiry_date) >= date(?))
            ELSE
              (SELECT COALESCE(SUM(quantity), 0) FROM batches
               WHERE medicine_id = cr.medicine_id AND quantity > 0
                 AND date(expiry_date) >= date(?))
          END AS available_quantity
        FROM customer_requests cr
        LEFT JOIN medicines m ON m.id = cr.medicine_id
        ORDER BY CASE cr.status WHEN 'pending' THEN 0
                 WHEN 'fulfilled' THEN 1 ELSE 2 END,
                 cr.created_at DESC, cr.id DESC
        """, (day.isoformat(),) * 3).fetchall()
    return {r["id"]: r["available_quantity"] for r in rows}


def customer_balance_db(cid):
    bal = cur.execute(
        """
        SELECT COALESCE((SELECT SUM(deferred_amount) FROM sales
                         WHERE customer_id = ?), 0)
             - COALESCE((SELECT SUM(amount) FROM customer_payments
                         WHERE customer_id = ?), 0)
             - COALESCE((SELECT SUM(sr.deferred_credit)
                         FROM sale_returns sr
                         JOIN sales s ON s.id = sr.sale_id
                         WHERE s.customer_id = ?), 0) AS balance
        """, (cid, cid, cid)).fetchone()["balance"]
    return r2c(bal)


# ---------- ملخص الوردية: مرآة وفية لـ reports:shiftSummary ----------
def _iso_z(local_dt):
    """صيغة toISOString في الإنتاج: UTC بميللي ثانية وZ."""
    return utc_str(local_dt).replace(" ", "T") + ".000Z"


def shift_summary_db(user_id, from_local, to_local):
    """SQL الإنتاج حرفيًا: حدود datetime() شاملة الطرفين."""
    from_iso, to_iso = _iso_z(from_local), _iso_z(to_local)
    sales = cur.execute(
        """SELECT COUNT(*), COALESCE(SUM(s.total), 0) FROM sales s
           WHERE s.created_by = ? AND datetime(s.created_at)
             >= datetime(?) AND datetime(s.created_at) <= datetime(?)""",
        (user_id, from_iso, to_iso)).fetchone()
    returns = cur.execute(
        """SELECT COUNT(*) FROM sale_returns sr
           WHERE sr.created_by = ? AND datetime(sr.created_at)
             >= datetime(?) AND datetime(sr.created_at)
             <= datetime(?)""",
        (user_id, from_iso, to_iso)).fetchone()
    payments = cur.execute(
        """SELECT COUNT(*), COALESCE(SUM(cp.amount), 0)
           FROM customer_payments cp
           WHERE cp.created_by = ? AND datetime(cp.created_at)
             >= datetime(?) AND datetime(cp.created_at)
             <= datetime(?)""",
        (user_id, from_iso, to_iso)).fetchone()
    rows = cur.execute(
        """SELECT ct.source, ct.direction, COUNT(*),
                  COALESCE(SUM(ct.amount), 0)
           FROM cashbox_transactions ct
           WHERE ct.created_by = ? AND datetime(ct.created_at)
             >= datetime(?) AND datetime(ct.created_at)
             <= datetime(?)
           GROUP BY ct.source, ct.direction""",
        (user_id, from_iso, to_iso)).fetchall()
    unattr = cur.execute(
        """SELECT COUNT(*) FROM cashbox_transactions ct
           WHERE ct.created_by IS NULL AND datetime(ct.created_at)
             >= datetime(?) AND datetime(ct.created_at)
             <= datetime(?)""",
        (from_iso, to_iso)).fetchone()
    return {"sales": sales, "returns": returns, "payments": payments,
            "rows": rows, "unattr": unattr[0]}


def model_shift(user_id, from_local, to_local):
    """توقع النموذج لنفس النافذة (شاملة الطرفين كالإنتاج)."""
    f, t = utc_str(from_local), utc_str(to_local)
    sales = [s for s in M.sales.values()
             if s["user"] == user_id and f <= s["ts_utc"] <= t]
    rets = [r for r in M.returns_full.values()
            if r["user"] == user_id and f <= r["ts_utc"] <= t]
    pays = [p for p in M.payments.values()
            if p[3] == user_id and not p[4] and f <= p[2] <= t]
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
    return {"sales_count": len(sales),
            "sales_total_c": sum(s["net_c"] for s in sales),
            "returns_count": len(rets),
            "returns_cash_c": sum(r["cash_c"] for r in rets),
            "payments_count": len(pays),
            "payments_total_c": sum(p[1] for p in pays),
            "cb": cb, "in_c": tin, "out_c": tout}


def compare_shift(tag, user_id, from_local, to_local):
    db = shift_summary_db(user_id, from_local, to_local)
    md = model_shift(user_id, from_local, to_local)
    ok = True
    ok &= check(f"{tag}: مبيعات",
                db["sales"][0] == md["sales_count"]
                and r2c(db["sales"][1]) == md["sales_total_c"],
                f"db={db['sales']} model={md['sales_count']}/"
                f"{md['sales_total_c']}")
    ok &= check(f"{tag}: مرتجعات", db["returns"][0] == md["returns_count"],
                f"db={db['returns'][0]} model={md['returns_count']}")
    ok &= check(f"{tag}: دفعات",
                db["payments"][0] == md["payments_count"]
                and r2c(db["payments"][1]) == md["payments_total_c"],
                f"db={db['payments']} model={md['payments_count']}/"
                f"{md['payments_total_c']}")
    db_cb = {(r[0], r[1]): (r[2], r2c(r[3])) for r in db["rows"]}
    ok &= check(f"{tag}: حركات الدرج مجمعة", db_cb == md["cb"],
                f"db={db_cb} model={md['cb']}")
    ret_cash = db_cb.get(("sale_return", "out"), (0, 0))[1]
    ok &= check(f"{tag}: نقد المرتجعات", ret_cash == md["returns_cash_c"],
                f"db={ret_cash} model={md['returns_cash_c']}")
    tin = sum(v[1] for (s, d), v in db_cb.items() if d == "in")
    tout = sum(v[1] for (s, d), v in db_cb.items() if d == "out")
    ok &= check(f"{tag}: صافي الدرج المتوقع",
                tin - tout == md["in_c"] - md["out_c"],
                f"db={tin - tout} model={md['in_c'] - md['out_c']}")
    ok &= check(f"{tag}: حركات بلا منفذ = 0", db["unattr"] == 0,
                f"db={db['unattr']}")
    return ok


# سجل جلسات الورديات: (user, from_local, to_local, label أو None)
SHIFT_REGISTRY = []


def register_day_shifts(d):
    SHIFT_REGISTRY.append((2, datetime(d.year, d.month, d.day, 8),
                           datetime(d.year, d.month, d.day, 16), None))
    nxt = d + timedelta(days=1)
    SHIFT_REGISTRY.append((3, datetime(d.year, d.month, d.day, 16),
                           datetime(nxt.year, nxt.month, nxt.day, 2),
                           None))


# ---------- كشوف حسابات العملاء ----------
def statement_db(customer_id):
    """customers:getStatement — نقل حرفي لخوارزمية الدمج
    والرصيد الجاري في الإنتاج."""
    sales = cur.execute(
        "SELECT id, total, discount, paid_cash, paid_card,"
        " deferred_amount, created_at FROM sales"
        " WHERE customer_id = ? ORDER BY created_at ASC, id ASC",
        (customer_id,)).fetchall()
    payments = cur.execute(
        "SELECT id, amount, notes, created_at FROM customer_payments"
        " WHERE customer_id = ? ORDER BY created_at ASC, id ASC",
        (customer_id,)).fetchall()
    returns = cur.execute(
        """SELECT sr.id, sr.sale_id, sr.total_refund,
                  sr.deferred_credit, sr.created_at
           FROM sale_returns sr JOIN sales s ON s.id = sr.sale_id
           WHERE s.customer_id = ? ORDER BY sr.id ASC""",
        (customer_id,)).fetchall()
    entries = []
    for s in sales:
        entries.append({"type": "sale", "id": s[0],
                        "created_at": s[6], "amount": s[5]})
    for r in returns:
        entries.append({"type": "return", "id": r[0],
                        "created_at": r[4], "amount": r[3]})
    for p in payments:
        entries.append({"type": "payment", "id": p[0],
                        "created_at": p[3], "amount": p[1]})
    rank = {"sale": 0, "return": 1, "payment": 2}
    entries.sort(key=lambda e: (e["created_at"], rank[e["type"]],
                                e["id"]))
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


def compare_statements(tag):
    bad = []
    for cid in M.customers:
        entries, bal, totals = statement_db(cid)
        m_entries = M.model_statement(cid)
        exp_totals = (
            sum(s["def_c"] for s in M.sales.values()
                if s["customer_id"] == cid),
            sum(p[1] for p in M.payments.values()
                if p[0] == cid and not p[4]),
            sum(r["def_c"] for r in M.returns_full.values()
                if M.sales[r["sale_id"]]["customer_id"] == cid))
        if r2c(bal) != M.customer_balance_c(cid) \
                or len(entries) != len(m_entries) \
                or any(e["id"] != mid or r2c(e["balance_after"]) != b
                       for e, (mid, b) in zip(entries, m_entries)) \
                or (r2c(totals["deferred"]), r2c(totals["paid"]),
                    r2c(totals["credits"])) != exp_totals:
            bad.append(cid)
    return check(f"{tag}: كشوف حسابات كل العملاء (جارٍ ونهائي"
                 f" ومجاميع)", not bad, f"bad={bad[:5]}")


# ---------- الأكثر مبيعًا وبطاقات الحركة (SQL الإنتاج، كل الفترات) ----------
def top_medicines_db():
    """reports:topMedicines بلا مرشح فترة (periodFilter يعود
    فارغًا لأي فترة غير معروفة) وبلا حد LIMIT — الاستعلام نفسه
    وإنما لُفع الحد لغرض التحقق الشامل من كل دواء."""
    return cur.execute("""
        SELECT m.id,
          COALESCE(sold.sold_qty, 0) - COALESCE(ret.returned_qty, 0),
          COALESCE(sold.revenue, 0) - COALESCE(ret.revenue, 0),
          (COALESCE(sold_cost.cost, 0)
            + COALESCE(sold_opened_cost.cost, 0))
          - (COALESCE(ret_cost.cost, 0)
            + COALESCE(ret_opened_cost.cost, 0)),
          (COALESCE(sold.revenue, 0) - COALESCE(ret.revenue, 0))
          - ((COALESCE(sold_cost.cost, 0)
              + COALESCE(sold_opened_cost.cost, 0))
             - (COALESCE(ret_cost.cost, 0)
                + COALESCE(ret_opened_cost.cost, 0)))
        FROM medicines m
        LEFT JOIN (
          SELECT si.medicine_id AS medicine_id,
            SUM(si.quantity * CASE WHEN si.unit = 1 THEN 1
              ELSE COALESCE(med.strips_per_box, 1) END) AS sold_qty,
            SUM(si.line_total * s.total / NULLIF((
              SELECT SUM(si2.line_total) FROM sale_items si2
              WHERE si2.sale_id = si.sale_id), 0)) AS revenue
          FROM sale_items si JOIN sales s ON s.id = si.sale_id
          JOIN medicines med ON med.id = si.medicine_id
          GROUP BY si.medicine_id) sold ON sold.medicine_id = m.id
        LEFT JOIN (
          SELECT si.medicine_id AS medicine_id,
            SUM(sib.quantity * sib.unit_cost) AS cost
          FROM sale_item_batches sib
          JOIN sale_items si ON si.id = sib.sale_item_id
          JOIN sales s ON s.id = si.sale_id
          GROUP BY si.medicine_id) sold_cost
          ON sold_cost.medicine_id = m.id
        LEFT JOIN (
          SELECT si.medicine_id AS medicine_id,
            SUM(sio.total_cost) AS cost
          FROM sale_item_opened sio
          JOIN sale_items si ON si.id = sio.sale_item_id
          JOIN sales s ON s.id = si.sale_id
          GROUP BY si.medicine_id) sold_opened_cost
          ON sold_opened_cost.medicine_id = m.id
        LEFT JOIN (
          SELECT si.medicine_id AS medicine_id,
            SUM(sri.quantity * CASE WHEN si.unit = 1 THEN 1
              ELSE COALESCE(med.strips_per_box, 1) END)
              AS returned_qty,
            SUM(sri.line_total) AS revenue
          FROM sale_return_items sri
          JOIN sale_items si ON si.id = sri.sale_item_id
          JOIN medicines med ON med.id = si.medicine_id
          JOIN sale_returns sr ON sr.id = sri.sale_return_id
          GROUP BY si.medicine_id) ret ON ret.medicine_id = m.id
        LEFT JOIN (
          SELECT si.medicine_id AS medicine_id,
            SUM(srib.quantity * srib.unit_cost) AS cost
          FROM sale_return_item_batches srib
          JOIN sale_return_items sri
            ON sri.id = srib.sale_return_item_id
          JOIN sale_items si ON si.id = sri.sale_item_id
          JOIN sale_returns sr ON sr.id = sri.sale_return_id
          GROUP BY si.medicine_id) ret_cost
          ON ret_cost.medicine_id = m.id
        LEFT JOIN (
          SELECT si.medicine_id AS medicine_id,
            SUM(srio.total_cost) AS cost
          FROM sale_return_item_opened srio
          JOIN sale_return_items sri
            ON sri.id = srio.sale_return_item_id
          JOIN sale_items si ON si.id = sri.sale_item_id
          JOIN sale_returns sr ON sr.id = sri.sale_return_id
          GROUP BY si.medicine_id) ret_opened_cost
          ON ret_opened_cost.medicine_id = m.id
        WHERE COALESCE(sold.sold_qty, 0) > 0
          OR COALESCE(ret.returned_qty, 0) > 0
        """).fetchall()


def compare_top_medicines(tag):
    rows = top_medicines_db()
    replay = M.med_replay_all()
    bad = []
    seen = set()
    for mid, net_qty, revenue, cost, profit in rows:
        seen.add(mid)
        a = replay.get(mid)
        if a is None:
            bad.append((mid, "غير موجود بالنموذج"))
            continue
        exp_rev_c = exact_round_frac(a["rev"] - a["ret_val_c"])
        exp_cost_c = a["cost_c"] - a["ret_cost_c"]
        if net_qty != a["sold_qty"] - a["ret_qty"] \
                or r2c(revenue) != exp_rev_c \
                or r2c(cost) != exp_cost_c \
                or r2c(profit) != exp_rev_c - exp_cost_c:
            bad.append((mid, net_qty, revenue,
                        a["sold_qty"] - a["ret_qty"], exp_rev_c / 100))
    missing = [mid for mid, a in replay.items()
               if (a["sold_qty"] or a["ret_qty"]) and mid not in seen]
    return check(f"{tag}: الأكثر مبيعًا لكل دواء (كمية بوحدة"
                 f" الشريط وإيراد وربح)", not bad and not missing,
                 f"bad={bad[:4]} missing={missing[:4]}")


def movement_db(mid, day):
    """reports:medicineMovement بلا مرشح فترة، مع استبدال
    date('now','localtime') بتاريخ المحاكاة (موثق في الترويسة)."""
    d = day.isoformat()
    row = cur.execute("""
        SELECT
          (SELECT COALESCE(SUM(pi.quantity), 0) FROM purchase_items pi
           JOIN purchases p ON p.id = pi.purchase_id
           WHERE pi.medicine_id = ?),
          (SELECT COALESCE(SUM(pi.quantity * pi.purchase_price), 0)
           FROM purchase_items pi
           JOIN purchases p ON p.id = pi.purchase_id
           WHERE pi.medicine_id = ?),
          (SELECT COALESCE(SUM(si.quantity), 0) FROM sale_items si
           JOIN sales s ON s.id = si.sale_id
           WHERE si.medicine_id = ?),
          (SELECT COALESCE(SUM(si.line_total * s.total / NULLIF((
             SELECT SUM(si2.line_total) FROM sale_items si2
             WHERE si2.sale_id = si.sale_id), 0)), 0)
           FROM sale_items si JOIN sales s ON s.id = si.sale_id
           WHERE si.medicine_id = ?),
          (SELECT COALESCE(SUM(sri.quantity), 0)
           FROM sale_return_items sri
           JOIN sale_items si ON si.id = sri.sale_item_id
           JOIN sale_returns sr ON sr.id = sri.sale_return_id
           WHERE si.medicine_id = ?),
          (SELECT COALESCE(SUM(sri.line_total), 0)
           FROM sale_return_items sri
           JOIN sale_items si ON si.id = sri.sale_item_id
           JOIN sale_returns sr ON sr.id = sri.sale_return_id
           WHERE si.medicine_id = ?),
          (SELECT COALESCE(SUM(pri.quantity), 0)
           FROM purchase_return_items pri
           JOIN purchase_returns pr ON pr.id = pri.purchase_return_id
           JOIN purchase_items pi ON pi.id = pri.purchase_item_id
           WHERE pi.medicine_id = ?),
          (SELECT COALESCE(SUM(ic.difference), 0)
           FROM inventory_counts ic WHERE ic.medicine_id = ?),
          (SELECT COALESCE(SUM(b.quantity), 0) FROM batches b
           WHERE b.medicine_id = ? AND b.quantity > 0
             AND date(b.expiry_date) >= date(?)),
          (SELECT COALESCE(SUM(b.quantity), 0) FROM batches b
           WHERE b.medicine_id = ? AND b.quantity > 0
             AND date(b.expiry_date) < date(?))
        """, (mid,) * 8 + (mid, d, mid, d)).fetchone()
    opened = cur.execute("""
        SELECT
          COALESCE(SUM(CASE WHEN date(expiry_date) >= date(?)
            THEN strips_remaining ELSE 0 END), 0),
          COALESCE(SUM(CASE WHEN date(expiry_date) < date(?)
            THEN strips_remaining ELSE 0 END), 0)
        FROM opened_stock
        WHERE medicine_id = ? AND strips_remaining > 0
        """, (d, d, mid)).fetchone()
    split = cur.execute("""
        SELECT
          (SELECT COALESCE(SUM(si.quantity), 0) FROM sale_items si
           JOIN sales s ON s.id = si.sale_id
           WHERE si.medicine_id = ? AND si.unit = 0),
          (SELECT COALESCE(SUM(si.quantity), 0) FROM sale_items si
           JOIN sales s ON s.id = si.sale_id
           WHERE si.medicine_id = ? AND si.unit = 1),
          (SELECT COALESCE(SUM(sri.quantity), 0)
           FROM sale_return_items sri
           JOIN sale_items si ON si.id = sri.sale_item_id
           JOIN sale_returns sr ON sr.id = sri.sale_return_id
           WHERE si.medicine_id = ? AND si.unit = 0),
          (SELECT COALESCE(SUM(sri.quantity), 0)
           FROM sale_return_items sri
           JOIN sale_items si ON si.id = sri.sale_item_id
           JOIN sale_returns sr ON sr.id = sri.sale_return_id
           WHERE si.medicine_id = ? AND si.unit = 1),
          (SELECT COALESCE(SUM(ic.difference), 0)
           FROM inventory_counts ic
           WHERE ic.medicine_id = ? AND ic.unit = 1)
        """, (mid,) * 5).fetchone()
    spb = M.meds[mid]["spb"]
    total_strips = row[8] * spb + opened[0] if spb else None
    return {
        "purchased_qty": row[0], "purchase_cost": row[1],
        "sold_qty": row[2], "revenue": row[3] - row[5],
        "returns_value": row[5], "sales_returned_qty": row[4],
        "purchase_returned_qty": row[6], "adjustments_net": row[7],
        "current_stock": row[8], "expired_stock": row[9],
        "opened_stock": opened[0], "expired_opened_stock": opened[1],
        "sold_boxes_qty": split[0], "sold_strips_qty": split[1],
        "returned_boxes_qty": split[2],
        "returned_strips_qty": split[3],
        "strip_adjustments_net": split[4],
        "current_boxes": None if total_strips is None
            else total_strips // spb,
        "current_strips": None if total_strips is None
            else total_strips % spb}


def compare_movement_sample(tag, day, mids):
    replay = M.med_replay_all()
    bad = []
    for mid in mids:
        mv = movement_db(mid, day)
        a = replay.get(mid, {"sold_raw": 0, "ret_raw": 0,
                             "rev": Fraction(0), "ret_val_c": 0,
                             "sold_boxes": 0, "sold_strips": 0,
                             "ret_boxes": 0, "ret_strips": 0})
        pur = [p for p in M.purchase_items.values()
               if p["med"] == mid]
        exp = {
            "purchased_qty": sum(p["qty"] for p in pur),
            "purchase_cost": sum(p["qty"] * p["cost_c"]
                                 for p in pur) / 100,
            "sold_qty": a["sold_raw"],
            "revenue": (exact_round_frac(a["rev"] - a["ret_val_c"])
                        ) / 100,
            "returns_value": a["ret_val_c"] / 100,
            "sales_returned_qty": a["ret_raw"],
            "purchase_returned_qty": sum(p["returned"] for p in pur),
            "adjustments_net": sum(d for m, _u, d in M.counts_log
                                   if m == mid),
            "current_stock": sum(
                b["qty"] for b in M.batches.values()
                if b["med"] == mid and b["qty"] > 0
                and b["expiry"] >= day),
            "expired_stock": sum(
                b["qty"] for b in M.batches.values()
                if b["med"] == mid and b["qty"] > 0
                and b["expiry"] < day),
            "opened_stock": sum(
                l["remaining"] for l in M.lots.values()
                if l["med"] == mid and l["remaining"] > 0
                and l["expiry"] >= day),
            "expired_opened_stock": sum(
                l["remaining"] for l in M.lots.values()
                if l["med"] == mid and l["remaining"] > 0
                and l["expiry"] < day),
            "sold_boxes_qty": a["sold_boxes"],
            "sold_strips_qty": a["sold_strips"],
            "returned_boxes_qty": a["ret_boxes"],
            "returned_strips_qty": a["ret_strips"],
            "strip_adjustments_net": sum(
                d for m, u, d in M.counts_log if m == mid and u == 1),
        }
        spb = M.meds[mid]["spb"]
        if spb:
            tot = exp["current_stock"] * spb + exp["opened_stock"]
            exp["current_boxes"] = tot // spb
            exp["current_strips"] = tot % spb
        else:
            exp["current_boxes"] = None
            exp["current_strips"] = None
        for key, want in exp.items():
            got = mv[key]
            if isinstance(want, float):
                if r2c(got) != r2c(want):
                    bad.append((mid, key, got, want))
            elif got != want:
                bad.append((mid, key, got, want))
    return check(f"{tag}: بطاقات حركة عيّنة أدوية بكل حقولها",
                 not bad, f"bad={bad[:5]}")


def month_end_compare(day):
    tag = f"نهاية شهر {day.isoformat()}"
    # 1) كميات التشغيلات كلها
    db_batches = {r[0]: r[1] for r in cur.execute(
        "SELECT id, quantity FROM batches")}
    ok = check(f"{tag}: كميات كل التشغيلات تطابق النموذج",
               db_batches == {bid: b["qty"]
                              for bid, b in M.batches.items()},
               f"db={len(db_batches)} model={len(M.batches)}")
    # 2) دفعات الفرط: بقاء وتكلفة خارجة وسلامة كل دفعة
    db_lots = {r[0]: (r[1], r[2], r[3], r[4], r[5]) for r in cur.execute(
        "SELECT id, strips_remaining, cost_out_cents, strips_total,"
        " box_cost_cents, medicine_id FROM opened_stock")}
    m_lots = {oid: (l["remaining"], l["cost_out_c"], l["total"],
                    l["box_cost_c"], l["med"])
              for oid, l in M.lots.items()}
    ok &= check(f"{tag}: دفعات الفرط (بقاء/تكلفة/تعريف) تطابق النموذج",
                db_lots == m_lots,
                f"db={len(db_lots)} model={len(m_lots)}")
    bad_lots = [oid for oid, (rem, co, tot, bc, _m) in db_lots.items()
                if rem < 0 or rem > tot or co < 0 or co > bc
                or (rem == 0 and co != bc) or (rem == tot and co != 0)]
    ok &= check(f"{tag}: سلامة كل دفعة فرط (لا سالب، التكلفة تُغلق"
                f" عند النفاد)", bad_lots == [],
                f"bad={bad_lots[:5]}")
    # 3) مخزون كل دواء بالأشرطة (مختوم × التعريف + مفتوح)
    db_stock = {}
    for r in cur.execute(
            "SELECT id, strips_per_box FROM medicines"):
        mid, spb = r[0], r[1]
        sealed = sum(b["qty"] for b in M.batches.values()
                     if b["med"] == mid)
        if spb:
            db_stock[mid] = sealed * spb + sum(
                l["remaining"] for l in M.lots.values()
                if l["med"] == mid)
    db_stock_db = {}
    for r in cur.execute("""
            SELECT m.id,
              (SELECT COALESCE(SUM(quantity), 0) FROM batches
               WHERE medicine_id = m.id) * m.strips_per_box
              + (SELECT COALESCE(SUM(strips_remaining), 0)
                 FROM opened_stock WHERE medicine_id = m.id)
            FROM medicines m WHERE m.strips_per_box IS NOT NULL"""):
        db_stock_db[r[0]] = r[1]
    ok &= check(f"{tag}: مخزون الأشرطة لكل دواء معرّف يطابق النموذج",
                db_stock_db == db_stock,
                f"db={len(db_stock_db)} model={len(db_stock)}")
    # 4) الخزينة
    cash_db = cur.execute(
        "SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount"
        " ELSE -amount END), 0) FROM cashbox_transactions"
    ).fetchone()[0]
    ok &= check(f"{tag}: رصيد الخزينة يطابق النموذج بالقرش",
                r2c(cash_db) == M.cash_c,
                f"db={r2c(cash_db)} model={M.cash_c}")
    # 5) أرصدة كل العملاء
    bad_cust = [cid for cid in M.customers
                if customer_balance_db(cid) != M.customer_balance_c(cid)]
    ok &= check(f"{tag}: أرصدة كل العملاء تطابق النموذج",
                bad_cust == [], f"bad={bad_cust[:5]}")
    # 6) ربح الشهر
    rep = profit_report_range(day.replace(day=1).isoformat(),
                              day.isoformat())
    exp = M.expected_report(day.year, day.month)
    tol = 51  # نصف قرش: تسويات فرط الجرد قد تحمل كسور قرش محسوبة
    ok &= check(f"{tag}: صافي ربح الشهر يطابق النموذج",
                abs(r2c(rep["net_profit"]) - exp["net_profit_c"]) <= tol
                and abs(r2c(rep["net_revenue"])
                        - exp["net_revenue_c"]) <= 1
                and abs(r2c(rep["cost"]) - exp["cost_c"]) <= 1,
                f"db_profit={r2c(rep['net_profit'])} "
                f"model={exp['net_profit_c']} "
                f"db_rev={r2c(rep['net_revenue'])} "
                f"model_rev={exp['net_revenue_c']}")
    # 7) الطلبات: الحالة والتوفر
    ok &= check_requests(day, tag)
    # 8) اتساق تقسيم المرتجعات المخزّن
    bad_split = cur.execute("""
        SELECT COUNT(*) FROM sale_returns
        WHERE ABS(total_refund - (cash_refund + card_refund
              + deferred_credit)) > 0.005""").fetchone()[0]
    ok &= check(f"{tag}: تقسيم كل مرتجع مخزّن متسق (نقدي+بطاقة+آجل"
                f" = الإجمالي)", bad_split == 0, f"bad={bad_split}")
    return ok


def check_requests(day, tag):
    db_reqs = {r[0]: (r[1], r[2]) for r in cur.execute(
        "SELECT id, medicine_id, status FROM customer_requests")}
    m_reqs = {rid: (r["med"], r["status"])
              for rid, r in M.requests.items()}
    ok = check(f"{tag}: مجموعة الطلبات وحالاتها تطابق النموذج",
               db_reqs == m_reqs,
               f"db={len(db_reqs)} model={len(m_reqs)}")
    avail_db = requests_list_db(day)
    bad = []
    for rid, r in M.requests.items():
        exp = M.request_availability(r["med"], day) \
            if r["med"] else None
        if avail_db.get(rid) != exp:
            bad.append((rid, avail_db.get(rid), exp))
    ok &= check(f"{tag}: مؤشر توفر كل طلب صادق مقابل مخزون النموذج",
                bad == [], f"bad={bad[:5]}")
    return ok


SUBCENT_COLS = [
    ("sales", "total"), ("sales", "discount"), ("sales", "paid_cash"),
    ("sales", "paid_card"), ("sales", "deferred_amount"),
    ("sale_items", "unit_price"), ("sale_items", "line_total"),
    ("sale_item_batches", "unit_cost"),
    ("sale_item_opened", "total_cost"),
    ("sale_returns", "total_refund"), ("sale_returns", "cash_refund"),
    ("sale_returns", "card_refund"),
    ("sale_returns", "deferred_credit"),
    ("sale_return_items", "unit_price"),
    ("sale_return_items", "line_total"),
    ("sale_return_item_batches", "unit_cost"),
    ("sale_return_item_opened", "total_cost"),
    ("batches", "purchase_price"), ("batches", "selling_price"),
    ("purchase_items", "purchase_price"),
    ("purchase_items", "selling_price"), ("purchases", "total"),
    ("expenses", "amount"), ("customer_payments", "amount"),
    ("cashbox_transactions", "amount"), ("medicines", "selling_price"),
]


def year_end_compare(day):
    tag = f"نهاية سنة {day.year}"
    ok = month_end_compare(day)
    rep = profit_report_range(f"{day.year}-01-01", day.isoformat())
    exp = M.expected_report(day.year)
    ok &= check(f"{tag}: صافي ربح السنة الكاملة يطابق النموذج",
                abs(r2c(rep["net_profit"]) - exp["net_profit_c"]) <= 51
                and abs(r2c(rep["net_revenue"])
                        - exp["net_revenue_c"]) <= 1
                and abs(r2c(rep["cost"]) - exp["cost_c"]) <= 1,
                f"db={r2c(rep['net_profit'])} "
                f"model={exp['net_profit_c']}")
    # كشوف الحساب والأكثر مبيعًا وبطاقات الحركة: كل مسارات
    # التقارير بصيغ الإنتاج الحالية مقابل إعادة بناء النموذج
    ok &= compare_statements(tag)
    ok &= compare_top_medicines(tag)
    sample = sorted(set([1, 2, 3, 4, 5, 6, 7, 8, EXP_MED]
                        + R.sample(range(1, N_MEDS + 1), 8)))
    ok &= compare_movement_sample(tag, day, sample)
    # ملخصات ورديات: جلسة 31 ديسمبر الصباحية حتميًا + عيّنة من
    # جلسات السنة المنتهية بنوافذ الإنتاج الشاملة الطرفين
    ok &= compare_shift(f"{tag}: وردية 31 ديسمبر الصباحية", 2,
                        datetime(day.year, 12, 31, 8, 0),
                        datetime(day.year, 12, 31, 16, 0))
    year_sessions = [s for s in SHIFT_REGISTRY
                     if s[2].year == day.year]
    for uid, f_local, t_local, _label in \
            R.sample(year_sessions, min(10, len(year_sessions))):
        ok &= compare_shift(f"{tag}: وردية عيّنة {f_local.date()}",
                            uid, f_local, t_local)
    # مجاميع مرتجعات الشراء المخزّنة مقابل النموذج
    db_pr = cur.execute(
        "SELECT COALESCE(SUM(total_refund), 0) FROM purchase_returns"
    ).fetchone()[0]
    ok &= check(f"{tag}: إجمالي مرتجعات الشراء يطابق النموذج",
                r2c(db_pr) == STATS["purchase_returns_total_c"],
                f"db={r2c(db_pr)} "
                f"model={STATS['purchase_returns_total_c']}")
    # لا بيع من مخزون منتهٍ أبدًا (تشغيلات ودفعات)
    bad_exp = cur.execute("""
        SELECT COUNT(*) FROM sale_item_batches sib
        JOIN sale_items si ON si.id = sib.sale_item_id
        JOIN sales s ON s.id = si.sale_id
        JOIN batches b ON b.id = sib.batch_id
        WHERE date(b.expiry_date) < date(s.created_at, 'localtime')
        """).fetchone()[0]
    bad_exp_o = cur.execute("""
        SELECT COUNT(*) FROM sale_item_opened sio
        JOIN sale_items si ON si.id = sio.sale_item_id
        JOIN sales s ON s.id = si.sale_id
        JOIN opened_stock os ON os.id = sio.opened_id
        WHERE date(os.expiry_date) < date(s.created_at, 'localtime')
        """).fetchone()[0]
    ok &= check(f"{tag}: صفر تخصيصات بيع من مخزون منتهي الصلاحية",
                bad_exp == 0 and bad_exp_o == 0,
                f"batches={bad_exp} opened={bad_exp_o}")
    # اكتمال تخصيصات كل بند بيع
    bad_alloc = cur.execute("""
        SELECT COUNT(*) FROM sale_items si
        WHERE si.unit = 0 AND (
          (SELECT COALESCE(SUM(quantity), 0) FROM sale_item_batches
           WHERE sale_item_id = si.id)
          + (SELECT COALESCE(SUM(quantity), 0) FROM sale_item_opened
             WHERE sale_item_id = si.id)
            / COALESCE((SELECT strips_per_box FROM sale_item_opened
                        WHERE sale_item_id = si.id LIMIT 1), 1)
        ) != si.quantity
        """).fetchone()[0]
    bad_alloc_s = cur.execute("""
        SELECT COUNT(*) FROM sale_items si
        WHERE si.unit = 1 AND (
          (SELECT COALESCE(SUM(quantity), 0) FROM sale_item_opened
           WHERE sale_item_id = si.id) != si.quantity
          OR EXISTS (SELECT 1 FROM sale_item_batches
                     WHERE sale_item_id = si.id)
        )""").fetchone()[0]
    ok &= check(f"{tag}: تخصيصات كل بند بيع مكتملة ومطابقة لكميته",
                bad_alloc == 0 and bad_alloc_s == 0,
                f"box={bad_alloc} strip={bad_alloc_s}")
    # صفر كسور أدق من القرش في كل مبلغ مخزّن
    for table, col in SUBCENT_COLS:
        n = cur.execute(
            f"SELECT COUNT(*) FROM {table} WHERE {col} IS NOT NULL"
            f" AND ABS({col} * 100 - ROUND({col} * 100)) > 0.001"
        ).fetchone()[0]
        ok &= check(f"{tag}: صفر كسور دون القرش في {table}.{col}",
                    n == 0, f"bad={n}")
    integ = cur.execute("PRAGMA integrity_check").fetchone()[0]
    fk = cur.execute("PRAGMA foreign_key_check").fetchall()
    ok &= check(f"{tag}: سلامة القاعدة ومفاتيحها الخارجية",
                integ == "ok" and not fk,
                f"integrity={integ} fk={len(fk)}")
    return ok


# ------------------------------------------------------------------
# الأداء: متوسط 3 قياسات، بعتبات أسلوب v1.4.0 (تجاوز = ملاحظة)
# ------------------------------------------------------------------
PERF_THRESHOLDS = {"barcode_search": 2000, "name_search": 2000,
                   "shift_summary": 2000, "profit_month": 5000,
                   "profit_year": 15000, "backup": 60000}


def _timed(fn, runs=3):
    best = None
    for _ in range(runs):
        t0 = time.perf_counter()
        fn()
        dt = (time.perf_counter() - t0) * 1000
        best = dt if best is None else min(best, dt)
    return best


def perf_checkpoint(label, day):
    results = {}
    sample_med = next(iter(M.meds))
    sample_barcode = cur.execute(
        "SELECT barcode FROM medicines WHERE barcode IS NOT NULL"
        " LIMIT 1").fetchone()
    bc = sample_barcode[0] if sample_barcode else "x"
    results["barcode_search"] = _timed(lambda: cur.execute(
        "SELECT * FROM medicines WHERE barcode = ? AND is_archived = 0",
        (bc,)).fetchall())
    results["name_search"] = _timed(lambda: cur.execute(
        "SELECT * FROM medicines WHERE name LIKE ? AND is_archived = 0"
        " ORDER BY name LIMIT 50", ("%دواء%",)).fetchall())
    st = datetime(day.year, day.month, day.day, 8, 0)
    en = datetime(day.year, day.month, day.day, 16, 0)
    results["shift_summary"] = _timed(
        lambda: shift_summary_quick(utc_str(st), utc_str(en), 2))
    results["profit_month"] = _timed(lambda: profit_report_range(
        day.replace(day=1).isoformat(), day.isoformat()))
    results["profit_year"] = _timed(lambda: profit_report_range(
        f"{day.year}-01-01", day.isoformat()))
    if os.path.exists(BACKUP_PATH):
        os.remove(BACKUP_PATH)

    def do_backup():
        dest = sqlite3.connect(BACKUP_PATH)
        try:
            con.backup(dest)
        finally:
            dest.close()
    results["backup"] = _timed(do_backup, runs=1)
    bc_con = sqlite3.connect(BACKUP_PATH)
    bc_ok = bc_con.execute("PRAGMA integrity_check").fetchone()[0]
    bc_con.close()
    check(f"أداء {label}: النسخة الاحتياطية سليمة", bc_ok == "ok",
          f"integrity={bc_ok}")

    def do_startup():
        c2 = sqlite3.connect(DB_PATH)
        try:
            c2.execute("PRAGMA integrity_check").fetchone()
            uv = c2.execute("PRAGMA user_version").fetchone()[0]
            assert uv == 1
        finally:
            c2.close()
    results["startup"] = _timed(do_startup)
    for key, ms in results.items():
        thr = PERF_THRESHOLDS.get(key)
        status = ""
        if thr is not None and ms > thr:
            finding(day.year, key, ms, thr, f"نقطة فحص {label}")
            status = " (تجاوز العتبة — ملاحظة)"
        print(f"  أداء {label}: {key} = {ms:.0f}ms{status}")
    size_mb = os.path.getsize(DB_PATH) / 1e6
    print(f"  أداء {label}: حجم القاعدة {size_mb:.1f}MB")
    results["db_size_mb"] = size_mb
    return results


# ------------------------------------------------------------------
# البذرة والمولّدات والسيناريوهات المصنوعة يدويًا والحلقة الرئيسية
# ------------------------------------------------------------------
R = random.Random(20261210)
STATS = {"sales": 0, "sales_refused": 0, "strip_lines": 0,
         "box_lines": 0, "decomp_carts": 0, "percent_sales": 0,
         "amount_discount_sales": 0, "returns": 0, "returns_refused": 0,
         "purchases": 0, "requests_added": 0, "payments": 0,
         "counts_batch": 0, "counts_opened": 0, "def_refused": 0,
         "def_changed": 0, "lots_opened": 0,
         "purchase_returns": 0, "purchase_returns_total_c": 0,
         "payments_deleted": 0, "manual_entries": 0}
RECENT_SALES = []       # أرقام فواتير حديثة (مرشحو مرتجع)
ALL_SALE_IDS = []

# المثبتات: (شرائط/علبة, سعر بيع بالقرش, تكلفة بالقرش) — أسعار ثابتة
# طوال السنوات الخمس تضمن إحصاء كل حالات السعر المشتق
ANCHORS = {1: (2, 1500, 990), 2: (3, 3000, 1990), 3: (3, 1000, 660),
           4: (3, 930, 610), 5: (4, 2500, 1650), 6: (6, 1000, 660),
           7: (10, 3300, 2180), 8: (5, 1200, 790)}
SPB_CYCLE = [2, 3, 4, 5, 6, 10]
N_MEDS = 240
PCTS = [250, 500, 750, 1000, 1250, 1500, 2000, 333, 1667, 5000]
RESERVED_MED = 200      # محجوز لسيناريو الطلبات (لا شراء عشوائي مبكرًا)
EXP_MED = 201           # محجوز لسيناريو الصلاحية المصنوع (S6'):
                        # مستبعد من كل التيارات العشوائية تمامًا
CROSS_YEAR_CUSTOMER = 31


def seed():
    for uid, uname, role in ((1, "owner", "owner"),
                             (2, "morning", "morning"),
                             (3, "evening", "evening")):
        cur.execute(
            "INSERT INTO users (id, username, display_name,"
            " password_hash, role) VALUES (?,?,?,?,?)",
            (uid, uname, uname, "x", role))
    for sid in range(1, 21):
        cur.execute("INSERT INTO suppliers (id, name) VALUES (?,?)",
                    (sid, f"مورد {sid}"))
    for cid in range(1, 33):
        cur.execute(
            "INSERT INTO customers (id, name, phone, created_by)"
            " VALUES (?,?,?,1)", (cid, f"عميل {cid:02d}", "0100"))
        M.customers[cid] = [0, 0, 0]
    cat = random.Random(777)
    base_cost = {}
    for mid in range(1, N_MEDS + 1):
        if mid in ANCHORS:
            spb, price_c, _cost = ANCHORS[mid]
            base_cost[mid] = ANCHORS[mid][2]
        elif mid == EXP_MED:
            spb, price_c = None, 0
            base_cost[mid] = 1000
        else:
            spb = SPB_CYCLE[(mid * 7) % 6] if mid % 9 <= 4 else None
            price_c = 0
            base_cost[mid] = cat.randint(200, 40000)
        cur.execute(
            "INSERT INTO medicines (id, name, barcode, selling_price,"
            " min_stock, strips_per_box) VALUES (?,?,?,?,?,?)",
            (mid, f"دواء {mid:03d}", f"622{mid:09d}", price_c / 100,
             cat.randint(3, 10), spb))
        M.meds[mid] = {"price_c": price_c, "spb": spb,
                       "min_stock": 5}
    con.commit()
    return base_cost


BASE_COST = {}


def user_for(ts):
    h = ts.hour
    if 8 <= h < 16:
        return 2
    if h >= 16 or h < 2:
        return 3
    return 1 if R.random() < 0.5 else 2


def make_purchase_items(med_ids, day, short_days=None):
    items = []
    for mid in med_ids:
        if mid in ANCHORS:
            _spb, price_c, acost = ANCHORS[mid]
            cost_c = max(1, round(acost * R.uniform(0.97, 1.03)))
            qty = R.randint(30, 60)
        else:
            cost_c = max(50, round(BASE_COST[mid]
                                   * R.uniform(0.95, 1.05)))
            bps = R.randint(11800, 14200)
            price_c = max(100, (cost_c * bps + 5000) // 10000)
            qty = R.randint(20, 80)
        if short_days is not None:
            expiry = day + timedelta(days=short_days)
        else:
            r = R.random()
            if r < 0.15:
                expiry = day + timedelta(days=R.randint(20, 75))
            elif r < 0.35:
                expiry = day + timedelta(days=R.randint(120, 300))
            else:
                expiry = day + timedelta(days=R.randint(400, 900))
        items.append((mid, qty, cost_c, price_c, expiry))
    return items


def do_purchase(ts, user, med_ids, short_days=None):
    items = make_purchase_items(med_ids, ts.date(), short_days)
    drv = drv_purchase(ts, user, R.randint(1, 20), items)
    apply_purchase_model(ts, user, items, drv)
    STATS["purchases"] += 1
    return drv


def merge_groups(payload):
    merged = {}
    for mid, qty, unit in payload:
        merged[(mid, unit)] = merged.get((mid, unit), 0) + qty
    groups = {}
    order = []
    for (mid, unit), qty in merged.items():
        if mid not in groups:
            groups[mid] = [0, 0]
            order.append(mid)
        groups[mid][1 if unit == "strip" else 0] += qty
    return [(mid, groups[mid][0], groups[mid][1]) for mid in order]


def split_final_c(net_c, split_in):
    """تثبيت تقسيم الدفع بقروش صحيحة (مطابق لعائم الإنتاج المقرب)."""
    if split_in is None:
        return (net_c, 0, 0)
    _cash, card, d = split_in
    cash = net_c - card - d
    if cash < 0:
        card = net_c - d
        cash = 0
        if card < 0:
            d = net_c
            card = 0
    return (cash, card, d)


def do_sale(ts, user, payload, force_discount=None, force_split=None,
            force_customer=None):
    """بيع كامل: تنبؤ النموذج ثم السائق ثم مقارنة وتثبيت.
    force_*: (نوع الخصم, قيمته) / تقسيم خام / عميل — للسيناريوهات."""
    day = ts.date()
    groups = merge_groups(payload)
    pred = M.sim_sale(day, groups)
    if pred is None:
        drv = drv_sale(ts, user, payload, 0, None, None)
        check("بيع: النموذج والسائق يرفضان معًا سلة غير قابلة للتنفيذ",
              drv is None, f"payload={payload}")
        STATS["sales_refused"] += 1
        return None
    subtotal = pred["subtotal_c"]
    if force_discount is not None:
        kind, val = force_discount
        discount_c = percent_discount_c(subtotal, val) \
            if kind == "percent" else val
        if kind == "percent":
            STATS["percent_sales"] += 1
        elif discount_c:
            STATS["amount_discount_sales"] += 1
    else:
        r = R.random()
        if r < 0.20 and subtotal > 0:
            discount_c = percent_discount_c(subtotal, R.choice(PCTS))
            STATS["percent_sales"] += 1
        elif r < 0.35 and subtotal > 100:
            discount_c = R.randint(1, max(1, subtotal // 3))
            STATS["amount_discount_sales"] += 1
        else:
            discount_c = 0
    net = subtotal - discount_c
    customer_id = force_customer
    if force_split is not None:
        split_in = force_split
    else:
        r = R.random()
        if r < 0.45 or net <= 0:
            split_in = None
        elif r < 0.65:
            split_in = (0, R.randint(1, net), 0)
        else:
            # 27 و28 محجوزان لأقواس مصنوعة حتمية (سداد زائد وآجل
            # طويل): لا حركة عشوائية عليهما
            customer_id = R.randint(1, 26)
            split_in = (0, 0, R.randint(1, net))
    split_fin = split_final_c(net, split_in)
    drv = drv_sale(ts, user, payload, discount_c, split_in, customer_id)
    if drv is None:
        check("بيع: النموذج قبل والسائق رفض (خلل جسيم)", False,
              f"payload={payload} discount={discount_c}")
        return None
    ok, item_ids = compare_sale(pred, drv, discount_c, split_fin,
                                customer_id)
    if ok:
        M.apply_sale(ts, user, pred, drv["sale_id"], item_ids,
                     drv["new_lots"], discount_c, split_fin, customer_id)
    STATS["sales"] += 1
    STATS["lots_opened"] += len(drv["new_lots"])
    for line in pred["lines"]:
        if line["unit"] == 1:
            STATS["strip_lines"] += 1
        else:
            STATS["box_lines"] += 1
    meds_in_cart = {g[0] for g in groups}
    if any(g[1] > 0 and g[2] > 0 for g in groups) or \
            any(g[2] >= (M.meds[g[0]]["spb"] or 10 ** 9)
                for g in groups):
        STATS["decomp_carts"] += 1
    RECENT_SALES.append(drv["sale_id"])
    if len(RECENT_SALES) > 400:
        RECENT_SALES.pop(0)
    ALL_SALE_IDS.append(drv["sale_id"])
    return drv["sale_id"]


def gen_sale_payload():
    n = R.choices([1, 2, 3, 4], weights=[45, 30, 17, 8])[0]
    weights = []
    for mid in range(1, N_MEDS + 1):
        if mid in ANCHORS:
            weights.append(6.0)
        elif M.meds[mid]["spb"]:
            weights.append(2.2)
        else:
            weights.append(1.0)
    picked = []
    for mid in R.choices(range(1, N_MEDS + 1), weights=weights, k=n * 2):
        if mid == EXP_MED:
            continue
        if mid not in picked:
            picked.append(mid)
        if len(picked) == n:
            break
    payload = []
    for mid in picked:
        spb = M.meds[mid]["spb"]
        if spb:
            r = R.random()
            if r < 0.38:
                payload.append((mid, R.randint(1, 3), "box"))
            elif r < 0.78:
                payload.append((mid, R.randint(1, 2 * spb + 1), "strip"))
            else:
                payload.append((mid, R.randint(1, 2), "box"))
                payload.append((mid, R.randint(1, spb), "strip"))
        else:
            payload.append((mid, R.randint(1, 4), "box"))
    if R.random() < 0.03 and payload:
        mid, _q, unit = payload[0]
        payload.append((mid, 1, unit))  # بند مكرر: يمارس الدمج
    if R.random() < 0.02 and payload:
        mid = R.choice(picked)
        payload.append((mid, 400, "box"))  # سلة مستحيلة: رفض مشترك
    return payload


def do_return(ts, user, sale_id, items):
    pred = M.sim_return(sale_id, items)
    drv = drv_return(ts, user, sale_id, items)
    if pred is None:
        check("مرتجع: النموذج والسائق يرفضان معًا طلبًا زائدًا",
              drv is None, f"sale={sale_id} items={items}")
        STATS["returns_refused"] += 1
        return False
    if drv is None:
        check("مرتجع: النموذج قبل والسائق رفض (خلل جسيم)", False,
              f"sale={sale_id} items={items}")
        return False
    if compare_return(pred, drv):
        M.apply_return(ts, user, sale_id, pred, drv["return_id"])
    STATS["returns"] += 1
    return True


def gen_return(ts, user):
    pool = RECENT_SALES if R.random() < 0.85 or not ALL_SALE_IDS \
        else ALL_SALE_IDS
    for _try in range(6):
        sid = R.choice(pool)
        if sid in PROTECTED_SALES:
            continue
        sale = M.sales.get(sid)
        if not sale:
            continue
        open_items = [(si, it) for si, it in sale["items"].items()
                      if it["qty"] - it["returned"] > 0]
        if not open_items:
            continue
        chosen = R.sample(open_items,
                          min(len(open_items), R.randint(1, 2)))
        items = []
        for si, it in chosen:
            rem = it["qty"] - it["returned"]
            qty = rem if R.random() < 0.5 else R.randint(1, rem)
            items.append((si, qty))
        return do_return(ts, user, sid, items)
    return False


def gen_requests(day, ts, user):
    for _ in range(R.randint(0, 3)):
        name = R.choice(["أحمد", "منى", "خالد", "سارة", "عم حسن",
                         "مدام ليلى"])
        if R.random() < 0.62:
            # مرتبط بالكتالوج: انحياز للأصناف النافدة الآن
            oos = [mid for mid in range(1, N_MEDS + 1)
                   if mid != EXP_MED
                   and M.available_units(mid, day) == 0]
            mid = R.choice(oos) if oos and R.random() < 0.6 \
                else R.randint(1, N_MEDS)
            if mid == EXP_MED:
                mid = 199
            med_name = f"دواء {mid:03d}"
            drv_request_add(ts, user, name, mid, med_name,
                            R.randint(1, 5))
        else:
            drv_request_add(ts, user, name, None,
                            R.choice(["فيتامين د 5000", "شريط سكر",
                                      "كريم جلد", "قطرة عين"]),
                            R.randint(1, 3))
        STATS["requests_added"] += 1
    # انتقالات دورة الحياة على المعلّقة
    pending = [rid for rid, r in M.requests.items()
               if r["status"] == "pending"]
    for rid in pending:
        r = R.random()
        if r < 0.06:
            drv_request_set_status(ts, user, rid, "fulfilled")
        elif r < 0.08:
            drv_request_set_status(ts, user, rid, "cancelled")
    all_reqs = list(M.requests)
    if all_reqs and R.random() < 0.35:
        drv_request_delete(ts, user, R.choice(all_reqs))


def weekly_counts(day, ts, user):
    # شطب المنتهي: تشغيلات (حتى 8) ودفعات فرط (حتى 4)
    expired_b = []
    while EXPIRY_HEAP and EXPIRY_HEAP[0][0] < day:
        _exp, bid = heapq.heappop(EXPIRY_HEAP)
        b = M.batches.get(bid)
        if b and b["qty"] > 0 and b["expiry"] < day \
                and b["med"] != EXP_MED:
            expired_b.append(bid)
    for bid in expired_b:
        drv = drv_count_batch(ts, user, bid, 0, "منتهي الصلاحية")
        if drv:
            check("جرد: شطب تشغيلة منتهية يطابق النموذج",
                  drv["system"] == M.batches[bid]["qty"],
                  f"bid={bid}")
            apply_count_batch_model(ts, bid, 0)
            STATS["counts_batch"] += 1
    expired_lots = [oid for oid, l in M.lots.items()
                    if l["expiry"] < day and l["remaining"] > 0]
    R.shuffle(expired_lots)
    for oid in expired_lots:
        drv = drv_count_opened(ts, user, oid, 0, "منتهي الصلاحية")
        if drv:
            check("جرد: شطب دفعة فرط منتهية يطابق النموذج",
                  drv["system"] == M.lots[oid]["remaining"],
                  f"oid={oid}")
            apply_count_opened_model(ts, oid, 0)
            STATS["counts_opened"] += 1
    # جرد عشوائي: 3 تشغيلات و2 دفعة فرط بانحرافات صغيرة
    # (دواء سيناريو الصلاحية مستبعد: جرده بيد سيناريوه وحده)
    live_b = [bid for bid, b in M.batches.items()
              if b["qty"] > 0 and b["med"] != EXP_MED]
    for bid in R.sample(live_b, min(3, len(live_b))):
        counted = max(0, M.batches[bid]["qty"] + R.randint(-2, 1))
        drv = drv_count_batch(ts, user, bid, counted)
        if drv:
            check("جرد تشغيلة: كمية النظام تطابق النموذج",
                  drv["system"] == M.batches[bid]["qty"], f"bid={bid}")
            apply_count_batch_model(ts, bid, counted)
            STATS["counts_batch"] += 1
    live_l = [oid for oid, l in M.lots.items() if l["remaining"] > 0]
    for oid in R.sample(live_l, min(2, len(live_l))):
        lot = M.lots[oid]
        counted = max(0, min(lot["total"],
                             lot["remaining"] + R.randint(-2, 0)))
        drv = drv_count_opened(ts, user, oid, counted)
        if drv:
            check("جرد فرط: كمية النظام تطابق النموذج",
                  drv["system"] == lot["remaining"], f"oid={oid}")
            apply_count_opened_model(ts, oid, counted)
            STATS["counts_opened"] += 1


def monthly_updates(day, ts, user):
    # المثبتات مستثناة: أسعارها وتعريفاتها ثابتة لضمان إحصاء الحالات،
    # وأدوية السيناريوهات المصنوعة (100/101) لا تنحرف تعريفاتها
    pool = [m for m in range(9, N_MEDS + 1) if m != EXP_MED]
    for mid in R.sample(pool, 3):
        new_price = max(100, round(M.meds[mid]["price_c"]
                                   * R.uniform(0.9, 1.15)))
        new_price = (new_price // 5) * 5
        drv_medicine_update(ts, user, mid, new_price_c=new_price)
    # محاولات تعريف: الرفض متوقع مع رصيد مفتوح، والقبول بعد تصفيته
    # (حارس الإنتاج يعدّ كل المتبقي بأي صلاحية — opened_qty_all)
    for mid in R.sample([m for m in pool if m not in (100, 101)], 2):
        opened = M.opened_qty_all(mid)
        cur_spb = M.meds[mid]["spb"]
        if opened > 0:
            if cur_spb is None:
                continue
            try:
                drv_medicine_update(
                    ts, user, mid,
                    spb_change=2 if cur_spb != 2 else 3)
                check("تعريف: تغيير مع رصيد مفتوح قائم يجب أن يُرفض",
                      False, f"mid={mid} opened={opened}")
            except Refused:
                check("تعريف: تغيير مع رصيد مفتوح قائم رُفض كما يجب",
                      True)
                STATS["def_refused"] += 1
            db_spb = cur.execute(
                "SELECT strips_per_box FROM medicines WHERE id = ?",
                (mid,)).fetchone()[0]
            check("تعريف: التعريف في القاعدة لم يتغير بعد الرفض",
                  db_spb == cur_spb, f"db={db_spb} model={cur_spb}")
        else:
            choices = [s for s in SPB_CYCLE if s != cur_spb] + [None]
            new_spb = R.choice(choices)
            try:
                drv_medicine_update(ts, user, mid, spb_change=new_spb)
                STATS["def_changed"] += 1
            except Refused:
                check("تعريف: تغيير بلا رصيد مفتوح يجب أن ينجح", False,
                      f"mid={mid}")


CRAFT = {}
# فواتير سيناريوهات مصنوعة بأقواس زمنية دقيقة: المرتجعات
# العشوائية لا تلمسها حتى لا تنكسر حتمية السيناريو
PROTECTED_SALES = set()


def ret_units(sale_id, ts, user, per_item_cap=None, frac=None):
    """مرتجع مصنوع من حالة النموذج: كل البنود المفتوحة أو
    كسر منها أو حد لكل بند."""
    sale = M.sales[sale_id]
    items = []
    for si, it in sale["items"].items():
        rem = it["qty"] - it["returned"]
        if rem <= 0:
            continue
        if frac is not None:
            q = max(1, int(rem * frac))
        elif per_item_cap is not None:
            q = per_item_cap
        else:
            q = rem
        items.append((si, min(q, rem)))
    if items:
        return do_return(ts, user, sale_id, items)
    return False


def ret_all(sale_id, ts, user):
    return ret_units(sale_id, ts, user)


DRIFT5 = []  # فواتير انجراف: {sale_id, next} — وحدة كل ~18 يومًا


def _clear_opened_lots(ts, user, mid):
    """تصفية كل دفعات فرط دواء بالجرد إلى صفر (تمهيد تغيير تعريف)."""
    for oid, lot in list(M.lots.items()):
        if lot["med"] == mid and lot["remaining"] > 0:
            drv = drv_count_opened(ts, user, oid, 0, "تصفية لتغيير تعريف")
            if drv:
                apply_count_opened_model(ts, oid, 0)


def crafted_ops(day):
    """سيناريوهات مصنوعة يدويًا في تواريخ ثابتة: (وقت, دالة) مرتبة."""
    ops = []

    def at(h, m, fn):
        ops.append((datetime(day.year, day.month, day.day, h, m), fn))

    if day == date(2030, 1, 15):
        # شريط واحد من كل مثبت: يضمن إحصاء كل حالات السعر المشتق
        for i, mid in enumerate(sorted(ANCHORS)):
            at(9, i * 6, lambda mid=mid: do_sale(
                datetime(2030, 1, 15, 9, 0), 2, [(mid, 1, "strip")]))
    if day == date(2030, 2, 1):
        def reqs(ts=datetime(2030, 2, 1, 10, 0)):
            CRAFT["r1"] = drv_request_add(ts, 2, "عميل محجوز",
                                          RESERVED_MED, "دواء 200", 2)
            CRAFT["r2"] = drv_request_add(ts, 2, "عميل سيلغي",
                                          RESERVED_MED, "دواء 200", 1)
            CRAFT["r3"] = drv_request_add(ts, 2, "عميل حر", None,
                                          "فيتامين د 5000", 1)
        at(10, 0, reqs)
    if day == date(2030, 2, 2):
        at(10, 0, lambda: drv_request_set_status(
            datetime(2030, 2, 2, 10, 0), 2, CRAFT["r2"], "cancelled"))
    if day == date(2030, 2, 3):
        # شراء الدواء المحجوز: التنبيه يجب أن يصل للطلب r1 فقط
        # (r2 ملغي، وr3 حر) — يتحقق منه apply_purchase_model آليًا
        at(10, 30, lambda: do_purchase(datetime(2030, 2, 3, 10, 30), 2,
                                       [RESERVED_MED, 5, 9]))
    if day == date(2030, 12, 20):
        def xy_sale(ts=datetime(2030, 12, 20, 12, 0)):
            sid = do_sale(ts, 2, [(1, 2, "box"), (3, 2, "strip")],
                          force_discount=("amount", 0),
                          force_split=(0, 0, 10 ** 9),
                          force_customer=CROSS_YEAR_CUSTOMER)
            CRAFT["xy_sale"] = sid
            if sid:
                PROTECTED_SALES.add(sid)
        at(12, 0, xy_sale)
    if day == date(2031, 1, 10):
        at(10, 0, lambda: do_purchase(datetime(2031, 1, 10, 10, 0), 2,
                                      [6], short_days=22))
    if day == date(2031, 1, 20):
        # بيع شريط من المثبت 6: يفتح من التشغيلة قصيرة الصلاحية (FEFO)
        at(11, 0, lambda: do_sale(datetime(2031, 1, 20, 11, 0), 2,
                                  [(6, 1, "strip")]))
    if day == date(2031, 2, 3):
        # التشغيلة ودفعتها منتهيتان الآن: البيع يجب ألا يلمسهما
        # (فحص نهاية السنة الشامل يثبت صفر تخصيصات من منتهٍ)
        at(11, 0, lambda: do_sale(datetime(2031, 2, 3, 11, 0), 2,
                                  [(6, 1, "strip")]))
    if day == date(2031, 6, 10):
        def snap1(ts=datetime(2031, 6, 10, 9, 0)):
            CRAFT["snap_sale"] = do_sale(
                ts, 2, [(3, 1, "strip")], force_discount=("amount", 0))
        at(9, 0, snap1)
    if day == date(2031, 6, 12):
        def snap2(ts=datetime(2031, 6, 12, 9, 0)):
            drv_medicine_update(ts, 2, 3, new_price_c=2100)
            do_sale(ts, 2, [(3, 1, "strip")],
                    force_discount=("amount", 0))
            sale = M.sales[CRAFT["snap_sale"]]
            si = next(si for si, it in sale["items"].items()
                      if it["unit"] == 1)
            check("لقطة سعر: بند الشريط القديم سعره 350 قرشًا كما بيع",
                  sale["items"][si]["price_c"] == 350,
                  f"price={sale['items'][si]['price_c']}")
            do_return(ts, 2, CRAFT["snap_sale"], [(si, 1)])
        at(9, 0, snap2)
    if day == date(2032, 4, 1):
        def def_refuse(ts=datetime(2032, 4, 1, 9, 30)):
            if M.opened_qty(9, day) == 0:
                do_purchase(ts, 2, [9])
                do_sale(ts, 2, [(9, 1, "strip")])
            check("سيناريو تعريف: رصيد مفتوح قائم قبل محاولة التغيير",
                  M.opened_qty(9, day) > 0,
                  f"opened={M.opened_qty(9, day)}")
            cur_spb = M.meds[9]["spb"]
            try:
                drv_medicine_update(ts, 2, 9,
                                    spb_change=3 if cur_spb != 3 else 4)
                check("سيناريو تعريف: التغيير مع رصيد مفتوح يجب أن"
                      " يُرفض", False, f"spb={cur_spb}")
            except Refused:
                check("سيناريو تعريف: التغيير مع رصيد مفتوح رُفض", True)
                STATS["def_refused"] += 1
            db_spb = cur.execute(
                "SELECT strips_per_box FROM medicines WHERE id = 9"
            ).fetchone()[0]
            check("سيناريو تعريف: تعريف القاعدة ثابت بعد الرفض",
                  db_spb == cur_spb, f"db={db_spb}")
        at(9, 30, def_refuse)
    if day == date(2033, 5, 20):
        def def_change(ts=datetime(2033, 5, 20, 9, 30)):
            _clear_opened_lots(ts, 2, 100)
            old_spb = M.meds[100]["spb"]
            drv_medicine_update(ts, 2, 100, spb_change=3)
            check("سيناريو تعريف: التغيير بعد التصفية نجح (6→3)",
                  M.meds[100]["spb"] == 3 and old_spb == 6,
                  f"old={old_spb} new={M.meds[100]['spb']}")
            STATS["def_changed"] += 1
            do_purchase(ts, 2, [100])
            before = {oid for oid, l in M.lots.items()
                      if l["med"] == 100}
            do_sale(ts, 2, [(100, 1, "strip")])
            new_lots = [l for oid, l in M.lots.items()
                        if l["med"] == 100 and oid not in before]
            check("سيناريو تعريف: الدفعات الجديدة بالتعريف الجديد (3)",
                  bool(new_lots)
                  and all(l["total"] == 3 for l in new_lots),
                  f"new={[(l['total']) for l in new_lots]}")
        at(9, 30, def_change)
    if day == date(2034, 8, 15):
        def def_remove(ts=datetime(2034, 8, 15, 9, 30)):
            _clear_opened_lots(ts, 2, 101)
            drv_medicine_update(ts, 2, 101, spb_change=None)
            check("سيناريو تعريف: الإزالة بعد التصفية نجحت",
                  M.meds[101]["spb"] is None,
                  f"spb={M.meds[101]['spb']}")
            STATS["def_changed"] += 1
            do_sale(ts, 2, [(101, 1, "strip")])   # يجب أن يُرفض مشتركًا
            do_sale(ts, 2, [(101, 1, "box")])     # بيع العلبة يعمل
        at(9, 30, def_remove)
    if day in (date(2031, 5, 10), date(2034, 7, 1)):
        def xy_return(ts=datetime(day.year, day.month, day.day, 12, 0)):
            if day.year == 2031:
                sale = M.sales[CRAFT["xy_sale"]]
                open_items = [(si, it) for si, it
                              in sale["items"].items()
                              if it["qty"] - it["returned"] > 0]
                if open_items:
                    si, it = open_items[0]
                    do_return(ts, 2, CRAFT["xy_sale"], [(si, 1)])
            else:
                ret_all(CRAFT["xy_sale"], ts, 2)
        at(12, 0, xy_return)

    # ============ مجسّات حدودية (من محاكاة الثلاث سنوات، موسّعة) ====
    BOUNDARY_SALES = [
        (datetime(2030, 1, 31, 23, 59, 59), "آخر ثانية من يناير"),
        (datetime(2030, 2, 1, 0, 0, 0), "أول ثانية من فبراير"),
        (datetime(2030, 4, 25, 0, 30, 0), "ليلة أسبوع بدء التوقيت الصيفي"),
        (datetime(2030, 10, 31, 23, 30, 0), "ليلة نهاية التوقيت الصيفي"),
        (datetime(2030, 12, 31, 23, 59, 59), "آخر ثانية من السنة"),
        (datetime(2031, 1, 1, 0, 0, 0), "أول ثانية من السنة"),
        (datetime(2032, 2, 29, 23, 59, 59), "آخر ثانية من يوم الكبيسة"),
        (datetime(2032, 3, 1, 0, 0, 0), "أول ثانية بعد الكبيسة"),
        (datetime(2034, 12, 31, 23, 59, 59), "آخر ثانية من المحاكاة"),
    ]
    for bts, label in BOUNDARY_SALES:
        if day == bts.date():
            def make_boundary(bts=bts, label=label):
                def fn():
                    do_purchase(datetime(bts.year, bts.month, bts.day,
                                         9, 0), 2, [2])
                    user = 3 if bts.hour >= 16 or bts.hour < 2 else 2
                    sid = do_sale(bts, user, [(2, 1, "box")],
                                  force_discount=("amount", 0))
                    check(f"حد زمني ({label}): البيع نجح",
                          sid is not None)
                    if sid:
                        row = cur.execute(
                            "SELECT date(created_at, 'localtime'),"
                            " strftime('%Y-%m', created_at, 'localtime'),"
                            " strftime('%Y', created_at, 'localtime')"
                            " FROM sales WHERE id = ?",
                            (sid,)).fetchone()
                        exp = (bts.date().isoformat(),
                               f"{bts.year}-{bts.month:02d}",
                               str(bts.year))
                        check(f"حد زمني ({label}): التصنيف المحلي",
                              tuple(row) == exp,
                              f"db={tuple(row)} exp={exp}")
                return fn
            ops.append((bts, make_boundary()))

    # ============ تراكم نهاية شهر: خصم نسبة ومرتجع وحدّان ============
    if day == date(2031, 3, 31):
        def pile_up():
            do_purchase(datetime(2031, 3, 31, 9, 0), 2, [1, 3])
            sid_pct = do_sale(datetime(2031, 3, 31, 23, 30), 3,
                              [(1, 2, "box"), (3, 4, "strip")],
                              force_discount=("percent", 1500))
            check("تراكم نهاية شهر: بيع نسبة 15% الساعة 23:30 نجح",
                  sid_pct is not None)
            old = next(
                (s for s in reversed(ALL_SALE_IDS)
                 if s not in PROTECTED_SALES
                 and any(it["qty"] - it["returned"] > 0
                         for it in M.sales[s]["items"].values())),
                None)
            if old is not None:
                ret_units(old, datetime(2031, 3, 31, 23, 45), 3,
                          per_item_cap=1)
            sid_end = do_sale(datetime(2031, 3, 31, 23, 59, 59), 3,
                              [(1, 1, "box")],
                              force_discount=("amount", 0))
            row = cur.execute(
                "SELECT strftime('%Y-%m', created_at, 'localtime')"
                " FROM sales WHERE id = ?", (sid_end,)).fetchone()
            check("تراكم نهاية شهر: بيع 23:59:59 يُنسب لمارس",
                  tuple(row) == ("2031-03",), f"db={tuple(row)}")
        ops.append((datetime(2031, 3, 31, 23, 30), pile_up))
    if day == date(2031, 4, 1):
        def pile_next():
            sid = do_sale(datetime(2031, 4, 1, 0, 0, 0), 3,
                          [(1, 1, "box")], force_discount=("amount", 0))
            row = cur.execute(
                "SELECT strftime('%Y-%m', created_at, 'localtime')"
                " FROM sales WHERE id = ?", (sid,)).fetchone()
            check("تراكم نهاية شهر: بيع 00:00:00 يُنسب لأبريل",
                  tuple(row) == ("2031-04",), f"db={tuple(row)}")
        ops.append((datetime(2031, 4, 1, 0, 0, 0), pile_next))

    # ============ حدود الوردية: عمليات في ثانية الحد بالضبط ============
    if day == date(2032, 12, 31):
        def shift_probe():
            do_purchase(datetime(2032, 12, 31, 7, 0), 1, [2])
            a = do_sale(datetime(2032, 12, 31, 7, 59, 59), 2,
                        [(2, 1, "box")], force_discount=("amount", 0))
            b = do_sale(datetime(2032, 12, 31, 8, 0, 0), 2,
                        [(2, 1, "box")], force_discount=("amount", 0))
            c = do_sale(datetime(2032, 12, 31, 16, 0, 0), 2,
                        [(2, 1, "box")], force_discount=("amount", 0))
            d = do_sale(datetime(2032, 12, 31, 16, 0, 0), 3,
                        [(2, 1, "box")], force_discount=("amount", 0))
            check("حدود وردية: المبيعات الأربع الحدّية نجحت",
                  None not in (a, b, c, d), f"{a},{b},{c},{d}")
            f = datetime(2032, 12, 31, 8, 0)
            t = datetime(2032, 12, 31, 16, 0)
            summ = shift_summary_db(2, f, t)
            md = model_shift(2, f, t)
            check("حدود وردية: نافذة الصباحية الشاملة تضم بيعتَي"
                  " 08:00:00 و16:00:00 وتستبعد 07:59:59",
                  summ["sales"][0] == md["sales_count"]
                  and r2c(summ["sales"][1]) == md["sales_total_c"],
                  f"db={summ['sales']} model={md['sales_count']}/"
                  f"{md['sales_total_c']}")
            summ2 = shift_summary_db(2, datetime(2032, 12, 31, 16, 0),
                                     datetime(2033, 1, 1, 2, 0))
            check("حدود وردية: بيع 16:00:00 يظهر أيضًا في نافذة تبدأ"
                  " 16:00 للمستخدم نفسه (ازدواج نوافذ متداخلة عند"
                  " الطباعة، لا ازدواج أرقام مخزّنة)",
                  summ2["sales"][0] >= 1, f"db={summ2['sales']}")
        ops.append((datetime(2032, 12, 31, 7, 59, 59), shift_probe))

    # ============ مصفوفة مرتجعات عابرة للسنوات (N إلى N+4) ============
    if day == date(2030, 12, 15):
        def m1_sale():
            do_purchase(datetime(2030, 12, 15, 9, 0), 2, [2, 3])
            sid = do_sale(datetime(2030, 12, 15, 11, 0), 2,
                          [(2, 2, "box"), (3, 2, "strip")],
                          force_discount=("amount", 500),
                          force_split=(2480, 1860, 1860),
                          force_customer=29)
            CRAFT["M1"] = sid
            if sid:
                PROTECTED_SALES.add(sid)
            check("مصفوفة M1: بيع مختلط بخصم مبلغ وتقسيم ثلاثي"
                  " (صافي 6200)", sid is not None
                  and M.sales[sid]["net_c"] == 6200,
                  f"sid={sid}")
        ops.append((datetime(2030, 12, 15, 11, 0), m1_sale))

        def m2_sale():
            do_purchase(datetime(2030, 12, 15, 9, 30), 2, [3])
            sid = do_sale(datetime(2030, 12, 15, 12, 0), 2,
                          [(3, 7, "strip")],
                          force_discount=("percent", 1250),
                          force_split=(0, 1028, 1028),
                          force_customer=30)
            CRAFT["M2"] = sid
            if sid:
                PROTECTED_SALES.add(sid)
            check("مصفوفة M2: بيع شرائط محوّلة بخصم نسبة 12.5%"
                  " (صافي 2056)", sid is not None
                  and M.sales[sid]["net_c"] == 2056,
                  f"sid={sid}")
        ops.append((datetime(2030, 12, 15, 12, 0), m2_sale))
    if day == date(2030, 12, 18):
        def m3_sale():
            do_purchase(datetime(2030, 12, 18, 9, 0), 2, [4])
            sid = do_sale(datetime(2030, 12, 18, 11, 0), 2,
                          [(4, 3, "box")], force_discount=("amount", 0))
            CRAFT["M3"] = sid
            if sid:
                PROTECTED_SALES.add(sid)
            check("مصفوفة M3: بيع نقدي خالص نجح", sid is not None)
        ops.append((datetime(2030, 12, 18, 11, 0), m3_sale))

        def m4_sale():
            do_purchase(datetime(2030, 12, 18, 9, 30), 2, [5])
            sid = do_sale(datetime(2030, 12, 18, 12, 0), 2,
                          [(5, 5, "strip")],
                          force_discount=("amount", 0),
                          force_split=(0, 0, 3150), force_customer=29)
            CRAFT["M4"] = sid
            if sid:
                PROTECTED_SALES.add(sid)
            check("مصفوفة M4: بيع آجل خالص بشرائط (صافي 3150)",
                  sid is not None
                  and M.sales[sid]["net_c"] == 3150, f"sid={sid}")
        ops.append((datetime(2030, 12, 18, 12, 0), m4_sale))
    MATRIX_RETURNS = [
        (date(2031, 3, 10), "M1", {"per_item_cap": 1}),
        (date(2031, 6, 10), "M2", {"frac": 0.5}),
        (date(2032, 1, 15), "M3", {"per_item_cap": 1}),
        (date(2032, 5, 10), "M1", {"frac": 0.5}),
        (date(2032, 8, 10), "M4", {"per_item_cap": 1}),
        (date(2033, 9, 10), "M2", {}),
        (date(2034, 4, 10), "M1", {}),
        (date(2034, 11, 10), "M3", {}),
        (date(2034, 12, 20), "M4", {}),
    ]
    for rday, key, spec in MATRIX_RETURNS:
        if day == rday:
            def make_mret(key=key, spec=spec, rday=rday):
                def fn():
                    ret_units(CRAFT[key],
                              datetime(rday.year, rday.month,
                                       rday.day, 10, 0), 2, **spec)
                return fn
            ops.append((datetime(rday.year, rday.month, rday.day,
                                 10, 0), make_mret()))
    if day == date(2031, 8, 1):
        ops.append((datetime(2031, 8, 1, 11, 0), lambda: drv_payment(
            datetime(2031, 8, 1, 11, 0), 2, 29, 2000)))

    # ============ قوس آجل طويل (S4'): أقساط وسداد زائد وحذف متأخر ====
    if day == date(2030, 2, 1):
        def s4_sale1():
            do_purchase(datetime(2030, 2, 1, 9, 0), 2, [1, 2])
            sid = do_sale(datetime(2030, 2, 1, 11, 0), 2,
                          [(1, 4, "box"), (2, 4, "box")],
                          force_discount=("amount", 0),
                          force_split=(0, 0, 10 ** 9),
                          force_customer=28)
            CRAFT["S4_sale1"] = sid
            if sid:
                PROTECTED_SALES.add(sid)
        ops.append((datetime(2030, 2, 1, 11, 0), s4_sale1))
    for mm in (3, 4, 5, 6, 7):
        if day == date(2030, mm, 1):
            def make_s4pay(mm=mm):
                def fn():
                    pid = drv_payment(datetime(2030, mm, 1, 11, 0),
                                      2, 28, 5000)
                    if mm == 3:
                        CRAFT["S4_pay3"] = pid
                return fn
            ops.append((datetime(2030, mm, 1, 11, 0), make_s4pay()))
    if day == date(2030, 8, 1):
        def s4_sale2():
            do_purchase(datetime(2030, 8, 1, 9, 0), 2, [1, 2])
            sid = do_sale(datetime(2030, 8, 1, 11, 0), 3,
                          [(1, 3, "box"), (2, 3, "box")],
                          force_discount=("amount", 0),
                          force_split=(0, 0, 10 ** 9),
                          force_customer=28)
            CRAFT["S4_sale2"] = sid
            if sid:
                PROTECTED_SALES.add(sid)
        ops.append((datetime(2030, 8, 1, 11, 0), s4_sale2))
    for mm in (9, 10, 11, 12):
        if day == date(2030, mm, 1):
            def make_s4pay2(mm=mm):
                def fn():
                    bal = M.customer_balance_c(28)
                    if bal > 0:
                        drv_payment(datetime(2030, mm, 1, 11, 0), 2,
                                    28, min(5000, bal))
                return fn
            ops.append((datetime(2030, mm, 1, 11, 0), make_s4pay2()))
    if day == date(2031, 6, 15):
        ops.append((datetime(2031, 6, 15, 11, 0), lambda: drv_payment(
            datetime(2031, 6, 15, 11, 0), 2, 28,
            max(0, M.customer_balance_c(28)) + 12000)))
    if day == date(2032, 3, 3):
        def s4_sale3():
            do_purchase(datetime(2032, 3, 3, 9, 0), 2, [1, 2])
            sid = do_sale(datetime(2032, 3, 3, 11, 0), 2,
                          [(1, 2, "box"), (2, 2, "box")],
                          force_discount=("amount", 0),
                          force_split=(0, 0, 10 ** 9),
                          force_customer=28)
            CRAFT["S4_sale3"] = sid
            if sid:
                PROTECTED_SALES.add(sid)
        ops.append((datetime(2032, 3, 3, 11, 0), s4_sale3))
    if day == date(2034, 5, 20):
        def s4_delete():
            okd = drv_delete_payment(datetime(2034, 5, 20, 11, 0), 1,
                                     CRAFT["S4_pay3"])
            check("قوس آجل S4': حذف دفعة مارس 2030 في مايو 2034 نجح",
                  okd)
            row = cur.execute(
                "SELECT created_by, amount FROM cashbox_transactions"
                " WHERE source = 'customer_payment'"
                " AND direction = 'out' AND reference_id = ?",
                (CRAFT["S4_pay3"],)).fetchone()
            check("قوس آجل S4': العكس مختوم بالجامع الأصلي وبنفس"
                  " المبلغ", row is not None and row[0] == 2
                  and r2c(row[1]) == 5000, f"row={row}")
            check("قوس آجل S4': رصيد العميل بعد الحذف يطابق النموذج",
                  customer_balance_db(28) == M.customer_balance_c(28),
                  f"db={customer_balance_db(28)} "
                  f"model={M.customer_balance_c(28)}")
        ops.append((datetime(2034, 5, 20, 11, 0), s4_delete))

    # ============ دورة حياة مصروف عابرة للسنوات (S5') ============
    if day == date(2030, 3, 10):
        def s5_add():
            CRAFT["S5_eid"] = drv_expense_add(
                datetime(2030, 3, 10, 12, 0), 1, "إيجار", 10010)
        ops.append((datetime(2030, 3, 10, 12, 0), s5_add))
    if day == date(2031, 6, 10):
        ops.append((datetime(2031, 6, 10, 12, 0),
                    lambda: drv_expense_update(
                        datetime(2031, 6, 10, 12, 0), 1,
                        CRAFT["S5_eid"], 15025)))
    if day == date(2032, 6, 20):
        ops.append((datetime(2032, 6, 20, 12, 0),
                    lambda: drv_expense_update(
                        datetime(2032, 6, 20, 12, 0), 1,
                        CRAFT["S5_eid"], 8000)))
    if day == date(2033, 2, 14):
        ops.append((datetime(2033, 2, 14, 12, 0),
                    lambda: drv_expense_delete(
                        datetime(2033, 2, 14, 12, 0), 1,
                        CRAFT["S5_eid"])))

    # ============ سداد زائد ثم إرجاع (S8') ============
    if day == date(2030, 5, 5):
        def s8_sale():
            do_purchase(datetime(2030, 5, 5, 9, 0), 2, [1, 2])
            sid = do_sale(datetime(2030, 5, 5, 11, 0), 2,
                          [(1, 3, "box"), (2, 3, "box")],
                          force_discount=("amount", 0),
                          force_split=(0, 0, 10 ** 9),
                          force_customer=27)
            CRAFT["S8_sale"] = sid
            if sid:
                PROTECTED_SALES.add(sid)
        ops.append((datetime(2030, 5, 5, 11, 0), s8_sale))
    if day == date(2030, 5, 20):
        ops.append((datetime(2030, 5, 20, 11, 0), lambda: drv_payment(
            datetime(2030, 5, 20, 11, 0), 2, 27,
            max(0, M.customer_balance_c(27)))))
    if day == date(2030, 5, 21):
        ops.append((datetime(2030, 5, 21, 11, 0), lambda: drv_payment(
            datetime(2030, 5, 21, 11, 0), 2, 27, 7500)))
    if day == date(2030, 6, 1):
        def s8_return():
            sale = M.sales[CRAFT["S8_sale"]]
            items = [(si, max(1, it["qty"] // 2))
                     for si, it in sale["items"].items()
                     if it["qty"] - it["returned"] > 0]
            pred = M.sim_return(CRAFT["S8_sale"], items)
            okd = do_return(datetime(2030, 6, 1, 11, 0), 2,
                            CRAFT["S8_sale"], items)
            check("سداد زائد S8': مرتجع بعد سداد كامل وزائد — نصيب"
                  " الآجل صفر والاسترداد كله نقد",
                  okd and pred is not None
                  and pred["def_credit_c"] == 0
                  and pred["cash_c"] == pred["total_c"],
                  f"pred={pred}")
            check("سداد زائد S8': الرصيد الدائن باقٍ −75.00 بعد"
                  " المرتجع", M.customer_balance_c(27) == -7500,
                  f"bal={M.customer_balance_c(27)}")
        ops.append((datetime(2030, 6, 1, 11, 0), s8_return))

    # ============ سيناريو الصلاحية (S6') على الدواء المحجوز 201 ====
    if day == date(2030, 3, 4):
        def s6_buy():
            items = [(EXP_MED, 50, 1000, 1500, date(2030, 6, 15)),
                     (EXP_MED, 20, 1000, 1500, date(2030, 6, 10))]
            drv = drv_purchase(datetime(2030, 3, 4, 9, 0), 1, 1,
                               items)
            apply_purchase_model(datetime(2030, 3, 4, 9, 0), 1,
                                 items, drv)
            CRAFT["S6_b1"], CRAFT["S6_b2"] = drv["batch_ids"]
            STATS["purchases"] += 1
        ops.append((datetime(2030, 3, 4, 9, 0), s6_buy))
    if day == date(2030, 3, 10):
        def s6_sale1():
            sid = do_sale(datetime(2030, 3, 10, 10, 0), 2,
                          [(EXP_MED, 10, "box")],
                          force_discount=("amount", 0))
            CRAFT["S6_s1"] = sid
            allocs = [a for it in M.sales[sid]["items"].values()
                      for a in it["b_allocs"]] if sid else []
            check("صلاحية S6': بيع أول يأخذ من التشغيلة الأقرب"
                  " انتهاءً (FEFO)", sid is not None
                  and all(a[0] == CRAFT["S6_b2"] for a in allocs),
                  f"allocs={allocs}")
        ops.append((datetime(2030, 3, 10, 10, 0), s6_sale1))
    if day == date(2030, 6, 1):
        def s6_sale2():
            sid = do_sale(datetime(2030, 6, 1, 10, 0), 2,
                          [(EXP_MED, 6, "box")],
                          force_discount=("amount", 0))
            CRAFT["S6_s2"] = sid
            if sid:
                PROTECTED_SALES.add(sid)
        ops.append((datetime(2030, 6, 1, 10, 0), s6_sale2))
    if day == date(2030, 6, 20):
        def s6_writeoff():
            drv = drv_count_batch(datetime(2030, 6, 20, 10, 0), 1,
                                  CRAFT["S6_b1"], 0,
                                  "شطب منتهي الصلاحية")
            check("صلاحية S6': شطب التشغيلة المنتهية فرقه −50 وحدة",
                  drv is not None and drv["diff"] == -50,
                  f"drv={drv}")
            if drv:
                apply_count_batch_model(
                    datetime(2030, 6, 20, 10, 0), CRAFT["S6_b1"], 0)
                STATS["counts_batch"] += 1
        ops.append((datetime(2030, 6, 20, 10, 0), s6_writeoff))
    if day == date(2030, 6, 25):
        def s6_return():
            ret_all(CRAFT["S6_s2"], datetime(2030, 6, 25, 10, 0), 2)
            row = cur.execute(
                "SELECT quantity FROM batches WHERE id = ?",
                (CRAFT["S6_b2"],)).fetchone()
            sellable = cur.execute(
                "SELECT COALESCE(SUM(quantity), 0) FROM batches"
                " WHERE medicine_id = ? AND quantity > 0"
                " AND date(expiry_date) >= date('2030-06-25')",
                (EXP_MED,)).fetchone()[0]
            expired = cur.execute(
                "SELECT COALESCE(SUM(quantity), 0) FROM batches"
                " WHERE medicine_id = ? AND quantity > 0"
                " AND date(expiry_date) < date('2030-06-25')",
                (EXP_MED,)).fetchone()[0]
            check("صلاحية S6': مرتجع إلى تشغيلة منتهية يعود للمخزون"
                  " المنتهي لا الصالح",
                  row[0] == 10 and sellable == 0 and expired == 10,
                  f"batch={row[0]} sellable={sellable} "
                  f"expired={expired}")
        ops.append((datetime(2030, 6, 25, 10, 0), s6_return))
    if day == date(2030, 7, 1):
        def s6_buy3():
            items = [(EXP_MED, 30, 1100, 1600, date(2031, 1, 31))]
            drv = drv_purchase(datetime(2030, 7, 1, 9, 0), 1, 1,
                               items)
            apply_purchase_model(datetime(2030, 7, 1, 9, 0), 1,
                                 items, drv)
            CRAFT["S6_b3"] = drv["batch_ids"][0]
            STATS["purchases"] += 1
        ops.append((datetime(2030, 7, 1, 9, 0), s6_buy3))
    if day == date(2030, 7, 2):
        def s6_fefo():
            sid = do_sale(datetime(2030, 7, 2, 10, 0), 2,
                          [(EXP_MED, 5, "box")],
                          force_discount=("amount", 0))
            allocs = [a for it in M.sales[sid]["items"].values()
                      for a in it["b_allocs"]] if sid else []
            check("صلاحية S6': FEFO يستبعد المنتهي ويبيع من الجديدة"
                  " فقط", sid is not None
                  and all(a[0] == CRAFT["S6_b3"] for a in allocs),
                  f"allocs={allocs}")
        ops.append((datetime(2030, 7, 2, 10, 0), s6_fefo))

    # ============ فاتورتا انجراف تقريب (S3') ============
    if day == date(2030, 2, 10):
        def drift_make():
            do_purchase(datetime(2030, 2, 10, 9, 0), 2, [4, 3])
            a = do_sale(datetime(2030, 2, 10, 10, 0), 2,
                        [(4, 12, "box")],
                        force_discount=("percent", 1667))
            b = do_sale(datetime(2030, 2, 10, 10, 5), 2,
                        [(3, 16, "strip")],
                        force_discount=("percent", 333))
            CRAFT["DRIFT_A"], CRAFT["DRIFT_B"] = a, b
            for sid in (a, b):
                if sid:
                    PROTECTED_SALES.add(sid)
                    DRIFT5.append({"sale_id": sid,
                                   "next": date(2030, 2, 28)})
            check("انجراف S3': فاتورتا الانجراف (علب بنسبة وشرائط"
                  " بنسبة) أُنشئتا", a is not None and b is not None,
                  f"a={a} b={b}")
        ops.append((datetime(2030, 2, 10, 10, 0), drift_make))
    return ops


def main():
    started = time.time()
    BASE_COST.update(seed())
    day0 = date(2030, 1, 1)
    t0 = datetime(2030, 1, 1, 7, 0)
    drv_manual(t0, 1, "in", 500000, "رصيد افتتاحي")
    init_items = make_purchase_items(
        [m for m in range(1, N_MEDS + 1)
         if m not in (RESERVED_MED, EXP_MED)], day0)
    drv = drv_purchase(datetime(2030, 1, 1, 7, 30), 1, 1, init_items)
    apply_purchase_model(datetime(2030, 1, 1, 7, 30), 1, init_items,
                         drv)
    con.commit()
    print("بدأت محاكاة منطق الخمس سنوات (2030 → 2034)...")
    perf = {}
    day = day0
    one = timedelta(days=1)
    while day <= date(2034, 12, 31):
        register_day_shifts(day)
        ops = []
        for ts_c, fn in crafted_ops(day):
            ops.append((ts_c, fn))

        def at_time(h, m):
            return datetime(day.year, day.month, day.day, h, m)

        # مشتريات كل 3 أيام تقريبًا
        if (day - day0).days % 3 == 0 and R.random() < 0.85:
            ts_p = at_time(R.randint(10, 11), R.randint(0, 59))
            pending_meds = []
            for r in M.requests.values():
                if r["status"] == "pending" and r["med"] \
                        and r["med"] not in pending_meds:
                    pending_meds.append(r["med"])
            pool = [m for m in range(1, N_MEDS + 1)
                    if m != EXP_MED
                    and (day >= date(2030, 2, 4) or m != RESERVED_MED)]
            chosen = pending_meds[:4] + R.sample(
                pool, R.randint(8, 14)) + R.sample(
                sorted(ANCHORS), 2)
            chosen = list(dict.fromkeys(chosen))
            ops.append((ts_p, lambda ts_p=ts_p, chosen=chosen:
                        do_purchase(ts_p, user_for(ts_p), chosen)))
        # مبيعات اليوم بنمو سنوي 3%
        growth = 1.03 ** (day.year - 2030)
        n_sales = int(round(R.uniform(19, 26) * growth))
        for _ in range(n_sales):
            ts_s = at_time(8, 0) + timedelta(
                minutes=R.randint(0, 15 * 60 + 30))
            payload = gen_sale_payload()
            ops.append((ts_s, lambda ts_s=ts_s, payload=payload:
                        do_sale(ts_s, user_for(ts_s), payload)))
        # مرتجعات
        for _ in range(R.randint(1, 3)):
            ts_r = at_time(9, 0) + timedelta(
                minutes=R.randint(0, 13 * 60))
            ops.append((ts_r, lambda ts_r=ts_r:
                        gen_return(ts_r, user_for(ts_r))))
        # دفعات عملاء
        for _ in range(R.randint(0, 3)):
            ts_y = at_time(9, 0) + timedelta(
                minutes=R.randint(0, 11 * 60))
            cid = R.randint(1, 32)
            if cid in (27, 28):
                cid = 26  # محجوزان لأقواس مصنوعة حتمية
            bal = M.customer_balance_c(cid)
            if bal > 0:
                amount = bal if R.random() < 0.3 else R.randint(1, bal)
                if R.random() < 0.05:
                    amount = bal + R.randint(1, 5000)
            else:
                amount = R.randint(100, 5000)
            ops.append((ts_y, lambda ts_y=ts_y, cid=cid, amount=amount:
                        (drv_payment(ts_y, user_for(ts_y), cid, amount),
                         STATS.__setitem__(
                             "payments", STATS["payments"] + 1))))
        # مصروفات + تعديل/حذف نادر
        for _ in range(2):
            ts_e = at_time(9, 0) + timedelta(
                minutes=R.randint(0, 12 * 60))
            amt = R.randint(500, 30000)
            title = R.choice(["إيجار", "كهرباء", "نقل", "صيانة",
                              "مستلزمات"])
            ops.append((ts_e, lambda ts_e=ts_e, amt=amt, title=title:
                        drv_expense_add(ts_e, user_for(ts_e), title,
                                        amt)))
        if M.expenses and R.random() < 0.10:
            eid = R.choice(list(M.expenses))
            ts_e = at_time(18, 0)
            new_amt = max(100, round(M.expenses[eid]
                                     * R.uniform(0.7, 1.4)))
            ops.append((ts_e, lambda ts_e=ts_e, eid=eid,
                        new_amt=new_amt: drv_expense_update(
                            ts_e, user_for(ts_e), eid, new_amt)))
        if M.expenses and R.random() < 0.05:
            eid = R.choice(list(M.expenses))
            ts_e = at_time(18, 30)
            ops.append((ts_e, lambda ts_e=ts_e, eid=eid:
                        drv_expense_delete(ts_e, user_for(ts_e), eid)))
        # طلبات العملاء
        ts_q = at_time(12, 0)
        ops.append((ts_q, lambda ts_q=ts_q:
                    gen_requests(day, ts_q, user_for(ts_q))))
        # انجراف التقريب: وحدة واحدة كل ~18 يومًا لكل فاتورة انجراف
        for d5 in DRIFT5:
            if day >= d5["next"]:
                ms = M.sales[d5["sale_id"]]
                open_it = next(
                    ((si, it) for si, it in ms["items"].items()
                     if it["qty"] - it["returned"] > 0), None)
                if open_it is not None:
                    d5["next"] = day + timedelta(days=18)
                    ts_d = at_time(14, 30)
                    ops.append((ts_d, lambda ts_d=ts_d,
                                sid=d5["sale_id"],
                                si=open_it[0]:
                                do_return(ts_d, 2, sid, [(si, 1)])))
        # مرتجع شراء كل ~20 يومًا من بنود حديثة قابلة للإرجاع
        if (day - day0).days % 20 == 10:
            def purch_ret(dd=day):
                cands = [(pi_id, pi) for pi_id, pi
                         in M.purchase_items.items()
                         if pi["qty"] - pi["returned"] > 0
                         and M.batches[pi["batch_id"]]["qty"] > 0]
                if not cands:
                    return
                pi_id, pi = cands[-1]
                qty = min(3, pi["qty"] - pi["returned"],
                          M.batches[pi["batch_id"]]["qty"])
                if qty > 0:
                    do_purchase_return(at_time(13, 0), 2,
                                       pi["purchase_id"],
                                       [(pi_id, qty)])
            ops.append((at_time(13, 0), purch_ret))
        # حذف دفعة قديمة نادرًا (بعكس خزينة مختوم بالجامع الأصلي)
        if R.random() < 0.02:
            old_pays = [pid for pid, p in M.payments.items()
                        if not p[4] and p[0] not in (27, 28)
                        and p[2] < utc_str(at_time(0, 0))]
            if old_pays:
                pid = R.choice(old_pays)
                ts_del = at_time(17, 0)
                ops.append((ts_del, lambda ts_del=ts_del, pid=pid:
                            drv_delete_payment(ts_del, 1, pid)))
        # حركة خزينة يدوية نادرة
        if R.random() < 0.03:
            ts_m = at_time(12, 30)
            amt_m = R.randint(1000, 20000)
            dir_m = R.choice(["in", "out"])
            ops.append((ts_m, lambda ts_m=ts_m, amt_m=amt_m,
                        dir_m=dir_m: (
                            drv_manual(ts_m, 1, dir_m, amt_m,
                                       "تسوية درج"),
                            STATS.__setitem__(
                                "manual_entries",
                                STATS["manual_entries"] + 1))))
        # جرد أسبوعي (الأحد) وتحديثات شهرية (يوم 15)
        if day.weekday() == 6:
            ts_c = at_time(21, 0)
            ops.append((ts_c, lambda ts_c=ts_c:
                        weekly_counts(day, ts_c, user_for(ts_c))))
        if day.day == 15:
            ts_u = at_time(22, 0)
            ops.append((ts_u, lambda ts_u=ts_u:
                        monthly_updates(day, ts_u, user_for(ts_u))))
        ops.sort(key=lambda x: x[0])
        for _ts, fn in ops:
            fn()
        con.commit()
        # مقارنات نهاية الشهر/السنة
        nxt = day + one
        if nxt.month != day.month:
            if day.month == 12:
                year_end_compare(day)
            else:
                month_end_compare(day)
        if day == date(2032, 12, 31):
            perf["2032"] = perf_checkpoint("نهاية 2032", day)
        if day == date(2034, 12, 31):
            perf["2034"] = perf_checkpoint("نهاية 2034", day)
        if day.month == 12 and day.day == 31:
            print(f"  انتهت سنة {day.year}: فحوص متراكمة "
                  f"{CHECKS['total']}، فشل {CHECKS['failed']}، "
                  f"مبيعات {STATS['sales']}، مرتجعات {STATS['returns']}")
        day = nxt
    # إغلاق المصفوفة والانجراف: كل فاتورة أُرجعت كاملة تساوي
    # مرتجعاتها صافيها تمامًا ومقسّمة كما في النموذج
    for key in ("M1", "M2", "M3", "M4", "xy_sale"):
        sid = CRAFT.get(key)
        if sid is None:
            continue
        ms = M.sales[sid]
        fully = all(it["returned"] == it["qty"]
                    for it in ms["items"].values())
        if not fully:
            check(f"مصفوفة {key}: اكتمل إرجاعها عبر السنوات", False,
                  "لم يكتمل الإرجاع بنهاية المحاكاة")
            continue
        row = cur.execute(
            "SELECT COALESCE(SUM(total_refund), 0),"
            " COALESCE(SUM(cash_refund), 0),"
            " COALESCE(SUM(card_refund), 0),"
            " COALESCE(SUM(deferred_credit), 0) FROM sale_returns"
            " WHERE sale_id = ?", (sid,)).fetchone()
        m_rets = [r for r in M.returns_full.values()
                  if r["sale_id"] == sid]
        m_sums = (sum(r["total_c"] for r in m_rets),
                  sum(r["cash_c"] for r in m_rets),
                  sum(r["card_c"] for r in m_rets),
                  sum(r["def_c"] for r in m_rets))
        check(f"مصفوفة {key}: مجموع المرتجعات = الصافي ومقسّمة"
              f" كنموذج", r2c(row[0]) == ms["net_c"]
              and (r2c(row[1]), r2c(row[2]), r2c(row[3]))
              == m_sums[1:], f"db={row} model={m_sums} "
              f"net={ms['net_c']}")
    drift_done = 0
    for d5 in DRIFT5:
        ms = M.sales[d5["sale_id"]]
        if all(it["returned"] == it["qty"]
               for it in ms["items"].values()):
            drift_done += 1
            row = cur.execute(
                "SELECT COALESCE(SUM(total_refund), 0)"
                " FROM sale_returns WHERE sale_id = ?",
                (d5["sale_id"],)).fetchone()
            m_tot = sum(r["total_c"] for r in M.returns_full.values()
                        if r["sale_id"] == d5["sale_id"])
            check(f"انجراف فاتورة {d5['sale_id']}: مجموع مرتجعاتها"
                  f" الوحدوية عبر الشهور يطابق النموذج",
                  r2c(row[0]) == m_tot,
                  f"db={row[0]} model={m_tot} net={ms['net_c']}")
    print(f"  فواتير انجراف اكتمل إرجاعها: {drift_done} "
          f"من {len(DRIFT5)}")
    # مقارنة الربح الكلي للسنوات الخمس كاملة
    rep = profit_report_range("2030-01-01", "2034-12-31")
    exp = M.expected_report()
    check("السنوات الخمس كاملة: صافي الربح الكلي يطابق النموذج",
          abs(r2c(rep["net_profit"]) - exp["net_profit_c"]) <= 51
          and abs(r2c(rep["net_revenue"]) - exp["net_revenue_c"]) <= 1
          and abs(r2c(rep["cost"]) - exp["cost_c"]) <= 1,
          f"db={r2c(rep['net_profit'])} model={exp['net_profit_c']}")
    # إحصاء حالات السعر المشتق: كل الحالات ظهرت فعلًا
    for case_name, cnt in M.strip_case_census.items():
        check(f"إحصاء السعر المشتق: حالة {case_name} ظهرت فعلًا",
              cnt > 0, f"count={cnt}")
    check("إحصاء السعر المشتق: كل أعداد الشرائط الستة بيعت شرائطها",
          M.spb_sold >= {2, 3, 4, 5, 6, 10}, f"sold={M.spb_sold}")
    check("طلبات: تنبيهات وصول حدثت فعلًا خلال السنوات الخمس",
          M.alerts_total > 0, f"alerts={M.alerts_total}")
    check("حجم العمليات: مبيعات السنوات الخمس في نطاق واقعي"
          " (30k..65k)", 30000 <= STATS["sales"] <= 65000,
          f"sales={STATS['sales']}")
    check("حجم العمليات: مرتجعات شراء وحذف دفعات وحركات يدوية"
          " حدثت فعلًا", STATS["purchase_returns"] > 20
          and STATS["payments_deleted"] > 5
          and STATS["manual_entries"] > 10,
          f"pr={STATS['purchase_returns']} "
          f"pd={STATS['payments_deleted']} "
          f"me={STATS['manual_entries']}")
    elapsed = time.time() - started
    print("\n===== ملخص محاكاة منطق الخمس سنوات (السيستم كله) =====")
    print(f"الفحوص: {CHECKS['total']} — فشل: {CHECKS['failed']}")
    print(f"المبيعات: {STATS['sales']} (مرفوضة مشتركة: "
          f"{STATS['sales_refused']}) — بنود شرائط: "
          f"{STATS['strip_lines']}، بنود علب: {STATS['box_lines']}، "
          f"سلال تحليل/مختلطة: {STATS['decomp_carts']}")
    print(f"دفعات فرط فُتحت: {STATS['lots_opened']} — مرتجعات: "
          f"{STATS['returns']} (مرفوضة: {STATS['returns_refused']})")
    print(f"خصم نسبة: {STATS['percent_sales']} فاتورة — خصم مبلغ: "
          f"{STATS['amount_discount_sales']}")
    print(f"مشتريات: {STATS['purchases']} — مرتجعات شراء: "
          f"{STATS['purchase_returns']} — طلبات أُضيفت: "
          f"{STATS['requests_added']} — تنبيهات وصول: {M.alerts_total}")
    print(f"دفعات محذوفة بعكس: {STATS['payments_deleted']} — "
          f"حركات خزينة يدوية: {STATS['manual_entries']}")
    print(f"جرد تشغيلات: {STATS['counts_batch']} — جرد فرط: "
          f"{STATS['counts_opened']} — رفض تعريف: {STATS['def_refused']}"
          f" — تغيير/إزالة تعريف: {STATS['def_changed']}")
    print(f"إحصاء السعر المشتق: {M.strip_case_census}")
    print(f"ملاحظات موثقة (نتائج): {len(FINDINGS)}")
    for f in FINDINGS:
        print(f"  - {f}")
    print(f"زمن التشغيل: {elapsed:.0f} ثانية")
    return 1 if CHECKS["failed"] else 0


if __name__ == "__main__":
    sys.exit(main())
