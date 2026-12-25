'use strict';
// جولة 2026-12-25 18:39: مطبوع/تفاصيل الافتتاحي يجمعان
// بنودهما، تسمية medicines:view، حراس badInput والفاصلة.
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase183-'));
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
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-183')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});


// جولة 2026-12-25 18:49: بحث SQL وكاش عملاء وحراس واجهة.
// مصروفات: بحث عربي مطبّع + حد + total_matching بلا مسح كامل
const insExp = db.prepare(
  'INSERT INTO expenses (title, amount, category, notes)' +
  ' VALUES (?, ?, ?, ?)');
for (let i = 0; i < 300; i++) {
  insExp.run('مصروف عادي ' + i, 10, 'تشغيل', null);
}
insExp.run('إيجار المحل', 5000, 'إيجار', 'شهري');
insExp.run('ايجار المخزن', 2000, 'إيجار', null);
insExp.run('خصم 50% خاص', 100, 'أخرى', null);
let rows = call('expenses:getAll', { limit: 200, search: 'ايجار' });
check('expense arabic-normalized search finds both',
  rows.length === 2 && rows[0].total_matching === 2,
  JSON.stringify(rows.map(r => r.title)));
rows = call('expenses:getAll', { limit: 1, search: 'مصروف عادي' });
check('expense search limit in SQL with total announced',
  rows.length === 1 && rows[0].total_matching === 300,
  JSON.stringify(rows[0]));
rows = call('expenses:getAll', { limit: 200, search: 'خصم 50' });
check('expense search with percent in title',
  rows.length === 1 && rows[0].title.includes('50%'),
  JSON.stringify(rows.map(r => r.title)));
rows = call('expenses:getAll', { limit: 5 });
check('expense no-search limit and total',
  rows.length === 5 && rows[0].total_matching === 303);

// طلبات: بحث بالاسم والهاتف بصيغة +20 وحد التاريخ
const insReq = db.prepare(
  'INSERT INTO customer_requests' +
  ' (customer_name, phone, medicine_name, quantity, status)' +
  ' VALUES (?, ?, ?, 1, ?)');
insReq.run('أحمد محمد', '01001234567', 'Panadol', 'pending');
insReq.run('سارة', '01119876543', 'Brufen', 'fulfilled');
for (let i = 0; i < 600; i++) {
  insReq.run('عميل قديم ' + i, null, 'OldMed', 'fulfilled');
}
rows = call('requests:list', { status: 'all', search: 'احمد' });
check('request arabic search', rows.length === 1 &&
  rows[0].customer_name === 'أحمد محمد',
  JSON.stringify(rows.map(r => r.customer_name)));
rows = call('requests:list',
  { status: 'all', search: '+201001234567' });
check('request phone +20 finds local stored',
  rows.length === 1 && rows[0].customer_name === 'أحمد محمد',
  JSON.stringify(rows.map(r => r.customer_name)));
insReq.run('منى', '(0111) 222 3333', 'VitC', 'pending');
insReq.run('هبة', '٠١٢٢٣٣٣٤٤٤٤', 'Zinc', 'pending');
rows = call('requests:list',
  { status: 'all', search: '+201112223333' });
check('request phone parens stored found by +20',
  rows.length === 1 && rows[0].customer_name === 'منى',
  JSON.stringify(rows.map(r => r.customer_name)));
rows = call('requests:list',
  { status: 'all', search: '+201223334444' });
check('request phone arabic digits stored found by +20',
  rows.length === 1 && rows[0].customer_name === 'هبة',
  JSON.stringify(rows.map(r => r.customer_name)));
rows = call('requests:list', { status: 'fulfilled', search: '' });
check('request history capped 500 with total announced',
  rows.length === 500 && rows[0].total_matching === 601,
  rows.length + '/' + (rows[0] && rows[0].total_matching));
rows = call('requests:list', { status: 'pending', search: '' });
check('request pending complete', rows.length === 3 &&
  rows[0].total_matching === 3);

// عملاء: كاش يبطل بأي كتابة، وtotal_customers معلن
db.prepare("INSERT INTO customers (name, phone)" +
  " VALUES ('عميل مزمن', '01000000001')").run();
let customers = call('customers:getAll');
check('customers total announced',
  customers.length === 1 &&
  customers[0].total_customers === 1,
  JSON.stringify(customers[0]));
const firstRef = customers;
customers = call('customers:getAll');
check('customers second call served from cache',
  customers === firstRef);
db.prepare("INSERT INTO customers (name) VALUES ('عميل تاني')")
  .run();
customers = call('customers:getAll');
check('customers cache invalidated by write',
  customers.length === 2 && customers !== firstRef &&
  customers[0].total_customers === 2);

// نصوص الواجهة
check('return qty badInput guards sale and purchase',
  INDEX_HTML.includes('كمية مرتجع ') &&
  INDEX_HTML.includes('dataset.medicineName'));
check('login medicines load gated',
  INDEX_HTML.includes(
    'if (canLoadMedicines()) loadMedicines();'));
check('expenses/requests debounce wired',
  INDEX_HTML.includes('scheduleLoadExpenses()') &&
  INDEX_HTML.includes('scheduleLoadRequests()'));
check('strips/tablets arabic invalid message',
  INDEX_HTML.includes('العدد مكتوب غلط'));
check('customers truncation announced in totals line',
  INDEX_HTML.includes('total_customers'));

console.log('\nphase184: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
