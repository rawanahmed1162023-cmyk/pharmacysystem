'use strict';
// المرحلة 111 (داخل 2.19.28): دفعة الشاشة الرئيسية 1-4.
// معالجات حقيقية من index.js على قاعدة database.js
// الحقيقية: صافي مبيعات/مشتريات اليوم يطابق تقرير
// الربح بالقرش، وسالب بلا أرضية صفر.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase111-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 })
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.28-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain,
  BrowserWindow: function () {},
  dialog,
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
const { buildXlsx, parseXlsx, parseXlsxRows, buildZip } =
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

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-111')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', startedAt: new Date().toISOString()
});

const medId = Number(db.prepare(`
  INSERT INTO medicines (name, selling_price)
  VALUES ('دواء الرئيسية', 100)`).run().lastInsertRowid);
const stamp = (daysAgo) => new Date(
  Date.now() - daysAgo * 86400000
).toISOString().slice(0, 19).replace('T', ' ');
const today = stamp(0);
const old = stamp(3);

function addSale(createdAt, lineTotal, discount) {
  const saleId = Number(db.prepare(`
    INSERT INTO sales (total, discount, created_at)
    VALUES (?, ?, ?)`).run(
    lineTotal - discount, discount, createdAt).lastInsertRowid);
  const itemId = Number(db.prepare(`
    INSERT INTO sale_items
      (sale_id, medicine_id, medicine_name, quantity,
       unit_price, line_total)
    VALUES (?, ?, 'دواء الرئيسية', 1, ?, ?)`)
    .run(saleId, medId, lineTotal, lineTotal).lastInsertRowid);
  return { saleId, itemId };
}
function addSaleReturn(sale, createdAt, lineTotal) {
  const returnId = Number(db.prepare(`
    INSERT INTO sale_returns (sale_id, total_refund, created_at)
    VALUES (?, ?, ?)`).run(
    sale.saleId, lineTotal, createdAt).lastInsertRowid);
  db.prepare(`
    INSERT INTO sale_return_items
      (sale_return_id, sale_item_id, quantity, unit_price,
       line_total)
    VALUES (?, ?, 1, ?, ?)`)
    .run(returnId, sale.itemId, lineTotal, lineTotal);
}
function addPurchase(createdAt, total) {
  return Number(db.prepare(`
    INSERT INTO purchases (total, created_at) VALUES (?, ?)`)
    .run(total, createdAt).lastInsertRowid);
}
function addPurchaseReturn(purchaseId, createdAt, totalRefund) {
  db.prepare(`
    INSERT INTO purchase_returns
      (purchase_id, total_refund, created_at)
    VALUES (?, ?, ?)`).run(purchaseId, totalRefund, createdAt);
}

// قديم خارج اليوم: لا يدخل صافي اليوم ولا تقرير اليوم.
const oldSale = addSale(old, 7777, 0);
addSaleReturn(oldSale, old, 1111);
const oldPurchase = addPurchase(old, 6666);
addPurchaseReturn(oldPurchase, old, 2222);

// مثال الجولة: بيع بنود 12,000 بخصم 500 ومرتجع
// اليوم 3,000 ← صافي 8,500 في الرئيسية والتقرير.
const sale = addSale(today, 12000, 500);
addSaleReturn(sale, today, 3000);
// شراء 50,000 ومرتجع شراء اليوم 8,000 ← 42,000.
const purchase = addPurchase(today, 50000);
addPurchaseReturn(purchase, today, 8000);

let home = call('reports:getHomeSummary');
let profit = call('reports:getProfit', 'today');
check('home sales net 8500', home.today_sales === 8500,
  String(home.today_sales));
check('home sales matches profit today to piaster',
  home.today_sales === Math.round(profit.total_sales * 100) / 100,
  home.today_sales + ' vs ' + profit.total_sales);
check('home purchases net 42000', home.today_purchases === 42000,
  String(home.today_purchases));

// مرتجع اليوم من بيع أمس أكبر من بيع اليوم: سالب
// يُعرض سالبًا بلا أرضية صفر، ويطابق التقرير.
addSaleReturn(oldSale, today, 10000);
addPurchaseReturn(oldPurchase, today, 50000);
home = call('reports:getHomeSummary');
profit = call('reports:getProfit', 'today');
check('home sales negative -1500 no zero floor',
  home.today_sales === -1500, String(home.today_sales));
check('negative home sales matches profit',
  home.today_sales === Math.round(profit.total_sales * 100) / 100,
  home.today_sales + ' vs ' + profit.total_sales);
check('home purchases negative -8000 no zero floor',
  home.today_purchases === -8000, String(home.today_purchases));

console.log('phase111_home_node: ' +
  (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
