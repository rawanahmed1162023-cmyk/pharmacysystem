'use strict';

// =============================================================
// المرحلة 28 (الإصدار 2.6.1): سطر مدفوع الفيزا/الكارت في ملخص
// الوردية — بطارية Node بالـ Handlers الحقيقية من index.js
// وقاعدة database.js الحقيقية. بطلب المالك: الكاشير نفسه يرى
// عند التقفيل مجموع ما دُفع بالكارت وعدد فواتيره فيراجعه مع
// تسوية ماكينة الكارت. الفحوص: card_total/card_count دقيقان
// لخليط نقدي/كارت/مقسّم، صفوف ما قبل تقسيم الدفع (paid_cash
// بـ NULL وpaid_card بصفر) تسهم بصفر، مبيعات مستخدم آخر
// مستبعدة، وخارج النافذة مستبعدة، والمرتجع لا يغيّر الرقم
// (رقم عرض من جهة البيع فقط)، والمالك يرى نفس الرقم لمستخدم
// آخر، والوردية لا تستطيع تجاوز فرض ملخصها على نفسها.
// هيكل الح harness منسوخ من المرحلة 25 كما هو (تركيبة مجرّبة).
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');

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
    Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual
  );
}

function expectError(name, result, needle) {
  check(
    name,
    result && result.success === false &&
      String(result.message || '').includes(needle),
    JSON.stringify(result).slice(0, 240)
  );
}

// --- Electron stub + handler capture --------------------------
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase28-'));
const exportPath = path.join(tempDir, 'export.xlsx');

const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.6.2-test' },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; }
  },
  BrowserWindow: function () {},
  dialog: {
    showSaveDialog: async () => ({ canceled: false, filePath: exportPath }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [tempDir] })
  },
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
const app = electronStub.app;
const dialog = electronStub.dialog;
const ipcMain = electronStub.ipcMain;
const mainWindow = null;
const TRAINING_MODE = false;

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

function sliceHandler(channel) {
  const startMarker = "ipcMain.handle('" + channel + "'";
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) {
    throw new Error('handler not found: ' + channel);
  }
  const end = INDEX_JS.indexOf('\nipcMain.handle(', start + startMarker.length);
  // Keep the newline itself: dropping it would glue the next
  // handler call onto a trailing // comment line.
  return INDEX_JS.slice(start, end < 0 ? undefined : end + 1);
}

// مفتاح اختبار Ed25519 يحل محل مفتاح الإنتاج داخل المنطقة
// المستخرجة فقط، حتى تُوقَّع تراخيص وأكواد استعادة اختبارية
// وتتحقق منها الدوال الحقيقية.
const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export({ type: 'spki', format: 'pem' });

let licenseRegion = sliceBetween(
  'const LICENSE_PUBLIC_KEY_PEM', 'function requireValidLicense'
);
licenseRegion = licenseRegion.replace(
  /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
  'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;'
);

const combined =
  sliceBetween('const SCRYPT_N', 'let currentUser') +
  sliceBetween('let currentUser', 'const insertAudit') +
  sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function normalizeDirectoryName',
    '// مفتاح باركود قانوني') +
  sliceBetween('function validateStripDefinition', 'function importMedicineRows') +
  sliceBetween('function periodFilter', "ipcMain.handle('purchases:complete'") +
  sliceBetween('// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
    '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====') +
  sliceBetween('function backupsDir()', "ipcMain.handle('data:exportAll'") +
  licenseRegion +
  sliceBetween('const SETTINGS_KEYS', "ipcMain.handle('printers:list'") +
  sliceBetween("ipcMain.handle('medicines:getAll'", "ipcMain.handle('medicines:import'") +
  sliceHandler('auth:login') +
  // auth:logout slice is bounded before the license region,
  // which is extracted separately above (with the test key).
  sliceBetween("ipcMain.handle('auth:logout'", 'const LICENSE_PUBLIC_KEY_PEM') +
  sliceHandler('auth:recoverOwnerPassword') +
  sliceHandler('license:activate') +
  sliceHandler('users:setPermissions') +
  sliceHandler('training:enter') +
  sliceHandler('sales:complete') +
  sliceHandler('sales:return') +
  sliceHandler('sales:getReturnDetails') +
  sliceHandler('sales:getById') +
  sliceHandler('purchases:complete') +
  sliceBetween('function shiftChainContext',
    "ipcMain.handle('reports:shiftSummary'") +
  sliceHandler('reports:shiftSummary') +
  sliceHandler('reports:closeShift') +
  sliceHandler('reports:getShiftClosings') +
  sliceHandler('reports:getHomeSummary') +
  // v2.8.0: reports:getExpiryLosses removed with the panel.
  sliceHandler('expenses:add') +
  // audit:getLog sits right before the settings region, which
  // is extracted separately above; bound the slice at it.
  sliceBetween("ipcMain.handle('audit:getLog'", 'const SETTINGS_KEYS');

