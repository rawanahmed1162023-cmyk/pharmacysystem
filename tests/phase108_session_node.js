'use strict';
// المرحلة 108 (دفعة الجلسة) — واجهة: بذرة مالك←كاشير←
// مالك على سكربت index.html الحقيقي كله فوق DOM وهمي:
// مسودات فلوس وأسرار وفلاتر ومودالات لا ترثها الجلسة
// التالية، Enter بعد التبديل لا يحفظ، تقفيل بفترة
// الداخل، وتحذير سلة مشتريات 30 صنفًا والإلغاء يبقيها.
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
  focus() { documentStub.activeElement = this; }
  select() {}
  click() { dispatch(this, 'click'); }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  setAttribute(k, v) { this[k] = v; }
  getAttribute(k) { return this[k] === undefined ? null : this[k]; }
  removeAttribute(k) { delete this[k]; }
  setCustomValidity() {}
  reportValidity() {}
  scrollIntoView() {}
  closest() { return null; }
  remove() {}
}

const byId = {};
const SELECT_IDS = new Set([
  'salesMedicine', 'salesUnit', 'saleCustomer', 'saleDiscountType',
  'purchaseMedicine', 'purchaseSupplier', 'shiftUser',
  'labelPaper', 'labelSize'
]);
const documentStub = {
  activeElement: null,
  _listeners: {},
  getElementById(id) {
    if (!byId[id]) {
      const tag = SELECT_IDS.has(id) ? 'select' : 'div';
      byId[id] = new El(tag, id);
      if (/Overlay$|Modal$/.test(id)) byId[id].classList.add('hidden');
    }
    return byId[id];
  },
  createElement(tag) { return new El(tag); },
  createDocumentFragment() { return new El('fragment'); },
  addEventListener(type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  },
  removeEventListener() {},
  querySelectorAll() { return []; },
  querySelector() { return null; },
  body: new El('body'),
  documentElement: new El('html'),
  execCommand() { return false; },
  contains() { return true; }
};
const el = id => documentStub.getElementById(id);

function dispatch(target, type, props) {
  const event = Object.assign({
    type,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this._stopped = true; }
  }, props || {});
  event.target = target;
  (target._listeners[type] || []).slice()
    .forEach(fn => fn.call(target, event));
  if (!event._stopped) {
    (documentStub._listeners[type] || []).slice()
      .forEach(fn => fn.call(documentStub, event));
  }
  return event;
}

