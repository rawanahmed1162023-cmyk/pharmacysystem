'use strict';

// سلامة هوية التشغيلة دفعة 1 (2026-12-24): حجر
// بالاتجاهين، توأم صفر/فرط، هوية مزدوجة، سبب، إحياء.
// أرقام الجولة: شراء 100×37.43 وبيع 40×50.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const indexJs = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const guide = fs.readFileSync(path.join(root, 'USER_GUIDE.md'), 'utf8');
const sellerGuide = fs.readFileSync(
  path.join(root, 'SELLER_GUIDE.md'), 'utf8');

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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase140-'));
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
const attempt = (label) => 'phase140-' + label + '-' + (++attemptSeq);
const drawer = () => Math.round(one(`
  SELECT COALESCE(SUM(CASE WHEN direction = 'in'
    THEN amount ELSE -amount END), 0) AS net
  FROM cashbox_transactions`).net * 100) / 100;
const auditLatest = (action) => one(
  'SELECT * FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1',
  action);
const stockBoxes = (medicineId) => one(
  'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
  'WHERE medicine_id = ?', medicineId).q;

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner140', 'مالك 140', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-140')).lastInsertRowid);
const owner = {
  id: ownerId, username: 'owner140', display_name: 'مالك 140',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية 140' });
const supplier = call('suppliers:add', {
  name: 'مورد 140', phone: '01000000140',
  attempt_key: attempt('supplier')
});

function addMed(payload) {
  return call('medicines:add', Object.assign({
    min_stock: 0, attempt_key: attempt('med')
  }, payload)).id;
}
function purchase(medicineId, options) {
  const o = options || {};
  return call('purchases:complete', {
    supplierId: supplier.id,
    invoiceNumber: o.invoiceNumber || ('P140-' + (++attemptSeq)),
    paidNow: o.paidNow || 0,
    paymentMethod: 'cash',
    attempt_key: attempt('purchase'),
    items: [{
      medicineId,
      batchNumber: o.batch || ('B140-' + attemptSeq),
      quantity: o.quantity,
      bonusQuantity: o.bonusQuantity || 0,
      purchasePrice: o.cost,
      sellingPrice: o.price,
      expiryDate: o.expiryDate || '2028-06-01'
    }]
  });
}
function sale(medicineId, quantity, options) {
  const o = options || {};
  return call('sales:complete', Object.assign({
    items: [{ id: medicineId, quantity, unit: o.unit || 'box' }],
    attempt_key: attempt('sale')
  }, o.payload || {}));
}
const saleItemOf = (saleId) => one(
  'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id', saleId);


// واجهة ودليل
check('واجهة: مسح سبب التعديل عند الفتح والإلغاء',
  (html.match(/batchEditReason'\)\.value = ''/g) || []).length >= 2);
check('واجهة: تحذير إحياء متناظر ومثال سبب صحيح المعنى',
  html.includes('تنبيه إحياء') &&
  html.includes('التسجيل غلط والصح مكتوب على العلبة') &&
  !html.includes('الصلاحية مكتوبة غلط على العلبة'));
check('دليل: صلاحية قابلة للمنح ووصفة كاشير وغلطة استلام',
  guide.includes('بصلاحية «الجرد وتعديل التشغيلات وتتبعها — التتبع يكشف اسم مشتري التشغيلة وهاتفه»') &&
  guide.includes('الكاشير اللي معهوش الصلاحية') &&
  guide.includes('## غلطة استلام') &&
  guide.includes('مفيش مستند تصحيح فاتورة شراء') &&
  !guide.includes('لتصحيح تشغيلة (للمالك)'));

const medId = addMed({ name:'Batch140', barcode:'1400001', selling_price:50, strips_per_box:3 });
purchase(medId,{quantity:100,cost:37.43,price:50,batch:'B114',expiryDate:'2028-06-01'});
const b114 = one("SELECT * FROM batches WHERE batch_number='B114'");
const sale1 = sale(medId,40);
check('رحلة: شراء 100×37.43 وبيع 40×50 درج 2000 ومخزون 60',
  drawer()===2000 && stockBoxes(medId)===60, {drawer:drawer(),stock:stockBoxes(medId)});
// تشغيلة ثانية سليمة ثم حجر B114
purchase(medId,{quantity:10,cost:37.43,price:50,batch:'C200',expiryDate:'2028-07-01'});
const c200 = one("SELECT * FROM batches WHERE batch_number='C200'");
call('batches:recall',{batchId:b114.id,reason:'خبر سحب اختبار'});
expectThrow('تسمية سليمة برقم محجور بحالة حروف مختلفة ترفض صلبًا',
  ()=>call('batches:update',{batchId:c200.id,batchNumber:'b114',expiryDate:'2028-07-01',reason:'تصحيح رقم',confirmExpiryConflict:true}),
  'محجور أصلًا');
check('رفض الحجر لم يغير الرقم ولا الدرج',
  one('SELECT batch_number FROM batches WHERE id=?',c200.id).batch_number==='C200' && drawer()===2000);
expectThrow('إعادة تسمية المحجورة نفسها ترفض',
  ()=>call('batches:update',{batchId:b114.id,batchNumber:'B999',expiryDate:'2028-06-01',reason:'تصحيح رقم'}),
  'لا يتغير وهي محجورة');
// تصحيح صلاحية المحجورة وحده مسموح ومدقق
call('batches:update',{batchId:b114.id,batchNumber:'B114',expiryDate:'2028-05-01',reason:'التسجيل غلط والصح على العلبة'});
check('صلاحية المحجورة تصحح وحدها وتبقى محجورة',
  one('SELECT expiry_date,recalled_at FROM batches WHERE id=?',b114.id).expiry_date==='2028-05-01' &&
  !!one('SELECT recalled_at FROM batches WHERE id=?',b114.id).recalled_at);
// توأم صفر مقفل له فرط حي: بيع شريط من تشغيلة جديدة بعد فك؟ اصنع دواء ثان
const med2 = addMed({ name:'Batch140B', barcode:'1400002', selling_price:60, strips_per_box:3 });
purchase(med2,{quantity:1,cost:30,price:60,batch:'D300',expiryDate:'2028-06-01'});
sale(med2,1,{unit:'strip'});
const d300 = one("SELECT * FROM batches WHERE batch_number='D300'");
check('توأم صفر مقفل وفرط حي موجود فعلًا',
  d300.quantity===0 && one('SELECT COALESCE(SUM(strips_remaining),0) r FROM opened_stock WHERE source_batch_id=?',d300.id).r===2, d300);
purchase(med2,{quantity:5,cost:30,price:60,batch:'E400',expiryDate:'2028-08-01'});
const e400 = one("SELECT * FROM batches WHERE batch_number='E400'");
const conflictErr = expectThrow('تسمية لرقم توأم صفر بفرط حي بصلاحية مختلفة تحتاج تأكيدًا',
  ()=>call('batches:update',{batchId:e400.id,batchNumber:'d300',expiryDate:'2028-08-01',reason:'تصحيح رقم'}),
  'BATCH_EXPIRY_CONFLICT');
check('نص التعارض يعرض المفتوح 2 وحدة',
  conflictErr.message.includes('مفتوح 2 وحدة'), conflictErr.message);
call('batches:update',{batchId:e400.id,batchNumber:'d300',expiryDate:'2028-08-01',reason:'المورد أعاد الرقم فعلًا',confirmExpiryConflict:true});
check('تجاوز التعارض مدقق بالمفتوح',
  auditLatest('batch_update').details.includes('تجاوز تعارض') &&
  auditLatest('batch_update').details.includes('مفتوح 2 وحدة'),
  auditLatest('batch_update').details);
// هوية مزدوجة كاملة بتغيير الرقم والصلاحية معًا
purchase(med2,{quantity:5,cost:30,price:60,batch:'F500',expiryDate:'2028-09-01'});
const f500 = one("SELECT * FROM batches WHERE batch_number='F500'");
expectThrow('تغيير رقم وصلاحية لمطابقة تشغيلة حية كاملة يحتاج تأكيدًا',
  ()=>call('batches:update',{batchId:f500.id,batchNumber:'D300',expiryDate:'2028-06-01',reason:'تصحيح'}),
  'BATCH_EXPIRY_CONFLICT');
// إحياء منتهية خادميًا مسموح بسبب (التحذير واجهة) ولا يمس الدرج
const med3 = addMed({ name:'Batch140C', barcode:'1400003', selling_price:50 });
purchase(med3,{quantity:10,cost:37.43,price:50,batch:'G600',expiryDate:'2028-06-01'});
const g600 = one("SELECT * FROM batches WHERE batch_number='G600'");
call('batches:update',{batchId:g600.id,batchNumber:'G600',expiryDate:'2020-01-01',reason:'الصح على العلبة منتهي'});
const drawerBefore = drawer();
call('batches:update',{batchId:g600.id,batchNumber:'G600',expiryDate:'2028-06-01',reason:'التسجيل كان غلط والصح على العلبة'});
check('إحياء بسبب مدقق والدرج ثابت',
  drawer()===drawerBefore && auditLatest('batch_update').details.includes('2020-01-01'));

// رجوع كريم: محجورة بتوأم محجور وتصحيح صلاحية وحده
const med4 = addMed({ name:'Batch140D', barcode:'1400004', selling_price:50 });
purchase(med4,{quantity:10,cost:37.43,price:50,batch:'R100',expiryDate:'2028-06-01'});
purchase(med4,{quantity:10,cost:37.43,price:50,batch:'R100',expiryDate:'2028-06-01'});
const rRows = all("SELECT * FROM batches WHERE batch_number='R100' ORDER BY id");
call('batches:recall',{batchId:rRows[0].id,reason:'خبر سحب',confirmAllMatching:true});
call('batches:update',{batchId:rRows[0].id,batchNumber:'R100',expiryDate:'2028-05-01',reason:'الصح على العلبة',confirmExpiryConflict:true});
check('محجورة بتوأم محجور: تصحيح صلاحية وحده يعدي وتبقى محجورة',
  one('SELECT expiry_date,recalled_at FROM batches WHERE id=?',rRows[0].id).expiry_date==='2028-05-01' &&
  !!one('SELECT recalled_at FROM batches WHERE id=?',rRows[0].id).recalled_at);

expectThrow('شراء برقم محجور بحالة حروف مختلفة يرفض صلبًا',
  ()=>purchase(medId,{quantity:10,cost:37.43,price:50,batch:'b114',expiryDate:'2028-06-01'}),
  'محجور أصلًا');
const med5 = addMed({ name:'Batch140E', barcode:'1400005', selling_price:50 });
purchase(med5,{quantity:5,cost:30,price:50,batch:'S200',expiryDate:'2028-06-01'});
purchase(med5,{quantity:5,cost:30,price:50,batch:'s200',expiryDate:'2028-06-01'});
const sRows = all("SELECT * FROM batches WHERE UPPER(batch_number)='S200' ORDER BY id");
expectThrow('حجر توأم مختلف حالة الحروف يعرض الكل قبل التأكيد',
  ()=>call('batches:recall',{batchId:sRows[0].id,reason:'سحب'}),
  'RECALL_TWINS_CONFIRM');
call('batches:recall',{batchId:sRows[0].id,reason:'سحب',confirmAllMatching:true});
check('حجر الكل شمل التوأم مختلف الحالة',
  all("SELECT recalled_at FROM batches WHERE UPPER(batch_number)='S200'").every(r=>!!r.recalled_at));
console.log('phase140: '+passed+'/'+(passed+failed));
process.exit(failed===0?0:1);
