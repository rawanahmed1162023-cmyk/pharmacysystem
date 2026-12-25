'use strict';

// المرحلة 116 (دفعة الإعدادات 1 و3): تدقيق
// المتغير فقط، فشل تحميل لا يدهس المحفوظ، طابعة غائبة لا
// تُمسح، فروق استعادة، واتساب مصري، حراري شراء، تصدير
// بلا مفاتيح ميتة. دفعة 2 (صلاحية الإعدادات) معلقة ولم
// تُمس. خادميًا على المعالجات الحقيقية، وواجهةً على
// دوال index.html الحقيقية مستخرجة في DOM وهمي.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML =
  fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks += 1;
  if (!condition) {
    failures += 1;
    console.log('FAIL: ' + name +
      (detail !== undefined ? ' :: ' + detail : ''));
  }
}

function extractFn(src, name) {
  const start = src.search(
    new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\('));
  if (start < 0) throw new Error('missing function ' + name);
  let depth = 0;
  let inStr = null;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (ch === '\\') i++;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') inStr = ch;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('unbalanced ' + name);
}

// ---------- خادم حقيقي (وضع تدريب) ----------
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase116-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(
  path.join(realUserData, 'training-mode.flag'), '1');

const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || tempDir,
    getVersion: () => '2.19.29-test',
    whenReady: () => ({
      then: (cb) => { whenReadyCallback = cb; }
    }),
    on: () => {},
    quit: () => {},
    exit: () => {},
    relaunch: () => {}
  },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {}
  },
  BrowserWindow: function () {
    this.on = () => {};
    this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {};
    this.focus = () => {};
    this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: {
    buildFromTemplate: (template) => template,
    setApplicationMenu: () => {}
  }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};

require(path.join(REPO, 'index.js'));
whenReadyCallback();

const Database = require('better-sqlite3');
const db = new Database(path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db'));
db.pragma('journal_mode = WAL');

async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return {
      success: false,
      message: String(error && error.message ? error.message : error)
    };
  }
}
const auditRows = () => db.prepare(
  "SELECT details FROM audit_log " +
  "WHERE action = 'settings_update' ORDER BY id").all()
  .map(r => r.details);
