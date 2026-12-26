const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const dbPath = path.join(app.getPath('userData'), 'pharmacy.db');

// مجلد البيانات قد لا يوجد على بروفايل نظيف (أول إقلاع أو أول
// تدريب)؛ إنشاؤه هنا قبل الفتح يمنع سقوطًا في حوار طوارئ بلا
// تلف. إن تعذر الإنشاء فعلًا (قرص ممتلئ/صلاحيات) يظهر الخطأ
// لمستدعي بدء التشغيل فيُعرض برسالة عربية مفسرة.
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// سلامة البيانات عند انقطاع الكهرباء: مع وضع WAL يكون
// الإعداد الافتراضي synchronous = NORMAL، وفيه قد تُفقد آخر معاملات
// ملتزمة عند انقطاع التيار. أولوية هذا النظام — كما هو موثق في خطة
// المشروع — هي سلامة البيانات وعدم فقدانها فوق السرعة، لذلك نضبط
// synchronous = FULL صراحة: كل التزام يُكتب ويُثبَّت على القرص قبل
// اعتباره ناجحًا، بثمن أداء كتابة أقل لا يظهر عمليًا في صيدلية على
// جهاز واحد.
db.pragma('synchronous = FULL');

// ذاكرة صفحات أكبر (64MB بدل الافتراضي ~2MB): فحص السلامة عند
// الفتح يتنقل بين الجداول والفهارس ويعيد زيارة الصفحات، فالكاش
// الصغير يعني إعادة قراءة من القرص مرارًا وبطء فتح يكبر مع حجم
// القاعدة. نفس الفحص الكامل ونفس كشف التلف، بذاكرة معقولة لجهاز
// صيدلية ضعيف، وتنفع البحث والتقارير طوال الجلسة أيضًا.
db.pragma('cache_size = -65536');

// فحص سلامة القاعدة عند كل بدء تشغيل، قبل أي إنشاء/تعديل للمخطط:
// إن كانت القاعدة تالفة نتوقف بخطأ واضح بدل العمل عليها وزيادة
// التلف أو فقدان البيانات بصمت.
let startupIntegrity;

try {
  startupIntegrity = db.pragma('integrity_check', { simple: true });
} catch (integrityError) {
  console.error(
    'فشل فحص سلامة قاعدة البيانات عند بدء التشغيل:',
    integrityError
  );

  throw integrityError;
}

if (startupIntegrity !== 'ok') {
  console.error(
    'قاعدة البيانات تالفة — نتيجة فحص السلامة:',
    startupIntegrity
  );

  // نتيجة فحص السلامة سطور SQLite إنجليزية خام: مكانها سجل
  // وحدة التحكم أعلاه فقط، لا رسالة المستخدم ولا حوار الطوارئ.
  throw new Error(
    'قاعدة البيانات تالفة وفشل فحص سلامتها. ' +
    'توقفت تهيئة البرنامج حفاظًا على البيانات؛ ' +
    'استعد نسخة احتياطية سليمة قبل إعادة التشغيل.'
  );
}

// سقف إصدار المخطط المدعوم: هذا الإصدار
// من البرنامج يفهم مخططات user_version حتى 5 فقط. قاعدة أحدث من
// ذلك كتبها إصدار أحدث من البرنامج؛ فتحها بمنطق قديم قد يفسد
// بنيتها بصمت، لذلك نرفض بدء التشغيل برسالة واضحة قبل أي كتابة
// في المخطط. الثابت نفسه معرّف في index.js لفحص ملفات الاستعادة
// (SUPPORTED_USER_VERSION) — عدّل الاثنين معًا عند رفع السقف.
//
// قاعدة رفع user_version (دفعة التثبيت والترقية، بحكم حازم):
// لا رفع مع كل عمود آمن. يُرفع الرقم فقط حين يكتب إصدار قديم
// NULL أو قيمة افتراضية في عمود جديد فيصير ذلك حقيقة مالية
// عند العودة للإصدار الأحدث — مثالها paid_now: فاتورة آجلة
// تُنشأ على قديم لا يكتبها فتبقى NULL، والتعبئة الرجعية
// تملؤها = الإجمالي كاشًا فيختفي مستحق المورد بلا أثر.
// الرفعة إلى 2 سدّت الباب على ما قبلها، والرفعة إلى 3
// مع البونص تسده على ما قبل مجمع التكلفة: إصدار أقدم
// لا يحدّث أعمدة المجمع والخارج التراكمي فينفصل أساس
// المتبقي عن الكمية عند العودة للإصدار الأحدث. والرفعة
// إلى 5 مع دفعات تعديل/حذف المستندات: إصدار أقدم يجهل
// وسم الدفعة المعكوسة ومستند عكس مرتجع الشراء السالب
// فيقرأ دين العميل ومستحق المورد وكمية المرتجع غلطًا.
const SUPPORTED_USER_VERSION = 5;

const startupUserVersion = db.pragma('user_version', {
  simple: true
});

if (startupUserVersion > SUPPORTED_USER_VERSION) {
  const newerError = new Error(
    'قاعدة البيانات من إصدار أحدث من هذا البرنامج ' +
    '(إصدار مخططها ' + startupUserVersion +
    ' والمدعوم هنا حتى ' + SUPPORTED_USER_VERSION + '). ' +
    'توقفت تهيئة البرنامج حفاظًا على البيانات؛ ' +
    'حدّث البرنامج إلى الإصدار الأحدث بدل فتحها بهذا الإصدار.'
  );
  // علامة صريحة لحوار الإقلاع: قاعدة أحدث لا تُعرض عليها
  // استعادة نسخة أقدم فوقها (دفعة التثبيت والترقية).
  newerError.code = 'DB_NEWER_VERSION';
  throw newerError;
}

db.exec(`
  CREATE TABLE IF NOT EXISTS medicines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    barcode TEXT UNIQUE,
    quantity INTEGER NOT NULL DEFAULT 0,
    purchase_price REAL NOT NULL DEFAULT 0,
    selling_price REAL NOT NULL DEFAULT 0,
    expiry_date TEXT,
    min_stock INTEGER NOT NULL DEFAULT 10,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    medicine_id INTEGER NOT NULL,
    batch_number TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 0,
    purchase_price REAL NOT NULL DEFAULT 0,
    selling_price REAL NOT NULL DEFAULT 0,
    expiry_date TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (medicine_id)
      REFERENCES medicines(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    address TEXT,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_id INTEGER,
    invoice_number TEXT,
    total REAL NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (supplier_id)
      REFERENCES suppliers(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS purchase_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL,
    medicine_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    purchase_price REAL NOT NULL,
    selling_price REAL NOT NULL,
    expiry_date TEXT NOT NULL,

    FOREIGN KEY (purchase_id) REFERENCES purchases(id),
    FOREIGN KEY (medicine_id) REFERENCES medicines(id),
    FOREIGN KEY (batch_id) REFERENCES batches(id)
  )
`);

const columns = db.prepare(
  'PRAGMA table_info(medicines)'
).all();

if (!columns.some(column => column.name === 'expiry_date')) {
  db.exec('ALTER TABLE medicines ADD COLUMN expiry_date TEXT');
}

if (!columns.some(column => column.name === 'min_stock')) {
  db.exec(
    'ALTER TABLE medicines ADD COLUMN min_stock INTEGER NOT NULL DEFAULT 10'
  );
}

if (!columns.some(column => column.name === 'is_archived')) {
  db.exec(
    'ALTER TABLE medicines ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0'
  );
}

db.exec(`
  CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    total REAL NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sale_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL,
    medicine_id INTEGER NOT NULL,
    medicine_name TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price REAL NOT NULL,
    line_total REAL NOT NULL,
    FOREIGN KEY (sale_id) REFERENCES sales(id),
    FOREIGN KEY (medicine_id) REFERENCES medicines(id)
  );

  `
);


const saleItemColumns =
 db.pragma('table_info(sale_items)');
const saleItemColumnNames = saleItemColumns.map(column => column.name);

if (!saleItemColumnNames.includes('unit_cost')) {
  db.exec(`
    ALTER TABLE sale_items
    ADD COLUMN unit_cost REAL NOT NULL DEFAULT 0
  `);
}

if (!saleItemColumnNames.includes('cost_recorded')) {
  db.exec(`
    ALTER TABLE sale_items
    ADD COLUMN cost_recorded INTEGER NOT NULL DEFAULT 0
  `);
}


db.exec(`
  CREATE TABLE IF NOT EXISTS sale_item_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_item_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    unit_cost REAL NOT NULL,

    FOREIGN KEY (sale_item_id) REFERENCES sale_items(id),
    FOREIGN KEY (batch_id) REFERENCES batches(id)
  )
`);


db.exec(`
  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    amount REAL NOT NULL CHECK(amount > 0),
    category TEXT NOT NULL,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);



// إعادة فحص أعمدة sale_items من القاعدة الآن — لا من اللقطة
// القديمة (saleItemColumns) المأخوذة قبل إضافات ALTER أعلاه —
// حتى لا تتكرر إضافة unit_cost فتنهار التهيئة بخطأ
// "duplicate column name" على القواعد الجديدة (إصلاح اكتشفته
// بطارية المرحلة 3ب عند تشغيل database.js فعليًا تحت Node).
const unitCostColumn = db.prepare(
  'PRAGMA table_info(sale_items)'
).all();

if (!unitCostColumn.some(column => column.name === 'unit_cost')) {
  db.exec(`
    ALTER TABLE sale_items
    ADD COLUMN unit_cost REAL NOT NULL DEFAULT 0
  `);
}

const costRecordedColumn = db.prepare(
  'PRAGMA table_info(sale_items)'
).all();

if (!costRecordedColumn.some(column => column.name === 'cost_recorded')) {
  db.exec(`
    ALTER TABLE sale_items
    ADD COLUMN cost_recorded INTEGER NOT NULL DEFAULT 0
  `);
}

// أعمدة الخصم وتقسيم الدفع على فواتير البيع: بنفس نمط
// فحوص PRAGMA أعلاه — تُضاف فقط إن غابت، فتعمل على القواعد القديمة
// والجديدة دون كسر، ودون رفع user_version (إضافات آمنة متكررة).
// discount: مبلغ الخصم على الفاتورة (sales.total يبقى الصافي بعده).
// paid_cash: ما دُفع نقدًا؛ يبقى NULL في الفواتير السابقة لهذه
// المرحلة ويُفسَّر عندها كاشًا كاملًا بقيمة total. paid_card: ما دُفع
// بالفيزا (ليس نقد درج ولا يدخل حركات الخزينة).
const salesColumns = db.prepare(
  'PRAGMA table_info(sales)'
).all();

if (!salesColumns.some(column => column.name === 'discount')) {
  db.exec('ALTER TABLE sales ADD COLUMN discount REAL NOT NULL DEFAULT 0');
}

if (!salesColumns.some(column => column.name === 'paid_cash')) {
  db.exec('ALTER TABLE sales ADD COLUMN paid_cash REAL');
}

if (!salesColumns.some(column => column.name === 'paid_card')) {
  db.exec('ALTER TABLE sales ADD COLUMN paid_card REAL NOT NULL DEFAULT 0');
}

// وسيلتا دفع جديدتان:
// المحفظة الإلكترونية وإنستا باي، بنمط paid_card حرفيًا —
// PRAGMA-guarded وNOT NULL DEFAULT 0 فتقرأ الصفوف القديمة
// صفرًا. وكالفيزا تمامًا: ليستا نقد درج ولا تدخلان حركات
// الخزينة أبدًا؛ تُراجَعان عند تقفيل الوردية بإجمالي كل وسيلة
// مع تسويتها، والعدّ والفرق للكاش وحده.
if (!salesColumns.some(column => column.name === 'paid_wallet')) {
  db.exec('ALTER TABLE sales ADD COLUMN paid_wallet REAL NOT NULL DEFAULT 0');
}

if (!salesColumns.some(column => column.name === 'paid_instapay')) {
  db.exec('ALTER TABLE sales ADD COLUMN paid_instapay REAL NOT NULL DEFAULT 0');
}

// المستلم من العميل وقت البيع (دفعة الطباعة): يُحفظ عند
// كتابته فقط، وNULL يعني لم يُكتب (أو فاتورة قديمة) فلا
// يُخترع رقم ولا يظهر سطر مستلم/باقي. عمود nullable آمن:
// إصدار أقدم يكتب NULL فيبقى «غير مسجل» صادقًا، فلا رفع
// user_version بقاعدة الرفع أعلى الملف.
if (!salesColumns.some(column => column.name === 'received_cash')) {
  db.exec('ALTER TABLE sales ADD COLUMN received_cash REAL');
}

// أعمدة العميل والبيع الآجل على فواتير البيع: بنفس
// نمط فحوص PRAGMA أعلاه، وبإعادة قراءة طازجة من القاعدة لا من
// لقطة salesColumns القديمة. customer_id يبقى NULL للفواتير
// النقدية العادية ولفواتير ما قبل هذه المرحلة، وdeferred_amount
// هو الجزء الآجل من صافي الفاتورة المستحق على العميل (0 = لا آجل).
const salesCustomerColumns = db.prepare(
  'PRAGMA table_info(sales)'
).all();

if (!salesCustomerColumns.some(column => column.name === 'customer_id')) {
  db.exec('ALTER TABLE sales ADD COLUMN customer_id INTEGER');
}

if (!salesCustomerColumns.some(column => column.name === 'deferred_amount')) {
  db.exec('ALTER TABLE sales ADD COLUMN deferred_amount REAL NOT NULL DEFAULT 0');
}

// لقطة اسم العميل وقت البيع : اسم العميل
// قد يتغير لاحقًا من شاشة العملاء، لكن الفاتورة التاريخية يجب أن
// تحمل الاسم كما كان يوم البيع. يُملأ في sales:complete عند وجود
// عميل، ويفضّله العرض والطباعة على الاسم الحي من جدول العملاء.
if (!salesCustomerColumns.some(column => column.name === 'customer_name')) {
  db.exec('ALTER TABLE sales ADD COLUMN customer_name TEXT');
}

db.exec(
  'CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id)'
);

db.exec(`
  CREATE TABLE IF NOT EXISTS sale_returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL,
    total_refund REAL NOT NULL DEFAULT 0,
    reason TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (sale_id) REFERENCES sales(id)
  );

  CREATE TABLE IF NOT EXISTS sale_return_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_return_id INTEGER NOT NULL,
    sale_item_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price REAL NOT NULL,
    line_total REAL NOT NULL,

    FOREIGN KEY (sale_return_id) REFERENCES sale_returns(id),
    FOREIGN KEY (sale_item_id) REFERENCES sale_items(id)
  );

  CREATE TABLE IF NOT EXISTS sale_return_item_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_return_item_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_cost REAL NOT NULL,

    FOREIGN KEY (sale_return_item_id)
      REFERENCES sale_return_items(id),

    FOREIGN KEY (batch_id)
      REFERENCES batches(id)
  );

  CREATE INDEX IF NOT EXISTS idx_sale_returns_sale
  ON sale_returns(sale_id);

  CREATE INDEX IF NOT EXISTS idx_sale_return_items_sale_item
  ON sale_return_items(sale_item_id);
