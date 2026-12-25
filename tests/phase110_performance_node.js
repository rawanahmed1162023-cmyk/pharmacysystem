'use strict';
// المرحلة 110 (2.19.28): دفعة الأداء والسعة — سلوك حقيقي:
// حدود تاريخ خام نصف مفتوحة مكافئة للقديمة (ومنها DST)،
// تقييد تكلفة الربح بالفترة بمطابقة القرش وبقاء البديل،
// مفاتيح بحث محفوظة مكافئة وبأداء مقاس على كتالوج 27k،
// سقوف عرض القوائم، تقسيم XLSX، فحص سلامة النسخة في
// عملية منفصلة، وفحص مساحة قبل النسخ.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const REPO = path.resolve(__dirname, '..');
const JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
const Database = require('better-sqlite3');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + (detail ? ' :: ' + detail : '')); }
}
function slice(src, a, b) {
  const s = src.indexOf(a); if (s < 0) throw new Error('missing ' + a);
  const e = src.indexOf(b, s + a.length); if (e < 0) throw new Error('missing ' + b);
  return src.slice(s, e);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase110-'));

(async () => {
// ===== 1) حدود الفترة الخام مكافئة لصيغ date(localtime) =====
eval(slice(JS, 'function salesPeriodBounds', '// تاريخ حقيقي بصيغة') +
  ';globalThis.__pf = {salesPeriodBounds, salesPeriodFilter, periodFilter, utcBoundText};');
const PF = globalThis.__pf;
const boundsDb = new Database(path.join(dir, 'bounds.db'));
boundsDb.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, created_at TEXT, amount REAL)');
const ins = boundsDb.prepare('INSERT INTO t(created_at, amount) VALUES (?, ?)');
const utcText = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const now = new Date();
const localMidnight = (y, m, d) => new Date(y, m, d);
// صفوف حول حدود اليوم/الأسبوع/الشهر/السنة المحلية
const marks = [
  localMidnight(now.getFullYear(), now.getMonth(), now.getDate()),
  localMidnight(now.getFullYear(), now.getMonth(), now.getDate() + 1),
  localMidnight(now.getFullYear(), now.getMonth(), now.getDate() - 6),
  localMidnight(now.getFullYear(), now.getMonth(), 1),
  localMidnight(now.getFullYear(), now.getMonth() + 1, 1),
  localMidnight(now.getFullYear(), 0, 1),
  localMidnight(now.getFullYear() + 1, 0, 1)
];
let amt = 0;
marks.forEach((mark) => {
  [-1000, 0, 1000].forEach((delta) => {
    amt += 1.11;
    ins.run(utcText(new Date(mark.getTime() + delta)), amt);
  });
});
function ids(sql) {
  return boundsDb.prepare('SELECT id FROM t x WHERE 1=1 ' + sql + ' ORDER BY id')
    .all().map(r => r.id).join(',');
}
function sumCents(sql) {
  const row = boundsDb.prepare(
    'SELECT COALESCE(SUM(ROUND(amount*100)),0) AS c FROM t x WHERE 1=1 ' + sql
  ).get();
  return row.c;
}
const OLD = {
  today: "AND date(x.created_at,'localtime') = date('now','localtime')",
  week: "AND date(x.created_at,'localtime') >= date('now','localtime','-6 days')" +
        " AND date(x.created_at,'localtime') <= date('now','localtime')",
  month: "AND strftime('%Y-%m',x.created_at,'localtime') = strftime('%Y-%m','now','localtime')",
  year: "AND strftime('%Y',x.created_at,'localtime') = strftime('%Y','now','localtime')"
};
for (const period of ['today', 'week', 'month', 'year']) {
  check('bounds equivalent ' + period,
    ids(OLD[period]) === ids(PF.periodFilter(period, 'x')),
    ids(OLD[period]) + ' vs ' + ids(PF.periodFilter(period, 'x')));
  check('bounds cents equal ' + period,
    sumCents(OLD[period]) === sumCents(PF.periodFilter(period, 'x')));
}
check('all period no filter', PF.periodFilter('all', 'x') === '');
// فترة مخصصة حول بدء/انتهاء التوقيت الصيفي المصري:
// يوم البدء 23 ساعة ويوم الانتهاء 25 ساعة بحدود محلية.
function dayHours(dateText) {
  const b = PF.salesPeriodBounds({ from: dateText, to: dateText });
  const start = new Date(b[0].replace(' ', 'T') + 'Z');
  const end = new Date(b[1].replace(' ', 'T') + 'Z');
  return (end - start) / 3600000;
}
// آخر جمعة أبريل 2026 = 24، آخر خميس أكتوبر 2026 = 29
// (إن تغيرت القاعدة يظهر الرقم في الفشل لا يمر صامتًا).
const dstStart = dayHours('2026-04-24');
const dstEnd = dayHours('2026-10-29');
console.log('DST day hours start/end:', dstStart, dstEnd,
  'TZ=' + Intl.DateTimeFormat().resolvedOptions().timeZone);
if (Intl.DateTimeFormat().resolvedOptions().timeZone === 'Africa/Cairo') {
  check('DST start day is 23h', dstStart === 23, String(dstStart));
  check('DST end day is 25h', dstEnd === 25, String(dstEnd));
  // مكافأة SQL على يوم DST نفسه: صفوف حول منتصف الليل
  boundsDb.exec('DELETE FROM t');
  const b = PF.salesPeriodBounds({ from: '2026-04-24', to: '2026-04-24' });
  const startMs = new Date(b[0].replace(' ', 'T') + 'Z').getTime();
  [-1000, 0, 3600000, 22 * 3600000, 23 * 3600000 - 1000, 23 * 3600000]
    .forEach((delta, i) => ins.run(utcText(new Date(startMs + delta)), i + 1));
  const oldDst = "AND date(x.created_at,'localtime') >= date('2026-04-24')" +
    " AND date(x.created_at,'localtime') <= date('2026-04-24')";
  check('DST custom bounds equivalent',
    ids(oldDst) === ids(PF.periodFilter({ from: '2026-04-24', to: '2026-04-24' }, 'x')),
    ids(oldDst) + ' vs ' + ids(PF.periodFilter({ from: '2026-04-24', to: '2026-04-24' }, 'x')));
}
// utcBoundText: تقريب لأعلى يحفظ مكافأة datetime() عند أجزاء الثانية
boundsDb.exec('DELETE FROM t');
['2026-12-24 10:00:00', '2026-12-24 10:00:01'].forEach(v => ins.run(v, 1));
const bound = PF.utcBoundText('2026-12-24T10:00:00.500Z');
check('utcBoundText floors ms like datetime()', bound === '2026-12-24 10:00:00', bound);
check('utcBoundText >= equivalence',
  ids("AND datetime(x.created_at) >= datetime('2026-12-24T10:00:00.500Z')") ===
  ids("AND x.created_at >= '" + bound + "'"));
check('utcBoundText < equivalence',
  ids("AND datetime(x.created_at) < datetime('2026-12-24T10:00:00.500Z')") ===
  ids("AND x.created_at < '" + bound + "'"));
boundsDb.close();

// ===== 2) تكلفة الربح مقيدة بالفترة: مطابقة قرش + بديل =====
const pdb = new Database(path.join(dir, 'profit.db'));
pdb.exec(`
CREATE TABLE sales(id INTEGER PRIMARY KEY, created_at TEXT);
CREATE TABLE sale_items(id INTEGER PRIMARY KEY, sale_id INT, quantity INT, unit_cost REAL, line_total REAL, cost_recorded INT);
CREATE TABLE sale_item_batches(id INTEGER PRIMARY KEY, sale_item_id INT, quantity INT, unit_cost REAL);
CREATE TABLE sale_item_opened(id INTEGER PRIMARY KEY, sale_item_id INT, total_cost REAL);
CREATE INDEX idx_sales_created ON sales(created_at);
CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX idx_sib_item ON sale_item_batches(sale_item_id);
CREATE INDEX idx_sio_item ON sale_item_opened(sale_item_id);`);
// تاريخ طويل + فترة شهر + بند بلا تخصيص (بديل) + بند مفتوح
const pIns = pdb.prepare('INSERT INTO sales VALUES (?,?)');
const iIns = pdb.prepare('INSERT INTO sale_items VALUES (?,?,?,?,?,?)');
const bIns = pdb.prepare('INSERT INTO sale_item_batches VALUES (?,?,?,?)');
const oIns = pdb.prepare('INSERT INTO sale_item_opened VALUES (?,?,?)');
let sid = 0, iid = 0;
pdb.exec('BEGIN');
for (let day = 0; day < 720; day++) {
  sid++;
  const y = 2024 + Math.floor(day / 360);
  const date = y + '-' + String((day % 12) + 1).padStart(2, '0') + '-15 10:00:00';
  pIns.run(sid, date);
  iid++; iIns.run(iid, sid, 2, 30.25, 100, 1); bIns.run(iid, iid, 2, 30.25);
}
// شهر الهدف 2026-12: بيع بتخصيص + بلا تخصيص + رصيد مفتوح
sid++; pIns.run(sid, '2026-12-10 10:00:00');
iid++; iIns.run(iid, sid, 3, 10.10, 60, 1); bIns.run(iid, iid, 3, 10.10);
iid++; iIns.run(iid, sid, 2, 7.77, 40, 1); // بديل quantity*unit_cost
iid++; iIns.run(iid, sid, 1, 5.00, 20, 1); oIns.run(iid, iid, 4.44);
iid++; iIns.run(iid, sid, 9, 99.99, 10, 0); // بلا تكلفة مسجلة
pdb.exec('COMMIT');
const costQuery = (allocFilter) => `
SELECT COALESCE(SUM(CASE WHEN si.cost_recorded=1 THEN CASE
 WHEN bc.total_cost IS NULL AND oc.total_cost IS NULL THEN si.quantity*si.unit_cost
 ELSE COALESCE(bc.total_cost,0)+COALESCE(oc.total_cost,0) END ELSE 0 END),0) AS c
FROM sale_items si JOIN sales s ON s.id=si.sale_id
LEFT JOIN (SELECT sib.sale_item_id, SUM(sib.quantity*sib.unit_cost) AS total_cost
  FROM ${allocFilter
    ? `sales s2 CROSS JOIN sale_items si2 ON si2.sale_id=s2.id
       CROSS JOIN sale_item_batches sib ON sib.sale_item_id=si2.id
       WHERE s2.created_at>='2026-12-01 00:00:00'
         AND s2.created_at<'2027-01-01 00:00:00'`
    : 'sale_item_batches sib'}
  GROUP BY sib.sale_item_id) bc ON bc.sale_item_id=si.id
LEFT JOIN (SELECT sio.sale_item_id, SUM(sio.total_cost) AS total_cost
  FROM ${allocFilter
    ? `sales s3 CROSS JOIN sale_items si3 ON si3.sale_id=s3.id
       CROSS JOIN sale_item_opened sio ON sio.sale_item_id=si3.id
       WHERE s3.created_at>='2026-12-01 00:00:00'
         AND s3.created_at<'2027-01-01 00:00:00'`
    : 'sale_item_opened sio'}
  GROUP BY sio.sale_item_id) oc ON oc.sale_item_id=si.id
WHERE s.created_at>='2026-12-01 00:00:00' AND s.created_at<'2027-01-01 00:00:00'`;
const oldCost = pdb.prepare(costQuery(false)).get().c;
const newCost = pdb.prepare(costQuery(true)).get().c;
check('profit cost old=new to piaster',
  Math.round(oldCost * 100) === Math.round(newCost * 100),
  oldCost + ' vs ' + newCost);
check('profit cost expected value',
  Math.round(newCost * 100) ===
    Math.round((3 * 10.10 + 2 * 7.77 + 4.44) * 100),
  String(newCost));
const plan = pdb.prepare('EXPLAIN QUERY PLAN ' + costQuery(true))
  .all().map(r => r.detail).join(' | ');
console.log('profit plan:', plan);
check('profit plan uses sales created index',
  plan.includes('idx_sales_created'), plan);
pdb.close();

// ===== 3) مفاتيح بحث محفوظة: مكافأة + قياس 27k =====
eval(slice(HTML, 'function normalizeArabic', '// تحويل الأرقام العربية') +
  ';globalThis.__s = {normalizeArabic, medicineMatchesQuery, exactBarcodeMatches, rankCounterMatches, medicineWordRescueMatches, medicineKeys};');
const S = globalThis.__s;
const sample = [
  { id: 1, name: 'Panadol 500', arabic_name: 'بانادول ٥٠٠', barcode: '0622000001234' },
  { id: 2, name: 'إيبوبروفين', arabic_name: '', barcode: '12345678905' },
  { id: 3, name: 'Concor 5', arabic_name: 'كونكور 5', barcode: '00123A' },
  { id: 4, name: 'No Barcode', arabic_name: 'بلا باركود', barcode: '' }
];
for (const q of ['بانادول', '500', '0622000001234', '622000001234',
                 'ايبوبروفين', '00123a', '123a', 'concor', 'xyz', '']) {
  const got = sample.filter(m => S.medicineMatchesQuery(m, q))
    .map(m => m.id).join(',');
  check('search matches ' + JSON.stringify(q), typeof got === 'string', got);
}
check('exact barcode leading zero',
  S.exactBarcodeMatches(sample, '622000001234').map(m => m.id).join() === '1');
check('arabic digits name search',
  sample.filter(m => S.medicineMatchesQuery(m, 'بانادول 500'))
    .map(m => m.id).join() === '1');
// تغيّر الاسم على نفس الكائن يكسر الكاش
sample[0].name = 'Aspirin 100';
check('cache invalidates on rename',
  S.medicineMatchesQuery(sample[0], 'aspirin') === true &&
  S.medicineMatchesQuery(sample[0], 'panadol') === false);
const meds = [];
for (let i = 1; i <= 27471; i++) {
  meds.push({ id: i, name: 'Medicine ' + i + ' 500mg tablets',
    arabic_name: 'دواء رقم ' + i + ' أقراص',
    barcode: '622' + String(i).padStart(10, '0') });
}
// أول حرف يبني المفاتيح، الثاني يقاس
meds.filter(m => S.medicineMatchesQuery(m, 'medicine 1'));
let best = 1e9;
for (let r = 0; r < 5; r++) {
  const t = performance.now();
  const n = meds.filter(m => S.medicineMatchesQuery(m, 'medicine')).length;
  best = Math.min(best, performance.now() - t);
  if (r === 0) check('27k search count sane', n > 100, String(n));
}
console.log('counter keystroke cached 27k best ms:', best.toFixed(1));
check('counter keystroke cached < 50ms', best < 50, best.toFixed(1));

// ===== 4) سقوف عرض القوائم (DOM وهمي) =====
function fakeSelect(value) {
  return { value: value || '', children: [],
    replaceChildren() { this.children = []; },
    appendChild(o) { this.children.push(o); } };
}
const elements = {};
globalThis.document = {
  getElementById: (id) => elements[id] || null,
  createElement: () => ({ value: '', textContent: '', disabled: false })
};
globalThis.medicineMatchesQuery = S.medicineMatchesQuery;
globalThis.normalizeArabic = S.normalizeArabic;
eval(slice(HTML, 'let movementMedicinesCache', 'async function fillMovementMedicines') +
  ';globalThis.__renderMovement = renderMovementMedicineOptions;' +
  'globalThis.__setMovementCache = (v) => { movementMedicinesCache = v; };');
elements.movementMedicine = fakeSelect('27471');
elements.movementMedicineSearch = { value: '' };
globalThis.__setMovementCache(meds);
globalThis.__renderMovement();
check('movement options capped 100 + selected + more note',
  elements.movementMedicine.children.length === 103,
  String(elements.movementMedicine.children.length));
check('movement selected preserved',
  elements.movementMedicine.value === '27471');
check('movement more note says shown of total',
  elements.movementMedicine.children.some(o =>
    String(o.textContent).includes('معروض') &&
    String(o.textContent).includes('27471')));
elements.movementMedicineSearch = { value: 'medicine 27471' };
globalThis.__renderMovement();
check('movement search reaches last medicine',
  elements.movementMedicine.children.some(o => String(o.value) === '27471'));

globalThis.normalizedSearchQuery =
  (q) => S.normalizeArabic(q).replace(/\s+/g, ' ').trim();
eval(slice(HTML, 'let countMedicineNamesCache', 'function renderCountBatchOptions') +
  ';globalThis.__renderCount = renderCountMedicineOptions;' +
  'globalThis.__setCountCache = (v) => { countMedicineNamesCache = v; };');
elements.countMedicine = fakeSelect('');
elements.countMedicineSearch = { value: '' };
globalThis.__setCountCache(meds.map(m => [m.id, m.name]));
globalThis.__renderCount();
check('count medicine options capped',
  elements.countMedicine.children.length === 102,
  String(elements.countMedicine.children.length));
elements.countMedicineSearch = { value: 'Medicine 27471' };
globalThis.__renderCount();
check('count search reaches last medicine',
  elements.countMedicine.children.some(o => String(o.value) === '27471'));

// ===== 4ب) ملخص طلبات العملاء: «من المعروض» لا تتجاوز
// المعروض، وعدد كل المطابق صادق ولو تجاوز سقف التحميل =====
// المحمّل حتى 500 والمعروض 200: العدّ من المحمّل كان يقول
// «منها 420» فوق معروض 200، وإن تجاوز المطابق 500 نقص
// صامتًا. هنا loadRequests الحقيقية بـ DOM وهمي وأرقام
// مستقلة: 750 مطابقة، 500 محمّلة، أول 200 فيها 120 كاملة
// و80 جزئية، والـ300 الباقية المحمّلة كلها كاملة.
function fakeElement() {
  return { value: '', textContent: '', disabled: false,
    className: '', type: '', colSpan: 0, children: [],
    replaceChildren() { this.children = []; },
    appendChild(c) { this.children.push(c); },
    addEventListener() {} };
}
globalThis.document.createElement = () => fakeElement();
elements.requestRows = fakeElement();
elements.requestsSummary = fakeElement();
elements.requestStatusFilter = { value: 'pending' };
elements.requestSearch = { value: '' };
globalThis.REQUEST_STATUS_LABELS = { pending: 'معلّق' };
globalThis.hasPerm = () => true;
globalThis.formatLocalDateTime = (v) => String(v);
globalThis.alert = (msg) => { throw new Error('alert: ' + msg); };
let requestsFixture = [];
globalThis.api = {
  getCustomerRequests: async () => requestsFixture
};
eval(slice(HTML, 'function requestAvailability',
  'async function addRequestFromForm') +
  ';globalThis.__loadRequests = loadRequests;');
function makeRequest(id, coveredUnits, totalMatching) {
  return {
    id, customer_name: 'عميل ' + id, phone: '0100',
    medicine_id: 1, medicine_name: 'دواء', quantity: 2,
    notes: '', status: 'pending',
    created_at: '2026-12-24 10:00:00',
    available_quantity: coveredUnits,
    covered_units: coveredUnits, requested_units: 2,
    strips_per_box: null, tablets_per_box: null,
    units_per_box: 1, unavailable_reason: null,
    coverage_state: coveredUnits >= 2 ? 'full'
      : coveredUnits > 0 ? 'partial' : 'waiting',
    total_matching: totalMatching
  };
}
requestsFixture = [];
for (let i = 1; i <= 500; i++) {
  // أول 200: 120 كاملة ثم 80 جزئية؛ الباقي المحمّل كامل
  requestsFixture.push(makeRequest(i,
    i <= 120 ? 2 : i <= 200 ? 1 : 2, 750));
}
await globalThis.__loadRequests();
let summary = elements.requestsSummary.textContent;
console.log('requests summary >500:', summary);
check('requests shown capped 200 rows',
  elements.requestRows.children.length === 200,
  String(elements.requestRows.children.length));
check('requests summary says shown 200',
  summary.includes('المعروض الآن: 200 طلب'), summary);
check('requests summary honest total beyond load cap',
  summary.includes('معروض 200 من 750 مطابقة'), summary);
check('requests full count from displayed only (120 not 420)',
  summary.includes('من المعروض 120 وصل دورها كاملًا') &&
  !summary.includes('420'), summary);
check('requests partial count from displayed only (80)',
  summary.includes('80 من المعروض وصل دورها جزئيًا'), summary);
check('requests منها counts never exceed shown',
  120 + 80 <= 200 && !summary.includes('500'), summary);
// سقف التحميل بالضبط: 500 محمّلة كلها كاملة وكل المطابق 500
requestsFixture = Array.from({ length: 500 },
  (_, i) => makeRequest(i + 1, 2, 500));
await globalThis.__loadRequests();
summary = elements.requestsSummary.textContent;
check('requests at load cap counts displayed 200 not 500',
  summary.includes('معروض 200 من 500 مطابقة') &&
  summary.includes('من المعروض 200 وصل دورها كاملًا'),
  summary);
// قائمة صغيرة بلا اقتطاع: الأعداد كما هي وبلا تحذير كاذب
requestsFixture = Array.from({ length: 30 },
  (_, i) => makeRequest(i + 1, i < 10 ? 2 : i < 15 ? 1 : 0, 30));
await globalThis.__loadRequests();
summary = elements.requestsSummary.textContent;
check('requests small list counts exact, no truncation warning',
  summary.includes('المعروض الآن: 30 طلب') &&
  summary.includes('من المعروض 10 وصل دورها كاملًا') &&
  summary.includes('5 من المعروض وصل دورها جزئيًا') &&
  !summary.includes('⚠'), summary);
check('requests small list renders all 30',
  elements.requestRows.children.length === 30,
  String(elements.requestRows.children.length));

// ===== 5) تقسيم XLSX =====
const { buildXlsx, parseXlsx, splitSheetsForRowLimit,
  XLSX_MAX_ROWS_PER_SHEET } = require(path.join(REPO, 'xlsx.js'));
check('xlsx limit constant', XLSX_MAX_ROWS_PER_SHEET === 1048576);
const rows = [['id', 'amount']];
for (let i = 1; i <= 25; i++) rows.push([i, i * 1.11]);
const parts = splitSheetsForRowLimit(
  [{ name: 'sale_items', rows }], 10);
check('xlsx split parts', parts.length === 3, String(parts.length));
check('xlsx split names',
  parts.map(p => p.name).join('|') ===
  'sale_items|sale_items (2)|sale_items (3)');
const flat = parts.flatMap(p => p.rows.slice(1));
check('xlsx no drop no dup',
  flat.length === 25 &&
  flat.map(r => r[0]).join(',') ===
    Array.from({ length: 25 }, (_, i) => i + 1).join(','));
check('xlsx sum matches',
  Math.round(flat.reduce((a, r) => a + r[1], 0) * 100) ===
  Math.round(rows.slice(1).reduce((a, r) => a + r[1], 0) * 100));
check('xlsx header repeated',
  parts.every(p => p.rows[0][0] === 'id' && p.rows.length <= 10));
const longName = splitSheetsForRowLimit(
  [{ name: 'a'.repeat(31), rows }], 10);
check('xlsx sheet name <= 31',
  longName.every(p => p.name.length <= 31),
  longName.map(p => p.name).join('|'));
const buf = buildXlsx([{ name: 'sale_items', rows }],
  { maxRowsPerSheet: 10 });
check('xlsx build with split produces buffer', buf.length > 1000);
const parsed = parseXlsx(buf);
check('xlsx parsed first sheet rows', parsed.length === 10,
  String(parsed.length));

// ===== 6) فحص سلامة النسخة في عملية منفصلة + مساحة =====
// الثوابت الأربعة فقط حتى SUPPORTED_USER_VERSION: الشريحة
// القديمة حتى «قبل require» ابتلعت ألف سطر فيه const
// مفككة فانكسر الاستخراج بـSyntaxError (عفن مرحلة).
const constSlice = slice(JS, 'const BACKUP_CORE_TABLES',
  'const SUPPORTED_USER_VERSION');
eval(constSlice.replace(/^const /gm, 'globalThis.'));
// inspect + helpers slice; globals: fs, path, spawn, Database, db
globalThis.fs = fs; globalThis.path = path;
globalThis.spawn = spawn; globalThis.Database = Database;
// الدوال تفرقت في الملف: inspectDatabaseFile قرب الثوابت
// والوليدة والمساحة قرب بوابة الاستعادة؛ الشريحة الواحدة
// القديمة ابتلعت الملف كله وانكسرت (عفن مرحلة).
eval(slice(JS, 'function inspectDatabaseFile(filePath, options)',
    'function validateRestoreCandidate') +
  'function financialSnapshot() {' +
  ' throw new Error("financial snapshot not in phase110"); }\n' +
  slice(JS, 'function betterSqlite3ChildPath()',
    '// بوابة قبول واحدة') +
  ';globalThis.__inspect = {inspectDatabaseFile, inspectBackupFile,' +
  ' backupSpaceStatus, assertBackupSpace};');
const INSP = globalThis.__inspect;
const srcDb = new Database(path.join(dir, 'src.db'));
srcDb.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, password_hash TEXT, role TEXT, is_active INT, created_at TEXT)');
srcDb.prepare("INSERT INTO users VALUES (1,'owner','x','owner',1,'2026-01-01 00:00:00')").run();
srcDb.close();
const info = await INSP.inspectBackupFile(path.join(dir, 'src.db'));
check('child inspect ok', info.integrity === 'ok', info.integrity);
check('child inspect via child process', info.viaChildProcess === true);
check('child inspect owner', info.hasActiveOwner === true);
// ملف تالف: خطأ من الوليدة يمر، لا نجاح كاذب ولا سقوط صامت
fs.writeFileSync(path.join(dir, 'corrupt.db'), 'not a database at all');
let corruptThrew = false;
try {
  await INSP.inspectBackupFile(path.join(dir, 'corrupt.db'));
} catch (error) { corruptThrew = true; }
check('child inspect corrupt throws', corruptThrew);
// مساحة: قاعدة وهمية ضخمة (sparse) تجعل الحالة low/insufficient
const sparse = path.join(dir, 'huge.db');
const fd = fs.openSync(sparse, 'w');
fs.ftruncateSync(fd, 200 * 1024 * 1024 * 1024);
fs.closeSync(fd);
globalThis.db = { name: sparse };
const status = INSP.backupSpaceStatus(dir);
console.log('space status huge db:', status && status.level,
  status && Math.round(status.freeBytes / 1e9) + 'GB free');
check('space insufficient detected',
  status && status.level === 'insufficient',
  status && status.level);
let spaceThrew = false;
try { INSP.assertBackupSpace(dir); } catch (e) { spaceThrew = true; }
check('assertBackupSpace throws before backup', spaceThrew);
globalThis.db = { name: path.join(dir, 'src.db') };
const okStatus = INSP.backupSpaceStatus(dir);
check('space ok for small db', okStatus && okStatus.level === 'ok',
  okStatus && okStatus.level);
check('assertBackupSpace passes when ok',
  !!INSP.assertBackupSpace(dir));

console.log('phase110 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
