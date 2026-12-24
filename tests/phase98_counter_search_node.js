'use strict';
// المرحلة 98: دفعة البحث والباركود وسرعة الكاونتر — اختبار
// سلوكي لتسلسلات مفاتيح على سكربت الواجهة الحقيقي كله
// (index.html) فوق DOM وهمي، لا فحوص نصية: مسح وEnter وF9
// وEsc وAlt+U ولصق وخمول كما يضغطها الكاشير فعلًا.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');

let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}

// ---------- DOM وهمي ----------
class El {
  constructor(tag, id) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.id = id || '';
    this.children = [];
    this.options = [];
    this._value = '';
    this._text = '';
    this.disabled = false;
    this.dataset = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this._cls = new Set();
    this._listeners = {};
    this.title = '';
    this.checked = false;
    this.selectedIndex = -1;
    this.type = '';
    this.validityMessage = '';
    const self = this;
    this.classList = {
      add(...cs) { cs.forEach(c => self._cls.add(c)); },
      remove(...cs) { cs.forEach(c => self._cls.delete(c)); },
      contains(c) { return self._cls.has(c); },
      toggle(c, force) {
        const on = force === undefined ? !self._cls.has(c) : !!force;
        if (on) self._cls.add(c); else self._cls.delete(c);
        return on;
      }
    };
  }
  get value() { return this._value; }
  set value(v) {
    v = String(v === null || v === undefined ? '' : v);
    if (this.tagName === 'SELECT' && this.options.length &&
        !this.options.some(o => String(o.value) === v)) {
      this._value = '';
      this.selectedIndex = -1;
    } else {
      this._value = v;
      this.selectedIndex =
        this.options.findIndex(o => String(o.value) === v);
    }
  }
  get textContent() {
    return this._text + this.children
      .map(c => c.textContent || '').join('');
  }
  set textContent(v) {
    this._text = String(v === null || v === undefined ? '' : v);
    this.children = [];
  }
  appendChild(child) {
    this.children.push(child);
    if (child.tagName === 'OPTION') this.options.push(child);
    return child;
  }
  replaceChildren(...cs) {
    this.children = [];
    this.options = [];
    this._value = '';
    this.selectedIndex = -1;
    cs.forEach(c => this.appendChild(c));
  }
  addEventListener(type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  }
  removeEventListener() {}
  dispatchEvent(event) {
    event.target = event.target || this;
    (this._listeners[event.type] || []).slice()
      .forEach(fn => fn.call(this, event));
    return true;
  }
  focus() { documentStub.activeElement = this; }
  select() { this._selected = true; }
  click() { dispatch(this, 'click'); }
  querySelector(sel) {
    const opt = /option\[value="([^"]+)"\]/.exec(sel);
    if (opt) {
      return this.options.find(o => o.value === opt[1]) || null;
    }
    return null;
  }
  querySelectorAll() { return []; }
  setAttribute(k, v) { this[k] = v; }
  getAttribute(k) { return this[k] === undefined ? null : this[k]; }
  removeAttribute(k) { delete this[k]; }
  setCustomValidity(msg) { this.validityMessage = msg; }
  reportValidity() { this._reportedValidity = this.validityMessage; }
  scrollIntoView() {}
  closest() { return null; }
}

const byId = {};
const SELECT_IDS = new Set([
  'salesMedicine', 'salesUnit', 'saleCustomer', 'saleDiscountType',
  'purchaseMedicine', 'purchaseSupplier', 'salePaidDeferred'
]);
const NUMBER_IDS = new Set([
  'salesQty', 'saleDiscountValue', 'salePaidCash', 'salePaidCard',
  'salePaidWallet', 'salePaidInstapay', 'salePaidDeferred',
  'saleReceived', 'purchaseQuantity', 'purchasePrice',
  'purchaseSellingPrice', 'labelCopies'
]);
const documentStub = {
  activeElement: null,
  _listeners: {},
  getElementById(id) {
    if (!byId[id]) {
      const tag = SELECT_IDS.has(id) ? 'select'
        : (NUMBER_IDS.has(id) || /Search$/.test(id) ||
           /search/i.test(id)) ? 'input' : 'div';
      byId[id] = new El(tag, id);
      if (/Overlay$|Modal$/.test(id)) byId[id].classList.add('hidden');
      if (NUMBER_IDS.has(id)) byId[id].type = 'number';
      else if (tag === 'input') byId[id].type = 'text';
    }
    return byId[id];
  },
  createElement(tag) { return new El(tag); },
  createDocumentFragment() { return new El('fragment'); },
  addEventListener(type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  },
  querySelectorAll() { return []; },
  querySelector(sel) {
    const m = /\.cart-qty-input\[data-sale-index="(\d+)"\]/.exec(sel);
    if (m) {
      const rows = documentStub.getElementById('salesRows');
      const row = rows.children[Number(m[1])];
      return row ? row.children[1].children[0] : null;
    }
    return null;
  },
  body: new El('body'),
  documentElement: new El('html'),
  execCommand() { return false; },
  contains() { return true; }
};
const el = id => documentStub.getElementById(id);

function makeEvent(type, props) {
  return Object.assign({
    type,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this._stopped = true; }
  }, props || {});
}
// حدث على عنصر ثم يصعد لمعالجات المستند كما في المتصفح.
function dispatch(target, type, props) {
  const event = makeEvent(type, props);
  event.target = target;
  (target._listeners[type] || []).slice()
    .forEach(fn => fn.call(target, event));
  if (!event._stopped) {
    (documentStub._listeners[type] || []).slice()
      .forEach(fn => fn.call(documentStub, event));
  }
  return event;
}
function dispatchDoc(type, props) {
  const event = makeEvent(type, props);
  event.target = documentStub.body;
  (documentStub._listeners[type] || []).slice()
    .forEach(fn => fn.call(documentStub, event));
  return event;
}
const key = (target, k, props) =>
  dispatch(target, 'keydown', Object.assign({ key: k }, props));
const typeSearch = text => {
  el('salesSearch').value = text;
  dispatch(el('salesSearch'), 'input');
};

