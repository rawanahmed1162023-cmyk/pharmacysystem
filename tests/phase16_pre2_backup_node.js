'use strict';

// =============================================================
// المرحلة 16 (الإصدار 2.0.0): توافق ما قبل 2.0.0 — قاعدة من
// المخطط السابق (database.js منزوع منه قسم البيع بالشريط
// كاملًا) يجب أن: (1) يجتاز فحص النسخ الاحتياطية الحقيقي
// inspectDatabaseFile من index.js الحالي رغم غياب جداول
// وأعمدة 2.0.0 (ليست شرطًا للاستعادة)، و(2) تُرحَّل عند أول
// تشغيل بالـ database.js الحقيقي بلا فقدان بيانات وختم
// user_version الحالي (5).
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + name + (detail !== undefined ? ' :: ' + detail : ''));
  }
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase16pre-'));
const userData = path.join(tempDir, 'userData');
fs.mkdirSync(userData, { recursive: true });
const dbFile = path.join(userData, 'pharmacy.db');

const electronStub = {
  app: { getPath: () => userData, getVersion: () => '2.0.0-test' },
  ipcMain: { handle: () => {} },
  BrowserWindow: function () {},
  dialog: {},
  shell: {}
};

const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return electronStub;
  }
  return originalLoad.call(this, request, parent, isMain);
};

const Database = require('better-sqlite3');

// --- بناء نسخة database.js ما قبل 2.0.0 بنزع قسم الشريط ---
const dbSource = fs.readFileSync(path.join(REPO, 'database.js'), 'utf8');
const stripStart = dbSource.indexOf('// البيع بالشريط (الإصدار 2.0.0)');
const stripEnd = dbSource.indexOf('// أعمدة created_by (المرحلة 3أ)');
check('strip region markers found in database.js', stripStart > 0 && stripEnd > stripStart);
let strippedSource = dbSource.slice(0, stripStart) + dbSource.slice(stripEnd);
// إضافات لاحقة لقسم الشريط تشير لجداوله/أعمدته من خارج
// القسم المنزوع (from_sale_return، أعمدة مجموعة أ الصفرية
// على جداول الفرط، وتعبئة مجموعة أ الرجعية تقرأ
// opened_id/adjustment_value_cents من inventory_counts):
// تُنزع/تُحيَّد هنا وحدها حتى يبني المصدر المنزوع قاعدة
// ما قبل الشريط فعلًا، وكل نزع يُتحقق أنه حدث حتى لا
// ينحرف الاختبار صامتًا مع تغيّر database.js. عمود
// opening_loose_quantity بمجموعة ج محمي بفحص وجود
// الجدول أصلًا فيبقى كما هو.
const laterStripRefs = [
  ["const openedFromReturnColumns = db.prepare(\n" +
    "  'PRAGMA table_info(opened_stock)'\n" +
    ').all();\n\n' +
    'if (!openedFromReturnColumns.some(\n' +
    "  column => column.name === 'from_sale_return'\n" +
    ')) {\n' +
    "  db.exec('ALTER TABLE opened_stock ADD COLUMN from_sale_return INTEGER NOT NULL DEFAULT 0');\n" +
    '}\n', ''],
  ["groupAAddColumn('opened_stock', 'zero_cost_quantity',\n" +
    "  'INTEGER NOT NULL DEFAULT 0');\n", ''],
  ["groupAAddColumn('sale_item_opened', 'zero_quantity',\n" +
    "  'INTEGER NOT NULL DEFAULT 0');\n", ''],
  ["groupAAddColumn('sale_return_item_opened', 'zero_quantity',\n" +
    "  'INTEGER NOT NULL DEFAULT 0');\n", ''],
  ['      SELECT batch_id, opened_id, difference,\n' +
    '             adjustment_value_cents\n',
   '      SELECT batch_id, NULL AS opened_id, difference,\n' +
    '             NULL AS adjustment_value_cents\n']
];
for (const [needle, replacement] of laterStripRefs) {
  check('later strip reference found for stripping: ' +
    needle.slice(0, 48).replace(/\n/g, ' '),
    strippedSource.includes(needle));
  strippedSource = strippedSource.replace(needle, replacement);
}
check('stripped source has no strip schema',
  !strippedSource.includes('CREATE TABLE IF NOT EXISTS opened_stock') &&
  !strippedSource.includes('CREATE TABLE IF NOT EXISTS sale_item_opened') &&
  !strippedSource.includes('ADD COLUMN strips_per_box'));
check('stripped source keeps earlier schema (customer_requests)',
  strippedSource.includes('customer_requests'));

const strippedPath = path.join(tempDir, 'database_pre2.js');
fs.writeFileSync(strippedPath, strippedSource, 'utf8');

// --- المرحلة 1: قاعدة ما قبل 2.0.0 ببيانات حية ---
const oldDb = require(strippedPath);
const oldTables = oldDb.prepare(
  "SELECT name FROM sqlite_master WHERE type = 'table'"
).all().map((r) => r.name);
check('pre-2.0 db has no opened_stock', !oldTables.includes('opened_stock'));
const oldMedCols = oldDb.prepare('PRAGMA table_info(medicines)').all().map((c) => c.name);
check('pre-2.0 medicines has no strips_per_box', !oldMedCols.includes('strips_per_box'));
const oldItemCols = oldDb.prepare('PRAGMA table_info(sale_items)').all().map((c) => c.name);
check('pre-2.0 sale_items has no unit', !oldItemCols.includes('unit'));
check('stripped current stamps user_version 5', oldDb.pragma('user_version', { simple: true }) === 5);

