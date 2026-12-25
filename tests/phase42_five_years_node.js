'use strict';

// =============================================================
// Phase 42 — محاكاة استخدام خمس سنوات لبرشامة كاملة (2.14.2)
// =============================================================
// صيدلية واقعية 60 شهرًا (2027-01-01 .. 2031-12-31) تُشغَّل
// بالـ Handlers الحقيقية من index.js: تُستخرج شريحة متصلة
// واحدة من «const insertCashbox» حتى نهاية backup:restore —
// أي كل قنوات IPC الـ92 كما هي حرفيًا (بيع/مرتجع/شراء/مرتجع
// شراء/مصروفات/خزينة/عملاء/جرد/ورديات/تقارير/مستخدمين/
// صلاحيات/إعدادات/دليل أدوية/طلبات/ملاحظات/تصدير/نسخ
// احتياطي/استعادة) على قاعدة database.js الحقيقية، بلا أي
// تعديل في كود الإنتاج. ملصقات الأسعار تُستخرج من index.html
// بنفس أسلوب phase41 وتُتحقق عند كل تغيير سعر.
//
// ما هو مُحاكى (موثّق، لا يمس منطق الإنتاج):
//   * Electron (app/dialog/ipcMain) — الحوارات تعيد مسارات
//     ملفات مؤقتة يختارها السائق.
//   * الساعة: global.Date مضبوطة على ساعة المحاكاة
//     (Africa/Cairo)، وصفوف اليوم تُختم زمنيًا في نهاية اليوم
//     داخل نافذة وردية منفّذها (created_by) — ضغط زمني فقط.
//     حدّ معروف: date('now') داخل SQL تبقى على تاريخ الجهاز
//     الحقيقي، فالتشغيلات المنتهية في زمن المحاكاة تُشطب
//     بالجرد أول كل شهر قبل البيع (كما تفعل الصيدلية فعلًا)،
//     ورفض البيع من تشغيلة منتهية بذاته مغطى في بطاريات
//     أخرى بتواريخ ماضية حقيقية (mega/aging).
//   * الجلسة: الترخيص الحقيقي مرتبط بجهاز وموقّع بمفتاح
//     البائع، فلا دخول هنا؛ حساب المالك يُزرع بهاش
//     hashPassword الحقيقي وبقية المستخدمين بـ users:create
//     الحقيقي، والجلسة تُبدَّل بينهم كما يفعل تسجيل الدخول،
//     بينما requirePermission/requireLogin الحقيقيان يفرضان
//     الصلاحيات على كل عملية. رفض الدخول بلا ترخيص يُتحقق
//     منه صراحة في البداية.
//   * synchronous = OFF لسرعة المحاكاة فقط (الإنتاج FULL،
//     ومغطى بـ crash fuzz).
//
// نموذج مستقل (قروش صحيحة) يتنبأ بالمخزون بأصغر وحدة لكل
// دواء وبأرصدة العملاء، ومعادلات عبر الجداول تتحقق شهريًا:
// المخزون، الدرج، تقسيم الفواتير والمرتجعات، الديون، الربح،
// لا سالب مستحيل، لا كسور دون القرش، سجل العمليات لا ينقص.
// بذرة عشوائية ثابتة: الخمس سنوات نفسها في كل تشغيل.
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
const MONTHS = Math.max(1, Math.min(240,
  Number(process.env.PHASE42_MONTHS || 60) || 60));

let checks = 0;
let failures = 0;
const failSamples = [];
function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    if (failSamples.length < 30) {
      failSamples.push(name +
        (detail !== undefined ? ' :: ' + detail : ''));
    }
  }
}

// --- RNG (mulberry32, fixed seed) ------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(0x42F17E);
const ri = (n) => Math.floor(rand() * n);
const pick = (arr) => arr[ri(arr.length)];
const chance = (p) => rand() < p;

// --- Simulated clock (Africa/Cairo local time) -----------------
const RealDate = Date;
let simNowMs = new RealDate(2027, 0, 1, 9, 0, 0).getTime();
class SimDate extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [simNowMs]));
  }
  static now() { return simNowMs; }
}
global.Date = SimDate;
function setSim(year, month, day, hour, minute) {
  simNowMs = new RealDate(
    year, month - 1, day, hour || 0, minute || 0, 0).getTime();
}
function simParts() {
  const d = new RealDate(simNowMs);
  return {
    y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(),
    dow: d.getDay()
  };
}
const pad2 = (n) => String(n).padStart(2, '0');
function dateText(y, m, d) {
  return y + '-' + pad2(m) + '-' + pad2(d);
}
function simTodayText() {
  const p = simParts();
  return dateText(p.y, p.m, p.d);
}
function addMonths(y, m, delta) {
  const total = (y * 12 + (m - 1)) + delta;
  return { y: Math.floor(total / 12), m: (total % 12) + 1 };
}
function monthEndText(y, m) {
  const last = new RealDate(y, m, 0).getDate();
  return dateText(y, m, last);
}

// --- Electron stub ----------------------------------------------
// Five years of database + backups + exports outgrow a small
// tmpfs, so the working directory lives on disk under the
// workspace and is removed after a green run (kept, and its
// path printed, when anything fails).
const tempBase = process.env.PHASE42_TMPDIR ||
  path.join(os.homedir(), 'workspace');
const tempDir = fs.mkdtempSync(path.join(tempBase, '.phase42-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let dialogSavePath = null;
let dialogOpenPath = null;
const dialog = {
  showSaveDialog: async () => (dialogSavePath
    ? { canceled: false, filePath: dialogSavePath }
    : { canceled: true }),
  showOpenDialog: async () => (dialogOpenPath
    ? { canceled: false, filePaths: [dialogOpenPath] }
    : { canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 })
};
const appFlags = { relaunch: 0, quit: 0, exit: 0 };
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.14.2-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => { appFlags.relaunch++; },
  quit: () => { appFlags.quit++; },
  exit: () => { appFlags.exit++; }
};
const electronStub = {
  app,
  ipcMain,
  BrowserWindow: function () {},
  dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  shell: {}
};
const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};

const db = require(path.join(REPO, 'database.js'));
db.pragma('synchronous = OFF'); // simulation speed only

// Globals the extracted slice expects from index.js head.
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {},
  loadFile: () => {},
  isMinimized: () => false,
  focus: () => {},
  close: () => {}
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
const { buildXlsx, parseXlsx, writeXlsxStreaming } = require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}

// Backup/restore helpers inside the handler slice use the
// Database constructor and core-table constants declared in
// the index.js head, before insertCashbox; extract that block
// verbatim too (it ends where app startup begins).
const headConstants = sliceBetween(
  INDEX_JS, "const Database = require('better-sqlite3');",
  'app.whenReady().then(() => {');
const combined = headConstants + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n;__exports.runAutoBackup = runAutoBackup;' +
  '\n;__exports.backupsDir = backupsDir;');

check('all real IPC handlers loaded', Object.keys(handlers).length >= 90,
  Object.keys(handlers).length);

async function call(channel, ...args) {
  return handlers[channel](null, ...args);
}
function callSync(channel, ...args) {
  return handlers[channel](null, ...args);
}
function expectThrow(name, fn) {
  try {
    fn();
  } catch (error) {
    stats.refusals++;
    return error;
  }
  check(name + ' refused', false, 'no error thrown');
  return null;
}

// --- Stats -------------------------------------------------------
let shiftDiscountCapPercent = 20;
const stats = {
  months: 0, days: 0, medicinesImported: 0, medicinesAdded: 0,
  sales: 0, saleItems: 0, saleReturns: 0, purchases: 0,
  purchaseItems: 0, purchaseReturns: 0, expenses: 0,
  customerPayments: 0, shiftClosings: 0, inventoryCounts: 0,
  expiryWriteOffs: 0, priceChanges: 0, labelsVerified: 0,
  backups: 0, backupDrills: 0, exports: 0, requests: 0,
  notes: 0, manualTreasury: 0, refusals: 0, permissionDenials: 0,
  deferredSales: 0, discountedSales: 0, stripLines: 0,
  tabletLines: 0, boxLines: 0, varianceClosings: 0
};

// --- Money helpers (integer cents) -------------------------------
const C = (v) => Math.round(Number(v) * 100);
const EGP = (cents) => cents / 100;
// Owner rule (2026-12-19): every selling price and every
// discount amount rounds UP to the nearest 0.50 EGP; purchase
// prices stay at piaster precision. The model tracks the
// effective (rounded) selling price, like the stored rows.
const roundUp50 = (cents) =>
  cents <= 0 ? 0 : Math.floor((cents + 49) / 50) * 50;
function derivedStripC(priceC, spb) {
  if (!spb || priceC <= 0) return 0;
  const step = spb * 50;
  return Math.floor((priceC + step - 1) / step) * 50;
}
function derivedTabletC(stripC, tps) {
  if (!tps || stripC <= 0) return 0;
  const step = tps * 50;
  return Math.floor((stripC + step - 1) / step) * 50;
}
// Price of a demand in smallest units, mirroring the handler's
// decomposition (full boxes + strips + tablets).
function demandPriceC(med, demandUnits) {
  if (!med.spb) return demandUnits * med.priceC;
  const fullBoxes = Math.floor(demandUnits / med.upb);
  const rem = demandUnits % med.upb;
  const remStrips = Math.floor(rem / med.ups);
  const remTablets = rem % med.ups;
  let total = fullBoxes * med.priceC;
  if (remStrips > 0 || remTablets > 0) {
    const stripC = derivedStripC(med.priceC, med.spb);
    total += remStrips * stripC;
    if (remTablets > 0) {
      total += remTablets * derivedTabletC(stripC, med.ups);
    }
  }
  return total;
}

// --- Model -------------------------------------------------------
const meds = new Map(); // id -> model medicine
const customersModel = new Map(); // id -> balance cents
let pharmacyName = 'صيدلية الندى';
let prevAuditCount = 0;

function registerMed(row, popularity) {
  const spb = row.strips_per_box || null;
  const tpb = row.tablets_per_box || null;
  const med = {
    id: row.id,
    name: row.name,
    barcode: row.barcode || null,
    priceC: roundUp50(C(row.selling_price)),
    spb,
    tpb,
    upb: tpb || spb || 1,
    ups: tpb ? tpb / spb : 1,
    buyC: 0,
    stockUnits: 0,
    archived: false,
    popularity: popularity || 0,
    minStock: row.min_stock || 10
  };
  meds.set(med.id, med);
  return med;
}

