'use strict';

// المرحلة 89 (2.19.21): دفعة الجرد.
// المانع: مرتجع شراء فائضه رُدّ من المورد بوسيلة غير نقدية
// لفاتورة مسددة كاملة كان يتحول نقدًا وهميًا عند إعادة
// التشغيل (معالج بدء التشغيل يملأ cash_refund=total_refund
// دون فحص الردود غير النقدية) فيتضاعف في الكشف والمطبوعة
// ويصنع عجز درج وهميًا. مثال: شراء 100×60=6,000 فيزا
// كاملة، مرتجع 10=600 رد فيزا والمستحق صفر؛ بعد إعادة
// التشغيل لازم يفضل كاش 0 + فيزا 600 لا 1,200.
// الراكب: returnable_quantity يخصم صافي المباع كالخادم،
// سلة الشراء وتأكيدها يعرضان سعر بيع الوحدة، تأكيد سداد
// المورد يسمّيه وكشف الجلسة السابقة يتمسح عند الخروج.
// امتداد 2.19.19 (بوابة كريم): القابل للإرجاع يخصم أيضًا
// كل علبة فُتحت من التشغيلة للبيع بالفرط أيًا كان متبقي
// دفعتها — شراء 30×54 إنستا باي وبيع شريط وجرد بعدّ 30
// كان يقبل إرجاع 30 برد 1,620 والشريطان باقيان للبيع،
// وشراء 10 وبيع شريطين ورجوعهما كاملين (3/3) وجرد بعدّ
// 10 كان يقبل إرجاع 10 والشرائط الثلاثة باقية للبيع.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');
let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks += 1;
  if (!condition) {
    failures += 1;
    console.log('FAIL: ' + name +
      (detail !== undefined ? ' :: ' + detail : ''));
  }
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase89-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(
  path.join(realUserData, 'training-mode.flag'), '1'
);

const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || tempDir,
    getVersion: () => '2.19.21-test',
    whenReady: () => ({
      then: (cb) => { whenReadyCallback = cb; }
    }),
    on: () => {},
    quit: () => {},
    exit: () => {},
    relaunch: () => {}
  },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {}
  },
  BrowserWindow: function () {
    this.on = () => {};
    this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {};
    this.focus = () => {};
    this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: {
    buildFromTemplate: (template) => template,
    setApplicationMenu: () => {}
  }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};

require(path.join(REPO, 'index.js'));
whenReadyCallback();

const Database = require('better-sqlite3');
const db = new Database(path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db'
));
db.pragma('journal_mode = WAL');

