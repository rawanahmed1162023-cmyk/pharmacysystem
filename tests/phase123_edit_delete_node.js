'use strict';
// المرحلة 123: دفعتا تعديل/حذف المستندات غير المشروطتين
// فقط — (3) تضييق حارس عكس دفعة المورد، (5) راكبة:
// ملاحظات طلب العميل في تدقيق حذفه + إلزام لقطة كمية
// الجرد خادميًا في مساريه. دفعات 1 و2 و4 المشروطة لا
// تُبنى هنا. أمثلة عددية بالقرش على معالجات حقيقية.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase123-'));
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
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => '2.19.30-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: {
    handle: (c, fn) => { handlers[c] = fn; }, on: () => {}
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
    buildFromTemplate: (t) => t, setApplicationMenu: () => {}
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
  appData, 'pharmacysystem-training', 'pharmacy.db'));
db.pragma('journal_mode = WAL');
async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return { success: false,
      message: String(error.message || error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
const drawer = () => one(
  "SELECT COALESCE(SUM(CASE WHEN direction='in' " +
  'THEN amount ELSE -amount END), 0) AS net ' +
  'FROM cashbox_transactions').net;
let seq = 0;
const key = (name) => 'p123-' + name + '-' + (++seq);

async function main() {
  db.exec('DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;');
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  // حارس الدرج السالب: رصيد افتتاحي مسجل قبل أي سداد كاش.
  const opening = await call('treasury:addManual', {
    direction: 'in', amount: 100000,
    notes: 'رصيد افتتاحي 123', attempt_key: key('opening')
  });
  check('opening drawer seeded', opening.success !== false,
    JSON.stringify(opening));

  const med = await call('medicines:add', {
    name: 'دواء 123', barcode: 'P123-001',
    selling_price: 100, min_stock: 0, attempt_key: key('med')
  });
  check('medicine', !!med.id, JSON.stringify(med));

  const newSupplier = async (name) => {
    const s = await call('suppliers:add',
      { name, attempt_key: key('sup') });
    check('supplier ' + name, !!s.id, JSON.stringify(s));
    return s.id;
  };
  const buy = async (supplierId, quantity, price, paidNow) => {
    const r = await call('purchases:complete', {
      supplierId,
      items: [{
        medicineId: med.id, quantity,
        batchNumber: 'LOT123-' + (++seq),
        expiryDate: '2028-06-01', purchasePrice: price,
        sellingPrice: 100
      }],
      notes: '', invoiceNumber: 'P123-' + seq,
      paidNow, paymentMethod: 'cash', attempt_key: key('buy')
    });
    check('purchase qty ' + quantity + ' x ' + price,
      r.success === true, JSON.stringify(r));
    return r.purchaseId;
  };
  const pay = async (supplierId, amount, method) => {
    const r = await call('suppliers:pay', {
      supplierId, amount, paymentMethod: method || 'cash',
      attempt_key: key('pay')
    });
    check('supplier pay ' + amount, r.success === true,
      JSON.stringify(r));
    return r.id;
  };
  const purchaseReturn = async (purchaseId, quantity) => {
    const item = one(
      'SELECT id FROM purchase_items WHERE purchase_id=?',
      purchaseId);
    const r = await call('purchases:return', {
      purchaseId,
      items: [{ purchaseItemId: item.id, quantity }],
      reason: 'مرتجع 123', refundMethod: 'cash',
      attempt_key: key('pret')
    });
    check('purchase return qty ' + quantity,
      r.success === true, JSON.stringify(r));
    return r;
  };
  const due = async (supplierId) => (await call(
    'suppliers:getStatement', { supplierId })).balance_due;
  const reverse = (paymentId) => call(
    'suppliers:reversePayment',
    { paymentId, reason: 'عكس دفعة غلط 123' });

  // ===== 3-أ مثال التقرير: 5,000 على مورد غلط ثم فائض
  // على فاتورة أخرى مسددة مدفوعًا الآن — العكس يمر =====
  const supA = await newSupplier('مورد غلط 123 أ');
  const invA1 = await buy(supA, 100, 50, 0);       // 5,000 مستحق
  eq('A due 5000 before wrong payment', await due(supA), 5000);
  const wrongPayA = await pay(supA, 5000);          // على الغلط
  eq('A due 0 after wrong payment', await due(supA), 0);
  const invA2 = await buy(supA, 60, 50, 3000);      // مسددة الآن
  const retA = await purchaseReturn(invA2, 20);     // فائض 1,000
  eq('A surplus refund 1000 on other invoice',
    retA.refundAmount, 1000);
  eq('A due still 0 before reverse', await due(supA), 0);
  const drawerA = drawer();
  const revA = await reverse(wrongPayA);
  check('A reverse allowed despite other-invoice surplus',
    revA.success === true, JSON.stringify(revA));
  eq('A due back to 5000.00', await due(supA), 5000);
  eq('A drawer +5000 cash reversal', drawer(), drawerA + 5000);
  check('A payment row gone', !one(
    'SELECT id FROM supplier_payments WHERE id=?', wrongPayA));
  const auditA = one(
    "SELECT details FROM audit_log WHERE action=" +
    "'supplier_payment_reversal' AND entity_id=?", wrongPayA);
  check('A audit names due after reversal 5000',
    !!auditA && auditA.details.includes('5000'),
    auditA && auditA.details);
  void invA1;

  // ===== 3-ب فائض على فاتورة الدفعة نفسها — يُرفض =====
  const supB = await newSupplier('مورد 123 ب');
  const invB = await buy(supB, 100, 50, 0);         // 5,000
  const payB = await pay(supB, 5000);
  const retB = await purchaseReturn(invB, 40);      // فائض 2,000
  eq('B surplus 2000 same invoice', retB.refundAmount, 2000);
  const drawerB = drawer();
  const revB = await reverse(payB);
  rejected('B reverse blocked: linked surplus', revB,
    'مرتبطة بتخصيص هذه الدفعة نفسها');
  check('B message names surplus 2000.00',
    String(revB.message).includes('2000.00'), revB.message);
  eq('B due stays 0', await due(supB), 0);
  eq('B drawer unchanged by blocked reverse', drawer(), drawerB);
  check('B payment row kept', !!one(
    'SELECT id FROM supplier_payments WHERE id=?', payB));

  // ===== 3-ج ارتباط جزئي بالقرش: 100×37.43=3,743
  // مدفوع الآن 3,000.25 ودفعة 742.75 وفائض 1,497.20
  // المرتبط 742.75 فقط ويُرفض به =====
  const supC = await newSupplier('مورد 123 ج');
  const invC = await buy(supC, 100, 37.43, 3000.25);
  eq('C due 742.75', await due(supC), 742.75);
  const payC = await pay(supC, 742.75);
  const retC = await purchaseReturn(invC, 40);
  eq('C surplus 1497.20', retC.refundAmount, 1497.20);
  const revC = await reverse(payC);
  rejected('C reverse blocked partial link', revC, '742.75');
  check('C message names surplus 1497.20',
    String(revC.message).includes('1497.20'), revC.message);
  eq('C due stays 0', await due(supC), 0);

  // ===== 3-د فائض فاتورة أخرى مسددة بدفعة أخرى:
  // شريحة الدفعة الغلط على الأولى، العكس يمر =====
  const supD = await newSupplier('مورد 123 د');
  await buy(supD, 100, 50, 0);                      // أولى 5,000
  const invD2 = await buy(supD, 100, 50, 0);        // ثانية 5,000
  const wrongPayD = await pay(supD, 5000);          // شريحة أولى
  await pay(supD, 5000);                            // شريحة ثانية
  const retD = await purchaseReturn(invD2, 40);     // فائض 2,000
  eq('D surplus 2000 second invoice', retD.refundAmount, 2000);
  const revD = await reverse(wrongPayD);
  check('D reverse first payment allowed (other invoice)',
    revD.success === true, JSON.stringify(revD));
  eq('D due 5000 after reverse', await due(supD), 5000);

  // ===== 3-هـ فائض قبل الدفعة لا يمنع عكسها =====
  const supE = await newSupplier('مورد 123 هـ');
  const invE1 = await buy(supE, 100, 50, 5000);     // مسددة الآن
  const retE = await purchaseReturn(invE1, 40);     // فائض 2,000
  eq('E surplus 2000 before payment', retE.refundAmount, 2000);
  await buy(supE, 60, 50, 0);                       // مستحق 3,000
  const payE = await pay(supE, 3000);
  const revE = await reverse(payE);
  check('E reverse allowed: surplus predates payment',
    revE.success === true, JSON.stringify(revE));
  eq('E due back to 3000', await due(supE), 3000);

  // ===== 3-و عكس عادي غير نقدي بلا فائض =====
  const supF = await newSupplier('مورد 123 و');
  await buy(supF, 20, 50, 0);                       // 1,000
  const payF = await pay(supF, 1000, 'card');
  const drawerF = drawer();
  const revF = await reverse(payF);
  check('F card reverse allowed', revF.success === true,
    JSON.stringify(revF));
  eq('F due back to 1000', await due(supF), 1000);
  eq('F drawer untouched by card reverse', drawer(), drawerF);

  // ===== 3-ز شبكة المستحق السالب لبيانات قديمة:
  // فائض مسجل 4,000 على فاتورة مدفوع الآن منها 1,000
  // فقط وخارج شريحة الدفعة — العكس يُرفض =====
  const supG = await newSupplier('مورد 123 ز');
  await buy(supG, 100, 50, 0);                      // 5,000 مستحق
  const payG = await pay(supG, 5000);               // شريحة الأولى
  const invG2 = await buy(supG, 20, 50, 1000);      // مسددة 1,000
  db.prepare(
    'INSERT INTO purchase_returns (purchase_id, ' +
    'total_refund, due_offset, cash_refund, refund_method, ' +
    'reason) VALUES (?, 4000, 0, 4000, ?, ?)'
  ).run(invG2, 'cash', 'فائض قديم 123');
  const revG = await reverse(payG);
  rejected('G reverse blocked: negative due net', revG,
    'مستحقًا سالبًا');
  eq('G due stays 0', await due(supG), 0);
  check('G payment row kept', !!one(
    'SELECT id FROM supplier_payments WHERE id=?', payG));

  // ===== 5-ب ملاحظات طلب العميل في تدقيق حذفه =====
  const req1 = await call('requests:add', {
    customerName: 'عميل طلب 123', phone: '01001230001',
    medicineName: 'دواء ناقص 123', quantity: 2,
    notes: 'يتصل بعد المغرب — جرعة 500', attempt_key: key('req')
  });
  check('request with notes added', !!req1.id,
    JSON.stringify(req1));
  const delReq1 = await call('requests:delete', req1.id);
  check('request deleted', delReq1.success === true,
    JSON.stringify(delReq1));
  const auditReq1 = one(
    "SELECT details FROM audit_log WHERE action=" +
    "'customer_request_delete' AND entity_id=?", req1.id);
  check('delete audit keeps notes verbatim',
    !!auditReq1 &&
    auditReq1.details.includes('يتصل بعد المغرب — جرعة 500'),
    auditReq1 && auditReq1.details);
  const req2 = await call('requests:add', {
    customerName: 'عميل بلا ملاحظات 123', phone: '01001230002',
    medicineName: 'دواء ناقص ثانٍ 123', quantity: 1,
    attempt_key: key('req')
  });
  await call('requests:delete', req2.id);
  const auditReq2 = one(
    "SELECT details FROM audit_log WHERE action=" +
    "'customer_request_delete' AND entity_id=?", req2.id);
  check('delete audit says no notes explicitly',
    !!auditReq2 && auditReq2.details.includes('بلا ملاحظات'),
    auditReq2 && auditReq2.details);

  // ===== 5-ج لقطة الجرد إلزامية في المسارين =====
  const stripMed = await call('medicines:add', {
    name: 'دواء شرائط 123', barcode: 'P123-STRIP',
    selling_price: 150, min_stock: 0, strips_per_box: 3,
    attempt_key: key('medstrip')
  });
  const supH = await newSupplier('مورد جرد 123');
  const buyH = await call('purchases:complete', {
    supplierId: supH,
    items: [{
      medicineId: stripMed.id, quantity: 10,
      batchNumber: 'LOT123-STRIP', expiryDate: '2028-06-01',
      purchasePrice: 90, sellingPrice: 150
    }],
    notes: '', invoiceNumber: 'P123-STRIP', paidNow: 900,
    paymentMethod: 'cash', attempt_key: key('buyh')
  });
  check('strip purchase', buyH.success === true,
    JSON.stringify(buyH));
  const batchH = one(
    'SELECT * FROM batches WHERE medicine_id=?', stripMed.id);
  eq('batch quantity 10', batchH.quantity, 10);
  rejected('batch count without snapshot rejected',
    await call('inventory:adjust', {
      batchId: batchH.id, countedQuantity: 10, reason: ''
    }), 'لقطة كمية النظام');
  rejected('batch count null snapshot rejected',
    await call('inventory:adjust', {
      batchId: batchH.id, countedQuantity: 10,
      expectedSystemQuantity: null, reason: ''
    }), 'لقطة كمية النظام');
  eq('batch unchanged after snapshot rejects',
    one('SELECT quantity AS q FROM batches WHERE id=?',
      batchH.id).q, 10);
  const batchOk = await call('inventory:adjust', {
    batchId: batchH.id, countedQuantity: 10,
    expectedSystemQuantity: 10, reason: ''
  });
  check('batch count with snapshot accepted',
    batchOk.success === true && batchOk.difference === 0,
    JSON.stringify(batchOk));
  rejected('batch snapshot mismatch still rejected',
    await call('inventory:adjust', {
      batchId: batchH.id, countedQuantity: 9,
      expectedSystemQuantity: 11, reason: 'جرد 123'
    }), 'الكمية اتغيرت أثناء الجرد');

  const stripSale = await call('sales:complete', {
    items: [{ id: stripMed.id, quantity: 1, unit: 'strip' }],
    paidCash: 50, attempt_key: key('stripsale')
  });
  check('strip sale opens lot', !!stripSale.saleId,
    JSON.stringify(stripSale));
  const lot = one(
    'SELECT * FROM opened_stock WHERE medicine_id=?', stripMed.id);
  eq('lot remaining 2 strips', lot.strips_remaining, 2);
  rejected('opened count without snapshot rejected',
    await call('inventory:adjust', {
      openedId: lot.id, countedQuantity: 2, reason: ''
    }), 'لقطة كمية النظام');
  eq('lot unchanged after snapshot reject',
    one('SELECT strips_remaining AS q FROM opened_stock ' +
      'WHERE id=?', lot.id).q, 2);
  const openedOk = await call('inventory:adjust', {
    openedId: lot.id, countedQuantity: 2,
    expectedSystemQuantity: 2, reason: ''
  });
  check('opened count with snapshot accepted',
    openedOk.success === true && openedOk.difference === 0,
    JSON.stringify(openedOk));
  const preview = await call('inventory:previewCount', {
    openedId: lot.id, countedQuantity: 2
  });
  eq('preview still read-only without snapshot',
    preview.systemQuantity, 2);

  console.log('phase123 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main().catch((error) => {
  console.log('FAIL: exception :: ' +
    (error && error.stack || error));
  process.exit(1);
});
