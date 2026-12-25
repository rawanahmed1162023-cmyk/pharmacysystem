'use strict';
// المرحلة 112 (2.19.28): دفعة الاختصارات والتنقل — اختبار
// سلوكي على سكربت الواجهة الحقيقي كله (index.html) فوق DOM
// وهمي بترتيب مكاني: Enter لا يحفظ مالًا قبل الوسيلة/
// الاتجاه (500 إنستا باي لا تُقيد كاشًا)، حارس repeat، حارس
// دخول، لوحة كلمة المرور نافذة حقيقية، معاينة إيصال الدفعة
// لا تنجو من التنقل، F4 لبحث العميل، تقفيل يركّز المعدود،
// Enter مشتريات تنقّل، ورقة F1 صادقة، لا ابتلاع صامت.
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

// ---------- DOM وهمي بشجرة ومواضع ----------
let seq = 0;
class El {
  constructor(tag, id) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.id = id || '';
    this.children = [];
    this.parent = null;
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
    this.tabIndex = 0;
    this.selectionStart = null;
    this.selectionEnd = null;
    this._top = (seq++) * 40;
    this._scrolled = false;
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
  get innerHTML() { return this._html || ''; }
  set innerHTML(v) { this._html = String(v); this.children = []; }
  appendChild(child) {
    child.parent = this;
    this.children.push(child);
    if (child.tagName === 'OPTION') this.options.push(child);
    return child;
  }
  insertBefore(child, ref) {
    child.parent = this;
    const i = this.children.indexOf(ref);
    if (i < 0) this.children.push(child);
    else this.children.splice(i, 0, child);
    return child;
  }
  replaceChildren(...cs) {
    this.children = [];
    this.options = [];
    if (this.tagName === 'SELECT') {
      this._value = '';
      this.selectedIndex = -1;
    }
    cs.forEach(c => this.appendChild(c));
  }
  remove() {
    if (this.parent) {
      this.parent.children =
        this.parent.children.filter(c => c !== this);
      this.parent = null;
    }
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
  focus() {
    documentStub.activeElement = this;
    const event = makeEvent('focusin');
    event.target = this;
    (documentStub._listeners.focusin || []).slice()
      .forEach(fn => fn.call(documentStub, event));
  }
  select() { this._selected = true; }
  click() { dispatch(this, 'click'); }
  contains(el) {
    let node = el;
    while (node) {
      if (node === this) return true;
      node = node.parent;
    }
    return false;
  }
  closest(sel) {
    let node = this;
    while (node) {
      if (matchesSimple(node, sel)) return node;
      node = node.parent;
    }
    return null;
  }
  descendants(out) {
    out = out || [];
    for (const child of this.children) {
      out.push(child);
      child.descendants(out);
    }
    return out;
  }
  querySelectorAll(sel) {
    const all = this.descendants();
    if (sel === '.card button') {
      return all.filter(el => el.tagName === 'BUTTON' &&
        el.closest('.card') && this.contains(el.closest('.card')));
    }
    const parts = sel.split(',').map(p => p.trim());
    return all.filter(el => parts.some(p => matchesSimple(el, p)));
  }
  querySelector(sel) {
    const opt = /option\[value="([^"]+)"\]/.exec(sel);
    if (opt) {
      return this.options.find(o => o.value === opt[1]) || null;
    }
    return this.querySelectorAll(sel)[0] || null;
  }
  setAttribute(k, v) { this[k] = v; }
  getAttribute(k) { return this[k] === undefined ? null : this[k]; }
  removeAttribute(k) { delete this[k]; }
  setCustomValidity(msg) { this.validityMessage = msg; }
  reportValidity() { this._reportedValidity = this.validityMessage; }
  scrollIntoView() { this._scrolled = true; }
  getBoundingClientRect() {
    return { left: 0, top: this._top, width: 120, height: 30 };
  }
}
function matchesSimple(el, sel) {
  if (!el || !el.tagName) return false;
  if (sel === '[tabindex]') return el.tabIndex !== undefined &&
    el.getAttribute('tabindex') !== null;
  if (sel === 'a[href]') return el.tagName === 'A' && !!el.href;
  if (sel.startsWith('.')) return el._cls && el._cls.has(sel.slice(1));
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel.startsWith('[')) return false;
  return el.tagName === sel.toUpperCase();
}

