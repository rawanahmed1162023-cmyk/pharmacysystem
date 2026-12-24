'use strict';
// المرحلة 71 (2.19.2): أصفار باركود بادئة + فهرس مبيعات الفترة.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
const JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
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
eval(
  slice(HTML, 'function normalizeArabic', '// تحويل الأرقام العربية') +
  ';globalThis.__b = {normalizeArabic, barcodeZeroNormalized, barcodeMatchesSearch, exactBarcodeMatches, isNumericSearchQuery};'
);
const B = globalThis.__b;
const meds = [
  { id: 1, name: 'إيبوبروفين', barcode: '12345678905' },
  { id: 2, name: 'دواء بصفر', barcode: '012345678905' },
  { id: 3, name: 'قصير', barcode: '001' },
  { id: 4, name: 'أصفار', barcode: '0000' },
  { id: 5, name: 'حرفي', barcode: '00123A' }
];
// صفر مضاف من القارئ، وصفر محذوف (إكسل)، وحرفي أولًا.
check('added zero finds stored without zero',
  B.barcodeMatchesSearch('12345678905', '0123456789050') === false); // صفر أخير ليس بادئًا
check('added leading zero exact',
  B.exactBarcodeMatches([meds[0]], '012345678905').length === 1);
check('dropped leading zero exact',
  B.exactBarcodeMatches([meds[1]], '12345678905').length === 1);
check('literal wins over normalized ambiguity',
  B.exactBarcodeMatches(meds, '012345678905')[0].id === 2);
check('normalized ambiguity returns both, no guessing',
  B.exactBarcodeMatches(meds, '0012345678905').length === 2);
check('short barcode zeros',
  B.exactBarcodeMatches(meds, '01').length === 1 &&
  B.exactBarcodeMatches(meds, '1').length === 1);
check('all-zero barcode',
  B.exactBarcodeMatches(meds, '000').length === 1 &&
  B.barcodeMatchesSearch('0000', '000') === true);
check('all-zero query does not match ordinary barcode by normalization',
  B.barcodeMatchesSearch('123450', '000') === false);
check('alphanumeric leading zeros',
  B.exactBarcodeMatches(meds, '123A').length === 1 &&
  B.exactBarcodeMatches(meds, '000123a').length === 1);
check('partial added-zero search with clear core',
  B.barcodeMatchesSearch('123456', '0123') === true);
check('tiny added-zero partial does not broaden',
  B.barcodeMatchesSearch('123456', '001') === false);
check('name normalization untouched',
  B.normalizeArabic('إيبوبروفين أقراص ٤٠٠').includes('ايبوبروفين') &&
  B.normalizeArabic('إيبوبروفين أقراص ٤٠٠').includes('400'));
check('arabic digits barcode query',
  B.exactBarcodeMatches([meds[0]], '٠١٢٣٤٥٦٧٨٩٠٥').length === 1);

// دليل الأدوية: نفس القاعدة في الخادم.
eval(
  slice(JS, 'function normalizeDirectoryName', 'function loadDrugDirectory') +
  ';globalThis.__d = {directoryBarcodeMatchesSearch};'
);
check('directory added zero',
  globalThis.__d.directoryBarcodeMatchesSearch('12345678905', '012345678905'));
check('directory dropped zero',
  globalThis.__d.directoryBarcodeMatchesSearch('012345678905', '12345678905'));

// فهرس الفترة: إنشاء متكرر على قاعدة قديمة وجديدة، وخطة بحث لا مسح.
const Database = require('better-sqlite3');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase71-'));
for (const label of ['old', 'new']) {
  const db = new Database(path.join(dir, label + '.db'));
  db.exec('CREATE TABLE sales (id INTEGER PRIMARY KEY, total REAL, created_at TEXT)');
  const ins = db.prepare('INSERT INTO sales(total, created_at) VALUES (?, ?)');
  ins.run(10, '2026-01-01 00:00:00'); ins.run(20, '2026-01-15 12:00:00');
  ins.run(30, '2026-02-01 00:00:00');
  const create = 'CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at)';
  db.exec(create); db.exec(create);
  const idx = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='index' AND name='idx_sales_created'"
  ).get();
  check(label + ' index exists after repeated create', !!idx);
  const plan = db.prepare(
    "EXPLAIN QUERY PLAN SELECT SUM(total) FROM sales WHERE created_at >= '2026-01-01' AND created_at < '2026-02-01'"
  ).all().map(r => r.detail).join(' ');
  check(label + ' period query uses index', plan.includes('idx_sales_created'), plan);
  const sum = db.prepare(
    "SELECT SUM(total) AS s FROM sales WHERE created_at >= '2026-01-01' AND created_at < '2026-02-01'"
  ).get().s;
  check(label + ' period sum unchanged', sum === 30, String(sum));
  db.close();
}

// مكافأة حدود الفترة المحلية: القديم date(localtime) مقابل الجديد خام.
eval(slice(JS, 'function salesPeriodBounds', '// تاريخ حقيقي بصيغة') +
  ';globalThis.__periodFilter = periodFilter;');
const db = new Database(path.join(dir, 'bounds.db'));
db.exec('CREATE TABLE sales (id INTEGER PRIMARY KEY, created_at TEXT)');
const bounds = db.prepare(
  "SELECT datetime('now','localtime','start of day','utc') AS start"
).get().start;
const shift = (base, modifier) => db.prepare(
  'SELECT datetime(?, ?) AS v').get(base, modifier).v;