// --- Day-end restamping ------------------------------------------
// Rows created during a simulated day carry the real clock's
// CURRENT_TIMESTAMP; restamp them into the simulated day, inside
// the acting user's shift window (owner 09-12, morning 09-16,
// evening 16-23), deterministically spread by row id.
const RESTAMP_TABLES = [
  ['sales', 'created_by'], ['sale_returns', 'created_by'],
  ['purchases', 'created_by'], ['purchase_returns', 'created_by'],
  ['expenses', 'created_by'], ['cashbox_transactions', 'created_by'],
  ['customer_payments', 'created_by'], ['inventory_counts', 'created_by'],
  ['customers', 'created_by'], ['customer_requests', 'created_by'],
  ['shift_notes', 'created_by'], ['audit_log', 'user_id'],
  ['batches', null], ['medicines', null], ['suppliers', null],
  ['users', null], ['opened_stock', 'created_by'],
  ['shift_closings', null]
];
let watermarks = {};
function snapshotWatermarks() {
  watermarks = {};
  for (const [table] of RESTAMP_TABLES) {
    watermarks[table] = db.prepare(
      'SELECT COALESCE(MAX(id), 0) AS m FROM ' + table).get().m;
  }
}
let userWindows = new Map(); // userId -> [startHour, endHour]
function restampDay() {
  const p = simParts();
  for (const [table, actorCol] of RESTAMP_TABLES) {
    const wm = watermarks[table] || 0;
    const rows = db.prepare(
      'SELECT id' + (actorCol ? ', ' + actorCol + ' AS actor' : '') +
      ' FROM ' + table + ' WHERE id > ?').all(wm);
    if (!rows.length) continue;
    const update = db.prepare(
      'UPDATE ' + table + ' SET created_at = ? WHERE id = ?');
    const tx = db.transaction(() => {
      for (const row of rows) {
        const win = (actorCol && userWindows.get(row.actor)) ||
          [9, 12];
        const spanMin = (win[1] - win[0]) * 60 - 2;
        const offsetMin = 1 + ((row.id * 37) % spanMin);
        const when = new RealDate(
          p.y, p.m - 1, p.d, win[0], 0, 0).getTime() +
          offsetMin * 60000 + (row.id % 50) * 1000;
        const text = new RealDate(when).toISOString()
          .slice(0, 19).replace('T', ' ');
        update.run(text, row.id);
      }
    });
    tx();
  }
  // fulfilled/done stamps follow their row's restamped creation.
  db.prepare(`UPDATE customer_requests
    SET fulfilled_at = created_at
    WHERE fulfilled_at IS NOT NULL AND id > ?`)
    .run(watermarks.customer_requests || 0);
  db.prepare(`UPDATE shift_notes SET done_at = created_at
    WHERE done_at IS NOT NULL AND id > ?`)
    .run(watermarks.shift_notes || 0);
}

// --- Labels (real renderer code, as in phase41) ------------------
const labelDriver = (() => {
  const normStart = INDEX_HTML.indexOf('function normalizeArabic(text) {');
  const normEnd = INDEX_HTML.indexOf('\n}\n', normStart) + 3;
  const printStart = INDEX_HTML.indexOf('const PRINT_SECTION_IDS');
  const printEnd = INDEX_HTML.indexOf('function printDocument(size) {');
  const labelsStart = INDEX_HTML.indexOf('// ملصقات الأسعار (2.14.2');
  const endMarker = "addEventListener('click', printSelectedLabels);";
  const labelsEnd = INDEX_HTML.indexOf(endMarker) + endMarker.length;
  check('labels JS extracted from index.html',
    normStart >= 0 && printStart >= 0 && labelsStart >= 0);
  const normalizeJs = INDEX_HTML.slice(normStart, normEnd);
  const printJs = INDEX_HTML.slice(printStart, printEnd);
  const labelsJs = INDEX_HTML.slice(labelsStart, labelsEnd);
  // Labels print reads the training-mode flag, declared outside
  // the labels slice; extract its declaration verbatim (false =
  // real pharmacy, which is what this simulation runs as).
  const trainingDecl = INDEX_HTML.match(
    /let trainingModeActive = false;/);
  check('trainingModeActive declaration extracted',
    !!trainingDecl);
  // Label prices round UP to the nearest 0.50 EGP via helpers
  // declared outside the labels slice; extract both verbatim.
  const roundStart = INDEX_HTML.indexOf(
    'function roundedSellingPriceCents(sellingPrice) {');
  const roundEnd = INDEX_HTML.indexOf(
    '\n}\n', INDEX_HTML.indexOf(
      'function roundedSellingPrice(sellingPrice) {')) + 3;
  check('roundedSellingPrice helpers extracted',
    roundStart >= 0 && roundEnd > roundStart);
  const roundJs = INDEX_HTML.slice(roundStart, roundEnd);

  class El {
    constructor(tag) {
      this.tagName = (tag || 'div').toUpperCase();
      this.children = []; this.className = ''; this.textContent = '';
      this.value = ''; this.checked = false; this.id = '';
      this.props = {}; this.handlers = {};
      const classes = new Set();
      this.classList = {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c)
      };
      this.style = { setProperty: (k, v) => { this.props[k] = v; } };
    }
    appendChild(child) { this.children.push(child); return child; }
    replaceChildren() { this.children = []; }
    addEventListener(type, fn) { this.handlers[type] = fn; }
    scrollIntoView() {}
    focus() {}
  }
  const registry = {};
  ['labelsMessage', 'labelCopies', 'labelSize', 'labelsGrid',
    'labelSearch', 'labelsMedicineList', 'printLabelsBtn',
    'labelPaper', 'labelsPrint', 'invoicePrint', 'purchasePrint',
    'returnPrint', 'shiftPrint', 'reportPrint', 'sales',
    'salesSearch'].forEach((id) => {
    registry[id] = new El('div'); registry[id].id = id;
  });
  registry.labelCopies.value = '1';
  registry.labelSize.value = 'medium';
  registry.labelPaper.value = 'a4';
  const document = {
    getElementById: (id) => registry[id] || null,
    createElement: (tag) => new El(tag),
    head: { appendChild: (el) => { registry[el.id] = el; } },
    body: new El('body')
  };
  let labelMeds = [];
  const api = { getMedicines: async () => labelMeds.map((m) => ({ ...m })) };
  let appSettings = { pharmacy_name: pharmacyName };
  eval(normalizeJs + '\n' + trainingDecl[0] + '\n' + roundJs +
    '\n' + printJs +
    '\n' + labelsJs +
    '\n;__exports.labels = { loadLabelsPanel, printSelectedLabels,' +
    ' hidePrintSection,' +
    ' setData: (medsIn, name) => { labelMeds = medsIn;' +
    '   appSettings = { pharmacy_name: name }; },' +
    ' select: (ids) => { selectedLabelMedicineIds.clear();' +
    '   ids.forEach((id) => selectedLabelMedicineIds.add(id)); },' +
    ' grid: () => registry.labelsGrid.children };');
  return __exports.labels;
})();

async function verifyLabels(changedMeds, where) {
  if (!changedMeds.length) return;
  labelDriver.setData(changedMeds.map((m) => ({
    id: m.id, name: m.name, barcode: m.barcode || '',
    selling_price: EGP(m.priceC)
  })), pharmacyName);
  await labelDriver.loadLabelsPanel();
  labelDriver.select(changedMeds.map((m) => m.id));
  labelDriver.printSelectedLabels();
  const grid = labelDriver.grid();
  check(where + ': label count', grid.length === changedMeds.length,
    grid.length + ' vs ' + changedMeds.length);
  let ok = grid.length === changedMeds.length;
  for (let i = 0; i < Math.min(grid.length, changedMeds.length); i++) {
    const parts = grid[i].children.map((p) => [p.className, p.textContent]);
    const wantPrice = EGP(changedMeds[i].priceC).toFixed(2) + ' جنيه';
    const priceText = parts[parts.length - 1][1];
    if (priceText !== wantPrice) ok = false;
    if (pharmacyName && parts[0][1] !== pharmacyName) ok = false;
    stats.labelsVerified++;
  }
  check(where + ': labels carry current name + price', ok);
  labelDriver.hidePrintSection('labelsPrint');
}

// --- Invariants ----------------------------------------------------
function sqlOne(sql) {
  return db.prepare(sql).get();
}
function drawerEquationC() {
  const r = sqlOne(`
    SELECT
      (SELECT COALESCE(SUM(amount),0) FROM cashbox_transactions
        WHERE direction='in')
      - (SELECT COALESCE(SUM(amount),0) FROM cashbox_transactions
        WHERE direction='out') AS balance,
      (SELECT COALESCE(SUM(paid_cash),0) FROM sales) AS sale_cash,
      (SELECT COALESCE(SUM(cash_refund),0) FROM sale_returns)
        AS cash_refunds,
      (SELECT COALESCE(SUM(amount),0) FROM expenses) AS expenses,
      (SELECT COALESCE(SUM(total),0) FROM purchases) AS purchases,
      (SELECT COALESCE(SUM(total_refund),0) FROM purchase_returns)
        AS purchase_refunds,
      (SELECT COALESCE(SUM(amount),0) FROM customer_payments
        WHERE COALESCE(payment_method,'cash')='cash') AS cust_cash,
      (SELECT COALESCE(SUM(CASE WHEN direction='in'
          THEN amount ELSE -amount END),0)
        FROM cashbox_transactions WHERE source='manual') AS manual_net
  `);
  const expected = C(r.sale_cash) - C(r.cash_refunds) - C(r.expenses)
    - C(r.purchases) + C(r.purchase_refunds) + C(r.cust_cash)
    + C(r.manual_net);
  return { balanceC: C(r.balance), expectedC: expected };
}

