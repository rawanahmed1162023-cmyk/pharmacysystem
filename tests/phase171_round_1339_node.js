'use strict';
// المرحلة 171: جولة 2026-12-25 13:39 — أزرار prompt
// الميتة على Electron صارت مربع إدخال داخل الصفحة،
// أوراكل كلمة المالك في تغيير كلمة المرور محدود يوميًا
// ومدقق، قفل الدخول بهوية الاسم المطبعة، كلمة استعادة
// لا تساوي اسم المالك، مرتجع مختلط الوحدات بسعر بند
// المصدر، فائض آجل بصيغة واحدة تنفيذًا وكشفًا وحارسًا،
// ومرتجع فرط بعد إثبات التلف لا يبعث أساس العلبة.
const crypto = require('crypto');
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase171-'));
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
    getVersion: () => 'phase171-test',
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
const key = (label) => 'phase171-' + label + '-' + (++keySeq);
const saleItemsOf = (saleId) => db.prepare(
  'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id'
).all(saleId);

async function main() {
  // ===== prompt: لا نداء حي، والمربع داخل الصفحة =====
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const barePrompt = html.split('\n').filter(line =>
    /(?<![\w.])prompt\(/.test(line) && !line.includes('appPrompt') &&
    !line.trim().startsWith('//'));
  check('no live window.prompt call sites', barePrompt.length === 0,
    barePrompt.join(' | '));
  check('26 await appPrompt call sites',
    (html.match(/await appPrompt\(/g) || []).length === 26,
    String((html.match(/await appPrompt\(/g) || []).length));
  check('appPrompt overlay + kb guards present',
    html.includes('id="appPromptOverlay"') &&
    html.includes("'appPromptOverlay', 'exitConfirmOverlay'") &&
    html.includes("event.target === input"));

  const ownerLogin = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', ownerLogin.success !== false,
    JSON.stringify(ownerLogin));
  await call('treasury:addManual', {
    direction: 'in', amount: 100000,
    notes: 'عهدة اختبار 171', attempt_key: key('float')
  });
  const supplier = await call('suppliers:add', {
    name: 'مورد 171', phone: '0100171', attempt_key: key('sup')
  });

  // ===== مرتجع مختلط الوحدات بسعر بند المصدر =====
  const med = await call('medicines:add', {
    name: 'دواء مختلط 171', barcode: 'P171-1',
    selling_price: 100, min_stock: 0,
    strips_per_box: 3, tablets_per_box: 30,
    attempt_key: key('med')
  });
  await call('purchases:complete', {
    supplierId: supplier.id, invoiceNumber: 'P171-INV',
    items: [{ medicineId: med.id, quantity: 60,
      batchNumber: 'B171', expiryDate: '2028-06-01',
      purchasePrice: 60, sellingPrice: 100 }],
    paidNow: 0, paymentMethod: 'cash', attempt_key: key('buy')
  });
  const mixedSale = async (extra) => {
    const sale = await call('sales:complete', Object.assign({
      items: [
        { id: med.id, quantity: 10, unit: 'box' },
        { id: med.id, quantity: 9, unit: 'tablet' }
      ],
      attempt_key: key('sale')
    }, extra || {}));
    check('mixed sale succeeds', !!sale.saleId,
      JSON.stringify(sale));
    return sale;
  };
  // علب أولًا ثم برشامات: 1000 ثم 31.50 لا 1001.46/30.04
  const sale1 = await mixedSale();
  eq('mixed sale total 1031.50',
    one('SELECT total FROM sales WHERE id = ?', sale1.saleId).total,
    1031.50);
  const lines1 = saleItemsOf(sale1.saleId);
  const boxLine1 = lines1.find(item => item.unit === 0);
  const tabLine1 = lines1.find(item => item.unit === 2);
  check('mixed sale has box+tablet lines',
    !!boxLine1 && !!tabLine1, JSON.stringify(lines1));
  const retBoxes = await call('sales:return', {
    saleId: sale1.saleId,
    items: [{ saleItemId: boxLine1.id, quantity: 10, unit: 'box' }],
    reason: 'مرتجع علب 171', requestKey: key('ret')
  });
  eq('return 10 sealed boxes refunds exactly 1000',
    retBoxes.totalRefund, 1000);
  const retTabs = await call('sales:return', {
    saleId: sale1.saleId,
    items: [{ saleItemId: tabLine1.id, quantity: 9, unit: 'tablet' }],
    reason: 'مرتجع برشامات 171', requestKey: key('ret')
  });
  eq('return 9 tablets refunds exactly 31.50',
    retTabs.totalRefund, 31.50);
  eq('cumulative refunds equal sale total',
    one('SELECT SUM(total_refund) AS t FROM sale_returns ' +
      'WHERE sale_id = ?', sale1.saleId).t, 1031.50);
  // العكس: برشامات أولًا ثم علب
  const sale2 = await mixedSale();
  const lines2 = saleItemsOf(sale2.saleId);
  const retTabs2 = await call('sales:return', {
    saleId: sale2.saleId,
    items: [{ saleItemId: lines2.find(i => i.unit === 2).id,
      quantity: 9, unit: 'tablet' }],
    reason: 'برشامات أولًا 171', requestKey: key('ret')
  });
  eq('tablets first refunds 31.50', retTabs2.totalRefund, 31.50);
  const retBoxes2 = await call('sales:return', {
    saleId: sale2.saleId,
    items: [{ saleItemId: lines2.find(i => i.unit === 0).id,
      quantity: 10, unit: 'box' }],
    reason: 'علب بعدها 171', requestKey: key('ret')
  });
  eq('boxes after tablets refund 1000', retBoxes2.totalRefund, 1000);
  // جزئي متكرر: علبة علبة وبرشامة برشامة بلا انحراف
  const sale3 = await mixedSale();
  const lines3 = saleItemsOf(sale3.saleId);
  for (let i = 0; i < 3; i++) {
    const r = await call('sales:return', {
      saleId: sale3.saleId,
      items: [{ saleItemId: lines3.find(x => x.unit === 0).id,
        quantity: 1, unit: 'box' }],
      reason: 'علبة جزئية 171', requestKey: key('ret')
    });
    eq('partial box ' + (i + 1) + ' refunds 100', r.totalRefund, 100);
  }
  for (let i = 0; i < 3; i++) {
    const r = await call('sales:return', {
      saleId: sale3.saleId,
      items: [{ saleItemId: lines3.find(x => x.unit === 2).id,
        quantity: 1, unit: 'tablet' }],
      reason: 'برشامة جزئية 171', requestKey: key('ret')
    });
    eq('partial tablet ' + (i + 1) + ' refunds 3.50',
      r.totalRefund, 3.50);
  }
  // خصم 10%: مبلغ الخصم 103.15 يقرب لفوق لأقرب نص جنيه
  // (قاعدة المالك) فيصير الصافي 928، والمرتجعان يجمعانه
  // بالقرش: علب 899.66 ثم برشامات 28.34.
  const sale4 = await mixedSale(
    { discountType: 'percent', discountValue: 10 });
  const lines4 = saleItemsOf(sale4.saleId);
  const retDiscBoxes = await call('sales:return', {
    saleId: sale4.saleId,
    items: [{ saleItemId: lines4.find(i => i.unit === 0).id,
      quantity: 10, unit: 'box' }],
    reason: 'علب بخصم 171', requestKey: key('ret')
  });
  eq('discounted boxes refund 899.66', retDiscBoxes.totalRefund, 899.66);
  const retDiscTabs = await call('sales:return', {
    saleId: sale4.saleId,
    items: [{ saleItemId: lines4.find(i => i.unit === 2).id,
      quantity: 9, unit: 'tablet' }],
    reason: 'برشامات بخصم 171', requestKey: key('ret')
  });
  eq('discounted tablets refund 28.34', retDiscTabs.totalRefund, 28.34);
  eq('discounted cumulative equals net 928',
    retDiscBoxes.totalRefund + retDiscTabs.totalRefund, 928);

  // ===== فائض الآجل: تنفيذ وكشف وحارس برقم واحد =====
  const customer = await call('customers:add', {
    name: 'عميل فائض 171', phone: '0101171',
    attempt_key: key('cust')
  });
  const medB = await call('medicines:add', {
    name: 'دواء فائض 171', barcode: 'P171-2',
    selling_price: 100, min_stock: 0, attempt_key: key('med')
  });
  await call('purchases:complete', {
    supplierId: supplier.id, invoiceNumber: 'P171-INV2',
    items: [{ medicineId: medB.id, quantity: 30,
      batchNumber: 'B171B', expiryDate: '2028-06-01',
      purchasePrice: 60, sellingPrice: 100 }],
    paidNow: 0, paymentMethod: 'cash', attempt_key: key('buy')
  });
  const saleA = await call('sales:complete', {
    items: [{ id: medB.id, quantity: 10, unit: 'box' }],
    paidCash: 500, paidDeferred: 500, customerId: customer.id,
    attempt_key: key('sale')
  });
  await call('customers:recordPayment', {
    customerId: customer.id, amount: 500, paymentMethod: 'cash',
    attempt_key: key('pay')
  });
  const lineA = saleItemsOf(saleA.saleId)[0];
  const retA1 = await call('sales:return', {
    saleId: saleA.saleId,
    items: [{ saleItemId: lineA.id, quantity: 2, unit: 'box' }],
    reason: 'مرتجع أول 171', excessRefundMethod: 'cash',
    requestKey: key('ret')
  });
  eq('first return excess 100', retA1.excessRefund, 100);
  const saleB = await call('sales:complete', {
    items: [{ id: medB.id, quantity: 8, unit: 'box' }],
    paidCash: 0, paidDeferred: 800, customerId: customer.id,
    attempt_key: key('sale')
  });
  check('second deferred sale', !!saleB.saleId,
    JSON.stringify(saleB));
  const pay2 = await call('customers:recordPayment', {
    customerId: customer.id, amount: 400, paymentMethod: 'cash',
    attempt_key: key('pay')
  });
  const retA2 = await call('sales:return', {
    saleId: saleA.saleId,
    items: [{ saleItemId: lineA.id, quantity: 8, unit: 'box' }],
    reason: 'مرتجع ثانٍ 171', excessRefundMethod: 'cash',
    requestKey: key('ret')
  });
  eq('second return excess executed 100', retA2.excessRefund, 100);
  const statement = await call('customers:getStatement',
    { customerId: customer.id });
  const returnEntries = (statement.entries || [])
    .filter(entry => entry.type === 'return');
  eq('statement first excess 100',
    returnEntries[0] && returnEntries[0].excess_refund, 100);
  eq('statement second excess matches executed 100',
    returnEntries[1] && returnEntries[1].excess_refund, 100);
  const delPay2 = await call('customers:deletePayment', {
    paymentId: pay2.id, reason: 'حذف بعد فائض 171'
  });
  check('payment delete blocked by later excess',
    delPay2.success === false &&
    String(delPay2.message).includes('فائض'),
    JSON.stringify(delPay2));

  // ===== تلف: مرتجع فرط بعد الإثبات لا يبعث الأساس =====
  const medC = await call('medicines:add', {
    name: 'دواء تلف 171', barcode: 'P171-3',
    selling_price: 240, min_stock: 0, strips_per_box: 3,
    attempt_key: key('med')
  });
  await call('purchases:complete', {
    supplierId: supplier.id, invoiceNumber: 'P171-INV3',
    items: [{ medicineId: medC.id, quantity: 50,
      batchNumber: 'B171C', expiryDate: '2028-06-01',
      purchasePrice: 180, sellingPrice: 240 }],
    paidNow: 0, paymentMethod: 'cash', attempt_key: key('buy')
  });
  const saleC = await call('sales:complete', {
    items: [{ id: medC.id, quantity: 2, unit: 'strip' }],
    attempt_key: key('sale')
  });
  check('sell 2 strips before damage', !!saleC.saleId,
    JSON.stringify(saleC));
  const batchC = one(
    'SELECT * FROM batches WHERE medicine_id = ?', medC.id);
  await call('batches:recall',
    { batchId: batchC.id, reason: 'شك تلف 171' });
  const loss1 = await call('batches:writeDownLoss', {
    batchId: batchC.id, reason: 'تلف مثبت والمورد رفض 171'
  });
  eq('first loss 8880 (49 sealed + 1 opened strip)',
    loss1.lossCents, 888000);
  // دفعة قديمة أُثبت تلفها قبل التصفير البنيوي: الأساس
  // النائم راجع في box_cost_cents، وسقف الاستعادة وحده
  // يمنع بعثه (بوابة كريم أوقفت الجولة على غياب العمود
  // من استعلام حالة الدفعة فكان السقف ميتًا).
  db.prepare('UPDATE opened_stock SET box_cost_cents = 18000 ' +
    'WHERE source_batch_id = ?').run(batchC.id);
  const stripLineC = saleItemsOf(saleC.saleId)
    .find(item => item.unit === 1) || saleItemsOf(saleC.saleId)[0];
  const retC = await call('sales:return', {
    saleId: saleC.saleId,
    items: [{ saleItemId: stripLineC.id, quantity: 2, unit: 'strip' }],
    reason: 'مرتجع شرائط بعد التلف 171', requestKey: key('ret')
  });
  check('return strips after write-down succeeds',
    retC.success !== false, JSON.stringify(retC));
  const lotC = one(
    'SELECT * FROM opened_stock WHERE source_batch_id = ? ' +
    'ORDER BY id LIMIT 1', batchC.id);
  eq('opened basis after return is returned cost only 120',
    lotC.box_cost_cents - lotC.cost_out_cents, 12000);
  const dispose = await call('batches:disposeLoss', {
    batchId: batchC.id, reason: 'محضر إعدام 171'
  });
  check('dispose first loss', dispose.success === true,
    JSON.stringify(dispose));
  const loss2 = await call('batches:writeDownLoss', {
    batchId: batchC.id, reason: 'تلف العائد المثبت 171'
  });
  eq('second loss 120 only', loss2.lossCents, 12000);
  eq('total losses equal purchase 9000, no double 60',
    loss1.lossCents + loss2.lossCents, 900000);

  // ===== قفل الدخول بهوية الاسم المطبعة =====
  const arabicUser = await call('users:create', {
    username: 'أمين١', displayName: 'أمين وردية',
    password: 'ShiftPass171!', role: 'morning'
  });
  check('create arabic username account',
    arabicUser.success === true, JSON.stringify(arabicUser));
  await call('auth:logout');
  const variants = ['امين1', 'أمين١', 'أمــين١', 'امين١', 'أمين1'];
  for (let round = 0; round < 2; round++) {
    for (const variant of variants) {
      await call('auth:login',
        { username: variant, password: 'WrongPass171!' });
    }
  }
  const lockedLogin = await call('auth:login',
    { username: 'أمين١', password: 'ShiftPass171!' });
  check('10 failures across name variants lock the account',
    lockedLogin.success === false &&
    String(lockedLogin.message).includes('انتظر'),
    JSON.stringify(lockedLogin));

  // ===== أوراكل تغيير كلمة المرور محدود ومدقق =====
  await call('auth:login', { username: 'demo', password: 'demo1234' });
  const shift = await call('users:create', {
    username: 'shift171', displayName: 'وردية 171',
    password: 'ShiftStart171!', role: 'evening'
  });
  check('create shift for oracle test', shift.success === true,
    JSON.stringify(shift));
  // كلمة مالك غير شائعة حتى يصل المرشح فحص التفرد فعلًا
  const ownerChanged = await call('auth:changePassword', {
    currentPassword: 'demo1234', newPassword: 'OwnerSecret171!'
  });
  check('owner sets non-common password',
    ownerChanged.success === true, JSON.stringify(ownerChanged));
  await call('auth:logout');
  await call('auth:login',
    { username: 'shift171', password: 'ShiftStart171!' });
  const oracleHit = await call('auth:changePassword', {
    currentPassword: 'ShiftStart171!', newPassword: 'OwnerSecret171!'
  });
  check('candidate equal to owner password rejected',
    oracleHit.success === false, JSON.stringify(oracleHit));
  check('oracle rejection audited without candidate',
    one("SELECT COUNT(*) AS c FROM audit_log WHERE " +
      "action = 'password_change_rejected'").c === 1 &&
    one("SELECT COUNT(*) AS c FROM audit_log WHERE " +
      "details LIKE '%OwnerSecret171%'").c === 0);
  let current = 'ShiftStart171!';
  for (let i = 1; i <= 4; i++) {
    const next = 'ShiftNext171!' + i;
    const changed = await call('auth:changePassword', {
      currentPassword: current, newPassword: next
    });
    check('legit change ' + i + ' within daily cap',
      changed.success === true, JSON.stringify(changed));
    current = next;
  }
  const sixth = await call('auth:changePassword', {
    currentPassword: current, newPassword: 'OwnerSecret171!'
  });
  check('6th attempt same day blocked by daily cap, no oracle',
    sixth.success === false &&
    String(sixth.message).includes('حد النهارده'),
    JSON.stringify(sixth));

  // ===== كلمة استعادة لا تساوي اسم مستخدم المالك =====
  await call('auth:logout');
  db.prepare("UPDATE users SET username = 'owner171name' " +
    "WHERE role = 'owner'").run();
  const failuresBefore = one(
    'SELECT security_recovery_failures AS f FROM users ' +
    "WHERE role = 'owner'").f;
  const recoverAnswer = await call(
    'auth:recoverWithSecurityAnswer', {
      answer: 'إجابة خاطئة تمامًا 171',
      newPassword: 'owner171name'
    });
  check('security-answer recovery rejects password = owner username',
    recoverAnswer.success === false &&
    String(recoverAnswer.message).includes('شائعة'),
    JSON.stringify(recoverAnswer));
  eq('rejected new password burns no answer attempt',
    one('SELECT security_recovery_failures AS f FROM users ' +
      "WHERE role = 'owner'").f, failuresBefore);
  const recoverCode = await call('auth:recoverOwnerPassword', {
    code: 'INVALID-CODE-171', newPassword: 'owner171name'
  });
  check('seller-code recovery rejects password = owner username',
    recoverCode.success === false &&
    String(recoverCode.message).includes('شائعة'),
    JSON.stringify(recoverCode));
  db.prepare("UPDATE users SET username = 'demo' " +
    "WHERE role = 'owner'").run();

  console.log('phase171: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