`);

// أعمدة تقسيم استرداد مرتجع البيع :
// الاسترداد الكلي (total_refund) يُقسَّم وقت الإرجاع نفسه على
// وسائل دفع الفاتورة الأصلية ويُخزَّن هنا بدل اشتقاقه لاحقًا:
// cash_refund ما خرج نقدًا من الدرج فعلًا، card_refund ما أُعيد
// على الفيزا (لا يمس الدرج)، deferred_credit ما خُفّض به دين
// العميل فعليًا (محدود بالدين القائم وقت المرتجع؛ والفائض فوقه
// يتحول نقدًا ويدخل في cash_refund). مجموع الثلاثة يساوي
// total_refund دائمًا. صيغة رصيد العميل تقرأ deferred_credit
// المخزون مباشرة فلا تنحرف الأرصدة بتغير قواعد الاشتقاق.
// الترحيل الرجعي عند أول إضافة للأعمدة: تُملأ الصفوف القديمة
// بالصيغة التراكمية التي كانت سارية قبل التخزين (نسبة الآجل من
// صافي الفاتورة، بلا فيزا تاريخيًا) فلا تتغير أرصدة الماضي.
const saleReturnColumns = db.prepare(
  'PRAGMA table_info(sale_returns)'
).all();
const saleReturnColumnNames =
  saleReturnColumns.map(column => column.name);
let refundSplitAdded = false;

// الأعمدة والتعبئة في معاملة واحدة: انقطاع كهرباء
// بين ALTER والتعبئة كان يترك أعمدة صفرية لا تُعبَّأ أبدًا
// فتتضخم ديون العملاء بصمت. DDL في SQLite معاملي.
db.transaction(() => {
if (!saleReturnColumnNames.includes('cash_refund')) {
  db.exec('ALTER TABLE sale_returns ADD COLUMN cash_refund REAL NOT NULL DEFAULT 0');
  refundSplitAdded = true;
}

if (!saleReturnColumnNames.includes('card_refund')) {
  db.exec('ALTER TABLE sale_returns ADD COLUMN card_refund REAL NOT NULL DEFAULT 0');
  refundSplitAdded = true;
}

if (!saleReturnColumnNames.includes('deferred_credit')) {
  db.exec('ALTER TABLE sale_returns ADD COLUMN deferred_credit REAL NOT NULL DEFAULT 0');
  refundSplitAdded = true;
}

if (refundSplitAdded) {

  const legacyReturns = db.prepare(`
    SELECT
      sr.id,
      sr.sale_id,
      sr.total_refund,
      s.total AS sale_total,
      s.deferred_amount AS sale_deferred
    FROM sale_returns sr
    JOIN sales s ON s.id = sr.sale_id
    ORDER BY sr.sale_id ASC, sr.id ASC
  `).all();

  const fillSplit = db.prepare(`
    UPDATE sale_returns
    SET cash_refund = ?, card_refund = 0, deferred_credit = ?
    WHERE id = ?
  `);

  const backfill = db.transaction(() => {
    const perSale = new Map();

    for (const row of legacyReturns) {
      const state = perSale.get(row.sale_id) || {
        refunded: 0,
        credited: 0
      };

      const ratio =
        row.sale_total > 0 && row.sale_deferred > 0
          ? row.sale_deferred / row.sale_total
          : 0;

      const creditAfter = Math.round(
        (state.refunded + row.total_refund) * ratio * 100
      ) / 100;
      const credit = Math.round(
        (creditAfter - state.credited) * 100
      ) / 100;

      fillSplit.run(
        Math.round((row.total_refund - credit) * 100) / 100,
        credit,
        row.id
      );

      state.refunded += row.total_refund;
      state.credited = creditAfter;
      perSale.set(row.sale_id, state);
    }
  });

  backfill();
}
})();

// مكوّنا استرداد المحفظة وإنستا باي: بنفس
// منطق التخزين أعلاه — تقسيم الاسترداد على وسائل دفع الفاتورة
// الأصلية يُحفظ وقت الإرجاع نفسه فتبقى مطبوعة المرتجع وتفاصيله
// التاريخية صحيحة، ومجموع المكونات الخمسة يساوي total_refund
// دائمًا. الإضافة في كتلة مستقلة بعد الترحيل الرجعي القديم
// عمدًا: لا يجوز أن تُشغّل إضافة هذين العمودين ترحيلًا رجعيًا
// يعيد كتابة تقسيمات مخزونة فعلًا. الصفوف القديمة صفر
// افتراضيًا وهو الصحيح تاريخيًا (لا مبيعات محفظة/إنستا باي
// قبل هذا الإصدار).
const saleReturnWalletColumns = db.prepare(
  'PRAGMA table_info(sale_returns)'
).all();

if (!saleReturnWalletColumns.some(column => column.name === 'wallet_refund')) {
  db.exec('ALTER TABLE sale_returns ADD COLUMN wallet_refund REAL NOT NULL DEFAULT 0');
}

if (!saleReturnWalletColumns.some(column => column.name === 'instapay_refund')) {
  db.exec('ALTER TABLE sale_returns ADD COLUMN instapay_refund REAL NOT NULL DEFAULT 0');
}

// وسيلة رد فائض المرتجع فوق دين العميل (2.14.11 — قرار
// المالك): كاش/فيزا/محفظة/إنستا باي باختيار الكاشير،
// ومبلغه داخل عمود وسيلته أصلًا فيدخل تسويتها. NULL يعني
// لا فائض في هذا المرتجع أو مرتجع قبل هذا الإصدار.
const saleReturnMethodColumns = db.prepare(
  'PRAGMA table_info(sale_returns)'
).all();

if (!saleReturnMethodColumns.some(
  column => column.name === 'excess_refund_method'
)) {
  db.exec(
    'ALTER TABLE sale_returns ADD COLUMN excess_refund_method TEXT'
  );
}

// إصلاح رجعي لقواعد تضررت قبل 2.13.1 (انقطاع بين إضافة
// الأعمدة والتعبئة): صف إجماليه موجب ومجموع مكوناته الخمسة
// صفر حالة مستحيلة شرعيًا. يُعاد حساب الصفوف المتضررة
// بالصيغة التراكمية التاريخية نفسها، ببذر الحالة من الصفوف
// السليمة السابقة لنفس الفاتورة، داخل معاملة. كشف رخيص
// عند كل تشغيل وذاتي الإتمام: بعد الإصلاح لا صف متضرر.
{
  const damagedSales = db.prepare(`
    SELECT DISTINCT sale_id FROM sale_returns
    WHERE ROUND(total_refund * 100) > 0
      AND ROUND(cash_refund * 100) + ROUND(card_refund * 100)
        + ROUND(wallet_refund * 100)
        + ROUND(instapay_refund * 100)
        + ROUND(deferred_credit * 100) = 0
  `).all();

  if (damagedSales.length > 0) {
    const fillSplit = db.prepare(`
      UPDATE sale_returns
      SET cash_refund = ?, card_refund = 0,
          wallet_refund = 0, instapay_refund = 0,
          deferred_credit = ?
      WHERE id = ?
    `);

    db.transaction(() => {
      for (const { sale_id } of damagedSales) {
        const rows = db.prepare(`
          SELECT sr.id, sr.total_refund, sr.cash_refund,
                 sr.card_refund, sr.wallet_refund,
                 sr.instapay_refund, sr.deferred_credit,
                 s.total AS sale_total,
                 s.deferred_amount AS sale_deferred
          FROM sale_returns sr
          JOIN sales s ON s.id = sr.sale_id
          WHERE sr.sale_id = ?
          ORDER BY sr.id ASC
        `).all(sale_id);

        let refunded = 0;
        let credited = 0;

        for (const row of rows) {
          const splitSumCents =
            Math.round(row.cash_refund * 100) +
            Math.round(row.card_refund * 100) +
            Math.round(row.wallet_refund * 100) +
            Math.round(row.instapay_refund * 100) +
            Math.round(row.deferred_credit * 100);
          const damaged =
            Math.round(row.total_refund * 100) > 0 &&
            splitSumCents === 0;

          if (!damaged) {
            refunded += row.total_refund;
            credited = Math.round(
              (credited + row.deferred_credit) * 100
            ) / 100;
            continue;
          }

          const ratio =
            row.sale_total > 0 && row.sale_deferred > 0
              ? row.sale_deferred / row.sale_total
              : 0;
          const creditAfter = Math.round(
            (refunded + row.total_refund) * ratio * 100
          ) / 100;
          const credit = Math.max(0, Math.min(
            row.total_refund,
            Math.round((creditAfter - credited) * 100) / 100
          ));

          fillSplit.run(
            Math.round((row.total_refund - credit) * 100) / 100,
            credit,
            row.id
          );

          refunded += row.total_refund;
          credited = creditAfter;
        }
      }
    })();
  }
}

db.exec(`
  CREATE TABLE IF NOT EXISTS purchase_returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL,
    total_refund REAL NOT NULL DEFAULT 0,
    reason TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (purchase_id) REFERENCES purchases(id)
  );

  CREATE TABLE IF NOT EXISTS purchase_return_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_return_id INTEGER NOT NULL,
    purchase_item_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_cost REAL NOT NULL,
    line_total REAL NOT NULL,

    FOREIGN KEY (purchase_return_id)
      REFERENCES purchase_returns(id),

    FOREIGN KEY (purchase_item_id)
      REFERENCES purchase_items(id),

    FOREIGN KEY (batch_id)
      REFERENCES batches(id)
  );

  CREATE INDEX IF NOT EXISTS idx_purchase_returns_purchase
  ON purchase_returns(purchase_id);

  CREATE INDEX IF NOT EXISTS idx_purchase_return_items_purchase_item
  ON purchase_return_items(purchase_item_id);

  CREATE TABLE IF NOT EXISTS inventory_counts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    medicine_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    counted_quantity INTEGER NOT NULL,
    system_quantity INTEGER NOT NULL,
    difference INTEGER NOT NULL,
    reason TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (medicine_id)
      REFERENCES medicines(id),

    FOREIGN KEY (batch_id)
      REFERENCES batches(id)
  );

  CREATE INDEX IF NOT EXISTS idx_inventory_counts_batch
  ON inventory_counts(batch_id);

  -- خسارة تلف مثبت (قرار أحمد 2026-12-25): الحجر وحده
  -- لا خسارة، والمالك يثبت التلف غير القابل للاسترداد
  -- فيُسجل أثره يوم الإثبات، والإعدام بعده تصريف كمية
  -- صفرية القيمة بلا خسارة ثانية ولا حركة درج.
  CREATE TABLE IF NOT EXISTS inventory_losses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    medicine_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    opened_quantity INTEGER NOT NULL CHECK (opened_quantity >= 0),
    loss_cents INTEGER NOT NULL CHECK (loss_cents >= 0),
    reason TEXT NOT NULL,
    created_by INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    disposed_at TEXT,
    disposed_by INTEGER,
    disposal_reason TEXT,
    FOREIGN KEY (medicine_id) REFERENCES medicines(id),
    FOREIGN KEY (batch_id) REFERENCES batches(id)
  );

  CREATE INDEX IF NOT EXISTS idx_inventory_losses_created
  ON inventory_losses(created_at);

  CREATE INDEX IF NOT EXISTS idx_inventory_losses_batch
  ON inventory_losses(batch_id);
