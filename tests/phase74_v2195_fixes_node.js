'use strict';

// المرحلة 74 (2.19.5): إصلاحات قفل النسخة المؤكدة —
// مرتجع علبة ثانية من رصيد مفتوح عبر دفعات جزئية بتخصيصات
// مكررة لنفس الدفعة، مرتجع كامل لا ينقص قرشًا (بنود
// 1+2+7.50 خصم 0.50 يرجع 10 لا 9.99) كليًا وجزئيًا،
// توأم باركود بأصفار بادئة لنفس الاسم المطبع عند الإنشاء
// والاستيراد دون منع أصناف مختلفة شرعية، وحد تخمين كلمة
// المرور الحالية بأرضية الساعة effectiveNowMs.
// المعالجات الحقيقية من index.js على database.js الحقيقية.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');

let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + name +
      (detail !== undefined ? ' :: ' + detail : ''));
  }
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase74-'));
const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => 'phase74-test' },
  ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
  BrowserWindow: function () {},
  dialog: {},
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};

const db = require(path.join(REPO, 'database.js'));
const app = electronStub.app;
const dialog = electronStub.dialog;
const ipcMain = electronStub.ipcMain;
const mainWindow = null;
const TRAINING_MODE = false;
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCK_MS = 5 * 60 * 1000;

const ownerUser = {
  id: 1, username: 'owner', display_name: 'المالك', role: 'owner'
};
let currentUser = ownerUser;
function requirePermission() { return ownerUser; }
function requireAnyPermission() { return ownerUser; }
function assertWritable() {}
function userFacingError(error) { return error; }
function readAllSettings() { return {}; }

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

function sliceBetween(startMarker, endMarker) {
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) throw new Error('start marker not found: ' + startMarker);
  const end = INDEX_JS.indexOf(endMarker, start + startMarker.length);
  if (end < 0) throw new Error('end marker not found: ' + endMarker);
  return INDEX_JS.slice(start, end);
}

const combined =
  sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
  sliceBetween('const SCRYPT_N', 'let currentUser') +
  sliceBetween('function effectiveNowMs', 'const SHIFT_PERMISSIONS') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function verifyCurrentPasswordWithLimit',
    "ipcMain.handle('auth:setSecurityQuestion'") +
  // هوية الاسم/الاسم العربي وحارس التوأم قبل تعريف الشرائط.
  sliceBetween('function medicineNameKey',
    'function importMedicineRows') +
  sliceBetween('function normalizeDirectoryName',
    'function loadDrugDirectory') +
  sliceBetween('function importMedicineRows',
    '// أسماء ترويسات استيراد الأدوية') +
  sliceBetween('const REFUND_METHOD_LABELS',
    "ipcMain.handle('sales:getAll'");

const exported = {};
const __exports = exported;
eval(
  combined +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n__exports.verifyCurrentPasswordWithLimit =' +
  ' verifyCurrentPasswordWithLimit;' +
  '\n__exports.importMedicineRows = importMedicineRows;'
);

db.prepare(
  'INSERT INTO users (id, username, display_name, password_hash, role) ' +
  'VALUES (1, ?, ?, ?, ?)'
).run('owner', 'المالك',
  __exports.hashPassword('password123'), 'owner');

function addMedicineRow(name, barcode, price, stripsPerBox) {
  return Number(db.prepare(
    'INSERT INTO medicines (name, barcode, selling_price, min_stock, ' +
    'strips_per_box) VALUES (?, ?, ?, 0, ?)'
  ).run(name, barcode, price, stripsPerBox || null).lastInsertRowid);
}
function addBatchRow(medicineId, quantity, purchasePrice) {
  return Number(db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, ' +
    'purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, ?, ?, 0, ?)'
  ).run(medicineId, 'B' + Math.random(), quantity, purchasePrice,
    '2028-01-01').lastInsertRowid);
}

