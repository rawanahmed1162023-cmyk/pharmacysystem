// phase17 runtime check: run the REAL seedTrainingData (extracted from
// index.js) against a REAL fresh database (database.js under an
// electron stub) and verify the seeded demo data is fully consistent.
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = process.cwd();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pharma-phase17-'));
const electronStub = { app: { getPath: () => dir } };
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return electronStub;
  return origLoad.call(this, request, ...rest);
};

let failures = 0;
function check(name, cond, extra) {
  if (cond) { console.log('PASS', name); }
  else { failures++; console.log('FAIL', name, extra || ''); }
}

const db = require(path.join(root, 'database.js'));
const indexJs = fs.readFileSync(path.join(root, 'index.js'), 'utf8');

function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('function not found: ' + name);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('unbalanced: ' + name);
}

const factory = new Function(
  'db', 'crypto',
  extractFn(indexJs, 'hashPassword') + '\n' +
  extractFn(indexJs, 'seedTrainingData') + '\nreturn seedTrainingData;'
);
const seed = factory(db, require('crypto'));

seed();
seed(); // idempotency: second call must be a no-op

const one = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);

check('demo owner exists with owner role',
  one("SELECT role FROM users WHERE username = 'demo'").role === 'owner');
check('exactly 2 seeded users', one('SELECT COUNT(*) c FROM users').c === 2);
check('demo password verifies as demo1234', (() => {
  const row = one("SELECT password_hash h FROM users WHERE username = 'demo'");
  const [, saltHex, hashHex] = row.h.split(':');
  const calc = require('crypto').scryptSync('demo1234', Buffer.from(saltHex, 'hex'), 64).toString('hex');
  return calc === hashHex;
})());
check('20 medicines seeded', one('SELECT COUNT(*) c FROM medicines').c === 20);
check('every medicine quantity equals its batches sum',
  all(`SELECT m.id FROM medicines m
       WHERE m.quantity != COALESCE((SELECT SUM(b.quantity) FROM batches b WHERE b.medicine_id = m.id), 0)`).length === 0);
check('no negative batch quantity',
  one('SELECT COUNT(*) c FROM batches WHERE quantity < 0').c === 0);
check('11 historical sales', one('SELECT COUNT(*) c FROM sales').c === 11);
check('every sale total equals lines minus discount',
  all(`SELECT s.id FROM sales s WHERE ABS(s.total - (
         SELECT COALESCE(SUM(line_total), 0) FROM sale_items WHERE sale_id = s.id) + s.discount) > 0.001`).length === 0);
check('every sale payments sum to its total',
  all('SELECT id FROM sales WHERE ABS(paid_cash + paid_card + deferred_amount - total) > 0.001').length === 0);
check('allocations sum to sold quantities per item',
  all(`SELECT si.id FROM sale_items si WHERE si.quantity != (
         SELECT COALESCE(SUM(quantity), 0) FROM sale_item_batches WHERE sale_item_id = si.id)`).length === 0);
check('cashbox sale-in equals total paid cash',
  Math.abs(one("SELECT COALESCE(SUM(amount),0) v FROM cashbox_transactions WHERE source = 'sale' AND direction = 'in'").v
    - one('SELECT COALESCE(SUM(paid_cash),0) v FROM sales').v) < 0.001);
check('seeded expense has matching cashbox out',
  one("SELECT COUNT(*) c FROM cashbox_transactions WHERE source = 'expense' AND direction = 'out' AND amount = 150").c === 1);
check('customer 1 deferred balance is 94',
  Math.abs(one('SELECT COALESCE(SUM(deferred_amount),0) v FROM sales WHERE customer_id = 1').v - 94) < 0.001);
check('customer 2 deferred balance is 52',
  Math.abs(one('SELECT COALESCE(SUM(deferred_amount),0) v FROM sales WHERE customer_id = 2').v - 52) < 0.001);
check('pharmacy name is the demo name',
  (one("SELECT value v FROM settings WHERE key = 'pharmacy_name'") || {}).v === 'صيدلية النور — وضع التدريب');
check('2 customer requests seeded',
  one('SELECT COUNT(*) c FROM customer_requests').c === 2);
check('an expired demo batch exists',
  one("SELECT COUNT(*) c FROM batches WHERE expiry_date < date('now')").c >= 1);
check('integrity_check ok', db.pragma('integrity_check', { simple: true }) === 'ok');
check('foreign keys clean', db.pragma('foreign_key_check').length === 0);

db.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(failures === 0 ? 'ALL SEED CHECKS PASSED' : failures + ' SEED CHECKS FAILED');
process.exit(failures === 0 ? 0 : 1);
