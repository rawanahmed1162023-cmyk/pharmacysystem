#!/usr/bin/env node
// -*- coding: utf-8 -*-
/*
Phase 8 (final fixes) — Real Node test: refund-split backfill
=============================================================

Runs the REAL production database.js under Node (electron stubbed,
as in tests/phase3b_backup_node.js) and verifies the one-time
backfill of the new sale_returns split columns:

  * A legacy database is prepared whose sale_returns rows predate
    the cash_refund / card_refund / deferred_credit columns (the
    columns are dropped after seeding, recreating the exact
    pre-upgrade state, including a deferred invoice whose three
    partial returns exercise the cumulative rounding).
  * Starting database.js on it must add the columns and fill the
    legacy rows with the OLD cumulative per-invoice formula:
    deferred parts 33.33 / 33.34 / 33.33 (summing to the deferred
    100 exactly), cash = total - deferred, card = 0 — so no
    historical customer balance changes by a cent.
  * A second startup must NOT re-run the backfill (values stay).
  * sales.customer_name must be added by the same startup.

Requires better-sqlite3 (repo node_modules or NODE_PATH); the
Python battery locates it and invokes this script.

Exit code 0 = every check passed, 1 = at least one failure.
*/
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const Database = require('better-sqlite3');

let passed = 0;
let failed = 0;

function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('  PASS  ' + name);
  } else {
    failed += 1;
    console.log('  FAIL  ' + name + (detail ? '  ' + detail : ''));
  }
}

function approx(a, b) {
  return Math.abs(a - b) < 1e-9;
}

// --- Electron stub -------------------------------------------------
const fakeUserData = fs.mkdtempSync(
  path.join(os.tmpdir(), 'pharmacy-phase8-')
);

const electronStub = {
  app: {
    getPath: () => fakeUserData
  }
};

const originalLoad = Module._load;

Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return electronStub;
  }

  return originalLoad.apply(this, arguments);
};

const DATABASE_JS = path.join(__dirname, '..', 'database.js');

function loadDatabase() {
  delete require.cache[require.resolve(DATABASE_JS)];
  return require(DATABASE_JS);
}

// --- 1. Fresh current database, then regress it to legacy shape ----
let db = loadDatabase();
const dbFile = path.join(fakeUserData, 'pharmacy.db');
db.close();

const raw = new Database(dbFile);

const customerId = Number(raw.prepare(
  "INSERT INTO customers (name) VALUES ('عميل قديم')"
).run().lastInsertRowid);

// Deferred invoice: net 300 = 200 cash + 100 deferred.
const saleId = Number(raw.prepare(`
  INSERT INTO sales (total, discount, paid_cash, paid_card,
                     customer_id, deferred_amount)
  VALUES (300, 0, 200, 0, ?, 100)
`).run(customerId).lastInsertRowid);

// Three legacy returns of 100 each (no split columns written).
for (let i = 0; i < 3; i += 1) {
  raw.prepare(
    'INSERT INTO sale_returns (sale_id, total_refund) VALUES (?, 100)'
  ).run(saleId);
}

// Regress the schema: drop the final-fixes columns so the file is
// indistinguishable from a pre-upgrade database.
raw.exec('ALTER TABLE sale_returns DROP COLUMN cash_refund');
raw.exec('ALTER TABLE sale_returns DROP COLUMN card_refund');
raw.exec('ALTER TABLE sale_returns DROP COLUMN deferred_credit');
raw.exec('ALTER TABLE sales DROP COLUMN customer_name');
raw.pragma('wal_checkpoint(TRUNCATE)');
raw.close();

// --- 2. Startup on the legacy file: migration + backfill -----------
db = loadDatabase();

const returnColumns = db.prepare('PRAGMA table_info(sale_returns)')
  .all().map((c) => c.name);

check(
  'startup re-added the three split columns',
  ['cash_refund', 'card_refund', 'deferred_credit']
    .every((name) => returnColumns.includes(name)),
  returnColumns.join(',')
);

const salesColumns = db.prepare('PRAGMA table_info(sales)')
  .all().map((c) => c.name);

check(
  'startup re-added sales.customer_name',
  salesColumns.includes('customer_name')
);

const rows = db.prepare(`
  SELECT total_refund, cash_refund, card_refund, deferred_credit
  FROM sale_returns
  ORDER BY id ASC
`).all();

check(
  'backfilled deferred credits are the cumulative 33.33/33.34/33.33',
  rows.length === 3 &&
    approx(rows[0].deferred_credit, 33.33) &&
    approx(rows[1].deferred_credit, 33.34) &&
    approx(rows[2].deferred_credit, 33.33),
  JSON.stringify(rows)
);

check(
  'backfilled deferred credits sum to the deferred 100 exactly',
  approx(rows.reduce((sum, r) => sum + r.deferred_credit, 0), 100)
);

check(
  'backfilled cash = total - deferred, card = 0, parts sum to total',
  rows.every((r) =>
    approx(r.cash_refund, r.total_refund - r.deferred_credit) &&
    approx(r.card_refund, 0) &&
    approx(
      r.cash_refund + r.card_refund + r.deferred_credit,
      r.total_refund
    )
  ),
  JSON.stringify(rows)
);

// The customer's balance computed the production way (stored
// credits) closes at exactly zero: 100 deferred - 100 credits.
const balance = db.prepare(`
  SELECT
    COALESCE((SELECT SUM(deferred_amount) FROM sales
              WHERE customer_id = ?), 0)
    - COALESCE((SELECT SUM(amount) FROM customer_payments
                WHERE customer_id = ?), 0)
    - COALESCE((SELECT SUM(sr.deferred_credit) FROM sale_returns sr
                JOIN sales s ON s.id = sr.sale_id
                WHERE s.customer_id = ?), 0) AS balance
`).get(customerId, customerId, customerId).balance;

check(
  'customer balance from stored credits closes at exactly 0',
  approx(balance, 0),
  String(balance)
);

db.close();

// --- 3. Second startup: no re-backfill ------------------------------
db = loadDatabase();

const rowsAfter = db.prepare(`
  SELECT total_refund, cash_refund, card_refund, deferred_credit
  FROM sale_returns
  ORDER BY id ASC
`).all();

check(
  'second startup leaves the backfilled values untouched',
  JSON.stringify(rowsAfter) === JSON.stringify(rows),
  JSON.stringify(rowsAfter)
);

db.close();

console.log('');
console.log(
  'TOTAL: ' + (passed + failed) + ' checks — ' +
  passed + ' passed, ' + failed + ' failed'
);

process.exit(failed === 0 ? 0 : 1);
