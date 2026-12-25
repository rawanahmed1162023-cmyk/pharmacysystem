'use strict';

// =============================================================
// المرحلة 25 (الإصدار 2.6.0): ضبط المالك والإسناد — بطارية
// Node بالـ Handlers الحقيقية من index.js وقاعدة database.js
// الحقيقية وصلاحيات حقيقية (requirePermission الفعلي لا
// بديلًا عنه): سقف خصم الوردية (ع-3)، مرتجعات الوردية بلا
// حد مبلغ (ع-4 أُلغي بقرار المالك في الإصدار 2.6.2: البائع
// يرجّع بأي مبلغ ورقابة المالك مراجعة لاحقة — نسبة للمنفّذ
// وإجمالي في ملخص الوردية)، سبب المرتجع الإلزامي للفواتير
// النقدية (و-م5)، تقفيل
// الوردية بالمبلغ المعدود وسجله (ع-1)، تدقيق تغيير سعر البيع
// عند الاستلام (ع-2)، تجاوزات الصلاحيات الفردية (و-م4)،
// استعادة كلمة مرور المالك بكود البائع الموقّع (و-م12)، وضع
// القراءة عند انتهاء الترخيص (و-م11)، بصمة الجهاز الأساسية
// والقبول المزدوج (و-ب3)، ملخص الرئيسية (و-م1)، خسائر
// الصلاحية (و-م8)، تصفية سجل العمليات (و-م7)، وفاتورة واحدة
// بمصدر واحد وما سبق استرداده (س-ب6 وع-5).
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase25-'));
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
  // salesPeriodBounds تسبق periodFilter وتستخدمها؛
  // بدء الشريحة منها حتى لا يقع ملخص الرئيسية غير معرّفة.
  sliceBetween('function salesPeriodBounds', "ipcMain.handle('purchases:complete'") +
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
  sliceBetween('function assertSaleReadableByActor', "ipcMain.handle('sales:getById'") +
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