`);

// فهارس أداء لاستعلامات المخزون والتقارير والسجلات (لا تغيير في بنية الجداول)
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_batches_medicine_expiry
  ON batches(medicine_id, expiry_date);

  CREATE INDEX IF NOT EXISTS idx_sales_created
  ON sales(created_at);

  CREATE INDEX IF NOT EXISTS idx_sale_items_sale
  ON sale_items(sale_id);

  CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase
  ON purchase_items(purchase_id);

  CREATE INDEX IF NOT EXISTS idx_sale_item_batches_sale_item
  ON sale_item_batches(sale_item_id);

  CREATE INDEX IF NOT EXISTS idx_expenses_created
  ON expenses(created_at);

  -- دفعة الأداء والسعة: فهارس مسماة أثبتها EXPLAIN على
  -- بيانات سنين (كارت حركة الصنف وآخر سعر شراء كانا
  -- مسحًا كاملًا لبنود البيع/الشراء، وكشف المورد مسحًا
  -- للمشتريات، وفلاتر فترة المرتجعات/الجرد بلا فهرس).
  CREATE INDEX IF NOT EXISTS idx_sale_items_medicine
  ON sale_items(medicine_id);

  CREATE INDEX IF NOT EXISTS idx_purchase_items_medicine
  ON purchase_items(medicine_id);

  CREATE INDEX IF NOT EXISTS idx_purchases_supplier_created
  ON purchases(supplier_id, created_at);

  CREATE INDEX IF NOT EXISTS idx_sale_returns_created
  ON sale_returns(created_at);

  CREATE INDEX IF NOT EXISTS idx_inventory_counts_created
  ON inventory_counts(created_at);
`);

// جدول حركات الخزينة: سجل نقدي تراكمي لا تُحذف حركاته
// ولا تُعدّل؛ أي تصحيح يتم بحركة عكسية أو تسوية جديدة (انظر index.js).
// الإنشاء هنا بـ CREATE TABLE IF NOT EXISTS، وهو آمن على القواعد القديمة
// والجديدة معًا ولا يغيّر أي بنية قائمة، لذلك لا يحتاج رفع user_version
// وفق قاعدة الترقيم أدناه (الرفع مطلوب عند تغيير بنية موجودة فقط).
db.exec(`
  CREATE TABLE IF NOT EXISTS cashbox_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    direction TEXT NOT NULL CHECK(direction IN ('in', 'out')),
    source TEXT NOT NULL,
    reference_id INTEGER,
    amount REAL NOT NULL CHECK(amount > 0),
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    created_by INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_cashbox_created
  ON cashbox_transactions(created_at);
`);

// وسيلة دفع المصروف: افتراضيها كاش لأن كل مصروف قديم
// خرج من الدرج فعلًا. غير النقدي (فيزا/محفظة/إنستا باي)
// لا يصنع حركة خزينة، لكنه مصروف حقيقي يدخل الربح وينقص
// تسوية وسيلته. حركات المصروف سجل مستقل بوسيلته حتى يبقى
// أثر الإضافة والتعديل والحذف بتاريخه ووسيلته، ويُرحَّل
// القديم من حركات الخزينة مرة واحدة عند إنشاء الجدول.
const expenseColumns = db.prepare(
  'PRAGMA table_info(expenses)'
).all();
if (!expenseColumns.some(c => c.name === 'payment_method')) {
  db.exec(
    "ALTER TABLE expenses ADD COLUMN payment_method " +
    "TEXT NOT NULL DEFAULT 'cash'"
  );
}
// نسخة قديمة قبل عمود created_by في حركات الخزينة:
// التعبئة أدناه تقرأه، وإضافته لاحقًا في قائمة
// createdByTables تأتي بعدها بنحو 600 سطر فكانت
// الاستعادة تنهار كل إقلاع. يُضاف هنا أولًا إن غاب.
const cashboxColumnsEarly = db.prepare(
  'PRAGMA table_info(cashbox_transactions)'
).all();
if (cashboxColumnsEarly.length > 0 &&
    !cashboxColumnsEarly.some(c => c.name === 'created_by')) {
  db.exec(
    'ALTER TABLE cashbox_transactions ' +
    'ADD COLUMN created_by INTEGER'
  );
}
const expenseMovementsExisted = db.prepare(
  "SELECT name FROM sqlite_master WHERE type = 'table' " +
  "AND name = 'expense_movements'"
).get();
// إنشاء الجدول وتعبئته معاملة واحدة (2.19.28، دفعة
// انقطاع الكهرباء 2): كانا خطوتين وحارس التعبئة «الجدول
// لم يكن موجودًا»، فقطع لحظة أول فتح بعد تحديث/استعادة
// قديمة يترك جدولًا فارغًا يخفي المصروفات القديمة من
// تقرير الربح بصمت دائم والدرج سليم فلا إشارة تكشفها.
// وإصلاح قاعدة تضررت فعلًا: جدول موجود لكنه فارغ وبنود
// مصروف في الخزينة — تُعبَّأ منه مرة واحدة؛ جدول فيه أي
// حركة لا يُلمس فلا ازدواج مع حركات سجلها البرنامج.
db.transaction(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS expense_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_id INTEGER NOT NULL,
      direction TEXT NOT NULL CHECK(direction IN ('in', 'out')),
      amount REAL NOT NULL CHECK(amount > 0),
      payment_method TEXT NOT NULL DEFAULT 'cash'
        CHECK(payment_method IN
          ('cash', 'card', 'wallet', 'instapay')),
      created_by INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_expense_movements_created
    ON expense_movements(created_at);
    CREATE INDEX IF NOT EXISTS idx_expense_movements_expense
    ON expense_movements(expense_id);
  `);
  const movementsCount = db.prepare(
    'SELECT COUNT(*) AS count FROM expense_movements'
  ).get().count;
  if (!expenseMovementsExisted || movementsCount === 0) {
    db.prepare(`
      INSERT INTO expense_movements (
        expense_id, direction, amount, payment_method,
        created_by, created_at
      )
      SELECT reference_id, direction, amount, 'cash',
        created_by, created_at
      FROM cashbox_transactions
      WHERE source IN (
        'expense', 'expense_reversal', 'expense_adjustment'
      ) AND reference_id IS NOT NULL
      ORDER BY id
    `).run();
  }
})();

// جداول المرحلة 3أ: المستخدمون وسجل العمليات. الإنشاء بـ
// CREATE TABLE IF NOT EXISTS آمن على القواعد القديمة والجديدة معًا.
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('owner', 'morning', 'evening')),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    permissions_override TEXT
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    username TEXT,
    action TEXT NOT NULL,
    entity TEXT,
    entity_id INTEGER,
    details TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_audit_log_created
  ON audit_log(created_at);

  CREATE INDEX IF NOT EXISTS idx_audit_log_user
  ON audit_log(user_id);

  -- فهرس نسبة العمليات (جولة 2026-12-25): استعلام audit_seq
  -- المرتبط (أول سطر تدقيق لعملية بعينها) يمسح السجل كله لكل
  -- دفعة عميل/مورد بلا هذا الفهرس، فيبطأ فتح شاشة البيع مع
  -- نمو السجل. غيابه في نسخة قديمة مقبول عند الاستعادة
  -- ويعيده بدء التشغيل، فلا رفع user_version.
  CREATE INDEX IF NOT EXISTS idx_audit_log_action_entity
  ON audit_log(action, entity, entity_id, id);
`);

// جدول الإعدادات: أزواج مفتاح/قيمة لنصوص وإعدادات
// الصيدلية والطباعة والتنبيهات. الإنشاء بـ CREATE TABLE IF NOT EXISTS
// آمن على القواعد القديمة والجديدة معًا ولا يغيّر أي بنية قائمة،
// لذلك لا يحتاج رفع user_version وفق قاعدة الترقيم أدناه. القائمة
// البيضاء للمفاتيح المسموحة تُفرض في Handler settings:update
// في index.js، لا هنا.
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  )
`);

// جداول المرحلة 6هـ: العملاء ومدفوعات البيع الآجل. الإنشاء بـ
// CREATE TABLE IF NOT EXISTS آمن على القواعد القديمة والجديدة
// معًا ولا يغيّر أي بنية قائمة، فلا يحتاج رفع user_version وفق
// قاعدة الترقيم أدناه. رصيد العميل المستحق لا يُخزَّن في عمود؛
// يُشتق دائمًا من آجل فواتيره ومدفوعاته وأرصدة مرتجعاته
// (انظر قسم العملاء في index.js).
db.exec(`
  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    created_by INTEGER,
    phone_normalized TEXT
  );

  CREATE TABLE IF NOT EXISTS customer_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL,
    amount REAL NOT NULL CHECK(amount > 0),
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    created_by INTEGER,

    FOREIGN KEY (customer_id) REFERENCES customers(id)
  );

  CREATE INDEX IF NOT EXISTS idx_customer_payments_customer
  ON customer_payments(customer_id);

  CREATE INDEX IF NOT EXISTS idx_customer_payments_created
  ON customer_payments(created_at);
`);

// وسيلة دفع سداد آجل العميل
// كانت كل دفعة آجل تُسجَّل نقد درج، فسداد
// العميل بمحفظة أو إنستا باي من بيته كان يرفع الدرج المتوقع
// بمبلغ لم يدخله ويصنع عجزًا وهميًا عند التقفيل. العمود
// إضافي PRAGMA-guarded كسوابقه، وافتراضيه 'cash' لأن كل
// الدفعات القديمة كانت فعلًا نقدًا دخل الدرج. القيم:
// cash/card/wallet/instapay — وغير النقدي لا يلمس الخزينة
// أبدًا ويُراجَع مع تسوية وسيلته في ملخص الوردية.
const customerPaymentColumns = db.prepare(
  'PRAGMA table_info(customer_payments)'
).all();

if (!customerPaymentColumns.some(
  column => column.name === 'payment_method'
)) {
  db.exec("ALTER TABLE customer_payments ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'cash'");
}

// المستلم عند تحصيل الآجل (دفعة الطباعة): كالمبيعات،
// يُحفظ عند كتابته فقط وNULL = غير مسجل/قديم.
if (!customerPaymentColumns.some(
  column => column.name === 'received_cash'
)) {
  db.exec('ALTER TABLE customer_payments ADD COLUMN received_cash REAL');
}

// الشراء الآجل من المورد
// فاتورة الشراء لم تعد مدفوعة كاملة كاش بالضرورة؛
// paid_now هو ما دُفع وقت الاستلام وpayment_method وسيلته
// (cash/card/wallet/instapay)، والباقي مستحق للمورد يُسدَّد
// لاحقًا من جدول supplier_payments ويُخصَّص لأقدم فاتورة
// مستحقة أولًا (FIFO — انظر index.js). الترحيل الرجعي: كل
// فاتورة سابقة لهذا الإصدار كانت مدفوعة كاملة نقدًا من الدرج
// فعلًا، فتُملأ paid_now = total وpayment_method = 'cash'
// في معاملة واحدة مع إضافة العمودين (انقطاع كهرباء بين
// الإضافة والتعبئة كان سيترك فواتير قديمة تبدو آجلة كلها).
// صف لاحق بقيمة فارغة في أي منهما يُفسَّر بنفس القاعدة
// (مدفوع كامل كاش) ويُستكمل هنا عند كل بدء تشغيل، فلا تظهر
// مستحقات وهمية من بيانات قديمة أو مستعادة أبدًا.
const purchasePaymentColumns = db.prepare(
  'PRAGMA table_info(purchases)'
).all();

db.transaction(() => {
  if (!purchasePaymentColumns.some(
    column => column.name === 'paid_now'
  )) {
    db.exec('ALTER TABLE purchases ADD COLUMN paid_now REAL');
  }

  if (!purchasePaymentColumns.some(
    column => column.name === 'payment_method'
  )) {
    db.exec('ALTER TABLE purchases ADD COLUMN payment_method TEXT');
  }

  db.prepare(
    'UPDATE purchases ' +
    'SET paid_now = COALESCE(paid_now, total), ' +
    "payment_method = COALESCE(payment_method, 'cash') " +
    'WHERE paid_now IS NULL OR payment_method IS NULL'
  ).run();
})();

// دفعات سداد مستحقات الموردين: كل دفعة
// لاحقة على فواتير آجلة صفٌّ هنا بمبلغها ووسيلتها ومنفّذها؛
// الكاش وحده يصنع حركة خزينة خارجة (في index.js داخل نفس
// معاملة الدفعة)، وغير النقدي ينقص تسوية وسيلته في ملخص
// الوردية. لا يُخزَّن رصيد المورد في عمود؛ يُشتق دائمًا:
// مستحق الفاتورة = total − paid_now − دفعات مخصصة لها
// FIFO − إزاحات مرتجعاتها، ولا ينزل تحت الصفر أبدًا.
// الإنشاء بـ CREATE TABLE IF NOT EXISTS آمن على القواعد
// القديمة والجديدة فلا يحتاج رفع user_version كسوابقه،
// ونسخة احتياطية سابقة لهذا الإصدار تُستعاد ثم يُنشأ
// الجدول عند بدء التشغيل.
db.exec(`
  CREATE TABLE IF NOT EXISTS supplier_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_id INTEGER NOT NULL,
    amount REAL NOT NULL CHECK(amount > 0),
    payment_method TEXT NOT NULL DEFAULT 'cash'
      CHECK(payment_method IN
        ('cash', 'card', 'wallet', 'instapay')),
    notes TEXT,
    created_by INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
  );

  CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier
  ON supplier_payments(supplier_id);

  CREATE INDEX IF NOT EXISTS idx_supplier_payments_created
  ON supplier_payments(created_at);
