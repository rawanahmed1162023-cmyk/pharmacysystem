'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL:', name, detail || ''); }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase38-'));
const electronStub = {
  app: {
    getPath: () => tempDir,
    getVersion: () => '2.13.2-test',
    requestSingleInstanceLock: () => true,
    setPath: () => {},
    on: () => {},
    whenReady: () => new Promise(() => {}),
    isPackaged: true
  },
  ipcMain: { handle: () => {}, on: () => {} },
  BrowserWindow: function () {},
  Menu: {
    setApplicationMenu: () => {},
    buildFromTemplate: (t) => t
  },
  dialog: {
    showSaveDialog: async () => ({ canceled: true }),
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showMessageBox: async () => ({ response: 0 })
  },
  shell: {}
};
const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing ' + b);
  return src.slice(start, end);
}

// --- Refund-split repair: damaged rows heal on next startup ---
let db = require(path.join(REPO, 'database.js'));
db.prepare(`INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', 'x', 'owner')`).run();
db.prepare(`INSERT INTO customers (name) VALUES ('عميل')`).run();
const saleId = Number(db.prepare(`INSERT INTO sales
  (total, customer_id, deferred_amount, paid_cash, paid_card)
  VALUES (100, 1, 60, 40, 0)`).run().lastInsertRowid);
const retId = Number(db.prepare(`INSERT INTO sale_returns
  (sale_id, total_refund, cash_refund, card_refund, wallet_refund,
   instapay_refund, deferred_credit)
  VALUES (?, 50, 0, 0, 0, 0, 0)`).run(saleId).lastInsertRowid);
db.close();
delete require.cache[require.resolve(path.join(REPO, 'database.js'))];
db = require(path.join(REPO, 'database.js'));
const healed = db.prepare(
  'SELECT * FROM sale_returns WHERE id = ?').get(retId);
check('damaged refund split repaired: deferred 30 (60% of 50)',
  healed.deferred_credit === 30, JSON.stringify(healed));
check('damaged refund split repaired: cash 20',
  healed.cash_refund === 20, JSON.stringify(healed));
check('split sums to total',
  healed.cash_refund + healed.card_refund + healed.wallet_refund +
  healed.instapay_refund + healed.deferred_credit === 50);
db.close();

// --- Security answer Arabic normalization ---
const normSrc = sliceBetween(INDEX_JS,
  'function normalizeSecurityAnswerLegacy',
  '// التحقق من حقلي السؤال');
const normalizeSecurityAnswer = eval(
  normSrc + '; normalizeSecurityAnswer');
check('arabic normalization teh/heh + eastern digits',
  normalizeSecurityAnswer('القاهرة ١٢') ===
  normalizeSecurityAnswer('القاهره 12'));
check('arabic normalization hamza/yeh',
  normalizeSecurityAnswer('إسماعيلية') ===
  normalizeSecurityAnswer('اسماعيليه'));

// --- CSV formula injection ---
const csvSrc = sliceBetween(INDEX_JS,
  'function buildCsvText', '// كتابة مجلد CSV');
const buildCsvText = eval(csvSrc + '; buildCsvText');
const csv = buildCsvText({
  columns: ['name', 'amount'],
  rows: [['=2+5', -5], ['+SUM(A1)', 3], ['دواء عادي', 10]]
});
check('csv formula cell escaped', csv.includes("'=2+5"), csv);
check('csv plus formula escaped', csv.includes("'+SUM(A1)"), csv);
check('csv negative number untouched', csv.includes(',-5'), csv);
check('csv normal text untouched', csv.includes('دواء عادي'), csv);

// --- xlsx CRC + caps ---
const { buildXlsx, parseXlsx } = require(path.join(REPO, 'xlsx.js'));
const good = buildXlsx([{ name: 'Sheet1', rows: [['a', 'b'], ['1', '2']] }]);
const parsed = parseXlsx(good);
check('xlsx roundtrip', parsed.length === 2 && parsed[1][0] === '1');
// Corrupt a central-directory CRC byte.
let crcRejected = false;
for (let i = 0; i + 4 <= good.length; i++) {
  if (good.readUInt32LE(i) !== 0x02014b50) continue;
  const bad = Buffer.from(good);
  bad[i + 16] ^= 0xff;
  try { parseXlsx(bad); } catch (e) {
    if (/CRC/.test(e.message)) crcRejected = true;
  }
}
check('xlsx corrupted CRC rejected', crcRejected);

// --- Strip cart normalization (2+2 strips on 3-strip 10 EGP box) ---
let saleItems = [
  { id: 7, name: 'دواء', price: 3.5, quantity: 2, unit: 'strip' },
  { id: 7, name: 'دواء', price: 3.5, quantity: 2, unit: 'strip' }
];
function sliceFn(src, name) {
  // '(' terminator: roundedSellingPrice must not match the
  // earlier roundedSellingPriceCents definition.
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing fn ' + name);
  const end = src.indexOf('\nfunction ', start + 10);
  return src.slice(start, end < 0 ? undefined : end);
}
const normalizeSaleLinesForMedicine = eval([
  'medicineUnitsPerBox', 'medicineUnitsPerStrip',
  // Current helpers: derived/normalize prices go through
  // roundedSellingPrice(Cents) (round up to nearest 0.50).
  'roundedSellingPriceCents', 'roundedSellingPrice',
  'derivedStripPrice', 'derivedTabletPrice',
  'normalizeSaleLinesForMedicine'
].map(name => sliceFn(INDEX_HTML, name)).join('\n') +
  // Leading newline: a slice may end in a line comment, which
  // would otherwise comment out the return expression.
  '\n; normalizeSaleLinesForMedicine');
const med = {
  id: 7, name: 'دواء', selling_price: 10,
  strips_per_box: 3, tablets_per_box: null
};
normalizeSaleLinesForMedicine(med);
const cartTotal = saleItems.reduce(
  (sum, item) => sum + item.price * item.quantity, 0);
check('strip cart 2+2 = box + strip', saleItems.length === 2 &&
  saleItems[0].unit === 'box' && saleItems[1].unit === 'strip',
  JSON.stringify(saleItems));
check('strip cart total 13.50 not 14', cartTotal === 13.5, cartTotal);

console.log('phase38 node: ' + checks + ' checks, ' +
  failures + ' failures');
process.exit(failures ? 1 : 0);