const rows = [
  shift(bounds, '-1 second'), bounds, shift(bounds, '+1 second'),
  shift(bounds, '+23 hours'), shift(bounds, '+1 day'),
  shift(bounds, '+1 day'), shift(bounds, '-6 days'),
  shift(bounds, '-7 days')
];
// آخر صفين لحد الأسبوع؛ نضيف ثانية قبل حد الأسبوع أيضًا.
rows.push(shift(shift(bounds, '-6 days'), '-1 second'));
const ins = db.prepare('INSERT INTO sales(created_at) VALUES (?)');
rows.forEach(v => ins.run(v));
function ids(sql) {
  return db.prepare('SELECT id FROM sales s WHERE 1=1 ' + sql + ' ORDER BY id')
    .all().map(r => r.id).join(',');
}
const oldToday = "AND date(s.created_at, 'localtime') = date('now', 'localtime')";
const oldWeek = "AND date(s.created_at, 'localtime') >= date('now', 'localtime', '-6 days')" +
  " AND date(s.created_at, 'localtime') <= date('now', 'localtime')";
const oldMonth = "AND strftime('%Y-%m', s.created_at, 'localtime') = strftime('%Y-%m', 'now', 'localtime')";
const oldYear = "AND strftime('%Y', s.created_at, 'localtime') = strftime('%Y', 'now', 'localtime')";
check('today bounds equivalent', ids(oldToday) === ids(globalThis.__periodFilter('today', 's')),
  ids(oldToday) + ' vs ' + ids(globalThis.__periodFilter('today', 's')));
check('week bounds equivalent', ids(oldWeek) === ids(globalThis.__periodFilter('week', 's')),
  ids(oldWeek) + ' vs ' + ids(globalThis.__periodFilter('week', 's')));
check('month bounds equivalent', ids(oldMonth) === ids(globalThis.__periodFilter('month', 's')));
check('year bounds equivalent', ids(oldYear) === ids(globalThis.__periodFilter('year', 's')));
const custom = { from: '2026-01-10', to: '2026-01-20' };
db.exec('DELETE FROM sales');
['2026-01-09 23:59:59', '2026-01-10 00:00:00', '2026-01-20 23:59:59',
 '2026-01-21 00:00:00'].forEach(v => {
  // خزّن اللحظة المحلية بصيغة UTC كما يفعل CURRENT_TIMESTAMP.
  const utc = db.prepare("SELECT datetime(?, 'utc') AS v").get(v).v;
  ins.run(utc);
});
const oldCustom = "AND date(s.created_at, 'localtime') >= date('2026-01-10')" +
  " AND date(s.created_at, 'localtime') <= date('2026-01-20')";
check('custom bounds equivalent',
  ids(oldCustom) === ids(globalThis.__periodFilter(custom, 's')),
  ids(oldCustom) + ' vs ' + ids(globalThis.__periodFilter(custom, 's')));
check('non-sales alias raw bounds too (performance batch)',
  globalThis.__periodFilter('today', 'sr').includes('sr.created_at >=') &&
  !globalThis.__periodFilter('today', 'sr').includes('date('));
db.close();


// Enter عند التباس الباركود لا يختار أول نتيجة صامتًا.
globalThis.medicines = meds;
globalThis.exactBarcodeMatches = B.exactBarcodeMatches;
globalThis.normalizeArabic = B.normalizeArabic;
globalThis.isNumericSearchQuery = B.isNumericSearchQuery;
const saleSelect = { value: '', options: [{ value: '1' }, { value: '2' }],
  focused: false, focus() { this.focused = true; } };
const saleSearch = { value: '0012345678905' };
globalThis.document = { getElementById: (id) =>
  id === 'salesMedicine' ? saleSelect : saleSearch };
globalThis.refreshSaleUnitOptions = () => {};
eval(slice(HTML, 'function selectFirstSalesMatch',
  '// سرعة الكاشير') +
  ';globalThis.__selectFirst = selectFirstSalesMatch;');
check('ambiguous barcode Enter selects nothing',
  globalThis.__selectFirst() === false && saleSelect.value === '' &&
  saleSelect.focused === true);
saleSelect.value = '';
saleSearch.value = '012345678905';
check('cleared exact unique Enter reselects exact not first partial',
  globalThis.__selectFirst() === true && saleSelect.value === '2');
saleSelect.value = '';
saleSearch.value = 'بانادول';
check('ambiguous name Enter selects nothing (drug journey)',
  globalThis.__selectFirst() === false && saleSelect.value === '');

// حد بدء التوقيت الصيفي المصري: منتصف ليل 2026-04-24
// لا يوجد محليًا؛ الحد الصحيح 22:00 UTC يوم 23.
process.env.TZ = 'Africa/Cairo';
eval(slice(JS, 'function salesPeriodBounds',
  'function periodFilter') +
  ';globalThis.__bounds = salesPeriodBounds;');
const dst = globalThis.__bounds({ from: '2026-04-24', to: '2026-04-24' });
check('Cairo DST start bound equivalent',
  dst[0] === '2026-04-23 22:00:00' && dst[1] === '2026-04-24 21:00:00',
  JSON.stringify(dst));
const dstEve = globalThis.__bounds({ from: '2026-04-23', to: '2026-04-23' });
check('Cairo DST eve bound equivalent',
  dstEve[0] === '2026-04-22 22:00:00' &&
  dstEve[1] === '2026-04-23 22:00:00', JSON.stringify(dstEve));

console.log('phase71 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
