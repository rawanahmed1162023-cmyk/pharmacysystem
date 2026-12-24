'use strict';
// المرحلة 128: فلوس الموظفين 1 و3 — رحلة أرقام الوصفة
// على المعالجات الحقيقية. دفعة 2 ممسوكة ولا تُختبر كمنفذة.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase128-'));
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
    getVersion: () => '2.19.30-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {}; this.focus = () => {};
    this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} }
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
    return { success: false, message: String(error.message || error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
function cashboxNet() {
  return one(
    "SELECT COALESCE(SUM(CASE WHEN direction='in' " +
    'THEN amount ELSE -amount END), 0) AS net ' +
    'FROM cashbox_transactions').net;
}

async function main() {
  db.exec('DELETE FROM expense_movements; DELETE FROM expenses; ' +
    'DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;');
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  const profit = async () => call('reports:getProfit', 'all');
  const shift = async () => call('reports:shiftSummary', {
    from: new Date(Date.now() - 86400000).toISOString(),
    to: new Date(Date.now() + 60000).toISOString()
  });

  const opening = await call('treasury:addManual', {
    direction: 'in', amount: 30000, notes: 'رصيد افتتاحي',
    attempt_key: 'p128-opening'
  });
  check('opening 30000', opening.success === true, JSON.stringify(opening));
  eq('drawer opening', cashboxNet(), 30000);
  eq('opening not expense', (await profit()).total_expenses, 0);
  const baseProfit = (await profit()).net_profit;

  // سلفة 1,500 مصروف مرتبات لحظة خروجها.
  const advance = await call('expenses:add', {
    title: 'سلفة أحمد الموظف — يناير', amount: 1500,
    category: 'مرتبات', notes: 'سلفة شهر يناير',
    payment_method: 'cash', attempt_key: 'p128-advance'
  });
  check('advance expense ok', advance.success === true,
    JSON.stringify(advance));
  eq('drawer after advance 28500', cashboxNet(), 28500);
  eq('expenses after advance 1500',
    (await profit()).total_expenses, 1500);
  eq('operating profit drops 1500 after advance',
    (await profit()).net_profit - baseProfit, -1500);

  const retry = await call('expenses:add', {
    title: 'سلفة أحمد الموظف — يناير', amount: 1500,
    category: 'مرتبات', notes: 'سلفة شهر يناير',
    payment_method: 'cash', attempt_key: 'p128-advance'
  });
  check('advance retry same id', retry.id === advance.id,
    JSON.stringify(retry));
  eq('drawer unchanged after retry', cashboxNet(), 28500);
  eq('expenses unchanged after retry',
    (await profit()).total_expenses, 1500);

  // صافي آخر الشهر 4,600 فقط: 6000-1500-200+300.
  const salary = await call('expenses:add', {
    title: 'راتب أحمد الموظف — يناير', amount: 4600,
    category: 'مرتبات',
    notes: 'راتب 6000 - سلفة 1500 - خصم 200 + عمولة 300',
    payment_method: 'cash', attempt_key: 'p128-salary'
  });
  check('net salary ok', salary.success === true, JSON.stringify(salary));
  eq('drawer after net salary 23900', cashboxNet(), 23900);
  eq('total employee expense 6100',
    (await profit()).total_expenses, 6100);
  eq('operating profit drops 6100',
    (await profit()).net_profit - baseProfit, -6100);
  const byCategory = (await profit()).expenses_by_category || [];
  const salaries = byCategory.find(r => r.category === 'مرتبات');
  check('salaries category present', !!salaries, JSON.stringify(byCategory));
  if (salaries) eq('salaries category 6100', salaries.total, 6100);

  const found = await call('expenses:getAll',
    { search: 'أحمد الموظف', limit: 20 });
  check('search finds advance and salary', Array.isArray(found) &&
    found.some(e => e.id === advance.id) &&
    found.some(e => e.id === salary.id), JSON.stringify(found));

  // موظف تاني: رد جزئي ثم كامل عند القبض، بلا حركة يدوية.
  const advance2 = await call('expenses:add', {
    title: 'سلفة سارة الموظفة — يناير', amount: 1500,
    category: 'مرتبات', notes: '', payment_method: 'cash',
    attempt_key: 'p128-advance2'
  });
  check('second advance ok', advance2.success === true,
    JSON.stringify(advance2));
  eq('drawer after second advance 22400', cashboxNet(), 22400);
  eq('expenses after second advance 7600',
    (await profit()).total_expenses, 7600);

  const partial = await call('expenses:update', {
    id: advance2.id, title: 'سلفة سارة الموظفة — يناير',
    amount: 1000, category: 'مرتبات',
    notes: 'ردت 500 كاش عند القبض', payment_method: 'cash',
    reason: 'رد جزء من السلفة 500 عند قبض الكاش'
  });
  check('partial return update ok', partial.success === true,
    JSON.stringify(partial));
  eq('drawer after partial return 22900', cashboxNet(), 22900);
  eq('expenses after partial return 7100',
    (await profit()).total_expenses, 7100);
  eq('stored advance reduced to 1000',
    one('SELECT amount FROM expenses WHERE id=?', advance2.id).amount,
    1000);

  const full = await call('expenses:delete', {
    id: advance2.id, reason: 'ردّ السلفة كاملة عند قبض الكاش'
  });
  check('full return delete ok', full.success === true,
    JSON.stringify(full));
  eq('drawer after full return 23900', cashboxNet(), 23900);
  eq('expenses back to 6100', (await profit()).total_expenses, 6100);
  check('advance row gone after full return',
    !one('SELECT id FROM expenses WHERE id=?', advance2.id));
  const audit = db.prepare(
    "SELECT details FROM audit_log WHERE entity='expenses' " +
    'AND entity_id=? ORDER BY id').all(advance2.id)
    .map(r => r.details).join('\n');
  check('audit carries partial and full reasons',
    audit.includes('رد جزء من السلفة 500') &&
    audit.includes('ردّ السلفة كاملة'), audit);
  eq('no manual incoming used for returns',
    one("SELECT COUNT(*) AS c FROM cashbox_transactions " +
      "WHERE source='manual' AND direction='in'").c, 1);

  // راتب غير نقدي: الدرج لا يتحرك والتسوية تتحرك.
  const baseShift = await shift();
  const salaryInsta = await call('expenses:add', {
    title: 'راتب منى الموظفة — يناير', amount: 4600,
    category: 'مرتبات', notes: 'صافي مدفوع إنستا باي',
    payment_method: 'instapay', recipientNumber: '01012812812',
    attempt_key: 'p128-salary-insta'
  });
  check('instapay salary ok', salaryInsta.success === true,
    JSON.stringify(salaryInsta));
  eq('drawer untouched by instapay salary', cashboxNet(), 23900);
  eq('expenses include instapay salary 10700',
    (await profit()).total_expenses, 10700);
  const afterInsta = await shift();
  eq('instapay settlement -4600',
    afterInsta.instapay_total - baseShift.instapay_total, -4600);
  eq('expense instapay field 4600',
    afterInsta.expense_instapay_total, 4600);

  // سحب مالك نقدي 10,000: درج فقط، لا مصروف ولا ربح تشغيلي.
  const draw = await call('treasury:addManual', {
    direction: 'out', amount: 10000, notes: 'سحب مالك',
    attempt_key: 'p128-owner-draw'
  });
  check('owner draw ok', draw.success === true, JSON.stringify(draw));
  eq('drawer after owner draw 13900', cashboxNet(), 13900);
  eq('expenses unchanged by owner draw',
    (await profit()).total_expenses, 10700);
  eq('operating profit unchanged by owner draw',
    (await profit()).net_profit - baseProfit, -10700);
  eq('manual net opening minus draw 20000',
    (await profit()).total_manual_net, 20000);

  // صفر ووسيلة وهمية يترفضان بلا أثر.
  const zero = await call('expenses:add', {
    title: 'راتب صفر', amount: 0, category: 'مرتبات', notes: '',
    payment_method: 'cash', attempt_key: 'p128-zero'
  });
  check('zero salary expense rejected', zero.success === false,
    JSON.stringify(zero));
  const fake = await call('expenses:add', {
    title: 'راتب وهمي', amount: 100, category: 'مرتبات', notes: '',
    payment_method: 'constructor', attempt_key: 'p128-fake'
  });
  check('fake method rejected', fake.success === false,
    JSON.stringify(fake));
  eq('drawer unchanged after rejects', cashboxNet(), 13900);
  eq('expenses unchanged after rejects',
    (await profit()).total_expenses, 10700);

  // صافي سالب: سلفة 7,000 على استحقاق 6,100، الباقي 900
  // يترحل بالعنوان والملاحظات بلا تخفيض المصروف.
  const bigAdvance = await call('expenses:add', {
    title: 'سلفة عمر الموظف — يناير', amount: 7000,
    category: 'مرتبات', notes: '', payment_method: 'cash',
    attempt_key: 'p128-big-advance'
  });
  check('big advance ok', bigAdvance.success === true,
    JSON.stringify(bigAdvance));
  eq('drawer after big advance 6900', cashboxNet(), 6900);
  eq('expenses after big advance 17700',
    (await profit()).total_expenses, 17700);
  const negativeSalary = await call('expenses:add', {
    title: 'راتب عمر الموظف — يناير', amount: -900,
    category: 'مرتبات', notes: '', payment_method: 'cash',
    attempt_key: 'p128-negative-salary'
  });
  check('negative salary rejected', negativeSalary.success === false,
    JSON.stringify(negativeSalary));
  const carry = await call('expenses:update', {
    id: bigAdvance.id,
    title: 'سلفة عمر الموظف — متبقي 900 لشهر فبراير',
    amount: 7000, category: 'مرتبات',
    notes: 'استحقاق يناير 6100 استهلك من سلفة 7000 وباقي 900 لفبراير',
    payment_method: 'cash'
  });
  check('carry title update ok', carry.success === true,
    JSON.stringify(carry));
  eq('drawer unchanged by carry note', cashboxNet(), 6900);
  eq('expenses unchanged by carry note',
    (await profit()).total_expenses, 17700);
  const nextSalary = await call('expenses:add', {
    title: 'راتب عمر الموظف — فبراير', amount: 5100,
    category: 'مرتبات',
    notes: 'راتب 6000 - متبقي سلفة 900',
    payment_method: 'cash', attempt_key: 'p128-next-salary'
  });
  check('next salary net 5100 ok', nextSalary.success === true,
    JSON.stringify(nextSalary));
  eq('drawer after next salary 1800', cashboxNet(), 1800);
  eq('expenses two months 22800',
    (await profit()).total_expenses, 22800);

  // رد بوسيلة مختلفة بعد تحويله خارج الدرج لوسيلة السلفة:
  // سلفة إنستا 1,500، رد كاش 500 اتحول إنستا ثم خفض المصروف.
  const instaAdvance = await call('expenses:add', {
    title: 'سلفة ليلى الموظفة — يناير', amount: 1500,
    category: 'مرتبات', notes: '', payment_method: 'instapay',
    recipientNumber: '01012812813', attempt_key: 'p128-insta-advance'
  });
  check('instapay advance ok', instaAdvance.success === true,
    JSON.stringify(instaAdvance));
  eq('drawer untouched by instapay advance', cashboxNet(), 1800);
  eq('expenses after instapay advance 24300',
    (await profit()).total_expenses, 24300);
  const beforeConverted = await shift();
  const convertedReturn = await call('expenses:update', {
    id: instaAdvance.id, title: 'سلفة ليلى الموظفة — يناير',
    amount: 1000, category: 'مرتبات',
    notes: 'رد 500 كاش اتحول إنستا باي لحساب الصيدلية قبل التسجيل',
    payment_method: 'instapay',
    reason: 'رد جزء من السلفة بعد تحويله لوسيلة السلفة'
  });
  check('converted return update ok', convertedReturn.success === true,
    JSON.stringify(convertedReturn));
  eq('drawer untouched by converted return', cashboxNet(), 1800);
  eq('expenses after converted return 23800',
    (await profit()).total_expenses, 23800);
  const afterConverted = await shift();
  eq('instapay settlement rises 500 on converted return',
    afterConverted.instapay_total - beforeConverted.instapay_total, 500);


  // رد جزئي ثم صافي: الخصم بالمتبقي 1,000 فقط.
  await call('treasury:addManual', {direction:'in',amount:10000,notes:'رصيد',attempt_key:'p128-open2'});
  const adv3=await call('expenses:add',{title:'سلفة حسن الموظف — يناير',amount:1500,category:'مرتبات',notes:'',payment_method:'cash',attempt_key:'p128-adv3'});
  await call('expenses:update',{id:adv3.id,title:'سلفة حسن الموظف — يناير',amount:1000,category:'مرتبات',notes:'رد 500',payment_method:'cash',reason:'رد جزء من السلفة 500'});
  const beforeNet=(await profit()).total_expenses;
  const net5100=await call('expenses:add',{title:'راتب حسن الموظف — يناير',amount:5100,category:'مرتبات',notes:'6000-1000-200+300',payment_method:'cash',attempt_key:'p128-net5100'});
  check('net after partial return ok',net5100.success===true,JSON.stringify(net5100));
  eq('remaining advance plus net equals entitlement',(await profit()).total_expenses-beforeNet+1000,6100);
  // صافي مقسوم وسيلتين: مصروفان بنفس العنوان.
  const drawerBeforeSplit=cashboxNet(); const shiftBeforeSplit=await shift();
  await call('expenses:add',{title:'راتب سلمى الموظفة — يناير',amount:2300,category:'مرتبات',notes:'نصف كاش',payment_method:'cash',attempt_key:'p128-split-cash'});
  await call('expenses:add',{title:'راتب سلمى الموظفة — يناير',amount:2300,category:'مرتبات',notes:'نصف إنستا',payment_method:'instapay',recipientNumber:'01012812814',attempt_key:'p128-split-insta'});
  eq('split salary drawer only cash half',cashboxNet()-drawerBeforeSplit,-2300);
  eq('split salary instapay half',(await shift()).instapay_total-shiftBeforeSplit.instapay_total,-2300);

  console.log('phase128 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main().catch(error => {
  console.log('FAIL: exception :: ' + (error.stack || error));
  process.exit(1);
});
