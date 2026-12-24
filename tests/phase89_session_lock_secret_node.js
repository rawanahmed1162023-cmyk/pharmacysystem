'use strict';

// المرحلة 89: قفل الشاشة يصفّر الجلسة مهما فشل تدقيق الخروج،
// وكلمة سر تُكتب بالغلط في خانة الاسم لا تُحفظ مكشوفة في
// سجل العمليات ولا في مفتاح قفل الدخول (بصمة SHA-256 فقط)،
// والمفاتيح القديمة بالنص تُرحَّل بلا فقد العدّاد أو القفل.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks += 1;
  if (!condition) {
    failures += 1;
    console.log('FAIL: ' + name +
      (detail !== undefined ? ' :: ' + detail : ''));
  }
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase89-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(
  path.join(realUserData, 'training-mode.flag'), '1'
);

const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || tempDir,
    getVersion: () => 'phase89-test',
    whenReady: () => ({
      then: (cb) => { whenReadyCallback = cb; }
    }),
    on: () => {},
    quit: () => {},
    exit: () => {},
    relaunch: () => {}
  },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {}
  },
  BrowserWindow: function () {
    this.on = () => {};
    this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {};
    this.focus = () => {};
    this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: {
    buildFromTemplate: (template) => template,
    setApplicationMenu: () => {}
  },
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
  appData, 'pharmacysystem-training', 'pharmacy.db'
));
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
function one(sql, ...params) {
  return db.prepare(sql).get(...params);
}
function all(sql, ...params) {
  return db.prepare(sql).all(...params);
}
function lockKey(name) {
  return 'login_lock:' + crypto
    .createHash('sha256')
    .update(name.trim().toLowerCase(), 'utf8').digest('hex');
}

