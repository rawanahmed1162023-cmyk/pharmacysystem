#!/usr/bin/env python3
"""المرحلة 113 (داخل 2.19.28): دفعتا التقارير والربح.

السلوك الخادمي في phase113_reports_profit_node.js
(معالجات حقيقية، أرقام مستقلة بالقرش). هنا سلوك
الواجهة الفعلي: دوال حقيقية مستخرجة من index.html
تُشغَّل في node على DOM وهمي — فترة الأكثر مبيعًا
الصارمة، مسح الأرقام القديمة، مطبوعة بتحذيرات الشاشة،
كارت بفترة مخصصة وصافي شراء، بحث سجل خادمي، تواريخ
مقلوبة، سقوف صادقة، فواصل ألوف و«(خسارة)» و‎-0.00‎.
الدفعة 3 (خاسر/راكد، سرية سعر الشراء) قرارا أحمد:
يُتحقق أنها لم تُبنَ.
"""
import os
import pathlib
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


def extract(name):
    """استخراج دالة حقيقية بأقواس متوازنة مع تجاهل
    النصوص والتعليقات والقوالب."""
    for prefix in (f"async function {name}(", f"function {name}("):
        start = HTML.find(prefix)
        if start >= 0:
            break
    assert start >= 0, name
    i = HTML.index("{", start)
    depth = 0
    state = None
    while i < len(HTML):
        ch = HTML[i]
        nxt = HTML[i + 1] if i + 1 < len(HTML) else ""
        if state == "line":
            if ch == "\n":
                state = None
        elif state == "block":
            if ch == "*" and nxt == "/":
                state = None
                i += 1
        elif state in ("'", '"', "`"):
            if ch == "\\":
                i += 1
            elif ch == state:
                state = None
        else:
            if ch == "/" and nxt == "/":
                state = "line"
            elif ch == "/" and nxt == "*":
                state = "block"
            elif ch in ("'", '"', "`"):
                state = ch
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    return HTML[start:i + 1]
        i += 1
    raise AssertionError(name)


FUNCS = [
    "formatReportMoney", "formatReportProfit",
    "formatMoney", "friendlyErrorMessage",
    "clearProfitReportNumbers", "clearReportRows",
    "reportPeriodDatesText", "fillReportPrintMeta",
    "printProfitReport", "onProfitPeriodChange",
    "loadProfitReport", "onTopMedicinesPeriodChange",
    "loadTopMedicines", "onMovementPeriodChange",
    "loadMedicineMovement", "openReports",
    "saleLocalDate", "saleUsedPaymentMethod",
    "filteredSalesHistory", "resetSalesHistoryLimit",
    "onSalesHistorySearchInput", "renderSalesHistory",
    "loadPurchaseHistory", "showMoreShiftClosings",
    "loadShiftClosings", "shiftSummaryEntries",
]

# ثوابت/حالة حقيقية من الملف نفسه
const_start = HTML.index("const PROFIT_REPORT_IDS = [")
const_end = HTML.index("];", const_start) + 2
profit_ids = HTML[const_start:const_end]