function monthlyInvariants(monthLabel, deep) {
  setSession(users.owner, 9);
  // Stock equation per medicine (smallest unit).
  const dbStock = new Map();
  for (const row of db.prepare(`
      SELECT m.id AS id,
        COALESCE(b.boxes,0) AS boxes,
        COALESCE(o.opened,0) AS opened
      FROM medicines m
      LEFT JOIN (SELECT medicine_id, SUM(quantity) AS boxes
        FROM batches GROUP BY medicine_id) b ON b.medicine_id = m.id
      LEFT JOIN (SELECT medicine_id, SUM(strips_remaining) AS opened
        FROM opened_stock GROUP BY medicine_id) o
        ON o.medicine_id = m.id`).all()) {
    dbStock.set(row.id, row);
  }
  let stockBad = 0;
  let stockSample = '';
  for (const med of meds.values()) {
    const row = dbStock.get(med.id);
    const dbUnits = row ? row.boxes * med.upb + row.opened : 0;
    if (dbUnits !== med.stockUnits) {
      stockBad++;
      if (!stockSample) {
        stockSample = 'med ' + med.id + ' model ' + med.stockUnits +
          ' db ' + dbUnits;
      }
    }
  }
  check(monthLabel + ': stock equation every medicine',
    stockBad === 0, stockBad + ' bad; ' + stockSample);

  const drawer = drawerEquationC();
  check(monthLabel + ': drawer equation to the piaster',
    drawer.balanceC === drawer.expectedC,
    'balance ' + drawer.balanceC + ' expected ' + drawer.expectedC);

  const splits = sqlOne(`
    SELECT
      (SELECT COUNT(*) FROM sales WHERE ABS(
        ROUND(total*100) - (ROUND(COALESCE(paid_cash,0)*100)
        + ROUND(COALESCE(paid_card,0)*100)
        + ROUND(COALESCE(paid_wallet,0)*100)
        + ROUND(COALESCE(paid_instapay,0)*100)
        + ROUND(COALESCE(deferred_amount,0)*100))) > 0)
        AS sale_split_bad,
      (SELECT COUNT(*) FROM sale_returns WHERE ABS(
        ROUND(total_refund*100) - (ROUND(COALESCE(cash_refund,0)*100)
        + ROUND(COALESCE(card_refund,0)*100)
        + ROUND(COALESCE(wallet_refund,0)*100)
        + ROUND(COALESCE(instapay_refund,0)*100)
        + ROUND(COALESCE(deferred_credit,0)*100))) > 0)
        AS return_split_bad,
      (SELECT COALESCE(SUM(ROUND(total*100)),0) FROM sales)
        AS sales_net_c,
      (SELECT COALESCE(SUM(ROUND(line_total*100)),0) FROM sale_items)
        AS lines_c,
      (SELECT COALESCE(SUM(ROUND(discount*100)),0) FROM sales)
        AS discount_c,
      (SELECT COALESCE(SUM(ROUND(total_refund*100)),0)
        FROM sale_returns) AS refunds_c,
      (SELECT COALESCE(SUM(ROUND(line_total*100)),0)
        FROM sale_return_items) AS return_lines_c
  `);
  check(monthLabel + ': every invoice split sums to its net',
    splits.sale_split_bad === 0, splits.sale_split_bad);
  check(monthLabel + ': every return split sums to its refund',
    splits.return_split_bad === 0, splits.return_split_bad);
  check(monthLabel + ': sales net = lines - discount',
    splits.sales_net_c === splits.lines_c - splits.discount_c,
    splits.sales_net_c + ' vs ' +
      (splits.lines_c - splits.discount_c));
  check(monthLabel + ': refunds = return lines (discount-factored)',
    splits.refunds_c === splits.return_lines_c,
    splits.refunds_c + ' vs ' + splits.return_lines_c);

  // Customer balances: model vs table equation.
  const custRows = db.prepare(`
    SELECT c.id AS id,
      COALESCE(d.total_deferred,0) - COALESCE(p.total_paid,0)
        - COALESCE(cr.return_credits,0) AS balance
    FROM customers c
    LEFT JOIN (SELECT customer_id, SUM(deferred_amount)
        AS total_deferred FROM sales
        WHERE customer_id IS NOT NULL GROUP BY customer_id) d
      ON d.customer_id = c.id
    LEFT JOIN (SELECT customer_id, SUM(amount) AS total_paid
        FROM customer_payments GROUP BY customer_id) p
      ON p.customer_id = c.id
    LEFT JOIN (SELECT s.customer_id AS customer_id,
        SUM(sr.deferred_credit) AS return_credits
        FROM sale_returns sr JOIN sales s ON s.id = sr.sale_id
        WHERE s.customer_id IS NOT NULL GROUP BY s.customer_id) cr
      ON cr.customer_id = c.id`).all();
  let custBad = 0;
  let receivablesC = 0;
  for (const row of custRows) {
    const modelC = customersModel.get(row.id) || 0;
    if (C(row.balance) !== modelC) custBad++;
    if (modelC > 0) receivablesC += modelC;
  }
  check(monthLabel + ': customer balances model = tables',
    custBad === 0, custBad + ' bad');

  // Home/treasury drawer is the chain expectation, not the
  // all-time cashbox sum: last counted closing + net drawer
  // movements after its cutoff (a counted closing resets the
  // chain; this simulation never runs an owner settlement).
  const lastClosing = sqlOne(`
    SELECT counted_cents, cashbox_cutoff_id, period_to
    FROM shift_closings
    ORDER BY datetime(period_to) DESC, id DESC LIMIT 1`);
  const settlements = sqlOne(
    'SELECT COUNT(*) AS c FROM owner_settlements').c;
  let chainExpectedC = drawer.balanceC;
  if (lastClosing && settlements === 0) {
    const after = db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN direction = 'in'
        THEN amount ELSE -amount END), 0) AS net
      FROM cashbox_transactions
      WHERE source <> 'owner_settlement'
        AND id > ?
        AND datetime(created_at) >=
          datetime(?, '-1 second')`).get(
      lastClosing.cashbox_cutoff_id || 0,
      lastClosing.period_to);
    chainExpectedC = lastClosing.counted_cents + C(after.net);
  }
  const home = callSync('reports:getHomeSummary');
  check(monthLabel + ': home drawer = chain expectation',
    C(home.drawer_balance) === chainExpectedC,
    home.drawer_balance + ' vs ' + EGP(chainExpectedC));
  check(monthLabel + ': home receivables = sum of positive debts',
    C(home.total_receivables) === receivablesC,
    home.total_receivables + ' vs ' + EGP(receivablesC));
  const treasury = callSync('treasury:getSummary');
  check(monthLabel + ': treasury balance = chain expectation',
    C(treasury.balance) === chainExpectedC,
    treasury.balance + ' vs ' + EGP(chainExpectedC));

  // No impossible negatives / opened-lot integrity.
  const neg = sqlOne(`
    SELECT
      (SELECT COUNT(*) FROM batches WHERE quantity < 0) AS neg_batch,
      (SELECT COUNT(*) FROM opened_stock
        WHERE strips_remaining < 0
           OR strips_remaining > strips_total) AS bad_opened,
      (SELECT COUNT(*) FROM opened_stock
        WHERE cost_out_cents < 0
           OR cost_out_cents > box_cost_cents) AS bad_cost,
      (SELECT COUNT(*) FROM opened_stock
        WHERE strips_remaining = 0
          AND cost_out_cents <> box_cost_cents) AS unclosed_cost,
      (SELECT COUNT(*) FROM sale_items si
        WHERE NOT EXISTS (SELECT 1 FROM sale_item_batches sib
            WHERE sib.sale_item_id = si.id)
          AND NOT EXISTS (SELECT 1 FROM sale_item_opened sio
            WHERE sio.sale_item_id = si.id)) AS orphan_lines,
      (SELECT COUNT(*) FROM sale_item_batches sib
        JOIN batches b ON b.id = sib.batch_id
        JOIN sale_items si ON si.id = sib.sale_item_id
        JOIN sales s ON s.id = si.sale_id
        WHERE date(b.expiry_date) <
              date(s.created_at, 'localtime')) AS expired_allocs
  `);
  check(monthLabel + ': no negative batch stock', neg.neg_batch === 0);
  check(monthLabel + ': opened lots within their box',
    neg.bad_opened === 0, neg.bad_opened);
  check(monthLabel + ': opened cost_out within box cost',
    neg.bad_cost === 0, neg.bad_cost);
  check(monthLabel + ': emptied opened lots close on box cost',
    neg.unclosed_cost === 0, neg.unclosed_cost);
  check(monthLabel + ': every sale line has an allocation',
    neg.orphan_lines === 0, neg.orphan_lines);
  check(monthLabel + ': no allocation from an expired batch',
    neg.expired_allocs === 0, neg.expired_allocs);

  // Sub-piaster scan on money columns.
  const sub = sqlOne(`
    SELECT
      (SELECT COUNT(*) FROM sales
        WHERE ABS(total*100 - ROUND(total*100)) > 0.001)
      + (SELECT COUNT(*) FROM sale_items
        WHERE ABS(line_total*100 - ROUND(line_total*100)) > 0.001)
      + (SELECT COUNT(*) FROM cashbox_transactions
        WHERE ABS(amount*100 - ROUND(amount*100)) > 0.001)
      + (SELECT COUNT(*) FROM expenses
        WHERE ABS(amount*100 - ROUND(amount*100)) > 0.001)
      + (SELECT COUNT(*) FROM purchases
        WHERE ABS(total*100 - ROUND(total*100)) > 0.001)
      + (SELECT COUNT(*) FROM customer_payments
        WHERE ABS(amount*100 - ROUND(amount*100)) > 0.001)
      AS bad
  `);
  check(monthLabel + ': no sub-piaster fractions', sub.bad === 0,
    sub.bad);

  const auditCount = sqlOne(
    'SELECT COUNT(*) AS c FROM audit_log').c;
  check(monthLabel + ': audit log only grows',
    auditCount >= prevAuditCount,
    auditCount + ' < ' + prevAuditCount);
  prevAuditCount = auditCount;

  if (deep) {
    // Profit (all periods) vs independent component sums.
    const profit = callSync('reports:getProfit', 'all');
    const comp = sqlOne(`
      SELECT
        (SELECT COALESCE(SUM(line_total),0) FROM sale_items)
          AS lines,
        (SELECT COALESCE(SUM(discount),0) FROM sales) AS discount,
        (SELECT COALESCE(SUM(line_total),0) FROM sale_return_items)
          AS return_lines,
        (SELECT COALESCE(SUM(sib.quantity*sib.unit_cost),0)
          FROM sale_item_batches sib
          JOIN sale_items si ON si.id = sib.sale_item_id
          WHERE si.cost_recorded = 1) AS batch_cost,
        (SELECT COALESCE(SUM(sio.total_cost),0)
          FROM sale_item_opened sio
          JOIN sale_items si ON si.id = sio.sale_item_id
          WHERE si.cost_recorded = 1) AS opened_cost,
        (SELECT COALESCE(SUM(srib.quantity*srib.unit_cost),0)
          FROM sale_return_item_batches srib
          JOIN sale_return_items sri
            ON sri.id = srib.sale_return_item_id
          JOIN sale_items si ON si.id = sri.sale_item_id
          WHERE si.cost_recorded = 1) AS return_batch_cost,
        (SELECT COALESCE(SUM(srio.total_cost),0)
          FROM sale_return_item_opened srio
          JOIN sale_return_items sri
            ON sri.id = srio.sale_return_item_id
          JOIN sale_items si ON si.id = sri.sale_item_id
          WHERE si.cost_recorded = 1) AS return_opened_cost,
        (SELECT COALESCE(SUM(CASE WHEN direction='out'
            THEN amount ELSE -amount END),0)
          FROM cashbox_transactions
          WHERE source IN ('expense','expense_reversal',
            'expense_adjustment')) AS expenses_net,
        (SELECT COALESCE(SUM(
            CASE WHEN ic.unit IN (1,2)
            THEN ic.difference * os.box_cost_cents * 1.0
              / os.strips_total / 100.0
            ELSE ic.difference * b.purchase_price END),0)
          FROM inventory_counts ic
          JOIN batches b ON b.id = ic.batch_id
          LEFT JOIN opened_stock os ON os.id = ic.opened_id)
          AS adjustment
    `);
    const netSalesC = C(comp.lines) - C(comp.discount) -
      C(comp.return_lines);
    const netCostC = C(comp.batch_cost) + C(comp.opened_cost) -
      C(comp.return_batch_cost) - C(comp.return_opened_cost);
    const expectedNetProfitC = netSalesC - netCostC -
      C(comp.expenses_net) + Math.round(comp.adjustment * 100);
    check(monthLabel + ': profit report = independent components',
      Math.abs(C(profit.net_profit) - expectedNetProfitC) <= 1,
      'report ' + profit.net_profit + ' expected ' +
        EGP(expectedNetProfitC));
    check(monthLabel + ': profit net sales component',
      C(profit.total_sales) === netSalesC,
      profit.total_sales + ' vs ' + EGP(netSalesC));
    const fk = db.pragma('foreign_key_check');
    check(monthLabel + ': foreign keys clean', fk.length === 0,
      fk.length);
  }
  return { drawerC: drawer.balanceC, receivablesC, auditCount };
}

// --- Setup ---------------------------------------------------------
const users = {}; // key -> {id, username, display_name, role}
function setSession(user, startedHour) {
  const p = simParts();
  const row = db.prepare(
    'SELECT permissions_override FROM users WHERE id = ?')
    .get(user.id);
  __exports.setUser({
    id: user.id,
    username: user.username,
    display_name: user.display_name,
    role: user.role,
    permissions_override: row ? row.permissions_override : null,
    startedAt: new RealDate(
      p.y, p.m - 1, p.d, startedHour || 9, 0, 0).toISOString()
  });
}

function setup() {
  setSim(2027, 1, 1, 9, 0);
  // License gate is real: no activation on this machine, so
  // setup/login refuse. The owner row is seeded with the real
  // hashPassword; everyone else via the real users:create.
  expectThrow('auth:setupOwner without license', () =>
    callSync('auth:setupOwner', {
      username: 'owner', displayName: 'المالك',
      password: 'owner-pass-42'
    }));
  const ownerId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES ('owner', 'المالك', ?, 'owner')`)
    .run(__exports.hashPassword('owner-pass-42')).lastInsertRowid);
  users.owner = {
    id: ownerId, username: 'owner',
    display_name: 'المالك', role: 'owner'
  };
  expectThrow('auth:login without license', () =>
    callSync('auth:login', {
      username: 'owner', password: 'owner-pass-42'
    }));
  const lic = callSync('license:getStatus');
  check('license status reports unactivated machine',
    lic.licensed === false, JSON.stringify(lic));

  setSession(users.owner, 9);
  userWindows.set(ownerId, [9, 12]);
  callSync('settings:update', {
    pharmacy_name: pharmacyName,
    pharmacy_phone: '01001234567',
    whatsapp_number: '201001234567',
    expiry_alert_days: '30',
    shift_discount_cap_percent: '20'
  });

  const morning = callSync('users:create', {
    username: 'morning1', displayName: 'وردية صباحية',
    password: 'morning-pass-42', role: 'morning'
  });
  const evening = callSync('users:create', {
    username: 'evening1', displayName: 'وردية مسائية',
    password: 'evening-pass-42', role: 'evening'
  });
  users.morning = {
    id: morning.id, username: 'morning1',
    display_name: 'وردية صباحية', role: 'morning'
  };
  users.evening = {
    id: evening.id, username: 'evening1',
    display_name: 'وردية مسائية', role: 'evening'
  };
  userWindows.set(morning.id, [9, 16]);
  userWindows.set(evening.id, [16, 23]);

  // Security question set by the owner (real handler + hash).
  callSync('auth:setSecurityQuestion', {
    currentPassword: 'owner-pass-42',
    securityQuestion: 'اسم أول صيدلية عملت بها؟',
    securityAnswer: 'صيدلية النور القديمة'
  });
  const sq = callSync('auth:getSecurityQuestionStatus');
  check('security question recorded', sq && sq.isSet === true,
    JSON.stringify(sq));

  // Catalog: sample the bundled directory (every 9th entry,
  // ~3,053 medicines) and import through the real handler.
  const directory = JSON.parse(zlib.gunzipSync(fs.readFileSync(
    path.join(REPO, 'drug-directory.json.gz'))).toString('utf8'));
  check('drug directory present', directory.length > 20000,
    directory.length);
  const search = callSync('medicines:directorySearch', 'panadol');
  check('directory search finds panadol', search.matched > 0);
  const ids = [];
  for (let i = 0; i < directory.length; i += 9) ids.push(i);
  const imported = callSync('medicines:directoryImport', { ids });
  stats.medicinesImported = imported.inserted;
  check('directory sample imported', imported.inserted > 2900,
    JSON.stringify(imported).slice(0, 200));
  check('directory import no errors', imported.errors.length === 0);

  const rows = db.prepare(
    'SELECT * FROM medicines ORDER BY id').all();
  rows.forEach((row, idx) => {
    // Popularity: a moving core of ~650, the rest dormant
    // catalog (registered, rarely stocked) as in a real shop.
    const popularity = idx % 5 === 0
      ? 3 + rand() * 7
      : (idx % 5 === 1 ? 0.4 + rand() : 0);
    registerMed(row, popularity);
  });
  const withStrips = [...meds.values()].filter((m) => m.spb).length;
  const withTablets = [...meds.values()].filter((m) => m.tpb).length;
  check('catalog has strip-defined medicines', withStrips > 300,
    withStrips);
  check('catalog has tablet-defined medicines', withTablets > 100,
    withTablets);

  // Suppliers + customers.
  suppliers.length = 0;
  for (let i = 1; i <= 15; i++) {
    const r = callSync('suppliers:add', {
      name: 'مورد ' + i, phone: '010000000' + pad2(i),
      address: 'القاهرة'
    });
    suppliers.push(r.id);
  }
  for (let i = 1; i <= 120; i++) {
    const r = callSync('customers:add', {
      name: 'عميل ' + i, phone: '01110000' + String(100 + i)
    });
    customerIds.push(r.id);
    customersModel.set(r.id, 0);
  }

  // Opening capital into the drawer, then opening stock.
  callSync('treasury:addManual', {
    direction: 'in', amount: 1500000,
    notes: 'رأس مال افتتاحي من المالك'
  });
  stats.manualTreasury++;
  snapshotWatermarks();
  const core = [...meds.values()].filter((m) => m.popularity >= 3);
  purchaseFor(core, 1.6, 'افتتاحي');
  restampDay();
  check('opening stock purchased', stats.purchases > 0);
}

