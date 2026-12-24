#!/usr/bin/env node
// Phase 72 — Full-load emergency restore + backup messages + export
// round trip (2.19.4).
//
// Unlike phase69/mega07 (which slice/eval parts of index.js), every
// scenario here loads index.js COMPLETE in a fresh child process
// with an Electron stub and isolated userData, so the real
// app.whenReady startup path runs exactly as on a customer PC.
// Emergency/interrupted scenarios load the ORIGINAL index.js
// untouched. Only the licensed-session scenario (manual backup to a
// missing USB folder + export/import through real IPC handlers)
// loads a temp copy differing from the original in the license
// public-key line alone (asserted below), signed with a throwaway
// test key — the production private key is never touched.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');

/* ------------------------------------------------------------------ */
/* Child mode: load index.js fully and drive the stubbed dialogs.      */
/* ------------------------------------------------------------------ */
if (process.argv[2] === '--child') {
  const config = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
  const seen = [];
  const flags = { relaunch: 0, quit: 0, exit: [], window: 0 };
  const handlers = {};
  const paths = {
    appData: config.appData,
    userData: path.join(config.appData, 'pharmacysystem'),
    home: config.appData,
    temp: config.appData
  };
  const queues = {
    message: [...(config.dialogs.message || [])],
    openSync: [...(config.dialogs.openSync || [])],
    save: [...(config.dialogs.save || [])],
    open: [...(config.dialogs.open || [])]
  };
  const dialog = {
    showMessageBoxSync: (opts) => {
      seen.push({ kind: 'messageSync', message: opts.message || '', detail: opts.detail || '' });
      return queues.message.shift();
    },
    showOpenDialogSync: (opts) => {
      seen.push({ kind: 'openSync', title: opts.title || '' });
      return queues.openSync.shift();
    },
    showSaveDialog: async (win, opts) => {
      seen.push({ kind: 'save', title: (opts && opts.title) || '' });
      return queues.save.shift() || { canceled: true };
    },
    showOpenDialog: async (win, opts) => {
      seen.push({ kind: 'open', title: (opts && opts.title) || '' });
      return queues.open.shift() || { canceled: true, filePaths: [] };
    },
    showMessageBox: async (win, opts) => {
      seen.push({ kind: 'message', message: opts.message || '', detail: opts.detail || '' });
      return { response: queues.message.shift() };
    }
  };
  class BrowserWindowStub {
    constructor() {
      this.webContents = { on: () => {}, print: (o, cb) => cb(true) };
    }
    on() {}
    loadFile() { flags.window += 1; }
    isMinimized() { return false; }
    focus() {}
    close() {}
  }
  const app = {
    getPath: (name) => paths[name] || config.appData,
    setPath: (name, value) => { paths[name] = value; },
    getVersion: () => '2.19.4-test',
    isPackaged: true,
    on: () => {},
    whenReady: () => Promise.resolve(),
    requestSingleInstanceLock: () => true,
    relaunch: () => { flags.relaunch += 1; },
    quit: () => { flags.quit += 1; },
    exit: (code) => { flags.exit.push(code); }
  };
  const electronStub = {
    app,
    dialog,
    BrowserWindow: BrowserWindowStub,
    ipcMain: {
      handle: (channel, fn) => { handlers[channel] = fn; },
      on: () => {}
    },
    Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
    shell: {}
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return electronStub;
    return originalLoad.call(this, request, parent, isMain);
  };

  const result = { mode: config.mode, seen, flags, ops: {} };
  const waitFor = async (predicate, label) => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      if (predicate()) return true;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    result.ops.timeout = label;
    return false;
  };
  const call = (channel, ...args) => handlers[channel](null, ...args);

  (async () => {
    require(config.indexPath); // full load, no slice/eval
    result.handlerCount = Object.keys(handlers).length;

    if (config.mode === 'emergency' || config.mode === 'training-fail') {
      await waitFor(
        () => flags.exit.length > 0 || flags.quit > 0, 'emergency-exit');
    } else {
      await waitFor(
        () => flags.window > 0 && handlers['auth:login'], 'window');
      // Let the startup auto-backup settle before licensed ops.
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    result.handlerCount = Object.keys(handlers).length;

    if (config.mode === 'licensed') {
      const status = call('license:getStatus');
      const payload = Buffer.from(JSON.stringify({
        v: 1,
        machine: status.machineCode,
        name: 'phase72-test',
        issuedAt: new Date().toISOString(),
        expiresAt: null
      }), 'utf8').toString('base64url');
      const signature = crypto.sign(
        null, Buffer.from(payload, 'utf8'),
        crypto.createPrivateKey(config.privateKeyPem)
      ).toString('base64url');
      result.ops.license = call('license:activate', {
        key: payload + '.' + signature
      });
      result.ops.login = call('auth:login', {
        username: config.username, password: config.password
      });

      if (config.ops.includes('manual-backup-missing')) {
        try {
          result.ops.manualBackup = await call('backup:createManual');
        } catch (error) {
          result.ops.manualBackupError = String(error.message || error);
        }
      }
      if (config.ops.includes('export-xlsx')) {
        result.ops.exportXlsx = await call('data:exportAll', 'xlsx');
      }
      if (config.ops.includes('export-csv')) {
        result.ops.exportCsv = await call('data:exportAll', 'csv');
      }
      if (config.ops.includes('import-xlsx')) {
        const base64 = fs.readFileSync(config.importFile).toString('base64');
        result.ops.importXlsx = call('medicines:importXlsx', base64);
        result.ops.explicitZero = call('medicines:import', [{
          name: 'دواء صفر صريح 72', barcode: '000622100000299',
          selling_price: 10, purchase_price: 0, min_stock: 1
        }]);
      }
    }

    console.log('RESULT_JSON ' + JSON.stringify(result));
    process.exit(0);
  })().catch((error) => {
    result.ops.childError = String((error && error.stack) || error);
    console.log('RESULT_JSON ' + JSON.stringify(result));
    process.exit(1);
  });
  return;
}