HARNESS_HEAD = r"""
'use strict';
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name +
    (detail ? ' :: ' + detail : '')); }
}
class El {
  constructor(tag) {
    this.tagName = tag; this.children = [];
    this._text = ''; this.value = ''; this.colSpan = 1;
    this.dataset = {}; this.options = []; this.selectedIndex = 0;
    const set = new Set();
    this.classList = {
      add: (c) => set.add(c),
      remove: (c) => set.delete(c),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          set.has(c) ? set.delete(c) : set.add(c);
        } else if (force) set.add(c); else set.delete(c);
      }
    };
  }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() {
    return this._text + this.children.map(c => c.textContent).join(' ');
  }
  appendChild(c) { this.children.push(c); return c; }
  replaceChildren(...kids) { this.children = kids; this._text = ''; }
  addEventListener() {}
  querySelectorAll() { return []; }
}
const els = {};
const document = {
  getElementById(id) {
    if (!els[id]) els[id] = new El('div');
    return els[id];
  },
  createElement(tag) { return new El(tag); }
};
let alerts = [];
const alert = (m) => alerts.push(String(m));
let api = {};
let currentUserInfo = { id: 1, role: 'owner' };
const normalizeArabic = (s) => String(s || '').trim();
const localDateString = (d) => {
  const date = d || new Date();
  return date.getFullYear() + '-' +
    String(date.getMonth() + 1).padStart(2, '0') + '-' +
    String(date.getDate()).padStart(2, '0');
};
const formatLocalDateTime = (v) =>
  v ? String(v).slice(0, 16).replace('T', ' ') : '—';
const roleName = () => 'مالك';
const shiftCashboxLabel = () => 'حركة';
const formatShiftPeriodEnd = (v) => formatLocalDateTime(v);
const unitsStockLabel = (item, v) => String(v);
const decomposedLabel = (v) => String(v);
const fillPrintHeader = () => {};
const setPrintContext = () => {};
const showPrintSection = () => {};
const showSection = () => {};
let fillMovementCalls = 0;
const fillMovementMedicines = async () => { fillMovementCalls++; };
const prepareShiftPanel = async () => {};
const refreshShiftStatusLine = async () => {};
let salesHistoryAll = [];
let salesHistoryRange = 'all';
let salesHistoryLimit = 200;
const SALES_HISTORY_PAGE = 200;
let salesHistoryServerResults = [];
let salesHistorySearchSeq = 0;
let salesHistorySearchTimer = null;
let shiftClosingsLimit = 100;
const tick = () => new Promise(r => setTimeout(r, 30));
const wait = (ms) => new Promise(r => setTimeout(r, ms));
"""

