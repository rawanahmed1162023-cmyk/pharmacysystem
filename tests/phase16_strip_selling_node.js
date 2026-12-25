'use strict';

// =============================================================
// المرحلة 16 (الإصدار 2.0.0، وسعر الشريط المشتق في 2.0.1):
// البيع بالشريط — بطارية Node بالـ Handlers الحقيقية من
// index.js وقاعدة database.js الحقيقية: تعريف الشرائط (عدد
// الشرائط وحده منذ 2.0.1) والتحقق منه، سعر الشريط المشتق من
// سعر العلبة مقرّبًا لأعلى لأقرب نصف جنيه وعزل لقطته عن تغيّر
// سعر العلبة لاحقًا، البيع بالشريط مع الفتح التلقائي الخفي
// من تشغيلة FEFO، التحليل (4 شرائط عند 3/علبة = علبة + شريط)،
// رفض نقص المخزون، المرتجعات إلى نفس دفعة الرصيد المفتوح حتى
// بعد استنفادها، سلة مختلطة بخصم مبلغ ونسبة ودفع مقسّم يغلق
// بالقرش، جرد الشرائط، والتقارير (أرباح/أكثر مبيعًا/بطاقة
// حركة) بتكاليف الشرائط الدقيقة بالقروش.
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
    Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual
  );
}

function expectError(name, result, needle) {
  check(
    name,
    result && result.success === false &&
      String(result.message || '').includes(needle),
    JSON.stringify(result).slice(0, 220)
  );
}

// --- Electron stub + handler capture --------------------------
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase16-'));
const dbPath = path.join(tempDir, 'pharmacy.db');
const exportPath = path.join(tempDir, 'export.xlsx');

const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.0.1-test' },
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

const Database = require('better-sqlite3');
// database.js يفتح القاعدة عند التحميل من مسار userData الذي
// يعيده الـ stub أعلاه (نفس نمط بطارية المرحلة 11).
const db = require(path.join(REPO, 'database.js'));
const { buildXlsx, parseXlsx, writeXlsxStreaming } = require(path.join(REPO, 'xlsx.js'));

const ownerUser = { id: 1, username: 'owner', display_name: 'المالك', role: 'owner' };
let currentUser = ownerUser;
const mainWindow = null;
const app = electronStub.app;
const dialog = electronStub.dialog;
const ipcMain = electronStub.ipcMain;

function requireAnyPermission() {}
function hasPermission() { return true; }
function requireSameActorPermission() { return ownerUser; }
function requirePermission() {
  return ownerUser;
}
// v2.6.0: handlers now call assertWritable() (read-only license
// mode) and userFacingError(); these harness sessions are
// writable, so both are environment stubs here — the real
// read-only gate is covered by the phase25 battery.
function assertWritable() {}
function userFacingError(error) { return error; }


// الـ Handlers ترمي أخطاء التحقق (تلتقطها الواجهة من رفض
// الـ invoke) — هذه الدالة توحّد الشكلين لفحوص البطارية.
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
  sliceBetween('function effectiveNowMs',
    'function loginLockKey') +
  sliceBetween('function validateStripDefinition', 'function importMedicineRows') +
  sliceBetween('function periodFilter', 'function isValidFutureExpiryDate') +
  sliceBetween('function parseStrictExpiryDate', "ipcMain.handle('purchases:complete'") +
  sliceBetween('// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
    '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====') +
  sliceBetween('function backupsDir()', "ipcMain.handle('data:exportAll'") +
  sliceBetween("ipcMain.handle('medicines:getAll'", "ipcMain.handle('medicines:import'") +
  sliceBetween("ipcMain.handle('sales:complete'", "ipcMain.handle('sales:return'") +
  sliceBetween('function handleSaleReturn', "ipcMain.handle('sales:getAll'") +
  sliceBetween("ipcMain.handle('sales:getReturnDetails'", "ipcMain.handle('expenses:add'") +
  sliceBetween("ipcMain.handle('reports:getProfit'", "ipcMain.handle('reports:shiftSummary'") +
  sliceBetween('function zeroValueQuantity', "ipcMain.handle('batches:update'") +
  sliceBetween('function undisposedInventoryLoss', "ipcMain.handle('batches:find'") +
  sliceBetween("ipcMain.handle('data:exportAll'", "ipcMain.handle('backup:createManual'") +
  sliceBetween('function customerRequestQueue',
    "ipcMain.handle('purchases:complete'") +
  sliceBetween("ipcMain.handle('requests:list'", "ipcMain.handle('requests:add'");

const TRAINING_MODE = false;
// v2.19.6: export freezes writes; declaration outside slices.
let writesFrozenReason = null;
const exported = {};
const __exports = exported;
eval(
  combined +
  '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n__exports.BACKUP_CORE_TABLES = BACKUP_CORE_TABLES;' +
  '\n__exports.EXPORT_TABLES = EXPORT_TABLES;'
);

// دالة تحويل خصم النسبة الحقيقية من الواجهة (لبناء خصم نسبة
// كما يبنيه الكاشير تمامًا).
const pctMatch = HTML.match(/function percentDiscountCents[\s\S]*?\n\}/);
check('renderer percentDiscountCents extracted', !!pctMatch);
const percentDiscountCents = eval('(' + pctMatch[0] + ')');

// --- Seed ------------------------------------------------------
db.prepare(
  'INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)'
).run('owner', 'المالك', 'scrypt:aa:bb', 'owner');

function addBatch(medicineId, number, quantity, purchasePrice, expiry) {
  return Number(db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, ?, ?, ?, ?)'
  ).run(medicineId, number, quantity, purchasePrice, 0, expiry).lastInsertRowid);
}

function lot(lotId) {
  return db.prepare('SELECT * FROM opened_stock WHERE id = ?').get(lotId);
}

function lotsOf(medicineId) {
  return db.prepare(
    'SELECT * FROM opened_stock WHERE medicine_id = ? ORDER BY id'
  ).all(medicineId);
}

