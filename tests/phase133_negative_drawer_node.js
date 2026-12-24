'use strict';
// المرحلة 49 (2.14.11): حماية مرتجع الشراء من التكرار خادميًا
// بالمعالجات الحقيقية من index.js على قاعدة database.js الحقيقية.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function expectThrow(name, fn, part) {
  try { fn(); } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase133-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let dialogSavePath = null;
let dialogOpenPath = null;
let messageBoxResponse = 0;
let lastMessageBox = null;
const dialog = {
  showSaveDialog: async () => (dialogSavePath
    ? { canceled: false, filePath: dialogSavePath }
    : { canceled: true }),
  showOpenDialog: async () => (dialogOpenPath
    ? { canceled: false, filePaths: [dialogOpenPath] }
    : { canceled: true, filePaths: [] }),
  showMessageBox: async (win, options) => {
    lastMessageBox = options;
    return { response: messageBoxResponse };
  }
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.31-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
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
const db = require(path.join(REPO, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH =
  path.join(tempDir, 'training-pharmacy-name.txt');
const { buildXlsx, parseXlsx } = require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-52')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
call('settings:update', { pharmacy_name: 'صيدلية الاختبار' });

// دفعة مرتجعات البيع: عابر للوحدات + وسيلة رد مختارة
// منفذة + حالة طباعة/واجهة + أداء، بأمثلة عددية.
const supplierId = call('suppliers:add', { name: 'مورد 133' }).id;
let barcodeSeq = 133000;
function addMed(name, price, extra) {
  return call('medicines:add', Object.assign({
    name, barcode: String(++barcodeSeq),
    selling_price: price, min_stock: 1
  }, extra || {})).id;
}
function purchase(medId, qty, cost, price, batch) {
  return call('purchases:complete', {
    supplierId, invoiceNumber: 'P133-' + batch, paidNow: 0,
    items: [{
      medicineId: medId, batchNumber: batch, quantity: qty,
      purchasePrice: cost, sellingPrice: price,
      expiryDate: '2028-06-01'
    }]
  });
}
const batchQty = (medId) => one(
  'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
  'WHERE medicine_id = ?', medId).q;
const saleItemsOf = (saleId) => db.prepare(
  'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id'
).all(saleId);
const eq = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

const drawer = () => {
  const row = one(`SELECT COALESCE(SUM(CASE WHEN direction='in'
    THEN amount ELSE -amount END),0) AS net
    FROM cashbox_transactions WHERE source <> 'owner_settlement'`);
  return Math.round(row.net * 100) / 100;
};
const counts = () => ({
  returns: one('SELECT COUNT(*) AS c FROM sale_returns').c,
  returnItems: one('SELECT COUNT(*) AS c FROM sale_return_items').c,
  cashbox: one('SELECT COUNT(*) AS c FROM cashbox_transactions').c,
  audit: one("SELECT COUNT(*) AS c FROM audit_log WHERE action='sale_return'").c
});
let seq = 0;
const key = () => 'phase133-' + (++seq);
const manual = (direction, amount, notes) => call('treasury:addManual', {
  direction, amount, notes, attempt_key: key()
});
const saleItem = (saleId) => saleItemsOf(saleId)[0];

// مثال أحمد: درج 2,350 ومرتجع كاش 4,000.
const medA = addMed('دواء درج سالب', 200);
purchase(medA, 30, 120, 200, 'A133');
const saleA = call('sales:complete', {
  items: [{ id: medA, quantity: 20 }]
});
check('sale A cash 4000 drawer 4000',
  eq(drawer(), 4000) && batchQty(medA) === 10,
  drawer() + '/' + batchQty(medA));
manual('out', 1650, 'سحب مالك قبل المرتجع');
check('drawer drained to 2350', eq(drawer(), 2350), String(drawer()));
const beforeReject = counts();
const previewA = call('sales:returnPreview', {
  saleId: saleA.saleId,
  items: [{ saleItemId: saleItem(saleA.saleId).id, quantity: 20 }],
  reason: 'مرتجع كامل'
});
check('preview shows cash4000 drawer2350 shortage1650',
  eq(previewA.cashRefund, 4000) &&
  eq(previewA.drawerBefore, 2350) &&
  eq(previewA.drawerShortage, 1650),
  JSON.stringify(previewA));
check('preview changed nothing',
  JSON.stringify(counts()) === JSON.stringify(beforeReject) &&
  batchQty(medA) === 10 && eq(drawer(), 2350));
const rejectKey = key();
expectThrow('cash return 4000 on drawer 2350 rejected', () =>
  call('sales:return', {
    saleId: saleA.saleId,
    items: [{ saleItemId: saleItem(saleA.saleId).id, quantity: 20 }],
    reason: 'مرتجع كامل', requestKey: rejectKey
  }), 'الدرج لا يكفي');
check('rejection no partial movement',
  JSON.stringify(counts()) === JSON.stringify(beforeReject) &&
  batchQty(medA) === 10 && eq(drawer(), 2350),
  JSON.stringify(counts()));
manual('in', 1650, 'عهدة من الخزنة للمرتجع');
const returnA = call('sales:return', {
  saleId: saleA.saleId,
  items: [{ saleItemId: saleItem(saleA.saleId).id, quantity: 20 }],
  reason: 'مرتجع كامل', requestKey: rejectKey
});
check('same attempt key succeeds after top-up, drawer zero',
  eq(returnA.cashRefund, 4000) && eq(drawer(), 0) &&
  batchQty(medA) === 30,
  JSON.stringify(returnA) + ' drawer=' + drawer());

// حد القرش: 99.99 لا تكفي 100، و0.01 تكملها.
const medB = addMed('دواء قرش', 100);
purchase(medB, 5, 60, 100, 'B133');
const saleB = call('sales:complete', {
  items: [{ id: medB, quantity: 1 }]
});
manual('out', 0.01, 'قرش خارج');
expectThrow('one piaster shortage rejected', () =>
  call('sales:return', {
    saleId: saleB.saleId,
    items: [{ saleItemId: saleItem(saleB.saleId).id, quantity: 1 }],
    reason: 'حد القرش', requestKey: key()
  }), '0.01');
check('piaster rejection drawer still 99.99 stock still sold',
  eq(drawer(), 99.99) && batchQty(medB) === 4);
manual('in', 0.01, 'قرش عهدة');
const returnB = call('sales:return', {
  saleId: saleB.saleId,
  items: [{ saleItemId: saleItem(saleB.saleId).id, quantity: 1 }],
  reason: 'حد القرش', requestKey: key()
});
check('exact drawer equality allowed to zero',
  eq(returnB.cashRefund, 100) && eq(drawer(), 0));

// غير النقدي لا يتأثر ولو الدرج صفر.
const medC = addMed('دواء فيزا', 500);
purchase(medC, 5, 300, 500, 'C133');
const saleC = call('sales:complete', {
  items: [{ id: medC, quantity: 1 }],
  paidCash: 0, paidCard: 500
});
const returnC = call('sales:return', {
  saleId: saleC.saleId,
  items: [{ saleItemId: saleItem(saleC.saleId).id, quantity: 1 }],
  reason: 'مرتجع فيزا', requestKey: key()
});
check('card return unaffected drawer zero',
  eq(returnC.cardRefund, 500) && eq(returnC.cashRefund, 0) &&
  eq(drawer(), 0), JSON.stringify(returnC));

// مختلط: كاش 100 وفيزا 300، الدرج 50 بعد سحب؛
// الجزء الكاش وحده هو المحروس.
const medD = addMed('دواء مختلط', 400);
purchase(medD, 5, 240, 400, 'D133');
const saleD = call('sales:complete', {
  items: [{ id: medD, quantity: 1 }],
  paidCash: 100, paidCard: 300
});
manual('out', 50, 'سحب نصف الكاش');
expectThrow('mixed return cash part guarded', () =>
  call('sales:return', {
    saleId: saleD.saleId,
    items: [{ saleItemId: saleItem(saleD.saleId).id, quantity: 1 }],
    reason: 'مختلط', requestKey: key()
  }), '50.00');
const returnDCard = call('sales:return', {
  saleId: saleD.saleId,
  items: [{ saleItemId: saleItem(saleD.saleId).id, quantity: 1 }],
  reason: 'مختلط يرد فيزا', refundMethod: 'card',
  requestKey: key()
});
check('explicit card refund bypasses drawer honestly',
  eq(returnDCard.cardRefund, 400) && eq(returnDCard.cashRefund, 0) &&
  eq(drawer(), 50), JSON.stringify(returnDCard));

// تخفيض دين فقط لا يمس الدرج.
const cust = call('customers:add', { name: 'عميل آجل 133' }).id;
const medE = addMed('دواء آجل', 300);
purchase(medE, 5, 180, 300, 'E133');
const saleE = call('sales:complete', {
  items: [{ id: medE, quantity: 1 }],
  customerId: cust, paidCash: 0, paidDeferred: 300
});
manual('out', 50, 'تصفير الدرج');
const returnE = call('sales:return', {
  saleId: saleE.saleId,
  items: [{ saleItemId: saleItem(saleE.saleId).id, quantity: 1 }],
  reason: 'إلغاء آجل', requestKey: key()
});
check('deferred-credit-only return unaffected',
  eq(returnE.deferredRefund, 300) && eq(returnE.cashRefund, 0) &&
  eq(drawer(), 0), JSON.stringify(returnE));

// درج سالب أصلًا من حركة أخرى (خارج نطاق هذا العيب):
// أي كاش خارج يُرفض حتى يغطى السالب والمرتجع معًا.
const medF = addMed('دواء سالب سابق', 100);
purchase(medF, 5, 60, 100, 'F133');
const saleF = call('sales:complete', {
  items: [{ id: medF, quantity: 1 }]
});
manual('out', 150, 'خروج سابق خارج النطاق');
check('drawer already negative -50', eq(drawer(), -50));
expectThrow('cash return on already negative drawer rejected', () =>
  call('sales:return', {
    saleId: saleF.saleId,
    items: [{ saleItemId: saleItem(saleF.saleId).id, quantity: 1 }],
    reason: 'سالب سابق', requestKey: key()
  }), '150.00');
manual('in', 150, 'تغطية السالب والمرتجع');
const returnF = call('sales:return', {
  saleId: saleF.saleId,
  items: [{ saleItemId: saleItem(saleF.saleId).id, quantity: 1 }],
  reason: 'سالب سابق', requestKey: key()
});
check('after covering negative plus refund drawer zero',
  eq(returnF.cashRefund, 100) && eq(drawer(), 0));

// بعد تسوية المالك الدرج صفر بسلسلة التقفيل، ولو مجموع
// الحركات منذ الأزل أكبر؛ الحارس على السلسلة لا التراكمي.
const medG = addMed('دواء تسوية', 1000);
purchase(medG, 3, 600, 1000, 'G133');
const saleG = call('sales:complete', {
  items: [{ id: medG, quantity: 1 }]
});
const settlement = call('reports:ownerSettlement');
check('owner settlement takes drawer 1000',
  eq(settlement.amount, 1000), JSON.stringify(settlement));
expectThrow('return after settlement rejected drawer zero', () =>
  call('sales:return', {
    saleId: saleG.saleId,
    items: [{ saleItemId: saleItem(saleG.saleId).id, quantity: 1 }],
    reason: 'بعد التسوية', requestKey: key()
  }), 'الدرج فيه 0.00');
manual('in', 1000, 'عهدة بعد التسوية');
const returnG = call('sales:return', {
  saleId: saleG.saleId,
  items: [{ saleItemId: saleItem(saleG.saleId).id, quantity: 1 }],
  reason: 'بعد التسوية', requestKey: key()
});
check('return after settlement top-up succeeds',
  eq(returnG.cashRefund, 1000) && eq(returnG.drawerBefore, 1000));

console.log('phase133: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