HARNESS_BODY = r"""
(async () => {
  // 1) تنسيق: فواصل ألوف، ‎-0.00‎، خسارة
  check('thousands separator keeps piasters',
    formatReportMoney(485250.75) === '485,250.75',
    formatReportMoney(485250.75));
  check('-0.00 becomes 0.00',
    formatReportMoney(-0.001) === '0.00' &&
    formatReportMoney(-0) === '0.00');
  check('negative profit labelled loss',
    formatReportProfit(-950) === '-950.00 (خسارة)',
    formatReportProfit(-950));
  check('positive profit no loss label',
    formatReportProfit(240) === '240.00');

  // 2) فترة المطبوعة تنتهي باليوم
  const today = localDateString();
  const monthText = reportPeriodDatesText('month', '', '');
  check('month period ends today',
    monthText.includes('إلى ' + today) &&
    monthText.includes('حتى اليوم'), monthText);
  const yearText = reportPeriodDatesText('year', '', '');
  check('year period ends today not Dec 31 claim',
    yearText.includes('إلى ' + today) &&
    yearText.includes('حتى اليوم'), yearText);

  // 3) الأكثر مبيعًا: تاريخ واحد خطأ صريح بلا سقوط
  let topCalls = [];
  api = { getTopMedicines: async (...a) => {
    topCalls.push(a); return []; } };
  document.getElementById('topMedicinesPeriod').value = 'all';
  document.getElementById('topMedicinesSort').value = 'quantity';
  document.getElementById('topMedicinesFrom').value = '2026-12-01';
  document.getElementById('topMedicinesTo').value = '';
  document.getElementById('topMedicinesRows').textContent = 'قديم 300';
  alerts = [];
  check('top single custom date refused',
    await loadTopMedicines() === false);
  check('top single date no server call', topCalls.length === 0);
  check('top single date explicit alert',
    alerts.some(a => a.includes('معًا')), alerts.join('|'));
  check('top stale rows cleared',
    !document.getElementById('topMedicinesRows')
      .textContent.includes('قديم'));
  // مقلوبة
  document.getElementById('topMedicinesTo').value = '2026-11-01';
  alerts = [];
  check('top inverted dates refused',
    await loadTopMedicines() === false &&
    alerts.some(a => a.includes('بعد تاريخ نهايتها')));
  check('top inverted no server call', topCalls.length === 0);
  // تغيير الجاهزة يمسح المخصصين ويحمّل
  document.getElementById('topMedicinesPeriod').value = 'month';
  onTopMedicinesPeriodChange();
  await tick();
  check('top preset change clears custom dates',
    document.getElementById('topMedicinesFrom').value === '' &&
    document.getElementById('topMedicinesTo').value === '');
  check('top preset change reloads month',
    topCalls.length === 1 && topCalls[0][0] === 'month' &&
    topCalls[0][3] === null, JSON.stringify(topCalls));
  check('top period line shown',
    document.getElementById('topMedicinesPeriodLine')
      .textContent.includes('أعلى 20') &&
    document.getElementById('topMedicinesPeriodLine')
      .textContent.includes(today),
    document.getElementById('topMedicinesPeriodLine').textContent);
  // نجاح بتنسيق وخسارة
  api = { getTopMedicines: async () => [{
    name: 'دواء', barcode: '1', sold_qty: 10, returned_qty: 1,
    net_qty: 9, revenue: 485250.75, cost: 485260.75,
    profit: -10, strips_per_box: null, tablets_per_box: null
  }] };
  check('top success', await loadTopMedicines() === true);
  const topRowText =
    document.getElementById('topMedicinesRows').textContent;
  check('top row thousands + loss',
    topRowText.includes('485,250.75') &&
    topRowText.includes('-10.00 (خسارة)'), topRowText);
  // فشل يمسح القديم
  api = { getTopMedicines: async () => { throw new Error('x'); } };
  alerts = [];
  check('top failure returns false',
    await loadTopMedicines() === false);
  check('top failure clears stale numbers',
    !document.getElementById('topMedicinesRows')
      .textContent.includes('485,250.75'));

  // 4) الربح: نجاح بتنسيق/خسارة/سطر فترة، وفشل يمسح
  const profitReport = {
    invoice_count: 3, total_sales: 1000, total_discount: 50,
    total_card: -950, total_wallet: 0, total_instapay: 0,
    total_cost: 360, total_returns: 100, total_return_cost: 40,
    uncosted_sales: 400, gross_profit: 240,
    total_expenses: 300, total_inventory_adjustment: 0,
    total_manual_in: 0, total_manual_out: 0, total_manual_net: 0,
    net_profit: -60, net_profit_after_manual: -60
  };
  api = { getProfitReport: async () => profitReport };
  document.getElementById('reportPeriod').value = 'month';
  document.getElementById('reportFrom').value = '';
  document.getElementById('reportTo').value = '';
  check('profit success', await loadProfitReport() === true);
  check('profit gross 240 shown',
    document.getElementById('reportProfit').textContent === '240.00');
  check('profit net loss labelled',
    document.getElementById('reportNetProfit').textContent ===
      '-60.00 (خسارة)');
  check('profit card -950 shown',
    document.getElementById('reportCard').textContent === '-950.00');
  check('profit period line ends today',
    document.getElementById('reportPeriodLine')
      .textContent.includes(today));
  api = { getProfitReport: async () => { throw new Error('x'); } };
  alerts = [];
  check('profit failure false', await loadProfitReport() === false);
  check('profit failure clears stale numbers',
    document.getElementById('reportProfit').textContent === '—' &&
    document.getElementById('reportSales').textContent === '—');

  // 5) مطبوعة الربح: تسميات صادقة + تحذيرات الشاشة
  api = { getProfitReport: async () => profitReport };
  check('print profit ok', await printProfitReport() === true);
  const printText =
    document.getElementById('printReportBody').textContent;
  check('print labels honest formulas',
    printText.includes('للعلم — داخل صافي المبيعات') &&
    printText.includes('صافي المبيعات − مبيعات بلا تكلفة') &&
    printText.includes('إجمالي الربح − المصروفات') &&
    printText.includes('بعد استردادات مرتجعات الفترة'),
    printText.slice(0, 400));
  check('print carries screen warnings verbatim',
    printText.includes('ليست نقد درج ولا تسوية وسيلة') &&
    printText.includes('أصناف اتباعت من غير سعر شراء معروف'));
  check('print period ends today',
    document.getElementById('printReportPeriod')
      .textContent.includes(today));
  api = { getProfitReport: async () =>
    ({ ...profitReport, uncosted_sales: 0 }) };
  await printProfitReport();
  check('print no uncosted warning when zero',
    !document.getElementById('printReportBody')
      .textContent.includes('من غير سعر شراء معروف'));

  // 6) كارت الحركة: مخصص + صافي شراء + لحظة العرض
  let movementArgs = null;
  const card = {
    name: 'دواء الكارت', barcode: '9', purchased_qty: 150,
    purchase_cost: 13000, sold_qty: 0, revenue: 0,
    returns_value: 0, sales_returned_qty: 0, net_qty: 0,
    purchase_returned_qty: 40, purchase_returned_value: 3200,
    net_purchase_cost: 9800, adjustments_net: 0,
    current_stock: 110, expired_stock: 0,
    strips_per_box: null, tablets_per_box: null
  };
  api = { getMedicineMovement: async (...a) => {
    movementArgs = a; return card; } };
  document.getElementById('movementMedicine').value = '7';
  document.getElementById('movementPeriod').value = 'all';
  document.getElementById('movementFrom').value = '2026-12-01';
  document.getElementById('movementTo').value = '';
  alerts = [];
  check('movement single custom date refused',
    await loadMedicineMovement() === false && movementArgs === null);
  document.getElementById('movementTo').value = '2026-12-24';
  check('movement custom success',
    await loadMedicineMovement() === true);
  check('movement range passed to server',
    movementArgs[2] && movementArgs[2].from === '2026-12-01' &&
    movementArgs[2].to === '2026-12-24',
    JSON.stringify(movementArgs));
  const cardText =
    document.getElementById('movementRows').textContent;
  check('movement return value + net purchase 9,800',
    cardText.includes('خصم المورد في مرتجع المشتريات') &&
    cardText.includes('3,200.00') &&
    cardText.includes('صافي تكلفة الشراء') &&
    cardText.includes('9,800.00'), cardText);
  check('movement stock labelled moment of display',
    cardText.includes('المخزون لحظة العرض') &&
    cardText.includes('مش نهاية الفترة'));
  check('movement period line custom + stock note',
    document.getElementById('movementPeriodLine')
      .textContent.includes('2026-12-01') &&
    document.getElementById('movementPeriodLine')
      .textContent.includes('لحظة العرض'));
  api = { getMedicineMovement: async () => {
    throw new Error('x'); } };
  check('movement failure clears stale',
    await loadMedicineMovement() === false &&
    !document.getElementById('movementRows')
      .textContent.includes('9,800.00'));

  // 7) فتح القسم يحدّث الربح والأكثر مبيعًا والكارت المختار
  let opened = { profit: 0, top: 0, movement: 0 };
  api = {
    getProfitReport: async () => { opened.profit++; return profitReport; },
    getTopMedicines: async () => { opened.top++; return []; },
    getMedicineMovement: async () => { opened.movement++; return card; },
    getShiftClosings: async () => []
  };
  document.getElementById('movementMedicine').value = '7';
  document.getElementById('movementFrom').value = '';
  document.getElementById('movementTo').value = '';
  document.getElementById('topMedicinesFrom').value = '';
  document.getElementById('topMedicinesTo').value = '';
  await openReports();
  check('openReports refreshes profit+top+movement',
    opened.profit === 1 && opened.top === 1 &&
    opened.movement === 1, JSON.stringify(opened));

  // 8) سجل الفواتير: مقلوبة صريحة + بحث خادمي موصّل
  salesHistoryAll = [{
    id: 1, total: 150.50, paid_cash: 150.50, paid_card: 0,
    paid_wallet: 0, paid_instapay: 0, deferred_amount: 0,
    customer_name: 'عميل', returned_total: 0,
    created_at: '2026-12-24 10:00:00'
  }];
  document.getElementById('salesHistorySearch').value = '';
  document.getElementById('salesHistoryMethod').value = 'all';
  document.getElementById('salesHistoryFrom').value = '2026-12-24';
  document.getElementById('salesHistoryTo').value = '2026-12-01';
  renderSalesHistory();
  check('sales history inverted dates explicit',
    document.getElementById('salesHistoryRows')
      .textContent.includes('بعد تاريخ نهايتها') &&
    document.getElementById('salesHistoryCount')
      .textContent.includes('بعد تاريخ نهايتها'));
  document.getElementById('salesHistoryFrom').value = '';
  document.getElementById('salesHistoryTo').value = '';
  let salesSearchArgs = [];
  api = { getSales: async (opts) => {
    salesSearchArgs.push(opts);
    return [{
      id: 999, total: 10, paid_cash: 10, paid_card: 0,
      paid_wallet: 0, paid_instapay: 0, deferred_amount: 0,
      customer_name: 'قديم', returned_total: 0,
      created_at: '2020-01-01 10:00:00'
    }];
  } };
  document.getElementById('salesHistorySearch').value = '999';
  onSalesHistorySearchInput();
  await wait(350);
  check('sales server search wired by id',
    salesSearchArgs.length === 1 &&
    salesSearchArgs[0].search === '999',
    JSON.stringify(salesSearchArgs));
  check('sales older invoice rendered from server',
    document.getElementById('salesHistoryRows')
      .textContent.includes('999'));
  document.getElementById('salesHistorySearch').value = '150.50';
  onSalesHistorySearchInput();
  await wait(350);
  check('sales amount search stays local',
    salesSearchArgs.length === 1 &&
    document.getElementById('salesHistoryRows')
      .textContent.includes('150.50'));

  // 9) سجل المشتريات مقلوب صريح بلا نداء خادم
  let purchaseCalls = 0;
  api = { getPurchases: async () => { purchaseCalls++; return []; } };
  document.getElementById('purchaseHistorySearch').value = '';
  document.getElementById('purchaseHistoryFrom').value = '2026-12-24';
  document.getElementById('purchaseHistoryTo').value = '2026-12-01';
  await loadPurchaseHistory();
  check('purchase history inverted explicit, no server call',
    purchaseCalls === 0 &&
    document.getElementById('purchaseHistoryCount')
      .textContent.includes('بعد تاريخ نهايتها'));

  // 10) تقفيلات: أحدث 100 صادقة + عرض المزيد
  const closing = (i) => ({
    display_name: 'المالك', username: 'owner',
    period_from: '2026-12-24T00:00:00Z',
    period_to: '2026-12-24T10:00:00Z',
    expected_cents: 48525075, counted_cents: 48525075,
    variance_cents: 0, created_at: '2026-12-24 10:00:00'
  });
  let closingsArgs = [];
  api = { getShiftClosings: async (opts) => {
    closingsArgs.push(opts);
    const n = opts.limit >= 200 ? 105 : 100;
    return Array.from({ length: n }, (_, i) => closing(i));
  } };
  shiftClosingsLimit = 100;
  await loadShiftClosings();
  const summaryText =
    document.getElementById('shiftClosingsSummary').textContent;
  check('closings summary honest latest 100',
    summaryText.includes('أحدث 100 تقفيل') &&
    summaryText.includes('كل المعروض من غير فرق') &&
    !summaryText.includes('وكلها من غير فرق'), summaryText);
  check('closings money thousands separator',
    document.getElementById('shiftClosingsRows')
      .textContent.includes('485,250.75'));
  check('closings more button visible at cap',
    !document.getElementById('shiftClosingsMoreBtn')
      .classList.contains('hidden'));
  showMoreShiftClosings();
  await tick();
  check('closings more raises limit to 200',
    closingsArgs[closingsArgs.length - 1].limit === 200 &&
    document.getElementById('shiftClosingsSummary')
      .textContent.includes('أحدث 105 تقفيل'));
  check('closings more hidden when exhausted',
    document.getElementById('shiftClosingsMoreBtn')
      .classList.contains('hidden'));

  // 11) ملخص الوردية: فواصل و‎-0.00‎
  const base = {
    display_name: 'المالك', username: 'owner', role: 'owner',
    sales_count: 1, sales_total: 485250.75,
    expected_drawer_net: -0.001, closing: undefined,
    cashbox: [], target_chain_net: undefined,
    unattributed_count: 0, audit_count: 1
  };
  const summary = new Proxy(base, {
    get: (t, k) => (k in t ? t[k] : 0)
  });
  const entriesText = shiftSummaryEntries(summary)
    .map(e => e.join(' ')).join(' | ');
  check('shift entries thousands separator',
    entriesText.includes('485,250.75'), entriesText.slice(0, 200));
  check('shift entries no -0.00',
    !entriesText.includes('-0.00'), entriesText.slice(0, 300));

  console.log('phase113 ui: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.log('FAIL: harness error :: ' + error.stack);
  process.exit(1);
});
"""

