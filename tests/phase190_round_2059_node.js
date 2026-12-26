'use strict';
// جولة 2026-12-25 18:39: مطبوع/تفاصيل الافتتاحي يجمعان
// بنودهما، تسمية medicines:view، حراس badInput والفاصلة.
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase190-'));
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
  getVersion: () => '2.14.11-test',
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
const { buildXlsx, parseXlsx, parseXlsxRows } = require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const Database = require('better-sqlite3');
const { spawn } = require('child_process');
const preSlice = sliceBetween(
  INDEX_JS, 'const BACKUP_CORE_TABLES', 'app.whenReady()');
const combined = (preSlice + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;' +
  '\n;__exports.inspectBackupFile = inspectBackupFile;' +
  '\n;__exports.createRestoreSnapshot = createRestoreSnapshot;' +
  '\n;__exports.financialSnapshot = financialSnapshot;' +
  '\n;__exports.lastPositivePurchasePrices = lastPositivePurchasePrices;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-190')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});

// جولة 2026-12-25 20:29: إجمالي بند شراء مختوم لا يتحرك
// مع مجمع التشغيلة، ملخص وردية لا يعزل راتبًا للكاشير،
// فحص لقطة استعادة بالوليدة بالهوية المالية مرة واحدة.
(async () => {
const drawer = () => {
  const r = one(`SELECT COALESCE(SUM(CASE WHEN direction='in'
    THEN ROUND(amount*100) ELSE -ROUND(amount*100) END),0) AS c
    FROM cashbox_transactions`);
  return r.c;
};
// سيناريو فريق الفلوس: درج 400 + رد كاش 200 عن مصروف
// فيزا 1,000 عُدّل 800، ثم خروج 600 فيفرغ الدرج.
call('treasury:addManual', { direction: 'in', amount: 400,
  notes: 'بيع كاش 8 علب', attempt_key: 'phase190-in400' });
const exp1 = call('expenses:add', { title: 'صيانة', amount: 1000,
  category: 'صيانة', payment_method: 'card' });
const exp1Id = exp1.id || exp1.expenseId ||
  one('SELECT MAX(id) AS id FROM expenses').id;
call('expenses:update', { id: exp1Id, title: 'صيانة', amount: 800,
  category: 'صيانة', notes: '', payment_method: 'card',
  cashActuallyMoved: true, reason: 'رد جزئي كاش 200' });
check('drawer 600 after cash refund diff', drawer() === 60000,
  String(drawer()));
call('treasury:addManual', { direction: 'out', amount: 600,
  notes: 'سداد مورد', attempt_key: 'phase190-out600' });
check('drawer zero before delete', drawer() === 0, String(drawer()));
expectThrow('delete noncash expense reversal guarded', () =>
  call('expenses:delete', { id: exp1Id,
    reason: 'مكرر التسجيل', cashActuallyMoved: false }),
  'الدرج لا يكفي');
check('expense survives guarded delete',
  !!one('SELECT id FROM expenses WHERE id = ?', exp1Id));
check('drawer still zero after refused delete',
  drawer() === 0, String(drawer()));
call('treasury:addManual', { direction: 'in', amount: 200,
  notes: 'دخول مال', attempt_key: 'phase190-in200' });
call('expenses:delete', { id: exp1Id, reason: 'مكرر التسجيل',
  cashActuallyMoved: false });
check('delete allowed when drawer covers, back to zero',
  drawer() === 0 && !one(
    'SELECT id FROM expenses WHERE id = ?', exp1Id),
  String(drawer()));
// تغيير وسيلة غير نقدي لغير نقدي بعد فرق كاش
const exp2 = call('expenses:add', { title: 'خدمة', amount: 500,
  category: 'خدمات', payment_method: 'card' });
const exp2Id = exp2.id || exp2.expenseId ||
  one('SELECT MAX(id) AS id FROM expenses').id;
call('expenses:update', { id: exp2Id, title: 'خدمة', amount: 400,
  category: 'خدمات', notes: '', payment_method: 'card',
  cashActuallyMoved: true, reason: 'رد كاش 100' });
check('drawer 100 after second refund', drawer() === 10000,
  String(drawer()));
call('treasury:addManual', { direction: 'out', amount: 100,
  notes: 'خروج', attempt_key: 'phase190-out100' });
expectThrow('card-to-wallet reversal guarded', () =>
  call('expenses:update', { id: exp2Id, title: 'خدمة',
    amount: 400, category: 'خدمات', notes: '',
    payment_method: 'wallet', recipientNumber: '01001234567',
    reason: 'تصحيح وسيلة' }), 'الدرج لا يكفي');
check('method unchanged after refused update',
  one('SELECT payment_method AS m FROM expenses WHERE id = ?',
    exp2Id).m === 'card');
check('drawer zero, never negative', drawer() === 0,
  String(drawer()));

// بوابة كريم: عكس بمنفذين صافيه داخل لا يُرفض بدرج صفر
call('treasury:addManual', { direction: 'in', amount: 1000,
  notes: 'درج ألف', attempt_key: 'phase190-in1000' });
const exp3 = call('expenses:add', { title: 'مصروف ورديتين',
  amount: 1000, category: 'تشغيل', payment_method: 'cash' });
const exp3Id = exp3.id || exp3.expenseId ||
  one('SELECT MAX(id) AS id FROM expenses').id;
check('drawer zero after cash expense 1000', drawer() === 0,
  String(drawer()));
const owner2Id = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner2', 'منفذ ثانٍ', ?, 'owner')`)
  .run(__exports.hashPassword('owner2-pass-190')).lastInsertRowid);
__exports.setUser({ id: owner2Id, username: 'owner2',
  display_name: 'منفذ ثانٍ', role: 'owner',
  permissions_override: null,
  startedAt: new Date().toISOString() });
call('expenses:update', { id: exp3Id, title: 'مصروف ورديتين',
  amount: 800, category: 'تشغيل', notes: '',
  payment_method: 'cash', reason: 'رد 200 كاش' });
__exports.setUser({ id: ownerId, username: 'owner',
  display_name: 'المالك', role: 'owner',
  permissions_override: null,
  startedAt: new Date().toISOString() });
check('drawer 200 after second executor refund',
  drawer() === 20000, String(drawer()));
call('treasury:addManual', { direction: 'out', amount: 200,
  notes: 'سداد', attempt_key: 'phase190-out200b' });
call('expenses:delete', { id: exp3Id, reason: 'تصحيح تسجيل',
  cashActuallyMoved: false });
check('two-executor net-in reversal passes, drawer 800',
  drawer() === 80000, String(drawer()));
call('treasury:addManual', { direction: 'out', amount: 800,
  notes: 'تصفير للاختبار التالي',
  attempt_key: 'phase190-out800' });

// آخر سعر شراء تجميعي: آخر موجب لا صفر أخير
const sup = call('suppliers:add', { name: 'مورد 190' }).id;
const med = call('medicines:add', { name: 'Med190',
  selling_price: 50, min_stock: 0 }).id;
call('treasury:addManual', { direction: 'in', amount: 100000,
  notes: 'عهدة', attempt_key: 'phase190-cash' });
call('purchases:complete', { supplierId: sup,
  invoiceNumber: 'P190a', paidNow: 0,
  attempt_key: 'phase190-p1', items: [{ medicineId: med,
    quantity: 100, bonusQuantity: 0, batchNumber: 'B190a',
    expiryDate: '2028-06-01', purchasePrice: 37.43,
    sellingPrice: 50 }] });
call('purchases:complete', { supplierId: sup,
  invoiceNumber: 'P190b', paidNow: 0,
  attempt_key: 'phase190-p2', items: [{ medicineId: med,
    quantity: 50, bonusQuantity: 0, batchNumber: 'B190b',
    expiryDate: '2028-07-01', purchasePrice: 40.10,
    sellingPrice: 50 }] });
const prices = __exports.lastPositivePurchasePrices(db);
check('last positive purchase price 40.10',
  prices.get(med) === 40.1, JSON.stringify([...prices]));

// لقطة مالية: مستحقات موردين بعد تجميع حسب المورد
const tables = db.prepare(
  "SELECT name FROM sqlite_master WHERE type='table'")
  .all().map(r => r.name);
const snap = __exports.financialSnapshot(
  db, tables, new Date().toISOString());
check('payables = 3743 + 2005 = 574800 cents',
  snap.payables_cents === 574800 ||
  snap.supplier_payables_cents === 574800 ||
  snap.payablesCents === 574800,
  JSON.stringify(snap));

// نصي: هوية طرف الافتتاحي + نافذة طوارئ
check('opening empty option supplier',
  INDEX_HTML.includes("empty.textContent = 'اختر المورد'"));
check('opening empty option customer',
  INDEX_HTML.includes("empty.textContent = 'اختر العميل'"));
check('opening preserves previous selection',
  INDEX_HTML.includes('const previous = select.value;'));
check('opening confirm names party',
  INDEX_HTML.includes('تسجيل رصيد افتتاحي') &&
  INDEX_HTML.includes('partyLabel'));
check('emergency startup window before install',
  INDEX_JS.includes('await openStartupWindow();\n      try {\n' +
    '        installEmergencySnapshot('));
console.log('\nphase190: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