const suppliers = [];
const customerIds = [];
const returnableSales = []; // {saleId, customerId, lines:[...]}
const returnablePurchases = []; // {purchaseItemId, purchaseId, medId, batchId, qtyLeft}
const recentPayments = []; // {id, customerId, amountC}
const recentExpenses = []; // {id, amountC}
let invoiceSeq = 1000;

function expiryFor(monthsAhead) {
  const p = simParts();
  const t = addMonths(p.y, p.m, monthsAhead);
  return monthEndText(t.y, t.m);
}

// Buy stock for a list of medicines (target multiple of the
// popularity-based shelf level). Returns changed-price meds.
function purchaseFor(medList, levelFactor, label) {
  const changedPrices = [];
  const items = [];
  for (const med of medList) {
    // Shelf level in boxes, thinner for expensive medicines.
    const priceScale = Math.min(1.5,
      Math.max(0.15, 12000 / Math.max(1, med.priceC)));
    const targetBoxes = Math.max(3, Math.round(
      med.popularity * 1.8 * levelFactor * priceScale));
    const haveBoxes = Math.floor(med.stockUnits / med.upb);
    const need = targetBoxes - haveBoxes;
    if (need <= 0) continue;
    // Purchase price drifts around 68-84% of selling price.
    const ratio = 0.68 + rand() * 0.16;
    let buyC = Math.max(1, Math.round(med.priceC * ratio));
    if (med.buyC) {
      buyC = Math.max(1, Math.round(
        med.buyC * (0.97 + rand() * 0.08)));
      buyC = Math.min(buyC, Math.round(med.priceC * 0.92));
    }
    // Occasionally the supplier invoice carries a new selling
    // price (the owner reviews it at receiving).
    let sellC = med.priceC;
    if (chance(0.05)) {
      sellC = Math.max(25, Math.round(
        med.priceC * (chance(0.85) ? 1.03 + rand() * 0.07
          : 0.95 + rand() * 0.03)));
    }
    items.push({
      med, quantity: need, buyC, sellC,
      batchNumber: 'B' + (++invoiceSeq) + '-' + med.id,
      expiryDate: expiryFor(chance(0.12)
        ? 2 + ri(3) : 8 + ri(24))
    });
  }
  // Chunk into supplier invoices of <= 60 lines.
  for (let i = 0; i < items.length; i += 60) {
    const chunk = items.slice(i, i + 60);
    const result = callSync('purchases:complete', {
      supplierId: pick(suppliers),
      invoiceNumber: 'SUP-' + (++invoiceSeq),
      notes: label || undefined,
      items: chunk.map((it) => ({
        medicineId: it.med.id,
        batchNumber: it.batchNumber,
        quantity: it.quantity,
        purchasePrice: EGP(it.buyC),
        sellingPrice: EGP(it.sellC),
        expiryDate: it.expiryDate
      }))
    });
    stats.purchases++;
    stats.purchaseItems += chunk.length;
    const detail = callSync('purchases:getDetails', result.purchaseId);
    const detailItems = (detail && detail.items) || [];
    chunk.forEach((it, idx) => {
      it.med.stockUnits += it.quantity * it.med.upb;
      it.med.buyC = it.buyC;
      if (roundUp50(it.sellC) !== it.med.priceC) {
        it.med.priceC = roundUp50(it.sellC);
        stats.priceChanges++;
        changedPrices.push(it.med);
      }
      const dItem = detailItems[idx];
      if (dItem) {
        returnablePurchases.push({
          purchaseItemId: dItem.id,
          purchaseId: result.purchaseId,
          medId: it.med.id,
          batchId: dItem.batch_id,
          qtyLeft: it.quantity
        });
      }
    });
    if (returnablePurchases.length > 6000) {
      returnablePurchases.splice(0, returnablePurchases.length - 6000);
    }
  }
  return changedPrices;
}

