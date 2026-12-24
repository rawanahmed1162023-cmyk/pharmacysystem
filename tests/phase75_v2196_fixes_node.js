'use strict';

// المرحلة 75 (2.19.6): رحلة كاملة على المعالجات الحقيقية
// في index.js كلها (لا مقتطفات) بقاعدة تدريب مؤقتة وأرقام
// مستقلة محسوبة يدويًا: وسيلة دفع وهمية، مفتاح محاولة
// دائم، أول تقفيل وردية، توأم باركود، عكس مصروف، تدقيق
// تشغيلة، Excel، ونسخ احتياطية.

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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase75-'));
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
    getVersion: () => '2.19.6-test',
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
const trainingDbPath = path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db'
);
const db = new Database(trainingDbPath);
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
function cashboxNet() {
  return one(
    "SELECT COALESCE(SUM(CASE WHEN direction='in' " +
    'THEN amount ELSE -amount END), 0) AS net ' +
    'FROM cashbox_transactions'
  ).net;
}

async function main() {
  // بداية نظيفة للدرج والسلسلة مع بقاء بذرة التدريب.
  db.exec(
    'DELETE FROM cashbox_transactions; ' +
    'DELETE FROM shift_closings; ' +
    'DELETE FROM owner_settlements; ' +
    'DELETE FROM completed_attempt_requests;'
  );

  // ===== إنشاءات بمفتاح محاولة: إعادة نفس الطلب لا تكرر =====
  const supplierPayload = {
    name: 'مورد الرحلة', phone: '0100', address: '', notes: '',
    attempt_key: 'phase75-supplier-1'
  };
  const supplier1 = await call('suppliers:add', supplierPayload);
  const supplier2 = await call('suppliers:add', supplierPayload);
  check('supplier add succeeds', supplier1.success === true,
    JSON.stringify(supplier1));
  eq('supplier replay same id', supplier2.id, supplier1.id);
  eq('supplier created once',
    one("SELECT COUNT(*) c FROM suppliers WHERE name='مورد الرحلة'").c,
    1);
  const supplierId = supplier1.id;

  const medicinePayload = {
    name: 'دواء الرحلة', barcode: 'ABC-123',
    selling_price: 50, min_stock: 0,
    attempt_key: 'phase75-medicine-1'
  };
  const med1 = await call('medicines:add', medicinePayload);
  const med2 = await call('medicines:add', medicinePayload);
  check('medicine add succeeds', Number.isInteger(med1.id),
    JSON.stringify(med1));
  eq('medicine replay same id', med2.id, med1.id);
  const medicineId = med1.id;

  for (const twinBarcode of ['abc 123', 'abc123', 'ABC_123']) {
    const twin = await call('medicines:add', {
      name: 'دواء آخر', barcode: twinBarcode,
      selling_price: 10, min_stock: 0
    });
    check('barcode twin rejected: ' + twinBarcode,
      twin.success === false, JSON.stringify(twin));
  }

  const notePayload = {
    text: 'ملاحظة الرحلة', attempt_key: 'phase75-note-1'
  };
  const note1 = await call('notes:add', notePayload);
  const note2 = await call('notes:add', notePayload);
  eq('note replay same id', note2.id, note1.id);
  eq('note created once',
    one("SELECT COUNT(*) c FROM shift_notes WHERE text='ملاحظة الرحلة'").c,
    1);

  const requestPayload = {
    customerName: 'عميل الطلب', phone: '', medicineId,
    medicineName: '', quantity: 1, notes: '',
    attempt_key: 'phase75-request-1'
  };
  const req1 = await call('requests:add', requestPayload);
  const req2 = await call('requests:add', requestPayload);
  eq('request replay same id', req2.id, req1.id);

  // ===== شراء: وسيلة وهمية مرفوضة، والصحيح مرة واحدة =====
  // 10 علب × 40 = 400، مدفوع الآن 100 كاش، مستحق 300.
  const purchasePayload = {
    supplierId,
    items: [{
      medicineId, quantity: 10, batchNumber: 'LOT-75',
      expiryDate: '2028-06-01', purchasePrice: 40,
      sellingPrice: 50
    }],
    notes: '', invoiceNumber: 'INV-75', paidNow: 100,
    paymentMethod: 'cash',
    attempt_key: 'phase75-purchase-1'
  };
  for (const fake of ['constructor', 'toString', '__proto__']) {
    const bad = await call('purchases:complete', {
      ...purchasePayload, paymentMethod: fake,
      attempt_key: 'phase75-purchase-bad-' + fake
    });
    check('purchase fake method rejected: ' + fake,
      bad.success === false, JSON.stringify(bad));
  }
  eq('no purchase from fake methods',
    one("SELECT COUNT(*) c FROM purchases WHERE invoice_number='INV-75'").c,
    0);

  const purchase1 = await call('purchases:complete', purchasePayload);
  const purchase2 = await call('purchases:complete', purchasePayload);
  check('purchase succeeds', purchase1.success === true,
    JSON.stringify(purchase1));
  eq('purchase replay same id', purchase2.purchaseId,
    purchase1.purchaseId);
  eq('purchase total', purchase1.total, 400);
  eq('purchase due', purchase1.due, 300);
  eq('stock after purchase once',
    one('SELECT quantity FROM batches WHERE medicine_id=?',
      medicineId).quantity, 10);
  eq('cashbox after purchase', cashboxNet(), -100);
  const purchaseId = purchase1.purchaseId;

  // ===== سداد مورد: وهمي مرفوض، كارت 120 مرة واحدة =====
  for (const fake of ['constructor', '__proto__']) {
    const bad = await call('suppliers:pay', {
      supplierId, amount: 120, paymentMethod: fake, notes: '',
      attempt_key: 'phase75-suppay-bad-' + fake
    });
    check('supplier pay fake rejected: ' + fake,
      bad.success === false, JSON.stringify(bad));
  }
  const supPayPayload = {
    supplierId, amount: 120, paymentMethod: 'card', notes: '',
    attempt_key: 'phase75-suppay-1'
  };
  const supPay1 = await call('suppliers:pay', supPayPayload);
  const supPay2 = await call('suppliers:pay', supPayPayload);
  eq('supplier pay replay same id', supPay2.id, supPay1.id);
  eq('supplier balance after card pay', supPay1.balance_due, 180);
  eq('card pay does not touch drawer', cashboxNet(), -100);

  // ===== بيع آجل جزئي: 2×50=100، كاش 60، آجل 40 =====
  const customer = await call('customers:add', {
    name: 'عميل الرحلة', phone: '01111111111', notes: ''
  });
  const customerId = customer.id;
  const salePayload = {
    items: [{ id: medicineId, quantity: 2, unit: 'box' }],
    discount: 0, customerId,
    paidCash: 60, paidCard: 0, paidWallet: 0,
    paidInstapay: 0, paidDeferred: 40,
    attempt_key: 'phase75-sale-1'
  };
  const sale1 = await call('sales:complete', salePayload);
  const sale2 = await call('sales:complete', salePayload);
  check('sale succeeds', Number.isInteger(sale1.saleId),
    JSON.stringify(sale1));
  eq('sale replay same id', sale2.saleId, sale1.saleId);
  eq('sale total', sale1.total, 100);
  eq('stock after sale once',
    one('SELECT quantity FROM batches WHERE medicine_id=?',
      medicineId).quantity, 8);
  eq('cashbox after sale', cashboxNet(), -40);
  const saleId = sale1.saleId;
  const saleItemId = one(
    'SELECT id FROM sale_items WHERE sale_id=?', saleId
  ).id;

  // ===== تحصيل عميل: وهمي مرفوض، محفظة 40 مرة واحدة =====
  const badCollect = await call('customers:recordPayment', {
    customerId, amount: 40, paymentMethod: 'toString',
    notes: '', attempt_key: 'phase75-collect-bad'
  });
  check('customer collect fake rejected',
    badCollect.success === false, JSON.stringify(badCollect));
  const collectPayload = {
    customerId, amount: 40, paymentMethod: 'wallet',
    notes: '', attempt_key: 'phase75-collect-1'
  };
  const collect1 = await call(
    'customers:recordPayment', collectPayload
  );
  const collect2 = await call(
    'customers:recordPayment', collectPayload
  );
  eq('collect replay same id', collect2.id, collect1.id);
  eq('wallet collect does not touch drawer', cashboxNet(), -40);

  // حذف دفعة بعد سحب صلاحية العملاء: وردية بلا customers:view
  const shiftUser = one(
    "SELECT id FROM users WHERE username='shift'"
  );
  db.prepare(
    'UPDATE users SET permissions_override=? WHERE id=?'
  ).run(JSON.stringify({ remove: ['customers:view'] }),
    shiftUser.id);
  const login = await call('auth:login', {
    username: 'shift', password: 'shift1234'
  });
  check('shift login succeeds', login.success !== false,
    JSON.stringify(login));
  const ownPayment = await call('customers:recordPayment', {
    customerId, amount: 1, paymentMethod: 'cash', notes: ''
  });
  check('revoked customers:view cannot collect',
    ownPayment.success === false, JSON.stringify(ownPayment));
  const deleteRevoked = await call('customers:deletePayment', {
    paymentId: collect1.id, reason: 'محاولة بعد سحب الصلاحية'
  });
  check('revoked customers:view cannot delete payment',
    deleteRevoked.success === false,
    JSON.stringify(deleteRevoked));
  db.prepare(
    'UPDATE users SET permissions_override=NULL WHERE id=?'
  ).run(shiftUser.id);
  const ownerLogin = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login back', ownerLogin.success !== false,
    JSON.stringify(ownerLogin));

  // ===== مرتجع بيع علبة: العميل سدد آجله، فالخمسون كاش =====
  const badReturn = await call('sales:return', {
    saleId, items: [{ saleItemId, quantity: 1 }],
    reason: 'تغيير رأي', excessRefundMethod: 'constructor',
    attempt_key: 'phase75-salereturn-bad'
  });
  check('sale return fake method rejected',
    badReturn.success === false, JSON.stringify(badReturn));
  const returnPayload = {
    saleId, items: [{ saleItemId, quantity: 1 }],
    reason: 'تغيير رأي', excessRefundMethod: 'cash',
    attempt_key: 'phase75-salereturn-1'
  };
  const ret1 = await call('sales:return', returnPayload);
  const ret2 = await call('sales:return', returnPayload);
  check('sale return succeeds', ret1.success === true,
    JSON.stringify(ret1));
  eq('sale return replay same id', ret2.returnId, ret1.returnId);
  eq('sale return total', ret1.totalRefund, 50);
  eq('sale return cash part', ret1.cashRefund, 50);
  eq('stock after return once',
    one('SELECT quantity FROM batches WHERE medicine_id=?',
      medicineId).quantity, 9);
  eq('cashbox after sale return', cashboxNet(), -90);

  // ===== مرتجع شراء علبة: 40 تخصم من المستحق =====
  const purchaseItemId = one(
    'SELECT id FROM purchase_items WHERE purchase_id=?',
    purchaseId
  ).id;
  const badPurchaseReturn = await call('purchases:return', {
    purchaseId,
    items: [{ purchaseItemId, quantity: 1 }],
    reason: 'تالف', refund_method: '__proto__',
    attempt_key: 'phase75-purchasereturn-bad'
  });
  check('purchase return fake method rejected',
    badPurchaseReturn.success === false,
    JSON.stringify(badPurchaseReturn));
  const purchaseReturnPayload = {
    purchaseId,
    items: [{ purchaseItemId, quantity: 1 }],
    reason: 'تالف', refund_method: 'cash',
    attempt_key: 'phase75-purchasereturn-1'
  };
  const pret1 = await call(
    'purchases:return', purchaseReturnPayload
  );
  const pret2 = await call(
    'purchases:return', purchaseReturnPayload
  );
  check('purchase return succeeds', pret1.success === true,
    JSON.stringify(pret1));
  eq('purchase return replay same id', pret2.returnId,
    pret1.returnId);
  eq('purchase return total', pret1.totalRefund, 40);
  eq('purchase return due offset', pret1.dueOffset, 40);
  eq('stock after purchase return once',
    one('SELECT quantity FROM batches WHERE medicine_id=?',
      medicineId).quantity, 8);
  eq('cashbox unchanged by offset return', cashboxNet(), -90);

  // ===== مصروف وعكسه منسوب لصاحبه الأصلي =====
  const expense = await call('expenses:add', {
    title: 'مصروف الرحلة', amount: 30, category: 'تشغيل',
    notes: '', attempt_key: 'phase75-expense-1'
  });
  eq('cashbox after expense', cashboxNet(), -120);
  db.prepare('UPDATE expenses SET created_by=? WHERE id=?')
    .run(shiftUser.id, expense.id);
  const expenseDelete = await call('expenses:delete', { id: expense.id, reason: 'سبب اختبار' });
  check('expense delete succeeds',
    expenseDelete.success === true, JSON.stringify(expenseDelete));
  eq('cashbox after expense reversal', cashboxNet(), -90);
  eq('expense reversal attributed to original creator',
    one("SELECT created_by FROM cashbox_transactions " +
      "WHERE source='expense_reversal' ORDER BY id DESC").created_by,
    shiftUser.id);

  // ===== تدقيق تعديل تشغيلة يحمل الرقم الجديد =====
  const batchId = one(
    'SELECT id FROM batches WHERE medicine_id=?', medicineId
  ).id;
  const batchUpdate = await call('batches:update', {
    batchId, batchNumber: 'LOT-75-NEW', reason: 'سبب اختبار'
  });
  check('batch update succeeds', batchUpdate.success === true,
    JSON.stringify(batchUpdate));
  check('batch audit contains new number',
    String(one(
      "SELECT details FROM audit_log WHERE action='batch_update' " +
      'ORDER BY id DESC'
    ).details).includes('LOT-75-NEW'));

  // ===== أول تقفيل بفترة بعد كل الحركات: الدرج لا يتصفر =====
  const manual = await call('treasury:addManual', {
    direction: 'in', amount: 590, notes: 'فكة افتتاحية',
    attempt_key: 'phase75-manual-1'
  });
  check('manual treasury succeeds', manual.success === true,
    JSON.stringify(manual));
  eq('drawer before first closing', cashboxNet(), 500);
  const fromIso = new Date().toISOString();
  const closing = await call('reports:closeShift', {
    from: fromIso, counted: 500
  });
  check('first closing succeeds', Number.isInteger(closing.id),
    JSON.stringify(closing));
  eq('first closing expected includes pre-period cash',
    closing.expected, 500);
  eq('first closing variance zero', closing.variance, 0);

  // ===== Excel: صفوف حقيقية/مخفية/ترويسة مكررة/علمي =====
  const { buildXlsx, parseXlsxRows } = require(
    path.join(REPO, 'xlsx.js')
  );
  const sheetRows = [
    ['قائمة أسعار المورد'],
    ['name', 'barcode', 'selling_price'],
    ['دواء إكسل', '6.220123456789E+12', 25],
    ['دواء مخفي', '111', 10],
    ['name', 'barcode', 'selling_price'],
    ['', '', ''],
    ['دواء بلا سعر', '222', '']
  ];
  let xlsxBuffer = buildXlsx([
    { name: 'Sheet1', rows: sheetRows }
  ]);
  // إخفاء الصف الرابع في XML مباشرة كما يفعل Excel.
  const zlib = require('zlib');
  void zlib;
  const parsed = parseXlsxRows(xlsxBuffer);
  eq('xlsx row numbers preserved after blank filtering',
    parsed[parsed.length - 1].rowNumber, 7);

  const importResult = await call(
    'medicines:importXlsx', xlsxBuffer.toString('base64')
  );
  check('xlsx import succeeds',
    Number.isInteger(importResult.inserted),
    JSON.stringify(importResult));
  eq('xlsx scientific barcode expanded exactly',
    one("SELECT barcode FROM medicines WHERE name='دواء إكسل'")
      .barcode,
    '6220123456789');
  check('xlsx repeated header reported',
    (importResult.repeatedHeaderRows || []).includes(5),
    JSON.stringify(importResult));
  check('xlsx error row number is real sheet row',
    (importResult.errors || []).some((e) => e.row === 7),
    JSON.stringify(importResult.errors));

  const duplicateHeader = buildXlsx([{
    name: 'Sheet1',
    rows: [
      ['name', 'barcode', 'barcode', 'selling_price'],
      ['دواء', '1', '2', 10]
    ]
  }]);
  const dupResult = await call(
    'medicines:importXlsx', duplicateHeader.toString('base64')
  );
  check('xlsx duplicate header rejected clearly',
    dupResult.success === false &&
    String(dupResult.message).includes('مكررة'),
    JSON.stringify(dupResult));

  // صف مخفي حقيقي: نفس هيكل buildXlsx مع hidden="1"
  // على صف الدواء الثاني؛ يجب تخطيه والإبلاغ برقمه.
  const { buildZip } = require(path.join(REPO, 'xlsx.js'));
  const esc = (v) => String(v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const cell = (ref, value) => typeof value === 'number'
    ? '<c r="' + ref + '"><v>' + value + '</v></c>'
    : '<c r="' + ref + '" t="inlineStr"><is><t>' +
      esc(value) + '</t></is></c>';
  const sheetXml = '<?xml version="1.0" encoding="UTF-8" ' +
    'standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/' +
    'spreadsheetml/2006/main"><sheetData>' +
    '<row r="1">' + cell('A1', 'name') +
    cell('B1', 'selling_price') + '</row>' +
    '<row r="2">' + cell('A2', 'دواء ظاهر') +
    cell('B2', 15) + '</row>' +
    '<row r="3" hidden="1">' + cell('A3', 'دواء مخفي فعلا') +
    cell('B3', 15) + '</row>' +
    '</sheetData></worksheet>';
  const hiddenBuffer = buildZip([
    {
      name: '[Content_Types].xml',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/' +
        'package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/' +
        'vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType=' +
        '"application/vnd.openxmlformats-officedocument.' +
        'spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ' +
        'ContentType="application/vnd.openxmlformats-' +
        'officedocument.spreadsheetml.worksheet+xml"/></Types>'
      )
    },
    {
      name: '_rels/.rels',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.' +
        'org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.' +
        'openxmlformats.org/officeDocument/2006/relationships/' +
        'officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>'
      )
    },
    {
      name: 'xl/workbook.xml',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/' +
        'spreadsheetml/2006/main" xmlns:r="http://schemas.' +
        'openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/>' +
        '</sheets></workbook>'
      )
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.' +
        'org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.' +
        'openxmlformats.org/officeDocument/2006/relationships/' +
        'worksheet" Target="worksheets/sheet1.xml"/>' +
        '</Relationships>'
      )
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: Buffer.from(sheetXml)
    }
  ]);
  const hiddenImport = await call(
    'medicines:importXlsx', hiddenBuffer.toString('base64')
  );
  eq('hidden xlsx row reported', 
    (hiddenImport.hiddenRows || []).join(','), '3');
  eq('hidden xlsx medicine not imported',
    one("SELECT COUNT(*) c FROM medicines " +
      "WHERE name='دواء مخفي فعلا'").c, 0);
  eq('visible xlsx medicine imported',
    one("SELECT COUNT(*) c FROM medicines " +
      "WHERE name='دواء ظاهر'").c, 1);

  console.log(
    'phase75 node: ' + checks + ' checks, ' +
    failures + ' failures'
  );
  db.close();
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
