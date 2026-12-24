'use strict';

// المرحلة 91: نسيان اسم مستخدم المالك مع كلمة السر لا يقفل
// النظام نهائيًا — الاستعادة الناجحة بسؤال الأمان (أو كود
// البائع آخر حل) ترجع اسم المستخدم للواجهة وتمسح قفل الدخول،
// فالدخول بكلمة السر الجديدة يعمل على طول. قبل إثبات الهوية
// الاسم لا يظهر في أي رد.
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase91-'));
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
    getVersion: () => 'phase91-test',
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
function lockKey(name) {
  return 'login_lock:' + crypto
    .createHash('sha256').update(name, 'utf8').digest('hex');
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return 'scrypt:' + salt.toString('hex') + ':' +
    hash.toString('hex');
}

async function main() {
  const owner = one(
    "SELECT id, username FROM users WHERE role = 'owner' " +
    'ORDER BY id ASC LIMIT 1'
  );
  check('training owner exists', Boolean(owner),
    JSON.stringify(owner));
  const username = owner.username;

  // سؤال أمان مضبوط كما يضبطه المالك، وقفل دخول قائم على
  // اسم المالك بعد محاولات فاشلة وهو ناسٍ الاسم وكلمة السر.
  db.prepare(
    'UPDATE users SET security_question = ?, ' +
    'security_answer_hash = ? WHERE id = ?'
  ).run('أول صيدلية اشتغلت فيها؟',
    hashPassword('اجابه سريه طويله'), owner.id);
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ' +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(lockKey(username), JSON.stringify({
    failures: 5,
    lockedUntil: Date.now() + 5 * 60 * 1000
  }));
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ' +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(lockKey('pw_verify:' + owner.id), JSON.stringify({
    failures: 25,
    lockedUntil: Date.now() + 60 * 60 * 1000
  }));

  // قبل إثبات الهوية: السؤال يظهر والاسم لا يظهر.
  const info = await call('auth:getSecurityQuestion');
  check('security question available', info.available === true,
    JSON.stringify(info));
  check('username not revealed before identity proof',
    !JSON.stringify(info).includes(username),
    JSON.stringify(info));

  // الدخول مقفول فعلًا قبل الاستعادة.
  const lockedLogin = await call('auth:login', {
    username, password: 'demo1234'
  });
  check('login locked before recovery',
    lockedLogin.success === false &&
    String(lockedLogin.message).includes('انتظر'),
    JSON.stringify(lockedLogin));

  // إجابة خاطئة: رفض بلا اسم، والقفل باقٍ.
  const wrong = await call('auth:recoverWithSecurityAnswer', {
    answer: 'اجابه غلط تماما',
    newPassword: 'NewOwnerPass91'
  });
  check('wrong answer refused without username',
    wrong.success === false &&
    !JSON.stringify(wrong).includes(username),
    JSON.stringify(wrong));
  check('login lock survives wrong answer',
    Boolean(one('SELECT value FROM settings WHERE key = ?',
      lockKey(username))));

  // إجابة صحيحة: الاسم يرجع وقفل الدخول يتمسح.
  const recovered = await call('auth:recoverWithSecurityAnswer', {
    answer: 'اجابه سريه طويله',
    newPassword: 'NewOwnerPass91'
  });
  check('recovery returns owner username',
    recovered.success === true &&
    recovered.username === username,
    JSON.stringify(recovered));
  check('login lock cleared by recovery',
    !one('SELECT value FROM settings WHERE key = ?',
      lockKey(username)));
  check('current-password lock cleared by recovery',
    !one('SELECT value FROM settings WHERE key = ?',
      lockKey('pw_verify:' + owner.id)));

  // الدخول على طول بالاسم المرجع وكلمة السر الجديدة.
  const login = await call('auth:login', {
    username: recovered.username,
    password: 'NewOwnerPass91'
  });
  check('immediate login with returned username',
    login.success !== false, JSON.stringify(login));
  await call('auth:logout');

  // كود بائع غير صحيح: رفض بلا اسم ولا مساس بالقفل/كلمة السر.
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ' +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(lockKey(username), JSON.stringify({
    failures: 5,
    lockedUntil: Date.now() + 5 * 60 * 1000
  }));
  const badCode = await call('auth:recoverOwnerPassword', {
    code: 'invalid.code',
    newPassword: 'AnotherPass91'
  });
  check('invalid seller code refused without username',
    badCode.success === false &&
    !JSON.stringify(badCode).includes(username),
    JSON.stringify(badCode));
  check('login lock survives invalid seller code',
    Boolean(one('SELECT value FROM settings WHERE key = ?',
      lockKey(username))));

  console.log('phase91 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.log('FAIL: phase91 node crashed :: ' +
    (error && error.stack ? error.stack : error));
  process.exit(1);
});
