'use strict';
// جولة 00:05 (2026-12-25): بطاقة مكررة من التعديل/إلغاء
// الأرشفة، فرق سعر شراء الاستيراد، سطر مخزون الاستعادة.
// NODE_PATH=~/workspace/tools/bs3/node_modules \
//   node tests/phase163_duplicate_import_restore_node.js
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase163-'));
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
    getVersion: () => '2.19.42-test',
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
const key = () => 'p163-' + (++seq);

async function main() {
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, login);

  const a = await call('medicines:add', {
    name: 'Concor 5mg', barcode: '111', selling_price: 50,
    min_stock: 1, attempt_key: key() });
  const b = await call('medicines:add', {
    name: 'Concor 10.5mg', barcode: '222', selling_price: 80,
    min_stock: 1, attempt_key: key() });
  check('two distinct cards added', a.id > 0 && b.id > 0, { a, b });

  // إعادة تسمية تصنع أخًا: تأكيد قبل الحفظ، ولا كتابة قبله.
  const rename = await call('medicines:update', {
    id: b.id, name: 'Concor 5mg', barcode: '222',
    selling_price: 80, min_stock: 1 });
  check('rename into sibling needs confirm',
    rename.success === false &&
    rename.message.includes('DUPLICATE_MEDICINE_CARD_CONFIRM') &&
    rename.message.includes('111'), rename);
  check('rename not written before confirm',
    one('SELECT name FROM medicines WHERE id=?', b.id).name ===
      'Concor 10.5mg');
  const renameOk = await call('medicines:update', {
    id: b.id, name: 'Concor 5mg', barcode: '222',
    selling_price: 80, min_stock: 1,
    confirmDuplicateMedicineCard: true });
  check('confirmed rename saved', renameOk.success === true, renameOk);

  // تعديل سعر توأم قائم بلا تغيير هوية: لا تأكيد جديد.
  const priceOnly = await call('medicines:update', {
    id: b.id, name: 'Concor 5mg', barcode: '222',
    selling_price: 81, min_stock: 1 });
  check('price edit of existing twin not re-confirmed',
    priceOnly.success === true, priceOnly);

  // أرشفة ثم إلغاؤها بجانب أخ نشط: تأكيد.
  const arch = await call('medicines:setArchived',
    { id: b.id, archived: true });
  check('archive ok', arch.success === true, arch);
  const unarch = await call('medicines:setArchived',
    { id: b.id, archived: false });
  check('unarchive beside sibling needs confirm',
    unarch.success === false &&
    unarch.message.includes('DUPLICATE_MEDICINE_CARD_CONFIRM'),
    unarch);
  check('still archived before confirm',
    one('SELECT is_archived FROM medicines WHERE id=?', b.id)
      .is_archived === 1);
  const unarchOk = await call('medicines:setArchived', {
    id: b.id, archived: false, confirmDuplicateMedicineCard: true });
  check('confirmed unarchive saved',
    unarchOk.success === true &&
    one('SELECT is_archived FROM medicines WHERE id=?', b.id)
      .is_archived === 0, unarchOk);

  // رسالة باركود مكرر تسمي صاحبه.
  const dupBarcode = await call('medicines:add', {
    name: 'Other Drug', barcode: '111', selling_price: 10,
    min_stock: 0, attempt_key: key() });
  check('duplicate barcode names owner',
    dupBarcode.success === false &&
    dupBarcode.message.includes('Concor 5mg'), dupBarcode);
  const zeroTwin = await call('medicines:add', {
    name: 'Other Drug 2', barcode: '0111', selling_price: 10,
    min_stock: 0, attempt_key: key() });
  check('zero barcode twin names owner',
    zeroTwin.success === false &&
    zeroTwin.message.includes('Concor 5mg'), zeroTwin);

  // استيراد: فرق شراء لقائم يُعلن ولا يُطبق.
  db.prepare('UPDATE medicines SET purchase_price=37.43 WHERE id=?')
    .run(a.id);
  const imp = await call('medicines:import', [{
    name: 'Concor 5mg', barcode: '111', selling_price: 50,
    purchase_price: 44.10, min_stock: 1
  }]);
  check('import purchase diff announced',
    imp.purchasePriceDifferences &&
    imp.purchasePriceDifferences.length === 1 &&
    Math.abs(imp.purchasePriceDifferences[0].existingPurchasePrice -
      37.43) < 0.005 &&
    Math.abs(imp.purchasePriceDifferences[0].filePurchasePrice -
      44.10) < 0.005, imp);
  check('import purchase diff not applied',
    Math.abs(one('SELECT purchase_price FROM medicines WHERE id=?',
      a.id).purchase_price - 37.43) < 0.005);

  // مكرر داخل الملف بسعر شراء مختلف يُعلن.
  const imp2 = await call('medicines:import', [
    { name: 'NewDrug X', barcode: '999', selling_price: 20,
      purchase_price: 10, min_stock: 0 },
    { name: 'NewDrug X', barcode: '999', selling_price: 20,
      purchase_price: 12.50, min_stock: 0 }
  ]);
  check('in-file duplicate purchase diff announced',
    imp2.purchasePriceDifferences &&
    imp2.purchasePriceDifferences.some(d =>
      d.source === 'file' &&
      Math.abs(d.filePurchasePrice - 12.50) < 0.005), imp2);

  // إلغاء أرشفة توأم بلا باركود (بيانات قديمة) لا يعدي صامتًا.
  db.prepare(`INSERT INTO medicines
    (name, barcode, selling_price, min_stock, is_archived)
    VALUES ('LegacyDrug', NULL, 30, 0, 1)`).run();
  const legacyId = one(
    "SELECT id FROM medicines WHERE name='LegacyDrug'").id;
  const legacyActive = await call('medicines:add', {
    name: 'LegacyDrug', barcode: '333', selling_price: 30,
    min_stock: 0, attempt_key: key() });
  check('active beside archived no-barcode needs confirm or block',
    legacyActive.success === false, legacyActive);
  db.prepare(`INSERT INTO medicines
    (name, barcode, selling_price, min_stock, is_archived)
    VALUES ('LegacyDrug', '333', 30, 0, 0)`).run();
  const legacyUnarch = await call('medicines:setArchived',
    { id: legacyId, archived: false });
  check('unarchive no-barcode twin needs confirm',
    legacyUnarch.success === false &&
    legacyUnarch.message.includes('DUPLICATE_MEDICINE_CARD_CONFIRM'),
    legacyUnarch);

  // مكرر ملف أوله بلا شراء وثانيه بسعر: يُعلن.
  const imp3 = await call('medicines:import', [
    { name: 'NoBuyDrug', barcode: '888', selling_price: 20,
      min_stock: 0 },
    { name: 'NoBuyDrug', barcode: '888', selling_price: 20,
      purchase_price: 12.50, min_stock: 0 }
  ]);
  check('in-file first-no-purchase diff announced',
    imp3.purchasePriceDifferences &&
    imp3.purchasePriceDifferences.some(d =>
      d.source === 'file' && d.existingPurchasePrice === 0 &&
      Math.abs(d.filePurchasePrice - 12.50) < 0.005), imp3);

  // قائم ومكرر ملف بسعرين: الثاني لا يختفي.
  const imp4 = await call('medicines:import', [
    { name: 'Concor 5mg', barcode: '111', selling_price: 50,
      purchase_price: 44.10, min_stock: 1 },
    { name: 'Concor 5mg', barcode: '111', selling_price: 50,
      purchase_price: 55, min_stock: 1 }
  ]);
  check('existing plus in-file second purchase announced',
    imp4.purchasePriceDifferences &&
    imp4.purchasePriceDifferences.some(d =>
      Math.abs(d.filePurchasePrice - 55) < 0.005), imp4);

  // استيراد أخ بباركود مختلف يُعلن بعد الاستيراد.
  const imp5 = await call('medicines:import', [
    { name: 'Concor 5mg', barcode: '444', selling_price: 55,
      purchase_price: 44.10, min_stock: 0 }
  ]);
  check('import sibling creation announced',
    imp5.duplicateCardsCreated &&
    imp5.duplicateCardsCreated.length === 1 &&
    imp5.duplicateCardsCreated[0].barcode === '444', imp5);

  // إلغاء أرشفة توأم باركود صفري 0111/111 لا يعدي صامتًا.
  db.prepare(`INSERT INTO medicines
    (name, barcode, selling_price, min_stock, is_archived)
    VALUES ('ZeroDrug', '0777', 30, 0, 1)`).run();
  const zeroId = one(
    "SELECT id FROM medicines WHERE name='ZeroDrug'").id;
  db.prepare(`INSERT INTO medicines
    (name, barcode, selling_price, min_stock, is_archived)
    VALUES ('ZeroDrug', '777', 30, 0, 0)`).run();
  const zeroUnarch = await call('medicines:setArchived',
    { id: zeroId, archived: false });
  check('unarchive zero-barcode twin needs confirm',
    zeroUnarch.success === false &&
    zeroUnarch.message.includes('DUPLICATE_MEDICINE_CARD_CONFIRM'),
    zeroUnarch);

  // مرشح شراء مؤرشف قبل نشط لا يخفي فرق النشط.
  db.prepare(`INSERT INTO medicines
    (name, barcode, selling_price, purchase_price, min_stock,
     is_archived) VALUES ('ArchDrug', '666', 20, 12.50, 0, 1)`)
    .run();
  db.prepare(`INSERT INTO medicines
    (name, barcode, selling_price, purchase_price, min_stock,
     is_archived) VALUES ('ArchDrug', '555', 20, 10, 0, 0)`)
    .run();
  const imp6 = await call('medicines:import', [
    { name: 'ArchDrug', selling_price: 20,
      purchase_price: 12.50, min_stock: 0 }
  ]);
  check('active purchase candidate preferred over archived',
    imp6.purchasePriceDifferences &&
    imp6.purchasePriceDifferences.some(d =>
      d.barcode === '555' &&
      Math.abs(d.existingPurchasePrice - 10) < 0.005), imp6);

  // سطر مخزون الاستعادة والمصالحة موجود في المصدرين.
  const indexJs = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
  const indexHtml = fs.readFileSync(
    path.join(REPO, 'index.html'), 'utf8');
  check('restore snapshot carries inventory',
    indexJs.includes('inventory_value_cents') &&
    indexJs.includes('inventory_boxes'));
  check('restore confirm line names inventory',
    indexJs.includes('المخزون: الحالي'));
  check('reconciliation line names inventory',
    indexHtml.includes('المخزون: قبل الاستعادة'));
  check('import UI shows purchase diffs',
    indexHtml.includes('purchasePriceDifferences'));
  check('restore splits expired and recalled',
    indexJs.includes('inventory_expired_value_cents') &&
    indexJs.includes('inventory_recalled_value_cents'));
  check('import UI shows duplicate cards created',
    indexHtml.includes('duplicateCardsCreated'));
  check('restore counts opened expired/recalled',
    indexJs.includes('inventory_expired_opened_strips') &&
    indexJs.includes('inventory_recalled_opened_strips'));
  check('directory import shows duplicate cards',
    (indexHtml.match(/duplicateCardsCreatedLines/g) || [])
      .length >= 3);

  console.log('phase163: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main();
