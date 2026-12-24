'use strict';
// المرحلة 107 (داخل 2.19.28): دفعة طلبات العملاء 2327 —
// رحلة متصلة بالمعالجات الحقيقية: ثلاثة طالبين على شحيح
// وشراء جزئي وتنبيه أسبقية وبيع فعلي يحرّك الدرج وحده
// وباقٍ معلّق، ثم كل ناجٍ على حدة.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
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
function expectThrow(name, fn, part) {
  try { fn(); } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase107-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const app = {
  getPath: () => tempDir, setPath: () => {},
  getVersion: () => '2.19.28-test', isPackaged: true,
  on: () => {}, whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain, BrowserWindow: function () {},
  dialog: {
    showSaveDialog: async () => ({ canceled: true }),
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showMessageBox: async () => ({ response: 0 })
  },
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
const { buildXlsx, parseXlsx, parseXlsxRows } =
  require(path.join(REPO, 'xlsx.js'));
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
  '\n;__exports.hashPassword = hashPassword;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const drawer = () => one(
  'SELECT COALESCE(SUM(CASE WHEN direction = \'in\' ' +
  'THEN amount ELSE -amount END), 0) AS d FROM cashbox_transactions').d;
const stockBoxes = (id) => one(
  'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
  'WHERE medicine_id = ?', id).q;

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-107')).lastInsertRowid);
const owner = {
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية الاختبار' });
const supplierId = call('suppliers:add', { name: 'مورد 107' }).id;

// ===== الرحلة: 3 طالبين × علبتين، واصل علبتان =====
const scarceId = call('medicines:add', {
  name: 'Scarce Med 107', selling_price: 200, min_stock: 0,
  arabic_name: 'دواء شحيح ٥٠٠'
}).id;
const reqIds = ['أحمد الأول', 'منى الثانية', 'خالد الثالث'].map(
  (name, i) => call('requests:add', {
    customerName: name, phone: '0100107000' + i,
    medicineId: scarceId, quantity: 2
  }).id);

const purchase = call('purchases:complete', {
  supplierId, invoiceNumber: 'P107-1',
  items: [{
    medicineId: scarceId, batchNumber: 'B107', quantity: 2,
    purchasePrice: 100, sellingPrice: 200,
    expiryDate: '2028-01-01'
  }]
});
const alert = purchase.requestAlerts[0];
check('alert arrived/total/covered/waiting',
  alert && alert.arrived_quantity === 2 &&
  alert.total_requested === 6 && alert.count === 3 &&
  alert.covered_count === 1 && alert.partial_count === 0 &&
  alert.waiting_count === 2,
  JSON.stringify(alert));
check('alert requesters FIFO coverage full/waiting/waiting',
  alert.requesters.map(r => r.coverage_state).join() ===
    'full,waiting,waiting' &&
  alert.requesters[0].customer_name === 'أحمد الأول',
  JSON.stringify(alert.requesters));

const listed = call('requests:list', { status: 'pending' });
check('pending oldest first with cumulative coverage',
  listed.map(r => r.id).join() === reqIds.join() &&
  listed.map(r => r.coverage_state).join() ===
    'full,waiting,waiting' &&
  listed[0].covered_units === 2 &&
  listed[1].covered_units === 0,
  JSON.stringify(listed.map(r => [r.id, r.coverage_state])));
const counts = call('requests:counts');
check('server counts pending/full/waiting',
  counts.pending === 3 && counts.full === 1 &&
  counts.partial === 0 && counts.waiting === 2,
  JSON.stringify(counts));

// بحث مطبّع: «احمد» يجد «أحمد»، و٥٠٠ تجد الصنف
check('normalized search hamza',
  call('requests:list', { status: 'pending', search: 'احمد' })
    .some(r => r.id === reqIds[0]));
check('normalized search eastern digits in phone',
  call('requests:list', {
    status: 'pending', search: '٠١٠٠١٠٧٠٠٠٠'
  }).some(r => r.id === reqIds[0]));

// بيع فعلي للأول: الدرج والمخزون يتحركان بالبيع وحده
const drawerBeforeSale = drawer();
call('sales:complete', {
  items: [{ id: scarceId, quantity: 2 }]
});
check('sale moves drawer +400 and stock to zero',
  drawer() - drawerBeforeSale === 400 &&
  stockBoxes(scarceId) === 0,
  'drawer diff ' + (drawer() - drawerBeforeSale));
const drawerBeforeClose = drawer();
const closed = call('requests:setStatus', {
  id: reqIds[0], status: 'fulfilled', deliveredQuantity: 2
});
check('close after sale moves neither drawer nor stock',
  closed.partial === false && drawer() === drawerBeforeClose &&
  stockBoxes(scarceId) === 0 &&
  one('SELECT status FROM customer_requests WHERE id = ?',
    reqIds[0]).status === 'fulfilled');
check('close audit says delivered/remaining/no-sale',
  one("SELECT details FROM audit_log WHERE action = " +
    "'customer_request_fulfill' AND entity_id = ?",
    reqIds[0]).details.includes('سُلّم 2 (المسلّم كله 2 من أصل 2) وباقي 0') &&
  one("SELECT details FROM audit_log WHERE action = " +
    "'customer_request_fulfill' AND entity_id = ?",
    reqIds[0]).details.includes('الإغلاق لا يبيع'));

// شراء جزئي جديد: علبة واحدة تغطي الثاني جزئيًا
const purchase2 = call('purchases:complete', {
  supplierId, invoiceNumber: 'P107-2',
  items: [{
    medicineId: scarceId, batchNumber: 'B107B', quantity: 1,
    purchasePrice: 100, sellingPrice: 200,
    expiryDate: '2028-01-01'
  }]
});
const alert2 = purchase2.requestAlerts[0];
check('partial arrival covers next partially only',
  alert2.arrived_quantity === 1 &&
  alert2.total_requested === 4 &&
  alert2.covered_count === 0 && alert2.partial_count === 1 &&
  alert2.waiting_count === 1 &&
  alert2.requesters[0].coverage_state === 'partial' &&
  alert2.requesters[0].covered_units === 1,
  JSON.stringify(alert2));

// إغلاق جزئي: سُلّم 1 وباقي 1 معلّق بكمّيته
const partial = call('requests:setStatus', {
  id: reqIds[1], status: 'fulfilled', deliveredQuantity: 1,
  attempt_key: 'phase107-partial-1'
});
const partialRow = one(
  'SELECT status, quantity FROM customer_requests WHERE id = ?',
  reqIds[1]);
check('partial close keeps remainder pending with its quantity',
  partial.partial === true && partial.remainingQuantity === 1 &&
  partialRow.status === 'pending' && partialRow.quantity === 1);
expectThrow('delivered above requested refused', () =>
  call('requests:setStatus', {
    id: reqIds[1], status: 'fulfilled', deliveredQuantity: 5
  }), 'الكمية المسلّمة');
expectThrow('delivered zero refused', () =>
  call('requests:setStatus', {
    id: reqIds[1], status: 'fulfilled', deliveredQuantity: 0
  }), 'الكمية المسلّمة');

// إعادة فتح الملغي بالغلط والمسلّم بالغلط
call('requests:setStatus', { id: reqIds[2], status: 'cancelled' });
call('requests:setStatus', { id: reqIds[2], status: 'pending' });
check('cancelled-by-mistake reopens pending',
  one('SELECT status FROM customer_requests WHERE id = ?',
    reqIds[2]).status === 'pending');
call('requests:setStatus', { id: reqIds[0], status: 'pending' });
check('fulfilled-by-mistake reopens and clears stamp',
  one('SELECT status, fulfilled_by FROM customer_requests ' +
    'WHERE id = ?', reqIds[0]).fulfilled_by === null);
expectThrow('reopen of pending refused', () =>
  call('requests:setStatus', { id: reqIds[0], status: 'pending' }),
  'معلّق بالفعل');
call('requests:setStatus', {
  id: reqIds[0], status: 'fulfilled', deliveredQuantity: 2
});

// ===== مؤرشف وصفر سعر: لا «متوفر» ورفض إضافة المؤرشف =====
const archivedId = call('medicines:add', {
  name: 'Archived Med 107', selling_price: 50, min_stock: 0
}).id;
const archivedReq = call('requests:add', {
  customerName: 'عميل مؤرشف', phone: '01001070009',
  medicineId: archivedId, quantity: 1
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P107-3',
  items: [{
    medicineId: archivedId, batchNumber: 'B107C', quantity: 5,
    purchasePrice: 20, sellingPrice: 50, expiryDate: '2028-01-01'
  }]
});
db.prepare('UPDATE medicines SET is_archived = 1 WHERE id = ?')
  .run(archivedId);
const archivedRow = call('requests:list', { status: 'pending' })
  .find(r => r.id === archivedReq);
check('archived stock never available, reason explicit',
  archivedRow.available_quantity === 0 &&
  archivedRow.stock_quantity === 5 &&
  archivedRow.coverage_state === 'unavailable' &&
  archivedRow.unavailable_reason === 'archived',
  JSON.stringify(archivedRow));
expectThrow('adding request on archived refused server-side', () =>
  call('requests:add', {
    customerName: 'عميل جديد', medicineId: archivedId, quantity: 1
  }), 'مؤرشف');

const zeroId = call('medicines:add', {
  name: 'Zero Price 107', selling_price: 10, min_stock: 0
}).id;
const zeroReq = call('requests:add', {
  customerName: 'عميل صفر', phone: '01001070008',
  medicineId: zeroId, quantity: 1
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P107-4',
  items: [{
    medicineId: zeroId, batchNumber: 'B107D', quantity: 3,
    purchasePrice: 5, sellingPrice: 10, expiryDate: '2028-01-01'
  }]
});
db.prepare('UPDATE medicines SET selling_price = 0 WHERE id = ?')
  .run(zeroId);
const zeroRow = call('requests:list', { status: 'pending' })
  .find(r => r.id === zeroReq);
check('zero-price stock never available, reason explicit',
  zeroRow.available_quantity === 0 &&
  zeroRow.coverage_state === 'unavailable' &&
  zeroRow.unavailable_reason === 'zero_price',
  JSON.stringify(zeroRow));

// ===== اسم حر: ربط لاحق مدقق + تعديل هاتف/كمية + حذف مدقق =====
const freeReq = call('requests:add', {
  customerName: 'عميلة حرة', phone: '0100-wrong',
  medicineName: 'دواء لسه مش في الكتالوج', quantity: 4
}).id;
const lateMedId = call('medicines:add', {
  name: 'Late Med 107', selling_price: 80, min_stock: 0
}).id;
call('requests:link', { id: freeReq, medicineId: lateMedId });
const linked = one(
  'SELECT medicine_id, medicine_name FROM customer_requests ' +
  'WHERE id = ?', freeReq);
check('free-name linked later to catalog',
  linked.medicine_id === lateMedId &&
  linked.medicine_name === 'Late Med 107');
check('link audited with old free name',
  one("SELECT details FROM audit_log WHERE action = " +
    "'customer_request_link' AND entity_id = ?",
    freeReq).details.includes('دواء لسه مش في الكتالوج'));
expectThrow('relink to same medicine refused', () =>
  call('requests:link', { id: freeReq, medicineId: lateMedId }),
  'مرتبط بهذا الصنف');
expectThrow('link to archived refused', () => {
  const f2 = call('requests:add', {
    customerName: 'حر تاني', medicineName: 'حر تاني', quantity: 1
  }).id;
  call('requests:link', { id: f2, medicineId: archivedId });
}, 'مؤرشف');

call('requests:update', {
  id: freeReq, phone: '01009998877', quantity: 3
});
const updated = one(
  'SELECT phone, quantity FROM customer_requests WHERE id = ?',
  freeReq);
check('pending phone/quantity edited',
  updated.phone === '01009998877' && updated.quantity === 3);
const updateAudit = one(
  "SELECT details FROM audit_log WHERE action = " +
  "'customer_request_update' AND entity_id = ?", freeReq).details;
check('edit audited old/new phone and quantity',
  updateAudit.includes('0100-wrong') &&
  updateAudit.includes('01009998877') &&
  updateAudit.includes('من 4 إلى 3'), updateAudit);
expectThrow('edit of fulfilled refused', () =>
  call('requests:update', { id: reqIds[0], phone: '01' }),
  'المعلّقة فقط');

call('requests:delete', freeReq);
const deleteAudit = one(
  "SELECT details FROM audit_log WHERE action = " +
  "'customer_request_delete' AND entity_id = ?", freeReq).details;
check('delete audited with phone and quantity',
  deleteAudit.includes('01009998877') &&
  deleteAudit.includes('الكمية 3'), deleteAudit);

// ===== بلا requests:view: تنبيه شراء عدد فقط خادميًا =====
const receiverId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash,
    role, permissions_override)
  VALUES ('receiver', 'استلام', ?, 'morning', ?)`)
  .run(__exports.hashPassword('receiver-pass-107'),
    JSON.stringify({ remove: ['requests:view'] }))
  .lastInsertRowid);
__exports.setUser({
  id: receiverId, username: 'receiver', display_name: 'استلام',
  role: 'morning',
  permissions_override: JSON.stringify(
    { remove: ['requests:view'] }),
  startedAt: new Date().toISOString()
});
const hiddenPurchase = call('purchases:complete', {
  supplierId, invoiceNumber: 'P107-5',
  items: [{
    medicineId: scarceId, batchNumber: 'B107E', quantity: 1,
    purchasePrice: 100, sellingPrice: 200,
    expiryDate: '2028-01-01'
  }]
});
const hiddenAlert = hiddenPurchase.requestAlerts[0];
const hiddenJson = JSON.stringify(hiddenPurchase.requestAlerts);
check('without requests:view counts only, no names/phones in data',
  hiddenAlert && hiddenAlert.details_hidden === true &&
  hiddenAlert.requesters.length === 0 &&
  hiddenAlert.count >= 1 &&
  !hiddenJson.includes('منى') &&
  !hiddenJson.includes('01001070001'),
  hiddenJson);
expectThrow('without requests:view list refused', () =>
  call('requests:list', { status: 'pending' }), 'صلاحية');
__exports.setUser(owner);

// ===== سقف 500: اقتطاع معلن والأقدم لا يختفي =====
const bulkMedId = call('medicines:add', {
  name: 'Bulk Med 107', selling_price: 10, min_stock: 0
}).id;
const insertBulk = db.prepare(
  'INSERT INTO customer_requests (customer_name, phone, ' +
  'medicine_id, medicine_name, quantity, status, created_at) ' +
  "VALUES (?, '0100', ?, 'Bulk Med 107', 1, 'pending', ?)");
db.transaction(() => {
  for (let i = 0; i < 505; i++) {
    insertBulk.run('عميل جماعي ' + i, bulkMedId,
      '2026-01-01 00:' + String(Math.floor(i / 60)).padStart(2, '0') +
      ':' + String(i % 60).padStart(2, '0'));
  }
})();
const bulkList = call('requests:list', {
  status: 'pending', search: 'جماعي'
});
check('cap 500 with total_matching truncation signal',
  bulkList.length === 500 && bulkList[0].total_matching === 505,
  bulkList.length + '/' +
  (bulkList[0] && bulkList[0].total_matching));
check('oldest pending first under cap',
  bulkList[0].customer_name === 'عميل جماعي 0' &&
  bulkList[499].customer_name === 'عميل جماعي 499');
const bulkCounts = call('requests:counts');
check('server counts not capped at 500',
  bulkCounts.pending >= 505, JSON.stringify(bulkCounts));

console.log('phase107 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
