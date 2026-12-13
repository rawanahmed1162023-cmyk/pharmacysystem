'use strict';
// المرحلة 51 (2.14.11): علاج بيانات قديمة برصيد عميل سالب.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + ' :: ' + detail); }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase51-legacy-'));
const electronStub = { app: { getPath: () => tempDir } };
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
let db = require(path.join(REPO, 'database.js'));
const customerId = Number(db.prepare(
  "INSERT INTO customers (name) VALUES ('عميل قديم')").run().lastInsertRowid);
const saleId = Number(db.prepare(`
  INSERT INTO sales (total, discount, paid_cash, paid_card,
    customer_id, deferred_amount)
  VALUES (500, 0, 0, 0, ?, 500)`).run(customerId).lastInsertRowid);
db.prepare(
  'INSERT INTO customer_payments (customer_id, amount) VALUES (?, 500)'
).run(customerId);
const returnId = Number(db.prepare(`
  INSERT INTO sale_returns (sale_id, total_refund, reason,
    cash_refund, card_refund, deferred_credit, created_at)
  VALUES (?, 300, 'مرتجع قديم', 0, 0, 300, '2026-01-01 10:00:00')`)
  .run(saleId).lastInsertRowid);
db.close();
delete require.cache[require.resolve(path.join(REPO, 'database.js'))];
db = require(path.join(REPO, 'database.js'));
const row = db.prepare(
  'SELECT cash_refund, deferred_credit FROM sale_returns WHERE id = ?'
).get(returnId);
check('legacy excess reclassified to cash',
  row.cash_refund === 300 && row.deferred_credit === 0,
  JSON.stringify(row));
const cashbox = db.prepare(`
  SELECT amount, created_at FROM cashbox_transactions
  WHERE source = 'sale_return' AND reference_id = ?`).get(returnId);
check('legacy cashbox out at return date',
  cashbox && cashbox.amount === 300 &&
  cashbox.created_at === '2026-01-01 10:00:00',
  JSON.stringify(cashbox));
const balance = db.prepare(`
  SELECT (SELECT SUM(deferred_amount) FROM sales WHERE customer_id = ?)
  - (SELECT SUM(amount) FROM customer_payments WHERE customer_id = ?)
  - (SELECT SUM(sr.deferred_credit) FROM sale_returns sr
     JOIN sales s ON s.id = sr.sale_id WHERE s.customer_id = ?) AS b`
).get(customerId, customerId, customerId).b;
check('legacy balance back to zero', balance === 0, balance);
db.close();
delete require.cache[require.resolve(path.join(REPO, 'database.js'))];
db = require(path.join(REPO, 'database.js'));
check('healing idempotent on second open',
  db.prepare('SELECT COUNT(*) AS c FROM cashbox_transactions').get().c === 1);
db.close();
console.log('phase51 legacy: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