`);

// تقسيم مرتجع الشراء: قيمة المرتجع تخصم
// مستحق فاتورته أولًا (due_offset — دين لم يعد قائمًا فلا
// نقد يتحرك)، والفائض فوق المستحق وحده نقد داخل الدرج
// (cash_refund) بحركة خزينة، أو بوسيلة غير نقدية في عمود
// وسيلتها. مجموع due_offset والردود كلها يساوي
// total_refund دائمًا. الترحيل الرجعي: مرتجعات ما قبل هذا
// الإصدار كانت فواتيرها مدفوعة كاملة فاستُردت نقدًا كلها،
// فتُملأ cash_refund = total_refund وdue_offset = 0 في
// معاملة واحدة مع إضافة العمودين. وصف إجماليه موجب
// وتقسيمه كله صفر حالة مستحيلة شرعيًا (انقطاع/استعادة
// قديمة) يُعالج ذاتيًا عند كل تشغيل بنفس قاعدة الماضي:
// نقد كامل — بشرط أن تكون ردوده غير النقدية صفرًا أيضًا
// (2.19.18): مرتجع فائضه رُدّ فيزا/محفظة/إنستا باي لفاتورة
// مسددة كاملة تقسيمه الشرعي due_offset = cash_refund = 0
// وردّه في عمود وسيلته، فملؤه نقدًا كان يضاعفه في الكشف
// والمطبوعة ويصنع عجز درج وهميًا بقيمته. والصفوف التي
// فسدت بذلك الملء قبل هذا الإصلاح تُصلح بقاعدة لا لبس
// فيها: due_offset + الردود غير النقدية = total_refund
// بينما cash_refund موجب زائد فوقها (المجموع الشرعي
// due_offset + cash_refund + غير النقدي = total_refund
// دائمًا، فلا صف شرعي يحقق الشرط) — يُصفَّر الكاش الوهمي
// وحده، ولا حركة خزينة تقابله أصلًا فلا شيء يُعكس فيها.
// الصف القديم الشرعي ردّه كاش فعلًا (غير النقدي صفر)
// لا يمسّه الإصلاح.
const purchaseReturnSplitColumns = db.prepare(
  'PRAGMA table_info(purchase_returns)'
).all();

const hasPurchaseReturnColumn = (name) =>
  purchaseReturnSplitColumns.some(c => c.name === name);

db.transaction(() => {
  let cashRefundAdded = false;

  if (!hasPurchaseReturnColumn('due_offset')) {
    db.exec('ALTER TABLE purchase_returns ADD COLUMN due_offset REAL NOT NULL DEFAULT 0');
  }

  if (!hasPurchaseReturnColumn('cash_refund')) {
    db.exec('ALTER TABLE purchase_returns ADD COLUMN cash_refund REAL NOT NULL DEFAULT 0');
    cashRefundAdded = true;
  }

  // وسيلة رد فائض مرتجع الشراء: الفائض فوق مستحق الفاتورة
  // يرجع بالوسيلة المختارة؛ الكاش وحده في cash_refund وحركة
  // الخزينة، وغير النقدي في عمود وسيلته فينقص تسويتها.
  // الصفوف القديمة نقدية كما حدثت فعلًا. إنشاء الأعمدة هنا
  // قبل المعالجة الذاتية حتى تُفحص قيمها في نفس المعاملة
  // على قاعدة قديمة لا تعرفها بعد.
  if (!hasPurchaseReturnColumn('refund_method')) {
    db.exec(
      'ALTER TABLE purchase_returns ADD COLUMN refund_method TEXT'
    );
  }
  if (!hasPurchaseReturnColumn('card_refund')) {
    db.exec(
      'ALTER TABLE purchase_returns ' +
      'ADD COLUMN card_refund REAL NOT NULL DEFAULT 0'
    );
  }
  if (!hasPurchaseReturnColumn('wallet_refund')) {
    db.exec(
      'ALTER TABLE purchase_returns ' +
      'ADD COLUMN wallet_refund REAL NOT NULL DEFAULT 0'
    );
  }
  if (!hasPurchaseReturnColumn('instapay_refund')) {
    db.exec(
      'ALTER TABLE purchase_returns ' +
      'ADD COLUMN instapay_refund REAL NOT NULL DEFAULT 0'
    );
  }

  if (cashRefundAdded) {
    db.exec(
      'UPDATE purchase_returns SET cash_refund = total_refund'
    );
  }

  // إصلاح الصفوف الفاسدة بالملء القديم أولًا، ثم المعالجة
  // الذاتية للتقسيم الصفري الكامل وحده.
  db.prepare(
    'UPDATE purchase_returns SET cash_refund = 0 ' +
    'WHERE ROUND(total_refund * 100) > 0 ' +
    'AND ROUND(cash_refund * 100) > 0 ' +
    'AND ROUND(due_offset * 100) + ' +
    'ROUND(card_refund * 100) + ' +
    'ROUND(wallet_refund * 100) + ' +
    'ROUND(instapay_refund * 100) = ' +
    'ROUND(total_refund * 100)'
  ).run();

  db.prepare(
    'UPDATE purchase_returns SET cash_refund = total_refund ' +
    'WHERE ROUND(total_refund * 100) > 0 ' +
    'AND ROUND(due_offset * 100) + ' +
    'ROUND(cash_refund * 100) + ' +
    'ROUND(card_refund * 100) + ' +
    'ROUND(wallet_refund * 100) + ' +
    'ROUND(instapay_refund * 100) = 0'
  ).run();
})();

// البونص (دفعة الشراء والاستلام): سطر الشراء كمية مدفوعة
// (purchase_items.quantity كما هي) + كمية بونص مستلمة بلا
// مقابل، وإجمالي السطر من المدفوعة وحدها فيطابق ورقة
// المورد، بينما التشغيلة تستلم المجموع وتكلفتها مجمع
// قروش مخفف على كل المستلم (cost_pool_cents على
// received_quantity، والخارج التراكمي cost_out_* بتوزيع
// تراكمي فلا قرش يتيم). مرتجع الشراء يفصل خصم المورد
// الفعلي (total_refund كما كان: ما خُصم من المستحق أو
// رُدّ) عن قيمة المخزون الخارجة بالتكلفة المخففة، وفرق
// التسوية بينهما ظاهر، وما لم يُمتص منه في تكلفة متبقٍّ
// (تشغيلة صفرت) يبقى settlement_pnl_cents ليدخل الربح.
// الصفوف القديمة بونصها صفر ومجمعها NULL = سلوكها
// التاريخي بسعر وحدة التشغيلة حرفيًا. إضافات بفحص PRAGMA
// كسوابقها؛ نسخة أقدم تفتح القاعدة ترى كمية مدفوعة
// وإجماليًا مطابقًا للورقة وتكلفة تشغيلة مخففة، فلا
// تصنع مستحقًا وهميًا، لكنها لا تحدّث مجمع التكلفة؛
// لذلك رُفع user_version إلى 3 فلا تفتحها نسخة أقدم.
const bonusColumnsOf = (table) => db.prepare(
  'PRAGMA table_info(' + table + ')'
).all().map(column => column.name);

const bonusAddColumn = (table, name, definition) => {
  if (!bonusColumnsOf(table).includes(name)) {
    db.exec(
      'ALTER TABLE ' + table + ' ADD COLUMN ' + name + ' ' +
      definition
    );
  }
};

bonusAddColumn(
  'purchase_items', 'bonus_quantity',
  'INTEGER NOT NULL DEFAULT 0'
);
// إجمالي بند الشراء كما سُجل (جولة 20:29): يُختم عند
// الإدخال فلا يتحرك مع مجمع تكلفة التشغيلة بعد بيع أو
// مرتجع. NULL في صفوف سابقة/إصدار أقدم = اشتقاق احتياطي
// عند العرض، لا حقيقة مالية، فلا رفع user_version.
bonusAddColumn('purchase_items', 'line_total_cents', 'INTEGER');
bonusAddColumn('purchase_items', 'loose_value_cents', 'INTEGER');
bonusAddColumn('batches', 'received_quantity', 'INTEGER');
bonusAddColumn('batches', 'cost_pool_cents', 'INTEGER');
bonusAddColumn(
  'batches', 'cost_out_quantity', 'INTEGER NOT NULL DEFAULT 0'
);
bonusAddColumn(
  'batches', 'cost_out_cents', 'INTEGER NOT NULL DEFAULT 0'
);
bonusAddColumn(
  'purchase_returns', 'inventory_value_cents',
  'INTEGER NOT NULL DEFAULT 0'
);
bonusAddColumn(
  'purchase_returns', 'settlement_difference_cents',
  'INTEGER NOT NULL DEFAULT 0'
);
bonusAddColumn(
  'purchase_returns', 'settlement_pnl_cents',
  'INTEGER NOT NULL DEFAULT 0'
);
bonusAddColumn(
  'purchase_return_items', 'inventory_value_cents',
  'INTEGER NOT NULL DEFAULT 0'
);
bonusAddColumn(
  'purchase_return_items', 'supplier_deduction_cents',
  'INTEGER NOT NULL DEFAULT 0'
);

// جدول طلبات العملاء: دفتر طلبات الأدوية الناقصة —
// عميل سأل عن دواء غير متوفر فيُسجَّل طلبه، وعند وصول الصنف في
// فاتورة شراء لاحقة يُنبَّه الكاشير بالطالبين وأرقامهم. الإنشاء
// بـ CREATE TABLE IF NOT EXISTS آمن على القواعد القديمة والجديدة
// معًا ولا يغيّر أي بنية قائمة، فلا يحتاج رفع user_version وفق
// قاعدة الترقيم أدناه (كسوابق 2ب و4أ و6هـ). medicine_id بلا قيد
// FOREIGN KEY معلَن — كسابقة sales.customer_id — فسلامته تُفرض
// في طبقة التطبيق (فحص الوجود عند الإضافة)، واسم الصنف يُخزَّن
// لقطةً في medicine_name حتى يبقى الطلب مفهومًا ولو حُذف الدواء
// أو أُعيدت تسميته لاحقًا. الطالب قد لا يكون عميلًا مسجلًا في
// جدول customers، لذلك الاسم والهاتف نصّان حرّان هنا.
db.exec(`
  CREATE TABLE IF NOT EXISTS customer_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_name TEXT NOT NULL,
    phone TEXT,
    medicine_id INTEGER,
    medicine_name TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK(status IN ('pending', 'fulfilled', 'cancelled')),
    created_by INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    fulfilled_by INTEGER,
    fulfilled_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_customer_requests_medicine_status
  ON customer_requests(medicine_id, status);

  CREATE INDEX IF NOT EXISTS idx_customer_requests_status
  ON customer_requests(status);
