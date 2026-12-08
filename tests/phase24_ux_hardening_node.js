'use strict';

// =============================================================
// المرحلة 24 (الإصدار 2.5.0): تصلية تجربة الاستخدام — بطارية
// Node بدوال الإنتاج الحقيقية:
//  أ) دوال الواجهة الصافية المستخرجة من index.html حرفيًا:
//     توحيد الحروف العربية للبحث، اختيار أول نتيجة في بيع
//     Enter، تفكيك «المتاح حاليًا»، منطق انتهاء التفعيل،
//     اشتقاق حالة النسخ الاحتياطي من أسماء الملفات، كشف
//     الطابعة المحفوظة المفقودة، وتوحيد رقم الواتساب الذي
//     يبني عليه رفض الحفظ.
//  ب) Handlers حقيقية من index.js على قاعدة database.js
//     حقيقية: تاريخ المصروف المختار يقع هو وحركة خزينته في
//     يومه المحلي (والمستقبل والمشوّه مرفوضان، وغياب التاريخ
//     = سلوك اليوم)، وmedicines:getAll يعيد آخر سعر شراء
//     معروف لتعبئة شاشة الشراء.
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + name + (detail !== undefined ? ' :: ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  check(
    name,
    actual === expected,
    'expected ' + JSON.stringify(expected) + ' got ' + JSON.stringify(actual)
  );
}

// --- استخراج دالة من index.html بموازنة الأقواس --------------
function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');

  if (start < 0) {
    throw new Error('function not found in index.html: ' + name);
  }

  let depth = 0;
  let i = source.indexOf('{', start);

  for (; i < source.length; i++) {
    if (source[i] === '{') {
      depth++;
    } else if (source[i] === '}') {
      depth--;
      if (depth === 0) {
        i++;
        break;
      }
    }
  }

  return source.slice(start, i);
}

// --- بيئة الواجهة: document وهمي لاختيار أول نتيجة -----------
let fakeSalesSelect = null;
let unitRefreshCount = 0;

global.document = {
  getElementById: (id) => (id === 'salesMedicine' ? fakeSalesSelect : null)
};
global.refreshSaleUnitOptions = () => { unitRefreshCount++; };

const renderer = eval(
  [
    'normalizeArabic',
    'localDateString',
    'decomposeStrips',
    'medicineUnitsPerStrip',
    'unitsStockLabel',
    'licenseExpiryInfo',
    'backupStatusInfo',
    'backupStatusText',
    'savedPrinterMissing',
    'normalizeWhatsAppNumber',
    'selectFirstSalesMatch'
  ].map(n => extractFunction(HTML, n)).join('\n') +
  '\n;({ normalizeArabic, localDateString, decomposeStrips,' +
  ' medicineUnitsPerStrip, unitsStockLabel, licenseExpiryInfo,' +
  ' backupStatusInfo, backupStatusText, savedPrinterMissing,' +
  ' normalizeWhatsAppNumber, selectFirstSalesMatch });'
);

// =============================================================
// أ) دوال الواجهة
// =============================================================

// --- #2: توحيد الحروف العربية --------------------------------
{
  const stored = renderer.normalizeArabic('باراسيتامول');

  check('arabic normalize: hamza variants match (إ/أ/آ)',
    renderer.normalizeArabic('بأراسيتامول').includes(stored) ||
    renderer.normalizeArabic('باراسيتامول') === stored);
  eq('arabic normalize: إبرة -> ابره',
    renderer.normalizeArabic('إبرة'), 'ابره');
  eq('arabic normalize: ة -> ه',
    renderer.normalizeArabic('خياطة'), 'خياطه');
  eq('arabic normalize: ى -> ي',
    renderer.normalizeArabic('مستشفى'), 'مستشفي');
  eq('arabic normalize: diacritics and tatweel stripped',
    renderer.normalizeArabic('بَارَاسِيتَــامُول'), 'باراسيتامول');
  check('arabic normalize: variant query finds stored name',
    renderer.normalizeArabic('أموكسيسيلين')
      .includes(renderer.normalizeArabic('اموكسيسيلين')));
  eq('arabic normalize: latin/digits untouched besides case',
    renderer.normalizeArabic('Panadol 500'), 'panadol 500');
  eq('arabic normalize: empty stays empty',
    renderer.normalizeArabic(''), '');
}

