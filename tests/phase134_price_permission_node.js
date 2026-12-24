'use strict';
// غياب مالك 2: medicines:price وحدها تعدّل سعر دواء موجود
// خادميًا وواجهة، بلا إضافة جديد وبلا تغيير أي بيان آخر.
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase134-'));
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
  getVersion: () => '2.19.31-test',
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
  '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-52')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});

call('settings:update', { pharmacy_name: 'صيدلية الاختبار' });
const supplierId = call('suppliers:add', { name: 'مورد 134' }).id;
const medId = call('medicines:add', {
  name: 'دواء سعر 134', arabic_name: 'دواء السعر',
  barcode: '1340001', selling_price: 100, min_stock: 5,
  strips_per_box: 2
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P134', paidNow: 0,
  items: [{
    medicineId: medId, batchNumber: 'B134', quantity: 60,
    purchasePrice: 80, sellingPrice: 100,
    expiryDate: '2028-06-01'
  }]
});
const med = () => one('SELECT * FROM medicines WHERE id = ?', medId);
const stockBoxes = () => one(
  'SELECT COALESCE(SUM(quantity),0) AS q FROM batches WHERE medicine_id = ?',
  medId).q;
check('setup 60 boxes at 100', stockBoxes() === 60 &&
  med().selling_price === 100, JSON.stringify(med()));

function makeUser(username, override) {
  const id = Number(db.prepare(`
    INSERT INTO users
      (username, display_name, password_hash, role, permissions_override)
    VALUES (?, ?, ?, 'morning', ?)`)
    .run(username, username, __exports.hashPassword('pass-134'),
      JSON.stringify(override)).lastInsertRowid);
  return {
    id, username, display_name: username, role: 'morning',
    permissions_override: JSON.stringify(override),
    startedAt: new Date().toISOString()
  };
}
const shiftPermissions = [
  'medicines:view', 'sales:create', 'sales:view', 'sales:return',
  'suppliers:view', 'purchases:create', 'purchases:view',
  'expenses:view', 'customers:view', 'requests:view',
  'treasury:manual'
];
const priceOnly = makeUser('priceonly134', {
  add: ['medicines:price'], remove: shiftPermissions
});
const addOnly = makeUser('addonly134', {
  add: ['medicines:add'], remove: shiftPermissions
});
const neither = makeUser('neither134', {
  add: [], remove: shiftPermissions
});

// صاحب السعر وحده يصل للقائمة بلا سعر شراء، ولا يضيف جديدًا.
__exports.setUser(priceOnly);
const listed = call('medicines:getAll', {})
  .find(row => row.id === medId);
check('price-only list reaches medicine, purchase price redacted',
  !!listed && listed.selling_price === 100 &&
  listed.purchase_price === null, JSON.stringify(listed));
expectThrow('price-only cannot add new medicine', () =>
  call('medicines:add', {
    name: 'جديد ممنوع 134', barcode: '1349999',
    selling_price: 50, min_stock: 1
  }));
check('rejected add created nothing',
  one("SELECT COUNT(*) AS c FROM medicines WHERE name = 'جديد ممنوع 134'").c === 0);

// مثال أحمد: 100 إلى 108.50 على 60 علبة = فرق 510.
const result = call('medicines:update', {
  id: medId, selling_price: 108.50,
  expected_selling_price: 100
});
check('price-only updates existing 100 to 108.50',
  result.success === true && med().selling_price === 108.5 &&
  result.priceChange.oldPrice === 100 &&
  result.priceChange.newPrice === 108.5,
  JSON.stringify(result) + ' ' + JSON.stringify(med()));
check('60 boxes difference is 510',
  stockBoxes() === 60 &&
  Math.round((med().selling_price - 100) * stockBoxes() * 100) === 51000);
const priceAudit = one(`
  SELECT * FROM audit_log
  WHERE action = 'medicine_price_change' AND entity_id = ?
  ORDER BY id DESC LIMIT 1`, medId);
