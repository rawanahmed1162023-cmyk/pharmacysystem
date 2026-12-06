#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
محاكاة 10 سنوات «لكل الجديد» (بأمر المالك، 2026-12-06): تشغيل
صيدلية افتراضي من 2030-01-01 إلى 2039-12-31 (تشمل كبيستَي 2032
و2036) بثلاث ورديات، نجومُها الميزات الجديدة منذ 1.5.0:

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
  * مطابقة شاملة عند كل نهاية شهر: كميات كل التشغيلات، وكل
    دفعات الرصيد المفتوح (متبقٍّ وتكلفة خارجة وسلامة إغلاق)،
    ومخزون كل دواء بالشرائط، والخزينة وأرصدة العملاء بالقرش،
    وتقرير أرباح الشهر بصيغة إنتاج SQL الحالية، وحالة دفتر
    الطلبات وتوفره. وعند كل نهاية سنة: أرباح السنة وملخص
    وردية عيّنة ومسح كسور القرش في كل الأعمدة المالية ومسح
    بيع من دفعة/تشغيلة منتهية وسلامة التخصيصات وintegrity.

الافتراضات (مصرّح بها):
  * 240 دواءً (8 «مراسٍ» بأسعار مثبتة تصيب حالات السعر المشتق
    حتميًا + 232 عشوائية ~56% منها معرّفة الشرائط)، 32 عميلًا،
    20 موردًا، 3 مستخدمين (مالك + ورديتان).
  * مبيعات 19–26 فاتورة/يوم في 2030 بنمو مركّب ‎+3%‎ سنويًا
    (سنة 2039 بعامل ~1.30)، بنودها 1–4 أدوية؛ الشرائط حاضرة
    في أغلب السلال. مشتريات كل ~3 أيام (8–14 دواءً × 20–80
    علبة) بصلاحيات 20–900 يوم (15% قصيرة لضغط الانتهاء)،
    مرتجعات بيع 1–3 محاولات/يوم بذيل طويل عابر للسنوات،
    طلبات عملاء 0–4/يوم، دفعات عملاء 0–3/يوم، مصروفان/يوم،
    جرد أسبوعي (شطب منتهٍ + تسويات تشغيلات ودفعات مفتوحة).
  * التوقيت: الطوابع مخزنة UTC كما في الإنتاج (CURRENT_TIMESTAMP)،
    والمحاكاة بتوقيت Africa/Cairo (ضبط TZ قبل الاتصال).
  * synchronous = OFF وذاكرة تخزين أكبر: سرعة محاكاة فقط؛
    الإنتاج FULL منذ المرحلة 3ب (مثبت بفuzz الانهيار).

العتبات العملية (بأسلوب 1.4.0، عند سنتي القياس 5 و10): بحث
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

random.seed(20261210)
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
DB_DIR = os.environ.get("AGING_NEW10_DIR", "/tmp/aging_new10")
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
anchor("تحليل الشرائط لعلب وباقٍ في الخادم",
       "Math.floor(group.stripQuantity / stripsPerBox)", SRC_JS)
anchor("باقي الشرائط بمعامل القسمة",
       "group.stripQuantity % stripsPerBox", SRC_JS)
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

    def shift_expected(self, start_local, end_local, user_id):
        """توقع ملخص وردية من سجلات النموذج (نافذة محلية → UTC)."""
        s_utc, e_utc = utc_str(start_local), utc_str(end_local)
        sales_cash = sum(
            s["net_c"] - s["card_c"] - s["def_c"]
            for s in self.sales.values()
            if s["user"] == user_id and s_utc <= s["ts_utc"] < e_utc)
        refunds = sum(
            r[2] for r in self.returns.values()
            if r[0] == user_id and s_utc <= r[1] < e_utc)
        collections = sum(
            p[1] for p in self.payments.values()
            if p[3] == user_id and not p[4]
            and s_utc <= p[2] < e_utc)
        expenses = sum(
            amt for ts, usr, amt in self.expense_events
            if usr == user_id and s_utc <= ts < e_utc)
        return {"sales_cash": sales_cash - refunds,
                "collections": collections, "expenses": expenses,
                "expected": sales_cash - refunds + collections
                - expenses}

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
                "o_allocs": o_allocs, "returned": 0}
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
        for si_id, qty, _lc in pred["lines"]:
            b_allocs, o_allocs = pred["work"][si_id]
            ms["items"][si_id]["b_allocs"] = b_allocs
            ms["items"][si_id]["o_allocs"] = o_allocs
            ms["items"][si_id]["returned"] += qty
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
    for (med, qty, cost_c, price_c, expiry), bid in zip(
            items, drv["batch_ids"]):
        M.seq["batch"] = bid
        M.batches[bid] = {"med": med, "qty": qty, "cost_c": cost_c,
                          "expiry": expiry}
        M.batches_by_med.setdefault(med, []).append(bid)
        M.meds[med]["price_c"] = price_c
        heapq.heappush(EXPIRY_HEAP, (expiry, bid))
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
    if diff:
        M.agg_add(ts_local, adjustments=Fraction(diff * b["cost_c"]))
    return diff


def apply_count_opened_model(ts_local, opened_id, counted):
    lot = M.lots[opened_id]
    diff = counted - lot["remaining"]
    lot["remaining"] = counted
    lot["cost_out_c"] = strip_cum_c(lot["box_cost_c"], lot["total"],
                                    lot["total"] - counted)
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


