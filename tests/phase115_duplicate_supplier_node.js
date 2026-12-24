'use strict';

// المرحلة 115 (2.19.29): تحذير المورد مكرر الاسم
// (جزء المحاسبين 5) على المعالجات الحقيقية.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const REPO = path.resolve(__dirname, '..');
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
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}
function rejected(name, result, needle) {
  check(name, result && result.success === false &&
    (!needle || String(result.message).includes(needle)),
    JSON.stringify(result));
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase115-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(
  path.join(realUserData, 'training-mode.flag'), '1'
);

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
  appData, 'pharmacysystem-training', 'pharmacy.db'
));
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
function one(sql, ...params) {
  return db.prepare(sql).get(...params);
}
function cashboxNet() {
  return one(
    "SELECT COALESCE(SUM(CASE WHEN direction='in' " +
    'THEN amount ELSE -amount END), 0) AS net ' +
    'FROM cashbox_transactions'
  ).net;
}
function stock(medicineId) {
  return one(
    'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
    'WHERE medicine_id=?', medicineId
  ).q;
}


async function main() {
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false, JSON.stringify(login));
  const count = (name) => one(
    'SELECT COUNT(*) AS c FROM suppliers WHERE name=?', name).c;

  const seeded = one('SELECT COUNT(*) AS c FROM suppliers').c;
  const first = await call('suppliers:add', {
    name: 'شركة النور للأدوية', phone: '01001234567',
    attempt_key: 'p115-sup-1'
  });
  check('first supplier added', first.success === true,
    JSON.stringify(first));

  // نفس الاسم بمسافات زائدة: تحذير يسمي الموجود بهاتفه، لا تسجيل
  const dup = await call('suppliers:add', {
    name: '  شركة   النور للأدوية ', phone: '01119876543',
    attempt_key: 'p115-sup-2'
  });
  rejected('duplicate name warns', dup, 'DUPLICATE_SUPPLIER_CONFIRM');
  check('warning names existing phone',
    String(dup.message).includes('01001234567'), dup.message);
  check('nothing recorded on warning',
    count('شركة النور للأدوية') === 1);

  // رفض التأكيد = لا شيء؛ ثم تأكيد بنفس المفتاح يضيف مرة واحدة
  const confirmed = await call('suppliers:add', {
    name: '  شركة   النور للأدوية ', phone: '01119876543',
    confirmDuplicateSupplier: true,
    attempt_key: 'p115-sup-2'
  });
  check('confirmed duplicate added', confirmed.success === true,
    JSON.stringify(confirmed));
  check('two suppliers same name after confirm',
    one('SELECT COUNT(*) AS c FROM suppliers').c === seeded + 2);

  // إعادة الإدخال بعد قطع بلا علم تأكيد وبنفس المفتاح: النتيجة
  // الأولى، لا مورد ثالث (العلم خارج هوية المحاولة)
  const retry = await call('suppliers:add', {
    name: '  شركة   النور للأدوية ', phone: '01119876543',
    attempt_key: 'p115-sup-2'
  });
  check('retry without flag returns first result',
    retry.success === true && retry.id === confirmed.id,
    JSON.stringify(retry));
  check('retry adds nothing',
    one('SELECT COUNT(*) AS c FROM suppliers').c === seeded + 2);

  // اسم مختلف فعلًا يمر بلا تحذير
  const other = await call('suppliers:add', {
    name: 'شركة الشفاء', phone: '01005550000',
    attempt_key: 'p115-sup-3'
  });
  check('different name no warning', other.success === true,
    JSON.stringify(other));

  // إعادة تسمية الشفاء لاسم النور: تحذير، والاسم لا يتغير
  const rename = await call('suppliers:update', {
    id: other.id, name: 'شركة النور للأدوية',
    phone: '01005550000'
  });
  rejected('rename to duplicate warns', rename,
    'DUPLICATE_SUPPLIER_CONFIRM');
  check('name unchanged after warning',
    one('SELECT name FROM suppliers WHERE id=?', other.id).name
      === 'شركة الشفاء');
  const renameOk = await call('suppliers:update', {
    id: other.id, name: 'شركة النور للأدوية',
    phone: '01005550000', confirmDuplicateSupplier: true
  });
  check('confirmed rename saved', renameOk.success === true,
    JSON.stringify(renameOk));

  // تعديل هاتف فقط بنفس الاسم لا يحذر (هو نفسه)
  const phoneOnly = await call('suppliers:update', {
    id: first.id, name: 'شركة النور للأدوية', phone: '01009998888'
  });
  check('same supplier edit no warning',
    phoneOnly.success === true, JSON.stringify(phoneOnly));

  // تشكيل/تطويل لا يصنع اسمًا جديدًا
  const tatweel = await call('suppliers:add', {
    name: 'شركة النــور للأدوية', phone: '01007776666',
    attempt_key: 'p115-sup-4'
  });
  rejected('tatweel variant warns', tatweel,
    'DUPLICATE_SUPPLIER_CONFIRM');

  // تدقيق الإضافة موجود للثلاثة المسجلين فقط
  check('audit rows for recorded adds',
    one("SELECT COUNT(*) AS c FROM audit_log " +
      "WHERE action='supplier_add'").c === 3);

  console.log('phase115 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