const setting = (key) => {
  const row = db.prepare(
    'SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
};

async function serverTests() {
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false, JSON.stringify(login));

  // خط أساس معروف
  await call('settings:update', {
    pharmacy_name: 'صيدلية النور',
    pharmacy_phone: '0401234567',
    whatsapp_number: '',
    receipt_printer: 'HP Laser',
    expiry_alert_days: '30',
    shift_discount_cap_percent: '5'
  });
  const baseAudits = auditRows().length;

  // 1) تغيير هاتف واحد فقط: سطر واحد بقيمته، بلا باقي المفاتيح
  const one = await call('settings:update', {
    pharmacy_name: 'صيدلية النور',
    pharmacy_phone: '0409998888',
    whatsapp_number: '',
    receipt_printer: 'HP Laser',
    expiry_alert_days: '30',
    shift_discount_cap_percent: '5'
  });
  check('phone-only save ok', one.success !== false,
    JSON.stringify(one));
  let rows = auditRows();
  check('one audit line for one change',
    rows.length === baseAudits + 1, rows.join(' | '));
  const line = rows[rows.length - 1] || '';
  check('audit names phone old-new arabic',
    line.includes('رقم التليفون: 0401234567 ← 0409998888'), line);
  check('audit omits unchanged name/printer/expiry',
    !line.includes('اسم الصيدلية') &&
    !line.includes('طابعة') && !line.includes('صلاحية'), line);
  check('audit has no english keys',
    !/[A-Za-z]+_[A-Za-z_]+/.test(line), line);

  // حفظ بلا أي تغيير: بلا سطر ضجيج
  await call('settings:update', {
    pharmacy_name: 'صيدلية النور',
    pharmacy_phone: '0409998888',
    whatsapp_number: '',
    receipt_printer: 'HP Laser',
    expiry_alert_days: '30',
    shift_discount_cap_percent: '5'
  });
  check('no-change save writes no audit',
    auditRows().length === baseAudits + 1);

  // 5) واتساب: دولة+صفر مرفوض، محلي ودولي مقبولان
  const bad = await call('settings:update', {
    whatsapp_number: '+20 01012345678'
  });
  check('whatsapp +20 010 rejected server',
    bad.success === false &&
    bad.message.includes('من غير صفر بعد 20'), bad.message);
  check('rejected whatsapp not stored',
    setting('whatsapp_number') === '' ||
    setting('whatsapp_number') === null,
    setting('whatsapp_number'));
  for (const badNumber of [
    '010123456789', '01312345678', '+20 1312345678', 'abc'
  ]) {
    const r = await call('settings:update', {
      whatsapp_number: badNumber
    });
    check('whatsapp rejected ' + badNumber,
      r.success === false, JSON.stringify(r));
  }
  const local = await call('settings:update', {
    whatsapp_number: '01012345678'
  });
  check('whatsapp local accepted canonical stored',
    local.success !== false &&
    setting('whatsapp_number') === '201012345678',
    setting('whatsapp_number'));
  const beforeIntl = auditRows().length;
  const intl = await call('settings:update', {
    whatsapp_number: '+201012345678'
  });
  check('whatsapp intl same number accepted no audit noise',
    intl.success !== false &&
    auditRows().length === beforeIntl);
  const other = await call('settings:update', {
    whatsapp_number: '0111 234-5678'
  });
  rows = auditRows();
  check('whatsapp change audited old-new',
    other.success !== false &&
    rows[rows.length - 1].includes(
      'رقم واتساب: 201012345678 ← 201112345678'),
    rows[rows.length - 1]);

  // أرقام عربية عددية خادميًا (راكب): ٤٥ تصبح 45، و٣٠=30
  await call('settings:update', { expiry_alert_days: '٣٠' });
  check('arabic digits equal value no audit',
    auditRows().length === beforeIntl + 1);
  await call('settings:update', { expiry_alert_days: '٤٥' });
  rows = auditRows();
  check('arabic digits stored normalized + audited',
    setting('expiry_alert_days') === '45' &&
    rows[rows.length - 1].includes('30 ← 45'),
    rows[rows.length - 1]);

  // خطأ مدى عربي لا يسمي مفتاحًا إنجليزيًا
  const range = await call('settings:update', {
    expiry_alert_days: '99999'
  });
  check('range error arabic no english key',
    range.success === false &&
    range.message.includes('3650') &&
    !/[A-Za-z]+_[A-Za-z_]+/.test(range.message), range.message);
  const unknown = await call('settings:update', {
    bogus_key: '1'
  });
  check('unknown key error no english key name',
    unknown.success === false &&
    !unknown.message.includes('bogus_key'), unknown.message);

  // 8) تصدير بلا مفاتيح ميتة على دوال التصدير الحقيقية،
  // والمفتاحان باقيان في القاعدة
  db.prepare(
    'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    .run('shift_return_limit', '500');
  db.prepare(
    'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    .run('backup_reminder', '1');
  const exportSrc = [
    'const SETTINGS_KEYS = ' + JSON.stringify(
      [...INDEX_JS.match(
        /const SETTINGS_KEYS = \[([\s\S]*?)\];/)[1]
        .matchAll(/'([a-z_]+)'/g)].map(m => m[1])) + ';',
    INDEX_JS.slice(
      INDEX_JS.indexOf('const DEAD_SETTINGS_KEYS'),
      INDEX_JS.indexOf('// تصنيف صريح لكل مفتاح')),
    'const EXPORT_TABLES = ' + JSON.stringify(
      [...INDEX_JS.match(
        /const EXPORT_TABLES = \[([\s\S]*?)\];/)[1]
        .matchAll(/'([a-z_]+)'/g)].map(m => m[1])) + ';',
    extractFn(INDEX_JS, 'lastPositivePurchasePrices'),
    extractFn(INDEX_JS, 'exportRowValues'),
    extractFn(INDEX_JS, 'exportTableRows'),
    extractFn(INDEX_JS, 'exportColumns'),
    extractFn(INDEX_JS, 'collectExportTables'),
    'return collectExportTables;'
  ].join('\n');
  const collectExportTables = new Function(exportSrc)();
  const tables = collectExportTables(db);
  const settingsTable = tables.find(t => t.name === 'settings');
  const keyIdx = settingsTable.columns.indexOf('key');
  const exportedKeys = settingsTable.rows.map(r => r[keyIdx]);
  check('export excludes dead keys',
    !exportedKeys.includes('shift_return_limit') &&
    !exportedKeys.includes('backup_reminder'),
    exportedKeys.join(','));
  check('export keeps live settings',
    exportedKeys.includes('whatsapp_number') &&
    exportedKeys.includes('expiry_alert_days'),
    exportedKeys.join(','));
  check('dead keys remain in database',
    setting('shift_return_limit') === '500' &&
    setting('backup_reminder') === '1');

  // 4) فروق استعادة على الدالة الحقيقية: سقف 5←20 وواتساب
  const restoreLines = new Function([
    extractFn(INDEX_JS, 'normalizeArabicDigits'),
    extractFn(INDEX_JS, 'normalizeStoredWhatsApp'),
    extractFn(INDEX_JS, 'canonicalEgyptianWhatsApp'),
    extractFn(INDEX_JS, 'restoreSettingsLines'),
    'return restoreSettingsLines;'
  ].join('\n'))();
  const diff = restoreLines(
    { shift_discount_cap_percent: '5',
      whatsapp_number: '01012345678',
      receipt_printer: 'HP Laser',
      expiry_alert_days: '30',
      pharmacy_name: 'صيدلية النور',
      pharmacy_phone: '0409998888' },
    { shift_discount_cap_percent: '20',
      whatsapp_number: '01112345678',
      receipt_printer: 'HP Laser',
      expiry_alert_days: '30',
      pharmacy_name: 'صيدلية النور',
      pharmacy_phone: '0409998888' });
  check('restore diff cap 5 to 20',
    diff.some(l => l.includes('سقف خصم الوردية') &&
      l.includes('5٪ ← الراجع مع النسخة 20٪')),
    diff.join(' | '));
  check('restore diff whatsapp',
    diff.some(l => l.includes('رقم واتساب') &&
      l.includes('201012345678') &&
      l.includes('201112345678')), diff.join(' | '));
  check('restore diff only changed (2 lines)',
    diff.length === 2, diff.join(' | '));
  const same = restoreLines(
    { shift_discount_cap_percent: '05',
      whatsapp_number: '01012345678',
      receipt_printer: 'HP', expiry_alert_days: '30',
      pharmacy_name: 'أ', pharmacy_phone: '1' },
    { shift_discount_cap_percent: '5',
      whatsapp_number: '+201012345678',
      receipt_printer: 'HP', expiry_alert_days: '030',
      pharmacy_name: 'أ', pharmacy_phone: '1' });
  check('restore no diff no noise', same.length === 0,
    same.join(' | '));
}

// ---------- واجهة حقيقية في DOM وهمي ----------
class FakeEl {
  constructor(tag) {
    this.tagName = tag || 'div';
    this.value = '';
    this.textContent = '';
    this.checked = false;
    this.disabled = false;
    this.options = [];
    this.children = [];
    this.style = {};
    this.dataset = {};
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        if (force) classes.add(c); else classes.delete(c);
      }
    };
  }
  set innerHTML(v) {
    if (v === '') { this.options = []; this.children = []; }
    this._html = v;
  }
  get innerHTML() { return this._html || ''; }
  appendChild(child) {
    this.children.push(child);
    if (child.tagName === 'option') this.options.push(child);
    return child;
  }
  replaceChildren() { this.children = []; }
  querySelectorAll() { return []; }
  focus() {}
  select() {}
}