def shift_summary_db(start_utc, end_utc, user_id):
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
    # ملخص وردية صباحية (مستخدم 2) في آخر يوم من السنة
    start_local = datetime(day.year, 12, 31, 8, 0)
    end_local = datetime(day.year, 12, 31, 16, 0)
    summ = shift_summary_db(utc_str(start_local), utc_str(end_local), 2)
    m_summ = M.shift_expected(start_local, end_local, 2)
    ok &= check(f"{tag}: ملخص وردية 31 ديسمبر الصباحية يطابق النموذج",
                summ == m_summ, f"db={summ} model={m_summ}")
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
        lambda: shift_summary_db(utc_str(st), utc_str(en), 2))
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
         "def_changed": 0, "lots_opened": 0}
RECENT_SALES = []       # أرقام فواتير حديثة (مرشحو مرتجع)
ALL_SALE_IDS = []

# المثبتات: (شرائط/علبة, سعر بيع بالقرش, تكلفة بالقرش) — أسعار ثابتة
# طوال العقد تضمن إحصاء كل حالات السعر المشتق
ANCHORS = {1: (2, 1500, 990), 2: (3, 3000, 1990), 3: (3, 1000, 660),
           4: (3, 930, 610), 5: (4, 2500, 1650), 6: (6, 1000, 660),
           7: (10, 3300, 2180), 8: (5, 1200, 790)}
SPB_CYCLE = [2, 3, 4, 5, 6, 10]
N_MEDS = 240
PCTS = [250, 500, 750, 1000, 1250, 1500, 2000, 333, 1667, 5000]
RESERVED_MED = 200      # محجوز لسيناريو الطلبات (لا شراء عشوائي مبكرًا)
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
            customer_id = R.randint(1, 30)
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
                   if M.available_units(mid, day) == 0]
            mid = R.choice(oos) if oos and R.random() < 0.6 \
                else R.randint(1, N_MEDS)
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
        if b and b["qty"] > 0 and b["expiry"] < day:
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
    live_b = [bid for bid, b in M.batches.items() if b["qty"] > 0]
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
    pool = [m for m in range(9, N_MEDS + 1)]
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
    if day in (date(2035, 3, 10), date(2038, 7, 1)):
        def xy_return(ts=datetime(day.year, day.month, day.day, 12, 0)):
            sale = M.sales[CRAFT["xy_sale"]]
            open_items = [(si, it) for si, it in sale["items"].items()
                          if it["qty"] - it["returned"] > 0]
            if open_items:
                si, it = open_items[0]
                qty = 1 if day.year == 2035 else \
                    it["qty"] - it["returned"]
                do_return(ts, 2, CRAFT["xy_sale"], [(si, qty)])
        at(12, 0, xy_return)
    return ops


def main():
    started = time.time()
    BASE_COST.update(seed())
    day0 = date(2030, 1, 1)
    t0 = datetime(2030, 1, 1, 7, 0)
    drv_manual(t0, 1, "in", 500000, "رصيد افتتاحي")
    init_items = make_purchase_items(
        [m for m in range(1, N_MEDS + 1) if m != RESERVED_MED], day0)
    drv = drv_purchase(datetime(2030, 1, 1, 7, 30), 1, 1, init_items)
    apply_purchase_model(datetime(2030, 1, 1, 7, 30), 1, init_items,
                         drv)
    con.commit()
    print("بدأت محاكاة العشر سنوات (2030 → 2039)...")
    perf = {}
    day = day0
    one = timedelta(days=1)
    while day <= date(2039, 12, 31):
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
                    if day >= date(2030, 2, 4) or m != RESERVED_MED]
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
        if day == date(2034, 12, 31):
            perf["2034"] = perf_checkpoint("نهاية 2034", day)
        if day == date(2039, 12, 31):
            perf["2039"] = perf_checkpoint("نهاية 2039", day)
        if day.month == 12 and day.day == 31:
            print(f"  انتهت سنة {day.year}: فحوص متراكمة "
                  f"{CHECKS['total']}، فشل {CHECKS['failed']}، "
                  f"مبيعات {STATS['sales']}، مرتجعات {STATS['returns']}")
        day = nxt
    # مقارنة الربح الكلي للعقد كاملًا
    rep = profit_report_range("2030-01-01", "2039-12-31")
    exp = M.expected_report()
    check("العقد كاملًا: صافي الربح الكلي يطابق النموذج",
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
    check("طلبات: تنبيهات وصول حدثت فعلًا خلال العقد",
          M.alerts_total > 0, f"alerts={M.alerts_total}")
    check("حجم العمليات: مبيعات العقد في نطاق واقعي (60k..130k)",
          60000 <= STATS["sales"] <= 130000, f"sales={STATS['sales']}")
    elapsed = time.time() - started
    print("\n===== ملخص محاكاة العشر سنوات (الميزات الجديدة) =====")
    print(f"الفحوص: {CHECKS['total']} — فشل: {CHECKS['failed']}")
    print(f"المبيعات: {STATS['sales']} (مرفوضة مشتركة: "
          f"{STATS['sales_refused']}) — بنود شرائط: "
          f"{STATS['strip_lines']}، بنود علب: {STATS['box_lines']}، "
          f"سلال تحليل/مختلطة: {STATS['decomp_carts']}")
    print(f"دفعات فرط فُتحت: {STATS['lots_opened']} — مرتجعات: "
          f"{STATS['returns']} (مرفوضة: {STATS['returns_refused']})")
    print(f"خصم نسبة: {STATS['percent_sales']} فاتورة — خصم مبلغ: "
          f"{STATS['amount_discount_sales']}")
    print(f"مشتريات: {STATS['purchases']} — طلبات أُضيفت: "
          f"{STATS['requests_added']} — تنبيهات وصول: {M.alerts_total}")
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
