'use strict';
// المرحلة 49 (2.14.11): حماية مرتجع الشراء من التكرار خادميًا
// بالمعالجات الحقيقية من index.js على قاعدة database.js الحقيقية.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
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
function expectThrow(name, fn, part) {
  try { fn(); } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase176-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let dialogSavePath = null;
let dialogOpenPath = null;
let messageBoxResponse = 0;
let lastMessageBox = null;
const dialog = {
  showSaveDialog: async () => (dialogSavePath
    ? { canceled: false, filePath: dialogSavePath }
    : { canceled: true }),
  showOpenDialog: async () => (dialogOpenPath
    ? { canceled: false, filePaths: [dialogOpenPath] }
    : { canceled: true, filePaths: [] }),
  showMessageBox: async (win, options) => {
    lastMessageBox = options;
    return { response: messageBoxResponse };
  }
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
const TRAINING_MODE = true;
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
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.permissionsForUser = permissionsForUser;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

async function callSafe(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) {
    return { success: false,
      message: String(error && error.message || error) };
  }
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}

async function main() {
  // ===== أ) محاولات سؤال الأمان =====
  const ownerId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES ('owner176', 'المالك', ?, 'owner')`)
    .run(__exports.hashPassword('Owner-pass-176')).lastInsertRowid);
  const morningId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES ('morning176', 'صباحي', ?, 'morning')`)
    .run(__exports.hashPassword('Morning-pass-176')).lastInsertRowid);
  __exports.setUser({ id: ownerId, username: 'owner176',
    display_name: 'المالك', role: 'owner',
    permissions_override: null,
    startedAt: new Date().toISOString() });
  const setQ = await callSafe('auth:setSecurityQuestion', {
    currentPassword: 'Owner-pass-176',
    securityQuestion: 'اسم أول مدرسة؟',
    securityAnswer: 'Answer176Secret'
  });
  check('owner sets security question inside',
    setQ.success !== false, JSON.stringify(setQ));
  __exports.setUser(null);
  // 20 إجابة غلط: درجات قفل بينها، فنتجاوز القفل المؤقت
  // بتصفير locked_until يدويًا بين الدرجات (محاكاة مرور
  // الوقت) حتى نصل للقفل النهائي عند 20.
  for (let i = 1; i <= 20; i++) {
    const attempt = await callSafe(
      'auth:recoverWithSecurityAnswer', {
        answer: 'إجابة غلط رقم ' + i + ' طويلة',
        newPassword: 'New-pass-176x'
      });
    if (attempt.success !== false) {
      check('wrong answer ' + i + ' refused', false,
        JSON.stringify(attempt));
    }
    db.prepare(`UPDATE users
      SET security_recovery_locked_until = 0 WHERE id = ?`)
      .run(ownerId);
  }
  let ownerRow = one('SELECT * FROM users WHERE id = ?', ownerId);
  eq('20 failures recorded',
    ownerRow.security_recovery_failures, 20);
  eq('permanent lock at 20',
    ownerRow.security_recovery_permanent_lock, 1);
  // دخول مالك عادي متكرر لا يجدّد المحاولات، والبيع شغال
  // (ملخص الوردية يرد والدرج محسوب).
  for (let i = 0; i < 3; i++) {
    const login = await callSafe('auth:login', {
      username: 'owner176', password: 'Owner-pass-176'
    });
    check('owner normal login works ' + i,
      login.success !== false, JSON.stringify(login));
    await callSafe('auth:logout');
  }
  ownerRow = one('SELECT * FROM users WHERE id = ?', ownerId);
  eq('normal logins do not renew attempts',
    ownerRow.security_recovery_failures, 20);
  eq('permanent lock survives logins (restart state in DB)',
    ownerRow.security_recovery_permanent_lock, 1);
  const login2 = await callSafe('auth:login', {
    username: 'owner176', password: 'Owner-pass-176'
  });
  check('owner login again', login2.success !== false);
  const summary = await callSafe('reports:shiftSummary', {});
  check('selling/shift summary works while recovery locked',
    summary.success !== false &&
    typeof summary.expected_drawer_total === 'number',
    JSON.stringify(summary).slice(0, 200));
  // تغيير كلمة المرور لا يصفّر أيضًا.
  const changed = await callSafe('auth:changePassword', {
    currentPassword: 'Owner-pass-176',
    newPassword: 'Owner-pass-176b'
  });
  check('owner changes password', changed.success !== false,
    JSON.stringify(changed));
  ownerRow = one('SELECT * FROM users WHERE id = ?', ownerId);
  eq('password change does not renew attempts',
    ownerRow.security_recovery_failures, 20);
  // تغيير السؤال من الإعدادات وهو داخل يصفّر.
  const resetQ = await callSafe('auth:setSecurityQuestion', {
    currentPassword: 'Owner-pass-176b',
    securityQuestion: 'اسم أول شارع؟',
    securityAnswer: 'Answer176NewSecret'
  });
  check('owner changes question inside',
    resetQ.success !== false, JSON.stringify(resetQ));
  ownerRow = one('SELECT * FROM users WHERE id = ?', ownerId);
  eq('question change resets attempts',
    ownerRow.security_recovery_failures, 0);
  eq('question change clears permanent lock',
    ownerRow.security_recovery_permanent_lock, 0);

  // ===== ب) تحذير رواتب عند منح الصلاحيات =====
  __exports.setUser({ id: ownerId, username: 'owner176',
    display_name: 'المالك', role: 'owner',
    permissions_override: null,
    startedAt: new Date().toISOString() });
  const beforeTotals = await callSafe('reports:shiftSummary', {});
  const noAck = await callSafe('users:setPermissions', {
    id: morningId, add: ['audit:view'], remove: []
  });
  check('grant audit without ack refused with salary warning',
    noAck.success === false &&
    String(noAck.message).includes('رواتب'),
    JSON.stringify(noAck));
  eq('cancel/no-ack saves nothing',
    one('SELECT permissions_override FROM users WHERE id = ?',
      morningId).permissions_override ? 1 : 0, 0);
  const withAck = await callSafe('users:setPermissions', {
    id: morningId, add: ['audit:view', 'treasury:view',
      'reports:view'], remove: [],
    salaryVisibilityAcknowledged: true
  });
  check('grant with conscious ack saves',
    withAck.success !== false, JSON.stringify(withAck));
  const afterTotals = await callSafe('reports:shiftSummary', {});
  eq('drawer total unchanged by grant (no masking)',
    afterTotals.expected_drawer_total,
    beforeTotals.expected_drawer_total);
  eq('period card unchanged by grant',
    afterTotals.period_card_total, beforeTotals.period_card_total);
  check('labels carry salary warning server+ui',
    INDEX_JS.includes('يكشف رواتب الموظفين وتسوية المالك') &&
    INDEX_HTML.includes('تنبيه رواتب: منح الصلاحيات دي'));
  check('ui cancel stops save',
    INDEX_HTML.includes('اتلغى الحفظ عند تحذير الرواتب'));
  const shiftPerms = __exports.permissionsForUser(
    { role: 'morning', permissions_override: null });
  check('three outside cashier default template',
    !shiftPerms.includes('audit:view') &&
    !shiftPerms.includes('treasury:view') &&
    !shiftPerms.includes('reports:view'));

  // ===== ج) مرتجع جزئي باختيار تشغيلة =====
  const medId = Number(db.prepare(`
    INSERT INTO medicines (name, quantity, purchase_price,
      selling_price) VALUES ('دواء176', 0, 60, 100)`)
    .run().lastInsertRowid);
  const batchA = Number(db.prepare(`
    INSERT INTO batches (medicine_id, batch_number, quantity,
      purchase_price, selling_price, expiry_date)
    VALUES (?, 'A176', 0, 60, 100, '2027-06-01')`)
    .run(medId).lastInsertRowid);
  const batchB = Number(db.prepare(`
    INSERT INTO batches (medicine_id, batch_number, quantity,
      purchase_price, selling_price, expiry_date)
    VALUES (?, 'B176', 0, 60, 100, '2027-12-01')`)
    .run(medId).lastInsertRowid);
  const saleId = Number(db.prepare(`
    INSERT INTO sales (total, paid_cash, created_by)
    VALUES (1000, 1000, ?)`).run(morningId).lastInsertRowid);
  const saleItemId = Number(db.prepare(`
    INSERT INTO sale_items (sale_id, medicine_id, medicine_name,
      quantity, unit_price, line_total, unit_cost, unit)
    VALUES (?, ?, 'دواء176', 10, 100, 1000, 60, 0)`)
    .run(saleId, medId).lastInsertRowid);
  db.prepare(`INSERT INTO sale_item_batches
    (sale_item_id, batch_id, quantity, unit_cost)
    VALUES (?, ?, 6, 60)`).run(saleItemId, batchA);
  db.prepare(`INSERT INTO sale_item_batches
    (sale_item_id, batch_id, quantity, unit_cost)
    VALUES (?, ?, 4, 60)`).run(saleItemId, batchB);
  db.prepare(`INSERT INTO cashbox_transactions
    (direction, source, amount, created_by)
    VALUES ('in', 'sale', 1000, ?)`).run(morningId);
  const details = await callSafe(
    'sales:getReturnDetails', saleId);
  const allocs = details.items[0].batch_allocations;
  check('details list both batches with expiry+remaining',
    allocs.length === 2 &&
    allocs[0].batch_id === batchA &&
    allocs[0].remaining_boxes === 6 &&
    allocs[1].batch_id === batchB &&
    allocs[1].remaining_boxes === 4 &&
    allocs[1].expiry_date === '2027-12-01',
    JSON.stringify(allocs));
  // اختيار B لمرتجع 3: يرجع لتشغيلة B وحدها.
  const retB = await callSafe('sales:return', {
    saleId, reason: 'مرتجع جزئي',
    items: [{ saleItemId, quantity: 3, unit: 'box',
      batchId: batchB }]
  });
  check('return choosing batch B succeeds',
    retB.success !== false, JSON.stringify(retB));
  eq('batch B stock +3',
    one('SELECT quantity FROM batches WHERE id = ?', batchB)
      .quantity, 3);
  eq('batch A untouched',
    one('SELECT quantity FROM batches WHERE id = ?', batchA)
      .quantity, 0);
  const auditB = one(`SELECT details FROM audit_log
    WHERE action = 'sale_return' ORDER BY id DESC LIMIT 1`);
  check('batch choice audited',
    auditB.details.includes('اختيار تشغيلة') &&
    auditB.details.includes('B176'), auditB.details);
  // فوق متبقي المختارة B (باقي 1) مرفوض بلا تغيير.
  const overB = await callSafe('sales:return', {
    saleId, reason: 'مرتجع جزئي',
    items: [{ saleItemId, quantity: 2, unit: 'box',
      batchId: batchB }]
  });
  check('above chosen batch remaining refused server-side',
    overB.success === false &&
    String(overB.message).includes('التشغيلة المختارة'),
    JSON.stringify(overB));
  eq('batch B unchanged after refusal',
    one('SELECT quantity FROM batches WHERE id = ?', batchB)
      .quantity, 3);
  // الاتجاه التاني: مرتجع تانٍ باختيار A.
  const retA = await callSafe('sales:return', {
    saleId, reason: 'مرتجع جزئي تانٍ',
    items: [{ saleItemId, quantity: 2, unit: 'box',
      batchId: batchA }]
  });
  check('second return choosing batch A succeeds',
    retA.success !== false, JSON.stringify(retA));
  eq('batch A stock +2',
    one('SELECT quantity FROM batches WHERE id = ?', batchA)
      .quantity, 2);
  // اختيار غلط: تشغيلة ليست من الفاتورة.
  const wrong = await callSafe('sales:return', {
    saleId, reason: 'مرتجع جزئي',
    items: [{ saleItemId, quantity: 1, unit: 'box',
      batchId: 999999 }]
  });
  check('wrong batch choice refused',
    wrong.success === false &&
    String(wrong.message).includes('ليست من تشغيلات'),
    JSON.stringify(wrong));
  check('ui batch select only multi-batch with arrows/enter',
    INDEX_HTML.includes('distinctBatches.length > 1') &&
    INDEX_HTML.includes('data-kb-arrows') &&
    INDEX_HTML.includes('تشغيلة المرتجع'));

  console.log('phase176 decisions review: ' + checks +
    ' checks, ' + failures + ' failures');
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((error) => { console.error(error); process.exit(1); });
