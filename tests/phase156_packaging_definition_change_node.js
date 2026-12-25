'use strict';
// المرحلة 156: تغيير عدد الأقراص/الشرائط بعد مخزون وحركات
// (جولة 2026-12-24 21:16) بأرقام مستقلة: شراء 100 علبة
// (90 صلاحية أقرب + 10) ×37.43 بيع 60، تعريف 3 شرائط/30
// برشامة (شريط20، برشامة2)؛ بيع 10 علب+4 شرائط+25 برشامة
// =730، مخزون 87 علبة+25 برشامة مفتوحة، FEFO أ=77 ب=10؛
// تغيير/إلغاء التعريف مرفوض والمخزون قائم بلا أثر؛ مرتجع
// 5 برشامات=10؛ مجمل ربح الرحلة 270.84. استيراد بتعريف
// مختلف 2/20 يُتخطى ويُبلَّغ (لا صمت) وبلا أعمدة تعريف
// لا تنبيه كاذب. تعريف أول مرة فوق مخزون مسموح ومرتجع
// شريطه 20. صفر مخزون مع مبيعات غير مرتجعة مجمّد حاليًا
// (قرار أحمد محجوز في تقرير الجولة).
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = process.env.BERSHAMA_REPO ||
  path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  } else console.log('ok - ' + name);
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 0.005,
    'expected ' + expected + ' got ' + actual);
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase156-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const backupPath = path.join(tempDir, 'journey-backup.db');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => '2.19.37-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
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
    showSaveDialog: async () => ({ canceled: false, filePath: backupPath }),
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
const dbPath = path.join(appData, 'pharmacysystem-training', 'pharmacy.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) {
    return { success: false,
      message: String(error && error.message ? error.message : error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
const drawer = () => one(
  "SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount " +
  "ELSE -amount END),0) AS v FROM cashbox_transactions").v;
let seq = 0;
const key = (n) => 'p156-' + n + '-' + (++seq);
async function main() {
  db.exec('DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;');
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  await call('treasury:addManual', { direction: 'in', amount: 100000,
    notes: 'عهدة اختبار 156', attempt_key: key('float') });
  const profit0 = await call('reports:getProfit', 'all');
  const drawer0 = drawer();
  const sup = await call('suppliers:add',
    { name: 'مورد 156', attempt_key: key('sup') });
  const med = await call('medicines:add', {
    name: 'دواء تعريف 156', barcode: 'P156-1', selling_price: 60,
    min_stock: 0, strips_per_box: 3, tablets_per_box: 30,
    attempt_key: key('med') });
  check('medicine 3/30 created', !!med.id, JSON.stringify(med));
  const buy = await call('purchases:complete', {
    supplierId: sup.id, invoiceNumber: 'P156-INV',
    items: [
      { medicineId: med.id, quantity: 90, batchNumber: 'B156A',
        expiryDate: '2027-06-01', purchasePrice: 37.43,
        sellingPrice: 60 },
      { medicineId: med.id, quantity: 10, batchNumber: 'B156B',
        expiryDate: '2028-06-01', purchasePrice: 37.43,
        sellingPrice: 60 }],
    paidNow: 3743, paymentMethod: 'cash', attempt_key: key('buy') });
  check('purchase 100 boxes', buy.success === true, JSON.stringify(buy));
  eq('purchase total 3743', buy.total, 3743);
  const stock = (id) => one(
    'SELECT (SELECT COALESCE(SUM(quantity),0) FROM batches ' +
    'WHERE medicine_id=?) AS boxes, (SELECT COALESCE(' +
    'SUM(strips_remaining),0) FROM opened_stock ' +
    'WHERE medicine_id=?) AS opened, (SELECT strips_per_box ' +
    'FROM medicines WHERE id=?) AS spb, (SELECT tablets_per_box ' +
    'FROM medicines WHERE id=?) AS tpb', id, id, id, id);
  // بيع: 10 علب=600، 4 شرائط (شريط20)=80، 25 برشامة (2)=50
  const s1 = await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }],
    paidCash: 600, attempt_key: key('s1') });
  const s2 = await call('sales:complete', {
    items: [{ id: med.id, quantity: 4, unit: 'strip' }],
    paidCash: 80, attempt_key: key('s2') });
  const s3 = await call('sales:complete', {
    items: [{ id: med.id, quantity: 25, unit: 'tablet' }],
    paidCash: 50, attempt_key: key('s3') });
  eq('box sale 600', s1.total, 600);
  eq('strip sale 80 (strip=20)', s2.total, 80);
  eq('tablet sale 50 (tablet=2)', s3.total, 50);
  let st = stock(med.id);
  check('stock 87 boxes + 25 opened tablets',
    st.boxes === 87 && st.opened === 25, JSON.stringify(st));
  const batchA = one("SELECT quantity q FROM batches WHERE " +
    "medicine_id=? AND batch_number='B156A'", med.id).q;
  const batchB = one("SELECT quantity q FROM batches WHERE " +
    "medicine_id=? AND batch_number='B156B'", med.id).q;
  check('FEFO: A 77, B untouched 10',
    batchA === 77 && batchB === 10, batchA + '/' + batchB);
  const upd = (id, name, bc, extra) => call('medicines:update',
    Object.assign({ id, name, barcode: bc, selling_price: 60,
      min_stock: 0, expected_selling_price: 60 }, extra));
  // محاولات تغيير/إلغاء والمخزون قائم: كلها مرفوضة بلا أثر
  for (const [label, extra] of [
    ['tablets 30->24', { strips_per_box: 3, tablets_per_box: 24 }],
    ['strips 3->2 tablets 20',
      { strips_per_box: 2, tablets_per_box: 20 }],
    ['cancel tablets', { strips_per_box: 3, tablets_per_box: null }],
    ['cancel both',
      { strips_per_box: null, tablets_per_box: null }]]) {
    const r = await upd(med.id, 'دواء تعريف 156', 'P156-1', extra);
    check('change refused with stock: ' + label,
      r.success === false, JSON.stringify(r));
  }
  const refusedMsg = await upd(med.id, 'دواء تعريف 156', 'P156-1',
    { strips_per_box: 2, tablets_per_box: 20 });
  check('refusal message names opened 25 smallest units',
    String(refusedMsg.message).includes('25'),
    refusedMsg.message);
  st = stock(med.id);
  check('definition+stock untouched after refusals',
    st.spb === 3 && st.tpb === 30 && st.boxes === 87 &&
    st.opened === 25, JSON.stringify(st));
  const same = await upd(med.id, 'دواء تعريف 156', 'P156-1',
    { strips_per_box: 3, tablets_per_box: 30 });
  check('same definition save passes', same.success === true,
    JSON.stringify(same));
  // مرتجع 5 برشامات = 10، المفتوح يرجع 30
  const tabItem = one(
    'SELECT id FROM sale_items WHERE sale_id=? AND unit=2', s3.saleId);
  const ret = await call('sales:return', { saleId: s3.saleId,
    items: [{ saleItemId: tabItem.id, quantity: 5, unit: 'tablet' }],
    reason: 'مرتجع 156', attempt_key: key('ret') });
  eq('return 5 tablets refund 10', ret.totalRefund, 10);
  st = stock(med.id);
  check('opened back to 30 tablets', st.opened === 30,
    JSON.stringify(st));
  eq('drawer delta -3743+730-10', drawer() - drawer0, -3023);
  const profit1 = await call('reports:getProfit', 'all');
  eq('gross profit delta 270.84',
    profit1.gross_profit - profit0.gross_profit, 270.84);
  // استيراد بتعريف مختلف: يُتخطى ويُقال، لا يُطبق صامتًا
  const imp = await call('medicines:import', [{
    name: 'دواء تعريف 156', barcode: 'P156-1', selling_price: 60,
    purchase_price: 37.43, strips_per_box: 2, tablets_per_box: 20 }]);
  check('import diff definition skipped',
    imp.inserted === 0 && imp.skipped === 1, JSON.stringify(imp));
  check('import reports definition difference 3/30 vs 2/20',
    imp.definitionDifferenceCount === 1 &&
    imp.definitionDifferences[0].existingStrips === 3 &&
    imp.definitionDifferences[0].existingTablets === 30 &&
    imp.definitionDifferences[0].fileStrips === 2 &&
    imp.definitionDifferences[0].fileTablets === 20,
    JSON.stringify(imp.definitionDifferences));
  st = stock(med.id);
  check('import did not change definition',
    st.spb === 3 && st.tpb === 30, JSON.stringify(st));
  const impNoDef = await call('medicines:import', [{
    name: 'دواء تعريف 156', barcode: 'P156-1', selling_price: 60,
    purchase_price: 37.43 }]);
  check('import without definition columns: no false warning',
    impNoDef.definitionDifferenceCount === 0,
    JSON.stringify(impNoDef.definitionDifferences));
  const impSame = await call('medicines:import', [{
    name: 'دواء تعريف 156', barcode: 'P156-1', selling_price: 60,
    purchase_price: 37.43, strips_per_box: 3, tablets_per_box: 30 }]);
  check('import same definition: no warning',
    impSame.definitionDifferenceCount === 0,
    JSON.stringify(impSame.definitionDifferences));
  // صنف نظيف بلا مخزون/حركات: رايح جاي وإلغاء
  const clean = await call('medicines:add', {
    name: 'نظيف 156', barcode: 'P156-A', selling_price: 60,
    min_stock: 0, strips_per_box: 3, tablets_per_box: 30,
    attempt_key: key('clean') });
  const c1 = await upd(clean.id, 'نظيف 156', 'P156-A',
    { strips_per_box: 2, tablets_per_box: 20 });
  const c2 = await upd(clean.id, 'نظيف 156', 'P156-A',
    { strips_per_box: 3, tablets_per_box: 30 });
  const c3 = await upd(clean.id, 'نظيف 156', 'P156-A',
    { strips_per_box: null, tablets_per_box: null });
  check('clean med change forth/back/cancel',
    c1.success === true && c2.success === true &&
    c3.success === true,
    JSON.stringify([c1, c2, c3]));
  // تعريف أول مرة فوق مخزون ومبيعات علب: مسموح، ومرتجع
  // شريط من بيع علبة سعره المشتق 20 والمفتوح 10 برشامات
  const first = await call('medicines:add', {
    name: 'أول مرة 156', barcode: 'P156-B', selling_price: 60,
    min_stock: 0, attempt_key: key('first') });
  await call('purchases:complete', { supplierId: sup.id,
    items: [{ medicineId: first.id, quantity: 100,
      batchNumber: 'BF156', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 60 }],
    paidNow: 3743, paymentMethod: 'cash', attempt_key: key('buyf') });
  const fsale = await call('sales:complete', {
    items: [{ id: first.id, quantity: 10, unit: 'box' }],
    paidCash: 600, attempt_key: key('fs') });
  const fupd = await upd(first.id, 'أول مرة 156', 'P156-B',
    { strips_per_box: 3, tablets_per_box: 30 });
  check('first-time definition over stock+box sales allowed',
    fupd.success === true, JSON.stringify(fupd));
  const fItem = one('SELECT id FROM sale_items WHERE sale_id=?',
    fsale.saleId);
  const fret = await call('sales:return', { saleId: fsale.saleId,
    items: [{ saleItemId: fItem.id, quantity: 1, unit: 'strip' }],
    reason: 'مرتجع شريط 156', attempt_key: key('fr') });
  eq('strip return of pre-definition box sale = 20',
    fret.totalRefund, 20);
  const fst = stock(first.id);
  check('first-time opened 10 tablets, boxes 90',
    fst.opened === 10 && fst.boxes === 90, JSON.stringify(fst));
  // صفر مخزون مع مبيعات غير مرتجعة: التغيير مجمّد حاليًا
  // (سلوك قائم موثق؛ فكّه قرار أحمد محجوز في تقرير الجولة)
  const gone = await call('medicines:add', {
    name: 'نفد 156', barcode: 'P156-C', selling_price: 60,
    min_stock: 0, strips_per_box: 3, tablets_per_box: 30,
    attempt_key: key('gone') });
  await call('purchases:complete', { supplierId: sup.id,
    items: [{ medicineId: gone.id, quantity: 2,
      batchNumber: 'BG156', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 60 }],
    paidNow: 74.86, paymentMethod: 'cash', attempt_key: key('buyg') });
  await call('sales:complete', {
    items: [{ id: gone.id, quantity: 2, unit: 'box' }],
    paidCash: 120, attempt_key: key('gs') });
  const gupd = await upd(gone.id, 'نفد 156', 'P156-C',
    { strips_per_box: 2, tablets_per_box: 20 });
  check('zero stock + unreturned sales: change frozen (current)',
    gupd.success === false, JSON.stringify(gupd));
  // مرتجع شبحي: علبة شريطين مقفلة رُجعت شريطين فرطًا
  // وسُوّيت دفعة المرتجع بالجرد صفرًا؛ تغيير 2←3 كان
  // سيختلق شريطًا ثالثًا قابلًا لمرتجع ثانٍ من الفاتورة.
  const ghost = await call('medicines:add', {
    name: 'شبحي 156', barcode: 'P156-G', selling_price: 60,
    min_stock: 0, strips_per_box: 2, attempt_key: key('ghost') });
  await call('purchases:complete', { supplierId: sup.id,
    items: [{ medicineId: ghost.id, quantity: 1,
      batchNumber: 'B156G', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 60 }],
    paidNow: 37.43, paymentMethod: 'cash', attempt_key: key('buyg2') });
  const gsale = await call('sales:complete', {
    items: [{ id: ghost.id, quantity: 1, unit: 'box' }],
    paidCash: 60, attempt_key: key('gs2') });
  const gItem = one('SELECT id FROM sale_items WHERE sale_id=?',
    gsale.saleId);
  const gret = await call('sales:return', { saleId: gsale.saleId,
    items: [{ saleItemId: gItem.id, quantity: 2, unit: 'strip' }],
    reason: 'مرتجع كامل فرطي 156', attempt_key: key('gr') });
  eq('ghost: full loose return refund 60', gret.totalRefund, 60);
  const gLot = one('SELECT id, strips_remaining q FROM opened_stock ' +
    'WHERE medicine_id=? AND strips_remaining>0', ghost.id);
  const gCount = await call('inventory:adjust', {
    openedId: gLot.id, countedQuantity: 0,
    expectedSystemQuantity: gLot.q, reason: 'تلف مرتجع 156' });
  check('ghost: return lot counted to zero',
    gCount.success === true, JSON.stringify(gCount));
  const gupd2 = await upd(ghost.id, 'شبحي 156', 'P156-G',
    { strips_per_box: 3 });
  check('ghost: definition change blocked by loose-return history',
    gupd2.success === false &&
    String(gupd2.message).includes('مرتجع'),
    JSON.stringify(gupd2));
  console.log('phase156 checks=' + checks + ' failures=' + failures);
  if (failures) process.exitCode = 1;
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