function batchQty(batchId) {
  return db.prepare('SELECT quantity FROM batches WHERE id = ?').get(batchId).quantity;
}

async function main() {
  // ===== A) تعريف الشرائط والتحقق منه (2.0.1: العدد وحده) =====
  const addMed = (data) => call('medicines:add', data);

  // عدد الشرائط وحده هو التعريف منذ 2.0.1؛ أي حقل سعر شريط في
  // الحمولة (بقايا واجهات 2.0.0) يُتجاهل تمامًا: لا يُتحقق
  // منه ولا يُخزَّن — حتى لو كان عبثيًا أو سالبًا.
  const legacyPayload = await addMed({
    name: 'LegacyPayloadMed', selling_price: 10, min_stock: 0,
    strips_per_box: 3, strip_price: 999
  });
  check('strips-only definition accepted; legacy strip price field ignored',
    Number.isInteger(legacyPayload.id), JSON.stringify(legacyPayload));
  const legacyRow = db.prepare('SELECT strip_price FROM medicines WHERE id = ?').get(legacyPayload.id);
  check('ignored strip price is never stored', legacyRow.strip_price === null,
    String(legacyRow.strip_price));
  const negativeIgnored = await addMed({
    name: 'NegativeIgnoredMed', selling_price: 10, min_stock: 0,
    strips_per_box: 3, strip_price: -1
  });
  check('even a negative legacy strip price is ignored, not validated',
    Number.isInteger(negativeIgnored.id), JSON.stringify(negativeIgnored));

  expectError(
    'definition: strips_per_box of 1 refused',
    await addMed({ name: 'BadC', selling_price: 10, min_stock: 0, strips_per_box: 1 }),
    'علبة الشريط الواحد'
  );
  expectError(
    'definition: fractional strips_per_box refused',
    await addMed({ name: 'BadD', selling_price: 10, min_stock: 0, strips_per_box: 2.5 }),
    'بين 1 و 10000'
  );

  const plain = await addMed({ name: 'PlainMed', selling_price: 50, min_stock: 5 });
  check('plain medicine created without definition', Number.isInteger(plain.id), JSON.stringify(plain));
  const plainId = plain.id;
  const plainBatch = addBatch(plainId, 'PB1', 10, 30, '2028-01-01');

  // حمولة StripMed تحمل سعر شريط قديمًا عبثيًا (999) عمدًا:
  // كل أسعار شرائطه في هذه البطارية يجب أن تخرج مشتقة من سعر
  // العلبة (33 ÷ 3 = 11.00) لا من الحقل المتجاهَل.
  const strip = await addMed({
    name: 'StripMed', selling_price: 33, min_stock: 1,
    strips_per_box: 3, strip_price: 999
  });
  check('strip medicine created with definition', Number.isInteger(strip.id), JSON.stringify(strip));
  const stripId = strip.id;
  const nearBatch = addBatch(stripId, 'NEAR', 2, 30, '2027-03-01');
  const farBatch = addBatch(stripId, 'FAR', 5, 24, '2028-01-01');

  const allMeds = await call('medicines:getAll', null);
  const stripRow = allMeds.find((m) => m.id === stripId);
  eq('definition persisted: strips_per_box', stripRow.strips_per_box, 3);
  check('getAll no longer exposes a stored strip price',
    stripRow.strip_price === undefined);
  eq('getAll: sealed quantity', stripRow.quantity, 7);
  eq('getAll: opened quantity starts at zero', stripRow.opened_quantity, 0);
  const plainRow = allMeds.find((m) => m.id === plainId);
  check('plain medicine has no definition', plainRow.strips_per_box === null);

  // ===== B) بيع شريط: فتح تلقائي من تشغيلة FEFO =====
  const sell = (data) => call('sales:complete', data);

  const sale1 = await sell({
    items: [{ id: stripId, quantity: 2, unit: 'strip' }],
    discount: 0
  });
  check('strip sale 1 succeeds', Number.isInteger(sale1.saleId), JSON.stringify(sale1));
  eq('auto-open drew from the FEFO (nearest expiry) batch', batchQty(nearBatch), 1);
  eq('far batch untouched by auto-open', batchQty(farBatch), 5);
  let stripLots = lotsOf(stripId);
  eq('one opened lot created', stripLots.length, 1);
  const lot1 = stripLots[0];
  eq('lot source is the FEFO batch', lot1.source_batch_id, nearBatch);
  check('lot expiry snapshot matches its batch', lot1.expiry_date === '2027-03-01', lot1.expiry_date);
  eq('lot strips_total = strips_per_box', lot1.strips_total, 3);
  eq('lot remaining after selling 2 of 3', lot1.strips_remaining, 1);
  eq('lot box cost in cents', lot1.box_cost_cents, 3000);
  eq('lot cost out after 2 strips (cumulative exact)', lot1.cost_out_cents, 2000);

  const sale1Items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(sale1.saleId);
  eq('strip sale has one line', sale1Items.length, 1);
  eq('line unit recorded as strip (1)', sale1Items[0].unit, 1);
  eq('line unit price is the derived strip price snapshot (33/3 = 11.00, not the ignored 999)', sale1Items[0].unit_price, 11);
  const sale1Opened = db.prepare('SELECT * FROM sale_item_opened WHERE sale_item_id = ?').all(sale1Items[0].id);
  eq('one opened allocation for the strip line', sale1Opened.length, 1);
  eq('allocation strips', sale1Opened[0].quantity, 2);
  eq('allocation cost exact (2/3 of 30.00)', sale1Opened[0].total_cost, 20);

  // بيع شريط ثانٍ يستنفد الدفعة المفتوحة دون فتح جديد
  const sale2 = await sell({
    items: [{ id: stripId, quantity: 1, unit: 'strip' }],
    discount: 0
  });
  check('strip sale 2 succeeds', Number.isInteger(sale2.saleId), JSON.stringify(sale2));
  eq('no new box opened while opened strips remain', batchQty(nearBatch), 1);
  eq('still one lot', lotsOf(stripId).length, 1);
  eq('lot fully consumed', lot(lot1.id).strips_remaining, 0);
  eq('lot cost closes exactly at box cost', lot(lot1.id).cost_out_cents, 3000);

  // ===== C) التحليل: 4 شرائط عند 3/علبة = علبة + شريط =====
  const sale3 = await sell({
    items: [{ id: stripId, quantity: 4, unit: 'strip' }],
    discount: 0
  });
  check('decomposed sale succeeds', Number.isInteger(sale3.saleId), JSON.stringify(sale3));
  const sale3Items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY unit').all(sale3.saleId);
  eq('decomposition produced two lines', sale3Items.length, 2);
  eq('box line: unit box', sale3Items[0].unit, 0);
  eq('box line: quantity 1', sale3Items[0].quantity, 1);
  eq('box line: box price', sale3Items[0].unit_price, 33);
  eq('strip line: unit strip', sale3Items[1].unit, 1);
  eq('strip line: quantity 1 (remainder below a box)', sale3Items[1].quantity, 1);
  eq('strip line: derived strip price', sale3Items[1].unit_price, 11);
  eq('decomposed sale total', sale3.total, 44);
  eq('whole box drew the last NEAR box (FEFO before remainder)', batchQty(nearBatch), 0);
  eq('strip remainder auto-opened FAR', batchQty(farBatch), 4);
  stripLots = lotsOf(stripId);
  eq('second lot created by the remainder strip', stripLots.length, 2);
  const lot2 = stripLots[1];
  eq('lot2 remaining', lot2.strips_remaining, 2);
  eq('lot2 cost out (1 of 3 at 24.00)', lot2.cost_out_cents, 800);
  const sale3BatchAllocs = db.prepare('SELECT * FROM sale_item_batches WHERE sale_item_id = ?').all(sale3Items[0].id);
  eq('box line batch allocation from NEAR', sale3BatchAllocs.length === 1 && sale3BatchAllocs[0].batch_id, nearBatch);
  eq('box line batch cost', sale3BatchAllocs[0].unit_cost, 30);

  // ===== D) سلة مختلطة: خصم مبلغ + دفع مقسّم =====
  const sale4 = await sell({
    items: [
      { id: stripId, quantity: 1, unit: 'box' },
      { id: stripId, quantity: 1, unit: 'strip' },
      { id: plainId, quantity: 2, unit: 'box' }
    ],
    discount: 5, paidCash: 30, paidCard: 109
  });
  check('mixed cart sale succeeds', Number.isInteger(sale4.saleId), JSON.stringify(sale4));
  eq('mixed cart subtotal', sale4.subtotal, 144);
  eq('mixed cart net after amount discount', sale4.total, 139);
  const sale4Row = db.prepare('SELECT * FROM sales WHERE id = ?').get(sale4.saleId);
  eq('split cash stored', sale4Row.paid_cash, 30);
  eq('split card stored', sale4Row.paid_card, 109);
  eq('mixed sale: FAR box drawn', batchQty(farBatch), 3);
  eq('mixed sale: strip from opened lot2', lot(lot2.id).strips_remaining, 1);
  eq('mixed sale: plain batch drawn', batchQty(plainBatch), 8);
  const sale4Cash = db.prepare(
    "SELECT COALESCE(SUM(amount), 0) AS s FROM cashbox_transactions WHERE source = 'sale' AND reference_id = ?"
  ).get(sale4.saleId);
  eq('drawer received the cash part only', sale4Cash.s, 30);

  // ===== E) خصم نسبة (تحويل الواجهة الحقيقي) + دفع مقسّم =====
  const pctSubtotalCents = 2 * 1100 + 1 * 5000; // شريطان + علبة عادية
  const pctDiscount = percentDiscountCents(pctSubtotalCents, 3000) / 100;
  eq('renderer converts 30% of 72.00 to 22.00 (round up)', pctDiscount, 22);
  // خصم 25٪ يهبط بصافي الشريطين (16.50) تحت تكلفتهما (18.00):
  // بقرار المالك 2026-12-20 البيع تحت التكلفة للمالك فقط وبعد
  // تأكيد صريح منه؛ البائع هنا المالك، فيُرفض أولًا بطلب التأكيد
  // ثم يتم بنفس الأرقام بعد التأكيد.
  const sale5Unconfirmed = await sell({
    items: [
      { id: stripId, quantity: 2, unit: 'strip' },
      { id: plainId, quantity: 1, unit: 'box' }
    ],
    discount: pctDiscount, paidCash: 20, paidCard: 30
  });
  expectError('percent sale below cost needs owner confirmation first',
    sale5Unconfirmed, 'BELOW_COST_CONFIRM');
  const sale5 = await sell({
    items: [
      { id: stripId, quantity: 2, unit: 'strip' },
      { id: plainId, quantity: 1, unit: 'box' }
    ],
    discount: pctDiscount, paidCash: 20, paidCard: 30,
    confirmBelowCost: true
  });
  check('percent-discount sale succeeds', Number.isInteger(sale5.saleId), JSON.stringify(sale5));
  eq('percent sale net closes to the cent', sale5.total, 50);
  eq('percent sale: lot2 exhausted first', lot(lot2.id).strips_remaining, 0);
  eq('percent sale: lot2 cost closed exactly', lot(lot2.id).cost_out_cents, 2400);
  stripLots = lotsOf(stripId);
  eq('percent sale: third lot auto-opened from FAR', stripLots.length, 3);
  const lot3 = stripLots[2];
  eq('lot3 source is FAR', lot3.source_batch_id, farBatch);
  eq('lot3 remaining', lot3.strips_remaining, 2);
  eq('lot3 cost out (1 of 3 at 24.00)', lot3.cost_out_cents, 800);
  eq('percent sale: FAR drawn for the opening', batchQty(farBatch), 2);
  const sale5Items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? AND unit = 1').all(sale5.saleId);
  eq('percent sale strip line exists', sale5Items.length, 1);
  const sale5Opened = db.prepare('SELECT * FROM sale_item_opened WHERE sale_item_id = ? ORDER BY opened_id').all(sale5Items[0].id);
  eq('strip line spans two lots (opened FEFO order)', sale5Opened.length, 2);
  eq('first allocation closes lot2 at exact cost', sale5Opened[0].total_cost, 8);
  eq('second allocation from lot3', sale5Opened[1].total_cost, 8);

  // ===== F) نقص المخزون يُرفض نظيفًا =====
  const expiredMed = await addMed({
    name: 'ExpiredMed', selling_price: 10, min_stock: 0,
    strips_per_box: 2
  });
  addBatch(expiredMed.id, 'OLD', 3, 6, '2020-01-01');
  const salesBefore = db.prepare('SELECT COUNT(*) AS c FROM sales').get().c;
  const lotsBefore = db.prepare('SELECT COUNT(*) AS c FROM opened_stock').get().c;
  // v2.7.0: shortage message is name + available only.
  expectError(
    'strip sale with only expired stock refused',
    await sell({ items: [{ id: expiredMed.id, quantity: 1, unit: 'strip' }], discount: 0 }),
    'المتاح من «ExpiredMed»: 0 شريط.'
  );
  const emptyMed = await addMed({
    name: 'EmptyMed', selling_price: 10, min_stock: 0,
    strips_per_box: 2
  });
  expectError(
    'strip sale with no stock at all refused',
    await sell({ items: [{ id: emptyMed.id, quantity: 1, unit: 'strip' }], discount: 0 }),
    'المتاح من «EmptyMed»: 0 شريط.'
  );
  expectError(
    'strip line for an undefined medicine refused',
    await sell({ items: [{ id: plainId, quantity: 1, unit: 'strip' }], discount: 0 }),
    'غير معرّف له البيع بالشريط'
  );
  // 'tablet' كانت الوحدة غير الصالحة في عصر ما قبل 2.4.0؛
  // منذ 2.4.0 صارت وحدة مشروعة محكومة بالتعريف — فالفحص
  // يستخدم وحدة غير موجودة أصلًا.
  expectError(
    'invalid unit refused',
    await sell({ items: [{ id: plainId, quantity: 1, unit: 'piece' }], discount: 0 }),
    'وحدة بيع الصنف'
  );
  expectError(
    'tablet unit on an undefined medicine refused (2.4.0)',
    await sell({ items: [{ id: plainId, quantity: 1, unit: 'tablet' }], discount: 0 }),
    'غير معرّف له البيع'
  );
  eq('refused sales wrote no sale rows', db.prepare('SELECT COUNT(*) AS c FROM sales').get().c, salesBefore);
  eq('refused sales opened no lots', db.prepare('SELECT COUNT(*) AS c FROM opened_stock').get().c, lotsBefore);

  // ===== G) علبة تُستوفى من الرصيد المفتوح بعد مرتجع =====
  const medG = await addMed({
    name: 'OpenBoxMed', selling_price: 12, min_stock: 0,
    strips_per_box: 2
  });
  const gBatch = addBatch(medG.id, 'G1', 1, 10, '2028-06-01');
  const saleG1 = await sell({
    items: [{ id: medG.id, quantity: 1, unit: 'strip' }],
    discount: 0
  });
  check('G: strip sale succeeds', Number.isInteger(saleG1.saleId), JSON.stringify(saleG1));
  const gLot = lotsOf(medG.id)[0];
  eq('G: box opened, one strip remains', gLot.strips_remaining, 1);
  eq('G: sealed exhausted', batchQty(gBatch), 0);

  const retG = await call('sales:return', {
    saleId: saleG1.saleId,
    items: [{ saleItemId: db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(saleG1.saleId).id, quantity: 1 }],
    reason: 'مرتجع اختبار'
  });
  check('G: strip return succeeds', retG.success === true, JSON.stringify(retG));
  eq('G: return restored the lot to a full box worth', lot(gLot.id).strips_remaining, 2);
  eq('G: lot cost fully reversed', lot(gLot.id).cost_out_cents, 0);

  const saleG2 = await sell({
    items: [{ id: medG.id, quantity: 1, unit: 'box' }],
    discount: 0
  });
  check('G: box sale covered from opened stock succeeds', Number.isInteger(saleG2.saleId), JSON.stringify(saleG2));
  eq('G: opened lot consumed by the box sale', lot(gLot.id).strips_remaining, 0);
  const g2Item = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').get(saleG2.saleId);
  const g2BatchAllocs = db.prepare('SELECT COUNT(*) AS c FROM sale_item_batches WHERE sale_item_id = ?').get(g2Item.id);
  eq('G: box line has no batch allocation', g2BatchAllocs.c, 0);
  const g2Opened = db.prepare('SELECT * FROM sale_item_opened WHERE sale_item_id = ?').all(g2Item.id);
  eq('G: box line has one opened allocation', g2Opened.length, 1);
  eq('G: opened allocation is a full box of strips', g2Opened[0].quantity, 2);
  eq('G: opened allocation cost is the box cost', g2Opened[0].total_cost, 10);

  // ===== H) المرتجعات إلى نفس الدفعات =====
  // مرتجع كامل لبيع النسبة (بنوده من دفعتين مفتوحتين)
  const sale5StripItem = sale5Items[0];
  const details5 = await call('sales:getReturnDetails', sale5.saleId);
  const detailLine = details5.items.find((i) => i.id === sale5StripItem.id);
  eq('return details expose the strip unit', detailLine.unit, 1);
  eq('return details remaining strips', detailLine.remaining_quantity, 2);

  const ret5 = await call('sales:return', {
    saleId: sale5.saleId,
    items: [{ saleItemId: sale5StripItem.id, quantity: 2 }],
    reason: 'مرتجع كامل'
  });
  check('full strip return succeeds', ret5.success === true, JSON.stringify(ret5));
  eq('refund cash follows the original split', ret5.cashRefund, 6.11);
  eq('refund card follows the original split', ret5.cardRefund, 9.17);
  eq('lot2 restored by the return', lot(lot2.id).strips_remaining, 1);
  eq('lot2 cost rolled back', lot(lot2.id).cost_out_cents, 1600);
  eq('lot3 restored to full after full consumption path', lot(lot3.id).strips_remaining, 3);
  eq('lot3 cost fully rolled back', lot(lot3.id).cost_out_cents, 0);
  const ret5Opened = db.prepare(
    'SELECT srio.* FROM sale_return_item_opened srio ' +
    'JOIN sale_return_items sri ON sri.id = srio.sale_return_item_id ' +
    'WHERE sri.sale_item_id = ? ORDER BY srio.opened_id'
  ).all(sale5StripItem.id);
  eq('return recorded per-lot restorations', ret5Opened.length, 2);
  eq('restoration cost lot2', ret5Opened[0].total_cost, 8);
  eq('restoration cost lot3', ret5Opened[1].total_cost, 8);
  const ret5Cash = db.prepare(
    "SELECT COALESCE(SUM(amount), 0) AS s FROM cashbox_transactions WHERE source = 'sale_return' AND reference_id = ?"
  ).get(ret5.returnId);
  eq('drawer paid out the cash refund only', ret5Cash.s, 6.11);

  // مرتجع جزئي من دفعة مستنفدة (بيع 1) يعيد إحياءها جزئيًا
  const sale1Item = sale1Items[0];
  const ret1 = await call('sales:return', {
    saleId: sale1.saleId,
    items: [{ saleItemId: sale1Item.id, quantity: 1 }],
    reason: 'مرتجع جزئي'
  });
  check('partial strip return succeeds', ret1.success === true, JSON.stringify(ret1));
  eq('exhausted lot revived with the returned strip', lot(lot1.id).strips_remaining, 1);
  eq('lot cost after partial return (cumulative exact)', lot(lot1.id).cost_out_cents, 2000);

  expectError(
    'returning more strips than remain refused',
    await call('sales:return', {
      saleId: sale1.saleId,
      items: [{ saleItemId: sale1Item.id, quantity: 2 }],
      reason: 'زائد'
    }),
    'أكبر من الكمية المتبقية'
  );

  // مرتجع علبة عادية لم يتغير
  const sale4PlainItem = db.prepare(
    'SELECT * FROM sale_items WHERE sale_id = ? AND medicine_id = ?'
  ).get(sale4.saleId, plainId);
  const plainQtyBefore = batchQty(plainBatch);
  const ret4 = await call('sales:return', {
    saleId: sale4.saleId,
    items: [{ saleItemId: sale4PlainItem.id, quantity: 1 }],
    reason: 'مرتجع علبة'
  });
  check('plain box return still works', ret4.success === true, JSON.stringify(ret4));
  eq('plain batch restored by box return', batchQty(plainBatch), plainQtyBefore + 1);

  // ===== I) حماية التعريف أثناء وجود رصيد مفتوح =====
  expectError(
    'changing strips_per_box with opened stock refused',
    await call('medicines:update', {
      id: stripId, name: 'StripMed', barcode: '', selling_price: 33,
      min_stock: 1, strips_per_box: 4
    }),
    'رصيد مفتوح'
  );
  expectError(
    'clearing the definition with opened stock refused',
    await call('medicines:update', {
      id: stripId, name: 'StripMed', barcode: '', selling_price: 33,
      min_stock: 1, strips_per_box: null
    }),
    'رصيد مفتوح'
  );
  // تغيير سعر العلبة وحده (وعدد الشرائط ثابت) لا يمسّه الحارس:
  // منذ 2.0.1 السعر ليس جزءًا من التعريف أصلًا — سعر الشريط
  // يتبع سعر العلبة اشتقاقًا.
  const priceOnly = await call('medicines:update', {
    id: stripId, name: 'StripMed', barcode: '', selling_price: 36,
    min_stock: 1, strips_per_box: 3
  });
  check('box price change alone allowed (derived strip price follows it)', priceOnly.success === true, JSON.stringify(priceOnly));
  await call('medicines:update', {
    id: stripId, name: 'StripMed', barcode: '', selling_price: 33,
    min_stock: 1, strips_per_box: 3
  });

  // إلغاء التعريف (قاعدة 2.4.0 الممتدة): بيع فرط غير مُرجَع
  // يمنع الإلغاء ولو فرغت الدفعة — مرتجع متأخر قد يحييها
  // بتعريفها الأصلي وسط تعريف جديد فيختلط العصران. الإلغاء
  // يُسمح فقط حين لا رصيد مفتوحًا ولا بيع فرط قابلًا للإحياء.
  const medTmp = await addMed({
    name: 'TmpMed', selling_price: 10, min_stock: 0,
    strips_per_box: 2
  });
  addBatch(medTmp.id, 'T1', 1, 8, '2028-01-01');
  const tmpSale1 = await sell({ items: [{ id: medTmp.id, quantity: 1, unit: 'strip' }], discount: 0 });
  const tmpSale2 = await sell({ items: [{ id: medTmp.id, quantity: 1, unit: 'strip' }], discount: 0 });
  eq('tmp lot exhausted', lotsOf(medTmp.id)[0].strips_remaining, 0);
  expectError(
    'clearing refused while strip sales are still unreturned (2.4.0 extended guard)',
    await call('medicines:update', {
      id: medTmp.id, name: 'TmpMed', barcode: '', selling_price: 10,
      min_stock: 0, strips_per_box: null
    }),
    'لم تُرجَع بعد'
  );
  for (const tmpSale of [tmpSale1, tmpSale2]) {
    const tmpItem = db.prepare('SELECT id FROM sale_items WHERE sale_id = ?').get(tmpSale.saleId);
    const tmpRet = await call('sales:return', {
      saleId: tmpSale.saleId,
      items: [{ saleItemId: tmpItem.id, quantity: 1 }],
      reason: 'إرجاع كامل قبل إلغاء التعريف'
    });
    check('tmp full return succeeds', tmpRet.success === true, JSON.stringify(tmpRet));
  }
  eq('tmp lot revived in full by the returns', lotsOf(medTmp.id)[0].strips_remaining, 2);
  const tmpCount = await call('inventory:adjust', {
    openedId: lotsOf(medTmp.id)[0].id, countedQuantity: 0,
    expectedSystemQuantity: 2, reason: 'تصفية'
  });
  check('tmp count to zero succeeds', tmpCount.success === true, JSON.stringify(tmpCount));
  const cleared = await call('medicines:update', {
    id: medTmp.id, name: 'TmpMed', barcode: '', selling_price: 10,
    min_stock: 0, strips_per_box: null
  });
  check('clearing allowed once nothing can revive the old definition', cleared.success === true, JSON.stringify(cleared));

  // ===== J) جرد الرصيد المفتوح =====
  const adjust = (data) => call('inventory:adjust', data);
  expectError(
    'opened count above the box content refused',
    await adjust({ openedId: lot3.id, countedQuantity: 4,
      expectedSystemQuantity: 3, reason: 'جرد' }),
    'أكبر مما يمكن أن يكون في دفعة الفرط'
  );
  expectError(
    'opened count difference without reason refused',
    await adjust({ openedId: lot3.id, countedQuantity: 1,
      expectedSystemQuantity: 3, reason: '' }),
    'سبب التسوية'
  );
  const countResult = await adjust({ openedId: lot3.id, countedQuantity: 1,
    expectedSystemQuantity: 3, reason: 'جرد دوري' });
  check('opened count succeeds', countResult.success === true, JSON.stringify(countResult));
  eq('count difference in strips', countResult.difference, -2);
  eq('lot remaining set to the counted quantity', lot(lot3.id).strips_remaining, 1);
  eq('lot cost resynced after count (F of remaining)', lot(lot3.id).cost_out_cents, 1600);
  const countRows = await call('inventory:getCounts', null);
  const stripCountRow = countRows.find((r) => r.opened_id === lot3.id);
  check('count history carries the opened row', !!stripCountRow);
  eq('count row marked as strip unit', stripCountRow.unit, 1);
  eq('count row system quantity in strips', stripCountRow.system_quantity, 3);
  eq('count row points at the source batch', stripCountRow.batch_id, farBatch);

  // جرد تشغيلة عادية لم يتغير
  const batchCount = await adjust({ batchId: plainBatch, countedQuantity: batchQty(plainBatch),
    expectedSystemQuantity: batchQty(plainBatch), reason: '' });
  check('plain batch count still works', batchCount.success === true, JSON.stringify(batchCount));

  // قناة الرصيد المفتوح
  const openedList = await call('inventory:getOpened', null);
  check('getOpened lists lots with medicine names',
    openedList.some((l) => l.id === lot3.id && l.medicine_name === 'StripMed'));
  check('getOpened exposes the source batch number',
    openedList.every((l) => typeof l.batch_number === 'string'));

  // ===== K) العرض المتقسم من getAll =====
  const medsNow = await call('medicines:getAll', null);
  const stripNow = medsNow.find((m) => m.id === stripId);
  const sealedStrips = db.prepare(
    "SELECT COALESCE(SUM(quantity), 0) AS q FROM batches WHERE medicine_id = ? AND date(expiry_date) >= date('now')"
  ).get(stripId).q;
  const openedStrips = db.prepare(
    "SELECT COALESCE(SUM(strips_remaining), 0) AS q FROM opened_stock WHERE medicine_id = ? AND date(expiry_date) >= date('now')"
  ).get(stripId).q;
  eq('getAll sealed matches batches', stripNow.quantity, sealedStrips);
  eq('getAll opened matches lots', stripNow.opened_quantity, openedStrips);
  const totalStripsNow = sealedStrips * 3 + openedStrips;
  check('decomposition invariant: remainder below a box',
    (totalStripsNow % 3) < 3 && Math.floor(totalStripsNow / 3) >= 0);

  // ===== L) التقارير =====
  const profit = await call('reports:getProfit', 'today');
  const expectedRevenue = db.prepare(
    'SELECT COALESCE(SUM(total), 0) AS s FROM sales'
  ).get().s;
  const expectedReturnValue = db.prepare(
    'SELECT COALESCE(SUM(total_refund), 0) AS s FROM sale_returns'
  ).get().s;
  const batchCost = db.prepare(
    'SELECT COALESCE(SUM(quantity * unit_cost), 0) AS s FROM sale_item_batches'
  ).get().s;
  const openedCost = db.prepare(
    'SELECT COALESCE(SUM(total_cost), 0) AS s FROM sale_item_opened'
  ).get().s;
  const returnedBatchCost = db.prepare(
    'SELECT COALESCE(SUM(quantity * unit_cost), 0) AS s FROM sale_return_item_batches'
  ).get().s;
  const returnedOpenedCost = db.prepare(
    'SELECT COALESCE(SUM(total_cost), 0) AS s FROM sale_return_item_opened'
  ).get().s;
  const expectedCost = batchCost + openedCost - returnedBatchCost - returnedOpenedCost;
  // تسويات جرد الشرائط في الفترة (تُقيَّم بتكلفة شريط دفعتها):
  // دفعة StripMed: −2 شريط × (24.00 ÷ 3 = 8.00) = −16.00
  // تصفية دفعة TmpMed (سيناريو قاعدة 2.4.0 الممتدة): −2 شريط
  // × (8.00 ÷ 2 = 4.00) = −8.00 — وجرد التشغيلة العادية فرقه صفر.
  // المجموع الصحيح: −24.00
  eq('profit revenue matches sales minus returns',
    profit.total_sales, Math.round((expectedRevenue - expectedReturnValue) * 100) / 100);
  eq('profit cost includes opened-strip costs exactly',
    profit.total_cost, Math.round(expectedCost * 100) / 100);
  eq('profit counts the strip count adjustment at strip cost',
    profit.total_inventory_adjustment, -24);
  eq('net profit closes from its parts',
    profit.net_profit,
    Math.round((profit.total_sales - profit.total_cost - profit.total_expenses + profit.total_inventory_adjustment) * 100) / 100);

  const top = await call('reports:topMedicines', { period: 'today', limit: 50 });
  const topStrip = top.find((m) => m.medicine_id === stripId);
  const expectedSoldStrips = db.prepare(
    'SELECT COALESCE(SUM(CASE WHEN si.unit = 1 THEN si.quantity ELSE si.quantity * 3 END), 0) AS q ' +
    'FROM sale_items si WHERE si.medicine_id = ?'
  ).get(stripId).q;
  const expectedReturnedStrips = db.prepare(
    'SELECT COALESCE(SUM(CASE WHEN si.unit = 1 THEN sri.quantity ELSE sri.quantity * 3 END), 0) AS q ' +
    'FROM sale_return_items sri JOIN sale_items si ON si.id = sri.sale_item_id WHERE si.medicine_id = ?'
  ).get(stripId).q;
  eq('top medicines sold quantity in strips', topStrip.sold_qty, expectedSoldStrips);
  eq('top medicines returned quantity in strips', topStrip.returned_qty, expectedReturnedStrips);
  eq('top medicines net quantity in strips', topStrip.net_qty, expectedSoldStrips - expectedReturnedStrips);
  eq('top medicines exposes strips_per_box for decomposition', topStrip.strips_per_box, 3);

  const card = await call('reports:medicineMovement', { medicineId: stripId, period: 'today' });
  eq('movement card current boxes decomposed', card.current_boxes, Math.floor(totalStripsNow / 3));
  eq('movement card current strips decomposed', card.current_strips, totalStripsNow % 3);
  eq('movement card opened stock', card.opened_stock, openedStrips);
  eq('movement card strip adjustments net', card.strip_adjustments_net, -2);
  check('movement card sold strips counted', card.sold_strips_qty > 0, String(card.sold_strips_qty));

  // ===== M) التصدير الشامل يشمل الرصيد المفتوح =====
  // v2.7.0: shift_notes joined both lists (24 / 21).
  // لاحقًا انضم completed_attempt_requests لقائمة النسخ
  // الاحتياطي وحدها، ثم purchase_return_reversal_items
  // (عكس مرتجع الشراء) للقائمتين فصار العدّ 34 / 32.
  check('backup core tables count is 35 incl. completed_attempt_requests and purchase_return_reversal_items, no duplicates',
    __exports.BACKUP_CORE_TABLES.length === 35 &&
    __exports.BACKUP_CORE_TABLES.includes('completed_attempt_requests') &&
    __exports.BACKUP_CORE_TABLES.includes('purchase_return_reversal_items') &&
    new Set(__exports.BACKUP_CORE_TABLES).size === 35,
    __exports.BACKUP_CORE_TABLES.join(','));
  check('opened_stock is a backup core table', __exports.BACKUP_CORE_TABLES.includes('opened_stock'));
  eq('export tables count is 33', __exports.EXPORT_TABLES.length, 33);
  check('opening_balances is exported', __exports.EXPORT_TABLES.includes('opening_balances'));
  check('opened_stock is exported', __exports.EXPORT_TABLES.includes('opened_stock'));
  check('purchase_return_reversal_items is exported',
    __exports.EXPORT_TABLES.includes('purchase_return_reversal_items'));

  const exportResult = await call('data:exportAll', 'xlsx');
  check('export succeeds', exportResult.success === true, JSON.stringify(exportResult));
  eq('export reports 33 tables', exportResult.tables, 33);
  const xlsxHead = fs.readFileSync(exportPath).slice(0, 2).toString('latin1');
  check('exported file is a real xlsx (zip) container', xlsxHead === 'PK', xlsxHead);

  const csvResult = await call('data:exportAll', 'csv');
  check('csv export succeeds', csvResult.success === true, JSON.stringify(csvResult));
  const csvFiles = fs.readdirSync(csvResult.directory);
  eq('csv export writes one file per table plus readme', csvFiles.length, 34);
  check('csv export includes purchase_return_reversal_items.csv',
    csvFiles.includes('purchase_return_reversal_items.csv'));
  check('csv export includes opening_balances.csv', csvFiles.includes('opening_balances.csv'));
  check('csv export includes opened_stock.csv', csvFiles.includes('opened_stock.csv'));
  const openedCsv = fs.readFileSync(path.join(csvResult.directory, 'opened_stock.csv'), 'utf8')
    .replace(/^\uFEFF/, '');
  const openedCsvLines = openedCsv.trim().split('\n');
  const lotCount = db.prepare('SELECT COUNT(*) AS c FROM opened_stock').get().c;
  eq('opened_stock.csv rows = header + lots', openedCsvLines.length, lotCount + 1);
  check('opened_stock.csv header carries the strip columns',
    openedCsvLines[0].includes('strips_remaining') && openedCsvLines[0].includes('box_cost_cents'),
    openedCsvLines[0]);

  // ===== N) سعر الشريط المشتق (2.0.1 — قاعدة المالك) =====
  // 10.00 على 3 شرائط: الحصة الدقيقة 3.33 تُقرَّب لأعلى إلى
  // أقرب نصف جنيه = 3.50، فبيع شرائط العلبة كلها فرطًا يجمع
  // 10.50 — أكثر من سعر العلبة (مكسب البائع) ولا أقل أبدًا.
  const medN = await addMed({
    name: 'DerivedMed', selling_price: 10, min_stock: 0,
    strips_per_box: 3
  });
  addBatch(medN.id, 'N1', 2, 6, '2028-01-01');

  const nSale1 = await sell({
    items: [{ id: medN.id, quantity: 1, unit: 'strip' }],
    discount: 0
  });
  check('N: first strip sale succeeds', Number.isInteger(nSale1.saleId), JSON.stringify(nSale1));
  const nItem1 = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').get(nSale1.saleId);
  eq('N: 10.00 over 3 strips derives 3.50 (rounded up to a half pound)', nItem1.unit_price, 3.5);
  eq('N: strip sale total is the derived price', nSale1.total, 3.5);

  const nSale2 = await sell({
    items: [{ id: medN.id, quantity: 1, unit: 'strip' }],
    discount: 0
  });
  const nSale3 = await sell({
    items: [{ id: medN.id, quantity: 1, unit: 'strip' }],
    discount: 0
  });
  eq('N: selling all 3 strips separately totals 10.50 (seller gain, never less)',
    Math.round((nSale1.total + nSale2.total + nSale3.total) * 100) / 100, 10.5);
  eq('N: the opened box is exhausted by the three strip sales',
    lotsOf(medN.id)[0].strips_remaining, 0);

  // قسمة واقعة على نصف جنيه تمامًا تبقى كما هي بلا تقريب.
  const medExact3 = await addMed({
    name: 'Exact3Med', selling_price: 30, min_stock: 0,
    strips_per_box: 3
  });
  addBatch(medExact3.id, 'E3', 1, 18, '2028-01-01');
  const e3Sale = await sell({
    items: [{ id: medExact3.id, quantity: 1, unit: 'strip' }],
    discount: 0
  });
  eq('N: 30.00 over 3 strips stays exactly 10.00',
    db.prepare('SELECT unit_price FROM sale_items WHERE sale_id = ?').get(e3Sale.saleId).unit_price, 10);

  const medExact2 = await addMed({
    name: 'Exact2Med', selling_price: 30, min_stock: 0,
    strips_per_box: 2
  });
  addBatch(medExact2.id, 'E2', 1, 18, '2028-01-01');
  const e2Sale = await sell({
    items: [{ id: medExact2.id, quantity: 1, unit: 'strip' }],
    discount: 0
  });
  eq('N: 30.00 over 2 strips stays exactly 15.00',
    db.prepare('SELECT unit_price FROM sale_items WHERE sale_id = ?').get(e2Sale.saleId).unit_price, 15);

  // مثال المالك الثاني: حصة محسوبة 3.10 (علبة 9.30 على 3
  // شرائط) تصعد إلى 3.50 — لا توجد فكة ربع جنيه أصلًا.
  const medShare = await addMed({
    name: 'Share310Med', selling_price: 9.3, min_stock: 0,
    strips_per_box: 3
  });
  addBatch(medShare.id, 'S310', 1, 5, '2028-01-01');
  const shareSale = await sell({
    items: [{ id: medShare.id, quantity: 1, unit: 'strip' }],
    discount: 0
  });
  eq('N: a computed 3.10 share rounds up to 3.50 (half-pound steps only)',
    db.prepare('SELECT unit_price FROM sale_items WHERE sale_id = ?').get(shareSale.saleId).unit_price, 3.5);

  // عزل اللقطة: رفع سعر العلبة بعد البيع لا يمس بنود الماضي؛
  // البيع الجديد يشتق من السعر الجديد (20.00 ÷ 3 = 6.67 ←
  // 7.00)، ومرتجع بند قديم يردّ بلقطته (3.50) لا بالسعر الجديد.
  const priceRise = await call('medicines:update', {
    id: medN.id, name: 'DerivedMed', barcode: '', selling_price: 20,
    min_stock: 0, strips_per_box: 3, attempt_key: 'phase16-price-rise', confirmPriceJump: true
  });
  check('N: price rise update succeeds',
    priceRise && priceRise.success !== false, JSON.stringify(priceRise));
  const nSale4 = await sell({
    items: [{ id: medN.id, quantity: 1, unit: 'strip' }],
    discount: 0
  });
  const nItem4 = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').get(nSale4.saleId);
  eq('N: after the box price rises to 20.00 the derived price is 7.00', nItem4.unit_price, 7);
  eq('N: the earlier line keeps its 3.50 snapshot',
    db.prepare('SELECT unit_price FROM sale_items WHERE id = ?').get(nItem1.id).unit_price, 3.5);

  const nRet = await call('sales:return', {
    saleId: nSale1.saleId,
    items: [{ saleItemId: nItem1.id, quantity: 1 }],
    reason: 'مرتجع لقطة'
  });
  check('N: return of a pre-change strip succeeds', nRet.success === true, JSON.stringify(nRet));
  eq('N: refund follows the 3.50 snapshot, not the new price', nRet.cashRefund, 3.5);

  // بلا سعر علبة موجب لا يمكن اشتقاق سعر شريط فتُرفض الشرائط.
  // سعر صفر لم يعد يُدخل من الواجهة/الخادم؛ نزرعه مباشرة
  // محاكاة لبيانات قديمة حتى يبقى رفض بيع الشرائط مختبرًا.
  const medZero = { id: Number(db.prepare(`
    INSERT INTO medicines (name, selling_price, min_stock, strips_per_box)
    VALUES ('ZeroPriceMed', 0, 0, 2)`).run().lastInsertRowid) };
  addBatch(medZero.id, 'Z1', 1, 0, '2028-01-01');
  expectError(
    'N: strip sale refused while the box price is zero',
    await sell({ items: [{ id: medZero.id, quantity: 1, unit: 'strip' }], discount: 0 }),
    'أكبر من صفر'
  );

  console.log('RESULT checks=' + checks + ' failures=' + failures);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.log('HARNESS ERROR: ' + (error && error.stack ? error.stack : error));
  console.log('RESULT checks=' + checks + ' failures=' + (failures + 1));
  process.exit(1);
});
