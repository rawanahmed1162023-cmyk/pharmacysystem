'use strict';
// المرحلة 53 (2.14.12): تعطيل حسابات الموظفين السابقين +
// تقرير ربح بفترة محددة، بالمعالجات الحقيقية من index.js على
// قاعدة database.js الحقيقية. الأساس (is_active/setActive/
// الفترة المخصصة) قائم منذ إصدارات سابقة؛ هذه البطارية تثبت
// الاكتمال: دخول مرفوض مدقّق، جلسة حية تموت، مالك لا يُقفل،
// نسبة تاريخية باقية، وربح الشهر/المخصص/كل الفترة متطابق.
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
function near(name, actual, expected) {
  check(name, Math.abs(Number(actual) - expected) < 0.005,
    'actual=' + actual + ' expected=' + expected);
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase53-'));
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
  getVersion: () => '2.14.12-test',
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

// مفتاح اختبار Ed25519 يحل محل مفتاح الإنتاج داخل المنطقة
// المستخرجة فقط (نفس أسلوب phase25) حتى يعمل الدخول والاستعادة
// بالدوال الحقيقية.
const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export({
  type: 'spki', format: 'pem'
});
// Backup/restore helpers in the handler slice use the
// Database constructor and core-table constants declared in
// the index.js head; extract that block verbatim too.
const headConstants = sliceBetween(
  INDEX_JS, "const Database = require('better-sqlite3');",
  'app.whenReady().then(() => {');
const combined = headConstants + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,')
  .replace(
    /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;'
  );
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.getUser = () => currentUser;' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.getMachineCodes = getMachineCodes;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const all = (sql, ...args) => db.prepare(sql).all(...args);

function signPayload(payload) {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8')
    .toString('base64url');
  const sig = crypto.sign(
    null, Buffer.from(b64, 'utf8'), testPair.privateKey);
  return b64 + '.' + sig.toString('base64url');
}

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-53')).lastInsertRowid);
const ownerSession = {
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser({ ...ownerSession });

// ترخيص اختبار صالح حتى تعمل بوابة الدخول الحقيقية.
const machineRaw = __exports.getMachineCodes()[0]
  .replace(/-/g, '').toUpperCase();
db.prepare(
  "INSERT INTO settings (key, value) VALUES ('license_key', ?) " +
  'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
).run(signPayload({
  v: 1, machine: machineRaw, name: 'صيدلية الاختبار',
  issuedAt: new Date().toISOString(), expiresAt: null
}));

// ---------- تجهيز: موظف وردية وبضاعة وبيع منسوب له ----------
const shiftId = call('users:create', {
  username: 'former1', displayName: 'موظف سابق',
  password: 'shift-pass-53', role: 'morning'
}).id;
const shiftSession = {
  id: shiftId, username: 'former1', display_name: 'موظف سابق',
  role: 'morning', permissions_override: null,
  startedAt: new Date().toISOString()
};

const supplierId = call('suppliers:add', { name: 'مورد 53' }).id;
const medId = call('medicines:add', {
  name: 'دواء 53', barcode: '53001',
  selling_price: 50, min_stock: 5
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P53-1',
  items: [{
    medicineId: medId, batchNumber: 'B53', quantity: 100,
    purchasePrice: 30, sellingPrice: 50, expiryDate: '2028-01-01'
  }]
});
const batchId = one(
  'SELECT id FROM batches WHERE medicine_id = ?', medId).id;

// بيع الموظف قبل تعطيله: عمليته التاريخية التي يجب أن تبقى
// منسوبة له في كل الشاشات بعد التعطيل.
__exports.setUser({ ...shiftSession });
const shiftSaleId = call('sales:complete', {
  items: [{ id: medId, quantity: 1, unit: 'box' }],
  paidCash: 50, paidDeferred: 0
}).saleId;
check('shift sale recorded before deactivation',
  one('SELECT created_by FROM sales WHERE id = ?', shiftSaleId)
    .created_by === shiftId);

// ---------- ٦: التعطيل مالك فقط، لا مالك ولا نفسك ----------
expectThrow('shift cannot deactivate anyone (owner only)',
  () => call('users:setActive', { id: shiftId, isActive: false }),
  'المالك');
__exports.setUser({ ...ownerSession });
expectThrow('owner cannot deactivate himself',
  () => call('users:setActive', { id: ownerId, isActive: false }),
  'حسابك الحالي');
expectThrow('deactivating a missing user refused',
  () => call('users:setActive', { id: 99999, isActive: false }),
  'غير موجود');

const deactivated = call('users:setActive',
  { id: shiftId, isActive: false });
check('deactivation succeeds', deactivated.success === true);
check('account kept, only flagged inactive',
  one('SELECT is_active FROM users WHERE id = ?', shiftId)
    .is_active === 0);
const deactAudit = all(
  "SELECT * FROM audit_log WHERE action = 'user_deactivate' " +
  'AND entity_id = ?', shiftId);
check('deactivation audited once with name',
  deactAudit.length === 1 &&
  deactAudit[0].details.includes('موظف سابق') &&
  deactAudit[0].user_id === ownerId,
  JSON.stringify(deactAudit));

const repeat = call('users:setActive',
  { id: shiftId, isActive: false });
check('repeat deactivation is a no-op success',
  repeat.success === true && repeat.unchanged === true);
check('no duplicate audit for the no-op',
  all("SELECT * FROM audit_log WHERE action = 'user_deactivate' " +
    'AND entity_id = ?', shiftId).length === 1);

// ---------- جلسة قائمة عند التعطيل تموت فورًا ----------
__exports.setUser({ ...shiftSession });
check('auth:status no longer reports the dead session',
  call('auth:status').currentUser === null);
check('session actually cleared server-side',
  __exports.getUser() === null);
__exports.setUser({ ...shiftSession });
check('auth:getCurrentUser returns null for deactivated',
  call('auth:getCurrentUser') === null);
__exports.setUser({ ...shiftSession });
expectThrow('guarded operation kills the live session',
  () => call('medicines:getAll'), 'لم يعد نشطًا');
__exports.setUser({ ...shiftSession });
expectThrow('training entry refused for deactivated session',
  () => call('training:enter'), 'لم يعد نشطًا');

// ---------- دخول مرفوض ومدقّق ----------
__exports.setUser(null);
expectThrow('deactivated login refused with clear message',
  () => call('auth:login',
    { username: 'former1', password: 'shift-pass-53' }),
  'معطّل');
check('refused login audited as login_disabled',
  all("SELECT * FROM audit_log WHERE action = 'login_disabled' " +
    'AND entity_id = ?', shiftId).length === 1);
expectThrow('wrong password stays generic (no state leak)',
  () => call('auth:login',
    { username: 'former1', password: 'wrong-pass-53' }),
  'غير صحيحة');

// ---------- النسبة التاريخية باقية في كل الشاشات ----------
__exports.setUser({ ...ownerSession });
const listed = call('users:list')
  .find((u) => u.id === shiftId);
check('users:list still shows the deactivated account',
  listed && listed.is_active === 0);
const filterOpts = call('audit:filterOptions');
const filterUser = filterOpts.users.find((u) => u.id === shiftId);
check('audit filter still lists him, flagged inactive',
  filterUser && filterUser.is_active === 0);
const hisLog = call('audit:getLog', { userId: shiftId, limit: 50 });
check('audit history still attributable to him',
  hisLog.length > 0 &&
  hisLog.every((row) => row.user_id === shiftId));
const salesList = call('sales:getAll', {});
const hisSale = (salesList.sales || salesList)
  .find((s) => s.id === shiftSaleId);
check('his historical sale still listed for owner',
  Boolean(hisSale), JSON.stringify(salesList).slice(0, 200));
const summary = call('reports:shiftSummary', {
  userId: shiftId,
  from: new Date(Date.now() - 86400000).toISOString(),
  to: new Date(Date.now() + 60000).toISOString()
});
check('owner can still review his shift summary',
  summary && summary.user_id === shiftId &&
  summary.sales_count === 1 && summary.sales_total === 50,
  JSON.stringify(summary).slice(0, 200));
expectThrow('username cannot be reused while history exists',
  () => call('users:create', {
    username: 'former1', displayName: 'بديل',
    password: 'shift-pass-53', role: 'evening'
  }), 'مستخدم من قبل');

// ---------- إعادة التفعيل تعيد الدخول ----------
const reactivated = call('users:setActive',
  { id: shiftId, isActive: true });
check('reactivation succeeds', reactivated.success === true);
check('reactivation audited',
  all("SELECT * FROM audit_log WHERE action = 'user_activate' " +
    'AND entity_id = ?', shiftId).length === 1);
__exports.setUser(null);
const relogin = call('auth:login',
  { username: 'former1', password: 'shift-pass-53' });
check('reactivated user can log in again',
  relogin && relogin.id === shiftId);
call('auth:logout');

// ---------- استرداد المالك لا يتركه مقفلًا ----------
db.prepare('UPDATE users SET is_active = 0 WHERE id = ?')
  .run(ownerId);
__exports.setUser(null);
expectThrow('tampered-inactive owner cannot log in',
  () => call('auth:login',
    { username: 'owner', password: 'owner-pass-53' }), 'معطّل');
const recovered = call('auth:recoverOwnerPassword', {
  code: signPayload({
    v: 1, machine: machineRaw, name: 'استعادة',
    kind: 'owner-reset',
    expiresAt: new Date(Date.now() + 2 * 86400000).toISOString()
  }),
  newPassword: 'owner-pass-53b'
});
check('owner recovery succeeds', recovered.success === true);
check('recovery reactivates the owner account',
  one('SELECT is_active FROM users WHERE id = ?', ownerId)
    .is_active === 1);
const ownerLogin = call('auth:login',
  { username: 'owner', password: 'owner-pass-53b' });
check('owner logs in after recovery',
  ownerLogin && ownerLogin.role === 'owner');
call('auth:logout');
__exports.setUser({ ...ownerSession });

// ---------- ٨: ربح بفترة محددة ----------
// بيانات محسوبة يدويًا (سعر بيع 50، شراء 30):
// الشهر الحالي: بيع الموظف 1 علبة (50) + بيع 2 علبة بخصم 10
// (100) + بيع آجل 1 علبة (50) سُدّد كاشًا + مرتجع علبة من
// بيع الخصم + مصروف 20 + جرد عجز علبة (−30).
// الشهر السابق: بيع 1 علبة (50) + مصروف 5.
const saleDiscountId = call('sales:complete', {
  items: [{ id: medId, quantity: 2, unit: 'box' }],
  discount: 10, paidCash: 90, paidDeferred: 0
}).saleId;
const custId = call('customers:add', {
  name: 'عميل 53', phone: '01005300001'
}).id;
call('sales:complete', {
  items: [{ id: medId, quantity: 1, unit: 'box' }],
  paidCash: 0, paidDeferred: 50, customerId: custId
});
const profitBeforeRepay = call('reports:getProfit', 'month');
call('customers:recordPayment', {
  customerId: custId, amount: 50, paymentMethod: 'cash'
});
const profitAfterRepay = call('reports:getProfit', 'month');
near('debt repayment is not profit (accrual at sale)',
  profitAfterRepay.net_profit, profitBeforeRepay.net_profit);

const returnItemId = one(
  'SELECT id FROM sale_items WHERE sale_id = ?',
  saleDiscountId).id;
call('sales:return', {
  saleId: saleDiscountId,
  items: [{ saleItemId: returnItemId, quantity: 1 }],
  reason: 'مرتجع اختبار الفترة',
  requestKey: 'phase53-return-1'
});
call('expenses:add', {
  title: 'مصروف الشهر الحالي', amount: 20,
  category: 'أخرى', notes: ''
});
const batchNow = one(
  'SELECT quantity FROM batches WHERE id = ?', batchId).quantity;
call('inventory:adjust', {
  batchId, countedQuantity: batchNow - 1,
  expectedSystemQuantity: batchNow, reason: 'جرد اختبار'
});

// الشهر السابق: بيع ومصروف يُرجعان بتاريخهما لآخر يوم فيه.
const prevSaleId = call('sales:complete', {
  items: [{ id: medId, quantity: 1, unit: 'box' }],
  paidCash: 50, paidDeferred: 0
}).saleId;
db.prepare(
  "UPDATE sales SET created_at = datetime('now', 'localtime', " +
  "'start of month', '-1 day', '+12 hours') WHERE id = ?"
).run(prevSaleId);
call('expenses:add', {
  title: 'مصروف الشهر السابق', amount: 5,
  category: 'أخرى', notes: ''
});
db.prepare(
  "UPDATE cashbox_transactions SET created_at = " +
  "datetime('now', 'localtime', 'start of month', '-1 day', " +
  "'+12 hours') WHERE source = 'expense' AND notes LIKE " +
  "'%الشهر السابق%'"
).run();

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) +
  '-' + pad(d.getDate());
const monthFrom = ymd(new Date(now.getFullYear(), now.getMonth(), 1));
const today = ymd(now);
const prevFirst = new Date(now.getFullYear(), now.getMonth() - 1, 1);
const prevLast = new Date(now.getFullYear(), now.getMonth(), 0);

const month = call('reports:getProfit', 'month');
const customMonth = call('reports:getProfit',
  { from: monthFrom, to: today });
const prev = call('reports:getProfit',
  { from: ymd(prevFirst), to: ymd(prevLast) });
const allTime = call('reports:getProfit', 'all');
const wide = call('reports:getProfit',
  { from: ymd(prevFirst), to: today });

// الشهر السابق بلا خصم/مرتجع/جرد: 50 − 30 − 5 = 15 بالضبط.
near('previous month net sales', prev.total_sales, 50);
near('previous month cost', prev.total_cost, 30);
near('previous month expenses', prev.total_expenses, 5);
near('previous month net profit', prev.net_profit, 15);
check('previous month invoice count', prev.invoice_count === 1);

// الشهر الحالي من مكوناته المخزنة: بنود 200 − خصم 10 −
// مرتجع (قيمته المخزنة)؛ تكلفة 120 − تكلفة مرتجع 30؛
// مصروف 20؛ جرد −30.
const storedReturn = one(
  'SELECT COALESCE(SUM(line_total), 0) AS v ' +
  'FROM sale_return_items').v;
near('current month net sales', month.total_sales,
  200 - 10 - storedReturn);
near('current month discount', month.total_discount, 10);
near('current month returns', month.total_returns, storedReturn);
near('current month cost after returns', month.total_cost, 90);
near('current month expenses', month.total_expenses, 20);
near('current month inventory adjustment',
  month.total_inventory_adjustment, -30);
near('current month net profit', month.net_profit,
  (200 - 10 - storedReturn - 90) - 20 - 30);
check('current month invoice count', month.invoice_count === 3);

// المخصص المطابق للشهر = الشهر، والواسع = كل الفترة،
// وكل الفترة = الشهر + السابق في كل رقم جمعي.
for (const field of [
  'invoice_count', 'total_sales', 'total_cost', 'gross_profit',
  'total_discount', 'total_returns', 'total_expenses',
  'total_inventory_adjustment', 'net_profit'
]) {
  near('custom month == month: ' + field,
    customMonth[field], month[field]);
  near('wide custom == all: ' + field, wide[field], allTime[field]);
  near('all == month + previous: ' + field,
    allTime[field], Number(month[field]) + Number(prev[field]));
}

expectThrow('unknown period refused, not silent all-time',
  () => call('reports:getProfit', 'quarter'), 'غير صحيحة');
expectThrow('missing period refused',
  () => call('reports:getProfit', undefined), 'غير صحيحة');
expectThrow('reversed custom range refused',
  () => call('reports:getProfit', { from: today, to: monthFrom }),
  'بعد تاريخ نهايتها');
expectThrow('impossible custom date refused',
  () => call('reports:getProfit',
    { from: '2026-02-30', to: today }), 'غير صحيحة');

// ---------- واجهة: الافتراضي الشهر الحالي ومسارات صريحة ----------
check('profit period defaults to current month in UI',
  INDEX_HTML.includes('<option value="month" selected>الشهر الحالي</option>'));
check('period change clears custom dates',
  INDEX_HTML.includes('function onProfitPeriodChange()'));
check('one custom date is an explicit error, not silent fallback',
  INDEX_HTML.includes('اكتب تاريخي الفترة المخصصة معًا'));
check('deactivated labelled in shift/audit user pickers',
  (INDEX_HTML.match(/— معطّل/g) || []).length >= 2);
check('login_disabled has an Arabic audit label',
  INDEX_HTML.includes("login_disabled: 'محاولة دخول بحساب معطّل'"));
const PACKAGE = JSON.parse(
  fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
check('version badge in UI matches package.json',
  /^\d+\.\d+\.\d+$/.test(PACKAGE.version) &&
  INDEX_HTML.includes('الإصدار ' + PACKAGE.version));

console.log('phase53 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
