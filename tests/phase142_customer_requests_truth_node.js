'use strict';
// المرحلة 142: صدق دفتر طلبات العملاء — رحلة كاملة
// بالمعالجات الحقيقية: مكرر مطابق، شراء وتغطية، بيع
// وتذكير إغلاق، تسليم جزئي بمفتاح محاولة وإعادة إرسال،
// أصل ومسلّم، إعادة ربط، يتيم إعادة فتح، فلتر وصل دوره.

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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase142-'));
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
  .run(__exports.hashPassword('owner-pass-142')).lastInsertRowid);
const owner = {
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية الاختبار' });
const supplierId = call('suppliers:add', { name: 'مورد 142' }).id;


const medId = call('medicines:add', {
  name: 'Concor 5 142', selling_price: 50, min_stock: 0,
  arabic_name: 'كونكور 5'
}).id;
const wrongId = call('medicines:add', {
  name: 'Concor 10 142', selling_price: 60, min_stock: 0,
  arabic_name: 'كونكور 10'
}).id;

// ثلاثة طلبات ×10 والرابع مكرر مطابق للثاني
const ids = [];
ids.push(call('requests:add', {
  customerName: 'أول', phone: '01001420001',
  medicineId: medId, quantity: 10
}).id);
ids.push(call('requests:add', {
  customerName: 'ثاني', phone: '01001420002',
  medicineId: medId, quantity: 10
}).id);
expectThrow('exact duplicate same phone+item warns', () =>
  call('requests:add', {
    customerName: 'ثاني تاني', phone: '+20 100 142 0002',
    medicineId: medId, quantity: 10
  }), 'DUPLICATE_REQUEST_CONFIRM');
check('rejected duplicate keeps total requested 20 at that point',
  call('requests:list', { status: 'pending' })
    .filter(r => r.medicine_id === medId)
    .reduce((sum, r) => sum + r.quantity, 0) === 20);
const dupConfirmed = call('requests:add', {
  customerName: 'ثاني طلب جديد', phone: '01001420002',
  medicineId: medId, quantity: 1,
  confirmDuplicateRequest: true
});
check('confirmed duplicate saves as its own request',
  dupConfirmed.id > 0);
call('requests:delete', dupConfirmed.id);
ids.push(call('requests:add', {
  customerName: 'ثالث', phone: '01001420003',
  medicineId: wrongId, quantity: 10
}).id);
// ربط خاطئ يُصحح بلا فقد الدور
call('requests:link', { id: ids[2], medicineId: medId });
const relinked = one(
  'SELECT medicine_id, created_at FROM customer_requests ' +
  'WHERE id = ?', ids[2]);
check('relink pending to correct concentration',
  relinked.medicine_id === medId);
check('relink audited old and new',
  one("SELECT details FROM audit_log WHERE action = " +
    "'customer_request_link' AND entity_id = ? ORDER BY id DESC",
    ids[2]).details.includes('Concor 10 142') &&
  one("SELECT details FROM audit_log WHERE action = " +
    "'customer_request_link' AND entity_id = ? ORDER BY id DESC",
    ids[2]).details.includes('Concor 5 142'));

// شراء 15×37.43=561.45: تغطية 10 كامل+5 جزئي+0 منتظر
const purchase = call('purchases:complete', {
  supplierId, invoiceNumber: 'P142-1',
  items: [{
    medicineId: medId, batchNumber: 'B142', quantity: 15,
    purchasePrice: 37.43, sellingPrice: 50,
    expiryDate: '2028-01-01'
  }]
});
const alert = purchase.requestAlerts[0];
check('purchase total 15x37.43=561.45 paid cash, stock 15, due 0',
  Math.abs(purchase.total - 561.45) < 0.005 &&
  Math.abs(purchase.paidNow - 561.45) < 0.005 &&
  purchase.due === 0 && stockBoxes(medId) === 15,
  JSON.stringify(purchase));
check('coverage 10 full + 5 partial + 0 waiting of 30',
  alert.covered_count === 1 && alert.partial_count === 1 &&
  alert.waiting_count === 1 && alert.total_requested === 30 &&
  alert.requesters.map(r => r.covered_units).join() === '10,5,0',
  JSON.stringify(alert));
const arrived = call('requests:list', { status: 'arrived' });
check('arrived filter full+partial only',
  arrived.map(r => r.id).join() === ids[0] + ',' + ids[1],
  JSON.stringify(arrived.map(r => r.id)));

// بيع 10 للأول: الدرج +500 وتذكير إغلاق بلا أسماء
const drawerBefore = drawer();
const sale = call('sales:complete', {
  items: [{ id: medId, quantity: 10 }]
});
check('sale drawer +500, reminder counts only',
  drawer() - drawerBefore === 500 &&
  sale.pendingRequestReminders.length === 1 &&
  sale.pendingRequestReminders[0].pendingCount === 3 &&
  !JSON.stringify(sale.pendingRequestReminders)
    .includes('01001420001'),
  JSON.stringify(sale.pendingRequestReminders));
const drawerBeforeClose = drawer();
call('requests:setStatus', {
  id: ids[0], status: 'fulfilled', deliveredQuantity: 10,
  attempt_key: 'phase142-close-first'
});
check('full close moves neither drawer nor stock (5 left)',
  drawer() === drawerBeforeClose && stockBoxes(medId) === 5);

// تسليم جزئي 2 من 5 المتبقية للثاني بعد بيع 5 له:
// أولًا عدّل باقيه لخمسة كما في مثال التقرير
call('requests:update', { id: ids[1], quantity: 5 });
const partialPayload = {
  id: ids[1], status: 'fulfilled', deliveredQuantity: 2,
  attempt_key: 'phase142-partial-1'
};
expectThrow('partial without attempt key refused server-side', () =>
  call('requests:setStatus', {
    id: ids[1], status: 'fulfilled', deliveredQuantity: 2
  }), 'مفتاح محاولة');
const drawerBeforePartial = drawer();
const partial = call('requests:setStatus', partialPayload);
check('partial close moves neither drawer nor stock',
  drawer() === drawerBeforePartial && stockBoxes(medId) === 5);
const replay = call('requests:setStatus', partialPayload);
const rowAfter = one(
  'SELECT quantity, original_quantity, delivered_quantity, ' +
  'status FROM customer_requests WHERE id = ?', ids[1]);
check('partial 2 of 5 leaves 3, original/delivered kept',
  partial.remainingQuantity === 3 &&
  rowAfter.quantity === 3 &&
  rowAfter.original_quantity === 5 &&
  rowAfter.delivered_quantity === 2 &&
  rowAfter.status === 'pending',
  JSON.stringify(rowAfter));
check('resend same attempt replays, no second deduction',
  replay.attemptReplay === true &&
  one('SELECT quantity FROM customer_requests WHERE id = ?',
    ids[1]).quantity === 3);
check('one audit line for the partial delivery',
  one("SELECT COUNT(*) AS c FROM audit_log WHERE action = " +
    "'customer_request_fulfill' AND entity_id = ?",
    ids[1]).c === 1);
expectThrow('same attempt key different data refused', () =>
  call('requests:setStatus', {
    id: ids[1], status: 'fulfilled', deliveredQuantity: 1,
    attempt_key: 'phase142-partial-1'
  }), 'مستخدم لطلب مختلف');
// إكمال الباقي: سُلّم كله 5 من أصل 5
const completed = call('requests:setStatus', {
  id: ids[1], status: 'fulfilled', deliveredQuantity: 3,
  attempt_key: 'phase142-partial-2'
});
check('completing close moves neither drawer nor stock',
  drawer() === drawerBeforePartial && stockBoxes(medId) === 5);
check('delivered total 5 of original 5',
  completed.deliveredTotal === 5 &&
  completed.originalQuantity === 5 &&
  one('SELECT delivered_quantity FROM customer_requests ' +
    'WHERE id = ?', ids[1]).delivered_quantity === 5);
// إعادة فتح المتمّم ترجع الأصل والمسلّم صفر
call('requests:setStatus', {
  id: ids[1], status: 'pending',
  attempt_key: 'phase142-reopen-1'
});
const reopened = one(
  'SELECT quantity, delivered_quantity, status ' +
  'FROM customer_requests WHERE id = ?', ids[1]);
check('reopen fulfilled restores original, delivered 0',
  reopened.quantity === 5 &&
  reopened.delivered_quantity === 0 &&
  reopened.status === 'pending', JSON.stringify(reopened));

// يتيم إعادة الفتح: دواء بلا تعامل يُحذف بعد إتمام طلبه
const orphanMed = call('medicines:add', {
  name: 'Orphan Med 142', selling_price: 30, min_stock: 0
}).id;
const orphanReq = call('requests:add', {
  customerName: 'يتيم', phone: '01001420009',
  medicineId: orphanMed, quantity: 2
}).id;
call('requests:setStatus', {
  id: orphanReq, status: 'fulfilled', deliveredQuantity: 2
});
db.prepare('DELETE FROM medicines WHERE id = ?').run(orphanMed);
call('requests:setStatus', {
  id: orphanReq, status: 'pending',
  attempt_key: 'phase142-orphan-reopen'
});
const orphanRow = one(
  'SELECT medicine_id, medicine_name, status ' +
  'FROM customer_requests WHERE id = ?', orphanReq);
check('orphan reopen becomes free name, linkable',
  orphanRow.medicine_id === null &&
  orphanRow.medicine_name === 'Orphan Med 142' &&
  orphanRow.status === 'pending', JSON.stringify(orphanRow));
call('requests:link', { id: orphanReq, medicineId: medId });
check('orphan relinked after reopen',
  one('SELECT medicine_id FROM customer_requests WHERE id = ?',
    orphanReq).medicine_id === medId);

// مكرر عبر الصورتين (رجوع كريم): حر ثم كتالوج وبالعكس
const crossFree = call('requests:add', {
  customerName: 'عابر', phone: '01001420011',
  medicineName: 'كونكور 5', quantity: 10
}).id;
expectThrow('free arabic then catalog same phone warns', () =>
  call('requests:add', {
    customerName: 'عابر', phone: '01001420011',
    medicineId: medId, quantity: 10
  }), 'DUPLICATE_REQUEST_CONFIRM');
call('requests:delete', crossFree);
const crossCatalog = call('requests:add', {
  customerName: 'عابر تاني', phone: '01001420012',
  medicineId: medId, quantity: 10
}).id;
expectThrow('catalog then free name same phone warns', () =>
  call('requests:add', {
    customerName: 'عابر تاني', phone: '+201001420012',
    medicineName: 'Concor 5 142', quantity: 10
  }), 'DUPLICATE_REQUEST_CONFIRM');
call('requests:delete', crossCatalog);

// اسم حر وعدّاده
const freeReq = call('requests:add', {
  customerName: 'حر', phone: '01001420010',
  medicineName: 'دواء حر 142', quantity: 1
}).id;
const counts = call('requests:counts');
check('free_name counted server-side',
  counts.free_name >= 1, JSON.stringify(counts));

// تسميات صادقة في الكود
const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
const userGuide = fs.readFileSync(
  path.join(REPO, 'USER_GUIDE.md'), 'utf8');
const sellerGuide = fs.readFileSync(
  path.join(REPO, 'SELLER_GUIDE.md'), 'utf8');
check('audit labels update/link arabic',
  INDEX_JS.includes(
    "customer_request_update: 'تعديل طلب عميل'") &&
  INDEX_JS.includes(
    "customer_request_link: 'ربط طلب عميل بصنف'"));
check('permission labels honest server+ui',
  INDEX_JS.includes('عرض طلبات العملاء بهواتفها وحذفها نهائيًا') &&
  html.includes('عرض طلبات العملاء بهواتفها وحذفها نهائيًا'));
check('alert title by coverage, no unconditional call-them',
  html.includes('لسه ما غطّتش دور حد') &&
  !html.includes('اتصل بهم:'));
check('opened loose in medicine options + arrived filter',
  html.includes('شريط مفتوح') &&
  html.includes('value="arrived"'));
check('restore fingerprint carries new columns optional',
  INDEX_JS.includes(
    '"original_quantity":["INTEGER",0,null,0,1]') &&
  INDEX_JS.includes(
    '"delivered_quantity":["INTEGER",0,null,0,1]'));
check('guide promise corrected + seller disclosure',
  !userGuide.includes('سيذكّرك البرنامج به عند وصول الدواء') &&
  sellerGuide.includes('دفتر طلبات العملاء'));

console.log('phase142 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
