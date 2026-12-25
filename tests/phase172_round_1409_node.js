'use strict';
// المرحلة 172: جولة 2026-12-25 14:09 — إزاحة مرتجع
// الشراء عبر الفواتير (دفعات أولًا ثم فائض حدثًا بحدث،
// نقل بمحاكاة، مرآة لقطة)، امتصاص التقفيل لدفعات
// العميل والمورد والمصروف، وعيوب Excel الأربعة.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  } else {
    console.log('ok - ' + name);
  }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase172-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || tempDir,
    getVersion: () => 'phase172-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false; this.restore = () => {};
    this.focus = () => {}; this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} },
  shell: { openPath: async () => '' }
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
  appData, 'pharmacysystem-training', 'pharmacy.db'));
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
const one = (sql, ...params) => db.prepare(sql).get(...params);
const eq = (name, actual, expected) => check(name,
  Math.abs(Number(actual) - Number(expected)) < 0.005,
  'expected ' + expected + ' got ' + actual);
let keySeq = 0;
const key = (label) => 'phase172-' + label + '-' + (++keySeq);
const ownerId = () => one(
  "SELECT id FROM users WHERE username = 'demo'").id;

function seedClosing(cutoffId) {
  db.prepare(`
    INSERT INTO shift_closings
      (user_id, period_from, period_to, expected_cents,
       counted_cents, variance_cents, cashbox_cutoff_id)
    VALUES (?, datetime('now', '-2 days'),
      datetime('now', '-1 day'), 10000000, 10000000, 0, ?)
  `).run(ownerId(), cutoffId);
}
function cashboxCount(source, refId) {
  return one(
    'SELECT COUNT(*) AS c FROM cashbox_transactions ' +
    'WHERE source = ? AND reference_id = ?', source, refId).c;
}

