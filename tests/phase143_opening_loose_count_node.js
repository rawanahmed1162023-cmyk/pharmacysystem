'use strict';
// المرحلة 143: بقايا الافتتاح المفتوحة لا تُعد علبة فُتحت
// من المقفل — جرد 70←68←70 يعدي، دفتر كارت الصنف يبدأ
// صفر وقمته 220، FEFO والمنتهي لا يُباع. جولة 2026-12-24 17:57.

// نقل/حذف دفعة عميل (2026-12-24 جولة 17:12): رحلة متصلة
// شراء 100x37.43، بيع آجل 40x50، سداد جزئي، نقل لعميل آخر،
// حذف دفعة، مرتجع بيع، إغلاق وردية، تسوية مالك + محاولات
// رفض (نفس العميل/فوق الدين/كاشير بلا صلاحية/حذف مكرر/نقل
// بعد إغلاق). الاختبار يثبت السلوك الحالي كما هو.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');

const root = '/home/hatch/workspace/projects/pharmacysystem2';
const indexJs = fs.readFileSync(path.join(root, 'index.js'), 'utf8');

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('ok - ' + name);
  } else {
    failed += 1;
    console.log('FAIL - ' + name +
      (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  }
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
// ---------- خادم حقيقي ----------

const REPO_DIR = root;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase141-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 })
};
let relaunchCalls = 0;
let exitCalls = 0;
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.31-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => { relaunchCalls += 1; },
  quit: () => {},
  exit: () => { exitCalls += 1; }
};
const electronStub = {
  app, ipcMain,
  BrowserWindow: function () {},
  dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(root, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
let rendererPurchaseCartCount = 0;
let rendererStashedCartCount = 0;
let rendererCartIdentity = '';
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH = path.join(
  tempDir, 'training-pharmacy-name.txt');
const TRAINING_PRINTER_PATH = path.join(
  tempDir, 'training-printer.txt');
const { buildXlsx, parseXlsx } = require(path.join(root, 'xlsx.js'));
function clearTrainingSidecars() {
  for (const sidecar of [TRAINING_NAME_PATH, TRAINING_PRINTER_PATH]) {
    try { fs.unlinkSync(sidecar); } catch (e) { /* غائب */ }
  }
}
const backupHeader = sliceBetween(
  indexJs,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  indexJs, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .split('path.join(__dirname,').join('path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.setCarts = (sale, purchase, stashed) => {' +
  ' rendererCartCount = sale;' +
  ' rendererPurchaseCartCount = purchase;' +
  ' rendererStashedCartCount = stashed; };');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const all = (sql, ...args) => db.prepare(sql).all(...args);
function expectThrow(name, fn, part) {
  try {
    fn();
  } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}
let attemptSeq = 0;
const attempt = (label) => 'phase141-' + label + '-' + (++attemptSeq);
const drawer = () => Math.round(one(`
  SELECT COALESCE(SUM(CASE WHEN direction = 'in'
    THEN amount ELSE -amount END), 0) AS net
  FROM cashbox_transactions`).net * 100) / 100;
const auditLatest = (action) => one(
  'SELECT * FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1',
  action);
const stockBoxes = (medicineId) => one(
  'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
  'WHERE medicine_id = ?', medicineId).q;

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner141', 'مالك 141', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-141')).lastInsertRowid);
const owner = {
  id: ownerId, username: 'owner141', display_name: 'مالك 141',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية 141' });
const supplier = call('suppliers:add', {
  name: 'مورد 141', phone: '01000000141',
  attempt_key: attempt('supplier')
});

function addMed(payload) {
  return call('medicines:add', Object.assign({
    min_stock: 0, attempt_key: attempt('med')
  }, payload)).id;
}
function purchase(medicineId, options) {
  const o = options || {};
  return call('purchases:complete', {
    supplierId: supplier.id,
    invoiceNumber: o.invoiceNumber || ('P141-' + (++attemptSeq)),
    paidNow: o.paidNow || 0,
    paymentMethod: 'cash',
    attempt_key: attempt('purchase'),
    items: [{
      medicineId,
      batchNumber: o.batch || ('B141-' + attemptSeq),
      quantity: o.quantity,
      bonusQuantity: o.bonusQuantity || 0,
      purchasePrice: o.cost,
      sellingPrice: o.price,
      expiryDate: o.expiryDate || '2028-06-01'
    }]
  });
}
function sale(medicineId, quantity, options) {
  const o = options || {};
  return call('sales:complete', Object.assign({
    items: [{ id: medicineId, quantity, unit: o.unit || 'box' }],
    attempt_key: attempt('sale')
  }, o.payload || {}));
}
const saleItemOf = (saleId) => one(
  'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id', saleId);
const batchesOf = () => all('SELECT id,batch_number,quantity,expiry_date,zero_cost_quantity FROM batches WHERE medicine_id=? ORDER BY expiry_date,id', medId);
const openedOf = () => all('SELECT id,source_batch_id,expiry_date,strips_total,strips_remaining,opening_loose_quantity FROM opened_stock WHERE medicine_id=? ORDER BY expiry_date,id', medId);
const listRow = () => call('medicines:getAll', { includeArchived: true }).find(m => m.id === medId);
function snap(step) {
  const r = listRow();
  console.log('SNAP ' + JSON.stringify({ step, batches: batchesOf(), opened: openedOf(),
    list: { quantity: r.quantity, expired_quantity: r.expired_quantity, opened_quantity: r.opened_quantity,
      expiry_date: r.expiry_date, nearest_expiry_date: r.nearest_expiry_date,
      expiry_batch_number: r.expiry_batch_number, expiry_batch_quantity: r.expiry_batch_quantity,
      opened_expiry_date: r.opened_expiry_date, opened_expiry_batch_number: r.opened_expiry_batch_number } }));
  return r;
}
const medId = addMed({ name: 'FEFO1757', barcode: '1757001', selling_price: 50, strips_per_box: 3 });
const opening = call('purchases:complete', {
  isOpeningStock: true, openingCounterpart: 'capital', paidNow: 0,
  attempt_key: attempt('opening'),
  items: [
    { medicineId: medId, batchNumber: 'EXP1757', quantity: 20, bonusQuantity: 0,
      purchasePrice: 37.43, sellingPrice: 50, expiryDate: '2026-12-01' },
    { medicineId: medId, batchNumber: 'NEAR1757', quantity: 100, bonusQuantity: 0,
      purchasePrice: 37.43, sellingPrice: 50, expiryDate: '2027-01-10', openingLooseQuantity: 2 }
  ] });
console.log('OPENING ' + JSON.stringify(opening));
purchase(medId, { quantity: 100, cost: 37.43, price: 50, batch: 'FAR1757', expiryDate: '2028-06-01' });
let r = snap('opening+purchase');
check('list valid200 expired20 opened2 nearestValid NEAR nearestAbs EXP',
  r.quantity === 200 && r.expired_quantity === 20 && r.opened_quantity === 2 &&
  r.expiry_date === '2027-01-10' && r.nearest_expiry_date === '2026-12-01' &&
  r.expiry_batch_number === 'NEAR1757' && r.expiry_batch_quantity === 100, r);
const nearB = batchesOf().find(b => b.batch_number === 'NEAR1757');
const farB = batchesOf().find(b => b.batch_number === 'FAR1757');
const expB = batchesOf().find(b => b.batch_number === 'EXP1757');
const sale30 = sale(medId, 30, { payload: { paidCash: 1500 } });
console.log('SALE30 ' + JSON.stringify(sale30) + ' alloc=' + JSON.stringify(all(
  'SELECT sib.batch_id,b.batch_number,sib.quantity FROM sale_item_batches sib JOIN batches b ON b.id=sib.batch_id JOIN sale_items si ON si.id=sib.sale_item_id WHERE si.sale_id=?', sale30.saleId || sale30.id)));
snap('after sale30');
check('FEFO boxes NEAR 100->70 FAR/EXP unchanged',
  batchesOf().find(b=>b.id===nearB.id).quantity === 70 &&
  batchesOf().find(b=>b.id===farB.id).quantity === 100 &&
  batchesOf().find(b=>b.id===expB.id).quantity === 20, batchesOf());
const stripSale = sale(medId, 1, { unit: 'strip', payload: { paidCash: 17 } });
console.log('STRIPSALE ' + JSON.stringify(stripSale));
snap('after strip');
check('FEFO loose NEAR 2->1 sealed unchanged',
  openedOf()[0].strips_remaining === 1 &&
  batchesOf().find(b=>b.id===nearB.id).quantity === 70, openedOf());
expectThrow('sale250 rejected available511 strips expired excluded', () =>
  sale(medId, 250, { payload: { paidCash: 12500 } }), '511');
console.log('PREVIEW68 ' + JSON.stringify(call('inventory:previewCount', { batchId: nearB.id, countedQuantity: 68 })));
console.log('COUNT68 ' + JSON.stringify(call('inventory:adjust', { batchId: nearB.id, countedQuantity: 68,
  expectedSystemQuantity: 70, reason: 'two boxes missing from shelf' })));
console.log('PREVIEW70 ' + JSON.stringify(call('inventory:previewCount', { batchId: nearB.id, countedQuantity: 70 })));
let countUpError = null;
try {
  console.log('COUNT70 ' + JSON.stringify(call('inventory:adjust', { batchId: nearB.id, countedQuantity: 70,
    expectedSystemQuantity: 68, reason: 'found the two boxes behind shelf' })));
} catch (e) { countUpError = e.message; console.log('COUNT70-REJECTED ' + e.message); }
check('count back to true 70 after shortage 68', !countUpError, countUpError);
snap('after counts');
const card = call('reports:medicineMovement', { medicineId: medId, period: 'all' });
console.log('CARD ' + JSON.stringify({ current_stock: card.current_stock, expired_stock: card.expired_stock,
  opened_stock: card.opened_stock, box_adjustments_net: card.box_adjustments_net,
  timeline_opening_balance: card.timeline_opening_balance, timeline_total: card.timeline_total }));
console.log('TIMELINE ' + JSON.stringify(card.timeline.map(e => ({ doc: e.document, delta: e.delta, bal: e.balance_after, batch: e.batch_number, expiry: e.expiry_date }))));
check('card ledger no phantom opening and peak <= actual sealed 220',
  card.timeline_opening_balance === 0 &&
  Math.max(...card.timeline.map(e => e.balance_after)) <= 220,
  { opening: card.timeline_opening_balance, maxBal: Math.max(...card.timeline.map(e => e.balance_after)) });
const details = call('sales:getDetails', sale30.saleId || sale30.id);
console.log('DETAILS30 ' + JSON.stringify(details));
check('print details alloc NEAR1757 2027-01-10 x30',
  details[0].batch_allocations.length === 1 &&
  details[0].batch_allocations[0].batch_number === 'NEAR1757' &&
  details[0].batch_allocations[0].expiry_date === '2027-01-10' &&
  details[0].batch_allocations[0].quantity === 30, details);
const nearNow = batchesOf().find(b=>b.id===nearB.id).quantity;
sale(medId, nearNow, { payload: { paidCash: nearNow * 50 } });
r = snap('after selling all sealed NEAR');
check('near alert remains from loose strip alone',
  r.expiry_date === '2028-06-01' && r.opened_expiry_date === '2027-01-10' &&
  r.opened_quantity === 1, r);
sale(medId, 1, { unit: 'strip', payload: { paidCash: 17 } });
r = snap('after last near strip');
check('near alert cleared, expired EXP separate, valid FAR100',
  r.expiry_date === '2028-06-01' && !r.opened_expiry_date &&
  r.expired_quantity === 20 && r.quantity === 100, r);
const expCount = call('inventory:adjust', { batchId: expB.id, countedQuantity: 0,
  expectedSystemQuantity: 20, reason: 'expired disposal' });
console.log('EXPCOUNT0 ' + JSON.stringify(expCount));
r = snap('after expired count to zero');
check('expired count zero loss -748.60 and gone from expired',
  expCount.adjustmentValueCents === -74860 && r.expired_quantity === 0, { expCount, r });
console.log('COUNTS ' + JSON.stringify(call('inventory:getCounts')));
console.log('RESULT passed=' + passed + ' failed=' + failed);
