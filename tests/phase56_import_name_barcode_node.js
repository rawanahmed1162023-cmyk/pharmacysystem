'use strict';
// المرحلة 56 (2.14.13): تخطي الاستيراد بالاسم والباركود
// معًا — باركود مختلف يعني صنفًا مختلفًا حتى لو الاسم
// واحد، وإعادة استيراد نفس الملف بلا باركود بلا توائم،
// وتقرير المتخطى يوضح السبب لكل صف.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');

let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function eq(name, got, want) {
  check(name, JSON.stringify(got) === JSON.stringify(want),
    'got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
}

const Database = require('better-sqlite3');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase56-'));
const db = new Database(path.join(tempDir, 't.db'));
db.exec(`
CREATE TABLE medicines (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  arabic_name TEXT,
  barcode TEXT UNIQUE,
  is_archived INTEGER DEFAULT 0,
  purchase_price REAL DEFAULT 0,
  selling_price REAL NOT NULL,
  min_stock INTEGER DEFAULT 10,
  strips_per_box INTEGER,
  tablets_per_box INTEGER
);
CREATE TABLE batches (
  id INTEGER PRIMARY KEY,
  medicine_id INTEGER,
  quantity INTEGER DEFAULT 0,
  expiry_date TEXT,
  recalled_at TEXT
);`);

function readAllSettings() { return {}; }
function validateStripDefinition() { return null; }
function validateTabletDefinition() { return null; }
function assertSingleStripDefinition() {}
function hasMoreThanTwoDecimals(v) {
  return Math.abs(v * 100 - Math.round(v * 100)) > 1e-9;
}
const auditLog = [];
function logAudit(action, entity, id, details) {
  auditLog.push({ action, details });
}

function sliceBetween(a, b) {
  const s = INDEX_JS.indexOf(a);
  if (s < 0) throw new Error('missing ' + a);
  const e = INDEX_JS.indexOf(b, s + a.length);
  if (e < 0) throw new Error('missing ' + b);
  return INDEX_JS.slice(s, e);
}

eval(
  sliceBetween('function validateStripDefinition',
               '// سعر بيع العلبة الفعلي') +
  sliceBetween('function roundedSellingPriceCents',
               '// مبلغ الخصم نفسه') +
  sliceBetween('function normalizeDirectoryName',
               'function loadDrugDirectory') +
  sliceBetween('function importMedicineRows',
               "ipcMain.handle('medicines:importSummary'") +
  ';globalThis.importMedicineRows = importMedicineRows;'
);
const importMedicineRows = globalThis.importMedicineRows;

const count = () =>
  db.prepare('SELECT COUNT(*) AS c FROM medicines').get().c;
const rowsOf = (name) => db.prepare(
  'SELECT name, barcode FROM medicines WHERE name = ? ORDER BY id'
).all(name);

// 1) اسمان متماثلان بباركودين مختلفين في ملف واحد: يدخلان.
let result = importMedicineRows([
  { name: 'بانادول 500', barcode: '111', selling_price: 50 },
  { name: 'بانادول 500', barcode: '222', selling_price: 55 }
], 'CSV');
eq('same name two barcodes inserted', result.inserted, 2);
eq('same name two barcodes none skipped', result.skipped, 0);
eq('both rows present', rowsOf('بانادول 500').map(r => r.barcode),
   ['111', '222']);

// 2) نفس الاسم بباركود ثالث لاحقًا: يدخل أيضًا.
result = importMedicineRows([
  { name: 'بانادول 500', barcode: '333', selling_price: 60 }
], 'CSV');
eq('same name third barcode inserted', result.inserted, 1);

// 3) نفس الاسم والباركود معًا: يُتخطى بتقرير واضح.
result = importMedicineRows([
  { name: 'بانادول 500', barcode: '111', selling_price: 50 }
], 'CSV');
eq('same pair skipped', [result.inserted, result.skipped], [0, 1]);
check('same pair reason names both',
  result.skippedDetails[0].reason.includes('هوية الاسم ونفس الباركود') &&
  result.skippedDetails[0].reason.includes('بانادول 500') &&
  result.skippedDetails[0].reason.includes('111'),
  result.skippedDetails[0].reason);
eq('skipped row number', result.skippedDetails[0].row, 2);

// 4) باركود مسجل لاسم مختلف: يُتخطى بسبب واضح (لا يدخل
// ولا يكسر المعاملة بقيد التفرد).
result = importMedicineRows([
  { name: 'أدول 500', barcode: '222', selling_price: 40 }
], 'CSV');
eq('barcode other name skipped', [result.inserted, result.skipped],
   [0, 1]);
check('barcode other name reason',
  result.skippedDetails[0].reason.includes('222') &&
  result.skippedDetails[0].reason.includes('بهوية اسم مختلفة'),
  result.skippedDetails[0].reason);

// 5) إعادة استيراد نفس الملف بلا باركود: لا توائم.
const noBarcodeFile = [
  { name: 'فيتامين سي', selling_price: 30 },
  { name: 'أوميجا 3', selling_price: 120 }
];
result = importMedicineRows(noBarcodeFile, 'CSV');
eq('no-barcode first import', [result.inserted, result.skipped],
   [2, 0]);
const before = count();
result = importMedicineRows(noBarcodeFile, 'CSV');
eq('no-barcode reimport inserts none', result.inserted, 0);
eq('no-barcode reimport skips all', result.skipped, 2);
eq('no twins created', count(), before);
check('reimport reasons clear',
  result.skippedDetails.every(d =>
    d.reason.includes('بلا باركود') &&
    d.reason.includes('توأم')),
  JSON.stringify(result.skippedDetails));

// 6) اسم مسجل بباركود وصف بلا باركود: لا توأم غامض.
result = importMedicineRows([
  { name: 'بانادول 500', selling_price: 50 }
], 'CSV');
eq('no-barcode row vs barcoded name skipped',
   [result.inserted, result.skipped], [0, 1]);
check('reason says row has no distinguishing barcode',
  result.skippedDetails[0].reason.includes('بلا باركود يميّزه'),
  result.skippedDetails[0].reason);

// 7) داخل ملف واحد: زوج مكرر يُتخطى، وباركود مكرر باسم
// مختلف يُتخطى، واسمان بلا باركود ثانيهما يُتخطى.
result = importMedicineRows([
  { name: 'سيتال', barcode: '900', selling_price: 20 },
  { name: 'سيتال', barcode: '900', selling_price: 20 },
  { name: 'باراسيتامول', barcode: '900', selling_price: 20 },
  { name: 'زنك', selling_price: 80 },
  { name: 'زنك', selling_price: 80 }
], 'Excel');
eq('in-file inserted', result.inserted, 2);
eq('in-file skipped', result.skipped, 3);
eq('in-file skipped rows',
   result.skippedDetails.map(d => d.row), [3, 4, 6]);
check('in-file pair reason',
  result.skippedDetails[0].reason.includes('مكرران داخل الملف'));
check('in-file barcode other name reason',
  result.skippedDetails[1].reason.includes('مكرر داخل الملف باسم مختلف'));

// 8) توحيد العربية: نفس الاسم بكتابة مختلفة وباركود مختلف
// يدخل (صنف مختلف)، وبنفس الباركود يُتخطى كزوج واحد.
result = importMedicineRows([
  { name: 'شركة الأمل', barcode: '700', selling_price: 10 },
  { name: 'شركه الامل', barcode: '701', selling_price: 10 },
  { name: 'شركه الامل', barcode: '700', selling_price: 10 }
], 'CSV');
eq('arabic variants different barcodes inserted', result.inserted, 2);
eq('arabic variant same barcode skipped', result.skipped, 1);

// 9) التدقيق يسجل أعداد الإدخال والتخطي.
check('audit import counts',
  auditLog.some(a => a.action === 'medicine_import' &&
    a.details.includes('أُدخل 2') && a.details.includes('تُخطي 1')),
  JSON.stringify(auditLog));

console.log('phase56 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
