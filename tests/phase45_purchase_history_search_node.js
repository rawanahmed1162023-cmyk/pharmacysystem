'use strict';
// المرحلة 45 (2.14.8): بحث سجل المشتريات بالمورد والرقم والتاريخ.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + (detail ? ' :: ' + detail : '')); }
}
const Database = require('better-sqlite3');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase45-'));
const db = new Database(path.join(tempDir, 't.db'));
db.exec(`
CREATE TABLE suppliers (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE purchases (id INTEGER PRIMARY KEY, supplier_id INTEGER,
  invoice_number TEXT, total REAL, paid_now REAL,
  payment_method TEXT, created_at TEXT);
CREATE TABLE purchase_items (id INTEGER PRIMARY KEY, purchase_id INTEGER);
CREATE TABLE purchase_returns (id INTEGER PRIMARY KEY,
  purchase_id INTEGER, total_refund REAL, due_offset REAL,
  cash_refund REAL, card_refund REAL NOT NULL DEFAULT 0,
  wallet_refund REAL NOT NULL DEFAULT 0,
  instapay_refund REAL NOT NULL DEFAULT 0);
CREATE TABLE supplier_payments (id INTEGER PRIMARY KEY,
  supplier_id INTEGER, amount REAL, payment_method TEXT);
INSERT INTO suppliers VALUES (1,'شركة الأمل للأدوية'),(2,'مخزن النور'),(3,'شركه الشفاء');
`);
const ins = db.prepare(
  'INSERT INTO purchases VALUES (?,?,?,?,NULL,NULL,?)');
const insItem = db.prepare(
  'INSERT INTO purchase_items (purchase_id) VALUES (?)');
// تواريخ محلية صريحة بصيغة UTC المخزنة: منتصف نهار محلي
function stamp(y, m, d) {
  return new Date(y, m - 1, d, 12).toISOString().slice(0, 19).replace('T', ' ');
}
ins.run(1, 1, 'INV-100', 1000, stamp(2026, 12, 1));
ins.run(2, 2, 'INV-200', 2000, stamp(2026, 12, 5));
ins.run(3, 1, 'INV-300', 3000, stamp(2026, 12, 10));
ins.run(4, 3, 'INV-400', 4000, stamp(2026, 11, 20));
[1, 2, 3, 4].forEach(id => insItem.run(id));

const handlers = {};
const ipcMain = { handle: (c, fn) => { handlers[c] = fn; } };
function requirePermission() {}
function requireAnyPermission() {}
function sliceBetween(a, b) {
  const s = INDEX_JS.indexOf(a); if (s < 0) throw new Error(a);
  const e = INDEX_JS.indexOf(b, s + a.length); if (e < 0) throw new Error(b);
  return INDEX_JS.slice(s, e);
}
eval(sliceBetween('function normalizeDirectoryName', 'function loadDrugDirectory') +
     sliceBetween('const SUPPLIER_PAYMENT_METHOD_LABELS',
                  "ipcMain.handle('suppliers:getAll'") +
     sliceBetween("ipcMain.handle('purchases:getAll'",
                  "ipcMain.handle('purchases:getDetails'"));
const getAll = (opts) => handlers['purchases:getAll'](null, opts);

check('all without options', getAll().length === 4);
check('supplier arabic normalized ة/ه + همزة',
  getAll({ search: 'شركه الامل' }).map(r => r.id).join() === '3,1');
check('supplier partial', getAll({ search: 'النور' }).length === 1);
check('invoice number', getAll({ search: 'INV-200' })[0].id === 2);
check('internal id exact', getAll({ search: '4' }).length === 1 &&
  getAll({ search: '4' })[0].id === 4);
check('arabic digits invoice', getAll({ search: 'INV-٣٠٠' }).length === 1);
check('no results', getAll({ search: 'غير موجود' }).length === 0);
check('date range inclusive',
  getAll({ dateFrom: '2026-12-01', dateTo: '2026-12-05' })
    .map(r => r.id).join() === '2,1');
check('date from only',
  getAll({ dateFrom: '2026-12-06' }).map(r => r.id).join() === '3');
check('date to only',
  getAll({ dateTo: '2026-11-30' }).map(r => r.id).join() === '4');
check('search+date combined',
  getAll({ search: 'الأمل', dateFrom: '2026-12-06' }).length === 1);
check('filtered total',
  getAll({ search: 'الأمل' }).reduce((s, r) => s + r.total, 0) === 4000);
check('limit still works', getAll({ limit: 2 }).length === 2);
check('limit after filter',
  getAll({ search: 'الأمل', limit: 1 })[0].id === 3);
check('bad date ignored safely',
  getAll({ dateFrom: 'junk' }).length === 4);

// أداء/حجم كبير: 5000 فاتورة
const bulk = db.transaction(() => {
  for (let i = 0; i < 5000; i++) {
    ins.run(1000 + i, (i % 3) + 1, 'B-' + i, 10, stamp(2026, 1, 1 + (i % 28)));
    insItem.run(1000 + i);
  }
});
bulk();
const t0 = Date.now();
const big = getAll({ search: 'الأمل' });
const elapsed = Date.now() - t0;
check('big search results', big.length > 1600, String(big.length));
check('big search fast <2s', elapsed < 2000, elapsed + 'ms');
console.log('phase45 node: ' + (checks - failures) + '/' + checks +
  ' search5000=' + elapsed + 'ms');
process.exit(failures ? 1 : 0);
