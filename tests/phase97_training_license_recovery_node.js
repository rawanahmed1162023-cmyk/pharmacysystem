'use strict';
// المرحلة 97 (داخل 2.19.28): دفعات التدريب والترخيص
// والاستعادة والاسترداد وقفل الخمول — معالجات حقيقية
// من index.js على قاعدة database.js الحقيقية، ومفتاح
// ترخيص تجريبي يوقّع مفاتيح الاختبار بدل مفتاح الإنتاج.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
// رأس index.js يستورد spawn/execFileSync من child_process
// خارج الشرائح المستخرجة (فحص النسخة في عملية منفصلة)؛
// الحزام يوفرهما بنفس الاسم حتى تعمل الدوال الحقيقية.
const { execFileSync, spawn } = require('child_process');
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
async function expectThrowAsync(name, fn, part) {
  try { await fn(); } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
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
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase97-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let dialogOpenPath = null;
let messageBoxResponse = 0;
let messageBoxSyncResponse = 0;
let lastSyncBox = null;
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => (dialogOpenPath
    ? { canceled: false, filePaths: [dialogOpenPath] }
    : { canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: messageBoxResponse }),
  showMessageBoxSync: (options) => {
    lastSyncBox = options;
    return messageBoxSyncResponse;
  }
};
let relaunchCount = 0, exitCount = 0, quitCount = 0;
let lastSetPath = null;
const app = {
  getPath: () => tempDir,
  setPath: (name, value) => { lastSetPath = [name, value]; },
  getVersion: () => '2.19.28-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => { relaunchCount++; },
  quit: () => { quitCount++; },
  exit: () => { exitCount++; }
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
let rendererPurchaseCartCount = 0;
let rendererStashedCartCount = 0;
let rendererCartIdentity = '';
let TRAINING_MODE = false;
let TRAINING_FLAG_STALE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH =
  path.join(tempDir, 'training-pharmacy-name.txt');
const TRAINING_PRINTER_PATH =
  path.join(tempDir, 'training-receipt-printer.txt');
const { buildXlsx, parseXlsx, parseXlsxRows } =
  require(path.join(REPO, 'xlsx.js'));
function clearTrainingSidecars() {
  for (const sidecar of [TRAINING_NAME_PATH, TRAINING_PRINTER_PATH]) {
    try { fs.unlinkSync(sidecar); } catch (e) { /* غائب */ }
  }
}

// زوج مفاتيح تجريبي يحل محل مفتاح الإنتاج العام داخل
// الشريحة المقيّمة فقط، فتوقّع البطارية مفاتيحها بنفسها.
const testKeys = crypto.generateKeyPairSync('ed25519');
const testPublicPem = testKeys.publicKey.export({
  type: 'spki', format: 'pem'
});
function signPayload(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
    .toString('base64url');
  const signature = crypto.sign(
    null, Buffer.from(body, 'utf8'), testKeys.privateKey
  ).toString('base64url');
  return body + '.' + signature;
}

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const backupHeader = sliceBetween(INDEX_JS,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,')
  .replace(
    /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = ' +
      JSON.stringify(testPublicPem) + ';'
  );
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.setCartCount = (n) => { rendererCartCount = n; };' +
  '\n;__exports.setTrainingMode = (v) => { TRAINING_MODE = v; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.isCommonSecret = isCommonSecret;' +
  '\n;__exports.validateUserFields = validateUserFields;' +
  '\n;__exports.validateSecurityQuestionFields =' +
  ' validateSecurityQuestionFields;' +
  '\n;__exports.pickMergedLicenseKey = pickMergedLicenseKey;' +
  '\n;__exports.mergeRestoreGuardsIntoSnapshot =' +
  ' mergeRestoreGuardsIntoSnapshot;' +
  '\n;__exports.readRestoreGuardsFromFile =' +
  ' readRestoreGuardsFromFile;' +
  '\n;__exports.syncTrainingPrinter = syncTrainingPrinter;' +
  '\n;__exports.writeFileAtomic = writeFileAtomic;' +
  '\n;__exports.Database = Database;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const setSetting = (key, value) => db.prepare(
  'INSERT INTO settings (key, value) VALUES (?, ?) ' +
  'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
).run(key, value);
const getSetting = (key) => {
  const row = one('SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : null;
};

(async () => {
  const ownerPassword = 'owner-strong-97';
  const ownerId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES ('owner', 'المالك', ?, 'owner')`)
    .run(__exports.hashPassword(ownerPassword)).lastInsertRowid);
  const cashierId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES ('cashier', 'كاشير', ?, 'morning')`)
    .run(__exports.hashPassword('cashier-strong-97')).lastInsertRowid);
  const ownerSession = {
    id: ownerId, username: 'owner', display_name: 'المالك',
    role: 'owner', permissions_override: null,
    startedAt: new Date().toISOString()
  };
  __exports.setUser(ownerSession);
  setSetting('pharmacy_name', 'صيدلية الاختبار الحقيقية');
  setSetting('receipt_printer', 'POS-80-REAL');


  // ترخيص تجريبي مفعّل من البداية: بوابة الاستعادة
  // بسؤال الأمان تشترطه كالدخول.
  const status0 = call('license:getStatus');
  const machine = status0.machineCode;
  check('machine code present', !!machine, JSON.stringify(status0));
  const yearMs = 365 * 24 * 60 * 60 * 1000;
  const licenseKey = (expiresInYears, machineCode) => signPayload({
    v: 1,
    machine: machineCode || machine,
    name: 'صيدلية الاختبار',
    issuedAt: new Date().toISOString(),
    expiresAt: expiresInYears === null
      ? null
      : new Date(Date.now() + expiresInYears * yearMs).toISOString()
  });
  const key1y = licenseKey(1);
  const key5y = licenseKey(5);
  const keyPermanent = licenseKey(null);
  const keyOtherMachine = licenseKey(10, 'AAAAA-BBBBB-CCCCC-DDDDD');
  const keyExpired = signPayload({
    v: 1, machine, name: 'صيدلية الاختبار',
    issuedAt: new Date(Date.now() - 2 * yearMs).toISOString(),
    expiresAt: new Date(Date.now() - yearMs).toISOString()
  });
  const activated = call('license:activate', { key: key5y });
  check('renewal key activates inside program',
    activated.licensed === true);

  // ===== دفعة 4: كلمات وإجابات شائعة =====
  for (const weak of [
    '12345678', '١٢٣٤٥٦٧٨', 'Password123', '87654321',
    'aaaaaaaa', '11111111', 'abcdefgh', 'demo1234',
    'bershama', 'qwerty123'
  ]) {
    check('common secret rejected: ' + weak,
      __exports.isCommonSecret(weak) === true);
  }
  for (const strong of [
    'nour-el-hoda-9', 'saba7-el-kheir!', 'mama2024x',
    'correct horse 7'
  ]) {
    check('strong secret accepted: ' + strong,
      __exports.isCommonSecret(strong) === false);
  }
  expectThrow('validateUserFields common password',
    () => __exports.validateUserFields({
      username: 'shift2', displayName: 'وردية',
      password: '12345678'
    }), 'شائعة');
  expectThrow('validateUserFields password equals username',
    () => __exports.validateUserFields({
      username: 'mahmoud99', displayName: 'محمود',
      password: 'Mahmoud99'
    }), 'شائعة');
  expectThrow('security answer common rejected',
    () => __exports.validateSecurityQuestionFields({
      securityQuestion: 'أول صيدلية اشتغلت فيها؟',
      securityAnswer: '12345678'
    }, true), 'شائعة');
  expectThrow('users:create common password',
    () => call('users:create', {
      username: 'shift3', displayName: 'وردية 3',
      password: 'password123', role: 'morning'
    }), 'شائعة');
  expectThrow('changePassword common before current check',
    () => call('auth:changePassword', {
      currentPassword: 'wrong-current', newPassword: '12345678'
    }), 'شائعة');
  expectThrow('resetPassword common rejected',
    () => call('users:resetPassword', {
      id: cashierId, newPassword: '87654321'
    }), 'شائعة');
  const cashierAfter = one(
    'SELECT password_hash FROM users WHERE id = ?', cashierId);
  check('reset rejection kept old password hash',
    cashierAfter.password_hash.length > 20);

  // سؤال أمان ثم استعادة: كلمة شائعة لا تستهلك محاولة.
  call('auth:setSecurityQuestion', {
    securityQuestion: 'أول صيدلية اشتغلت فيها؟',
    securityAnswer: 'صيدلية النور القديمة',
    currentPassword: ownerPassword
  });
  expectThrow('security recovery common new password',
    () => call('auth:recoverWithSecurityAnswer', {
      answer: 'صيدلية النور القديمة', newPassword: '12345678'
    }), 'شائعة');
  const failuresAfterCommon = one(
    'SELECT security_recovery_failures AS f FROM users WHERE id = ?',
    ownerId).f;
  check('common password consumed no answer attempt',
    Number(failuresAfterCommon) === 0,
    'failures=' + failuresAfterCommon);
  const secRecovered = call('auth:recoverWithSecurityAnswer', {
    answer: 'صيدلية النور القديمة',
    newPassword: 'owner-new-strong-97'
  });
  check('security recovery still works after common rejection',
    !!secRecovered && secRecovered.success !== false);

  // ===== دفعتا 2+3: ترخيص وتجديد ودمج =====
  expectThrow('shorter renewal refused over current',
    () => call('license:activate', { key: key1y }),
    'ينتهي قبل الترخيص الحالي');
  check('current license kept after shorter refusal',
    getSetting('license_key') === key5y);
  expectThrow('expired key refused',
    () => call('license:activate', { key: keyExpired }),
    'منتهي');
  const permActivated = call('license:activate', { key: keyPermanent });
  check('permanent key activates over timed',
    permActivated.licensed === true && !permActivated.expiresAt);
  expectThrow('timed key refused over permanent',
    () => call('license:activate', { key: key5y }),
    'ينتهي قبل الترخيص الحالي');
  // إعادة التفعيل الخمسي لسيناريو الاستعادة أدناه:
  // الدائم لا يُدهس، فنضبط الإعداد مباشرة كحالة قائمة.
  setSetting('license_key', key5y);

  check('merge picks later current',
    __exports.pickMergedLicenseKey(key5y, key1y) === key5y);
  check('merge picks later snapshot',
    __exports.pickMergedLicenseKey(key1y, key5y) === key5y);
  check('merge permanent beats timed',
    __exports.pickMergedLicenseKey(key5y, keyPermanent) ===
      keyPermanent);
  check('merge other-machine later does not beat current',
    __exports.pickMergedLicenseKey(key1y, keyOtherMachine) === key1y);
  check('merge snapshot valid when current none',
    __exports.pickMergedLicenseKey('', key1y) === key1y);
  check('merge keeps current when neither candidate',
    __exports.pickMergedLicenseKey(keyOtherMachine, 'junk') ===
      keyOtherMachine);
  check('merge expired snapshot does not beat current',
    __exports.pickMergedLicenseKey(key1y, keyExpired) === key1y);

  // كود بائع: كلمة شائعة لا تستهلكه.
  const recoveryCode = signPayload({
    v: 1, kind: 'owner-reset', machine,
    name: 'owner-reset',
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
      .toISOString()
  });
  expectThrow('seller recovery common new password',
    () => call('auth:recoverOwnerPassword', {
      code: recoveryCode, newPassword: '12345678'
    }), 'شائعة');
  const sellerRecovered = call('auth:recoverOwnerPassword', {
    code: recoveryCode, newPassword: 'owner-final-strong-97'
  });
  check('seller code still usable after common rejection',
    !!sellerRecovered);
  expectThrow('seller code single use after success',
    () => call('auth:recoverOwnerPassword', {
      code: recoveryCode, newPassword: 'another-strong-97'
    }));

  // ===== دفعة 1: تدريب =====
  __exports.setUser(ownerSession);
  __exports.setCartCount(3);
  await expectThrowAsync('training enter open cart unconfirmed',
    () => call('training:enter', {}), 'سلة');
  check('no training flag after cart refusal',
    !fs.existsSync(TRAINING_FLAG_PATH));
  const backupsDirPath = path.join(tempDir, 'backups');
  const autosBefore = fs.existsSync(backupsDirPath)
    ? fs.readdirSync(backupsDirPath)
      .filter(n => n.startsWith('pharmacy-auto-')).length
    : 0;
  __exports.setCartCount(0);
  const entered = await call('training:enter', { cartConfirmed: true });
  check('training enter succeeds', entered === true);
  const autosAfter = fs.readdirSync(backupsDirPath)
    .filter(n => n.startsWith('pharmacy-auto-'));
  check('closing backup taken before training enter',
    autosAfter.length >= 1 && autosAfter.length >= autosBefore,
    autosAfter.join(','));
  check('training flag written', fs.existsSync(TRAINING_FLAG_PATH));
  check('training name sidecar carries real name',
    fs.readFileSync(TRAINING_NAME_PATH, 'utf8')
      .includes('صيدلية الاختبار الحقيقية'));
  check('training printer sidecar carries real printer',
    fs.readFileSync(TRAINING_PRINTER_PATH, 'utf8')
      .trim() === 'POS-80-REAL');
  await sleep(350);
  check('training enter relaunches', relaunchCount >= 1);

  // مزامنة الطابعة داخل التدريب.
  __exports.setTrainingMode(true);
  setSetting('receipt_printer', 'OLD-TRAINING-PRINTER');
  __exports.syncTrainingPrinter();
  check('syncTrainingPrinter applies real printer',
    getSetting('receipt_printer') === 'POS-80-REAL');
  fs.writeFileSync(TRAINING_PRINTER_PATH, '');
  __exports.syncTrainingPrinter();
  check('syncTrainingPrinter empty sidecar clears',
    getSetting('receipt_printer') === '');
  fs.unlinkSync(TRAINING_PRINTER_PATH);
  setSetting('receipt_printer', 'KEEP-ME');
  __exports.syncTrainingPrinter();
  check('syncTrainingPrinter missing sidecar keeps',
    getSetting('receipt_printer') === 'KEEP-ME');
  __exports.setTrainingMode(false);
  setSetting('receipt_printer', 'POS-80-REAL');

  // سؤال العلم القديم: دالة الإقلاع نفسها من أعلى الملف.
  const staleFn = sliceBetween(
    INDEX_JS, 'function resolveStaleTrainingFlag()',
    '\n}\n\nif (TRAINING_MODE) {') + '\n}';
  const writeFileAtomic = __exports.writeFileAtomic;
  // نفس مساعد أعلى index.js (خارج الشريحة المقيّمة).
  const clearTrainingSidecars = () => {
    for (const sidecar of [TRAINING_NAME_PATH, TRAINING_PRINTER_PATH]) {
      try { fs.unlinkSync(sidecar); } catch (e) {}
    }
  };
  let staleResolver;
  eval(staleFn + '\n;staleResolver = resolveStaleTrainingFlag;');
  fs.writeFileSync(TRAINING_FLAG_PATH, 'old');
  fs.writeFileSync(TRAINING_NAME_PATH, 'name');
  fs.writeFileSync(TRAINING_PRINTER_PATH, 'printer');
  TRAINING_MODE = true;
  TRAINING_FLAG_STALE = true;
  messageBoxSyncResponse = 0;
  staleResolver();
  check('stale flag default returns to real data',
    TRAINING_MODE === false &&
    !fs.existsSync(TRAINING_FLAG_PATH) &&
    !fs.existsSync(TRAINING_NAME_PATH) &&
    !fs.existsSync(TRAINING_PRINTER_PATH) &&
    lastSetPath && lastSetPath[1] === REAL_USER_DATA_PATH);
  check('stale dialog default is real data button',
    lastSyncBox && lastSyncBox.defaultId === 0 &&
    /الحقيقية/.test(lastSyncBox.buttons[0]));
  fs.writeFileSync(TRAINING_FLAG_PATH, 'old');
  const oldTime = new Date(Date.now() - 60 * 60 * 1000);
  fs.utimesSync(TRAINING_FLAG_PATH, oldTime, oldTime);
  TRAINING_MODE = true;
  TRAINING_FLAG_STALE = true;
  messageBoxSyncResponse = 1;
  staleResolver();
  check('stale flag continue training refreshes flag',
    TRAINING_MODE === true &&
    Date.now() - fs.statSync(TRAINING_FLAG_PATH).mtimeMs < 60000);
  TRAINING_MODE = false;
  try { fs.unlinkSync(TRAINING_FLAG_PATH); } catch (e) {}

  // عمر العلم السالب (ساعة الجهاز رجعت لورا): كود
  // الإقلاع نفسه من أعلى index.js — علم طازج لا سؤال،
  // وعلم بتاريخ مستقبلي قديم يُسأل عنه والافتراضي الحقيقي.
  const graceMatch = INDEX_JS.match(
    /TRAINING_RELAUNCH_GRACE_MS = ([^;]+);/);
  const TRAINING_RELAUNCH_GRACE_MS = eval(graceMatch[1]);
  const flagAgeBlock = sliceBetween(
    INDEX_JS,
    'try {\n  const flagStat = fs.statSync(TRAINING_FLAG_PATH);',
    '} catch (error) { TRAINING_MODE = false; }') +
    '} catch (error) { TRAINING_MODE = false; }';
  fs.writeFileSync(TRAINING_FLAG_PATH, 'fresh');
  TRAINING_MODE = false;
  TRAINING_FLAG_STALE = false;
  eval(flagAgeBlock);
  check('fresh training flag enters without asking',
    TRAINING_MODE === true && TRAINING_FLAG_STALE === false);
  for (const [offsetMs, stale, label] of [
    [30 * 1000, false, 'minus 30s'],
    [59 * 1000, false, 'minus 59s'],
    [61 * 1000, true, 'minus 61s']
  ]) {
    const t = new Date(Date.now() + offsetMs);
    fs.utimesSync(TRAINING_FLAG_PATH, t, t);
    TRAINING_MODE = false;
    TRAINING_FLAG_STALE = false;
    eval(flagAgeBlock);
    check('training flag age ' + label + (stale ? ' is stale' : ' is fresh'),
      TRAINING_MODE === true && TRAINING_FLAG_STALE === stale);
  }
  const futureTime = new Date(Date.now() + 2 * 60 * 60 * 1000);
  fs.utimesSync(TRAINING_FLAG_PATH, futureTime, futureTime);
  fs.writeFileSync(TRAINING_NAME_PATH, 'name');
  fs.writeFileSync(TRAINING_PRINTER_PATH, 'printer');
  TRAINING_MODE = false;
  TRAINING_FLAG_STALE = false;
  eval(flagAgeBlock);
  check('negative-age training flag is stale, not fresh',
    TRAINING_MODE === true && TRAINING_FLAG_STALE === true);
  messageBoxSyncResponse = 0;
  staleResolver();
  check('negative-age flag asked, default returns to real data',
    TRAINING_MODE === false &&
    !fs.existsSync(TRAINING_FLAG_PATH) &&
    !fs.existsSync(TRAINING_NAME_PATH) &&
    !fs.existsSync(TRAINING_PRINTER_PATH) &&
    lastSyncBox && lastSyncBox.defaultId === 0 &&
    /الحقيقية/.test(lastSyncBox.buttons[0]));

  // ===== دفعة 5: سلتا الخمول كاملتين (DOM وهمي) =====
  const elements = {};
  function fakeElement(id) {
    return {
      id, value: '', textContent: '', options: [],
      selectedIndex: 0,
      appendChild(option) { this.options.push(option); }
    };
  }
  const document = {
    getElementById: (id) => elements[id] ||
      (elements[id] = fakeElement(id)),
    createElement: () => fakeElement('')
  };
  const SPLIT_FIELD_IDS = [
    'salePaidCash', 'salePaidCard', 'salePaidWallet',
    'salePaidInstapay', 'salePaidDeferred'
  ];
  let saleItems = [{ id: 1, name: 'دواء', quantity: 2, price: 50 }];
  let purchaseCart = [{ medicineId: 2, quantity: 10 }];
  let paidSplitTouched = true;
  let splitRemainderField = 'salePaidCash';
  let explicitSplitFields = new Set(['salePaidCard']);
  let explicitSplitCoveredNet = true;
  let paymentMethodIntentField = null;
  let lastSaleMedicineId = 9;
  const pendingSaleItemLabel = () => '«دواء معلّق» ×3';
  const highlightSaleUnit = () => {};
  const updateSaleCustomerState = () => {};
  const renderSaleItems = () => {};
  const renderPurchaseCart = () => {};
  const updatePurchaseDueLive = () => {};
  const idleSrc = sliceBetween(
    INDEX_HTML, 'function idleFieldValue',
    'async function onIdleTimeout()');
  const idleExports = {};
  eval(idleSrc +
    '\n;idleExports.captureIdleCarts = captureIdleCarts;' +
    '\n;idleExports.idleCartsHaveContent = idleCartsHaveContent;' +
    '\n;idleExports.restoreIdleCarts = restoreIdleCarts;');
  const captureIdleCarts = idleExports.captureIdleCarts;
  const idleCartsHaveContent = idleExports.idleCartsHaveContent;
  const restoreIdleCarts = idleExports.restoreIdleCarts;
  const setVal = (id, value, label) => {
    const el = document.getElementById(id);
    el.value = value;
    if (label) {
      el.options = [{ value, textContent: label }];
      el.selectedIndex = 0;
    }
  };
  setVal('saleDiscountValue', '15');
  setVal('saleDiscountType', 'percent');
  setVal('saleCustomer', '7', 'عميل الآجل — ت: …1234');
  setVal('salePaidCash', '40');
  setVal('salePaidCard', '30');
  setVal('salePaidWallet', '');
  setVal('salePaidInstapay', '10');
  setVal('salePaidDeferred', '20');
  setVal('saleReceived', '100');
  setVal('purchaseSupplier', '3', 'مورد الأدوية');
  setVal('purchaseInvoiceNumber', 'INV-97');
  setVal('purchasePaidNow', '500');
  setVal('purchasePaymentMethod', 'card');
  setVal('purchaseNotes', 'ملاحظة مهمة');
  const stash = captureIdleCarts();
  check('idle capture has content', idleCartsHaveContent(stash));
  check('idle capture pending item named as lost',
    stash.lost.length === 1 && stash.lost[0].includes('معلّق'));
  // تصفير كل شيء كخروج الخمول ثم الاستعادة.
  saleItems = []; purchaseCart = [];
  paidSplitTouched = false; splitRemainderField = null;
  explicitSplitFields = new Set();
  explicitSplitCoveredNet = false;
  for (const id of Object.keys(elements)) {
    elements[id].value = '';
    elements[id].options = [];
  }
  restoreIdleCarts(stash);
  const val = (id) => document.getElementById(id).value;
  check('idle restore sale items', saleItems.length === 1 &&
    saleItems[0].quantity === 2);
  check('idle restore discount + type',
    val('saleDiscountValue') === '15' &&
    val('saleDiscountType') === 'percent');
  check('idle restore customer with label option',
    val('saleCustomer') === '7' &&
    document.getElementById('saleCustomer').options
      .some(o => o.textContent.includes('عميل الآجل')));
  check('idle restore split payment all methods',
    val('salePaidCash') === '40' && val('salePaidCard') === '30' &&
    val('salePaidInstapay') === '10' &&
    val('salePaidDeferred') === '20' &&
    paidSplitTouched === true &&
    explicitSplitFields.has('salePaidCard') &&
    explicitSplitCoveredNet === true);
  check('idle restore received', val('saleReceived') === '100');
  check('idle restore purchase cart + supplier',
    purchaseCart.length === 1 && val('purchaseSupplier') === '3');
  check('idle restore purchase fields',
    val('purchaseInvoiceNumber') === 'INV-97' &&
    val('purchasePaidNow') === '500' &&
    val('purchasePaymentMethod') === 'card' &&
    val('purchaseNotes') === 'ملاحظة مهمة');

  // ===== دفعة 3: استعادة كاملة لا تدهس الحارسين =====
  __exports.setUser(ownerSession);
  const floorNow = Date.now() + 400 * 24 * 60 * 60 * 1000;
  setSetting('clock_floor_ms', String(floorNow));
  setSetting('license_key', key5y);
  setSetting('pharmacy_name', 'صيدلية قبل الاستعادة');
  const backupPath = path.join(tempDir, 'old-backup.db');
  await db.backup(backupPath);
  const backupDb = new __exports.Database(backupPath);
  const bUpsert = backupDb.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ' +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  bUpsert.run('license_key', key1y);
  bUpsert.run('clock_floor_ms', String(Date.now() - yearMs));
  bUpsert.run('pharmacy_name', 'صيدلية من النسخة القديمة');
  backupDb.close();

  dialogOpenPath = backupPath;
  messageBoxResponse = 0;
  const restored = await call('backup:restore');
  check('restore succeeds', !!restored && restored.success === true,
    JSON.stringify(restored));
  const afterDb = new __exports.Database(db.__dbPath, { readonly: true });
  const afterSetting = (key) => {
    const row = afterDb.prepare(
      'SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : null;
  };
  check('restore brought backup data',
    afterSetting('pharmacy_name') === 'صيدلية من النسخة القديمة');
  check('restore kept later current license',
    afterSetting('license_key') === key5y);
  check('restore kept larger clock floor',
    Number(afterSetting('clock_floor_ms')) === floorNow,
    afterSetting('clock_floor_ms'));
  afterDb.close();
  check('restore relaunches', relaunchCount >= 2);

  console.log('phase97 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
