'use strict';

// =============================================================
// المرحلة 22 (الإصدار 2.4.0): البيع بالبرشامة (علبة / شريط /
// برشامة) — بطارية Node بالـ Handlers الحقيقية من index.js
// وقاعدة database.js الحقيقية: التعريف الاختياري (إجمالي
// برشامات العلبة يقسم شرائطها بالتساوي)، سلسلة الأسعار
// المشتقة (علبة ← شريط ← برشامة، كل مستوى مقرّب لأعلى لأقرب
// نصف جنيه)، البيع بالبرشامة من الرصيد المفتوح بالبرشامات مع
// الفتح التلقائي، التحليل بثلاثة مستويات، المرتجعات لكل
// المستويات إلى دفعاتها الأصلية، حماية التعريف، جرد
// البرشامات، والتقارير (أكثر مبيعًا وبطاقة حركة) بالبرشامات.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase22-'));
const exportPath = path.join(tempDir, 'export.xlsx');

const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.4.0-test' },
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
function hasPermission() { return true; }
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
  sliceBetween("ipcMain.handle('sales:return'", "ipcMain.handle('sales:getAll'") +
  sliceBetween("ipcMain.handle('sales:getReturnDetails'", "ipcMain.handle('expenses:add'") +
  sliceBetween("ipcMain.handle('reports:getProfit'", "ipcMain.handle('reports:shiftSummary'") +
  sliceBetween('function zeroValueQuantity', "ipcMain.handle('batches:update'") +
  sliceBetween("ipcMain.handle('data:exportAll'", "ipcMain.handle('backup:createManual'") +
  sliceBetween('function customerRequestQueue',
    "ipcMain.handle('purchases:complete'") +
  sliceBetween("ipcMain.handle('requests:list'", "ipcMain.handle('requests:add'");

const exported = {};
const __exports = exported;
eval(
  combined +
  '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n__exports.BACKUP_CORE_TABLES = BACKUP_CORE_TABLES;' +
  '\n__exports.EXPORT_TABLES = EXPORT_TABLES;'
);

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

function saleItems(saleId) {
  return db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(saleId);
}

