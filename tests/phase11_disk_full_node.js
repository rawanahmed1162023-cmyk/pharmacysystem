#!/usr/bin/env node
// -*- coding: utf-8 -*-
/*
Phase 11 (Node part) — Disk-full behaviour of the REAL production paths
=======================================================================

Runs inside the tiny tmpfs mount prepared by tests/phase11_disk_full.py
(see that file's header for the simulation method). Everything the user
data touches lives on that mount, so the kernel returns real ENOSPC /
SQLITE_FULL errors — nothing is mocked at the error level.

What is REAL production code here (extracted verbatim from index.js at
runtime and evaluated, exactly the extraction style the other batteries
use for static checks — but executed, not just inspected):

  * database.js itself (electron stubbed, as in phase3b_backup_node.js):
    the real schema, WAL mode and synchronous=FULL.
  * sales:complete          — the complete handler body, including its
                              db.transaction (sale + items + batch FEFO
                              allocation + cashbox + audit).
  * createVerifiedBackup / inspectDatabaseFile / currentCoreCounts /
    backupsDir / backupTimestamp / autoBackupFiles / pruneAutoBackups /
    runAutoBackup / prunePreRestoreBackups / closeDatabase.
  * backup:createManual, backup:listAuto and backup:restore handlers.

What is stubbed, and why (declared honestly):
  * Electron plumbing only: ipcMain.handle (captures the handlers),
    dialog.showSaveDialog / showOpenDialog (return the paths the test
    chooses, exactly what a user pick would return), app.relaunch /
    app.quit (recorded, not executed, so the test process survives a
    successful restore and can verify the replaced file on disk),
    app.getPath('userData') (points at the mount).
  * requirePermission / the session: the test seeds an owner row
    directly in the database and the stub returns it. The permission
    and licensing gates are covered by their own batteries
    (phase3a / phase9); they are orthogonal to disk-full behaviour.

Exit code 0 = every check passed, 1 = at least one failure.
*/
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const Database = require('better-sqlite3');

const MOUNT = process.env.PH11_MOUNT;

if (!MOUNT || !fs.existsSync(MOUNT)) {
  console.error('PH11_MOUNT is missing or does not exist: ' + MOUNT);
  process.exit(2);
}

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

// A user-facing message must never carry the raw technical error.
const RAW_TECHNICAL = /SQLITE_|ENOSPC|database or disk is full|no space left on device|disk I\/O error/i;

function isCleanUserMessage(message) {
  return typeof message === 'string' &&
    message.length > 0 &&
    !RAW_TECHNICAL.test(message);
}

function mentionsDiskFull(message) {
  return typeof message === 'string' &&
    (message.includes('القرص ممتلئ') || message.includes('مساحة'));
}

// --- Electron stubs ---------------------------------------------------
const userData = path.join(MOUNT, 'userData');
fs.mkdirSync(userData, { recursive: true });

const appFlags = { relaunched: false, quit: false };
const app = {
  getPath: () => userData,
  relaunch: () => { appFlags.relaunched = true; },
  quit: () => { appFlags.quit = true; }
};

const dialogState = { savePath: null, openPath: null };
const dialog = {
  showSaveDialog: async () => ({ canceled: false, filePath: dialogState.savePath }),
  showOpenDialog: async () => ({ canceled: false, filePaths: [dialogState.openPath] }),
  // تأكيد هوية الاستعادة (2.14.8): الزر الأول = استعادة.
  showMessageBox: async () => ({ response: 0 })
};

const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; }
};

const electronStub = { app: { getPath: () => userData } };
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return electronStub;
  }
  return originalLoad.apply(this, arguments);
};

// --- Real database.js ---------------------------------------------------
const db = require(path.join(__dirname, '..', 'database.js'));
const dbFile = db.__dbPath;

check('database.js opened the DB inside the tiny mount', dbFile.startsWith(MOUNT), dbFile);
check(
  'live pragmas: WAL + synchronous=FULL',
  db.pragma('journal_mode', { simple: true }) === 'wal' &&
    db.pragma('synchronous', { simple: true }) === 2
);

// --- Extract and evaluate the real production slices from index.js -----
const INDEX_JS = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

function sliceBetween(startMarker, endMarker) {
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) {
    throw new Error('start marker not found: ' + startMarker);
  }
  const end = INDEX_JS.indexOf(endMarker, start + startMarker.length);
  if (end < 0) {
    throw new Error('end marker not found: ' + endMarker);
  }
  return INDEX_JS.slice(start, end);
}