let alerts = [];
let treasuryCalls = [];
let expenseCalls = [];
let cartReports = [];
const apiStub = new Proxy({}, {
  get(target, prop) {
    if (prop === 'getLicenseStatus') {
      return async () => ({ licensed: true, machineCode: 'X' });
    }
    if (prop === 'getAuthStatus') {
      return async () => ({ hasUsers: true, currentUser: null });
    }
    if (prop === 'getMode') return async () => ({ training: false });
    if (prop === 'getSettings') return async () => ({});
    if (prop === 'listUsers') {
      return async () => [
        { id: 1, username: 'owner', display_name: 'المالك',
          is_active: 1 },
        { id: 2, username: 'cashier', display_name: 'الكاشير',
          is_active: 1 }
      ];
    }
    if (prop === 'addManualTreasury') {
      return async payload => { treasuryCalls.push(payload); };
    }
    if (prop === 'addExpense') {
      return async payload => { expenseCalls.push(payload); };
    }
    if (prop === 'reportCartState') {
      return payload => { cartReports.push(payload); };
    }
    if (prop === 'logout') return async () => true;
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
preset('labelPaper', ['a4', 'roll40', 'roll50']);
preset('labelSize', ['small', 'medium', 'large']);
preset('shiftUser', ['1', '2']);
el('salesQty').value = '1';
el('saleDiscountValue').value = '0';

const start = HTML.indexOf('<script>\nconst api');
const end = HTML.indexOf('</script>', start);
let src = HTML.slice(start + '<script>'.length, end);
src += '\n;globalThis.__x = {' +
  'doLogout, confirmExit, prepareShiftPanel,' +
  'renderSaleItems, renderPurchaseCart, clearSessionState,' +
  'stopIdleWatcher,' +
  'getSaleItems: () => saleItems,' +
  'setSaleItems: v => { saleItems = v; },' +
  'getPurchaseCart: () => purchaseCart,' +
  'setPurchaseCart: v => { purchaseCart = v; },' +
  'setCurrentUser: v => { currentUserInfo = v; },' +
  'setPermissions: v => { currentPermissions = v; },' +
  'setAppSettings: v => { appSettings = v; },' +
  'getSalesHistoryRange: () => salesHistoryRange,' +
  'setSalesHistoryRange: v => { salesHistoryRange = v; },' +
  'getEditingMedicineId: () => editingMedicineId,' +
  'setEditingMedicineId: v => { editingMedicineId = v; },' +
  'getEditingBatch: () => editingBatch,' +
  'setEditingBatch: v => { editingBatch = v; },' +
  'getResetPasswordUserId: () => resetPasswordUserId,' +
  'setResetPasswordUserId: v => { resetPasswordUserId = v; },' +
  'getPermissionsEditorUser: () => permissionsEditorUser,' +
  'setPermissionsEditorUser: v => { permissionsEditorUser = v; },' +
  'setStash: v => { stashedSaleItemsByUser = v; },' +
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
  confirm: () => true,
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

(async () => {
  await tick();

  // ===== بذرة مالك: مسودات فلوس وأسرار وفلاتر =====
  X.setCurrentUser({ id: 1, username: 'owner', role: 'owner' });
  X.setPermissions(['backup:manage']);
  X.setAppSettings({
    pharmacy_name: 'صيدلية محفوظة',
    pharmacy_address: 'عنوان محفوظ',
    pharmacy_phone: '0100',
    whatsapp_number: '0100',
    pharmacy_logo_text: '',
    receipt_footer: '',
    low_stock_default: '7',
    expiry_alert_days: '30',
    shift_discount_cap_percent: '',
    owner_discount_warn_percent: '',
    backup_reminder: '1',
    receipt_printer: 'طابعة محفوظة'
  });
  const seed = {
    expenseTitle: 'كهرباء', expenseAmount: '850',
    expenseCategory: 'كهرباء', expensePaymentMethod: 'instapay',
    expenseNotes: 'مسودة',
    editExpenseId: '9', editExpenseTitle: 'إيجار',
    editExpenseAmount: '5000', editExpenseCategory: 'إيجار',
    editExpensePaymentMethod: 'card', editExpenseNotes: 'x',
    treasuryDirection: 'out', treasuryAmount: '5000',
    treasuryNotes: 'خارج مسودة',
    shiftFrom: '2026-12-24T09:00', shiftTo: '2026-12-24T17:00',
    shiftCountedAmount: '4000',
    purchaseSupplier: '5', purchaseMedicineSearch: 'بانادول',
    purchaseMedicine: '3', batchNumber: 'B1',
    purchaseQuantity: '50', purchasePrice: '80',
    purchaseSellingPrice: '100', purchaseExpiry: '2028-01-01',
    purchaseReturnPurchaseId: '7', purchaseReturnRecent: '7',
    purchaseReturnReason: 'تالف',
    purchaseReturnRefundMethod: 'instapay',
    medName: 'دواء', medArabicName: 'دواء', medCode: '123',
    medSell: '100', medStripsPerBox: '3', medTabletsPerBox: '30',
    directorySearch: 'بانادول',
    countMedicine: '3', countBatch: 'B1', countOpened: '2',
    countQuantity: '7', countReason: 'جرد',
    batchEditNumber: 'B9', batchEditExpiry: '2027-01-01',
    supplierName: 'مورد', supplierPhone: '0100',
    supplierEditNameInput: 'مورد قديم',
    customerName: 'عميل', customerPhone: '0100',
    customerSearch: 'عميل',
    requestCustomerName: 'طالب', requestPhone: '0100',
    requestMedicineSearch: 'بانادول',
    requestMedicineName: 'دواء ناقص', requestQuantity: '2',
    requestNotes: 'اتصل', requestStatusFilter: 'delivered',
    requestSearch: 'طالب',
    newUsername: 'new', newUserDisplayName: 'جديد',
    newUserPassword: 'secret-pass', newUserPasswordConfirm: 'secret-pass',
    newUserRole: 'evening',
    resetPasswordInput: 'reset-secret',
    settingSecurityQuestion: 'سؤال', settingSecurityAnswer: 'جواب',
    settingSecurityCurrentPassword: 'current-secret',
    licenseKeyInput: 'KEY-1', licenseRenewalKey: 'KEY-2',
    loginPassword: 'login-secret',
    settingPharmacyName: 'مسودة غير محفوظة',
    salesHistorySearch: 'فاتورة', salesHistoryFrom: '2026-12-23',
    salesHistoryTo: '2026-12-23', salesHistoryMethod: 'card',
    search: 'بانادول', medicineStockFilter: 'low',
    purchaseHistorySearch: 'مورد', purchaseHistoryFrom: '2026-12-01',
    purchaseHistoryTo: '2026-12-23',
    reportPeriod: 'day', reportFrom: '2026-12-01',
    reportTo: '2026-12-23',
    topMedicinesPeriod: 'month', topMedicinesSort: 'value',
    movementMedicine: '3', movementPeriod: 'month',
    auditUserFilter: '1', auditActionFilter: 'sale_create',
    auditFrom: '2026-12-01', auditTo: '2026-12-23'
  };
  Object.entries(seed).forEach(([id, value]) => {
    el(id).value = value;
  });
  el('shiftUser').value = '2';
  el('labelPaper').value = 'roll40';
  el('labelSize').value = 'large';
  el('loginUsername').value = 'owner';
  el('editExpenseModal').classList.remove('hidden');
  el('shortcutsOverlay').classList.remove('hidden');
  el('purchaseReturnDetails').appendChild(new El('input'));
  el('expensesList').appendChild(new El('div'));
  el('reportSales').textContent = '99999';
  el('restoreReconciliationPanel').classList.remove('hidden');
  el('restoreReconciliationBody').textContent =
    'الدرج 5000 وديون العملاء 9000';
  el('homeSetupNotice').classList.remove('hidden');
  el('homeLicenseNotice').classList.remove('hidden');
  el('shiftStatusLine').textContent = 'آخر تقفيل للمالك';
  el('homeDrawerBalance').textContent = '5000';
  X.setSalesHistoryRange('yesterday');
  X.setEditingMedicineId(3);
  X.setEditingBatch({ id: 4 });
  X.setResetPasswordUserId(2);
  X.setPermissionsEditorUser({ id: 2 });
  X.setStash({ 1: { items: [{ id: 1 }], purchaseItems: [],
    lost: [] } });
  sandbox.window.currentPurchaseReturnData = { id: 7 };
  sandbox.window.expensesById = { 9: { id: 9 } };

  await X.doLogout();
  await tick();

  const cleared = [
    'expenseTitle', 'expenseAmount', 'expenseNotes',
    'editExpenseId', 'editExpenseTitle', 'editExpenseAmount',
    'editExpenseNotes', 'treasuryAmount', 'treasuryNotes',
    'shiftFrom', 'shiftTo', 'shiftCountedAmount', 'shiftUser',
    'purchaseSupplier', 'purchaseMedicineSearch',
    'purchaseMedicine', 'batchNumber', 'purchaseQuantity',
    'purchasePrice', 'purchaseSellingPrice', 'purchaseExpiry',
    'purchaseReturnPurchaseId', 'purchaseReturnRecent',
    'purchaseReturnReason', 'medName', 'medArabicName',
    'medCode', 'medSell', 'medStripsPerBox', 'medTabletsPerBox',
    'directorySearch', 'countMedicine', 'countBatch',
    'countOpened', 'countQuantity', 'countReason',
    'batchEditNumber', 'batchEditExpiry', 'supplierName',
    'supplierPhone', 'supplierEditNameInput', 'customerName',
    'customerPhone', 'customerSearch', 'requestCustomerName',
    'requestPhone', 'requestMedicineSearch',
    'requestMedicineName', 'requestNotes',
    'requestSearch', 'newUsername', 'newUserDisplayName',
    'newUserPassword', 'newUserPasswordConfirm',
    'resetPasswordInput', 'settingSecurityQuestion',
    'settingSecurityAnswer', 'settingSecurityCurrentPassword',
    'licenseKeyInput', 'licenseRenewalKey', 'loginPassword',
    'salesHistorySearch', 'salesHistoryFrom', 'salesHistoryTo',
    'search', 'purchaseHistorySearch', 'purchaseHistoryFrom',
    'purchaseHistoryTo', 'reportFrom', 'reportTo',
    'movementMedicine', 'auditUserFilter', 'auditActionFilter',
    'auditFrom', 'auditTo'
  ];
  cleared.forEach(id => {
    check('cleared ' + id, el(id).value === '',
      JSON.stringify(el(id).value));
  });
  check('expense category back to other',
    el('expenseCategory').value === 'أخرى');
  check('expense method back to cash',
    el('expensePaymentMethod').value === 'cash');
  check('edit expense category back to other',
    el('editExpenseCategory').value === 'أخرى');
  check('treasury direction back to in',
    el('treasuryDirection').value === 'in');
  check('purchase return method back to cash',
    el('purchaseReturnRefundMethod').value === 'cash');
  check('request quantity back to 1',
    el('requestQuantity').value === '1');
  check('request filter back to pending',
    el('requestStatusFilter').value === 'pending');
  check('sales history method back to all',
    el('salesHistoryMethod').value === 'all');
  check('yesterday range cleared',
    X.getSalesHistoryRange() === 'all');
  check('report period back to month',
    el('reportPeriod').value === 'month');
  check('edit expense modal hidden',
    el('editExpenseModal').classList.contains('hidden'));
  check('shortcuts overlay hidden',
    el('shortcutsOverlay').classList.contains('hidden'));
  check('purchase return details emptied',
    el('purchaseReturnDetails').children.length === 0);
  check('expenses list emptied',
    el('expensesList').children.length === 0);
  check('owner profit not left rendered',
    el('reportSales').textContent === '');
  check('restore reconciliation panel hidden and emptied',
    el('restoreReconciliationPanel').classList.contains('hidden') &&
    el('restoreReconciliationBody').textContent === '');
  check('home notices and shift status cleared',
    el('homeSetupNotice').classList.contains('hidden') &&
    el('homeLicenseNotice').classList.contains('hidden') &&
    el('shiftStatusLine').textContent === '');
  check('home drawer not left rendered',
    el('homeDrawerBalance').textContent === '—');
  check('editing medicine cleared',
    X.getEditingMedicineId() === null);
  check('editing batch cleared', X.getEditingBatch() === null);
  check('reset password target cleared',
    X.getResetPasswordUserId() === null);
  check('permissions editor cleared',
    X.getPermissionsEditorUser() === null);
  check('purchase return data cleared',
    sandbox.window.currentPurchaseReturnData === null);
  check('expenses cache cleared',
    Object.keys(sandbox.window.expensesById).length === 0);
  check('med min stock from saved default',
    el('medMinStock').value === '7', el('medMinStock').value);
  check('settings draft dropped for saved value',
    el('settingPharmacyName').value === 'صيدلية محفوظة');
  check('saved printer kept (machine setting)',
    el('settingReceiptPrinter').value === 'طابعة محفوظة');
  check('label paper kept (machine setting)',
    el('labelPaper').value === 'roll40');
  check('label size kept (machine setting)',
    el('labelSize').value === 'large');
  check('login username kept (owner decision)',
    el('loginUsername').value === 'owner');
  check('idle stash kept for its owner',
    !!(X.getStash()[1] && X.getStash()[1].items.length === 1));

  // ===== Enter بعد التبديل لا يحفظ شيئًا =====
  alerts = [];
  dispatch(el('treasuryAmount'), 'keydown', { key: 'Enter' });
  dispatch(el('treasuryNotes'), 'keydown', { key: 'Enter' });
  dispatch(el('purchaseQuantity'), 'keydown', { key: 'Enter' });
  await tick();
  check('Enter after switch saves no treasury draft',
    treasuryCalls.length === 0, JSON.stringify(treasuryCalls));
  check('Enter after switch adds no purchase line',
    X.getPurchaseCart().length === 0);

  // ===== كاشير يدخل ويخرج، ثم مالك: لا وراثة =====
  X.setCurrentUser({ id: 2, username: 'cashier', role: 'morning' });
  await X.doLogout();
  await tick();
  check('second switch still clean',
    el('expenseAmount').value === '' &&
    el('treasuryAmount').value === '' &&
    el('shiftCountedAmount').value === '');

  // ===== تقفيل بفترة الداخل واختياره هو =====
  X.setCurrentUser({
    id: 1, username: 'owner', role: 'owner',
    started_at: '2026-12-24T08:30:00'
  });
  el('shiftFrom').value = '2026-12-24T09:00';
  el('shiftCountedAmount').value = '4000';
  el('shiftUser').value = '2';
  await X.prepareShiftPanel();
  check('shift from is incoming session start',
    el('shiftFrom').value.startsWith('2026-12-24T08:30'),
    el('shiftFrom').value);
  check('shift counted cleared for incoming',
    el('shiftCountedAmount').value === '');
  check('shift user is incoming user',
    el('shiftUser').value === '1', el('shiftUser').value);

  // ===== تحذير سلة مشتريات 30 صنفًا =====
  const purchase30 = Array.from({ length: 30 }, (_, i) => ({
    medicineId: i + 1, medicineName: 'دواء ' + (i + 1),
    batchNumber: 'B' + i, expiryDate: '2028-01-01',
    quantity: 1, purchasePrice: 80, sellingPrice: 100
  }));
  X.setPurchaseCart(purchase30);
  X.setSaleItems([]);
  cartReports = [];
  X.renderPurchaseCart();
  check('cart report carries both carts',
    cartReports.length > 0 &&
    cartReports[cartReports.length - 1].purchase === 30 &&
    cartReports[cartReports.length - 1].sale === 0,
    JSON.stringify(cartReports));
  let exitPromise = X.confirmExit();
  check('confirm exit names purchase cart 30',
    el('exitConfirmDetail').textContent.includes('مشتريات') &&
    el('exitConfirmDetail').textContent.includes('30'),
    el('exitConfirmDetail').textContent);
  el('exitConfirmCancelBtn').click();
  check('cancel keeps purchase cart',
    (await exitPromise) === false &&
    X.getPurchaseCart().length === 30);
  exitPromise = X.confirmExit();
  el('exitConfirmOkBtn').click();
  check('confirm resolves true only on explicit ok',
    (await exitPromise) === true);

  // سلتان معًا في نفس الحوار
  X.setSaleItems([{ id: 1, name: 'دواء', price: 100,
    quantity: 1, unit: 'box' }]);
  cartReports = [];
  X.renderSaleItems();
  check('sale render reports purchase count too',
    cartReports[cartReports.length - 1].sale === 1 &&
    cartReports[cartReports.length - 1].purchase === 30,
    JSON.stringify(cartReports));
  exitPromise = X.confirmExit('home');
  const detail = el('exitConfirmDetail').textContent;
  check('home confirm names both carts',
    detail.includes('بيع') && detail.includes('مشتريات'),
    detail);
  el('exitConfirmCancelBtn').click();
  await exitPromise;

  console.log('phase108-ui: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