`);

// صدق دفتر الطلبات: الأصل والمسلّم التراكمي عمودان
// إضافيان بفحص PRAGMA. الصفوف القديمة تبقى NULL فيهما
// لأن تسليمًا جزئيًا قديمًا محا الأصل من quantity،
// فلا نخترع «سُلّم X من أصل Y» لما لا نعرفه؛ الطلبات
// الجديدة وحدها تحمل الرقمين من أول يوم.
const customerRequestColumns = db.prepare(
  'PRAGMA table_info(customer_requests)'
).all();
if (!customerRequestColumns.some(
  column => column.name === 'original_quantity')) {
  db.exec(
    'ALTER TABLE customer_requests ' +
    'ADD COLUMN original_quantity INTEGER');
}
if (!customerRequestColumns.some(
  column => column.name === 'delivered_quantity')) {
  db.exec(
    'ALTER TABLE customer_requests ' +
    'ADD COLUMN delivered_quantity INTEGER');
}

// البيع بالشريط (الإصدار 2.0.0): بيع الدواء بالعلبة أو بالشريط.
// تعريف التعبئة على الدواء نفسه هو strips_per_box (عدد الشرائط
// في العلبة) وحده — NULL افتراضيًا: دواء بلا تعريف يباع بالعلبة
// فقط ويعمل كما كان دائمًا بالحرف، ولا تُعاد قراءة أي بيانات
// قائمة. عمود strip_price أُضيف هنا في 2.0.0 حين كان سعر الشريط
// حقلًا مستقلًا؛ (قاعدة المالك: الشريط دائمًا تمن
// العلبة ÷ عدد شرائطها مقرّبًا لأعلى لأقرب نصف جنيه) لم يعد
// يُكتب ولا يُقرأ في أي مسار، ويبقى في المخطط وفق قاعدة عدم
// حذف الأعمدة أبدًا. الإضافة بفحص PRAGMA كسوابقها فلا تحتاج
// رفع user_version وفق قاعدة الترقيم أدناه.
const medicineStripColumns = db.prepare(
  'PRAGMA table_info(medicines)'
).all();

if (!medicineStripColumns.some(column => column.name === 'strips_per_box')) {
  db.exec('ALTER TABLE medicines ADD COLUMN strips_per_box INTEGER');
}

if (!medicineStripColumns.some(column => column.name === 'strip_price')) {
  db.exec('ALTER TABLE medicines ADD COLUMN strip_price REAL');
}

// البيع بالبرشامة
// استبعاد مستوى الحباية السابق): tablets_per_box هو إجمالي عدد
// البرشامات (الحبايات) في العلبة الكاملة — اختياري تمامًا
// (NULL = الدواء لا يباع بالبرشامة ويعمل كما كان بالحرف)،
// ولا يوجد إلا مع تعريف شرائط ويقسمه بالتساوي دائمًا
// (برشامات الشريط الواحد = tablets_per_box / strips_per_box
// عدد صحيح — يُفرض عند الإدخال والتعديل في index.js). سعر
// البرشامة مشتق كسعر الشريط تمامًا ولا يُخزَّن مستقلًا أبدًا.
if (!medicineStripColumns.some(column => column.name === 'tablets_per_box')) {
  db.exec('ALTER TABLE medicines ADD COLUMN tablets_per_box INTEGER');
}

// الاسم العربي (رحلة الدواء): دليل الأدوية يحمل اسمًا عربيًا
// لكل صنف تقريبًا، وكان يُرمى عند الاستيراد فلا يجده بحث
// الكاونتر بالعربي. عمود نصي اختياري بفحص PRAGMA كسوابقه:
// قواعد قديمة تُرحَّل عند الفتح بلا فقد، وNULL يعني لا اسم
// عربي معروفًا بعد فيعمل الدواء كما كان بالحرف.
if (!medicineStripColumns.some(column => column.name === 'arabic_name')) {
  db.exec('ALTER TABLE medicines ADD COLUMN arabic_name TEXT');
}

// وحدة بيع بند الفاتورة: 0 = علبة (الافتراضي التاريخي لكل البنود
// القائمة والجديدة بالعلب)، 1 = شريط، 2 = برشامة
// 2.4.0، للأدوية معرّفة البرشامات فقط). عمود على sale_items بنفس
// نمط فحوص PRAGMA أعلاه، وبقيمة افتراضية رقمية فتبقى كل بنود
// الماضي علبًا دون أي تحديث رجعي.
const saleItemUnitColumns = db.prepare(
  'PRAGMA table_info(sale_items)'
).all();

if (!saleItemUnitColumns.some(column => column.name === 'unit')) {
  db.exec(
    'ALTER TABLE sale_items ADD COLUMN unit INTEGER NOT NULL DEFAULT 0'
  );
}

// جرد الشرائط المفتوحة: صف الجرد التاريخي يخص
// تشغيلة مقفلة دائمًا (unit = 0 وكمياته بالعلب)، وصف جرد الرصيد
// المفتوح يحمل unit = 1 وكمياته بالشرائط وopened_id مشيرًا إلى
// دفعة الفرط المعدودة، وbatch_id فيها هو تشغيلة مصدر الدفعة
// حتى تبقى تقارير الجرد والحركة مفهومة. جرد دفعة فرط برشامات
// يحمل unit = 2 وكمياته بالبرشامات.
const inventoryCountColumns = db.prepare(
  'PRAGMA table_info(inventory_counts)'
).all();

if (!inventoryCountColumns.some(column => column.name === 'opened_id')) {
  db.exec('ALTER TABLE inventory_counts ADD COLUMN opened_id INTEGER');
}

if (!inventoryCountColumns.some(column => column.name === 'unit')) {
  db.exec(
    'ALTER TABLE inventory_counts ADD COLUMN unit INTEGER NOT NULL DEFAULT 0'
  );
}

// قيمة تسوية الجرد مختومة وقت الجرد بالقروش (2.19.21):
// فائض منتهي الصلاحية قيمته صفر فلا يصنع ربحًا وهميًا،
// وعجز المنتهي خسارة بسعر الشراء. الصفوف القديمة NULL
// وتُحسب بالصيغة التاريخية كما كانت بلا رجعية.
if (!inventoryCountColumns.some(
  column => column.name === 'adjustment_value_cents'
)) {
  db.exec(
    'ALTER TABLE inventory_counts ADD COLUMN adjustment_value_cents INTEGER'
  );
}

// جداول البيع بالشريط: الرصيد المفتوح وتخصيصاته.
// opened_stock: دفعة فرط واحدة لكل علبة فُتحت تلقائيًا وقت بيع
// شريط (لا توجد خطوة فتح يدوية): التشغيلة المصدر ولقطة صلاحيتها
// وعدد شرائطها الكلي والمتبقي، وتكلفة العلبة الكاملة بالقروش
// الصحيحة وقت الفتح (box_cost_cents) وما خُصّص منها تراكميًا
// لتكلفة المبيعات (cost_out_cents) — منهما تُشتق تكلفة كل شريط
// بحساب قروش صحيح يغلق على تكلفة العلبة بالضبط (انظر
// sales:complete في index.js). الصف لا يُحذف أبدًا ولو فرغ
// (strips_remaining = 0) حتى يبقى مرجعًا لمرتجعات بنوده.
// sale_item_opened / sale_return_item_opened: تخصيصات بنود البيع
// ومرتجعاتها على دفعات الفرط، بموازاة sale_item_batches /
// sale_return_item_batches للعلب تمامًا: quantity بالشرائط و
// total_cost إجمالي تكلفة التخصيص بالجنيه بدقة قرشين (لا تكلفة
// وحدة كسرية)، وstrips_per_box لقطة لعدد شرائط العلبة وقت البيع
// حتى يبقى حساب مرتجع بند علبة غُطّي جزئيًا من الفرط صحيحًا ولو
// تغيّر تعريف الدواء لاحقًا بعد فراغ رصيده المفتوح.
db.exec(`
  CREATE TABLE IF NOT EXISTS opened_stock (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    medicine_id INTEGER NOT NULL,
    source_batch_id INTEGER NOT NULL,
    expiry_date TEXT NOT NULL,
    strips_total INTEGER NOT NULL,
    strips_remaining INTEGER NOT NULL,
    box_cost_cents INTEGER NOT NULL,
    cost_out_cents INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (medicine_id)
      REFERENCES medicines(id),

    FOREIGN KEY (source_batch_id)
      REFERENCES batches(id)
  );

  CREATE INDEX IF NOT EXISTS idx_opened_stock_medicine_expiry
  ON opened_stock(medicine_id, expiry_date);

  CREATE TABLE IF NOT EXISTS sale_item_opened (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_item_id INTEGER NOT NULL,
    opened_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    total_cost REAL NOT NULL,
    strips_per_box INTEGER NOT NULL,

    FOREIGN KEY (sale_item_id) REFERENCES sale_items(id),
    FOREIGN KEY (opened_id) REFERENCES opened_stock(id)
  );

  CREATE INDEX IF NOT EXISTS idx_sale_item_opened_sale_item
  ON sale_item_opened(sale_item_id);

  CREATE TABLE IF NOT EXISTS sale_return_item_opened (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_return_item_id INTEGER NOT NULL,
    opened_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    total_cost REAL NOT NULL,

    FOREIGN KEY (sale_return_item_id)
      REFERENCES sale_return_items(id),

    FOREIGN KEY (opened_id) REFERENCES opened_stock(id)
  );

  CREATE INDEX IF NOT EXISTS idx_sale_return_item_opened_item
  ON sale_return_item_opened(sale_return_item_id);
`);

// البيع بالبرشامة: لقطة «برشامات الشريط الواحد»
// على دفعة الفرط وتخصيصاتها. دفعة فرط برشامات (tablets_per_strip
// غير فارغ) عدّاداها strips_total/strips_remaining يعملان
// بالبرشامات لا بالشرائط (إجمالي العلبة بالبرشامات ومتبقيها)،
// فتعمل كل آليات التكلفة التراكمية الدقيقة بالقرش والاستعادة
// في المرتجعات كما هي بوحدة الدفعة الأصلية، وتعرض الواجهة
// المتبقي مفككًا (شرائط كاملة + برشامات) بالقسمة على اللقطة.
// دفعات الشرائط التاريخية تبقى فارغة اللقطة وتعمل كما كانت.
const openedTabletColumns = db.prepare(
  'PRAGMA table_info(opened_stock)'
).all();

if (!openedTabletColumns.some(column => column.name === 'tablets_per_strip')) {
  db.exec('ALTER TABLE opened_stock ADD COLUMN tablets_per_strip INTEGER');
}

const saleItemOpenedTabletColumns = db.prepare(
  'PRAGMA table_info(sale_item_opened)'
).all();

if (!saleItemOpenedTabletColumns.some(column => column.name === 'tablets_per_strip')) {
  db.exec('ALTER TABLE sale_item_opened ADD COLUMN tablets_per_strip INTEGER');
}

// أعمدة created_by (المرحلة 3أ): تُضاف هنا في نهاية الملف — بعد أن تكون
// كل الجداول المستهدفة قد أُنشئت أعلاه في نفس هذا الملف — وبفحص
// PRAGMA قبل كل ALTER، فتعمل على القواعد القديمة والجديدة دون كسر.
// تبقى user_version = 1 كما في سابقة المرحلة 2ب: كل عناصر هذه المرحلة
// تُطبَّق بشكل آمن ومتكرر (idempotent) عند كل بدء تشغيل.
const createdByTables = [
  'sales',
  'purchases',
  'expenses',
  'sale_returns',
  'purchase_returns',
  'inventory_counts',
  'cashbox_transactions'
];

for (const tableName of createdByTables) {
  const tableColumns = db.prepare(
    'PRAGMA table_info(' + tableName + ')'
  ).all();

  if (!tableColumns.some(column => column.name === 'created_by')) {
    db.exec(
      'ALTER TABLE ' + tableName + ' ADD COLUMN created_by INTEGER'
    );
  }
}

// جدول تقافيل الورديات:
// سجل دائم لكل تقفيل: الفترة والمستخدم والمتوقع من ملخص الوردية
// والمعدود فعليًا في الدرج والفرق بينهما. سجل كتابي فقط — لا
// يقرأه أي حساب مالي ولا يدخل في أي رصيد؛ قيمته رقابية بحتة
// (إثبات أن وردية قُفّلت وبمَ سلّم الكاشير الدرج). المبالغ
// بقروش صحيحة حتى لا تتسرب كسور عائمة لسجل رقابي. الإنشاء
// بـ CREATE TABLE IF NOT EXISTS آمن على القواعد القديمة
// والجديدة معًا فلا يحتاج رفع user_version كسوابقه.
db.exec(`
  CREATE TABLE IF NOT EXISTS shift_closings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    username TEXT,
    display_name TEXT,
    period_from TEXT NOT NULL,
    period_to TEXT NOT NULL,
    expected_cents INTEGER NOT NULL,
    counted_cents INTEGER NOT NULL,
    variance_cents INTEGER NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_shift_closings_created
  ON shift_closings(created_at);

  CREATE INDEX IF NOT EXISTS idx_shift_closings_user
  ON shift_closings(user_id);