const ownerUser = { id: 1, username: 'owner', display_name: 'المالك', role: 'owner' };
let currentUser = ownerUser;
let dbClosed = false;
const mainWindow = null;

function requireAnyPermission() {}
function requirePermission() {
  return ownerUser;
}
// v2.6.0: handlers now call assertWritable() (read-only license
// mode) and userFacingError(); these harness sessions are
// writable, so both are environment stubs here — the real
// read-only gate is covered by the phase25 battery.
function assertWritable() {}
function userFacingError(error) { return error; }
// v2.7.0: backup:restore sets internalQuit so the exit
// confirmation does not intercept the restore relaunch; the
// declaration lives at the top of index.js, outside the slices.
let internalQuit = false;
const TRAINING_MODE = false;
// v2.19.6: restore/export freeze writes; declaration lives
// with assertWritable, outside the backup slices.
let writesFrozenReason = null;


const combined =
  // rounded selling/discount price helpers (owner rounding rules;
  // sales:complete calls them, they live outside the handler slice)
  sliceBetween('function roundedSellingPriceCents', '// نسبة الخصم المدخلة') +
  // cashbox recording (used by sales:complete)
  sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
  // audit logging + created_by stamping (used by all three paths)
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function normalizeDirectoryName',
    '// مفتاح باركود قانوني') +
  // backup constants + helpers + auto backup + close
  sliceBetween('// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
    '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====') +
  sliceBetween('function backupsDir()', 'ipcMain.handle(\'backup:createManual\'') +
  // the three backup handlers
  sliceBetween(
    'ipcMain.handle(\'backup:createManual\'',
    '// نسخة تلقائية عند بدء التشغيل'
  ) +
  // the complete-sale handler
  sliceBetween(
    'ipcMain.handle(\'sales:complete\'',
    'ipcMain.handle(\'sales:return\''
  );

const exported = {};
const __exports = exported;
// Direct eval: the slices run in this scope, seeing db / fs / path /
// app / dialog / ipcMain / Database / currentUser / requirePermission.
eval(
  combined +
  '\n;__exports.createVerifiedBackup = createVerifiedBackup;' +
  '\n__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n__exports.runAutoBackup = runAutoBackup;'
);

check(
  'production handlers captured (sales:complete, backup:createManual, backup:listAuto, backup:restore)',
  ['sales:complete', 'backup:createManual', 'backup:listAuto', 'backup:restore']
    .every((channel) => typeof handlers[channel] === 'function'),
  Object.keys(handlers).join(',')
);

// --- Seed ----------------------------------------------------------------
db.prepare(
  'INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)'
).run('owner', 'المالك', 'scrypt:aa:bb', 'owner');

const medId = Number(db.prepare(
  'INSERT INTO medicines (name, selling_price) VALUES (?, ?)'
).run('Panadol', 20).lastInsertRowid);

db.prepare(
  'INSERT INTO batches (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date) ' +
  'VALUES (?, ?, ?, ?, ?, ?)'
).run(medId, 'B1', 50, 12, 20, '2027-01-01');

function liveCounts() {
  return {
    sales: db.prepare('SELECT COUNT(*) AS c FROM sales').get().c,
    saleItems: db.prepare('SELECT COUNT(*) AS c FROM sale_items').get().c,
    cashbox: db.prepare('SELECT COUNT(*) AS c FROM cashbox_transactions').get().c,
    batchQty: db.prepare('SELECT quantity FROM batches WHERE id = 1').get().quantity
  };
}

function countsOnDisk() {
  const ro = new Database(dbFile, { readonly: true });
  try {
    return {
      integrity: ro.pragma('integrity_check', { simple: true }),
      sales: ro.prepare('SELECT COUNT(*) AS c FROM sales').get().c,
      saleItems: ro.prepare('SELECT COUNT(*) AS c FROM sale_items').get().c,
      cashbox: ro.prepare('SELECT COUNT(*) AS c FROM cashbox_transactions').get().c,
      batchQty: ro.prepare('SELECT quantity FROM batches WHERE id = 1').get().quantity
    };
  } finally {
    ro.close();
  }
}