async function main() {
  asUser(owner);
  const med = await call('medicines:add', {
    name: 'Phase25Med', selling_price: 100, min_stock: 0
  });
  check('medicine seeded', Number.isInteger(med.id), JSON.stringify(med));
  addBatch(med.id, 'B1', 50, 80, '2030-01-01');

  // ===== ع-3: سقف خصم الوردية =====
  asUser(shift);
  const okDiscount = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    discount: 5
  });
  check('shift sale at exactly the 5% cap passes',
    Number.isInteger(okDiscount.saleId), JSON.stringify(okDiscount));

  const overDiscount = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    discount: 6
  });
  expectError('shift sale above the cap is refused naming the cap',
    overDiscount, '5');

  asUser(owner);
  // خصم 50٪ على سعر 100 وتكلفة 80 يهبط بالصافي (50) تحت
  // التكلفة: بقرار المالك 2026-12-20 لا سقف خصم على المالك،
  // لكن البيع تحت التكلفة يحتاج تأكيده الصريح أولًا.
  const ownerUnconfirmed = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    discount: 50
  });
  expectError('owner below-cost sale needs his explicit confirmation first',
    ownerUnconfirmed, 'BELOW_COST_CONFIRM');
  const ownerDiscount = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    discount: 50,
    confirmBelowCost: true
  });
  check('owner is unlimited by the discount cap',
    Number.isInteger(ownerDiscount.saleId), JSON.stringify(ownerDiscount));

  // رفع السقف من الإعدادات يحرّك الحد فعليًا
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('shift_discount_cap_percent', '50') " +
    "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run();
  asUser(shift);
  // على الدواء نفسه صافي 30٪ (70) تحت التكلفة (80): حتى مع
  // رفع السقف، البيع تحت التكلفة للمالك فقط — الكاشير يُرفض.
  const raisedBelowCost = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    discount: 30
  });
  expectError('raised cap still cannot let shift sell below cost',
    raisedBelowCost, 'البيع أقل من التكلفة للمالك فقط');
  // إثبات رفع السقف نفسه على دواء هامشه يسمح: سعر 100 وتكلفة
  // 40، فصافي 70 فوق التكلفة ويتم البيع بنفس مبلغ الدرج (70).
  asUser(owner);
  const med2 = await call('medicines:add', {
    name: 'Phase25Med2', selling_price: 100, min_stock: 0
  });
  check('second medicine seeded for raised-cap proof',
    Number.isInteger(med2.id), JSON.stringify(med2));
  addBatch(med2.id, 'B1', 50, 40, '2030-01-01');
  asUser(shift);
  const raised = await call('sales:complete', {
    items: [{ id: med2.id, quantity: 1, unit: 'box' }],
    discount: 30
  });
  check('raised cap (50%) admits a 30% shift discount',
    Number.isInteger(raised.saleId), JSON.stringify(raised));
  db.prepare(
    "UPDATE settings SET value = '20' WHERE key = 'shift_discount_cap_percent'"
  ).run();

  // تدقيق البيع يذكر الخصم وقبل الخصم
  const saleAudit = db.prepare(
    "SELECT details FROM audit_log WHERE action = 'sale_create' AND details LIKE '%خصم%' ORDER BY id DESC"
  ).get();
  check('sale audit details carry the discount attribution',
    Boolean(saleAudit), 'no discounted sale_create audit row');

  // ===== و-م5 + ع-4 بصيغة 2.6.2: مرتجعات الوردية =====
  // قرار المالك (2026-12-09): أُلغي حد مبلغ مرتجع الوردية —
  // البائع يرجّع بأي مبلغ بلا سقف ولا موافقة، ورقابة المالك
  // مراجعة لاحقة: كل مرتجع منسوب لمنفّذه (created_by) ومدقّق
  // ويظهر مجمّعًا في ملخص ورديته. سبب المرتجع الإلزامي
  // للفواتير النقدية (و-م5) باقٍ كما هو بلا تغيير.
  asUser(owner);
  const bigSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }]
  });
  check('big cash sale seeded', Number.isInteger(bigSale.saleId));

  const stockQty = () => Number(db.prepare(
    'SELECT COALESCE(SUM(quantity), 0) AS q FROM batches WHERE medicine_id = ?'
  ).get(med.id).q);

  asUser(shift);
  const noReason = await call('sales:return', {
    saleId: bigSale.saleId,
    items: [{ saleItemId: saleItemIdOf(bigSale.saleId), quantity: 1 }],
    reason: ''
  });
  expectError('cash sale return without a reason is refused',
    noReason, 'سبب المرتجع');

  // مرتجع 600 جنيه — فوق الحد الملغى (500): يتم كاملًا الآن
  const qtyBeforeBigReturn = stockQty();
  const bigReturn = await call('sales:return', {
    saleId: bigSale.saleId,
    items: [{ saleItemId: saleItemIdOf(bigSale.saleId), quantity: 6 }],
    reason: 'عميل رجع في كلامه'
  });
  check('shift return above the old 500 limit now completes ' +
    '(v2.6.2 owner decision: no return cap)',
    Number.isInteger(bigReturn.returnId), JSON.stringify(bigReturn));
  eq('large shift return refund', bigReturn.totalRefund, 600);
  eq('large shift return restores stock',
    stockQty(), qtyBeforeBigReturn + 6);

  const bigReturnRow = db.prepare(
    'SELECT * FROM sale_returns WHERE id = ?'
  ).get(bigReturn.returnId);
  check('large return is attributed to the shift user for owner review',
    bigReturnRow && bigReturnRow.created_by === shift.id,
    JSON.stringify(bigReturnRow));

  const smallReturn = await call('sales:return', {
    saleId: bigSale.saleId,
    items: [{ saleItemId: saleItemIdOf(bigSale.saleId), quantity: 2 }],
    reason: 'تالف'
  });
  check('further shift return passes with a reason',
    Number.isInteger(smallReturn.returnId), JSON.stringify(smallReturn));
  eq('small return refund', smallReturn.totalRefund, 200);

  // ع-5: ما سبق استرداده يظهر في تفاصيل المرتجع (600 + 200)
  const details = await call('sales:getReturnDetails', bigSale.saleId);
  eq('previouslyRefunded reflects earlier returns',
    details.previouslyRefunded, 800);

  // مراجعة المالك اللاحقة: مرتجعات الوردية مجمّعة في ملخصها.
  // نافذة صريحة بسقف بعد دقيقة: نافذة «الآن» الحية نصف مفتوحة
  // وdatetime() يقتطع كسور الثانية، فعملية نفس ثانية الاستدعاء
  // تُستبعد منها بتصميم 2.6.0 (س-م1) — والبطارية كلها تجري
  // داخل ثانية واحدة، فالسقف الصريح هنا لفحص التجميع والنسبة
  // لا الحدّ الزمني.
  const shiftSummary = await call('reports:shiftSummary', {
    to: new Date(Date.now() + 60000).toISOString()
  });
  eq('shift summary returns total aggregates his returns for review',
    shiftSummary.returns_total, 800);
  eq('shift summary returns count', shiftSummary.returns_count, 2);

  // تكافؤ مع مرتجع المالك: نفس شكل الفاتورة والكميات يعطي
  // نفس الاسترداد ونفس استعادة المخزون حرفيًا
  asUser(owner);
  const bigSale2 = await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }]
  });
  check('second big cash sale seeded for owner parity',
    Number.isInteger(bigSale2.saleId), JSON.stringify(bigSale2));
  const qtyBeforeOwnerReturn = stockQty();
  const ownerReturn = await call('sales:return', {
    saleId: bigSale2.saleId,
    items: [{ saleItemId: saleItemIdOf(bigSale2.saleId), quantity: 6 }],
    reason: 'عميل رجع في كلامه'
  });
  check('owner return of the same shape completes',
    Number.isInteger(ownerReturn.returnId), JSON.stringify(ownerReturn));
  eq('owner return refund equals the shift return refund',
    ownerReturn.totalRefund, bigReturn.totalRefund);
  eq('owner return restores stock identically',
    stockQty(), qtyBeforeOwnerReturn + 6);

  // س-ب6: فاتورة واحدة بمصدر واحد
  const byId = await call('sales:getById', bigSale.saleId);
  check('getSaleById returns the sale with its items',
    byId && byId.id === bigSale.saleId &&
    Array.isArray(byId.items) && byId.items.length === 1,
    JSON.stringify(byId).slice(0, 200));

  // ===== ع-1: تقفيل الوردية بالمبلغ المعدود =====
  asUser(shift);
  const closing = await call('reports:closeShift', { counted: 0 });
  check('closeShift records a closing', closing && Number.isInteger(closing.id),
    JSON.stringify(closing));
  // المتوقع تكاملي (2.14.4): الدرج واحد بكل المنفذين منذ
  // بداية اليوم (لا سابق): مبيعات الوردية 150 + فاتورة
  // المالك الكبيرة 1000 + فاتورته الموازية 1000 − مرتجعات
  // الوردية 800 − مرتجع المالك 600 + حركات سابقة بالبطارية
  // 50 = 800.
  eq('expected drawer recomputed server-side', closing.expected, 815);
  eq('variance = counted - expected', closing.variance, -815);

  const closingRow = db.prepare(
    'SELECT * FROM shift_closings WHERE id = ?'
  ).get(closing.id);
  check('closing row persisted with cents',
    closingRow && closingRow.expected_cents === 81500 &&
    closingRow.counted_cents === 0 &&
    closingRow.variance_cents === -81500 &&
    closingRow.username === 'shift1',
    JSON.stringify(closingRow));

  const ownClosings = await call('reports:getShiftClosings', { limit: 10 });
  check('shift user sees only his own closings',
    Array.isArray(ownClosings) &&
    ownClosings.every(c => c.user_id === shift.id),
    JSON.stringify(ownClosings).slice(0, 200));

  asUser(owner);
  const allClosings = await call('reports:getShiftClosings', { limit: 10 });
  check('owner sees all closings',
    Array.isArray(allClosings) && allClosings.length >= 1);

  const closeAudit = db.prepare(
    "SELECT * FROM audit_log WHERE action = 'shift_close'"
  ).get();
  check('shift closing is audited', Boolean(closeAudit));

  // ===== ع-2: تدقيق تغيير سعر البيع عند الاستلام =====
  asUser(owner);
  const supplier = db.prepare(
    "INSERT INTO suppliers (name) VALUES ('مورد الاختبار')"
  ).run();
  const supplierId = Number(supplier.lastInsertRowid);

  const purchase1 = await call('purchases:complete', {
    supplierId,
    items: [{
      medicineId: med.id, batchNumber: 'B2', quantity: 5,
      purchasePrice: 80, sellingPrice: 100, expiryDate: '2030-06-01'
    }]
  });
  check('purchase at the same price succeeds',
    purchase1 && Number.isInteger(purchase1.purchaseId),
    JSON.stringify(purchase1));
  const noChangeAudits = db.prepare(
    "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'medicine_price_change'"
  ).get().n;
  eq('no price-change audit when the price is unchanged', noChangeAudits, 0);

  await call('purchases:complete', {
    supplierId,
    items: [{
      medicineId: med.id, batchNumber: 'B3', quantity: 5,
      purchasePrice: 85, sellingPrice: 120, expiryDate: '2030-06-01'
    }]
  });
  const priceAudit = db.prepare(
    "SELECT * FROM audit_log WHERE action = 'medicine_price_change'"
  ).get();
  check('price change at receiving is audited with old and new',
    Boolean(priceAudit) &&
    priceAudit.details.includes('100') &&
    priceAudit.details.includes('120'),
    JSON.stringify(priceAudit));

  // ===== و-م4: تجاوزات الصلاحيات الفردية =====
  asUser(owner);
  const setResult = await call('users:setPermissions', {
    id: shift2.id,
    add: ['audit:view', 'backup:manage'],
    remove: ['sales:return']
  });
  check('setPermissions succeeds for a shift user',
    setResult && setResult.success === true, JSON.stringify(setResult));

  const shift2Row = db.prepare('SELECT * FROM users WHERE id = ?').get(shift2.id);
  const effective = __exports.permissionsForUser(shift2Row);
  check('added permission becomes effective',
    effective.includes('audit:view'));
  // دفعة النسخ 2057: backup:manage للمالك فقط غير قابلة
  // للمنح، فمحاولة منحها لا تصبح فعالة ولا تُحفظ.
  check('backup:manage never effective for shift',
    !effective.includes('backup:manage'));
  check('removed permission stops being effective',
    !effective.includes('sales:return'));
  check('untouched permissions stay effective',
    effective.includes('sales:create'));

  const ownerTarget = await call('users:setPermissions', {
    id: owner.id, add: [], remove: ['sales:create']
  });
  expectError('permissions of the owner account cannot be edited',
    ownerTarget, 'المالك');

  const permAudit = db.prepare(
    "SELECT * FROM audit_log WHERE action = 'user_permissions_update'"
  ).get();
  check('permission changes are audited', Boolean(permAudit));

  // ===== و-م7: تصفية سجل العمليات =====
  asUser(owner);
  const salesOnly = await call('audit:getLog', { action: 'sale_create', limit: 50 });
  check('audit log filters by action',
    Array.isArray(salesOnly) &&
    salesOnly.every(e => e.action === 'sale_create') &&
    salesOnly.length >= 3);
  const shiftOnly = await call('audit:getLog', { userId: shift.id, limit: 50 });
  check('audit log filters by user',
    Array.isArray(shiftOnly) &&
    shiftOnly.every(e => e.user_id === shift.id) &&
    shiftOnly.length >= 1);

  // ===== و-م1: ملخص الرئيسية =====
  const home = await call('reports:getHomeSummary');
  check('home summary returns the four figures',
    home && Number(home.today_sales) > 0 &&
    Number.isFinite(Number(home.drawer_balance)) &&
    Number.isFinite(Number(home.total_receivables)) &&
    Number(home.today_purchases) > 0,
    JSON.stringify(home));

  // ===== و-م8: خسائر الصلاحية — أُزيلت اللوحة في 2.8.0 =====
  // v2.8.0 owner decision: the expiry stock-value panel and its
  // handler are gone; expired stock still cannot be sold and
  // near-expiry alerts remain (checked in phase31).
  check('expiry losses handler removed (v2.8.0)',
    !handlers['reports:getExpiryLosses']);

  // ===== س-م8: دخول التدريب للمالك فقط =====
  asUser(shift);
  const trainingDenied = await call('training:enter');
  expectError('training entry is owner-only', trainingDenied, 'المالك');

  // ===== و-ب3: بصمة الجهاز =====
  const codes = __exports.getMachineCodes();
  check('machine codes list has a primary code',
    Array.isArray(codes) && codes.length >= 1 && codes[0].length >= 20,
    JSON.stringify(codes));

  // ===== و-م12: استعادة كلمة مرور المالك =====
  asUser(null);
  const machineRaw = codes[0].replace(/-/g, '').toUpperCase();
  const resetPayload = {
    v: 1,
    machine: machineRaw,
    name: 'استعادة',
    kind: 'owner-reset',
    expiresAt: new Date(Date.now() + 2 * 86400000).toISOString()
  };
  const resetCode = signPayload(resetPayload);

  const recovered = await call('auth:recoverOwnerPassword', {
    code: resetCode, newPassword: 'newownerpass1'
  });
  check('recovery code resets the owner password',
    recovered && recovered.success === true, JSON.stringify(recovered));

  const ownerRow = db.prepare('SELECT * FROM users WHERE id = ?').get(owner.id);
  check('owner password actually changed',
    __exports.verifyPassword('newownerpass1', ownerRow.password_hash));

  const replay = await call('auth:recoverOwnerPassword', {
    code: resetCode, newPassword: 'anotherpass1'
  });
  expectError('the same recovery code cannot be replayed',
    replay, 'استُخدم');

  const expiredCode = signPayload({
    ...resetPayload,
    expiresAt: new Date(Date.now() - 86400000).toISOString()
  });
  const expiredAttempt = await call('auth:recoverOwnerPassword', {
    code: expiredCode, newPassword: 'anotherpass1'
  });
  expectError('an expired recovery code is refused', expiredAttempt, 'انتهت');

  const activateReset = await call('license:activate', { key: resetCode });
  expectError('a recovery code cannot be used as a license',
    activateReset, 'استعادة');

  const recoveryAudit = db.prepare(
    "SELECT * FROM audit_log WHERE action = 'owner_password_recovery'"
  ).get();
  check('owner recovery is audited', Boolean(recoveryAudit));

  // ===== و-م11: وضع القراءة عند انتهاء الترخيص =====
  const expiredLicense = signPayload({
    v: 1,
    machine: machineRaw,
    name: 'صيدلية الاختبار',
    issuedAt: new Date(Date.now() - 40 * 86400000).toISOString(),
    expiresAt: new Date(Date.now() - 10 * 86400000).toISOString()
  });
  // الترخيص يُحفظ في جدول الإعدادات بمفتاح license_key
  const statusBefore = __exports.computeLicenseStatus();
  check('no license before seeding one', statusBefore.licensed === false);

  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('license_key', ?) " +
    "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(expiredLicense);
  const expiredStatus = __exports.computeLicenseStatus();
  check('expired authentic license reports reason expired',
    expiredStatus.reason === 'expired' && expiredStatus.expired === true,
    JSON.stringify(expiredStatus));

  const login = await call('auth:login', {
    username: 'owner', password: 'newownerpass1'
  });
  check('login is allowed in read-only mode after expiry',
    login && login.username === 'owner',
    JSON.stringify(login).slice(0, 200));
  check('session is flagged read-only',
    __exports.getReadOnly() === true);
  check('public user exposes the read-only flag',
    login.license_read_only === true);

  const blockedWrite = await call('expenses:add', {
    title: 'مصروف اختبار', amount: 5, category: 'كهرباء', notes: ''
  });
  // نص الرسالة الحالي يسمي انتهاء الترخيص وما يبقى
  // متاحًا (مشاهدة/طباعة/تصدير) بدل كلمة «القراءة».
  expectError('writes are blocked in read-only mode',
    blockedWrite, 'انتهت مدة الترخيص');

  await call('auth:logout');
  check('logout clears the read-only flag',
    __exports.getReadOnly() === false);

  db.prepare("DELETE FROM settings WHERE key = 'license_key'").run();

  console.log('RESULT checks=' + checks + ' failures=' + failures);
  process.exit(failures ? 1 : 0);
}

function saleItemIdOf(saleId) {
  return db.prepare(
    'SELECT id FROM sale_items WHERE sale_id = ? ORDER BY id LIMIT 1'
  ).get(saleId).id;
}

main().catch(error => {
  console.log('DRIVER ERROR: ' + (error && error.stack || error));
  console.log('RESULT checks=' + checks + ' failures=' + (failures + 1));
  process.exit(1);
});
