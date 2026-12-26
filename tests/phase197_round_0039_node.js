'use strict';
// جولة 2026-12-26 00:39: الأكثر مبيعًا يحسب تكلفة البند
// القديم بلا تخصيصات كتقرير الربح، خصم الفاتورة يوزع
// على بنودها بقروش صحيحة بأكبر باقٍ، «0,500» نصف جنيه
// لا 500، تعديل تشغيلة يعرض أساس المقفل والفرط وصافي
// مباع الفرط، وتخصيص تشغيلة في تفاصيل الفاتورة بوحدته.
// NODE_PATH=~/workspace/tools/bs3/node_modules \
//   node tests/phase197_round_0039_node.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name); }
}
const r2 = (v) => Math.round(v * 100) / 100;

// --- خانات الأرقام: استخراج حرفي من الواجهة ---
const numStart = HTML.indexOf('function normalizeNumberInputText');
const numEnd = HTML.indexOf('function insertIntoNumberInput');
const numFns = new Function(
  HTML.slice(numStart, numEnd) +
  '\nreturn { normalizeNumberInputText, parsePastedNumberText };')();
check('paste 0,500 = 0.500 not 500',
  numFns.parsePastedNumberText('0,500').value === '0.500');
check('paste 0,050 = 0.050',
  numFns.parsePastedNumberText('0,050').value === '0.050');
check('paste arabic ٠٬٥٠٠ = 0.500',
  numFns.parsePastedNumberText('٠٬٥٠٠').value === '0.500');
check('paste 0 500 rejected loudly',
  Boolean(numFns.parsePastedNumberText('0 500').error));
check('paste 12,500 still thousands',
  numFns.parsePastedNumberText('12,500').value === '12500');
check('paste 1,000.50 still thousands',
  numFns.parsePastedNumberText('1,000.50').value === '1000.50');
check('paste 1.000,50 still thousands',
  numFns.parsePastedNumberText('1.000,50').value === '1000.50');
check('paste 12,5 still decimal',
  numFns.parsePastedNumberText('12,5').value === '12.5');
check('normalize 0,500 decimal visible',
  numFns.normalizeNumberInputText('0,500') === '0.500');
check('typed comma zero guard present',
  HTML.includes("/^0+$/.test(integerPart)"));
check('invoice allocation unit label rendered',
  HTML.includes('allocation.unit_label'));

// --- المعالجات الحقيقية بوضع التدريب ---
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r0039-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: { requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => '2.19.62-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {} },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.loadURL = () => {};
    this.webContents = { on: () => {},
      setWindowOpenHandler: () => {},
      print: (o, cb) => cb(true),
      once: () => {}, send: () => {} };
    this.setMenuBarVisibility = () => {};
    this.maximize = () => {}; this.show = () => {};
    this.hide = () => {}; this.isDestroyed = () => false;
    this.isMinimized = () => false;
    this.restore = () => {}; this.focus = () => {};
    this.close = () => {};
  },
  dialog: { showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 }) },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request) {
  if (request === 'electron') return electronStub;
  return originalLoad.apply(this, arguments);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();
const Database = require('better-sqlite3');
const db = new Database(
  path.join(appData, 'pharmacysystem-training', 'pharmacy.db'));
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (e) {
    return { success: false, message: String(e && e.message || e) };
  }
}
let seq = 0;
const key = (n) => 'r0039-' + n + '-' + (++seq);

