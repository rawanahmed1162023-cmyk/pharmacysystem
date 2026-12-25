'use strict';

// =============================================================
// المرحلة 26 (الإصدار 2.6.0): سلامة البرمجة — بطارية Node
// بالدوال والـ Handlers الحقيقية من index.js:
//  * medicines:getAll المعاد كتابته بمجاميع مُسبقة (و-ب7):
//    مخرجاته مطابقة لإعادة حساب مستقلة من الجداول الأساسية
//    حقلًا بحقل لكل دواء (الطريقة البطيئة الواضحة).
//  * سقف استعادة الدفعة المفتوحة في المرتجعات وتدوين التسوية
//    (و-ب2) دون مساس بحساب الاسترداد.
//  * دمج أصناف الشراء المكررة قبل الحفظ (س-ب1).
//  * حذف دفعة عميل قديمة يستلزم سببًا مكتوبًا (و-ك4).
//  * مترجم أخطاء قاعدة البيانات للمستخدم (و-ب4).
//  * تكافؤ التصدير المتقطع مع التصدير الكلي (و-ب8).
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + name + (detail !== undefined ? ' :: ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  check(
    name,
    Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual
  );
}

function expectError(name, result, needle) {
  check(
    name,
    result && result.success === false &&
      String(result.message || '').includes(needle),
    JSON.stringify(result).slice(0, 240)
  );
}

// --- Electron stub + handler capture --------------------------
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase26-'));
const exportPath = path.join(tempDir, 'export.xlsx');

const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.6.2-test' },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; }
  },
  BrowserWindow: function () {},
  dialog: {
    showSaveDialog: async () => ({ canceled: false, filePath: exportPath }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [tempDir] })
  },
  shell: {}
};

const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return electronStub;
  }
  return originalLoad.call(this, request, parent, isMain);
};

const db = require(path.join(REPO, 'database.js'));
const app = electronStub.app;
const dialog = electronStub.dialog;
const ipcMain = electronStub.ipcMain;
const mainWindow = null;
const TRAINING_MODE = false;

const ownerUser = { id: 1, username: 'owner', display_name: 'المالك', role: 'owner' };
const shiftUser = { id: 2, username: 'shift', display_name: 'وردية', role: 'morning' };
let currentUser = ownerUser;

// v2.19.6: deletePayment gates on any customers permission;
// the harness actor is the mutable currentUser.
function requireAnyPermission() { return currentUser; }
function requirePermission() {
  return ownerUser;
}

// v2.6.0 gap fixes: customers:deletePayment now gates on
// requireLogin + hasPermission (و-ك8 own-shift deletion), so
// the driver needs both, driven by the mutable currentUser.
function requireLogin() {
  return currentUser;
}

function hasPermission(user, permission) {
  if (!user) return false;
  if (user.role === 'owner') return true;
  return permission !== 'customers:manage';
}
function assertWritable() {}

async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return { success: false, message: String(error && error.message ? error.message : error) };
  }
}

function sliceBetween(startMarker, endMarker) {
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) {
    throw new Error('start marker not found: ' + startMarker);
  }
  const end = INDEX_JS.indexOf(endMarker, start + startMarker.length);
  if (end < 0) {
    throw new Error('end marker not found: ' + endMarker);
  }
  return INDEX_JS.slice(start, end);
}

function sliceHandler(channel) {
  const startMarker = "ipcMain.handle('" + channel + "'";
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) {
    throw new Error('handler not found: ' + channel);
  }
  const end = INDEX_JS.indexOf('\nipcMain.handle(', start + startMarker.length);
  return INDEX_JS.slice(start, end < 0 ? undefined : end + 1);
}

