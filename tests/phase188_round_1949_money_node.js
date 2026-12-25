'use strict';
// جولة 2026-12-25 18:39: مطبوع/تفاصيل الافتتاحي يجمعان
// بنودهما، تسمية medicines:view، حراس badInput والفاصلة.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function expectThrow(name, fn, part) {
  try { fn(); } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase188-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let dialogSavePath = null;
let dialogOpenPath = null;
let messageBoxResponse = 0;
let lastMessageBox = null;
const dialog = {
  showSaveDialog: async () => (dialogSavePath
    ? { canceled: false, filePath: dialogSavePath }
    : { canceled: true }),
  showOpenDialog: async () => (dialogOpenPath
    ? { canceled: false, filePaths: [dialogOpenPath] }
    : { canceled: true, filePaths: [] }),
  showMessageBox: async (win, options) => {
    lastMessageBox = options;
    return { response: messageBoxResponse };
  }
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.14.11-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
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
const db = require(path.join(REPO, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH =
  path.join(tempDir, 'training-pharmacy-name.txt');
const { buildXlsx, parseXlsx, parseXlsxRows } = require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-188')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});

// جولة 19:49 فلوس: رد كاش لمصروف فيزا لا يُحسب مرتين،
// فرق جزئي كاش، إعدام صفرية فقط، بدل معدود لا يسرق
// فائض إعادة عدّ.
function expenseNetCents(id, method) {
  return one(`SELECT COALESCE(SUM(CASE WHEN direction='out'
    THEN ROUND(amount*100) ELSE -ROUND(amount*100) END),0) AS c
    FROM expense_movements WHERE expense_id=? AND payment_method=?`,
    id, method).c;
}
function cashboxNetCents(id) {
  return one(`SELECT COALESCE(SUM(CASE WHEN direction='in'
    THEN ROUND(amount*100) ELSE -ROUND(amount*100) END),0) AS c
    FROM cashbox_transactions WHERE reference_id=?
    AND source LIKE 'expense%'`, id).c;
}

// 1) صيانة 1,200 فيزا رُدت كاش وحُذفت
const e1 = call('expenses:add', {
  title: 'صيانة تكييف', amount: 1200, category: 'صيانة',
  payment_method: 'card'
}).id || one("SELECT MAX(id) AS id FROM expenses").id;
call('expenses:delete', {
  id: e1, reason: 'المحل لغى ورد كاش', cashActuallyMoved: true
});
check('حذف فيزا مردودة كاش: تسوية فيزا تبقى مخصومة 1200',
  expenseNetCents(e1, 'card') === 120000,
  String(expenseNetCents(e1, 'card')));
check('حذف فيزا مردودة كاش: حركة كاش داخلة وخزينة +1200',
  expenseNetCents(e1, 'cash') === -120000 &&
  cashboxNetCents(e1) === 120000,
  expenseNetCents(e1, 'cash') + '/' + cashboxNetCents(e1));

// 2) صيانة 1,200 فيزا عُدلت 1,000 و200 رجعت كاش
const e2 = call('expenses:add', {
  title: 'صيانة جزئية', amount: 1200, category: 'صيانة',
  payment_method: 'card'
}).id || one("SELECT MAX(id) AS id FROM expenses").id;
call('expenses:update', {
  id: e2, title: 'صيانة جزئية', amount: 1000,
  category: 'صيانة', notes: '', payment_method: 'card',
  reason: 'نص الشغل ورد 200 كاش', cashActuallyMoved: true
});
check('تعديل فيزا بفرق كاش: فيزا صافي 1200 وكاش -200 وخزينة +200',
  expenseNetCents(e2, 'card') === 120000 &&
  expenseNetCents(e2, 'cash') === -20000 &&
  cashboxNetCents(e2) === 20000,
  expenseNetCents(e2, 'card') + '/' +
  expenseNetCents(e2, 'cash') + '/' + cashboxNetCents(e2));

// 3) تصحيح تسجيل بلا كاش يبقى كما كان: فيزا تصفر
const e3 = call('expenses:add', {
  title: 'مصروف وهمي', amount: 300, category: 'صيانة',
  payment_method: 'card'
}).id || one("SELECT MAX(id) AS id FROM expenses").id;
call('expenses:delete', {
  id: e3, reason: 'تصحيح تسجيل', cashActuallyMoved: false
});
check('تصحيح تسجيل فيزا: تصفر بلا خزينة',
  expenseNetCents(e3, 'card') === 0 &&
  cashboxNetCents(e3) === 0);

// 4) إعدام: تشغيلة فيها صفرية ومقيّمة راجعة
call('treasury:addManual', {
  direction: 'in', amount: 100000, notes: 'عهدة',
  attempt_key: 'phase188-cash'
});
const supplierId = call('suppliers:add', { name: 'مورد 188' }).id;
const med = call('medicines:add', {
  name: 'Dispose Med 188', selling_price: 50, min_stock: 0
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P188', attempt_key: 'phase188-buy',
  items: [{
    medicineId: med, quantity: 100, bonusQuantity: 0,
    batchNumber: 'D188', expiryDate: '2028-06-01',
    purchasePrice: 37.43, sellingPrice: 50
  }]
});
const batch = one(
  "SELECT * FROM batches WHERE batch_number='D188'");
// محاكاة: 90 صفرية معدومة الانتظار + 10 مقيّمة راجعة
db.prepare(`UPDATE batches SET quantity=100,
  zero_cost_quantity=90, recalled_at=CURRENT_TIMESTAMP,
  recall_reason='تلف' WHERE id=?`).run(batch.id);
db.prepare(`INSERT INTO inventory_losses
  (medicine_id, batch_id, quantity, opened_quantity,
   loss_cents, reason, created_by)
  VALUES (?, ?, 90, 0, 336870, 'تلف مثبت', ?)`)
  .run(med, batch.id, ownerId);
const disposed = call('batches:disposeLoss', {
  batchId: batch.id, reason: 'محضر إعدام'
});
const afterDispose = one(
  'SELECT * FROM batches WHERE id=?', batch.id);
check('الإعدام أخرج الصفرية 90 وترك المقيّمة 10',
  disposed.quantity === 90 &&
  afterDispose.quantity === 10 &&
  afterDispose.zero_cost_quantity === 0,
  JSON.stringify(afterDispose));

// 5) جرد خاطئ صفر ثم إعادة عدّ 10: الفائض مقيّم لا صفري
const countChannel = 'inventory:adjust';
let countResult = null;
try {
  countResult = call(countChannel, {
    batchId: batch.id, countedQuantity: 0,
    expectedSystemQuantity: 10, reason: 'عد خاطئ'
  });
} catch (error) {
  check('قناة جرد التشغيلة تعمل (' + countChannel + ')',
    false, error.message);
}
if (countResult) {
  const recount = call(countChannel, {
    batchId: batch.id, countedQuantity: 10,
    expectedSystemQuantity: 0, reason: 'إعادة عد'
  });
  const adj = recount.adjustmentValueCents ??
    recount.adjustment_value_cents ??
    one(`SELECT adjustment_value_cents AS c
      FROM inventory_counts WHERE batch_id=?
      ORDER BY id DESC LIMIT 1`, batch.id).c;
  check('فائض إعادة العد مقيّم موجب لا صفر',
    Number(adj) > 0, String(adj));
}

// 6) بوابة: حذف/تغيير وسيلة بعد فرق كاش لا يترك درجًا شبحيًا
const e4 = call('expenses:add', {
  title: 'فيزا ثم حذف', amount: 1000, category: 'صيانة',
  payment_method: 'card'
}).id || one("SELECT MAX(id) AS id FROM expenses").id;
call('expenses:update', {
  id: e4, title: 'فيزا ثم حذف', amount: 800,
  category: 'صيانة', notes: '', payment_method: 'card',
  reason: 'رد 200 كاش', cashActuallyMoved: true
});
call('expenses:delete', {
  id: e4, reason: 'تصحيح تسجيل', cashActuallyMoved: false
});
check('حذف بعد فرق كاش: حركات وخزينة صفر',
  expenseNetCents(e4, 'card') === 0 &&
  expenseNetCents(e4, 'cash') === 0 &&
  cashboxNetCents(e4) === 0,
  expenseNetCents(e4, 'card') + '/' +
  expenseNetCents(e4, 'cash') + '/' + cashboxNetCents(e4));
const e5 = call('expenses:add', {
  title: 'فيزا ثم محفظة', amount: 1000, category: 'صيانة',
  payment_method: 'card'
}).id || one("SELECT MAX(id) AS id FROM expenses").id;
call('expenses:update', {
  id: e5, title: 'فيزا ثم محفظة', amount: 800,
  category: 'صيانة', notes: '', payment_method: 'card',
  reason: 'رد 200 كاش', cashActuallyMoved: true
});
call('expenses:update', {
  id: e5, title: 'فيزا ثم محفظة', amount: 800,
  category: 'صيانة', notes: '', payment_method: 'wallet',
  recipientNumber: '01012345678',
  reason: 'الوسيلة محفظة', cashActuallyMoved: false
});
check('تغيير وسيلة بعد فرق كاش: محفظة 800 وخزينة صفر',
  expenseNetCents(e5, 'wallet') === 80000 &&
  expenseNetCents(e5, 'cash') === 0 &&
  cashboxNetCents(e5) === 0,
  expenseNetCents(e5, 'wallet') + '/' +
  expenseNetCents(e5, 'cash') + '/' + cashboxNetCents(e5));

const e6 = call('expenses:add', {
  title: 'فيزا عنوان قديم', amount: 1000, category: 'صيانة',
  payment_method: 'card'
}).id || one("SELECT MAX(id) AS id FROM expenses").id;
call('expenses:update', {
  id: e6, title: 'فيزا عنوان قديم', amount: 800,
  category: 'صيانة', notes: '', payment_method: 'card',
  reason: 'رد 200 كاش', cashActuallyMoved: true
});
call('expenses:update', {
  id: e6, title: 'عنوان جديد', amount: 800,
  category: 'تشغيل', notes: '', payment_method: 'wallet',
  recipientNumber: '01012345678',
  reason: 'تصنيف ووسيلة', cashActuallyMoved: false
});
check('إعادة تصنيف+وسيلة بعد فرق كاش: محفظة 800 والباقي صفر',
  expenseNetCents(e6, 'wallet') === 80000 &&
  expenseNetCents(e6, 'card') === 0 &&
  expenseNetCents(e6, 'cash') === 0 &&
  cashboxNetCents(e6) === 0,
  expenseNetCents(e6, 'wallet') + '/' +
  expenseNetCents(e6, 'card') + '/' +
  expenseNetCents(e6, 'cash') + '/' + cashboxNetCents(e6));

// بوابة: إعادة تصنيف بنفس الوسيلة بعد فرق كاش تنقل الشرائح
const e7 = call('expenses:add', {
  title: 'عنوان قبل', amount: 1000, category: 'صيانة',
  payment_method: 'card'
}).id || one("SELECT MAX(id) AS id FROM expenses").id;
call('expenses:update', {
  id: e7, title: 'عنوان قبل', amount: 800,
  category: 'صيانة', notes: '', payment_method: 'card',
  reason: 'رد 200 كاش', cashActuallyMoved: true
});
call('expenses:update', {
  id: e7, title: 'عنوان بعد', amount: 800,
  category: 'تشغيل', notes: '', payment_method: 'card',
  cashActuallyMoved: false
});
check('عنوان فقط بعد فرق كاش: فيزا 1000 وكاش -200 وخزينة +200',
  expenseNetCents(e7, 'card') === 100000 &&
  expenseNetCents(e7, 'cash') === -20000 &&
  cashboxNetCents(e7) === 20000,
  expenseNetCents(e7, 'card') + '/' +
  expenseNetCents(e7, 'cash') + '/' + cashboxNetCents(e7));
call('expenses:update', {
  id: e7, title: 'عنوان أخير', amount: 700,
  category: 'تشغيل', notes: '', payment_method: 'card',
  reason: 'رد 100 كاش ثانٍ', cashActuallyMoved: true
});
check('فرق كاش ثانٍ مع إعادة تصنيف: فيزا 1000 وكاش -300',
  expenseNetCents(e7, 'card') === 100000 &&
  expenseNetCents(e7, 'cash') === -30000 &&
  cashboxNetCents(e7) === 30000,
  expenseNetCents(e7, 'card') + '/' +
  expenseNetCents(e7, 'cash') + '/' + cashboxNetCents(e7));
// نسبة المنفذ لا تنتقل عند إعادة تسمية بمنفذ آخر
const e8 = call('expenses:add', {
  title: 'مصروف منفذ', amount: 500, category: 'صيانة',
  payment_method: 'card'
}).id || one("SELECT MAX(id) AS id FROM expenses").id;
const otherOwnerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner2', 'مالك ثانٍ', ?, 'owner')`)
  .run(__exports.hashPassword('owner2-pass-188')).lastInsertRowid);
__exports.setUser({
  id: otherOwnerId, username: 'owner2',
  display_name: 'مالك ثانٍ', role: 'owner',
  permissions_override: null,
  startedAt: new Date().toISOString()
});
call('expenses:update', {
  id: e8, title: 'مصروف منفذ معاد تسميته', amount: 500,
  category: 'صيانة', notes: '', payment_method: 'card',
  cashActuallyMoved: false
});
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
const byCreator = one(`SELECT COALESCE(SUM(CASE
    WHEN direction='out' THEN ROUND(amount*100)
    ELSE -ROUND(amount*100) END),0) AS c
  FROM expense_movements WHERE expense_id=? AND created_by=?`,
  e8, ownerId).c;
const byOther = one(`SELECT COALESCE(SUM(CASE
    WHEN direction='out' THEN ROUND(amount*100)
    ELSE -ROUND(amount*100) END),0) AS c
  FROM expense_movements WHERE expense_id=? AND created_by=?`,
  e8, otherOwnerId).c;
check('إعادة تسمية بمنفذ آخر: النسبة تبقى لصاحبها',
  byCreator === 50000 && byOther === 0,
  byCreator + '/' + byOther);

// بوابة: تصحيح وسيلة لكاش بعد فرق كاش سابق
function expenseToCashScene(title, reclassify, moved) {
  const id = call('expenses:add', {
    title, amount: 1000, category: 'صيانة',
    payment_method: 'card'
  }).id || one("SELECT MAX(id) AS id FROM expenses").id;
  call('expenses:update', {
    id, title, amount: 800, category: 'صيانة', notes: '',
    payment_method: 'card', reason: 'رد 200 كاش',
    cashActuallyMoved: true
  });
  call('expenses:update', {
    id, title: reclassify ? title + ' جديد' : title,
    amount: 800, category: reclassify ? 'تشغيل' : 'صيانة',
    notes: '', payment_method: 'cash',
    reason: 'كانت كاش أصلًا', cashActuallyMoved: moved
  });
  return id;
}
const e9 = expenseToCashScene('لكاش بتصنيف', true, false);
check('لكاش مع تصنيف تصحيحًا: كاش 800 وخزينة -800',
  expenseNetCents(e9, 'cash') === 80000 &&
  expenseNetCents(e9, 'card') === 0 &&
  cashboxNetCents(e9) === -80000,
  expenseNetCents(e9, 'cash') + '/' + cashboxNetCents(e9));
const e10 = expenseToCashScene('لكاش بلا تصنيف', false, false);
check('لكاش بلا تصنيف تصحيحًا: كاش 800 وخزينة -800',
  expenseNetCents(e10, 'cash') === 80000 &&
  expenseNetCents(e10, 'card') === 0 &&
  cashboxNetCents(e10) === -80000,
  expenseNetCents(e10, 'cash') + '/' + cashboxNetCents(e10));
const e11 = expenseToCashScene('لكاش فعلي', true, true);
check('لكاش برد فعلي اليوم: خزينة -600 كما هي',
  expenseNetCents(e11, 'cash') === 80000 &&
  cashboxNetCents(e11) === -60000,
  expenseNetCents(e11, 'cash') + '/' + cashboxNetCents(e11));

// بوابة: حارس الدرج يحسب عكس الرد السابق مع المبلغ
const drawerBefore = one(`SELECT COALESCE(SUM(CASE
    WHEN direction='in' THEN ROUND(amount*100)
    ELSE -ROUND(amount*100) END),0) AS c
  FROM cashbox_transactions`).c / 100;
const bigAmount = drawerBefore + 400;
const e12 = call('expenses:add', {
  title: 'حارس درج', amount: bigAmount, category: 'صيانة',
  payment_method: 'card'
}).id || one("SELECT MAX(id) AS id FROM expenses").id;
call('expenses:update', {
  id: e12, title: 'حارس درج', amount: bigAmount - 200,
  category: 'صيانة', notes: '', payment_method: 'card',
  reason: 'رد 200 كاش', cashActuallyMoved: true
});
let guardRejected = false;
try {
  call('expenses:update', {
    id: e12, title: 'حارس درج', amount: bigAmount - 200,
    category: 'صيانة', notes: '', payment_method: 'cash',
    reason: 'كانت كاش', cashActuallyMoved: false
  });
} catch (error) { guardRejected = true; }
check('درج لا يكفي المبلغ+عكس الرد: التصحيح يُرفض',
  guardRejected);
call('treasury:addManual', {
  direction: 'in', amount: 200, notes: 'تغطية درج',
  attempt_key: 'phase188-drawer-cover'
});
call('expenses:update', {
  id: e12, title: 'حارس درج', amount: bigAmount - 200,
  category: 'صيانة', notes: '', payment_method: 'cash',
  reason: 'كانت كاش', cashActuallyMoved: false
});
const drawerAfter = one(`SELECT COALESCE(SUM(CASE
    WHEN direction='in' THEN ROUND(amount*100)
    ELSE -ROUND(amount*100) END),0) AS c
  FROM cashbox_transactions`).c;
check('بعد تغطية 200 ينجح وينتهي الدرج بصفر',
  drawerAfter === 0, String(drawerAfter));

console.log('\nphase188: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
