'use strict';
// phase167 جولة 2026-12-25 02:28: جرد دفعة مرتجع، تسريب قيمة تلف، مسح سطر مصروفات.
// دفعة سابقة (مورد وعميل)، جرد بعد إعدام صفرية القيمة،
// فواصل أرقام الاستيراد العربية والأوروبية.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase167-'));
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
    getVersion: () => '2.19.45-test',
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
const dbPath = path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db');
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

let seq = 0;
const key = (n) => 'p167-' + n + '-' + (++seq);
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
async function main() {
  const login = await call('auth:login', { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  await call('treasury:addManual', { direction: 'in', amount: 20000, notes: 'عهدة', attempt_key: key('float') });
  const sup = await call('suppliers:add', { name: 'مورد 167', phone: '0100167', attempt_key: key('sup') });

  // 1) دفعة فرط من مرتجع شريط: جرد فوق ما دخلها مرفوض
  const med = await call('medicines:add', { name: 'دواء 167', barcode: 'P167-1', selling_price: 60, min_stock: 0, strips_per_box: 3, attempt_key: key('med') });
  const buy = await call('purchases:complete', { supplierId: sup.id, paidNow: 3743, paymentMethod: 'cash', invoiceNumber: 'INV167', attempt_key: key('buy'),
    items: [{ medicineId: med.id, quantity: 100, bonusQuantity: 0, batchNumber: 'B167', expiryDate: '2028-06-01', purchasePrice: 37.43, sellingPrice: 60 }] });
  check('purchase 100x37.43', buy.success === true, JSON.stringify(buy));
  const sale = await call('sales:complete', { items: [{ id: med.id, quantity: 10, unit: 'box' }], paidCash: 600, attempt_key: key('sale') });
  check('sale 10 boxes', !!sale.saleId, JSON.stringify(sale));
  const item = one('SELECT id FROM sale_items WHERE sale_id=?', sale.saleId);
  const ret = await call('sales:return', { saleId: sale.saleId, items: [{ saleItemId: item.id, quantity: 1, unit: 'strip' }], reason: 'مرتجع شريط 167', attempt_key: key('ret') });
  eq('strip return refund 20', ret.totalRefund, 20);
  const lot = one('SELECT * FROM opened_stock WHERE medicine_id=? AND strips_remaining>0', med.id);
  check('return lot remaining 1 of total 3', lot && lot.strips_remaining === 1 && lot.strips_total === 3, JSON.stringify(lot));
  const count4 = await call('inventory:adjust', { openedId: lot.id, countedQuantity: 4, expectedSystemQuantity: 1, reason: 'جرد 167' });
  check('count 4 on return lot refused', count4.success === false, JSON.stringify(count4));
  const count3 = await call('inventory:adjust', { openedId: lot.id, countedQuantity: 3, expectedSystemQuantity: 1, reason: 'جرد 167' });
  check('count 3 on return lot refused', count3.success === false, JSON.stringify(count3));
  const count2 = await call('inventory:adjust', { openedId: lot.id, countedQuantity: 2, expectedSystemQuantity: 1, reason: 'جرد 167' });
  check('count 2 on return lot refused', count2.success === false, JSON.stringify(count2));
  const lotAfter = one('SELECT * FROM opened_stock WHERE id=?', lot.id);
  check('lot untouched after refused counts', lotAfter.strips_remaining === 1, JSON.stringify(lotAfter));
  // بيع الشريط ثم مرتجعه لنفس الدفعة؟ مرتجع بيع الفرط يعود لدفعته؛ الجرد عند 1 مسموح
  const preview4 = await call('inventory:previewCount', { openedId: lot.id, countedQuantity: 4 });
  check('preview count 4 refused, no phantom value', preview4.success === false, JSON.stringify(preview4));
  const preview1 = await call('inventory:previewCount', { openedId: lot.id, countedQuantity: 1 });
  check('preview count 1 ok value 0', preview1.success !== false && preview1.adjustmentValueCents === 0, JSON.stringify(preview1));
  const count1 = await call('inventory:adjust', { openedId: lot.id, countedQuantity: 1, expectedSystemQuantity: 1, reason: '' });
  check('count 1 (actual) accepted', count1.success === true, JSON.stringify(count1));

  // 2) batches:find لا يسرّب قيمة خسارة التلف
  const med2 = await call('medicines:add', { name: 'دواء تلف 167', barcode: 'P167-2', selling_price: 50, min_stock: 0, attempt_key: key('med2') });
  await call('purchases:complete', { supplierId: sup.id, paidNow: 3743, paymentMethod: 'cash', invoiceNumber: 'INV167B', attempt_key: key('buy2'),
    items: [{ medicineId: med2.id, quantity: 100, bonusQuantity: 0, batchNumber: 'B167B', expiryDate: '2028-06-01', purchasePrice: 37.43, sellingPrice: 50 }] });
  const batch2 = one('SELECT * FROM batches WHERE medicine_id=?', med2.id);
  await call('batches:recall', { batchId: batch2.id, reason: 'تلف' });
  const loss = await call('batches:writeDownLoss', { batchId: batch2.id, reason: 'تلف مثبت' });
  eq('loss 374300', loss.lossCents, 374300);
  const found = await call('batches:find', { query: 'B167B' });
  const row = (Array.isArray(found) ? found : found.batches || []).find(r => r.id === batch2.id);
  check('find returns batch with loss id', !!row && row.inventory_loss_id > 0, JSON.stringify(found));
  check('find does not leak loss cents', !!row && (row.inventory_loss_cents === undefined || row.inventory_loss_cents === null), JSON.stringify(row));

  // 3) مسح أرقام تقرير الربح يمسح سطر المصروفات بالتصنيف
  const clearFn = INDEX_HTML.slice(INDEX_HTML.indexOf('function clearProfitReportNumbers'), INDEX_HTML.indexOf('function clearReportRows'));
  check('clearProfitReportNumbers clears category line', clearFn.includes('reportExpensesByCategory'), clearFn.slice(0, 400));
  check('clearProfitReportNumbers clears lastProfitReport', clearFn.includes('lastProfitReport'), clearFn.slice(0, 400));

  console.log('phase167: ' + (checks - failures) + '/' + checks);
  if (failures) process.exitCode = 1;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
