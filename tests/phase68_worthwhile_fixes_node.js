// الجزء الرابع: رؤية التدقيق بلا تنبيهات مالك
'use strict';
// دفعة 2026-12-14 الخادمية: تسوية/تقفيل، مرتجع شراء بوسيلة
// رد، صلاحيات طازجة، تصدير وتسميات، idempotency وذرية
// تدقيق، تقارير وحدود مدخلات، تصدير مجزأ.
// المعالجات الحقيقية من index.js على قاعدة database.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function near(name, actual, expected) {
  check(name, Math.abs(Number(actual) - expected) < 0.005,
    'actual=' + actual + ' expected=' + expected);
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase68-'));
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
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => 'test',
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
const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export({
  type: 'spki', format: 'pem'
});
// Database وثوابت النسخ انتقلت لرأس index.js قبل whenReady
// بين علامتي التهيئة؛ تُستخرج وتُسبق للشريحة الرئيسية.
const backupHeader = sliceBetween(INDEX_JS,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,')
  .replace(
    /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;'
  );
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;' +
  '\n;__exports.getMachineCodes = getMachineCodes;' +
  '\n;__exports.verifyPassword = verifyPassword;' +
  '\n;__exports.shiftControlSettings = shiftControlSettings;' +
  '\n;__exports.BACKUP_CORE_TABLES = BACKUP_CORE_TABLES;' +
  '\n;__exports.EXPORT_TABLES = EXPORT_TABLES;' +
  '\n;__exports.RESTORE_REQUIRED_TABLES = RESTORE_REQUIRED_TABLES;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const count = (table) =>
  one('SELECT COUNT(*) AS c FROM ' + table).c;
const cashboxSum = (direction, source) => Number(one(
  'SELECT COALESCE(SUM(amount),0) AS s FROM cashbox_transactions ' +
  'WHERE direction = ? AND source = ?', direction, source).s);



const periodStart = new Date(Date.now() - 60000).toISOString();
function seedUser(username, displayName, role) {
  const id = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES (?, ?, ?, ?)`).run(
      username, displayName, __exports.hashPassword(username + '-pass'), role
    ).lastInsertRowid);
  return { id, username, display_name: displayName, role,
    permissions_override: null, startedAt: periodStart };
}
const owner = seedUser('owner68', 'المالك', 'owner');
const cashier = seedUser('cashier68', 'الكاشير', 'morning');
const asOwner = () => __exports.setUser({ ...owner });

const asCashier = () => __exports.setUser({ ...cashier });
const audit = (action, entityId) => entityId === undefined
  ? db.prepare('SELECT * FROM audit_log WHERE action=? ORDER BY id DESC').all(action)
  : db.prepare('SELECT * FROM audit_log WHERE action=? AND entity_id=? ORDER BY id DESC').all(action, entityId);

asOwner();
const supplierId = call('suppliers:add', { name: 'مورد 68' }).id;
// علبة تكلفتها 25 وبيعها 20 (تصفية قرب انتهاء)
const medId = call('medicines:add', {
  name: 'دواء 68', barcode: '68001', selling_price: 20, min_stock: 0
}).id;
const purchase = call('purchases:complete', { supplierId, items: [{
  medicineId: medId, batchNumber: 'B68-1', quantity: 100,
  purchasePrice: 25, sellingPrice: 20, expiryDate: '2027-01-01'
}]});
const purchaseItemId = one(
  'SELECT id FROM purchase_items WHERE purchase_id=?', purchase.purchaseId
).id;
const batchQty = () => one(
  'SELECT quantity FROM batches WHERE medicine_id=?', medId).quantity;

asCashier();
expectThrow('cashier below cost refused needs owner', () =>
  call('sales:complete', { items: [{ id: medId, quantity: 1, unit: 'box' }], paidCash: 20 }),
  'للمالك فقط');
check('cashier refusal leaves stock', batchQty() === 100, batchQty());

asOwner();
expectThrow('owner below cost needs confirm', () =>
  call('sales:complete', { items: [{ id: medId, quantity: 1, unit: 'box' }], paidCash: 20 }),
  'BELOW_COST_CONFIRM');
const sale = call('sales:complete', {
  items: [{ id: medId, quantity: 2, unit: 'box' }], paidCash: 40,
  confirmBelowCost: true
});
check('owner confirmed below cost sells', sale.total === 40 && batchQty() === 98);
check('below cost audit logged', audit('sale_below_cost', sale.saleId).length === 1 &&
  audit('sale_below_cost', sale.saleId)[0].details.includes('تكلفة 50.00'),
  JSON.stringify(audit('sale_below_cost', sale.saleId)));

// كاشير بيع فقط (بلا عرض فواتير) يطبع فاتورته
db.prepare('UPDATE users SET permissions_override=? WHERE id=?')
  .run(JSON.stringify({ add: [], remove: ['sales:view', 'sales:return'] }), cashier.id);
asCashier();
const printed = call('sales:getById', sale.saleId);
check('sale-only cashier reads own invoice for print',
  printed && printed.id === sale.saleId && printed.items.length === 1);
check('sale-only cashier reads details',
  call('sales:getDetails', sale.saleId).length === 1);
check('sale-only cashier logs reprint',
  call('sales:logReprint', sale.saleId).success === true);

// مرتجع مشتريات لا يسترد ثمن مباع ولو أعاده جرد
asOwner();
db.prepare('UPDATE batches SET quantity=100 WHERE medicine_id=?').run(medId);
expectThrow('purchase return capped by net sold', () =>
  call('purchases:return', {
    purchaseId: purchase.purchaseId,
    items: [{ purchaseItemId, quantity: 99 }]
  }), 'بيع منها 2');
const pret = call('purchases:return', {
  purchaseId: purchase.purchaseId,
  items: [{ purchaseItemId, quantity: 98 }]
});
check('purchase return up to unsold passes', pret.totalRefund === 2450, pret.totalRefund);

// مجاميع مصروفات من الخادم
call('expenses:add', { title: 'كهرباء', amount: 100, category: 'مرافق' });
call('expenses:add', { title: 'مياه', amount: 50.25, category: 'مرافق' });
const summary = call('expenses:getSummary');
check('expenses summary server totals',
  summary.count === 2 && summary.total === 150.25 &&
  summary.monthTotal === 150.25, JSON.stringify(summary));

// أرضية ساعة: ترخيص منتهٍ لا يحيا بتأخير الساعة (فحص ثابت + إعداد)
db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('clock_floor_ms',?)")
  .run(String(Date.now() + 60000));
check('clock floor stored', Number(one(
  "SELECT value FROM settings WHERE key='clock_floor_ms'").value) > Date.now());

console.log('phase68 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