const byId = {};
const SELECT_IDS = new Set([
  'salesMedicine', 'salesUnit', 'saleCustomer', 'saleDiscountType',
  'purchaseMedicine', 'purchaseSupplier', 'salePaidDeferred',
  'customerPaymentMethod', 'supplierPaymentMethod',
  'treasuryDirection', 'expenseCategory', 'expensePaymentMethod',
  'editExpenseCategory', 'editExpensePaymentMethod', 'shiftUser'
]);
const NUMBER_IDS = new Set([
  'salesQty', 'saleDiscountValue', 'salePaidCash', 'salePaidCard',
  'salePaidWallet', 'salePaidInstapay', 'salePaidDeferred',
  'saleReceived', 'purchaseQuantity', 'purchasePrice',
  'purchaseSellingPrice', 'customerPaymentAmount',
  'supplierPaymentAmount', 'treasuryAmount', 'expenseAmount',
  'editExpenseAmount', 'shiftCountedAmount', 'labelCopies'
]);
const PASSWORD_IDS = new Set([
  'loginPassword', 'changePasswordCurrent', 'changePasswordNew',
  'changePasswordConfirm'
]);
function makeEl(id) {
  const tag = SELECT_IDS.has(id) ? 'select'
    : (NUMBER_IDS.has(id) || PASSWORD_IDS.has(id) ||
       /Search$/.test(id) || /search/i.test(id) ||
       /Notes$/.test(id) || /Username$/.test(id) ||
       id === 'batchNumber' || id === 'returnSaleId' ||
       id === 'purchaseExpiry' || id === 'expenseTitle' ||
       id === 'editExpenseTitle') ? 'input'
    : /Btn$/.test(id) ? 'button' : 'div';
  const el = new El(tag, id);
  if (/Overlay$|Modal$|Panel$/.test(id) &&
      id !== 'shiftPanel') el.classList.add('hidden');
  if (NUMBER_IDS.has(id)) el.type = 'number';
  else if (PASSWORD_IDS.has(id)) el.type = 'password';
  else if (id === 'purchaseExpiry') el.type = 'date';
  else if (tag === 'input') el.type = 'text';
  byId[id] = el;
  return el;
}
const documentStub = {
  activeElement: null,
  _listeners: {},
  getElementById(id) { return byId[id] || makeEl(id); },
  createElement(tag) { return new El(tag); },
  createDocumentFragment() { return new El('fragment'); },
  addEventListener(type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  },
  querySelectorAll() { return []; },
  querySelector() { return null; },
  body: new El('body'),
  documentElement: new El('html'),
  head: new El('head'),
  execCommand() { return false; },
  contains(el) { return !!el; }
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

// ---------- شجرة الشاشات ذات الصلة ----------
function section(id, childIds) {
  const sec = el(id);
  sec.classList.add('hidden');
  childIds.forEach(cid => sec.appendChild(el(cid)));
  return sec;
}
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
section('home', ['homeShiftBtn']);
el('homeShiftBtn').tagName = 'BUTTON';
section('sales', ['salesSearch', 'salesMedicine', 'salesQty',
  'salesUnit', 'saleDiscountValue', 'saleDiscountType',
  'saleCustomerSearch', 'saleCustomer', 'salePaidCash',
  'salePaidCard', 'salePaidWallet', 'salePaidInstapay',
  'salePaidDeferred', 'saleReceived', 'completeSaleBtn']);
section('customers', ['customerPaymentAmount',
  'customerPaymentMethod', 'customerPaymentNotes',
  'recordPaymentBtn', 'customerPaymentMessage',
  'printCustomerPaymentBtn']);
section('suppliers', ['supplierPaymentAmount',
  'supplierPaymentMethod', 'supplierPaymentNotes',
  'recordSupplierPaymentBtn', 'supplierPaymentMessage',
  'supplierStatementName']);
section('treasury', ['treasuryDirection', 'treasuryAmount',
  'treasuryNotes', 'treasuryManualSummary', 'treasuryBalance',
  'treasuryAddBtn']);
section('purchases', ['purchaseSupplier', 'purchaseMedicineSearch',
  'purchaseMedicine', 'batchNumber', 'purchaseQuantity',
  'purchasePrice', 'purchaseSellingPrice', 'purchaseExpiry']);
section('returns', ['returnSaleId', 'returnSaleDetails',
  'returnMessage']);
section('expenses', ['expenseTitle', 'expenseAmount',
  'expenseCategory', 'expensePaymentMethod', 'expenseNotes',
  'editExpenseBtn']);
el('editExpenseBtn').tagName = 'BUTTON';
el('expenseNotes').tagName = 'TEXTAREA';
const reports = section('reports', ['reportPeriodSelect',
  'shiftPanel']);
el('reportPeriodSelect').tagName = 'SELECT';
['shiftUserRow', 'shiftUser', 'shiftFrom', 'shiftTo',
 'shiftSummaryRows', 'shiftCountedAmount', 'closeShiftBtn',
 'ownerSettlementBtn', 'shiftCloseResult',
 'shiftClosingsRegister', 'shiftClosingsRows',
 'shiftClosingsSummary', 'shiftStatusLine']
  .forEach(cid => el('shiftPanel').appendChild(el(cid)));
el('closeShiftBtn').tagName = 'BUTTON';
section('loginScreen', ['loginUsername', 'loginPassword',
  'loginBtn', 'loginMessage']);
el('loginBtn').tagName = 'BUTTON';
section('setupScreen', []);
section('activationScreen', []);
// لوحة كلمة المرور في الترويسة خارج الأقسام
const pwPanel = el('changePasswordPanel');
['changePasswordCurrent', 'changePasswordNew',
 'changePasswordConfirm', 'changePasswordSaveBtn',
 'changePasswordCancelBtn', 'changePasswordMessage']
  .forEach(cid => pwPanel.appendChild(el(cid)));
el('changePasswordSaveBtn').tagName = 'BUTTON';
el('changePasswordCancelBtn').tagName = 'BUTTON';
el('changePasswordBtn').tagName = 'BUTTON';
// نافذة تعديل المصروف
const expModal = el('editExpenseModal');
['editExpenseId', 'editExpenseTitle', 'editExpenseAmount',
 'editExpenseCategory', 'editExpensePaymentMethod',
 'editExpenseNotes', 'editExpenseSaveBtn',
 'editExpenseCancelBtn']
  .forEach(cid => expModal.appendChild(el(cid)));
el('editExpenseNotes').tagName = 'TEXTAREA';
el('editExpenseSaveBtn').tagName = 'BUTTON';
el('editExpenseCancelBtn').tagName = 'BUTTON';
// معاينات الطباعة الثماني
const PRINT_IDS = ['invoicePrint', 'purchasePrint', 'returnPrint',
  'shiftPrint', 'labelsPrint', 'reportPrint',
  'customerStatementPrint', 'customerPaymentPrint'];
PRINT_IDS.forEach(id => {
  const sec = el(id);
  sec.style.display = 'none';
  const btn = new El('button');
  sec.appendChild(btn);
});
el('shortcutsOverlay').classList.add('hidden');
el('exitConfirmOverlay').classList.add('hidden');

preset('salesUnit', ['box', 'strip', 'tablet']);
preset('saleDiscountType', ['amount', 'percent']);
preset('customerPaymentMethod',
  ['cash', 'card', 'wallet', 'instapay']);
preset('supplierPaymentMethod',
  ['cash', 'card', 'wallet', 'instapay']);
preset('treasuryDirection', ['in', 'out']);
preset('expenseCategory', ['إيجار', 'أخرى']);
preset('expensePaymentMethod', ['cash', 'instapay']);
preset('editExpenseCategory', ['إيجار', 'أخرى']);
preset('editExpensePaymentMethod', ['cash', 'instapay']);
preset('purchaseMedicine', ['7']);
preset('purchaseSupplier', ['3']);
el('salesQty').value = '1';
el('saleDiscountValue').value = '0';
el('treasuryBalance').textContent = '1000.00';

// ---------- API وهمي مسجل ----------
let alerts = [];
let confirms = [];
let calls = [];
let loginGate = null;
let loginFails = false;
const apiStub = new Proxy({}, {
  get(target, prop) {
    if (prop === 'getLicenseStatus') {
      return async () => ({ licensed: true, machineCode: 'X' });
    }
    if (prop === 'getAuthStatus') {
      return async () => ({ hasUsers: true, currentUser: null });
    }
    if (prop === 'getMode') return async () => ({ training: false });
    if (prop === 'login') {
      return async payload => {
        calls.push(['login', payload.username]);
        if (loginGate) await loginGate;
        if (loginFails) throw new Error('بيانات الدخول غير صحيحة');
        return { id: 1, username: payload.username,
                 display_name: 'المالك', role: 'owner' };
      };
    }
    if (prop === 'recordCustomerPayment') {
      return async payload => {
        calls.push(['customerPayment', payload]);
        return { id: 55, customerId: payload.customerId,
                 customerName: 'عميل الآجل', amount: payload.amount,
                 paymentMethod: payload.paymentMethod,
                 notes: payload.notes, balanceAfter: 0,
                 createdAt: '2026-12-24 01:00:00' };
      };
    }
    if (prop === 'paySupplier') {
      return async payload => {
        calls.push(['supplierPayment', payload]);
        return { balance_due: 200 };
      };
    }
    if (prop === 'addManualTreasury') {
      return async payload => {
        calls.push(['treasury', payload]);
        return { id: 9 };
      };
    }
    if (prop === 'completeSale') {
      return async payload => {
        calls.push(['sale', payload]);
        return { saleId: 501, total: 65 };
      };
    }
    if (prop === 'getExpenses') {
      return async () => [{
        id: 4, title: 'كهرباء', amount: 850, category: 'أخرى',
        payment_method: 'instapay', notes: 'شهر 12'
      }];
    }
    if (prop === 'getShiftSummary') return async () => ({});
    if (prop === 'getShiftClosings') return async () => [];
    if (prop === 'getCustomerRequestCounts') {
      return async () => ({ full: 0, partial: 0 });
    }
    if (prop === 'listUsers') return async () => [];
    if (prop === 'getSettings') return async () => ({});
    if (prop === 'reportCartState') return () => {};
    return async () => [];
  }
});

const start = HTML.indexOf('<script>\nconst api');
const end = HTML.indexOf('</script>', start);
let src = HTML.slice(start + '<script>'.length, end);
// السكربت الثاني آخر الصفحة يربط Enter لنماذج تقع
// عناصرها بعد الرئيسي (تحصيل/مصروف/خزينة)؛ تشغيل
// الرئيسي وحده كان يخفي ربطًا ميتًا في التحليل الحقيقي.
const secondStart = HTML.lastIndexOf('<script>');
const secondEnd = HTML.indexOf('</script>', secondStart);
src += '\n' + HTML.slice(
  secondStart + '<script>'.length, secondEnd);
src += '\n;globalThis.__x = {' +
  'showSection, kbScope, kbDialogOpen, kbShortcutsFor, doLogin,' +
  'doChangePassword, closeChangePasswordPanel, editExpense,' +
  'closeExpenseEdit, openShiftClosing, completeSale,' +
  'recordCustomerPaymentFromForm, addManualTreasuryTransaction,' +
  'recordSupplierPaymentFromForm, PRINT_SECTION_IDS,' +
  'visiblePrintSectionId,' +
  'getPurchaseCart: () => purchaseCart,' +
  'setSubmitting: v => { submitting = v; },' +
  'getSubmitting: () => submitting,' +
  'setCurrentUser: v => { currentUserInfo = v; },' +
  'setStatement: id => { selectedCustomerId = id;' +
  ' displayedStatementCustomerId = id; statementLoading = false; },' +
  'setSupplier: (id, name) => { selectedSupplierId = id;' +
  ' selectedSupplierName = name;' +
  ' displayedStatementSupplierId = id;' +
  ' supplierStatementLoading = false; },' +
  'setSaleItems: v => { saleItems = v; }' +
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
  confirm: m => { confirms.push(String(m)); return true; },
  Event: class { constructor(type, opts) {
    this.type = type; Object.assign(this, opts || {});
  } },
  getComputedStyle: () => ({ direction: 'rtl', display: 'block',
                             visibility: 'visible' }),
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
const callsOf = name => calls.filter(c => c[0] === name);

(async () => {
  await tick();
  X.setCurrentUser({ id: 1, username: 'owner',
                     display_name: 'المالك', role: 'owner',
                     started_at: '2026-12-24T00:00:00' });

  // ===== 1) دفعة عميل 500 إنستا باي: Enter لا يقيدها كاشًا =====
  calls = []; alerts = [];
  X.setStatement(9);
  X.showSection('customers');
  el('customerPaymentAmount').value = '500';
  el('customerPaymentMethod').value = 'cash';
  el('customerPaymentAmount').focus();
  key(el('customerPaymentAmount'), 'Enter');
  check('1 customer 500 Enter moves to method, saves nothing',
    documentStub.activeElement === el('customerPaymentMethod') &&
    callsOf('customerPayment').length === 0,
    'focus=' + (documentStub.activeElement || {}).id);
  el('customerPaymentMethod').value = 'instapay';
  key(el('customerPaymentMethod'), 'Enter');
  check('1 method Enter moves to notes, still no save',
    documentStub.activeElement === el('customerPaymentNotes') &&
    callsOf('customerPayment').length === 0);
  el('customerPaymentNotes').value = 'تحصيل آجل';
  key(el('customerPaymentNotes'), 'Enter');
  await tick();
  const cp = callsOf('customerPayment');
  check('1 notes Enter saves 500 instapay not cash',
    cp.length === 1 && cp[0][1].amount === 500 &&
    cp[0][1].paymentMethod === 'instapay',
    JSON.stringify(cp));
  // تكرار Enter مطوّل في الملاحظات لا يعيد الحفظ ولا يمحو النجاح
  const successMsg = el('customerPaymentMessage').textContent;
  key(el('customerPaymentNotes'), 'Enter', { repeat: true });
  key(el('customerPaymentNotes'), 'Enter', { repeat: true });
  await tick();
  check('1 repeat Enter does not resave or hide success',
    callsOf('customerPayment').length === 1 &&
    el('customerPaymentMessage').textContent === successMsg &&
    successMsg.includes('500'),
    el('customerPaymentMessage').textContent);

  // ===== 1) خزينة يدوية: Enter في المبلغ لا يحفظ «داخل» =====
  calls = []; alerts = [];
  X.showSection('treasury');
  el('treasuryDirection').value = 'in';
  el('treasuryDirection').focus();
  key(el('treasuryDirection'), 'Enter');
  check('1 treasury direction Enter moves to amount',
    documentStub.activeElement === el('treasuryAmount'));
  el('treasuryAmount').value = '5000';
  key(el('treasuryAmount'), 'Enter');
  check('1 treasury amount Enter moves to notes, saves nothing',
    documentStub.activeElement === el('treasuryNotes') &&
    callsOf('treasury').length === 0);
  el('treasuryDirection').value = 'out';
  el('treasuryNotes').value = 'سحب مالك';
  key(el('treasuryNotes'), 'Enter');
  await tick();
  const tr = callsOf('treasury');
  check('1 treasury notes Enter saves out 5000 with note',
    tr.length === 1 && tr[0][1].direction === 'out' &&
    tr[0][1].amount === 5000 && tr[0][1].notes === 'سحب مالك',
    JSON.stringify(tr));

  // ===== 1) دفعة مورد 2000 إنستا باي نفس النمط =====
  calls = []; alerts = []; confirms = [];
  X.setSupplier(3, 'مورد الأدوية');
  el('supplierStatementName').textContent = 'مورد الأدوية';
  X.showSection('suppliers');
  el('supplierPaymentAmount').value = '2000';
  el('supplierPaymentMethod').value = 'cash';
  el('supplierPaymentAmount').focus();
  key(el('supplierPaymentAmount'), 'Enter');
  check('1 supplier amount Enter moves to method, no save/confirm',
    documentStub.activeElement === el('supplierPaymentMethod') &&
    callsOf('supplierPayment').length === 0 &&
    confirms.length === 0);
  el('supplierPaymentMethod').value = 'instapay';
  key(el('supplierPaymentMethod'), 'Enter');
  check('1 supplier method Enter moves to notes',
    documentStub.activeElement === el('supplierPaymentNotes') &&
    callsOf('supplierPayment').length === 0);
  key(el('supplierPaymentNotes'), 'Enter');
  await tick();
  const sp = callsOf('supplierPayment');
  check('1 supplier notes Enter saves 2000 instapay',
    sp.length === 1 && sp[0][1].amount === 2000 &&
    sp[0][1].paymentMethod === 'instapay',
    JSON.stringify(sp));

  // ===== 1) حارس repeat في بحث مرتجع: لا بحث مكرر =====
  alerts = [];
  X.showSection('returns');
  el('returnSaleId').value = '0';
  el('returnMessage').textContent = 'رسالة نجاح سابقة';
  key(el('returnSaleId'), 'Enter', { repeat: true });
  await tick();
  check('1 repeat Enter in return search runs nothing',
    el('returnMessage').textContent === 'رسالة نجاح سابقة',
    el('returnMessage').textContent);
  key(el('returnSaleId'), 'Enter');
  await tick();
  check('1 plain Enter in return search still runs',
    el('returnMessage').textContent.includes('رقم فاتورة'));

  // ===== 2) حارس دخول: مطوّلة + in-flight =====
  calls = []; alerts = [];
  X.showSection('loginScreen');
  el('loginUsername').value = 'owner';
  el('loginPassword').value = 'wrong-pass';
  loginFails = true;
  el('loginPassword').focus();
  key(el('loginPassword'), 'Enter');
  key(el('loginPassword'), 'Enter', { repeat: true });
  key(el('loginPassword'), 'Enter', { repeat: true });
  key(el('loginPassword'), 'Enter', { repeat: true });
  key(el('loginPassword'), 'Enter', { repeat: true });
  await tick();
  check('2 held Enter = one login attempt, not five',
    callsOf('login').length === 1,
    'attempts=' + callsOf('login').length);
  // in-flight: محاولة جارية لا تبدأ ثانية فوقها
  calls = [];
  let release;
  loginGate = new Promise(r => { release = r; });
  const first = X.doLogin();
  const second = X.doLogin();
  key(el('loginPassword'), 'Enter');
  release();
  await Promise.all([first, second]);
  await tick();
  loginGate = null;
  loginFails = false;
  check('2 in-flight login swallows parallel attempts',
    callsOf('login').length === 1,
    'attempts=' + callsOf('login').length);
  check('2 login button re-enabled after attempt',
    el('loginBtn').disabled === false);

  // ===== 3) لوحة كلمة المرور نافذة حقيقية =====
  alerts = []; calls = [];
  X.setSaleItems([]);
  X.showSection('sales');
  el('changePasswordBtn').focus();
  X.doChangePassword();
  check('3 password panel opens focused inside',
    !el('changePasswordPanel').classList.contains('hidden') &&
    documentStub.activeElement === el('changePasswordCurrent'));
  check('3 kbScope/kbDialogOpen see the panel',
    X.kbScope() === el('changePasswordPanel') &&
    X.kbDialogOpen() === true);
  // سهم لتحت يمشي جوه اللوحة لا يقفز لقسم البيع وراها
  key(el('changePasswordCurrent'), 'ArrowDown');
  check('3 arrow stays inside panel (new password field)',
    documentStub.activeElement === el('changePasswordNew'),
    'focus=' + (documentStub.activeElement || {}).id);
  // F9 لا يتمم بيعًا فوقها
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('3 F9 over panel completes nothing, no alert',
    callsOf('sale').length === 0 && alerts.length === 0,
    alerts.join(' | '));
  // Tab محبوس جواها
  el('changePasswordCancelBtn').focus();
  key(el('changePasswordCancelBtn'), 'Tab');
  check('3 Tab wraps inside panel',
    el('changePasswordPanel').contains(documentStub.activeElement),
    'focus=' + (documentStub.activeElement || {}).id);
  // Esc يقفلها أولًا ويرجع التركيز، لا يرجع للرئيسية
  key(documentStub.activeElement, 'Escape');
  await tick();
  check('3 Esc closes panel first, stays in sales, focus back',
    el('changePasswordPanel').classList.contains('hidden') &&
    !el('sales').classList.contains('hidden') &&
    documentStub.activeElement === el('changePasswordBtn'),
    'focus=' + (documentStub.activeElement || {}).id);
  // وبعد قفلها F9 يرجع يشتغل (فاتورة فارغة = تنبيه)
  dispatchDoc('keydown', { key: 'F9' });
  await tick();
  check('3 F9 works again after panel closes',
    alerts.some(a => a.includes('الفاتورة فارغة')),
    alerts.join(' | '));
  // Esc فوق الرئيسية أيضًا يقفلها أولًا
  X.showSection('home');
  el('changePasswordBtn').focus();
  X.doChangePassword();
  key(el('changePasswordCurrent'), 'Escape');
  await tick();
  check('3 Esc over home closes panel, focus back to button',
    el('changePasswordPanel').classList.contains('hidden') &&
    documentStub.activeElement === el('changePasswordBtn'));

  // ===== 3) نافذة تعديل المصروف: تركيز داخلها وإرجاعه =====
  X.showSection('expenses');
  el('editExpenseBtn').focus();
  await X.editExpense(4);
  check('3 expense modal opens focused on title inside',
    !el('editExpenseModal').classList.contains('hidden') &&
    documentStub.activeElement === el('editExpenseTitle') &&
    el('editExpenseAmount').value === '850');
  key(el('editExpenseTitle'), 'Escape');
  await tick();
  check('3 Esc closes expense modal, focus back to edit button',
    el('editExpenseModal').classList.contains('hidden') &&
    documentStub.activeElement === el('editExpenseBtn') &&
    !el('expenses').classList.contains('hidden'),
    'focus=' + (documentStub.activeElement || {}).id);

  // ===== 4) معاينة إيصال الدفعة لا تنجو من التنقل =====
  check('4 PRINT_SECTION_IDS complete (8)',
    X.PRINT_SECTION_IDS.length === 8 &&
    X.PRINT_SECTION_IDS.includes('customerPaymentPrint'));
  for (const printId of PRINT_IDS) {
    PRINT_IDS.forEach(id => { el(id).style.display = 'none'; });
    el(printId).style.display = 'block';
    X.showSection('sales');
    check('4 showSection hides ' + printId,
      el(printId).style.display !== 'block' &&
      X.visiblePrintSectionId() === null);
  }

  // ===== 5) F4 لبحث العميل لا القائمة =====
  X.showSection('sales');
  el('salesSearch').focus();
  dispatchDoc('keydown', { key: 'F4' });
  check('5 F4 focuses customer search by name/phone',
    documentStub.activeElement === el('saleCustomerSearch'),
    'focus=' + (documentStub.activeElement || {}).id);

  // ===== 5) تقفيل المالك من الكارت يركّز المعدود =====
  el('shiftPanel')._scrolled = false;
  el('shiftCountedAmount').value = '';
  await X.openShiftClosing();
  await tick();
  check('5 shift card scrolls panel and focuses counted',
    el('shiftPanel')._scrolled === true &&
    documentStub.activeElement === el('shiftCountedAmount') &&
    !el('reports').classList.contains('hidden'),
    'focus=' + (documentStub.activeElement || {}).id);

  // ===== 5) Enter مشتريات مبكر ينقّل بلا تنبيه =====
  alerts = [];
  X.showSection('purchases');
  const cartBefore = X.getPurchaseCart().length;
  el('batchNumber').value = 'B2026-114';
  el('batchNumber').focus();
  key(el('batchNumber'), 'Enter');
  check('5 purchase batch Enter -> quantity, no alert',
    documentStub.activeElement === el('purchaseQuantity') &&
    alerts.length === 0);
  el('purchaseQuantity').value = '50';
  key(el('purchaseQuantity'), 'Enter');
  el('purchasePrice').value = '80';
  key(el('purchasePrice'), 'Enter');
  el('purchaseSellingPrice').value = '100';
  key(el('purchaseSellingPrice'), 'Enter');
  check('5 purchase chain reaches expiry, still no alert/add',
    documentStub.activeElement === el('purchaseExpiry') &&
    alerts.length === 0 &&
    X.getPurchaseCart().length === cartBefore,
    alerts.join(' | '));
  el('purchaseExpiry').value = '2027-12-31';
  key(el('purchaseExpiry'), 'Enter');
  check('5 expiry Enter adds 50 boxes item',
    X.getPurchaseCart().length === cartBefore + 1 &&
    X.getPurchaseCart()[cartBefore].quantity === 50);

  // ===== 5) ورقة F1 صادقة =====
  const loginSheet = X.kbShortcutsFor('loginScreen');
  check('5 F1 login sheet does not promise Esc home',
    !loginSheet.some(([k]) => k === 'Esc'),
    JSON.stringify(loginSheet));
  const salesSheet = X.kbShortcutsFor('sales');
  check('5 F1 sales sheet: F4 search + select arrow + checkbox',
    salesSheet.some(([k, v]) => k === 'F4' &&
      v.includes('بحث العميل')) &&
    salesSheet.some(([k, v]) => k.includes('قائمة') &&
      v.includes('وسيلة الدفع')) &&
    salesSheet.some(([k]) => k.includes('مربع اختيار')));
  const custSheet = X.kbShortcutsFor('customers');
  check('5 F1 normal section still promises Esc home',
    custSheet.some(([k]) => k === 'Esc'));

  // ===== 5) لا ابتلاع صامت أثناء submitting =====
  alerts = []; calls = [];
  X.setSubmitting(true);
  await X.recordCustomerPaymentFromForm();
  await X.addManualTreasuryTransaction();
  await X.recordSupplierPaymentFromForm();
  await X.completeSale();
  X.setSubmitting(false);
  check('5 second ops during submitting get clear message x4',
    alerts.length === 4 &&
    alerts.every(a => a.includes('عملية حفظ شغالة')),
    alerts.join(' | '));
  check('5 nothing saved by swallowed-second ops',
    calls.length === 0, JSON.stringify(calls));

  console.log(`phase112 node: ${checks - failures}/${checks}`);
  process.exit(failures ? 1 : 0);
})().catch(error => {
  console.log('FAIL: phase112 crashed :: ' + error.stack);
  process.exit(1);
});
