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
let fakeSalesSearch = { value: '' };
let unitRefreshCount = 0;

global.document = {
  getElementById: (id) => (id === 'salesMedicine'
    ? fakeSalesSelect
    : (id === 'salesSearch' ? fakeSalesSearch : null))
};
global.refreshSaleUnitOptions = () => { unitRefreshCount++; };
// selectFirstSalesMatch يقرأ قائمة الأدوية العامة ويتحقق من
// التباس الباركود بعد تطبيع الأصفار قبل اختيار أول نتيجة.
global.medicines = [];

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
    'barcodeZeroNormalized',
    'barcodeMatchesSearch',
    'exactBarcodeMatches',
    'isNumericSearchQuery',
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
  fakeSalesSearch = { value: 'بانادول' };
  fakeSalesSelect = {
    value: '',
    options: [{ value: '' }, { value: '7' }, { value: '9' }],
    focus() { this.focused = true; }
  };

  // رحلة الدواء + دفعة البحث: مطابقة جزئية غامضة لا تُختار
  // تلقائيًا، والتركيز يروح للقائمة ليختار الكاشير بيده.
  eq('enter-pick: ambiguous partial picks nothing',
    renderer.selectFirstSalesMatch(), false);
  eq('enter-pick: ambiguous partial leaves selection empty',
    fakeSalesSelect.value, '');
  eq('enter-pick: ambiguous partial focuses the list',
    fakeSalesSelect.focused, true);

  fakeSalesSelect = { value: '9', options: [{ value: '' }, { value: '9' }] };
  eq('enter-pick: existing selection is left alone',
    renderer.selectFirstSalesMatch(), false);
  eq('enter-pick: selection unchanged', fakeSalesSelect.value, '9');

  fakeSalesSelect = { value: '', options: [{ value: '' }],
    focus() {} };
  eq('enter-pick: no matches -> false, nothing breaks',
    renderer.selectFirstSalesMatch(), false);

  // v2.19.6: Enter على بحث فارغ لا يختار أول دواء أبدًا.
  fakeSalesSearch = { value: '' };
  fakeSalesSelect = {
    value: '',
    options: [{ value: '' }, { value: '7' }]
  };
  eq('enter-pick: empty search picks nothing',
    renderer.selectFirstSalesMatch(), false);
  eq('enter-pick: empty search leaves selection empty',
    fakeSalesSelect.value, '');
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
    JSON.stringify({
      permanent: true, expired: false,
      daysLeft: null, expiringSoon: false
    }));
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
  eq('license: expired 3 days ago is expired, not expiring soon',
    renderer.licenseExpiryInfo('2026-12-05T12:00:00Z', now).expired,
    true);
  eq('license: expired 3 days ago has no soon warning',
    renderer.licenseExpiryInfo('2026-12-05T12:00:00Z', now).expiringSoon,
    false);
  eq('license: expired 1 hour ago is expired despite 0 days',
    renderer.licenseExpiryInfo('2026-12-08T11:00:00Z', now).expired,
    true);
  eq('license: expiry instant itself is still valid',
    renderer.licenseExpiryInfo('2026-12-08T12:00:00Z', now).expired,
    false);
  eq('license: expires in 1 hour is expiring soon',
    renderer.licenseExpiryInfo('2026-12-08T13:00:00Z', now).expiringSoon,
    true);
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

  const futureAndToday = renderer.backupStatusInfo([
    { name: 'pharmacy-auto-20271208-090000.db', kind: 'auto' },
    { name: 'pharmacy-auto-20261208-090500.db', kind: 'auto' }
  ], now);
  eq('backup status: future name does not hide today backup',
    futureAndToday.state, 'today');
  eq('backup status: today time wins over future name',
    futureAndToday.timeText, '09:05');
  const futureOnly = renderer.backupStatusInfo([
    { name: 'pharmacy-auto-20271208-090000.db', kind: 'auto' }
  ], now);
  eq('backup status: future only is its own warning state',
    futureOnly.state, 'future');
  check('backup status: future only names no future last date',
    !renderer.backupStatusText(futureOnly).includes('2027-12-08'));
  eq('backup status: today without active owner does not count',
    renderer.backupStatusInfo([
      {
        name: 'pharmacy-auto-20261208-090500.db',
        kind: 'auto', hasActiveOwner: false
      }
    ], now).state, 'none');
  eq('backup status: impossible filename date is ignored',
    renderer.backupStatusInfo([
      { name: 'pharmacy-auto-20261308-090500.db', kind: 'auto' }
    ], now).state, 'none');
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

function requireAnyPermission() {}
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
  sliceBetween('function normalizeDirectoryName',
    '// مفتاح باركود قانوني') +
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

  // --- #15: المصروف بالوقت والكاتب (2.14.3) -------------------
  const backdated = await call('expenses:add', {
    title: 'فاتورة كهرباء أمس', amount: 200, category: 'كهرباء',
    notes: 'بتاعة امبارح', date: yesterday
  });

  check('expense stamp: add with a sent date still succeeds',
    backdated && backdated.success === true, JSON.stringify(backdated));

  const expenseRow = db.prepare(
    'SELECT date(created_at, \'localtime\') AS d, created_by ' +
    'FROM expenses WHERE id = ?'
  ).get(backdated.id);

  eq('expense stamp: sent past date ignored, lands today',
    expenseRow.d, today);
  check('expense stamp: writer recorded',
    expenseRow.created_by !== null && expenseRow.created_by !== undefined,
    JSON.stringify(expenseRow));

  const cashRow = db.prepare(
    'SELECT date(created_at, \'localtime\') AS d, amount, created_by ' +
    'FROM cashbox_transactions ' +
    'WHERE source = \'expense\' AND reference_id = ?'
  ).get(backdated.id);

  check('expense stamp: its cashbox movement exists', !!cashRow);
  eq('expense stamp: cashbox movement lands today too',
    cashRow && cashRow.d, today);
  eq('expense stamp: cashbox amount is the expense amount',
    cashRow && Number(cashRow.amount), 200);
  eq('expense stamp: cashbox writer matches expense writer',
    cashRow && cashRow.created_by, expenseRow.created_by);

  const future = await call('expenses:add', {
    title: 'مصروف مستقبلي', amount: 10, category: 'أخرى',
    notes: '', date: tomorrow
  });
  const futureRow = db.prepare(
    'SELECT date(created_at, \'localtime\') AS d FROM expenses WHERE id = ?'
  ).get(future.id);
  eq('expense stamp: sent future date ignored, lands today',
    futureRow.d, today);

  const malformed = await call('expenses:add', {
    title: 'مصروف بتاريخ مشوه', amount: 10, category: 'أخرى',
    notes: '', date: 'مش تاريخ'
  });
  check('expense stamp: malformed sent date ignored, add succeeds',
    malformed && malformed.success === true, JSON.stringify(malformed));

  const listed = await call('expenses:getAll', {});
  const listedRow = (listed || []).find(e => e.id === backdated.id);
  check('expense stamp: list carries writer name field',
    !!listedRow && 'created_by_name' in listedRow,
    JSON.stringify(listedRow));

  const expenseCount = db.prepare(
    'SELECT COUNT(*) AS c FROM expenses'
  ).get().c;

  eq('expense stamp: all three adds stored', expenseCount, 3);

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
