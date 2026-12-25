'use strict';
// المرحلة 162: حماية لعب التواريخ بقرار المالك —
// البرنامج لا يقفل نهائيًا، قفزة التاريخ لقدام توقف
// الترحيل المالي مؤقتًا دون تسميم الأرضية، ورجوع
// التاريخ للصحيح يشغّله لوحده فورًا بلا كود بائع،
// وعبور نص الليل وإغلاق أيام ونوم الجهاز طبيعي،
// وتاريخ جديد متسق 24 ساعة تشغيل يُقبل فلا قفل أبدي.
// معالجات حقيقية من index.js على قاعدة database.js،
// بساعة حائط وساعة رتيبة مضبوطتين في الاختبار.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase162-'));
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
  getVersion: () => '2.19.40-test',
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
  shell: {},
  powerMonitor: { on: () => {} }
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
const combined = (
  sliceBetween(INDEX_JS, 'const BACKUP_CORE_TABLES',
    'function emptyDatabaseWithValidBackup') +
  sliceBetween(
    INDEX_JS, 'const insertCashbox',
    '// نسخة تلقائية عند بدء التشغيل'))
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.setSessionActivity = (ms) => {' +
  ' sessionLastActivityAt = ms; };' +
  '\n;__exports.effectiveNowMs = effectiveNowMs;' +
  '\n;__exports.evaluateClockState = evaluateClockState;' +
  '\n;__exports.resetClockAnchorAfterResume =' +
  ' resetClockAnchorAfterResume;' +
  '\n;__exports.resetClockSession = () => {' +
  ' clockAnchorWallMs = 0; clockAnchorMonoMs = 0;' +
  ' clockSuspectSession = null; };');

const MIN = 60000, HOUR = 3600000, DAY = 24 * HOUR;
// 23:58 محليًا ليلة 24 ديسمبر: عبور نص الليل أول فحص.
let mockWall = new Date(2026, 11, 24, 23, 58, 0, 0).getTime();
let mockMono = 1000000;
const realDateNow = Date.now;
const realPerfNow = performance.now.bind(performance);
Date.now = () => mockWall;
performance.now = () => mockMono;
function advance(wallDelta, monoDelta) {
  mockWall += wallDelta;
  mockMono += monoDelta === undefined ? wallDelta : monoDelta;
}
const call = (channel, ...args) => {
  __exports.setSessionActivity(mockWall);
  return handlers[channel](null, ...args);
};
const one = (sql, ...args) => db.prepare(sql).get(...args);
const floorMs = () => Number(one(
  "SELECT value FROM settings WHERE key = 'clock_floor_ms'"
).value);
const jumpState = () => {
  const row = one(
    "SELECT value FROM settings WHERE key = 'clock_jump_state'");
  return row ? JSON.parse(row.value) : null;
};
function blocked(name, fn, needle) {
  try {
    fn();
    check(name, false, 'no error thrown');
  } catch (error) {
    check(name,
      String(error.message).includes(needle) &&
      String(error.message).includes('من غير كود بائع') &&
      !String(error.message).includes('كلّم البائع'),
      error.message);
  }
}