const exported = {};
const __exports = exported;
eval(
  combined +
  '\n;__exports.setCurrentUser = (u) => { currentUser = u; };' +
  '\n__exports.getCurrentUser = () => currentUser;' +
  '\n__exports.setReadOnly = (v) => { sessionReadOnly = v; };' +
  '\n__exports.getReadOnly = () => sessionReadOnly;' +
  '\n__exports.permissionsForUser = permissionsForUser;' +
  '\n__exports.hasPermission = hasPermission;' +
  '\n__exports.publicUser = publicUser;' +
  '\n__exports.getMachineCodes = getMachineCodes;' +
  '\n__exports.computeLicenseStatus = computeLicenseStatus;' +
  '\n__exports.hashPassword = hashPassword;' +
  '\n__exports.verifyPassword = verifyPassword;'
);

// --- Seed ------------------------------------------------------
function seedUser(username, displayName, role, password) {
  const info = db.prepare(
    'INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)'
  ).run(username, displayName, __exports.hashPassword(password), role);
  return db.prepare('SELECT * FROM users WHERE id = ?')
    .get(Number(info.lastInsertRowid));
}

const owner = seedUser('owner', 'المالك', 'owner', 'ownerpass123');
const shift = seedUser('shift1', 'وردية صباحية', 'morning', 'shiftpass123');
const shift2 = seedUser('shift2', 'وردية مسائية', 'evening', 'shiftpass123');

function asUser(user) {
  __exports.setCurrentUser(user ? { ...user } : null);
}

function addBatch(medicineId, number, quantity, purchasePrice, expiry) {
  return Number(db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, ?, ?, ?, ?)'
  ).run(medicineId, number, quantity, purchasePrice, 0, expiry).lastInsertRowid);
}

function signPayload(payload, priv) {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8')
    .toString('base64url');
  const sig = crypto.sign(null, Buffer.from(b64, 'utf8'), priv || testPair.privateKey);
  return b64 + '.' + sig.toString('base64url');
}

// --- Test driver -------------------------------------------------
function saleItemIdOf(saleId) {
  return db.prepare(
    'SELECT id FROM sale_items WHERE sale_id = ? ORDER BY id LIMIT 1'
  ).get(saleId).id;
}