`);

// رصيد أول الفترة التكاملي: معدود التقفيل السابق
// الذي بُني عليه متوقع هذا التقفيل، حتى يقرأ المالك السجل
// بلا إعادة حساب. التقفيلات القديمة تبقى بصفر كما سُجلت.
const shiftClosingColumns = db.prepare(
  'PRAGMA table_info(shift_closings)'
).all();

if (!shiftClosingColumns.some(
  column => column.name === 'opening_cents'
)) {
  db.exec(
    'ALTER TABLE shift_closings ' +
    'ADD COLUMN opening_cents INTEGER NOT NULL DEFAULT 0'
  );
}

// تسوية/تصفية المالك: المالك يستلم نقد الدرج آخر
// اليوم أو الصبح عن امبارح، فتقطع التسوية سلسلة التراكم
// وتبدأ الوردية التالية من صفر في كل الوسائل. سجل مستقل حتى
// لو كان المبلغ صفرًا (درج فارغ ووسائل غير نقدية فقط).
db.exec(`
  CREATE TABLE IF NOT EXISTS owner_settlements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    amount_cents INTEGER NOT NULL,
    expected_cents INTEGER NOT NULL,
    created_by INTEGER,
    username TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_owner_settlements_created
  ON owner_settlements(created_at);
`);

// حد القطع بمعرّف آخر حركة: دقة created_at ثانية واحدة،
// فحركة وقعت بعد تقفيل/تسوية في بقية ثانية القطع تحمل
// ختم الثانية نفسها وتضيع من السلسلة لو كان الحد زمنيًا
// فقط. يُحفظ أكبر معرّف حركة كان موجودًا قبل القطع، وما
// بعده يدخل السلسلة التالية ولو تشابه الختم. الصفوف
// القديمة بلا حد وتعمل بالحد الزمني كما كانت.
const shiftClosingCutoffColumns = db.prepare(
  'PRAGMA table_info(shift_closings)'
).all();

if (!shiftClosingCutoffColumns.some(
  column => column.name === 'cashbox_cutoff_id'
)) {
  db.exec(
    'ALTER TABLE shift_closings ' +
    'ADD COLUMN cashbox_cutoff_id INTEGER'
  );
}

const ownerSettlementCutoffColumns = db.prepare(
  'PRAGMA table_info(owner_settlements)'
).all();

const hasSettlementColumn = (name) =>
  ownerSettlementCutoffColumns.some(c => c.name === name);

if (!hasSettlementColumn('cashbox_cutoff_id')) {
  db.exec(
    'ALTER TABLE owner_settlements ADD COLUMN cashbox_cutoff_id INTEGER'
  );
}
if (!hasSettlementColumn('sales_cutoff_id')) {
  db.exec(
    'ALTER TABLE owner_settlements ADD COLUMN sales_cutoff_id INTEGER'
  );
}
if (!hasSettlementColumn('customer_payments_cutoff_id')) {
  db.exec(
    'ALTER TABLE owner_settlements ADD COLUMN customer_payments_cutoff_id INTEGER'
  );
}
if (!hasSettlementColumn('sale_returns_cutoff_id')) {
  db.exec(
    'ALTER TABLE owner_settlements ADD COLUMN sale_returns_cutoff_id INTEGER'
  );
}
if (!hasSettlementColumn('purchases_cutoff_id')) {
  db.exec(
    'ALTER TABLE owner_settlements ADD COLUMN purchases_cutoff_id INTEGER'
  );
}
if (!hasSettlementColumn('supplier_payments_cutoff_id')) {
  db.exec(
    'ALTER TABLE owner_settlements ADD COLUMN supplier_payments_cutoff_id INTEGER'
  );
}
if (!hasSettlementColumn('purchase_returns_cutoff_id')) {
  db.exec(
    'ALTER TABLE owner_settlements ADD COLUMN purchase_returns_cutoff_id INTEGER'
  );
}
if (!hasSettlementColumn('expense_movements_cutoff_id')) {
  db.exec(
    'ALTER TABLE owner_settlements ADD COLUMN expense_movements_cutoff_id INTEGER'
  );
}
if (!hasSettlementColumn('payment_corrections_cutoff_id')) {
  db.exec(
    'ALTER TABLE owner_settlements ADD COLUMN payment_corrections_cutoff_id INTEGER'
  );
}

// تجاوزات صلاحيات فردية
// JSON على صف المستخدم نفسه بصيغة
// {"add":[...],"remove":[...]} تُطبَّق فوق قالب دور المستخدم
// في index.js (permissionsForUser)؛ NULL تعني القالب كما هو.
// المالك لا يتأثر بها أبدًا (صلاحياته كاملة دائمًا). الإضافة
// بفحص PRAGMA كسوابقها فلا تحتاج رفع user_version.
const userOverrideColumns = db.prepare(
  'PRAGMA table_info(users)'
).all();

if (!userOverrideColumns.some(column => column.name === 'permissions_override')) {
  db.exec('ALTER TABLE users ADD COLUMN permissions_override TEXT');
}

// سؤال أمان استعادة كلمة مرور المالك
// المالك ): الاستعادة اليومية بسؤال يضبطه المالك
// بنفسه، وكود البائع الموقّع يبقى الحل الأخير لو نسي الإجابة
// أيضًا. الأعمدة على صف المستخدم نفسه: نص السؤال، وهاش
// الإجابة المطبّعة (scrypt ككلمة المرور — الإجابة المكشوفة لا
// تُحفظ أبدًا)، وعدّاد الإجابات الخاطئة المتتالية ودرجة القفل
// المتصاعد ونهايته بالمللي ثانية وقفل نهائي لا يفتحه إلا كود
// البائع، وأرضية ساعة (أكبر وقت رُصد) حتى لا يعبث تقديم ساعة
// الجهاز أو تأخيرها بعدّاد القفل. كلها إضافية PRAGMA-guarded
// كسوابقها؛ الصفوف القديمة بلا سؤال (NULL) فالاستعادة بالسؤال
// غير متاحة حتى يضبطه المالك من الإعدادات.
if (!userOverrideColumns.some(column => column.name === 'security_question')) {
  db.exec('ALTER TABLE users ADD COLUMN security_question TEXT');
}

if (!userOverrideColumns.some(column => column.name === 'security_answer_hash')) {
  db.exec('ALTER TABLE users ADD COLUMN security_answer_hash TEXT');
}

if (!userOverrideColumns.some(column => column.name === 'security_recovery_failures')) {
  db.exec('ALTER TABLE users ADD COLUMN security_recovery_failures INTEGER NOT NULL DEFAULT 0');
}

if (!userOverrideColumns.some(column => column.name === 'security_recovery_locked_until')) {
  db.exec('ALTER TABLE users ADD COLUMN security_recovery_locked_until INTEGER NOT NULL DEFAULT 0');
}

if (!userOverrideColumns.some(column => column.name === 'security_recovery_permanent_lock')) {
  db.exec('ALTER TABLE users ADD COLUMN security_recovery_permanent_lock INTEGER NOT NULL DEFAULT 0');
}

if (!userOverrideColumns.some(column => column.name === 'security_recovery_clock_floor')) {
  db.exec('ALTER TABLE users ADD COLUMN security_recovery_clock_floor INTEGER NOT NULL DEFAULT 0');
}

// كلمة مؤقتة إجبارية التغيير (جولة 2026-12-25): الكلمة التي
// يكتبها المالك عند إنشاء حساب وردية أو إعادة تعيينه يعرفها
// المالك، فأي عملية منسوبة للكاشير قبل تغييرها لا يستطيع
// نفيها. الراية تُرفع عند الإنشاء/إعادة التعيين فقط، والحسابات
// القائمة افتراضيها صفر فلا قفل جماعي عند التحديث، والمالك
// والتدريب لا تُرفع لهما أبدًا.
if (!userOverrideColumns.some(column => column.name === 'must_change_password')) {
  db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
}

// رقم هاتف مطبّع للعملاء
// نسخة مفهرسة من الهاتف بعد التطبيع المصري نفسه الذي
// تستخدمه مقارنات منع التكرار في index.js، تُكتب عند كل إضافة/
// تعديل عميل وتُستكمل للصفوف القديمة عند بدء التشغيل في
// index.js (حيث تعيش دالة التطبيع)، حتى تصبح مطابقة التكرار
// بحثًا مفهرسًا في SQL بدل مسح كل العملاء في الذاكرة عند كل
// إضافة. العمود لا يغيّر أي مقارنة: القيم تُشتق دائمًا من
// phone بدالة التطبيع نفسها.
const customerPhoneColumns = db.prepare(
  'PRAGMA table_info(customers)'
).all();

if (!customerPhoneColumns.some(column => column.name === 'phone_normalized')) {
  db.exec('ALTER TABLE customers ADD COLUMN phone_normalized TEXT');
}
// الفهرس خارج فرع إضافة العمود: قاعدة فيها العمود وفهرسه
// مفقود (نسخة قديمة/حذف يدوي) تستعيده عند كل إقلاع،
// وإلا رجع بحث التكرار مسحًا كاملًا بصمت.
db.exec('CREATE INDEX IF NOT EXISTS idx_customers_phone_normalized ON customers(phone_normalized)');

// دفتر ملاحظات الورديات
// نوته حرة لتسليم الورديات («الدواء الفلاني
// ناقص»، «اتصل بالمورد») — الكل يكتب، و«تم» تخفي الملاحظة
// من القائمة المفتوحة وتبقيها محفوظة باسم من أنجزها ووقته،
// والحذف متاح في أي وقت لصاحبها أو المالك ويُدوَّن في سجل
// التدقيق. جدول كتابي بحت: لا يدخل في أي حساب مالي أو
// مخزوني، وإنشاؤه بـ CREATE TABLE IF NOT EXISTS آمن على
// القواعد القديمة والجديدة فلا يحتاج رفع user_version
// كسوابقه. يعمل في وضع التدريب بقاعدته المنفصلة كالمعتاد.
db.exec(`
  CREATE TABLE IF NOT EXISTS shift_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    created_by INTEGER,
    author_name TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    done_by INTEGER,
    done_by_name TEXT,
    done_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_shift_notes_created
  ON shift_notes(created_at);