(async () => {
  for (let i = 0; i < 200 && !handlers['sales:complete']; i++) {
    await new Promise(r => setTimeout(r, 25));
  }
  await call('auth:login', { username: 'demo', password: 'demo1234' });
  const supplier = await call('suppliers:add',
    { name: 'مورد جولة', phone: '0100222', attempt_key: key('sup') });
  async function makeMed(name, price, extra) {
    return call('medicines:add', { name, barcode: 'R39-' + (++seq),
      selling_price: price, min_stock: 0,
      attempt_key: key('med'), ...(extra || {}) });
  }
  async function buy(med, qty, pp, sp, batchNumber, bonus) {
    return call('purchases:complete', { supplierId: supplier.id,
      items: [{ medicineId: med.id, quantity: qty,
        bonusQuantity: bonus || 0,
        batchNumber, expiryDate: '2028-01-31',
        purchasePrice: pp, sellingPrice: sp }],
      notes: '', invoiceNumber: key('inv'), paidNow: 0,
      paymentMethod: 'cash', attempt_key: key('buy') });
  }

  // خصم 0.50 على بندين 33.50 + 16.50: المعروض يجمع 49.50
  const mA = await makeMed('DiscA39', 33.5);
  const mB = await makeMed('DiscB39', 16.5);
  await buy(mA, 60, 20, 33.5, 'DA39');
  await buy(mB, 60, 10, 16.5, 'DB39');
  const discSale = await call('sales:complete', {
    items: [{ id: mA.id, quantity: 1, unit: 'box' },
      { id: mB.id, quantity: 1, unit: 'box' }],
    discount: 0.5, attempt_key: key('sale') });
  check('discount sale total 49.50', r2(discSale.total) === 49.5);

  // بند قديم بلا تخصيصات: 60 علبة × 55.50 تكلفة 38.10
  const mL = await makeMed('Legacy39', 55.5);
  const nowUtc = new Date().toISOString().slice(0, 19)
    .replace('T', ' ');
  const legacySaleId = db.prepare(`INSERT INTO sales
    (total, discount, paid_cash, created_at)
    VALUES (3330, 0, 3330, ?)`).run(nowUtc).lastInsertRowid;
  const legacyItemId = db.prepare(`INSERT INTO sale_items
    (sale_id, medicine_id, medicine_name, quantity, unit_price,
     line_total, unit_cost, cost_recorded, unit)
    VALUES (?,?,?,60,55.5,3330,38.10,1,0)`)
    .run(legacySaleId, mL.id, 'Legacy39').lastInsertRowid;

  let top = await call('reports:topMedicines',
    { period: 'all', limit: 100 });
  let profit = await call('reports:getProfit', 'all');
  const legacy = top.find(t => t.name === 'Legacy39');
  check('legacy top cost 2286 not 0', r2(legacy.cost) === 2286);
  check('legacy top profit 1044', r2(legacy.profit) === 1044);
  const topProfitSum = r2(top.reduce((a, t) => a + t.profit, 0));
  check('sum top profit = gross profit',
    topProfitSum === r2(profit.gross_profit));
  const topRevenueSum = r2(top.reduce((a, t) => a + t.revenue, 0));
  check('sum top revenue = net sales',
    topRevenueSum === r2(profit.total_sales));
  const revA = top.find(t => t.name === 'DiscA39').revenue;
  const revB = top.find(t => t.name === 'DiscB39').revenue;
  check('discount revenues piastre-exact sum 49.50',
    r2(revA + revB) === 49.5 &&
    Math.abs(revA * 100 - Math.round(revA * 100)) < 1e-9 &&
    Math.abs(revB * 100 - Math.round(revB * 100)) < 1e-9);
  const movement = await call('reports:medicineMovement',
    { medicineId: mA.id, period: 'all' });
  check('movement revenue = top revenue',
    r2(movement.revenue) === r2(revA));

  // مرتجع البند القديم بلا تخصيصات: التكلفة ترجع في السطحين
  const retId = db.prepare(`INSERT INTO sale_returns
    (sale_id, total_refund, created_at) VALUES (?,3330,?)`)
    .run(legacySaleId, nowUtc).lastInsertRowid;
  db.prepare(`INSERT INTO sale_return_items
    (sale_return_id, sale_item_id, quantity, unit_price,
     line_total, unit) VALUES (?,?,60,55.5,3330,0)`)
    .run(retId, legacyItemId);
  top = await call('reports:topMedicines',
    { period: 'all', limit: 100 });
  profit = await call('reports:getProfit', 'all');
  const legacyAfter = top.find(t => t.name === 'Legacy39');
  check('legacy return: top cost back to 0',
    r2(legacyAfter.cost) === 0 && r2(legacyAfter.profit) === 0);
  check('legacy return: profit total_return_cost 2286',
    r2(profit.total_return_cost) === 2286);
  check('legacy return: sums still agree',
    r2(top.reduce((a, t) => a + t.profit, 0)) ===
      r2(profit.gross_profit) &&
    r2(top.reduce((a, t) => a + t.revenue, 0)) ===
      r2(profit.total_sales));

  // تعديل تشغيلة: أساس المقفل + الفرط وصافي مباع الفرط
  const m2 = await makeMed('Batch39', 60, { strips_per_box: 3 });
  await buy(m2, 10, 37.43, 60, 'B39');
  await call('sales:complete', {
    items: [{ id: m2.id, quantity: 2, unit: 'strip' }],
    discount: 0, attempt_key: key('sale') });
  const batchRow = db.prepare(
    'SELECT * FROM batches WHERE medicine_id = ?').get(m2.id);
  const upd = await call('batches:update', {
    batchId: batchRow.id, expiryDate: '2028-02-01',
    reason: 'تصحيح شهر', attempt_key: key('upd') });
  const arch = await call('medicines:archiveInfo', m2.id);
  check('batch update basis = archive purchase_value',
    upd.basisCents === Math.round(arch.purchase_value * 100));
  check('batch update net opened sold 2',
    upd.netOpenedSoldQuantity === 2);
  const audit = db.prepare(`SELECT details FROM audit_log
    WHERE action = 'batch_update' ORDER BY id DESC LIMIT 1`).get();
  check('batch update audit names opened sold + full basis',
    audit.details.includes('2 وحدة فرط') &&
    audit.details.includes((upd.basisCents / 100).toFixed(2)));

  // تخصيص الفرط في تفاصيل الفاتورة بوحدته
  const m3 = await makeMed('Detail39', 60, { strips_per_box: 3 });
  await buy(m3, 1, 37.43, 60, 'D39');
  let s = await call('sales:complete', {
    items: [{ id: m3.id, quantity: 1, unit: 'strip' }],
    discount: 0, attempt_key: key('sale') });
  const it = db.prepare(
    'SELECT id FROM sale_items WHERE sale_id = ?').get(s.saleId);
  await call('sales:return', { saleId: s.saleId,
    attempt_key: key('ret'),
    items: [{ saleItemId: it.id, quantity: 1 }], reason: 'رجع' });
  s = await call('sales:complete', {
    items: [{ id: m3.id, quantity: 1, unit: 'box' }],
    discount: 0, attempt_key: key('sale') });
  const det = await call('sales:getDetails', s.saleId);
  const allocs = det[0].batch_allocations;
  check('box-from-lot allocation labelled strip x3',
    allocs.length === 1 && allocs[0].quantity === 3 &&
    allocs[0].unit_label === 'شريط');


  // مرتجع شراء بخصم صفر: الخسارة فورية لا رسملة في المتبقي
  async function purchaseReturn(purchaseId, qty, deduction) {
    const pi = db.prepare(
      'SELECT id FROM purchase_items WHERE purchase_id = ?')
      .get(purchaseId);
    return call('purchases:return', { purchaseId,
      attempt_key: key('pret'), supplierDeduction: deduction,
      reason: 'تالف والمورد رفض الخصم',
      items: [{ purchaseItemId: pi.id, quantity: qty }] });
  }
  const mR = await makeMed('RetCap39', 60, { strips_per_box: 3 });
  const pR = await buy(mR, 100, 37.43, 60, 'RC39', 10);
  await call('sales:complete', {
    items: [{ id: mR.id, quantity: 2, unit: 'strip' }],
    discount: 0, attempt_key: key('sale') });
  let pr = await purchaseReturn(pR.purchaseId, 50, 0);
  check('return 50 ded0: settlement loss -1499.46',
    pr.settlementPnlCents === -149946);
  let archR = await call('medicines:archiveInfo', mR.id);
  check('return 50 ded0: remaining basis 2220.85',
    Math.round(archR.purchase_value * 100) === 222085);
  const sellAfter = await call('sales:complete', {
    items: [{ id: mR.id, quantity: 1, unit: 'box' }],
    discount: 0, attempt_key: key('sale') });
  check('remaining box sells at 60 (not below cost)',
    r2(sellAfter.total) === 60);

  const mM = await makeMed('RetMix39', 60, { strips_per_box: 3 });
  const pM = await buy(mM, 100, 37.43, 60, 'RM39', 10);
  pr = await purchaseReturn(pM.purchaseId, 15, 0);
  archR = await call('medicines:archiveInfo', mM.id);
  check('mixed return 15 ded0: basis 3555.85 loss -187.15',
    Math.round(archR.purchase_value * 100) === 355585 &&
    pr.settlementPnlCents === -18715);

  const mBonus = await makeMed('RetBonus39', 60,
    { strips_per_box: 3 });
  const pBonus = await buy(mBonus, 100, 37.43, 60, 'RB39', 10);
  pr = await purchaseReturn(pBonus.purchaseId, 10, 0);
  archR = await call('medicines:archiveInfo', mBonus.id);
  check('bonus-only return 10 ded0: basis 3743 pnl 0',
    Math.round(archR.purchase_value * 100) === 374300 &&
    pr.settlementPnlCents === 0);

  const mPaid = await makeMed('RetPaid39', 60);
  const pPaid = await buy(mPaid, 60, 37.43, 60, 'RP39');
  pr = await purchaseReturn(pPaid.purchaseId, 40, 0);
  archR = await call('medicines:archiveInfo', mPaid.id);
  check('paid return 40 ded0: basis 748.60 loss -1497.20',
    Math.round(archR.purchase_value * 100) === 74860 &&
    pr.settlementPnlCents === -149720);
  const retItem = db.prepare(`SELECT pri.id FROM
    purchase_return_items pri
    JOIN purchase_returns pr2 ON pr2.id = pri.purchase_return_id
    WHERE pr2.purchase_id = ?`).get(pPaid.purchaseId);
  const rev = await call('purchases:reverseReturn', {
    returnId: pr.returnId,
    items: [{ returnItemId: retItem.id, quantity: 40 }],
    reason: 'المرتجع اتسجل غلط', attempt_key: key('rev') });
  archR = await call('medicines:archiveInfo', mPaid.id);
  check('reversal restores basis 2245.80 and pnl +1497.20',
    Math.round(archR.purchase_value * 100) === 224580 &&
    r2(rev.settlementPnl) === 1497.2);

  console.log('phase197: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