async function uiTests() {
  const ids = [
    'settingPharmacyName', 'settingPharmacyAddress',
    'settingPharmacyPhone', 'settingWhatsAppNumber',
    'settingLogoText', 'settingReceiptFooter',
    'settingReceiptPrinter', 'settingLowStockDefault',
    'settingExpiryAlertDays', 'settingShiftDiscountCap',
    'settingOwnerDiscountWarn', 'settingBackupReminder',
    'settingWalletNumber', 'settingInstapayNumber',
    'saveSettingsBtn', 'refreshPrinterBtn', 'settingsRetryBtn',
    'settingsMessage', 'printerMissingNote', 'medMinStock',
    'printWhatsAppBlock', 'printWhatsAppQr',
    'restoreReconciliationPanel', 'restoreReconciliationBody',
    'invoicePrint', 'purchasePrint'
  ];
  const els = {};
  ids.forEach(id => {
    els[id] = new FakeEl(
      id === 'settingReceiptPrinter' ? 'select' : 'div');
  });
  els.settingsRetryBtn.classList.add('hidden');
  const noneOpt = new FakeEl('option');
  noneOpt.value = '';
  els.settingReceiptPrinter.appendChild(noneOpt);

  let apiImpl = {};
  let qrUrl = null;
  const sandbox = {
    console,
    document: {
      getElementById: (id) => els[id] || null,
      createElement: (tag) => new FakeEl(tag),
      body: new FakeEl('body'),
      activeElement: null
    },
    api: new Proxy({}, {
      get: (_, prop) => apiImpl[prop]
    }),
    qrcode: () => ({
      addData: (url) => { qrUrl = url; },
      make: () => {},
      createSvgTag: () => '<svg></svg>'
    }),
    alert: () => {},
    confirm: () => false,
    window: { print: () => {} },
    refreshFirstRunGuide: () => {},
    refreshHomeNotices: () => {},
    syncMedMinStockDefault: () => {},
    refreshPrintPreview: async () => true,
    measureThermalHeightMicrons: () => 100000,
    logActualPrint: async () => {},
    hidePrintSection: () => {},
    setPrintPageStyle: () => {},
    formatLocalDateTime: (v) => String(v),
    editingMedicineId: null
  };
  sandbox.window.print = () => {};
  const ctx = vm.createContext(sandbox);
  const prelude = `
    var SETTINGS_UI_DEFAULTS = {
      pharmacy_name: '', pharmacy_address: '',
      pharmacy_phone: '', pharmacy_logo_text: '',
      receipt_footer: '', low_stock_default: '',
      expiry_alert_days: '30',
      shift_discount_cap_percent: '5',
      owner_discount_warn_percent: '25',
      shift_return_limit: '500', backup_reminder: '1',
      receipt_printer: '', whatsapp_number: '',
      wallet_number: '', instapay_number: '',
      first_run_guide_state: 'done'
    };
    var appSettings = { ...SETTINGS_UI_DEFAULTS };
    var settingsLoaded = false;
    var settingsLoadFailed = false;
    var settingsLoading = false;
    var settingsSaving = false;
    var settingsPrinterChoiceTouched = false;
    var settingsPrinterListLoaded = false;
    var SETTINGS_FIELD_IDS = [
      'settingPharmacyName', 'settingPharmacyAddress',
      'settingPharmacyPhone', 'settingWhatsAppNumber',
      'settingLogoText', 'settingReceiptFooter',
      'settingReceiptPrinter', 'settingLowStockDefault',
      'settingExpiryAlertDays', 'settingShiftDiscountCap',
      'settingOwnerDiscountWarn', 'settingBackupReminder',
      'settingWalletNumber', 'settingInstapayNumber'
    ];
    var receiptPrintInFlight = false;
    var printActionInFlight = false;
    var printContext = { kind: 'purchase', id: 7 };
    var currentUserInfo = { role: 'owner' };
    var trainingModeActive = false;
  `;
  const fns = [
    'normalizeArabic', 'normalizePhoneForSearch',
    'confirmCustomerPhoneFormat', 'formatMoney',
    'setSettingsFormDisabled', 'clearSettingsSavedMessage',
    'settingsPrinterChoiceChanged', 'ensurePrinterOption',
    'fillSettingsForm', 'savedPrinterMissing',
    'refreshPrinterList', 'safeSettingInteger',
    'loadAppSettings', 'expiryAlertDays',
    'savePharmacySettings', 'normalizeWhatsAppNumber',
    'renderInvoiceWhatsAppQr', 'setPrintButtonsBusy',
    'printReceiptDirect',
    'printReceiptDirectInner', 'refreshRestoreReconciliation'
  ].map(name => extractFn(INDEX_HTML, name)).join('\n');
  vm.runInContext(prelude + fns, ctx);
  const run = (code) => vm.runInContext(code, ctx);
  const tick = () => new Promise(r => setImmediate(r));

  const savedSettings = {
    pharmacy_name: 'صيدلية النور', pharmacy_address: '',
    pharmacy_phone: '0401234567', pharmacy_logo_text: '',
    receipt_footer: '', low_stock_default: '',
    expiry_alert_days: '30', shift_discount_cap_percent: '5',
    owner_discount_warn_percent: '25', backup_reminder: '1',
    receipt_printer: 'HP Laser',
    whatsapp_number: '201012345678',
    wallet_number: '01011611611',
    instapay_number: 'pharmacy116@instapay',
    first_run_guide_state: 'done'
  };

  // 3) طابعة محفوظة غائبة: خيار ظاهر موسوم، وحفظ هاتف لا يمسحها
  apiImpl = {
    getSettings: async () => ({ ...savedSettings }),
    listPrinters: async () => [
      { name: 'Other Printer', displayName: 'Other Printer',
        isDefault: true }
    ],
    updateSettings: async (payload) => {
      sandbox.__payload = payload;
      return { ...savedSettings, ...payload };
    }
  };
  await run('loadAppSettings()');
  await tick(); await tick();
  const sel = els.settingReceiptPrinter;
  check('missing saved printer option visible marked',
    sel.value === 'HP Laser' &&
    sel.options.some(o => o.value === 'HP Laser' &&
      o.textContent.includes('مش موجودة دلوقتي')),
    sel.options.map(o => o.value + '=' + o.textContent).join('|'));
  els.settingPharmacyPhone.value = '0409998888';
  await run('savePharmacySettings()');
  await tick();
  check('phone save keeps missing printer',
    sandbox.__payload &&
    sandbox.__payload.receipt_printer === 'HP Laser' &&
    sandbox.__payload.pharmacy_phone === '0409998888',
    JSON.stringify(sandbox.__payload));
  check('saved message shown',
    els.settingsMessage.textContent.startsWith('تم حفظ'));
  run('clearSettingsSavedMessage()');
  check('first edit clears saved message',
    els.settingsMessage.textContent === '');

  // 2) فشل تحميل: يبقي المحفوظ، يعطل الحفظ، رسالة وإعادة
  apiImpl.getSettings = async () => { throw new Error('boom'); };
  let updateCalls = 0;
  apiImpl.updateSettings = async () => { updateCalls++; };
  await run('loadAppSettings()');
  check('load failure keeps effective settings',
    run('appSettings.pharmacy_name') === 'صيدلية النور' &&
    run('appSettings.receipt_printer') === 'HP Laser' &&
    run('appSettings.shift_discount_cap_percent') === '5');
  check('load failure disables save+fields, retry visible',
    els.saveSettingsBtn.disabled === true &&
    els.settingPharmacyName.disabled === true &&
    !els.settingsRetryBtn.classList.contains('hidden') &&
    els.settingsMessage.textContent.includes('تعذر تحميل الإعدادات'),
    els.settingsMessage.textContent);
  await run('savePharmacySettings()');
  check('save blocked while load failed', updateCalls === 0);

  // إعادة محاولة ناجحة تفتح الحفظ
  apiImpl.getSettings = async () => ({ ...savedSettings });
  await run('loadAppSettings()');
  await tick(); await tick();
  check('retry success re-enables save',
    els.saveSettingsBtn.disabled === false &&
    els.settingsRetryBtn.classList.contains('hidden'));

  // حفظ قبل وصول قائمة الطابعات لا يمسح المحفوظة
  let resolvePrinters;
  apiImpl.listPrinters = () =>
    new Promise(r => { resolvePrinters = r; });
  run('settingsPrinterListLoaded = false; fillSettingsForm()');
  check('printer value present before list arrives',
    sel.value === 'HP Laser', sel.value);
  apiImpl.updateSettings = async (payload) => {
    sandbox.__payload = payload;
    return { ...savedSettings, ...payload };
  };
  els.settingPharmacyPhone.value = '0401112222';
  await run('savePharmacySettings()');
  check('save before printer list keeps printer',
    sandbox.__payload.receipt_printer === 'HP Laser',
    JSON.stringify(sandbox.__payload));
  resolvePrinters([]);
  await tick(); await tick();

  // تحديث القائمة لا يلغي اختيارًا جديدًا غير محفوظ (ولو فارغًا)
  apiImpl.listPrinters = async () => [
    { name: 'Printer A', displayName: 'Printer A',
      isDefault: false },
    { name: 'Printer B', displayName: 'Printer B',
      isDefault: false }
  ];
  await run('refreshPrinterList()');
  sel.value = 'Printer B';
  run('settingsPrinterChoiceChanged()');
  apiImpl.listPrinters = async () => [
    { name: 'Printer A', displayName: 'Printer A',
      isDefault: false }
  ];
  await run('refreshPrinterList()');
  check('refresh keeps unsaved printer choice',
    sel.value === 'Printer B', sel.value);
  sel.value = '';
  run('settingsPrinterChoiceChanged()');
  await run('refreshPrinterList()');
  check('refresh keeps explicit empty choice',
    sel.value === '', sel.value);

  // تعطيل أثناء الإرسال
  run('fillSettingsForm()');
  await tick(); await tick();
  let resolveSave;
  apiImpl.updateSettings = (payload) =>
    new Promise(r => {
      resolveSave = () => r({ ...savedSettings, ...payload });
    });
  const saving = run('savePharmacySettings()');
  await tick();
  check('fields+save disabled while sending',
    els.saveSettingsBtn.disabled === true &&
    els.settingPharmacyName.disabled === true);
  resolveSave();
  await saving;
  check('re-enabled after send',
    els.saveSettingsBtn.disabled === false);

  // 5) واتساب واجهة + QR من الصيغة الدولية
  check('ui whatsapp rejects +20 010',
    run("normalizeWhatsAppNumber('+20 01012345678')") === '');
  check('ui whatsapp accepts local',
    run("normalizeWhatsAppNumber('01012345678')") ===
      '201012345678');
  check('ui whatsapp accepts intl',
    run("normalizeWhatsAppNumber('+201012345678')") ===
      '201012345678');
  run("appSettings.whatsapp_number = '01012345678';" +
      'renderInvoiceWhatsAppQr()');
  check('qr url international correct',
    qrUrl && qrUrl.startsWith('https://wa.me/201012345678?'),
    qrUrl);

  // 6) سقف قراءة الفاسد
  run("appSettings.expiry_alert_days = '99999'");
  check('ui expiry 99999 falls back 30',
    run('expiryAlertDays()') === 30);
  run("appSettings.expiry_alert_days = '0'");
  check('ui expiry 0 stays 0', run('expiryAlertDays()') === 0);
  check('ui owner warn 250 falls back 25',
    run("safeSettingInteger('250', 0, 100, 25)") === 25);

  // فحص مدى واجهة برسالة عربية
  run('fillSettingsForm()');
  await tick(); await tick();
  els.settingExpiryAlertDays.value = '99999';
  let rangeUpdateCalls = 0;
  apiImpl.updateSettings = async () => { rangeUpdateCalls++; };
  await run('savePharmacySettings()');
  check('ui range check blocks 99999 arabic',
    rangeUpdateCalls === 0 &&
    els.settingsMessage.textContent.includes('3650') &&
    !/[A-Za-z]+_[A-Za-z_]+/.test(
      els.settingsMessage.textContent),
    els.settingsMessage.textContent);

  // 7) حراري شراء للطابعة المختارة
  check('purchase thermal button direct',
    INDEX_HTML.includes(
      "printReceiptDirect('purchasePrint')"));
  run("appSettings.receipt_printer = 'HP Laser'");
  let printedTo = null;
  apiImpl.printDirect = async (printer) => {
    printedTo = printer;
    return { success: true };
  };
  await run("printReceiptDirect('purchasePrint')");
  check('purchase thermal prints to chosen printer',
    printedTo === 'HP Laser', printedTo);

  // 4) مصالحة تذكر فروق الإعدادات
  apiImpl.getRestoreReconciliation = async () => ({
    source_file: 'backup.db',
    candidate: {
      pharmacy_name: 'صيدلية النور',
      latest_activity_at: null,
      settings: {
        shift_discount_cap_percent: '20',
        whatsapp_number: '201112345678',
        receipt_printer: 'HP Laser',
        expiry_alert_days: '30',
        pharmacy_name: 'صيدلية النور',
        pharmacy_phone: '0401234567'
      },
      financial: { users: [] }
    },
    current: {
      pharmacy_name: 'صيدلية النور',
      settings: {
        shift_discount_cap_percent: '5',
        whatsapp_number: '201012345678',
    wallet_number: '01011611611',
    instapay_number: 'pharmacy116@instapay',
        receipt_printer: 'HP Laser',
        expiry_alert_days: '30',
        pharmacy_name: 'صيدلية النور',
        pharmacy_phone: '0401234567'
      },
      financial: { last_sale_id: 0 }
    }
  });
  await run('refreshRestoreReconciliation()');
  const bodyText = els.restoreReconciliationBody.children
    .map(c => c.textContent).join('\n');
  check('reconciliation shows cap diff 5 to 20',
    bodyText.includes('سقف خصم الوردية') &&
    bodyText.includes('5٪') && bodyText.includes('20٪'),
    bodyText);
  check('reconciliation shows whatsapp diff',
    bodyText.includes('رقم واتساب') &&
    bodyText.includes('201112345678'), bodyText);
}

(async () => {
  await serverTests();
  await uiTests();
  console.log('phase116-node: ' +
    (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