async function attempt(fn) {
  try {
    const result = await fn();
    return { ok: true, result };
  } catch (error) {
    return {
      ok: false,
      message: String(error && error.message ? error.message : error),
      code: String(error && error.code ? error.code : '')
    };
  }
}

function listNames(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
}

async function main() {
  const manualDir = path.join(MOUNT, 'manual');
  fs.mkdirSync(manualDir, { recursive: true });
  const backupsPath = path.join(userData, 'backups');

  // ================= Phase A: normal operation (space available) =======
  console.log('== Phase A: baseline with free space ==');

  const sale1 = await attempt(() =>
    handlers['sales:complete'](null, [{ id: medId, quantity: 2 }])
  );
  check('A1 baseline sale succeeds with free space', sale1.ok && sale1.result.total === 40,
    JSON.stringify(sale1));
  const afterSale1 = liveCounts();
  check(
    'A2 baseline sale committed atomically (sale+item+cashbox, batch 50->48)',
    afterSale1.sales === 1 && afterSale1.saleItems === 1 &&
      afterSale1.cashbox === 1 && afterSale1.batchQty === 48,
    JSON.stringify(afterSale1)
  );

  // The restore source for the whole battery: state after exactly 1 sale.
  const restoreSource = path.join(manualDir, 'restore-source.db');
  dialogState.savePath = restoreSource;
  const goodBackup = await attempt(() => handlers['backup:createManual'](null));
  check('A3 baseline manual backup succeeds with free space',
    goodBackup.ok && fs.existsSync(restoreSource), JSON.stringify(goodBackup));

  // ================= Phase B: fill the disk ============================
  console.log('== Phase B: fill the disk, then retry every operation ==');

  // Fill COMPLETELY (leave 0 bytes): an earlier draft of this battery
  // left 200KB free and a small sale transaction still fitted into the
  // existing WAL space and committed — a half-full disk is not a
  // disk-full test. Writes stop at the first ENOSPC.
  const stat = fs.statfsSync(MOUNT);
  const freeBytes = Number(stat.bavail) * Number(stat.bsize);
  const fillerPath = path.join(MOUNT, 'filler.bin');
  check('B0 free space before filling is sane (> 10MB on the 32MB mount)',
    freeBytes > 10 * 1024 * 1024, 'free=' + freeBytes);

  const fd = fs.openSync(fillerPath, 'w');
  const chunk = Buffer.alloc(1024 * 1024, 0x5a);
  try {
    for (;;) {
      fs.writeSync(fd, chunk, 0, chunk.length);
    }
  } catch (error) {
    if (!error || error.code !== 'ENOSPC') {
      throw error;
    }
  }
  fs.closeSync(fd);

  const statFull = fs.statfsSync(MOUNT);
  const freeAfterFill = Number(statFull.bavail) * Number(statFull.bsize);
  check('B1 disk is completely full (< 32KB free)', freeAfterFill < 32 * 1024,
    'free=' + freeAfterFill);

  const beforeFull = liveCounts();

  // --- B-sale ------------------------------------------------------------
  const saleFull = await attempt(() =>
    handlers['sales:complete'](null, [{ id: medId, quantity: 1 }])
  );
  check('B2 sale on a full disk FAILS (does not report success)', !saleFull.ok,
    JSON.stringify(saleFull));
  check(
    'B3 sale failure message is clean Arabic, no raw SQLITE/ENOSPC leak',
    !saleFull.ok && isCleanUserMessage(saleFull.message),
    saleFull.message
  );
  check(
    'B4 sale failure message explains the disk is full',
    !saleFull.ok && mentionsDiskFull(saleFull.message),
    saleFull.message
  );
  const afterSaleFull = countsOnDisk();
  check(
    'B5 existing DB intact after failed sale (integrity ok)',
    afterSaleFull.integrity === 'ok', JSON.stringify(afterSaleFull)
  );
  check(
    'B6 failed sale left NO partial sale (no sale/item/cashbox, batch unchanged)',
    afterSaleFull.sales === beforeFull.sales &&
      afterSaleFull.saleItems === beforeFull.saleItems &&
      afterSaleFull.cashbox === beforeFull.cashbox &&
      afterSaleFull.batchQty === beforeFull.batchQty,
    JSON.stringify(afterSaleFull) + ' vs ' + JSON.stringify(beforeFull)
  );

  // --- B-manual backup -----------------------------------------------------
  const manualFullPath = path.join(manualDir, 'manual-under-full.db');
  dialogState.savePath = manualFullPath;
  const manualFull = await attempt(() => handlers['backup:createManual'](null));
  check('B7 manual backup on a full disk FAILS', !manualFull.ok, JSON.stringify(manualFull));
  check(
    'B8 manual backup failure message is clean Arabic, no raw leak',
    !manualFull.ok && isCleanUserMessage(manualFull.message),
    manualFull.message
  );
  check(
    'B9 manual backup failure message explains the disk is full',
    !manualFull.ok && mentionsDiskFull(manualFull.message),
    manualFull.message
  );
  check(
    'B10 no partial manual backup file remains at the destination',
    !fs.existsSync(manualFullPath)
  );

  // --- B-auto backup -------------------------------------------------------
  const autoFullResult = await attempt(() => exported.runAutoBackup('shutdown'));
  check(
    'B11 auto backup on a full disk reports failure (returns false, app not crashed)',
    autoFullResult.ok && autoFullResult.result === false,
    JSON.stringify(autoFullResult)
  );
  const backupNamesAfterAutoFull = listNames(backupsPath);
  check(
    'B12 no partial auto-backup temp file remains (.tmp or its -wal/-shm sidecars)',
    !backupNamesAfterAutoFull.some((name) => name.includes('.tmp')),
    backupNamesAfterAutoFull.join(',')
  );
  check(
    'B13 no file masquerades as a valid auto backup after the failed auto backup',
    !backupNamesAfterAutoFull.some((name) => /^pharmacy-auto-.*\.db$/.test(name)),
    backupNamesAfterAutoFull.join(',')
  );

  // --- B-restore -----------------------------------------------------------
  dialogState.openPath = restoreSource;
  const restoreFull = await attempt(() => handlers['backup:restore'](null));
  check('B14 restore on a full disk FAILS (current data not replaced)', !restoreFull.ok,
    JSON.stringify(restoreFull));
  check(
    'B15 restore failure message is clean Arabic, no raw leak',
    !restoreFull.ok && isCleanUserMessage(restoreFull.message),
    restoreFull.message
  );
  check(
    'B16 restore failure message explains the disk is full',
    !restoreFull.ok && mentionsDiskFull(restoreFull.message),
    restoreFull.message
  );
  const backupNamesAfterRestoreFull = listNames(backupsPath);
  check(
    'B17 no partial restore snapshot remains listed as a backup',
    !backupNamesAfterRestoreFull.some((name) => name.startsWith('restore-snapshot-')),
    backupNamesAfterRestoreFull.join(',')
  );
  check(
    'B18 no partial pre-restore safety backup remains',
    !backupNamesAfterRestoreFull.some((name) => name.startsWith('pre-restore-')),
    backupNamesAfterRestoreFull.join(',')
  );
  const listedAfterFull = await attempt(() => handlers['backup:listAuto'](null));
  check(
    'B19 backup list shows no partial/invalid entries after all full-disk failures',
    listedAfterFull.ok &&
      listedAfterFull.result.every((entry) => {
        try {
          return exported.inspectDatabaseFile(
            path.join(backupsPath, entry.name)).integrity === 'ok';
        } catch (error) {
          return false;
        }
      }),
    JSON.stringify(listedAfterFull)
  );
  const afterAllFull = countsOnDisk();
  check(
    'B20 DB still intact and unchanged after backup/restore failures',
    afterAllFull.integrity === 'ok' &&
      afterAllFull.sales === beforeFull.sales &&
      afterAllFull.batchQty === beforeFull.batchQty,
    JSON.stringify(afterAllFull)
  );
  check(
    'B21 no stray temp files anywhere in userData after full-disk failures',
    !listNames(userData).some((name) =>
      name.endsWith('.tmp') || name.endsWith('.restore-tmp')) &&
      !listNames(backupsPath).some((name) =>
        name.includes('.tmp') || name.includes('.restore-tmp')),
    'userData=' + listNames(userData).join(',') +
      ' backups=' + listNames(backupsPath).join(',')
  );

  // ================= Phase C: free the space, retry ======================
  console.log('== Phase C: free space, retry everything ==');
  fs.unlinkSync(fillerPath);
  const statFreed = fs.statfsSync(MOUNT);
  check('C0 space freed (> 10MB free again)',
    Number(statFreed.bavail) * Number(statFreed.bsize) > 10 * 1024 * 1024);

  const sale2 = await attempt(() =>
    handlers['sales:complete'](null, [{ id: medId, quantity: 1 }])
  );
  check('C1 sale succeeds again after freeing space', sale2.ok, JSON.stringify(sale2));
  const afterSale2 = liveCounts();
  check(
    'C2 post-free sale committed atomically (sales=2, batch 48->47)',
    afterSale2.sales === 2 && afterSale2.saleItems === 2 &&
      afterSale2.cashbox === 2 && afterSale2.batchQty === 47,
    JSON.stringify(afterSale2)
  );

  const manualAfterPath = path.join(manualDir, 'manual-after-free.db');
  dialogState.savePath = manualAfterPath;
  const manualAfter = await attempt(() => handlers['backup:createManual'](null));
  check('C3 manual backup succeeds again after freeing space',
    manualAfter.ok && fs.existsSync(manualAfterPath), JSON.stringify(manualAfter));
  let manualAfterInfo = null;
  try {
    manualAfterInfo = exported.inspectDatabaseFile(manualAfterPath);
  } catch (error) {
    manualAfterInfo = null;
  }
  check(
    'C4 post-free manual backup is a valid DB with the current counts (2 sales)',
    !!manualAfterInfo && manualAfterInfo.integrity === 'ok' &&
      manualAfterInfo.counts.sales === 2,
    JSON.stringify(manualAfterInfo && manualAfterInfo.counts)
  );

  const autoAfter = await attempt(() => exported.runAutoBackup('shutdown'));
  const backupNamesAfterAuto = listNames(backupsPath);
  const autoFile = backupNamesAfterAuto.find((name) =>
    /^pharmacy-auto-.*\.db$/.test(name));
  check(
    'C5 auto backup succeeds again after freeing space (returns true, file present)',
    autoAfter.ok && autoAfter.result === true && !!autoFile,
    JSON.stringify(autoAfter) + ' files=' + backupNamesAfterAuto.join(',')
  );
  let autoInfo = null;
  try {
    autoInfo = autoFile
      ? exported.inspectDatabaseFile(path.join(backupsPath, autoFile))
      : null;
  } catch (error) {
    autoInfo = null;
  }
  check('C6 post-free auto backup file is valid (integrity ok)',
    !!autoInfo && autoInfo.integrity === 'ok');

  // Restore last: it closes the DB and replaces the file on disk.
  dialogState.openPath = restoreSource;
  const restoreAfter = await attempt(() => handlers['backup:restore'](null));
  check(
    'C7 restore succeeds after freeing space (success + relaunch requested)',
    restoreAfter.ok && restoreAfter.result.success === true && appFlags.relaunched,
    JSON.stringify(restoreAfter)
  );
  const restoredDisk = countsOnDisk();
  check(
    'C8 restored DB on disk equals the restore source state (1 sale, batch 48)',
    restoredDisk.integrity === 'ok' && restoredDisk.sales === 1 &&
      restoredDisk.saleItems === 1 && restoredDisk.cashbox === 1 &&
      restoredDisk.batchQty === 48,
    JSON.stringify(restoredDisk)
  );
  const finalBackupNames = listNames(backupsPath);
  const safety = finalBackupNames.find((name) => name.startsWith('pre-restore-'));
  let safetyInfo = null;
  try {
    safetyInfo = safety
      ? exported.inspectDatabaseFile(path.join(backupsPath, safety))
      : null;
  } catch (error) {
    safetyInfo = null;
  }
  check(
    'C9 pre-restore safety backup exists and holds the pre-restore state (2 sales)',
    !!safetyInfo && safetyInfo.integrity === 'ok' && safetyInfo.counts.sales === 2,
    'safety=' + safety + ' counts=' +
      JSON.stringify(safetyInfo && safetyInfo.counts)
  );
  check(
    'C10 restore snapshot temp file AND its -wal/-shm sidecars were cleaned after successful restore',
    !finalBackupNames.some((name) => name.startsWith('restore-snapshot-')),
    finalBackupNames.join(',')
  );
  check(
    'C11 no orphan auto-backup temp sidecars (.tmp-wal/.tmp-shm) remain after successful auto backup',
    !finalBackupNames.some((name) => name.includes('.tmp')),
    finalBackupNames.join(',')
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
