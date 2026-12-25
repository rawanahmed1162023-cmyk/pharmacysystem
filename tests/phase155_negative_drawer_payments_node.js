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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase155-'));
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

// حارس الدرج السالب لمدفوعات الشراء والمورد والمصروف
// (قرار أحمد رقم 2): درج 2,350 وكل خروج كاش أكبر منه
// يُرفض بلا كتابة جزئية، وغير النقدي يعدي، وبعد دخول
// عهدة نفس مفتاح المحاولة ينجح.
const supplierId = call('suppliers:add', { name: 'مورد 155' }).id;
let barcodeSeq = 155000;
function addMed(name, price) {
  return call('medicines:add', {
    name, barcode: String(++barcodeSeq),
    selling_price: price, min_stock: 1
  }).id;
}
const eq = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
const drawer = () => {
  const row = one(`SELECT COALESCE(SUM(CASE WHEN direction='in'
    THEN amount ELSE -amount END),0) AS net
    FROM cashbox_transactions WHERE source <> 'owner_settlement'`);
  return Math.round(row.net * 100) / 100;
};
let seq = 0;
const key = () => 'phase155-' + (++seq);
const manual = (direction, amount, notes) =>
  call('treasury:addManual', {
    direction, amount, notes, attempt_key: key()
  });
const counts = () => ({
  purchases: one('SELECT COUNT(*) AS c FROM purchases').c,
  batches: one('SELECT COUNT(*) AS c FROM batches').c,
  supplierPayments:
    one('SELECT COUNT(*) AS c FROM supplier_payments').c,
  expenses: one('SELECT COUNT(*) AS c FROM expenses').c,
  cashbox: one('SELECT COUNT(*) AS c FROM cashbox_transactions').c,
  audit: one('SELECT COUNT(*) AS c FROM audit_log').c
});

manual('in', 2350, 'عهدة افتتاح درج');
check('drawer seeded 2350', eq(drawer(), 2350), String(drawer()));

// شراء آجل يبني مستحق مورد 3,743 (100×37.43) بلا درج.
const medA = addMed('دواء حارس درج', 50);
call('purchases:complete', {
  supplierId, invoiceNumber: 'P155-A', paidNow: 0,
  items: [{
    medicineId: medA, batchNumber: 'A155', quantity: 100,
    purchasePrice: 37.43, sellingPrice: 50,
    expiryDate: '2028-06-01'
  }]
});
check('credit purchase due built drawer untouched',
  eq(drawer(), 2350));

// 1) سداد مورد كاش 3,000 على درج 2,350 يُرفض كاملًا.
let before = counts();
const payKey = key();
expectThrow('supplier cash 3000 on drawer 2350 rejected', () =>
  call('suppliers:pay', {
    supplierId, amount: 3000, paymentMethod: 'cash',
    attempt_key: payKey
  }), 'الدرج لا يكفي');
check('supplier rejection no partial write',
  JSON.stringify(counts()) === JSON.stringify(before) &&
  eq(drawer(), 2350), JSON.stringify(counts()));
manual('in', 650, 'عهدة خزنة لسداد المورد');
const paid = call('suppliers:pay', {
  supplierId, amount: 3000, paymentMethod: 'cash',
  attempt_key: payKey
});
check('same key succeeds after top-up drawer zero due 743',
  eq(drawer(), 0) && eq(paid.balance_due, 743),
  JSON.stringify(paid) + ' drawer=' + drawer());

// غير النقدي يعدي والدرج صفر.
const paidCard = call('suppliers:pay', {
  supplierId, amount: 743, paymentMethod: 'card',
  attempt_key: key()
});
check('card supplier payment unaffected drawer zero',
  eq(paidCard.balance_due, 0) && eq(drawer(), 0));

