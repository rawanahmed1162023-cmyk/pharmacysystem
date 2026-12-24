'use strict';

// جولة تغيير سعر البيع أثناء وردية وسلة (2026-12-24):
// تقسيم آجل كامل لا يخترع كاش، فشل تحميل الأدوية لا يمس
// السلة، تأكيد إتمام عند تغير السعر، مسودة شراء لا تدوس
// الرف الجديد ولا سطر غير محفوظ يلوث الذاكرة، تأكيدات
// تعديل الدواء تجتمع، تسعير صفر يتنبه ويدقق، وعدد
// المتأثر يشمل الفرط المفتوح.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const indexJs = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sellerGuide = fs.readFileSync(path.join(root, 'SELLER_GUIDE.md'), 'utf8');

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('ok - ' + name);
  } else {
    failed += 1;
    console.log('FAIL - ' + name +
      (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  }
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
// ---------- خادم حقيقي ----------

const REPO_DIR = root;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase149-'));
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
let relaunchCalls = 0;
let exitCalls = 0;
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.31-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => { relaunchCalls += 1; },
  quit: () => {},
  exit: () => { exitCalls += 1; }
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
const db = require(path.join(root, 'database.js'));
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
let rendererStashedCartCount = 0;
let rendererCartIdentity = '';
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH = path.join(
  tempDir, 'training-pharmacy-name.txt');
const TRAINING_PRINTER_PATH = path.join(
  tempDir, 'training-printer.txt');
const { buildXlsx, parseXlsx } = require(path.join(root, 'xlsx.js'));
function clearTrainingSidecars() {
  for (const sidecar of [TRAINING_NAME_PATH, TRAINING_PRINTER_PATH]) {
    try { fs.unlinkSync(sidecar); } catch (e) { /* غائب */ }
  }
}
const backupHeader = sliceBetween(
  indexJs,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  indexJs, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .split('path.join(__dirname,').join('path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.setCarts = (sale, purchase, stashed) => {' +
  ' rendererCartCount = sale;' +
  ' rendererPurchaseCartCount = purchase;' +
  ' rendererStashedCartCount = stashed; };');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const all = (sql, ...args) => db.prepare(sql).all(...args);
function expectThrow(name, fn, part) {
  try {
    fn();
  } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}
let attemptSeq = 0;
const attempt = (label) => 'phase149-' + label + '-' + (++attemptSeq);
const drawer = () => Math.round(one(`
  SELECT COALESCE(SUM(CASE WHEN direction = 'in'
    THEN amount ELSE -amount END), 0) AS net
  FROM cashbox_transactions`).net * 100) / 100;
const auditLatest = (action) => one(
  'SELECT * FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1',
  action);

// ---------- واجهة: دفعات 1-4 ----------
check('تقسيم آجل كامل لا يخترع كاش عند رفع السعر',
  indexHtml.includes('explicitSplitCoveredNet') &&
  indexHtml.includes('othersCents >= netCents'));
check('تأكيد إتمام عند تغير سعر السلة',
  indexHtml.includes('priceChangedLines') &&
  indexHtml.includes('تتمم البيع بالسعر الجديد؟'));
check('فشل تحميل الأدوية لا يمس السلة',
  indexHtml.includes('!medicinesLoaded && saleItems.length > 0') &&
  indexHtml.includes('saleMedicinesLoadFailed = true;\n    // سلة قائمة')) ;
check('مسودة شراء تحمل سعر الرف وقت كتابتها',
  indexHtml.includes('sellingBase') &&
  indexHtml.includes('draftWasPrefill'));
const addBlock = sliceBetween(indexHtml,
  'purchaseCart.push(item);', 'renderPurchaseCart();');
check('سطر شراء غير محفوظ لا يلوث الذاكرة',
  !addBlock.includes('syncPurchaseMedicineCache'));
check('تأكيدات تعديل الدواء تجتمع في حلقة',
  indexHtml.includes('attempt < 4') &&
  indexHtml.includes('updatePayload[flag]'));
check('ملصق صنف كان صفرًا يتنبه',
  indexHtml.includes('Number(change.oldPrice) >= 0') &&
  indexHtml.includes('بلا سعر'));
check('دليل البائع يوثق قاعدة السلة والمرتجع',
  sellerGuide.includes('تغيير سعر البيع أثناء وردية') &&
  sellerGuide.includes('لا يُخترع له كاش'));
check('اقرأني تقول selling_price سعر رف حالي',
  indexJs.includes('سعر البيع في ورقة الأدوية') &&
  indexJs.includes('لا سعر تاريخي'));

// ---------- خادم: صفر وفرط مفتوح ----------
const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner149', 'مالك 149', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-149')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner149', display_name: 'مالك 149',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
const zeroId = Number(db.prepare(`
  INSERT INTO medicines (name, barcode, selling_price, min_stock, strips_per_box)
  VALUES ('Zero149', '1490001', 0, 0, 3)`).run().lastInsertRowid);
const upd = call('medicines:update', {
  id: zeroId, name: 'Zero149', barcode: '1490001',
  selling_price: 50, min_stock: 0, strips_per_box: 3,
  expected_selling_price: 0
});
check('تسعير صفر من التعديل يرجع تنبيه ملصق',
  upd.priceChange && upd.priceChange.oldPrice === 0 &&
  upd.priceChange.newPrice === 50, upd);
check('تسعير صفر من التعديل يدخل سجل تغيير السعر',
  !!auditLatest('medicine_price_change') &&
  auditLatest('medicine_price_change').details.includes('بلا سعر'),
  auditLatest('medicine_price_change'));

const supplier = call('suppliers:add', {
  name: 'مورد 149', phone: '01000000149',
  attempt_key: attempt('supplier')
});
const zero2Id = Number(db.prepare(`
  INSERT INTO medicines (name, barcode, selling_price, min_stock)
  VALUES ('Zero149B', '1490002', 0, 0)`).run().lastInsertRowid);
const purchase = call('purchases:complete', {
  supplierId: supplier.id, invoiceNumber: 'P149-1',
  paidNow: 0, paymentMethod: 'cash',
  attempt_key: attempt('purchase'),
  items: [{
    medicineId: zero2Id, batchNumber: 'B149', quantity: 10,
    bonusQuantity: 0, purchasePrice: 40, sellingPrice: 60,
    expiryDate: '2028-06-01', expectedSellingPrice: 0,
    sellingPriceEdited: true
  }]
});
check('تسعير صفر من الشراء يرجع تنبيه ملصق',
  purchase.priceChanges.some(c => c.oldPrice === 0 &&
    c.newPrice === 60), purchase.priceChanges);

// فرط مفتوح بلا علب مقفلة يظهر في تأكيد القفزة
const batchId = Number(db.prepare(`
  INSERT INTO batches (medicine_id, batch_number, quantity,
    purchase_price, selling_price, expiry_date)
  VALUES (?, 'OPEN149', 0, 40, 50, '2028-06-01')`)
  .run(zeroId).lastInsertRowid);
db.prepare(`
  INSERT INTO opened_stock (medicine_id, source_batch_id,
    expiry_date, strips_total, strips_remaining, box_cost_cents)
  VALUES (?, ?, '2028-06-01', 3, 2, 4000)`)
  .run(zeroId, batchId);
const jumpError = expectThrow('قفزة سعر تطلب تأكيدًا', () =>
  call('medicines:update', {
    id: zeroId, name: 'Zero149', barcode: '1490001',
    selling_price: 200, min_stock: 0, strips_per_box: 3,
    expected_selling_price: 50
  }), 'PRICE_CONFIRM_REQUIRED');
check('عدد المتأثر يشمل الشريطين المفتوحين لا 0 علبة',
  jumpError && jumpError.message.includes('2 شريط مفتوح') &&
  !jumpError.message.includes('0 علبة قائمة'),
  jumpError && jumpError.message);

console.log('\nphase149: ' + passed + '/' + (passed + failed));
process.exit(failed ? 1 : 0);