`);


// لا رصيد دائن للعميل أبدًا (قرار المالك،
// بيانات قديمة قد تحمل deferred_credit تجاوز دين
// العميل (ترحيل رجعي بالصيغة التراكمية بلا سقف دين) فيظهر
// رصيده سالبًا كأن له مالًا عند الصيدلية. العلاج ذاتي
// الإتمام عند كل تشغيل: الفائض فوق الدين يُعاد تصنيفه من
// أحدث مرتجعات العميل نقدًا خارجًا (cash_refund) مع حركة
// خزينة خارجة بتاريخ المرتجع نفسه وباسم منفّذه، فيعود
// الرصيد صفرًا كحد أدنى ويطابق الدرج ما خرج فعلًا وقتها.
// بعد العلاج لا عميل سالب، فالتشغيل التالي لا يمس شيئًا،
// والاستعادة من نسخة قديمة تُعالج بنفس الطريق عند فتحها.
{
  // الصيغة تشمل الدين الافتتاحي الفعّال وتستبعد الدفعات
  // المعكوسة كرصيد العميل الحي تمامًا: تجاهلهما كان يظن
  // عميلًا رحّلت الصيدلية دينه رصيدًا دائنًا فيسرق تخفيض
  // دينه ويزرع خروج كاش وهميًا عند كل إقلاع. الجدول
  // والعمود يُنشآن لاحقًا في هذا الملف، فعلى قاعدة قديمة
  // لم تصلهما بعد يُحسب غيابهما صفرًا/بلا استبعاد
  // (جولة 2026-12-25).
  const healHasOpening = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' " +
    "AND name = 'opening_balances'"
  ).get();
  const healPaymentColumns = db.prepare(
    'PRAGMA table_info(customer_payments)'
  ).all().map(column => column.name);
  const healOpeningSql = healHasOpening
    ? `+ COALESCE((SELECT SUM(MAX(0, ob.amount_cents -
          COALESCE(ob.reversed_amount_cents, 0)))
        FROM opening_balances ob
        WHERE ob.kind = 'customer' AND ob.party_id = c.id), 0)`
    : '';
  const healReversedSql =
    healPaymentColumns.includes('reversed_at')
      ? ' AND cp.reversed_at IS NULL' : '';
  const negativeCustomers = db.prepare(`
    SELECT c.id AS customer_id,
      COALESCE((SELECT SUM(ROUND(s.deferred_amount * 100))
        FROM sales s WHERE s.customer_id = c.id), 0)
      ${healOpeningSql}
      - COALESCE((SELECT SUM(ROUND(cp.amount * 100))
        FROM customer_payments cp
        WHERE cp.customer_id = c.id${healReversedSql}), 0)
      - COALESCE((SELECT SUM(ROUND(sr.deferred_credit * 100))
        FROM sale_returns sr JOIN sales s ON s.id = sr.sale_id
        WHERE s.customer_id = c.id), 0) AS balance_cents
    FROM customers c
  `).all().filter(row => row.balance_cents < 0);

  if (negativeCustomers.length > 0) {
    const healReturn = db.prepare(`
      UPDATE sale_returns
      SET deferred_credit = ?, cash_refund = ?
      WHERE id = ?
    `);
    const healCashbox = db.prepare(`
      INSERT INTO cashbox_transactions
        (direction, source, reference_id, amount, notes,
         created_at, created_by)
      VALUES ('out', 'sale_return', ?, ?, ?, ?, ?)
    `);

    db.transaction(() => {
      for (const customer of negativeCustomers) {
        let excessCents = -customer.balance_cents;
        const returns = db.prepare(`
          SELECT sr.id, sr.deferred_credit, sr.cash_refund,
                 sr.created_at, sr.created_by
          FROM sale_returns sr
          JOIN sales s ON s.id = sr.sale_id
          WHERE s.customer_id = ?
            AND ROUND(sr.deferred_credit * 100) > 0
          ORDER BY sr.id DESC
        `).all(customer.customer_id);

        for (const row of returns) {
          if (excessCents <= 0) break;
          const creditCents =
            Math.round(row.deferred_credit * 100);
          const movedCents = Math.min(creditCents, excessCents);
          healReturn.run(
            (creditCents - movedCents) / 100,
            (Math.round(row.cash_refund * 100) + movedCents) / 100,
            row.id
          );
          healCashbox.run(
            row.id,
            movedCents / 100,
            'تسوية مرتجع قديم: فائض فوق دين العميل صُرف نقدًا ' +
              'وقت المرتجع (لا رصيد دائن للعميل)',
            row.created_at,
            row.created_by
          );
          excessCents -= movedCents;
        }
      }
    })();
  }
}

// منع تكرار دائم لحركات الخزينة اليدوية والمصروفات:
// مفتاح المحاولة ونتيجتها يُحفظان في القاعدة نفسها داخل
// معاملة الحركة، فإعادة الإرسال بعد قطع كهرباء أو إعادة
// تشغيل ترجع النتيجة الأولى ولا تسجل حركة ثانية. الإنشاء
// بـ CREATE TABLE IF NOT EXISTS آمن على القواعد القديمة
// والجديدة ومتكرر عند كل بدء، فلا يحتاج رفع user_version
// كسوابقه؛ النسخ الأقدم بلا الجدول تُستعاد ثم يُنشأ هنا.
db.exec(`
  CREATE TABLE IF NOT EXISTS completed_attempt_requests (
    attempt_key TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    actor_id INTEGER,
    fingerprint TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_completed_attempt_requests_created
  ON completed_attempt_requests(created_at);
`);

// مرتجع عابر للوحدات (دفعة مرتجعات البيع): وحدة بند
// المرتجع نفسه قد تختلف عن وحدة بند البيع (شريطان عائدان
// من فاتورة «علبة + شريط») فتُختم على sale_return_items.unit
// (0 علبة/1 شريط/2 برشامة؛ NULL في القديم يعني وحدة بند
// البيع كما كان). ودفعة الفرط المولودة من شرائط عائدة من
// علبة مقفلة تُوسم from_sale_return حتى لا تُحسب علبة
// مفتوحة للفرط مرتين في قابلية مرتجع المورد وسقف الجرد:
// العلبة مباعة أصلًا في صافي المباع، وشرائطها العائدة
// مخزون مفتوح لا علبة مقفلة أبدًا. وفهارس بنود المرتجع
// وتخصيصاتها الناقصة لدفعة الأداء. كلها إضافية آمنة
// متكررة بفحص PRAGMA وIF NOT EXISTS فلا رفع user_version.
const saleReturnUnitColumns = db.prepare(
  'PRAGMA table_info(sale_return_items)'
).all();

if (!saleReturnUnitColumns.some(column => column.name === 'unit')) {
  db.exec('ALTER TABLE sale_return_items ADD COLUMN unit INTEGER');
}

const openedFromReturnColumns = db.prepare(
  'PRAGMA table_info(opened_stock)'
).all();

if (!openedFromReturnColumns.some(
  column => column.name === 'from_sale_return'
)) {
  db.exec('ALTER TABLE opened_stock ADD COLUMN from_sale_return INTEGER NOT NULL DEFAULT 0');
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_sale_return_items_return
  ON sale_return_items(sale_return_id);

  CREATE INDEX IF NOT EXISTS idx_sale_return_item_batches_item
  ON sale_return_item_batches(sale_return_item_id);
`);


// مجموعة أ (2026-12-24): رصيد افتتاحي وحجر تشغيلة وكمية
// صفرية صريحة. إصدار أقدم لا يعرف الحجر فيبيع المسحوبة،
// ولا يعرف قيود الافتتاح فيخفي مستحقًا/دينًا، ولا يستهلك
// الصفرية أولًا فينفصل الأساس عن الكمية — لذلك رُفع
// user_version إلى 4 بقاعدة الرفع أعلى الملف.
const groupAAddColumn = (table, name, definition) => {
  const cols = db.prepare('PRAGMA table_info(' + table + ')')
    .all().map(column => column.name);
  if (!cols.includes(name)) {
    db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + name +
      ' ' + definition);
  }
};
groupAAddColumn('purchases', 'is_opening_stock',
  'INTEGER NOT NULL DEFAULT 0');
groupAAddColumn('purchases', 'opening_counterpart', 'TEXT');
groupAAddColumn('batches', 'zero_cost_quantity',
  'INTEGER NOT NULL DEFAULT 0');
groupAAddColumn('batches', 'recalled_at', 'TEXT');
groupAAddColumn('batches', 'recall_reason', 'TEXT');
groupAAddColumn('batches', 'recalled_by', 'INTEGER');
groupAAddColumn('opened_stock', 'zero_cost_quantity',
  'INTEGER NOT NULL DEFAULT 0');
groupAAddColumn('sale_item_batches', 'zero_quantity',
  'INTEGER NOT NULL DEFAULT 0');
groupAAddColumn('sale_return_item_batches', 'zero_quantity',
  'INTEGER NOT NULL DEFAULT 0');
groupAAddColumn('sale_item_opened', 'zero_quantity',
  'INTEGER NOT NULL DEFAULT 0');
groupAAddColumn('sale_return_item_opened', 'zero_quantity',
  'INTEGER NOT NULL DEFAULT 0');
groupAAddColumn('inventory_counts', 'expiry_date_snapshot',
  'TEXT');

db.exec(`
  CREATE TABLE IF NOT EXISTS opening_balances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK(kind IN ('supplier', 'customer')),
    party_id INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
    reversed_amount_cents INTEGER NOT NULL DEFAULT 0,
    ledger_date TEXT,
    note TEXT,
    reversal_reason TEXT,
    reversed_at TEXT,
    created_by INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_opening_balances_party
  ON opening_balances(kind, party_id, id);
`);