const updateAudit = one(`
  SELECT * FROM audit_log
  WHERE action = 'medicine_update' AND entity_id = ?
  ORDER BY id DESC LIMIT 1`, medId);
check('price change audited to price-only actor',
  !!priceAudit && priceAudit.user_id === priceOnly.id &&
  priceAudit.details.includes('100') &&
  priceAudit.details.includes('108.5'),
  JSON.stringify(priceAudit));
check('medicine update audited to price-only actor',
  !!updateAudit && updateAudit.user_id === priceOnly.id,
  JSON.stringify(updateAudit));

// أي بيان غير السعر مرفوض ولو أُرسل مع سعر جديد.
for (const [label, patch] of [
  ['name', { name: 'اسم آخر 134' }],
  ['arabic name', { arabic_name: 'اسم عربي آخر' }],
  ['barcode', { barcode: '1340002' }],
  ['min stock', { min_stock: 6 }],
  ['strips', { strips_per_box: 3 }],
  ['tablets', { tablets_per_box: 20 }]
]) {
  expectThrow('price-only cannot change ' + label, () =>
    call('medicines:update', {
      id: medId, selling_price: 109,
      expected_selling_price: 108.5, ...patch
    }), 'تعدّل سعر دواء موجود');
}
check('non-price rejections changed nothing',
  med().name === 'دواء سعر 134' &&
  med().arabic_name === 'دواء السعر' &&
  med().barcode === '1340001' && med().min_stock === 5 &&
  med().strips_per_box === 2 && !med().tablets_per_box &&
  med().selling_price === 108.5, JSON.stringify(med()));

// قيم مطابقة مرسلة من النموذج تمر، والسعر وحده يتغير.
call('medicines:update', {
  id: medId, name: med().name, arabic_name: med().arabic_name,
  barcode: med().barcode, min_stock: med().min_stock,
  strips_per_box: med().strips_per_box,
  selling_price: 110, expected_selling_price: 108.5
});
check('matching form values pass, price becomes 110',
  med().selling_price === 110 && med().name === 'دواء سعر 134');

// صاحب الإضافة وحده يعدّل البيانات ولا يغيّر السعر.
__exports.setUser(addOnly);
expectThrow('add-only cannot change existing price', () =>
  call('medicines:update', {
    id: medId, name: med().name, arabic_name: med().arabic_name,
    barcode: med().barcode, min_stock: med().min_stock,
    strips_per_box: med().strips_per_box,
    selling_price: 111, expected_selling_price: 110
  }), 'تغيير سعر البيع');
call('medicines:update', {
  id: medId, name: med().name, arabic_name: med().arabic_name,
  barcode: med().barcode, min_stock: 7,
  strips_per_box: med().strips_per_box,
  selling_price: 110, expected_selling_price: 110
});
check('add-only still edits data at same price',
  med().min_stock === 7 && med().selling_price === 110);

// بلا أي منهما لا تحديث أصلًا.
__exports.setUser(neither);
expectThrow('neither permission cannot update', () =>
  call('medicines:update', { id: medId, selling_price: 112 }));
expectThrow('neither permission cannot list for price edit', () =>
  call('medicines:getAll', {}));

// الواجهة: زر ولوحة وحقول مقفولة وحمولة سعر فقط.
check('UI edit button opens for price permission',
  INDEX_HTML.includes("hasPerm('medicines:price')") &&
  INDEX_HTML.includes("'تعديل السعر'"));
check('UI price-only locks non-price fields',
  INDEX_HTML.includes('const priceOnlyEdit') &&
  INDEX_HTML.includes("'medName', 'medArabicName', 'medCode'"));
check('UI price-only submits price payload only',
  INDEX_HTML.includes('selling_price: medicine.selling_price') &&
  INDEX_HTML.includes('لا تضيف دواء جديدًا'));
check('UI home card opens for price permission',
  INDEX_HTML.includes(
    'data-perm-any="medicines:view,medicines:add,medicines:price,'));
check('server gate is add-or-price',
  INDEX_JS.includes("'medicines:add', 'medicines:price'"));

console.log('phase134: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