async function main() {
  // نافذة صريحة: من بداية اليوم المحلي إلى ساعة من الآن —
  // تشمل كل مبيعات الاختبار وتستبعد الصف المؤرخ سنة 2000.
  const nowLocal = new Date();
  const window = {
    from: new Date(
      nowLocal.getFullYear(), nowLocal.getMonth(), nowLocal.getDate()
    ).toISOString(),
    to: new Date(Date.now() + 3600e3).toISOString()
  };

  asUser(owner);
  const med = await call('medicines:add', {
    name: 'Phase28Med', selling_price: 100, min_stock: 0
  });
  check('medicine seeded', Number.isInteger(med.id), JSON.stringify(med));
  addBatch(med.id, 'B1', 100, 80, '2030-01-01');

  // ===== مبيعات الوردية الأولى: نقدي + كارت + مقسّم =====
  asUser(shift);
  const cashSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }]
  });
  check('cash-only sale completes',
    Number.isInteger(cashSale.saleId), JSON.stringify(cashSale));

  const cardSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    paidCash: 0, paidCard: 100
  });
  check('card-only sale completes',
    Number.isInteger(cardSale.saleId), JSON.stringify(cardSale));

  const splitSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 2, unit: 'box' }],
    paidCash: 120, paidCard: 80
  });
  check('split cash/card sale completes',
    Number.isInteger(splitSale.saleId), JSON.stringify(splitSale));

  const ownSummary = await call('reports:shiftSummary', { ...window });
  check('shift summary returns for the shift user himself',
    ownSummary && ownSummary.user_id === shift.id,
    JSON.stringify(ownSummary).slice(0, 200));
  eq('card_total = card-only 100 + split card share 80',
    ownSummary.card_total, 180);
  eq('card_count counts only sales with paid_card > 0',
    ownSummary.card_count, 2);
  eq('sales_count still counts all three sales',
    ownSummary.sales_count, 3);

  // ===== مبيعات وردية أخرى لا تتسرب =====
  asUser(shift2);
  const otherCardSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    paidCash: 50, paidCard: 50
  });
  check('second shift card sale completes',
    Number.isInteger(otherCardSale.saleId), JSON.stringify(otherCardSale));

  const otherSummary = await call('reports:shiftSummary', { ...window });
  eq('second shift sees only his own card total',
    otherSummary.card_total, 50);
  eq('second shift card_count', otherSummary.card_count, 1);

  // الوردية لا تستطيع طلب ملخص غيرها: userId يُتجاهل لغير
  // المالك ويبقى الملخص ملخصها هي.
  const forcedSummary = await call('reports:shiftSummary',
    { ...window, userId: shift.id });
  check('shift userId is self-forced, not honored',
    forcedSummary && forcedSummary.user_id === shift2.id,
    JSON.stringify(forcedSummary).slice(0, 200));
  eq('self-forced summary keeps the second shift card total',
    forcedSummary.card_total, 50);

  // ===== صف قديم بنمط ما قبل تقسيم الدفع =====
  // paid_cash بـ NULL وpaid_card بصفر (الافتراضي التاريخي):
  // يسهم بصفر في مجموع الكارت وعدّاده.
  db.prepare(
    'INSERT INTO sales (total, discount, paid_cash, paid_card, ' +
    'customer_id, deferred_amount, created_by) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(70, 0, null, 0, null, 0, shift.id);

  asUser(shift);
  const afterLegacy = await call('reports:shiftSummary', { ...window });
  eq('legacy NULL paid_cash row adds 0 to card_total',
    afterLegacy.card_total, 180);
  eq('legacy row adds 0 to card_count', afterLegacy.card_count, 2);
  eq('legacy row still counts as a sale', afterLegacy.sales_count, 4);

  // ===== صف خارج النافذة =====
  db.prepare(
    'INSERT INTO sales (total, discount, paid_cash, paid_card, ' +
    'customer_id, deferred_amount, created_by, created_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(999, 0, 0, 999, null, 0, shift.id, '2000-01-01 00:00:00');

  const afterOutside = await call('reports:shiftSummary', { ...window });
  eq('out-of-window card sale excluded from card_total',
    afterOutside.card_total, 180);
  eq('out-of-window card sale excluded from card_count',
    afterOutside.card_count, 2);

  // ===== المرتجع لا يغيّر رقم الكارت =====
  // مرتجع علبة من الفاتورة المقسّمة (استردادها النقدي 100
  // بحد الوردية وسببها مذكور) — رقم عرض الكارت من جهة البيع
  // فقط فلا يتحرك.
  const ret = await call('sales:return', {
    saleId: splitSale.saleId,
    items: [{ saleItemId: saleItemIdOf(splitSale.saleId), quantity: 1 }],
    reason: 'اختبار مرحلة 28'
  });
  check('return of one split-sale box completes',
    Number.isInteger(ret.returnId), JSON.stringify(ret));

  const afterReturn = await call('reports:shiftSummary', { ...window });
  eq('card_total net of card refund after a return', afterReturn.card_total, 140);
  eq('card_count includes the refund operation', afterReturn.card_count, 3);

  // ===== المالك يرى نفس الرقم لوردية أخرى =====
  asUser(owner);
  const ownerView = await call('reports:shiftSummary',
    { ...window, userId: shift.id });
  check('owner can target the first shift summary',
    ownerView && ownerView.user_id === shift.id,
    JSON.stringify(ownerView).slice(0, 200));
  eq('owner sees the same card_total for that shift',
    ownerView.card_total, 140);
  eq('owner sees the same card_count for that shift',
    ownerView.card_count, 3);

  console.log('RESULT checks=' + checks + ' failures=' + failures);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.log('DRIVER ERROR: ' + (error && error.stack || error));
  console.log('RESULT checks=' + checks + ' failures=' + (failures + 1));
  process.exit(1);
});
