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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase130-'));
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
const { buildXlsx, parseXlsx, parseXlsxRows, buildZip, writeXlsxStreaming } =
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
  .run(__exports.hashPassword('owner-pass-130')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', startedAt: new Date().toISOString()
});
function callSafe(channel, ...args) {
  try { return handlers[channel](null, ...args); }
  catch (error) { return { success: false, message: error.message }; }
}
const cashier = callSafe('users:create', {
  username: 'cashier', displayName: 'كاشير', role: 'morning',
  password: 'CashierPass130!'
});
check('create cashier', cashier.success === true, JSON.stringify(cashier));

// قرار 1: الإعدادات للمالك بس ولا تُمنح
const grantSettings = callSafe('users:setPermissions',
  { id: cashier.id, add: ['settings:manage', 'reports:view'], remove: [] });
check('grant attempt accepted minus owner-only',
  grantSettings.success === true, JSON.stringify(grantSettings));
const listed = callSafe('users:list');
const cashierRow = listed.find(u => u.id === cashier.id);
check('settings not in cashier effective permissions',
  !cashierRow.permissions.includes('settings:manage'),
  JSON.stringify(cashierRow.permissions));
check('settings not stored in override add',
  !(cashierRow.permissions_override &&
    cashierRow.permissions_override.add.includes('settings:manage')),
  JSON.stringify(cashierRow.permissions_override));
// منح قديم مكتوب يدويًا في التجاوز يُهمل فعليًا
db.prepare('UPDATE users SET permissions_override = ? WHERE id = ?')
  .run(JSON.stringify({ add: ['settings:manage'], remove: [] }),
    cashier.id);
const listed2 = callSafe('users:list');
check('legacy settings grant ignored effectively',
  !listed2.find(u => u.id === cashier.id)
    .permissions.includes('settings:manage'));
// الكاشير نفسه لا يعدل إعدادًا ولو سقف الخصم
__exports.setUser({
  id: cashier.id, username: 'cashier', display_name: 'كاشير',
  role: 'morning', startedAt: new Date().toISOString()
});
const cashierSettings = callSafe('settings:update',
  { shift_discount_cap_percent: '100' });
check('cashier settings update refused server-side',
  cashierSettings.success === false &&
    /المالك فقط/.test(cashierSettings.message || ''),
  JSON.stringify(cashierSettings));
// المالك يعدل عادي
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', startedAt: new Date().toISOString()
});
const ownerSettings = callSafe('settings:update',
  { shift_discount_cap_percent: '5' });
check('owner settings update passes',
  ownerSettings.shift_discount_cap_percent === '5',
  JSON.stringify(ownerSettings));
// الواجهة: لا خانة إعدادات في محرر الصلاحيات
const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
check('permissions editor has no settings checkbox label',
  !html.includes("'settings:manage': 'إدارة الإعدادات'"));

// قرار 2: ترخيص منتهٍ = عرض وإنقاذ بس
__exports.setReadOnly(true);
const saleBlocked = callSafe('sales:complete', { items: [] });
check('expired: sale refused with renewal message',
  saleBlocked.success === false &&
    /انتهت مدة الترخيص/.test(saleBlocked.message || ''),
  JSON.stringify(saleBlocked));
const settingsBlocked = callSafe('settings:update',
  { pharmacy_name: 'اسم جديد' });
check('expired: settings refused',
  settingsBlocked.success === false, JSON.stringify(settingsBlocked));
const expenseBlocked = callSafe('expenses:add',
  { title: 'x', amount: 10 });
check('expired: expense refused',
  expenseBlocked.success === false, JSON.stringify(expenseBlocked));
const medBlocked = callSafe('medicines:add',
  { name: 'دواء', sale_price: 10 });
check('expired: medicine add refused',
  medBlocked.success === false, JSON.stringify(medBlocked));
// العرض شغال
const medsView = callSafe('medicines:getAll', {});
check('expired: medicines view works', Array.isArray(medsView),
  JSON.stringify(medsView).slice(0, 120));
const settingsView = callSafe('settings:getAll');
check('expired: settings view works',
  settingsView && typeof settingsView === 'object' &&
    !settingsView.message, JSON.stringify(settingsView).slice(0, 120));
const usersView = callSafe('users:list');
check('expired: users view works', Array.isArray(usersView));
// الإنقاذ: نسخ واستعادة وتصدير لا يرفضها حارس القراءة
// (حوار ملغي = وصل للمعالج، لا رفض ترخيص)
(async () => {
  const trainingBlocked = await handlers['training:enter'](null, {})
    .then(() => ({ success: true }))
    .catch(e => ({ success: false, message: e.message }));
  check('expired: training refused',
    trainingBlocked.success === false &&
      /انتهت مدة الترخيص/.test(trainingBlocked.message || ''),
    JSON.stringify(trainingBlocked));
  const backup = await handlers['backup:createManual'](null)
    .catch(e => ({ success: false, message: e.message }));
  check('expired: manual backup reaches dialog (canceled)',
    backup && backup.canceled === true, JSON.stringify(backup));
  const restore = await handlers['backup:restore'](null)
    .catch(e => ({ success: false, message: e.message }));
  check('expired: restore reaches dialog (canceled)',
    restore && restore.canceled === true, JSON.stringify(restore));
  const exp = await handlers['data:exportAll'](null, 'xlsx')
    .catch(e => ({ success: false, message: e.message }));
  check('expired: export reaches dialog (canceled)',
    exp && exp.canceled === true, JSON.stringify(exp));
  // احتواء موظف مشي = إنقاذ
  const deact = callSafe('users:setActive',
    { id: cashier.id, isActive: false });
  check('expired: containment deactivate passes',
    deact.success === true, JSON.stringify(deact));
  const react = callSafe('users:setActive',
    { id: cashier.id, isActive: true });
  check('expired: reactivate refused',
    react.success === false, JSON.stringify(react));
  console.log('phase130: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})();
