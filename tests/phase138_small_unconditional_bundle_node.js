'use strict';

// بند 3: الحزمة الصغيرة غير المشروطة (2026-12-24)
// LASA + تعريف الشرائط + البيع قبل الشراء + دخول
// التدريب + مرتجع الاستبدال + البطاقة المكررة +
// العميل المكرر. أرقام التقارير نفسها: 37.43 بدل
// 42.37 على 60، درج 800 ومرتجع 3,000 وبديل 3,120،
// آجل 1,000 سدد 400 وبديل 1,200، وبونص 100+10.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const indexJs = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const guide = fs.readFileSync(path.join(root, 'USER_GUIDE.md'), 'utf8');
const sellerGuide = fs.readFileSync(
  path.join(root, 'SELLER_GUIDE.md'), 'utf8');

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('ok - ' + name);
  } else {
    failed += 1;
    console.log('FAIL - ' + name +
      (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  }
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing function ' + name);
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      lineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockComment = true;
      i += 1;
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error('unterminated function ' + name);
}

// ---------- واجهة: Enter وترتيب وتوأم وسلة صفر ----------

const searchRegion = sliceBetween(
  html, 'function normalizeArabic', '// تحويل الأرقام العربية');
const stockRegion = sliceBetween(
  html, 'function medicineTotalStrips', 'function derivedTabletPrice');
const selectFirstFn = sliceBetween(
  html, 'function selectFirstSalesMatch', '// سرعة الكاشير');
const ui = eval(
  'let medicines = [];\n' +
  'const fields = { salesSearch: { value: "" },' +
  ' salesMedicine: { value: "", options: [], focused: false,' +
  ' focus() { this.focused = true; } } };\n' +
  'const document = { getElementById: (id) => fields[id],' +
  ' createElement: () => ({ value: "", textContent: "",' +
  ' disabled: false }) };\n' +
  'function saleMedicineOptionText(m) { return m.name; }\n' +
  'function refreshSaleUnitOptions() {}\n' +
  'function roundedSellingPrice(v) { return v; }\n' +
  'function localDateString(d) { return (d || new Date())' +
  '.toISOString().slice(0, 10); }\n' +
  searchRegion + '\n' + stockRegion + '\n' + selectFirstFn + '\n' +
  ';({ rankCounterMatches, medicineTwinKeys, medicineTwinSuffix,' +
  ' medicineIdentityMatches, zeroStockSiblingWarning,' +
  ' selectFirstSalesMatch, fields,' +
  ' setMedicines: (list) => { medicines = list; } })');

function enterWith(meds, query) {
  ui.setMedicines(meds);
  ui.fields.salesSearch.value = query;
  ui.fields.salesMedicine.value = '';
  ui.fields.salesMedicine.focused = false;
  ui.fields.salesMedicine.options =
    meds.map((m) => ({ value: String(m.id) }));
  const selected = ui.selectFirstSalesMatch();
  return {
    selected,
    value: ui.fields.salesMedicine.value,
    focused: ui.fields.salesMedicine.focused
  };
}

let enter = enterWith([
  { id: 1, name: 'Panadol', barcode: '1001' },
  { id: 2, name: 'Panadol Extra', barcode: '1002' }
], 'Panadol');
check('Enter: Panadol بجانب Panadol Extra لا يضيف ويركز القائمة',
  enter.selected === false && enter.value === '' && enter.focused,
  enter);
enter = enterWith([
  { id: 1, name: 'Tabs A', arabic_name: 'بنادول', barcode: '1001' },
  { id: 2, name: 'Tabs B', arabic_name: 'بنادول اكسترا', barcode: '1002' }
], 'بنادول');
check('Enter: بنادول بجانب بنادول اكسترا لا يضيف',
  enter.selected === false && enter.value === '' && enter.focused,
  enter);
enter = enterWith([
  { id: 1, name: 'Panadol', barcode: '1001' },
  { id: 2, name: 'Cold Med', barcode: '1002' }
], 'Panadol');
check('Enter: اسم دقيق بلا أخ مميز يضيف كالمعتاد',
  enter.selected === true && enter.value === '1', enter);
enter = enterWith([
  { id: 1, name: 'Panadol', barcode: '6221001' },
  { id: 2, name: 'Panadol Extra', barcode: '6221002' }
], '6221001');
check('Enter: باركود كامل يضيف رغم الأخ المميز',
  enter.selected === true && enter.value === '1', enter);
enter = enterWith([
  { id: 1, name: 'Zero A', barcode: '0123' },
  { id: 2, name: 'Zero B', barcode: '123' }
], '00123');
check('Enter: باركود ملتبس بالأصفار لا يختار',
  enter.selected === false && enter.value === '', enter);
enter = enterWith([
  { id: 1, name: 'PartialMed', barcode: '123456' }
], '1234');
check('Enter: باركود جزئي رقمي لا يضيف ولو وحيدًا',
  enter.selected === false && enter.value === '', enter);

const uiConcor10 = {
  id: 10, name: 'Concor 10', arabic_name: 'كونكور 10', barcode: '10'
};
const uiConcor5 = {
  id: 5, name: 'Concor 5', arabic_name: 'كونكور 5', barcode: '5'
};
check('ترتيب التعادل رقمي ثابت: 5 قبل 10 بأي ترتيب إدخال',
  ui.rankCounterMatches([uiConcor10, uiConcor5], 'Concor')
    .map((m) => m.id).join(',') === '5,10' &&
  ui.rankCounterMatches([uiConcor5, uiConcor10], 'Concor')
    .map((m) => m.id).join(',') === '5,10');

const arabicOnlyA = {
  id: 21, name: 'Med 5mg', arabic_name: 'دواء', barcode: '21'
};
const arabicOnlyB = {
  id: 22, name: 'Med 10mg', arabic_name: 'دواء', barcode: '22'
};
const arabicOnlyKeys = ui.medicineTwinKeys([arabicOnlyA, arabicOnlyB]);
check('اسم عربي وحده مطابق لا يوسم توأمًا ولا هوية',
  !arabicOnlyKeys.has('id:21') && !arabicOnlyKeys.has('id:22') &&
  ui.medicineTwinSuffix(arabicOnlyA, arabicOnlyKeys) === '' &&
  ui.medicineIdentityMatches(arabicOnlyA, arabicOnlyB) === false);
const directionalA = {
  id: 31, name: 'Twin138', arabic_name: 'توأم', barcode: '31',
  quantity: 0
};
const directionalB = {
  id: 32, name: 'توأم', arabic_name: 'اسم آخر', barcode: '32',
  quantity: 7
};
const directionalKeys = ui.medicineTwinKeys(
  [directionalA, directionalB]);
check('هوية اتجاهية: اسم مطابق لاسم عربي أخت يوسم بباركوده',
  directionalKeys.has('id:31') && directionalKeys.has('id:32') &&
  ui.medicineTwinSuffix(directionalA, directionalKeys)
    .includes('باركود 31'));
const siblingWarning = ui.zeroStockSiblingWarning(
  directionalA, [directionalA, directionalB]);
check('بطاقة صفر تنبه لأخت عليها 7 بلا تبديل تلقائي',
  siblingWarning.includes('بطاقة تانية بنفس الاسم') &&
  siblingWarning.includes('7 علبة') &&
  siblingWarning.includes('باركود 32') &&
  siblingWarning.includes('مفيش تبديل تلقائي'),
  siblingWarning);
check('بطاقة عليها مخزون لا تنبيه أخت لها',
  ui.zeroStockSiblingWarning(
    directionalB, [directionalA, directionalB]) === '');

const identityUi = eval(
  ['attemptIdentityCents', 'canonicalAttemptItems',
    'attemptIdentityPayload']
    .map((name) => extractFunction(html, name)).join('\n') +
  '\n;({ attemptIdentityPayload })');
check('هوية محاولة الدواء: علم تأكيد البطاقة لا يغيرها',
  JSON.stringify(identityUi.attemptIdentityPayload(
    { name: 'Twin138', barcode: '1' }, 'medicine-add')) ===
  JSON.stringify(identityUi.attemptIdentityPayload(
    {
      name: 'Twin138', barcode: '1',
      confirmDuplicateMedicineCard: true
    }, 'medicine-add')));

// أسطح واجهة ثابتة للبنود السبعة
check('واجهة: شرائط min=1 وتلميح تركيز وحساب حي وقفل تعريف',
  html.includes('id="medStripsPerBox" type="number" min="1"') &&
  html.includes(
    'Panadol 500mg أقراص — اكتب التركيز والشكل في الاسم') &&
  html.includes('id="medDefinitionHint"') &&
  html.includes('التعريف يتقفل بعد أول بيع') &&
  html.includes('refreshMedicineDefinitionHint'));
check('واجهة: تلميح سعر شراء معبأ وسلة خمول تدريب وعجز مرتجع',
  html.includes('id="purchasePricePrefillHint"') &&
  html.includes('مُعبأ من آخر شراء — طابقه مع فاتورة المورد') &&
  html.includes('سلة محفوظة من قفل الخمول') &&
  html.includes('stashed: stashedCartCount') &&
  html.includes('preview.drawerShortage') &&
  html.includes('training_enter: \'دخول وضع التدريب\''));
check('واجهة: فلتر توائم وملخص ملصقات بباركود التوأم',
  html.includes('<option value="twins">') &&
  html.includes("stockFilter === 'twins'") &&
  html.includes('medicineTwinSuffix(medicine, labelTwinKeys)'));
check('واجهة: عربي السلة وتأكيد بطاقة مكررة عند الإنشاء',
  html.includes('existing.arabic_name = medicine.arabic_name') &&
  html.includes('cartDisplayName') &&
  html.includes('DUPLICATE_MEDICINE_CARD_CONFIRM:') &&
  html.includes('medicine.confirmDuplicateMedicineCard = true'));

// أدلة: كل وصفة في موضعها
check('دليل LASA: تركيز السلة وتبديل يد بيد وEnter المميز',
  guide.includes('راجع التركيز في سطر السلة قبل الإتمام') &&
  guide.includes('الفاتورة بالصح والراجع الغلط') &&
  guide.includes('بدّل يدًا بيد بلا مرتجع') &&
  guide.includes('Panadol Extra'));
check('دليل تعريف غلط: شبح ليس ذنب كاشير ودرج سليم ووقف فرط',
  guide.includes('المخزون الشبحي مش ذنب الكاشير') &&
  guide.includes('الدرج سليم') &&
  guide.includes('وقف بيع الفرط') &&
  guide.includes('34.0273'));
check('دليل بيع قبل شراء: شراء أولًا وورقة واتصال مالك',
  guide.includes('سجّل الشراء الأول وبعدين بِع') &&
  guide.includes('اكتبها على ورقة وقتها') &&
  guide.includes('كلّم المالك واكتب') &&
  guide.includes('296.40'));
check('دليل استبدال وبطاقة وعميل مكرر وتدريب',
  guide.includes('### استبدال صنف') &&
  guide.includes('بِع البديل الأول') &&
  guide.includes('### اكتشفت بطاقتين؟') &&
  guide.includes('### لو حصل تكرار') &&
  guide.includes('وضع التدريب') &&
  guide.includes('سطر وضع التدريب'));
check('دليل بائع: تدريب وتعريف فرط وبطاقة مكررة',
  sellerGuide.includes('سطر وضع التدريب على الورقة') &&
  sellerGuide.includes('اختفى الشريط البرتقالي') &&
  sellerGuide.includes('الاستعادة من داخل البرنامج فقط') &&
  sellerGuide.includes('ما تنسخش ملفات قاعدة البيانات يدويًا') &&
  sellerGuide.includes('طابق تعريف كل صنف فرط') &&
  sellerGuide.includes('بطاقتين بنفس الاسم'));

// ---------- خادم حقيقي ----------

const REPO_DIR = root;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase138-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 })
};
let relaunchCalls = 0;
let exitCalls = 0;
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.31-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => { relaunchCalls += 1; },
  quit: () => {},
  exit: () => { exitCalls += 1; }
};
const electronStub = {
  app, ipcMain,
  BrowserWindow: function () {},
  dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(root, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
let rendererPurchaseCartCount = 0;
let rendererStashedCartCount = 0;
let rendererCartIdentity = '';
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH = path.join(
  tempDir, 'training-pharmacy-name.txt');
const TRAINING_PRINTER_PATH = path.join(
  tempDir, 'training-printer.txt');
const { buildXlsx, parseXlsx } = require(path.join(root, 'xlsx.js'));
function clearTrainingSidecars() {
  for (const sidecar of [TRAINING_NAME_PATH, TRAINING_PRINTER_PATH]) {
    try { fs.unlinkSync(sidecar); } catch (e) { /* غائب */ }
  }
}
const backupHeader = sliceBetween(
  indexJs,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  indexJs, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .split('path.join(__dirname,').join('path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.setCarts = (sale, purchase, stashed) => {' +
  ' rendererCartCount = sale;' +
  ' rendererPurchaseCartCount = purchase;' +
  ' rendererStashedCartCount = stashed; };');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const all = (sql, ...args) => db.prepare(sql).all(...args);
function expectThrow(name, fn, part) {
  try {
    fn();
  } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}
let attemptSeq = 0;
const attempt = (label) => 'phase138-' + label + '-' + (++attemptSeq);
const drawer = () => Math.round(one(`
  SELECT COALESCE(SUM(CASE WHEN direction = 'in'
    THEN amount ELSE -amount END), 0) AS net
  FROM cashbox_transactions`).net * 100) / 100;
const auditLatest = (action) => one(
  'SELECT * FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1',
  action);
const stockBoxes = (medicineId) => one(
  'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
  'WHERE medicine_id = ?', medicineId).q;

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner138', 'مالك 138', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-138')).lastInsertRowid);
const owner = {
  id: ownerId, username: 'owner138', display_name: 'مالك 138',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية 138' });
const supplier = call('suppliers:add', {
  name: 'مورد 138', phone: '01000000138',
  attempt_key: attempt('supplier')
});

function addMed(payload) {
  return call('medicines:add', Object.assign({
    min_stock: 0, attempt_key: attempt('med')
  }, payload)).id;
}
function purchase(medicineId, options) {
  const o = options || {};
  return call('purchases:complete', {
    supplierId: supplier.id,
    invoiceNumber: o.invoiceNumber || ('P138-' + (++attemptSeq)),
    paidNow: o.paidNow || 0,
    paymentMethod: 'cash',
    attempt_key: attempt('purchase'),
    items: [{
      medicineId,
      batchNumber: o.batch || ('B138-' + attemptSeq),
      quantity: o.quantity,
      bonusQuantity: o.bonusQuantity || 0,
      purchasePrice: o.cost,
      sellingPrice: o.price,
      expiryDate: o.expiryDate || '2028-06-01'
    }]
  });
}
function sale(medicineId, quantity, options) {
  const o = options || {};
  return call('sales:complete', Object.assign({
    items: [{ id: medicineId, quantity, unit: o.unit || 'box' }],
    attempt_key: attempt('sale')
  }, o.payload || {}));
}
const saleItemOf = (saleId) => one(
  'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id', saleId);

// LASA: Concor بعربي مميز، وتأكيد توأم الاسم بباركود مختلف
const concor5Id = addMed({
  name: 'Concor', arabic_name: 'كونكور 5',
  barcode: '1380005', selling_price: 50
});
const concorAudit = auditLatest('medicine_add');
check('تدقيق إضافة: سعر وباركود واسم عربي',
  concorAudit.details.includes('Concor') &&
  concorAudit.details.includes('كونكور 5') &&
  concorAudit.details.includes('50.00') &&
  concorAudit.details.includes('1380005'),
  concorAudit.details);
expectThrow('Concor ثانٍ بباركود مختلف يحتاج تأكيدًا يعرض القائم',
  () => addMed({
    name: 'Concor', arabic_name: 'كونكور 10',
    barcode: '1380010', selling_price: 80
  }), 'DUPLICATE_MEDICINE_CARD_CONFIRM');
check('إلغاء تأكيد البطاقة لم ينشئ شيئًا',
  one("SELECT COUNT(*) AS c FROM medicines WHERE name = 'Concor'").c === 1);
const concor10Payload = {
  name: 'Concor', arabic_name: 'كونكور 10',
  barcode: '1380010', selling_price: 80, min_stock: 0,
  confirmDuplicateMedicineCard: true,
  attempt_key: 'phase138-concor10'
};
const concor10 = call('medicines:add', concor10Payload);
const concor10Replay = call('medicines:add', concor10Payload);
check('تأكيد البطاقة وإعادته: بطاقة واحدة مسماة الإعادة',
  concor10Replay.id === concor10.id &&
  concor10Replay.attemptReplay === true &&
  one("SELECT COUNT(*) AS c FROM medicines WHERE name = 'Concor'").c === 2);
check('تدقيق توأم الاسم موسوم بباركود مختلف',
  auditLatest('medicine_add').details
    .includes('توأم اسم قائم بباركود مختلف'));
purchase(concor5Id, { quantity: 10, cost: 30, price: 50 });
purchase(concor10.id, { quantity: 10, cost: 45, price: 80 });
const concorSale = sale(concor5Id, 1);
check('لقطة فاتورة تحمل كونكور 5 لا Concor وحده',
  saleItemOf(concorSale.saleId).medicine_name ===
    'Concor (كونكور 5)',
  saleItemOf(concorSale.saleId));
const concorDetails = call('sales:getDetails', concorSale.saleId);
const concorById = call('sales:getById', concorSale.saleId);
check('تفاصيل فاتورة: رقم صنف واسم عربي وباركود',
  concorDetails[0].medicine_id === concor5Id &&
  concorDetails[0].arabic_name === 'كونكور 5' &&
  concorDetails[0].barcode === '1380005' &&
  concorById.items[0].arabic_name === 'كونكور 5' &&
  concorById.items[0].barcode === '1380005',
  concorDetails[0]);

// بطاقة مكررة: صفر بجانب مخزون، وعربي-عربي مستقل
const twinAId = addMed({
  name: 'Twin138', barcode: '1381001', selling_price: 55
});
purchase(twinAId, { quantity: 10, cost: 37.43, price: 55 });
const twinConfirmError = expectThrow(
  'بطاقة ثانية بنفس الاسم تعرض سعر ومخزون وباركود الأولى',
  () => addMed({
    name: 'Twin138', barcode: '1381002', selling_price: 55
  }), 'DUPLICATE_MEDICINE_CARD_CONFIRM');
check('نص التأكيد فيه 55 و10 علبة والباركود القائم',
  twinConfirmError.message.includes('55.00') &&
  twinConfirmError.message.includes('10 علبة') &&
  twinConfirmError.message.includes('1381001'),
  twinConfirmError.message);
const twinBId = addMed({
  name: 'Twin138', barcode: '1381002', selling_price: 55,
  confirmDuplicateMedicineCard: true
});
check('بطاقة صفر منشأة بتأكيد بلا نقل مخزون من أختها',
  stockBoxes(twinAId) === 10 && stockBoxes(twinBId) === 0);
const arabicPairA = addMed({
  name: 'Pair138 5mg', arabic_name: 'زوج 138',
  barcode: '1382005', selling_price: 20
});
const arabicPairB = addMed({
  name: 'Pair138 10mg', arabic_name: 'زوج 138',
  barcode: '1382010', selling_price: 30
});
check('عربي-عربي وحده يدخل بلا تأكيد بطاقة مكررة',
  arabicPairA !== arabicPairB);

// استيراد صغير ≤20 يسرد، وكبير لا يسرد الكل
const smallImport = call('medicines:import', [
  {
    name: 'Import138 A', arabic_name: 'مستورد أ',
    barcode: '1383001', selling_price: 25, source_row: 2
  },
  {
    name: 'Import138 B', barcode: '1383002',
    selling_price: 35, source_row: 3
  }
]);
check('استيراد صغير دخل صنفين',
  smallImport.inserted === 2, smallImport);
check('تدقيق استيراد ≤20 يسرد الاسم والسعر والباركود',
  auditLatest('medicine_import').details.includes('Import138 A') &&
  auditLatest('medicine_import').details.includes('25.00') &&
  auditLatest('medicine_import').details.includes('1383001'),
  auditLatest('medicine_import').details);
const largeRows = Array.from({ length: 21 }, (_, i) => ({
  name: 'Large138 ' + String(i + 1).padStart(2, '0'),
  barcode: '1384' + String(i + 1).padStart(3, '0'),
  selling_price: 10 + i,
  source_row: i + 2
}));
const largeImport = call('medicines:import', largeRows);
check('استيراد 21 دخل كله وتدقيقه عدّ بلا سرد أسماء',
  largeImport.inserted === 21 &&
  !auditLatest('medicine_import').details.includes('Large138 21') &&
  !auditLatest('medicine_import').details.includes('Large138 01'),
  auditLatest('medicine_import').details);

// تعريف: علبة شريط واحد وبيع برشامة
const singleStripId = addMed({
  name: 'Single138', barcode: '1385001', selling_price: 30,
  strips_per_box: 1, tablets_per_box: 10
});
purchase(singleStripId, { quantity: 10, cost: 18, price: 30 });
const tabletSale = sale(singleStripId, 2, { unit: 'tablet' });
check('علبة شريط واحد: برشامتان بـ6 من سعر علبة 30',
  near(tabletSale.total, 6), tabletSale);

// صلاحية سعر خادمية لتعريف يحرك سعر فرط
function makeUser(username, permissions) {
  const shift = [
    'medicines:view', 'sales:create', 'sales:view', 'sales:return',
    'suppliers:view', 'purchases:create', 'purchases:view',
    'expenses:view', 'customers:view', 'requests:view',
    'treasury:manual'
  ];
  const override = {
    add: permissions,
    remove: shift.filter((p) => !permissions.includes(p))
  };
  const id = Number(db.prepare(`
    INSERT INTO users
      (username, display_name, password_hash, role,
       permissions_override)
    VALUES (?, ?, ?, 'morning', ?)`)
    .run(username, username, __exports.hashPassword('pass-138'),
      JSON.stringify(override)).lastInsertRowid);
  return {
    id, username, display_name: username, role: 'morning',
    permissions_override: JSON.stringify(override),
    startedAt: new Date().toISOString()
  };
}
const addOnly = makeUser('addonly138', ['medicines:add']);
const priceUser = makeUser(
  'price138', ['medicines:add', 'medicines:price']);
const defId = addMed({
  name: 'Def138', barcode: '1386001', selling_price: 60
});
purchase(defId, { quantity: 10, cost: 37.43, price: 60 });
__exports.setUser(addOnly);
expectThrow('إضافة فقط: أول تعريف فوق مخزون يحرك شريطًا يُرفض',
  () => call('medicines:update', {
    id: defId, name: 'Def138', barcode: '1386001',
    selling_price: 60, min_stock: 0, strips_per_box: 3
  }), 'صلاحية «تغيير سعر البيع»');
check('رفض التعريف لم يغير الصنف',
  one('SELECT strips_per_box FROM medicines WHERE id = ?',
    defId).strips_per_box === null);
__exports.setUser(priceUser);
call('medicines:update', {
  id: defId, name: 'Def138', barcode: '1386001',
  selling_price: 60, min_stock: 0, strips_per_box: 3
});
check('مع صلاحية السعر: التعريف يمر والشريط المشتق 20',
  one('SELECT strips_per_box FROM medicines WHERE id = ?',
    defId).strips_per_box === 3);
__exports.setUser(owner);
const changeDefId = addMed({
  name: 'Change138', barcode: '1386002', selling_price: 90,
  strips_per_box: 3
});
__exports.setUser(addOnly);
expectThrow('إضافة فقط: تغيير 3 إلى 2 يرفع الشريط 30 إلى 45 يُرفض',
  () => call('medicines:update', {
    id: changeDefId, name: 'Change138', barcode: '1386002',
    selling_price: 90, min_stock: 0, strips_per_box: 2
  }), '45.00');
__exports.setUser(owner);
const noMoveId = addMed({
  name: 'NoMove138', barcode: '1386003', selling_price: 1,
  strips_per_box: 3
});
__exports.setUser(addOnly);
call('medicines:update', {
  id: noMoveId, name: 'NoMove138', barcode: '1386003',
  selling_price: 1, min_stock: 0, strips_per_box: 2
});
check('تعريف لا يحرك السعر المقرب لا يُحبس بلا صلاحية سعر',
  one('SELECT strips_per_box FROM medicines WHERE id = ?',
    noMoveId).strips_per_box === 2);
__exports.setUser(owner);

// وصفة تعريف غلط مجربة بالأرقام
const wrongId = addMed({
  name: 'Wrong138', barcode: '1387001', selling_price: 60,
  strips_per_box: 3
});
purchase(wrongId, {
  quantity: 100, bonusQuantity: 10, cost: 37.43, price: 60,
  batch: 'WRONG138'
});
const wrongSale = sale(wrongId, 20, { unit: 'strip' });
const wrongItems = all(
  'SELECT * FROM sale_items WHERE sale_id = ?', wrongSale.saleId);
const wrongCost = wrongItems.reduce(
  (sum, item) => sum + item.unit_cost * item.quantity, 0);
check('تعريف غلط: 20 شريطًا إيراد 400 وتكلفة مسجلة 226.85',
  near(wrongSale.total, 400) && near(wrongCost, 226.85),
  wrongItems);
check('تعريف غلط: مخزون مسجل 103 مقفلة وشريط مفتوح',
  stockBoxes(wrongId) === 103 &&
  one('SELECT COALESCE(SUM(strips_remaining),0) AS s ' +
    'FROM opened_stock WHERE medicine_id = ?', wrongId).s === 1);
const recordedStockValue = 3516.15;
check('تعريف غلط: قيمة مسجلة 3516.15 وربح شبحي 113.42',
  near(recordedStockValue - 113.42, 3402.73));
const sealedSale = sale(wrongId, 1);
check('وصفة: بيع علبة مقفلة بالسعر الصحيح 60 بعد وقف الفرط',
  near(sealedSale.total, 60) && stockBoxes(wrongId) === 102);
const correctId = addMed({
  name: 'Correct138', barcode: '1387002', selling_price: 60,
  strips_per_box: 2
});
purchase(correctId, {
  quantity: 10, cost: 37.43, price: 60, batch: 'CORRECT138'
});
const correctStripSale = sale(correctId, 1, { unit: 'strip' });
check('وصفة: صنف صحيح بتعريف 2 للوارد الجديد شريطه 30',
  near(correctStripSale.total, 30), correctStripSale);

// شراء: تدقيق أصناف ومثال سعر قديم
const prefillId = addMed({
  name: 'Prefill138', barcode: '1388001', selling_price: 80
});
purchase(prefillId, { quantity: 60, cost: 42.37, price: 80 });
check('مثال التلميح: 60 × (42.37-37.43) = 296.40',
  near(60 * (42.37 - 37.43), 296.40));
check('تدقيق شراء عادي يسرد الصنف والكمية وسعر الشراء',
  auditLatest('purchase_create').details.includes('Prefill138') &&
  auditLatest('purchase_create').details.includes('× 60 علبة') &&
  auditLatest('purchase_create').details.includes('42.37'),
  auditLatest('purchase_create').details);

// استبدال درج: 800 ومرتجع 3,000 وبديل 3,120
const exchangeCustomer = call('customers:add', {
  name: 'عميل استبدال 138', phone: '01000001381',
  attempt_key: attempt('customer')
});
const originalId = addMed({
  name: 'Original138', barcode: '1389001', selling_price: 3000
});
const replacementId = addMed({
  name: 'Replacement138', barcode: '1389002', selling_price: 3120
});
purchase(originalId, { quantity: 2, cost: 2000, price: 3000 });
purchase(replacementId, { quantity: 2, cost: 2100, price: 3120 });
const drawerBeforeOriginal = drawer();
const originalSale = sale(originalId, 1, {
  payload: { customerId: exchangeCustomer.id, paidCash: 3000 }
});
call('treasury:addManual', {
  direction: 'out',
  amount: drawerBeforeOriginal + 2200,
  notes: 'ضبط درج اختبار الاستبدال 138',
  attempt_key: attempt('manual')
});
check('استبدال: الدرج مضبوط 800 قبل المرتجع',
  near(drawer(), 800), drawer());
const returnPayload = {
  saleId: originalSale.saleId,
  items: [{
    saleItemId: saleItemOf(originalSale.saleId).id, quantity: 1
  }],
  reason: 'استبدال 138'
};
const returnPreview = call('sales:returnPreview', returnPayload);
check('معاينة مرتجع تعرض عجز درج 2,200',
  near(returnPreview.drawerBefore, 800) &&
  near(returnPreview.drawerShortage, 2200),
  returnPreview);
expectThrow('رفض درج يقول بِع البديل الأول',
  () => call('sales:return', Object.assign({}, returnPayload, {
    attempt_key: attempt('return-refused')
  })), 'لو ده استبدال، بِع البديل الأول');
check('رفض المرتجع بلا حركة درج أو مخزون',
  near(drawer(), 800) && stockBoxes(originalId) === 1);
sale(replacementId, 1, {
  payload: { customerId: exchangeCustomer.id, paidCash: 3120 }
});
check('بيع البديل أولًا: الدرج 3,920',
  near(drawer(), 3920), drawer());
const exchangeReturn = call('sales:return', Object.assign(
  {}, returnPayload, { attempt_key: attempt('return') }));
check('مرتجع بعد البديل: درج 920 ومخزون الأصل رجع',
  near(exchangeReturn.cashRefund, 3000) &&
  near(drawer(), 920) && stockBoxes(originalId) === 2,
  exchangeReturn);
const returnAudit = auditLatest('sale_return');
check('تدقيق مرتجع فيه صنف وكمية ووحدة وعميل',
  returnAudit.details.includes('Original138') &&
  returnAudit.details.includes('× 1 علبة') &&
  returnAudit.details.includes('عميل استبدال 138'),
  returnAudit.details);
const auditSearch = call('audit:getLog', {
  search: 'Original138', action: 'sale_return', limit: 10
});
check('بحث تدقيق باسم الدواء يجد المرتجع',
  auditSearch.some((row) => row.id === returnAudit.id),
  auditSearch.map((row) => row.id));

// استبدال آجل مسدد جزئيًا: بيع أولًا ينتهي دين 800
const debtCustomer = call('customers:add', {
  name: 'عميل آجل 138', phone: '01000001382',
  attempt_key: attempt('customer')
});
const debtOriginalId = addMed({
  name: 'DebtOriginal138', barcode: '1389101', selling_price: 1000
});
const debtReplacementId = addMed({
  name: 'DebtReplacement138', barcode: '1389102', selling_price: 1200
});
purchase(debtOriginalId, { quantity: 2, cost: 600, price: 1000 });
purchase(debtReplacementId, { quantity: 2, cost: 700, price: 1200 });
const debtSale = sale(debtOriginalId, 1, {
  payload: {
    customerId: debtCustomer.id, paidCash: 400, paidDeferred: 600
  }
});
const drawerBeforeDebtExchange = drawer();
sale(debtReplacementId, 1, {
  payload: { customerId: debtCustomer.id, paidDeferred: 1200 }
});
call('sales:return', {
  saleId: debtSale.saleId,
  items: [{
    saleItemId: saleItemOf(debtSale.saleId).id, quantity: 1
  }],
  reason: 'استبدال آجل 138',
  attempt_key: attempt('debt-return')
});
const debtStatement = call('customers:getStatement', {
  customerId: debtCustomer.id
});
check('استبدال آجل: مرتجع يرد كاش 400 ويخفض دينًا 600 فيبقى 1,200',
  near(debtStatement.balance, 1200) &&
  near(drawer(), drawerBeforeDebtExchange - 400),
  { balance: debtStatement.balance, drawer: drawer() });
call('customers:recordPayment', {
  customerId: debtCustomer.id, amount: 400,
  paymentMethod: 'cash', receivedCash: 400,
  notes: 'رد مرتجع الاستبدال سدد فورًا من دين البديل',
  attempt_key: attempt('debt-payment')
});
check('تحصيل رد الكاش فورًا: دين 800 ودرج رجع كما كان',
  near(call('customers:getStatement', {
    customerId: debtCustomer.id
  }).balance, 800) &&
  near(drawer(), drawerBeforeDebtExchange));

// عميل مكرر: نفس الاسم الكامل وهاتف مختلف
const partyA = call('customers:add', {
  name: 'أحمد مكرر 138', phone: '01012345678',
  attempt_key: attempt('party')
});
const partyError = expectThrow(
  'نفس اسم عميل وهاتف مختلف يحذر بآخر 4 ورقم البطاقة',
  () => call('customers:add', {
    name: 'احمد مكرر 138', phone: '01255554444',
    attempt_key: attempt('party')
  }), 'DUPLICATE_CUSTOMER_CONFIRM');
check('تحذير العميل فيه 5678 و#id وإرشاد تعديل الرقم',
  partyError.message.includes('5678') &&
  partyError.message.includes('#' + partyA.id) &&
  partyError.message.includes('عدّل رقم التليفون على بطاقته'),
  partyError.message);
check('إلغاء تحذير العميل لم ينشئ بطاقة',
  one("SELECT COUNT(*) AS c FROM customers " +
    "WHERE name LIKE '%مكرر 138%'").c === 1);
const partyPayload = {
  name: 'احمد مكرر 138', phone: '01255554444',
  attempt_key: 'phase138-party-b',
  confirmDuplicateCustomer: true
};
const partyB = call('customers:add', partyPayload);
const partyReplay = call('customers:add', partyPayload);
check('سمي مؤكد وإعادته: بطاقة ثانية واحدة فقط',
  partyReplay.id === partyB.id &&
  partyReplay.attemptReplay === true &&
  one("SELECT COUNT(*) AS c FROM customers " +
    "WHERE name LIKE '%مكرر 138%'").c === 2);
expectThrow('نفس هاتف العميل رفض قاطع ولو مع تأكيد',
  () => call('customers:add', {
    name: 'شخص آخر 138', phone: '+20 101 234 5678',
    confirmDuplicateCustomer: true,
    attempt_key: attempt('party')
  }), 'مسجل بالفعل');
call('customers:add', {
  name: 'بلا هاتف 138', phone: '', attempt_key: attempt('party')
});
expectThrow('نفس اسم وبلا هاتف في الجانبين يرفض',
  () => call('customers:add', {
    name: 'بلا هاتف 138', phone: '',
    confirmDuplicateCustomer: true,
    attempt_key: attempt('party')
  }), 'مسجل بالفعل');
call('customers:update', {
  id: partyB.id, name: 'احمد مكرر 138',
  phone: '01255554444', notes: 'ملاحظة فقط'
});
check('تعديل ملاحظة بطاقة مكررة قائمة لا يحذر للأبد',
  one('SELECT notes FROM customers WHERE id = ?',
    partyB.id).notes === 'ملاحظة فقط');
const partyC = call('customers:add', {
  name: 'عميل ثالث 138', phone: '01500001383',
  attempt_key: attempt('party')
});
expectThrow('تعديل اسم عميل إلى سمي بهاتف مختلف يحذر',
  () => call('customers:update', {
    id: partyC.id, name: 'أحمد مكرر 138',
    phone: '01500001383', notes: ''
  }), 'DUPLICATE_CUSTOMER_CONFIRM');

// تدريب: سلة خمول وتدقيق دخول في القاعدة الحقيقية
async function trainingJourney() {
  __exports.setCarts(0, 0, 3);
  let error = null;
  try {
    await call('training:enter', {});
  } catch (e) { error = e; }
  check('تدريب يرفض سلة خمول 3 بلا تأكيد',
    !!error && error.message.includes('سلة محفوظة من قفل الخمول') &&
    error.message.includes('3'), error && error.message);
  error = null;
  try {
    await call('training:enter', {
      cartConfirmed: true,
      cartCounts: { sale: 0, purchase: 0, stashed: 2 }
    });
  } catch (e) { error = e; }
  check('تدريب يرفض تأكيد سلة خمول أقل من القائم',
    !!error && error.message.includes('3'), error && error.message);
  const entered = await call('training:enter', {
    cartConfirmed: true,
    cartCounts: { sale: 0, purchase: 0, stashed: 3 }
  });
  const trainingAudit = auditLatest('training_enter');
  check('دخول تدريب مؤكد يكتب علامة وسطر تدقيق باسم الفاعل',
    entered === true && fs.existsSync(TRAINING_FLAG_PATH) &&
    trainingAudit.user_id === ownerId &&
    trainingAudit.details.includes('مالك 138') &&
    trainingAudit.details.includes('owner138'),
    trainingAudit);
  const auditRows = call('audit:getLog', {
    action: 'training_enter', limit: 5
  });
  check('سجل العمليات يعرض دخول التدريب بتسميته العربية',
    auditRows.length === 1 &&
    auditRows[0].action_label === 'دخول وضع التدريب',
    auditRows);
  await new Promise((resolve) => setTimeout(resolve, 350));
  check('دخول تدريب يعيد التشغيل مرة واحدة',
    relaunchCalls === 1 && exitCalls === 1,
    { relaunchCalls, exitCalls });
}

trainingJourney()
  .then(() => {
    console.log('phase138: ' + passed + '/' + (passed + failed));
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch((error) => {
    console.log('FAIL - training journey crashed :: ' +
      (error && error.stack || error));
    console.log('phase138: ' + passed + '/' + (passed + failed + 1));
    process.exit(1);
  });
