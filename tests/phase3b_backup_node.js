#!/usr/bin/env node
// -*- coding: utf-8 -*-
/*
Phase 3B — Real Node test: startup safety in database.js + db.backup()
=====================================================================

Unlike the simulated batteries, this test runs the REAL production
database.js under Node:

  * The `electron` module is stubbed (app.getPath('userData') points
    at a fresh temp directory), so database.js opens a real
    pharmacy.db on disk with the full production schema.
  * Verified live: WAL mode, synchronous = FULL, user_version = 1,
    the startup integrity_check passing, and db.__dbPath.
  * A backup is produced with the exact production mechanism
    (better-sqlite3 `db.backup()`), opened read-only, and checked
    for integrity + identical core-table row counts.
  * A restore is then simulated exactly as backup:restore does it
    after the dialogs: wal_checkpoint(TRUNCATE) + close, replace the
    DB file with the backup, delete stale -wal/-shm, and re-require
    database.js — the restored data must be back.
  * Finally, database.js must REFUSE to initialise on a corrupted
    database file (garbage bytes): it must throw instead of running
    on a damaged database.

Requires better-sqlite3 to be resolvable (repo node_modules or
NODE_PATH). The Python battery (phase3b_backup.py) locates it and
invokes this script; run directly:

  NODE_PATH=<dir-containing-better-sqlite3> node tests/phase3b_backup_node.js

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

// --- Electron stub: getPath('userData') -> mutable temp dir --------
let fakeUserData = fs.mkdtempSync(
  path.join(os.tmpdir(), 'pharmacy-3b-main-')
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

const CORE_TABLES = [
  'medicines',
  'batches',
  'suppliers',
  'purchases',
  'purchase_items',
  'sales',
  'sale_items',
  'expenses',
  'users'
];

function coreCounts(db) {
  const counts = {};

  for (const table of CORE_TABLES) {
    counts[table] = db
      .prepare('SELECT COUNT(*) AS c FROM ' + table)
      .get().c;
  }

  return counts;
}

function countsEqual(a, b) {
  return CORE_TABLES.every((table) => a[table] === b[table]);
}

async function main() {
  const dbFile = path.join(fakeUserData, 'pharmacy.db');

  // --- 1. Real startup of database.js ------------------------------
  const db = loadDatabase();

  check(
    'db.__dbPath points at userData/pharmacy.db',
    db.__dbPath === dbFile,
    String(db.__dbPath)
  );
  check(
    'journal_mode is WAL',
    db.pragma('journal_mode', { simple: true }) === 'wal'
  );
  check(
    'synchronous is FULL (2)',
    db.pragma('synchronous', { simple: true }) === 2
  );
  check(
    'foreign_keys is ON',
    db.pragma('foreign_keys', { simple: true }) === 1
  );
  check(
    'user_version is 1',
    db.pragma('user_version', { simple: true }) === 1
  );
  check(
    'startup integrity_check is ok',
    db.pragma('integrity_check', { simple: true }) === 'ok'
  );

  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table'"
    )
    .all()
    .map((row) => row.name);

  check(
    'core tables exist (users, audit_log, cashbox_transactions, ...)',
    CORE_TABLES.concat(['audit_log', 'cashbox_transactions'])
      .every((table) => tables.includes(table))
  );

  // --- 2. Sample data ----------------------------------------------
  db.prepare(
    'INSERT INTO users (username, display_name, password_hash, role) ' +
    'VALUES (?, ?, ?, ?)'
  ).run('owner', 'المالك', 'scrypt:aa:bb', 'owner');

  const medId = Number(
    db.prepare(
      'INSERT INTO medicines (name, selling_price) VALUES (?, ?)'
    ).run('Panadol', 20).lastInsertRowid
  );

  const batchId = Number(
    db.prepare(
      'INSERT INTO batches (medicine_id, batch_number, quantity, ' +
      'purchase_price, selling_price, expiry_date) ' +
      'VALUES (?, ?, ?, ?, ?, ?)'
    ).run(medId, 'B1', 50, 12, 20, '2027-01-01').lastInsertRowid
  );

  const supplierId = Number(
    db.prepare(
      'INSERT INTO suppliers (name) VALUES (?)'
    ).run('مورد تجريبي').lastInsertRowid
  );

  const purchaseId = Number(
    db.prepare(
      'INSERT INTO purchases (supplier_id, total) VALUES (?, ?)'
    ).run(supplierId, 600).lastInsertRowid
  );

  db.prepare(
    'INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, ' +
    'quantity, purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(purchaseId, medId, batchId, 50, 12, 20, '2027-01-01');

  const saleId = Number(
    db.prepare('INSERT INTO sales (total) VALUES (?)')
      .run(200).lastInsertRowid
  );

  db.prepare(
    'INSERT INTO sale_items (sale_id, medicine_id, medicine_name, ' +
    'quantity, unit_price, line_total) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(saleId, medId, 'Panadol', 10, 20, 200);

  db.prepare(
    'INSERT INTO expenses (title, amount, category) VALUES (?, ?, ?)'
  ).run('كهرباء', 30, 'كهرباء');

  const countsBefore = coreCounts(db);

  check(
    'sample data inserted (1 user, 1 medicine, 1 sale, 1 expense)',
    countsBefore.users === 1 &&
      countsBefore.medicines === 1 &&
      countsBefore.sales === 1 &&
      countsBefore.expenses === 1,
    JSON.stringify(countsBefore)
  );

  // --- 3. Real backup via db.backup() -------------------------------
  const backupPath = path.join(fakeUserData, 'manual-backup.db');

  await db.backup(backupPath);

  check('backup file created by db.backup()', fs.existsSync(backupPath));

  const backupDb = new Database(backupPath, { readonly: true });

  check(
    'backup integrity_check is ok',
    backupDb.pragma('integrity_check', { simple: true }) === 'ok'
  );
  check(
    'backup user_version matches (1)',
    backupDb.pragma('user_version', { simple: true }) === 1
  );

  const backupCounts = coreCounts(backupDb);

  backupDb.close();

  check(
    'backup core-table counts identical to source',
    countsEqual(backupCounts, countsBefore),
    JSON.stringify(backupCounts)
  );

  // --- 4. Mutate the live DB, then restore --------------------------
  db.prepare(
    'INSERT INTO medicines (name, selling_price) VALUES (?, ?)'
  ).run('دواء إضافي بعد النسخ', 5);
  db.prepare('DELETE FROM expenses').run();

  const countsMutated = coreCounts(db);

  check(
    'live DB diverged after mutation (2 medicines, 0 expenses)',
    countsMutated.medicines === 2 && countsMutated.expenses === 0,
    JSON.stringify(countsMutated)
  );

  // Exactly the close/replace sequence of backup:restore.
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();

  fs.copyFileSync(backupPath, dbFile);

  for (const suffix of ['-wal', '-shm']) {
    const sidecar = dbFile + suffix;

    if (fs.existsSync(sidecar)) {
      fs.unlinkSync(sidecar);
    }
  }

  const restored = loadDatabase();
  const countsRestored = coreCounts(restored);

  check(
    'restored DB counts equal the backup snapshot',
    countsEqual(countsRestored, countsBefore),
    JSON.stringify(countsRestored)
  );
  check(
    'post-backup medicine is gone after restore',
    restored
      .prepare('SELECT COUNT(*) AS c FROM medicines WHERE name = ?')
      .get('دواء إضافي بعد النسخ').c === 0
  );
  check(
    'restored DB passes startup integrity (load did not throw)',
    restored.pragma('integrity_check', { simple: true }) === 'ok'
  );

  restored.pragma('wal_checkpoint(TRUNCATE)');
  restored.close();

  // --- 5. Corrupted database must stop initialisation ---------------
  fakeUserData = fs.mkdtempSync(
    path.join(os.tmpdir(), 'pharmacy-3b-corrupt-')
  );

  fs.writeFileSync(
    path.join(fakeUserData, 'pharmacy.db'),
    Buffer.from('this is not a sqlite database at all........')
  );

  let threw = false;

  try {
    const badDb = loadDatabase();
    badDb.close();
  } catch (error) {
    threw = true;
  }

  check(
    'database.js throws on a corrupted database file',
    threw
  );

  console.log(
    '\nNode battery: ' + passed + ' passed, ' + failed + ' failed'
  );

  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('Node battery crashed:', error);
  process.exit(1);
});