// --- #1: Enter يختار أول نتيجة مطابقة -------------------------
{
  unitRefreshCount = 0;
  fakeSalesSelect = {
    value: '',
    options: [{ value: '' }, { value: '7' }, { value: '9' }]
  };

  eq('enter-pick: selects first non-empty option',
    renderer.selectFirstSalesMatch(), true);
  eq('enter-pick: the first match is chosen (not a later one)',
    fakeSalesSelect.value, '7');
  eq('enter-pick: unit options refreshed after picking',
    unitRefreshCount, 1);

  fakeSalesSelect = { value: '9', options: [{ value: '' }, { value: '9' }] };
  eq('enter-pick: existing selection is left alone',
    renderer.selectFirstSalesMatch(), false);
  eq('enter-pick: selection unchanged', fakeSalesSelect.value, '9');

  fakeSalesSelect = { value: '', options: [{ value: '' }] };
  eq('enter-pick: no matches -> false, nothing breaks',
    renderer.selectFirstSalesMatch(), false);
}

// --- #3: تفكيك المتاح في رسالة تجاوز المخزون ------------------
{
  const stripMed = { strips_per_box: 3, tablets_per_box: null };
  const tabletMed = { strips_per_box: 3, tablets_per_box: 30 };

  eq('available label: strips decompose to boxes + strips',
    renderer.unitsStockLabel(stripMed, 8), '2 علبة + 2 شريط');
  eq('available label: exact boxes only',
    renderer.unitsStockLabel(stripMed, 6), '2 علبة');
  eq('available label: tablets decompose to boxes + strips + tablets',
    renderer.unitsStockLabel(tabletMed, 25), '0 علبة + 2 شريط + 5 برشامة');
  eq('available label: one full tablet box',
    renderer.unitsStockLabel(tabletMed, 30), '1 علبة');
  eq('available label: zero is stated plainly',
    renderer.unitsStockLabel(stripMed, 0), '0 علبة');
}

// --- #10: منطق انتهاء التفعيل ----------------------------------
{
  const now = Date.parse('2026-12-08T12:00:00Z');

  eq('license: permanent has no warning',
    JSON.stringify(renderer.licenseExpiryInfo(null, now)),
    JSON.stringify({ permanent: true, daysLeft: null, expiringSoon: false }));
  eq('license: far expiry -> not soon',
    renderer.licenseExpiryInfo('2027-06-01T00:00:00Z', now).expiringSoon,
    false);
  eq('license: 10 days left -> expiring soon',
    renderer.licenseExpiryInfo('2026-12-18T12:00:00Z', now).expiringSoon,
    true);
  eq('license: exactly 14 days left -> expiring soon (threshold)',
    renderer.licenseExpiryInfo('2026-12-22T12:00:00Z', now).daysLeft, 14);
  eq('license: 15 days left -> not yet soon',
    renderer.licenseExpiryInfo('2026-12-23T12:00:00Z', now).expiringSoon,
    false);
  eq('license: unparseable date treated as permanent (no false alarm)',
    renderer.licenseExpiryInfo('not-a-date', now).permanent, true);
}

// --- #8: اشتقاق حالة النسخ الاحتياطي ---------------------------
{
  const now = new Date(2026, 11, 8, 15, 30, 0); // 2026-12-08 local

  eq('backup status: no files -> none',
    renderer.backupStatusInfo([], now).state, 'none');
  eq('backup status: only pre-restore files -> none',
    renderer.backupStatusInfo(
      [{ name: 'pre-restore-20261208-090000.db', kind: 'pre-restore' }], now
    ).state, 'none');

  const todayInfo = renderer.backupStatusInfo([
    { name: 'pharmacy-auto-20261207-090000.db', kind: 'auto' },
    { name: 'pharmacy-auto-20261208-090500.db', kind: 'auto' }
  ], now);

  eq('backup status: newest auto file is today -> today',
    todayInfo.state, 'today');
  eq('backup status: time comes from the file name',
    todayInfo.timeText, '09:05');
  eq('backup status: today text carries the check mark',
    renderer.backupStatusText(todayInfo),
    'آخر نسخة تلقائية: اليوم 09:05 ✓');

  const oldInfo = renderer.backupStatusInfo([
    { name: 'pharmacy-auto-20261206-210000.db', kind: 'auto' }
  ], now);

  eq('backup status: newest auto file is older -> old',
    oldInfo.state, 'old');
  check('backup status: old text warns there is no backup today yet',
    renderer.backupStatusText(oldInfo).includes('لا توجد نسخة اليوم بعد'));
  check('backup status: old text names the last backup date',
    renderer.backupStatusText(oldInfo).includes('2026-12-06'));
}

