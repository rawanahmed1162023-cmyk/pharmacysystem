'use strict';
// دفعة 2026-12-14 الخادمية: تسوية/تقفيل، مرتجع شراء بوسيلة
// رد، صلاحيات طازجة، تصدير وتسميات، idempotency وذرية
// تدقيق، تقارير وحدود مدخلات، تصدير مجزأ.
// المعالجات الحقيقية من index.js على قاعدة database.js.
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase62-'));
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
  getVersion: () => 'test',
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
const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export({
  type: 'spki', format: 'pem'
});
// Database وثوابت النسخ انتقلت لرأس index.js قبل whenReady
// بين علامتي التهيئة؛ تُستخرج وتُسبق للشريحة الرئيسية.
const backupHeader = sliceBetween(INDEX_JS,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,')
  .replace(
    /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;'
  );
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;' +
  '\n;__exports.BACKUP_CORE_TABLES = BACKUP_CORE_TABLES;' +
  '\n;__exports.EXPORT_TABLES = EXPORT_TABLES;' +
  '\n;__exports.RESTORE_REQUIRED_TABLES = RESTORE_REQUIRED_TABLES;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const count = (table) =>
  one('SELECT COUNT(*) AS c FROM ' + table).c;
const cashboxSum = (direction, source) => Number(one(
  'SELECT COALESCE(SUM(amount),0) AS s FROM cashbox_transactions ' +
  'WHERE direction = ? AND source = ?', direction, source).s);

const periodStart = new Date(Date.now() - 60000).toISOString();
const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner62', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-62')).lastInsertRowid);
const ownerSession = { id: ownerId, username: 'owner62',
  display_name: 'المالك', role: 'owner',
  permissions_override: null, startedAt: periodStart };
__exports.setUser({ ...ownerSession });
const all = (sql, ...args) => db.prepare(sql).all(...args);
const med = id => one('SELECT * FROM medicines WHERE id = ?', id);
const future = '2028-01-01';