// ---------- بيانات وAPI وهمي ----------
const MEDS = [
  { id: 1, name: 'Panadol Extra 500', arabic_name: 'بانادول اكسترا',
    barcode: '6221001', quantity: 100, selling_price: 65 },
  { id: 2, name: 'StripMed', arabic_name: 'دواء الشرائط',
    barcode: '222', quantity: 10, selling_price: 240,
    strips_per_box: 3, opened_quantity: 0 },
  { id: 3, name: 'TwinMed', barcode: '111', quantity: 50,
    selling_price: 10 },
  { id: 4, name: 'TwinMed', barcode: '112', quantity: 50,
    selling_price: 20 },
  { id: 5, name: 'PartialMed', barcode: '123456', quantity: 10,
    selling_price: 140 },
  { id: 6, name: 'Vitamin C 1000', arabic_name: 'فيتامين سي',
    barcode: '777', quantity: 10, selling_price: 30 },
  { id: 7, name: 'ZeroMed', barcode: '888', quantity: 0,
    selling_price: 10 },
  { id: 8, name: 'BulkMed', barcode: '999', quantity: 300,
    selling_price: 10 }
];
let alerts = [];
let confirms = [];
let confirmAnswer = true;
let completeCalls = [];
// كتالوج الخادم قابل للتبديل أثناء «الغياب» عن شاشة
// البيع (أرشفة/سعر/مخزون/وحدة تغيرت) وفشل تحميل مرة.
let currentMeds = MEDS;
let failMedicines = false;
let medicinesGate = null;
const apiStub = new Proxy({}, {
  get(target, prop) {
    if (prop === 'getLicenseStatus') {
      return async () => ({ licensed: true, machineCode: 'X' });
    }
    if (prop === 'getAuthStatus') {
      return async () => ({ hasUsers: true, currentUser: null });
    }
    if (prop === 'getMode') return async () => ({ training: false });
    if (prop === 'getMedicines') {
      return async () => {
        if (medicinesGate) await medicinesGate;
        if (failMedicines) {
          failMedicines = false;
          throw new Error('انقطع التحميل');
        }
        return JSON.parse(JSON.stringify(currentMeds));
      };
    }
    if (prop === 'getCustomers') {
      return async () => [{ id: 9, name: 'عميل الاختبار', phone: '0100', balance: 0 }];
    }
    if (prop === 'getSettings') return async () => ({});
    if (prop === 'completeSale') {
      return async payload => {
        completeCalls.push(JSON.parse(JSON.stringify(payload)));
        return { saleId: 501, total: 65 };
      };
    }
    if (prop === 'reportCartState') return () => {};
    return async () => [];
  }
});

function preset(id, values) {
  const select = el(id);
  values.forEach(v => {
    const option = new El('option');
    option.value = v;
    option.textContent = v;
    select.appendChild(option);
  });
  select.value = values[0];
}
preset('salesUnit', ['box', 'strip', 'tablet']);
preset('saleDiscountType', ['amount', 'percent']);
el('salesQty').value = '1';
el('saleDiscountValue').value = '0';
el('sales').classList.remove('hidden');
el('changePasswordPanel').classList.add('hidden');

const start = HTML.indexOf('<script>\nconst api');
const end = HTML.indexOf('</script>', start);
let src = HTML.slice(start + '<script>'.length, end);
src += '\n;globalThis.__x = {' +
  'addSaleItem, addSaleItemAndRefocus, completeSale,' +
  'cancelCurrentSale, setCartLineQuantity, openSales, showHome,' +
  'doLogout,' +
  'resetSaleForm, normalizeNumberInputText,' +
  'renderPurchaseMedicineOptions, filteredLabelsMedicines,' +
  'onIdleTimeout, onLoggedIn, stopIdleWatcher,' +
  'getSaleItems: () => saleItems,' +
  'setSaleItems: v => { saleItems = v; },' +
  'setMedicines: v => { medicines = v; },' +
  'setSubmitting: v => { submitting = v; },' +
  'setPurchaseCache: v => { purchaseMedicinesCache = v; },' +
  'setLabelsMedicines: v => { labelsMedicines = v; },' +
  'setCurrentUser: v => { currentUserInfo = v; },' +
  'getStash: () => stashedSaleItemsByUser' +
  '};';
const sandbox = {
  console, setTimeout, clearTimeout, setInterval, clearInterval,
  document: documentStub,
  navigator: { clipboard: { writeText: async () => {} } },
  localStorage: {
    _d: {},
    getItem(k) { return this._d[k] || null; },
    setItem(k, v) { this._d[k] = String(v); },
    removeItem(k) { delete this._d[k]; }
  },
  alert: m => alerts.push(String(m)),
  confirm: m => { confirms.push(String(m)); return confirmAnswer; },
  Event: class { constructor(type, opts) {
    this.type = type; Object.assign(this, opts || {});
  } },
  getComputedStyle: () => ({ direction: 'rtl' }),
  requestAnimationFrame: fn => fn(),
  crypto: require('crypto').webcrypto,
  URL,
  Blob: class {},
  FileReader: class {}
};
sandbox.window = {
  pharmacyAPI: apiStub,
  localStorage: sandbox.localStorage,
  addEventListener() {},
  location: { href: 'file:///' },
  navigator: sandbox.navigator,
  document: documentStub,
  crypto: sandbox.crypto
};
sandbox.globalThis = sandbox;
sandbox.self = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'index-inline.js' });
const X = sandbox.__x;
const tick = () => new Promise(r => setTimeout(r, 30));

async function reset() {
  alerts = [];
  confirms = [];
  confirmAnswer = true;
  completeCalls = [];
  currentMeds = MEDS;
  failMedicines = false;
  medicinesGate = null;
  X.setSubmitting(false);
  X.setMedicines(JSON.parse(JSON.stringify(MEDS)));
  X.resetSaleForm();
  el('sales').classList.remove('hidden');
  typeSearch('');
  await tick();
  alerts = [];
  confirms = [];
}
const cart = () => X.getSaleItems();
// رحلة كريم: رجوع للقائمة الرئيسية ثم فتح البيع من جديد.
async function homeAndBack() {
  X.showHome();
  await tick();
  await X.openSales();
  await tick();
}