/* ------------------------------------------------------------------ */
/* Parent mode: seed isolated data, run scenarios, assert outcomes.    */
/* ------------------------------------------------------------------ */
let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks += 1;
  if (!cond) {
    failures += 1;
    console.log('FAIL: ' + name + (detail ? ' :: ' + String(detail).slice(0, 1500) : ''));
  }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phase72-'));
const Database = require('better-sqlite3');
const { parseXlsx } = require(path.join(REPO, 'xlsx.js'));

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return 'scrypt:' + salt.toString('hex') + ':' + hash.toString('hex');
}

// Seed a real production database (database.js) in an isolated
// userData dir. Electron is stubbed only for database.js path lookup.
let fakeUserData = null;
const seedElectron = { app: { getPath: () => fakeUserData } };
const parentOriginalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return seedElectron;
  return parentOriginalLoad.call(this, request, parent, isMain);
};
const DATABASE_JS = path.join(REPO, 'database.js');
async function seedDb(userDataDir, mutate, backupTo) {
  fs.mkdirSync(userDataDir, { recursive: true });
  fakeUserData = userDataDir;
  delete require.cache[require.resolve(DATABASE_JS)];
  const db = require(DATABASE_JS);
  try {
    if (mutate) mutate(db);
    if (backupTo) await db.backup(backupTo);
  } finally {
    db.close();
  }
  return path.join(userDataDir, 'pharmacy.db');
}
function seedOwner(db, pharmacyName) {
  db.prepare(
    "INSERT INTO users (username, display_name, password_hash, role) " +
    "VALUES ('owner72', 'مالك 72', ?, 'owner')"
  ).run(hashPassword('owner72-pass'));
  db.prepare(
    "INSERT OR REPLACE INTO settings (key, value) VALUES ('pharmacy_name', ?)"
  ).run(pharmacyName);
}
function readDb(dbPath) {
  const db = new Database(dbPath, { readonly: true });
  try {
    const nameRow = db.prepare(
      "SELECT value FROM settings WHERE key = 'pharmacy_name'").get();
    return {
      pharmacyName: nameRow ? nameRow.value : null,
      medicines: db.prepare(
        'SELECT name, barcode, purchase_price, selling_price, min_stock ' +
        'FROM medicines ORDER BY id').all(),
      auditRestore: db.prepare(
        "SELECT user_id, username, entity, details FROM audit_log " +
        "WHERE action = 'backup_restore'").all(),
      integrity: db.pragma('integrity_check', { simple: true })
    };
  } finally {
    db.close();
  }
}
function runChild(config) {
  const configPath = path.join(
    root, 'config-' + Math.random().toString(36).slice(2, 8) + '.json');
  fs.writeFileSync(configPath, JSON.stringify(config));
  const proc = spawnSync(
    process.execPath, [__filename, '--child', configPath],
    { cwd: REPO, env: process.env, encoding: 'utf8', timeout: 60000 });
  const line = (proc.stdout || '').split('\n')
    .find((l) => l.startsWith('RESULT_JSON '));
  if (!line) {
    return { childFailed: true, stdout: proc.stdout, stderr: proc.stderr };
  }
  const parsed = JSON.parse(line.slice('RESULT_JSON '.length));
  parsed.stderrTail = (proc.stderr || '').slice(-500);
  return parsed;
}
const dialogText = (res) => (res.seen || [])
  .map((d) => (d.message || '') + '\n' + (d.detail || '')).join('\n---\n');