oldDb.prepare(
  'INSERT INTO users (username, display_name, password_hash, role, is_active) VALUES (?, ?, ?, ?, 1)'
).run('owner', 'المالك', 'scrypt:aa:bb', 'owner');
const medId = Number(oldDb.prepare(
  'INSERT INTO medicines (name, selling_price, min_stock) VALUES (?, ?, ?)'
).run('OldMed', 25, 5).lastInsertRowid);
oldDb.prepare(
  'INSERT INTO batches (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date) VALUES (?, ?, ?, ?, ?, ?)'
).run(medId, 'OLD-B1', 7, 15, 25, '2027-05-01');
const saleId = Number(oldDb.prepare(
  'INSERT INTO sales (total, discount, paid_cash, paid_card, deferred_amount) VALUES (25, 0, 25, 0, 0)'
).run().lastInsertRowid);
oldDb.prepare(
  'INSERT INTO sale_items (sale_id, medicine_id, medicine_name, quantity, unit_price, line_total) VALUES (?, ?, ?, 1, 25, 25)'
).run(saleId, medId, 'OldMed');
oldDb.close();

// نسخة احتياطية «قديمة» كما كانت ملفات ما قبل 2.0.0 تمامًا
const backupFile = path.join(tempDir, 'pre2-backup.db');
fs.copyFileSync(dbFile, backupFile);

// --- المرحلة 2: فحص النسخة القديمة بأدوات الإنتاج الحالية ---
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
function sliceBetween(startMarker, endMarker) {
  const start = INDEX_JS.indexOf(startMarker);
  const end = INDEX_JS.indexOf(endMarker, start + startMarker.length);
  if (start < 0 || end < 0) {
    throw new Error('slice markers not found: ' + startMarker);
  }
  return INDEX_JS.slice(start, end);
}
const db = null; // inspectDatabaseFile يفتح الملف بنفسه؛ db الحية لا تُستخدم هنا
const __exports = {};
eval(
  sliceBetween('// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
    '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====') +
  sliceBetween('function backupsDir()', "ipcMain.handle('data:exportAll'") +
  '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n__exports.RESTORE_REQUIRED_TABLES = RESTORE_REQUIRED_TABLES;'
);
check('opened_stock is not restore-required',
  !__exports.RESTORE_REQUIRED_TABLES.includes('opened_stock'));
const info = __exports.inspectDatabaseFile(backupFile);
// معيار قبول الاستعادة كما يطبقه backup:restore حرفيًا:
// سلامة كاملة، لا جداول إلزامية مفقودة، لا أعمدة إلزامية
// مفقودة، لا عناصر مشبوهة، ومالك نشط موجود.
check('pre-2.0 backup passes the real inspection',
  info.integrity === 'ok' &&
  info.missingForRestore.length === 0 &&
  info.missingColumns.length === 0 &&
  info.suspicious.length === 0 &&
  info.hasActiveOwner === true,
  JSON.stringify(info).slice(0, 300));
check('opened_stock reported missing but not restore-blocking',
  info.missing.includes('opened_stock') && info.missingForRestore.length === 0);
check('inspection integrity ok', info.integrity === 'ok', String(info.integrity));
check('inspection sees the seeded sale', info.counts && info.counts.sales === 1, JSON.stringify(info.counts));

// --- المرحلة 3: الترحيل عند أول تشغيل بالحقيقي ---
const newDb = require(path.join(REPO, 'database.js'));
const newTables = newDb.prepare(
  "SELECT name FROM sqlite_master WHERE type = 'table'"
).all().map((r) => r.name);
check('migration creates opened_stock', newTables.includes('opened_stock'));
check('migration creates sale_item_opened', newTables.includes('sale_item_opened'));
check('migration creates sale_return_item_opened', newTables.includes('sale_return_item_opened'));
const newMedCols = newDb.prepare('PRAGMA table_info(medicines)').all().map((c) => c.name);
check('migration adds strips_per_box', newMedCols.includes('strips_per_box'));
check('migration adds strip_price', newMedCols.includes('strip_price'));
const newItemCols = newDb.prepare('PRAGMA table_info(sale_items)').all().map((c) => c.name);
check('migration adds sale_items.unit', newItemCols.includes('unit'));
const newCountCols = newDb.prepare('PRAGMA table_info(inventory_counts)').all().map((c) => c.name);
check('migration adds inventory_counts.opened_id', newCountCols.includes('opened_id'));
check('migration adds inventory_counts.unit', newCountCols.includes('unit'));
check('user_version stamped 5 after migration', newDb.pragma('user_version', { simple: true }) === 5);

const med = newDb.prepare('SELECT * FROM medicines WHERE id = ?').get(medId);
check('medicine data intact after migration', med && med.name === 'OldMed' && med.selling_price === 25);
check('migrated medicine has no strip definition', med.strips_per_box === null && med.strip_price === null);
const batch = newDb.prepare('SELECT * FROM batches WHERE medicine_id = ?').get(medId);
check('batch data intact after migration', batch && batch.quantity === 7);
const sale = newDb.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
check('sale data intact after migration', sale && sale.total === 25);
const item = newDb.prepare('SELECT * FROM sale_items WHERE sale_id = ?').get(saleId);
check('historical sale item defaults to box unit', item && item.unit === 0);
check('integrity clean after migration',
  newDb.pragma('integrity_check', { simple: true }) === 'ok');
newDb.close();

console.log('RESULT checks=' + checks + ' failures=' + failures);
process.exit(failures === 0 ? 0 : 1);