async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return {
      success: false,
      message: String(error && error.message ? error.message : error)
    };
  }
}
function one(sql, ...params) {
  return db.prepare(sql).get(...params);
}
(async () => {
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false, JSON.stringify(login));

  const supplier = await call('suppliers:add', {
    name: 'مورد الجرد 89', phone: '010089', attempt_key: 'p89-sup'
  });
  const med = await call('medicines:add', {
    name: 'دواء الجرد 89', barcode: 'P89-001',
    selling_price: 100, min_stock: 0, attempt_key: 'p89-med'
  });
  check('setup', supplier.success === true && Number.isInteger(med.id));

  // شراء 100 بسعر 80 ثم بيع 90: النظام 10، وغلطة عدّ 100
  // لازم تترفض بالسقف الفيزيائي لا تصنع 90 شبحية.
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med.id, quantity: 100, batchNumber: 'LOT-89A',
      expiryDate: '2028-06-01', purchasePrice: 80, sellingPrice: 100
    }],
    notes: '', invoiceNumber: 'P89-1', paidNow: 8000,
    paymentMethod: 'cash', attempt_key: 'p89-purchase'
  });
  check('purchase ok', purchase.success === true, JSON.stringify(purchase));
  const batchA = one(
    'SELECT id, quantity FROM batches WHERE medicine_id=?', med.id
  );
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 90, unit: 'box' }],
    paidCash: 9000, attempt_key: 'p89-sale'
  });
  check('sale 90 ok', !!sale.saleId, JSON.stringify(sale));
  eq('system qty 10', one(
    'SELECT quantity FROM batches WHERE id=?', batchA.id
  ).quantity, 10);

  const ghost = await call('inventory:adjust', {
    batchId: batchA.id, countedQuantity: 100,
    expectedSystemQuantity: 10, reason: 'غلطة عد'
  });
  check('ghost count 100 refused', ghost.success === false &&
    /أكبر مما يمكن/.test(ghost.message || ''), JSON.stringify(ghost));
  eq('qty unchanged after refusal', one(
    'SELECT quantity FROM batches WHERE id=?', batchA.id
  ).quantity, 10);

  // عدّ صحيح 10 بلا فرق، ثم عجز 8 بخسارة 2×80 مختومة.
  const exact = await call('inventory:adjust', {
    batchId: batchA.id, countedQuantity: 10,
    expectedSystemQuantity: 10, reason: ''
  });
  check('exact count ok', exact.success === true, JSON.stringify(exact));
  const deficit = await call('inventory:adjust', {
    batchId: batchA.id, countedQuantity: 8,
    expectedSystemQuantity: 10, reason: 'كسر'
  });
  check('deficit ok', deficit.success === true, JSON.stringify(deficit));
  eq('deficit value -16000 cents', one(
    'SELECT adjustment_value_cents AS v FROM inventory_counts WHERE id=?',
    deficit.countId
  ).v, -16000);
  // فائض رجوع للمفقود حتى السقف الفيزيائي مسموح: 8 ← 10
  const found = await call('inventory:adjust', {
    batchId: batchA.id, countedQuantity: 10,
    expectedSystemQuantity: 8, reason: 'وجدت الكسر سليمًا'
  });
  check('found up to physical cap ok', found.success === true,
    JSON.stringify(found));
  eq('found value +16000', one(
    'SELECT adjustment_value_cents AS v FROM inventory_counts WHERE id=?',
    found.countId
  ).v, 16000);

  // منتهي: شراء بصلاحية ماضية مرفوض أصلًا، فنزرع تشغيلة
  // منتهية مباشرة كما لو انتهت على الرف: نظام 0 وفائض 20
  // بسعر 80 كان +1,600 وهمية، دلوقتي قيمة صفر.
  const expiredBatch = db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, ' +
    'purchase_price, selling_price, expiry_date) VALUES (?,?,?,?,?,?)'
  ).run(med.id, 'LOT-89EXP', 0, 80, 100, '2020-01-01');
  const expiredId = Number(expiredBatch.lastInsertRowid);
  db.prepare(
    'INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, ' +
    'quantity, purchase_price, selling_price, expiry_date) ' +
    'VALUES (?,?,?,?,?,?,?)'
  ).run(purchase.purchaseId, med.id, expiredId, 20, 80, 100, '2020-01-01');
  const surplusExpired = await call('inventory:adjust', {
    batchId: expiredId, countedQuantity: 20,
    expectedSystemQuantity: 0, reason: 'وجدت منتهيًا'
  });
  check('expired surplus count ok', surplusExpired.success === true,
    JSON.stringify(surplusExpired));
  eq('expired surplus value zero', one(
    'SELECT adjustment_value_cents AS v FROM inventory_counts WHERE id=?',
    surplusExpired.countId
  ).v, 0);
  // خروج فائض دخل بصفر: إعدام 5 منه بصفر لا خسارة مزدوجة.
  const deficitExpired = await call('inventory:adjust', {
    batchId: expiredId, countedQuantity: 15,
    expectedSystemQuantity: 20, reason: 'إعدام منتهٍ'
  });
  eq('zero-value exit is zero not double loss', one(
    'SELECT adjustment_value_cents AS v FROM inventory_counts WHERE id=?',
    deficitExpired.countId
  ).v, 0);

  // رحلة المحاسب: منتهٍ محمول 20 أُعدم (-1600) ثم وُجد
  // (+20 صفر) ثم أُعدم فعليًا (صفر) = صافي -1600 لا -3200.
  const carried = db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, ' +
    'purchase_price, selling_price, expiry_date) VALUES (?,?,?,?,?,?)'
  ).run(med.id, 'LOT-89CAR', 20, 80, 100, '2020-01-01');
  const carriedId = Number(carried.lastInsertRowid);
  db.prepare(
    'INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, ' +
    'quantity, purchase_price, selling_price, expiry_date) ' +
    'VALUES (?,?,?,?,?,?,?)'
  ).run(purchase.purchaseId, med.id, carriedId, 20, 80, 100, '2020-01-01');
  const c1 = await call('inventory:adjust', {
    batchId: carriedId, countedQuantity: 0,
    expectedSystemQuantity: 20, reason: 'إعدام منتهٍ'
  });
  const c2 = await call('inventory:adjust', {
    batchId: carriedId, countedQuantity: 20,
    expectedSystemQuantity: 0, reason: 'وجدت لم تُعدم'
  });
  const c3 = await call('inventory:adjust', {
    batchId: carriedId, countedQuantity: 0,
    expectedSystemQuantity: 20, reason: 'إعدام فعلي'
  });
  const carriedNet = one(
    'SELECT COALESCE(SUM(adjustment_value_cents),0) AS v ' +
    'FROM inventory_counts WHERE batch_id=?', carriedId
  ).v;
  eq('accountant journey net -160000 not -320000', carriedNet, -160000);
  check('journey steps stamped', [c1, c2, c3].every(
    c => c.success === true), JSON.stringify([c1, c2, c3]));

  // تقرير الربح: -160 +160 +0 +0 -1600 = -1600 تسويات.
  const profit = await call('reports:getProfit', 'all');
  eq('profit adjustments -1600', profit.total_inventory_adjustment, -1600);

  // قوائم: تصفية بالدواء وقائمة أدوية وتمييز صفوف.
  const filtered = await call('inventory:getBatches',
    { medicineId: med.id });
  check('filtered batches include both', Array.isArray(filtered) &&
    filtered.length === 3 &&
    filtered.every(b => b.medicine_id === med.id &&
      !('purchase_price' in b) && b.created_at),
    JSON.stringify(filtered));
  const medList = await call('inventory:getBatches',
    { medicineList: true });
  check('medicine list has med', Array.isArray(medList) &&
    medList.some(m => m.medicine_id === med.id), JSON.stringify(medList));
  const openedFiltered = await call('inventory:getOpened',
    { medicineId: med.id });
  check('opened filtered array', Array.isArray(openedFiltered));

  // سجل الجرد: منفذ وقيمة، والتدقيق فيه السبب ومعرّف التشغيلة.
  const counts = await call('inventory:getCounts');
  check('counts carry executor', counts.length > 0 &&
    counts.every(c => 'created_by_name' in c &&
      'adjustment_value_cents' in c), JSON.stringify(counts[0]));
  const audit = one(
    "SELECT details FROM audit_log WHERE action='inventory_adjust' " +
    'ORDER BY id DESC LIMIT 1'
  );
  check('audit has batch id and reason', audit &&
    audit.details.includes('#' + carriedId) &&
    audit.details.includes('إعدام فعلي'), audit && audit.details);

  console.log(`phase89 node: ${checks - failures}/${checks}`);
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