async function main() {
  const secret = 'SecretPass89!';

  // مفاتيح قفل قديمة بالنص المكشوف كما كانت قبل الإصلاح.
  const seed = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ' +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  seed.run('login_lock:' + secret,
    JSON.stringify({ failures: 9, lockedUntil: 0 }));
  seed.run('login_lock:demo',
    JSON.stringify({ failures: 2, lockedUntil: 0 }));
  seed.run('login_lock:pw_verify:1',
    JSON.stringify({ failures: 3, lockedUntil: 0 }));

  // كلمة السر مكتوبة في خانة الاسم: المحاولة العاشرة تقفل.
  const wrong = await call('auth:login', {
    username: secret, password: 'whatever89'
  });
  check('unknown-name login refused', wrong.success === false,
    JSON.stringify(wrong));

  const auditRows = all(
    'SELECT username, action, details FROM audit_log'
  );
  check('secret nowhere in audit log',
    !JSON.stringify(auditRows).includes(secret),
    JSON.stringify(auditRows.slice(-3)));
  const failedRow = auditRows.filter(
    (row) => row.action === 'login_failed').pop();
  check('unknown-name failure audited without typed text',
    Boolean(failedRow) && failedRow.username === null &&
    String(failedRow.details).includes('باسم غير موجود'),
    JSON.stringify(failedRow));

  const settingKeys = all('SELECT key FROM settings')
    .map((row) => row.key);
  check('secret nowhere in settings keys',
    !settingKeys.some((key) => key.includes(secret)),
    settingKeys.filter((k) => k.startsWith('login_lock:')).join(','));
  check('no legacy plaintext lock keys remain',
    !settingKeys.some((key) =>
      key.startsWith('login_lock:') &&
      !/^login_lock:[0-9a-f]{64}$/.test(key)),
    settingKeys.filter((k) => k.startsWith('login_lock:')).join(','));

  const secretLock = one(
    'SELECT value FROM settings WHERE key = ?', lockKey(secret));
  const secretState = secretLock && JSON.parse(secretLock.value);
  check('legacy counter migrated and tenth failure locks',
    secretState && secretState.failures === 10 &&
    secretState.lockedUntil > Date.now(),
    JSON.stringify(secretState));

  const demoLock = one(
    'SELECT value FROM settings WHERE key = ?', lockKey('demo'));
  check('known-name legacy lock migrated with counter kept',
    demoLock && JSON.parse(demoLock.value).failures === 2,
    demoLock && demoLock.value);
  const pwLock = one(
    'SELECT value FROM settings WHERE key = ?',
    lockKey('pw_verify:1'));
  check('pw_verify legacy lock migrated with counter kept',
    pwLock && JSON.parse(pwLock.value).failures === 3,
    pwLock && pwLock.value);

  // محاولة أثناء القفل: تُدقَّق بلا النص المكتوب أيضًا.
  const locked = await call('auth:login', {
    username: secret, password: 'whatever89'
  });
  check('locked unknown-name attempt refused with wait message',
    locked.success === false &&
    String(locked.message).includes('انتظر'),
    JSON.stringify(locked));
  const lockedRow = all(
    'SELECT username, action, details FROM audit_log'
  ).filter((row) => row.action === 'login_locked').pop();
  check('locked attempt audited without typed text',
    Boolean(lockedRow) && lockedRow.username === null &&
    !JSON.stringify(lockedRow).includes(secret),
    JSON.stringify(lockedRow));

  // اسم موجود وكلمة سر غلط: الاسم الحقيقي يظهر في التدقيق.
  const knownWrong = await call('auth:login', {
    username: 'demo', password: 'wrong-password-89'
  });
  check('known-name wrong password refused',
    knownWrong.success === false, JSON.stringify(knownWrong));
  const knownRow = all(
    'SELECT username, action, details FROM audit_log'
  ).filter((row) => row.action === 'login_failed').pop();
  check('known-name failure audited with real username',
    Boolean(knownRow) && knownRow.username === 'demo' &&
    String(knownRow.details).includes('demo'),
    JSON.stringify(knownRow));

  // دخول ناجح يمسح قفل الاسم.
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false,
    JSON.stringify(login));
  check('successful login clears hashed lock',
    !one('SELECT value FROM settings WHERE key = ?',
      lockKey('demo')));

  // قرص ممتلئ عند الخروج: تدقيق الخروج يفشل بمحفّز قاعدة،
  // والجلسة لازم تموت على أي حال.
  db.exec(
    'CREATE TRIGGER phase89_fail_logout_audit ' +
    'BEFORE INSERT ON audit_log ' +
    "WHEN NEW.action = 'logout' " +
    "BEGIN SELECT RAISE(ABORT, 'disk full simulated'); END"
  );
  const logout = await call('auth:logout');
  check('logout succeeds despite audit failure',
    logout && logout.success === true, JSON.stringify(logout));
  const current = await call('auth:getCurrentUser');
  check('session cleared despite audit failure',
    current === null || current === undefined ||
    (current && !current.username),
    JSON.stringify(current));
  const protectedCall = await call('users:list');
  check('protected handler refuses after failed-audit logout',
    protectedCall && protectedCall.success === false &&
    String(protectedCall.message).includes('تسجيل الدخول'),
    JSON.stringify(protectedCall));
  db.exec('DROP TRIGGER phase89_fail_logout_audit');

  // خروج طبيعي بعدها: دخول ثم خروج يتدقق عادي.
  const login2 = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('re-login after lock', login2.success !== false,
    JSON.stringify(login2));
  const logout2 = await call('auth:logout');
  check('normal logout succeeds',
    logout2 && logout2.success === true, JSON.stringify(logout2));
  const logoutRow = all(
    'SELECT username, action FROM audit_log'
  ).filter((row) => row.action === 'logout').pop();
  check('normal logout audited',
    Boolean(logoutRow) && logoutRow.username === 'demo',
    JSON.stringify(logoutRow));

  console.log('phase89 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.log('FAIL: phase89 node crashed :: ' +
    (error && error.stack ? error.stack : error));
  process.exit(1);
});
