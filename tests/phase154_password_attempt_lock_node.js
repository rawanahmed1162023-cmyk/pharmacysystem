'use strict';
// المرحلة 154: قفل محاولات كلمة المرور بتصميم المالك
// 2026-12-24 — عداد يومي لكل حساب: 10=5د، 13=15د،
// 16/19/22=30د، 25=حتى اليوم التالي ثم تصفير. انتهاء
// القفل المؤقت لا يصفّر العداد، والحالة محفوظة في
// settings فتصمد عبر إعادة التشغيل.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  } else {
    console.log('ok - ' + name);
  }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase154-'));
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
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || tempDir,
    getVersion: () => 'phase154-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {} },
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
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return {
      success: false,
      message: String(error && error.message ? error.message : error)
    };
  }
}
const one = (sql, ...params) => db.prepare(sql).get(...params);
const lockKey = (name) => 'login_lock:' + crypto
  .createHash('sha256')
  .update(name.trim().toLowerCase(), 'utf8')
  .digest('hex');
function stateFor(name) {
  const row = one('SELECT value FROM settings WHERE key = ?',
    lockKey(name));
  return row ? JSON.parse(row.value) : null;
}
function setState(name, state) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ' +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(lockKey(name), JSON.stringify(state));
}
function localDay(date) {
  return date.getFullYear() + '-' +
    String(date.getMonth() + 1).padStart(2, '0') + '-' +
    String(date.getDate()).padStart(2, '0');
}
function expireLock(name) {
  const state = stateFor(name);
  state.lockedUntil = 1;
  setState(name, state);
}
function lockMinutes(name) {
  const state = stateFor(name);
  return state ? (state.lockedUntil - Date.now()) / 60000 : -1;
}
async function wrongLogin(username, count) {
  let result = null;
  for (let i = 0; i < count; i++) {
    result = await call('auth:login',
      { username, password: 'WrongPass154!' });
  }
  return result;
}