// تعبئة رجعية مرة واحدة للكمية الصفرية من سجل الجرد:
// فائض بقيمة صفر يزيدها وعجز لاحق يستهلكها أولًا، بنفس
// منطق zeroValueQuantity القديم، ومقصوصة على الكمية
// الحالية. علامة في settings حتى لا تُعاد بعد خروج فعلي
// استهلكها (إعادة التشغيل لا تبعثها).
const groupABackfillDone = db.prepare(
  "SELECT value FROM settings WHERE key = 'group_a_zero_backfill'"
).get();
if (!groupABackfillDone) {
  db.transaction(() => {
    const countRows = db.prepare(`
      SELECT batch_id, opened_id, difference,
             adjustment_value_cents
      FROM inventory_counts ORDER BY id ASC
    `).all();
    const batchZero = new Map();
    const openedZero = new Map();
    for (const row of countRows) {
      const map = row.opened_id ? openedZero : batchZero;
      const key = row.opened_id || row.batch_id;
      let zero = map.get(key) || 0;
      if (row.difference > 0 &&
          row.adjustment_value_cents === 0) {
        zero += row.difference;
      } else if (row.difference < 0) {
        zero = Math.max(0, zero + row.difference);
      }
      map.set(key, zero);
    }
    for (const [batchId, zeroRaw] of batchZero) {
      const batch = db.prepare(
        'SELECT quantity, received_quantity FROM batches WHERE id = ?'
      ).get(batchId);
      if (!batch) continue;
      const zero = Math.min(zeroRaw, Math.max(0, batch.quantity));
      if (zero <= 0) continue;
      // المستلم القديم شمل فائض الصفر؛ مقطع المجمع الجديد
      // للمقيّمة فقط فلا تُخفف تكلفتها بالصفرية.
      const received = batch.received_quantity === null ||
          batch.received_quantity === undefined
        ? null
        : Math.max(0, batch.received_quantity - zero);
      db.prepare(
        'UPDATE batches SET zero_cost_quantity = ?, ' +
        'received_quantity = ? WHERE id = ?'
      ).run(zero, received, batchId);
    }
    for (const [openedId, zeroRaw] of openedZero) {
      const lot = db.prepare(
        'SELECT strips_total, strips_remaining FROM opened_stock WHERE id = ?'
      ).get(openedId);
      if (!lot) continue;
      const zero = Math.min(
        zeroRaw, Math.max(0, lot.strips_remaining));
      if (zero <= 0) continue;
      // إجمالي الفرط الجديد فيزيائي شامل الصفرية؛
      // المقيّم = الإجمالي − الصفرية الحالية.
      db.prepare(
        'UPDATE opened_stock SET zero_cost_quantity = ?, ' +
        'strips_total = strips_total + ? WHERE id = ?'
      ).run(zero, zero, openedId);
    }
    db.prepare(
      'UPDATE inventory_counts SET expiry_date_snapshot = (' +
      'SELECT b.expiry_date FROM batches b ' +
      'WHERE b.id = inventory_counts.batch_id) ' +
      'WHERE expiry_date_snapshot IS NULL'
    ).run();
    db.prepare(
      "INSERT INTO settings (key, value) VALUES " +
      "('group_a_zero_backfill', '1') " +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run();
  })();
}

// ===== مجموعة ج (تدقيق/نزاع + نهاية سنة): إضافات آمنة =====
// كلها أعمدة/جدول إضافية بفحص PRAGMA وبلا رفع user_version
// بقاعدة الرفع أعلى الملف: إصدار أقدم يكتب NULL فيها فلا
// تصير حقيقة مالية كاذبة عند العودة للأحدث — لقطة غائبة
// تُعرض غائبة، والأرصدة نفسها لا تعتمد على أيٍّ منها.
function groupCAddColumn(table, column, definition) {
  const cols = db.prepare(
    'PRAGMA table_info(' + table + ')'
  ).all();
  if (cols.length &&
      !cols.some((c) => c.name === column)) {
    db.exec(
      'ALTER TABLE ' + table + ' ADD COLUMN ' +
      column + ' ' + definition
    );
  }
}
// لقطة اسم المنفذ الظاهر ودوره وقت العملية في التدقيق:
// إعادة تسمية/تعطيل/تغير دور لاحقًا لا يعيد كتابة الماضي.
groupCAddColumn('audit_log', 'actor_display_name', 'TEXT');
groupCAddColumn('audit_log', 'actor_role', 'TEXT');
// عمود ظل بحث السجل: نسخة مطبّعة من التفاصيل واسمَي
// المنفذ تُكتب مع الصف وتُعبَّأ رجعيًا للقديم، فبحث
// LIKE '%x%' يمسح نصًا جاهزًا بدل تطبيع كل صف عند كل
// بحث. بلا فهرس: LIKE ببادئة وايلدكارد لا يستخدمه.
groupCAddColumn('audit_log', 'search_norm', 'TEXT');
// مصحح حركة الخزينة العكسية بجانب صاحب الوردية الأصلي.
groupCAddColumn('cashbox_transactions', 'corrected_by', 'INTEGER');
// ختم تصنيف/اسم المصروف على حركته وقت إنشائها: تفصيل
// سنة منتهية لا يتغير بتعديل تصنيف لاحق. القديم يُملأ
// مرة من صف المصروف الحالي (أفضل ما هو متاح)، وحركة
// مصروف محذوف قبل الختم تبقى بلا تصنيف فتُعرض كذلك.
groupCAddColumn('expense_movements', 'category_snapshot', 'TEXT');
groupCAddColumn('expense_movements', 'title_snapshot', 'TEXT');
// شرط وجود رخيص قبل التعبئة عند كل إقلاع: SELECT 1
// يقف عند أول صف يحتاجها، وبلا صف لا تُنفذ كتابة
// UPDATE أصلًا — البيانات الناتجة كما كانت حرفيًا.
const expenseSnapshotPending = db.prepare(`
  SELECT 1 AS pending FROM expense_movements
  WHERE category_snapshot IS NULL
    AND EXISTS (
      SELECT 1 FROM expenses e
      WHERE e.id = expense_movements.expense_id)
  LIMIT 1
`).get();
if (expenseSnapshotPending) db.prepare(`
  UPDATE expense_movements
  SET category_snapshot = (
        SELECT e.category FROM expenses e
        WHERE e.id = expense_movements.expense_id),
      title_snapshot = (
        SELECT e.title FROM expenses e
        WHERE e.id = expense_movements.expense_id)
  WHERE category_snapshot IS NULL
    AND EXISTS (
      SELECT 1 FROM expenses e
      WHERE e.id = expense_movements.expense_id)
`).run();
// ختم إجماليات الوسائل غير النقدية وعدد عملياتها بصف
// التقفيل: حذف تحصيل لاحق لا يغير ورقة موقعة. القديم
// NULL = لم يُختم وقتها، لا صفرًا مخترعًا.
for (const column of [
  'card_total_cents', 'card_count',
  'wallet_total_cents', 'wallet_count',
  'instapay_total_cents', 'instapay_count'
]) {
  groupCAddColumn('shift_closings', column, 'INTEGER');
}
// اسم منفذ المستند لقطة وقت إنشائه للمطبوعات الثلاث
// (بيع/شراء/تحصيل): إعادة الطباعة بعد إعادة تسمية
// الحساب تسمي من نفّذ فعلًا لا اسم اليوم.
for (const table of ['sales', 'purchases', 'customer_payments']) {
  groupCAddColumn(table, 'executor_name', 'TEXT');
  const executorPending = db.prepare(
    'SELECT 1 AS pending FROM ' + table +
    ' WHERE executor_name IS NULL ' +
    'AND created_by IS NOT NULL LIMIT 1'
  ).get();
  if (executorPending) db.prepare(
    'UPDATE ' + table + ' SET executor_name = (' +
    'SELECT COALESCE(u.display_name, u.username) FROM users u ' +
    'WHERE u.id = ' + table + '.created_by) ' +
    'WHERE executor_name IS NULL AND created_by IS NOT NULL'
  ).run();
}
// سطور تصحيح الدفعات: حذف/عكس/نقل دفعة يترك سطرًا لا
// يُمحى داخل كشف الطرف نفسه (تاريخ أصلي وتصحيح ومبلغ
// ووسيلة وجامع وسبب ومصحح ورصيد قبل/بعد)، فالورقة
// القديمة والجديدة تتفسران من الكشف نفسه. سجل عرض
// وتدقيق فقط: لا يدخل أي رصيد، فالرصيد من الصفوف
// الحية كما كان حرفيًا.
db.exec(`
  CREATE TABLE IF NOT EXISTS payment_corrections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    party_type TEXT NOT NULL CHECK(party_type IN ('customer', 'supplier')),
    party_id INTEGER NOT NULL,
    other_party_id INTEGER,
    payment_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN
      ('delete', 'reverse', 'transfer_out', 'transfer_in')),
    amount_cents INTEGER NOT NULL,
    payment_method TEXT,
    original_created_at TEXT,
    collected_by INTEGER,
    collected_by_name TEXT,
    notes TEXT,
    reason TEXT,
    corrected_by INTEGER,
    corrected_by_name TEXT,
    balance_before_cents INTEGER,
    balance_after_cents INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_payment_corrections_party
  ON payment_corrections(party_type, party_id, id);
`);

// ===== مجموعة د (تفكيك العلب دفعة 1): بقايا فرط افتتاحية =====
// opening_loose_quantity على دفعة الفرط: كمية البقايا كما
// دخلت يوم النقل بأصغر وحدة (أقل من علبة كاملة)، وسقف
// جردها = هي − صافي مباعها لا إجمالي العلبة، فلا يبعث
// الجرد الشريط الناقص ربحًا وهميًا. NULL في كل دفعة عادية
// (فتح تلقائي/مرتجع) كما كان حرفيًا، وإصدار أقدم يكتب
// NULL في دفعاته هو فلا تصير حقيقة مالية كاذبة عند
// العودة — لذلك بلا رفع user_version بقاعدة الرفع أعلى
// الملف. بيع البقايا نفسه يعمل بآلية الفرط القائمة:
// strips_total علبة كاملة وcost_out مضبوط سلفًا بتكلفة
// الناقص قبل النظام فلا يدخل تكلفة بيع اليوم.
groupCAddColumn('opened_stock', 'opening_loose_quantity', 'INTEGER');


// ===== دفعات تعديل/حذف المستندات 1 و2 و4 (2026-12-24) =====
// عكس مرتجع شراء جزئي مستند سالب جديد في purchase_returns
// مرتبط بالأصلي (reversal_of_id) وبنوده في جدول مستقل،
// ودفعة تاريخية معكوسة يبقى صفها موسومًا بدل محوه،
// وتصحيح معدود آخر تقفيل يوسم ورقته بالقديم والسبب.
// إصدار أقدم يجهل الوسم والمستند السالب فيقرأ مستحق
// المورد ودين العميل وكمية المرتجع غلطًا، لذلك رُفع
// user_version إلى 5 بقاعدة الرفع أعلى الملف: قاعدة
// فتحها هذا الإصدار لا يفتحها الأقدم بعدها.
groupCAddColumn('purchase_returns', 'reversal_of_id', 'INTEGER');
groupCAddColumn(
  'purchase_return_items', 'zero_quantity',
  'INTEGER NOT NULL DEFAULT 0');
groupCAddColumn(
  'purchase_return_items', 'settlement_pnl_cents',
  'INTEGER NOT NULL DEFAULT 0');
for (const table of ['customer_payments', 'supplier_payments']) {
  groupCAddColumn(table, 'reversed_at', 'TEXT');
  groupCAddColumn(table, 'reversal_reason', 'TEXT');
  groupCAddColumn(table, 'reversed_by', 'INTEGER');
}
groupCAddColumn(
  'shift_closings', 'counted_before_correction_cents', 'INTEGER');
groupCAddColumn(
  'shift_closings', 'counted_correction_reason', 'TEXT');
groupCAddColumn(
  'shift_closings', 'counted_corrected_at', 'TEXT');
groupCAddColumn(
  'shift_closings', 'counted_corrected_by', 'INTEGER');
// حدود قطع وسائل فترة التقفيل (قاعدة أحمد 2026-12-25:
// الورديتان تكملان على فلوس بعض والتقفيل آخر الليل):
// ختم الفيزا/المحفظة/إنستا باي صار لفترة المال كلها بكل
// المنفذين من آخر تقفيل/تسوية، فحركة وسيلة وقعت بعد تقفيل
// في بقية ثانيته تحمل ختم الثانية نفسها وتضيع من الفترة
// التالية لو كان الحد زمنيًا فقط — نفس سبب cashbox_cutoff_id
// وحدود تسوية المالك حرفيًا. أعمدة إضافية NULL في القديم
// تعني العمل بالحد الزمني كما كان، فلا رفع user_version
// بقاعدة الرفع أعلى الملف.
for (const column of [
  'sales_cutoff_id', 'customer_payments_cutoff_id',
  'sale_returns_cutoff_id', 'purchases_cutoff_id',
  'supplier_payments_cutoff_id', 'purchase_returns_cutoff_id',
  'expense_movements_cutoff_id', 'payment_corrections_cutoff_id'
]) {
  groupCAddColumn('shift_closings', column, 'INTEGER');
}
db.exec(`
  CREATE TABLE IF NOT EXISTS purchase_return_reversal_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reversal_id INTEGER NOT NULL,
    original_return_item_id INTEGER NOT NULL,
    purchase_item_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    zero_quantity INTEGER NOT NULL DEFAULT 0,
    inventory_value_cents INTEGER NOT NULL DEFAULT 0,
    supplier_deduction_cents INTEGER NOT NULL DEFAULT 0,
    restored_due_cents INTEGER NOT NULL DEFAULT 0,
    surplus_reversed_cents INTEGER NOT NULL DEFAULT 0,
    basis_restored_cents INTEGER NOT NULL DEFAULT 0,
    settlement_pnl_cents INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (reversal_id) REFERENCES purchase_returns(id),
    FOREIGN KEY (original_return_item_id)
      REFERENCES purchase_return_items(id),
    FOREIGN KEY (purchase_item_id) REFERENCES purchase_items(id),
    FOREIGN KEY (batch_id) REFERENCES batches(id)
  );
  CREATE INDEX IF NOT EXISTS idx_purchase_return_reversal_items_reversal
  ON purchase_return_reversal_items(reversal_id);
  CREATE INDEX IF NOT EXISTS idx_purchase_return_reversal_items_original
  ON purchase_return_reversal_items(original_return_item_id);
  CREATE INDEX IF NOT EXISTS idx_purchase_returns_reversal_of
  ON purchase_returns(reversal_of_id);
`);

// ===== فاتورة بيع سابق (مسجلة متأخرًا) =====
// تاريخ البيع الفعلي (sale_date) منفصل عن تاريخ التسجيل
// الحقيقي (created_at) الذي لا يُكتب رجعيًا أبدًا، فيقع
// الربح والمخزون في فترة التسجيل موسومين. مكان الفلوس
// يقرر حركة الدرج: تقفيل سابق = لا حركة درج اليوم وربط
// بالتقفيل المختوم كتفسير فرق دون فتحه. أعمدة إضافية
// بفحص PRAGMA وبلا رفع user_version: إصدار أقدم يكتب
// NULL/صفرًا في فواتيره هو فلا حقيقة مالية كاذبة.
groupCAddColumn('sales', 'is_backdated',
  'INTEGER NOT NULL DEFAULT 0');
groupCAddColumn('sales', 'sale_date', 'TEXT');
groupCAddColumn('sales', 'backdated_reason', 'TEXT');
groupCAddColumn('sales', 'backdated_money_location', 'TEXT');
groupCAddColumn('sales', 'backdated_closing_id', 'INTEGER');

// فهارس batch_id (أداء سقف الجرد): سقف الجرد الفيزيائي
// يجمع لكل تشغيلة مشتراها ومرتجع شرائها وعكس مرتجعها
// ومباعها ومرتجع بيعها وعلبها المفتوحة بستة استعلامات
// WHERE batch_id/source_batch_id = ? — بلا فهرس كل واحد
// مسح كامل لجدوله يكبر مع عمر الصيدلية، وبها بحث فهرسي.
// فهارس idx_* يجوز غيابها في نسخة استعادة قديمة لأن
// الإقلاع يعيدها، وبصمة الاستعادة مجددة بها في الدفعة
// نفسها فلا تُرفض نسخ هذا الإصدار.
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_sale_item_batches_batch
  ON sale_item_batches(batch_id);
  CREATE INDEX IF NOT EXISTS idx_sale_return_item_batches_batch
  ON sale_return_item_batches(batch_id);
  CREATE INDEX IF NOT EXISTS idx_purchase_items_batch
  ON purchase_items(batch_id);
  CREATE INDEX IF NOT EXISTS idx_purchase_return_items_batch
  ON purchase_return_items(batch_id);
  CREATE INDEX IF NOT EXISTS idx_purchase_return_reversal_items_batch
  ON purchase_return_reversal_items(batch_id);
  CREATE INDEX IF NOT EXISTS idx_opened_stock_source_batch
  ON opened_stock(source_batch_id);
`);

// ترقيم إصدار المخطط: كل ما سبق (إنشاء الجداول وفحوص
// الأعمدة والتعبئات) يعمل كما هو على القواعد القديمة،
// وبعد اكتماله تُختم القاعدة بالإصدار 5 (دفعة التثبيت
// والترقية) فلا يفتحها إصدار أقدم بعدها. قاعدة الرفع
// مكتوبة عند SUPPORTED_USER_VERSION أعلى الملف: لا رفع
// مع كل عمود آمن، فقط حين NULL/افتراضي من قديم يصير
// حقيقة مالية عند العودة للأحدث.
const schemaVersion = db.pragma('user_version', { simple: true });

if (schemaVersion < SUPPORTED_USER_VERSION) {
  db.pragma('user_version = ' + SUPPORTED_USER_VERSION);
}

// مسار ملف القاعدة الحالي: يُصدَّر كخاصية على كائن
// الاتصال نفسه — دون تغيير شكل التصدير (module.exports = db) —
// حتى تستخدمه عمليات النسخ الاحتياطي والاستعادة في index.js
// (db.backup والاستبدال بعد الإغلاق) دون إعادة اشتقاق المسار.
db.__dbPath = dbPath;

module.exports = db;