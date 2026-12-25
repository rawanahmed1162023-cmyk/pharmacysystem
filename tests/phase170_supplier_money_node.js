'use strict';

// المرحلة 170: دفعة فلوس المورد/المشتريات/المصروف.
// مرتجع مسددة يقاص مستحق المورد الكلي، عكس مرتجع كاش
// بحارس درج ورقم مستلم إلكتروني، نقل فاتورة بلا بركة
// معكوسة، حارس فائض بالتخصيص الفعلي، افتراضي فائض من
// تركيبة المدفوع المتبقي، رقم فاتورة مطبع، مرتجع بيع
// افتراضي من متبقي الوسائل وبصمة مستلم مطبعة، مصروف
// بعد تقفيل امتص الفرق وإعادة تصنيف، وفصل بيع سابق
// في تقرير الربح.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase170-'));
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
    getVersion: () => '2.19.15-test',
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
function cashboxNet() {
  return one(
    "SELECT COALESCE(SUM(CASE WHEN direction='in' " +
    'THEN amount ELSE -amount END), 0) AS net ' +
    'FROM cashbox_transactions'
  ).net;
}
function stock(medicineId) {
  return one(
    'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
    'WHERE medicine_id=?', medicineId
  ).q;
}


async function main() {
  db.exec(
    'DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;');
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false,
    JSON.stringify(login));
  const owner = one(
    "SELECT id FROM users WHERE username='demo'");
  const seedCash = (amount) => db.prepare(`
    INSERT INTO cashbox_transactions
      (direction, source, amount, notes, created_by)
    VALUES ('in', 'manual', ?, 'بذرة اختبار 170', ?)
  `).run(amount, owner.id);
  seedCash(20000);

  let seq = 0;
  const key = (name) => 'p170-' + name + '-' + (++seq);
  async function supplier(name) {
    const r = await call('suppliers:add', {
      name, phone: '010170' + (++seq), attempt_key: key('sup')
    });
    check('supplier ' + name, r.success === true,
      JSON.stringify(r));
    return r.id;
  }
  async function medicine(name, selling) {
    const r = await call('medicines:add', {
      name, barcode: 'P170-' + (++seq),
      selling_price: selling, min_stock: 0,
      attempt_key: key('med')
    });
    check('medicine ' + name, Number.isInteger(r.id),
      JSON.stringify(r));
    return r.id;
  }
  async function purchase(supplierId, medId, qty, price,
      paidNow, method, extra) {
    const r = await call('purchases:complete', {
      supplierId,
      items: [{
        medicineId: medId, quantity: qty,
        batchNumber: 'LOT170-' + (++seq),
        expiryDate: '2028-06-01', purchasePrice: price,
        sellingPrice: (extra && extra.sellingPrice) || 600
      }],
      notes: '', paidNow, paymentMethod: method,
      attempt_key: key('pur'), ...(extra || {})
    });
    return r;
  }
  const purchaseItem = (purchaseId) => one(
    'SELECT id FROM purchase_items WHERE purchase_id=?',
    purchaseId).id;
  const balance = async (supplierId) => {
    const st = await call('suppliers:getStatement',
      { supplierId });
    return st.balance_due;
  };

  // ===== 2) مرتجع مسددة يقاص مستحق المورد الكلي =====
  const s1 = await supplier('مورد مقاصة 170');
  const m1 = await medicine('دواء مقاصة 170', 600);
  const pA = await purchase(s1, m1, 100, 100, 10000, 'card');
  const pB = await purchase(s1, m1, 100, 100, 0, 'cash');
  check('purchases A B', pA.success && pB.success,
    JSON.stringify([pA, pB]));
  eq('balance before return 10000', await balance(s1), 10000);
  const cashBefore2 = cashboxNet();
  const preview2 = await call('purchases:previewReturn', {
    purchaseId: pA.purchaseId,
    items: [{ purchaseItemId: purchaseItem(pA.purchaseId),
      quantity: 30 }],
    reason: 'مرتجع مقاصة 170'
  });
  eq('preview offset 3000', preview2.dueOffset, 3000);
  eq('preview refund 0', preview2.refundAmount, 0);
  eq('preview supplier due after 7000',
    preview2.supplierDueAfter, 7000);
  const ret2 = await call('purchases:return', {
    purchaseId: pA.purchaseId,
    items: [{ purchaseItemId: purchaseItem(pA.purchaseId),
      quantity: 30 }],
    reason: 'مرتجع مقاصة 170', attempt_key: key('ret2')
  });
  check('return offset succeeds', ret2.success === true,
    JSON.stringify(ret2));
  eq('drawer does not increase', cashboxNet(), cashBefore2);
  eq('supplier balance 7000', await balance(s1), 7000);
  const detailsB = await call('purchases:getDetails',
    pB.purchaseId);
  eq('invoice B due 7000', detailsB.purchase.due_amount, 7000);
  eq('invoice B cross offset 3000',
    detailsB.purchase.cross_due_offset, 3000);
  // عكس المرتجع يعيد المستحق كاملًا بلا كاش
  const retItem2 = one(
    'SELECT id FROM purchase_return_items ' +
    'WHERE purchase_return_id=?', ret2.returnId).id;
  const rev2 = await call('purchases:reverseReturn', {
    returnId: ret2.returnId,
    items: [{ returnItemId: retItem2, quantity: 30 }],
    reason: 'عكس مرتجع مقاصة 170', attempt_key: key('rev2')
  });
  check('reversal succeeds', rev2.success === true,
    JSON.stringify(rev2));
  eq('reversal restored due 3000', rev2.restoredDue, 3000);
  eq('reversal surplus 0', rev2.surplusReversed, 0);
  eq('balance back 10000', await balance(s1), 10000);
  eq('drawer still unchanged', cashboxNet(), cashBefore2);
  const detailsB2 = await call('purchases:getDetails',
    pB.purchaseId);
  eq('invoice B due back 10000',
    detailsB2.purchase.due_amount, 10000);

  // ===== 7) افتراضي الفائض من تركيبة المدفوع المتبقي =====
  const s2 = await supplier('مورد تركيبة 170');
  const pC = await purchase(s2, m1, 10, 100, 0, 'cash');
  const payC = await call('suppliers:pay', {
    supplierId: s2, amount: 1000, paymentMethod: 'card',
    attempt_key: key('payC')
  });
  check('pay C card', payC.success === true,
    JSON.stringify(payC));
  const retDetailsC = await call(
    'purchases:getReturnDetails', pC.purchaseId);
  check('default refund method card from composition',
    retDetailsC.purchase.default_refund_method === 'card',
    JSON.stringify(retDetailsC.purchase.paid_composition));
  eq('composition card 1000',
    retDetailsC.purchase.paid_composition.card, 1000);
  eq('composition cash 0',
    retDetailsC.purchase.paid_composition.cash, 0);
  const cashBefore7 = cashboxNet();
  const ret7 = await call('purchases:return', {
    purchaseId: pC.purchaseId,
    items: [{ purchaseItemId: purchaseItem(pC.purchaseId),
      quantity: 4 }],
    reason: 'فائض تركيبة 170', attempt_key: key('ret7')
  });
  check('return7 succeeds', ret7.success === true,
    JSON.stringify(ret7));
  eq('surplus 400 card not cash', ret7.cardRefund, 400);
  eq('cash refund 0', ret7.cashRefund, 0);
  check('default named', ret7.refundMethodIsDefault === true);
  eq('drawer unchanged by card surplus',
    cashboxNet(), cashBefore7);

  // ===== 1) عكس مرتجع كاش بحارس درج لا يحرق المفتاح =====
  const s3 = await supplier('مورد حارس درج 170');
  const pE = await purchase(s3, m1, 10, 100, 1000, 'cash');
  const retE = await call('purchases:return', {
    purchaseId: pE.purchaseId,
    items: [{ purchaseItemId: purchaseItem(pE.purchaseId),
      quantity: 5 }],
    reason: 'فائض كاش 170', refund_method: 'cash',
    attempt_key: key('retE')
  });
  eq('cash surplus 500', retE.cashRefund, 500);
  const retItemE = one(
    'SELECT id FROM purchase_return_items ' +
    'WHERE purchase_return_id=?', retE.returnId).id;
  // درج فيه 100 فقط
  const drain = cashboxNet() - 100;
  db.prepare(`
    INSERT INTO cashbox_transactions
      (direction, source, amount, notes, created_by)
    VALUES ('out', 'manual', ?, 'تصريف اختبار 170', ?)
  `).run(drain, owner.id);
  const stockBeforeRev = stock(m1);
  const revKey = key('revE');
  const revFail = await call('purchases:reverseReturn', {
    returnId: retE.returnId,
    items: [{ returnItemId: retItemE, quantity: 5 }],
    reason: 'عكس فائض كاش 170', attempt_key: revKey
  });
  check('drawer guard refuses reversal',
    revFail.success === false &&
    String(revFail.message).includes('الدرج لا يكفي'),
    JSON.stringify(revFail));
  eq('stock unchanged after refused reversal',
    stock(m1), stockBeforeRev);
  eq('no reversal row written', one(
    'SELECT COUNT(*) AS c FROM purchase_returns ' +
    'WHERE reversal_of_id=?', retE.returnId).c, 0);
  seedCash(1000);
  const revOk = await call('purchases:reverseReturn', {
    returnId: retE.returnId,
    items: [{ returnItemId: retItemE, quantity: 5 }],
    reason: 'عكس فائض كاش 170', attempt_key: revKey
  });
  check('same attempt key succeeds after cash in',
    revOk.success === true, JSON.stringify(revOk));
  eq('cash surplus reversed 500',
    revOk.cashSurplusReversed, 500);

  // ===== 5) عكس فائض محفظة برقم مستلم =====
  const pF = await purchase(s3, m1, 10, 100, 1000, 'wallet',
    { recipientNumber: '01017017017' });
  const retF = await call('purchases:return', {
    purchaseId: pF.purchaseId,
    items: [{ purchaseItemId: purchaseItem(pF.purchaseId),
      quantity: 5 }],
    reason: 'فائض محفظة 170', refund_method: 'wallet',
    attempt_key: key('retF')
  });
  eq('wallet surplus 500', retF.walletRefund, 500);
  const retItemF = one(
    'SELECT id FROM purchase_return_items ' +
    'WHERE purchase_return_id=?', retF.returnId).id;
  const revNoRecipient = await call(
    'purchases:reverseReturn', {
      returnId: retF.returnId,
      items: [{ returnItemId: retItemF, quantity: 5 }],
      reason: 'عكس فائض محفظة 170', attempt_key: key('revF0')
    });
  check('wallet reversal without recipient refused',
    revNoRecipient.success === false &&
    String(revNoRecipient.message).includes('رقم مستلم'),
    JSON.stringify(revNoRecipient));
  const revF = await call('purchases:reverseReturn', {
    returnId: retF.returnId,
    items: [{ returnItemId: retItemF, quantity: 5 }],
    reason: 'عكس فائض محفظة 170',
    recipientNumber: '٠١٠١٧٠١٧٠١٧',
    attempt_key: key('revF')
  });
  check('wallet reversal with recipient succeeds',
    revF.success === true, JSON.stringify(revF));
  const auditF = one(
    "SELECT details FROM audit_log WHERE " +
    "action='purchase_return_reversal' AND entity_id=?",
    revF.reversalId);
  check('audit names normalized recipient',
    !!auditF && auditF.details.includes('01017017017'),
    auditF && auditF.details);

  // ===== 3) نقل فاتورة لمورد عنده دفعة معكوسة =====
  const s4a = await supplier('مورد نقل من 170');
  const s4b = await supplier('مورد نقل إلى 170');
  const pG = await purchase(s4a, m1, 5, 100, 0, 'cash');
  const pH = await purchase(s4b, m1, 10, 100, 0, 'cash');
  const payH = await call('suppliers:pay', {
    supplierId: s4b, amount: 1000, paymentMethod: 'card',
    attempt_key: key('payH')
  });
  db.prepare(
    "UPDATE supplier_payments SET created_at = " +
    "datetime('now', '-1 day') WHERE id=?").run(payH.id);
  const revPayH = await call('suppliers:reversePayment', {
    paymentId: payH.id, reason: 'دفعة خاطئة 170',
    attempt_key: key('revPayH')
  });
  check('historical payment reversed marked',
    revPayH.success === true && revPayH.historical === true,
    JSON.stringify(revPayH));
  const move = await call('purchases:moveSupplier', {
    purchaseId: pG.purchaseId, supplierId: s4b
  });
  check('move not blocked by reversed payment pool',
    move.success === true, JSON.stringify(move));
  eq('new supplier balance 1500', await balance(s4b), 1500);

  // ===== 4) حارس فائض بالتخصيص الفعلي =====
  const s5 = await supplier('مورد تخصيص فعلي 170');
  const pI = await purchase(s5, m1, 100, 100, 0, 'cash');
  const pay1 = await call('suppliers:pay', {
    supplierId: s5, amount: 10000, paymentMethod: 'card',
    attempt_key: key('pay1')
  });
  const opening = await call('opening:addBalance', {
    kind: 'supplier', partyId: s5, amount: 10000,
    ledgerDate: null, note: 'مستحق افتتاحي 170'
  });
  check('opening due added', opening.success === true,
    JSON.stringify(opening));
  const pay2 = await call('suppliers:pay', {
    supplierId: s5, amount: 10000, paymentMethod: 'card',
    attempt_key: key('pay2')
  });
  check('both payments', pay1.success && pay2.success,
    JSON.stringify([pay1, pay2]));
  const retI = await call('purchases:return', {
    purchaseId: pI.purchaseId,
    items: [{ purchaseItemId: purchaseItem(pI.purchaseId),
      quantity: 30 }],
    reason: 'فائض تخصيص 170', attempt_key: key('retI')
  });
  eq('surplus 3000 card', retI.cardRefund, 3000);
  const revPay2 = await call('suppliers:reversePayment', {
    paymentId: pay2.id, reason: 'عكس دفعة الافتتاحي 170',
    attempt_key: key('revPay2')
  });
  check('reversing opening payment not blocked by ' +
    'invoice surplus it never paid',
    revPay2.success === true, JSON.stringify(revPay2));
  eq('balance after pay2 reversal 10000',
    await balance(s5), 10000);
  const revPay1 = await call('suppliers:reversePayment', {
    paymentId: pay1.id, reason: 'عكس دفعة الفاتورة 170',
    attempt_key: key('revPay1')
  });
  check('reversing invoice payment blocked by its surplus',
    revPay1.success === false &&
    String(revPay1.message).includes('مرتبطة بتخصيص'),
    JSON.stringify(revPay1));

  // ===== 8) رقم فاتورة مورد مطبع =====
  const s6 = await supplier('مورد رقم فاتورة 170');
  const pJ1 = await purchase(s6, m1, 1, 100, 100, 'card',
    { invoiceNumber: '١٢٣' });
  check('arabic invoice number saved',
    pJ1.success === true, JSON.stringify(pJ1));
  const pJ2 = await purchase(s6, m1, 1, 100, 100, 'card',
    { invoiceNumber: '123' });
  check('western same number warns duplicate',
    pJ2.success === false &&
    String(pJ2.message).startsWith('DUPLICATE_INVOICE:'),
    JSON.stringify(pJ2));
  const pJ3 = await purchase(s6, m1, 1, 100, 100, 'card',
    { invoiceNumber: '123', confirmDuplicateInvoice: true });
  check('confirmed duplicate passes',
    pJ3.success === true, JSON.stringify(pJ3));

  // ===== 9) مرتجع بيع افتراضي من متبقي الوسائل =====
  const m2 = await medicine('دواء بيع 170', 100);
  const s7 = await supplier('مورد بيع 170');
  const pSale = await purchase(s7, m2, 50, 50, 2500, 'card',
    { sellingPrice: 100 });
  check('stock purchase for sale', pSale.success === true,
    JSON.stringify(pSale));
  const sale = await call('sales:complete', {
    items: [{ id: m2, quantity: 10, unit: 'box' }],
    paidCash: 500, paidCard: 500, paidDeferred: 0,
    attempt_key: key('sale')
  });
  check('sale 1000 cash/card', sale.success !== false &&
    sale.saleId > 0, JSON.stringify(sale));
  const saleItem = one(
    'SELECT id FROM sale_items WHERE sale_id=?',
    sale.saleId).id;
  const sret1 = await call('sales:return', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItem, quantity: 2 }],
    reason: 'مرتجع صريح فيزا 170', refundMethod: 'card',
    attempt_key: key('sret1')
  });
  eq('explicit card return 200', sret1.cardRefund, 200);
  const sret2preview = await call('sales:returnPreview', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItem, quantity: 2 }],
    reason: 'مرتجع افتراضي 170'
  });
  eq('default next cash 125 from remaining',
    sret2preview.cashRefund, 125);
  eq('default next card 75 from remaining',
    sret2preview.cardRefund, 75);
  const sret2 = await call('sales:return', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItem, quantity: 2 }],
    reason: 'مرتجع افتراضي 170', attempt_key: key('sret2')
  });
  eq('executed cash 125', sret2.cashRefund, 125);
  eq('executed card 75', sret2.cardRefund, 75);
  check('total card refunded 275 <= paid 500',
    200 + sret2.cardRefund <= 500);

  // بصمة مستلم مطبعة
  const saleW = await call('sales:complete', {
    items: [{ id: m2, quantity: 4, unit: 'box' }],
    paidCash: 0, paidWallet: 400, paidDeferred: 0,
    attempt_key: key('saleW')
  });
  const saleItemW = one(
    'SELECT id FROM sale_items WHERE sale_id=?',
    saleW.saleId).id;
  const wKey = key('wret');
  const wret = await call('sales:return', {
    saleId: saleW.saleId,
    items: [{ saleItemId: saleItemW, quantity: 1 }],
    reason: 'مرتجع محفظة 170',
    walletRecipientNumber: '٠١٠١٢٣٤٥٦٧٨',
    attempt_key: wKey
  });
  check('wallet sale return', wret.success !== false &&
    wret.walletRefund === 100, JSON.stringify(wret));
  const wretAgain = await call('sales:return', {
    saleId: saleW.saleId,
    items: [{ saleItemId: saleItemW, quantity: 1 }],
    reason: 'مرتجع محفظة 170',
    walletRecipientNumber: '010-12345678',
    attempt_key: wKey
  });
  check('same recipient normalized is same attempt',
    wretAgain.duplicateAttempt === true &&
    wretAgain.returnId === wret.returnId,
    JSON.stringify(wretAgain));
  const wretOther = await call('sales:return', {
    saleId: saleW.saleId,
    items: [{ saleItemId: saleItemW, quantity: 1 }],
    reason: 'مرتجع محفظة 170',
    walletRecipientNumber: '01099999999',
    attempt_key: wKey
  });
  check('different recipient same key refused',
    wretOther.success === false &&
    String(wretOther.message).includes('طلب مختلف'),
    JSON.stringify(wretOther));

  // ===== 10) فصل بيع سابق في تقرير الربح =====
  const cust = await call('customers:add', {
    name: 'عميل بيع سابق 170', phone: '01017017018'
  });
  const profitBefore = await call('reports:getProfit', 'today');
  const yesterday = new Date(Date.now() - 86400e3);
  const yStr = yesterday.getFullYear() + '-' +
    String(yesterday.getMonth() + 1).padStart(2, '0') + '-' +
    String(yesterday.getDate()).padStart(2, '0');
  const backdated = await call('sales:complete', {
    items: [{ id: m2, quantity: 10, unit: 'box' }],
    paidCash: 0, paidCard: 600, paidDeferred: 400,
    customerId: cust.id,
    backdated: {
      saleDate: yStr, reason: 'بيع سابق 170',
      moneyLocation: 'deferred_or_transfer'
    },
    attempt_key: key('backdated')
  });
  check('backdated sale', backdated.success !== false &&
    backdated.saleId > 0, JSON.stringify(backdated));
  const profitAfter = await call('reports:getProfit', 'today');
  eq('period card excludes backdated 600',
    profitAfter.total_card - profitBefore.total_card, 0);
  eq('backdated card separated 600',
    profitAfter.backdated_card -
      (profitBefore.backdated_card || 0), 600);
  eq('new deferred excludes backdated 400',
    profitAfter.new_deferred - profitBefore.new_deferred, 0);
  eq('backdated deferred separated 400',
    profitAfter.backdated_deferred -
      (profitBefore.backdated_deferred || 0), 400);
  eq('profit counted once +500',
    Math.round((profitAfter.gross_profit -
      profitBefore.gross_profit) * 100) / 100, 500);

  // ===== 6) مصروف بعد تقفيل امتص الفرق + إعادة تصنيف =====
  seedCash(30000);
  const summaryBefore = await call('reports:shiftSummary', {});
  const drawerBefore = summaryBefore.expected_drawer_total;
  const salary = await call('expenses:add', {
    title: 'راتب 170', amount: 6000, category: 'رواتب170',
    payment_method: 'cash', attempt_key: key('salary')
  });
  check('salary expense', salary.success === true,
    JSON.stringify(salary));
  const close1 = await call('reports:closeShift', {
    counted: drawerBefore
  });
  check('closing counted actual (salary never paid)',
    close1.success !== false, JSON.stringify(close1));
  eq('closing variance +6000 absorbed',
    close1.variance, 6000);
  const cashboxRowsBefore = one(
    'SELECT COUNT(*) AS c FROM cashbox_transactions ' +
    'WHERE reference_id=?', salary.id).c;
  const delSalary = await call('expenses:delete', {
    id: salary.id, reason: 'الراتب ما اتدفعش أصلًا 170'
  });
  check('salary delete recording correction',
    delSalary.success === true &&
    delSalary.absorbedByClosing === true &&
    delSalary.cashboxReversed === false,
    JSON.stringify(delSalary));
  eq('no cashbox row for correction', one(
    'SELECT COUNT(*) AS c FROM cashbox_transactions ' +
    'WHERE reference_id=?', salary.id).c, cashboxRowsBefore);
  const summaryAfter = await call('reports:shiftSummary', {});
  eq('drawer stays counted, no phantom 6000',
    summaryAfter.expected_drawer_total, drawerBefore);
  const salaryMovements = one(
    'SELECT COALESCE(SUM(CASE WHEN direction=\'out\' ' +
    'THEN amount ELSE -amount END),0) AS net ' +
    'FROM expense_movements WHERE expense_id=?',
    salary.id).net;
  eq('expense movements net zero in correction period',
    salaryMovements, 0);

  // رد فعلي بعد تقفيل يدخل الخزينة
  await new Promise(r => setTimeout(r, 1100));
  const exp2 = await call('expenses:add', {
    title: 'مصروف رد فعلي 170', amount: 1000,
    category: 'تشغيل170', payment_method: 'cash',
    attempt_key: key('exp2')
  });
  const prevClosing = one(
    'SELECT period_to FROM shift_closings ' +
    'ORDER BY id DESC LIMIT 1');
  const close2 = await call('reports:closeShift', {
    counted: drawerBefore - 1000,
    from: new Date(/Z$/.test(String(prevClosing.period_to))
      ? prevClosing.period_to
      : String(prevClosing.period_to).replace(' ', 'T') +
        'Z').toISOString()
  });
  check('second closing', close2.success !== false,
    JSON.stringify(close2));
  const delExp2 = await call('expenses:delete', {
    id: exp2.id, reason: 'المبلغ رجع فعلًا 170',
    cashActuallyMoved: true
  });
  check('actual refund enters cashbox',
    delExp2.success === true &&
    delExp2.cashboxReversed === true,
    JSON.stringify(delExp2));
  const summaryRefund = await call('reports:shiftSummary', {});
  eq('drawer back after actual refund',
    summaryRefund.expected_drawer_total, drawerBefore);

  // إعادة تصنيف بحركتين بلا خزينة وتصل تقرير الربح
  const exp3 = await call('expenses:add', {
    title: 'فاتورة 170', amount: 500,
    category: 'تصنيف170أ', payment_method: 'cash',
    attempt_key: key('exp3')
  });
  const cashboxExp3Before = one(
    'SELECT COUNT(*) AS c FROM cashbox_transactions ' +
    'WHERE reference_id=?', exp3.id).c;
  const reclass = await call('expenses:update', {
    id: exp3.id, title: 'فاتورة 170', amount: 500,
    category: 'تصنيف170ب', notes: '',
    payment_method: 'cash'
  });
  check('reclass succeeds', reclass.success === true &&
    reclass.reclassified === true, JSON.stringify(reclass));
  eq('reclass no cashbox row', one(
    'SELECT COUNT(*) AS c FROM cashbox_transactions ' +
    'WHERE reference_id=?', exp3.id).c, cashboxExp3Before);
  eq('reclass two movements', one(
    'SELECT COUNT(*) AS c FROM expense_movements ' +
    'WHERE expense_id=?', exp3.id).c, 3);
  const profitAll = await call('reports:getProfit', 'all');
  const catA = (profitAll.expenses_by_category || [])
    .find(r => r.category === 'تصنيف170أ');
  const catB = (profitAll.expenses_by_category || [])
    .find(r => r.category === 'تصنيف170ب');
  check('category A zero after reclass',
    !catA || catA.total === 0, JSON.stringify(catA));
  eq('category B 500 after reclass',
    catB && catB.total, 500);

  console.log('phase170 node: ' +
    (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