// تقريب مبلغ الخصم لأعلى إلى أقرب نصف جنيه (قرار المالك
// 2026-12-19): نسبة ومبلغ، سقف وردية بلا استغلال يدوي،
// مرتجع بمعامل الخصم، آجل، تقسيم دفع، ربح، تنبيه مالك.
function seedMed(name, barcode, selling, purchase, qty) {
  const id = Number(db.prepare(`
    INSERT INTO medicines (name, barcode, selling_price, min_stock)
    VALUES (?, ?, ?, 0)`).run(name, barcode, selling).lastInsertRowid);
  db.prepare(`
    INSERT INTO batches
      (medicine_id, batch_number, quantity, purchase_price,
       selling_price, expiry_date)
    VALUES (?, ?, ?, ?, ?, ?)`)
    .run(id, 'B62-' + barcode, qty || 100, purchase, selling, future);
  return id;
}
const med1050 = seedMed('دواء 62-أ', '62001', 10.5, 6.01);
const med100 = seedMed('دواء 62-ب', '62002', 100, 60.01);
const customerId = call('customers:add', {
  name: 'عميل 62', phone: '01000000062'
}).id;
const shiftId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('shift62', 'شيفت', ?, 'morning')`)
  .run(__exports.hashPassword('shift-pass-62')).lastInsertRowid);
const asShift = () => __exports.setUser({
  id: shiftId, username: 'shift62', display_name: 'شيفت',
  role: 'morning', permissions_override: null, startedAt: periodStart
});
const asOwner = () => __exports.setUser({ ...ownerSession });
const saleRow = id => one('SELECT * FROM sales WHERE id = ?', id);

// 1) خصم نسبة عند سقف الوردية بالضبط: 5٪ من 10.50 = 0.525
//    دقيقًا، يمر ويصبح خصم 1.00 وصافي 9.50 (قرار المالك).
asShift();
const pctSale = call('sales:complete', {
  items: [{ id: med1050, quantity: 1, unit: 'box' }],
  discount: 1, discountType: 'percent', discountValue: 5,
  paidCash: 9.5
});
near('shift 5% of 10.50 discount rounds to 1.00', pctSale.discount, 1);
near('shift 5% of 10.50 net 9.50', pctSale.total, 9.5);
near('stored discount 1.00', saleRow(pctSale.saleId).discount, 1);
near('stored net 9.50', saleRow(pctSale.saleId).total, 9.5);

// النسبة صحيحة فقط: 5.01٪ و4.99٪ تُرفضان أصلًا، ونسبة
// صحيحة تحت السقف تمر مقربة، و6٪ الصحيحة تُرفض بالسقف.
for (const fractional of [5.01, 4.99, 5.1, 0.5]) {
  expectThrow('shift fractional percent ' + fractional + ' refused',
    () => call('sales:complete', {
      items: [{ id: med1050, quantity: 1, unit: 'box' }],
      discount: 1, discountType: 'percent',
      discountValue: fractional, paidCash: 9.5
    }), 'عددًا صحيحًا بدون كسور');
}
expectThrow('shift whole 6% refused by 5% cap',
  () => call('sales:complete', {
    items: [{ id: med1050, quantity: 1, unit: 'box' }],
    discount: 1, discountType: 'percent', discountValue: 6,
    paidCash: 9.5
  }), 'سقف خصم');
const underSale = call('sales:complete', {
  items: [{ id: med1050, quantity: 1, unit: 'box' }],
  discount: 0.5, discountType: 'percent', discountValue: 4,
  paidCash: 10
});
near('shift whole 4% passes, discount 0.50', underSale.discount, 0.5);
const threeSale = call('sales:complete', {
  items: [{ id: med1050, quantity: 1, unit: 'box' }],
  discount: 0.5, discountType: 'percent', discountValue: 3,
  paidCash: 10
});
near('shift whole 3% passes, discount 0.50', threeSale.discount, 0.5);

// 2) مبلغ مكتوب يدويًا يُفحص بمبلغه المقرب: 0.51 تُرفض
//    (تصبح 1.00 فوق السقف) و0.50 تمر. لا استغلال للتقريب.
expectThrow('shift manual 0.51 refused (rounds to 1.00 over cap)',
  () => call('sales:complete', {
    items: [{ id: med1050, quantity: 1, unit: 'box' }],
    discount: 1, discountType: 'amount', discountValue: 0.51,
    paidCash: 9.5
  }), 'سقف خصم');
const manualSale = call('sales:complete', {
  items: [{ id: med1050, quantity: 1, unit: 'box' }],
  discount: 0.5, discountType: 'amount', discountValue: 0.5,
  paidCash: 10
});
near('shift manual 0.50 passes', manualSale.total, 10);
// الحمولة القديمة بلا نوع = مبلغ يدوي بنفس القاعدة
expectThrow('legacy payload 0.51 refused as manual amount',
  () => call('sales:complete', {
    items: [{ id: med1050, quantity: 1, unit: 'box' }],
    discount: 0.51, paidCash: 9.5
  }), 'سقف خصم');
// مبلغ مرسل لا يطابق إعادة حساب الخادم يُرفض
expectThrow('mismatched final discount refused',
  () => call('sales:complete', {
    items: [{ id: med1050, quantity: 1, unit: 'box' }],
    discount: 0.5, discountType: 'percent', discountValue: 5,
    paidCash: 10
  }), 'بيانات الخصم');
expectThrow('bad discount type refused',
  () => call('sales:complete', {
    items: [{ id: med1050, quantity: 1, unit: 'box' }],
    discount: 1, discountType: 'evil', discountValue: 5,
    paidCash: 9.5
  }), 'بيانات الخصم');

// 3) مالك: مبلغ 5.25 يصبح 5.50، ونسبة صحيحة 33٪ من 100
//    تصبح 33.00، ونسبة كسرية تُرفض حتى للمالك، وخصم صغير
//    0.01 يصبح 0.50. الصافي مضاعفات نصف.
asOwner();
const ownerAmount = call('sales:complete', {
  items: [{ id: med100, quantity: 1, unit: 'box' }],
  discount: 5.5, discountType: 'amount', discountValue: 5.25,
  paidCash: 94.5
});
near('owner manual 5.25 rounds to 5.50', ownerAmount.discount, 5.5);
near('owner manual net 94.50', ownerAmount.total, 94.5);
const ownerPct = call('sales:complete', {
  items: [{ id: med100, quantity: 1, unit: 'box' }],
  discount: 33, discountType: 'percent', discountValue: 33,
  paidCash: 67
});
near('owner whole 33% of 100 is 33.00', ownerPct.discount, 33);
expectThrow('owner fractional 33.33% refused',
  () => call('sales:complete', {
    items: [{ id: med100, quantity: 1, unit: 'box' }],
    discount: 33.5, discountType: 'percent', discountValue: 33.33,
    paidCash: 66.5
  }), 'عددًا صحيحًا بدون كسور');
const ownerTiny = call('sales:complete', {
  items: [{ id: med1050, quantity: 1, unit: 'box' }],
  discount: 0.5, discountType: 'amount', discountValue: 0.01,
  paidCash: 10
});
near('owner manual 0.01 rounds to 0.50', ownerTiny.discount, 0.5);
// خصم كامل ونسبة فوق 100 محصورة بالإجمالي
const fullSale = call('sales:complete', {
  items: [{ id: med1050, quantity: 1, unit: 'box' }],
  discount: 10.5, discountType: 'percent', discountValue: 150,
  paidCash: 0, confirmBelowCost: true
});
near('percent over 100 capped at subtotal', fullSale.discount, 10.5);
near('full discount net zero', fullSale.total, 0);
expectThrow('manual amount above subtotal refused',
  () => call('sales:complete', {
    items: [{ id: med1050, quantity: 1, unit: 'box' }],
    discount: 11, discountType: 'amount', discountValue: 11,
    paidCash: 0
  }), 'أكبر من إجمالي');

// 4) تقسيم دفع وآجل على صافي مقرب 9.50
asShift();
const splitSale = call('sales:complete', {
  items: [{ id: med1050, quantity: 1, unit: 'box' }],
  discount: 1, discountType: 'percent', discountValue: 5,
  customerId, paidCash: 4.5, paidCard: 3, paidDeferred: 2
});
near('split net 9.50', splitSale.total, 9.5);
near('split cash', splitSale.paidCash, 4.5);
near('split card', splitSale.paidCard, 3);
near('split deferred', splitSale.paidDeferred, 2);
near('stored deferred 2', saleRow(splitSale.saleId).deferred_amount, 2);

// 5) مرتجع بمعامل الخصم المقرب: فاتورة علبتين 21.00 خصم
//    5٪ = 1.05 دقيقًا يصبح 1.50، صافي 19.50. مرتجع علبة
//    يسترد نصف الصافي 9.75 بمعامل الخصم، والثانية تكمل.
const twoSale = call('sales:complete', {
  items: [{ id: med1050, quantity: 2, unit: 'box' }],
  discount: 1.5, discountType: 'percent', discountValue: 5,
  paidCash: 19.5
});
near('two-box 5% discount 1.05 rounds to 1.50', twoSale.discount, 1.5);
near('two-box net 19.50', twoSale.total, 19.5);
const twoItem = one(
  'SELECT * FROM sale_items WHERE sale_id = ?', twoSale.saleId);
const ret1 = call('sales:return', {
  saleId: twoSale.saleId,
  items: [{ saleItemId: twoItem.id, quantity: 1 }],
  reason: 'مرتجع اختبار تقريب الخصم'
});
near('partial return refund by discount factor 9.75',
  ret1.totalRefund, 9.75);
const ret2 = call('sales:return', {
  saleId: twoSale.saleId,
  items: [{ saleItemId: twoItem.id, quantity: 1 }],
  reason: 'مرتجع اختبار تقريب الخصم'
});
near('second return completes net 19.50',
  ret1.totalRefund + ret2.totalRefund, 19.5);

// 6) ربح وتقارير على الخصم المقرب الفعلي
asOwner();
const profit = call('reports:getProfit', 'all');
const storedDiscounts = Number(one(
  'SELECT COALESCE(SUM(discount),0) AS s FROM sales').s);
near('report total_discount equals stored rounded discounts',
  profit.total_discount, storedDiscounts);
check('every stored discount is a half-pound multiple',
  all('SELECT discount FROM sales').every(r =>
    Math.round(r.discount * 100) % 50 === 0));
check('every stored net is a half-pound multiple',
  all('SELECT total FROM sales').every(r =>
    Math.round(r.total * 100) % 50 === 0));

// 7) تنبيه مالك فوق 25٪ على النسبة الفعلية بعد التقريب:
//    25٪ من 10.50 = 2.625 تصبح 3.00 أي 28.6٪، والتجاوز
//    يُسجل بالقيم الفعلية لا المرسلة.
const warnSale = call('sales:complete', {
  items: [{ id: med1050, quantity: 1, unit: 'box' }],
  discount: 3, discountType: 'percent', discountValue: 25,
  paidCash: 7.5,
  confirmedOverrides: [{ type: 'owner_discount', discount: 2.63, percent: 25 }]
});
near('owner 25% of 10.50 rounds to 3.00', warnSale.discount, 3);
const dLog = one(
  "SELECT * FROM audit_log WHERE action='sale_override_discount' " +
  'ORDER BY id DESC LIMIT 1');
check('override audit carries actual rounded discount',
  dLog && dLog.details.includes('3 جنيه'), dLog && dLog.details);
check('override audit carries actual percent 28.6',
  dLog && dLog.details.includes('28.6'), dLog && dLog.details);


// 8) نسب الإعدادات صحيحة فقط: سقف الوردية وحد تنبيه المالك.
//    الكسر يُرفض في settings:update، والقيمة القديمة الكسرية
//    المخزنة مباشرة لا تُقرأ 5.5 بل يرجع السقف للافتراضي 5.
asOwner();
expectThrow('settings fractional shift cap refused',
  () => call('settings:update',
    { shift_discount_cap_percent: '5.5' }),
  'نسبة الخصم في الإعدادات');
expectThrow('settings fractional owner warn refused',
  () => call('settings:update',
    { owner_discount_warn_percent: '25.1' }),
  'نسبة الخصم في الإعدادات');
call('settings:update', {
  shift_discount_cap_percent: '5',
  owner_discount_warn_percent: '25'
});
check('settings whole percents accepted',
  call('settings:getAll').shift_discount_cap_percent === '5' &&
  call('settings:getAll').owner_discount_warn_percent === '25');
db.prepare(
  "UPDATE settings SET value = '5.5' " +
  "WHERE key = 'shift_discount_cap_percent'").run();
asShift();
expectThrow('legacy fractional cap falls back to whole 5',
  () => call('sales:complete', {
    items: [{ id: med1050, quantity: 1, unit: 'box' }],
    discount: 1, discountType: 'percent', discountValue: 6,
    paidCash: 9.5
  }), 'سقف خصم');
asOwner();
call('settings:update', { shift_discount_cap_percent: '5' });

console.log(`phase62-node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