async function main() {
  const addMed = (data) => call('medicines:add', data);
  const updMed = (data) => call('medicines:update', data);
  const sell = (data) => call('sales:complete', data);

  // ===== A) التعريف والتحقق منه =====
  expectError(
    'tablets without strips refused',
    await addMed({ name: 'TabNoStrips', selling_price: 10, min_stock: 0, tablets_per_box: 30 }),
    'يتطلب تعريف عدد الشرائط'
  );
  expectError(
    'tablets not divisible by strips refused (10 / 3)',
    await addMed({ name: 'TabBadDiv', selling_price: 10, min_stock: 0, strips_per_box: 3, tablets_per_box: 10 }),
    'لا يقسم عدد الشرائط'
  );
  expectError(
    'zero tablets refused',
    await addMed({ name: 'TabZero', selling_price: 10, min_stock: 0, strips_per_box: 3, tablets_per_box: 0 }),
    'عددًا صحيحًا'
  );

  // دواء المحور: علبة 10.00، 3 شرائط، 30 برشامة (10/شريط)
  // الشريط = 3.50، البرشامة = 0.50
  const medT = await addMed({
    name: 'TabMed', selling_price: 10, min_stock: 0,
    strips_per_box: 3, tablets_per_box: 30
  });
  check('tablet medicine accepted', Number.isInteger(medT.id), JSON.stringify(medT));
  const medTRow = db.prepare('SELECT * FROM medicines WHERE id = ?').get(medT.id);
  eq('tablets_per_box stored', medTRow.tablets_per_box, 30);
  eq('strips_per_box stored', medTRow.strips_per_box, 3);

  // مثال المالك حرفيًا: 3 شرائط و3 برشامات = برشامة واحدة/شريط
  const medOwner = await addMed({
    name: 'OwnerExampleMed', selling_price: 10, min_stock: 0,
    strips_per_box: 3, tablets_per_box: 3
  });
  check('owner example (3 strips, 3 tablets) accepted', Number.isInteger(medOwner.id), JSON.stringify(medOwner));

  const medC = await addMed({
    name: 'TabMedC', selling_price: 30, min_stock: 0,
    strips_per_box: 2, tablets_per_box: 20
  });
  check('medC accepted (strip 15.00, tablet 1.50)', Number.isInteger(medC.id), JSON.stringify(medC));

  const medStripOnly = await addMed({
    name: 'StripOnlyMed', selling_price: 33, min_stock: 0, strips_per_box: 3
  });
  const medPlain = await addMed({ name: 'PlainMed22', selling_price: 50, min_stock: 5 });

  // تحديثات التعريف المتقاطعة
  expectError(
    'update: clearing strips while tablets defined refused',
    await updMed({ id: medOwner.id, name: 'OwnerExampleMed', selling_price: 10, min_stock: 0, strips_per_box: null }),
    'ألغِ تعريف البرشامات أولًا'
  );
  expectError(
    'update: strips change breaking divisibility refused (20 % 3)',
    await updMed({ id: medC.id, name: 'TabMedC', selling_price: 30, min_stock: 0, strips_per_box: 3 }),
    'لا يقسم'
  );
  const okStripsChange = await updMed({
    id: medC.id, name: 'TabMedC', selling_price: 30, min_stock: 0, strips_per_box: 4
  });
  check('update: strips 2→4 with 20 tablets (divides evenly) accepted',
    okStripsChange.success === true, JSON.stringify(okStripsChange));
  await updMed({ id: medC.id, name: 'TabMedC', selling_price: 30, min_stock: 0, strips_per_box: 2 });
  const cleared = await updMed({
    id: medOwner.id, name: 'OwnerExampleMed', selling_price: 10, min_stock: 0,
    strips_per_box: null, tablets_per_box: null
  });
  check('update: clearing both definitions together accepted', cleared.success === true, JSON.stringify(cleared));
  // إعادة تعريف مثال المالك لبيعه لاحقًا
  await updMed({
    id: medOwner.id, name: 'OwnerExampleMed', selling_price: 10, min_stock: 0,
    strips_per_box: 3, tablets_per_box: 3
  });

  // ===== B) البيع بالبرشامة: فتح تلقائي وأسعار مشتقة =====
  const nearBatch = addBatch(medT.id, 'T-NEAR', 2, 6.00, '2027-03-01');
  const farBatch = addBatch(medT.id, 'T-FAR', 5, 6.60, '2028-01-01');

  const sale1 = await sell({ items: [{ id: medT.id, quantity: 1, unit: 'tablet' }], discount: 0 });
  check('tablet sale 1 succeeds', Number.isInteger(sale1.saleId), JSON.stringify(sale1));
  eq('sale 1 total = one tablet at 0.50', sale1.total, 0.5);
  eq('auto-open drew from FEFO batch', batchQty(nearBatch), 1);
  let tLots = lotsOf(medT.id);
  eq('one tablet lot created', tLots.length, 1);
  const lot1 = tLots[0];
  eq('lot carries tablets_per_strip snapshot', lot1.tablets_per_strip, 10);
  eq('lot total is in tablets (30)', lot1.strips_total, 30);
  eq('lot remaining 29 tablets', lot1.strips_remaining, 29);
  eq('lot box cost 600c', lot1.box_cost_cents, 600);
  eq('lot cost out for 1 tablet = 20c exactly', lot1.cost_out_cents, 20);
  const sale1Items = saleItems(sale1.saleId);
  eq('sale 1 has one line', sale1Items.length, 1);
  eq('line unit recorded as tablet (2)', sale1Items[0].unit, 2);
  eq('tablet line price snapshot 0.50', sale1Items[0].unit_price, 0.5);
  const sale1Opened = db.prepare('SELECT * FROM sale_item_opened WHERE sale_item_id = ?').all(sale1Items[0].id);
  eq('one opened allocation', sale1Opened.length, 1);
  eq('allocation quantity in tablets', sale1Opened[0].quantity, 1);
  eq('allocation carries tablets_per_strip snapshot', sale1Opened[0].tablets_per_strip, 10);
  eq('allocation cost 0.20', sale1Opened[0].total_cost, 0.2);

  // بيع شريط من نفس الدفعة: يستهلك 10 برشامات
  const sale2 = await sell({ items: [{ id: medT.id, quantity: 1, unit: 'strip' }], discount: 0 });
  check('strip sale from tablet lot succeeds', Number.isInteger(sale2.saleId), JSON.stringify(sale2));
  eq('strip line price 3.50', saleItems(sale2.saleId)[0].unit_price, 3.5);
  eq('lot remaining 19 tablets after a strip', lot(lot1.id).strips_remaining, 19);
  eq('lot cost out cumulative (11 tablets = 220c)', lot(lot1.id).cost_out_cents, 220);

  // بيع 25 برشامة: يتحلل لشريطين + 5 برشامات، ويفتح علبة ثانية
  const sale3 = await sell({ items: [{ id: medT.id, quantity: 25, unit: 'tablet' }], discount: 0 });
  check('sale of 25 tablets succeeds', Number.isInteger(sale3.saleId), JSON.stringify(sale3));
  const sale3Items = saleItems(sale3.saleId);
  eq('25 tablets decompose to 2 lines', sale3Items.length, 2);
  const stripLine3 = sale3Items.find(i => i.unit === 1);
  const tabletLine3 = sale3Items.find(i => i.unit === 2);
  eq('decomposed strip line qty 2', stripLine3.quantity, 2);
  eq('decomposed strip line total 7.00', stripLine3.line_total, 7);
  eq('decomposed tablet line qty 5', tabletLine3.quantity, 5);
  eq('decomposed tablet line total 2.50', tabletLine3.line_total, 2.5);
  eq('sale 3 total 9.50', sale3.total, 9.5);
  eq('first lot fully consumed across the sale', lot(lot1.id).strips_remaining, 0);
  eq('first lot cost closes exactly at box cost', lot(lot1.id).cost_out_cents, 600);
  tLots = lotsOf(medT.id);
  eq('second box auto-opened', tLots.length, 2);
  const lot2 = tLots[1];
  eq('second lot drawn from the same FEFO batch', lot2.source_batch_id, nearBatch);
  eq('near batch now empty', batchQty(nearBatch), 0);
  eq('second lot remaining 24 tablets', lot2.strips_remaining, 24);
  eq('second lot cost out (6 tablets = 120c)', lot2.cost_out_cents, 120);

  // بيع علبة من المقفلة
  const sale4 = await sell({ items: [{ id: medT.id, quantity: 1, unit: 'box' }], discount: 0 });
  check('box sale succeeds', Number.isInteger(sale4.saleId), JSON.stringify(sale4));
  eq('far batch decremented', batchQty(farBatch), 4);

  // بيع 24 برشامة يستنفد الدفعة الثانية تمامًا
  const sale5 = await sell({ items: [{ id: medT.id, quantity: 24, unit: 'tablet' }], discount: 0 });
  check('sale of 24 tablets succeeds', Number.isInteger(sale5.saleId), JSON.stringify(sale5));
  eq('second lot fully consumed', lot(lot2.id).strips_remaining, 0);
  eq('second lot cost closes exactly', lot(lot2.id).cost_out_cents, 600);

  // ===== C) التقارير بالبرشامات =====
  const top = await call('reports:topMedicines', { period: 'today', limit: 50 });
  const topT = top.find(r => r.medicine_id === medT.id);
  check('top medicines includes the tablet medicine', !!topT, JSON.stringify(top).slice(0, 200));
  // بالبرشامات: علبة 30 + شرائط (1+2+2)×10 + بنود برشامات (1+5+4)
  eq('top sold_qty measured in tablets = 90', topT.sold_qty, 90);
  eq('top row carries tablets_per_box', topT.tablets_per_box, 30);

  const card = await call('reports:medicineMovement', { medicineId: medT.id, period: 'today' });
  eq('card sold boxes', card.sold_boxes_qty, 1);
  eq('card sold strips', card.sold_strips_qty, 5);
  eq('card sold tablets', card.sold_tablets_qty, 10);
  eq('card current boxes (4 sealed, none opened)', card.current_boxes, 4);
  eq('card current strips', card.current_strips, 0);
  eq('card current tablets', card.current_tablets, 0);

  // توفر دفتر الطلبات بالبرشامات
  db.prepare(
    'INSERT INTO customer_requests (customer_name, phone, medicine_id, medicine_name, quantity, status) VALUES (?, ?, ?, ?, ?, ?)'
  ).run('عميل اختبار', '01000000000', medT.id, 'TabMed', 1, 'pending');
  const reqList = await call('requests:list', {});
  const reqRow = reqList.find(r => r.medicine_id === medT.id);
  check('request row found', !!reqRow);
  eq('request availability measured in tablets (4 boxes × 30)', reqRow.available_quantity, 120);
  eq('request row carries tablets_per_box', reqRow.tablets_per_box, 30);

  // ===== D) المرتجعات بكل المستويات =====
  const retTablet = await call('sales:return', {
    saleId: sale3.saleId,
    items: [{ saleItemId: tabletLine3.id, quantity: 5 }],
    reason: 'مرتجع برشامات'
  });
  check('tablet line return succeeds', retTablet.success === true, JSON.stringify(retTablet));
  eq('tablet return revives the exhausted lot', lot(lot1.id).strips_remaining, 5);
  eq('tablet return reverses its exact cost (100c)', lot(lot1.id).cost_out_cents, 500);

  const retStrip = await call('sales:return', {
    saleId: sale3.saleId,
    items: [{ saleItemId: stripLine3.id, quantity: 1 }],
    reason: 'مرتجع شريط'
  });
  check('strip line return from tablet lots succeeds', retStrip.success === true, JSON.stringify(retStrip));
  eq('strip return restores 10 tablets to its lot', lot(lot1.id).strips_remaining, 15);
  eq('strip return reverses cumulative cost exactly (200c)', lot(lot1.id).cost_out_cents, 300);

  // ===== E) جرد البرشامات =====
  const adjust = (data) => call('inventory:adjust', data);
  expectError(
    'count above the box tablet total refused',
    await adjust({ openedId: lot1.id, countedQuantity: 31,
      expectedSystemQuantity: 15, reason: 'خطأ' }),
    'أكبر مما يمكن أن يكون في دفعة الفرط'
  );
  const countRes = await adjust({ openedId: lot1.id, countedQuantity: 13,
    expectedSystemQuantity: 15, reason: 'جرد فعلي' });
  check('tablet lot count succeeds', countRes.success === true, JSON.stringify(countRes));
  eq('count difference -2 tablets', countRes.difference, -2);
  eq('lot remaining after count', lot(lot1.id).strips_remaining, 13);
  eq('lot cost out re-derived from counted quantity (17 out = 340c)', lot(lot1.id).cost_out_cents, 340);
  const countRow = db.prepare(
    'SELECT * FROM inventory_counts WHERE opened_id = ? ORDER BY id DESC'
  ).get(lot1.id);
  eq('count row unit recorded as tablet (2)', countRow.unit, 2);

  // ===== F) حماية التعريف مع رصيد مفتوح =====
  expectError(
    'changing tablets while opened stock remains refused',
    await updMed({ id: medT.id, name: 'TabMed', selling_price: 10, min_stock: 0, tablets_per_box: 60 }),
    'رصيد مفتوح'
  );
  expectError(
    'changing strips while opened stock remains refused',
    await updMed({ id: medT.id, name: 'TabMed', selling_price: 10, min_stock: 0, strips_per_box: 5, tablets_per_box: 30 }),
    'رصيد مفتوح'
  );

  // ===== G) علبة تُغطى من الرصيد المفتوح بالبرشامات (مع إحياء بالمرتجع) =====
  const medBox = await addMed({
    name: 'BoxFromOpenedMed', selling_price: 20, min_stock: 0,
    strips_per_box: 2, tablets_per_box: 4
  });
  const boxBatch = addBatch(medBox.id, 'B1', 1, 8.00, '2028-01-01');
  const bs1 = await sell({ items: [{ id: medBox.id, quantity: 1, unit: 'tablet' }], discount: 0 });
  check('medBox tablet sale succeeds (tablet = 5.00)', Number.isInteger(bs1.saleId), JSON.stringify(bs1));
  eq('medBox tablet price 5.00', saleItems(bs1.saleId)[0].unit_price, 5);
  const boxLot = lotsOf(medBox.id)[0];
  eq('medBox lot remaining 3 tablets', boxLot.strips_remaining, 3);
  // v2.7.0: shortage message is name + available only.
  expectError(
    'box sale refused when opened tablets cannot complete a box (3 < 4)',
    await sell({ items: [{ id: medBox.id, quantity: 1, unit: 'box' }], discount: 0 }),
    'المتاح من «BoxFromOpenedMed»: 3 برشامة.'
  );
  const bsRet = await call('sales:return', {
    saleId: bs1.saleId,
    items: [{ saleItemId: saleItems(bs1.saleId)[0].id, quantity: 1 }],
    reason: 'إرجاع برشامة'
  });
  check('medBox tablet return succeeds', bsRet.success === true, JSON.stringify(bsRet));
  eq('medBox lot restored to a full box of tablets', lot(boxLot.id).strips_remaining, 4);
  const bs2 = await sell({ items: [{ id: medBox.id, quantity: 1, unit: 'box' }], discount: 0 });
  check('box sale covered entirely from opened tablets succeeds', Number.isInteger(bs2.saleId), JSON.stringify(bs2));
  eq('medBox lot consumed by the box sale', lot(boxLot.id).strips_remaining, 0);
  const bs2Opened = db.prepare('SELECT * FROM sale_item_opened WHERE sale_item_id = ?').all(saleItems(bs2.saleId)[0].id);
  eq('box line has one opened allocation', bs2Opened.length, 1);
  eq('box opened allocation is 4 tablets', bs2Opened[0].quantity, 4);
  eq('box opened allocation cost is the full box cost', bs2Opened[0].total_cost, 8);

  // ===== H) رفض وسلة مختلطة وتراجع الشرائط =====
  expectError(
    'tablet sale on a strip-only medicine refused',
    await sell({ items: [{ id: medStripOnly.id, quantity: 1, unit: 'tablet' }], discount: 0 }),
    'البيع بالبرشامة'
  );
  const plainTab = await sell({ items: [{ id: medPlain.id, quantity: 1, unit: 'tablet' }], discount: 0 });
  check('tablet sale on a plain medicine refused', plainTab.success === false, JSON.stringify(plainTab));
  expectError(
    'tablet sale beyond stock refused',
    await sell({ items: [{ id: medT.id, quantity: 1000, unit: 'tablet' }], discount: 0 }),
    'المتاح من «TabMed»'
  );

  // مثال المالك: برشامة بسعر الشريط نفسه (شريط = برشامة واحدة)
  const ownBatch = addBatch(medOwner.id, 'O1', 1, 6.00, '2028-01-01');
  const ownSale = await sell({ items: [{ id: medOwner.id, quantity: 1, unit: 'tablet' }], discount: 0 });
  check('owner example tablet sale succeeds', Number.isInteger(ownSale.saleId), JSON.stringify(ownSale));
  eq('owner example tablet price equals strip price 3.50', saleItems(ownSale.saleId)[0].unit_price, 3.5);
  eq('owner example lot total is 3 tablets', lotsOf(medOwner.id)[0].strips_total, 3);

  // سلة مختلطة بخصم ودفع مقسّم تُغلق على القرش
  const plainBatch = addBatch(medPlain.id, 'P1', 3, 20.00, '2028-01-01');
  const mixed = await sell({
    items: [
      { id: medT.id, quantity: 1, unit: 'strip' },
      { id: medPlain.id, quantity: 1, unit: 'box' }
    ],
    discount: 1, paidCash: 10, paidCard: 42.5
  });
  check('mixed cart succeeds', Number.isInteger(mixed.saleId), JSON.stringify(mixed));
  eq('mixed total = 3.50 + 50 - 1 = 52.50', mixed.total, 52.5);

  // تراجع الشرائط: دواء الشرائط وحده لم يتغير سلوكه
  const stripBatch = addBatch(medStripOnly.id, 'S1', 2, 30.00, '2028-01-01');
  const stripSale = await sell({ items: [{ id: medStripOnly.id, quantity: 2, unit: 'strip' }], discount: 0 });
  check('strip-only sale still works', Number.isInteger(stripSale.saleId), JSON.stringify(stripSale));
  const stripLot = lotsOf(medStripOnly.id)[0];
  eq('strip lot has no tablet snapshot', stripLot.tablets_per_strip, null);
  eq('strip lot remaining 1 of 3', stripLot.strips_remaining, 1);
  eq('strip lot cost out 2000c of 3000c', stripLot.cost_out_cents, 2000);

  // ===== I) قائمة الأدوية: مخزون متقسم بثلاثة مستويات =====
  const all = await call('medicines:getAll', {});
  const tRow = all.find(m => m.id === medT.id);
  eq('list: sealed boxes for TabMed', tRow.quantity, 4);
  eq('list: opened tablets for TabMed (13 counted - 10 from the mixed strip sale)', tRow.opened_tablets_quantity, 3);
  eq('list: opened strips for TabMed stays 0 (tablet lots are not strips)', tRow.opened_quantity, 0);

  // ===== J) مرتجع علبة امتدت تغطيتها على دفعتين مفتوحتين =====
  // (إصلاح 2.4.0 لمسار المرتجعات كله: التوزيع بوحدة الدفعة
  // الأصلية فيعبر حدود الدفعات كما خرج البيع تمامًا)
  const medSpan = await addMed({
    name: 'SpanMed', selling_price: 30, min_stock: 0, strips_per_box: 3
  });
  addBatch(medSpan.id, 'SP1', 2, 24.00, '2028-01-01');
  const spanS1 = await sell({ items: [{ id: medSpan.id, quantity: 1, unit: 'strip' }], discount: 0 });
  await sell({ items: [{ id: medSpan.id, quantity: 2, unit: 'strip' }], discount: 0 });
  await sell({ items: [{ id: medSpan.id, quantity: 1, unit: 'strip' }], discount: 0 });
  const spanRet1 = await call('sales:return', {
    saleId: spanS1.saleId,
    items: [{ saleItemId: saleItems(spanS1.saleId)[0].id, quantity: 1 }],
    reason: 'إحياء جزئي للدفعة الأولى'
  });
  check('span setup: reviving return succeeds', spanRet1.success === true, JSON.stringify(spanRet1));
  const spanLots = lotsOf(medSpan.id);
  eq('span setup: two opened lots', spanLots.length, 2);
  eq('span setup: lot A revived to 1 strip', spanLots[0].strips_remaining, 1);
  eq('span setup: lot B has 2 strips', spanLots[1].strips_remaining, 2);
  const spanCostA = spanLots[0].cost_out_cents;
  const spanCostB = spanLots[1].cost_out_cents;
  const spanBoxSale = await sell({ items: [{ id: medSpan.id, quantity: 1, unit: 'box' }], discount: 0 });
  check('spanning box sale succeeds', Number.isInteger(spanBoxSale.saleId), JSON.stringify(spanBoxSale));
  eq('spanning box drained lot A', lot(spanLots[0].id).strips_remaining, 0);
  eq('spanning box drained lot B', lot(spanLots[1].id).strips_remaining, 0);
  const spanBoxItem = saleItems(spanBoxSale.saleId)[0];
  const spanRet = await call('sales:return', {
    saleId: spanBoxSale.saleId,
    items: [{ saleItemId: spanBoxItem.id, quantity: 1 }],
    reason: 'مرتجع علبة ممتدة'
  });
  check('return of a box spanning two opened lots succeeds', spanRet.success === true, JSON.stringify(spanRet));
  eq('span return restored lot A', lot(spanLots[0].id).strips_remaining, 1);
  eq('span return restored lot B', lot(spanLots[1].id).strips_remaining, 2);
  eq('span return restored lot A cost', lot(spanLots[0].id).cost_out_cents, spanCostA);
  eq('span return restored lot B cost', lot(spanLots[1].id).cost_out_cents, spanCostB);

  // ===== K) حارس التعريف الممتد: بيع فرط غير مُرجَع يمنع التغيير =====
  // (وجدته محاكاة الخمس سنوات: مرتجع متأخر قد يحيي دفعة بتعريف
  // قديم وسط دفعات التعريف الجديد فيختلط العصران)
  const medGuard = await addMed({
    name: 'GuardMed', selling_price: 20, min_stock: 0,
    strips_per_box: 2, tablets_per_box: 4
  });
  addBatch(medGuard.id, 'G1', 1, 8.00, '2028-01-01');
  const guardSale1 = await sell({ items: [{ id: medGuard.id, quantity: 3, unit: 'tablet' }], discount: 0 });
  const guardSale2 = await sell({ items: [{ id: medGuard.id, quantity: 1, unit: 'tablet' }], discount: 0 });
  check('guard setup: tablet sales succeed', Number.isInteger(guardSale1.saleId) && Number.isInteger(guardSale2.saleId),
    JSON.stringify(guardSale1) + ' / ' + JSON.stringify(guardSale2));
  eq('guard setup: lot drained to zero', lotsOf(medGuard.id)[0].strips_remaining, 0);
  expectError(
    'definition change refused while an opened sale is still unreturned (empty lot is revivable)',
    await updMed({ id: medGuard.id, name: 'GuardMed', selling_price: 20, min_stock: 0, tablets_per_box: 6 }),
    'لم تُرجَع بعد'
  );
  for (const gs of [guardSale1, guardSale2]) {
    for (const line of saleItems(gs.saleId)) {
      const r = await call('sales:return', {
        saleId: gs.saleId,
        items: [{ saleItemId: line.id, quantity: line.quantity }],
        reason: 'إرجاع كامل'
      });
      check('guard setup: full return of a line succeeds', r.success === true, JSON.stringify(r));
    }
  }
  eq('guard setup: returns revived the lot in full', lotsOf(medGuard.id)[0].strips_remaining, 4);
  expectError(
    'definition change still refused after the return revived the lot',
    await updMed({ id: medGuard.id, name: 'GuardMed', selling_price: 20, min_stock: 0, tablets_per_box: 6 }),
    'رصيد مفتوح'
  );
  const guardCount = await call('inventory:adjust', {
    openedId: lotsOf(medGuard.id)[0].id, countedQuantity: 0,
    expectedSystemQuantity: 4, reason: 'تصفية بالجرد'
  });
  check('guard setup: counting the revived lot to zero succeeds', guardCount.success === true, JSON.stringify(guardCount));
  const guardChange = await updMed({
    id: medGuard.id, name: 'GuardMed', selling_price: 20, min_stock: 0, tablets_per_box: 6
  });
  check('definition change accepted once nothing can revive the old lots', guardChange.success === true, JSON.stringify(guardChange));
  eq('new definition stored', db.prepare('SELECT tablets_per_box FROM medicines WHERE id = ?').get(medGuard.id).tablets_per_box, 6);

  console.log('RESULT checks=' + checks + ' failures=' + failures);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.log('DRIVER ERROR: ' + (error && error.stack || error));
  console.log('RESULT checks=' + checks + ' failures=' + (failures + 1));
  process.exit(1);
});