const combined =
  sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function normalizeDirectoryName',
    '// مفتاح باركود قانوني') +
  sliceBetween('function validateStripDefinition', 'function importMedicineRows') +
  // 2.19.2: periodFilter('s') delegates to salesPeriodFilter/
  // salesPeriodBounds defined just above it; start the slice there.
  sliceBetween('function salesPeriodBounds', "ipcMain.handle('purchases:complete'") +
  sliceBetween('// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
    '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====') +
  sliceBetween('function backupsDir()', "ipcMain.handle('data:exportAll'") +
  sliceBetween('function isDiskFullError', 'function removeTempDbFile') +
  sliceBetween('function collectExportTables', "ipcMain.handle('data:exportAll'") +
  sliceBetween("ipcMain.handle('medicines:getAll'", "ipcMain.handle('medicines:import'") +
  sliceHandler('sales:complete') +
  sliceHandler('sales:return') +
  sliceHandler('purchases:complete') +
  sliceHandler('customers:deletePayment') +
  sliceHandler('suppliers:add') +
  sliceHandler('suppliers:update') +
  // v2.7.0: getStatement builds open debts via the shared
  // FIFO allocation helper defined before customers:getAll.
  sliceBetween('function allocateCustomerOpenDebts', "ipcMain.handle('customers:getAll'") +
  sliceHandler('customers:getStatement') +
  sliceHandler('reports:topMedicines') +
  sliceBetween('function normalizePhoneForCompare', 'function findDuplicateCustomer');

const exported = {};
const __exports = exported;
eval(
  combined +
  '\n;__exports.userFacingError = userFacingError;' +
  '\n__exports.collectExportTables = collectExportTables;' +
  '\n__exports.collectExportTablesChunked = collectExportTablesChunked;' +
  '\n__exports.normalizePhoneForCompare = normalizePhoneForCompare;'
);

// --- Seed ------------------------------------------------------
db.prepare(
  'INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)'
).run('owner', 'المالك', 'scrypt:aa:bb', 'owner');

function addBatch(medicineId, number, quantity, purchasePrice, expiry, sellingPrice) {
  return Number(db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, ?, ?, ?, ?)'
  ).run(medicineId, number, quantity, purchasePrice, sellingPrice || 0, expiry).lastInsertRowid);
}

