'use strict';
// المرحلة 100 (2.19.28): دفعة المصروفات — معالجات حقيقية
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase100-'));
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
  getVersion: () => '2.14.11-test',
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
const { buildXlsx, parseXlsx, parseXlsxRows } = require(path.join(REPO, 'xlsx.js'));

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
  '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-100')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  startedAt: new Date().toISOString()
});
call('settings:update', { pharmacy_name: 'صيدلية الاختبار 100' });


const auditText = (action, entityId) => {
  const row = one(
    'SELECT details FROM audit_log WHERE action = ? AND entity_id = ? ' +
    'ORDER BY id DESC LIMIT 1', action, entityId);
  return row ? row.details : '';
};
const summary = () => call('expenses:getSummary');
const profitMonthExpenses = () =>
  call('reports:getProfit', 'month').total_expenses;

// ===== 2) رقم واحد: إيجار شهر فات 5,000 عُدّل الشهر ده 5,500 =====
{
  const id = call('expenses:add', {
    title: 'إيجار 100', amount: 5000, category: 'إيجار',
    notes: 'يخص الشهر اللي فات', payment_method: 'instapay',
    recipientNumber: '01010010010'
  }).id;
  const prev = new Date();
  prev.setUTCDate(15);
  prev.setUTCMonth(prev.getUTCMonth() - 1);
  const prevIso = prev.toISOString().slice(0, 19).replace('T', ' ');
  db.prepare('UPDATE expenses SET created_at = ? WHERE id = ?')
    .run(prevIso, id);
  db.prepare(
    'UPDATE expense_movements SET created_at = ? WHERE expense_id = ?')
    .run(prevIso, id);
  check('2 prev-month rent: month 0, total 5000',
    summary().monthTotal === 0 && summary().total === 5000,
    JSON.stringify(summary()));
  call('expenses:update', {
    id, title: 'إيجار 100', amount: 5500, category: 'إيجار',
    notes: 'يخص الشهر اللي فات', payment_method: 'instapay',
    recipientNumber: '01010010010', reason: 'سبب اختبار'
  });
  check('2 edit diff 500 in current month summary',
    summary().monthTotal === 500 && summary().total === 5500,
    JSON.stringify(summary()));
  check('2 summary month equals profit month expenses 500',
    profitMonthExpenses() === 500 &&
    profitMonthExpenses() === summary().monthTotal,
    String(profitMonthExpenses()));
  // حذف الشهر ده: العكس كله في الشهر ده بالأساس نفسه.
  call('expenses:delete', { id: id, reason: 'سبب اختبار' });
  check('2 delete reversal in current month: month -5000, total 0',
    summary().monthTotal === -5000 && summary().total === 0 &&
    profitMonthExpenses() === -5000,
    JSON.stringify(summary()) + '/' + profitMonthExpenses());
  const del = auditText('expense_delete', id);
  check('3 delete audit full snapshot category notes writer date',
    del.includes('إيجار') && del.includes('يخص الشهر اللي فات') &&
    del.includes('المالك') && del.includes(prevIso.slice(0, 10)) &&
    del.includes('5500') && del.includes('إنستا باي'), del);
}

// ===== 1+3+4) إضافة وحذف حالي، عقد getAll، تصنيف قديم =====
{
  const id = call('expenses:add', {
    title: 'كهرباء 100', amount: 2850.75, category: 'كهرباء',
    notes: 'سلفة فلان', payment_method: 'instapay',
    recipientNumber: '01010010011'
  }).id;
  const all = call('expenses:getAll');
  const row = all.find(e => e.id === id);
  check('3 notes visible in list row', row && row.notes.includes('سلفة فلان') && row.notes.includes('01010010011'));
  check('4 getAll display_name not username',
    row && row.created_by_name === 'المالك',
    row && row.created_by_name);
  const limited = call('expenses:getAll', { limit: 5 });
  const lrow = limited.find(e => e.id === id);
  check('4 getAll limited same contract display_name',
    lrow && lrow.created_by_name === 'المالك',
    lrow && lrow.created_by_name);
  check('2 current expense month equals profit',
    summary().monthTotal === -5000 + 2850.75 &&
    profitMonthExpenses() === summary().monthTotal,
    JSON.stringify(summary()));
  // تصنيف قديم خارج القائمة: الخادم يقبله في التعديل كما هو.
  db.prepare("UPDATE expenses SET category = 'تصنيف قديم 100' WHERE id = ?")
    .run(id);
  call('expenses:update', {
    id, title: 'كهرباء 100', amount: 2850.75,
    category: 'تصنيف قديم 100', notes: 'سلفة فلان',
    payment_method: 'instapay'
  });
  check('3 legacy category survives edit',
    one('SELECT category FROM expenses WHERE id = ?', id).category ===
      'تصنيف قديم 100');
  call('expenses:delete', { id: id, reason: 'سبب اختبار' });
  const del = auditText('expense_delete', id);
  check('3 delete audit keeps legacy category and notes',
    del.includes('تصنيف قديم 100') && del.includes('سلفة فلان'), del);
  check('2 after delete month back to -5000 both screens',
    summary().monthTotal === -5000 && profitMonthExpenses() === -5000);
  let threw = false;
  try { call('expenses:delete', { id: id, reason: 'سبب اختبار' }); } catch (e) { threw = true; }
  check('3 second delete refused, no double reversal',
    threw && summary().monthTotal === -5000);
}

console.log(`phase100 node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
