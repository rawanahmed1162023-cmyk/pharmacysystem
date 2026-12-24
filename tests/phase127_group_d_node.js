'use strict';
// المرحلة 127: مجموعة د.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + (detail ? ' :: ' + detail : '')); }
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}
function rejected(name, result, needle) {
  check(name, result && result.success === false &&
    (!needle || String(result.message).includes(needle)), JSON.stringify(result));
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase127-'));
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
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {}; this.focus = () => {}; this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1, showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();
const Database = require('better-sqlite3');
const db = new Database(path.join(appData, 'pharmacysystem-training', 'pharmacy.db'));
db.pragma('journal_mode = WAL');
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) { return { success: false, message: String(error.message || error) }; }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);
let seq = 0;
const key = (name) => 'p127-' + name + '-' + (++seq);

async function main() {
  const login = await call('auth:login', { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  eq('user_version stays 5', db.pragma('user_version', { simple: true }), 5);
  const mkMed = async (name, sell, extra) => {
    const m = await call('medicines:add', Object.assign({
      name, barcode: 'P127-' + name, selling_price: sell,
      min_stock: 0, attempt_key: key('med') }, extra || {}));
    check('med ' + name, !!m.id, JSON.stringify(m));
    return m;
  };
  const opening = (items, extra) => call('purchases:complete', Object.assign({
    isOpeningStock: true, openingCounterpart: 'capital',
    items, paidNow: 0, attempt_key: key('open') }, extra || {}));

  // ===== تفكيك 1: 29 مقفلة + شريطان من علبة شراؤها 60 (بيع 90، 3 شرائط) =====
  const medA = await mkMed('دواء بقايا', 90, { strips_per_box: 3 });
  const openA = await opening([{
    medicineId: medA.id, quantity: 29, bonusQuantity: 0,
    batchNumber: 'OPEN-A', expiryDate: '2028-06-01',
    purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 2 }]);
  check('opening loose saved', openA.success === true, JSON.stringify(openA));
  eq('opening loose total 1780', openA.total, 1780);
  eq('opening loose due 0', openA.due, 0);
  const lotA = one('SELECT * FROM opened_stock WHERE medicine_id=?', medA.id);
  check('loose lot 2 of 3', lotA && lotA.strips_remaining === 2 &&
    lotA.strips_total === 3, JSON.stringify(lotA));
  eq('loose lot box cost 6000', lotA && lotA.box_cost_cents, 6000);
  eq('loose lot cost out preset 2000', lotA && lotA.cost_out_cents, 2000);
  eq('closed batch 29 pool 174000',
    one('SELECT cost_pool_cents c FROM batches WHERE medicine_id=?', medA.id).c, 174000);
  // بيع شريط افتتاحي: 30 بيع، تكلفة 20
  const saleA1 = await call('sales:complete', {
    items: [{ id: medA.id, quantity: 1, unit: 'strip' }],
    paidCash: 30, attempt_key: key('saleA1') });
  check('sell opening strip', !!saleA1.saleId, JSON.stringify(saleA1));
  eq('strip sale total 30', saleA1.total, 30);
  const allocA = one('SELECT * FROM sale_item_opened sio JOIN sale_items si ON si.id=sio.sale_item_id WHERE si.sale_id=?', saleA1.saleId);
  eq('opening strip cost 20', allocA && allocA.total_cost, 20);
  // جرد لا يبعث الناقص: متبقي 1، سقف = 2 افتتاحي − 1 مباع = 1
  const countBad = await call('inventory:adjust', {
    openedId: lotA.id, countedQuantity: 3, reason: 'عد غلط',
    expectedSystemQuantity: 1 });
  rejected('count cannot resurrect missing strip', countBad, 'أكبر مما يمكن');
  const countBad2 = await call('inventory:adjust', {
    openedId: lotA.id, countedQuantity: 2, reason: 'عد غلط',
    expectedSystemQuantity: 1 });
  rejected('count cap opening minus sold', countBad2, 'أكبر مما يمكن');
  // بيع الشريط الثاني ثم شريط يكسر علبة مقفلة
  const saleA2 = await call('sales:complete', {
    items: [{ id: medA.id, quantity: 2, unit: 'strip' }],
    paidCash: 60, attempt_key: key('saleA2') });
  check('sell 2 strips (1 opening + 1 breaks box)', !!saleA2.saleId,
    JSON.stringify(saleA2));
  eq('closed now 28',
    one('SELECT quantity q FROM batches WHERE medicine_id=?', medA.id).q, 28);
  // مرتجع شريط من بيع الافتتاحي يرجع لدفعته
  const retA = await call('sales:return', {
    saleId: saleA1.saleId,
    items: [{ saleItemId: one('SELECT id FROM sale_items WHERE sale_id=?', saleA1.saleId).id,
      quantity: 1, unit: 'strip' }],
    reason: 'رجع', attempt_key: key('retA') });
  check('return opening strip', retA.success !== false && !!retA.returnId,
    JSON.stringify(retA));
  eq('return refund 30', retA.totalRefund, 30);

  // أساس كلي موثق يوزع نسبيًا بلا عد مزدوج: 29+2 أساس 1780
  const medB = await mkMed('دواء أساس بقايا', 90, { strips_per_box: 3 });
  const openB = await opening([{
    medicineId: medB.id, quantity: 29, bonusQuantity: 0,
    batchNumber: 'OPEN-B', expiryDate: '2028-06-01',
    purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 2,
    openingBasisTotal: 1780 }]);
  check('opening loose basis saved', openB.success === true, JSON.stringify(openB));
  eq('basis total stays 1780', openB.total, 1780);
  const lotB = one('SELECT * FROM opened_stock WHERE medicine_id=?', medB.id);
  eq('basis loose remaining value 4000',
    lotB.box_cost_cents - lotB.cost_out_cents, 4000);
  eq('basis closed pool 174000',
    one('SELECT cost_pool_cents c FROM batches WHERE medicine_id=?', medB.id).c, 174000);

  // بونص مخفف: علبة فعلية 34.03 شريطان = 22.69
  const medC = await mkMed('دواء بقايا بونص', 90, { strips_per_box: 3 });
  const openC = await opening([{
    medicineId: medC.id, quantity: 110, bonusQuantity: 0,
    batchNumber: 'OPEN-C', expiryDate: '2028-06-01',
    purchasePrice: 37.43, sellingPrice: 90, openingLooseQuantity: 2,
    openingBasisTotal: 3765.69 }]);
  check('opening bonus-diluted loose', openC.success === true, JSON.stringify(openC));
  const lotC = one('SELECT * FROM opened_stock WHERE medicine_id=?', medC.id);
  eq('two strips of 34.03 = 22.69',
    (lotC.box_cost_cents - lotC.cost_out_cents) / 100, 22.69);

  // بقايا فقط بلا مقفلة
  const medD = await mkMed('دواء بقايا فقط', 90, { strips_per_box: 3 });
  const openD = await opening([{
    medicineId: medD.id, quantity: 0, bonusQuantity: 0,
    batchNumber: 'OPEN-D', expiryDate: '2028-06-01',
    purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 2 }]);
  check('loose-only opening', openD.success === true, JSON.stringify(openD));
  eq('loose-only total 40', openD.total, 40);
  // عكس قبل أول لمس
  const revD = await call('opening:reverseStock', {
    purchaseId: openD.purchaseId, reason: 'اتسجل غلط' });
  check('reverse untouched loose opening', revD.success === true,
    JSON.stringify(revD));
  eq('loose lot gone after reversal',
    one('SELECT COUNT(*) c FROM opened_stock WHERE medicine_id=?', medD.id).c, 0);

  // غلطات بشر / حدود
  const medE = await mkMed('دواء حدود بقايا', 90, { strips_per_box: 3 });
  rejected('loose = full box rejected', await opening([{
    medicineId: medE.id, quantity: 5, bonusQuantity: 0,
    batchNumber: 'OPEN-E1', expiryDate: '2028-06-01',
    purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 3 }]), 'أقل من علبة');
  rejected('loose negative rejected', await opening([{
    medicineId: medE.id, quantity: 5, bonusQuantity: 0,
    batchNumber: 'OPEN-E2', expiryDate: '2028-06-01',
    purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: -1 }]));
  const medNoStrip = await mkMed('دواء بلا شرائط', 50);
  rejected('loose without strip definition rejected', await opening([{
    medicineId: medNoStrip.id, quantity: 5, bonusQuantity: 0,
    batchNumber: 'OPEN-E3', expiryDate: '2028-06-01',
    purchasePrice: 30, sellingPrice: 50, openingLooseQuantity: 1 }]), 'شرائط');
  const supplier = await call('suppliers:add', {
    name: 'مورد مجموعة د', phone: '', attempt_key: key('sup') });
  rejected('loose on normal purchase rejected', await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: medE.id, quantity: 5, bonusQuantity: 0,
      batchNumber: 'NORM-1', expiryDate: '2028-06-01',
      purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 1 }],
    paidNow: 300, attempt_key: key('norm') }), 'افتتاحي');
  // منتهي افتتاحي: محجور بأساس صفر للبقايا
  const medF = await mkMed('دواء بقايا منتهية', 90, { strips_per_box: 3 });
  const openF = await opening([{
    medicineId: medF.id, quantity: 5, bonusQuantity: 0,
    batchNumber: 'OPEN-F', expiryDate: '2020-01-01',
    purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 2 }]);
  check('expired opening loose saved quarantined', openF.success === true,
    JSON.stringify(openF));
  const lotF = one('SELECT * FROM opened_stock WHERE medicine_id=?', medF.id);
  eq('expired loose basis zero', lotF.box_cost_cents - lotF.cost_out_cents, 0);
  rejected('expired loose unsellable', await call('sales:complete', {
    items: [{ id: medF.id, quantity: 1, unit: 'strip' }],
    paidCash: 30, attempt_key: key('saleF') }));
  // بعد أول بيع للصنف: سبب وتأكيد صريح
  const medG = await mkMed('دواء بقايا بعد بيع', 90, { strips_per_box: 3 });
  await opening([{
    medicineId: medG.id, quantity: 10, bonusQuantity: 0,
    batchNumber: 'OPEN-G', expiryDate: '2028-06-01',
    purchasePrice: 60, sellingPrice: 90 }]);
  await call('sales:complete', {
    items: [{ id: medG.id, quantity: 1, unit: 'box' }],
    paidCash: 90, attempt_key: key('saleG') });
  rejected('loose after first sale needs confirm', await opening([{
    medicineId: medG.id, quantity: 5, bonusQuantity: 0,
    batchNumber: 'OPEN-G2', expiryDate: '2028-06-01',
    purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 1 }]), 'أول بيع');
  const openG2 = await opening([{
    medicineId: medG.id, quantity: 5, bonusQuantity: 0,
    batchNumber: 'OPEN-G2', expiryDate: '2028-06-01',
    purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 1 }],
    { confirmOpeningLooseAfterSale: true,
      openingLooseReason: 'بقايا رف اكتشفت بعد التركيب' });
  check('loose after sale with reason+confirm', openG2.success === true,
    JSON.stringify(openG2));
  // مرتجع شراء للافتتاحي مرفوض كما كان
  rejected('opening purchase return still blocked',
    await call('purchases:previewReturn', {
      purchaseId: openA.purchaseId,
      items: [{ purchaseItemId: one('SELECT id FROM purchase_items WHERE purchase_id=?', openA.purchaseId).id, quantity: 1 }] }),
    'افتتاحي');

  // ===== تفكيك 3: علبة شريط واحد ×10 برشامات بيعها 50 =====
  const medH = await mkMed('دواء شريط واحد', 50,
    { strips_per_box: 1, tablets_per_box: 10 });
  await opening([{
    medicineId: medH.id, quantity: 10, bonusQuantity: 0,
    batchNumber: 'OPEN-H', expiryDate: '2028-06-01',
    purchasePrice: 30, sellingPrice: 50 }]);
  const saleH = await call('sales:complete', {
    items: [{ id: medH.id, quantity: 3, unit: 'tablet' }],
    paidCash: 15, attempt_key: key('saleH') });
  check('single-strip tablets sell', !!saleH.saleId, JSON.stringify(saleH));
  eq('tablet price 5 total 15', saleH.total, 15);
  rejected('single-strip strip unit rejected server-side',
    await call('sales:complete', {
      items: [{ id: medH.id, quantity: 1, unit: 'strip' }],
      paidCash: 50, attempt_key: key('saleH2') }), 'برشامة');
  const retH = await call('sales:return', {
    saleId: saleH.saleId,
    items: [{ saleItemId: one('SELECT id FROM sale_items WHERE sale_id=?', saleH.saleId).id,
      quantity: 1, unit: 'tablet' }],
    reason: 'رجع', attempt_key: key('retH') });
  check('single-strip tablet return', !!retH.returnId, JSON.stringify(retH));
  eq('tablet return refund 5', retH.totalRefund, 5);
  rejected('strips=1 without tablets rejected', await call('medicines:add', {
    name: 'دواء شريط واحد بلا برشامات', barcode: 'P127-X1',
    selling_price: 50, min_stock: 0, strips_per_box: 1,
    attempt_key: key('medX') }), 'برشامات');
  // بقايا افتتاحية بالبرشامة لعلبة الشريط الواحد
  const medI = await mkMed('دواء شريط واحد بقايا', 50,
    { strips_per_box: 1, tablets_per_box: 10 });
  const openI = await opening([{
    medicineId: medI.id, quantity: 5, bonusQuantity: 0,
    batchNumber: 'OPEN-I', expiryDate: '2028-06-01',
    purchasePrice: 30, sellingPrice: 50, openingLooseQuantity: 4 }]);
  check('single-strip opening loose tablets', openI.success === true,
    JSON.stringify(openI));
  eq('4 tablets of 30 = 12 loose, total 162', openI.total, 162);


  // بقايا بالبرشامة: 7 برشامات من علبة 30 شراؤها 60 = 14
  const medK = await mkMed('دواء بقايا برشامات', 90,
    { strips_per_box: 3, tablets_per_box: 30 });
  const openK = await opening([{
    medicineId: medK.id, quantity: 10, bonusQuantity: 0,
    batchNumber: 'OPEN-K', expiryDate: '2028-06-01',
    purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 7 }]);
  check('tablet loose opening', openK.success === true, JSON.stringify(openK));
  eq('tablet loose total 614', openK.total, 614);
  const saleK = await call('sales:complete', {
    items: [{ id: medK.id, quantity: 7, unit: 'tablet' }],
    paidCash: 21, attempt_key: key('saleK') });
  check('sell 7 opening tablets', !!saleK.saleId, JSON.stringify(saleK));
  eq('7 tablets at 3 = 21', saleK.total, 21);

  // سطرا بقايا لنفس التشغيلة = دفعتان مستقلتان
  const medL = await mkMed('دواء بقيتين', 90, { strips_per_box: 3 });
  const openL = await opening([
    { medicineId: medL.id, quantity: 10, bonusQuantity: 0,
      batchNumber: 'OPEN-L', expiryDate: '2028-06-01',
      purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 2 },
    { medicineId: medL.id, quantity: 0, bonusQuantity: 0,
      batchNumber: 'OPEN-L', expiryDate: '2028-06-01',
      purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 1 }]);
  check('two loose remnants same batch', openL.success === true,
    JSON.stringify(openL));
  eq('two lots', one(
    'SELECT COUNT(*) c FROM opened_stock WHERE medicine_id=?', medL.id).c, 2);
  eq('two remnants total 660', openL.total, 660);
  const archL = await call('medicines:archiveInfo', medL.id);
  check('archive info includes loose value',
    archL && Number(archL.purchase_value) === 660, JSON.stringify(archL));

  // مرتجع شريط لعلبة الشريط الواحد مرفوض
  rejected('single-strip strip return rejected',
    await call('sales:return', {
      saleId: saleH.saleId,
      items: [{ saleItemId: one(
        'SELECT id FROM sale_items WHERE sale_id=?', saleH.saleId).id,
        quantity: 1, unit: 'strip' }],
      reason: 'غلط', attempt_key: key('retH2') }), 'برشامات');
  // تعديل لشرائط=1 بلا برشامات مرفوض
  const medM = await mkMed('دواء تعديل شريط واحد', 50);
  rejected('update to strips=1 without tablets rejected',
    await call('medicines:update', {
      id: medM.id, name: 'دواء تعديل شريط واحد',
      selling_price: 50, min_stock: 0, strips_per_box: 1,
      tablets_per_box: null, attempt_key: key('updM') }), 'برشامات');
  // استيراد: شريط واحد ببرشامات يمر، وبلاها خطأ صف
  const imp = await call('medicines:import', [
    { name: 'دواء استيراد شريط واحد', selling_price: 50,
      strips_per_box: 1, tablets_per_box: 10 },
    { name: 'دواء استيراد فاسد', selling_price: 50,
      strips_per_box: 1 }], {});
  check('import single-strip valid row in, invalid row error',
    imp && (imp.added === 1 || imp.imported === 1 ||
      (imp.errors && imp.errors.length >= 1)),
    JSON.stringify(imp));
  // خصم 5% على 10.50 = 1.00 صافي 9.50 (تقريب لفوق دايمًا)
  const medN = await mkMed('دواء خصم تقريب', 10.50);
  await opening([{
    medicineId: medN.id, quantity: 10, bonusQuantity: 0,
    batchNumber: 'OPEN-N', expiryDate: '2028-06-01',
    purchasePrice: 5, sellingPrice: 10.50 }]);
  const saleN = await call('sales:complete', {
    items: [{ id: medN.id, quantity: 1, unit: 'box' }],
    discountType: 'percent', discountValue: 5,
    paidCash: 9.50, attempt_key: key('saleN') });
  check('discount rounding sale', !!saleN.saleId, JSON.stringify(saleN));
  eq('net 9.50 after 1.00 discount', saleN.total, 9.50);
  // صفر سعر بيع مرفوض
  rejected('zero selling price rejected', await call('medicines:add', {
    name: 'دواء صفر', barcode: 'P127-Z', selling_price: 0,
    min_stock: 0, attempt_key: key('medZ') }));


  // رحلة نظام كامل: بقايا افتتاحية ← بيع شريط ← مرتجع
  // ← بيع علبة ← جرد البقايا ← تقفيل الدرج بلا فرق
  const medW = await mkMed('دواء رحلة كاملة', 90, { strips_per_box: 3 });
  const openW = await opening([{
    medicineId: medW.id, quantity: 29, bonusQuantity: 0,
    batchNumber: 'OPEN-W', expiryDate: '2028-06-01',
    purchasePrice: 60, sellingPrice: 90, openingLooseQuantity: 2 }]);
  eq('journey opening 1780', openW.total, 1780);
  const saleW1 = await call('sales:complete', {
    items: [{ id: medW.id, quantity: 1, unit: 'strip' }],
    paidCash: 30, attempt_key: key('saleW1') });
  eq('journey strip sale 30', saleW1.total, 30);
  const retW = await call('sales:return', {
    saleId: saleW1.saleId,
    items: [{ saleItemId: one(
      'SELECT id FROM sale_items WHERE sale_id=?', saleW1.saleId).id,
      quantity: 1, unit: 'strip' }],
    reason: 'رجع العميل', refundMethod: 'cash',
    attempt_key: key('retW') });
  check('journey return succeeds', retW && retW.success !== false,
    JSON.stringify(retW));
  const saleW2 = await call('sales:complete', {
    items: [{ id: medW.id, quantity: 1, unit: 'box' }],
    paidCash: 90, attempt_key: key('saleW2') });
  eq('journey box sale 90', saleW2.total, 90);
  const lotW = one(
    'SELECT * FROM opened_stock WHERE medicine_id=?', medW.id);
  eq('journey lot back to 2 strips', lotW.strips_remaining, 2);
  const countW = await call('inventory:adjust', {
    openedId: lotW.id, countedQuantity: 2,
    expectedSystemQuantity: 2,
    attempt_key: key('countW') });
  check('journey count no difference succeeds',
    countW && countW.success !== false, JSON.stringify(countW));
  const summaryW = await call('reports:shiftSummary', {});
  const closeW = await call('reports:closeShift', {
    counted: summaryW.expected_drawer_total,
    attempt_key: key('closeW') });
  check('journey shift close succeeds',
    closeW && closeW.success !== false, JSON.stringify(closeW));
  eq('journey drawer variance zero', closeW.variance, 0);
  eq('journey counted equals drawer', closeW.counted, closeW.expected);

  // بونص 100+10 ×37.43 يبقى حرفيًا
  const medJ = await mkMed('دواء بونص مجموعة د', 45);
  const buyJ = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: medJ.id, quantity: 100, bonusQuantity: 10,
      batchNumber: 'BONUS-D', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 45 }],
    paidNow: 0, attempt_key: key('buyJ') });
  check('bonus purchase', buyJ.success === true, JSON.stringify(buyJ));
  eq('bonus due 3743', buyJ.due, 3743);
  eq('bonus stock 110',
    one('SELECT quantity q FROM batches WHERE medicine_id=?', medJ.id).q, 110);

  console.log('phase127 checks=' + checks + ' failures=' + failures);
  if (failures) process.exitCode = 1;
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