// --- Daily operations ----------------------------------------------
let activeMedsCache = null;
function activeMeds() {
  if (!activeMedsCache) {
    activeMedsCache = [...meds.values()]
      .filter((m) => m.popularity > 0 && !m.archived);
  }
  return activeMedsCache;
}
function weightedMed() {
  const list = activeMeds();
  for (let tries = 0; tries < 12; tries++) {
    const med = list[ri(list.length)];
    if (med.stockUnits <= 0) continue;
    if (rand() * 10 <= med.popularity + 1.5) return med;
  }
  return list.find((m) => m.stockUnits > 0) || null;
}

function doSale(actorKey) {
  const lineCount = 1 + (chance(0.55) ? ri(3) : 0) +
    (chance(0.15) ? 1 : 0);
  const chosen = new Map(); // medId -> {med, demandUnits, items[]}
  for (let i = 0; i < lineCount; i++) {
    const med = weightedMed();
    if (!med) continue;
    let unit = 'box';
    let qty = 1 + (chance(0.25) ? ri(2) : 0);
    if (med.tpb && chance(0.25)) {
      unit = 'tablet'; qty = 1 + ri(6);
    } else if (med.spb && chance(0.45)) {
      unit = 'strip'; qty = 1 + ri(Math.min(4, med.spb));
    }
    const units = unit === 'box' ? qty * med.upb
      : unit === 'strip' ? qty * med.ups : qty;
    const existing = chosen.get(med.id);
    const already = existing ? existing.demandUnits : 0;
    if (already + units > med.stockUnits) continue;
    if (existing) {
      existing.demandUnits += units;
      existing.items.push({ id: med.id, quantity: qty, unit });
    } else {
      chosen.set(med.id, {
        med, demandUnits: units,
        items: [{ id: med.id, quantity: qty, unit }]
      });
    }
  }
  if (!chosen.size) return false;
  let subtotalC = 0;
  const items = [];
  for (const entry of chosen.values()) {
    subtotalC += demandPriceC(entry.med, entry.demandUnits);
    items.push(...entry.items);
  }
  if (subtotalC <= 0) return false;

  let discountC = 0;
  if (chance(0.12)) {
    const pct = actorKey === 'owner' && chance(0.2)
      ? 0.21 + rand() * 0.1
      : 0.03 + rand() * 0.12;
    // Discount amount itself rounds UP to 0.50 EGP server-side;
    // model the effective amount the handler will store.
    discountC = roundUp50(Math.round(subtotalC * pct));
    if (discountC >= subtotalC) {
      discountC = Math.max(0, subtotalC - 50);
    }
    // النموذج يتبع سقف خصم الوردية الحالي (يُشدَّد إلى
    // 15٪ سنة كاملة): الخصم المبلغي يُفحص بمبلغه المقرب،
    // فالقص عند أكبر مضاعف نصف جنيه داخل السقف.
    if (actorKey !== 'owner') {
      const capC = Math.floor(
        subtotalC * shiftDiscountCapPercent / 100);
      discountC = Math.min(discountC,
        Math.floor(capC / 50) * 50);
      // Below-cost selling is owner-only (2026-12-20): a shift
      // cashier keeps the discount above estimated line cost
      // (latest purchase price) instead of being refused.
      let estCostC = 0;
      for (const entry of chosen.values()) {
        if (entry.med.buyC > 0) {
          estCostC += entry.demandUnits * entry.med.buyC /
            entry.med.upb;
        }
      }
      if (estCostC > 0) {
        const maxAboveCost = Math.floor(
          (subtotalC - estCostC * 1.03) / 50) * 50;
        discountC = Math.max(0,
          Math.min(discountC, maxAboveCost));
      }
    }
    stats.discountedSales++;
  }
  let netC = subtotalC - discountC;

  // Payment mix.
  const roll = rand();
  let cashC = 0, cardC = 0, walletC = 0, instapayC = 0, deferredC = 0;
  let customerId = null;
  if (roll < 0.52) {
    cashC = netC;
  } else if (roll < 0.66) {
    cardC = netC;
  } else if (roll < 0.75) {
    walletC = netC;
  } else if (roll < 0.82) {
    instapayC = netC;
  } else if (roll < 0.93) {
    deferredC = netC;
    customerId = pick(customerIds);
  } else {
    // Split: part cash, rest card or deferred.
    cashC = Math.round(netC * (0.3 + rand() * 0.4));
    if (chance(0.5)) {
      cardC = netC - cashC;
    } else {
      deferredC = netC - cashC;
      customerId = pick(customerIds);
    }
  }
  if (deferredC > 0) stats.deferredSales++;

  const attemptSale = () => callSync('sales:complete', {
    items,
    discount: discountC ? EGP(discountC) : undefined,
    paidCash: EGP(cashC),
    paidCard: EGP(cardC),
    paidWallet: EGP(walletC),
    paidInstapay: EGP(instapayC),
    paidDeferred: EGP(deferredC),
    customerId: customerId || undefined,
    // Owner explicitly confirms any below-cost line (audited
    // server-side); a shift cashier cannot, by design.
    confirmBelowCost: actorKey === 'owner' ? true : undefined
  });
  let result;
  try {
    result = attemptSale();
  } catch (error) {
    // Below-cost is owner-only: the refused shift sale rolls
    // back whole. The cashier retries without the discount;
    // if the shelf price itself is under batch cost, the sale
    // simply does not happen on this shift.
    if (actorKey === 'owner' ||
        !String(error.message).includes('أقل من التكلفة')) {
      throw error;
    }
    stats.refusals++;
    check('shift below-cost sale refused by handler', true);
    if (!discountC) return false;
    discountC = 0;
    netC = subtotalC;
    cashC = netC; cardC = 0; walletC = 0;
    instapayC = 0; deferredC = 0; customerId = null;
    try {
      result = attemptSale();
    } catch (retryError) {
      if (!String(retryError.message)
            .includes('أقل من التكلفة')) {
        throw retryError;
      }
      stats.refusals++;
      return false;
    }
  }
  check('sale net matches model', C(result.total) === netC,
    'handler ' + result.total + ' model ' + EGP(netC));
  stats.sales++;
  stats.saleItems += items.length;
  for (const item of items) {
    if (item.unit === 'strip') stats.stripLines++;
    else if (item.unit === 'tablet') stats.tabletLines++;
    else stats.boxLines++;
  }
  for (const entry of chosen.values()) {
    entry.med.stockUnits -= entry.demandUnits;
  }
  if (customerId && deferredC > 0) {
    customersModel.set(customerId,
      (customersModel.get(customerId) || 0) + deferredC);
  }
  // Keep returnable lines for later returns.
  const lines = db.prepare(
    'SELECT id, medicine_id, quantity, unit FROM sale_items ' +
    'WHERE sale_id = ?').all(result.saleId);
  returnableSales.push({
    saleId: result.saleId,
    customerId,
    lines: lines.map((l) => ({
      saleItemId: l.id, medId: l.medicine_id,
      qtyLeft: l.quantity, unit: l.unit
    }))
  });
  if (returnableSales.length > 5000) {
    returnableSales.splice(0, returnableSales.length - 5000);
  }
  return true;
}

function sweepExpiredForMed(medId) {
  const today = simTodayText();
  const med = meds.get(medId);
  const batches = db.prepare(`
    SELECT id, quantity FROM batches
    WHERE medicine_id = ? AND quantity > 0
      AND date(expiry_date) < date(?)`).all(medId, today);
  const lots = db.prepare(`
    SELECT id, strips_remaining FROM opened_stock
    WHERE medicine_id = ? AND strips_remaining > 0
      AND date(expiry_date) < date(?)`).all(medId, today);
  if (!batches.length && !lots.length) return;
  setSession(users.owner, 10);
  for (const batch of batches) {
    callSync('inventory:adjust', {
      batchId: batch.id, countedQuantity: 0,
      expectedSystemQuantity: batch.quantity,
      reason: 'شطب مرتجع منتهي الصلاحية'
    });
    stats.inventoryCounts++;
    stats.expiryWriteOffs++;
    if (med) med.stockUnits -= batch.quantity * med.upb;
  }
  for (const lot of lots) {
    callSync('inventory:adjust', {
      openedId: lot.id, countedQuantity: 0,
      expectedSystemQuantity: lot.strips_remaining,
      reason: 'شطب مرتجع منتهي الصلاحية'
    });
    stats.inventoryCounts++;
    stats.expiryWriteOffs++;
    if (med) med.stockUnits -= lot.strips_remaining;
  }
}

function doSaleReturn(actorKey) {
  for (let tries = 0; tries < 8; tries++) {
    if (!returnableSales.length) return;
    const idx = ri(returnableSales.length);
    const sale = returnableSales[idx];
    const line = sale.lines.find((l) => l.qtyLeft > 0);
    if (!line) {
      returnableSales.splice(idx, 1);
      continue;
    }
    const qty = 1 + ri(line.qtyLeft);
    const payload = {
      saleId: sale.saleId,
      items: [{ saleItemId: line.saleItemId, quantity: qty }],
      reason: 'العميل غيّر رأيه'
    };
    let preview = null;
    if (chance(0.2)) {
      preview = callSync('sales:returnPreview', payload);
    }
    const result = callSync('sales:return', payload);
    if (preview) {
      check('return preview = executed refund',
        C(preview.totalRefund) === C(result.totalRefund) &&
        C(preview.cashRefund) === C(result.cashRefund),
        JSON.stringify(preview).slice(0, 160));
    }
    stats.saleReturns++;
    line.qtyLeft -= qty;
    const med = meds.get(line.medId);
    const units = line.unit === 2 ? qty
      : line.unit === 1 ? qty * med.ups : qty * med.upb;
    med.stockUnits += units;
    if (sale.customerId && result.deferredRefund) {
      customersModel.set(sale.customerId,
        (customersModel.get(sale.customerId) || 0) -
        C(result.deferredRefund));
    }
    // A return can restore boxes into a batch that expired
    // since the sale; the owner writes those off at once
    // (in real time the FEFO filter would refuse their resale).
    sweepExpiredForMed(line.medId);
    setSession(users[actorKey], actorKey === 'evening' ? 16 : 9);
    return;
  }
}

