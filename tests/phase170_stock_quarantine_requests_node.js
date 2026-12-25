'use strict';
// دفعة مخزون/حجر/طلبات 2026-12-25 + حد نواقص افتراضي:
// معالجات حقيقية بأمثلة عددية، لا محاكاة منطق منسوخ.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  } else console.log('ok - ' + name);
}
function expectThrow(name, fn, part) {
  try { fn(); } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase170-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const app = {
  getPath: () => tempDir, setPath: () => {},
  getVersion: () => 'test', isPackaged: true,
  on: () => {}, whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain, BrowserWindow: function () {},
  dialog: {
    showSaveDialog: async () => ({ canceled: true }),
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showMessageBox: async () => ({ response: 0 })
  },
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH =
  path.join(tempDir, 'training-pharmacy-name.txt');
const { buildXlsx, parseXlsx, parseXlsxRows } =
  require(path.join(REPO, 'xlsx.js'));
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const all = (sql, ...args) => db.prepare(sql).all(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-170')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
call('settings:update', { pharmacy_name: 'صيدلية 170' });
const supplierId = call('suppliers:add', { name: 'مورد 170' }).id;
let invSeq = 0;
function buy(medicineId, batchNumber, quantity, extra) {
  invSeq++;
  return call('purchases:complete', {
    supplierId, invoiceNumber: 'P170-' + invSeq,
    paidNow: 0, paymentMethod: 'cash',
    items: [Object.assign({
      medicineId, batchNumber, quantity,
      purchasePrice: 37.43, sellingPrice: 50,
      expiryDate: '2028-06-01'
    }, extra || {})]
  });
}
function addMed(name, extra) {
  return call('medicines:add', Object.assign({
    name, selling_price: 50, min_stock: 5
  }, extra || {})).id;
}

// ===== 2+1+9: توأم بصيغة مختلفة، افتتاحي محجور، بحث باركود
const medA = addMed('MedA170', {
  barcode: '622-100 200', strips_per_box: 3 });
buy(medA, 'B ١٠٠', 10, { expiryDate: '2028-01-01' });
call('purchases:complete', { supplierId, invoiceNumber: 'P170-TWIN',
  paidNow: 0, confirmExpiryConflict: true,
  items: [{ medicineId: medA, batchNumber: 'B100', quantity: 5,
    purchasePrice: 37.43, sellingPrice: 50,
    expiryDate: '2028-06-01' }] });
const batchA1 = one(
  'SELECT * FROM batches WHERE medicine_id=? ORDER BY id', medA);
expectThrow('recall twin B ١٠٠/B100 needs confirm-all',
  () => call('batches:recall',
    { batchId: batchA1.id, reason: 'سحب' }),
  'RECALL_TWINS_CONFIRM');
const recalled = call('batches:recall', {
  batchId: batchA1.id, reason: 'سحب', confirmAllMatching: true });
check('recall covers both spellings 10+5=15',
  recalled.quantity === 15 &&
  one('SELECT COUNT(*) c FROM batches WHERE medicine_id=? ' +
    'AND recalled_at IS NOT NULL', medA).c === 2,
  JSON.stringify(recalled));
expectThrow('receiving b-100 blocked by quarantine',
  () => buy(medA, 'b-100', 3), 'محجور');
const opening = call('purchases:complete', {
  isOpeningStock: true, supplierId: null,
  confirmExpiryConflict: true,
  items: [{
    medicineId: medA, batchNumber: 'B100', quantity: 4,
    purchasePrice: 37.43, sellingPrice: 50,
    expiryDate: '2028-01-01'
  }]
});
const openingBatch = one(
  'SELECT * FROM batches WHERE medicine_id=? ORDER BY id DESC',
  medA);
check('opening recalled batch enters quarantined qty4',
  opening.success && openingBatch.quantity === 4 &&
  !!openingBatch.recalled_at &&
  openingBatch.recall_reason === 'سحب',
  JSON.stringify(openingBatch));
expectThrow('quarantined opening stock does not sell',
  () => call('sales:complete', {
    items: [{ id: medA, quantity: 1, unit: 'box' }],
    paidCash: 50 }),
  'المتاح');
for (const q of ['622100200', '622 100-200', '٦٢٢١٠٠٢٠٠']) {
  const found = call('batches:find', { query: q });
  check('find by barcode spelling ' + q,
    found.length >= 3 &&
    found.every(r => r.medicine_id === medA),
    JSON.stringify(found.map(r => r.id)));
}
// قص البحث معلن
const medT = addMed('TruncMed170');
const insBatch = db.prepare(
  'INSERT INTO batches (medicine_id,batch_number,quantity,' +
  'purchase_price,selling_price,expiry_date) VALUES (?,?,1,10,50,?)');
for (let i = 1; i <= 105; i++) {
  insBatch.run(medT, 'T' + i, '2028-01-01');
}
const trunc = call('batches:find', { query: 'TruncMed170' });
check('find truncates at 100 but announces total 105',
  trunc.length === 100 && trunc[0].total_matching === 105 &&
  trunc[0].truncated === 1,
  trunc.length + '/' + (trunc[0] && trunc[0].total_matching));

// ===== 3: FEFO مختلطة علبة+شريط
const medF = addMed('Fefo170', {
  selling_price: 90, strips_per_box: 3 });
buy(medF, 'EARLY', 1, {
  purchasePrice: 60, sellingPrice: 90, expiryDate: '2027-06-01' });
buy(medF, 'LATE', 10, {
  purchasePrice: 60, sellingPrice: 90, expiryDate: '2028-06-01' });
call('sales:complete', {
  items: [
    { id: medF, quantity: 1, unit: 'box' },
    { id: medF, quantity: 1, unit: 'strip' }
  ],
  paidCash: 120
});
const early = one(
  "SELECT * FROM batches WHERE medicine_id=? AND batch_number='EARLY'",
  medF);
const late = one(
  "SELECT * FROM batches WHERE medicine_id=? AND batch_number='LATE'",
  medF);
const fefoLot = one(
  'SELECT * FROM opened_stock WHERE medicine_id=?', medF);
check('FEFO box from EARLY, strip opens LATE leaving 2 late strips',
  early.quantity === 0 && late.quantity === 9 &&
  fefoLot.source_batch_id === late.id &&
  fefoLot.strips_remaining === 2,
  JSON.stringify({ early: early.quantity, late: late.quantity,
    lot: fefoLot }));

// ===== 4: صلاحيتان داخل الفاتورة / مقفل صفر ومفتوح حي
const medB = addMed('Conflict170');
expectThrow('same batch two expiries inside one invoice',
  () => call('purchases:complete', {
    supplierId, invoiceNumber: 'P170-CONF', paidNow: 0,
    items: [
      { medicineId: medB, batchNumber: 'X1', quantity: 5,
        purchasePrice: 10, sellingPrice: 50,
        expiryDate: '2028-01-01' },
      { medicineId: medB, batchNumber: 'X-1', quantity: 5,
        purchasePrice: 10, sellingPrice: 50,
        expiryDate: '2029-01-01' }
    ] }),
  'داخل الفاتورة نفسها');
const medC = addMed('OpenedConflict170', { strips_per_box: 3 });
buy(medC, 'Y1', 1, { expiryDate: '2028-01-01' });
call('sales:complete', {
  items: [{ id: medC, quantity: 1, unit: 'strip' }] });
const yBatch = one('SELECT * FROM batches WHERE medicine_id=?', medC);
check('sealed zero with opened 2 strips',
  yBatch.quantity === 0 &&
  one('SELECT strips_remaining r FROM opened_stock ' +
    'WHERE source_batch_id=?', yBatch.id).r === 2);
expectThrow('expiry conflict sees opened remainder',
  () => buy(medC, 'Y1', 5, { expiryDate: '2029-01-01' }),
  'BATCH_EXPIRY_CONFLICT');

// ===== 5: دفعة فرط فارغة بوحدة قديمة
const medD = addMed('Unit170', { strips_per_box: 3 });
buy(medD, 'D1', 2);
const dBatch = one('SELECT * FROM batches WHERE medicine_id=?', medD);
const oldLotId = Number(db.prepare(
  'INSERT INTO opened_stock (medicine_id,source_batch_id,' +
  'expiry_date,strips_total,strips_remaining,box_cost_cents,' +
  'tablets_per_strip) VALUES (?,?,?,3,0,3743,NULL)')
  .run(medD, dBatch.id, '2028-06-01').lastInsertRowid);
call('medicines:update', {
  id: medD, name: 'Unit170', selling_price: 50, min_stock: 5,
  strips_per_box: 3, tablets_per_box: 30 });
expectThrow('count surplus cannot revive old-unit lot',
  () => call('inventory:adjust', {
    openedId: oldLotId, countedQuantity: 3,
    expectedSystemQuantity: 0, reason: 'وجدتها' }),
  'وحدة تعريف قديم');
expectThrow('preview also refuses old-unit revival',
  () => call('inventory:previewCount', {
    openedId: oldLotId, countedQuantity: 3 }),
  'وحدة تعريف قديم');
db.prepare('UPDATE opened_stock SET strips_remaining=3 WHERE id=?')
  .run(oldLotId);
call('sales:complete', {
  items: [{ id: medD, quantity: 1, unit: 'tablet' }] });
check('tablet sale ignores old strip lot, opens sealed box',
  one('SELECT strips_remaining r FROM opened_stock WHERE id=?',
    oldLotId).r === 3 &&
  one('SELECT strips_remaining r FROM opened_stock ' +
    'WHERE medicine_id=? AND tablets_per_strip=10', medD).r === 29);

// ===== 6+8: فائض راجع من معدوم + فك حجر بعد إعدام
const medG = addMed('Ghost170', {
  selling_price: 100, strips_per_box: 10 });
buy(medG, 'G1', 1, {
  purchasePrice: 100, sellingPrice: 100 });
call('sales:complete', {
  items: [{ id: medG, quantity: 5, unit: 'strip' }],
  paidCash: 50 });
const gBatch = one('SELECT * FROM batches WHERE medicine_id=?', medG);
const gLot = one('SELECT * FROM opened_stock WHERE medicine_id=?', medG);
call('batches:recall', { batchId: gBatch.id, reason: 'تلف' });
const loss = call('batches:writeDownLoss',
  { batchId: gBatch.id, reason: 'غير قابل للاسترداد' });
check('loss is remaining basis 5000c (sold 5 cost 5000c)',
  loss.lossCents === 5000, JSON.stringify(loss));
call('batches:disposeLoss',
  { batchId: gBatch.id, reason: 'محضر إعدام' });
const adj1 = call('inventory:adjust', {
  openedId: gLot.id, countedQuantity: 2,
  expectedSystemQuantity: 0, reason: 'رجع من المعدوم' });
let lotNow = one('SELECT * FROM opened_stock WHERE id=?', gLot.id);
check('disposed return 2: adjustment 0, total 12, zero 2, basis 0',
  adj1.adjustmentValueCents === 0 &&
  lotNow.strips_total === 12 &&
  lotNow.zero_cost_quantity === 2 &&
  lotNow.box_cost_cents - lotNow.cost_out_cents === 0,
  JSON.stringify(lotNow));
const adj2 = call('inventory:adjust', {
  openedId: gLot.id, countedQuantity: 5,
  expectedSystemQuantity: 2, reason: 'رجع الباقي' });
lotNow = one('SELECT * FROM opened_stock WHERE id=?', gLot.id);
check('disposed return +3: total 15, zero 5, lifetime basis 0',
  adj2.adjustmentValueCents === 0 &&
  lotNow.strips_total === 15 &&
  lotNow.zero_cost_quantity === 5 &&
  lotNow.box_cost_cents - lotNow.cost_out_cents === 0,
  JSON.stringify(lotNow));
expectThrow('allowance exhausted: 6th strip exceeds physical cap',
  () => call('inventory:adjust', {
    openedId: gLot.id, countedQuantity: 6,
    expectedSystemQuantity: 5, reason: 'زيادة' }),
  'أكبر مما يمكن');
expectThrow('unrecall after disposal blocked by precedent',
  () => call('batches:unrecall',
    { batchId: gBatch.id, reason: 'غلطة' }),
  'سابقة خسارة تلف مثبت');
const gFound = call('batches:find', { query: 'Ghost170' });
check('find shows disposed precedent',
  gFound.length === 1 && !!gFound[0].disposed_loss_id &&
  !!gFound[0].disposed_at, JSON.stringify(gFound));
// أساس باقٍ مقيّم لا يتضخم برجوع معدوم من دفعة أخرى
const medH = addMed('GhostBasis170', { strips_per_box: 10, selling_price: 100 });
buy(medH, 'H1', 2, { purchasePrice: 100, sellingPrice: 100 });
const hBatch = one('SELECT * FROM batches WHERE medicine_id=?', medH);
const hLotId = Number(db.prepare(
  'INSERT INTO opened_stock (medicine_id,source_batch_id,' +
  'expiry_date,strips_total,strips_remaining,box_cost_cents,' +
  'cost_out_cents) VALUES (?,?,?,10,2,10000,8000)')
  .run(medH, hBatch.id, '2028-06-01').lastInsertRowid);
db.prepare(
  'INSERT INTO inventory_losses (medicine_id,batch_id,quantity,' +
  'opened_quantity,loss_cents,reason,disposed_at) ' +
  'VALUES (?,?,0,3,3000,?,CURRENT_TIMESTAMP)')
  .run(medH, hBatch.id, 'تلف');
const adjH = call('inventory:adjust', {
  openedId: hLotId, countedQuantity: 5,
  expectedSystemQuantity: 2, reason: 'رجع معدوم' });
const hLot = one('SELECT * FROM opened_stock WHERE id=?', hLotId);
check('valued basis stays 2000c after disposed return 3',
  adjH.adjustmentValueCents === 0 &&
  hLot.strips_total === 13 && hLot.zero_cost_quantity === 3 &&
  hLot.box_cost_cents - hLot.cost_out_cents === 2000,
  JSON.stringify(hLot));

// ===== 7: تتبع مقفل+فرط وعملاء
const cust = call('customers:add',
  { name: 'عميل 170', phone: '01001700001' }).id;
const medTr = addMed('Trace170', { strips_per_box: 3 });
buy(medTr, 'TR1', 10);
call('sales:complete', {
  items: [
    { id: medTr, quantity: 1, unit: 'box' },
    { id: medTr, quantity: 2, unit: 'strip' }
  ],
  customerId: cust });
const trBatch = one(
  'SELECT * FROM batches WHERE medicine_id=?', medTr);
const trace = call('batches:trace', { batchId: trBatch.id });
check('trace sold 1 box + 2 strips, customer invoice both',
  trace.soldQuantity === 1 && trace.soldOpenedQuantity === 2 &&
  trace.netSoldOpenedQuantity === 2 &&
  trace.customerInvoices.length === 1 &&
  trace.customerInvoices[0].quantity === 1 &&
  trace.customerInvoices[0].opened_quantity === 2 &&
  trace.customerInvoices[0].customer_phone === '01001700001',
  JSON.stringify(trace));

// ===== 10+11: طلبات
const medR = addMed('OldName170');
const reqId = call('requests:add', {
  customerName: 'طالب', phone: '01001700002',
  medicineId: medR, quantity: 5 }).id;
call('medicines:update', {
  id: medR, name: 'NewName170', selling_price: 50, min_stock: 5 });
const reqListed = call('requests:list', { status: 'pending' })
  .find(r => r.id === reqId);
check('request shows current medicine name, snapshot kept',
  reqListed.medicine_name === 'NewName170' &&
  reqListed.medicine_name_snapshot === 'OldName170',
  JSON.stringify(reqListed));
call('requests:setStatus', {
  id: reqId, status: 'fulfilled', deliveredQuantity: 2,
  attempt_key: 'phase170-partial' });
call('requests:setStatus', {
  id: reqId, status: 'fulfilled', deliveredQuantity: 3,
  attempt_key: 'phase170-final' });
call('requests:setStatus', {
  id: reqId, status: 'pending', attempt_key: 'phase170-reopen' });
const reqRow = one(
  'SELECT * FROM customer_requests WHERE id=?', reqId);
check('reopen after partial+final keeps delivered 2, remaining 3',
  reqRow.status === 'pending' && reqRow.quantity === 3 &&
  reqRow.delivered_quantity === 2 &&
  reqRow.original_quantity === 5,
  JSON.stringify(reqRow));
const dash1 = call('requests:add', {
  customerName: 'بلا رقم 1', phone: '---',
  medicineId: medR, quantity: 1 });
const dash2 = call('requests:add', {
  customerName: 'بلا رقم 2', phone: '---',
  medicineId: medR, quantity: 1 });
check('phone without digits makes no false duplicate warning',
  !!dash1.id && !!dash2.id);
check('sell-now selects by medicine_id in UI',
  INDEX_HTML.includes('select.value = String(request.medicine_id)') &&
  !INDEX_HTML.includes('search.value = request.medicine_name'));

// ===== 12: بونص واصل منفصلًا
const medBonus = addMed('Bonus170');
const bonusBuy = call('purchases:complete', {
  supplierId, invoiceNumber: 'P170-BONUS', paidNow: 0,
  paymentMethod: 'cash',
  items: [{
    medicineId: medBonus, batchNumber: 'BON1', quantity: 0,
    bonusQuantity: 10, purchasePrice: 37.43, sellingPrice: 50,
    expiryDate: '2028-06-01'
  }] });
const bonusBatch = one(
  'SELECT * FROM batches WHERE medicine_id=?', medBonus);
check('separate bonus: total 0, due 0, qty 10 zero-cost pool 0',
  bonusBuy.total === 0 && bonusBuy.due === 0 &&
  bonusBatch.quantity === 10 &&
  bonusBatch.zero_cost_quantity === 10 &&
  bonusBatch.cost_pool_cents === 0,
  JSON.stringify({ bonusBuy, bonusBatch }));
const bonusSale = call('sales:complete', {
  items: [{ id: medBonus, quantity: 1, unit: 'box' }],
  paidCash: 50 });
check('bonus box sells at zero cost',
  one('SELECT unit_cost FROM sale_items WHERE sale_id=?',
    bonusSale.saleId).unit_cost === 0);

// ===== حد نواقص افتراضي أول استلام
// بذرة بإدخال مباشر تحاكي صنف دليل مستورد بلا تدقيق
// medicine_add ولا صفر صريح من المالك، فيفرض أول
// استلام حد النواقص الافتراضي.
const medMin = Number(db.prepare(
  "INSERT INTO medicines (name, selling_price, min_stock) " +
  "VALUES ('MinStock170', 50, 0)").run().lastInsertRowid);
const minBuy1 = buy(medMin, 'M1', 100);
check('first receipt 100 sets min_stock 25',
  one('SELECT min_stock FROM medicines WHERE id=?', medMin)
    .min_stock === 25 &&
  minBuy1.minStockDefaults.length === 1 &&
  minBuy1.minStockDefaults[0].minStock === 25,
  JSON.stringify(minBuy1.minStockDefaults));
buy(medMin, 'M2', 100);
check('second receipt does not change min_stock',
  one('SELECT min_stock FROM medicines WHERE id=?', medMin)
    .min_stock === 25);
call('medicines:update', {
  id: medMin, name: 'MinStock170', selling_price: 50,
  min_stock: 7 });
buy(medMin, 'M3', 100);
check('owner min_stock 7 survives later receipts',
  one('SELECT min_stock FROM medicines WHERE id=?', medMin)
    .min_stock === 7);
const medZero = addMed('OwnerZero170', { min_stock: 10 });
call('medicines:update', {
  id: medZero, name: 'OwnerZero170', selling_price: 50,
  min_stock: 0 });
buy(medZero, 'Z1', 100);
check('owner intentional zero before first receipt respected',
  one('SELECT min_stock FROM medicines WHERE id=?', medZero)
    .min_stock === 0);

// ===== 11: إعادة استيراد كبيرة بلا تجميد مربع
const importRows = [];
for (let i = 0; i < 4000; i++) {
  importRows.push({
    name: 'Import170 Med ' + i,
    arabic_name: 'دواء استيراد ' + i,
    barcode: '622170' + String(i).padStart(6, '0'),
    selling_price: 50, min_stock: 0
  });
}
const firstImport = call('medicines:import', importRows);
const t0 = Date.now();
const reimport = call('medicines:import', importRows);
const elapsed = Date.now() - t0;
check('reimport 4000 all skipped, indexed (elapsed ' + elapsed + 'ms)',
  firstImport.inserted === 4000 && reimport.inserted === 0 &&
  reimport.skipped === 4000 && elapsed < 5000,
  JSON.stringify({ first: firstImport.inserted,
    re: reimport.inserted, skipped: reimport.skipped, elapsed }));

console.log('phase170: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