async function main() {
  const ownerId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES ('owner', 'المالك', ?, 'owner')`)
    .run(__exports.hashPassword('owner-pass-162')).lastInsertRowid);
  __exports.setUser({
    id: ownerId, username: 'owner', display_name: 'المالك',
    role: 'owner', startedAt: new Date(mockWall).toISOString()
  });
  const supplier = call('suppliers:add', { name: 'مورد 162' }).id;
  const medId = call('medicines:add', {
    name: 'دواء 162', selling_price: 80, min_stock: 5
  }).id;
  call('treasury:addManual', {
    direction: 'in', amount: 5000, notes: 'عهدة 162',
    attempt_key: 'p162-float'
  });
  const purchase = call('purchases:complete', {
    supplierId: supplier,
    items: [{
      medicineId: medId, quantity: 500, batchNumber: 'LOT-162',
      expiryDate: '2028-06-01', purchasePrice: 60,
      sellingPrice: 80
    }],
    paidNow: 0, attempt_key: 'p162-purchase'
  });
  check('healthy purchase passes', purchase.success === true,
    JSON.stringify(purchase));
  const sale = (key) => call('sales:complete', {
    items: [{ id: medId, quantity: 1 }],
    paidCash: 80, attempt_key: key
  });
  check('sale before midnight passes', !!sale('p162-sale-2358').saleId);

  // ===== عبور نص الليل طبيعي =====
  advance(5 * MIN);
  check('crossed local midnight',
    new Date(mockWall).getDate() === 25 &&
    new Date(mockWall).getHours() === 0);
  check('sale after midnight passes, no suspect',
    !!sale('p162-sale-midnight').saleId && !jumpState());
  check('floor followed midnight', floorMs() === mockWall,
    floorMs() + ' vs ' + mockWall);

  // ===== قفزة شهر لقدام داخل الجلسة: وقوف مؤقت =====
  const trustedWall = mockWall;
  const trustedFloor = floorMs();
  const salesBefore = one('SELECT COUNT(*) n FROM sales').n;
  advance(30 * DAY, MIN);
  blocked('forward jump blocks sale',
    () => sale('p162-sale-jumped'), 'قافز لقدام');
  blocked('forward jump blocks expense',
    () => call('expenses:add', {
      title: 'مصروف قافز 162', amount: 10, category: 'عام',
      payment_method: 'cash', attempt_key: 'p162-expense-jumped'
    }), 'قافز لقدام');
  check('jump moved no sale', one('SELECT COUNT(*) n FROM sales').n ===
    salesBefore);
  check('floor not poisoned by jump', floorMs() === trustedFloor,
    floorMs() + ' vs ' + trustedFloor);
  check('suspect state persisted', !!jumpState() &&
    jumpState().suspectWallMs === mockWall);
  check('effective time stays trusted, license not future-expired',
    __exports.effectiveNowMs() < trustedWall + DAY,
    String(__exports.effectiveNowMs()));
  const home = call('reports:getHomeSummary');
  check('read open while jumped',
    typeof home.today_sales === 'number');
  check('jump detected and blocked audited',
    one("SELECT COUNT(*) n FROM audit_log WHERE action = " +
      "'clock_forward_jump_detected'").n >= 1 &&
    one("SELECT COUNT(*) n FROM audit_log WHERE action = " +
      "'clock_forward_jump_sale_blocked'").n >= 1);

  // ===== رجوع التاريخ صح: يشتغل لوحده فورًا =====
  mockWall = trustedWall + 11 * MIN;
  advance(0, MIN);
  const resumed = sale('p162-sale-jumped');
  check('corrected date resumes sale immediately, key not burned',
    !!resumed.saleId, JSON.stringify(resumed));
  check('suspect cleared on correction', !jumpState());
  check('clear audited', one(
    "SELECT COUNT(*) n FROM audit_log WHERE action = " +
    "'clock_jump_cleared'").n >= 1);

  // ===== تراجع يومين ثم تصحيح =====
  const beforeRollback = mockWall;
  mockWall -= 2 * DAY;
  advance(0, MIN);
  blocked('rollback blocks sale',
    () => sale('p162-sale-rollback'), 'متراجعة');
  mockWall = beforeRollback + 2 * MIN;
  advance(0, MIN);
  check('rollback correction resumes immediately',
    !!sale('p162-sale-rollback').saleId && !jumpState());

  // ===== تقديم ساعة واحدة (توقيت صيفي) داخل التسامح =====
  advance(HOUR, MIN);
  check('one-hour forward step within tolerance passes',
    !!sale('p162-sale-dst-forward').saleId && !jumpState());

  // ===== قفزة بخطوات صغيرة متتالية لا تمر: المرساة ثابتة =====
  advance(90 * MIN, MIN);
  blocked('cumulative small steps still detected as jump',
    () => sale('p162-sale-slow-drip'), 'قافز لقدام');
  check('slow-drip suspect persisted', !!jumpState());
  mockWall = floorMs() + MIN;
  advance(0, MIN);
  check('slow-drip return to floor resumes alone',
    !!sale('p162-sale-slow-drip').saleId && !jumpState());

  // ===== قفزة شهر أثناء الإغلاق ثم تصحيح بعد إعادة فتح =====
  __exports.resetClockSession();
  const restartTrusted = mockWall;
  const restartFloor = floorMs();
  advance(30 * DAY, MIN);
  blocked('restart forward jump blocks sale',
    () => sale('p162-sale-restart-jump'), 'قافز لقدام');
  check('restart jump did not poison floor',
    floorMs() === restartFloor);
  __exports.resetClockSession();
  mockWall = restartTrusted + HOUR;
  advance(0, MIN);
  check('restart jump correction resumes after reopen',
    !!sale('p162-sale-restart-jump').saleId && !jumpState());

  // ===== إغلاق عيد 3 أيام بتاريخ صحيح: طبيعي =====
  __exports.resetClockSession();
  advance(3 * DAY, MIN);
  check('three-day closure passes with no suspect',
    !!sale('p162-sale-eid').saleId && !jumpState());

  // ===== نوم جهاز 10 أيام والبرنامج مفتوح: resume طبيعي =====
  advance(10 * DAY, MIN);
  __exports.resetClockAnchorAfterResume();
  check('ten-day sleep resume passes with no suspect',
    !!sale('p162-sale-sleep').saleId && !jumpState());

  // ===== إغلاق 10 أيام / تصحيح لقدام لصحيح: قبول بعد اتساق =====
  __exports.resetClockSession();
  const longTrustedFloor = floorMs();
  advance(10 * DAY, MIN);
  blocked('ten-day gap blocks until consistency proven',
    () => sale('p162-sale-long-gap'), 'قافز لقدام');
  check('long gap floor not poisoned yet',
    floorMs() === longTrustedFloor);
  advance(12 * HOUR);
  blocked('still blocked at 12h consistent',
    () => sale('p162-sale-long-gap'), 'قافز لقدام');
  advance(12 * HOUR);
  check('accepted after 24h consistent, sale resumes alone',
    !!sale('p162-sale-long-gap').saleId && !jumpState());
  check('acceptance advanced floor to accepted date',
    floorMs() === mockWall, floorMs() + ' vs ' + mockWall);
  check('acceptance audited', one(
    "SELECT COUNT(*) n FROM audit_log WHERE action = " +
    "'clock_jump_accepted'").n >= 1);

  // ===== حد معلن: قفزة صغيرة أثناء الإغلاق تُقبل كإغلاق،
  // وتصحيحها يوقف حتى يصل الوقت الحقيقي للأرضية ثم يفتح لوحده =====
  __exports.resetClockSession();
  const smallBase = mockWall;
  advance(3 * DAY, MIN);
  check('small restart jump indistinguishable from closure',
    !!sale('p162-sale-small-jump').saleId && !jumpState());
  mockWall = smallBase + HOUR;
  advance(0, MIN);
  blocked('small jump correction waits for real time to floor',
    () => sale('p162-sale-small-corrected'), 'متراجعة');
  mockWall = smallBase + 3 * DAY + MIN;
  advance(0, MIN);
  check('small jump wait opens alone at floor, no seller code',
    !!sale('p162-sale-small-corrected').saleId);

  console.log('phase162 node: ' + (checks - failures) + '/' + checks);
  Date.now = realDateNow;
  performance.now = realPerfNow;
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(error => {
  console.error(error);
  Date.now = realDateNow;
  performance.now = realPerfNow;
  process.exit(1);
});