async function main() {
  const addMed = (data) => call('medicines:add', data);

  // ===== و-ب7: تفاضل getAll مقابل إعادة حساب مستقلة =====
  const plain = await addMed({ name: 'PlainMed', selling_price: 20, min_stock: 5 });
  addBatch(plain.id, 'P1', 10, 12, '2030-01-01');
  addBatch(plain.id, 'P2', 5, 13, '2020-01-01'); // منتهية

  const strip = await addMed({
    name: 'StripMed', selling_price: 30, min_stock: 0, strips_per_box: 3
  });
  addBatch(strip.id, 'S1', 4, 21, '2030-01-01');

  const tablet = await addMed({
    name: 'TabletMed', selling_price: 10, min_stock: 0,
    strips_per_box: 3, tablets_per_box: 30
  });
  addBatch(tablet.id, 'T1', 2, 6, '2030-01-01');

  const archived = await addMed({ name: 'ArchivedMed', selling_price: 5, min_stock: 0 });
  addBatch(archived.id, 'A1', 7, 3, '2030-01-01');
  db.prepare('UPDATE medicines SET is_archived = 1 WHERE id = ?').run(archived.id);

  // بيع شريط يفتح دفعة مفتوحة على دواء الشرائط
  const stripSale = await call('sales:complete', {
    items: [{ id: strip.id, quantity: 1, unit: 'strip' }]
  });
  check('strip sale seeded for getAll differential',
    Number.isInteger(stripSale.saleId), JSON.stringify(stripSale));

  // مشتريات بأسعار مختلفة: آخر سعر شراء هو الأحدث إدخالًا
  const supplierId = Number(db.prepare(
    "INSERT INTO suppliers (name) VALUES ('مورد')"
  ).run().lastInsertRowid);
  await call('purchases:complete', {
    supplierId,
    items: [{
      medicineId: plain.id, batchNumber: 'P3', quantity: 2,
      purchasePrice: 15, sellingPrice: 20, expiryDate: '2030-01-01'
    }]
  });
  await call('purchases:complete', {
    supplierId,
    items: [{
      medicineId: plain.id, batchNumber: 'P4', quantity: 2,
      purchasePrice: 17, sellingPrice: 20, expiryDate: '2030-01-01'
    }]
  });

  // إعادة الحساب المستقلة: حلقة لكل دواء بمجاميع مباشرة
  // بالمعاني الموثقة للواجهة: الكمية = غير المنتهي فقط،
  // والمنتهي منفصل، وأقرب صلاحية بين غير المنتهي المتاح،
  // والمفتوح مقسوم شرائط/برشامات ومنتهيًا/ساريًا.
  function expectedRow(m) {
    const batches = db.prepare(
      'SELECT * FROM batches WHERE medicine_id = ? AND quantity > 0'
    ).all(m.id);
    const today = new Date().toISOString().slice(0, 10);
    let quantity = 0;
    let expired = 0;
    let nearest = null;
    batches.forEach(b => {
      if (b.expiry_date && b.expiry_date < today) {
        expired += b.quantity;
      } else {
        quantity += b.quantity;
        if (b.expiry_date &&
            (nearest === null || b.expiry_date < nearest)) {
          nearest = b.expiry_date;
        }
      }
    });
    const lots = db.prepare(
      'SELECT * FROM opened_stock WHERE medicine_id = ? AND strips_remaining > 0'
    ).all(m.id);
    let opened = 0;
    let expiredOpened = 0;
    let openedTablets = 0;
    let expiredOpenedTablets = 0;
    lots.forEach(lot => {
      const isExpired = lot.expiry_date && lot.expiry_date < today;
      if (lot.tablets_per_strip) {
        if (isExpired) expiredOpenedTablets += lot.strips_remaining;
        else openedTablets += lot.strips_remaining;
      } else {
        if (isExpired) expiredOpened += lot.strips_remaining;
        else opened += lot.strips_remaining;
      }
    });
    const latest = db.prepare(
      'SELECT purchase_price FROM purchase_items WHERE medicine_id = ? ORDER BY id DESC LIMIT 1'
    ).get(m.id);
    return {
      quantity,
      expired_quantity: expired,
      opened_quantity: opened,
      expired_opened_quantity: expiredOpened,
      opened_tablets_quantity: openedTablets,
      expired_opened_tablets_quantity: expiredOpenedTablets,
      expiry_date: nearest,
      purchase_price: latest ? latest.purchase_price : (m.purchase_price || 0)
    };
  }

  const all = await call('medicines:getAll', { includeArchived: true });
  const meds = db.prepare('SELECT * FROM medicines ORDER BY id').all();
  eq('getAll returns every medicine', all.length, meds.length);

  let fieldMismatches = 0;
  meds.forEach(m => {
    const row = all.find(r => r.id === m.id);
    const expected = expectedRow(m);
    ['quantity', 'expired_quantity', 'opened_quantity',
     'expired_opened_quantity', 'opened_tablets_quantity',
     'expired_opened_tablets_quantity', 'purchase_price'].forEach(field => {
      if (Math.abs(Number(row[field]) - Number(expected[field])) > 1e-9) {
        fieldMismatches++;
        console.log('MISMATCH', m.name, field, row[field], expected[field]);
      }
    });
    if ((row.expiry_date || null) !== (expected.expiry_date || null)) {
      fieldMismatches++;
      console.log('MISMATCH', m.name, 'expiry_date', row.expiry_date, expected.expiry_date);
    }
  });
  eq('getAll matches the independent recomputation field-by-field',
    fieldMismatches, 0);

  const activeOnly = await call('medicines:getAll', {});
  check('getAll without options hides archived medicines',
    activeOnly.every(r => r.id !== archived.id) &&
    activeOnly.length === meds.length - 1);

  // ===== و-ب2: سقف استعادة الدفعة المفتوحة =====
  const lotRow = db.prepare(
    'SELECT * FROM opened_stock WHERE medicine_id = ?'
  ).get(strip.id);
  check('opened lot exists after the strip sale', Boolean(lotRow));
  // محاكاة انحراف: الدفعة ممتلئة أصلًا (3/3) قبل إرجاع الشريط
  db.prepare(
    'UPDATE opened_stock SET strips_remaining = strips_total WHERE id = ?'
  ).run(lotRow.id);

  const stripSaleItem = db.prepare(
    'SELECT id FROM sale_items WHERE sale_id = ?'
  ).get(stripSale.saleId);
  const cappedReturn = await call('sales:return', {
    saleId: stripSale.saleId,
    items: [{ saleItemId: stripSaleItem.id, quantity: 1 }],
    reason: 'اختبار سقف الاستعادة'
  });
  check('return over a full lot still completes',
    Number.isInteger(cappedReturn.returnId), JSON.stringify(cappedReturn));
  eq('refund arithmetic is untouched by the cap',
    cappedReturn.totalRefund, 10);

  const lotAfter = db.prepare(
    'SELECT * FROM opened_stock WHERE id = ?'
  ).get(lotRow.id);
  eq('lot remains capped at its total', lotAfter.strips_remaining, 3);
  check('lot cost_out never goes negative', lotAfter.cost_out_cents >= 0);

  const returnAudit = db.prepare(
    "SELECT details FROM audit_log WHERE action = 'sale_return' ORDER BY id DESC"
  ).get();
  check('the capped settlement is noted in the return audit',
    Boolean(returnAudit) && returnAudit.details.includes('تسوية فائض استعادة'),
    returnAudit && returnAudit.details);

  // ===== س-ب1: دمج أصناف الشراء المكررة =====
  const mergeMed = await addMed({ name: 'MergeMed', selling_price: 10, min_stock: 0 });
  const merged = await call('purchases:complete', {
    supplierId,
    items: [
      {
        medicineId: mergeMed.id, batchNumber: 'M1', quantity: 2,
        purchasePrice: 5, sellingPrice: 10, expiryDate: '2030-01-01'
      },
      {
        medicineId: mergeMed.id, batchNumber: 'M1', quantity: 3,
        purchasePrice: 5, sellingPrice: 10, expiryDate: '2030-01-01'
      },
      {
        medicineId: mergeMed.id, batchNumber: 'M2', quantity: 4,
        purchasePrice: 5, sellingPrice: 10, expiryDate: '2030-01-01'
      }
    ]
  });
  check('purchase with duplicates succeeds',
    Number.isInteger(merged.purchaseId), JSON.stringify(merged));
  const mergeItems = db.prepare(
    'SELECT pi.*, b.batch_number AS batch_number FROM purchase_items pi ' +
    'JOIN batches b ON b.id = pi.batch_id WHERE pi.purchase_id = ? ORDER BY pi.id'
  ).all(merged.purchaseId);
  eq('identical items merged into one line', mergeItems.length, 2);
  eq('merged quantity is the sum',
    mergeItems.find(i => i.batch_number === 'M1').quantity, 5);
  const mergeBatch = db.prepare(
    "SELECT quantity FROM batches WHERE medicine_id = ? AND batch_number = 'M1'"
  ).get(mergeMed.id);
  eq('merged batch quantity is the sum', mergeBatch.quantity, 5);

  // ===== و-ك4: حذف دفعة قديمة يستلزم سببًا =====
  const customerId = Number(db.prepare(
    "INSERT INTO customers (name) VALUES ('عميل اختبار')"
  ).run().lastInsertRowid);
  const oldPaymentId = Number(db.prepare(
    "INSERT INTO customer_payments (customer_id, amount, created_at) VALUES (?, ?, datetime('now', '-2 days'))"
  ).run(customerId, 100).lastInsertRowid);

  const noReason = await call('customers:deletePayment', { paymentId: oldPaymentId });
  expectError('old payment deletion without a reason is refused',
    noReason, 'سبب الحذف');

  const withReason = await call('customers:deletePayment', {
    paymentId: oldPaymentId, reason: 'اتسجلت بالغلط'
  });
  check('old payment deletion with a reason succeeds',
    withReason && withReason.success === true, JSON.stringify(withReason));
  const deleteAudit = db.prepare(
    "SELECT details FROM audit_log WHERE action = 'customer_payment_delete' ORDER BY id DESC"
  ).get();
  check('the deletion reason is kept in the audit',
    Boolean(deleteAudit) && deleteAudit.details.includes('اتسجلت بالغلط'),
    deleteAudit && deleteAudit.details);

  const todayPaymentId = Number(db.prepare(
    'INSERT INTO customer_payments (customer_id, amount) VALUES (?, ?)'
  ).run(customerId, 50).lastInsertRowid);
  const sameDayNoReason = await call('customers:deletePayment', { paymentId: todayPaymentId });
  expectError('same-day payment deletion also needs a reason',
    sameDayNoReason, 'سبب الحذف');
  const sameDay = await call('customers:deletePayment', {
    paymentId: todayPaymentId, reason: 'خطأ إدخال'
  });
  check('same-day payment deletion with reason succeeds',
    sameDay && sameDay.success === true, JSON.stringify(sameDay));

  // ===== و-ب4: مترجم أخطاء قاعدة البيانات =====
  const full = __exports.userFacingError({ code: 'SQLITE_FULL', message: 'database or disk is full' });
  check('disk-full becomes a plain Arabic instruction',
    full.message.includes('ممتلئ') || full.message.includes('مساحة'),
    full.message);
  const busy = __exports.userFacingError({ code: 'SQLITE_BUSY', message: 'database is locked' });
  check('busy becomes a wait-and-retry message',
    busy.message.includes('مشغولة'), busy.message);
  const generic = __exports.userFacingError({ code: 'SQLITE_CONSTRAINT', message: 'constraint failed' });
  check('other sqlite errors stay generic with the code',
    generic.message.includes('SQLITE_CONSTRAINT') &&
    !generic.message.includes('constraint failed'),
    generic.message);
  const arabic = __exports.userFacingError(new Error('رسالة عربية واضحة'));
  check('arabic business errors pass through untouched',
    arabic.message === 'رسالة عربية واضحة');

  // ===== و-ب8: تكافؤ التصدير المتقطع =====
  const whole = __exports.collectExportTables(db);
  const chunked = await __exports.collectExportTablesChunked(db);
  check('chunked export equals the whole export table-by-table',
    JSON.stringify(whole) === JSON.stringify(chunked));

  // ===== س-ب7: تحقق الموردين بأنواع وأسقف =====
  const numericName = await call('suppliers:add', { name: 12345 });
  expectError('supplier with a numeric name gets a clean error',
    numericName, 'اسم المورد مطلوب');
  const longName = await call('suppliers:add', { name: 'س'.repeat(201) });
  expectError('supplier name over 200 chars is refused',
    longName, '200');
  const longPhone = await call('suppliers:add', {
    name: 'مورد طبيعي', phone: '1'.repeat(51)
  });
  expectError('supplier phone over 50 chars is refused',
    longPhone, '50');
  const goodSupplier = await call('suppliers:add', {
    name: 'مورد التحقق', phone: '0100', address: 'عنوان', notes: 'ملحوظة'
  });
  check('a valid supplier is added',
    goodSupplier && goodSupplier.success === true, JSON.stringify(goodSupplier));
  const longUpdate = await call('suppliers:update', {
    id: goodSupplier.id,
    name: 'مورد التحقق', notes: 'ن'.repeat(501)
  });
  expectError('supplier update notes over 500 chars are refused',
    longUpdate, '500');

  // ===== و-ك8: الوردية تحذف دفعتها هي بتاعة النهاردة فقط =====
  const shiftOwnPayment = Number(db.prepare(
    'INSERT INTO customer_payments (customer_id, amount, created_by) VALUES (?, ?, ?)'
  ).run(customerId, 30, shiftUser.id).lastInsertRowid);
  const shiftForeignPayment = Number(db.prepare(
    'INSERT INTO customer_payments (customer_id, amount, created_by) VALUES (?, ?, ?)'
  ).run(customerId, 40, ownerUser.id).lastInsertRowid);
  const shiftOldOwnPayment = Number(db.prepare(
    "INSERT INTO customer_payments (customer_id, amount, created_by, created_at) VALUES (?, ?, ?, datetime('now', '-1 day'))"
  ).run(customerId, 20, shiftUser.id).lastInsertRowid);

  currentUser = shiftUser;
  const foreignDelete = await call('customers:deletePayment', {
    paymentId: shiftForeignPayment, reason: 'سبب مكتوب'
  });
  expectError('shift cannot delete another user payment',
    foreignDelete, 'حساب الوردية');
  const oldOwnDelete = await call('customers:deletePayment', {
    paymentId: shiftOldOwnPayment, reason: 'سبب مكتوب'
  });
  expectError('shift cannot delete its own old payment even with a reason',
    oldOwnDelete, 'حساب الوردية');
  const ownDelete = await call('customers:deletePayment', {
    paymentId: shiftOwnPayment, reason: 'خطأ إدخال'
  });
  check('shift deletes its own same-day payment',
    ownDelete && ownDelete.success === true, JSON.stringify(ownDelete));
  currentUser = ownerUser;

  // ===== س-ب10: كشف الحساب محدود العرض بإجماليات كاملة =====
  const capCustomer = Number(db.prepare(
    "INSERT INTO customers (name) VALUES ('عميل حد الكشف')"
  ).run().lastInsertRowid);
  for (const amount of [10, 20, 30]) {
    db.prepare(
      'INSERT INTO customer_payments (customer_id, amount) VALUES (?, ?)'
    ).run(capCustomer, amount);
  }
  const statement = await call('customers:getStatement', {
    customerId: capCustomer, limit: 2
  });
  check('statement returns only the requested latest entries',
    statement && statement.entries.length === 2, JSON.stringify(statement && statement.entries_total));
  eq('statement reports the full entry count',
    statement.entries_total, 3);
  check('statement flags truncation',
    statement.entries_truncated === true);
  // 2.14.11: لا رصيد دائن للعميل — الكشف لا ينزل تحت الصفر.
  eq('statement balance never below zero (no customer credit)',
    statement.balance, 0);

  // ===== س-م5: الأكثر مبيعًا بمدى تاريخ مخصص =====
  const todayRow = db.prepare(
    "SELECT date('now', 'localtime') AS d"
  ).get();
  const ranged = await call('reports:topMedicines', {
    period: 'all', from: todayRow.d, to: todayRow.d
  });
  check('top medicines accepts a custom range',
    Array.isArray(ranged), JSON.stringify(ranged).slice(0, 120));
  const pastRange = await call('reports:topMedicines', {
    period: 'all', from: '2020-01-01', to: '2020-12-31'
  });
  check('a past custom range returns no rows',
    Array.isArray(pastRange) && pastRange.length === 0,
    JSON.stringify(pastRange).slice(0, 120));
  const badRange = await call('reports:topMedicines', {
    period: 'all', from: 'not-a-date', to: todayRow.d
  });
  expectError('a malformed custom range is refused',
    badRange, 'راجع تاريخ');

  // ===== و-ب5: أرقام مشرقية في مطابقة التليفون =====
  check('eastern arabic phone digits normalize like latin digits',
    __exports.normalizePhoneForCompare('٠١٠٠١٢٣٤٥٦٧') ===
    __exports.normalizePhoneForCompare('01001234567'),
    __exports.normalizePhoneForCompare('٠١٠٠١٢٣٤٥٦٧'));

  console.log('RESULT checks=' + checks + ' failures=' + failures);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.log('DRIVER ERROR: ' + (error && error.stack || error));
  console.log('RESULT checks=' + checks + ' failures=' + (failures + 1));
  process.exit(1);
});
