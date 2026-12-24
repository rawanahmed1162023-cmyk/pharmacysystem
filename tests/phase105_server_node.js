'use strict';
// المرحلة 105: خادم — تدقيق إعادة الطباعة (حساب مرتجع
// وحده، أول طبعة شراء ليست إعادة)، مهلة الطبعة
// المعلقة، فتح الدليل، وختم user_version = 5.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase105-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let openedGuide = null;
const shell = {
  openPath: async (p) => { openedGuide = p; return ''; }
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 }),
  showMessageBoxSync: () => 0,
  showOpenDialogSync: () => null
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.28-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain, dialog, shell,
  BrowserWindow: function () {},
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t }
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
const { buildXlsx, parseXlsx, parseXlsxRows } =
  require(path.join(REPO, 'xlsx.js'));
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .split('path.join(__dirname,').join('path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.SHIFT_PERMISSIONS = SHIFT_PERMISSIONS;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

(async () => {
  check('user_version stamped 5',
    db.pragma('user_version', { simple: true }) === 5);

  const ownerId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES ('owner105', 'المالك', ?, 'owner')`)
    .run(__exports.hashPassword('owner-pass-105')).lastInsertRowid);
  const ownerSession = {
    id: ownerId, username: 'owner105', display_name: 'المالك',
    role: 'owner', permissions_override: null,
    startedAt: new Date().toISOString()
  };
  __exports.setUser({ ...ownerSession });
  const supplierId = call('suppliers:add', { name: 'مورد 105' }).id;
  const medId = call('medicines:add', {
    name: 'Med 105', barcode: '105001',
    selling_price: 100, min_stock: 0
  }).id;
  const purchase = call('purchases:complete', {
    supplierId,
    items: [{ medicineId: medId, batchNumber: 'B105-1',
      quantity: 20, purchasePrice: 60, sellingPrice: 100,
      expiryDate: '2028-01-01' }],
    paidNow: 1200, paymentMethod: 'cash'
  });
  const purchaseId = purchase.purchaseId || purchase.id;
  check('purchase created', purchaseId > 0, JSON.stringify(purchase));
  const sale = call('sales:complete', {
    items: [{ id: medId, quantity: 1, unit: 'box' }],
    paidCash: 100
  });
  check('sale created', sale.saleId > 0, JSON.stringify(sale));

  // أول طبعة شراء: printed_before كاذب، وتُسجل «طباعة»
  let details = call('purchases:getDetails', purchaseId);
  check('purchase not printed before',
    details.purchase.printed_before === false);
  let res = call('print:logReprint',
    { kind: 'purchase', id: purchaseId });
  check('first purchase print is firstPrint',
    res.firstPrint === true, JSON.stringify(res));
  check('first purchase audit is purchase_print only',
    one("SELECT COUNT(*) AS c FROM audit_log WHERE " +
      "action='purchase_print' AND entity_id=?", purchaseId).c === 1 &&
    one("SELECT COUNT(*) AS c FROM audit_log WHERE " +
      "action='purchase_reprint' AND entity_id=?", purchaseId).c === 0);
  details = call('purchases:getDetails', purchaseId);
  check('purchase printed_before after first',
    details.purchase.printed_before === true);
  res = call('print:logReprint', { kind: 'purchase', id: purchaseId });
  check('second purchase print is reprint',
    res.firstPrint === false &&
    one("SELECT COUNT(*) AS c FROM audit_log WHERE " +
      "action='purchase_reprint' AND entity_id=?", purchaseId).c === 1);

  // حساب sales:return وحده يعيد طباعة فاتورة بيع بتدقيق سليم
  const returnUserId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role,
      permissions_override)
    VALUES ('return105', 'مرتجع فقط', ?, 'morning', ?)`)
    .run(__exports.hashPassword('return-pass-105'),
      JSON.stringify({
        add: [],
        remove: __exports.SHIFT_PERMISSIONS
          .filter(p => p !== 'sales:return')
      })).lastInsertRowid);
  __exports.setUser({
    id: returnUserId, username: 'return105',
    display_name: 'مرتجع فقط', role: 'morning',
    startedAt: new Date().toISOString()
  });
  res = call('print:logReprint', { kind: 'sale', id: sale.saleId });
  check('return-only reprint audited ok', res.success === true);
  const auditRow = one(
    "SELECT username FROM audit_log WHERE action='sale_reprint' " +
    'AND entity_id=? ORDER BY id DESC LIMIT 1', sale.saleId);
  check('reprint audit names return-only user',
    auditRow && auditRow.username === 'return105',
    JSON.stringify(auditRow));
  // وبلا صلاحية أصلًا يُرفض التدقيق (فلا ورقة)
  db.prepare(
    'UPDATE users SET permissions_override = ? WHERE id = ?'
  ).run(JSON.stringify({
    add: [], remove: __exports.SHIFT_PERMISSIONS
  }), returnUserId);
  let refused = false;
  try {
    call('print:logReprint', { kind: 'sale', id: sale.saleId });
  } catch (error) {
    refused = String(error.message).includes('صلاحية');
  }
  check('no-permission reprint audit refused', refused);

  // فتح الدليل من داخل البرنامج
  __exports.setUser({ ...ownerSession });
  res = await call('guide:open');
  check('guide opens bundled USER_GUIDE.md',
    res.success === true && openedGuide &&
    openedGuide.endsWith('USER_GUIDE.md') &&
    fs.existsSync(openedGuide), String(openedGuide));

  // مهلة طبعة معلقة: لا رد من الطابعة -> خطأ مهلة
  const realSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms, ...args) =>
    realSetTimeout(fn, ms === 30000 ? 5 : ms, ...args);
  try {
    let timeoutError = null;
    try {
      await handlers['print:direct'](
        { sender: { print: () => { /* معلقة */ } } },
        { deviceName: 'طابعة معلقة', heightMicrons: 100000 }
      );
    } catch (error) {
      timeoutError = error;
    }
    check('pending print times out with Arabic error',
      timeoutError &&
      timeoutError.message.includes('لم ترد خلال 30 ثانية'),
      timeoutError && timeoutError.message);
  } finally {
    global.setTimeout = realSetTimeout;
  }
  // وبعد المهلة الحارس تحرر: طبعة تالية تنجح
  res = await handlers['print:direct'](
    { sender: { print: (opts, cb) => cb(true) } },
    { deviceName: 'طابعة سليمة', heightMicrons: 100000 }
  );
  check('print guard released after timeout',
    res.success === true, JSON.stringify(res));

  console.log(`phase105-server: ${checks - failures}/${checks}`);
  process.exit(failures ? 1 : 0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
