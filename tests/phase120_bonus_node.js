'use strict';
// المرحلة 120: البونص — 100+10 × 37.43، تكلفة مخففة
// مجمعة بالقرش، فصل خصم المورد في مرتجع الشراء.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase120-'));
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
    return { success: false, message: String(error.message || error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
let seq = 0;
const key = (name) => 'p120-' + name + '-' + (++seq);

async function main() {
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  const supplier = await call('suppliers:add', {
    name: 'مورد البونص 120', phone: '0100120',
    attempt_key: key('sup')
  });
  check('supplier', !!supplier.id, JSON.stringify(supplier));

  async function makeMed(name, sellingPrice, extra) {
    const med = await call('medicines:add', {
      name, barcode: 'P120-' + (++seq),
      selling_price: sellingPrice, min_stock: 0,
      attempt_key: key('med'), ...(extra || {})
    });
    check('medicine ' + name, !!med.id, JSON.stringify(med));
    return med;
  }
  async function buy(med, quantity, bonusQuantity, purchasePrice,
      sellingPrice, paidNow, name, itemsOverride) {
    const payload = {
      supplierId: supplier.id,
      items: itemsOverride || [{
        medicineId: med.id, quantity, bonusQuantity,
        batchNumber: 'B120-' + name, expiryDate: '2028-06-01',
        purchasePrice, sellingPrice
      }],
      notes: '', invoiceNumber: 'P120-' + name,
      paidNow, paymentMethod: 'cash', attempt_key: key(name)
    };
    const result = await call('purchases:complete', payload);
    check('purchase ' + name, result.success === true,
      JSON.stringify(result));
    return { result, payload };
  }
  const batchOf = (purchaseId) => one(
    'SELECT b.* FROM batches b JOIN purchase_items pi ' +
    'ON pi.batch_id=b.id WHERE pi.purchase_id=?', purchaseId);
  const itemOf = (purchaseId) => one(
    'SELECT * FROM purchase_items WHERE purchase_id=?', purchaseId);
  const basis = (batch) =>
    batch.cost_pool_cents - batch.cost_out_cents;

  // ===== الأساس: 100+10 × 37.43 وبيع 30 × 50 =====
  const med = await makeMed('دواء البونص الأساسي', 50);
  const profitBefore = await call('reports:getProfit', 'all');
  const core = await buy(med, 100, 10, 37.43, 50, 0, 'core');
  eq('core total 3743 not 4117.30', core.result.total, 3743);
  eq('core due 3743', core.result.due, 3743);
  eq('core received 110', core.result.receivedQuantity, 110);
  eq('core bonus 10', core.result.bonusQuantity, 10);
  let batch = batchOf(core.result.purchaseId);
  eq('batch quantity 110', batch.quantity, 110);
  eq('batch pool cents 374300', batch.cost_pool_cents, 374300);
  eq('batch received quantity 110', batch.received_quantity, 110);
  check('batch unit is diluted approx 34.027',
    Math.abs(batch.purchase_price - 3743 / 110) < 1e-9,
    String(batch.purchase_price));
  const coreItem = itemOf(core.result.purchaseId);
  eq('purchase item paid quantity 100', coreItem.quantity, 100);
  eq('purchase item bonus 10', coreItem.bonus_quantity, 10);
  eq('purchase item invoice price 37.43',
    coreItem.purchase_price, 37.43);
  const details = await call('purchases:getDetails',
    core.result.purchaseId);
  eq('details received 110', details.items[0].received_quantity, 110);
  check('details effective approx 34.03',
    Math.abs(details.items[0].effective_cost - 3743 / 110) < 1e-9,
    JSON.stringify(details.items[0]));
  eq('details due 3743', details.purchase.due_amount, 3743);
  let archive = await call('medicines:archiveInfo', med.id);
  eq('archive value before sale 3743', archive.purchase_value, 3743);
  let card = await call('reports:medicineMovement',
    { medicineId: med.id, period: 'all' });
  eq('movement received 110', card.purchased_qty, 110);
  eq('movement bonus 10', card.bonus_qty, 10);
  eq('movement purchase cost 3743', card.purchase_cost, 3743);
  const audit = one(
    "SELECT details FROM audit_log WHERE action='purchase_create' " +
    'AND entity_id=?', core.result.purchaseId);
  check('audit names bonus 100+10=110',
    !!audit && audit.details.includes('مدفوعة 100 + بونص 10 = مستلمة 110'),
    audit && audit.details);

  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 30, unit: 'box' }],
    paidCash: 1500, attempt_key: key('sale30')
  });
  check('sale 30', !!sale.saleId, JSON.stringify(sale));
  batch = batchOf(core.result.purchaseId);
  eq('batch after sale 80', batch.quantity, 80);
  eq('cost out cents 102082', batch.cost_out_cents, 102082);
  eq('remaining basis cents 272218', basis(batch), 272218);
  archive = await call('medicines:archiveInfo', med.id);
  eq('archive remaining value 2722.18',
    archive.purchase_value, 2722.18);
  const profitAfterSale = await call('reports:getProfit', 'all');
  eq('profit sales delta 1500',
    profitAfterSale.total_sales - profitBefore.total_sales, 1500);
  eq('profit cost delta 1020.82',
    profitAfterSale.total_cost - profitBefore.total_cost, 1020.82);
  eq('profit gross delta 479.18',
    profitAfterSale.gross_profit - profitBefore.gross_profit, 479.18);

  // مرتجع بيع 10 يعيد 340.27 أساسًا، وبيعها ثانية بنفسها.
  const saleItem = one(
    'SELECT id FROM sale_items WHERE sale_id=?', sale.saleId);
  const saleReturn = await call('sales:return', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItem.id, quantity: 10 }],
    reason: 'مرتجع بيع بونص', attempt_key: key('sale-ret')
  });
  check('sale return 10', saleReturn.success === true,
    JSON.stringify(saleReturn));
  batch = batchOf(core.result.purchaseId);
  eq('batch after sale return 90', batch.quantity, 90);
  eq('basis after sale return 306245', basis(batch), 306245);
  const resale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }],
    paidCash: 500, attempt_key: key('resale10')
  });
  check('resale 10', !!resale.saleId, JSON.stringify(resale));
  batch = batchOf(core.result.purchaseId);
  eq('basis after resale 272218 again', basis(batch), 272218);

  // ===== مرتجعات شراء: الأمثلة المتفق عليها =====
  async function returnCase(name, returnQty, deduction,
      expected) {
    const m = await makeMed('دواء مرتجع ' + name, 50);
    const bought = await buy(m, 100, 10, 37.43, 50, 0, name);
    const item = itemOf(bought.result.purchaseId);
    const payload = {
      purchaseId: bought.result.purchaseId,
      items: [{ purchaseItemId: item.id, quantity: returnQty }],
      reason: 'مرتجع ' + name, refund_method: 'cash',
      supplierDeduction: deduction, attempt_key: key('ret-' + name)
    };
    const preview = await call('purchases:previewReturn', payload);
    check(name + ' preview success', preview.success === true,
      JSON.stringify(preview));
    eq(name + ' preview inventory', preview.inventoryValue,
      expected.inventory);
    eq(name + ' preview deduction', preview.supplierDeduction,
      deduction);
    eq(name + ' preview difference', preview.settlementDifference,
      expected.difference);
    eq(name + ' preview due offset', preview.dueOffset, deduction);
    eq(name + ' preview refund 0', preview.refundAmount, 0);
    eq(name + ' preview writes nothing',
      one('SELECT COUNT(*) AS c FROM purchase_returns ' +
        'WHERE purchase_id=?', bought.result.purchaseId).c, 0);
    const result = await call('purchases:return', payload);
    check(name + ' return success', result.success === true,
      JSON.stringify(result));
    eq(name + ' inventory value', result.inventoryValue,
      expected.inventory);
    eq(name + ' supplier deduction', result.supplierDeduction,
      deduction);
    eq(name + ' settlement difference', result.settlementDifference,
      expected.difference);
    eq(name + ' settlement pnl 0', result.settlementPnl, 0);
    eq(name + ' invoice due after', result.invoiceDueAfter, 3743 - deduction);
    check(name + ' supplier due after cumulative', result.dueAfter >= result.invoiceDueAfter, String(result.dueAfter));
    const b = batchOf(bought.result.purchaseId);
    eq(name + ' remaining qty', b.quantity, expected.qty);
    eq(name + ' remaining basis cents', basis(b), expected.basisCents);
    if (expected.qty > 0) {
      check(name + ' remaining effective',
        Math.abs(b.purchase_price -
          expected.basisCents / expected.qty / 100) < 1e-9,
        String(b.purchase_price));
    }
    const stored = one(
      'SELECT * FROM purchase_returns WHERE id=?', result.returnId);
    eq(name + ' stored inventory cents',
      stored.inventory_value_cents,
      Math.round(expected.inventory * 100));
    eq(name + ' stored difference cents',
      stored.settlement_difference_cents,
      Math.round(expected.difference * 100));
    eq(name + ' stored total refund is deduction',
      stored.total_refund, deduction);
    return { m, bought, item, payload, result };
  }
  await returnCase('proportional', 11, 374.30, {
    inventory: 374.30, difference: 0, qty: 99, basisCents: 336870
  });
  await returnCase('supplier-leaves-bonus', 10, 374.30, {
    inventory: 340.27, difference: 34.03, qty: 100,
    basisCents: 336870
  });
  await returnCase('bonus-only-zero', 10, 0, {
    inventory: 340.27, difference: -340.27, qty: 100,
    basisCents: 374300
  });
  await returnCase('whole-deal', 110, 3743, {
    inventory: 3743, difference: 0, qty: 0, basisCents: 0
  });

  // فرق تسوية غير ممتص: بيع 1 من 10+1 ×100 ثم رجوع 10
  // بخصم 1000؛ قيمة المخزون 909.09 والفرق ربح 90.91.
  const termMed = await makeMed('دواء تسوية نهائية', 150);
  const termBuy = await buy(termMed, 10, 1, 100, 150, 0, 'terminal');
  const termSale = await call('sales:complete', {
    items: [{ id: termMed.id, quantity: 1, unit: 'box' }],
    paidCash: 150, attempt_key: key('term-sale')
  });
  check('terminal sale 1', !!termSale.saleId,
    JSON.stringify(termSale));
  const profitBeforeTerm = await call('reports:getProfit', 'all');
  const termItem = itemOf(termBuy.result.purchaseId);
  const termReturn = await call('purchases:return', {
    purchaseId: termBuy.result.purchaseId,
    items: [{ purchaseItemId: termItem.id, quantity: 10 }],
    reason: 'تسوية نهائية', refund_method: 'cash',
    supplierDeduction: 1000, attempt_key: key('term-ret')
  });
  check('terminal return', termReturn.success === true,
    JSON.stringify(termReturn));
  eq('terminal inventory 909.09', termReturn.inventoryValue, 909.09);
  eq('terminal difference 90.91',
    termReturn.settlementDifference, 90.91);
  eq('terminal pnl 90.91', termReturn.settlementPnl, 90.91);
  const profitAfterTerm = await call('reports:getProfit', 'all');
  eq('profit settlement pnl delta 90.91',
    profitAfterTerm.purchase_return_settlement_pnl -
      profitBeforeTerm.purchase_return_settlement_pnl, 90.91);
  eq('profit net delta includes pnl',
    profitAfterTerm.net_profit - profitBeforeTerm.net_profit, 90.91);

  // ===== رفضات وإيدمبوتنسي ودمج =====
  const refuseMed = await makeMed('دواء رفضات البونص', 50);
  for (const [name, bonusQuantity, purchasePrice, needle] of [
    ['negative bonus', -1, 37.43, 'بيانات أحد الأصناف'],
    ['fraction bonus', 1.5, 37.43, 'بيانات أحد الأصناف'],
    ['zero price bonus', 10, 0, 'أكبر من صفر']
  ]) {
    rejected(name, await call('purchases:complete', {
      supplierId: supplier.id,
      items: [{
        medicineId: refuseMed.id, quantity: 100, bonusQuantity,
        batchNumber: 'B120-' + name, expiryDate: '2028-06-01',
        purchasePrice, sellingPrice: 50
      }],
      paidNow: 0, paymentMethod: 'cash', attempt_key: key(name)
    }), needle);
  }
  const refuseBuy = await buy(refuseMed, 100, 10, 37.43, 50, 0,
    'refuse-base');
  const refuseItem = itemOf(refuseBuy.result.purchaseId);
  rejected('missing deduction on bonus return',
    await call('purchases:return', {
      purchaseId: refuseBuy.result.purchaseId,
      items: [{ purchaseItemId: refuseItem.id, quantity: 10 }],
      reason: 'بلا خصم', refund_method: 'cash',
      attempt_key: key('missing-deduction')
    }), 'اكتب خصم المورد الفعلي');
  rejected('deduction above cap',
    await call('purchases:return', {
      purchaseId: refuseBuy.result.purchaseId,
      items: [{ purchaseItemId: refuseItem.id, quantity: 10 }],
      reason: 'خصم زائد', refund_method: 'cash',
      supplierDeduction: 3743.01, attempt_key: key('cap')
    }), 'أكبر من المتبقي القابل للخصم');
  rejected('deduction three decimals',
    await call('purchases:return', {
      purchaseId: refuseBuy.result.purchaseId,
      items: [{ purchaseItemId: refuseItem.id, quantity: 10 }],
      reason: 'كسور', refund_method: 'cash',
      supplierDeduction: 10.005, attempt_key: key('decimals')
    }), 'خانتين عشريتين');
  rejected('return above received',
    await call('purchases:return', {
      purchaseId: refuseBuy.result.purchaseId,
      items: [{ purchaseItemId: refuseItem.id, quantity: 111 }],
      reason: 'زائد', refund_method: 'cash',
      supplierDeduction: 0, attempt_key: key('above')
    }), 'أكبر من الكمية المتبقية');

  const purchasesBefore = one(
    'SELECT COUNT(*) AS c FROM purchases').c;
  const replay = await call('purchases:complete', core.payload);
  eq('purchase replay same id', replay.purchaseId,
    core.result.purchaseId);
  eq('purchase replay no duplicate',
    one('SELECT COUNT(*) AS c FROM purchases').c, purchasesBefore);
  const changedBonus = JSON.parse(JSON.stringify(core.payload));
  changedBonus.items[0].bonusQuantity = 11;
  rejected('same purchase key different bonus refused',
    await call('purchases:complete', changedBonus),
    'مستخدم لطلب مختلف');

  const mergeMed = await makeMed('دواء دمج البونص', 50);
  const merged = await buy(mergeMed, 0, 0, 37.43, 50, 0, 'merged', [
    { medicineId: mergeMed.id, quantity: 60, bonusQuantity: 6,
      batchNumber: 'B120-MERGE', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 50 },
    { medicineId: mergeMed.id, quantity: 40, bonusQuantity: 4,
      batchNumber: 'B120-MERGE', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 50 }
  ]);
  eq('merged total 3743', merged.result.total, 3743);
  eq('merged one purchase item',
    one('SELECT COUNT(*) AS c FROM purchase_items WHERE purchase_id=?',
      merged.result.purchaseId).c, 1);
  eq('merged batch 110',
    batchOf(merged.result.purchaseId).quantity, 110);

  // ===== فرط وجرد وتحت تكلفة =====
  const stripMed = await makeMed('دواء بونص فرط', 150,
    { strips_per_box: 3 });
  await buy(stripMed, 10, 2, 90, 150, 0, 'strip');
  const stripSale = await call('sales:complete', {
    items: [{ id: stripMed.id, quantity: 1, unit: 'strip' }],
    paidCash: 50, attempt_key: key('strip-sale')
  });
  check('strip sale', !!stripSale.saleId, JSON.stringify(stripSale));
  const lot = one(
    'SELECT * FROM opened_stock WHERE medicine_id=?', stripMed.id);
  eq('opened box cost diluted 7500', lot.box_cost_cents, 7500);
  eq('strip cost out 2500', lot.cost_out_cents, 2500);

  const countMed = await makeMed('دواء جرد البونص', 50);
  const countBuy = await buy(countMed, 100, 10, 37.43, 50, 0,
    'count');
  const countBatch = batchOf(countBuy.result.purchaseId);
  const shortPreview = await call('inventory:previewCount', {
    batchId: countBatch.id, countedQuantity: 100
  });
  eq('count shortage preview -34027',
    shortPreview.adjustmentValueCents, -34027);
  const short = await call('inventory:adjust', {
    batchId: countBatch.id, countedQuantity: 100,
    expectedSystemQuantity: 110, reason: 'عجز بونص'
  });
  check('count shortage', short.success === true,
    JSON.stringify(short));
  let counted = batchOf(countBuy.result.purchaseId);
  eq('basis after shortage 340273', basis(counted), 340273);
  const surplusPreview = await call('inventory:previewCount', {
    batchId: countBatch.id, countedQuantity: 110
  });
  eq('count surplus preview 34027',
    surplusPreview.adjustmentValueCents, 34027);
  const surplus = await call('inventory:adjust', {
    batchId: countBatch.id, countedQuantity: 110,
    expectedSystemQuantity: 100, reason: 'وجدت العلب'
  });
  check('count surplus', surplus.success === true,
    JSON.stringify(surplus));
  counted = batchOf(countBuy.result.purchaseId);
  eq('basis restored 374300', basis(counted), 374300);
  rejected('count above received cap',
    await call('inventory:adjust', {
      batchId: countBatch.id, countedQuantity: 111,
      expectedSystemQuantity: 110, reason: 'زيادة وهمية'
    }), 'أكبر مما يمكن أن يكون');

  const belowMed = await makeMed('دواء تحت سعر الفاتورة', 36);
  await buy(belowMed, 100, 10, 37.43, 36, 0, 'below');
  const belowSale = await call('sales:complete', {
    items: [{ id: belowMed.id, quantity: 1, unit: 'box' }],
    paidCash: 36, attempt_key: key('below-sale')
  });
  check('sale 36 above diluted cost needs no below confirm',
    !!belowSale.saleId, JSON.stringify(belowSale));

  // تشغيلة قديمة بلا مجمع تبقى بسعر وحدتها.
  const legacyMed = await makeMed('دواء قديم بلا مجمع', 50);
  const legacyBatchId = Number(db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, ' +
    'purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, 10, 40, 50, ?)')
    .run(legacyMed.id, 'B120-LEGACY', '2028-06-01').lastInsertRowid);
  const legacyPurchaseId = Number(db.prepare(
    'INSERT INTO purchases (supplier_id, total, paid_now, ' +
    'payment_method) VALUES (?, 400, 0, ?)')
    .run(supplier.id, 'cash').lastInsertRowid);
  const legacyItemId = Number(db.prepare(
    'INSERT INTO purchase_items (purchase_id, medicine_id, ' +
    'batch_id, quantity, bonus_quantity, purchase_price, ' +
    'selling_price, expiry_date) VALUES (?, ?, ?, 10, 0, 40, 50, ?)')
    .run(legacyPurchaseId, legacyMed.id, legacyBatchId,
      '2028-06-01').lastInsertRowid);
  const legacyReturn = await call('purchases:return', {
    purchaseId: legacyPurchaseId,
    items: [{ purchaseItemId: legacyItemId, quantity: 2 }],
    reason: 'قديم', refund_method: 'cash',
    attempt_key: key('legacy-ret')
  });
  check('legacy return default deduction',
    legacyReturn.success === true, JSON.stringify(legacyReturn));
  eq('legacy inventory 80', legacyReturn.inventoryValue, 80);
  eq('legacy deduction 80', legacyReturn.supplierDeduction, 80);
  eq('legacy batch qty 8',
    one('SELECT quantity AS q FROM batches WHERE id=?',
      legacyBatchId).q, 8);


  // بونص بصلاحية مختلفة: 100 بعيدة مدفوعة + 10 قريبة
  // بونص فقط، مجمعان 340,273 و34,027 وتكلفة موحدة.
  const splitMed = await makeMed('دواء بونص صلاحيتين', 50);
  // بونص واصل منفصلًا يُستلم وحده بمجمع صفر (2026-12-25).
  const bonusAlone = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: splitMed.id, quantity: 0, bonusQuantity: 10,
      batchNumber: 'B120-BONUS-ALONE', expiryDate: '2030-06-01',
      purchasePrice: 37.43, sellingPrice: 50
    }],
    paidNow: 0, paymentMethod: 'cash',
    attempt_key: key('bonus-only-alone')
  });
  check('bonus-only alone accepted total/due zero',
    bonusAlone.success === true && bonusAlone.total === 0 &&
    bonusAlone.due === 0, JSON.stringify(bonusAlone));
  eq('bonus-only alone pool zero',
    batchOf(bonusAlone.purchaseId).cost_pool_cents, 0);
  const split = await buy(splitMed, 0, 0, 37.43, 50, 0, 'split', [
    { medicineId: splitMed.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B120-SPLIT-FAR', expiryDate: '2029-06-01',
      purchasePrice: 37.43, sellingPrice: 50 },
    { medicineId: splitMed.id, quantity: 0, bonusQuantity: 10,
      batchNumber: 'B120-SPLIT-NEAR', expiryDate: '2027-06-01',
      purchasePrice: 37.43, sellingPrice: 50 }
  ]);
  eq('split total 3743', split.result.total, 3743);
  const splitBatches = db.prepare(
    'SELECT b.* FROM batches b JOIN purchase_items pi ' +
    'ON pi.batch_id=b.id WHERE pi.purchase_id=? ORDER BY pi.id')
    .all(split.result.purchaseId);
  eq('split far pool 340273', splitBatches[0].cost_pool_cents, 340273);
  eq('split near pool 34027', splitBatches[1].cost_pool_cents, 34027);
  const splitDetails = await call('purchases:getDetails',
    split.result.purchaseId);
  check('split details effective unified',
    splitDetails.items.every(item =>
      Math.abs(item.effective_cost - 3743 / 110) < 0.001),
    JSON.stringify(splitDetails.items));
  const splitSale = await call('sales:complete', {
    items: [{ id: splitMed.id, quantity: 10, unit: 'box' }],
    paidCash: 500, attempt_key: key('split-sale')
  });
  check('split sale near first', !!splitSale.saleId,
    JSON.stringify(splitSale));
  eq('split near batch emptied',
    one('SELECT quantity AS q FROM batches WHERE id=?',
      splitBatches[1].id).q, 0);

  // مرتجع متعدد: خصم واحد يمتص في المنتهي أولًا فلا
  // خسارة فورية والمتبقي أساسه كما هو.
  const multiA = await makeMed('دواء مرتجع متعدد أ', 50);
  const multiB = await makeMed('دواء مرتجع متعدد ب', 150);
  const multiBuy = await buy(multiA, 0, 0, 37.43, 50, 0, 'multi', [
    { medicineId: multiA.id, quantity: 100, bonusQuantity: 10,
      batchNumber: 'B120-MULTI-A', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 50 },
    { medicineId: multiB.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B120-MULTI-B', expiryDate: '2028-06-01',
      purchasePrice: 100, sellingPrice: 150 }
  ]);
  const multiItems = db.prepare(
    'SELECT * FROM purchase_items WHERE purchase_id=? ORDER BY id')
    .all(multiBuy.result.purchaseId);
  const multiPayload = {
    purchaseId: multiBuy.result.purchaseId,
    items: [
      { purchaseItemId: multiItems[0].id, quantity: 110 },
      { purchaseItemId: multiItems[1].id, quantity: 10 }
    ],
    reason: 'مرتجع متعدد', refund_method: 'cash',
    supplierDeduction: 3743, attempt_key: key('multi-ret')
  };
  const multiPreview = await call(
    'purchases:previewReturn', multiPayload);
  eq('multi preview inventory 4743', multiPreview.inventoryValue, 4743);
  eq('multi preview difference -1000',
    multiPreview.settlementDifference, -1000);
  // جولة 2026-12-26 00:39: خصم 3743 غطى المدفوع في أ،
  // و10 علب ب رجعت بلا ائتمان فخسارتها 1000 فورية لا
  // رسملة في أساس التسعين الباقية فوق سعر فاتورتها.
  eq('multi preview pnl -1000', multiPreview.settlementPnl, -1000);
  const multiReturn = await call('purchases:return', multiPayload);
  check('multi return', multiReturn.success === true,
    JSON.stringify(multiReturn));
  eq('multi pnl -1000', multiReturn.settlementPnl, -1000);
  const multiBatchB = one(
    'SELECT * FROM batches WHERE id=?', multiItems[1].batch_id);
  eq('multi B qty 90', multiBatchB.quantity, 90);
  eq('multi B basis 900000', basis(multiBatchB), 900000);



  // مرتجع تشغيلة بونص منفصلة: الامتصاص يمتد للمجموعة.
  async function splitBuy(name, suffix) {
    const med = await makeMed(name, 50);
    const bought = await buy(med, 0, 0, 37.43, 50, 0, suffix, [
      { medicineId: med.id, quantity: 100, bonusQuantity: 0,
        batchNumber: 'B120-' + suffix + '-FAR',
        expiryDate: '2029-06-01', purchasePrice: 37.43,
        sellingPrice: 50 },
      { medicineId: med.id, quantity: 0, bonusQuantity: 10,
        batchNumber: 'B120-' + suffix + '-NEAR',
        expiryDate: '2027-06-01', purchasePrice: 37.43,
        sellingPrice: 50 }
    ]);
    const items = db.prepare(
      'SELECT * FROM purchase_items WHERE purchase_id=? ORDER BY id')
      .all(bought.result.purchaseId);
    return { med, bought, items };
  }
  const splitRet1 = await splitBuy('دواء رجوع بونص منفصل', 'sret1');
  const splitRet1Preview = await call('purchases:previewReturn', {
    purchaseId: splitRet1.bought.result.purchaseId,
    items: [{ purchaseItemId: splitRet1.items[1].id, quantity: 10 }],
    reason: 'رجوع بونص', refund_method: 'cash',
    supplierDeduction: 0, attempt_key: key('sret1')
  });
  eq('split bonus return pnl 0', splitRet1Preview.settlementPnl, 0);
  eq('split bonus return diff -340.27',
    splitRet1Preview.settlementDifference, -340.27);
  await call('purchases:return', {
    purchaseId: splitRet1.bought.result.purchaseId,
    items: [{ purchaseItemId: splitRet1.items[1].id, quantity: 10 }],
    reason: 'رجوع بونص', refund_method: 'cash',
    supplierDeduction: 0, attempt_key: key('sret1')
  });
  eq('split far basis restored 3743',
    (await call('medicines:archiveInfo', splitRet1.med.id))
      .purchase_value, 3743);

  const splitRet2 = await splitBuy('دواء رجوع بونص بخصم', 'sret2');
  const splitRet2Result = await call('purchases:return', {
    purchaseId: splitRet2.bought.result.purchaseId,
    items: [{ purchaseItemId: splitRet2.items[1].id, quantity: 10 }],
    reason: 'رجوع بونص بخصم', refund_method: 'cash',
    supplierDeduction: 374.30, attempt_key: key('sret2')
  });
  eq('split bonus deduction pnl 0', splitRet2Result.settlementPnl, 0);
  eq('split far basis 3368.70',
    (await call('medicines:archiveInfo', splitRet2.med.id))
      .purchase_value, 3368.7);

  const splitRet3 = await splitBuy('دواء رجوع بعيدة', 'sret3');
  rejected('split paid line needs explicit deduction',
    await call('purchases:return', {
      purchaseId: splitRet3.bought.result.purchaseId,
      items: [{ purchaseItemId: splitRet3.items[0].id, quantity: 100 }],
      reason: 'رجوع بعيدة', refund_method: 'cash',
      attempt_key: key('sret3-missing')
    }), 'اكتب خصم المورد');
  const splitRet3Result = await call('purchases:return', {
    purchaseId: splitRet3.bought.result.purchaseId,
    items: [{ purchaseItemId: splitRet3.items[0].id, quantity: 100 }],
    reason: 'رجوع بعيدة', refund_method: 'cash',
    supplierDeduction: 3743, attempt_key: key('sret3')
  });
  eq('split far return pnl 0', splitRet3Result.settlementPnl, 0);
  eq('split near basis zero after full deduction',
    (await call('medicines:archiveInfo', splitRet3.med.id))
      .purchase_value, 0);

  const splitRet4 = await splitBuy('دواء رجوع نص بونص', 'sret4');
  const splitRet4Result = await call('purchases:return', {
    purchaseId: splitRet4.bought.result.purchaseId,
    items: [{ purchaseItemId: splitRet4.items[1].id, quantity: 5 }],
    reason: 'رجوع نص بونص', refund_method: 'cash',
    supplierDeduction: 0, attempt_key: key('sret4')
  });
  eq('split half bonus pnl 0', splitRet4Result.settlementPnl, 0);
  eq('split half archive 3743',
    (await call('medicines:archiveInfo', splitRet4.med.id))
      .purchase_value, 3743);
  const splitRet4Sale = await call('sales:complete', {
    items: [{ id: splitRet4.med.id, quantity: 1, unit: 'box' }],
    paidCash: 50, attempt_key: key('sret4-sale')
  });
  check('split near sellable after half return',
    !!splitRet4Sale.saleId, JSON.stringify(splitRet4Sale));


  // مرتجع مجمع لمجموعتي بونص: الخصم بقيمة المخزون
  // الخارجة لكل دواء، فلا يُحبس مخزون تحت تكلفة وهمية.
  const comboA = await makeMed('دواء مرتجع مجمع أ', 50);
  const comboB = await makeMed('دواء مرتجع مجمع ب', 50);
  const comboBuy = await buy(comboA, 0, 0, 37.43, 50, 0, 'combo', [
    { medicineId: comboA.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B120-COMBO-A-FAR', expiryDate: '2029-06-01',
      purchasePrice: 37.43, sellingPrice: 50 },
    { medicineId: comboA.id, quantity: 0, bonusQuantity: 10,
      batchNumber: 'B120-COMBO-A-NEAR', expiryDate: '2027-06-01',
      purchasePrice: 37.43, sellingPrice: 50 },
    { medicineId: comboB.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B120-COMBO-B-FAR', expiryDate: '2029-06-01',
      purchasePrice: 37.43, sellingPrice: 50 },
    { medicineId: comboB.id, quantity: 0, bonusQuantity: 10,
      batchNumber: 'B120-COMBO-B-NEAR', expiryDate: '2027-06-01',
      purchasePrice: 37.43, sellingPrice: 50 }
  ]);
  const comboItems = db.prepare(
    'SELECT * FROM purchase_items WHERE purchase_id=? ORDER BY id')
    .all(comboBuy.result.purchaseId);
  const comboPayload = {
    purchaseId: comboBuy.result.purchaseId,
    items: [
      { purchaseItemId: comboItems[1].id, quantity: 10 },
      { purchaseItemId: comboItems[2].id, quantity: 100 }
    ],
    reason: 'مرتجع مجمع', refund_method: 'cash',
    supplierDeduction: 3743, attempt_key: key('combo-ret')
  };
  const comboPreview = await call(
    'purchases:previewReturn', comboPayload);
  eq('combo preview pnl 0', comboPreview.settlementPnl, 0);
  eq('combo line A deduction 340.27',
    comboPreview.lines[0].supplierDeductionCents, 34027);
  eq('combo line B deduction 3402.73',
    comboPreview.lines[1].supplierDeductionCents, 340273);
  const comboReturn = await call('purchases:return', comboPayload);
  check('combo return', comboReturn.success === true,
    JSON.stringify(comboReturn));
  eq('combo A archive 3402.73',
    (await call('medicines:archiveInfo', comboA.id)).purchase_value,
    3402.73);
  eq('combo B archive 340.27',
    (await call('medicines:archiveInfo', comboB.id)).purchase_value,
    340.27);
  const comboSale = await call('sales:complete', {
    items: [{ id: comboB.id, quantity: 1, unit: 'box' }],
    paidCash: 50, attempt_key: key('combo-sale')
  });
  check('combo B sellable', !!comboSale.saleId,
    JSON.stringify(comboSale));

  // تصفير ثم عودة: جرد كامل وعكسه صافيه صفر، ومرتجع
  // بيع بعد تصفير بمرتجع شراء أساسه 340.27 لا 340.30.
  const zeroCountMed = await makeMed('دواء جرد صفر وعودة', 50);
  const zeroCountBuy = await buy(
    zeroCountMed, 100, 10, 37.43, 50, 0, 'zero-count');
  const zeroCountBatch = batchOf(zeroCountBuy.result.purchaseId);
  const countToZero = await call('inventory:adjust', {
    batchId: zeroCountBatch.id, countedQuantity: 0,
    expectedSystemQuantity: 110, reason: 'جرد صفر'
  });
  check('count to zero', countToZero.success === true,
    JSON.stringify(countToZero));
  const backPreview = await call('inventory:previewCount', {
    batchId: zeroCountBatch.id, countedQuantity: 110
  });
  eq('count back preview 374300',
    backPreview.adjustmentValueCents, 374300);
  const countBack = await call('inventory:adjust', {
    batchId: zeroCountBatch.id, countedQuantity: 110,
    expectedSystemQuantity: 0, reason: 'وجدت الكمية'
  });
  check('count back', countBack.success === true,
    JSON.stringify(countBack));
  eq('archive after count back 3743',
    (await call('medicines:archiveInfo', zeroCountMed.id))
      .purchase_value, 3743);

  const zeroReturnMed = await makeMed('دواء عودة بعد تصفير', 50);
  const zeroReturnBuy = await buy(
    zeroReturnMed, 100, 10, 37.43, 50, 0, 'zero-return');
  const zeroSale = await call('sales:complete', {
    items: [{ id: zeroReturnMed.id, quantity: 30, unit: 'box' }],
    paidCash: 1500, attempt_key: key('zero-sale')
  });
  const zeroItem = itemOf(zeroReturnBuy.result.purchaseId);
  const zeroPurchaseReturn = await call('purchases:return', {
    purchaseId: zeroReturnBuy.result.purchaseId,
    items: [{ purchaseItemId: zeroItem.id, quantity: 80 }],
    reason: 'تصفير', refund_method: 'cash',
    supplierDeduction: 3743, attempt_key: key('zero-purchase-ret')
  });
  check('zero purchase return',
    zeroPurchaseReturn.success === true,
    JSON.stringify(zeroPurchaseReturn));
  eq('zero purchase return pnl 1020.82',
    zeroPurchaseReturn.settlementPnl, 1020.82);
  const zeroSaleItem = one(
    'SELECT id FROM sale_items WHERE sale_id=?', zeroSale.saleId);
  const zeroSaleReturn = await call('sales:return', {
    saleId: zeroSale.saleId,
    items: [{ saleItemId: zeroSaleItem.id, quantity: 10 }],
    reason: 'عودة بعد تصفير', attempt_key: key('zero-sale-ret')
  });
  check('zero sale return', zeroSaleReturn.success === true,
    JSON.stringify(zeroSaleReturn));
  eq('archive returned basis 340.27',
    (await call('medicines:archiveInfo', zeroReturnMed.id))
      .purchase_value, 340.27);
  const zeroResale = await call('sales:complete', {
    items: [{ id: zeroReturnMed.id, quantity: 10, unit: 'box' }],
    paidCash: 500, attempt_key: key('zero-resale')
  });
  check('zero resale', !!zeroResale.saleId,
    JSON.stringify(zeroResale));
  const zeroAlloc = one(
    'SELECT SUM(quantity * unit_cost) AS cost ' +
    'FROM sale_item_batches WHERE sale_item_id IN ' +
    '(SELECT id FROM sale_items WHERE sale_id=?)',
    zeroResale.saleId);
  eq('zero resale cost 340.27', zeroAlloc.cost, 340.27);

  const smallCountMed = await makeMed('دواء جرد صغير', 80);
  const smallBuy = await buy(
    smallCountMed, 2, 1, 50, 80, 0, 'small-count');
  const smallBatch = batchOf(smallBuy.result.purchaseId);
  const smallShortPreview = await call('inventory:previewCount', {
    batchId: smallBatch.id, countedQuantity: 2
  });
  eq('small shortage -3333',
    smallShortPreview.adjustmentValueCents, -3333);
  await call('inventory:adjust', {
    batchId: smallBatch.id, countedQuantity: 2,
    expectedSystemQuantity: 3, reason: 'عجز صغير'
  });
  const smallBackPreview = await call('inventory:previewCount', {
    batchId: smallBatch.id, countedQuantity: 3
  });
  eq('small surplus back 3333',
    smallBackPreview.adjustmentValueCents, 3333);
  await call('inventory:adjust', {
    batchId: smallBatch.id, countedQuantity: 3,
    expectedSystemQuantity: 2, reason: 'وجدتها'
  });
  eq('small archive basis 100',
    (await call('medicines:archiveInfo', smallCountMed.id))
      .purchase_value, 100);
  eq('user version stamped 5 (edit/delete batches)',
    db.pragma('user_version', { simple: true }), 5);

  console.log('phase120 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main().catch(error => {
  console.log('FAIL: exception :: ' + (error.stack || error));
  process.exit(1);
});
