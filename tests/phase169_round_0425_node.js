'use strict';
// جولة 04:25 (2026-12-25): فرق سعر بيع/تعريف مكرر داخل
// ملف الاستيراد يُعلن، وشهر مقفول راجع مع نسخة أقدم يُكشف.
// NODE_PATH=~/workspace/tools/bs3/node_modules \
//   node tests/phase169_round_0425_node.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.join(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + ' :: ' + JSON.stringify(detail)); }
  else console.log('ok - ' + name);
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase169-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => '2.19.48-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false; this.restore = () => {};
    this.focus = () => {}; this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} },
  shell: { openPath: async () => '' }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();
const Database = require('better-sqlite3');
const db = new Database(
  path.join(appData, 'pharmacysystem-training', 'pharmacy.db'));
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) {
    return { success: false,
      message: String(error && error.message ? error.message : error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
let seq = 0;
async function main() {
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, login);

  // مكرر داخل الملف بسعر بيع مختلف: يُعلن ولا يُطبق الثاني.
  const imp = await call('medicines:import', [
    { name: 'Panadol Extra 169', barcode: '622100000169',
      selling_price: 30, purchase_price: 20, min_stock: 0,
      source_row: 2 },
    { name: 'Panadol Extra 169', barcode: '622100000169',
      selling_price: 35, purchase_price: 20, min_stock: 0,
      source_row: 3 }
  ]);
  check('in-file selling diff announced once',
    imp.priceDifferences && imp.priceDifferences.length === 1 &&
    imp.priceDifferences[0].source === 'file' &&
    imp.priceDifferences[0].firstRow === 2 &&
    imp.priceDifferences[0].row === 3 &&
    imp.priceDifferences[0].existingPrice === 30 &&
    imp.priceDifferences[0].filePrice === 35, imp);
  check('first selling price stored, second not applied',
    imp.inserted === 1 && imp.skipped === 1 &&
    one('SELECT selling_price FROM medicines WHERE barcode=?',
      '622100000169').selling_price === 30, imp);

  // إعادة استيراد نفس الملف: إعلان واحد للصف لا اثنان.
  const impAgain = await call('medicines:import', [
    { name: 'Panadol Extra 169', barcode: '622100000169',
      selling_price: 30, purchase_price: 20, min_stock: 0,
      source_row: 2 },
    { name: 'Panadol Extra 169', barcode: '622100000169',
      selling_price: 35, purchase_price: 20, min_stock: 0,
      source_row: 3 }
  ]);
  check('re-import announces row once, no twin',
    impAgain.inserted === 0 &&
    impAgain.priceDifferences.length === 1 &&
    impAgain.priceDifferences[0].filePrice === 35 &&
    one('SELECT COUNT(*) AS c FROM medicines WHERE barcode=?',
      '622100000169').c === 1, impAgain);

  // مكرر داخل الملف بتعريف شرائط مختلف: يُعلن ولا يُطبق.
  const impDef = await call('medicines:import', [
    { name: 'StripMed 169', barcode: '622100000170',
      selling_price: 60, purchase_price: 40, strips_per_box: 2,
      min_stock: 0, source_row: 2 },
    { name: 'StripMed 169', barcode: '622100000170',
      selling_price: 60, purchase_price: 40, strips_per_box: 3,
      min_stock: 0, source_row: 3 }
  ]);
  check('in-file definition diff announced',
    impDef.definitionDifferences &&
    impDef.definitionDifferences.length === 1 &&
    impDef.definitionDifferences[0].source === 'file' &&
    impDef.definitionDifferences[0].existingStrips === 2 &&
    impDef.definitionDifferences[0].fileStrips === 3, impDef);
  check('first definition stored',
    one('SELECT strips_per_box FROM medicines WHERE barcode=?',
      '622100000170').strips_per_box === 2);

  // مكرر متطابق تمامًا: لا تنبيه كاذب.
  const impSame = await call('medicines:import', [
    { name: 'SameMed 169', barcode: '622100000171',
      selling_price: 25, purchase_price: 15, strips_per_box: 2,
      min_stock: 0, source_row: 2 },
    { name: 'SameMed 169', barcode: '622100000171',
      selling_price: 25, purchase_price: 15, strips_per_box: 2,
      min_stock: 0, source_row: 3 }
  ]);
  check('identical in-file duplicate: no false diff',
    impSame.priceDifferences.length === 0 &&
    impSame.definitionDifferences.length === 0 &&
    impSame.purchasePriceDifferences.length === 0, impSame);

  // بلا باركود، مكرر اسم داخل الملف بسعر مختلف: يُعلن.
  const impNoBarcode = await call('medicines:import', [
    { name: 'NoBarcode 169', selling_price: 10,
      purchase_price: 5, min_stock: 0, source_row: 2 },
    { name: 'NoBarcode 169', selling_price: 12.50,
      purchase_price: 5, min_stock: 0, source_row: 3 }
  ]);
  check('no-barcode in-file selling diff announced',
    impNoBarcode.priceDifferences.some(d =>
      d.source === 'file' && d.filePrice === 12.50),
    impNoBarcode);

  // شهر مقفول راجع مع نسخة أقدم يُكشف في قوائم الاستعادة الثلاث.
  const indexJs = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
  const indexHtml = fs.readFileSync(
    path.join(REPO, 'index.html'), 'utf8');
  check('candidate settings carry closed month',
    /candidateSettings = \{[^}]*closed_months_through: ''/
      .test(indexJs));
  check('current identity carries closed month',
    indexJs.includes(
      'closed_months_through: all.closed_months_through'));
  check('restore lines name closed month',
    indexJs.includes(
      "['closed_months_through', 'الشهور المقفولة مع المحاسب حتى', '']"));
  check('reconciliation rows name closed month/wallet/instapay',
    indexHtml.includes(
      "['closed_months_through',") &&
    indexHtml.includes("['wallet_number', 'رقم محفظة الصيدلية', '']") &&
    indexHtml.includes(
      "['instapay_number', 'رقم إنستا باي الصيدلية', '']"));
  check('import UI renders file-source price diff',
    indexHtml.includes("diff.source === 'file'") &&
    indexHtml.includes('أول صف في الملف'));

  console.log('phase169: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main();