harness = (HARNESS_HEAD + "\n" + profit_ids + "\n" +
           "\n".join(extract(name) for name in FUNCS) +
           "\n" + HARNESS_BODY)

# فحوص ثابتة حيث النص هو العيب/التسمية
check("top default month selected",
      'id="topMedicinesPeriod" onchange="onTopMedicinesPeriodChange()"' in HTML
      and HTML.count('<option value="month" selected>الشهر الحالي</option>') >= 2)
check("sales cap note honest 5000",
      "أحدث 5000 فاتورة" in HTML and "salesHistoryCapNote" in HTML)
check("closings heading honest latest 100",
      "سجل تقفيلات الورديات (أحدث 100 تقفيل)" in HTML)
check("movement custom inputs present",
      'id="movementFrom"' in HTML and 'id="movementTo"' in HTML)
check("period lines present",
      all(f'id="{i}"' in HTML for i in
          ("reportPeriodLine", "topMedicinesPeriodLine",
           "movementPeriodLine")))
check("old payment label gone everywhere",
      "من مبيعات الفترة فقط" not in HTML
      and "من مبيعات الفترة فقط" not in GUIDE)
check("honest labels on screen",
      "للعلم — داخل صافي المبيعات أصلًا" in HTML
      and "صافي المبيعات − مبيعات بلا تكلفة مسجلة" in HTML
      and "إجمالي الربح − المصروفات + تسويات الجرد" in HTML
      and "بعد استردادات مرتجعات الفترة" in HTML)
# الدفعة 3 لم تُبنَ: لا ترتيب خاسر/راكد في القائمة
sort_block = HTML[HTML.index('id="topMedicinesSort"'):]
sort_block = sort_block[:sort_block.index("</select>")]
check("batch3 loser/stagnant sort not built",
      "خاسر" not in sort_block and "راكد" not in sort_block
      and sort_block.count("<option") == 3)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")

with tempfile.TemporaryDirectory() as tmp:
    ui_path = pathlib.Path(tmp) / "phase113_ui.js"
    ui_path.write_text(harness, encoding="utf-8")
    result = subprocess.run(
        ["node", str(ui_path)], cwd=ROOT, env=env,
        capture_output=True, text=True, timeout=300)
    print(result.stdout.strip())
    if result.returncode != 0:
        print(result.stderr.strip()[-2000:])
    check("phase113 ui battery green", result.returncode == 0)

result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase113_reports_profit_node.js")],
    cwd=ROOT, env=env, capture_output=True, text=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-2000:])
check("phase113 node server battery green", result.returncode == 0)

print(f"phase113_reports_profit: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