(async () => {
  await tick();

  // ===== مسح باركود دقيق + Enter، ثم مسح تانٍ بلا لصق =====
  await reset();
  typeSearch('6221001');
  check('exact barcode auto-selected', el('salesMedicine').value === '1');
  key(el('salesSearch'), 'Enter');
  check('scan+Enter adds one box',
    cart().length === 1 && cart()[0].quantity === 1);
  check('search and selection cleared after add',
    el('salesSearch').value === '' &&
    el('salesMedicine').value === '');
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  check('second scan merges, no sticky text',
    cart().length === 1 && cart()[0].quantity === 2 &&
    el('salesSearch').value === '');

  // ===== إضافة من خانة الكمية تصفّر البحث والاختيار =====
  await reset();
  typeSearch('222');
  el('salesQty').value = '2';
  el('salesUnit').value = 'strip';
  key(el('salesQty'), 'Enter');
  check('qty Enter adds strips',
    cart().length === 1 && cart()[0].unit === 'strip' &&
    cart()[0].quantity === 2);
  check('qty path clears search/selection/qty/unit',
    el('salesSearch').value === '' &&
    el('salesMedicine').value === '' &&
    el('salesQty').value === '1' &&
    el('salesUnit').value === 'box');
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  check('next scan not glued to old text',
    cart().some(i => i.id === 1) && cart().length === 2);

  // ===== حارس الصنف المعلّق في F9 + Esc يمسحه =====
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('222');
  check('pending strip med selected', el('salesMedicine').value === '2');
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('F9 stops naming pending item, no sale sent',
    completeCalls.length === 0 &&
    alerts.some(a => a.includes('StripMed') &&
      a.includes('لسه ما اتضافش')),
    alerts.join(' | '));
  check('cart untouched by pending stop', cart().length === 1);
  key(el('salesSearch'), 'Escape');
  check('Esc in search clears pending',
    el('salesSearch').value === '' &&
    el('salesMedicine').value === '');
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('F9 after Esc completes once',
    completeCalls.length === 1 &&
    completeCalls[0].items.length === 1 &&
    completeCalls[0].items[0].id === 1);

  // ===== بحث مكتوب بلا اختيار يوقف الإتمام أيضًا =====
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('panad');
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('typed search pending stops F9 named',
    completeCalls.length === 0 &&
    alerts.some(a => a.includes('بحث مكتوب')));
  key(el('salesSearch'), 'Escape');

  // ===== باركود رقمي جزئي وحيد لا يُضاف تلقائيًا =====
  await reset();
  typeSearch('12345');
  check('partial numeric shows the one result unselected',
    el('salesMedicine').value === '' &&
    el('salesMedicine').options.some(o => o.value === '5'));
  key(el('salesSearch'), 'Enter');
  check('partial numeric Enter adds nothing, focus on list',
    cart().length === 0 &&
    documentStub.activeElement === el('salesMedicine'));
  el('salesMedicine').value = '5';
  dispatch(el('salesMedicine'), 'change');
  key(el('salesSearch'), 'Enter');
  check('explicit manual choice still adds',
    cart().length === 1 && cart()[0].id === 5);

  // ===== صفر نتائج صريح + إنقاذ كلمات بلا إضافة تلقائية =====
  await reset();
  typeSearch('zzzzqq');
  check('zero results message named',
    el('salesMedicine').options.some(o =>
      o.textContent.includes('لا نتائج')));
  key(el('salesSearch'), 'Enter');
  check('zero results Enter adds nothing', cart().length === 0);
  typeSearch('1000 vitamin');
  check('word rescue shows reordered match with note',
    el('salesMedicine').options.some(o => o.value === '6') &&
    el('salesMedicine').options.some(o =>
      o.textContent.includes('بترتيب مختلف')));
  key(el('salesSearch'), 'Enter');
  check('rescue Enter adds nothing automatically',
    cart().length === 0 &&
    documentStub.activeElement === el('salesMedicine'));
  el('salesMedicine').value = '6';
  dispatch(el('salesMedicine'), 'change');
  key(el('salesSearch'), 'Enter');
  check('rescue manual choice adds', cart().length === 1);

  // ===== توأم الاسم بباركوده في البحث والسلة =====
  await reset();
  typeSearch('TwinMed');
  const twinTexts = el('salesMedicine').options
    .filter(o => o.value).map(o => o.textContent);
  check('twin options carry both barcodes',
    twinTexts.some(t => t.includes('باركود 111')) &&
    twinTexts.some(t => t.includes('باركود 112')),
    twinTexts.join(' | '));
  el('salesMedicine').value = '4';
  dispatch(el('salesMedicine'), 'change');
  X.addSaleItemAndRefocus();
  const cartName = el('salesRows').children[0].children[0].textContent;
  check('cart twin line carries its barcode',
    cartName.includes('TwinMed') && cartName.includes('باركود 112'),
    cartName);
  // سلة متعددة الأسطر: التوأمان بباركوديهما وغير التوأم
  // بلا باركود، في رسم واحد.
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('TwinMed');
  el('salesMedicine').value = '3';
  dispatch(el('salesMedicine'), 'change');
  X.addSaleItemAndRefocus();
  const cartNames = el('salesRows').children
    .map(row => row.children[0].textContent);
  check('multi-line cart marks both twins only',
    cartNames.some(t => t.includes('باركود 111')) &&
    cartNames.some(t => t.includes('باركود 112')) &&
    cartNames.some(t => t.includes('Panadol') &&
      !t.includes('باركود')),
    cartNames.join(' | '));

  // اختلاف الاسم العربي وحده تمييز قائم بلا باركود،
  // واختلاف ة/ه بعد التطبيع توأم، وتوأم بلا باركود لا
  // يطبع undefined ورفيقه يظهر بباركوده.
  await reset();
  X.setMedicines([
    { id: 20, name: 'SameMed', arabic_name: 'اسم أول',
      barcode: '201', quantity: 10, selling_price: 10 },
    { id: 21, name: 'SameMed', arabic_name: 'اسم تاني',
      barcode: '202', quantity: 10, selling_price: 10 },
    { id: 22, name: 'NormةMed', barcode: '203',
      quantity: 10, selling_price: 10 },
    { id: 23, name: 'NormهMed', barcode: '204',
      quantity: 10, selling_price: 10 },
    { id: 24, name: 'NoBarcodeTwin', barcode: '',
      quantity: 10, selling_price: 10 },
    { id: 25, name: 'NoBarcodeTwin', barcode: '205',
      quantity: 10, selling_price: 10 }
  ]);
  typeSearch('SameMed');
  check('same base name twins carry barcodes despite arabic difference',
    el('salesMedicine').options.filter(o => o.value).length === 2 &&
    el('salesMedicine').options
      .some(o => o.textContent.includes('باركود 201')) &&
    el('salesMedicine').options
      .some(o => o.textContent.includes('باركود 202')));
  typeSearch('Norm');
  check('normalized ة/ه twins carry barcodes',
    el('salesMedicine').options
      .some(o => o.textContent.includes('باركود 203')) &&
    el('salesMedicine').options
      .some(o => o.textContent.includes('باركود 204')));
  typeSearch('NoBarcodeTwin');
  check('twin without barcode prints no undefined',
    el('salesMedicine').options.filter(o => o.value).length === 2 &&
    el('salesMedicine').options
      .some(o => o.textContent.includes('باركود 205')) &&
    el('salesMedicine').options
      .every(o => !o.textContent.includes('undefined')));

  // كتالوج كبير والتوأم في آخره: البحث والسلة يميزانه
  // كما كان، بلا مسح كتالوج لكل خيار أو سطر.
  await reset();
  const bigCatalog = [];
  for (let i = 0; i < 5000; i++) {
    bigCatalog.push({ id: 1000 + i, name: 'BulkUnique' + i,
      barcode: '9' + i, quantity: 1, selling_price: 10,
      purchase_price: 5 });
  }
  bigCatalog.push(
    { id: 9001, name: 'FarTwin', barcode: '301',
      quantity: 10, selling_price: 10, purchase_price: 5 },
    { id: 9002, name: 'FarTwin', barcode: '302',
      quantity: 10, selling_price: 10, purchase_price: 5 });
  X.setMedicines(bigCatalog);
  typeSearch('FarTwin');
  check('far twins in big catalog carry barcodes',
    el('salesMedicine').options
      .some(o => o.textContent.includes('باركود 301')) &&
    el('salesMedicine').options
      .some(o => o.textContent.includes('باركود 302')));
  el('salesMedicine').value = '9002';
  dispatch(el('salesMedicine'), 'change');
  X.addSaleItemAndRefocus();
  check('cart line twin outside cart keeps barcode',
    el('salesRows').children[0].children[0].textContent
      .includes('باركود 302'));

  // ===== حراس submitting: إضافة/إلغاء/حذف/تعديل كمية =====
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('222');
  X.setSubmitting(true);
  check('add during submitting refused',
    X.addSaleItem() === false && cart().length === 1);
  X.cancelCurrentSale();
  check('cancel during submitting refused named',
    cart().length === 1 &&
    alerts.some(a => a.includes('إتمام بيع شغال')));
  const removeBtn = el('salesRows').children[0].children[4].children[0];
  removeBtn.click();
  check('remove line during submitting refused', cart().length === 1);
  check('edit qty during submitting refused and reverted',
    X.setCartLineQuantity(0, '5') === false &&
    cart()[0].quantity === 1);
  X.setSubmitting(false);
  check('add works again after submitting clears',
    X.addSaleItem() === true && cart().length === 2);

  // ===== حارس المستلم الشاذ =====
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  el('saleReceived').value = '6221001234567';
  confirmAnswer = false;
  await X.completeSale();
  check('scanner-overflow received asks named, refusal stops',
    completeCalls.length === 0 &&
    confirms.some(c => c.includes('باركود دخل الخانة')) &&
    documentStub.activeElement === el('saleReceived'),
    confirms.join(' | '));
  confirmAnswer = true;
  await X.completeSale();
  await tick();
  check('confirmed abnormal received completes',
    completeCalls.length === 1);

  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  el('saleReceived').value = '200';
  await X.completeSale();
  await tick();
  check('normal received 200 for 65 asks nothing',
    completeCalls.length === 1 && confirms.length === 0);

  // ===== تبديل هوية الدواء يصفّر، والضبط قبل الاختيار يُتبنّى =====
  await reset();
  el('salesQty').value = '5';
  el('salesUnit').value = 'strip';
  typeSearch('222');
  check('preset qty/unit adopted on first selection',
    el('salesQty').value === '5' && el('salesUnit').value === 'strip');
  typeSearch('6221001');
  check('identity switch resets qty/unit',
    el('salesQty').value === '1' && el('salesUnit').value === 'box');

  await reset();
  typeSearch('222');
  el('salesQty').value = '999';
  el('salesUnit').value = 'strip';
  confirmAnswer = true;
  check('over-stock add fails', X.addSaleItem() === false);
  check('stock failure focuses qty correction field',
    documentStub.activeElement === el('salesQty'));
  typeSearch('6221001');
  check('switch after failed add resets qty/unit',
    el('salesQty').value === '1' && el('salesUnit').value === 'box');

  // ===== فتح البيع بسلة فارغة يصفّر حقول الفاتورة =====
  await reset();
  el('saleDiscountValue').value = '10';
  el('saleReceived').value = '100';
  el('salePaidCash').value = '50';
  dispatch(el('salePaidCash'), 'input');
  const custOpt = new El('option');
  custOpt.value = '9';
  custOpt.textContent = 'عميل الاختبار';
  el('saleCustomer').appendChild(custOpt);
  el('saleCustomer').value = '9';
  await X.openSales();
  await tick();
  check('open sales empty cart clears invoice fields',
    el('saleDiscountValue').value === '0' &&
    el('saleReceived').value === '' &&
    el('salePaidCash').value === '' &&
    el('saleCustomer').value === '',
    [el('saleDiscountValue').value, el('saleReceived').value,
     el('salePaidCash').value, el('saleCustomer').value].join(','));

  // ===== فاصلة الآلاف: نمطان واضحان ورفض الملتبس =====
  check('thousands comma 1,000 = 1000',
    X.normalizeNumberInputText('1,000') === '1000');
  check('thousands with decimals 1,000.50',
    X.normalizeNumberInputText('1,000.50') === '1000.50');
  check('european 1.000,50',
    X.normalizeNumberInputText('1.000,50') === '1000.50');
  check('decimal comma 12,5 = 12.5',
    X.normalizeNumberInputText('12,5') === '12.5');
  check('ambiguous 1,00,000 rejected',
    X.normalizeNumberInputText('1,00,000') === null);
  check('ambiguous 1,0000 rejected',
    X.normalizeNumberInputText('1,0000') === null);
  await reset();
  el('saleDiscountValue').value = '';
  dispatch(el('saleDiscountValue'), 'paste', {
    clipboardData: { getData: () => '1,000' }
  });
  check('paste 1,000 lands as 1000 not 1',
    Number(el('saleDiscountValue').value) === 1000,
    el('saleDiscountValue').value);
  el('saleDiscountValue').value = '';
  dispatch(el('saleDiscountValue'), 'paste', {
    clipboardData: { getData: () => '1,00,000' }
  });
  check('paste ambiguous refused with named validity',
    el('saleDiscountValue').value === '' &&
    el('saleDiscountValue').validityMessage.includes('ملتبسة'));

  // ===== تأكيد الكمية عند عبور مجموع السلة الحد =====
  await reset();
  typeSearch('999');
  el('salesQty').value = '30';
  key(el('salesSearch'), 'Enter');
  check('30 boxes no confirm', confirms.length === 0 &&
    cart()[0].quantity === 30);
  typeSearch('999');
  el('salesQty').value = '30';
  key(el('salesSearch'), 'Enter');
  check('30+30 crossing asks once naming total',
    confirms.length === 1 && confirms[0].includes('60') &&
    cart()[0].quantity === 60, confirms.join(' | '));
  typeSearch('999');
  el('salesQty').value = '10';
  key(el('salesSearch'), 'Enter');
  check('already over threshold adds without re-asking',
    confirms.length === 1 && cart()[0].quantity === 70);

  await reset();
  typeSearch('999');
  el('salesQty').value = '30';
  key(el('salesSearch'), 'Enter');
  confirms = [];
  check('cart edit crossing asks once',
    X.setCartLineQuantity(0, '60') === true &&
    confirms.length === 1);
  check('cart edit already over asks nothing',
    X.setCartLineQuantity(0, '70') === true &&
    confirms.length === 1);

  // ===== اختصارات: معدّلات وتكرار =====
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  dispatchDoc('keydown', { key: 'F9', ctrlKey: true });
  await tick();
  check('Ctrl+F9 does not complete', completeCalls.length === 0);
  el('salesQty').focus();
  dispatchDoc('keydown', { key: 'F2', altKey: true });
  check('Alt+F2 does not jump to search',
    documentStub.activeElement === el('salesQty'));
  dispatchDoc('keydown', { key: 'F2' });
  check('plain F2 jumps to search',
    documentStub.activeElement === el('salesSearch'));
  typeSearch('222');
  dispatchDoc('keydown', { key: 'u', code: 'KeyU', altKey: true });
  check('Alt+U cycles to strip', el('salesUnit').value === 'strip');
  dispatchDoc('keydown',
    { key: 'u', code: 'KeyU', altKey: true, repeat: true });
  check('Alt+U repeat does not cycle again',
    el('salesUnit').value === 'strip');
  dispatchDoc('keydown',
    { key: 'u', code: 'KeyU', altKey: true, ctrlKey: true });
  check('Ctrl+Alt+U does not cycle',
    el('salesUnit').value === 'strip');

  // ===== تركيز خانة التصحيح =====
  await reset();
  X.addSaleItem();
  check('no medicine focuses search',
    documentStub.activeElement === el('salesSearch'));
  typeSearch('6221001');
  el('salesQty').value = '0';
  X.addSaleItem();
  check('bad qty focuses qty',
    documentStub.activeElement === el('salesQty'));
  el('salesQty').value = '1';
  key(el('salesSearch'), 'Enter');
  el('salePaidCard').value = '10';
  dispatch(el('salePaidCard'), 'input');
  el('salePaidCash').value = '10';
  dispatch(el('salePaidCash'), 'input');
  await X.completeSale();
  check('split mismatch focuses cash field, no sale',
    completeCalls.length === 0 &&
    documentStub.activeElement === el('salePaidCash'));

  // ===== بحث الشراء بالعربي وسقفه وصفره وإنقاذه وتوأمه =====
  await reset();
  const many = [];
  for (let i = 0; i < 60; i++) {
    many.push({ id: 100 + i, name: 'Med' + i, barcode: 'b' + i,
      quantity: 1, selling_price: 10, purchase_price: 5 });
  }
  X.setPurchaseCache(many.concat(MEDS));
  el('purchaseMedicineSearch').value = '';
  X.renderPurchaseMedicineOptions();
  check('purchase options capped at 50 + note',
    el('purchaseMedicine').options.length <= 52 &&
    el('purchaseMedicine').options.some(o =>
      o.textContent.includes('معروض أول 50')),
    String(el('purchaseMedicine').options.length));
  el('purchaseMedicineSearch').value = 'بانادول';
  X.renderPurchaseMedicineOptions();
  check('purchase search finds arabic name',
    el('purchaseMedicine').options.some(o => o.value === '1'));
  el('purchaseMedicineSearch').value = 'zzzzqq';
  X.renderPurchaseMedicineOptions();
  check('purchase zero results named',
    el('purchaseMedicine').options.some(o =>
      o.textContent.includes('لا نتائج')));
  el('purchaseMedicineSearch').value = '1000 vitamin';
  X.renderPurchaseMedicineOptions();
  check('purchase word rescue at zero',
    el('purchaseMedicine').options.some(o => o.value === '6'));
  el('purchaseMedicineSearch').value = 'TwinMed';
  X.renderPurchaseMedicineOptions();
  check('purchase twin options carry barcodes',
    el('purchaseMedicine').options.some(o =>
      o.textContent.includes('باركود 111')) &&
    el('purchaseMedicine').options.some(o =>
      o.textContent.includes('باركود 112')));
  X.setPurchaseCache(bigCatalog);
  el('purchaseMedicineSearch').value = 'FarTwin';
  X.renderPurchaseMedicineOptions();
  check('purchase far twins in big catalog carry barcodes',
    el('purchaseMedicine').options.some(o =>
      o.textContent.includes('باركود 301')) &&
    el('purchaseMedicine').options.some(o =>
      o.textContent.includes('باركود 302')));

  // ===== بحث الملصقات بالعربي وإنقاذ الكلمات =====
  X.setLabelsMedicines(JSON.parse(JSON.stringify(MEDS)));
  el('labelSearch').value = 'فيتامين';
  check('labels search finds arabic name',
    X.filteredLabelsMedicines().some(m => m.id === 6));
  el('labelSearch').value = '1000 vitamin';
  check('labels word rescue at zero',
    X.filteredLabelsMedicines().some(m => m.id === 6));
  el('labelSearch').value = '';

  // ===== قفل الخمول: تنبيه مسمّى بالضائع وتصفير حقوله =====
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  const custOpt2 = new El('option');
  custOpt2.value = '9';
  custOpt2.textContent = 'عميل الاختبار — ت: …0100';
  el('saleCustomer').replaceChildren(custOpt2);
  el('saleCustomer').value = '9';
  el('saleDiscountValue').value = '5';
  el('salePaidCard').value = '60';
  dispatch(el('salePaidCard'), 'input');
  el('saleReceived').value = '100';
  typeSearch('222');
  X.setCurrentUser({ id: 7, display_name: 'كاشير', role: 'cashier' });
  await X.onIdleTimeout();
  await tick();
  const stash = X.getStash()[7];
  check('idle stash keeps invoice and names pending item',
    stash && stash.items.length === 1 &&
    stash.lost.some(l => l.includes('StripMed')),
    JSON.stringify(stash && stash.lost));
  alerts = [];
  await X.onLoggedIn({ id: 7, display_name: 'كاشير', role: 'cashier',
    permissions: [] });
  await tick();
  check('idle restore returns invoice, names pending, clears pending',
    cart().length === 1 &&
    alerts.some(a => a.includes('StripMed') &&
      a.includes('محتاج يتعاد')) &&
    el('salesSearch').value === '' &&
    el('salesMedicine').value === '',
    alerts.join(' | '));
  X.stopIdleWatcher();

  // ===== حالات حدّية إضافية =====
  await reset();
  typeSearch('TwinMed');
  key(el('salesSearch'), 'Enter');
  check('exact twin name Enter adds neither twin',
    cart().length === 0 &&
    documentStub.activeElement === el('salesMedicine'));
  typeSearch('بانادول اكسترا');
  key(el('salesSearch'), 'Enter');
  check('exact arabic name Enter adds',
    cart().length === 1 && cart()[0].id === 1);

  await reset();
  typeSearch('888');
  key(el('salesSearch'), 'Enter');
  check('zero stock add refused, focus qty, cart empty',
    cart().length === 0 &&
    alerts.some(a => a.includes('المتاح')) &&
    documentStub.activeElement === el('salesQty'));

  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  el('salePaidCard').value = '65';
  dispatch(el('salePaidCard'), 'input');
  el('saleReceived').value = '200';
  confirmAnswer = false;
  await X.completeSale();
  check('received with zero cash due asks named',
    completeCalls.length === 0 && confirms.length === 1);

  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  el('saleDiscountValue').value = '5';
  await X.openSales();
  await tick();
  check('open sales with cart keeps invoice fields',
    cart().length === 1 &&
    el('saleDiscountValue').value === '5');

  await reset();
  el('salesQty').focus();
  dispatchDoc('keydown', { key: 'F4', repeat: true });
  check('F4 repeat does not jump',
    documentStub.activeElement === el('salesQty'));
  dispatchDoc('keydown', { key: 'F6', ctrlKey: true });
  check('Ctrl+F6 does not jump',
    documentStub.activeElement === el('salesQty'));
  dispatchDoc('keydown', { key: 'F7' });
  check('plain F7 jumps to received',
    documentStub.activeElement === el('saleReceived'));

  await reset();
  el('saleDiscountValue').value = '12';
  key(el('saleDiscountValue'), ',');
  check('typed comma stays decimal separator visible',
    el('saleDiscountValue').value === '12.',
    el('saleDiscountValue').value);

  await reset();
  typeSearch('123-45');
  key(el('salesSearch'), 'Enter');
  check('dashed partial numeric Enter adds nothing',
    cart().length === 0);

  // ===== رحلة رئيسية ← بيع بصنف معلّق (رجوع كريم) =====
  // سلة وخصم وعميل ومستلم محفوظون، وصنف ممسوح لم يُضف
  // كان يضيع صامتًا عند الرجوع فيتمم F9 بدونه. المعلّق
  // يُصان بكمّيته ووحدته مثل السلة، وF9 يقف مسمّيًا له.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  el('saleDiscountValue').value = '5';
  const custOpt3 = new El('option');
  custOpt3.value = '9';
  custOpt3.textContent = 'عميل الاختبار';
  el('saleCustomer').appendChild(custOpt3);
  el('saleCustomer').value = '9';
  el('saleReceived').value = '250';
  typeSearch('222');
  el('salesQty').value = '2';
  el('salesUnit').value = 'strip';
  await homeAndBack();
  check('home->sales preserves pending item qty and unit',
    el('salesMedicine').value === '2' &&
    el('salesQty').value === '2' &&
    el('salesUnit').value === 'strip' &&
    el('salesSearch').value === '',
    [el('salesMedicine').value, el('salesQty').value,
     el('salesUnit').value, el('salesSearch').value].join(','));
  check('home->sales keeps cart discount customer received',
    cart().length === 1 && cart()[0].id === 1 &&
    el('saleDiscountValue').value === '5' &&
    el('saleCustomer').value === '9' &&
    el('saleReceived').value === '250');
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('F9 after return stops naming preserved pending',
    completeCalls.length === 0 &&
    alerts.some(a => a.includes('StripMed') &&
      a.includes('2 شريط') && a.includes('لسه ما اتضافش')),
    alerts.join(' | '));
  key(el('salesSearch'), 'Enter');
  check('Enter after return adds preserved pending as set',
    cart().length === 2 &&
    cart().some(i => i.id === 2 && i.unit === 'strip' &&
      i.quantity === 2));
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('F9 then completes with both items and discount',
    completeCalls.length === 1 &&
    completeCalls[0].items.length === 2 &&
    completeCalls[0].discount === 5 &&
    completeCalls[0].customerId === 9,
    JSON.stringify(completeCalls[0] || {}));

  // معلّق وحده بلا سلة: أول صنف ممسوح لا يضيع أيضًا،
  // وخصم فاتورته وعميلها ومستلمها لا يتصفرون كأنها
  // فاتورة جديدة ما دامت شغالة بصنفها المعلّق.
  await reset();
  typeSearch('6221001');
  el('salesQty').value = '3';
  el('saleDiscountValue').value = '5';
  const custOpt4 = new El('option');
  custOpt4.value = '9';
  custOpt4.textContent = 'عميل الاختبار';
  el('saleCustomer').appendChild(custOpt4);
  el('saleCustomer').value = '9';
  el('saleReceived').value = '250';
  await homeAndBack();
  check('pending alone survives home->sales',
    el('salesMedicine').value === '1' &&
    el('salesQty').value === '3' && cart().length === 0);
  check('pending alone keeps invoice fields on return',
    el('saleDiscountValue').value === '5' &&
    el('saleCustomer').value === '9' &&
    el('saleReceived').value === '250',
    [el('saleDiscountValue').value, el('saleCustomer').value,
     el('saleReceived').value].join(','));
  key(el('salesSearch'), 'Enter');
  check('pending alone adds with its quantity after return',
    cart().length === 1 && cart()[0].quantity === 3);
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('pending alone completes with its discount customer',
    completeCalls.length === 1 &&
    completeCalls[0].discount === 5 &&
    completeCalls[0].customerId === 9,
    JSON.stringify(completeCalls[0] || {}));

  // معلّق وحده أُرشف أثناء الغياب: تنبيه مسمّى، وحقول
  // فاتورته تتصفر معه فلا يرثها بيع جديد.
  await reset();
  typeSearch('222');
  el('saleDiscountValue').value = '5';
  currentMeds = MEDS.filter(m => m.id !== 2);
  alerts = [];
  await homeAndBack();
  check('archived pending alone alerts and clears fields',
    alerts.some(a => a.includes('StripMed') &&
      a.includes('أُرشف')) &&
    el('salesMedicine').value === '' &&
    el('saleDiscountValue').value === '0',
    alerts.join(' | '));

  // بحث مكتوب بلا اختيار معلّق أيضًا ويُصان بنصه.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('panad');
  el('salesQty').value = '2';
  await homeAndBack();
  check('typed search pending survives home->sales',
    el('salesSearch').value === 'panad' &&
    el('salesMedicine').value === '' &&
    el('salesQty').value === '2');
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('F9 after return stops naming typed search',
    completeCalls.length === 0 &&
    alerts.some(a => a.includes('بحث مكتوب') &&
      a.includes('panad')),
    alerts.join(' | '));
  key(el('salesSearch'), 'Escape');
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('Esc after return clears search pending, F9 completes',
    completeCalls.length === 1 &&
    completeCalls[0].items.length === 1);

  // اختيار يدوي لتوأم بلا بحث، ورحلتان متتاليتان.
  await reset();
  typeSearch('TwinMed');
  el('salesMedicine').value = '4';
  dispatch(el('salesMedicine'), 'change');
  el('salesQty').value = '2';
  await homeAndBack();
  await homeAndBack();
  check('manual twin pending survives two home trips as itself',
    el('salesMedicine').value === '4' &&
    el('salesQty').value === '2');
  key(el('salesSearch'), 'Enter');
  check('returned twin adds the chosen twin only',
    cart().length === 1 && cart()[0].id === 4 &&
    cart()[0].quantity === 2);

  // معلّق خارج أول 50 خيارًا: خياره يُضمن عند الرجوع
  // فلا يبتلع سقف القائمة اختياره صامتًا.
  await reset();
  const farMeds = [];
  for (let i = 0; i < 60; i++) {
    farMeds.push({ id: 100 + i, name: 'FarBulk' + i,
      barcode: '8' + i, quantity: 5, selling_price: 10 });
  }
  farMeds.push({ id: 9999, name: 'FarPending',
    barcode: '424242', quantity: 10, selling_price: 30 });
  currentMeds = farMeds;
  X.setMedicines(JSON.parse(JSON.stringify(farMeds)));
  typeSearch('424242');
  el('salesQty').value = '2';
  await homeAndBack();
  check('pending beyond option cap survives home->sales',
    el('salesMedicine').value === '9999' &&
    el('salesQty').value === '2' &&
    el('salesMedicine').options.some(o =>
      o.value === '9999' && o.textContent.includes('FarPending') &&
      !o.textContent.includes('424242')),
    el('salesMedicine').value);
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('F9 stops naming far pending, nothing sent',
    completeCalls.length === 0 &&
    alerts.some(a => a.includes('FarPending')));
  key(el('salesSearch'), 'Enter');
  check('far pending adds after return',
    cart().length === 1 && cart()[0].id === 9999 &&
    cart()[0].quantity === 2);

  // أُرشف أثناء الغياب: لا ضياع صامت، تنبيه مسمّى
  // والاختيار يُصفَّر صراحة قبل أي إتمام بدونه.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('222');
  el('salesQty').value = '2';
  el('salesUnit').value = 'strip';
  currentMeds = MEDS.filter(m => m.id !== 2);
  alerts = [];
  await homeAndBack();
  check('pending archived while away alerts named and clears',
    alerts.some(a => a.includes('StripMed') &&
      a.includes('أُرشف')) &&
    el('salesMedicine').value === '' &&
    el('salesQty').value === '1' &&
    el('salesUnit').value === 'box' && cart().length === 1,
    alerts.join(' | '));
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('after archived alert F9 completes cart only',
    completeCalls.length === 1 &&
    completeCalls[0].items.length === 1 &&
    completeCalls[0].items[0].id === 1);

  // وحدة الشرائط أُلغيت أثناء الغياب: لا يتحول شريطان
  // لعلبتين صامتًا، تنبيه مسمّى واختيار مصفَّر.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('222');
  el('salesQty').value = '2';
  el('salesUnit').value = 'strip';
  currentMeds = MEDS.map(m => {
    const copy = Object.assign({}, m);
    if (copy.id === 2) delete copy.strips_per_box;
    return copy;
  });
  alerts = [];
  await homeAndBack();
  check('pending unit removed while away alerts named, no boxes',
    alerts.some(a => a.includes('StripMed') &&
      a.includes('وحدة')) &&
    el('salesMedicine').value === '' && cart().length === 1,
    alerts.join(' | '));
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('after unit alert F9 completes cart only',
    completeCalls.length === 1 &&
    completeCalls[0].items.every(i => i.id !== 2));

  // سعر تغير أثناء الغياب: المعلّق يدخل بالسعر الطازج
  // كالسلة، لا بسعر لحظة المسح.
  await reset();
  typeSearch('6221001');
  currentMeds = MEDS.map(m => m.id === 1
    ? Object.assign({}, m, { selling_price: 70 }) : m);
  await homeAndBack();
  key(el('salesSearch'), 'Enter');
  check('pending adds at fresh price after return',
    cart().length === 1 && cart()[0].price === 70,
    JSON.stringify(cart()));

  // نفد مخزونه أثناء الغياب: يبقى معلّقًا مسمّى،
  // والإضافة تُرفض بالمتاح ولا يتمم F9 بدونه.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('777');
  currentMeds = MEDS.map(m => m.id === 6
    ? Object.assign({}, m, { quantity: 0 }) : m);
  await homeAndBack();
  check('pending out of stock while away stays selected',
    el('salesMedicine').value === '6');
  key(el('salesSearch'), 'Enter');
  check('out-of-stock pending add refused, still pending',
    cart().length === 1 &&
    alerts.some(a => a.includes('المتاح')) &&
    el('salesMedicine').value === '6');
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('F9 still stops naming out-of-stock pending',
    completeCalls.length === 0 &&
    alerts.some(a => a.includes('Vitamin C')));

  // كمية فارغة مضبوطة للمعلّق لا ترجع 1 صامتًا.
  await reset();
  typeSearch('222');
  el('salesQty').value = '';
  el('salesUnit').value = 'strip';
  await homeAndBack();
  check('pending empty qty and unit survive as set',
    el('salesMedicine').value === '2' &&
    el('salesQty').value === '' &&
    el('salesUnit').value === 'strip');
  key(el('salesSearch'), 'Enter');
  check('empty qty Enter refused, pending kept',
    cart().length === 0 &&
    alerts.some(a => a.includes('كمية صحيحة')) &&
    el('salesMedicine').value === '2');
  el('salesQty').value = '2';
  key(el('salesSearch'), 'Enter');
  check('corrected qty adds preserved pending',
    cart().length === 1 && cart()[0].unit === 'strip' &&
    cart()[0].quantity === 2);

  // مسح جديد بعد الرجوع يبدّل المعلّق بوعي الكاشير
  // ويصفّر كميته ووحدته كتبديل الهوية داخل الشاشة.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('222');
  el('salesQty').value = '2';
  el('salesUnit').value = 'strip';
  await homeAndBack();
  typeSearch('6221001');
  check('new scan after return replaces pending, resets qty/unit',
    el('salesMedicine').value === '1' &&
    el('salesQty').value === '1' &&
    el('salesUnit').value === 'box');
  key(el('salesSearch'), 'Enter');
  check('replacement scan merges cart, pending not added',
    cart().length === 1 && cart()[0].id === 1 &&
    cart()[0].quantity === 2);

  // Esc بعد الرجوع يمسح المعلّق المحفوظ صراحة.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('222');
  await homeAndBack();
  key(el('salesSearch'), 'Escape');
  check('Esc after return clears preserved pending',
    el('salesMedicine').value === '' &&
    el('salesSearch').value === '');
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('F9 after Esc completes cart only',
    completeCalls.length === 1 &&
    completeCalls[0].items.length === 1);

  // بلا معلّق لا يُخترع واحد: ضبط كمية قبل اختيار
  // يرجع 1 عند فتح البيع كما كان، بلا تنبيه معلّق.
  await reset();
  el('salesQty').value = '5';
  el('salesUnit').value = 'strip';
  alerts = [];
  await homeAndBack();
  check('no pending invents nothing on return',
    el('salesMedicine').value === '' &&
    el('salesSearch').value === '' &&
    el('salesQty').value === '1' &&
    !alerts.some(a => a.includes('معلّق')),
    alerts.join(' | '));

  // فشل تحميل الأدوية عند الرجوع لا يمسح المعلّق.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('222');
  el('salesQty').value = '2';
  el('salesUnit').value = 'strip';
  X.showHome();
  await tick();
  failMedicines = true;
  alerts = [];
  await X.openSales();
  await tick();
  // دفعة تفكيك 4: فشل التحميل يرجّع الوحدة علبة دفاعيًا
  // مع بقاء الدواء والكمية المعلّقين مسمّيين.
  check('load failure on return keeps pending qty, unit resets to box',
    alerts.some(a => a.includes('تعذر تحميل الأدوية')) &&
    el('salesMedicine').value === '2' &&
    el('salesQty').value === '2' &&
    el('salesUnit').value === 'box',
    alerts.join(' | '));
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('F9 after load failure still stops naming pending',
    completeCalls.length === 0 &&
    alerts.some(a => a.includes('StripMed')));

  // فشل التحميل وبحث مكتوب معلّق: النص يبقى مسمّيًا.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('panad');
  X.showHome();
  await tick();
  failMedicines = true;
  alerts = [];
  await X.openSales();
  await tick();
  check('load failure keeps typed search pending',
    el('salesSearch').value === 'panad');
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('F9 after load failure stops naming typed search',
    completeCalls.length === 0 &&
    alerts.some(a => a.includes('بحث مكتوب')));

  // قفل الخمول ملكه تنبيه المعلّق الضائع: فتح البيع
  // بعد الاستعادة لا يحييه من جديد.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('222');
  X.setCurrentUser({ id: 7, display_name: 'كاشير', role: 'cashier' });
  await X.onIdleTimeout();
  await tick();
  alerts = [];
  await X.onLoggedIn({ id: 7, display_name: 'كاشير',
    role: 'cashier', permissions: [] });
  await tick();
  await X.openSales();
  await tick();
  check('idle-lost pending not resurrected by openSales',
    alerts.some(a => a.includes('StripMed')) &&
    el('salesMedicine').value === '' &&
    el('salesSearch').value === '' && cart().length === 1,
    alerts.join(' | '));
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('F9 after idle restore completes restored cart',
    completeCalls.length === 1 &&
    completeCalls[0].items.length === 1);
  X.stopIdleWatcher();

  // وحدة البرشامة معلّقة تُصان كالشريط والعلبة.
  await reset();
  currentMeds = MEDS.concat([{ id: 10, name: 'TabletMed',
    barcode: '555', quantity: 10, selling_price: 90,
    strips_per_box: 3, tablets_per_box: 30,
    opened_quantity: 0 }]);
  X.setMedicines(JSON.parse(JSON.stringify(currentMeds)));
  typeSearch('555');
  el('salesQty').value = '4';
  el('salesUnit').value = 'tablet';
  await homeAndBack();
  check('pending tablet unit and qty survive home->sales',
    el('salesMedicine').value === '10' &&
    el('salesQty').value === '4' &&
    el('salesUnit').value === 'tablet');
  key(el('salesSearch'), 'Enter');
  check('pending tablets add as tablets after return',
    cart().length === 1 && cart()[0].unit === 'tablet' &&
    cart()[0].quantity === 4);

  // أُعيدت تسميته أثناء الغياب: التنبيه بالاسم الطازج.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('222');
  currentMeds = MEDS.map(m => m.id === 2
    ? Object.assign({}, m, { name: 'StripMedNew' }) : m);
  await homeAndBack();
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('renamed pending named fresh after return',
    completeCalls.length === 0 &&
    alerts.some(a => a.includes('StripMedNew')));

  // كمية شاذة معلّقة: تأكيدها عند الإضافة بعد الرجوع
  // كما داخل الشاشة، ورفضه يبقيها معلّقة.
  await reset();
  typeSearch('999');
  el('salesQty').value = '60';
  await homeAndBack();
  confirmAnswer = false;
  key(el('salesSearch'), 'Enter');
  check('abnormal pending qty refusal keeps it pending',
    cart().length === 0 &&
    el('salesMedicine').value === '8' &&
    el('salesQty').value === '60');
  confirmAnswer = true;
  key(el('salesSearch'), 'Enter');
  check('abnormal pending qty confirmed adds after return',
    cart().length === 1 && cart()[0].quantity === 60);

  // مسح جديد أثناء تحميل الأدوية عند الرجوع أحدث من
  // المعلّق الملتقط، فلا يدهسه الاسترجاع.
  await reset();
  typeSearch('6221001');
  key(el('salesSearch'), 'Enter');
  typeSearch('222');
  el('salesQty').value = '2';
  el('salesUnit').value = 'strip';
  X.showHome();
  await tick();
  let releaseMeds;
  medicinesGate = new Promise(resolve => {
    releaseMeds = resolve;
  });
  const opening = X.openSales();
  await tick();
  typeSearch('6221001');
  releaseMeds();
  medicinesGate = null;
  await opening;
  await tick();
  check('scan during return load not clobbered by restore',
    el('salesMedicine').value === '1' &&
    el('salesSearch').value === '6221001',
    [el('salesMedicine').value, el('salesSearch').value].join(','));
  key(el('salesSearch'), 'Enter');
  check('scan during load adds, old pending not resurrected',
    cart().length === 1 && cart()[0].id === 1 &&
    cart()[0].quantity === 2);

  // بلا معلّق ملتقط، مسح أثناء التحميل لا يُمسح أيضًا.
  await reset();
  X.showHome();
  await tick();
  medicinesGate = new Promise(resolve => {
    releaseMeds = resolve;
  });
  const opening2 = X.openSales();
  await tick();
  typeSearch('777');
  releaseMeds();
  medicinesGate = null;
  await opening2;
  await tick();
  check('scan during load with no captured pending kept',
    el('salesMedicine').value === '6' &&
    el('salesSearch').value === '777');

  // مسح المعلّق بـEsc أثناء تحميل الرجوع: لا يحيا،
  // وحقول فاتورته بلا سلة تتصفر معه.
  await reset();
  typeSearch('222');
  el('saleDiscountValue').value = '5';
  X.showHome();
  await tick();
  medicinesGate = new Promise(resolve => {
    releaseMeds = resolve;
  });
  const opening3 = X.openSales();
  await tick();
  key(el('salesSearch'), 'Escape');
  releaseMeds();
  medicinesGate = null;
  await opening3;
  await tick();
  check('Esc during return load clears pending and fields',
    el('salesMedicine').value === '' &&
    el('salesSearch').value === '' &&
    el('saleDiscountValue').value === '0');

  // خروج صريح: معلّق الجلسة السابقة لا يرثه الكاشير
  // التالي عند فتح البيع.
  await reset();
  typeSearch('222');
  el('salesQty').value = '2';
  el('salesUnit').value = 'strip';
  await X.doLogout();
  await tick();
  check('logout clears pending selection qty unit search',
    el('salesMedicine').value === '' &&
    el('salesQty').value === '1' &&
    el('salesUnit').value === 'box' &&
    el('salesSearch').value === '');
  await X.openSales();
  await tick();
  alerts = [];
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('next session F9 sees empty invoice, no inherited pending',
    completeCalls.length === 0 &&
    alerts.some(a => a.includes('الفاتورة فارغة')) &&
    !alerts.some(a => a.includes('StripMed')),
    alerts.join(' | '));

  console.log('phase98 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})().catch(error => {
  console.log('FAIL: battery crashed :: ' + error.stack);
  process.exit(1);
});