function doPurchaseReturn() {
  for (let tries = 0; tries < 8; tries++) {
    if (!returnablePurchases.length) return;
    const idx = ri(returnablePurchases.length);
    const entry = returnablePurchases[idx];
    if (entry.qtyLeft <= 0) {
      returnablePurchases.splice(idx, 1);
      continue;
    }
    const batch = db.prepare(
      'SELECT quantity FROM batches WHERE id = ?').get(entry.batchId);
    if (!batch || batch.quantity <= 0) continue;
    const qty = Math.min(entry.qtyLeft, batch.quantity, 1 + ri(5));
    try {
      callSync('purchases:return', {
        purchaseId: entry.purchaseId,
        items: [{
          purchaseItemId: entry.purchaseItemId, quantity: qty
        }],
        reason: 'أصناف زائدة عن الحاجة'
      });
    } catch (error) {
      stats.refusals++;
      continue;
    }
    stats.purchaseReturns++;
    entry.qtyLeft -= qty;
    meds.get(entry.medId).stockUnits -=
      qty * meds.get(entry.medId).upb;
    return;
  }
}

function doCustomerPayment() {
  const debtors = customerIds.filter(
    (id) => (customersModel.get(id) || 0) > 0);
  if (!debtors.length) return;
  const customerId = pick(debtors);
  const balanceC = customersModel.get(customerId);
  const amountC = Math.min(balanceC, Math.max(100,
    Math.round(balanceC * (0.35 + rand() * 0.65))));
  const method = pick(['cash', 'cash', 'cash', 'card', 'wallet',
    'instapay']);
  const result = callSync('customers:recordPayment', {
    customerId, amount: EGP(amountC), paymentMethod: method,
    notes: 'سداد آجل'
  });
  stats.customerPayments++;
  customersModel.set(customerId, balanceC - amountC);
  recentPayments.push({ id: result.id, customerId, amountC });
  if (recentPayments.length > 300) recentPayments.shift();
}

const EXPENSE_KINDS = [
  ['كهرباء', 'مرافق'], ['مياه', 'مرافق'], ['أجرة توصيل', 'تشغيل'],
  ['أدوات نظافة', 'تشغيل'], ['صيانة ثلاجة', 'صيانة'],
  ['إعلانات', 'تسويق'], ['ضيافة', 'تشغيل'], ['إنترنت', 'مرافق']
];
function doExpense() {
  const [title, category] = pick(EXPENSE_KINDS);
  const amountC = 500 + ri(45000);
  const payload = {
    title, category, amount: EGP(amountC), notes: ''
  };
  const result = callSync('expenses:add', payload);
  stats.expenses++;
  recentExpenses.push({ id: result.id, amountC, title, category });
  if (recentExpenses.length > 300) recentExpenses.shift();
  return result.id;
}

function doManualTreasury() {
  const direction = chance(0.55) ? 'out' : 'in';
  callSync('treasury:addManual', {
    direction,
    amount: EGP(200 + ri(8000)),
    notes: direction === 'out'
      ? 'أجرة توصيل طلبات' : 'قبض متنوع موثق'
  });
  stats.manualTreasury++;
}

function doRequest() {
  const med = weightedMed() || pick(activeMeds());
  const linked = chance(0.7);
  const result = callSync('requests:add', {
    customerName: 'طالب دواء ' + (1 + ri(500)),
    phone: '01220000' + String(100 + ri(800)),
    medicineId: linked ? med.id : undefined,
    medicineName: linked ? undefined : 'دواء غير مسجل ' + ri(50),
    quantity: 1 + ri(3),
    notes: ''
  });
  stats.requests++;
  if (result && result.id && chance(0.7)) {
    callSync('requests:setStatus', {
      id: result.id,
      status: chance(0.8) ? 'fulfilled' : 'cancelled'
    });
  }
}

function doNote() {
  const result = callSync('notes:add', {
    text: 'ملاحظة وردية: متابعة صنف ناقص ' + ri(1000)
  });
  stats.notes++;
  if (result && result.id && chance(0.6)) {
    callSync('notes:setDone', { id: result.id, done: true });
  }
}

// --- Monthly tasks ---------------------------------------------------
async function monthlyTasks(year, month, monthIndex) {
  setSession(users.owner, 9);
  const label = 'month ' + year + '-' + pad2(month);

  // Expiry write-off before any sale this month: batches and
  // opened lots whose expiry passed in simulated time.
  const today = simTodayText();
  const expiredBatches = db.prepare(`
    SELECT id, medicine_id, quantity FROM batches
    WHERE quantity > 0 AND date(expiry_date) < date(?)`).all(today);
  for (const batch of expiredBatches) {
    const med = meds.get(batch.medicine_id);
    callSync('inventory:adjust', {
      batchId: batch.id, countedQuantity: 0,
      expectedSystemQuantity: batch.quantity,
      reason: 'شطب انتهاء صلاحية'
    });
    stats.inventoryCounts++;
    stats.expiryWriteOffs++;
    if (med) med.stockUnits -= batch.quantity * med.upb;
  }
  const expiredLots = db.prepare(`
    SELECT id, medicine_id, strips_remaining FROM opened_stock
    WHERE strips_remaining > 0 AND date(expiry_date) < date(?)`)
    .all(today);
  for (const lot of expiredLots) {
    const med = meds.get(lot.medicine_id);
    callSync('inventory:adjust', {
      openedId: lot.id, countedQuantity: 0,
      expectedSystemQuantity: lot.strips_remaining,
      reason: 'شطب انتهاء صلاحية رصيد مفتوح'
    });
    stats.inventoryCounts++;
    stats.expiryWriteOffs++;
    if (med) med.stockUnits -= lot.strips_remaining;
  }

  // Price wave: ~3% of the moving core repriced by the owner.
  const changed = [];
  for (const med of activeMeds()) {
    if (!chance(0.03)) continue;
    const factor = chance(0.85)
      ? 1.02 + rand() * 0.08 : 0.94 + rand() * 0.04;
    const newPriceC = roundUp50(
      Math.max(25, Math.round(med.priceC * factor)));
    if (newPriceC === med.priceC) continue;
    callSync('medicines:update', {
      id: med.id, name: med.name, barcode: med.barcode || '',
      selling_price: EGP(newPriceC), min_stock: med.minStock
    });
    med.priceC = newPriceC;
    stats.priceChanges++;
    changed.push(med);
  }
  await verifyLabels(changed, label);

  // Periodic count: sample batches + opened lots, small deltas.
  const batchRows = db.prepare(`
    SELECT id, medicine_id, quantity FROM batches
    WHERE quantity > 0 ORDER BY RANDOM() LIMIT 40`).all();
  for (const batch of batchRows) {
    const med = meds.get(batch.medicine_id);
    let counted = batch.quantity;
    const roll = rand();
    if (roll < 0.18 && counted > 0) counted -= 1;
    else if (roll < 0.24) counted += 1;
    callSync('inventory:adjust', {
      batchId: batch.id, countedQuantity: counted,
      expectedSystemQuantity: batch.quantity,
      reason: counted !== batch.quantity
        ? 'تسوية جرد دوري' : undefined
    });
    stats.inventoryCounts++;
    if (med) {
      med.stockUnits += (counted - batch.quantity) * med.upb;
    }
  }
  const lotRows = db.prepare(`
    SELECT id, medicine_id, strips_remaining, strips_total
    FROM opened_stock WHERE strips_remaining > 0
    ORDER BY RANDOM() LIMIT 20`).all();
  for (const lot of lotRows) {
    const med = meds.get(lot.medicine_id);
    let counted = lot.strips_remaining;
    if (chance(0.2) && counted > 0) counted -= 1;
    callSync('inventory:adjust', {
      openedId: lot.id, countedQuantity: counted,
      expectedSystemQuantity: lot.strips_remaining,
      reason: counted !== lot.strips_remaining
        ? 'تسوية جرد رصيد مفتوح' : undefined
    });
    stats.inventoryCounts++;
    if (med) med.stockUnits += counted - lot.strips_remaining;
  }

  // Owner funds the drawer when purchases outrun cash sales.
  const drawerNow = callSync('treasury:getSummary');
  if (drawerNow.balance < 200000) {
    callSync('treasury:addManual', {
      direction: 'in', amount: 750000,
      notes: 'تمويل من المالك لتغطية المشتريات'
    });
    stats.manualTreasury++;
  }

  // Rent + an expense + occasional expense edit/delete.
  callSync('expenses:add', {
    title: 'إيجار الصيدلية', category: 'إيجار',
    amount: 12000 + monthIndex * 100, notes: ''
  });
  stats.expenses++;
  doExpense();
  if (recentExpenses.length > 10 && chance(0.7)) {
    const entry = recentExpenses[ri(recentExpenses.length)];
    if (chance(0.5)) {
      const newAmountC = Math.max(100,
        entry.amountC + Math.round(entry.amountC * 0.1));
      try {
        callSync('expenses:update', {
          id: entry.id, title: entry.title,
          category: entry.category, amount: EGP(newAmountC),
          notes: 'تصحيح مبلغ'
        });
        entry.amountC = newAmountC;
      } catch (error) { stats.refusals++; }
    } else {
      try {
        callSync('expenses:delete', { id: entry.id, reason: 'سبب اختبار' });
        recentExpenses.splice(recentExpenses.indexOf(entry), 1);
      } catch (error) { stats.refusals++; }
    }
  }
  // Occasional customer-payment deletion (owner correction).
  if (recentPayments.length > 20 && chance(0.4)) {
    const entry = recentPayments[ri(recentPayments.length)];
    try {
      callSync('customers:deletePayment', { id: entry.id });
      customersModel.set(entry.customerId,
        (customersModel.get(entry.customerId) || 0) + entry.amountC);
      recentPayments.splice(recentPayments.indexOf(entry), 1);
    } catch (error) { stats.refusals++; }
  }

  // New customers trickle in; a supplier record is maintained.
  for (let i = 0; i < 2; i++) {
    const r = callSync('customers:add', {
      name: 'عميل جديد ' + year + '-' + month + '-' + i,
      phone: '0155' + String(1000000 + monthIndex * 10 + i)
    });
    customerIds.push(r.id);
    customersModel.set(r.id, 0);
  }
  callSync('suppliers:update', {
    id: pick(suppliers), name: 'مورد محدّث ' + monthIndex,
    phone: '01009998877', address: 'الجيزة', notes: ''
  });

  // Refusal probes (state must not move).
  const salesBefore = sqlOne('SELECT COUNT(*) AS c FROM sales').c;
  const someMed = activeMeds().find((m) => m.stockUnits > 0);
  if (someMed) {
    expectThrow(label + ': oversell', () =>
      callSync('sales:complete', {
        items: [{
          id: someMed.id,
          quantity: Math.floor(someMed.stockUnits / someMed.upb) + 50,
          unit: 'box'
        }],
        paidCash: 1
      }));
    expectThrow(label + ': deferred without customer', () =>
      callSync('sales:complete', {
        items: [{ id: someMed.id, quantity: 1, unit: 'box' }],
        paidCash: 0, paidDeferred: EGP(someMed.priceC)
      }));
  }
  check(label + ': refused sales left no rows',
    sqlOne('SELECT COUNT(*) AS c FROM sales').c === salesBefore);

  // Permission denials for the morning shift.
  setSession(users.morning, 9);
  const denials = [
    ['expenses:add', () => callSync('expenses:add', {
      title: 'x', category: 'y', amount: 10 })],
    ['reports:getProfit', () => callSync('reports:getProfit', 'all')],
    ['treasury:getSummary', () => callSync('treasury:getSummary')],
    ['medicines:add', () => callSync('medicines:add', {
      name: 'دواء وردية', selling_price: 10, min_stock: 1 })],
    ['settings:update', () => callSync('settings:update', {
      pharmacy_name: 'اسم وردية' })],
    ['users:list', () => callSync('users:list')],
    ['backup:createManual', () => callSync('backup:createManual')],
    ['inventory:adjust', () => callSync('inventory:adjust', {
      batchId: 1, countedQuantity: 0, reason: 'x' })]
  ];
  for (const [name, fn] of denials) {
    try {
      const out = fn();
      if (out && typeof out.then === 'function') {
        await out.then(
          () => check(label + ': shift denied ' + name, false),
          () => { stats.permissionDenials++; });
      } else {
        check(label + ': shift denied ' + name, false);
      }
    } catch (error) {
      stats.permissionDenials++;
    }
  }
  // Shift discount over the cap is refused.
  if (someMed && someMed.stockUnits >= someMed.upb) {
    expectThrow(label + ': shift discount over cap', () =>
      callSync('sales:complete', {
        items: [{ id: someMed.id, quantity: 1, unit: 'box' }],
        discount: EGP(Math.round(someMed.priceC * 0.5)),
        paidCash: EGP(Math.round(someMed.priceC * 0.5))
      }));
  }
  setSession(users.owner, 9);

  // Read-path smoke: lists, statement, movement, audit.
  const medList = callSync('medicines:getAll', {});
  check(label + ': medicines list covers catalog',
    medList.length >= meds.size - 5,
    medList.length + ' vs ' + meds.size);
  const custList = callSync('customers:getAll');
  check(label + ': customers list', custList.length >= customerIds.length - 2,
    custList.length);
  const debtor = customerIds.find(
    (id) => (customersModel.get(id) || 0) > 0);
  if (debtor) {
    const statement = callSync('customers:getStatement',
      { customerId: debtor });
    const bal = statement && (statement.balance !== undefined
      ? statement.balance
      : statement.customer && statement.customer.balance);
    if (bal !== undefined) {
      check(label + ': customer statement balance = model',
        C(bal) === customersModel.get(debtor),
        bal + ' vs ' + EGP(customersModel.get(debtor)));
    }
  }
  const top = callSync('reports:topMedicines', { period: 'all' });
  check(label + ': top medicines report answers',
    Array.isArray(top) || (top && Array.isArray(top.items)),
    typeof top);
  const audit = callSync('audit:getLog', { limit: 50 });
  check(label + ': audit log readable',
    Array.isArray(audit) || (audit && Array.isArray(audit.rows)),
    typeof audit);

  // Monthly manual backup through the real handler, verified
  // on the copy (the periodic restore drill).
  await monthlyBackup(year, month, monthIndex % 3 === 0);
}