const RAW_ENGLISH = /file is not a database|Cannot save backup|directory does not exist|ENOENT|ReferenceError|before initialization/i;

(async () => {
  // A valid backup of "another pharmacy" for emergency scenarios.
  const validBackup = path.join(root, 'valid-backup.db');
  await seedDb(path.join(root, 'seed-valid'), (db) => {
    seedOwner(db, 'صيدلية النسخة السليمة');
    db.prepare(
      "INSERT INTO medicines (name, barcode, quantity, purchase_price, selling_price) " +
      "VALUES ('دواء النسخة', '72001', 5, 8, 15)").run();
    db.prepare(
      "INSERT INTO sales (total, created_at) VALUES (15, '2026-12-21 10:00:00')").run();
  }, validBackup);
  check('valid backup seeded', fs.existsSync(validBackup));

  /* 1) Corrupt DB + valid backup, ORIGINAL index.js full load. */
  {
    const appData = path.join(root, 's1-appdata');
    const userData = path.join(appData, 'pharmacysystem');
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(path.join(userData, 'pharmacy.db'), 'CORRUPT-72-ORIGINAL');
    fs.writeFileSync(path.join(userData, 'pharmacy.db-wal'), 'CORRUPT-72-WAL');
    const res = runChild({
      mode: 'emergency',
      indexPath: path.join(REPO, 'index.js'),
      appData,
      dialogs: { message: [0, 0], openSync: [[validBackup]] }
    });
    const text = dialogText(res);
    check('s1 child completed', !res.childFailed && !res.ops.timeout,
      res.stderrTail || res.ops.timeout);
    check('s1 corrupt dialog Arabic, no raw English',
      text.includes('تعذر فتح بيانات الصيدلية') && !RAW_ENGLISH.test(text), text);
    check('s1 identity shown before confirm',
      text.includes('الصيدلية: صيدلية النسخة السليمة') &&
      text.includes('الأدوية: 1'), text);
    check('s1 relaunched after restore',
      res.flags.relaunch === 1 && res.flags.exit[0] === 0,
      JSON.stringify(res.flags));
    const restored = readDb(path.join(userData, 'pharmacy.db'));
    check('s1 valid backup actually restored',
      restored.pharmacyName === 'صيدلية النسخة السليمة' &&
      restored.integrity === 'ok' && restored.medicines.length === 1,
      JSON.stringify(restored));
    const backups = fs.readdirSync(path.join(userData, 'backups'));
    const corruptFile = backups.find((n) => n.startsWith('corrupt-'));
    // Main corrupt file preserved aside. (A garbage -wal may be
    // discarded by SQLite itself during the failed startup open,
    // before emergency restore ever runs.)
    check('s1 corrupt DB preserved aside',
      !!corruptFile &&
      fs.readFileSync(path.join(userData, 'backups', corruptFile), 'utf8') ===
        'CORRUPT-72-ORIGINAL',
      backups.join(','));
    check('s1 marker cleaned',
      !backups.includes('restore-pending.json'), backups.join(','));
    check('s1 emergency audit row planted in restored db',
      restored.auditRestore.length === 1 &&
      restored.auditRestore[0].user_id === null &&
      restored.auditRestore[0].username === 'استعادة طوارئ' &&
      restored.auditRestore[0].details.includes(validBackup),
      JSON.stringify(restored.auditRestore));
    check('s1 restore-log.txt kept',
      fs.readFileSync(path.join(userData, 'backups', 'restore-log.txt'), 'utf8')
        .includes('emergency restored from: ' + validBackup));
  }

  /* 2) Interrupted restore: corrupt DB + marker + valid snapshot. */
  {
    const appData = path.join(root, 's2-appdata');
    const userData = path.join(appData, 'pharmacysystem');
    const backupsDir = path.join(userData, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    const snapshot = path.join(backupsDir, 'restore-snapshot-72.db');
    fs.copyFileSync(validBackup, snapshot);
    fs.writeFileSync(path.join(userData, 'pharmacy.db'), 'TORN-72');
    const plannedCorrupt = path.join(backupsDir, 'corrupt-planned-72.db');
    fs.writeFileSync(path.join(backupsDir, 'restore-pending.json'),
      JSON.stringify({
        emergency: true, safetyPath: snapshot,
        corruptPath: plannedCorrupt, at: new Date().toISOString()
      }));
    const res = runChild({
      mode: 'normal',
      indexPath: path.join(REPO, 'index.js'),
      appData,
      dialogs: {}
    });
    check('s2 app started normally after recovery',
      res.flags.window === 1 && res.handlerCount >= 99,
      JSON.stringify(res.flags) + ' handlers=' + res.handlerCount);
    const recovered = readDb(path.join(userData, 'pharmacy.db'));
    check('s2 snapshot installed, identity intact',
      recovered.pharmacyName === 'صيدلية النسخة السليمة' &&
      recovered.integrity === 'ok', JSON.stringify(recovered));
    check('s2 torn DB preserved, marker+snapshot cleaned',
      fs.readFileSync(plannedCorrupt, 'utf8') === 'TORN-72' &&
      !fs.existsSync(path.join(backupsDir, 'restore-pending.json')) &&
      !fs.existsSync(snapshot));
  }

  /* 3) Interrupted restore: missing DB + marker + valid snapshot. */
  {
    const appData = path.join(root, 's3-appdata');
    const userData = path.join(appData, 'pharmacysystem');
    const backupsDir = path.join(userData, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    const snapshot = path.join(backupsDir, 'restore-snapshot-72.db');
    fs.copyFileSync(validBackup, snapshot);
    const preserved = path.join(backupsDir, 'corrupt-preserved-72.db');
    fs.writeFileSync(preserved, 'PRESERVED-72');
    fs.writeFileSync(path.join(backupsDir, 'restore-pending.json'),
      JSON.stringify({
        emergency: true, safetyPath: snapshot,
        corruptPath: preserved, at: new Date().toISOString()
      }));
    const res = runChild({
      mode: 'normal',
      indexPath: path.join(REPO, 'index.js'),
      appData,
      dialogs: {}
    });
    check('s3 app started normally after recovery',
      res.flags.window === 1 && res.handlerCount >= 99,
      JSON.stringify(res.flags) + ' handlers=' + res.handlerCount);
    const recovered = readDb(path.join(userData, 'pharmacy.db'));
    check('s3 snapshot installed, not an empty DB',
      recovered.pharmacyName === 'صيدلية النسخة السليمة' &&
      recovered.medicines.length === 1, JSON.stringify(recovered));
    check('s3 preserved corrupt untouched, marker+snapshot cleaned',
      fs.readFileSync(preserved, 'utf8') === 'PRESERVED-72' &&
      !fs.existsSync(path.join(backupsDir, 'restore-pending.json')) &&
      !fs.existsSync(snapshot));
  }

  /* 4) Emergency pick of a missing file: Arabic explained retry. */
  {
    const appData = path.join(root, 's4-appdata');
    const userData = path.join(appData, 'pharmacysystem');
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(path.join(userData, 'pharmacy.db'), 'CORRUPT-72-S4');
    const missingPick = path.join(root, 'usb-removed', 'backup.db');
    const res = runChild({
      mode: 'emergency',
      indexPath: path.join(REPO, 'index.js'),
      appData,
      dialogs: {
        message: [0, 0, 0],
        openSync: [[missingPick], [validBackup]]
      }
    });
    const text = dialogText(res);
    check('s4 missing pick explained in Arabic, no raw English',
      text.includes('غير موجود') && !RAW_ENGLISH.test(text), text);
    check('s4 then valid pick restored and relaunched',
      res.flags.relaunch === 1 &&
      readDb(path.join(userData, 'pharmacy.db')).pharmacyName ===
        'صيدلية النسخة السليمة',
      JSON.stringify(res.flags));
  }

  /* 5) Licensed session on key-swapped copy: USB manual backup +
        export (xlsx+csv) then re-import into a fresh pharmacy. */
  const testPair = crypto.generateKeyPairSync('ed25519');
  const testPubPem = testPair.publicKey.export({ type: 'spki', format: 'pem' });
  const testPrivPem = testPair.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const copyDir = path.join(root, 'licensed-app');
  fs.mkdirSync(copyDir, { recursive: true });
  const originalIndex = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
  const copiedIndex = originalIndex.replace(
    /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem.trim() + '`;');
  check('licensed copy differs only in public key line',
    copiedIndex !== originalIndex &&
    copiedIndex.replace(testPubPem.trim(), 'KEY') ===
      originalIndex.replace(
        /-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/, 'KEY'));
  fs.writeFileSync(path.join(copyDir, 'index.js'), copiedIndex);
  for (const file of ['database.js', 'xlsx.js', 'preload.js', 'index.html']) {
    fs.copyFileSync(path.join(REPO, file), path.join(copyDir, file));
  }

  const exportXlsxPath = path.join(root, 'export72.xlsx');
  const csvParent = path.join(root, 'csv-parent');
  fs.mkdirSync(csvParent, { recursive: true });
  {
    const appData = path.join(root, 's5-appdata');
    const userData = path.join(appData, 'pharmacysystem');
    await seedDb(userData, (db) => {
      seedOwner(db, 'صيدلية التصدير 72');
      const med = db.prepare(
        'INSERT INTO medicines (name, barcode, purchase_price, selling_price, min_stock) ' +
        'VALUES (?, ?, ?, ?, ?)');
      const z1 = med.run('دواء عموده صفر 72', '000622100000201', 0, 55.50, 7).lastInsertRowid;
      med.run('دواء بلا شراء 72', '000622100000202', 0, 20.00, 3);
      const z3 = med.run('دواء عموده موجب 72', '000622100000203', 12.10, 19.50, 9).lastInsertRowid;
      const sup = db.prepare(
        "INSERT INTO suppliers (name) VALUES ('مورد 72')").run().lastInsertRowid;
      const pur = db.prepare(
        "INSERT INTO purchases (supplier_id, invoice_number, total) VALUES (?, 'INV-72', 0)"
      ).run(sup).lastInsertRowid;
      const batch = db.prepare(
        'INSERT INTO batches (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date) ' +
        'VALUES (?, ?, ?, ?, ?, ?)');
      const b1 = batch.run(z1, 'B72-1', 21, 40.25, 55.50, '2027-02-28').lastInsertRowid;
      const b3 = batch.run(z3, 'B72-3', 10, 99.99, 19.50, '2027-01-31').lastInsertRowid;
      const item = db.prepare(
        'INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, quantity, purchase_price, selling_price, expiry_date) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?)');
      item.run(pur, z1, b1, 10, 35.00, 55.50, '2027-01-31');
      item.run(pur, z1, b1, 10, 40.25, 55.50, '2027-02-28');
      item.run(pur, z1, b1, 1, 0, 55.50, '2027-03-31');
      item.run(pur, z3, b3, 10, 99.99, 19.50, '2027-01-31');
    });
    const missingUsbDest = path.join(root, 'usb-gone-72', 'backup.db');
    const res = runChild({
      mode: 'licensed',
      indexPath: path.join(copyDir, 'index.js'),
      appData,
      username: 'owner72',
      password: 'owner72-pass',
      privateKeyPem: testPrivPem,
      ops: ['manual-backup-missing', 'export-xlsx', 'export-csv'],
      dialogs: {
        save: [
          { canceled: false, filePath: missingUsbDest },
          { canceled: false, filePath: exportXlsxPath }
        ],
        open: [{ canceled: false, filePaths: [csvParent] }]
      }
    });
    check('s5 licensed login worked',
      !!(res.ops.login && res.ops.login.username === 'owner72'),
      JSON.stringify(res.ops).slice(0, 300));
    check('s5 manual backup to missing USB folder: Arabic, no raw English',
      !!res.ops.manualBackupError &&
      res.ops.manualBackupError.includes('غير موجود') &&
      !RAW_ENGLISH.test(res.ops.manualBackupError),
      res.ops.manualBackupError);
    check('s5 export xlsx succeeded through handler',
      !!(res.ops.exportXlsx && res.ops.exportXlsx.success) &&
      fs.existsSync(exportXlsxPath), JSON.stringify(res.ops.exportXlsx));
    check('s5 export csv succeeded through handler',
      !!(res.ops.exportCsv && res.ops.exportCsv.success),
      JSON.stringify(res.ops.exportCsv));

    const sheet = parseXlsx(fs.readFileSync(exportXlsxPath));
    const header = sheet[0];
    const nameIdx = header.indexOf('name');
    const priceIdx = header.indexOf('purchase_price');
    const byName = {};
    for (const row of sheet.slice(1)) byName[row[nameIdx]] = row[priceIdx];
    check('s5 xlsx purchase prices: 40.25 / empty / 99.99 last purchase, never 0',
      byName['دواء عموده صفر 72'] === '40.25' &&
      (byName['دواء بلا شراء 72'] === '' ||
        byName['دواء بلا شراء 72'] === undefined) &&
      byName['دواء عموده موجب 72'] === '99.99',
      JSON.stringify(byName));

    const csvDir = res.ops.exportCsv.directory;
    const csvText = fs.readFileSync(
      path.join(csvDir, 'medicines.csv'), 'utf8').replace(/^\uFEFF/, '');
    const csvLines = csvText.trim().split(/\r?\n/);
    const csvHeader = csvLines[0].split(',');
    const csvName = csvHeader.indexOf('name');
    const csvPrice = csvHeader.indexOf('purchase_price');
    const csvByName = {};
    for (const line of csvLines.slice(1)) {
      const cells = line.split(',');
      csvByName[cells[csvName]] = cells[csvPrice];
    }
    check('s5 csv purchase prices: 40.25 / empty / 99.99 last purchase, never 0',
      csvByName['دواء عموده صفر 72'] === '40.25' &&
      csvByName['دواء بلا شراء 72'] === '' &&
      csvByName['دواء عموده موجب 72'] === '99.99',
      JSON.stringify(csvByName));
  }

  /* 6) Re-import the exported sheet into a fresh pharmacy. */
  {
    const appData = path.join(root, 's6-appdata');
    const userData = path.join(appData, 'pharmacysystem');
    await seedDb(userData, (db) => seedOwner(db, 'صيدلية الاستيراد 72'));
    const res = runChild({
      mode: 'licensed',
      indexPath: path.join(copyDir, 'index.js'),
      appData,
      username: 'owner72',
      password: 'owner72-pass',
      privateKeyPem: testPrivPem,
      ops: ['import-xlsx'],
      importFile: exportXlsxPath,
      dialogs: {}
    });
    check('s6 re-import inserted 3/3, no errors',
      !!(res.ops.importXlsx &&
        res.ops.importXlsx.inserted === 3 &&
        res.ops.importXlsx.errors.length === 0),
      JSON.stringify(res.ops.importXlsx));
    const imported = readDb(path.join(userData, 'pharmacy.db')).medicines;
    const byName = {};
    for (const m of imported) byName[m.name] = m;
    check('s6 re-imported numbers exact (40.25, selling, min, barcode)',
      byName['دواء عموده صفر 72'].purchase_price === 40.25 &&
      byName['دواء عموده صفر 72'].selling_price === 55.50 &&
      byName['دواء عموده صفر 72'].min_stock === 7 &&
      byName['دواء عموده صفر 72'].barcode === '000622100000201' &&
      byName['دواء بلا شراء 72'].purchase_price === 0 &&
      byName['دواء بلا شراء 72'].selling_price === 20.00 &&
      byName['دواء بلا شراء 72'].min_stock === 3 &&
      byName['دواء بلا شراء 72'].barcode === '000622100000202' &&
      byName['دواء عموده موجب 72'].purchase_price === 99.99 &&
      byName['دواء عموده موجب 72'].selling_price === 19.50,
      JSON.stringify(imported));
    check('s6 explicit zero purchase price still rejected',
      !!(res.ops.explicitZero &&
        res.ops.explicitZero.inserted === 0 &&
        res.ops.explicitZero.errors.length === 1 &&
        res.ops.explicitZero.errors[0].reason.includes('أكبر من صفر')),
      JSON.stringify(res.ops.explicitZero));
  }

  /* 7) Clean profile first boot: userData dir does not exist yet.
        Defensive mkdir must open the window, not emergency dialog. */
  {
    const appData = path.join(root, 's7-appdata');
    fs.mkdirSync(appData, { recursive: true });
    const res = runChild({
      mode: 'normal',
      indexPath: path.join(REPO, 'index.js'),
      appData,
      dialogs: {}
    });
    const userData = path.join(appData, 'pharmacysystem');
    check('s7 clean profile opens window, no emergency dialog',
      res.flags.window === 1 && res.seen.length === 0,
      JSON.stringify(res.flags) + ' seen=' + JSON.stringify(res.seen));
    check('s7 userData + db created, integrity ok',
      fs.existsSync(path.join(userData, 'pharmacy.db')) &&
      readDb(path.join(userData, 'pharmacy.db')).integrity === 'ok');
  }

  /* 8) First training entry on a clean profile: training dir does
        not exist yet; seed + real name sync, real db untouched. */
  {
    const appData = path.join(root, 's8-appdata');
    const userData = path.join(appData, 'pharmacysystem');
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(path.join(userData, 'training-mode.flag'),
      new Date().toISOString());
    fs.writeFileSync(path.join(userData, 'training-pharmacy-name.txt'),
      'صيدلية التدريب النظيف');
    const res = runChild({
      mode: 'normal',
      indexPath: path.join(REPO, 'index.js'),
      appData,
      dialogs: {}
    });
    const trainingDbPath = path.join(
      appData, 'pharmacysystem-training', 'pharmacy.db');
    check('s8 clean training opens window, no dialog',
      res.flags.window === 1 && res.seen.length === 0,
      JSON.stringify(res.flags) + ' seen=' + JSON.stringify(res.seen));
    const tdb = new Database(trainingDbPath, { readonly: true });
    const tName = tdb.prepare(
      "SELECT value FROM settings WHERE key='pharmacy_name'").get().value;
    const tMark = tdb.prepare(
      "SELECT value FROM settings WHERE key='is_training_db'").get().value;
    const tUsers = tdb.prepare('SELECT COUNT(*) AS c FROM users').get().c;
    tdb.close();
    check('s8 training seeded, named, marked',
      tName === 'صيدلية التدريب النظيف' && tMark === '1' && tUsers === 2,
      tName + '/' + tMark + '/' + tUsers);
    check('s8 real db never created/touched in training',
      !fs.existsSync(path.join(userData, 'pharmacy.db')));
  }

  /* 9) Disk full at training name sync (SQLITE_FULL message via
        trigger): Arabic dialog, return-to-real removes the flag,
        real data untouched, no silent crash, no window. */
  {
    const appData = path.join(root, 's9-appdata');
    const userData = path.join(appData, 'pharmacysystem');
    const trainingDir = path.join(appData, 'pharmacysystem-training');
    await seedDb(userData, (db) => seedOwner(db, 'صيدلية حقيقية 72'));
    await seedDb(trainingDir, (db) => {
      db.prepare(
        "INSERT INTO users (username, display_name, password_hash, role) " +
        "VALUES ('demo', 'تجريبي', 'x', 'owner')").run();
      db.prepare(
        "INSERT OR REPLACE INTO settings (key, value) " +
        "VALUES ('pharmacy_name', 'اسم تدريب قديم')").run();
      db.prepare(
        "INSERT OR REPLACE INTO settings (key, value) " +
        "VALUES ('is_training_db', '1')").run();
      db.exec(
        'CREATE TRIGGER fail_full BEFORE INSERT ON settings ' +
        "WHEN NEW.key = 'pharmacy_name' BEGIN " +
        "SELECT RAISE(ABORT, 'database or disk is full'); END");
    });
    const writeFlag = () => {
      fs.writeFileSync(path.join(userData, 'training-mode.flag'),
        new Date().toISOString());
      fs.writeFileSync(path.join(userData, 'training-pharmacy-name.txt'),
        'صيدلية حقيقية 72');
    };
    writeFlag();
    const res = runChild({
      mode: 'training-fail',
      indexPath: path.join(REPO, 'index.js'),
      appData,
      dialogs: { message: [0] }
    });
    const text = dialogText(res);
    check('s9 disk-full training dialog Arabic, no raw English',
      text.includes('تعذر فتح وضع التدريب') &&
      text.includes('القرص ممتلئ') &&
      !/database or disk is full|SQLITE_FULL/.test(text), text);
    check('s9 return-to-real: relaunch+exit, no window, flag removed',
      res.flags.relaunch === 1 && res.flags.exit[0] === 0 &&
      res.flags.window === 0 &&
      !fs.existsSync(path.join(userData, 'training-mode.flag')),
      JSON.stringify(res.flags));
    check('s9 real db untouched, training name unchanged',
      readDb(path.join(userData, 'pharmacy.db')).pharmacyName ===
        'صيدلية حقيقية 72' &&
      readDb(path.join(trainingDir, 'pharmacy.db')).pharmacyName ===
        'اسم تدريب قديم');

    /* 9b) Same failure, user chooses close: flag stays so the
           next boot retries training after freeing space. */
    writeFlag();
    const res2 = runChild({
      mode: 'training-fail',
      indexPath: path.join(REPO, 'index.js'),
      appData,
      dialogs: { message: [1] }
    });
    check('s9b close choice: quit, no window, flag kept for retry',
      res2.flags.quit === 1 && res2.flags.window === 0 &&
      fs.existsSync(path.join(userData, 'training-mode.flag')),
      JSON.stringify(res2.flags));
  }

  /* 10) Disk full during training seed itself: Arabic dialog,
         seed rolled back (0 users), training mark persisted. */
  {
    const appData = path.join(root, 's10-appdata');
    const userData = path.join(appData, 'pharmacysystem');
    const trainingDir = path.join(appData, 'pharmacysystem-training');
    fs.mkdirSync(userData, { recursive: true });
    await seedDb(trainingDir, (db) => {
      db.exec(
        'CREATE TRIGGER fail_full BEFORE INSERT ON users BEGIN ' +
        "SELECT RAISE(ABORT, 'database or disk is full'); END");
    });
    fs.writeFileSync(path.join(userData, 'training-mode.flag'),
      new Date().toISOString());
    fs.writeFileSync(path.join(userData, 'training-pharmacy-name.txt'),
      'صيدلية زرع ممتلئ');
    const res = runChild({
      mode: 'training-fail',
      indexPath: path.join(REPO, 'index.js'),
      appData,
      dialogs: { message: [0] }
    });
    const text = dialogText(res);
    const tdb = new Database(
      path.join(trainingDir, 'pharmacy.db'), { readonly: true });
    const tUsers = tdb.prepare('SELECT COUNT(*) AS c FROM users').get().c;
    const tMarkRow = tdb.prepare(
      "SELECT value FROM settings WHERE key='is_training_db'").get();
    tdb.close();
    check('s10 seed disk-full dialog Arabic, no raw English',
      text.includes('تعذر فتح وضع التدريب') &&
      text.includes('القرص ممتلئ') &&
      !/database or disk is full|SQLITE_FULL/.test(text), text);
    check('s10 seed rolled back, mark persisted, flag removed',
      tUsers === 0 && !!tMarkRow && tMarkRow.value === '1' &&
      res.flags.window === 0 &&
      !fs.existsSync(path.join(userData, 'training-mode.flag')),
      'users=' + tUsers + ' mark=' + JSON.stringify(tMarkRow));
  }

  console.log(`phase72 node: ${checks - failures}/${checks}`);
  process.exit(failures ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
