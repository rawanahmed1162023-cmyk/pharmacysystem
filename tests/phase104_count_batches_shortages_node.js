'use strict';

// المرحلة 104 (داخل 2.19.28): دفعات الجرد 2012
// والتشغيلات/الصلاحية 2112 والنواقص 2342 — معالجات حقيقية.
const fs = require('fs');
const os = require('os');
const path = require('path');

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
function rejected(name, result, needle) {
  check(name, result && result.success === false &&
    (!needle || String(result.message).includes(needle)),
    JSON.stringify(result));
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase104-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(
  path.join(realUserData, 'training-mode.flag'), '1'
);
function formatMoney(v) { return Number(v || 0).toFixed(2); }
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || tempDir,
    getVersion: () => '2.19.28-test',
    whenReady: () => ({
      then: (cb) => { whenReadyCallback = cb; }
    }),
    on: () => {}, quit: () => {}, exit: () => {},
    relaunch: () => {}
  },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {}
  },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {}; this.focus = () => {};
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

async function main() {
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false,
    JSON.stringify(login));

  const supplier = await call('suppliers:add', {
    name: 'مورد 104', attempt_key: 'p104-sup'
  });
  const stripMed = await call('medicines:add', {
    name: 'دواء شرائط 104', barcode: 'P104-001',
    selling_price: 150, min_stock: 0, strips_per_box: 3,
    attempt_key: 'p104-med-strip'
  });
  const boxMed = await call('medicines:add', {
    name: 'دواء علب 104', barcode: 'P104-002',
    selling_price: 100, min_stock: 2,
    attempt_key: 'p104-med-box'
  });
  check('medicines add',
    Number.isInteger(stripMed.id) && Number.isInteger(boxMed.id),
    JSON.stringify([stripMed, boxMed]));

  const buy = async (medicineId, quantity, purchasePrice,
    sellingPrice, batchNumber, expiryDate, key) => {
    const result = await call('purchases:complete', {
      supplierId: supplier.id,
      items: [{
        medicineId, quantity, batchNumber, expiryDate,
        purchasePrice, sellingPrice
      }],
      notes: '', invoiceNumber: key,
      paidNow: quantity * purchasePrice,
      paymentMethod: 'cash', attempt_key: key
    });
    check('purchase ' + key, result.success === true,
      JSON.stringify(result));
    return result.purchaseId;
  };
  await call('treasury:addManual', {
    direction: 'in', amount: 5000,
    notes: 'عهدة درج افتتاحية لاختبار الجرد',
    attempt_key: 'p104-opening-float'
  });
  await buy(stripMed.id, 10, 118.49, 150,
    'B104-STRIP', '2028-06-01', 'p104-buy-strip');
  const boxPurchase = await buy(boxMed.id, 20, 80, 100,
    'B104-BOX', '2028-06-01', 'p104-buy-box');

  // ===== جرد الفرط: سقف إجمالي − مباع + مرتجع =====
  const stripSale = await call('sales:complete', {
    items: [{ id: stripMed.id, quantity: 2, unit: 'strip' }],
    paidCash: 100, attempt_key: 'p104-sale-strip'
  });
  check('strip sale', !!stripSale.saleId,
    JSON.stringify(stripSale));
  const lot = one(
    'SELECT * FROM opened_stock WHERE medicine_id=?', stripMed.id);
  eq('lot remaining 1 of 3', lot.strips_remaining, 1);
  rejected('ghost strips above net sold rejected',
    await call('inventory:adjust', {
      openedId: lot.id, countedQuantity: 3,
      expectedSystemQuantity: 1, reason: 'جرد 104'
    }), 'أكبر مما يمكن أن يكون في دفعة الفرط');
  eq('lot unchanged after ghost reject',
    one('SELECT strips_remaining AS q FROM opened_stock WHERE id=?',
      lot.id).q, 1);

  const stripItem = one(
    'SELECT id FROM sale_items WHERE sale_id=?', stripSale.saleId);
  const stripReturn = await call('sales:return', {
    saleId: stripSale.saleId,
    items: [{ saleItemId: stripItem.id, quantity: 1 }],
    reason: 'مرتجع شريط 104', attempt_key: 'p104-ret-strip'
  });
  check('strip return', stripReturn.success === true,
    JSON.stringify(stripReturn));
  eq('lot remaining 2 after return',
    one('SELECT strips_remaining AS q FROM opened_stock WHERE id=?',
      lot.id).q, 2);
  rejected('count 3 still above cap 2 after return',
    await call('inventory:adjust', {
      openedId: lot.id, countedQuantity: 3,
      expectedSystemQuantity: 2, reason: 'جرد 104'
    }), 'إجمالي الدفعة 3 − مباع منها 2 + مرتجع 1');
  const openedOk = await call('inventory:adjust', {
    openedId: lot.id, countedQuantity: 2,
    expectedSystemQuantity: 2, reason: ''
  });
  check('count at cap accepted', openedOk.success === true &&
    openedOk.difference === 0, JSON.stringify(openedOk));

  // ===== لقطة العدّ + معاينة القيمة + قوائم بلا سعر شراء =====
  const boxBatch = one(
    'SELECT * FROM batches WHERE medicine_id=?', boxMed.id);
  rejected('snapshot mismatch rejected (sale during count)',
    await call('inventory:adjust', {
      batchId: boxBatch.id, countedQuantity: 19,
      expectedSystemQuantity: 21, reason: 'جرد 104'
    }), 'الكمية اتغيرت أثناء الجرد');
  const preview = await call('inventory:previewCount', {
    batchId: boxBatch.id, countedQuantity: 19
  });
  eq('preview system quantity', preview.systemQuantity, 20);
  eq('preview diff value cents -8000',
    preview.adjustmentValueCents, -8000);
  check('preview batch number', preview.batchNumber === 'B104-BOX',
    JSON.stringify(preview));
  const batchOk = await call('inventory:adjust', {
    batchId: boxBatch.id, countedQuantity: 19,
    expectedSystemQuantity: 20, reason: 'عجز جرد 104'
  });
  check('snapshot match accepted', batchOk.success === true &&
    batchOk.difference === -1, JSON.stringify(batchOk));

  const invBatches = await call('inventory:getBatches',
    { medicineId: boxMed.id });
  check('inventory batches carry no purchase price',
    invBatches.length > 0 &&
    invBatches.every(row => !('purchase_price' in row)),
    JSON.stringify(invBatches));
  const invOpened = await call('inventory:getOpened',
    { medicineId: stripMed.id });
  check('inventory opened carry no box cost',
    invOpened.length > 0 &&
    invOpened.every(row => !('box_cost_cents' in row)),
    JSON.stringify(invOpened));

  // ===== تفاصيل فاتورة بالتشغيلة والصلاحية =====
  const boxSale = await call('sales:complete', {
    items: [{ id: boxMed.id, quantity: 1, unit: 'box' }],
    paidCash: 100, attempt_key: 'p104-sale-box'
  });
  check('box sale', !!boxSale.saleId, JSON.stringify(boxSale));
  const boxDetails = await call('sales:getDetails', boxSale.saleId);
  check('invoice details batch allocation',
    boxDetails.length === 1 &&
    boxDetails[0].batch_allocations.length === 1 &&
    boxDetails[0].batch_allocations[0].batch_number === 'B104-BOX' &&
    boxDetails[0].batch_allocations[0].expiry_date === '2028-06-01' &&
    boxDetails[0].batch_allocations[0].quantity === 1,
    JSON.stringify(boxDetails));
  const stripDetails = await call('sales:getDetails', stripSale.saleId);
  check('invoice details opened allocation',
    stripDetails[0].batch_allocations.length === 1 &&
    stripDetails[0].batch_allocations[0].batch_number === 'B104-STRIP',
    JSON.stringify(stripDetails));

  // ===== مرتجع شراء: صلاحية بالتفاصيل =====
  const prDetails = await call('purchases:getReturnDetails',
    boxPurchase);
  check('purchase return item expiry present',
    prDetails.items[0].expiry_date === '2028-06-01',
    JSON.stringify(prDetails.items));

  // ===== قائمة الأدوية: ترتيب قبل القص + أقرب مطلق + فاسد =====
  const stockFirst = await call('medicines:add', {
    name: 'صاحب مخزون 104', barcode: 'P104-003',
    selling_price: 50, min_stock: 0, attempt_key: 'p104-med-stock'
  });
  const lowZero = await call('medicines:add', {
    name: 'ناقص صفر 104', barcode: 'P104-004',
    selling_price: 50, min_stock: 5, attempt_key: 'p104-med-low'
  });
  const emptyLater = await call('medicines:add', {
    name: 'فارغ أحدث 104', barcode: 'P104-005',
    selling_price: 50, min_stock: 0, attempt_key: 'p104-med-empty'
  });
  const nearDate = new Date(Date.now() + 10 * 86400000)
    .toISOString().slice(0, 10);
  db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity,' +
    ' purchase_price, selling_price, expiry_date)' +
    ' VALUES (?, ?, ?, ?, ?, ?)'
  ).run(stockFirst.id, 'OLD104', 5, 10, 50, '2020-01-01');
  db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity,' +
    ' purchase_price, selling_price, expiry_date)' +
    ' VALUES (?, ?, ?, ?, ?, ?)'
  ).run(stockFirst.id, 'NEAR104', 5, 10, 50, nearDate);
  const invalidMed = await call('medicines:add', {
    name: 'تاريخ فاسد 104', barcode: 'P104-006',
    selling_price: 50, min_stock: 0, attempt_key: 'p104-med-inv'
  });
  db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity,' +
    ' purchase_price, selling_price, expiry_date)' +
    ' VALUES (?, ?, ?, ?, ?, ?)'
  ).run(invalidMed.id, 'BAD104', 3, 10, 50, 'not-a-date');

  const all = await call('medicines:getAll',
    { includeArchived: true });
  const indexOf = (id) => all.findIndex(m => m.id === id);
  check('stock owner before empty newer (pre-50000 order)',
    indexOf(stockFirst.id) < indexOf(emptyLater.id),
    indexOf(stockFirst.id) + ' vs ' + indexOf(emptyLater.id));
  check('low-stock alert before empty newer',
    indexOf(lowZero.id) < indexOf(emptyLater.id),
    indexOf(lowZero.id) + ' vs ' + indexOf(emptyLater.id));
  const stockRow = all[indexOf(stockFirst.id)];
  check('nearest absolute expiry is expired one',
    stockRow.nearest_expiry_date === '2020-01-01',
    JSON.stringify(stockRow));
  check('nearest valid expiry + batch for badge',
    stockRow.expiry_date === nearDate &&
    stockRow.expiry_batch_number === 'NEAR104',
    JSON.stringify(stockRow));
  const invalidRow = all[indexOf(invalidMed.id)];
  eq('invalid expiry quantity alerted',
    invalidRow.invalid_expiry_quantity, 3);
  eq('invalid quantity in neither valid nor expired',
    invalidRow.quantity + invalidRow.expired_quantity, 0);

  // ===== ساعة متراجعة تمنع البيع وتُدقَّق =====
  const salesBefore = one('SELECT COUNT(*) AS n FROM sales').n;
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('clock_floor_ms', ?)" +
    ' ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(String(Date.now() + 3600000));
  rejected('rolled-back clock blocks sale',
    await call('sales:complete', {
      items: [{ id: boxMed.id, quantity: 1, unit: 'box' }],
      paidCash: 100, attempt_key: 'p104-sale-clock'
    }), 'ساعة الجهاز متراجعة');
  eq('no sale recorded while clock rolled back',
    one('SELECT COUNT(*) AS n FROM sales').n, salesBefore);
  check('clock block audited',
    !!one(
      "SELECT id FROM audit_log WHERE action =" +
      " 'clock_rollback_sale_blocked'"));
  db.prepare(
    "UPDATE settings SET value = '0' WHERE key = 'clock_floor_ms'"
  ).run();
  const afterClock = await call('sales:complete', {
    items: [{ id: boxMed.id, quantity: 1, unit: 'box' }],
    paidCash: 100, attempt_key: 'p104-sale-clock-2'
  });
  check('sale resumes after clock fixed', !!afterClock.saleId,
    JSON.stringify(afterClock));

  // ===== ملاحظة اطلبه يقفلها أي مسجل باسمه =====
  const note = await call('notes:add', {
    text: 'دواء علب 104 ناقص — اطلبه من المورد',
    attempt_key: 'p104-note-1'
  });
  const note2 = await call('notes:add', {
    text: 'ملاحظة حذف 104', attempt_key: 'p104-note-2'
  });
  check('notes added', Number.isInteger(note.id) &&
    Number.isInteger(note2.id), JSON.stringify([note, note2]));
  const shiftUser = await call('users:create', {
    username: 'shift104', displayName: 'وردية 104',
    password: 'pass1234', role: 'morning'
  });
  check('shift user created', Number.isInteger(shiftUser.id),
    JSON.stringify(shiftUser));
  await call('auth:logout');
  const shiftLogin = await call('auth:login', {
    username: 'shift104', password: 'pass1234'
  });
  check('shift login', shiftLogin.success !== false,
    JSON.stringify(shiftLogin));
  const done = await call('notes:setDone', { id: note.id });
  check('any logged-in closes order note',
    done.success === true, JSON.stringify(done));
  check('closer recorded by name',
    one('SELECT done_by_name AS n FROM shift_notes WHERE id=?',
      note.id).n === 'وردية 104');
  rejected('delete still author/owner only',
    await call('notes:delete', note2.id),
    'حذف الملاحظة لصاحبها أو المالك بس');
  await call('auth:logout');
  await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });

  // ===== تدقيق حد قديم/جديد وافتراضي وأرشفة بالاسم =====
  const upd = await call('medicines:update', {
    id: boxMed.id, name: 'دواء علب 104', arabic_name: '',
    barcode: 'P104-002', selling_price: 100, min_stock: 7
  });
  check('medicine update min', upd.success !== false,
    JSON.stringify(upd));
  const minAudit = one(
    "SELECT details FROM audit_log WHERE action='medicine_update'" +
    ' ORDER BY id DESC LIMIT 1');
  check('min old/new audited',
    minAudit.details.includes('الحد الأدنى 2 ← 7'),
    minAudit.details);
  const settingsUpd = await call('settings:update', {
    low_stock_default: '7'
  });
  check('settings update', settingsUpd.success !== false,
    JSON.stringify(settingsUpd));
  const defAudit = one(
    "SELECT details FROM audit_log WHERE action='settings_update'" +
    ' ORDER BY id DESC LIMIT 1');
  check('default min old/new audited',
    defAudit.details.includes('الحد الأدنى الافتراضي للمخزون') &&
    defAudit.details.includes('← 7'),
    defAudit.details);
  const arch = await call('medicines:setArchived', {
    id: emptyLater.id, archived: true
  });
  check('archive ok', arch.success === true,
    JSON.stringify(arch));
  const archAudit = one(
    "SELECT details FROM audit_log WHERE action='medicine_archive'" +
    ' ORDER BY id DESC LIMIT 1');
  check('archive audit carries drug name',
    archAudit.details.includes('فارغ أحدث 104'),
    archAudit.details);

  // ===== قيمة جرد الفرط: دلتا أساس التكلفة لا قرش وهمي =====
  // بطارية المحاسب: علبة شراء 100.01 على 3 شرائط. بيع شريط
  // تكلفته 33.34، عجز شريط، بيع الأخير 33.34 — مجموع
  // المعترف به لازم 100.01 بالضبط لا 100.02، فالعجز يُختم
  // −33.33 (دلتا F(1)−F(2)) لا −33.34 (تقريب الفرق وحده).
  const centMed = await call('medicines:add', {
    name: 'دواء قرش الجرد 104', barcode: 'P104-CENT',
    selling_price: 150, min_stock: 0, strips_per_box: 3,
    attempt_key: 'p104-med-cent'
  });
  await buy(centMed.id, 10, 100.01, 150,
    'B104-CENT', '2028-06-01', 'p104-buy-cent');
  const centSale1 = await call('sales:complete', {
    items: [{ id: centMed.id, quantity: 1, unit: 'strip' }],
    paidCash: 50, attempt_key: 'p104-cent-sale1'
  });
  check('cent strip sale 1', !!centSale1.saleId,
    JSON.stringify(centSale1));
  const centLot1 = one(
    'SELECT * FROM opened_stock WHERE medicine_id=? ' +
    'ORDER BY id DESC LIMIT 1', centMed.id);
  eq('cent lot remaining 2 cost_out 3334',
    centLot1.strips_remaining * 100000 + centLot1.cost_out_cents,
    2 * 100000 + 3334);
  const centPreview = await call('inventory:previewCount', {
    openedId: centLot1.id, countedQuantity: 1
  });
  eq('cent shortage preview -3333 not -3334',
    centPreview.adjustmentValueCents, -3333);
  const centShort = await call('inventory:adjust', {
    openedId: centLot1.id, countedQuantity: 1,
    expectedSystemQuantity: 2, reason: 'عجز قرش 104'
  });
  check('cent shortage ok', centShort.success === true,
    JSON.stringify(centShort));
  eq('cent shortage stamped -3333', one(
    'SELECT adjustment_value_cents AS v FROM inventory_counts ' +
    'WHERE id=?', centShort.countId).v, -3333);
  const centSale2 = await call('sales:complete', {
    items: [{ id: centMed.id, quantity: 1, unit: 'strip' }],
    paidCash: 50, attempt_key: 'p104-cent-sale2'
  });
  check('cent strip sale last', !!centSale2.saleId,
    JSON.stringify(centSale2));
  const centRecognized = one(
    'SELECT COALESCE(SUM(ROUND(total_cost * 100)), 0) AS v ' +
    'FROM sale_item_opened WHERE opened_id=?', centLot1.id).v -
    one('SELECT COALESCE(SUM(adjustment_value_cents), 0) AS v ' +
      'FROM inventory_counts WHERE opened_id=?', centLot1.id).v;
  eq('cent total recognized 10001 not 10002',
    centRecognized, 10001);
  eq('cent lot empty cost_out full box', one(
    'SELECT strips_remaining * 100000 + cost_out_cents AS v ' +
    'FROM opened_stock WHERE id=?', centLot1.id).v, 10001);

  // فائض وُجد بعد عجز يعكس الدلتا نفسها: −33.33 ثم +33.33،
  // وبيع الشريطين الباقيين يغلق العلبة على 100.01.
  await call('sales:complete', {
    items: [{ id: centMed.id, quantity: 1, unit: 'strip' }],
    paidCash: 50, attempt_key: 'p104-cent-sale3'
  });
  const centLot2 = one(
    'SELECT * FROM opened_stock WHERE medicine_id=? ' +
    'ORDER BY id DESC LIMIT 1', centMed.id);
  const centShort2 = await call('inventory:adjust', {
    openedId: centLot2.id, countedQuantity: 1,
    expectedSystemQuantity: 2, reason: 'عجز قرش 104'
  });
  const centFound = await call('inventory:adjust', {
    openedId: centLot2.id, countedQuantity: 2,
    expectedSystemQuantity: 1, reason: 'وجدت الشريط 104'
  });
  eq('cent found surplus +3333 reverses shortage', one(
    'SELECT adjustment_value_cents AS v FROM inventory_counts ' +
    'WHERE id=?', centFound.countId).v, 3333);
  eq('cent short+found net zero', one(
    'SELECT COALESCE(SUM(adjustment_value_cents), 0) AS v ' +
    'FROM inventory_counts WHERE opened_id=?', centLot2.id).v, 0);
  check('cent short2 ok', centShort2.success === true,
    JSON.stringify(centShort2));
  await call('sales:complete', {
    items: [{ id: centMed.id, quantity: 2, unit: 'strip' }],
    paidCash: 100, attempt_key: 'p104-cent-sale4'
  });
  eq('cent lot2 sale costs close box 10001', one(
    'SELECT COALESCE(SUM(ROUND(total_cost * 100)), 0) AS v ' +
    'FROM sale_item_opened WHERE opened_id=?', centLot2.id).v,
    10001);

  // منتهي/صفر مع الدلتا: عجز −33.33، فائض منتهٍ وُجد بصفر،
  // خروجه بصفر، وإعدام الأخير المحمول −33.34 فيغلق المجموع
  // (بيع 33.34 + عجز 33.33 + إعدام 33.34) على 100.01.
  await call('sales:complete', {
    items: [{ id: centMed.id, quantity: 1, unit: 'strip' }],
    paidCash: 50, attempt_key: 'p104-cent-sale5'
  });
  const centLot3 = one(
    'SELECT * FROM opened_stock WHERE medicine_id=? ' +
    'ORDER BY id DESC LIMIT 1', centMed.id);
  const centShort3 = await call('inventory:adjust', {
    openedId: centLot3.id, countedQuantity: 1,
    expectedSystemQuantity: 2, reason: 'عجز قرش 104'
  });
  eq('cent lot3 shortage -3333', one(
    'SELECT adjustment_value_cents AS v FROM inventory_counts ' +
    'WHERE id=?', centShort3.countId).v, -3333);
  db.prepare(
    "UPDATE opened_stock SET expiry_date = '2020-01-01' " +
    'WHERE id=?').run(centLot3.id);
  const centExpiredFound = await call('inventory:adjust', {
    openedId: centLot3.id, countedQuantity: 2,
    expectedSystemQuantity: 1, reason: 'وجدت منتهيًا 104'
  });
  eq('cent expired surplus zero', one(
    'SELECT adjustment_value_cents AS v FROM inventory_counts ' +
    'WHERE id=?', centExpiredFound.countId).v, 0);
  const centZeroExit = await call('inventory:adjust', {
    openedId: centLot3.id, countedQuantity: 1,
    expectedSystemQuantity: 2, reason: 'إعدام صفر 104'
  });
  eq('cent zero-value exit zero', one(
    'SELECT adjustment_value_cents AS v FROM inventory_counts ' +
    'WHERE id=?', centZeroExit.countId).v, 0);
  const centDispose = await call('inventory:adjust', {
    openedId: centLot3.id, countedQuantity: 0,
    expectedSystemQuantity: 1, reason: 'إعدام أخير 104'
  });
  eq('cent carried disposal -3334', one(
    'SELECT adjustment_value_cents AS v FROM inventory_counts ' +
    'WHERE id=?', centDispose.countId).v, -3334);
  const centLot3Recognized = one(
    'SELECT COALESCE(SUM(ROUND(total_cost * 100)), 0) AS v ' +
    'FROM sale_item_opened WHERE opened_id=?', centLot3.id).v -
    one('SELECT COALESCE(SUM(adjustment_value_cents), 0) AS v ' +
      'FROM inventory_counts WHERE opened_id=?', centLot3.id).v;
  eq('cent expired journey recognized 10001',
    centLot3Recognized, 10001);

  // ===== دوال واجهة مستخرجة: تحويل وشدة ونفد/منتهي =====
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const extract = (start, end) => {
    const from = html.indexOf(start);
    const to = html.indexOf(end, from);
    check('extract ' + start, from >= 0 && to > from);
    return html.slice(from, to);
  };
  const conversion = eval(
    extract('function countTabletConversionText',
      'function updateCountConversionHint') +
    '; countTabletConversionText');
  check('tablet conversion 24 = two strips and 4',
    conversion(24, 10) === '24 برشامة = شريطان و4 برشامات',
    conversion(24, 10));
  check('tablet conversion 1 and 20',
    conversion(1, 10) === '1 برشامة = برشامة واحدة' &&
    conversion(20, 10) === '20 برشامة = شريطان',
    conversion(1, 10) + ' / ' + conversion(20, 10));

  global.medicineUnitsPerBox = (m) =>
    m.tablets_per_box || m.strips_per_box;
  global.medicineTotalUnits = (m) =>
    m.quantity * m.strips_per_box + (m.opened_quantity || 0);
  const severity = eval(
    extract('function medicineLowStockSeverity',
      'function renderMedicines') +
    '; medicineLowStockSeverity');
  const out = severity({ quantity: 0, min_stock: 2 });
  const half = severity({ quantity: 5, min_stock: 10 });
  check('out of stock severity beats half stock',
    out.ratio === 0 && half.ratio === 0.5 &&
    half.deficitBoxes === 5,
    JSON.stringify([out, half]));

  global.roundedSellingPrice = (v) => Number(v);
  global.stockLabel = (m) => String(m.quantity);
  global.derivedStripPrice = () => 50;
  global.derivedTabletPrice = () => 5;
  const optionText = eval(
    extract('function saleMedicineOptionText',
      '// هوية الدواء المختار أخيرًا') +
    '; saleMedicineOptionText');
  check('available zero says out',
    optionText({
      name: 'أ', quantity: 0, expired_quantity: 0,
      selling_price: 10
    }).includes('المتاح: 0 — نفد'));
  check('available zero with expired says expired',
    optionText({
      name: 'أ', quantity: 0, expired_quantity: 4,
      selling_price: 10
    }).includes('المتاح: 0 — منتهي'));

  console.log('phase104 node: ' +
    (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