async function main() {
  // ===== 1) علبة ثانية من رصيد مفتوح عبر دفعات جزئية =====
  // علبة = 3 شرائط. بيع علبتين غُطي: دفعة1 شريطان + دفعة2
  // شريط (العلبة الأولى)، ثم دفعة2 شريط + دفعة3 شريطان
  // (الثانية) — دفعة2 مكررة التخصيص داخل البند الواحد.
  const medId = addMedicineRow('دواء الشرائط', '9001', 30, 3);
  const srcBatch = addBatchRow(medId, 0, 30);
  const lotIds = [1, 2, 3].map(() => Number(db.prepare(
    'INSERT INTO opened_stock (medicine_id, source_batch_id, ' +
    'expiry_date, strips_total, strips_remaining, box_cost_cents, ' +
    'cost_out_cents) VALUES (?, ?, ?, 3, 1, 3000, 2000)'
  ).run(medId, srcBatch, '2028-01-01').lastInsertRowid));

  const saleId = Number(db.prepare(
    'INSERT INTO sales (total, discount, paid_cash, paid_card, ' +
    'paid_wallet, paid_instapay, deferred_amount, created_by) ' +
    'VALUES (60, 0, 60, 0, 0, 0, 0, 1)'
  ).run().lastInsertRowid);
  const saleItemId = Number(db.prepare(
    'INSERT INTO sale_items (sale_id, medicine_id, medicine_name, ' +
    'quantity, unit_price, line_total, unit_cost, cost_recorded) ' +
    'VALUES (?, ?, ?, 2, 30, 60, 30, 1)'
  ).run(saleId, medId, 'دواء الشرائط').lastInsertRowid);
  const alloc = db.prepare(
    'INSERT INTO sale_item_opened (sale_item_id, opened_id, ' +
    'quantity, total_cost, strips_per_box, tablets_per_strip) ' +
    'VALUES (?, ?, ?, ?, 3, NULL)'
  );
  alloc.run(saleItemId, lotIds[0], 2, 20);
  alloc.run(saleItemId, lotIds[1], 1, 10);
  alloc.run(saleItemId, lotIds[1], 1, 10);
  alloc.run(saleItemId, lotIds[2], 2, 20);

  const firstReturn = await call('sales:return', {
    saleId,
    items: [{ saleItemId, quantity: 1 }],
    reason: 'العميل غيّر رأيه'
  });
  check('first partial box return succeeds',
    firstReturn.success === true, JSON.stringify(firstReturn));
  eq('first box refund', firstReturn.totalRefund, 30);

  const secondReturn = await call('sales:return', {
    saleId,
    items: [{ saleItemId, quantity: 1 }],
    reason: 'العميل غيّر رأيه'
  });
  check('second partial box return succeeds (duplicate lot ' +
    'allocations aggregated)',
    secondReturn.success === true, JSON.stringify(secondReturn));
  eq('second box refund', secondReturn.totalRefund, 30);
  const lotsAfter = db.prepare(
    'SELECT strips_remaining, cost_out_cents FROM opened_stock ' +
    'WHERE medicine_id = ? ORDER BY id'
  ).all(medId);
  eq('all lots whole again: remaining',
    lotsAfter.reduce((s, l) => s + l.strips_remaining, 0), 9);
  eq('all lots whole again: cost out zero',
    lotsAfter.reduce((s, l) => s + l.cost_out_cents, 0), 0);

  // ===== 2) مرتجع كامل لا ينقص قرشًا: 1+2+7.50 خصم 0.50 =====
  async function roundingSale() {
    const sid = Number(db.prepare(
      'INSERT INTO sales (total, discount, paid_cash, paid_card, ' +
      'paid_wallet, paid_instapay, deferred_amount, created_by) ' +
      'VALUES (10, 0.5, 10, 0, 0, 0, 0, 1)'
    ).run().lastInsertRowid);
    const itemIds = [];
    for (const price of [1, 2, 7.5]) {
      const mid = addMedicineRow('صنف ' + price + ' ' + sid,
        null, price, null);
      const bid = addBatchRow(mid, 0, 0.5);
      const iid = Number(db.prepare(
        'INSERT INTO sale_items (sale_id, medicine_id, ' +
        'medicine_name, quantity, unit_price, line_total, ' +
        'unit_cost, cost_recorded) VALUES (?, ?, ?, 1, ?, ?, 0.5, 1)'
      ).run(sid, mid, 'صنف ' + price, price, price).lastInsertRowid);
      db.prepare(
        'INSERT INTO sale_item_batches (sale_item_id, batch_id, ' +
        'quantity, unit_cost) VALUES (?, ?, 1, 0.5)'
      ).run(iid, bid);
      itemIds.push(iid);
    }
    return { sid, itemIds };
  }

  const whole = await roundingSale();
  const wholeReturn = await call('sales:return', {
    saleId: whole.sid,
    items: whole.itemIds.map(id => ({ saleItemId: id, quantity: 1 })),
    reason: 'إرجاع كامل'
  });
  check('full return succeeds', wholeReturn.success === true,
    JSON.stringify(wholeReturn));
  eq('full return closes exactly on paid 10 (not 9.99)',
    wholeReturn.totalRefund, 10);
  eq('full return line totals sum to 10',
    wholeReturn.items.reduce((s, i) => s + i.line_total, 0), 10);

  const partial = await roundingSale();
  let cumulative = 0;
  const expectedParts = [0.95, 1.91, 7.14];
  for (let i = 0; i < 3; i++) {
    const part = await call('sales:return', {
      saleId: partial.sid,
      items: [{ saleItemId: partial.itemIds[i], quantity: 1 }],
      reason: 'إرجاع جزئي'
    });
    check('partial return ' + (i + 1) + ' succeeds',
      part.success === true, JSON.stringify(part));
    eq('partial return ' + (i + 1) + ' amount',
      part.totalRefund, expectedParts[i]);
    cumulative += part.totalRefund;
    check('partial cumulative never exceeds paid',
      cumulative <= 10 + 1e-9, String(cumulative));
  }
  eq('partial returns close exactly on paid 10', cumulative, 10);

  // ===== 5) توأم باركود بأصفار بادئة =====
  const created = await call('medicines:add', {
    name: 'دواء أ', barcode: '0123', selling_price: 10, min_stock: 0
  });
  check('create with leading-zero barcode succeeds',
    Number.isInteger(created.id), JSON.stringify(created));

  const twinCreate = await call('medicines:add', {
    name: 'دواء ا', barcode: '123', selling_price: 10, min_stock: 0
  });
  check('same normalized name zero-twin create refused',
    twinCreate.success === false &&
    String(twinCreate.message).includes('الأصفار البادئة'),
    JSON.stringify(twinCreate));

  const differentName = await call('medicines:add', {
    name: 'دواء مختلف', barcode: '00123',
    selling_price: 10, min_stock: 0
  });
  // v2.19.6: الباركود هوية واحدة؛ التوأم مرفوض بأي اسم.
  check('different name zero-variant barcode refused',
    differentName.success === false,
    JSON.stringify(differentName));

  const importTwin = __exports.importMedicineRows([
    { name: 'دواء أ', barcode: '000123', selling_price: 10 }
  ], 'CSV');
  eq('import same-name zero-twin skipped', importTwin.skipped, 1);
  eq('import same-name zero-twin not inserted',
    importTwin.inserted, 0);

  const importInFile = __exports.importMedicineRows([
    { name: 'صنف ملف', barcode: '0555', selling_price: 10 },
    { name: 'صنف ملف', barcode: '555', selling_price: 10 },
    { name: 'صنف آخر', barcode: '00555', selling_price: 10 }
  ], 'CSV');
  eq('import in-file twins skipped whatever the name',
    importInFile.inserted, 1);
  eq('import in-file twins counted skipped',
    importInFile.skipped, 2);

  // ===== 9) حد تخمين كلمة المرور الحالية بأرضية الساعة =====
  const realNow = Date.now();
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('clock_floor_ms', ?) " +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(String(realNow + 4 * 60000));
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) " +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run('login_lock:bd0a23776dddcb7769e672b10818fe7ab52b9f115cc16e7dc951efc80d7ba66e', JSON.stringify({
    failures: 5, lockedUntil: realNow + 6 * 60000
  }));
  let lockMessage = '';
  try {
    __exports.verifyCurrentPasswordWithLimit(
      ownerUser, 'password123');
  } catch (error) {
    lockMessage = String(error.message);
  }
  check('pw verify lock waits by effective clock (2 min, not 6)',
    lockMessage.includes('انتظر نحو 2 دقيقة'), lockMessage);

  db.prepare(
    "UPDATE settings SET value = ? WHERE key = ?"
  ).run(JSON.stringify({ failures: 9, lockedUntil: 0 }),
    'login_lock:bd0a23776dddcb7769e672b10818fe7ab52b9f115cc16e7dc951efc80d7ba66e');
  const wrong = __exports.verifyCurrentPasswordWithLimit(
    ownerUser, 'wrong-password');
  check('wrong current password refused', wrong === null);
  const lockRow = db.prepare(
    'SELECT value FROM settings WHERE key = ?'
  ).get('login_lock:bd0a23776dddcb7769e672b10818fe7ab52b9f115cc16e7dc951efc80d7ba66e');
  const lockState = JSON.parse(lockRow.value);
  check('new lock expires from effective clock, not device clock',
    lockState.lockedUntil > realNow + 8 * 60000,
    JSON.stringify(lockState));

  console.log('phase74 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.log('FAIL: phase74 node crashed :: ' +
    (error && error.stack ? error.stack : error));
  process.exit(1);
});