async function main() {
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false,
    JSON.stringify(login));
  await call('treasury:addManual', {
    direction: 'in', amount: 100000,
    notes: 'عهدة 172', attempt_key: key('float')
  });

  // ===== Excel: خلايا خطأ + أوراق + si فارغة =====
  const { buildZip, parseXlsxRows } = require(
    path.join(REPO, 'xlsx.js'));
  const sheet1 = '<?xml version="1.0"?><worksheet ' +
    'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>1</v></c>' +
    '<c r="B1" t="s"><v>2</v></c><c r="C1" t="s"><v>3</v></c>' +
    '<c r="D1" t="s"><v>4</v></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>5</v></c>' +
    '<c r="B2"><v>100</v></c><c r="C2"><v>60</v></c>' +
    '<c r="D2" t="e"><v>#N/A</v></c></row>' +
    '<row r="3"><c r="A3" t="s"><v>6</v></c>' +
    '<c r="B3"><v>50</v></c><c r="C3"><v>80</v></c>' +
    '<c r="D3" t="e"><v>#N/A</v></c></row>' +
    '<row r="4"><c r="A4" t="e"><v>#REF!</v></c>' +
    '<c r="B4"><v>10</v></c></row>' +
    '</sheetData></worksheet>';
  const sheet2 = '<?xml version="1.0"?><worksheet ' +
    'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetData><row r="1"><c r="A1" t="inlineStr">' +
    '<is><t>جديد</t></is></c></row></sheetData></worksheet>';
  const shared = '<?xml version="1.0"?><sst ' +
    'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<si/><si><t>name</t></si><si><t>selling_price</t></si>' +
    '<si><t>purchase_price</t></si><si><t>barcode</t></si>' +
    '<si><t>Med172A</t></si><si><t>Med172B</t></si></sst>';
  const workbook = '<?xml version="1.0"?><workbook ' +
    'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="قديمة" sheetId="1" r:id="rId1"/>' +
    '<sheet name="جديدة" sheetId="2" r:id="rId2"/>' +
    '<sheet name="سرية" sheetId="3" state="hidden" r:id="rId3"/>' +
    '</sheets></workbook>';
  const rels = '<?xml version="1.0"?><Relationships ' +
    'xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    [1, 2, 3].map(i => '<Relationship Id="rId' + i +
      '" Type="x" Target="worksheets/sheet' + i + '.xml"/>')
      .join('') + '</Relationships>';
  const xlsxBuf = buildZip([
    { name: 'xl/workbook.xml', data: Buffer.from(workbook) },
    { name: 'xl/_rels/workbook.xml.rels',
      data: Buffer.from(rels) },
    { name: 'xl/sharedStrings.xml', data: Buffer.from(shared) },
    { name: 'xl/worksheets/sheet1.xml',
      data: Buffer.from(sheet1) },
    { name: 'xl/worksheets/sheet2.xml',
      data: Buffer.from(sheet2) },
    { name: 'xl/worksheets/sheet3.xml',
      data: Buffer.from(sheet2) }
  ]);
  const parsed = parseXlsxRows(xlsxBuf);
  check('empty <si/> does not shift strings',
    parsed[0].cells[0] === 'name' &&
    parsed[1].cells[0] === 'Med172A',
    JSON.stringify(parsed.map(r => r.cells)));
  check('sheet name + other visible + hidden after visible',
    parsed.sheetName === 'قديمة' &&
    parsed.otherVisibleSheetNames.join() === 'جديدة' &&
    parsed.hiddenSheetNames.join() === 'سرية',
    JSON.stringify([parsed.sheetName,
      parsed.otherVisibleSheetNames, parsed.hiddenSheetNames]));
  check('error cells blanked and recorded',
    parsed[1].cells[3] === '' &&
    parsed.errorCells.length === 3 &&
    parsed.errorCells[0].error === '#N/A',
    JSON.stringify(parsed.errorCells));
  const summary = await call('medicines:importXlsxSummary',
    xlsxBuf.toString('base64'));
  check('summary names sheets and error cells',
    summary.sheetName === 'قديمة' &&
    summary.otherVisibleSheetNames.length === 1 &&
    summary.errorCells.length === 3,
    JSON.stringify(summary));
  check('summary selling<=purchase row named',
    summary.sellingNotAbovePurchase === 1 &&
    summary.sellingNotAbovePurchaseRows[0].row === 3 &&
    summary.sellingNotAbovePurchaseRows[0].name === 'Med172B',
    JSON.stringify(summary.sellingNotAbovePurchaseRows));
  const imported = await call('medicines:importXlsx',
    xlsxBuf.toString('base64'));
  check('both #N/A medicines import without barcode',
    !!one("SELECT id FROM medicines WHERE name='Med172A'") &&
    !!one("SELECT id FROM medicines WHERE name='Med172B'"),
    JSON.stringify(imported).slice(0, 300));
  check('no #N/A barcode stored',
    !one("SELECT id FROM medicines WHERE barcode='#N/A'"));

  // ===== مورد: إزاحة عابرة بعد الدفعات + نقل =====
  const mkSupplier = (name) => Number(db.prepare(
    'INSERT INTO suppliers (name) VALUES (?)').run(name)
    .lastInsertRowid);
  const mkPurchase = (supplierId, total, paidNow, daysAgo) =>
    Number(db.prepare(`
      INSERT INTO purchases
        (supplier_id, invoice_number, total, paid_now,
         payment_method, created_at, created_by)
      VALUES (?, ?, ?, ?, 'cash',
        datetime('now', ?), ?)
    `).run(supplierId, 'INV172-' + (++keySeq), total, paidNow,
      '-' + daysAgo + ' days', ownerId()).lastInsertRowid);
  const sup1 = mkSupplier('مورد إزاحة 172');
  const invA = mkPurchase(sup1, 10000, 10000, 10);
  const invB = mkPurchase(sup1, 10000, 0, 9);
  const invC = mkPurchase(sup1, 10000, 0, 8);
  // دفعة سددت ب (FIFO) قبل مرتجع أ
  db.prepare(`
    INSERT INTO supplier_payments
      (supplier_id, amount, payment_method, created_by,
       created_at)
    VALUES (?, 10000, 'cash', ?, datetime('now', '-7 days'))
  `).run(sup1, ownerId());
  db.prepare(`
    INSERT INTO purchase_returns
      (purchase_id, total_refund, due_offset, created_at,
       created_by)
    VALUES (?, 3000, 3000, datetime('now', '-6 days'), ?)
  `).run(invA, ownerId());
  const stmt1 = await call('suppliers:getStatement',
    { supplierId: sup1 });
  const open1 = stmt1.openInvoices || stmt1.open_invoices || [];
  eq('supplier balance 7000 after cross offset',
    stmt1.balance_due, 7000);
  const openC = open1.find(r => r.purchase_id === invC);
  check('cross offset lands on C not paid B',
    !!openC && Math.abs(openC.due - 7000) < 0.01 &&
    Math.abs((openC.cross_due_offset || 0) - 3000) < 0.01 &&
    !open1.find(r => r.purchase_id === invB),
    JSON.stringify(open1));
  // نقل ج يرفض (إزاحة مربوطة) ولا يتغير شيء
  const sup2 = mkSupplier('مورد نقل 172');
  const moveC = await call('purchases:moveSupplier',
    { purchaseId: invC, supplierId: sup2 });
  check('moving cross-offset invoice refused',
    moveC.success === false &&
    one('SELECT supplier_id FROM purchases WHERE id = ?',
      invC).supplier_id === sup1,
    JSON.stringify(moveC));
  // سيناريو بلا ج: نقل ب يضاعف — يرفض
  const sup3 = mkSupplier('مورد مضاعفة 172');
  const invA3 = mkPurchase(sup3, 10000, 10000, 10);
  const invB3 = mkPurchase(sup3, 10000, 0, 9);
  db.prepare(`
    INSERT INTO purchase_returns
      (purchase_id, total_refund, due_offset, created_at,
       created_by)
    VALUES (?, 3000, 3000, datetime('now', '-6 days'), ?)
  `).run(invA3, ownerId());
  const moveB3 = await call('purchases:moveSupplier',
    { purchaseId: invB3, supplierId: sup2 });
  check('moving invoice that absorbed offset refused',
    moveB3.success === false &&
    one('SELECT supplier_id FROM purchases WHERE id = ?',
      invB3).supplier_id === sup3,
    JSON.stringify(moveB3));
  // مع ج آجلة قبل المرتجع: النقل ينجح والمجموع ثابت
  const invC3 = mkPurchase(sup3, 10000, 0, 8);
  void invC3;
  const moveB3b = await call('purchases:moveSupplier',
    { purchaseId: invB3, supplierId: sup2 });
  check('move succeeds when offset re-lands on C',
    moveB3b.success !== false &&
    one('SELECT supplier_id FROM purchases WHERE id = ?',
      invB3).supplier_id === sup2,
    JSON.stringify(moveB3b));
  const stmt3 = await call('suppliers:getStatement',
    { supplierId: sup3 });
  eq('old supplier due 7000 on C after move',
    stmt3.balance_due, 7000);

  // ===== امتصاص: دفعة عميل ومورد =====
  const custId = Number(db.prepare(
    "INSERT INTO customers (name) VALUES ('عميل 172')")
    .run().lastInsertRowid);
  const custPay = Number(db.prepare(`
    INSERT INTO customer_payments
      (customer_id, amount, payment_method, created_by,
       created_at)
    VALUES (?, 500, 'cash', ?, datetime('now', '-3 days'))
  `).run(custId, ownerId()).lastInsertRowid);
  const custTx = Number(db.prepare(`
    INSERT INTO cashbox_transactions
      (direction, source, reference_id, amount, created_by,
       created_at)
    VALUES ('in', 'customer_payment', ?, 500, ?,
      datetime('now', '-3 days'))
  `).run(custPay, ownerId()).lastInsertRowid);
  seedClosing(custTx);
  const delCust = await call('customers:deletePayment', {
    paymentId: custPay, reason: 'تحصيل وهمي 172',
    attemptKey: key('custdel'), cashActuallyMoved: false
  });
  check('absorbed customer correction: no cashbox out',
    delCust.success !== false &&
    delCust.absorbedByClosing === true &&
    delCust.cashboxMoved === false &&
    cashboxCount('customer_payment', custPay) === 1,
    JSON.stringify(delCust));
  // رد فعلي: دفعة ثانية ممتصة ثم رد اليوم يخرج
  const custPay2 = Number(db.prepare(`
    INSERT INTO customer_payments
      (customer_id, amount, payment_method, created_by,
       created_at)
    VALUES (?, 400, 'cash', ?, datetime('now', '-3 days'))
  `).run(custId, ownerId()).lastInsertRowid);
  const custTx2 = Number(db.prepare(`
    INSERT INTO cashbox_transactions
      (direction, source, reference_id, amount, created_by,
       created_at)
    VALUES ('in', 'customer_payment', ?, 400, ?,
      datetime('now', '-3 days'))
  `).run(custPay2, ownerId()).lastInsertRowid);
  seedClosing(custTx2);
  const delCust2 = await call('customers:deletePayment', {
    paymentId: custPay2, reason: 'رد فعلي 172',
    attemptKey: key('custdel2'), cashActuallyMoved: true
  });
  check('actual customer refund moves cashbox',
    delCust2.success !== false &&
    delCust2.cashboxMoved === true &&
    cashboxCount('customer_payment', custPay2) === 2,
    JSON.stringify(delCust2));
  // مورد وهمي ممتص
  const supPay = Number(db.prepare(`
    INSERT INTO supplier_payments
      (supplier_id, amount, payment_method, created_by,
       created_at)
    VALUES (?, 5000, 'cash', ?, datetime('now', '-3 days'))
  `).run(sup1, ownerId()).lastInsertRowid);
  const supTx = Number(db.prepare(`
    INSERT INTO cashbox_transactions
      (direction, source, reference_id, amount, created_by,
       created_at)
    VALUES ('out', 'supplier_payment', ?, 5000, ?,
      datetime('now', '-3 days'))
  `).run(supPay, ownerId()).lastInsertRowid);
  seedClosing(supTx);
  const revSup = await call('suppliers:reversePayment', {
    paymentId: supPay, reason: 'سداد وهمي 172',
    attemptKey: key('suprev'), cashActuallyMoved: false
  });
  check('absorbed supplier correction: no phantom in',
    revSup.success !== false &&
    revSup.absorbedByClosing === true &&
    revSup.cashboxMoved === false &&
    cashboxCount('supplier_payment', supPay) === 1,
    JSON.stringify(revSup));

  // ===== مصروف: فيزا←كاش بعد امتصاص، وحذف فيزا برد كاش =====
  const expVisa = await call('expenses:add', {
    title: 'مصروف فيزا 172', amount: 6000,
    category: 'تشغيل172', payment_method: 'card',
    attempt_key: key('expvisa')
  });
  check('visa expense added', expVisa.success === true,
    JSON.stringify(expVisa));
  db.prepare("UPDATE expenses SET created_at = " +
    "datetime('now', '-3 days') WHERE id = ?").run(expVisa.id);
  // تقفيل بعد إنشائه يمتص الفرق (مرساة التاريخ)
  const maxTx = one(
    'SELECT COALESCE(MAX(id),0) AS m FROM cashbox_transactions').m;
  seedClosing(maxTx);
  const updVisa = await call('expenses:update', {
    id: expVisa.id, title: 'مصروف فيزا 172', amount: 6000,
    category: 'تشغيل172', notes: '', payment_method: 'cash',
    reason: 'اتدفع كاش واتسجل فيزا 172',
    cashActuallyMoved: false
  });
  check('visa->cash correction after closing: no cash out',
    updVisa.success === true &&
    cashboxCount('expense_adjustment', expVisa.id) === 0,
    JSON.stringify(updVisa));
  const expVisa2 = await call('expenses:add', {
    title: 'مصروف فيزا رد كاش 172', amount: 2500,
    category: 'تشغيل172', payment_method: 'card',
    attempt_key: key('expvisa2')
  });
  const delVisa2 = await call('expenses:delete', {
    id: expVisa2.id, reason: 'رجع كاش 172',
    cashActuallyMoved: true
  });
  check('visa expense deleted with cash refund enters drawer',
    delVisa2.success === true &&
    delVisa2.cashboxReversed === true &&
    one("SELECT amount FROM cashbox_transactions " +
      "WHERE source='expense_reversal' AND reference_id=?",
      expVisa2.id).amount === 2500,
    JSON.stringify(delVisa2));
  // رد فعلي بعد تصحيح مبلغ ممتص: الحالي لا التاريخي
  const expCash = await call('expenses:add', {
    title: 'مصروف تصحيح 172', amount: 6000,
    category: 'تشغيل172', payment_method: 'cash',
    attempt_key: key('expcash')
  });
  const expTx = one(
    "SELECT MAX(id) AS m FROM cashbox_transactions " +
    "WHERE reference_id=?", expCash.id).m;
  seedClosing(expTx);
  const updCash = await call('expenses:update', {
    id: expCash.id, title: 'مصروف تصحيح 172', amount: 5000,
    category: 'تشغيل172', notes: '', payment_method: 'cash',
    reason: 'المدفوع فعليًا 5000', cashActuallyMoved: false
  });
  check('absorbed amount correction no cashbox',
    updCash.success === true, JSON.stringify(updCash));
  const delCash = await call('expenses:delete', {
    id: expCash.id, reason: 'رد فعلي 5000',
    cashActuallyMoved: true
  });
  const refundRow = one(
    "SELECT amount FROM cashbox_transactions " +
    "WHERE source='expense_reversal' AND reference_id=? " +
    "ORDER BY id DESC LIMIT 1", expCash.id);
  check('actual refund is current 5000 not historical 6000',
    delCash.success === true && refundRow &&
    refundRow.amount === 5000,
    JSON.stringify([delCash, refundRow]));

  // بوابة: مصروف فيزا←كاش ممتص ثم حذفه تصحيحًا بلا كاش وهمي
  const delVisa = await call('expenses:delete', {
    id: expVisa.id, reason: 'حذف تصحيحي بعد التحويل 172',
    cashActuallyMoved: false
  });
  check('visa->cash absorbed then correction delete: no phantom',
    delVisa.success === true &&
    delVisa.cashboxReversed === false &&
    cashboxCount('expense_reversal', expVisa.id) === 0,
    JSON.stringify(delVisa));
  // بوابة: مصدر إزاحة سددته دفعة لاحقة لا مدفوع الآن
  const sup4 = mkSupplier('مورد بوابة 172');
  const invA4 = mkPurchase(sup4, 10000, 0, 10);
  const invB4 = mkPurchase(sup4, 10000, 0, 9);
  db.prepare(`
    INSERT INTO supplier_payments
      (supplier_id, amount, payment_method, created_by,
       created_at)
    VALUES (?, 10000, 'cash', ?, datetime('now', '-7 days'))
  `).run(sup4, ownerId());
  db.prepare(`
    INSERT INTO purchase_returns
      (purchase_id, total_refund, due_offset, created_at,
       created_by)
    VALUES (?, 3000, 3000, datetime('now', '-6 days'), ?)
  `).run(invA4, ownerId());
  const stmt4 = await call('suppliers:getStatement',
    { supplierId: sup4 });
  const open4 = stmt4.open_invoices || [];
  const openB4 = open4.find(r => r.purchase_id === invB4);
  check('later-paid source excess crosses to B, B not paid',
    Math.abs(stmt4.balance_due - 7000) < 0.01 &&
    !!openB4 && Math.abs(openB4.due - 7000) < 0.01 &&
    Math.abs((openB4.cross_due_offset || 0) - 3000) < 0.01 &&
    Math.abs((openB4.allocated_payments || 0)) < 0.01,
    JSON.stringify(open4));

  console.log('phase172 node: ' +
    (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main().catch(error => {
  console.error(error);
  process.exit(1);
});
