'use strict';
// المرحلة 117: دفعة المستخدمين — فرادة بلا حساسية حالة
// أحرف وقفل موحّد، رفض كلمة المسافات، إعادة تعيين تفك
// القفل، حفظ بلا تغيير بلا تدقيق، تدقيق صلاحيات بالعربي.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + ' :: ' + detail); }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase117-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => 'phase117-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false; this.restore = () => {};
    this.focus = () => {}; this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} },
  shell: { openPath: async () => '' }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();
const Database = require('better-sqlite3');
const db = new Database(path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db'));
db.pragma('journal_mode = WAL');
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) {
    return { success: false,
      message: String(error && error.message ? error.message : error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
const lockKey = (name) => 'login_lock:' + crypto
  .createHash('sha256')
  .update(name.trim().toLowerCase(), 'utf8').digest('hex');

async function main() {
  const login = await call('auth:login',
    { username: 'DEMO', password: 'demo1234' });
  check('owner login case-insensitive', login.success !== false,
    JSON.stringify(login));
  check('labels say consequence',
    login.permission_labels &&
    login.permission_labels['sales:create'].includes('تقفيل الوردية') &&
    login.permission_labels['training:enter'].includes('يعيد تشغيل'),
    JSON.stringify(login.permission_labels));

  const created = await call('users:create', {
    username: 'ahmed', displayName: 'أحمد صباحي',
    password: 'CashierPass117!', role: 'morning'
  });
  check('create ahmed', created.success === true, JSON.stringify(created));
  const twin = await call('users:create', {
    username: 'Ahmed', displayName: 'أحمد ثانٍ',
    password: 'TwinPass117!', role: 'evening'
  });
  check('case twin refused', twin.success === false &&
    twin.message.includes('حالة الأحرف'), JSON.stringify(twin));
  check('one ahmed row only',
    one("SELECT COUNT(*) c FROM users WHERE LOWER(username)='ahmed'").c === 1);

  const spaces = await call('users:create', {
    username: 'spaces', displayName: 'مسافات',
    password: '        ', role: 'morning'
  });
  check('spaces-only password refused', spaces.success === false &&
    spaces.message.includes('مسافات فقط'), JSON.stringify(spaces));

  // قفل موحّد: 10 غلطات بحالات أحرف مختلفة تقفل الاسم كله
  await call('auth:logout');
  for (const name of ['ahmed', 'Ahmed', 'AHMED', 'aHmed', 'ahmed',
      'Ahmed', 'AHMED', 'aHmed', 'ahmed', 'Ahmed']) {
    await call('auth:login', { username: name, password: 'wrong-117' });
  }
  const locked = await call('auth:login',
    { username: 'Ahmed', password: 'CashierPass117!' });
  check('unified lock blocks correct password',
    locked.success === false && locked.message.includes('انتظر'),
    JSON.stringify(locked));
  check('single normalized lock key',
    Boolean(one('SELECT value FROM settings WHERE key = ?',
      lockKey('ahmed'))));

  // إعادة التعيين تفك القفل
  await call('auth:login', { username: 'demo', password: 'demo1234' });
  const ahmedId = created.id;
  const resetSpaces = await call('users:resetPassword',
    { id: ahmedId, newPassword: '         ' });
  check('reset spaces refused', resetSpaces.success === false,
    JSON.stringify(resetSpaces));
  const reset = await call('users:resetPassword',
    { id: ahmedId, newPassword: 'NewCashier117!' });
  check('reset ok', reset.success === true, JSON.stringify(reset));
  check('reset cleared lock',
    !one('SELECT value FROM settings WHERE key = ?', lockKey('ahmed')));
  await call('auth:logout');
  const relogin = await call('auth:login',
    { username: 'AHMED', password: 'NewCashier117!' });
  check('login after reset any case', relogin.success !== false,
    JSON.stringify(relogin));
  const changeSpaces = await call('auth:changePassword', {
    currentPassword: 'NewCashier117!', newPassword: '        '
  });
  check('change to spaces refused', changeSpaces.success === false,
    JSON.stringify(changeSpaces));

  await call('auth:logout');
  await call('auth:login', { username: 'demo', password: 'demo1234' });

  // حفظ بلا تغيير: لا تدقيق جديد
  const auditCount = () =>
    one('SELECT COUNT(*) c FROM audit_log').c;
  let before = auditCount();
  const updSame = await call('users:update', {
    id: ahmedId, displayName: 'أحمد صباحي', role: 'morning'
  });
  check('update unchanged', updSame.unchanged === true &&
    auditCount() === before, JSON.stringify(updSame));
  const upd = await call('users:update', {
    id: ahmedId, displayName: 'أحمد مسائي', role: 'evening'
  });
  check('update real', upd.success === true && !upd.unchanged,
    JSON.stringify(upd));

  const perm = await call('users:setPermissions',
    { id: ahmedId, add: ['reports:view'], remove: [],
      salaryVisibilityAcknowledged: true });
  check('permissions add', perm.success === true, JSON.stringify(perm));
  const permAudit = one(
    "SELECT details FROM audit_log WHERE action='user_permissions_update' ORDER BY id DESC LIMIT 1");
  check('permissions audit Arabic labels',
    permAudit && permAudit.details.includes('عرض التقارير') &&
    !permAudit.details.includes('reports:view'),
    permAudit && permAudit.details);
  before = auditCount();
  const permSame = await call('users:setPermissions',
    { id: ahmedId, add: ['reports:view'], remove: [],
      salaryVisibilityAcknowledged: true });
  check('permissions unchanged no audit',
    permSame.unchanged === true && auditCount() === before,
    JSON.stringify(permSame));
  const permRemove = await call('users:setPermissions',
    { id: ahmedId, add: [], remove: ['sales:create'] });
  check('permissions remove-only', permRemove.success === true,
    JSON.stringify(permRemove));

  const deact = await call('users:setActive',
    { id: ahmedId, isActive: false });
  check('deactivate', deact.success === true, JSON.stringify(deact));
  await call('auth:logout');
  const disabledLogin = await call('auth:login',
    { username: 'Ahmed', password: 'NewCashier117!' });
  check('disabled twin cannot login any case',
    disabledLogin.success === false &&
    disabledLogin.message.includes('معطّل'),
    JSON.stringify(disabledLogin));

  console.log('phase117 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
