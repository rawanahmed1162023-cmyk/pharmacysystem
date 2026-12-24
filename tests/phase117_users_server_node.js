'use strict';
// احتواء مالك بوضع قراءة فعلي (بوابة المحاسب).
'use strict';
// المرحلة 113 (داخل 2.19.28): دفعتا التقارير والربح.
// معالجات حقيقية من index.js على قاعدة database.js
// الحقيقية، بأرقام مستقلة بالقرش من أمثلة الجولة:
// بلا-تكلفة (صافي 1,000 منه 400 وتكلفة 360 ← ربح 240)،
// وسيلة شهر بلا بيع ومرتجعها ‎-950، صافي شراء 9,800،
// وملخص وردية بنهاية مستقبلية لا يصفّر اليوم.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase117srv-'));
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
  getVersion: () => '2.19.30-test',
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
const { buildXlsx, parseXlsx, parseXlsxRows, buildZip } =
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
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.setReadOnly = (v) => {' +
  ' sessionReadOnly = v; sessionLicenseTracked = false; };' +
  '\n;__exports.setFrozen = (v) => { writesFrozenReason = v; };');
const call = (channel, ...args) => handlers[channel](null, ...args);


const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-117')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', startedAt: new Date().toISOString()
});
function callSafe(channel, ...args) {
  try { return handlers[channel](null, ...args); }
  catch (error) { return { success: false, message: error.message }; }
}
// كاشير بمنح سابق فوق القالب
const cashier = callSafe('users:create', {
  username: 'cashier', displayName: 'كاشير',
  password: 'CashierPass117!', role: 'morning'
});
check('create cashier', cashier.success === true, JSON.stringify(cashier));
const grant = callSafe('users:setPermissions',
  { id: cashier.id, add: ['reports:view'], remove: [] });
check('prior grant', grant.success === true, JSON.stringify(grant));

// وضع قراءة ترخيص منتهٍ فعلي على الجلسة
__exports.setReadOnly(true);
const createBlocked = callSafe('users:create', {
  username: 'newguy', displayName: 'جديد',
  password: 'CashierPass117!', role: 'morning'
});
check('expired: create refused', createBlocked.success === false,
  JSON.stringify(createBlocked));
const grantBlocked = callSafe('users:setPermissions',
  { id: cashier.id, add: ['reports:view', 'audit:view'], remove: [] });
check('expired: new grant refused', grantBlocked.success === false,
  JSON.stringify(grantBlocked));
// سحب مع بقاء المنح السابق: مسار الواجهة الواقعي
const revoke = callSafe('users:setPermissions', {
  id: cashier.id, add: ['reports:view'], remove: ['sales:create']
});
check('expired: revoke with prior grant passes',
  revoke.success === true, JSON.stringify(revoke));
// تقليص remove منح متنكر: سحب sales+customers قائم،
// وإعادة customers بتقليص القائمة تُرفض منتهيًا
__exports.setReadOnly(false);
callSafe('users:setPermissions', {
  id: cashier.id, add: ['reports:view'],
  remove: ['sales:create', 'customers:view']
});
__exports.setReadOnly(true);
const shrinkRemove = callSafe('users:setPermissions', {
  id: cashier.id, add: ['reports:view'], remove: ['sales:create']
});
check('expired: shrinking remove (grant) refused',
  shrinkRemove.success === false, JSON.stringify(shrinkRemove));
const clearOverride = callSafe('users:setPermissions',
  { id: cashier.id, add: [], remove: [] });
check('expired: clearing override (grant) refused',
  clearOverride.success === false, JSON.stringify(clearOverride));
const reset = callSafe('users:resetPassword',
  { id: cashier.id, newPassword: 'ResetPass117!' });
check('expired: reset passes', reset.success === true,
  JSON.stringify(reset));
const deact = callSafe('users:setActive',
  { id: cashier.id, isActive: false });
check('expired: deactivate passes', deact.success === true,
  JSON.stringify(deact));
const react = callSafe('users:setActive',
  { id: cashier.id, isActive: true });
check('expired: reactivate refused', react.success === false,
  JSON.stringify(react));
const upd = callSafe('users:update',
  { id: cashier.id, displayName: 'اسم جديد', role: 'evening' });
check('expired: update refused', upd.success === false,
  JSON.stringify(upd));

// تجميد استعادة يوقف تغيير الكلمة والاحتواء معًا
__exports.setReadOnly(false);
__exports.setFrozen('استعادة نسخة احتياطية');
const frozenChange = callSafe('auth:changePassword', {
  currentPassword: 'owner-pass-117', newPassword: 'OwnerNew117!'
});
check('frozen: change password refused',
  frozenChange.success === false, JSON.stringify(frozenChange));
const frozenDeact = callSafe('users:setActive',
  { id: cashier.id, isActive: true });
check('frozen: containment refused', frozenDeact.success === false,
  JSON.stringify(frozenDeact));
__exports.setFrozen(null);

console.log('phase117 server: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