// 2) مدفوع شراء كاش أكبر من الدرج يُرفض بلا مخزون.
manual('in', 1000, 'عهدة شراء');
before = counts();
const buyKey = key();
const buyPayload = {
  supplierId, invoiceNumber: 'P155-B', paidNow: 3743,
  paymentMethod: 'cash', attempt_key: buyKey,
  items: [{
    medicineId: medA, batchNumber: 'B155', quantity: 100,
    bonusQuantity: 10,
    purchasePrice: 37.43, sellingPrice: 50,
    expiryDate: '2028-06-01'
  }]
};
expectThrow('purchase cash 3743 on drawer 1000 rejected', () =>
  call('purchases:complete', buyPayload), 'الدرج لا يكفي');
check('purchase rejection no stock no invoice',
  JSON.stringify(counts()) === JSON.stringify(before) &&
  eq(drawer(), 1000), JSON.stringify(counts()));
manual('in', 2743, 'عهدة إكمال الشراء');
const bought = call('purchases:complete', buyPayload);
check('same key purchase succeeds stock110 drawer zero',
  eq(drawer(), 0) && bought.receivedQuantity === 110 &&
  eq(bought.due, 0), JSON.stringify(bought));

// 3) مصروف كاش أكبر من الدرج يُرفض، وغير النقدي يعدي.
manual('in', 500, 'عهدة مصروف');
before = counts();
const expKey = key();
expectThrow('expense cash 800 on drawer 500 rejected', () =>
  call('expenses:add', {
    title: 'إيجار', amount: 800, category: 'تشغيل',
    paymentMethod: 'cash', attempt_key: expKey
  }), 'الدرج لا يكفي');
check('expense rejection no partial write',
  JSON.stringify(counts()) === JSON.stringify(before) &&
  eq(drawer(), 500), JSON.stringify(counts()));
const expCard = call('expenses:add', {
  title: 'كهرباء', amount: 800, category: 'تشغيل',
  paymentMethod: 'card', attempt_key: key()
});
check('card expense unaffected drawer 500',
  !!expCard.id && eq(drawer(), 500));
manual('in', 300, 'عهدة إكمال المصروف');
const exp = call('expenses:add', {
  title: 'إيجار', amount: 800, category: 'تشغيل',
  paymentMethod: 'cash', attempt_key: expKey
});
check('same key expense succeeds drawer zero',
  !!exp.id && eq(drawer(), 0));

// 4) تعديل مصروف نقدي بزيادة أكبر من الدرج يُرفض.
manual('in', 100, 'عهدة تعديل');
expectThrow('expense increase beyond drawer rejected', () =>
  call('expenses:update', {
    id: exp.id, title: 'إيجار', amount: 1000,
    category: 'تشغيل', paymentMethod: 'cash',
    reason: 'تصحيح مبلغ'
  }), 'الدرج لا يكفي');
check('expense amount unchanged after rejection',
  eq(one('SELECT amount FROM expenses WHERE id = ?',
    exp.id).amount, 800) && eq(drawer(), 100));
call('expenses:update', {
  id: exp.id, title: 'إيجار', amount: 900,
  category: 'تشغيل', paymentMethod: 'cash',
  reason: 'تصحيح مبلغ'
});
check('expense increase within drawer succeeds to zero',
  eq(one('SELECT amount FROM expenses WHERE id = ?',
    exp.id).amount, 900) && eq(drawer(), 0));

// حد القرش: درج 99.99 ومصروف 100 يُرفض، و0.01 تكمله.
manual('in', 99.99, 'عهدة قرش');
expectThrow('one piaster shortage expense rejected', () =>
  call('expenses:add', {
    title: 'قرش', amount: 100, category: 'تشغيل',
    paymentMethod: 'cash', attempt_key: key()
  }), '0.01');
manual('in', 0.01, 'قرش عهدة');
call('expenses:add', {
  title: 'قرش', amount: 100, category: 'تشغيل',
  paymentMethod: 'cash', attempt_key: key()
});
check('exact drawer equality allowed to zero', eq(drawer(), 0));

console.log('phase155: ' + (checks - failures) + '/' + checks);
if (failures) process.exit(1);