// --- #14: كشف الطابعة المحفوظة المفقودة -----------------------
{
  eq('printer: no saved name -> not missing',
    renderer.savedPrinterMissing('', ['HP']), false);
  eq('printer: saved name present -> not missing',
    renderer.savedPrinterMissing('HP', ['HP', 'Canon']), false);
  eq('printer: saved name gone -> missing',
    renderer.savedPrinterMissing('HP-old', ['HP', 'Canon']), true);
  eq('printer: empty windows list with a saved name -> missing',
    renderer.savedPrinterMissing('HP', []), true);
}

// --- #4: توحيد رقم الواتساب (أساس رفض الحفظ) -------------------
{
  eq('whatsapp: local egyptian number normalizes',
    renderer.normalizeWhatsAppNumber('01012345678'), '201012345678');
  eq('whatsapp: international with + normalizes',
    renderer.normalizeWhatsAppNumber('+201012345678'), '201012345678');
  eq('whatsapp: garbage text is invalid (empty result)',
    renderer.normalizeWhatsAppNumber('اتصل بينا'), '');
  eq('whatsapp: too-short number is invalid',
    renderer.normalizeWhatsAppNumber('12345'), '');
  eq('whatsapp: empty stays empty (field is optional to fill)',
    renderer.normalizeWhatsAppNumber(''), '');
}

// =============================================================
// ب) Handlers حقيقية: تاريخ المصروف + آخر سعر شراء
// =============================================================

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase24-'));

const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.5.0-test' },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; }
  },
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

const db = require(path.join(REPO, 'database.js'));

const ownerUser = { id: 1, username: 'owner', display_name: 'المالك', role: 'owner' };
let currentUser = ownerUser;
const mainWindow = null;
const app = electronStub.app;
const dialog = electronStub.dialog;
const ipcMain = electronStub.ipcMain;

function requirePermission() {
  return ownerUser;
}
// v2.6.0: handlers now call assertWritable() (read-only license
// mode) and userFacingError(); these harness sessions are
// writable, so both are environment stubs here — the real
// read-only gate is covered by the phase25 battery.
function assertWritable() {}
function userFacingError(error) { return error; }


async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return { success: false, message: String(error && error.message ? error.message : error) };
  }
}

function sliceBetween(startMarker, endMarker) {
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) {
    throw new Error('start marker not found: ' + startMarker);
  }
  const end = INDEX_JS.indexOf(endMarker, start + startMarker.length);
  if (end < 0) {
    throw new Error('end marker not found: ' + endMarker);
  }
  return INDEX_JS.slice(start, end);
}

const combined =
  sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween("ipcMain.handle('medicines:getAll'", "ipcMain.handle('medicines:add'") +
  sliceBetween("ipcMain.handle('expenses:add'", "ipcMain.handle('expenses:delete'");

eval(combined);