const backupDir = path.join(tempDir, 'sim-backups');
fs.mkdirSync(backupDir, { recursive: true });
let lastBackupPath = null;
async function monthlyBackup(year, month, drill) {
  setSession(users.owner, 9);
  const dest = path.join(backupDir,
    'manual-' + year + '-' + pad2(month) + '.db');
  dialogSavePath = dest;
  const result = await call('backup:createManual');
  dialogSavePath = null;
  check('backup created ' + year + '-' + pad2(month),
    result && result.success === true && fs.existsSync(dest),
    JSON.stringify(result));
  stats.backups++;
  lastBackupPath = dest;
  if (drill) {
    const Database = require('better-sqlite3');
    const copy = new Database(dest, { readonly: true });
    try {
      const integrity = copy.pragma('integrity_check',
        { simple: true });
      check('backup copy integrity ' + year + '-' + pad2(month),
        integrity === 'ok', integrity);
      for (const table of ['medicines', 'sales', 'cashbox_transactions',
        'customers', 'audit_log']) {
        const live = sqlOne(
          'SELECT COUNT(*) AS c FROM ' + table).c;
        const inCopy = copy.prepare(
          'SELECT COUNT(*) AS c FROM ' + table).get().c;
        // The backup_create audit row itself is written after
        // the copy, so the copy holds exactly one fewer.
        const expected = table === 'audit_log' ? live - 1 : live;
        check('backup copy ' + table + ' count ' + year + '-' +
          pad2(month), inCopy === expected,
          inCopy + ' vs ' + expected);
      }
      const copyDrawer = copy.prepare(`
        SELECT COALESCE(SUM(CASE WHEN direction='in'
          THEN amount ELSE -amount END),0) AS b
        FROM cashbox_transactions`).get().b;
      check('backup copy drawer = live drawer',
        C(copyDrawer) === drawerEquationC().balanceC);
      stats.backupDrills++;
    } finally {
      copy.close();
    }
  }
  // Keep only the last two manual backups on disk.
  const files = fs.readdirSync(backupDir)
    .filter((f) => f.endsWith('.db')).sort();
  while (files.length > 2) {
    fs.unlinkSync(path.join(backupDir, files.shift()));
  }
}

// --- Yearly events ---------------------------------------------------
async function yearlyEvents(year) {
  setSession(users.owner, 9);
  const names = {
    2028: 'صيدلية الندى — فرع مدينة نصر',
    2029: 'صيدلية الشفاء',
    2030: 'صيدلية الدكتور أحمد عبد الرحمن النجار لخدمات الدواء',
    2031: 'صيدلية النور'
  };
  if (names[year]) {
    pharmacyName = names[year];
    callSync('settings:update', { pharmacy_name: pharmacyName });
    const settings = callSync('settings:getAll');
    check('pharmacy renamed ' + year,
      settings.pharmacy_name === pharmacyName,
      settings.pharmacy_name);
  }
  // Directory top-up: register another slice of the directory.
  const offset = (year - 2027) * 3 + 1;
  const ids = [];
  const dirLen = 27471;
  for (let i = offset; i < dirLen; i += 45) ids.push(i);
  const before = meds.size;
  const imported = callSync('medicines:directoryImport', { ids });
  stats.medicinesImported += imported.inserted;
  const newRows = db.prepare(
    'SELECT * FROM medicines WHERE id NOT IN (' +
    [...meds.keys()].join(',') + ')').all();
  for (const row of newRows) {
    registerMed(row, chance(0.25) ? 2 + rand() * 5 : 0);
  }
  activeMedsCache = null;
  check('catalog grew in ' + year, meds.size >= before,
    before + ' -> ' + meds.size);

  // A few hand-registered medicines, one archived later.
  for (let i = 0; i < 3; i++) {
    const r = callSync('medicines:add', {
      name: 'صنف يدوي ' + year + '-' + i,
      barcode: '6299' + year + '00' + i,
      selling_price: 25 + ri(200),
      min_stock: 5,
      strips_per_box: 3,
      tablets_per_box: 30
    });
    stats.medicinesAdded++;
    const row = db.prepare(
      'SELECT * FROM medicines WHERE id = ?').get(r.id || r.medicineId);
    if (row) registerMed(row, 4);
  }
  activeMedsCache = null;

  if (year === 2028) {
    // Third shift user joins; permission override granted then
    // revoked, verified by behaviour each time.
    const extra = callSync('users:create', {
      username: 'evening2', displayName: 'وردية مسائية ثانية',
      password: 'evening2-pass-42', role: 'evening'
    });
    users.evening2 = {
      id: extra.id, username: 'evening2',
      display_name: 'وردية مسائية ثانية', role: 'evening'
    };
    userWindows.set(extra.id, [16, 23]);
    callSync('users:setPermissions', {
      id: users.morning.id, add: ['expenses:add'], remove: []
    });
    setSession(users.morning, 9);
    const granted = callSync('expenses:add', {
      title: 'مصروف بصلاحية ممنوحة', category: 'تشغيل', amount: 35
    });
    check('permission override grants expenses:add', !!granted.id);
    stats.expenses++;
    setSession(users.owner, 9);
    callSync('users:setPermissions', {
      id: users.morning.id, add: [], remove: ['expenses:add']
    });
    setSession(users.morning, 9);
    expectThrow('permission override revoked', () =>
      callSync('expenses:add', {
        title: 'x', category: 'y', amount: 10 }));
    stats.permissionDenials++;
    setSession(users.owner, 9);
    callSync('users:setPermissions', {
      id: users.morning.id, add: [], remove: []
    });
    // Discount cap tightened for a year.
    callSync('settings:update', { shift_discount_cap_percent: '15' });
    shiftDiscountCapPercent = 15;
  }
  if (year === 2029) {
    callSync('settings:update', { shift_discount_cap_percent: '20' });
    shiftDiscountCapPercent = 20;
    // Old evening account deactivated; its live session dies.
    callSync('users:setActive', { id: users.evening.id, isActive: false });
    setSession(users.evening, 16);
    expectThrow('deactivated user session refused', () =>
      callSync('medicines:getAll', {}));
    stats.permissionDenials++;
    users.evening = users.evening2;
    setSession(users.owner, 9);
    callSync('users:update', {
      id: users.morning.id, displayName: 'وردية صباحية — أحمد',
      role: 'morning'
    });
    users.morning.display_name = 'وردية صباحية — أحمد';
    callSync('users:resetPassword', {
      id: users.morning.id, newPassword: 'morning-new-pass-42'
    });
  }
  if (year === 2030) {
    // Archive a dormant medicine; it must refuse sale.
    const dormant = [...meds.values()].find(
      (m) => m.popularity === 0 && m.stockUnits === 0);
    if (dormant) {
      callSync('medicines:setArchived',
        { id: dormant.id, archived: true });
      dormant.archived = true;
      activeMedsCache = null;
      expectThrow('archived medicine sale', () =>
        callSync('sales:complete', {
          items: [{ id: dormant.id, quantity: 1, unit: 'box' }],
          paidCash: EGP(dormant.priceC)
        }));
    }
  }
  // Yearly export (xlsx) through the real handler.
  const exportPath = path.join(tempDir, 'export-' + year + '.xlsx');
  dialogSavePath = exportPath;
  const exported = await call('data:exportAll', 'xlsx');
  dialogSavePath = null;
  check('yearly xlsx export ' + year,
    exported && exported.format === 'xlsx' &&
    fs.existsSync(exportPath) && fs.statSync(exportPath).size > 0,
    JSON.stringify(exported));
  stats.exports++;
  if (fs.existsSync(exportPath)) fs.unlinkSync(exportPath);
  // Auto-backup path (startup/interval machinery, called here
  // as the timer would) + status/list handlers.
  await __exports.runAutoBackup('interval');
  const autoList = callSync('backup:listAuto');
  check('auto backups listed ' + year,
    Array.isArray(autoList) && autoList.length > 0,
    autoList && autoList.length);
  const status = callSync('backup:getStatus');
  check('backup status answers ' + year,
    status && 'manual_stale' in status, JSON.stringify(status));
}

