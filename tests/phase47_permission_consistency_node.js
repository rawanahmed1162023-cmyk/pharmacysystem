'use strict';
// المرحلة 47 (2.14.8): اتساق الصلاحيات — كل صلاحية تفتح
// بابها للممنوح وتُرفض خادميًا لغير الممنوح، حتى لا تتكرر
// غلطة صلاحية شكلية (حركة خزينة الوردية).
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase47-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 1 })
};
const app = {
  getPath: () => tempDir, setPath: () => {},
  getVersion: () => '2.14.8-test', isPackaged: true,
  on: () => {}, whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain, BrowserWindow: function () {}, dialog,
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
  '\n;__exports.ALL_PERMISSIONS = ALL_PERMISSIONS;' +
  '\n;__exports.SHIFT_PERMISSIONS = SHIFT_PERMISSIONS;' +
  '\n;__exports.permissionsForUser = permissionsForUser;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const ALL = __exports.ALL_PERMISSIONS;
const SHIFT = __exports.SHIFT_PERMISSIONS;

function seedUser(username, role, override) {
  const id = Number(db.prepare(`
    INSERT INTO users
      (username, display_name, password_hash, role,
       permissions_override)
    VALUES (?, ?, ?, ?, ?)`)
    .run(username, username, __exports.hashPassword('pass-47'),
      role, override ? JSON.stringify(override) : null)
    .lastInsertRowid);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}
const owner = seedUser('owner47', 'owner');
function asUser(user) {
  __exports.setUser({
    id: user.id, username: user.username,
    display_name: user.display_name, role: user.role,
    permissions_override: user.permissions_override,
    startedAt: new Date().toISOString()
  });
}
asUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية 47' });
const supplierId = call('suppliers:add', { name: 'مورد 47' }).id;
const medId = call('medicines:add', {
  name: 'دواء 47', barcode: '47001', selling_price: 50, min_stock: 1
}).id;
const disposableId = call('medicines:add', {
  name: 'دواء حذف 47', selling_price: 10, min_stock: 0
}).id;
const priceMedId = call('medicines:add', {
  name: 'دواء سعر 47', selling_price: 20, min_stock: 0
}).id;
const purchase = call('purchases:complete', {
  supplierId, invoiceNumber: 'P47-1',
  items: [{
    medicineId: medId, batchNumber: 'B47', quantity: 30,
    purchasePrice: 30, sellingPrice: 50, expiryDate: '2028-01-01'
  }]
});
const customerId = call('customers:add',
  { name: 'عميل 47', phone: '01004700001' }).id;
const sale = call('sales:complete', {
  items: [{ id: medId, quantity: 2, unit: 'box' }],
  paidCash: 100
});
const saleItemId = db.prepare(
  'SELECT id FROM sale_items WHERE sale_id = ?').get(sale.saleId).id;
const expenseId = call('expenses:add', {
  title: 'مصروف 47', amount: 5, category: 'أخرى'
}).id;
const requestId = call('requests:add', {
  customerName: 'طالب 47', medicineName: 'دواء ناقص 47'
}).id || db.prepare(
  'SELECT MAX(id) AS id FROM customer_requests').get().id;

// فعل ممثل لكل صلاحية: يُرفض بلا منح وينجح بالمنح وحده.
const ACTIONS = {
  'medicines:view': () => call('medicines:getAll'),
  'medicines:add': () => call('medicines:add', {
    name: 'دواء منح 47', selling_price: 12, min_stock: 0
  }),
  'medicines:price': () => call('medicines:update', {
    id: priceMedId, selling_price: 21,
    expected_selling_price: 20
  }),
  'medicines:delete': () => call('medicines:delete', disposableId),
  'medicines:archive': () => call('medicines:setArchived', {
    id: medId, archived: true
  }),
  'sales:create': () => call('sales:complete', {
    items: [{ id: medId, quantity: 1, unit: 'box' }], paidCash: 50
  }),
  'sales:view': () => call('sales:getAll'),
  'sales:return': () => call('sales:returnPreview', {
    saleId: sale.saleId,
    items: [{ saleItemId, quantity: 1 }],
    reason: 'فحص صلاحية'
  }),
  'suppliers:view': () => call('suppliers:getAll'),
  'suppliers:add': () => call('suppliers:add', { name: 'مورد منح 47' }),
  'purchases:create': () => call('purchases:complete', {
    supplierId, invoiceNumber: 'P47-2',
    items: [{
      medicineId: medId, batchNumber: 'B47-2', quantity: 1,
      purchasePrice: 30, sellingPrice: 50, expiryDate: '2028-01-01'
    }]
  }),
  'purchases:view': () => call('purchases:getAll'),
  'purchases:return': () =>
    call('purchases:getReturnDetails', purchase.purchaseId),
  'expenses:view': () => call('expenses:getAll'),
  'expenses:add': () => call('expenses:add', {
    title: 'مصروف منح 47', amount: 1, category: 'أخرى'
  }),
  'expenses:manage': () => call('expenses:update', {
    id: expenseId, title: 'مصروف 47 معدل', amount: 5,
    category: 'أخرى'
  }),
  'reports:view': () => call('reports:getProfit', 'today'),
  'treasury:view': () => call('treasury:getSummary'),
  'treasury:manual': () => call('treasury:addManual', {
    direction: 'out', amount: 1, notes: 'أجرة توصيل 47'
  }),
  'inventory:adjust': () => call('inventory:getBatches'),
  'audit:view': () => call('audit:getLog', {}),
  'settings:manage': () =>
    call('settings:update', { pharmacy_name: 'صيدلية 47' }),
  'customers:view': () => call('customers:getAll'),
  'customers:manage': () => call('customers:update', {
    id: customerId, name: 'عميل 47', phone: '01004700001'
  }),
  'requests:view': () => call('requests:list', {}),
  'requests:manage': () => call('requests:delete', requestId),
  'training:enter': () => call('training:enter')
};

check('every permission has a representative action',
  ALL.every(p => p === 'users:manage' ||
    p === 'backup:manage' || ACTIONS[p]),
  ALL.filter(p => p !== 'users:manage' &&
    p !== 'backup:manage' && !ACTIONS[p]).join(','));

// مستخدم بلا أي صلاحية: كل فعل يُرفض خادميًا.
const nobody = seedUser('nobody47', 'morning',
  { add: [], remove: SHIFT.slice() });
check('nobody effective permissions empty',
  __exports.permissionsForUser(nobody).length === 0);
for (const permission of Object.keys(ACTIONS)) {
  asUser(nobody);
  let rejected = false;
  try { ACTIONS[permission](); } catch (error) {
    rejected = /صلاحية|غير مسموحة|غير مسموح/.test(error.message);
    if (!rejected) {
      check('denied ' + permission, false, error.message);
      continue;
    }
  }
  check('denied without grant: ' + permission, rejected);
}

// مستخدم بصلاحية واحدة فقط: فعلها ينجح.
for (const permission of Object.keys(ACTIONS)) {
  const granted = seedUser(
    'g47_' + permission.replace(/[^a-z]/gi, '_'), 'morning',
    { add: [permission], remove: SHIFT.filter(p => p !== permission) });
  check('granted alone: ' + permission,
    JSON.stringify(__exports.permissionsForUser(granted)) ===
      JSON.stringify([permission]),
    JSON.stringify(__exports.permissionsForUser(granted)));
  asUser(granted);
  try {
    ACTIONS[permission]();
    check('action works with grant: ' + permission, true);
  } catch (error) {
    check('action works with grant: ' + permission, false,
      error.message);
  }
  if (permission === 'medicines:archive') {
    asUser(owner);
    call('medicines:setArchived', { id: medId, archived: false });
  }
  if (permission === 'training:enter') {
    try { fs.unlinkSync(TRAINING_FLAG_PATH); } catch (e) {}
    try { fs.unlinkSync(TRAINING_NAME_PATH); } catch (e) {}
  }
}

// backup:manage استثناء مقصود (دفعة النسخ 2057): للمالك
// وحده ولا تُمنح لوردية ولو كُتبت في تجاوزها.
const wouldBeBackup = seedUser('backup47', 'morning',
  { add: ['backup:manage'], remove: SHIFT.slice() });
check('backup:manage never effective for shift',
  !__exports.permissionsForUser(wouldBeBackup)
    .includes('backup:manage'));
asUser(wouldBeBackup);
let backupRejected = false;
try { call('backup:listAuto'); } catch (error) {
  backupRejected = /غير مسموحة/.test(error.message);
}
check('backup:listAuto rejected for shift even if granted',
  backupRejected);

// users:manage استثناء مقصود: للمالك وحده ولا تُمنح لوردية.
const wouldBeAdmin = seedUser('admin47', 'morning',
  { add: ['users:manage'], remove: SHIFT.slice() });
check('users:manage never effective for shift',
  !__exports.permissionsForUser(wouldBeAdmin)
    .includes('users:manage'));
asUser(wouldBeAdmin);
let adminRejected = false;
try { call('users:list'); } catch (error) {
  adminRejected = /المالك فقط/.test(error.message);
}
check('users:list rejected for shift even if granted',
  adminRejected);
asUser(owner);
check('users:list works for owner',
  Array.isArray(call('users:list')));

// الواجهة: كل صلاحية لها باب (بطاقة/لوحة/زر فعل).
for (const permission of ALL) {
  const inUi = INDEX_HTML.includes('data-perm="' + permission + '"') ||
    INDEX_HTML.includes(permission + ',') ||
    INDEX_HTML.includes(',' + permission + '"') ||
    INDEX_HTML.includes("'" + permission + "'") ||
    INDEX_HTML.includes('"' + permission + '"');
  check('ui gate exists: ' + permission, inUi);
}
check('treasury card opens with manual alone',
  INDEX_HTML.includes(
    'data-perm-any="treasury:view,treasury:manual"'));
check('treasury summary/history panels need view',
  INDEX_HTML.includes("['treasurySummaryPanel', 'treasury:view']") &&
  INDEX_HTML.includes("['treasuryHistoryPanel', 'treasury:view']"));
check('training card opens with training:enter',
  INDEX_HTML.includes("!hasPerm('training:enter')"));

console.log('phase47 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