async function main() {
  const ownerLogin = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', ownerLogin.success !== false,
    JSON.stringify(ownerLogin));
  const first = await call('users:create', {
    username: 'lock154a', displayName: 'قفل أول',
    password: 'FirstPass154!', role: 'morning'
  });
  const second = await call('users:create', {
    username: 'lock154b', displayName: 'قفل ثانٍ',
    password: 'SecondPass154!', role: 'evening'
  });
  check('create two accounts',
    first.success === true && second.success === true,
    JSON.stringify({ first, second }));
  const supplier = await call('suppliers:add', {
    name: 'مورد قفل 154', phone: '0100154',
    attempt_key: 'phase154-supplier'
  });
  const medicine = await call('medicines:add', {
    name: 'دواء قفل 154', barcode: 'P154-1', selling_price: 60,
    min_stock: 0, attempt_key: 'phase154-medicine'
  });
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: medicine.id, quantity: 10,
      bonusQuantity: 0, batchNumber: 'B154',
      expiryDate: '2028-06-01', purchasePrice: 40,
      sellingPrice: 60 }],
    notes: '', invoiceNumber: 'P154-INV', paidNow: 400,
    paymentMethod: 'cash', attempt_key: 'phase154-purchase'
  });
  check('seed stock for other-account sale',
    purchase.success === true, JSON.stringify(purchase));
  await call('auth:logout');

  await wrongLogin('lock154a', 9);
  let state = stateFor('lock154a');
  check('9 failures stored for today without lock',
    state.failures === 9 && state.lockedUntil === 0 &&
    state.day === localDay(new Date()), JSON.stringify(state));

  await wrongLogin('LOCK154A', 1);
  state = stateFor('lock154a');
  check('10th failure locks about 5 minutes, case-insensitive',
    state.failures === 10 && lockMinutes('lock154a') > 4.8 &&
    lockMinutes('lock154a') <= 5.05, JSON.stringify(state));
  const correctWhileLocked = await call('auth:login', {
    username: 'lock154a', password: 'FirstPass154!'
  });
  check('correct password refused during 5-minute lock',
    correctWhileLocked.success === false &&
    correctWhileLocked.message.includes('انتظر'),
    JSON.stringify(correctWhileLocked));
  check('attempt during lock does not increase counter',
    stateFor('lock154a').failures === 10);
  await call('auth:login', {
    username: 'lock154a', password: 'FirstPass154!'
  });
  check('locked attempts audited once per lock period',
    one("SELECT COUNT(*) AS c FROM audit_log " +
      "WHERE action = 'login_locked'").c === 1);

  expireLock('lock154a');
  await wrongLogin('lock154a', 2);
  state = stateFor('lock154a');
  check('expired lock does not reset daily counter',
    state.failures === 12 && state.lockedUntil === 0,
    JSON.stringify(state));
  await wrongLogin('lock154a', 1);
  check('13th failure locks about 15 minutes',
    stateFor('lock154a').failures === 13 &&
    lockMinutes('lock154a') > 14.8 &&
    lockMinutes('lock154a') <= 15.05,
    JSON.stringify(stateFor('lock154a')));

  for (const target of [16, 19, 22]) {
    expireLock('lock154a');
    await wrongLogin('lock154a', 3);
    check(target + 'th failure locks about 30 minutes',
      stateFor('lock154a').failures === target &&
      lockMinutes('lock154a') > 29.8 &&
      lockMinutes('lock154a') <= 30.05,
      JSON.stringify(stateFor('lock154a')));
  }

  expireLock('lock154a');
  await wrongLogin('lock154a', 3);
  state = stateFor('lock154a');
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const nextMidnight = new Date(
    tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate()
  ).getTime();
  check('25th failure locks until next local midnight',
    state.failures === 25 &&
    Math.abs(state.lockedUntil - nextMidnight) < 2000,
    JSON.stringify({ state, nextMidnight }));
  const correctAtDailyLimit = await call('auth:login', {
    username: 'lock154a', password: 'FirstPass154!'
  });
  check('correct password refused at daily limit with tomorrow message',
    correctAtDailyLimit.success === false &&
    correctAtDailyLimit.message.includes('بكرة'),
    JSON.stringify(correctAtDailyLimit));

  const otherLogin = await call('auth:login', {
    username: 'lock154b', password: 'SecondPass154!'
  });
  check('other account unaffected by first account daily lock',
    otherLogin.success !== false, JSON.stringify(otherLogin));
  const drawerBeforeSale = one(
    "SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount " +
    "ELSE -amount END),0) AS v FROM cashbox_transactions").v;
  const otherSale = await call('sales:complete', {
    items: [{ id: medicine.id, quantity: 1, unit: 'box' }],
    paidCash: 60, attempt_key: 'phase154-other-sale'
  });
  const drawerAfterSale = one(
    "SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount " +
    "ELSE -amount END),0) AS v FROM cashbox_transactions").v;
  check('other account sells while first is daily-locked',
    Boolean(otherSale.saleId) &&
    Math.abs(drawerAfterSale - drawerBeforeSale - 60) < 0.005 &&
    one('SELECT quantity AS q FROM batches WHERE medicine_id = ?',
      medicine.id).q === 9,
    JSON.stringify({ otherSale, drawerBeforeSale, drawerAfterSale }));

  // محاولات كلمة المرور الحالية داخل الجلسة لها نفس التدرج
  // لكن بعداد مستقل لكل حساب.
  for (let i = 0; i < 10; i++) {
    await call('auth:changePassword', {
      currentPassword: 'WrongCurrent154!',
      newPassword: 'ChangedPass154!'
    });
  }
  const verifyState = stateFor('pw_verify:' + second.id);
  check('current-password 10th failure locks about 5 minutes',
    verifyState.failures === 10 &&
    (verifyState.lockedUntil - Date.now()) / 60000 > 4.8 &&
    (verifyState.lockedUntil - Date.now()) / 60000 <= 5.05,
    JSON.stringify(verifyState));
  const correctCurrentWhileLocked = await call('auth:changePassword', {
    currentPassword: 'SecondPass154!',
    newPassword: 'ChangedPass154!'
  });
  check('correct current password refused during its lock',
    correctCurrentWhileLocked.success === false &&
    correctCurrentWhileLocked.message.includes('انتظر'),
    JSON.stringify(correctCurrentWhileLocked));
  await call('auth:changePassword', {
    currentPassword: 'SecondPass154!',
    newPassword: 'ChangedPass154!'
  });
  check('current-password locked attempts audited once per lock',
    one("SELECT COUNT(*) AS c FROM audit_log " +
      "WHERE action = 'password_verify_locked'").c === 1);
  await call('auth:logout');
  await call('auth:login', { username: 'demo', password: 'demo1234' });
  const resetSecond = await call('users:resetPassword', {
    id: second.id, newPassword: 'ResetSecond154!'
  });
  check('owner reset clears login and current-password locks',
    resetSecond.success === true &&
    stateFor('lock154b') === null &&
    stateFor('pw_verify:' + second.id) === null,
    JSON.stringify(resetSecond));
  await call('auth:logout');

  // محاكاة عبور اليوم: حالة الأمس لا تحبس دخول اليوم حتى
  // لو كان lockedUntil المكتوب فيها في المستقبل.
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  setState('lock154a', {
    failures: 25,
    lockedUntil: Date.now() + 60 * 60 * 1000,
    day: localDay(yesterday)
  });
  const newDayLogin = await call('auth:login', {
    username: 'lock154a', password: 'FirstPass154!'
  });
  check('new day resets daily counter and allows login',
    newDayLogin.success !== false, JSON.stringify(newDayLogin));
  check('successful login clears stored lock state',
    stateFor('lock154a') === null);
  await call('auth:logout');

  // حالة قديمة بلا day تُحفظ ولا تمنح محاولات إضافية.
  setState('lock154b', { failures: 9, lockedUntil: 0 });
  await wrongLogin('lock154b', 1);
  state = stateFor('lock154b');
  check('legacy state without day continues to 10th-failure lock',
    state.failures === 10 && state.day === localDay(new Date()) &&
    lockMinutes('lock154b') > 4.8,
    JSON.stringify(state));

  await wrongLogin('lock154c', 10);
  expireLock('lock154c');
  await wrongLogin('lock154c', 3);
  expireLock('lock154c');
  await wrongLogin('lock154c', 3);
  expireLock('lock154c');
  await wrongLogin('lock154c', 3);
  expireLock('lock154c');
  await wrongLogin('lock154c', 3);
  expireLock('lock154c');
  await wrongLogin('lock154c', 3);
  check('unknown name reaches daily lock before creation',
    stateFor('lock154c').failures === 25);
  await call('auth:login', { username: 'demo', password: 'demo1234' });
  const third = await call('users:create', {
    username: 'lock154c', displayName: 'قفل ثالث',
    password: 'ThirdPass154!', role: 'morning'
  });
  check('creating account clears pre-existing name lock',
    third.success === true && stateFor('lock154c') === null,
    JSON.stringify(third));
  await call('auth:logout');
  const thirdLogin = await call('auth:login', {
    username: 'lock154c', password: 'ThirdPass154!'
  });
  check('new account logs in same day after pre-creation guessing',
    thirdLogin.success !== false, JSON.stringify(thirdLogin));
  await call('auth:logout');

  const audit = one(
    "SELECT COUNT(*) AS c FROM audit_log " +
    "WHERE action IN ('login_failed', 'login_locked', " +
    "'password_verify_failed')");
  check('failed and locked attempts audited', audit.c >= 38,
    JSON.stringify(audit));
  const auditText = db.prepare(
    'SELECT COALESCE(details, \'\') AS details FROM audit_log'
  ).all().map((row) => row.details).join('\n');
  check('audit never contains attempted passwords',
    !auditText.includes('WrongPass154!') &&
    !auditText.includes('WrongCurrent154!') &&
    !auditText.includes('FirstPass154!'));

  console.log('\nphase154: ' + (checks - failures) + '/' + checks);
  db.close();
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
