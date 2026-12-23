'use strict';

// المرحلة 79 (2.19.10): جزآ المحاسبين 4 و6 فقط.
// 4: رفض أكثر من خانتين عشريتين بلا تقريب صامت في سعر
// الشراء والمدفوع الآن ودفعة المورد وكل مدخل مالي بنفس
// الجذر (مصروف/حركة يدوية/دفعة عميل/معدود تقفيل/سعر شراء
// مستورد). مثال المحاسب 200×10.005 (شاشة 2001 ومخزن 2002)
// وأرقام مستقلة: 37×4.57=169.09، مدفوع 100 ومستحق 69.09.
// 6: مصروفات الشهر بالتوقيت المحلي (77 أول الشهر محليًا +
// 100 + 55 آخره = 232؛ 44 شهر سابق و33 شهر تالٍ خارجان)،
// وسطر بلا تكلفة يعرض الصافي المطروح: بيع 12×85=1020
// بخصم 255 ومرتجع 3 بمبلغ 191.25 فالصافي 573.75 لا الخام.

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

// --- خادم حقيقي ---
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase81-'));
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
    getVersion: () => '2.19.12-test',
    whenReady: () => ({
      then: (cb) => { whenReadyCallback = cb; }
    }),
    on: () => {}, quit: () => {}, exit: () => {},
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
function rejectedWithDecimals(name, result) {
  check(name, result && result.success === false &&
    String(result.message || '').includes('خانتين عشريتين'),
    JSON.stringify(result));
}


async function main() {
  db.exec(
    'DELETE FROM expense_movements; DELETE FROM expenses; ' +
    'DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;'
  );
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false, JSON.stringify(login));
  const profit = async () => call('reports:getProfit', 'all');
  const shift = async () => call('reports:shiftSummary', {
    from: new Date(Date.now() - 86400000).toISOString(),
    to: new Date(Date.now() + 60000).toISOString()
  });
  const base = await shift();

  // إيجار 5000 إنستا باي: الدرج لا يتحرك، الربح والتسوية يتحركان
  const rent = await call('expenses:add', {
    title: 'إيجار', amount: 5000, category: 'إيجار',
    notes: '', payment_method: 'instapay',
    attempt_key: 'p81-rent'
  });
  check('rent instapay ok', rent.success === true, JSON.stringify(rent));
  eq('drawer untouched by instapay rent', cashboxNet(), 0);
  eq('profit expenses include instapay rent',
    (await profit()).total_expenses, 5000);
  let s = await shift();
  eq('shift instapay settlement -5000', s.instapay_total - base.instapay_total, -5000);
  eq('day instapay -5000', s.day_instapay_total - base.day_instapay_total, -5000);
  eq('expense instapay field', s.expense_instapay_total, 5000);

  // إعادة نفس المحاولة لا تكرر
  const rentRetry = await call('expenses:add', {
    title: 'إيجار', amount: 5000, category: 'إيجار',
    notes: '', payment_method: 'instapay',
    attempt_key: 'p81-rent'
  });
  check('retry same id', rentRetry.id === rent.id,
    JSON.stringify(rentRetry));
  eq('profit still 5000 after retry',
    (await profit()).total_expenses, 5000);

  // كاش افتراضي 300 ينقص الدرج
  const cashExp = await call('expenses:add', {
    title: 'أكياس', amount: 300, category: 'أخرى',
    notes: '', attempt_key: 'p81-cash'
  });
  check('cash default ok', cashExp.success === true,
    JSON.stringify(cashExp));
  eq('drawer -300', cashboxNet(), -300);
  eq('profit expenses 5300', (await profit()).total_expenses, 5300);
  const listed = await call('expenses:getAll');
  check('stored methods listed',
    listed.some(e => e.id === rent.id &&
      e.payment_method === 'instapay') &&
    listed.some(e => e.id === cashExp.id &&
      e.payment_method === 'cash'), JSON.stringify(listed));

  // وسيلة وهمية تترفض بلا أثر
  const fake = await call('expenses:add', {
    title: 'وهمي', amount: 100, category: 'أخرى',
    notes: '', payment_method: 'constructor',
    attempt_key: 'p81-fake'
  });
  check('fake method rejected', fake.success === false,
    JSON.stringify(fake));
  eq('drawer unchanged after fake', cashboxNet(), -300);
  eq('profit unchanged after fake',
    (await profit()).total_expenses, 5300);

  // تعديل الإيجار لكاش: الدرج ينقص 5000 والتسوية تتصفر
  const toCash = await call('expenses:update', {
    id: rent.id, title: 'إيجار', amount: 5000,
    category: 'إيجار', notes: '', payment_method: 'cash'
  });
  check('update to cash ok', toCash.success === true,
    JSON.stringify(toCash));
  eq('drawer -5300', cashboxNet(), -5300);
  s = await shift();
  eq('instapay settlement back to base', s.instapay_total - base.instapay_total, 0);
  eq('profit still 5300', (await profit()).total_expenses, 5300);

  // رجوعه إنستا باي بمبلغ 4500
  const back = await call('expenses:update', {
    id: rent.id, title: 'إيجار', amount: 4500,
    category: 'إيجار', notes: '', payment_method: 'instapay'
  });
  check('update back instapay ok', back.success === true,
    JSON.stringify(back));
  eq('drawer back -300', cashboxNet(), -300);
  eq('profit expenses 4800', (await profit()).total_expenses, 4800);
  s = await shift();
  eq('instapay settlement -4500', s.instapay_total - base.instapay_total, -4500);

  // حذف غير النقدي يعكسه من وسيلته بلا درج
  const del = await call('expenses:delete', rent.id);
  check('delete instapay ok', del.success === true,
    JSON.stringify(del));
  eq('drawer still -300 after delete', cashboxNet(), -300);
  eq('profit expenses 300 after delete',
    (await profit()).total_expenses, 300);
  s = await shift();
  eq('instapay settlement base after delete', s.instapay_total - base.instapay_total, 0);

  // فيزا 200 ثم تعديل مبلغها 250 بنفس الوسيلة
  const card = await call('expenses:add', {
    title: 'صيانة', amount: 200, category: 'صيانة',
    notes: '', payment_method: 'card', attempt_key: 'p81-card'
  });
  const cardUp = await call('expenses:update', {
    id: card.id, title: 'صيانة', amount: 250,
    category: 'صيانة', notes: '', payment_method: 'card'
  });
  check('card expense + update ok',
    card.success === true && cardUp.success === true,
    JSON.stringify([card, cardUp]));
  eq('drawer still -300', cashboxNet(), -300);
  eq('profit expenses 550', (await profit()).total_expenses, 550);
  s = await shift();
  eq('card settlement -250', s.card_total - base.card_total, -250);
  eq('day card -250', s.day_card_total - base.day_card_total, -250);

  // تعديل بوسيلة فارغة يحتفظ بالقديمة ولا يحرّك الدرج
  const emptyMethod = await call('expenses:update', {
    id: card.id, title: 'صيانة', amount: 250,
    category: 'صيانة', notes: '', payment_method: ''
  });
  check('empty method update ok', emptyMethod.success === true,
    JSON.stringify(emptyMethod));
  eq('drawer unchanged empty method', cashboxNet(), -300);
  const afterEmpty = await call('expenses:getAll');
  check('method preserved after empty',
    afterEmpty.some(e => e.id === card.id &&
      e.payment_method === 'card'), JSON.stringify(afterEmpty));

  console.log('phase81 node: ' + (checks - failures) +
    '/' + checks);
  process.exit(failures ? 1 : 0);
}
main().catch(error => {
  console.error(error);
  process.exit(1);
});