// --- Shift closing ---------------------------------------------------
function closeShiftFor(userKey, fromHour, toHour) {
  const p = simParts();
  setSession(users[userKey], fromHour);
  const from = new RealDate(p.y, p.m - 1, p.d, fromHour, 0, 0);
  const to = new RealDate(p.y, p.m - 1, p.d, toHour, 0, 0);
  // Restamp first so the day's cashbox rows sit in their windows.
  const summary = callSync('reports:shiftSummary', {
    from: from.toISOString(), to: to.toISOString()
  });
  const expectedC = C(summary.expected_drawer_total);
  let varianceC = 0;
  if (chance(0.22)) {
    varianceC = (chance(0.6) ? -1 : 1) * (100 + ri(4000));
    stats.varianceClosings++;
  }
  const countedC = Math.max(0, expectedC + varianceC);
  const closing = callSync('reports:closeShift', {
    counted: EGP(countedC),
    from: from.toISOString(), to: to.toISOString()
  });
  stats.shiftClosings++;
  check('closing variance = counted - expected',
    C(closing.variance) === countedC - C(closing.expected),
    JSON.stringify(closing));
  check('closing expected = summary expected',
    C(closing.expected) === expectedC,
    closing.expected + ' vs ' + EGP(expectedC));
}

// --- Main simulation ---------------------------------------------------
async function simulate() {
  setup();
  let monthIndex = 0;
  for (let year = 2027; year <= 2046 && monthIndex < MONTHS; year++) {
    for (let month = 1; month <= 12 && monthIndex < MONTHS; month++) {
      monthIndex++;
      stats.months++;
      const daysInMonth = new RealDate(year, month, 0).getDate();
      for (let day = 1; day <= daysInMonth; day++) {
        stats.days++;
        setSim(year, month, day, 9, 0);
        snapshotWatermarks();
        if (day === 1) {
          await monthlyTasks(year, month, monthIndex);
          if (month === 1 && year > 2027) await yearlyEvents(year);
        }
        const dow = simParts().dow;
        const growth = Math.pow(1.04, year - 2027);
        let invoices = Math.round(
          (30 + rand() * 8) * growth * (dow === 5 ? 0.55 : 1));
        // Weekly replenishment (owner receives in the morning).
        if (dow === 6 || day === 2) {
          setSession(users.owner, 9);
          const low = activeMeds().filter((m) =>
            m.popularity >= 2 &&
            m.stockUnits < m.popularity * 1.8 * m.upb * 0.45);
          if (low.length) {
            const changed = purchaseFor(low, 1.15, 'استلام أسبوعي');
            if (changed.length) {
              await verifyLabels(changed,
                'purchase prices ' + year + '-' + pad2(month));
            }
          }
          if (chance(0.5)) doPurchaseReturn();
        }
        // Morning shift sells, evening shift sells.
        setSession(users.morning, 9);
        const morningCount = Math.round(invoices * 0.55);
        for (let i = 0; i < morningCount; i++) doSale('morning');
        if (chance(0.95)) doCustomerPayment();
        if (chance(0.6)) doCustomerPayment();
        if (chance(0.35)) doSaleReturn('morning');
        if (chance(0.5)) doRequest();
        if (chance(0.3)) doManualTreasury();
        setSession(users.owner, 10);
        if (chance(0.85)) doExpense();
        if (chance(0.25)) doSale('owner');
        setSession(users.evening, 16);
        for (let i = morningCount; i < invoices; i++) {
          doSale('evening');
        }
        if (chance(0.95)) doCustomerPayment();
        if (chance(0.6)) doCustomerPayment();
        if (chance(0.35)) doSaleReturn('evening');
        if (chance(0.4)) doNote();
        if (chance(0.3)) doManualTreasury();
        // Restamp the day, then close both shifts on the
        // restamped windows (as the real clock would have).
        restampDay();
        snapshotWatermarks();
        setSim(year, month, day, 23, 5);
        closeShiftFor('morning', 9, 16);
        closeShiftFor('evening', 16, 23);
        restampDay();
      }
      setSim(year, month, daysInMonth, 23, 30);
      monthlyInvariants(
        'month ' + year + '-' + pad2(month), month % 3 === 0);
    }
  }
}

// --- Performance at five-year volume -------------------------------
function measure(label, fn, reps) {
  const times = [];
  for (let i = 0; i < (reps || 5); i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return {
    label,
    medianMs: Math.round(times[Math.floor(times.length / 2)] * 10) / 10,
    maxMs: Math.round(times[times.length - 1] * 10) / 10
  };
}

async function performanceAndRestore() {
  setSession(users.owner, 9);
  const perf = [];
  perf.push(measure('medicines:getAll (full catalog)', () =>
    callSync('medicines:getAll', {})));
  perf.push(measure('medicines:directorySearch', () =>
    callSync('medicines:directorySearch', 'paracetamol')));
  perf.push(measure('reports:getHomeSummary', () =>
    callSync('reports:getHomeSummary')));
  perf.push(measure('reports:getProfit all periods', () =>
    callSync('reports:getProfit', 'all'), 3));
  const p = simParts();
  perf.push(measure('reports:getProfit last month range', () =>
    callSync('reports:getProfit', {
      from: dateText(p.y, p.m, 1),
      to: monthEndText(p.y, p.m)
    }), 3));
  perf.push(measure('customers:getAll (balances+aging)', () =>
    callSync('customers:getAll')));
  perf.push(measure('sales:getAll limit 100', () =>
    callSync('sales:getAll', { limit: 100 })));
  perf.push(measure('audit:getLog limit 100', () =>
    callSync('audit:getLog', { limit: 100 })));
  perf.push(measure('treasury:getSummary', () =>
    callSync('treasury:getSummary')));
  // Sale completion at volume (real handler, stocked medicine).
  const med = activeMeds()
    .filter((m) => m.stockUnits >= m.upb * 25)
    .sort((a, b) => b.stockUnits - a.stockUnits)[0];
  if (med) {
    perf.push(measure('sales:complete one box', () => {
      callSync('sales:complete', {
        items: [{ id: med.id, quantity: 1, unit: 'box' }],
        paidCash: EGP(med.priceC)
      });
      med.stockUnits -= med.upb;
      stats.sales++;
    }, 20));
  }
  for (const entry of perf) {
    check('perf ' + entry.label + ' median < 2000ms',
      entry.medianMs < 2000, entry.medianMs + 'ms');
  }

  db.pragma('wal_checkpoint(TRUNCATE)');
  const dbPath = path.join(tempDir, 'pharmacy.db');
  const dbSize = fs.statSync(dbPath).size;
  const counts = {};
  for (const table of ['medicines', 'batches', 'opened_stock',
    'sales', 'sale_items', 'sale_returns', 'purchases',
    'purchase_items', 'expenses', 'cashbox_transactions',
    'customers', 'customer_payments', 'audit_log',
    'shift_closings', 'inventory_counts']) {
    counts[table] = sqlOne(
      'SELECT COUNT(*) AS c FROM ' + table).c;
  }
  const integrity = db.pragma('integrity_check', { simple: true });
  check('final integrity_check', integrity === 'ok', integrity);
  const finalState = monthlyInvariants('final', true);

  // Real restore through the handler, from the last manual
  // backup, as the last act (it closes the DB and relaunches).
  const preRestoreSales = counts.sales;
  dialogOpenPath = lastBackupPath;
  const restored = await call('backup:restore');
  dialogOpenPath = null;
  check('real backup:restore succeeds',
    restored && restored.success === true,
    JSON.stringify(restored));
  check('restore relaunches the app',
    appFlags.relaunch >= 1 && appFlags.quit >= 1,
    JSON.stringify(appFlags));
  check('pre-restore safety backup kept',
    restored && restored.safetyBackup &&
    fs.existsSync(restored.safetyBackup),
    restored && restored.safetyBackup);
  const Database = require('better-sqlite3');
  const restoredDb = new Database(dbPath, { readonly: true });
  try {
    const restoredIntegrity = restoredDb.pragma(
      'integrity_check', { simple: true });
    check('restored database integrity', restoredIntegrity === 'ok',
      restoredIntegrity);
    const auditRow = restoredDb.prepare(
      "SELECT COUNT(*) AS c FROM audit_log " +
      "WHERE action = 'backup_restore'").get();
    check('restore planted its audit row', auditRow.c >= 1,
      auditRow.c);
    const restoredSales = restoredDb.prepare(
      'SELECT COUNT(*) AS c FROM sales').get().c;
    check('restored sales are the backup point (<= pre-restore)',
      restoredSales <= preRestoreSales,
      restoredSales + ' vs ' + preRestoreSales);
  } finally {
    restoredDb.close();
  }
  return { perf, dbSizeBytes: dbSize, counts, finalState };
}

// --- Run -------------------------------------------------------------
(async () => {
  const started = performance.now();
  await simulate();
  const tail = await performanceAndRestore();
  const summary = {
    stats,
    checks,
    failures,
    failSamples,
    perf: tail.perf,
    dbSizeBytes: tail.dbSizeBytes,
    counts: tail.counts,
    drawerEGP: EGP(tail.finalState.drawerC),
    receivablesEGP: EGP(tail.finalState.receivablesC),
    auditRows: tail.finalState.auditCount,
    elapsedSec: Math.round((performance.now() - started) / 100) / 10,
    tempDir
  };
  console.log('PHASE42_JSON ' + JSON.stringify(summary));
  console.log('phase42 node: ' + (checks - failures) + '/' + checks +
    ' checks, ' + failures + ' failures');
  if (!failures) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } else {
    console.log('phase42 temp kept for inspection: ' + tempDir);
  }
  if (failSamples.length) {
    for (const f of failSamples) console.log('FAIL:', f);
  }
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.log('PHASE42_CRASH ' + (error && error.stack || error));
  console.log('phase42 node: CRASH after ' + checks + ' checks');
  console.log('phase42 temp kept for inspection: ' + tempDir);
  process.exit(1);
});
