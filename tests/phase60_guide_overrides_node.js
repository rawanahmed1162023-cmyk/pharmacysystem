'use strict';
// دفعة 2026-12-14 الخادمية: تسوية/تقفيل، مرتجع شراء بوسيلة
// رد، صلاحيات طازجة، تصدير وتسميات، idempotency وذرية
// تدقيق، تقارير وحدود مدخلات، تصدير مجزأ.
// المعالجات الحقيقية من index.js على قاعدة database.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase60-'));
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
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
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
const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner60', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-60')).lastInsertRowid);
const ownerSession = { id: ownerId, username: 'owner60',
  display_name: 'المالك', role: 'owner',
  permissions_override: null, startedAt: periodStart };
__exports.setUser({ ...ownerSession });

// guide empty
let guide = call('guide:getStatus');
check('guide all false initially',
  Object.values(guide).every(v => v === false), JSON.stringify(guide));

const supplierId = call('suppliers:add', { name: 'مورد 60' }).id;
const medId = call('medicines:add', {
  name: 'بانادول 60', barcode: '60001',
  selling_price: 100, min_stock: 5
}).id;
call('purchases:complete', {
  supplierId,
  items: [{ medicineId: medId, batchNumber: 'B60-1', quantity: 200,
    purchasePrice: 60, sellingPrice: 100, expiryDate: '2028-01-01' }]
});
guide = call('guide:getStatus');
check('guide stock true after purchase', guide.stock === true);
check('guide directory false before import', guide.directory === false);
db.prepare("INSERT INTO audit_log (user_id, username, action, entity, details) VALUES (?, 'owner60', 'medicine_import', 'medicines', 'استيراد أدوية من ملف دليل الأدوية: أُدخل 10')").run(ownerId);
call('settings:update', { pharmacy_name: 'صيدلية 60' });
guide = call('guide:getStatus');
check('guide pharmacy+directory true', guide.pharmacy && guide.directory);

// settings defaults
const settings = call('settings:getAll');
check('shift cap default 5', settings.shift_discount_cap_percent === '5', settings.shift_discount_cap_percent);
check('owner warn default 25', settings.owner_discount_warn_percent === '25');
expectThrow('owner warn >100 refused',
  () => call('settings:update', { owner_discount_warn_percent: '101' }));
expectThrow('owner warn fractional refused',
  () => call('settings:update', { owner_discount_warn_percent: '25.1' }),
  'عددًا صحيحًا');
expectThrow('shift cap fractional refused',
  () => call('settings:update', { shift_discount_cap_percent: '5.5' }),
  'عددًا صحيحًا');

// shift user discount cap 5%
const shiftId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('shift60', 'شيفت', ?, 'morning')`)
  .run(__exports.hashPassword('shift-pass-60')).lastInsertRowid);
__exports.setUser({ id: shiftId, username: 'shift60',
  display_name: 'شيفت', role: 'morning',
  permissions_override: null, startedAt: periodStart });
expectThrow('guide owner only', () => call('guide:getStatus'));
expectThrow('shift discount 6% refused at default 5',
  () => call('sales:complete', {
    items: [{ id: medId, quantity: 1, unit: 'box' }],
    discount: 6, paidCash: 94
  }), 'سقف خصم');
const okSale = call('sales:complete', {
  items: [{ id: medId, quantity: 1, unit: 'box' }],
  discount: 5, paidCash: 95
});
check('shift discount 5% allowed', okSale.saleId > 0);

// owner raises cap -> 6% passes
__exports.setUser({ ...ownerSession });
call('settings:update', { shift_discount_cap_percent: '10' });
__exports.setUser({ id: shiftId, username: 'shift60',
  display_name: 'شيفت', role: 'morning',
  permissions_override: null, startedAt: periodStart });
const ok6 = call('sales:complete', {
  items: [{ id: medId, quantity: 1, unit: 'box' }],
  discount: 6, paidCash: 94
});
check('shift 6% allowed after owner raises cap', ok6.saleId > 0);

// quantity override logging is server-generated from the sale
const qtySale = call('sales:complete', {
  items: [{ id: medId, quantity: 100, unit: 'box' }],
  paidCash: 10000
});
const qLog = one("SELECT * FROM audit_log WHERE action='sale_override_quantity' ORDER BY id DESC LIMIT 1");
check('quantity override logged with user+value+sale',
  qLog && qLog.username === 'shift60' &&
  qLog.entity_id === qtySale.saleId &&
  qLog.details.includes('100'), qLog && qLog.details);
const qtyLogsBefore = one("SELECT COUNT(*) AS c FROM audit_log WHERE action='sale_override_quantity'").c;
call('audit:logOverride', { type: 'x' });
check('client logOverride cannot plant audit',
  one("SELECT COUNT(*) AS c FROM audit_log WHERE action='sale_override_quantity'").c === qtyLogsBefore);

// owner big discount + override in transaction
__exports.setUser({ ...ownerSession });
const bigSale = call('sales:complete', {
  items: [{ id: medId, quantity: 5, unit: 'box' }],
  discount: 200, paidCash: 300
});
const dLog = one("SELECT * FROM audit_log WHERE action='sale_override_discount' ORDER BY id DESC LIMIT 1");
check('owner discount override logged with sale',
  dLog && dLog.entity_id === bigSale.saleId &&
  dLog.username === 'owner60' && dLog.details.includes('200'),
  dLog && dLog.details);
const evilFlagSale = call('sales:complete', {
  items: [{ id: medId, quantity: 1, unit: 'box' }],
  paidCash: 100, confirmedOverrides: [{ type: 'evil' }]
});
check('client confirmedOverrides flag ignored by server',
  !one("SELECT id FROM audit_log WHERE action='sale_override_discount' AND entity_id=?", evilFlagSale.saleId));

// guide completes: users, backup, security, training flag
guide = call('guide:getStatus');
check('guide users true', guide.users === true);
db.prepare("INSERT INTO settings (key,value) VALUES ('first_run_training_entered','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
db.prepare("INSERT INTO audit_log (user_id, username, action, entity, details) VALUES (?, 'owner60', 'backup_create', 'backup', 'نسخة')").run(ownerId);
db.prepare("UPDATE users SET security_question='س؟' WHERE id=?").run(ownerId);
guide = call('guide:getStatus');
check('guide all true when complete',
  Object.values(guide).every(v => v === true), JSON.stringify(guide));

console.log(`phase60-node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