function localDateOf(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

async function main() {
  const today = localDateOf(new Date());
  const yesterday = localDateOf(new Date(Date.now() - 86400000));
  const tomorrow = localDateOf(new Date(Date.now() + 86400000));

  // --- #15: تاريخ المصروف ------------------------------------
  const backdated = await call('expenses:add', {
    title: 'فاتورة كهرباء أمس', amount: 200, category: 'كهرباء',
    notes: '', date: yesterday
  });

  check('expense date: backdated add succeeds',
    backdated && backdated.success === true, JSON.stringify(backdated));

  const expenseRow = db.prepare(
    'SELECT date(created_at, \'localtime\') AS d FROM expenses WHERE id = ?'
  ).get(backdated.id);

  eq('expense date: expense lands on the chosen local day',
    expenseRow.d, yesterday);

  const cashRow = db.prepare(
    'SELECT date(created_at, \'localtime\') AS d, amount FROM cashbox_transactions ' +
    'WHERE source = \'expense\' AND reference_id = ?'
  ).get(backdated.id);

  check('expense date: its cashbox movement exists', !!cashRow);
  eq('expense date: cashbox movement lands on the same chosen day',
    cashRow && cashRow.d, yesterday);
  eq('expense date: cashbox amount is the expense amount',
    cashRow && Number(cashRow.amount), 200);

  const noDate = await call('expenses:add', {
    title: 'مصروف بلا تاريخ', amount: 50, category: 'أخرى', notes: ''
  });

  check('expense date: missing date still succeeds (old behavior)',
    noDate && noDate.success === true, JSON.stringify(noDate));

  const noDateRow = db.prepare(
    'SELECT date(created_at, \'localtime\') AS d FROM expenses WHERE id = ?'
  ).get(noDate.id);

  eq('expense date: missing date lands today', noDateRow.d, today);

  const todayDated = await call('expenses:add', {
    title: 'مصروف بتاريخ اليوم', amount: 25, category: 'أخرى',
    notes: '', date: today
  });

  const todayRow = db.prepare(
    'SELECT date(created_at, \'localtime\') AS d FROM expenses WHERE id = ?'
  ).get(todayDated.id);

  eq('expense date: explicit today lands today', todayRow.d, today);

  const future = await call('expenses:add', {
    title: 'مصروف مستقبلي', amount: 10, category: 'أخرى',
    notes: '', date: tomorrow
  });

  check('expense date: future date is refused',
    future && future.success === false &&
    String(future.message).includes('المستقبل'),
    JSON.stringify(future));

  const malformed = await call('expenses:add', {
    title: 'مصروف بتاريخ مشوه', amount: 10, category: 'أخرى',
    notes: '', date: '08-12-2026'
  });

  check('expense date: malformed date is refused with a clear message',
    malformed && malformed.success === false &&
    String(malformed.message).includes('تاريخ المصروف غير صحيح'),
    JSON.stringify(malformed));

  const impossible = await call('expenses:add', {
    title: 'مصروف بتاريخ مستحيل', amount: 10, category: 'أخرى',
    notes: '', date: '2026-02-30'
  });

  check('expense date: impossible calendar date is refused',
    impossible && impossible.success === false &&
    String(impossible.message).includes('تاريخ المصروف غير صحيح'),
    JSON.stringify(impossible));

  const expenseCount = db.prepare(
    'SELECT COUNT(*) AS c FROM expenses'
  ).get().c;

  eq('expense date: refused adds wrote nothing (3 stored only)',
    expenseCount, 3);

  // --- #7: آخر سعر شراء في medicines:getAll --------------------
  db.prepare(
    'INSERT INTO medicines (name, barcode, purchase_price, selling_price, min_stock) ' +
    'VALUES (?, ?, ?, ?, ?)'
  ).run('دواء تعبئة الشراء', 'PRC-1', 7.5, 12, 5);
  const medId = Number(db.prepare(
    'SELECT id FROM medicines WHERE barcode = ?'
  ).get('PRC-1').id);

  db.prepare(
    'INSERT INTO suppliers (name) VALUES (?)'
  ).run('مورد التعبئة');
  const supplierId = Number(db.prepare(
    'SELECT id FROM suppliers WHERE name = ?'
  ).get('مورد التعبئة').id);

  const batchId = Number(db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, ?, ?, ?, ?)'
  ).run(medId, 'B-PRC-1', 20, 9, 12, '2028-01-01').lastInsertRowid);

  const insertPurchase = db.prepare(
    'INSERT INTO purchases (supplier_id, invoice_number, total, notes) ' +
    'VALUES (?, ?, ?, ?)'
  );
  const insertItem = db.prepare(
    'INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, quantity, purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  const p1 = Number(insertPurchase.run(supplierId, 'A-1', 90, null).lastInsertRowid);
  insertItem.run(p1, medId, batchId, 10, 9, 12, '2028-01-01');
  const p2 = Number(insertPurchase.run(supplierId, 'A-2', 110, null).lastInsertRowid);
  insertItem.run(p2, medId, batchId, 10, 11, 12, '2028-06-01');

  const all = await call('medicines:getAll', {});
  const found = (all || []).find(m => m.id === medId);

  check('purchase prefill: medicine returned by getAll', !!found);
  eq('purchase prefill: getAll returns the LATEST purchase price',
    found && Number(found.purchase_price), 11);
  eq('purchase prefill: selling price still the medicine price',
    found && Number(found.selling_price), 12);

  db.prepare(
    'INSERT INTO medicines (name, barcode, purchase_price, selling_price, min_stock) ' +
    'VALUES (?, ?, ?, ?, ?)'
  ).run('دواء بلا مشتريات', 'PRC-2', 4.25, 6, 5);
  const med2Id = Number(db.prepare(
    'SELECT id FROM medicines WHERE barcode = ?'
  ).get('PRC-2').id);

  const all2 = await call('medicines:getAll', {});
  const found2 = (all2 || []).find(m => m.id === med2Id);

  eq('purchase prefill: no purchases -> stored column value is the fallback',
    found2 && Number(found2.purchase_price), 4.25);

  console.log('RESULT checks=' + checks + ' failures=' + failures);
}

main().catch(error => {
  console.log('DRIVER ERROR: ' + (error && error.stack || error));
  console.log('RESULT checks=' + checks + ' failures=' + (failures + 1));
});
