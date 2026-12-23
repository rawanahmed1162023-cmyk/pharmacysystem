const {
  app, BrowserWindow, ipcMain, dialog, Menu, shell
} = require('electron');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
// وحدة Excel النقية بناء/قراءة xlsx بمكتبات Node فقط.
const { buildXlsx, parseXlsx, parseXlsxRows } = require('./xlsx');

let db;
let mainWindow = null;
let dbClosed = false;

// تأكيد الخروج:
// إغلاق نافذة البرنامج يسأل «متأكد إنك هتغادر؟» بدل
// الإغلاق الفوري، ولو فيه سلة بيع مفتوحة تقول الرسالة ذلك
// صراحة وتدي خيارين: الرجوع للسلة أو إكمال الإغلاق. السلة
// تعيش في الواجهة، فهي تُبلّغ العملية الرئيسية بعدد
// أصنافها عند كل تغيير فيها (app:cartState من renderSaleItems
// نقطة المرور الواحدة لكل تعديلات السلة)، والعدد يُصفَّر
// عند كل تحميل جديد للصفحة حتى لا يبقى علم قديم يحبس
// الخروج أو يفوّت سلة مفتوحة. التأكيد يسبق مسار الإغلاق
// الطبيعي كله فلا يمس نسخة الإغلاق الاحتياطية: الإلغاء
// يبقي الجلسة والسلة كما هما، والتأكيد يكمل الإغلاق
// المعتاد بباك أب الإغلاق. الإغلاقات الداخلية (استعادة
// نسخة احتياطية تعيد التشغيل) تتجاوز التأكيد بعلم صريح،
// ودخول/خروج وضع التدريب يستخدم app.exit فلا يمر هنا
// أصلًا. القفل التلقائي بعد خمول ساعتين قفلٌ لا خروج فلا
// تأكيد فيه.
let rendererCartCount = 0;
let exitConfirmed = false;
let internalQuit = false;

ipcMain.on('app:cartState', (event, count) => {
  const parsed = Number(count);
  rendererCartCount =
    Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
});

// معالج طلب إغلاق النافذة: يمنع الإغلاق
// الفوري ويعرض التأكيد؛ «الرجوع للسلة» (الافتراضي الآمن)
// يبقي كل شيء كما هو، و«إكمال الإغلاق» يعلم التأكيد ثم
// يعيد الإغلاق فيمر في مساره الطبيعي (باك أب الإغلاق في
// before-quit كما هو حرفيًا).
function handleWindowCloseRequest(win, event) {
  if (exitConfirmed || internalQuit) {
    return;
  }

  event.preventDefault();

  const cartOpen = rendererCartCount > 0;

  dialog.showMessageBox(win, {
    type: 'question',
    title: 'برشامة Bershama',
    message: 'متأكد إنك هتغادر؟',
    detail: cartOpen
      ? 'فيه فاتورة بيع مفتوحة في السلة (' + rendererCartCount +
        ' صنف) لسه ما اتممتش، وإكمال الإغلاق هيمسحها.'
      : undefined,
    buttons: cartOpen
      ? ['الرجوع للسلة', 'إكمال الإغلاق']
      : ['رجوع', 'إكمال الإغلاق'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }).then(({ response }) => {
    if (response === 1) {
      exitConfirmed = true;
      win.close();
    }
  }).catch(() => {
    // فشل عرض التأكيد لا يغلق البرنامج ولا يمس الجلسة.
  });
}

// نسخة واحدة فقط من البرنامج: نسختان على نفس قاعدة
// البيانات المحلية تعرضان الحركات المتزامنة والنسخ الاحتياطي
// للخطر. إن لم نحصل على القفل نخرج فورًا قبل إنشاء أي نافذة أو
// فتح القاعدة، وعند محاولة تشغيل نسخة ثانية نركّز النافذة القائمة.
const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
}

// تثبيت مسار بيانات المستخدم على الاسم الأصلي «pharmacysystem»
// مهما تغيّر الاسم التجاري للمنتج (الاسم
// التجاري هو «برشامة Bershama» بقرار المالك): قاعدة بيانات
// العميل وتفعيله يعيشان في هذا المجلد، وأي نقل للمسار يعني
// بداية فارغة عند العميل. التثبيت هنا قبل أي قراءة للمسار.
app.setPath(
  'userData',
  path.join(app.getPath('appData'), 'pharmacysystem')
);

// ---------------------------------------------------------------------------
// وضع العرض والتدريب: علامة ملف في مجلد بيانات
// النسخة الحقيقية. عند وجودها يبدأ البرنامج على مجلد بيانات مستقل
// تمامًا (قاعدة تجريبية منفصلة) تُزرع فيها بيانات وهمية، فلا تُفتح
// قاعدة البيانات الحقيقية ولا تُمس بأي شكل أثناء العرض أو التدريب.
// القرار يُتخذ هنا قبل require('./database') لأن database.js يبني
// مسار القاعدة من userData لحظة تحميله.
// ---------------------------------------------------------------------------
const REAL_USER_DATA_PATH = app.getPath('userData');

// إنشاء مجلد بيانات المستخدم دفاعيًا قبل أي قراءة أو فتح قاعدة:
// على بروفايل ويندوز نظيف قد لا يكون المجلد موجودًا بعد (إنشاء
// Chromium له افتراض غير مضمون)، وغيابه كان يُسقط أول إقلاع وأول
// دخول تدريب في حوار طوارئ «تعذر فتح البيانات» بلا أي تلف فعلي.
// الفشل هنا لا يُسكت عنه في السجل، لكنه لا يوقف الإقلاع وحده:
// فتح القاعدة بعده إما ينجح (المجلد وُجد بوسيلة أخرى) أو يفشل
// برسالة عربية مفسرة في مسار الطوارئ.
try {
  fs.mkdirSync(REAL_USER_DATA_PATH, { recursive: true });
} catch (mkdirError) {
  console.error(
    'تعذر إنشاء مجلد بيانات المستخدم:', REAL_USER_DATA_PATH, mkdirError
  );
}

const TRAINING_FLAG_PATH = path.join(
  REAL_USER_DATA_PATH,
  'training-mode.flag'
);
// ملف جانبي صغير يحمل اسم الصيدلية الحقيقية إلى وضع التدريب
// يُكتب لحظة الدخول من الإعدادات
// الحقيقية، فيظهر اسم صيدلية المالك نفسه داخل وضع التدريب بدل
// أي اسم تجريبي — من غير فتح قاعدة البيانات الحقيقية إطلاقًا.
const TRAINING_NAME_PATH = path.join(
  REAL_USER_DATA_PATH,
  'training-pharmacy-name.txt'
);
let TRAINING_MODE = false;
try {
  const flagStat = fs.statSync(TRAINING_FLAG_PATH);
  if (Date.now() - flagStat.mtimeMs <= 12 * 60 * 60 * 1000) {
    TRAINING_MODE = true;
  } else {
    fs.unlinkSync(TRAINING_FLAG_PATH);
    try { fs.unlinkSync(TRAINING_NAME_PATH); } catch (e) {}
  }
} catch (error) { TRAINING_MODE = false; }

if (TRAINING_MODE) {
  app.setPath(
    'userData',
    path.join(app.getPath('appData'), 'pharmacysystem-training')
  );

  // أول دخول تدريب على بروفايل نظيف: مجلد التدريب نفسه قد لا
  // يوجد بعد، وفتح قاعدته بلا إنشائه يسقط في حوار طوارئ.
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
  } catch (mkdirError) {
    console.error(
      'تعذر إنشاء مجلد بيانات التدريب:',
      app.getPath('userData'),
      mkdirError
    );
  }
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }

    mainWindow.focus();
  }
});

// قائمتا تحرير وعرض بالعربية: لا Reload ولا DevTools في
// نسخة العميل، واختصارات النسخ واللصق باقية. زوم الواجهة
// بأدوار Electron القياسية (Ctrl + / Ctrl - / Ctrl 0)
// يخص عرض الشاشة وحده؛ الطباعة بمقاساتها المضبوطة كما هي.
Menu.setApplicationMenu(Menu.buildFromTemplate([
  {
    label: 'تحرير',
    submenu: [
      { role: 'undo', label: 'تراجع' },
      { role: 'redo', label: 'إعادة' },
      { type: 'separator' },
      { role: 'cut', label: 'قص' },
      { role: 'copy', label: 'نسخ' },
      { role: 'paste', label: 'لصق' },
      { role: 'selectAll', label: 'تحديد الكل' }
    ]
  },
  {
    label: 'عرض',
    submenu: [
      {
        role: 'zoomIn',
        label: 'تكبير الواجهة',
        accelerator: 'CommandOrControl+Plus'
      },
      // Ctrl مع مفتاح = نفسه بلا Shift على لوحات كثيرة.
      {
        role: 'zoomIn',
        label: 'تكبير الواجهة',
        accelerator: 'CommandOrControl+=',
        visible: false
      },
      {
        role: 'zoomOut',
        label: 'تصغير الواجهة',
        accelerator: 'CommandOrControl+-'
      },
      {
        role: 'resetZoom',
        label: 'الحجم الافتراضي',
        accelerator: 'CommandOrControl+0'
      }
    ]
  }
]));

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: TRAINING_MODE
      ? 'برشامة Bershama — نظام إدارة الصيدلية — وضع التدريب'
      : 'برشامة Bershama — نظام إدارة الصيدلية',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged
    }
  });

  mainWindow = win;

  // تأكيد الخروج: اعتراض الإغلاق قبل أي
  // شيء، وتصفير عدد السلة المبلَّغ عند كل تحميل صفحة جديد
  // (واجهة جديدة = سلة فارغة؛ استعادة سلة قفل الخمول بعد
  // الدخول تعيد الإبلاغ من renderSaleItems).
  win.on('close', (event) => {
    handleWindowCloseRequest(win, event);
  });

  win.webContents.on('did-finish-load', () => {
    rendererCartCount = 0;
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  win.loadFile(path.join(__dirname, 'index.html'));
}

// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====
// هذه التهيئة يجب أن تسبق app.whenReady: أول ما يفعله رد
// whenReady هو فحص استعادة منقطعة ثم استرجاع الطوارئ عند تلف
// القاعدة، والدوال نفسها معرّفة داخل الرد وتُرفع (hoisting)
// لكن ثوابت const لا تُرفع بقيمها — بقاؤها داخل الرد بعد
// مسار الطوارئ كان يجعل Database وجداول النسخ في منطقة TDZ
// فيُرفض ملف سليم بـ ReferenceError ويُغلق البرنامج.
// ===== المرحلة 3ب: حماية البيانات والنسخ الاحتياطي والاستعادة =====
// كل النسخ تتم حصريًا عبر better-sqlite3 backup API ‏(db.backup)
// وهي الطريقة الوحيدة الآمنة مع وضع WAL: تنسخ نسخة متسقة من
// القاعدة شاملة ما في ملف -wal. نسخ ملف .db الخام ممنوع تمامًا
// لأنه قد يفقد آخر معاملات موجودة في -wal فقط.
const Database = require('better-sqlite3');

// الجداول الأساسية التي يجب أن توجد في أي نسخة صالحة للاستعادة،
// وتُقارن أعداد صفوفها بين الأصل والنسخة عند إنشاء نسخة يدوية.
// وُسّعت القائمة لتشمل كل جداول النظام
// الحالية (كانت تقتصر على جداول المراحل الأولى، فتقبل الاستعادة
// ملفًا تنقصه جداول الخزينة والعملاء والإعدادات مثلًا).
const BACKUP_CORE_TABLES = [
  'medicines',
  'batches',
  'suppliers',
  'purchases',
  'purchase_items',
  'purchase_returns',
  'purchase_return_items',
  'sales',
  'sale_items',
  'sale_item_batches',
  'sale_returns',
  'sale_return_items',
  'sale_return_item_batches',
  'expenses',
  'inventory_counts',
  'cashbox_transactions',
  'users',
  'audit_log',
  'settings',
  'customers',
  'customer_payments',
  'customer_requests',
  'opened_stock',
  'shift_notes',
  'sale_item_opened',
  'sale_return_item_opened',
  'shift_closings',
  'supplier_payments',
  'owner_settlements',
  'expense_movements',
  'completed_attempt_requests'
];

// جداول الاستعادة الإلزامية : النسخ
// الأقدم القابلة للترحيل عند بدء التشغيل تُقبل — وهي كل النسخ
// منذ ما قبل إضافة جدولي العملاء، لأن غيابهما
// يعالجه ترحيل بدء التشغيل. جدولا العملاء إذن ليسا شرطًا
// للاستعادة، بينما يبقى جدول users شرطًا: نسخة ما قبله لا
// حسابات فيها ولا مالك، فتُرفض برسالة خاصة في مسار الاستعادة.
// وبنفس المنطق جدول طلبات العملاء ليس شرطًا:
// نسخة ما قبله تُستعاد ثم يُنشأ الجدول عند بدء التشغيل.
// وجدول الرصيد المفتوح ليس شرطًا للأسباب
// نفسها: نسخة ما قبله تُستعاد ثم يُنشأ عند بدء التشغيل.
// ودفتر ملاحظات الورديات كذلك: نسخة ما
// قبله تُستعاد ثم يُنشأ الجدول عند بدء التشغيل.
// ودفعات الموردين كذلك: نسخة ما قبل
// الشراء الآجل تُستعاد، ويُنشأ الجدول وتُرحَّل فواتيرها
// مدفوعة كاملة كاش عند بدء التشغيل فلا مستحق وهمي.
const RESTORE_REQUIRED_TABLES = BACKUP_CORE_TABLES.filter(
  (table) => table !== 'customers' && table !== 'customer_payments'
    && table !== 'customer_requests' && table !== 'opened_stock'
    && table !== 'shift_notes' && table !== 'sale_item_opened'
    && table !== 'sale_return_item_opened'
    && table !== 'shift_closings'
    && table !== 'supplier_payments'
    && table !== 'owner_settlements'
    && table !== 'expense_movements'
    && table !== 'completed_attempt_requests'
);

// أعمدة حرجة يجب وجودها في ملف الاستعادة: أعمدة لا ينشئها أي
// ترحيل بدء تشغيل، فغيابها يعني ملفًا من خارج تطور النظام.
// أعمدة sales الجديدة (الخصم وتقسيم الدفع والآجل واسم العميل)
// ليست هنا عمدًا : غيابها يعني نسخة
// أقدم قابلة للترحيل، ويضيفها بدء التشغيل تلقائيًا.
const BACKUP_REQUIRED_COLUMNS = {
  users: ['password_hash'],
  batches: ['expiry_date']
};

// سقف إصدار المخطط المدعوم لملفات الاستعادة (دفعة إصلاحات
// المراجعة): ملف مخططه أحدث مما يفهمه هذا الإصدار يُرفض. الثابت
// نفسه في database.js يرفض بدء التشغيل على قاعدة أحدث — عدّل
// الاثنين معًا عند رفع السقف.
const SUPPORTED_USER_VERSION = 1;

// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====
// قاعدة صفرية/مفقودة/بلا جداول مع نسخة سابقة صالحة في
// مجلد النسخ: لا تُفتح فارغة بصمت (كان الإغلاق بعدها يمسح
// نسخة اليوم السليمة بنسخة الفارغة). حوار الطوارئ إجباري
// قبل require('./database') الذي كان سينشئ مخططًا فارغًا.
// بلا نسخة صالحة للاستعادة (أول تشغيل حقيقي) البدء طبيعي.
function emptyDatabaseWithValidBackup() {
  if (TRAINING_MODE) {
    return false;
  }
  const userData = app.getPath('userData');
  const dbPath = path.join(userData, 'pharmacy.db');
  let empty = false;
  try {
    const stat = fs.statSync(dbPath);
    if (stat.size === 0) {
      empty = true;
    } else if (stat.size < 8192) {
      // ملف صغير جدًا فقط يستحق الفحص؛ قاعدة حقيقية بمخططها
      // أكبر من ذلك بكثير، فلا فحص سلامة إضافي كل بدء تشغيل.
      const info = inspectDatabaseFile(dbPath);
      empty = !info.tables || info.tables.length === 0;
    }
  } catch (error) {
    // مفقودة أو غير قابلة للفحص: الفحص التالي للنسخ يحسم،
    // وقاعدة تالفة فعلًا يعالجها مسار خطأ الفتح المعتاد إن
    // لم توجد نسخة صالحة.
    empty = !fs.existsSync(dbPath);
    if (!empty) {
      return false;
    }
  }
  if (!empty) {
    return false;
  }
  const backupDir = path.join(userData, 'backups');
  let candidates = [];
  try {
    candidates = fs.readdirSync(backupDir)
      .filter((name) => name.endsWith('.db'))
      .map((name) => path.join(backupDir, name))
      .sort((a, b) =>
        backupFileMtimeMs(b) - backupFileMtimeMs(a))
      .slice(0, 20);
  } catch (error) {
    return false;
  }
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).size === 0) {
        continue;
      }
      validateRestoreCandidate(
        inspectDatabaseFile(candidate)
      );
      return true;
    } catch (error) { /* نسخة غير صالحة، جرّب التالية */ }
  }
  return false;
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) {
    return;
  }

  const recovery = recoverInterruptedRestore();
  if (recovery && recovery.state === 'needs-emergency') {
    // ممنوع require('./database') هنا: لو القاعدة مفقودة سينشئ
    // ملفًا فاضيًا ويضيع أثر الاستعادة المنقطعة ولقطتها.
    runEmergencyRestore(recovery.error)
      .then((restored) => {
        if (restored) {
          app.relaunch();
          app.exit(0);
        } else {
          app.quit();
        }
      })
      .catch((restoreError) => {
        console.error('تعذرت استعادة الطوارئ:', restoreError);
        dialog.showMessageBoxSync({
          type: 'error',
          title: 'برشامة Bershama',
          message: 'تعذرت الاستعادة',
          detail:
            userFacingError(restoreError).message +
            '\n\nالبيانات الحالية لم تُستبدل بنسخة ناقصة.',
          buttons: ['إغلاق'],
          noLink: true
        });
        app.quit();
      });
    return;
  }

  if (emptyDatabaseWithValidBackup()) {
    runEmergencyRestore(new Error(
      'ملف قاعدة البيانات مفقود أو فارغ، لكن توجد نسخة ' +
      'احتياطية سابقة سليمة؛ لن يبدأ البرنامج بقاعدة فارغة ' +
      'تمسح بيانات الصيدلية'
    ))
      .then((restored) => {
        if (restored) {
          app.relaunch();
          app.exit(0);
        } else {
          app.quit();
        }
      })
      .catch((restoreError) => {
        console.error('تعذرت استعادة الطوارئ:', restoreError);
        dialog.showMessageBoxSync({
          type: 'error',
          title: 'برشامة Bershama',
          message: 'تعذرت الاستعادة',
          detail:
            userFacingError(restoreError).message +
            '\n\nالبيانات الحالية لم تُستبدل بنسخة ناقصة.',
          buttons: ['إغلاق'],
          noLink: true
        });
        app.quit();
      });
    return;
  }

  try {
    db = require('./database');
  } catch (startupError) {
    // قاعدة تالفة أو أحدث من البرنامج: شرح عربي وزر استعادة
    // بدل نافذة لا تظهر أصلًا. القاعدة الحالية تُحفظ جانبًا
    // قبل أي استبدال، وإلغاء الاستعادة يغلق بلا مساس.
    console.error('فشل فتح قاعدة البيانات:', startupError);
    runEmergencyRestore(startupError)
      .then((restored) => {
        if (restored) {
          app.relaunch();
          app.exit(0);
        } else {
          app.quit();
        }
      })
      .catch((restoreError) => {
        console.error('تعذرت استعادة الطوارئ:', restoreError);
        dialog.showMessageBoxSync({
          type: 'error',
          title: 'برشامة Bershama',
          message: 'تعذرت الاستعادة',
          detail:
            userFacingError(restoreError).message +
            '\n\nالبيانات الحالية لم تُستبدل بنسخة ناقصة.',
          buttons: ['إغلاق'],
          noLink: true
        });
        app.quit();
      });
    return;
  }

  // استكمال العمود المطبّع لأرقام العملاء القدامى
  // عمود phone_normalized يُكتب عند الإضافة
  // والتعديل، والصفوف السابقة لهذا الإصدار تُستكمل هنا مرة
  // واحدة عند أول تشغيل (استعلام رخيص مفهرس بعدها).
  try {
    const stalePhones = db.prepare(
      'SELECT id, phone FROM customers ' +
      'WHERE phone IS NOT NULL AND phone_normalized IS NULL'
    ).all();
    const fillPhone = db.prepare(
      'UPDATE customers SET phone_normalized = ? WHERE id = ?'
    );

    for (const row of stalePhones) {
      fillPhone.run(
        normalizePhoneForCompare(row.phone) || null,
        row.id
      );
    }
  } catch (error) {
    console.error('phone_normalized backfill failed:', error);
  }

// حركات الخزينة: تُسجَّل دائمًا داخل نفس معاملة (Transaction) العملية
// المالية الأصلية، فتنجح معها أو تفشل معها ولا توجد حركة بلا عملية.
// لا تُحذف حركة خزينة ولا تُعدَّل أبدًا؛ التصحيح يكون بحركة عكسية
// (expense_reversal) أو حركة تسوية بالفرق (expense_adjustment) فقط.
const insertCashbox = db.prepare(`
  INSERT INTO cashbox_transactions (
    direction, source, reference_id, amount, notes
  )
  VALUES (?, ?, ?, ?, ?)
`);

function recordCashbox(direction, source, referenceId, amount, notes, createdByUserId, createdAtText) {
  const result = insertCashbox.run(
    direction,
    source,
    referenceId,
    amount,
    notes || null
  );

  const rowId = Number(result.lastInsertRowid);

  // ختم زمني صريح: مصروف مؤرّخ بيوم سابق
  // تقع حركة خزينته في يومه هو لا في يوم إدخاله، حتى تتسق
  // ملخصات الورديات والخزينة مع سجل المصروفات — بنفس نمط
  // الختم الصريح بمنفذ آخر أدناه.
  if (createdAtText) {
    db.prepare(
      'UPDATE cashbox_transactions SET created_at = ? WHERE id = ?'
    ).run(createdAtText, rowId);
  }

  // ختم صريح بمستخدم آخر غير صاحب الجلسة
  // عند عكس عملية سابقة (حذف دفعة عميل) تُنسب حركة
  // العكس لمن نفّذ العملية الأصلية لا لمن يعكسها الآن، فيبقى
  // ملخص وردية المنفّذ الأصلي متسقًا بعد العكس.
  if (createdByUserId !== undefined && createdByUserId !== null) {
    db.prepare(
      'UPDATE cashbox_transactions SET created_by = ? WHERE id = ?'
    ).run(createdByUserId, rowId);

    return;
  }

  // ختم الحركة بمنفذ العملية حتى تُنسب حركات الدرج
  // التلقائية (بيع/مرتجع/مصروف/مشتريات/دفعة عميل) لصاحبها في
  // ملخص تقفيل الوردية؛ الحركات اليدوية كانت تُختم من قبل في
  // treasury:addManual نفسه، وهذا يوحد السلوك لكل المصادر.
  stampCreatedBy('cashbox_transactions', rowId);
}

// ===== المرحلة 3أ: المستخدمون والصلاحيات وسجل العمليات =====
// تخزين كلمة المرور: الصيغة "scrypt:<saltHex>:<hashHex>" — هاش scrypt
// من مكتبة Node المدمجة (crypto) مع ملح عشوائي 16 بايت لكل مستخدم
// وهاش 64 بايت، والمقارنة بـ timingSafeEqual. لا مكتبات خارجية جديدة.
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return 'scrypt:' + salt.toString('hex') + ':' + hash.toString('hex');
}

function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split(':');

    if (parts.length !== 3 || parts[0] !== 'scrypt') {
      return false;
    }

    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');

    if (expected.length === 0) {
      return false;
    }

    const actual = crypto.scryptSync(password, salt, expected.length);

    return crypto.timingSafeEqual(actual, expected);
  } catch (error) {
    return false;
  }
}

// جلسة واحدة في ذاكرة العملية الرئيسية فقط (تطبيق جهاز واحد)؛
// لا توجد جلسة بعد إعادة تشغيل البرنامج حتى يسجل المستخدم دخوله.
let currentUser = null;

// وضع القراءة بعد انتهاء ترخيص زمني
// حتى هذا الإصدار كان انتهاء الترخيص يقفل
// البرنامج كليًا وبيانات المالك (ديون عملائه!) محبوسة لو تعذّر
// الوصول للبائع. الآن يُسمح بالدخول بوضع قراءة وتصدير فقط:
// تُرفض كل عملية كاتبة عبر assertWritable في معالجاتها، وتبقى
// القراءة والطباعة والتصدير والنسخ الاحتياطي متاحة حتى يجدّد
// المالك التفعيل. تُضبط عند الدخول من حالة الترخيص وتُصفَّر
// عند الخروج.
let sessionReadOnly = false;
let sessionLicenseTracked = false;

// تجميد كتابة مؤقت أثناء الاستعادة والتصدير الشامل: كتابة
// أثناء الاستعادة تضيع عند استبدال الملف، وكتابة أثناء
// تصدير مجزأ تنضم لمعاملة قراءته فلا تثبت على القرص حتى
// ينتهي وتختل لقطة الجداول. القراءة والطباعة باقيتان.
let writesFrozenReason = null;

function assertNotFrozen() {
  if (writesFrozenReason) {
    throw new Error(
      'جارٍ ' + writesFrozenReason +
      ' دلوقتي؛ انتظر لما يخلص وحاول تاني حتى لا تضيع العملية'
    );
  }
}

function assertWritable() {
  assertNotFrozen();
  // الترخيص يتبع الجلسة: إعادة حساب عند كل كتابة،
  // فانتهاء أثناء جلسة مفتوحة يوقف الكتابة، وتفعيل جديد
  // أثناء وضع القراءة يعيدها دون إعادة دخول.
  try {
    if (sessionLicenseTracked) {
      sessionReadOnly = !computeLicenseStatus().licensed;
    }
  } catch (error) {
    // فشل حساب الترخيص لا يفتح الكتابة: يبقى العلم كما هو.
  }
  if (sessionReadOnly) {
    throw new Error(
      'انتهت مدة الترخيص والبرنامج الآن في وضع القراءة ' +
      'والتصدير فقط؛ لا يمكن تنفيذ عمليات جديدة. ' +
      'جدّد التفعيل بمفتاح جديد لاستعادة العمل الكامل'
    );
  }
}

// حد محاولات تسجيل الدخول: بعد 5 محاولات فاشلة متتالية لنفس اسم
// المستخدم يُقفل الدخول لهذا الاسم 5 دقائق. حالة القفل محفوظة في
// جدول settings بمفاتيح login_lock:<بصمة SHA-256 للاسم> وقيمة
// JSON { failures, lockedUntil } — البصمة لا النص المكتوب، لأن
// كلمة سر تُكتب بالغلط في خانة الاسم كانت تُحفظ مكشوفة في
// المفتاح وتسافر في كل نسخة احتياطية. كانت الحالة في ذاكرة
// العملية فقط فتُصفَّر بإعادة تشغيل البرنامج، فيستطيع المهاجم
// تجاوز القفل بإعادة التشغيل؛ الآن تصمد الحالة عبر إعادة
// التشغيل، وتُمسح بنجاح الدخول. مفاتيح login_lock:* ليست ضمن
// قائمة إعدادات settings:update البيضاء فلا يستطيع أي مستخدم
// العبث بها من الواجهة، ولا تخرج في التصدير الشامل.
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCK_MS = 5 * 60 * 1000;

// هاش وهمي بملح ثابت: عند محاولة دخول باسم مستخدم غير موجود
// نتحقق من كلمة المرور ضده حتى يستهلك الرفض وقت scrypt نفسه
// تقريبًا، فلا يكشف زمن الاستجابة وجود الاسم من عدمه.
const DUMMY_PASSWORD_HASH =
  'scrypt:' + '00'.repeat(16) + ':' + '00'.repeat(64);

// ===== سؤال أمان استعادة كلمة مرور المالك (الإصدار 2.8.0) =====
// قرار المالك: الاستعادة اليومية بسؤال أمان يضبطه
// المالك بنفسه عند إعداد الحساب أو من الإعدادات، وكود البائع
// الموقّع (auth:recoverOwnerPassword أدناه) يبقى الحل الأخير لو
// نسي الإجابة أيضًا أو قُفلت المحاولات نهائيًا. الإجابة تُطبَّع
// تطبيعًا خفيفًا (مسافات زائدة وحالة أحرف لاتينية فقط) وتُخزَّن
// هاش scrypt ككلمة المرور تمامًا — لا تُحفظ ولا تُسجَّل مكشوفة
// أبدًا، ولا يُسجَّل نص السؤال نفسه في التدقيق. حد المحاولات
// متصاعد بصياغة المالك حرفيًا: كل 5 إجابات خاطئة تقفل محاولة
// الاستعادة بالسؤال 15 دقيقة ثم 30 دقيقة ثم ساعة، وبعد 5
// أخرى تُقفل نهائيًا ولا يفتحها إلا كود البائع. القفل على
// محاولة الاستعادة وحدها لا الحساب كله: الدخول بكلمة المرور
// يفضل شغالًا، ونجاحه — أو إجابة صحيحة — يصفّر العدّاد
// والدرجات. حالة القفل محفوظة على صف المالك في قاعدة البيانات
// فتصمد عبر إعادة التشغيل، وأرضية ساعة (أكبر وقت رُصد عند
// محاولة أو دخول) تجعل تأخير ساعة الجهاز يطيل القفل لا يقصّره؛
// وتقديمها لا يخلق محاولات جديدة أبدًا لأن مجموع الإجابات
// الخاطئة المسموح به قبل القفل النهائي ثابت (20) مهما تحركت
// الساعة — العبث بالساعة يقدّم موعد المحاولات التالية فقط ولا
// يضاعفها. الاستعادة لا تفعّل ترخيصًا ولا تتجاوزه: بوابتها
// بوابة الدخول نفسها (ترخيص صالح أو منتهٍ بوضع القراءة)،
// والدخول بعدها يمر ببوابة الترخيص كالمعتاد.
const SECURITY_RECOVERY_FAILURES_PER_TIER = 5;
const SECURITY_RECOVERY_LOCK_TIERS_MS = [
  15 * 60 * 1000,
  30 * 60 * 1000,
  60 * 60 * 1000
];
const SECURITY_RECOVERY_MAX_FAILURES =
  SECURITY_RECOVERY_FAILURES_PER_TIER *
  (SECURITY_RECOVERY_LOCK_TIERS_MS.length + 1);

function normalizeSecurityAnswerLegacy(answer) {
  return String(answer || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// تطبيع عربي كامل بنفس قواعد بحث الواجهة: تشكيل
// وتطويل، إأآ←ا، ة←ه، ى←ي، ؤ←و، ئ←ي، أرقام مشرقية.
// الهاشات القديمة بالتطبيع الخفيف تُتحقق بالاثنين وتُرقّى.
function normalizeSecurityAnswer(answer) {
  return String(answer || '')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

// التحقق من حقلي السؤال والإجابة عند الضبط: إما الاثنان معًا
// أو لا شيء (عند إعداد الحساب فقط؛ في الإعدادات مطلوبان).
function validateSecurityQuestionFields(data, required) {
  const question = data &&
    typeof data.securityQuestion === 'string'
    ? data.securityQuestion.trim()
    : '';
  const answer = data &&
    typeof data.securityAnswer === 'string'
    ? normalizeSecurityAnswer(data.securityAnswer)
    : '';

  if (!question && !answer) {
    if (required) {
      throw new Error('سؤال الأمان وإجابته مطلوبان');
    }
    return null;
  }

  if (!question || !answer) {
    throw new Error(
      'اكتب سؤال الأمان وإجابته معًا، أو اتركهما فارغين معًا'
    );
  }

  if (question.length < 3 || question.length > 200) {
    throw new Error('سؤال الأمان يجب أن يكون بين 3 و200 حرف');
  }

  if (answer.length < 8 || answer.length > 200) {
    throw new Error(
      'إجابة سؤال الأمان يجب أن تكون 8 أحرف على الأقل؛ ' +
      'اختر عبارة تعرفها أنت وحدك'
    );
  }

  if (answer === normalizeSecurityAnswer(question)) {
    throw new Error('إجابة سؤال الأمان لا يمكن أن تكون السؤال نفسه');
  }

  return { question, answer };
}

function getOwnerUserRow() {
  return db.prepare(`
    SELECT *
    FROM users
    WHERE role = 'owner'
    ORDER BY id ASC
    LIMIT 1
  `).get();
}

// الوقت الفعّال لحساب القفل: الأكبر بين ساعة الجهاز وأرضية
// الساعة المحفوظة، فتأخير ساعة الجهاز لا يقصّر قفلًا قائمًا.
function securityRecoveryNow(owner) {
  const floor = Number(owner.security_recovery_clock_floor) || 0;
  const realNow = Date.now();

  // شفاء أرضية مسمومة: ساعة قُدّمت سنوات ثم
  // صُححت كانت تقفل الاستعادة لسنوات. أرضية أبعد من 30
  // يومًا عن الساعة تُشفى مع حفظ زمن القفل المتبقي مقصوصًا
  // بساعة — لا محاولات إضافية ولا تعطيل أبدي.
  if (floor > realNow + 30 * 24 * 60 * 60 * 1000) {
    const lockedUntil =
      Number(owner.security_recovery_locked_until) || 0;
    const remaining = lockedUntil - floor;
    const healedLockedUntil = remaining > 0
      ? realNow + Math.min(remaining, 60 * 60 * 1000)
      : 0;
    db.prepare(`
      UPDATE users
      SET security_recovery_clock_floor = ?,
          security_recovery_locked_until = ?
      WHERE id = ?
    `).run(realNow, healedLockedUntil, owner.id);
    owner.security_recovery_clock_floor = realNow;
    owner.security_recovery_locked_until = healedLockedUntil;
    return realNow;
  }

  return Math.max(realNow, floor);
}

function touchSecurityRecoveryClock(owner, now) {
  const floor = Number(owner.security_recovery_clock_floor) || 0;

  if (now > floor) {
    db.prepare(
      'UPDATE users SET security_recovery_clock_floor = ? ' +
      'WHERE id = ?'
    ).run(now, owner.id);
  }
}

// تصفير عدّاد المحاولات والدرجات والقفل النهائي (أرضية الساعة
// تبقى): عند إجابة صحيحة أو دخول ناجح بكلمة المرور أو ضبط
// سؤال جديد أو استعادة بكود البائع.
function resetSecurityRecoveryState(userId) {
  // إثبات هوية يشفي أرضية الساعة أيضًا .
  db.prepare(`
    UPDATE users
    SET security_recovery_failures = 0,
        security_recovery_locked_until = 0,
        security_recovery_permanent_lock = 0,
        security_recovery_clock_floor = ?
    WHERE id = ?
  `).run(Date.now(), userId);
}

function securityRecoveryLockState(owner, now) {
  const permanent =
    Number(owner.security_recovery_permanent_lock) === 1;
  const lockedUntil =
    Number(owner.security_recovery_locked_until) || 0;

  return {
    permanent,
    lockedUntil,
    locked: permanent || lockedUntil > now,
    remainingMs: permanent
      ? null
      : Math.max(0, lockedUntil - now)
  };
}

// بوابة ترخيص قنوات الاستعادة بالسؤال: نفس بوابة الدخول
// حرفيًا، فلا تتحول الاستعادة لممر حول التفعيل.
function requireLicenseForRecovery() {
  const status = computeLicenseStatus();

  if (!status.licensed && status.reason !== 'expired') {
    throw new Error(
      'البرنامج غير مفعّل: فعّل البرنامج أولًا بمفتاح التفعيل ' +
      'المرتبط بهذا الجهاز'
    );
  }

  return status;
}

// أرضية ساعة رتيبة لا تنزل أبدًا: تأخير ساعة الجهاز —
// ولو أكثر من 30 يومًا — لا يحيي ترخيصًا أو كود بائع
// منتهيًا ولا يفك قفل دخول. لا شفاء نزولًا تلقائيًا لأن
// البرنامج لا يميّز ساعة قُدّمت بالغلط ثم صُححت من تأخير
// مقصود لإحياء ترخيص؛ من قدّم ساعته بالغلط يطلب مفتاحًا
// جديدًا من البائع بمدة تتجاوز الأرضية.
function effectiveNowMs() {
  const realNow = Date.now();
  try {
    const row = db.prepare(
      "SELECT value FROM settings WHERE key = 'clock_floor_ms'"
    ).get();
    let floor = row ? Number(row.value) || 0 : 0;
    if (realNow > floor + 60000) {
      db.prepare(
        "INSERT INTO settings (key, value) VALUES ('clock_floor_ms', ?) " +
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      ).run(String(realNow));
      floor = realNow;
    }
    return Math.max(realNow, floor);
  } catch (error) { return realNow; }
}

function loginLockKey(username) {
  return 'login_lock:' + crypto
    .createHash('sha256')
    .update(String(username), 'utf8')
    .digest('hex');
}

// مفاتيح قفل قديمة بالنص المكتوب نفسه (قد تكون كلمة سر كُتبت
// في خانة الاسم بالغلط): تُرحَّل مرة واحدة عند أول محاولة دخول
// أو تحقق إلى مفاتيح البصمة مع حفظ العدّاد والقفل كما هما،
// ويُحذف النص المكشوف من الإعدادات. سجل التدقيق القديم لا
// يُمس هنا — تنقيته قرار مالك يصطدم بقاعدة عدم حذف التدقيق.
let legacyLoginLocksMigrated = false;

function migrateLegacyLoginLocks() {
  if (legacyLoginLocksMigrated) {
    return;
  }
  legacyLoginLocksMigrated = true;

  try {
    const rows = db.prepare(
      "SELECT key, value FROM settings " +
      "WHERE key LIKE 'login_lock:%'"
    ).all();

    for (const row of rows) {
      const suffix = row.key.slice('login_lock:'.length);

      if (/^[0-9a-f]{64}$/.test(suffix)) {
        continue;
      }

      const hashedKey = loginLockKey(suffix);
      const existing = db.prepare(
        'SELECT value FROM settings WHERE key = ?'
      ).get(hashedKey);

      let merged = null;
      try {
        merged = JSON.parse(row.value);
      } catch (error) {
        merged = null;
      }

      if (existing && existing.value) {
        try {
          const current = JSON.parse(existing.value);
          merged = {
            failures: Math.max(
              Number(current.failures) || 0,
              Number(merged && merged.failures) || 0
            ),
            lockedUntil: Math.max(
              Number(current.lockedUntil) || 0,
              Number(merged && merged.lockedUntil) || 0
            )
          };
        } catch (error) {
          // قيمة حالية تالفة: قيمة المفتاح القديم هي الباقية.
        }
      }

      if (merged && Number(merged.failures) > 0) {
        db.prepare(`
          INSERT INTO settings (key, value)
          VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `).run(hashedKey, JSON.stringify({
          failures: Number(merged.failures) || 0,
          lockedUntil: Number(merged.lockedUntil) || 0
        }));
      }

      db.prepare(
        'DELETE FROM settings WHERE key = ?'
      ).run(row.key);
    }
  } catch (error) {
    // فشل الترحيل لا يمنع الدخول؛ القراءة والكتابة بالبصمة
    // من الآن على أي حال، ويُعاد الترحيل في التشغيل التالي.
    legacyLoginLocksMigrated = false;
    console.error('legacy login lock migration failed:', error);
  }
}

function readLoginLock(username) {
  migrateLegacyLoginLocks();

  try {
    const row = db.prepare(
      'SELECT value FROM settings WHERE key = ?'
    ).get(loginLockKey(username));

    if (!row || !row.value) {
      return { failures: 0, lockedUntil: 0 };
    }

    const parsed = JSON.parse(row.value);

    return {
      failures: Number(parsed.failures) || 0,
      lockedUntil: Number(parsed.lockedUntil) || 0
    };
  } catch (error) {
    return { failures: 0, lockedUntil: 0 };
  }
}

function writeLoginLock(username, state) {
  migrateLegacyLoginLocks();

  const key = loginLockKey(username);

  if (!state || !(state.failures > 0)) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    return;
  }

  db.prepare(`
    INSERT INTO settings (key, value)
    VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, JSON.stringify(state));
}

// مصفوفة الصلاحيات — تُفرض هنا في العملية الرئيسية في بداية كل
// Handler، وإخفاء عناصر الواجهة مجرد تجميل لا يُعتمد عليه.
// المالك (owner) يملك كل الصلاحيات.
// الورديات (morning/evening) مسموح لها: البيع، مرتجع البيع، عرض
// الأدوية والمخزون، عرض الموردين، إنشاء المشتريات وعرضها، عرض
// المصروفات فقط، وعرض العملاء وإضافتهم وتسجيل دفعاتهم
// (customers:view — التحصيل عند الكاونتر جزء من عمل الوردية)،
// بينما تعديل العميل أو حذفه للمالك فقط (customers:manage).
// وبنفس منطق الكاونتر: عرض طلبات العملاء وإضافتها وإتمامها أو
// إلغاؤها للجميع (requests:view — تسجيل طلب دواء ناقص والاتصال
// بطالبه عند وصوله عمل وردية)، بينما حذف الطلب نهائيًا للمالك
// فقط (requests:manage).
// وممنوع عليها: إضافة/تعديل/حذف المصروفات، تقارير الأرباح، الخزينة
// (عرضًا وإدخالًا يدويًا)، إدارة المستخدمين، سجل العمليات، الجرد
// والتسوية، مرتجعات المشتريات، إضافة/حذف/أرشفة الأدوية، إضافة
// الموردين، والنسخ الاحتياطي (backup:manage — للمالك، تُفعَّل
// عمليًا في المرحلة 3ب).
const SHIFT_PERMISSIONS = [
  'medicines:view',
  'sales:create',
  'sales:view',
  'sales:return',
  'suppliers:view',
  'purchases:create',
  'purchases:view',
  'expenses:view',
  'customers:view',
  'requests:view',
  // حركة درج يدوية ببيان إلزامي
  // أجرة توصيل أو أي نقد خرج/دخل عند
  // الكاونتر كان يظهر عند التقفيل عجزًا بلا سبب موثّق حتى
  // يأتي المالك؛ الآن توثّقه الوردية نفسها وقت حدوثه بحركة
  // يدوية منسوبة لها وبيانها إلزامي في المعالج نفسه.
  'treasury:manual'
];

const ALL_PERMISSIONS = [
  'medicines:view',
  'medicines:add',
  'medicines:delete',
  'medicines:archive',
  'sales:create',
  'sales:view',
  'sales:return',
  'suppliers:view',
  'suppliers:add',
  'purchases:create',
  'purchases:view',
  'purchases:return',
  'expenses:view',
  'expenses:add',
  'expenses:manage',
  'reports:view',
  'treasury:view',
  'treasury:manual',
  'inventory:adjust',
  'users:manage',
  'audit:view',
  'backup:manage',
  'settings:manage',
  'customers:view',
  'customers:manage',
  'requests:view',
  'requests:manage',
  // دخول وضع التدريب: صلاحية مستقلة يمنحها المالك
  // لمن يشاء من شاشة الصلاحيات؛ ليست في قالب الوردية افتراضيًا.
  'training:enter'
];

// تسميات الصلاحيات كما يفعلها الخادم فعلًا: صلاحية العرض
// للعملاء تشمل الإضافة والدفعات، وإنشاء الشراء يشمل سداد
// الموردين، والإضافة للأدوية/الموردين تشمل التعديل.
const PERMISSION_LABELS = {
  'medicines:view': 'عرض الأدوية والمخزون',
  'medicines:add': 'إضافة وتعديل الأدوية',
  'medicines:delete': 'حذف الأدوية',
  'medicines:archive': 'أرشفة الأدوية وإلغاء أرشفتها',
  'sales:create': 'إنشاء فواتير البيع',
  'sales:view': 'عرض فواتير البيع',
  'sales:return': 'مرتجعات البيع',
  'suppliers:view': 'عرض الموردين وكشوفهم',
  'suppliers:add': 'إضافة وتعديل الموردين',
  'purchases:create': 'إنشاء فواتير الشراء وسداد الموردين',
  'purchases:view': 'عرض فواتير الشراء',
  'purchases:return': 'مرتجعات الشراء',
  'expenses:view': 'عرض المصروفات',
  'expenses:add': 'إضافة المصروفات',
  'expenses:manage': 'تعديل وحذف المصروفات',
  'reports:view': 'عرض التقارير',
  'treasury:view': 'عرض الخزينة',
  'treasury:manual': 'حركات خزينة يدوية',
  'inventory:adjust': 'الجرد وتعديل التشغيلات',
  'users:manage': 'إدارة المستخدمين',
  'audit:view': 'عرض سجل العمليات',
  'backup:manage': 'النسخ الاحتياطي والتصدير الشامل',
  'settings:manage': 'تعديل الإعدادات',
  'customers:view': 'عرض العملاء وإضافتهم وتسجيل دفعاتهم',
  'customers:manage': 'تعديل وحذف العملاء ودفعاتهم',
  'requests:view': 'عرض طلبات العملاء وإضافتها وإتمامها أو إلغاؤها',
  'requests:manage': 'حذف طلبات العملاء',
  'training:enter': 'دخول وضع التدريب'
};

const ROLE_PERMISSIONS = {
  owner: ALL_PERMISSIONS,
  morning: SHIFT_PERMISSIONS,
  evening: SHIFT_PERMISSIONS
};

function permissionsForRole(role) {
  return (ROLE_PERMISSIONS[role] || []).slice();
}

// تجاوزات صلاحيات فردية
// حتى هذا الإصدار كان owner = الكل وmorning/evening =
// نفس القائمة حرفيًا، فلا موظف موثوق بصلاحية أوسع ولا مقيّد
// بأضيق. الآن يستطيع المالك تبديل صلاحيات بعينها لكل مستخدم
// فوق قالب دوره، وتُحفظ في users.permissions_override بصيغة
// {"add":[...],"remove":[...]}. المالك نفسه لا يتأثر بها
// أبدًا (صلاحياته كاملة دائمًا)، وأي قيمة فاسدة أو أسماء
// صلاحيات غير معروفة تُتجاهل فتعود الصلاحيات لقالب الدور.
function parsePermissionOverride(raw) {
  if (!raw || typeof raw !== 'string') {
    return null;
  }

  try {
    const parsed = JSON.parse(raw);

    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    const pick = (list) => (Array.isArray(list) ? list : [])
      .filter((name) => ALL_PERMISSIONS.includes(name));

    return { add: pick(parsed.add), remove: pick(parsed.remove) };
  } catch (error) {
    return null;
  }
}

function permissionsForUser(user) {
  if (!user) {
    return [];
  }

  if (user.role === 'owner') {
    return ALL_PERMISSIONS.slice();
  }

  const effective = new Set(permissionsForRole(user.role));
  const override = parsePermissionOverride(
    user.permissions_override
  );

  if (override) {
    for (const permission of override.add) {
      effective.add(permission);
    }

    for (const permission of override.remove) {
      effective.delete(permission);
    }
  }

  // إدارة المستخدمين للمالك وحده: منحها لوردية كان
  // تصعيدًا لكل الصلاحيات، والمنح القائمة تُلغى هنا فورًا.
  effective.delete('users:manage');

  return [...effective];
}

function hasPermission(user, permission) {
  if (!user) {
    return false;
  }

  return permissionsForUser(user).includes(permission);
}

function publicUser(user) {
  if (!user) {
    return null;
  }

  return {
    id: user.id,
    username: user.username,
    display_name: user.display_name,
    role: user.role,
    permissions: permissionsForUser(user),
    permission_labels: PERMISSION_LABELS,
    // صلاحيات الدور الأساسية قبل أي تجاوز فردي
    // محرر الصلاحيات في الواجهة يحتاجها ليحسب
    // الإضافات والإزالات مقابل الأساس لا مقابل الفعّال.
    role_permissions: user.role === 'owner'
      ? ALL_PERMISSIONS.slice()
      : SHIFT_PERMISSIONS.slice(),
    // تجاوزات الصلاحيات الفردية كما هي محفوظة
    // حتى تعرضها شاشة إدارة المستخدمين للمالك كما هي.
    permissions_override: parsePermissionOverride(
      user.permissions_override
    ),
    // وضع القراءة بعد انتهاء الترخيص
    // تعرض الواجهة شريط تنبيه دائمًا به.
    license_read_only: Boolean(sessionReadOnly),
    // بداية الجلسة الحالية (ISO) إن وُجدت، حتى
    // تستخدمها الواجهة كبداية افتراضية لفترة تقفيل الوردية.
    started_at: user.startedAt || null
  };
}

// الصلاحيات تُقرأ طازجة من قاعدة البيانات عند كل عملية:
// سحب صلاحية أو تغيير دور يسري على الجلسة المفتوحة فورًا،
// والتعطيل ينهيها. بداية الجلسة وحدها تبقى كما هي.
function refreshSessionUser() {
  if (!currentUser) {
    return null;
  }

  const activeRow = db.prepare(
    'SELECT is_active FROM users WHERE id = ?'
  ).get(currentUser.id);

  if (!activeRow || activeRow.is_active !== 1) {
    currentUser = null;
    sessionReadOnly = false;
    sessionLicenseTracked = false;
    return null;
  }

  const row = db.prepare(
    'SELECT username, display_name, role, ' +
    'permissions_override FROM users WHERE id = ?'
  ).get(currentUser.id);

  currentUser.username = row.username;
  currentUser.display_name = row.display_name;
  currentUser.role = row.role;
  currentUser.permissions_override =
    row.permissions_override || null;

  return currentUser;
}

function requireLogin() {
  if (!currentUser) {
    throw new Error('يجب تسجيل الدخول أولًا');
  }

  const user = refreshSessionUser();

  if (!user) {
    throw new Error('انتهت الجلسة لأن الحساب لم يعد نشطًا، سجل الدخول من جديد');
  }

  return user;
}

function liveSessionUser() {
  return refreshSessionUser();
}

function requireOwner() {
  const user = requireLogin();
  if (user.role !== 'owner') {
    throw new Error('هذه العملية لحساب المالك فقط');
  }
  return user;
}

// صلاحية فعل تفتح قراءاته المساعدة: من مُنح فعلًا
// كحذف دواء أو مرتجع شراء أو حركة خزينة يدوية لازم يقدر
// يوصل لقائمته وينفذه، لا صلاحية شكلية بلا باب. الفعل نفسه
// يبقى محروسًا بصلاحيته وحدها في معالجه.
function requireAnyPermission(permissions) {
  const user = requireLogin();
  if (!permissions.some((permission) =>
    hasPermission(user, permission))) {
    throw new Error('ليست لديك صلاحية لتنفيذ هذه العملية');
  }
  return user;
}

function requirePermission(permission) {
  const user = requireLogin();

  if (!hasPermission(user, permission)) {
    throw new Error('هذه العملية غير مسموحة لحساب الوردية');
  }

  return user;
}

const insertAudit = db.prepare(`
  INSERT INTO audit_log (
    user_id, username, action, entity, entity_id, details
  )
  VALUES (?, ?, ?, ?, ?, ?)
`);

// تسجيل عملية مهمة في سجل العمليات. عند استدعائها من داخل معاملة
// (Transaction) عملية مالية تُسجَّل معها وتفشل أو تنجح معها.
function logAudit(action, entity, entityId, details, user) {
  const actor = user || currentUser;

  insertAudit.run(
    actor ? actor.id : null,
    actor ? actor.username : null,
    action,
    entity || null,
    entityId === undefined || entityId === null
      ? null
      : entityId,
    details || null
  );
}

// تسميات عربية لأكواد سجل العمليات ومصادر الخزينة حتى
// لا يظهر كود إنجليزي خام في أي شاشة تقرأ من الخادم.
const AUDIT_ACTION_LABELS = {
  setup_owner: 'إعداد حساب المالك',
  login: 'تسجيل دخول',
  logout: 'تسجيل خروج',
  login_failed: 'محاولة دخول فاشلة',
  login_locked: 'محاولة دخول أثناء القفل',
  login_disabled: 'محاولة دخول بحساب معطّل',
  license_activate: 'تفعيل البرنامج',
  owner_password_recovery: 'استعادة كلمة مرور المالك',
  owner_password_recovery_question: 'استعادة كلمة مرور المالك بسؤال الأمان',
  owner_password_recovery_question_failed: 'محاولة استعادة فاشلة بسؤال الأمان',
  security_question_set: 'ضبط سؤال أمان الاستعادة',
  change_password: 'تغيير كلمة المرور',
  password_verify_failed: 'محاولة تحقق فاشلة من كلمة المرور',
  user_create: 'إنشاء مستخدم',
  user_update: 'تعديل مستخدم',
  user_activate: 'تفعيل مستخدم',
  user_deactivate: 'تعطيل مستخدم',
  user_reset_password: 'إعادة تعيين كلمة مرور مستخدم',
  user_permissions_update: 'تعديل صلاحيات مستخدم',
  settings_update: 'تحديث الإعدادات',
  sale_override_quantity: 'تأكيد كمية شاذة في البيع',
  sale_override_discount: 'تأكيد خصم مالك كبير',
  sale_below_cost: 'بيع أقل من التكلفة بموافقة المالك',
  medicine_add: 'إضافة دواء',
  medicine_update: 'تعديل دواء',
  medicine_delete: 'حذف دواء',
  medicine_archive: 'أرشفة دواء',
  medicine_unarchive: 'إلغاء أرشفة دواء',
  medicine_import: 'استيراد أدوية',
  medicine_price_change: 'تغيير سعر بيع دواء',
  medicine_purchase_price_change: 'تغيير سعر شراء دواء',
  sale_create: 'فاتورة بيع',
  sale_return: 'مرتجع بيع',
  sale_reprint: 'طلب إعادة طباعة فاتورة بيع',
  sale_return_reprint: 'طلب إعادة طباعة إيصال مرتجع بيع',
  purchase_reprint: 'طلب إعادة طباعة فاتورة شراء',
  purchase_create: 'فاتورة شراء',
  purchase_return: 'مرتجع شراء',
  supplier_add: 'إضافة مورد',
  supplier_update: 'تعديل مورد',
  supplier_payment: 'سداد مستحق مورد',
  expense_add: 'إضافة مصروف',
  expense_update: 'تعديل مصروف',
  expense_delete: 'حذف مصروف',
  inventory_adjust: 'جرد وتسوية مخزون',
  batch_update: 'تعديل تشغيلة',
  treasury_manual: 'حركة خزينة يدوية',
  customer_add: 'إضافة عميل',
  customer_update: 'تعديل عميل',
  customer_delete: 'حذف عميل',
  customer_payment: 'دفعة سداد من عميل',
  customer_payment_delete: 'حذف دفعة عميل',
  customer_request_add: 'إضافة طلب عميل',
  customer_request_fulfill: 'إتمام طلب عميل',
  customer_request_cancel: 'إلغاء طلب عميل',
  customer_request_delete: 'حذف طلب عميل',
  shift_note_add: 'إضافة ملاحظة وردية',
  shift_note_done: 'إنجاز ملاحظة وردية',
  shift_note_delete: 'حذف ملاحظة وردية',
  shift_close: 'تقفيل وردية',
  owner_settlement: 'تسوية المالك واستلام الدرج',
  data_export: 'تصدير شامل للبيانات',
  backup_create: 'إنشاء نسخة احتياطية',
  backup_auto: 'نسخة احتياطية تلقائية',
  backup_restore: 'استعادة نسخة احتياطية'
};

const AUDIT_ENTITY_LABELS = {
  users: 'المستخدمون',
  license: 'الترخيص',
  settings: 'الإعدادات',
  medicines: 'الأدوية',
  sales: 'فواتير البيع',
  sale_returns: 'مرتجعات البيع',
  purchases: 'فواتير الشراء',
  purchase_returns: 'مرتجعات الشراء',
  suppliers: 'الموردون',
  supplier_payments: 'دفعات الموردين',
  expenses: 'المصروفات',
  inventory_counts: 'الجرد',
  batches: 'التشغيلات',
  cashbox_transactions: 'حركات الخزينة',
  customers: 'العملاء',
  customer_payments: 'دفعات العملاء',
  customer_requests: 'طلبات العملاء',
  shift_notes: 'ملاحظات الورديات',
  shift_closings: 'تقفيلات الورديات',
  owner_settlements: 'تسويات المالك',
  data: 'البيانات',
  backup: 'النسخ الاحتياطي'
};

const CASHBOX_SOURCE_LABELS = {
  sale: 'بيع نقدي',
  sale_return: 'مرتجع بيع نقدي',
  purchase: 'شراء نقدي',
  purchase_return: 'مرتجع شراء نقدي',
  supplier_payment: 'سداد مورد نقدي',
  customer_payment: 'سداد عميل نقدي',
  expense: 'مصروف',
  expense_reversal: 'عكس مصروف',
  expense_adjustment: 'تسوية مصروف',
  manual: 'حركة يدوية',
  owner_settlement: 'تسوية المالك واستلام الدرج'
};

// حد تنبيه الخصم الكبير يقرأه الخادم نفسه عند توليد سجل
// التجاوز: فارغ/صفر يلغيه، وقيمة فاسدة/كسرية ترجع
// للافتراضي 25 بدل أن تنفتح الرقابة بصمت.
function ownerDiscountWarnPercent() {
  const row = db.prepare(
    "SELECT value FROM settings WHERE key = 'owner_discount_warn_percent'"
  ).get();
  const warnRaw = String(
    row && row.value !== null && row.value !== undefined
      ? row.value : '25'
  ).trim();
  if (warnRaw === '') return 0;
  const warn = Number(warnRaw);
  return Number.isInteger(warn) && warn >= 0 && warn <= 100
    ? warn : 25;
}

function ownLabel(labels, key) {
  return Object.prototype.hasOwnProperty.call(labels, key)
    ? labels[key] : key;
}

function auditActionLabel(action) {
  return ownLabel(AUDIT_ACTION_LABELS, action);
}

function auditEntityLabel(entity) {
  return ownLabel(AUDIT_ENTITY_LABELS, entity);
}

function cashboxSourceLabel(source) {
  return ownLabel(CASHBOX_SOURCE_LABELS, source);
}

// منع تكرار الإرسال بمفتاح محاولة (attempt_key، ويُقبل
// attemptKey/requestKey بنفس المعنى): إعادة نفس المفتاح
// بنفس الطلب ترجع نتيجة النجاح الأول بلا حركة ثانية،
// ونفس المفتاح بطلب مختلف يُرفض، والفشل لا يحرق المفتاح
// لأن الحفظ بعد النجاح فقط. بلا مفتاح السلوك كما كان.
// الذاكرة قصيرة العمر ومحدودة الحجم كنظيرتها في المرتجعات.
const completedAttemptRequests = new Map();

// قائمة وسائل الدفع البيضاء حرفيًا: الفحص بعضوية Set لا
// ببحث في كائن تسميات، لأن بحث الكائن يرث خصائص النموذج
// الأولي (constructor/toString/__proto__...) فكانت وسيلة
// وهمية تعدّي التحقق وتختفي فلوسها من الدرج والتسوية معًا.
const PAYMENT_METHODS = new Set([
  'cash', 'card', 'wallet', 'instapay'
]);

function isPaymentMethod(method) {
  return typeof method === 'string' &&
    PAYMENT_METHODS.has(method);
}

function paymentMethodLabel(labels, method) {
  return isPaymentMethod(method) ? labels[method] : method;
}

const EXPENSE_PAYMENT_METHOD_LABELS = {
  cash: 'كاش',
  card: 'فيزا',
  wallet: 'محفظة',
  instapay: 'إنستا باي'
};

function expensePaymentMethodOf(data, fallback) {
  const raw = data && data.payment_method !== undefined
    ? data.payment_method
    : data && data.paymentMethod !== undefined
      ? data.paymentMethod
      : fallback;
  const method = raw === undefined || raw === null || raw === ''
    ? (fallback || 'cash') : raw;
  if (!isPaymentMethod(method)) {
    throw new Error(
      'وسيلة دفع المصروف غير صحيحة؛ اختر كاش أو فيزا ' +
      'أو محفظة أو إنستا باي'
    );
  }
  return method;
}

function recordExpenseMovement(
  expenseId, direction, amount, paymentMethod, createdByUserId
) {
  const result = db.prepare(`
    INSERT INTO expense_movements (
      expense_id, direction, amount, payment_method
    ) VALUES (?, ?, ?, ?)
  `).run(expenseId, direction, amount, paymentMethod);
  const rowId = Number(result.lastInsertRowid);
  if (createdByUserId !== undefined && createdByUserId !== null) {
    db.prepare(
      'UPDATE expense_movements SET created_by = ? WHERE id = ?'
    ).run(createdByUserId, rowId);
  } else {
    stampCreatedBy('expense_movements', rowId);
  }
  return rowId;
}

function attemptKeyOf(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }

  const raw = data.attempt_key !== undefined
    ? data.attempt_key
    : data.attemptKey !== undefined
      ? data.attemptKey
      : data.requestKey;

  if (raw === undefined || raw === null || raw === '') {
    return null;
  }

  if (typeof raw !== 'string' || !raw.trim() ||
      raw.trim().length > 128) {
    throw new Error('مفتاح محاولة العملية غير صحيح');
  }

  return raw.trim();
}

// بصمة مستقرة: مفاتيح الكائنات مرتبة أبجديًا في كل مستوى،
// فإعادة بناء الطلب نفسه بترتيب حقول مختلف لا تصنع بصمة
// مختلفة. المصفوفات بترتيبها كما هي لأن ترتيب البنود جزء
// من الطلب المرسل.
function stableAttemptStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value === undefined ? null : value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(item =>
      stableAttemptStringify(
        item === undefined ? null : item
      )
    ).join(',') + ']';
  }
  const parts = [];
  for (const key of Object.keys(value).sort()) {
    const item = value[key];
    if (item === undefined || typeof item === 'function' ||
        typeof item === 'symbol') {
      continue;
    }
    parts.push(
      JSON.stringify(key) + ':' + stableAttemptStringify(item)
    );
  }
  return '{' + parts.join(',') + '}';
}

// البصمة على النطاق وبيانات الطلب فقط، بلا actorId: قطع
// الكهرباء بعد الحفظ وقبل الرد قد يعيد الإدخال بمستخدم آخر
// (وردية تالية)، فربط البصمة بالمنفّذ كان يرفض الإعادة
// الصحيحة ويدفع لتغيير ملحوظة فتتكرر الفاتورة. المنفّذ
// الأول يبقى محفوظًا في actor_id وفي التدقيق الأصلي،
// والإعادة ترجع النتيجة الأولى بلا حركة أو تدقيق ثانٍ.
// نفس المفتاح ببيانات مختلفة ما زال مرفوضًا.
// أعلام التأكيد ليست جزءًا من هوية المحاولة: الطلب نفسه
// قبل التأكيد وبعده عملية واحدة، فلو حُفظت بعد التأكيد
// وقطع التيار قبل الرد، إعادة إدخالها بلا علم التأكيد
// وبنفس المفتاح ترجع النتيجة الأولى بدل تسجيل ثانٍ.
// البيانات نفسها (أصناف/كميات/مبالغ/وسيلة) تبقى كلها
// في البصمة، فأي تغيير حقيقي بمفتاح قديم ما زال مرفوضًا.
const ATTEMPT_CONFIRMATION_FIELDS = [
  'confirmBelowCost',
  'confirmDuplicateInvoice',
  'confirmedOverrides'
];

function stripAttemptConfirmationFields(copy) {
  for (const field of ATTEMPT_CONFIRMATION_FIELDS) {
    delete copy[field];
  }
  return copy;
}

function attemptCents(value) {
  return Number.isFinite(value) ? Math.round(value * 100) : value;
}

// هوية معنوية لا تمثيلية: إعادة إدخال العملية نفسها بعد
// قطع قد تختلف في ترتيب الأصناف أو في حضور حقول افتراضية
// صريحة (تقسيم دفع ملموس/غير ملموس، خصم صفر، عميل غائب)
// وهي العملية نفسها بمعناها. بلا تطبيع تُرفض الإعادة
// كمطلب مختلف ثم تُسجل ثانية بمفتاح جديد. التطبيع هنا
// وفي الواجهة معًا، والبصمات القديمة تُطبع عند المقارنة.
function canonicalAttemptItems(items, normalizeItem, mergeKeyOf) {
  if (!Array.isArray(items)) {
    return items;
  }
  const merged = new Map();
  for (const raw of items) {
    const item = normalizeItem(raw);
    const key = mergeKeyOf(item);
    if (merged.has(key)) {
      merged.get(key).quantity += item.quantity;
    } else {
      merged.set(key, { ...item });
    }
  }
  return [...merged.values()].sort((a, b) => {
    const sa = stableAttemptStringify(a);
    const sb = stableAttemptStringify(b);
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  });
}

function canonicalAttemptPayload(scope, data) {
  const copy = { ...(data || {}) };
  delete copy.attempt_key;
  delete copy.attemptKey;
  delete copy.requestKey;
  stripAttemptConfirmationFields(copy);

  if (scope === 'sale_create') {
    const items = canonicalAttemptItems(
      copy.items,
      (item) => ({
        id: item && item.id,
        quantity: item && item.quantity,
        unit: (item && item.unit) || 'box'
      }),
      (item) => item.id + '|' + item.unit
    );
    // هوية الخصم بمبلغه الفعلي المسجل فقط: نوعه وقيمته
    // الخام لا يُحفظان على الفاتورة، فخصم مكتوب 5.25
    // قُرّب وحُفظ 5.50 وإعادة كتابته 5.50 أو 5٪ بمبلغ
    // 10 مقابل مبلغ 10 هي العملية نفسها. المبلغ الفعلي
    // دائمًا مضاعفات نصف جنيه بالتقريب لأعلى.
    const rawDiscountCents = copy.discountCents ??
      (copy.discount !== undefined && copy.discount !== null
        ? attemptCents(copy.discount)
        : (copy.discountType === 'percent' &&
            copy.discountValue
          ? null
          : attemptCents(copy.discountValue || 0)));
    const discountCents = rawDiscountCents === null
      ? 'percent:' + (copy.discountValue || 0)
      : (rawDiscountCents <= 0 ? 0
        : Math.ceil(rawDiscountCents / 50) * 50);
    const oldSplit = copy.split &&
        typeof copy.split === 'object' ? copy.split : null;
    let paidCard = oldSplit && oldSplit.paidCardCents !== undefined
      ? oldSplit.paidCardCents
      : attemptCents(copy.paidCard || 0);
    let paidWallet =
      oldSplit && oldSplit.paidWalletCents !== undefined
        ? oldSplit.paidWalletCents
        : attemptCents(copy.paidWallet || 0);
    let paidInstapay =
      oldSplit && oldSplit.paidInstapayCents !== undefined
        ? oldSplit.paidInstapayCents
        : attemptCents(copy.paidInstapay || 0);
    let paidDeferred =
      oldSplit && oldSplit.paidDeferredCents !== undefined
        ? oldSplit.paidDeferredCents
        : attemptCents(copy.paidDeferred || 0);
    const nonCashSum =
      paidCard + paidWallet + paidInstapay + paidDeferred;
    // هوية التقسيم هي صورته المسجلة فعليًا: الصافي دائمًا
    // مضاعفات نصف جنيه ومجموع التقسيم ضمن قرش منه، فيُشتق
    // الصافي من المجموع، والكاش المسجل = الصافي ناقص غير
    // النقدي، ولو خرج سالبًا خُصم من أول وسيلة موجبة كما
    // يفعل الخادم. كده هوية أي تقسيم صالح = هوية مسجله،
    // والمسجل المختلف يبقى مختلفًا بقرشه.
    let split;
    if (nonCashSum === 0) {
      split = 'cash-full';
    } else {
      const cashRawCents = oldSplit &&
          typeof oldSplit.paidCashCents === 'number'
        ? oldSplit.paidCashCents
        : attemptCents(copy.paidCash || 0);
      const netCents =
        Math.round((cashRawCents + nonCashSum) / 50) * 50;
      let paidCash = netCents - nonCashSum;
      if (paidCash < 0) {
        let excess = -paidCash;
        const cascade = [
          ['paidCard', paidCard], ['paidWallet', paidWallet],
          ['paidInstapay', paidInstapay],
          ['paidDeferred', paidDeferred]
        ];
        for (const [name, value] of cascade) {
          if (excess <= 0) break;
          const cut = Math.min(value, excess);
          if (name === 'paidCard') paidCard -= cut;
          else if (name === 'paidWallet') paidWallet -= cut;
          else if (name === 'paidInstapay') paidInstapay -= cut;
          else paidDeferred -= cut;
          excess -= cut;
        }
        paidCash = 0;
      }
      split = {
        paidCashCents: paidCash,
        paidCardCents: paidCard,
        paidWalletCents: paidWallet,
        paidInstapayCents: paidInstapay,
        paidDeferredCents: paidDeferred
      };
    }
    return {
      items,
      discountCents,
      customerId: copy.customerId ?? null,
      split
    };
  }

  if (scope === 'purchase_create') {
    const canonicalItems = canonicalAttemptItems(
        copy.items,
        (item) => ({
          medicineId: item && item.medicineId,
          quantity: item && item.quantity,
          batchNumber: item && typeof item.batchNumber === 'string'
            ? item.batchNumber.trim() : item && item.batchNumber,
          expiryDate: item && item.expiryDate,
          purchasePriceCents: item &&
              item.purchasePriceCents !== undefined
            ? item.purchasePriceCents
            : attemptCents(item && item.purchasePrice),
          sellingPriceCents: item &&
              item.sellingPriceCents !== undefined
            ? item.sellingPriceCents
            : attemptCents(item && item.sellingPrice)
        }),
        (item) => [
          item.medicineId, item.batchNumber, item.expiryDate,
          item.purchasePriceCents, item.sellingPriceCents
        ].join('|')
    );
    // غياب المدفوع الآن عند الخادم يعني مدفوعًا كاملًا لا
    // صفرًا: يُمثَّل بإجمالي البنود، والصفر الصريح آجل كامل
    // يبقى صفرًا، فلا يبتلع التطبيع فرقًا حقيقيًا ولا يرفض
    // بصمة قديمة غائبة الحقل عند إعادة صريحة كاملة.
    const itemsTotalCents = (Array.isArray(canonicalItems)
      ? canonicalItems : []).reduce(
      (sum, item) => sum +
        (Number.isFinite(item.quantity) &&
          Number.isFinite(item.purchasePriceCents)
          ? item.quantity * item.purchasePriceCents : NaN),
      0
    );
    // أسماء بديلة يقبلها المعالج نفسه وبأسبقيته نفسها.
    const rawPaidNow = copy.paidNow !== undefined
      ? copy.paidNow : copy.paid_now;
    const paidNowCents = copy.paidNowCents ??
      (rawPaidNow === undefined || rawPaidNow === null ||
          rawPaidNow === ''
        ? (Number.isFinite(itemsTotalCents)
          ? itemsTotalCents : 'paid-full')
        : attemptCents(rawPaidNow));
    return {
      supplierId: copy.supplierId,
      items: canonicalItems,
      notes: typeof copy.notes === 'string'
        ? copy.notes.trim() : (copy.notes ?? ''),
      invoiceNumber: typeof copy.invoiceNumber === 'string'
        ? copy.invoiceNumber.trim()
        : (copy.invoiceNumber ?? ''),
      paidNowCents,
      paymentMethod: paidNowCents > 0
        ? ((copy.paymentMethod !== undefined
            ? copy.paymentMethod : copy.payment_method) ||
          'cash')
        : 'cash'
    };
  }

  if (Array.isArray(copy.items)) {
    copy.items = [...copy.items].sort((a, b) => {
      const sa = stableAttemptStringify(a);
      const sb = stableAttemptStringify(b);
      return sa < sb ? -1 : sa > sb ? 1 : 0;
    });
  }
  return copy;
}

function attemptFingerprint(scope, data) {
  return stableAttemptStringify({
    scope,
    payload: canonicalAttemptPayload(scope, data)
  });
}

// بصمات ما قبل هذا الإصدار حملت actorId (والمرتجعات بلا
// scope صريح): تُطبَّع بحذف المنفّذ وإضافة النطاق الضمني
// قبل المقارنة، فإعادة عملية حُفظت قبل التحديث — ولو
// بمستخدم آخر — ترجع نتيجتها الأولى ولا تُرفض ولا تتكرر.
function normalizedAttemptFingerprint(fingerprint) {
  let parsed = null;
  try {
    parsed = JSON.parse(fingerprint);
  } catch (error) {
    return fingerprint;
  }
  if (!parsed || typeof parsed !== 'object' ||
      Array.isArray(parsed)) {
    return fingerprint;
  }
  const copy = { ...parsed };
  delete copy.actorId;
  // بصمات ما قبل هذا الإصدار حملت علم التأكيد داخل payload:
  // يُحذف عند التطبيع فإعادة عملية مؤكدة حُفظت قبل التحديث
  // بلا العلم ترجع نتيجتها الأولى ولا تتكرر.
  stripAttemptConfirmationFields(copy);
  if (copy.payload && typeof copy.payload === 'object' &&
      !Array.isArray(copy.payload)) {
    // بصمة قديمة غير مطبعة (ترتيب أصناف/حقول افتراضية
    // صريحة) تُطبع بنفس قواعد الهوية الحالية قبل المقارنة.
    copy.payload = canonicalAttemptPayload(
      copy.scope, copy.payload
    );
  }
  if (Array.isArray(copy.items)) {
    copy.items = [...copy.items].sort((a, b) => {
      const sa = stableAttemptStringify(a);
      const sb = stableAttemptStringify(b);
      return sa < sb ? -1 : sa > sb ? 1 : 0;
    });
  }
  if (!copy.scope && copy.saleId !== undefined) {
    copy.scope = 'sale_return';
  }
  if (!copy.scope && copy.purchaseId !== undefined) {
    copy.scope = 'purchase_return';
  }
  return stableAttemptStringify(copy);
}

function attemptFingerprintsMatch(stored, fingerprint) {
  return normalizedAttemptFingerprint(stored) ===
    normalizedAttemptFingerprint(fingerprint);
}

function beginAttempt(scope, actor, data) {
  const key = attemptKeyOf(data);

  if (!key) {
    return null;
  }

  const fingerprint = attemptFingerprint(scope, data);
  const now = Date.now();

  for (const [oldKey, entry] of completedAttemptRequests) {
    if (now - entry.at > 10 * 60 * 1000) {
      completedAttemptRequests.delete(oldKey);
    }
  }

  const previous = completedAttemptRequests.get(key);

  if (previous) {
    if (!attemptFingerprintsMatch(
      previous.fingerprint, fingerprint
    )) {
      throw new Error(
        'مفتاح محاولة العملية مستخدم لطلب مختلف؛ ' +
        'أعد فتح العملية وحاول من جديد'
      );
    }
    return {
      key,
      fingerprint,
      scope,
      actorId: actor ? actor.id : null,
      previousResult:
        JSON.parse(JSON.stringify(previous.result))
    };
  }

  // النتيجة الدائمة من عملية سابقة انقطعت قبل وصول الرد:
  // نفس المفتاح ونفس الطلب يرجعانها بلا تنفيذ ثانٍ، ولو
  // بعد إعادة تشغيل البرنامج كله.
  const durable = durableAttemptLookup(key, fingerprint, scope);
  if (durable) {
    return {
      key,
      fingerprint,
      scope,
      actorId: actor ? actor.id : null,
      previousResult: durable
    };
  }

  return {
    key,
    fingerprint,
    scope,
    actorId: actor ? actor.id : null,
    previousResult: null
  };
}

function durableAttemptLookup(key, fingerprint, scope) {
  let previous = null;
  try {
    previous = db.prepare(`
      SELECT scope, fingerprint, result_json
      FROM completed_attempt_requests
      WHERE attempt_key = ?
    `).get(key);
  } catch (error) {
    // جدول غير موجود في قاعدة أقدم لم تُرحَّل بعد: الذاكرة
    // وحدها كما كانت، ولا ينهار الطلب.
    return null;
  }
  if (!previous) {
    return null;
  }
  // البحث على النطاق والبيانات معًا: مفتاح محفوظ لنطاق آخر
  // أو لبيانات مختلفة طلب مختلف يُرفض، ولو تشابهت البيانات.
  if ((scope && previous.scope && previous.scope !== scope) ||
      !attemptFingerprintsMatch(
        previous.fingerprint, fingerprint
      )) {
    throw new Error(
      'مفتاح محاولة العملية مستخدم لطلب مختلف؛ ' +
      'أعد فتح العملية وحاول من جديد'
    );
  }
  return JSON.parse(previous.result_json);
}

function insertDurableAttempt(attempt, result) {
  db.prepare(`
    INSERT INTO completed_attempt_requests (
      attempt_key, scope, actor_id, fingerprint, result_json
    ) VALUES (?, ?, ?, ?, ?)
  `).run(
    attempt.key, attempt.scope, attempt.actorId,
    attempt.fingerprint, JSON.stringify(result)
  );
}

// تنفيذ العملية وحفظ مفتاح محاولتها ونتيجتها في معاملة
// واحدة: قطع الكهرباء قبل الالتزام يلغي الاثنين معًا،
// وبعده تبقى النتيجة محفوظة فإعادة الإدخال بنفس المفتاح
// والطلب ترجعها بلا حركة ثانية. المعاملة الداخلية للعملية
// نفسها تصبح نقطة حفظ داخل هذه المعاملة.
function executeDurableAttempt(attempt, execute) {
  if (!attempt) {
    return execute();
  }
  if (attempt.previousResult) {
    return attempt.previousResult;
  }
  return db.transaction(() => {
    const durable = durableAttemptLookup(
      attempt.key, attempt.fingerprint, attempt.scope
    );
    if (durable) {
      return durable;
    }
    const result = execute();
    insertDurableAttempt(attempt, result);
    rememberAttempt(attempt, result);
    return result;
  })();
}

function rememberAttempt(attempt, result) {
  if (!attempt || attempt.previousResult) {
    return;
  }

  completedAttemptRequests.set(attempt.key, {
    at: Date.now(),
    fingerprint: attempt.fingerprint,
    result: JSON.parse(JSON.stringify(result))
  });

  while (completedAttemptRequests.size > 500) {
    completedAttemptRequests.delete(
      completedAttemptRequests.keys().next().value
    );
  }
}

function runWithAttemptKey(scope, actor, data, execute) {
  const attempt = beginAttempt(scope, actor, data);
  return executeDurableAttempt(attempt, execute);
}

// نسخة دائمة لكل العمليات المالية والإنشائية: المفتاح
// والبصمة والنتيجة في جدول completed_attempt_requests،
// والحفظ داخل معاملة واحدة مع الحركة نفسها. قطع الكهرباء
// قبل الالتزام يلغي الاثنين معًا، وبعده تبقى النتيجة
// محفوظة فإعادة الإرسال بنفس المفتاح والطلب ترجعها بلا
// حركة أو تدقيق ثانٍ، وبطلب مختلف تُرفض. بلا مفتاح
// السلوك القديم كما هو، والفشل لا يحرق المفتاح لأن
// الإدخال لا يحدث إلا بعد نجاح التنفيذ داخل المعاملة.
function runWithDurableAttemptKey(scope, actor, data, execute) {
  const rawKey = data && typeof data === 'object' &&
    !Array.isArray(data)
    ? (data.attempt_key !== undefined
      ? data.attempt_key
      : data.attemptKey !== undefined
        ? data.attemptKey
        : data.requestKey)
    : null;

  if (typeof rawKey === 'string' && rawKey.trim().length > 128) {
    throw new Error('مفتاح محاولة العملية غير صحيح');
  }

  const key = attemptKeyOf(data);

  if (!key) {
    return execute();
  }

  const fingerprint = attemptFingerprint(scope, data);

  return executeDurableAttempt({
    key,
    fingerprint,
    scope,
    actorId: actor ? actor.id : null,
    previousResult: null
  }, execute);
}

// ختم صف منشأ حديثًا بمعرف المستخدم الحالي في عمود created_by.
// يتم بـ UPDATE داخل نفس معاملة الإنشاء (لا يغيّر عبارات INSERT
// القائمة)، واسم الجدول قيمة داخلية ثابتة من الكود فقط.
function stampCreatedBy(table, id) {
  if (!currentUser || !id) {
    return;
  }

  db.prepare(
    'UPDATE ' + table + ' SET created_by = ? WHERE id = ?'
  ).run(currentUser.id, id);
}

function validateUserFields(data) {
  const username = data && typeof data.username === 'string'
    ? data.username.trim()
    : '';

  const displayName = data && typeof data.displayName === 'string'
    ? data.displayName.trim()
    : '';

  const password = data && typeof data.password === 'string'
    ? data.password
    : '';

  if (!username || !displayName || password.length < 8) {
    throw new Error(
      'بيانات المستخدم غير صحيحة: اسم المستخدم والاسم المعروض ' +
      'مطلوبان وكلمة المرور 8 أحرف على الأقل'
    );
  }

  // حدود طول للمدخلات : مدخلات بلا سقف
  // تسمح بقيم ضخمة عبثية في قاعدة البيانات والواجهة معًا.
  if (
    username.length > 50 ||
    displayName.length > 100 ||
    password.length > 200
  ) {
    throw new Error(
      'بيانات المستخدم غير صحيحة: اسم المستخدم 50 حرفًا كحد ' +
      'أقصى، والاسم المعروض 100 حرف، وكلمة المرور 200 حرف'
    );
  }

  return { username, displayName, password };
}


// ---------------------------------------------------------------------------
// قنوات وضع العرض والتدريب: الدخول يكتب علامة الوضع ثم يعيد
// تشغيل البرنامج ليبدأ على القاعدة التجريبية، والخروج يحذف العلامة
// ويعيد التشغيل ليعود للقاعدة الحقيقية. getMode بلا حارس حتى ترسم
// الواجهة شريط التنبيه قبل تسجيل الدخول.
// ---------------------------------------------------------------------------
ipcMain.handle('app:getMode', () => {
  return { training: TRAINING_MODE };
});

ipcMain.handle('training:enter', () => {
  const actor = requireLogin();
  assertWritable();

  // الدخول لوضع التدريب بصلاحية مستقلة:
  // كان للمالك فقط حتى لا توقف وردية الكاونتر
  // الحقيقي بإعادة تشغيل على قاعدة التدريب؛ الآن يستطيع المالك
  // منح «دخول وضع التدريب» لمستخدم بعينه من شاشة الصلاحيات.
  // التحقق خادمي وبقراءة طازجة من قاعدة البيانات حتى يسري
  // المنح والسحب فورًا ولو كانت جلسة المستخدم مفتوحة، والمالك
  // يملك كل الصلاحيات دائمًا. الخروج من التدريب يبقى متاحًا
  // لأي مستخدم حتى لا يُحبس أحد داخل الوضع التجريبي.
  const freshActor = db.prepare(
    'SELECT id, username, role, permissions_override ' +
    'FROM users WHERE id = ?'
  ).get(actor.id);

  if (!freshActor || !hasPermission(freshActor, 'training:enter')) {
    throw new Error(
      'الدخول لوضع التدريب غير مسموح لحسابك؛ ' +
      'اطلب من المالك منحك صلاحية دخول وضع التدريب'
    );
  }

  // نلتقط اسم الصيدلية الحقيقية الحالي قبل الانتقال، ليحمله
  // وضع التدريب معه (انظر syncTrainingPharmacyName). أي فشل هنا
  // لا يمنع الدخول — يبقى الاسم التجريبي الافتراضي.
  try {
    const nameRow = db.prepare(
      "SELECT value FROM settings WHERE key = 'pharmacy_name'"
    ).get();
    const realName = nameRow && typeof nameRow.value === 'string'
      ? nameRow.value.trim()
      : '';
    writeFileAtomic(TRAINING_NAME_PATH, realName);
  } catch (error) {
    // تجاهل: الدخول للتدريب أهم من نقل الاسم
  }

  // خطوة «فاتورة تدريبية» في قائمة ابدأ هنا تتعلم من دخول
  // التدريب فعلًا (قاعدة التدريب منفصلة فلا ترى القائمة مبيعاتها).
  try {
    db.prepare(
      "INSERT INTO settings (key, value) VALUES " +
      "('first_run_training_entered', '1') " +
      "ON CONFLICT(key) DO UPDATE SET value = '1'"
    ).run();
  } catch (error) { /* الدخول للتدريب أهم */ }

  // كتابة علامة الدخول على قرص ممتلئ كانت تصل الواجهة خطأ
  // نظام ملفات إنجليزيًا خامًا؛ تُترجم هنا ككل أخطاء الحفظ.
  try {
    writeFileAtomic(TRAINING_FLAG_PATH, new Date().toISOString());
  } catch (error) {
    console.error('تعذر كتابة علامة وضع التدريب:', error);
    throw userFacingError(error);
  }

  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 200);

  return true;
});

ipcMain.handle('training:exit', () => {
  if (!TRAINING_MODE) {
    throw new Error('البرنامج ليس في وضع التدريب');
  }

  try {
    fs.unlinkSync(TRAINING_FLAG_PATH);
  } catch (error) {
    // العلامة غير موجودة أصلًا — الخروج يتم على أي حال
  }

  try {
    fs.unlinkSync(TRAINING_NAME_PATH);
  } catch (error) {
    // ملف الاسم غير موجود أصلًا — لا مشكلة
  }

  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 200);

  return true;
});

// تطبيق اسم الصيدلية الحقيقية داخل وضع التدريب: نقرأ الاسم من
// الملف الجانبي الذي كتبه معالج الدخول من الإعدادات الحقيقية
// ونكتبه في إعدادات قاعدة التدريب، فيرى المالك اسم صيدليته
// نفسه في الشاشات والفواتير أثناء التدريب. اسم فارغ أو ملف
// مفقود = يبقى الاسم التجريبي الذي زرعه seedTrainingData.
function syncTrainingPharmacyName() {
  if (!TRAINING_MODE) return;

  let realName = '';
  try {
    realName = fs.readFileSync(TRAINING_NAME_PATH, 'utf8').trim();
  } catch (error) {
    return;
  }
  if (!realName) return;

  // كتابة الاسم على قرص ممتلئ (SQLITE_FULL) كانت تنهار بالعملية
  // بلا أي رسالة لحظة دخول التدريب. الخطأ يُسجَّل هنا بتفاصيله
  // ويُعاد رميه لمستدعي بدء التدريب الذي يعرض رسالة عربية
  // واضحة ويخرج من التدريب بلا مساس بالبيانات الحقيقية.
  try {
    db.prepare(
      'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)'
    ).run('pharmacy_name', realName);
  } catch (error) {
    console.error(
      'تعذر كتابة اسم الصيدلية داخل وضع التدريب:', error
    );
    throw error;
  }
}

// زرع البيانات الوهمية في قاعدة التدريب عند أول دخول فقط (عند وجود
// أي مستخدم نتوقف — القاعدة مزروعة من قبل). كل شيء داخل معاملة
// واحدة: إعدادات ومستخدمون وموردون وأدوية بدفعاتها وعملاء وسجل
// مبيعات تاريخي بحركات خزينة مطابقة، بنفس كتابات مسار البيع الحقيقي
// (بنود وتخصيصات دفعات بترتيب الأقرب انتهاءً وحركات كاش للمدفوع
// الكاش فقط)، فتخرج التقارير والخزينة والأرصدة متسقة تمامًا.
function seedTrainingData() {
  const userCount = db.prepare(
    'SELECT COUNT(*) AS count FROM users'
  ).get().count;

  if (userCount > 0) {
    return;
  }

  const round2 = value => Math.round(value * 100) / 100;
  const now = new Date();

  const dateAfterMonths = months => {
    const d = new Date(
      now.getFullYear(),
      now.getMonth() + months,
      now.getDate()
    );

    return d.toISOString().slice(0, 10);
  };

  const stampDaysAgo = (days, hour) => {
    const d = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - days,
      hour,
      30,
      0
    );
    const pad = n => String(n).padStart(2, '0');

    return (
      d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' +
      pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' +
      pad(d.getMinutes()) + ':00'
    );
  };

  const seedAll = db.transaction(() => {
    const setSetting = db.prepare(
      'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)'
    );

    setSetting.run('pharmacy_name', 'صيدلية النور — وضع التدريب');
    setSetting.run('pharmacy_address', 'شارع الجمهورية — عنوان تجريبي');
    setSetting.run('pharmacy_phone', '01000000000');
    setSetting.run('whatsapp_number', '01012345678');
    setSetting.run('receipt_footer', 'نسخة تدريبية للتعلم فقط — ليست فاتورة حقيقية');
    setSetting.run('low_stock_default', '10');
    setSetting.run('expiry_alert_days', '30');
    setSetting.run('backup_reminder', '1');
    // علامة قاعدة التدريب داخل معاملة الزرع نفسها: لو انقطع
    // الدخول بعد الزرع (قرص ممتلئ مثلًا) تبقى القاعدة موسومة
    // تدريبًا فلا تُستعاد فوق الحقيقية أبدًا.
    setSetting.run('is_training_db', '1');

    const insertUser = db.prepare(`
      INSERT INTO users (username, display_name, password_hash, role)
      VALUES (?, ?, ?, ?)
    `);

    const ownerId = Number(insertUser.run(
      'demo', 'مالك تجريبي', hashPassword('demo1234'), 'owner'
    ).lastInsertRowid);

    insertUser.run(
      'shift', 'وردية تجريبية', hashPassword('shift1234'), 'morning'
    );

    const insertSupplier = db.prepare(`
      INSERT INTO suppliers (name, phone, address, notes)
      VALUES (?, ?, ?, ?)
    `);

    insertSupplier.run(
      'شركة النور للأدوية (تجريبي)', '0223456789',
      'القاهرة — عنوان تجريبي', 'بيانات وهمية للتدريب'
    );
    insertSupplier.run(
      'المتحدة لتوزيع الأدوية (تجريبي)', '0234567890',
      'الجيزة — عنوان تجريبي', 'بيانات وهمية للتدريب'
    );

    const insertMedicine = db.prepare(`
      INSERT INTO medicines (
        name, barcode, quantity, purchase_price, selling_price,
        expiry_date, min_stock, strips_per_box
      )
      VALUES (?, ?, 0, ?, ?, ?, ?, ?)
    `);

    const insertBatch = db.prepare(`
      INSERT INTO batches (
        medicine_id, batch_number, quantity,
        purchase_price, selling_price, expiry_date
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    // [الاسم، الباركود، الشراء، البيع، الحد الأدنى، شرائط/علبة،
    // [[كمية الدفعة، شهور حتى الانتهاء], ...]]
    const catalog = [
      ['بانادول ٥٠٠ مجم', '622100000001', 32, 45, 10, 2, [[60, 14], [40, 5]]],
      ['أموكسيسيلين ٥٠٠ مجم', '622100000002', 68, 95, 6, 3, [[36, 8]]],
      ['إيبوبروفين ٤٠٠ مجم', '622100000003', 28, 40, 10, 2, [[50, 11]]],
      ['سيتريزين ١٠ مجم', '622100000004', 14, 22, 10, null, [[40, 12]]],
      ['أوميبرازول ٢٠ مجم', '622100000005', 42, 60, 8, 2, [[30, 9]]],
      ['فيتامين سي فوار', '622100000006', 25, 38, 12, null, [[48, 16]]],
      ['أسبرين ١٠٠ مجم', '622100000007', 9, 15, 20, null, [[80, 20]]],
      ['ديكلوفيناك جل', '622100000008', 21, 32, 8, null, [[25, 7]]],
      ['شراب سعال للأطفال', '622100000009', 18, 27, 6, null, [[20, 2], [6, -1]]],
      ['قطرة عين مرطبة', '622100000010', 16, 25, 6, null, [[15, 12]]],
      ['كريم مضاد للفطريات', '622100000011', 19, 29, 6, null, [[18, 10]]],
      ['ميتفورمين ٨٥٠ مجم', '622100000012', 22, 34, 10, 3, [[45, 13]]],
      ['أملوديبين ٥ مجم', '622100000013', 17, 26, 10, 2, [[40, 15]]],
      ['أتورفاستاتين ٢٠ مجم', '622100000014', 55, 78, 6, 2, [[22, 6]]],
      ['أقراص حديد', '622100000015', 24, 36, 8, null, [[28, 18]]],
      ['مطهر جروح ٢٥٠ مل', '622100000016', 12, 19, 10, null, [[30, 24]]],
      ['شاش طبي معقم', '622100000017', 6, 10, 20, null, [[100, 30]]],
      ['واقي شمس SPF50', '622100000018', 85, 130, 4, null, [[12, 9]]],
      ['شراب مسكن للأطفال', '622100000019', 15, 23, 8, null, [[8, 1]]],
      ['أقراص زنك ٢٠ مجم', '622100000020', 30, 44, 8, 2, [[26, 12]]]
    ];

    const meds = [];

    for (const entry of catalog) {
      const [name, barcode, purchase, selling, minStock, strips, batchList] =
        entry;

      const medId = Number(insertMedicine.run(
        name, barcode, purchase, selling,
        dateAfterMonths(24), minStock, strips
      ).lastInsertRowid);

      const batches = batchList.map((batchEntry, index) => {
        const [qty, months] = batchEntry;
        const expiry = dateAfterMonths(months);
        const batchId = Number(insertBatch.run(
          medId,
          'DEMO-' + barcode.slice(-3) + '-' + (index + 1),
          qty, purchase, selling, expiry
        ).lastInsertRowid);

        return { id: batchId, qty, expiry };
      }).sort((a, b) => (a.expiry < b.expiry ? -1 : 1));

      meds.push({ id: medId, name, selling, purchase, batches });
    }

    const insertCustomer = db.prepare(`
      INSERT INTO customers (name, phone, notes, created_by)
      VALUES (?, ?, ?, ?)
    `);

    const customerIds = [
      Number(insertCustomer.run(
        'أحمد محمود (تجريبي)', '01012345678',
        'عميل وهمي للتدريب', ownerId
      ).lastInsertRowid),
      Number(insertCustomer.run(
        'سارة عبد الرحمن (تجريبي)', '01123456789',
        'عميلة وهمية للتدريب', ownerId
      ).lastInsertRowid),
      Number(insertCustomer.run(
        'محمد السيد (تجريبي)', '01234567890',
        'عميل وهمي للتدريب', ownerId
      ).lastInsertRowid)
    ];

    const insertSale = db.prepare(`
      INSERT INTO sales (
        total, discount, paid_cash, paid_card, customer_id,
        deferred_amount, customer_name, created_by, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertItem = db.prepare(`
      INSERT INTO sale_items (
        sale_id, medicine_id, medicine_name, quantity,
        unit_price, line_total, unit_cost, cost_recorded
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `);

    const insertAllocation = db.prepare(`
      INSERT INTO sale_item_batches (
        sale_item_id, batch_id, quantity, unit_cost
      )
      VALUES (?, ?, ?, ?)
    `);

    const deductBatch = db.prepare(`
      UPDATE batches
      SET quantity = quantity - ?
      WHERE id = ? AND quantity >= ?
    `);

    const insertCashIn = db.prepare(`
      INSERT INTO cashbox_transactions (
        direction, source, reference_id, amount, notes,
        created_by, created_at
      )
      VALUES ('in', 'sale', ?, ?, NULL, ?, ?)
    `);

    // [قبل كم يوم، الساعة، [[رقم الدواء، الكمية], ...]، الخصم،
    // طريقة الدفع، رقم العميل أو null]
    const salesPlan = [
      [6, 11, [[0, 2], [5, 1]], 0, 'cash', null],
      [6, 12, [[6, 3]], 0, 'card', null],
      [5, 11, [[1, 1], [0, 1]], 0, 'cash', null],
      [4, 18, [[11, 2], [12, 1]], 0, 'deferred', 0],
      [4, 12, [[7, 1], [2, 2]], 5, 'cash', null],
      [3, 17, [[8, 1], [18, 1]], 0, 'cash', null],
      [2, 11, [[4, 1], [3, 2]], 0, 'card', null],
      [2, 13, [[0, 3], [16, 5]], 0, 'cash', null],
      [1, 12, [[13, 1], [6, 2]], 0, 'mixed', null],
      [1, 19, [[14, 2]], 0, 'part-deferred', 1],
      [0, 10, [[9, 1], [17, 1]], 0, 'cash', null]
    ];

    for (const saleEntry of salesPlan) {
      const [daysAgo, hour, items, discount, payKind, customerIndex] =
        saleEntry;

      let gross = 0;

      const lines = items.map(itemEntry => {
        const [medIndex, qty] = itemEntry;
        const med = meds[medIndex];
        const lineTotal = round2(med.selling * qty);

        gross = round2(gross + lineTotal);

        return { med, qty, lineTotal };
      });

      const net = round2(gross - discount);

      let paidCash = 0;
      let paidCard = 0;
      let deferred = 0;
      let customerId = null;
      let customerName = null;

      if (payKind === 'cash') {
        paidCash = net;
      } else if (payKind === 'card') {
        paidCard = net;
      } else if (payKind === 'mixed') {
        paidCash = Math.floor(net / 2);
        paidCard = round2(net - paidCash);
      } else if (payKind === 'deferred') {
        deferred = net;
        customerId = customerIds[customerIndex];
      } else if (payKind === 'part-deferred') {
        paidCash = 20;
        deferred = round2(net - paidCash);
        customerId = customerIds[customerIndex];
      }

      if (customerId) {
        customerName = db.prepare(
          'SELECT name FROM customers WHERE id = ?'
        ).get(customerId).name;
      }

      const createdAt = stampDaysAgo(daysAgo, hour);

      const saleId = Number(insertSale.run(
        net, discount, paidCash, paidCard, customerId,
        deferred, customerName, ownerId, createdAt
      ).lastInsertRowid);

      for (const line of lines) {
        const itemId = Number(insertItem.run(
          saleId, line.med.id, line.med.name, line.qty,
          line.med.selling, line.lineTotal, line.med.purchase
        ).lastInsertRowid);

        let remaining = line.qty;

        for (const batch of line.med.batches) {
          if (remaining <= 0) break;

          const take = Math.min(remaining, batch.qty);

          if (take <= 0) continue;

          const update = deductBatch.run(take, batch.id, take);

          if (update.changes !== 1) {
            throw new Error('تعذر خصم دفعة في بيانات التدريب');
          }

          insertAllocation.run(itemId, batch.id, take, line.med.purchase);
          batch.qty -= take;
          remaining -= take;
        }

        if (remaining > 0) {
          throw new Error('مخزون غير كافٍ في بيانات التدريب');
        }
      }

      if (paidCash > 0) {
        insertCashIn.run(saleId, paidCash, ownerId, createdAt);
      }
    }

    const updateMedicineQty = db.prepare(
      'UPDATE medicines SET quantity = ? WHERE id = ?'
    );

    for (const med of meds) {
      const remainingQty = med.batches.reduce(
        (sum, batch) => sum + batch.qty, 0
      );

      updateMedicineQty.run(remainingQty, med.id);
    }

    const expenseAt = stampDaysAgo(2, 13);

    const expenseId = Number(db.prepare(`
      INSERT INTO expenses (
        title, amount, category, notes, created_by, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      'أكياس ولوازم (تجريبي)', 150, 'أخرى',
      'مصروف وهمي للتدريب', ownerId, expenseAt
    ).lastInsertRowid);

    db.prepare(`
      INSERT INTO cashbox_transactions (
        direction, source, reference_id, amount, notes,
        created_by, created_at
      )
      VALUES ('out', 'expense', ?, 150, ?, ?, ?)
    `).run(expenseId, 'أكياس ولوازم (تجريبي)', ownerId, expenseAt);

    db.prepare(`
      INSERT INTO expense_movements (
        expense_id, direction, amount, payment_method,
        created_by, created_at
      )
      VALUES (?, 'out', 150, 'cash', ?, ?)
    `).run(expenseId, ownerId, expenseAt);

    const insertRequest = db.prepare(`
      INSERT INTO customer_requests (
        customer_name, phone, medicine_id, medicine_name,
        quantity, notes, created_by
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    insertRequest.run(
      'أحمد محمود (تجريبي)', '01012345678',
      meds[1].id, meds[1].name, 2, 'طلب وهمي للتدريب', ownerId
    );
    insertRequest.run(
      'سارة عبد الرحمن (تجريبي)', '01123456789',
      null, 'فيتامين د ٥٠٠٠ (غير مسجل)', 1,
      'طلب وهمي للتدريب', ownerId
    );
  });

  seedAll();
}

ipcMain.handle('auth:status', () => {
  const count = db.prepare(
    'SELECT COUNT(*) AS count FROM users'
  ).get().count;

  const licenseStatus = computeLicenseStatus();

  return {
    hasUsers: count > 0,
    currentUser: publicUser(liveSessionUser()),
    // حالة التفعيل حتى تقرر الواجهة بين شاشة
    // التفعيل وشاشتي الإعداد/الدخول قبل أي شيء آخر.
    licensed: licenseStatus.licensed,
    // الإصدار 2.6.0 : حالة الترخيص كاملة حتى تعرض
    // شاشة التفعيل سبب «منتهٍ» وتتيح الدخول بوضع القراءة.
    license: licenseStatus
  };
});

ipcMain.handle('auth:getCurrentUser', () => {
  return publicUser(liveSessionUser());
});

ipcMain.handle('auth:setupOwner', (event, data) => {
  // بوابة الترخيص: لا إعداد مالك قبل تفعيل البرنامج.
  requireValidLicense();

  const count = db.prepare(
    'SELECT COUNT(*) AS count FROM users'
  ).get().count;

  if (count > 0) {
    throw new Error('تم إعداد حساب المالك من قبل ولا يمكن إعداده مرة أخرى');
  }

  const fields = validateUserFields(data);

  // سؤال أمان الاستعادة: يُضبط هنا عند إعداد
  // الحساب إن كتبه المالك، أو لاحقًا من الإعدادات؛ تركه فارغًا
  // هنا لا يمنع الإعداد، والاستعادة بالسؤال تبقى غير متاحة
  // حتى يضبطه، وكود البائع هو الحل حتى ذلك الحين.
  const security = validateSecurityQuestionFields(data, false);

  const createOwner = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO users (
        username, display_name, password_hash, role,
        security_question, security_answer_hash
      )
      VALUES (?, ?, ?, 'owner', ?, ?)
    `).run(
      fields.username,
      fields.displayName,
      hashPassword(fields.password),
      security ? security.question : null,
      security ? hashPassword(security.answer) : null
    );

    db.prepare(`
      INSERT INTO settings (key, value)
      VALUES ('first_run_guide_state', 'pending')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run();

    logAudit(
      'setup_owner',
      'users',
      Number(result.lastInsertRowid),
      'إعداد حساب المالك لأول مرة' +
        (security ? ' مع ضبط سؤال أمان الاستعادة' : ''),
      {
        id: Number(result.lastInsertRowid),
        username: fields.username
      }
    );

    return result;
  });

  const result = createOwner();

  const owner = {
    id: Number(result.lastInsertRowid),
    username: fields.username,
    display_name: fields.displayName,
    role: 'owner',
    // ختم بداية الجلسة بنفس صيغة كائن الجلسة في
    // auth:login (الإعداد نفسه لا يفتح جلسة، انظر التعليق أدناه).
    startedAt: new Date().toISOString()
  };

  // الإعداد لا يسجل الدخول تلقائيًا؛ يسجل المالك دخوله بنفسه أول مرة.
  return { success: true, user: publicUser(owner) };
});

ipcMain.handle('auth:login', (event, data) => {
  // بوابة الترخيص: لا دخول قبل تفعيل البرنامج.
  // استثناء الإصدار 2.6.0 : ترخيص زمني انتهت مدته
  // (توقيعه وجهازه سليمان) يسمح بالدخول في وضع القراءة
  // والتصدير فقط بدل حبس بيانات المالك كليًا؛ تُضبط راية
  // الجلسة بعد نجاح الدخول أدناه وتُفرض بـ assertWritable.
  const loginLicenseStatus = computeLicenseStatus();

  if (
    !loginLicenseStatus.licensed &&
    loginLicenseStatus.reason !== 'expired'
  ) {
    throw new Error(
      'البرنامج غير مفعّل: فعّل البرنامج أولًا بمفتاح التفعيل ' +
      'المرتبط بهذا الجهاز'
    );
  }

  const username = data && typeof data.username === 'string'
    ? data.username.trim()
    : '';

  const password = data && typeof data.password === 'string'
    ? data.password
    : '';

  if (!username || !password) {
    throw new Error('اسم المستخدم وكلمة المرور مطلوبان');
  }

  const user = db.prepare(
    'SELECT * FROM users WHERE username = ?'
  ).get(username);

  // فاعل سجل التدقيق لأحداث الدخول الفاشل: المستخدم نفسه إن
  // وُجد. وإن لم يوجد فلا يُسجَّل النص المكتوب أصلًا — قد
  // يكون كلمة سر كُتبت في خانة الاسم بالغلط، فلا تتحفظ
  // مكشوفة في السجل ولا تسافر في النسخ الاحتياطي والتصدير؛
  // يكفي أن المحاولة وقعت وباسم غير موجود.
  const auditActor = user
    ? { id: user.id, username: user.username }
    : { id: null, username: null };

  const attempt = readLoginLock(username);

  if (attempt.lockedUntil > effectiveNowMs()) {
    logAudit(
      'login_locked',
      'users',
      user ? user.id : null,
      user
        ? 'محاولة دخول أثناء قفل الحساب مؤقتًا: ' + user.username
        : 'محاولة دخول أثناء القفل المؤقت باسم غير موجود',
      auditActor
    );

    throw new Error(
      'محاولات دخول فاشلة كثيرة؛ انتظر 5 دقائق ثم حاول من جديد'
    );
  }

  // قفل سابق انتهت مدته : يُصفَّر عدّاد
  // الفشل قبل عدّ المحاولة الجديدة، فلا تُقفل أول محاولة خاطئة
  // بعد انتهاء القفل مباشرة كأنها المحاولة السادسة.
  if (attempt.lockedUntil > 0) {
    attempt.failures = 0;
    attempt.lockedUntil = 0;
  }

  let passwordOk = false;

  if (user) {
    passwordOk = verifyPassword(password, user.password_hash);
  } else {
    // اسم غير موجود: scrypt وهمي بنفس الكلفة لتوحيد التوقيت.
    verifyPassword(password, DUMMY_PASSWORD_HASH);
  }

  if (!passwordOk) {
    const failures = attempt.failures + 1;

    writeLoginLock(username, {
      failures,
      lockedUntil: failures >= LOGIN_MAX_FAILURES
        ? effectiveNowMs() + LOGIN_LOCK_MS
        : 0
    });

    logAudit(
      'login_failed',
      'users',
      user ? user.id : null,
      user
        ? 'محاولة دخول فاشلة (' + failures + '): ' + user.username
        : 'محاولة دخول فاشلة (' + failures + ') باسم غير موجود',
      auditActor
    );

    throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة');
  }

  writeLoginLock(username, null);

  // حساب معطّل: يُرفض الدخول ويُدقَّق الرفض نفسه
  // حتى يرى المالك محاولات دخول موظف سابق، وقبل أي تصفير
  // لعدّادات الاستعادة — الدخول لم ينجح أصلًا.
  if (user.is_active !== 1) {
    logAudit(
      'login_disabled',
      'users',
      user.id,
      'محاولة دخول بحساب معطّل: ' + username,
      auditActor
    );

    throw new Error('هذا الحساب معطّل، راجع مالك النظام');
  }

  // دخول ناجح بكلمة المرور يصفّر عدّاد محاولات استعادة سؤال
  // الأمان ودرجات قفله ويحدّث أرضية الساعة.
  if (user.role === 'owner') {
    resetSecurityRecoveryState(user.id);
    touchSecurityRecoveryClock(user, securityRecoveryNow(user));
  }

  currentUser = {
    id: user.id,
    username: user.username,
    display_name: user.display_name,
    role: user.role,
    // تجاوزات الصلاحيات الفردية
    // تُحمل مع الجلسة حتى تفرضها hasPermission طوالها.
    permissions_override: user.permissions_override || null,
    // بداية هذه الجلسة بصيغة ISO؛ هي البداية
    // الافتراضية لفترة ملخص تقفيل وردية صاحب الجلسة نفسه.
    startedAt: new Date().toISOString()
  };

  // وضع القراءة بعد انتهاء الترخيص .
  sessionReadOnly =
    !loginLicenseStatus.licensed &&
    loginLicenseStatus.reason === 'expired';
  sessionLicenseTracked = true;

  logAudit(
    'login',
    'users',
    user.id,
    sessionReadOnly
      ? 'تسجيل دخول (وضع القراءة — الترخيص منتهٍ)'
      : 'تسجيل دخول'
  );

  return publicUser(currentUser);
});

ipcMain.handle('auth:logout', () => {
  // قفل الشاشة أمان قبل أن يكون تدقيقًا: لو فشلت كتابة سجل
  // الخروج (قرص ممتلئ مثلًا) تُصفَّر الجلسة على أي حال، فلا
  // تبقى جلسة مالك حية وراء شاشة دخول تبدو مقفولة. فشل
  // التدقيق يُسجَّل في وحدة التحكم ولا يمنع القفل.
  try {
    if (currentUser) {
      logAudit('logout', 'users', currentUser.id, 'تسجيل خروج');
    }
  } catch (error) {
    console.error('logout audit failed; session cleared:', error);
  } finally {
    currentUser = null;
    sessionReadOnly = false;
    sessionLicenseTracked = false;
  }

  return { success: true };
});

// ---------------------------------------------------------------------------
// الترخيص ضد النسخ: البرنامج لا يعمل إلا بمفتاح
// تفعيل موقّع رقميًا (Ed25519) ومرتبط ببصمة هذا الجهاز تحديدًا،
// فلا تنفع نسخة مفعّلة على جهاز آخر. المفتاح العام أدناه للتحقق
// فقط؛ المفتاح الخاص عند البائع وحده ولا يدخل هذا المستودع
// أبدًا (تصدر به أداة tools/license-generator من خارج المستودع).
// صيغة المفتاح: base64url(JSON payload) + "." + base64url(التوقيع
// على نص الـ payload base64url نفسه)، والـ payload:
// { v: 1, machine, name, issuedAt, expiresAt } وexpiresAt قد
// تكون null فيعني ترخيصًا دائمًا. المفتاح المفعّل يُحفظ في جدول
// settings بمفتاح license_key — وهو ليس ضمن قائمة settings:update
// البيضاء فلا يمكن تغييره من شاشة الإعدادات، ويُتحقق منه عند
// كل بدء تشغيل (license:getStatus) وعند بوابة الدخول/الإعداد.
// ---------------------------------------------------------------------------
const LICENSE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEADhbSm61wr1XGvLzo4+DIEoA3LCpgRPHpeq39I/g4z6M=
-----END PUBLIC KEY-----`;

const LICENSE_SETTING_KEY = 'license_key';

let cachedMachineCode = null;

// قيمة MachineGuid الخام إن وُجدت
// تُخزَّن أثناء بناء البصمة المركّبة حتى
// تُبنى منها البصمة الأساسية الجديدة أدناه.
let machineGuidValue = null;
let cachedGuidMachineCode = null;

// بصمة الجهاز: عوامل مستقرة نسبيًا — معرّف جهاز Windows من
// الريجستري (MachineGuid) + اسم الجهاز + MAC أول واجهة شبكة
// غير داخلية + طراز المعالج — تُهشّ بـ SHA-256 ويُعرض منها
// أول 20 حرفًا في 4 مجموعات من 5 أحرف. أي عامل يفشل (لا
// ريجستري خارج Windows، مهلة، واجهة غائبة) يُتجاوز بصمت
// وتُبنى البصمة مما توفر، فلا تنهار البصمة أبدًا.
function getMachineCode() {
  if (cachedMachineCode) {
    return cachedMachineCode;
  }

  const factors = [];

  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg',
        [
          'query',
          'HKLM\\SOFTWARE\\Microsoft\\Cryptography',
          '/v',
          'MachineGuid'
        ],
        { timeout: 3000, windowsHide: true, encoding: 'utf8' }
      );

      const match = /MachineGuid\s+REG_SZ\s+(\S+)/.exec(out);

      if (match) {
        machineGuidValue = match[1].toLowerCase();
        factors.push('guid:' + match[1].toLowerCase());
      }
    } catch (error) {
      // تجاهل: العوامل الأخرى تكفي لبصمة عملية.
    }
  }

  try {
    factors.push('host:' + os.hostname());
  } catch (error) {
    // تجاهل.
  }

  try {
    const interfaces = os.networkInterfaces();

    for (const name of Object.keys(interfaces)) {
      const list = interfaces[name] || [];
      const external = list.find(
        (entry) =>
          !entry.internal &&
          entry.mac &&
          entry.mac !== '00:00:00:00:00:00'
      );

      if (external) {
        factors.push('mac:' + external.mac.toLowerCase());
        break;
      }
    }
  } catch (error) {
    // تجاهل.
  }

  try {
    const cpus = os.cpus();

    if (cpus && cpus[0] && cpus[0].model) {
      factors.push('cpu:' + cpus[0].model.trim());
    }
  } catch (error) {
    // تجاهل.
  }

  const hex = crypto
    .createHash('sha256')
    .update(factors.join('|'))
    .digest('hex')
    .toUpperCase();

  cachedMachineCode = hex.slice(0, 20).match(/.{1,5}/g).join('-');

  return cachedMachineCode;
}

// البصمة الأساسية والبديلة: حتى هذا
// الإصدار كانت البصمة مركّبة من أول MAC ضمن عواملها، فتعطيل
// كارت شبكة أو استبداله أو تغيّر ترتيب الواجهات (VPN/دونجل)
// كان يغيّر البصمة فيُرفض ترخيص سليم وتقف الصيدلية على شاشة
// التفعيل. الآن: إن توفر MachineGuid (معرّف جهاز Windows
// الثابت) فالبصمة الأساسية منه وحده، وبقية العوامل احتياطية
// عند غيابه فقط. والبصمة المركّبة القديمة تبقى مقبولة عند
// التحقق كبديل حتى لا ينكسر أي ترخيص قائم صدر بها —
// getMachineCode نفسه لم يتغير (هو المركّبة التاريخية)،
// والجديد هو ترتيب الأفضلية والقبول المزدوج.
function getGuidMachineCode() {
  // يستدعي getMachineCode أولًا حتى تُملأ machineGuidValue.
  getMachineCode();

  if (!machineGuidValue) {
    return null;
  }

  if (cachedGuidMachineCode) {
    return cachedGuidMachineCode;
  }

  const hex = crypto
    .createHash('sha256')
    .update('guid:' + machineGuidValue)
    .digest('hex')
    .toUpperCase();

  cachedGuidMachineCode =
    hex.slice(0, 20).match(/.{1,5}/g).join('-');

  return cachedGuidMachineCode;
}

// كل بصمات هذا الجهاز المقبولة عند التحقق، بالأفضلية أولًا:
// الأساسية (MachineGuid وحده) ثم المركّبة التاريخية.
function getMachineCodes() {
  const codes = [];
  const guidCode = getGuidMachineCode();

  if (guidCode) {
    codes.push(guidCode);
  }

  const legacyCode = getMachineCode();

  if (!codes.includes(legacyCode)) {
    codes.push(legacyCode);
  }

  return codes;
}

// التحقق من مفتاح مقابل كل بصمات الجهاز: أول نتيجة صالحة
// تفوز؛ وإلا تُفضَّل نتيجة «منتهٍ» (المفتاح لهذا الجهاز فعلًا
// ومدته انتهت) على أخطاء الصيغة/الجهاز حتى يظهر للمستخدم
// سبب الرفض الحقيقي.
function verifyLicenseKeyForThisMachine(key, publicKeyPem) {
  let firstResult = null;
  let expiredResult = null;

  for (const code of getMachineCodes()) {
    const attempt = verifyLicenseKey(key, code, publicKeyPem);

    if (attempt.valid) {
      return attempt;
    }

    if (!firstResult) {
      firstResult = attempt;
    }

    if (attempt.reason === 'expired' && !expiredResult) {
      expiredResult = attempt;
    }
  }

  return expiredResult || firstResult;
}

// تطبيع بصمة للمقارنة: حروف وأرقام فقط بأحرف كبيرة، فلا تفرّق
// الشرطات أو المسافات أو حالة الأحرف بين بصمة معروضة ومخزنة.
function normalizeMachineCode(code) {
  return String(code || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

// التحقق من مفتاح ترخيص — دالة نقية تأخذ المفتاح العام معاملًا
// حتى تختبرها البطارية بزوج مفاتيح تجريبي دون لمس مفتاح
// الإنتاج. تعيد { valid, reason?, payload? } وreason إحدى:
// 'format' صيغة فاسدة، 'signature' توقيع غير صالح،
// 'machine' لجهاز آخر، 'expired' منتهٍ.
function verifyLicenseKey(key, machineCode, publicKeyPem) {
  if (typeof key !== 'string' || !key.trim()) {
    return { valid: false, reason: 'format' };
  }

  const parts = key.trim().split('.');

  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'format' };
  }

  let payload = null;

  try {
    payload = JSON.parse(
      Buffer.from(parts[0], 'base64url').toString('utf8')
    );
  } catch (error) {
    return { valid: false, reason: 'format' };
  }

  if (
    !payload ||
    payload.v !== 1 ||
    typeof payload.machine !== 'string' ||
    typeof payload.name !== 'string' ||
    !payload.name.trim()
  ) {
    return { valid: false, reason: 'format' };
  }

  let signatureOk = false;

  try {
    signatureOk = crypto.verify(
      null,
      Buffer.from(parts[0], 'utf8'),
      crypto.createPublicKey(publicKeyPem),
      Buffer.from(parts[1], 'base64url')
    );
  } catch (error) {
    signatureOk = false;
  }

  if (!signatureOk) {
    return { valid: false, reason: 'signature' };
  }

  if (
    normalizeMachineCode(payload.machine) !==
    normalizeMachineCode(machineCode)
  ) {
    return { valid: false, reason: 'machine' };
  }

  if (payload.expiresAt) {
    const expiry = Date.parse(payload.expiresAt);

    if (Number.isNaN(expiry) || expiry < effectiveNowMs()) {
      return { valid: false, reason: 'expired', payload };
    }
  }

  return { valid: true, payload };
}

function readStoredLicenseKey() {
  try {
    const row = db.prepare(
      'SELECT value FROM settings WHERE key = ?'
    ).get(LICENSE_SETTING_KEY);

    return row && row.value ? String(row.value) : '';
  } catch (error) {
    return '';
  }
}

// حالة الترخيص الحالية: تُحسب طازجة في كل مرة (لا جلسة ولا
// ذاكرة)، فيسري أي تغيير فورًا.
function computeLicenseStatus() {
  // وضع التدريب يعمل على قاعدة وهمية منفصلة ولا يحتاج تفعيلًا؛
  // البوابة الحقيقية خارج هذا الوضع لم تتغير إطلاقًا.
  if (TRAINING_MODE) {
    return {
      licensed: true,
      machineCode: '',
      reason: 'training',
      licenseName: 'وضع التدريب',
      expiresAt: null
    };
  }

  // البصمة المعروضة هي الأساسية (MachineGuid) إن وُجدت،
  // والتحقق يقبل البديلة التاريخية أيضًا (انظر getMachineCodes).
  const machineCode = getMachineCodes()[0];
  const stored = readStoredLicenseKey();

  if (!stored) {
    return { licensed: false, machineCode, reason: 'none' };
  }

  const result = verifyLicenseKeyForThisMachine(
    stored,
    LICENSE_PUBLIC_KEY_PEM
  );

  if (!result.valid) {
    // انتهاء ترخيص زمني: التوقيع
    // والجهاز سليمان والمدة وحدها انتهت، فنمرّر بيانات
    // الترخيص حتى تعرض الواجهة سبب القفل الحقيقي وتتيح
    // الدخول بوضع القراءة والتصدير بدل القفل الكامل.
    if (result.reason === 'expired' && result.payload) {
      return {
        licensed: false,
        machineCode,
        reason: 'expired',
        expired: true,
        licenseName: result.payload.name,
        expiresAt: result.payload.expiresAt || null
      };
    }

    return { licensed: false, machineCode, reason: result.reason };
  }

  return {
    licensed: true,
    machineCode,
    licenseName: result.payload.name,
    expiresAt: result.payload.expiresAt || null
  };
}

// بوابة الدخول والإعداد: بلا ترخيص صالح لهذا الجهاز لا جلسة.
function requireValidLicense() {
  const status = computeLicenseStatus();

  if (!status.licensed) {
    throw new Error(
      'البرنامج غير مفعّل: فعّل البرنامج أولًا بمفتاح التفعيل ' +
      'المرتبط بهذا الجهاز'
    );
  }

  return status;
}

// قناتا الترخيص متاحتان قبل أي تفعيل أو دخول بلا أي حارس —
// هما بوابة البرنامج الأولى، وكل ما عداهما من عمليات الدخول
// والإعداد محبوس خلف requireValidLicense.
ipcMain.handle('license:getStatus', () => {
  return computeLicenseStatus();
});

ipcMain.handle('license:activate', (event, data) => {
  assertNotFrozen();
  const key =
    data && typeof data.key === 'string' ? data.key.trim() : '';

  const result = verifyLicenseKeyForThisMachine(
    key,
    LICENSE_PUBLIC_KEY_PEM
  );

  if (!result.valid) {
    const messages = {
      format:
        'مفتاح التفعيل غير صحيح في صيغته؛ تأكد من نسخه كاملًا كما وصلك',
      signature: 'مفتاح التفعيل غير صحيح (توقيع غير صالح)',
      machine:
        'مفتاح التفعيل ده صادر لجهاز آخر؛ ابعت بصمة هذا الجهاز للبائع واستلم مفتاحه',
      expired:
        'مفتاح التفعيل منتهي الصلاحية؛ تواصل مع البائع للتجديد'
    };

    throw new Error(messages[result.reason] || 'مفتاح التفعيل غير صحيح');
  }

  // كود استعادة كلمة المرور ليس مفتاح تفعيل
  // له مساره الخاص أدناه، وقبوله هنا كان سيحوّله
  // لترخيص قصير بلا معنى.
  if (result.payload && result.payload.kind === 'owner-reset') {
    throw new Error(
      'هذا كود استعادة كلمة مرور المالك وليس مفتاح تفعيل؛ ' +
      'استخدمه من «استعادة كلمة مرور المالك» في شاشة الدخول'
    );
  }

  // الحفظ والتدقيق ذريان؛ التدقيق باسم العميل فقط —
  // المفتاح نفسه سر لا يُسجَّل أبدًا.
  db.transaction(() => {
    db.prepare(`
      INSERT INTO settings (key, value)
      VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(LICENSE_SETTING_KEY, key);

    logAudit(
      'license_activate',
      'license',
      null,
      'تفعيل البرنامج للعميل: ' + result.payload.name
    );
  })();

  return computeLicenseStatus();
});

// ---------------------------------------------------------------------------
// استعادة كلمة مرور المالك
// حتى هذا الإصدار كان نسيان كلمة مرور المالك قفلًا
// تامًا لا يحلّه إلا تدخل خارجي على ملف القاعدة، لأن تغيير
// الكلمة كان يتطلب جلسة حية وإنشاء مالك ثانٍ ممنوع. المسار
// الموثّق الآن: المالك يرسل بصمة جهازه للبائع، والبائع يصدر
// بأداته (وضع --reset) كود استعادة موقّعًا بنفس مفتاح
// التراخيص، قصير العمر (يومان افتراضيًا) ولجهاز المالك وحده.
// هنا يُتحقق من التوقيع والجهاز والنوع والانتهاء، ويُمنع
// إعادة استخدام الكود نفسه (تُحفظ بصمة SHA-256 له في
// الإعدادات — الكود نفسه لا يُحفظ أبدًا)، ثم تُضبط كلمة
// مرور جديدة لحساب المالك الأول وتُسجَّل العملية تدقيقيًا.
// ---------------------------------------------------------------------------
function verifyRecoveryCode(code) {
  // شكل قانوني واحد فقط كما تصدره أداة البائع:
  // base64url بلا حشو (=) وبلا أي فراغات. أي صيغة مكافئة
  // شكليًا تُرفض، فلا يعمل الكود المستعمل مرة ثانية بلبس آخر.
  if (typeof code !== 'string' || !code || /\s/.test(code)) {
    return null;
  }

  const parts = code.split('.');

  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }

  for (const part of parts) {
    if (!/^[A-Za-z0-9_-]+$/.test(part) ||
        Buffer.from(part, 'base64url').toString('base64url') !== part) {
      return null;
    }
  }

  let payload = null;

  try {
    payload = JSON.parse(
      Buffer.from(parts[0], 'base64url').toString('utf8')
    );
  } catch (error) {
    return null;
  }

  if (
    !payload ||
    payload.v !== 1 ||
    payload.kind !== 'owner-reset' ||
    typeof payload.machine !== 'string' ||
    !payload.expiresAt
  ) {
    return null;
  }

  let signatureOk = false;

  try {
    signatureOk = crypto.verify(
      null,
      Buffer.from(parts[0], 'utf8'),
      crypto.createPublicKey(LICENSE_PUBLIC_KEY_PEM),
      Buffer.from(parts[1], 'base64url')
    );
  } catch (error) {
    signatureOk = false;
  }

  if (!signatureOk) {
    return null;
  }

  const machineMatches = getMachineCodes().some(
    (machineCode) =>
      normalizeMachineCode(payload.machine) ===
      normalizeMachineCode(machineCode)
  );

  if (!machineMatches) {
    return null;
  }

  const expiry = Date.parse(payload.expiresAt);

  if (Number.isNaN(expiry) || expiry < effectiveNowMs()) {
    return null;
  }

  return payload;
}

ipcMain.handle('auth:recoverOwnerPassword', (event, data) => {
  const code =
    data && typeof data.code === 'string' ? data.code : '';
  const newPassword =
    data && typeof data.newPassword === 'string'
      ? data.newPassword
      : '';

  if (!code) {
    throw new Error('كود الاستعادة مطلوب');
  }

  if (newPassword.length < 8 || newPassword.length > 200) {
    throw new Error(
      'كلمة المرور الجديدة يجب أن تكون بين 8 و200 حرف'
    );
  }

  const payload = verifyRecoveryCode(code);

  if (!payload) {
    throw new Error(
      'كود الاستعادة غير صحيح أو منتهٍ أو صادر لجهاز آخر؛ ' +
      'تأكد من نسخه كاملًا، وإن انتهت مدته اطلب كودًا جديدًا من البائع'
    );
  }

  const codeHash = crypto
    .createHash('sha256')
    .update(code)
    .digest('hex');

  const usedRow = db.prepare(
    "SELECT value FROM settings WHERE key = 'used_recovery_codes'"
  ).get();

  let usedCodes = [];

  try {
    usedCodes = usedRow && usedRow.value
      ? JSON.parse(usedRow.value)
      : [];
  } catch (error) {
    usedCodes = [];
  }

  if (!Array.isArray(usedCodes)) {
    usedCodes = [];
  }

  // المستعمل لا يُنسى طول صلاحيته: تُحفظ بصمته مع تاريخ
  // انتهائه، ولا يُحذف إلا بعد انتهاء الصلاحية فعلًا.
  // الصيغة القديمة (بصمة نصية وحدها) تبقى محفوظة لأن
  // تاريخ انتهائها غير معروف.
  const nowMs = effectiveNowMs();
  usedCodes = usedCodes.filter((entry) => {
    if (typeof entry === 'string') return entry.length > 0;
    if (!entry || typeof entry.hash !== 'string' || !entry.hash) {
      return false;
    }
    const entryExpiry = Date.parse(entry.expiresAt);
    return Number.isNaN(entryExpiry) || entryExpiry >= nowMs;
  });

  const codeAlreadyUsed = usedCodes.some((entry) =>
    (typeof entry === 'string' ? entry : entry.hash) === codeHash
  );

  if (codeAlreadyUsed) {
    throw new Error(
      'كود الاستعادة ده استُخدم من قبل ولا يعمل مرة ثانية؛ ' +
      'اطلب كودًا جديدًا من البائع'
    );
  }

  const owner = db.prepare(`
    SELECT id, username
    FROM users
    WHERE role = 'owner'
    ORDER BY id ASC
    LIMIT 1
  `).get();

  if (!owner) {
    throw new Error(
      'لا يوجد حساب مالك في هذا الجهاز بعد؛ أكمل إعداد المالك أولًا'
    );
  }

  const recover = db.transaction(() => {
    // الاستعادة الموثقة تعيد تفعيل حساب المالك أيضًا
    // المالك لا يُعطَّل من النظام أصلًا، فلو وُجد
    // معطّلًا بأي مسار خارجي لا يُقفل النظام عليه نهائيًا بعد
    // إثبات هويته بكود البائع/سؤال الأمان.
    db.prepare(
      'UPDATE users SET password_hash = ?, is_active = 1 ' +
      'WHERE id = ?'
    ).run(hashPassword(newPassword), owner.id);

    // كود البائع هو الحل الأخير بعد القفل النهائي لمحاولات
    // سؤال الأمان: نجاحه يصفّر العدّاد
    // والدرجات والقفل النهائي معًا حتى تعود الاستعادة
    // بالسؤال متاحة من جديد.
    resetSecurityRecoveryState(owner.id);

    usedCodes.push({ hash: codeHash, expiresAt: payload.expiresAt });

    db.prepare(`
      INSERT INTO settings (key, value)
      VALUES ('used_recovery_codes', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(JSON.stringify(usedCodes));

    logAudit(
      'owner_password_recovery',
      'users',
      owner.id,
      'استعادة كلمة مرور المالك بكود استعادة موقّع من البائع',
      { id: owner.id, username: owner.username }
    );

    // إثبات الهوية يفتح قفل الدخول أيضًا: من نسي اسم
    // المستخدم وكلمة السر معًا لا يبقى واقفًا برّه بعد
    // الاستعادة، والاسم يرجع للواجهة لتعرضه وتملأه.
    writeLoginLock(owner.username, null);
  });

  recover();

  return { success: true, username: owner.username };
});

// سؤال أمان الاستعادة كما يظهر في شاشة الدخول
// قناة قبل الدخول كباقي قنوات الاستعادة، محروسة
// ببوابة الترخيص نفسها وبحد المحاولات المتصاعد في قناة
// التنفيذ أدناه. تُرجع السؤال وحالة القفل فقط — لا الإجابة
// ولا هاشها يغادران العملية الرئيسية أبدًا.
ipcMain.handle('auth:getSecurityQuestion', () => {
  requireLicenseForRecovery();

  const owner = getOwnerUserRow();

  if (
    !owner ||
    !owner.security_question ||
    !owner.security_answer_hash
  ) {
    return { available: false };
  }

  const now = securityRecoveryNow(owner);
  // عرض السؤال لا يكتب الأرضية .
  const lock = securityRecoveryLockState(owner, now);

  return {
    available: true,
    question: owner.security_question,
    locked: lock.locked,
    permanent: lock.permanent,
    remainingMinutes: lock.permanent
      ? null
      : Math.ceil(lock.remainingMs / 60000)
  };
});

// تنفيذ الاستعادة بسؤال الأمان: إجابة صحيحة
// تضبط كلمة مرور جديدة وتصفّر العدّاد؛ وكل محاولة — ناجحة أو
// خاطئة أو أثناء قفل — تُدوَّن في سجل العمليات باسم المالك
// (الإجابة نفسها لا تُدوَّن أبدًا). المحاولة أثناء قفل قائم لا
// تُحتسب إجابة خاطئة جديدة، وكلمة مرور جديدة غير صالحة
// الصيغة تُرفض قبل فحص الإجابة فلا تحرق محاولة.
ipcMain.handle('auth:recoverWithSecurityAnswer', (event, data) => {
  requireLicenseForRecovery();

  const answer = data && typeof data.answer === 'string'
    ? normalizeSecurityAnswer(data.answer)
    : '';
  const newPassword = data &&
    typeof data.newPassword === 'string'
    ? data.newPassword
    : '';

  if (!answer) {
    throw new Error('اكتب إجابة سؤال الأمان');
  }

  if (newPassword.length < 8 || newPassword.length > 200) {
    throw new Error(
      'كلمة المرور الجديدة يجب أن تكون بين 8 و200 حرف'
    );
  }

  const owner = getOwnerUserRow();

  if (
    !owner ||
    !owner.security_question ||
    !owner.security_answer_hash
  ) {
    throw new Error(
      'سؤال أمان الاستعادة غير مضبوط في هذا الجهاز بعد؛ ' +
      'استخدم كود الاستعادة من البائع، وبعد الدخول اضبط ' +
      'سؤال الأمان من الإعدادات'
    );
  }

  const actor = { id: owner.id, username: owner.username };
  const now = securityRecoveryNow(owner);
  touchSecurityRecoveryClock(owner, now);
  const lock = securityRecoveryLockState(owner, now);

  if (lock.locked) {
    logAudit(
      'owner_password_recovery_question_failed',
      'users',
      owner.id,
      lock.permanent
        ? 'محاولة استعادة بسؤال الأمان بعد قفلها نهائيًا؛ ' +
          'الحل الوحيد كود الاستعادة من البائع'
        : 'محاولة استعادة بسؤال الأمان أثناء قفل مؤقت ' +
          '(متبقٍ نحو ' +
          Math.ceil(lock.remainingMs / 60000) + ' دقيقة)',
      actor
    );

    throw new Error(
      lock.permanent
        ? 'استعادة كلمة المرور بسؤال الأمان مقفولة نهائيًا ' +
          'بعد محاولات خاطئة كثيرة؛ الحل الوحيد كود ' +
          'الاستعادة من البائع'
        : 'محاولات استعادة خاطئة كثيرة؛ الاستعادة بسؤال ' +
          'الأمان مقفولة مؤقتًا، انتظر نحو ' +
          Math.ceil(lock.remainingMs / 60000) +
          ' دقيقة ثم حاول من جديد'
    );
  }

  const answerOkNew =
    verifyPassword(answer, owner.security_answer_hash);
  const legacyAnswer = normalizeSecurityAnswerLegacy(data.answer);
  const answerOkLegacy = !answerOkNew &&
    legacyAnswer !== answer &&
    verifyPassword(legacyAnswer, owner.security_answer_hash);

  if (!answerOkNew && !answerOkLegacy) {
    const failures =
      (Number(owner.security_recovery_failures) || 0) + 1;
    const permanent =
      failures >= SECURITY_RECOVERY_MAX_FAILURES;
    const tierIndex =
      Math.floor(failures / SECURITY_RECOVERY_FAILURES_PER_TIER) - 1;
    const locksNow =
      failures % SECURITY_RECOVERY_FAILURES_PER_TIER === 0;
    const lockedUntil = permanent
      ? 0
      : locksNow
        ? now + SECURITY_RECOVERY_LOCK_TIERS_MS[tierIndex]
        : Number(owner.security_recovery_locked_until) || 0;

    db.prepare(`
      UPDATE users
      SET security_recovery_failures = ?,
          security_recovery_locked_until = ?,
          security_recovery_permanent_lock = ?
      WHERE id = ?
    `).run(
      failures,
      lockedUntil,
      permanent ? 1 : 0,
      owner.id
    );

    logAudit(
      'owner_password_recovery_question_failed',
      'users',
      owner.id,
      'إجابة سؤال أمان خاطئة في استعادة كلمة مرور المالك ' +
        '(محاولة خاطئة رقم ' + failures + ')' +
        (permanent
          ? ' — قُفلت الاستعادة بالسؤال نهائيًا ولا حل إلا ' +
            'كود الاستعادة من البائع'
          : locksNow
            ? ' — قُفلت الاستعادة بالسؤال مؤقتًا ' +
              Math.round(
                SECURITY_RECOVERY_LOCK_TIERS_MS[tierIndex] / 60000
              ) + ' دقيقة'
            : ''),
      actor
    );

    throw new Error(
      permanent
        ? 'إجابة سؤال الأمان غير صحيحة، وقُفلت الاستعادة ' +
          'بالسؤال نهائيًا بعد محاولات خاطئة كثيرة؛ الحل ' +
          'الوحيد كود الاستعادة من البائع'
        : locksNow
          ? 'إجابة سؤال الأمان غير صحيحة، وقُفلت الاستعادة ' +
            'بالسؤال مؤقتًا ' +
            Math.round(
              SECURITY_RECOVERY_LOCK_TIERS_MS[tierIndex] / 60000
            ) + ' دقيقة'
          : 'إجابة سؤال الأمان غير صحيحة'
    );
  }

  const recover = db.transaction(() => {
    // الاستعادة الموثقة تعيد تفعيل حساب المالك أيضًا
    // المالك لا يُعطَّل من النظام أصلًا، فلو وُجد
    // معطّلًا بأي مسار خارجي لا يُقفل النظام عليه نهائيًا بعد
    // إثبات هويته بكود البائع/سؤال الأمان.
    db.prepare(
      'UPDATE users SET password_hash = ?, is_active = 1 ' +
      'WHERE id = ?'
    ).run(hashPassword(newPassword), owner.id);

    if (answerOkLegacy) {
      db.prepare(
        'UPDATE users SET security_answer_hash = ? WHERE id = ?'
      ).run(hashPassword(answer), owner.id);
    }

    resetSecurityRecoveryState(owner.id);

    logAudit(
      'owner_password_recovery_question',
      'users',
      owner.id,
      'استعادة كلمة مرور المالك بسؤال الأمان',
      actor
    );

    // إثبات الهوية يفتح قفل الدخول أيضًا: من نسي اسم
    // المستخدم وكلمة السر معًا لا يبقى واقفًا برّه بعد
    // الاستعادة، والاسم يرجع للواجهة لتعرضه وتملأه.
    writeLoginLock(owner.username, null);
  });

  recover();

  return { success: true, username: owner.username };
});

// حالة سؤال الأمان لشاشة الإعدادات: للمالك
// المسجل وحده، حتى يعرف هل ضبطه أم لا ويرى سؤاله الحالي.
// الإجابة وهاشها لا يخرجان من العملية الرئيسية.
ipcMain.handle('auth:getSecurityQuestionStatus', () => {
  const user = requireLogin();

  if (user.role !== 'owner') {
    throw new Error(
      'سؤال أمان الاستعادة خاص بحساب المالك وحده'
    );
  }

  const owner = getOwnerUserRow();
  const isSet = Boolean(
    owner &&
    owner.security_question &&
    owner.security_answer_hash
  );

  return {
    isSet,
    question: isSet ? owner.security_question : null
  };
});

// ضبط سؤال الأمان أو تغييره من الإعدادات:
// للمالك المسجل وحده وبكلمة مروره الحالية، فلا يبدّل موظف
// سؤال مالكه أثناء جلسة مفتوحة. الضبط يصفّر عدّاد المحاولات
// والدرجات، ويُدوَّن في سجل العمليات دون نص السؤال أو
// الإجابة.
// حد تخمين كلمة المرور الحالية داخل جلسة مفتوحة:
// نفس آلية قفل الدخول بمفتاح مستقل لكل مستخدم.
function verifyCurrentPasswordWithLimit(user, password) {
  const key = 'pw_verify:' + user.id;
  const lock = readLoginLock(key);
  // أرضية الساعة كباقي الأقفال: تأخير ساعة الجهاز لا يفك
  // قفل تخمين كلمة المرور الحالية قبل مدته.
  const nowMs = effectiveNowMs();
  if (lock.lockedUntil > nowMs) {
    throw new Error(
      'محاولات خاطئة كثيرة؛ انتظر نحو ' +
      Math.ceil((lock.lockedUntil - nowMs) / 60000) +
      ' دقيقة ثم حاول من جديد'
    );
  }
  const row = db.prepare(
    'SELECT * FROM users WHERE id = ?'
  ).get(user.id);
  if (!row || !verifyPassword(password, row.password_hash)) {
    const failures = lock.failures + 1;
    writeLoginLock(key, {
      failures,
      lockedUntil: failures >= LOGIN_MAX_FAILURES
        ? nowMs + LOGIN_LOCK_MS
        : 0
    });
    logAudit(
      'password_verify_failed', 'users', user.id,
      'محاولة تحقق خاطئة من كلمة المرور الحالية داخل الجلسة'
    );
    return null;
  }
  writeLoginLock(key, { failures: 0, lockedUntil: 0 });
  return row;
}

ipcMain.handle('auth:setSecurityQuestion', (event, data) => {
  const user = requireLogin();
  assertWritable();

  if (user.role !== 'owner') {
    throw new Error(
      'سؤال أمان الاستعادة خاص بحساب المالك وحده'
    );
  }

  const currentPassword = data &&
    typeof data.currentPassword === 'string'
    ? data.currentPassword
    : '';

  const row = verifyCurrentPasswordWithLimit(user, currentPassword);

  if (!row) {
    throw new Error('كلمة المرور الحالية غير صحيحة');
  }

  const security = validateSecurityQuestionFields(data, true);

  const setQuestion = db.transaction(() => {
    db.prepare(`
      UPDATE users
      SET security_question = ?,
          security_answer_hash = ?
      WHERE id = ?
    `).run(
      security.question,
      hashPassword(security.answer),
      user.id
    );

    resetSecurityRecoveryState(user.id);

    logAudit(
      'security_question_set',
      'users',
      user.id,
      row.security_question
        ? 'تغيير سؤال أمان استعادة كلمة مرور المالك'
        : 'ضبط سؤال أمان استعادة كلمة مرور المالك'
    );
  });

  setQuestion();

  return { success: true, isSet: true, question: security.question };
});

ipcMain.handle('auth:changePassword', (event, data) => {
  const user = requireLogin();

  if (
    !data ||
    typeof data.currentPassword !== 'string' ||
    typeof data.newPassword !== 'string' ||
    data.newPassword.length < 8 ||
    data.newPassword.length > 200
  ) {
    throw new Error(
      'بيانات كلمة المرور غير صحيحة: كلمة المرور الجديدة بين ' +
      '8 و200 حرف'
    );
  }

  const row = verifyCurrentPasswordWithLimit(
    user, data.currentPassword
  );

  if (!row) {
    throw new Error('كلمة المرور الحالية غير صحيحة');
  }

  const newPasswordHash = hashPassword(data.newPassword);

  db.transaction(() => {
    db.prepare(
      'UPDATE users SET password_hash = ? WHERE id = ?'
    ).run(newPasswordHash, user.id);

    // إثبات معرفة كلمة المرور الحالية يصفّر عدّاد محاولات
    // استعادة سؤال الأمان كالدخول الناجح.
    if (user.role === 'owner') {
      resetSecurityRecoveryState(user.id);
    }

    logAudit(
      'change_password',
      'users',
      user.id,
      'تغيير كلمة المرور الخاصة'
    );
  })();

  return { success: true };
});

ipcMain.handle('users:list', () => {
  requireOwner();
  assertWritable();

  return db.prepare(`
    SELECT
      id, username, display_name, role, is_active, created_at,
      permissions_override
    FROM users
    ORDER BY id ASC
    LIMIT 1000
  `).all().map((row) => ({
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    role: row.role,
    is_active: row.is_active,
    created_at: row.created_at,
    permissions: permissionsForUser(row),
    role_permissions: row.role === 'owner'
      ? ALL_PERMISSIONS.slice()
      : SHIFT_PERMISSIONS.slice(),
    permissions_override: parsePermissionOverride(
      row.permissions_override
    )
  }));
});

ipcMain.handle('users:create', (event, data) => {
  requireOwner();
  assertWritable();

  const fields = validateUserFields(data);

  if (!data || (data.role !== 'morning' && data.role !== 'evening')) {
    throw new Error(
      'يمكن إنشاء حسابات ورديات فقط (صباحية أو مسائية) — يوجد مالك واحد للنظام'
    );
  }

  let newId;

  try {
    newId = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO users (username, display_name, password_hash, role)
        VALUES (?, ?, ?, ?)
      `).run(
        fields.username,
        fields.displayName,
        hashPassword(fields.password),
        data.role
      );

      const createdId = Number(result.lastInsertRowid);

      logAudit(
        'user_create',
        'users',
        createdId,
        'إنشاء مستخدم وردية: ' + fields.username +
          ' (' + data.role + ')'
      );

      return createdId;
    })();
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) {
      throw new Error('اسم المستخدم مستخدم من قبل');
    }

    throw error;
  }

  return { success: true, id: newId };
});

ipcMain.handle('users:setActive', (event, data) => {
  const actor = requireOwner();
  assertWritable();

  if (
    !data ||
    !Number.isInteger(data.id) ||
    data.id < 1 ||
    typeof data.isActive !== 'boolean'
  ) {
    throw new Error('بيانات تفعيل المستخدم غير صحيحة');
  }

  if (data.id === actor.id) {
    throw new Error('لا يمكنك تعطيل حسابك الحالي');
  }

  const target = db.prepare(
    'SELECT id, username, display_name, role, is_active FROM users WHERE id = ?'
  ).get(data.id);

  if (!target) {
    throw new Error('المستخدم غير موجود');
  }

  if (target.role === 'owner') {
    throw new Error('لا يمكن تعطيل حساب المالك');
  }

  // طلب الحالة القائمة نفسها ليس تعطيلًا/تفعيلًا
  // جديدًا: ينجح بلا كتابة ولا سطر تدقيق مكرر يوهم بحدث لم
  // يقع. والتعطيل/التفعيل الحقيقي وسطر تدقيقه في معاملة
  // واحدة فلا توجد حالة بلا تدقيق ولا تدقيق بلا حالة.
  // التعطيل لا يحذف الحساب ولا يمس أي عملية تاريخية منسوبة
  // له؛ يمنع الدخول فقط، وإعادة التفعيل تعيد الدخول كما كان.
  if ((target.is_active === 1) === data.isActive) {
    return { success: true, unchanged: true };
  }

  const applyActive = db.transaction(() => {
    const result = db.prepare(
      'UPDATE users SET is_active = ? WHERE id = ?'
    ).run(data.isActive ? 1 : 0, data.id);

    if (result.changes !== 1) {
      throw new Error('المستخدم غير موجود');
    }

    logAudit(
      data.isActive ? 'user_activate' : 'user_deactivate',
      'users',
      data.id,
      (data.isActive ? 'تفعيل مستخدم: ' : 'تعطيل مستخدم: ') +
        target.display_name + ' (' + target.username + ')'
    );
  });

  applyActive();

  return { success: true };
});

ipcMain.handle('users:resetPassword', (event, data) => {
  const actor = requireOwner();
  assertWritable();

  if (
    !data ||
    !Number.isInteger(data.id) ||
    data.id < 1 ||
    typeof data.newPassword !== 'string' ||
    data.newPassword.length < 8 ||
    data.newPassword.length > 200
  ) {
    throw new Error(
      'بيانات إعادة تعيين كلمة المرور غير صحيحة: كلمة المرور ' +
      'بين 8 و200 حرف'
    );
  }

  // حدود إعادة الضبط
  // كلمة مرور حسابك أنت تُغيَّر من «تغيير كلمة
  // المرور» بكلمتك الحالية (فلا تُعاد كتابتها من هذا المسار
  // بلا إثبات)، وكلمة مرور المالك لا يمسها هذا المسار أصلًا
  // (نسيانها له مسار الاستعادة الموقّع — ).
  if (data.id === actor.id) {
    throw new Error(
      'لتغيير كلمة مرور حسابك أنت استخدم «تغيير كلمة المرور» ' +
      'وأدخل كلمتك الحالية'
    );
  }

  const targetUser = db.prepare(
    'SELECT id, role FROM users WHERE id = ?'
  ).get(data.id);

  if (targetUser && targetUser.role === 'owner') {
    throw new Error(
      'لا يمكن إعادة تعيين كلمة مرور حساب المالك من هنا'
    );
  }

  const resetPasswordHash = hashPassword(data.newPassword);

  db.transaction(() => {
    const result = db.prepare(
      'UPDATE users SET password_hash = ? WHERE id = ?'
    ).run(resetPasswordHash, data.id);

    if (result.changes !== 1) {
      throw new Error('المستخدم غير موجود');
    }

    logAudit(
      'user_reset_password',
      'users',
      data.id,
      'إعادة تعيين كلمة مرور مستخدم'
    );
  })();

  return { success: true };
});

// تعديل مستخدم وردية : الاسم المعروض
// والدور بين الورديتين فقط. حساب المالك لا يُعدَّل من هنا (دوره
// ثابت)، ولا يمكن تحويل أي حساب إلى مالك — يوجد مالك واحد.
ipcMain.handle('users:update', (event, data) => {
  requireOwner();
  assertWritable();

  const displayName = data && typeof data.displayName === 'string'
    ? data.displayName.trim()
    : '';

  if (
    !data ||
    !Number.isInteger(data.id) ||
    data.id < 1 ||
    !displayName ||
    displayName.length > 100 ||
    (data.role !== 'morning' && data.role !== 'evening')
  ) {
    throw new Error(
      'بيانات تعديل المستخدم غير صحيحة: الاسم المعروض مطلوب ' +
      '(100 حرف كحد أقصى) والدور وردية صباحية أو مسائية فقط'
    );
  }

  const target = db.prepare(
    'SELECT id, username, display_name, role FROM users WHERE id = ?'
  ).get(data.id);

  if (!target) {
    throw new Error('المستخدم غير موجود');
  }

  if (target.role === 'owner') {
    throw new Error('لا يمكن تعديل حساب المالك من إدارة المستخدمين');
  }

  db.transaction(() => {
    db.prepare(`
      UPDATE users
      SET display_name = ?, role = ?
      WHERE id = ?
    `).run(displayName, data.role, data.id);

    logAudit(
      'user_update',
      'users',
      data.id,
      'تعديل مستخدم ' + target.username +
        ': الاسم المعروض «' + target.display_name + '» ← «' +
        displayName + '»، الدور ' + target.role +
        ' ← ' + data.role
    );
  })();

  return { success: true };
});

// تعديل صلاحيات مستخدم بعينه
// كانت الصلاحيات حزمة واحدة لكل دور،
// فمن يحتاج استثناءً واحدًا (كاشير أمين يُسمح له بالجرد
// مثلًا) يُدفَع المالك لمنحه حسابه. الآن لكل مستخدم وردية
// تعديل فردي {add, remove} فوق حزمة دوره يُحفظ في
// users.permissions_override ويُطبَّق عند حساب الصلاحيات
// الفعلية؛ حساب المالك لا يُعدَّل (صلاحياته كاملة دائمًا).
ipcMain.handle('users:setPermissions', (event, data) => {
  requireOwner();
  assertWritable();

  if (
    !data ||
    !Number.isInteger(data.id) ||
    data.id < 1 ||
    !Array.isArray(data.add) ||
    !Array.isArray(data.remove)
  ) {
    throw new Error('بيانات تعديل الصلاحيات غير صحيحة');
  }

  const validPermission = (value) =>
    typeof value === 'string' && ALL_PERMISSIONS.includes(value);

  if (
    !data.add.every(validPermission) ||
    !data.remove.every(validPermission)
  ) {
    throw new Error('توجد صلاحية غير معروفة في القائمة');
  }

  const target = db.prepare(
    'SELECT id, username, role, permissions_override FROM users WHERE id = ?'
  ).get(data.id);

  if (!target) {
    throw new Error('المستخدم غير موجود');
  }

  if (target.role === 'owner') {
    throw new Error(
      'صلاحيات حساب المالك كاملة دائمًا ولا تُعدَّل'
    );
  }

  const add = [...new Set(data.add)]
    .filter((permission) => permission !== 'users:manage');
  const remove = [...new Set(data.remove)]
    .filter((permission) => !add.includes(permission));

  const overrideValue = add.length === 0 && remove.length === 0
    ? null
    : JSON.stringify({ add, remove });

  db.transaction(() => {
    db.prepare(
      'UPDATE users SET permissions_override = ? WHERE id = ?'
    ).run(overrideValue, data.id);

    logAudit(
      'user_permissions_update',
      'users',
      data.id,
      'تعديل صلاحيات ' + target.username +
        ': إضافة [' + (add.join('، ') || 'لا شيء') +
        ']، سحب [' + (remove.join('، ') || 'لا شيء') + ']'
    );
  })();

  return { success: true };
});

ipcMain.handle('audit:filterOptions', () => {
  requirePermission('audit:view');
  const actions = db.prepare(`
    SELECT DISTINCT action FROM audit_log ORDER BY action ASC
  `).all().map((row) => row.action);
  const actionLabels = {};
  for (const action of actions) {
    actionLabels[action] = auditActionLabel(action);
  }
  return {
    users: db.prepare(`
      SELECT id, username, display_name, is_active
      FROM users ORDER BY id ASC
    `).all(),
    actions,
    action_labels: actionLabels
  };
});

ipcMain.handle('audit:getLog', (event, options) => {
  requirePermission('audit:view');

  // فلاتر اختيارية
  // كان السجل آخر 100 عملية بلا أي فلتر، فأي بحث عن
  // «من فعل كذا ومتى» يغرق بعد أيام. الآن يقبل المعالج
  // {limit, userId, action, from, to} — والوسيطة الرقمية
  // القديمة (limit فقط) تبقى مقبولة كما هي.
  const opts = typeof options === 'number'
    ? { limit: options }
    : (options && typeof options === 'object' ? options : {});

  let effectiveLimit = 100;
  let effectiveOffset = 0;

  if (opts.limit !== undefined && opts.limit !== null) {
    if (!Number.isInteger(opts.limit) || opts.limit < 1) {
      throw new Error('حد عدد سجلات العمليات غير صحيح');
    }

    effectiveLimit = Math.min(opts.limit, 500);
  }

  // «عرض المزيد» (2.19.22): إزاحة بنفس الفلاتر والترتيب،
  // فأقدم عمليات يوم زحمة تُرى بلا ترقيم صفحات كامل.
  if (opts.offset !== undefined && opts.offset !== null) {
    if (!Number.isInteger(opts.offset) || opts.offset < 0) {
      throw new Error('إزاحة سجل العمليات غير صحيحة');
    }
    effectiveOffset = opts.offset;
  }

  const where = [];
  const params = [];

  if (opts.userId !== undefined && opts.userId !== null &&
      opts.userId !== '') {
    if (!Number.isInteger(opts.userId) || opts.userId < 1) {
      throw new Error('رقم المستخدم في فلتر السجل غير صحيح');
    }

    where.push('user_id = ?');
    params.push(opts.userId);
  }

  if (typeof opts.action === 'string' && opts.action.trim()) {
    where.push('action = ?');
    params.push(opts.action.trim());
  }

  if (typeof opts.from === 'string' && opts.from) {
    const fromDate = new Date(opts.from);

    if (Number.isNaN(fromDate.getTime())) {
      throw new Error('تاريخ بداية فلتر السجل غير صحيح');
    }

    where.push('datetime(created_at) >= datetime(?)');
    params.push(fromDate.toISOString());
  }

  if (typeof opts.to === 'string' && opts.to) {
    const toDate = new Date(opts.to);

    if (Number.isNaN(toDate.getTime())) {
      throw new Error('تاريخ نهاية فلتر السجل غير صحيح');
    }

    where.push('datetime(created_at) < datetime(?)');
    params.push(toDate.toISOString());
  }

  const withLabels = (rows) => rows.map((row) => ({
    ...row,
    action_label: auditActionLabel(row.action),
    entity_label: auditEntityLabel(row.entity)
  }));

  if (where.length === 0) {
    return withLabels(db.prepare(`
      SELECT
        id, user_id, username, action, entity, entity_id, details,
        created_at
      FROM audit_log
      ORDER BY id DESC
      LIMIT ? OFFSET ?
    `).all(effectiveLimit, effectiveOffset));
  }

  const sql =
    'SELECT id, user_id, username, action, entity, entity_id, ' +
    'details, created_at FROM audit_log ' +
    'WHERE ' + where.join(' AND ') + ' ' +
    'ORDER BY id DESC LIMIT ? OFFSET ?';

  params.push(effectiveLimit, effectiveOffset);

  return withLabels(db.prepare(sql).all(...params));
});

// ---------------------------------------------------------------------------
// الإعدادات: تُحفظ في جدول settings في قاعدة البيانات
// (لا في localStorage كما كان قديمًا)، ولا تُقبل إلا المفاتيح في
// القائمة البيضاء التالية. القراءة لأي مستخدم مسجل دخوله (تحتاجها
// الواجهة لعرض بيانات الصيدلية في الطباعة وحساب تنبيهات الصلاحية)،
// والتعديل للمالك فقط بصلاحية settings:manage.
// ---------------------------------------------------------------------------
const SETTINGS_KEYS = [
  'pharmacy_name',
  'pharmacy_address',
  'pharmacy_phone',
  'pharmacy_logo_text',
  'receipt_footer',
  'low_stock_default',
  'expiry_alert_days',
  'backup_reminder',
  'receipt_printer',
  'whatsapp_number',
  // رقابة المالك على الكاونتر
  // سقف خصم حسابات الوردية كنسبة من إجمالي
  // الفاتورة، يضبطه المالك من شاشة الإعدادات والمالك نفسه غير
  // مقيد به أبدًا. أما مفتاح حد المرتجع (shift_return_limit،
  // من ) فيبقى مخزونًا بقيمته الافتراضية للتوافق مع
  // القيم المحفوظة فقط : ألغى المالك حد مبلغ
  // المرتجع بقراره (البائع يرجّع بأي مبلغ، ورقابته مراجعة
  // لاحقة للفواتير) فلا يُعرض في الإعدادات ولا يُفرض في أي
  // مسار، ولا يُحذف المفتاح حتى تظل القيم القديمة مقروءة.
  'shift_discount_cap_percent',
  'owner_discount_warn_percent',
  'shift_return_limit',
  // بدء التشغيل الموجّه: pending عند إنشاء حساب
  // المالك أول مرة فقط، وdone افتراضيًا حتى لا تظهر القائمة
  // لأي منشأة قائمة عند التحديث.
  'first_run_guide_state'
];

const SETTINGS_DEFAULTS = {
  pharmacy_name: '',
  pharmacy_address: '',
  pharmacy_phone: '',
  pharmacy_logo_text: '',
  receipt_footer: '',
  low_stock_default: '',
  expiry_alert_days: '30',
  backup_reminder: '1',
  receipt_printer: '',
  whatsapp_number: '',
  shift_discount_cap_percent: '5',
  owner_discount_warn_percent: '25',
  shift_return_limit: '500',
  first_run_guide_state: 'done'
};

// مفاتيح يجب أن تكون أعدادًا صحيحة غير سالبة عند إدخالها.
const SETTINGS_INTEGER_KEYS = [
  'low_stock_default',
  'expiry_alert_days',
  'shift_discount_cap_percent',
  'owner_discount_warn_percent',
  'shift_return_limit'
];

// رقم واتساب قديم بأرقام عربية (٠١٠...): يُطبَّع عند
// القراءة والحفظ معًا حتى لا يختفي QR بصمت ولا يرفض
// حفظ الإعدادات رقمًا صحيحًا كُتب بلوحة عربية.
function normalizeStoredWhatsApp(value) {
  return String(value ?? '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6F0))
    .trim();
}

function readAllSettings() {
  const result = { ...SETTINGS_DEFAULTS };

  const rows = db.prepare(`
    SELECT key, value
    FROM settings
  `).all();

  for (const row of rows) {
    if (SETTINGS_KEYS.includes(row.key)) {
      result[row.key] =
        row.value === null || row.value === undefined
          ? ''
          : row.key === 'whatsapp_number'
            ? normalizeStoredWhatsApp(row.value)
            : String(row.value);
    }
  }

  return result;
}

// سقف رقابة الوردية: يُقرأ طازجًا عند
// كل عملية من الإعدادات، وأي قيمة فاسدة/غائبة ترجع للافتراضي
// المحافظ (خصم 5٪، قرار المالك 2026-12-19) فلا تتعطل العمليات ولا تنفتح الرقابة
// بصمت. (كان هنا أيضًا حد مرتجع الوردية من؛ أُلغي في
// انظر مفتاح الإعدادات أعلاه.)
function shiftControlSettings() {
  const settings = readAllSettings();
  const capRaw = String(
    settings.shift_discount_cap_percent ?? ''
  ).trim();
  // الفارغ القديم ليس صفرًا مقصودًا: صفر المكتوب وحده يقفل
  // خصم الوردية، والفارغ يرجع للافتراضي المحافظ 5٪.
  const cap = capRaw === '' ? NaN : Number(capRaw);

  return {
    // نسب الخصم أعداد صحيحة فقط (قرار المالك 2026-12-19):
    // قيمة قديمة/فاسدة فيها كسر لا تُقرَّب ولا تُقتطع بصمت،
    // بل ترجع للافتراضي المحافظ 5٪.
    discountCapPercent:
      Number.isInteger(cap) && cap >= 0 && cap <= 100 ? cap : 5
  };
}

// ---------------------------------------------------------------------------
// الطباعة المباشرة: قائمة طابعات الجهاز وطباعة صامتة على
// طابعة مختارة بالاسم — لزرار «طباعة الفاتورة» الذي يطبع الإيصال
// الحراري فورًا بلا نافذة طباعة. متاحة لأي مستخدم مسجل دخوله.
// ---------------------------------------------------------------------------
ipcMain.handle('printers:list', async (event) => {
  requireLogin();

  const printers = await event.sender.getPrintersAsync();

  return printers.map(printer => ({
    name: printer.name,
    displayName: printer.displayName || printer.name,
    isDefault: Boolean(printer.isDefault)
  }));
});

let directPrintInFlight = false;

ipcMain.handle('print:direct', async (event, data) => {
  requireLogin();

  // حارس خادمي للطباعة المباشرة: طلب متزامن ثانٍ لا يُبتلع
  // كنجاح كاذب بلا طباعة؛ يرجع مشغولًا صراحة فتنبّه
  // الواجهة بالانتظار ولا تفتح نافذة بديلة تطبع ثانية.
  if (directPrintInFlight) {
    return { success: false, busy: true };
  }
  directPrintInFlight = true;
  try {
    return await printDirectInner(event, data);
  } finally {
    directPrintInFlight = false;
  }
});

async function printDirectInner(event, data) {

  const deviceName =
    data && typeof data.deviceName === 'string'
      ? data.deviceName.trim()
      : '';
  // ارتفاع حراري على قد الإيصال الفعلي لا 297 ثابتة تقطع
  // فاتورة طويلة أو تترك فراغًا: الواجهة تقيس القسم وترسل
  // الارتفاع بالميكرون. لا حصر صامت يقطع إيصالًا طويلًا
  // (بيع 1000 صنف): الحد 10 أمتار، وما فوقه يُرفض برسالة
  // واضحة بدل قصّه بصمت عند مترين.
  const requestedHeight = data
    ? Number(data.heightMicrons)
    : NaN;
  if (Number.isFinite(requestedHeight) &&
      requestedHeight > 10000000) {
    throw new Error(
      'الإيصال أطول من 10 أمتار ولا يمكن طباعته دفعة ' +
      'واحدة على الطابعة الحرارية؛ قسّم الفاتورة أو ' +
      'اطبعها A4'
    );
  }
  const heightMicrons = Number.isFinite(requestedHeight)
    ? Math.max(30000, Math.round(requestedHeight))
    : 297000;

  if (!deviceName) {
    throw new Error('لم يتم اختيار طابعة للطباعة المباشرة');
  }

  const failure = await new Promise(resolve => {
    try {
      event.sender.print(
        {
          silent: true,
          deviceName,
          printBackground: true,
          margins: { marginType: 'none' },
          pageSize: { width: 80000, height: heightMicrons }
        },
        (success, failureReason) =>
          resolve(success ? '' : failureReason || 'unknown')
      );
    } catch (error) {
      resolve(error.message || 'unknown');
    }
  });

  if (failure) {
    // سبب Chromium الخام للتسجيل فقط
    // كان يصل المستخدم نصًا إنجليزيًا
    // مثل «cancelled» أو خطأ تعريف؛ الرسالة المعروضة الآن
    // عربية ثابتة تقول التصرف.
    console.error('print:direct failed:', failure);

    throw new Error(
      'فشلت الطباعة على الطابعة المختارة؛ تأكد أنها تعمل ' +
      'وموصّلة وفيها ورق، ثم أعد المحاولة'
    );
  }

  return { success: true };
}


// قائمة «ابدأ هنا» (2.18.0): كل خطوة تُحسب من بيانات النظام
// نفسها خادميًا، للمالك وحده، فلا علامة يدوية ولا ظهور لشيفت.
ipcMain.handle('guide:getStatus', () => {
  requireOwner();
  const settings = readAllSettings();
  const one = (sql) => db.prepare(sql).get();
  const trainingEntered = one(
    "SELECT value FROM settings WHERE key = 'first_run_training_entered'"
  );
  return {
    pharmacy: !!String(settings.pharmacy_name || '').trim(),
    directory: !!one(
      "SELECT 1 AS x FROM audit_log WHERE action = 'medicine_import' " +
      "AND details LIKE '%دليل الأدوية%' LIMIT 1"
    ) || one('SELECT COUNT(*) AS c FROM medicines').c >= 1000,
    stock: !!one(
      'SELECT 1 AS x FROM batches WHERE quantity > 0 LIMIT 1'
    ) || !!one(
      'SELECT 1 AS x FROM opened_stock WHERE strips_remaining > 0 LIMIT 1'
    ),
    training: !!String(settings.receipt_printer || '').trim() ||
      !!(trainingEntered && trainingEntered.value === '1'),
    users: !!one(
      "SELECT 1 AS x FROM users WHERE role != 'owner' AND is_active = 1 LIMIT 1"
    ),
    backup: !!one(
      "SELECT 1 AS x FROM audit_log WHERE action = 'backup_create' LIMIT 1"
    ),
    security: !!one(
      "SELECT 1 AS x FROM users WHERE role = 'owner' " +
      "AND security_question IS NOT NULL AND security_question != '' LIMIT 1"
    )
  };
});

// تسجيل تجاوز مؤكد (كمية شاذة) في سجل المراجعة باسم المستخدم
// ووقته (2.18.0). خصم المالك يُسجل داخل معاملة البيع نفسها.
ipcMain.handle('audit:logOverride', () => {
  requirePermission('sales:create');
  assertWritable();
  // توافق خلفي فقط: سجلات تجاوز الكمية/الخصم يولدها الخادم
  // من فاتورة البيع الفعلية داخل معاملتها، فلا تستطيع الواجهة
  // زرع سجل تجاوز بلا بيع ولا إخفاء تجاوز وقع فعلًا.
  return { success: true, ignored: true };
});

ipcMain.handle('settings:getAll', () => {
  requireLogin();

  return readAllSettings();
});

ipcMain.handle('settings:update', (event, data) => {
  requirePermission('settings:manage');
  assertWritable();

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('بيانات الإعدادات غير صحيحة');
  }

  const entries = Object.entries(data);

  if (entries.length === 0) {
    throw new Error('لا توجد إعدادات لحفظها');
  }

  if (entries.length > SETTINGS_KEYS.length) {
    throw new Error('بيانات الإعدادات غير صحيحة');
  }

  const SETTINGS_TEXT_CAPS = {
    pharmacy_name: 200,
    pharmacy_address: 500,
    pharmacy_phone: 50,
    pharmacy_logo_text: 100,
    receipt_footer: 500,
    receipt_printer: 200,
    whatsapp_number: 50
  };

  const upsert = db.prepare(`
    INSERT INTO settings (key, value)
    VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);

  const saveAll = db.transaction(() => {
    for (const [key, rawValue] of entries) {
      if (!SETTINGS_KEYS.includes(key)) {
        throw new Error('مفتاح إعدادات غير مسموح: ' + key);
      }

      if (
        rawValue !== null &&
        rawValue !== undefined &&
        typeof rawValue !== 'string' &&
        typeof rawValue !== 'number' &&
        typeof rawValue !== 'boolean'
      ) {
        throw new Error('قيمة الإعداد غير صحيحة: ' + key);
      }

      const value =
        rawValue === null || rawValue === undefined
          ? ''
          : key === 'whatsapp_number'
            ? normalizeStoredWhatsApp(rawValue)
            : String(rawValue).trim();

      if (
        key === 'first_run_guide_state' &&
        !['pending', 'done', 'skipped'].includes(value)
      ) {
        throw new Error('قيمة إعداد غير صحيحة: ' + key);
      }

      if (
        SETTINGS_TEXT_CAPS[key] &&
        value.length > SETTINGS_TEXT_CAPS[key]
      ) {
        throw new Error(
          'قيمة الإعداد أطول من اللازم (' +
          SETTINGS_TEXT_CAPS[key] + ' حرفًا كحد أقصى): ' + key
        );
      }

      // سقف خصم الوردية الفارغ لا يتحول صفرًا بصمت: الفارغ
      // يُرفض، وصفر المكتوب قصدًا مقبول ويقفل خصم الوردية.
      if (key === 'shift_discount_cap_percent' && value === '') {
        throw new Error(
          'سقف خصم الوردية مطلوب؛ اكتب نسبة صحيحة (مثل 5٪)، ' +
          'أو اكتب 0 لإغلاق خصم الوردية'
        );
      }

      if (
        value !== '' &&
        SETTINGS_INTEGER_KEYS.includes(key) &&
        (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
      ) {
        // نسب الخصم في الإعدادات صحيحة فقط كخصم البيع نفسه:
        // 5٪ أو 25٪، لا 5.5٪ ولا 25.1٪.
        if (
          key === 'shift_discount_cap_percent' ||
          key === 'owner_discount_warn_percent'
        ) {
          throw new Error(
            'نسبة الخصم في الإعدادات يجب أن تكون عددًا صحيحًا ' +
            'بدون كسور (مثل 5٪ أو 25٪)'
          );
        }

        throw new Error(
          'قيمة الإعداد يجب أن تكون عددًا صحيحًا غير سالب: ' + key
        );
      }

      // أسقف معقولة للإعدادات العددية :
      // نافذة تنبيه صلاحية بلا سقف أو حد نواقص عبثي يفسدان
      // التنبيهات والافتراضيات بصمت.
      if (
        key === 'expiry_alert_days' &&
        value !== '' &&
        Number(value) > 3650
      ) {
        throw new Error(
          'أيام تنبيه قرب انتهاء الصلاحية لا تتجاوز 3650 يومًا'
        );
      }

      if (
        key === 'low_stock_default' &&
        value !== '' &&
        Number(value) > 1000000
      ) {
        throw new Error(
          'الحد الأدنى الافتراضي للمخزون لا يتجاوز 1000000'
        );
      }

      // أسقف إعدادات الرقابة: سقف الخصم نسبة
      // مئوية فلا يتجاوز 100 أبدًا، وحد المرتجع مبلغ بالجنيه
      // بسقف المليار العام نفسه.
      if (
        key === 'shift_discount_cap_percent' &&
        value !== '' &&
        Number(value) > 100
      ) {
        throw new Error(
          'سقف خصم الوردية نسبة مئوية لا تتجاوز 100'
        );
      }

      if (
        key === 'owner_discount_warn_percent' &&
        value !== '' &&
        Number(value) > 100
      ) {
        throw new Error(
          'حد تنبيه خصم المالك نسبة مئوية لا تتجاوز 100'
        );
      }

      if (
        key === 'shift_return_limit' &&
        value !== '' &&
        Number(value) > 1e9
      ) {
        throw new Error(
          'حد مرتجع الوردية أكبر من الحد المعقول (مليار)'
        );
      }

      upsert.run(key, value);
    }

    logAudit(
      'settings_update',
      'settings',
      null,
      'تحديث إعدادات: ' + entries.map(([key]) => key).join(', ')
    );
  });

  saveAll();

  return readAllSettings();
});

ipcMain.handle('medicines:getAll', (event, options) => {
  requireAnyPermission([
    'medicines:view', 'medicines:add', 'medicines:delete',
    'medicines:archive', 'inventory:adjust', 'purchases:create',
    'sales:create', 'requests:view', 'reports:view'
  ]);

  // ملاحظة عمود purchase_price في نتيجة هذا
  // الاستعلام هو آخر سعر شراء معروف للصنف (من أحدث بند شراء،
  // وإلا قيمة العمود المحفوظة) — قيمة عرض وتعبئة لشاشة
  // الشراء فقط، لا يقرأها أي حساب مالي أو تقرير. (التعليق
  // هنا لا داخل نص الاستعلام: بطاريات الاختبار تستخرج نص
  // الاستعلام حرفيًا وتنفذه بعد طيّ المسافات، وأي تعليق SQL
  // بداخله كان سيبتلع بقية الاستعلام.)
  const includeArchived = !!(
    options && options.includeArchived === true
  );

  // الإصدار 2.6.0 (مراجعة ): الاستعلام أعيدت
  // كتابته من 7 استعلامات فرعية مرتبطة تُنفَّذ لكل صف إلى
  // تجميعات مسبقة واحدة لكل جدول تُربط بـ LEFT JOIN — نفس
  // الأعمدة بنفس الترتيب ونفس المعاني حرفيًا (تُتحقق منها
  // بطارية مقارنة تفاضلية في phase26)، فيبقى زمن القائمة
  // ثابتًا تقريبًا مهما كبر الكتالوج.
  return db.prepare(`
    SELECT
      m.id,
      m.name,
      m.barcode,
      m.selling_price,
      m.min_stock,
      m.is_archived,
      m.strips_per_box,
      m.tablets_per_box,

      COALESCE(bs.quantity, 0) AS quantity,
      COALESCE(bs.expired_quantity, 0) AS expired_quantity,
      COALESCE(os.opened_quantity, 0) AS opened_quantity,
      COALESCE(os.expired_opened_quantity, 0)
        AS expired_opened_quantity,
      COALESCE(os.opened_tablets_quantity, 0)
        AS opened_tablets_quantity,
      COALESCE(os.expired_opened_tablets_quantity, 0)
        AS expired_opened_tablets_quantity,
      bs.expiry_date AS expiry_date,
      os.opened_expiry_date AS opened_expiry_date,
      COALESCE(lp.purchase_price, m.purchase_price)
        AS purchase_price

    FROM medicines m

    LEFT JOIN (
      SELECT
        medicine_id,
        SUM(CASE
          WHEN date(expiry_date) >= date('now', 'localtime')
          THEN quantity ELSE 0 END) AS quantity,
        SUM(CASE
          WHEN date(expiry_date) < date('now', 'localtime')
          THEN quantity ELSE 0 END) AS expired_quantity,
        MIN(CASE
          WHEN date(expiry_date) >= date('now', 'localtime')
          THEN expiry_date END) AS expiry_date
      FROM batches
      WHERE quantity > 0
      GROUP BY medicine_id
    ) bs ON bs.medicine_id = m.id

    LEFT JOIN (
      SELECT
        medicine_id,
        SUM(CASE
          WHEN tablets_per_strip IS NULL
           AND date(expiry_date) >= date('now', 'localtime')
          THEN strips_remaining ELSE 0 END) AS opened_quantity,
        SUM(CASE
          WHEN tablets_per_strip IS NULL
           AND date(expiry_date) < date('now', 'localtime')
          THEN strips_remaining ELSE 0 END)
          AS expired_opened_quantity,
        SUM(CASE
          WHEN tablets_per_strip IS NOT NULL
           AND date(expiry_date) >= date('now', 'localtime')
          THEN strips_remaining ELSE 0 END)
          AS opened_tablets_quantity,
        SUM(CASE
          WHEN tablets_per_strip IS NOT NULL
           AND date(expiry_date) < date('now', 'localtime')
          THEN strips_remaining ELSE 0 END)
          AS expired_opened_tablets_quantity,
        MIN(CASE
          WHEN date(expiry_date) >= date('now', 'localtime')
          THEN expiry_date END) AS opened_expiry_date
      FROM opened_stock
      WHERE strips_remaining > 0
      GROUP BY medicine_id
    ) os ON os.medicine_id = m.id

    LEFT JOIN (
      SELECT medicine_id, MAX(id) AS max_item_id
      FROM purchase_items
      GROUP BY medicine_id
    ) lpi ON lpi.medicine_id = m.id

    LEFT JOIN purchase_items lp ON lp.id = lpi.max_item_id

    ${includeArchived ? '' : 'WHERE m.is_archived = 0'}
    ORDER BY m.id DESC
    LIMIT 50000
  `).all();
});

  

// تعريف البيع بالشريط: عدد الشرائط في العلبة وحده هو التعريف
// أبدًا، بل يُشتق من سعر بيع العلبة — انظر derivedStripPriceCents
// أدناه). غياب العدد (أو حضوره فارغًا في الإضافة) يعني دواءً
// يباع بالعلبة فقط كما كان دائمًا. في التعديل: غياب المفتاح
// يعني «لا تغيير»، وحضوره فارغًا يعني إلغاء التعريف. أي حقل
// سعر شريط في الحمولة (بقايا واجهات قديمة) يُتجاهل تمامًا:
// لا يُتحقق منه ولا يُحفظ ولا يُقرأ.
function validateStripDefinition(data) {
  if (data.strips_per_box === undefined) {
    return undefined;
  }

  const strips = data.strips_per_box;

  if (strips == null) {
    return null;
  }

  if (
    !Number.isInteger(strips) || strips < 2 || strips > 10000
  ) {
    throw new Error(
      'عدد الشرائط في العلبة يجب أن يكون عددًا صحيحًا بين 2 و 10000'
    );
  }

  return { stripsPerBox: strips };
}

// سعر بيع العلبة الفعلي (قرار المالك 2026-12-19): البيع لا
// يكون بالقرش؛ أي سعر بيع مكتوب أو مستورد أو قديم في القاعدة
// يُقرَّب لأعلى دائمًا إلى أقرب نصف جنيه وقت البيع والعرض
// والملصق. سعر الشراء من المورد وحده يبقى بالقرش كما هو.
// الحساب بقروش صحيحة: 19.99 ← 20.00، و19.50 تبقى 19.50،
// و19.51 ← 20.00، والصفر يبقى صفرًا.
function roundedSellingPriceCents(sellingPrice) {
  const sellingCents = Math.round(Number(sellingPrice) * 100);

  if (!Number.isFinite(sellingCents) || sellingCents <= 0) {
    return 0;
  }

  return Math.floor((sellingCents + 49) / 50) * 50;
}

function roundedSellingPrice(sellingPrice) {
  return roundedSellingPriceCents(sellingPrice) / 100;
}

// مبلغ مكتوب بأكثر من خانتين عشريتين يُرفض ولا يُقرَّب
// صامتًا (جزء المحاسبين 4): سعر شراء 10.005 كان يُقرَّب
// 10.01 فيصير إجمالي 200 علبة على الشاشة 2001 والمخزن
// 2002 ومستحق وهمي جنيه. الفحص على القروش: بُعد القيمة
// عن أقرب قرش صحيح، بتسامح غبار فاصلة عائمة فقط
// (0.1+0.2 مقبول ويُخزن 0.30، و19.99 مقبول).
function hasMoreThanTwoDecimals(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return false;
  }
  const cents = value * 100;
  const tolerance = Math.max(1e-6, Math.abs(value) * 1e-12);
  return Math.abs(cents - Math.round(cents)) > tolerance;
}

function assertTwoDecimals(value, label) {
  if (hasMoreThanTwoDecimals(value)) {
    throw new Error(
      label + ' مكتوب بأكثر من خانتين عشريتين؛ اكتبه ' +
      'بالقرش (خانتان عشريتان كحد أقصى) — لن يُقرَّب صامتًا'
    );
  }
}

// مبلغ الخصم نفسه (قرار المالك 2026-12-19): التقريب دائمًا
// لأعلى إلى أقرب نصف جنيه، نسبة كان أو مبلغًا، فلا يوجد خصم
// 0.525 جنيه. خصم 5٪ من 10.50 يصبح 1.00 والصافي 9.50.
function roundedDiscountCents(requestedCents) {
  const cents = Math.max(Math.trunc(Number(requestedCents) || 0), 0);

  return cents <= 0 ? 0 : Math.floor((cents + 49) / 50) * 50;
}

// نسبة الخصم المدخلة عدد صحيح دائمًا، وتُحوَّل هنا داخليًا
// لأجزاء مئة (5٪ ← 500) حتى يُقرَّب ناتجها الكسري الدقيق
// نفسه، لا مبلغ سبق تقريبه لقرش:
// ceil(الإجمالي × النسبة / 500000) × 50 قروش، بأعداد صحيحة.
function percentDiscountCents(subtotalCents, pctHundredths) {
  const subtotal = Math.max(Math.trunc(Number(subtotalCents) || 0), 0);
  const pct = Math.min(
    Math.max(Math.trunc(Number(pctHundredths) || 0), 0),
    10000
  );

  if (subtotal <= 0 || pct <= 0) {
    return 0;
  }

  if (pct >= 10000) {
    return subtotal;
  }

  const step = 10000 * 50;
  const rounded =
    Math.floor((subtotal * pct + step - 1) / step) * 50;

  return Math.min(rounded, subtotal);
}

// سعر بيع الشريط المشتق: تمن
// العلبة ÷ عدد شرائطها، مقرّبًا لأعلى دائمًا إلى أقرب نصف جنيه
// (50 قرشًا) لأنه لا توجد فكة أصغر من ذلك («مفيش ربع، خليها
// نص») — البائع يقرّب لصالحه (مثال المالك: الحصة 3.33 تُباع
// . الحساب بقروش صحيحة فقط: ceil(قروش سعر العلبة /
// (عدد الشرائط × 50)) × 50 بصيغة عدّ صحيح، فالحصة الواقعة
// على نصف جنيه تمامًا تبقى كما هي (30.00 على 3 شرائط =
// 10.00، وعلى شريطين = 15.00، أما
// 10.00 على 3 شرائط فتخرج 3.50). يعيد 0 حين لا يمكن اشتقاق
// سعر (لا تعريف أو سعر علبة صفر/غائب) فيُرفض بيع الشرائط.
function derivedStripPriceCents(sellingPrice, stripsPerBox) {
  const sellingCents = roundedSellingPriceCents(sellingPrice);

  if (
    !Number.isInteger(stripsPerBox) || stripsPerBox < 2 ||
    !Number.isFinite(sellingCents) || sellingCents <= 0
  ) {
    return 0;
  }

  const step = stripsPerBox * 50;

  return Math.floor((sellingCents + step - 1) / step) * 50;
}

// سعر بيع البرشامة المشتق
// بمستوى واحد): سعر الشريط المشتق نفسه ÷ برشامات الشريط،
// مقرّبًا لأعلى دائمًا إلى أقرب نصف جنيه بقروش صحيحة — فالبرشامة
// بنت الشريط كما الشريط ابن العلبة، وسلسلة الاشتقاق واحدة:
// علبة ← شريط ← برشامة. يعيد 0 حين لا يمكن الاشتقاق.
function derivedTabletPriceCents(stripPriceCents, tabletsPerStrip) {
  if (
    !Number.isInteger(stripPriceCents) || stripPriceCents <= 0 ||
    !Number.isInteger(tabletsPerStrip) || tabletsPerStrip < 1
  ) {
    return 0;
  }

  const step = tabletsPerStrip * 50;

  return Math.floor((stripPriceCents + step - 1) / step) * 50;
}

// تعريف البيع بالبرشامة: tablets_per_box هو
// إجمالي برشامات العلبة الكاملة — اختياري تمامًا بقرار المالك:
// غيابه في الإضافة يعني «لا بيع بالبرشامة»، وغياب مفتاحه في
// التعديل يعني «لا تغيير»، وحضوره فارغًا يعني إلغاء التعريف.
// لا يوجد إلا فوق تعريف شرائط قائم (الفعال بعد هذا التعديل)،
// ويجب أن يقسمه بالتساوي — شرائط العلبة متساوية البرشامات في
// الواقع، وبرشامات الشريط = الإجمالي ÷ الشرائط عددًا صحيحًا.
function validateTabletDefinition(data, effectiveStripsPerBox) {
  if (data.tablets_per_box === undefined) {
    return undefined;
  }

  const tablets = data.tablets_per_box;

  if (tablets == null) {
    return null;
  }

  if (
    !Number.isInteger(tablets) || tablets < 1 || tablets > 100000
  ) {
    throw new Error(
      'إجمالي عدد البرشامات في العلبة يجب أن يكون عددًا صحيحًا ' +
      'بين 1 و 100000'
    );
  }

  if (
    !Number.isInteger(effectiveStripsPerBox) ||
    effectiveStripsPerBox < 2
  ) {
    throw new Error(
      'البيع بالبرشامة يتطلب تعريف عدد الشرائط في العلبة أولًا؛ ' +
      'البرشامات تعيش داخل الشرائط'
    );
  }

  if (tablets % effectiveStripsPerBox !== 0) {
    throw new Error(
      'إجمالي البرشامات (' + tablets + ') لا يقسم عدد الشرائط (' +
      effectiveStripsPerBox + ') بالتساوي؛ شرائط العلبة الواحدة ' +
      'متساوية البرشامات دائمًا — راجع العددين'
    );
  }

  return { tabletsPerBox: tablets };
}

// حارس تغيير تعريف الشريط عند وجود رصيد مفتوح:
// دفعات الفرط القائمة تحمل عدد شرائط علبتها لقطةً منذ فتحها،
// وتغيير عدد الشرائط أو إلغاء التعريف بينما شرائط مفتوحة متبقية
// يجعل عرض الرصيد المتقسم ومرتجعات البنود القائمة بلا مرجع
// ثابت — يُرفض حتى يُستهلك الرصيد المفتوح أو يُجرَّد.
function assertStripDefinitionChangeable(medicineId, existing, next) {
  if (!existing || !existing.strips_per_box) {
    return;
  }

  const nextStrips = next ? next.stripsPerBox : null;

  if (nextStrips === existing.strips_per_box) {
    return;
  }

  const opened = db.prepare(`
    SELECT COALESCE(SUM(strips_remaining), 0) AS remaining
    FROM opened_stock
    WHERE medicine_id = ?
  `).get(medicineId);

  if (opened && opened.remaining > 0) {
    throw new Error(
      'لا يمكن تغيير عدد شرائط العلبة أو إلغاء تعريف الشريط ' +
      'وهناك رصيد مفتوح متبقٍّ لهذا الدواء (' + opened.remaining +
      ' شريط)؛ بِع الرصيد المفتوح أو سوِّه بالجرد أولًا'
    );
  }
}

// حارس تغيير تعريف التعبئة كاملًا: تغيير عدد
// الشرائط أو إجمالي البرشامات أو إلغاء أيٍّ منهما بينما رصيد
// مفتوح متبقٍّ يجعل دفعات الفرط القائمة (التي تحمل تعريفها
// لقطةً منذ فتحها) بلا مرجع ثابت — يُرفض حتى يُستهلك الرصيد
// المفتوح أو يُسوّى بالجرد، تمامًا كحارس الشرائط الأصلي.
function assertPackagingDefinitionChangeable(
  medicineId, existing, nextStripsPerBox, nextTabletsPerBox
) {
  if (!existing || !existing.strips_per_box) {
    return;
  }

  if (
    nextStripsPerBox === existing.strips_per_box &&
    nextTabletsPerBox === (existing.tablets_per_box || null)
  ) {
    return;
  }

  const opened = db.prepare(`
    SELECT COALESCE(SUM(strips_remaining), 0) AS remaining
    FROM opened_stock
    WHERE medicine_id = ?
  `).get(medicineId);

  if (opened && opened.remaining > 0) {
    throw new Error(
      'لا يمكن تغيير تعريف الشرائط أو البرشامات أو إلغاؤه وهناك ' +
      'رصيد مفتوح متبقٍّ لهذا الدواء؛ بِع الرصيد المفتوح أو ' +
      'سوِّه بالجرد أولًا'
    );
  }

  // امتداد الحارس:
  // دفعة فرط فارغة ليست ميتة — مرتجع بيع قديم يعيد إليها
  // وحداتها بلقطة تعريفها الأصلي. فلو تغيّر التعريف وبقي بيع
  // فرط غير مُرجَع، أمكن أن يعود فيحيي دفعة بتعريف قديم وسط
  // دفعات التعريف الجديد، وتختلط وحدات العصرين في بيع واحد.
  // التعريف إذن لا يتغير وهناك أي تخصيص فرط لم يُرجَع كاملًا
  // بعد؛ من تغيّرت عبوات دوائه فعلًا يعرّفه صنفًا مستقلًا.
  const unreturned = db.prepare(`
    SELECT COUNT(*) AS count
    FROM sale_item_opened sio
    JOIN sale_items si ON si.id = sio.sale_item_id
    WHERE si.medicine_id = ?
      AND sio.quantity > COALESCE((
        SELECT SUM(srio.quantity)
        FROM sale_return_item_opened srio
        JOIN sale_return_items sri
          ON sri.id = srio.sale_return_item_id
        WHERE sri.sale_item_id = sio.sale_item_id
          AND srio.opened_id = sio.opened_id
      ), 0)
  `).get(medicineId);

  if (unreturned && unreturned.count > 0) {
    throw new Error(
      'لا يمكن تغيير تعريف الشرائط أو البرشامات وهناك مبيعات ' +
      'فرط لهذا الدواء لم تُرجَع بعد؛ إرجاعها لاحقًا يعيدها ' +
      'بتعريفها الأصلي فيختلط التعريفان. إن تغيّرت عبوات ' +
      'الدواء فعلًا، عرّفه كصنف جديد مستقل'
    );
  }
}

ipcMain.handle('medicines:add', (event, medicine) => {
  const medicineActor = requirePermission('medicines:add');
  assertWritable();

  // إعادة نفس الطلب بمفتاحه ترجع النتيجة الأولى قبل فحص
  // الباركود المكرر، وإلا اصطدمت الإعادة بنفسها.
  const medicineAttempt = beginAttempt(
    'medicine-add', medicineActor, medicine
  );
  if (medicineAttempt && medicineAttempt.previousResult) {
    return medicineAttempt.previousResult;
  }

  if (
    !medicine ||
    typeof medicine.name !== 'string' ||
    !medicine.name.trim() ||
    !Number.isFinite(medicine.selling_price)
  ) {
    throw new Error('بيانات الدواء غير صحيحة');
  }

  // سعر البيع صفر/سالب مرفوض (قرار المالك 2026-12-20):
  // الصفر كان يعدي فيباع الدواء ببلاش.
  if (medicine.selling_price <= 0) {
    throw new Error('سعر بيع الدواء يجب أن يكون أكبر من صفر');
  }

  // تقريب سعر البيع لخانتين وسقف معقول
  // أسعار بكسور أدق من القرش أو بأحجام عبثية تتسرب
  // منها فروق تقريب لكل الدفاتر لاحقًا.
  if (medicine.name.trim().length > 200) {
    throw new Error('اسم الدواء أطول من اللازم (200 حرف كحد أقصى)');
  }

  const sellingPrice = roundedSellingPrice(medicine.selling_price);

  if (sellingPrice <= 0) {
    throw new Error('سعر بيع الدواء يجب أن يكون أكبر من صفر');
  }

  if (sellingPrice > 1e9) {
    throw new Error('سعر البيع أكبر من الحد المعقول (مليار)');
  }

  if (
    medicine.barcode !== undefined &&
    medicine.barcode !== null &&
    typeof medicine.barcode !== 'string'
  ) {
    throw new Error('باركود الدواء يجب أن يكون نصًا');
  }

  const barcode = typeof medicine.barcode === 'string'
    ? medicine.barcode.trim() || null
    : null;

  if (barcode && barcode.length > 100) {
    throw new Error('باركود الدواء أطول من اللازم (100 حرف كحد أقصى)');
  }

  const minStock = medicine.min_stock === undefined
    ? 10
    : medicine.min_stock;

  if (
    !Number.isInteger(minStock) || minStock < 0 ||
    minStock > 1000000
  ) {
    throw new Error('الحد الأدنى للمخزون غير صحيح');
  }

  // تعريف البيع بالشريط: يُتحقق منه هنا ويُطبَّق بتحديث لاحق
  // للإدخال كما في ختم created_by، حتى تبقى عبارة الإدخال
  // التاريخية كما هي.
  const stripDefinition = validateStripDefinition(medicine);

  // تعريف البيع بالبرشامة: اختياري، ويُبنى على
  // تعريف الشرائط القادم في نفس الحمولة (لا شرائط = لا برشامات).
  const tabletDefinition = validateTabletDefinition(
    medicine,
    stripDefinition ? stripDefinition.stripsPerBox : null
  );

  // فحص مسبق للباركود المكرر : رسالة
  // عربية واضحة للمستخدم بدل خطأ قيد SQLite الخام.
  if (barcode !== null) {
    const duplicate = db.prepare(
      'SELECT id FROM medicines WHERE barcode = ?'
    ).get(barcode);

    if (duplicate) {
      throw new Error(
        'هذا الباركود مسجل مسبقًا لدواء آخر؛ راجع قائمة الأدوية'
      );
    }

    const twin = typeof findZeroBarcodeTwin === 'function'
      ? findZeroBarcodeTwin(medicine.name, barcode, null) : null;
    if (twin) {
      throw new Error(
        'يوجد دواء بباركود لا يفرق عن هذا إلا بحالة الأحرف ' +
        'أو المسافات أو الشرطات أو الأصفار البادئة (' +
        twin.barcode + ')؛ لا يُنشأ توأمًا ' +
        'يلتبس عند المسح — راجع قائمة الأدوية'
      );
    }
  }

  // معاملة واحدة لكل كتابات الإضافة
  // الإدخال وتحديثا تعريف الشريط/البرشامة
  // والتدقيق كانوا أربع كتابات متتابعة بلا معاملة؛ عطل بعد
  // الإدخال كان يترك دواءً بلا تعريفه المقصود ولا أثر تدقيقي.
  const addMedicine = db.transaction(() => {
  let result;

  try {
    result = db.prepare(`
      INSERT INTO medicines (
        name,
        barcode,
        selling_price,
        min_stock
      )
      VALUES (?, ?, ?, ?)
    `).run(
      medicine.name.trim(),
      barcode,
      sellingPrice,
      minStock
    );
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) {
      throw new Error(
        'هذا الباركود مسجل مسبقًا لدواء آخر؛ راجع قائمة الأدوية'
      );
    }

    throw userFacingError(error);
  }

  const newId = Number(result.lastInsertRowid);

  if (stripDefinition) {
    db.prepare(`
      UPDATE medicines
      SET strips_per_box = ?
      WHERE id = ?
    `).run(
      stripDefinition.stripsPerBox,
      newId
    );
  }

  if (tabletDefinition) {
    db.prepare(`
      UPDATE medicines
      SET tablets_per_box = ?
      WHERE id = ?
    `).run(
      tabletDefinition.tabletsPerBox,
      newId
    );
  }

  logAudit(
    'medicine_add',
    'medicines',
    newId,
    'إضافة دواء: ' + medicine.name.trim() +
      (stripDefinition
        ? ' (بيع بالشريط: ' + stripDefinition.stripsPerBox +
          ' شريط/علبة)'
        : '') +
      (tabletDefinition
        ? ' (بيع بالبرشامة: ' + tabletDefinition.tabletsPerBox +
          ' برشامة/علبة)'
        : '')
  );

  return { id: newId };
  });

  return executeDurableAttempt(
    medicineAttempt, () => addMedicine()
  );
});

// تعديل دواء قائم : الاسم والباركود
// والحد الأدنى وسعر البيع — للمالك بصلاحية الإضافة نفسها. أسعار
// التشغيلات والفواتير التاريخية لا تُمس؛ سعر البيع الجديد يسري
// على البيع من لحظته. التدقيق يحفظ القديم والجديد معًا.
ipcMain.handle('medicines:update', (event, data) => {
  requirePermission('medicines:add');
  assertWritable();

  if (
    !data ||
    !Number.isInteger(data.id) ||
    data.id < 1 ||
    typeof data.name !== 'string' ||
    !data.name.trim() ||
    !Number.isFinite(data.selling_price) ||
    !Number.isInteger(data.min_stock) ||
    data.min_stock < 0
  ) {
    throw new Error('بيانات تعديل الدواء غير صحيحة');
  }

  if (data.selling_price <= 0) {
    throw new Error('سعر بيع الدواء يجب أن يكون أكبر من صفر');
  }

  if (data.name.trim().length > 200) {
    throw new Error('اسم الدواء أطول من اللازم (200 حرف كحد أقصى)');
  }

  if (data.min_stock > 1000000) {
    throw new Error('الحد الأدنى للمخزون غير صحيح');
  }

  const sellingPrice = roundedSellingPrice(data.selling_price);

  if (sellingPrice <= 0) {
    throw new Error('سعر بيع الدواء يجب أن يكون أكبر من صفر');
  }

  if (sellingPrice > 1e9) {
    throw new Error('سعر البيع أكبر من الحد المعقول (مليار)');
  }

  if (
    data.barcode !== undefined &&
    data.barcode !== null &&
    typeof data.barcode !== 'string'
  ) {
    throw new Error('باركود الدواء يجب أن يكون نصًا');
  }

  const barcode = typeof data.barcode === 'string'
    ? data.barcode.trim() || null
    : null;

  if (barcode && barcode.length > 100) {
    throw new Error('باركود الدواء أطول من اللازم (100 حرف كحد أقصى)');
  }

  const existing = db.prepare(
    'SELECT * FROM medicines WHERE id = ?'
  ).get(data.id);

  if (!existing) {
    throw new Error('الدواء غير موجود');
  }

  // تعريف البيع بالشريط: غياب مفتاح عدد الشرائط في حمولة
  // التعديل يعني إبقاء التعريف الحالي كما هو؛ حضوره بقيمة
  // يعني تعريفًا جديدًا أو معدّلًا، وحضوره فارغًا يعني إلغاء
  // التعريف — والتغيير الجذري (عدد الشرائط أو الإلغاء) محروس
  // ضد وجود رصيد مفتوح متبقٍّ.
  const stripDefinition = validateStripDefinition(data);

  if (stripDefinition !== undefined) {
    assertStripDefinitionChangeable(
      data.id, existing, stripDefinition
    );
  }

  // تعريف البيع بالبرشامة: التعريف الفعال بعد
  // هذا التعديل هو المرجع — الشرائط الفعالة (جديدة إن حُملت،
  // وإلا الحالية)، والبرشامات الفعالة كذلك. برشامات بلا شرائط
  // فعالة مرفوضة، وشرائط جديدة لا تقسم البرشامات القائمة
  // بالتساوي مرفوضة، وأي تغيير في التعريفين معًا محروس ضد
  // الرصيد المفتوح بالحارس الممتد.
  const effectiveStrips = stripDefinition !== undefined
    ? (stripDefinition ? stripDefinition.stripsPerBox : null)
    : existing.strips_per_box;

  const tabletDefinition = validateTabletDefinition(
    data, effectiveStrips
  );

  const effectiveTablets = tabletDefinition !== undefined
    ? (tabletDefinition ? tabletDefinition.tabletsPerBox : null)
    : (existing.tablets_per_box || null);

  if (effectiveTablets !== null && effectiveStrips === null) {
    throw new Error(
      'لا يمكن إلغاء تعريف الشرائط وعدد البرشامات معرّف؛ ' +
      'ألغِ تعريف البرشامات أولًا أو معه'
    );
  }

  if (
    effectiveTablets !== null &&
    effectiveStrips !== null &&
    effectiveTablets % effectiveStrips !== 0
  ) {
    throw new Error(
      'عدد الشرائط الجديد (' + effectiveStrips + ') لا يقسم ' +
      'إجمالي البرشامات (' + effectiveTablets + ') بالتساوي؛ ' +
      'عدّل العددين معًا'
    );
  }

  if (stripDefinition !== undefined || tabletDefinition !== undefined) {
    assertPackagingDefinitionChangeable(
      data.id, existing, effectiveStrips, effectiveTablets
    );
  }

  if (barcode !== null && barcode !== existing.barcode) {
    const duplicate = db.prepare(
      'SELECT id FROM medicines WHERE barcode = ? AND id <> ?'
    ).get(barcode, data.id);

    if (duplicate) {
      throw new Error(
        'هذا الباركود مسجل مسبقًا لدواء آخر؛ راجع قائمة الأدوية'
      );
    }
  }

  // تغيير الباركود لا يصنع توأمًا قانونيًا؛ تعديل آخر
  // لتوأم قديم قائم بباركوده نفسه لا يُحبس به.
  if (barcode !== null && barcode !== existing.barcode) {
    const twin = typeof findZeroBarcodeTwin === 'function'
      ? findZeroBarcodeTwin(data.name, barcode, data.id) : null;
    if (twin) {
      throw new Error(
        'يوجد دواء بباركود لا يفرق عن هذا إلا ' +
        'بحالة الأحرف أو المسافات أو الشرطات أو الأصفار ' +
        'البادئة (' + twin.barcode + ')؛ لا يُصنع توأمًا ' +
        'يلتبس عند المسح — راجع قائمة الأدوية'
      );
    }
  }

  // معاملة واحدة لكل كتابات التعديل
  // كما في الإضافة: التحديث الأساسي وتحديثا التعريف والتدقيق
  // ينجحون معًا أو يفشلون معًا.
  const updateMedicine = db.transaction(() => {
  try {
    db.prepare(`
      UPDATE medicines
      SET name = ?, barcode = ?, selling_price = ?, min_stock = ?
      WHERE id = ?
    `).run(
      data.name.trim(),
      barcode,
      sellingPrice,
      data.min_stock,
      data.id
    );
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) {
      throw new Error(
        'هذا الباركود مسجل مسبقًا لدواء آخر؛ راجع قائمة الأدوية'
      );
    }

    throw userFacingError(error);
  }

  if (stripDefinition !== undefined) {
    db.prepare(`
      UPDATE medicines
      SET strips_per_box = ?
      WHERE id = ?
    `).run(
      stripDefinition ? stripDefinition.stripsPerBox : null,
      data.id
    );
  }

  if (tabletDefinition !== undefined) {
    db.prepare(`
      UPDATE medicines
      SET tablets_per_box = ?
      WHERE id = ?
    `).run(
      tabletDefinition ? tabletDefinition.tabletsPerBox : null,
      data.id
    );
  }

  logAudit(
    'medicine_update',
    'medicines',
    data.id,
    'تعديل دواء: الاسم «' + existing.name + '» ← «' +
      data.name.trim() + '»، الباركود «' +
      (existing.barcode || '—') + '» ← «' + (barcode || '—') +
      '»، سعر البيع ' + existing.selling_price + ' ← ' +
      sellingPrice + '، الحد الأدنى ' + existing.min_stock +
      ' ← ' + data.min_stock +
      (stripDefinition !== undefined
        ? '، تعريف الشريط ' +
          (existing.strips_per_box
            ? existing.strips_per_box + ' شريط/علبة'
            : 'غير معرّف') +
          ' ← ' +
          (stripDefinition
            ? stripDefinition.stripsPerBox + ' شريط/علبة'
            : 'غير معرّف')
        : '') +
      (tabletDefinition !== undefined
        ? '، تعريف البرشامات ' +
          (existing.tablets_per_box
            ? existing.tablets_per_box + ' برشامة/علبة'
            : 'غير معرّف') +
          ' ← ' +
          (tabletDefinition
            ? tabletDefinition.tabletsPerBox + ' برشامة/علبة'
            : 'غير معرّف')
        : '')
  );

  return { success: true, id: data.id };
  });

  return updateMedicine();
});

// استيراد الأدوية من ملف CSV: الواجهة تحلّل الملف وترسل
// الصفوف مصفوفةً. كل صف يُتحقق منه على حدة: الصف غير الصالح لا يوقف
// الاستيراد بل يُجمع في قائمة أخطاء برقم صفه في الملف (الترويسة هي
// الصف 1، فأول صف بيانات رقمه 2). الباركود الموجود مسبقًا في قاعدة
// البيانات أو المكرر داخل الملف نفسه يُتخطى (أول ورود يفوز) ولا
// يُعد خطأ. الأدوية المستوردة بلا تشغيلات — الكميات تدخل بالمشتريات
// كالمعتاد. كل الإدخالات في Transaction واحدة.
ipcMain.handle('medicines:import', (event, rows) => {
  requirePermission('medicines:add');
  assertWritable();

  return importMedicineRows(rows, 'CSV');
});

// نواة استيراد الأدوية المشتركة
// منطق التحقق/التخطي/التقرير الذي كان داخل قناة medicines:import
// حرفيًا، مُستخرجًا إلى دالة واحدة حتى يمر عليه مسارا CSV (من
// الواجهة) وExcel (medicines:importXlsx) معًا دون أي تكرار.
// sourceLabel يظهر في تفاصيل سجل التدقيق فقط ('CSV' أو 'Excel').
// فك صيغة علمية لعدد صحيح بنصها: 6.220123456789E+12 ←
// 6220123456789 بلا فقد دقة فاصلة عائمة. غير الصحيح null.
function expandScientificInteger(text) {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/
    .exec(String(text).trim());
  if (!match) {
    return null;
  }
  const sign = match[1] === '-' ? '-' : '';
  const digits = match[2] + (match[3] || '');
  const exponent = Number(match[4]);
  const point = match[2].length + exponent;
  if (point <= 0) {
    return /^0+$/.test(digits) ? '0' : null;
  }
  if (point >= digits.length) {
    if (point - digits.length > 30) {
      return null;
    }
    return sign + digits + '0'.repeat(point - digits.length);
  }
  const fraction = digits.slice(point);
  if (!/^0+$/.test(fraction)) {
    return null;
  }
  return sign + digits.slice(0, point);
}

function importMedicineRows(rows, sourceLabel, options) {
  const normalizeName =
    typeof normalizeDirectoryName === 'function'
      ? normalizeDirectoryName
      : (text) => String(text || '')
          .toLowerCase()
          .replace(/[ً-ٰٟـ]/g, '')
          .replace(/[إأآٱ]/g, 'ا')
          .replace(/ة/g, 'ه')
          .replace(/ى/g, 'ي')
          .replace(/ؤ/g, 'و')
          .replace(/ئ/g, 'ي')
          .replace(/[٠-٩]/g,
            (d) => String(d.charCodeAt(0) - 0x660))
          .replace(/\s+/g, ' ')
          .trim();
  // قاعدة التخطي (2.14.13 — اعتماد المالك): باركود مختلف
  // يعني صنفًا مختلفًا حتى لو الاسم واحد، فلا يُتخطى صف
  // بالاسم وحده إن حمل باركودًا يميّزه؛ التخطي للاسم
  // والباركود معًا، وللاسم وحده فقط حين لا باركود في الصف
  // يميّزه — وبذلك تبقى إعادة استيراد نفس الملف بلا باركود
  // بلا توائم كما حمتها القاعدة.
  const forcedDefaultMinStock =
    options && Number.isInteger(options.defaultMinStock) &&
    options.defaultMinStock >= 0
      ? options.defaultMinStock
      : null;
  if (!Array.isArray(rows)) {
    throw new Error('بيانات الاستيراد غير صحيحة');
  }

  if (rows.length > 100000) {
    throw new Error(
      'عدد صفوف الاستيراد أكبر من الحد المسموح (100000 صف)'
    );
  }

  // الحد الأدنى الافتراضي عند غيابه في الصف: من إعداد low_stock_default
  // إن كان عددًا صحيحًا غير سالب، وإلا 10 (نفس افتراضي medicines:add).
  const settings = readAllSettings();
  const parsedDefault = Number.parseInt(settings.low_stock_default, 10);
  const defaultMinStock = forcedDefaultMinStock !== null
    ? forcedDefaultMinStock
    : Number.isInteger(parsedDefault) && parsedDefault >= 0
      ? parsedDefault
      : 10;

  const zeroBarcodeKey =
    typeof barcodeZeroNormalized === 'function'
      ? barcodeZeroNormalized
      : (value) => {
          const text = normalizeName(value)
            .replace(/[\s\-_]+/g, '');
          return text ? text.replace(/^0+/, '') || '0' : '';
        };
  const existingRows = db.prepare(
    'SELECT name, barcode FROM medicines'
  ).all();
  // الاسم بعد توحيد الحروف العربية والأرقام، مقترنًا
  // بباركوده مطبع الأصفار البادئة: الهوية زوج (اسم،
  // باركود) لا اسم وحده، ونفس الاسم بباركود يفرق بأصفار
  // بادئة فقط توأم يُتخطى؛ اسم مختلف به يبقى صنفًا شرعيًا.
  const existingPairs = new Set(existingRows.map((row) =>
    normalizeName(row.name) + '\u0000' +
    (row.barcode ? zeroBarcodeKey(row.barcode) : '')));
  const existingNames = new Set(existingRows.map((row) =>
    normalizeName(row.name)));
  const existingBarcodeNames = new Map(
    existingRows
      .filter((row) => row.barcode)
      .map((row) => [
        zeroBarcodeKey(row.barcode), normalizeName(row.name)
      ])
  );
  const seenPairsInFile = new Set();
  const seenNamesInFile = new Set();
  const seenBarcodeNamesInFile = new Map();

  const insertMedicine = db.prepare(`
    INSERT INTO medicines (
      name,
      barcode,
      purchase_price,
      selling_price,
      min_stock,
      strips_per_box,
      tablets_per_box
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  // قيم الملف نصية بطبيعتها: نحوّل ما يصلنا (رقمًا كان أو نصًا رقميًا)
  // إلى رقم، ونعيد null عند الغياب أو عدم الصلاحية الرقمية.
  const toNumber = (value) => {
    if (value === undefined || value === null) {
      return null;
    }

    if (typeof value === 'string' && !value.trim()) {
      return null;
    }

    const number = Number(value);

    return Number.isFinite(number) ? number : null;
  };

  const errors = [];
  const skippedDetails = [];
  let inserted = 0;
  let skipped = 0;

  const importAll = db.transaction(() => {
    rows.forEach((row, index) => {
      const rowNumber = row &&
        Number.isInteger(row.source_row) && row.source_row > 0
        ? row.source_row
        : index + 2;

      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        errors.push({ row: rowNumber, reason: 'صف غير صالح' });
        return;
      }

      const name = typeof row.name === 'string' ? row.name.trim() : '';

      if (!name) {
        errors.push({ row: rowNumber, reason: 'اسم الدواء فارغ' });
        return;
      }

      if (name.length > 200) {
        errors.push({
          row: rowNumber,
          reason: 'اسم الدواء أطول من اللازم (200 حرف كحد أقصى)'
        });
        return;
      }

      if (
        row.barcode !== undefined &&
        row.barcode !== null &&
        typeof row.barcode !== 'string' &&
        typeof row.barcode !== 'number'
      ) {
        errors.push({
          row: rowNumber, reason: 'باركود الدواء غير صحيح'
        });
        return;
      }

      let sellingPrice = toNumber(row.selling_price);

      if (sellingPrice === null) {
        errors.push({
          row: rowNumber,
          reason: 'سعر البيع مفقود أو غير صحيح'
        });
        return;
      }

      if (sellingPrice <= 0) {
        errors.push({
          row: rowNumber,
          reason: 'سعر البيع يجب أن يكون أكبر من صفر'
        });
        return;
      }

      // تقريب الأسعار لخانتين وسقف معقول
      // النهائية) كما في medicines:add تمامًا.
      sellingPrice = roundedSellingPrice(sellingPrice);

      if (sellingPrice <= 0) {
        errors.push({
          row: rowNumber,
          reason: 'سعر البيع يجب أن يكون أكبر من صفر'
        });
        return;
      }

      if (sellingPrice > 1e9) {
        errors.push({
          row: rowNumber,
          reason: 'سعر البيع أكبر من الحد المعقول (مليار)'
        });
        return;
      }

      let purchasePrice = 0;

      if (
        row.purchase_price !== undefined &&
        row.purchase_price !== null &&
        !(typeof row.purchase_price === 'string' && !row.purchase_price.trim())
      ) {
        purchasePrice = toNumber(row.purchase_price);

        if (purchasePrice === null) {
          errors.push({
            row: rowNumber,
            reason: 'سعر الشراء غير صحيح'
          });
          return;
        }

        if (purchasePrice <= 0) {
          errors.push({
            row: rowNumber,
            reason: 'سعر الشراء يجب أن يكون أكبر من صفر'
          });
          return;
        }

        // سعر شراء بأكثر من خانتين عشريتين في الملف خطأ
        // صف يُقال لصاحبه، لا تقريب صامت يغير سعرًا
        // مرجعيًا بقرش (جزء المحاسبين 4).
        if (hasMoreThanTwoDecimals(purchasePrice)) {
          errors.push({
            row: rowNumber,
            reason: 'سعر الشراء مكتوب بأكثر من خانتين ' +
              'عشريتين؛ اكتبه بالقرش في الملف'
          });
          return;
        }

        purchasePrice = Math.round(purchasePrice * 100) / 100;

        if (purchasePrice <= 0) {
          errors.push({
            row: rowNumber,
            reason: 'سعر الشراء يجب أن يكون أكبر من صفر'
          });
          return;
        }

        if (purchasePrice > 1e9) {
          errors.push({
            row: rowNumber,
            reason: 'سعر الشراء أكبر من الحد المعقول (مليار)'
          });
          return;
        }
      }

      let minStock = defaultMinStock;

      if (
        row.min_stock !== undefined &&
        row.min_stock !== null &&
        !(typeof row.min_stock === 'string' && !row.min_stock.trim())
      ) {
        minStock = toNumber(row.min_stock);

        if (minStock === null || !Number.isInteger(minStock) ||
            minStock < 0 || minStock > 1000000) {
          errors.push({
            row: rowNumber,
            reason: 'الحد الأدنى للمخزون غير صحيح'
          });
          return;
        }
      }

      // تعريف شرائط/برشامات من الملف: كان يُفقد بصمت.
      // فارغ = بلا تعريف كما كان، وفاسد = خطأ صف لا إسقاط صامت.
      let stripsPerBox = null;
      let tabletsPerBox = null;
      try {
        const stripDef = validateStripDefinition({
          strips_per_box: row.strips_per_box === undefined ||
            row.strips_per_box === null ||
            (typeof row.strips_per_box === 'string' &&
              !row.strips_per_box.trim())
            ? undefined : toNumber(row.strips_per_box)
        });
        stripsPerBox = stripDef ? stripDef.stripsPerBox : null;
        const tabletDef = validateTabletDefinition({
          tablets_per_box: row.tablets_per_box === undefined ||
            row.tablets_per_box === null ||
            (typeof row.tablets_per_box === 'string' &&
              !row.tablets_per_box.trim())
            ? undefined : toNumber(row.tablets_per_box)
        }, stripsPerBox);
        tabletsPerBox = tabletDef ? tabletDef.tabletsPerBox : null;
      } catch (definitionError) {
        errors.push({ row: rowNumber, reason: definitionError.message });
        return;
      }

      const nameKey = normalizeName(name);
      let barcode = typeof row.barcode === 'string'
        ? row.barcode.trim() || null
        : typeof row.barcode === 'number'
          ? String(row.barcode)
          : null;

      // باركود بصيغة علمية (6.22E+12 من Excel): يُفك لرقمه
      // الصحيح الكامل بنصه لا بفاصلة عائمة، وإن لم يكن
      // عددًا صحيحًا يُرفض الصف بوضوح بدل تخزين باركود
      // لا يطابق المسح أبدًا.
      if (barcode && /^[+-]?\d+(\.\d+)?[eE][+-]?\d+$/.test(barcode)) {
        const expanded = expandScientificInteger(barcode);
        if (!expanded) {
          errors.push({
            row: rowNumber,
            reason: 'الباركود مكتوب بصيغة علمية غير صحيحة (' +
              barcode + ')؛ اكتبه كنص كامل في الملف'
          });
          return;
        }
        barcode = expanded;
      }

      if (barcode && barcode.length > 100) {
        errors.push({
          row: rowNumber,
          reason: 'باركود الدواء أطول من اللازم (100 حرف كحد أقصى)'
        });
        return;
      }
      const pairKey = nameKey + '\u0000' +
        (barcode ? zeroBarcodeKey(barcode) : '');

      // التخطي للاسم والباركود معًا: نفس الزوج مسجل أو
      // سبق في الملف نفسه.
      if (existingPairs.has(pairKey) ||
          seenPairsInFile.has(pairKey)) {
        skipped += 1;
        skippedDetails.push({
          row: rowNumber,
          reason: seenPairsInFile.has(pairKey) &&
              !existingPairs.has(pairKey)
            ? (barcode
              ? 'نفس الاسم والباركود مكرران داخل الملف (ولو باختلاف أصفار بادئة): «' +
                name + '» (' + barcode + ')'
              : 'الاسم مكرر داخل الملف بلا باركود: «' + name +
                '» — لا يُدخَل توأمًا')
            : (barcode
              ? 'نفس الاسم والباركود مسجلان مسبقًا (ولو باختلاف أصفار بادئة): «' + name +
                '» (' + barcode + ')'
              : 'الاسم مسجل مسبقًا بلا باركود: «' + name +
                '» — إعادة الاستيراد لا تصنع توأمًا')
        });
        return;
      }

      if (barcode !== null) {
        // باركود مسجل لاسم مختلف: الباركود هوية فريدة في
        // قاعدة البيانات فلا يدخل، ويُقال سببه بوضوح.
        if (existingBarcodeNames.has(zeroBarcodeKey(barcode))) {
          skipped += 1;
          skippedDetails.push({
            row: rowNumber,
            reason: 'الباركود ' + barcode +
              ' مسجل مسبقًا لدواء باسم مختلف عن «' + name + '»'
          });
          return;
        }

        if (seenBarcodeNamesInFile.has(zeroBarcodeKey(barcode))) {
          skipped += 1;
          skippedDetails.push({
            row: rowNumber,
            reason: seenBarcodeNamesInFile.get(
                zeroBarcodeKey(barcode)) === nameKey
              ? 'نفس الاسم والباركود مكرران داخل الملف (ولو باختلاف أصفار بادئة): «' +
                name + '» (' + barcode + ')'
              : 'الباركود ' + barcode +
                ' مكرر داخل الملف باسم مختلف عن «' + name + '»'
          });
          return;
        }
      } else if (existingNames.has(nameKey) ||
                 seenNamesInFile.has(nameKey)) {
        // صف بلا باركود لا شيء يميّزه عن المسجل بنفس الاسم:
        // يُتخطى حتى لا تصنع إعادة الاستيراد توائم.
        skipped += 1;
        skippedDetails.push({
          row: rowNumber,
          reason: 'الاسم مسجل مسبقًا وصف الاستيراد بلا باركود ' +
            'يميّزه: «' + name + '»'
        });
        return;
      }

      seenPairsInFile.add(pairKey);
      seenNamesInFile.add(nameKey);
      if (barcode !== null) {
        seenBarcodeNamesInFile.set(
          zeroBarcodeKey(barcode), nameKey
        );
      }

      insertMedicine.run(
        name,
        barcode,
        purchasePrice,
        sellingPrice,
        minStock,
        stripsPerBox,
        tabletsPerBox
      );

      inserted += 1;
    });

    logAudit(
      'medicine_import',
      'medicines',
      null,
      'استيراد أدوية من ملف ' + sourceLabel + ': ' +
        'أُدخل ' + inserted +
        '، تُخطي ' + skipped +
        '، أخطاء ' + errors.length
    );
  });

  importAll();

  return { inserted, skipped, errors, skippedDetails };
}

// أسماء ترويسات استيراد الأدوية المستعارة — نفس قائمة الواجهة
// (CSV_HEADER_ALIASES) حرفيًا، حتى يقبل مسار Excel نفس الملفات
// التي يقبلها مسار CSV بالترويسات العربية أو الإنجليزية.
const MEDICINE_IMPORT_HEADER_ALIASES = {
  name: ['name', 'الاسم', 'اسم الدواء', 'medicine', 'medicine_name'],
  barcode: ['barcode', 'الباركود', 'باركود', 'code', 'الكود'],
  selling_price: [
    'selling_price', 'سعر البيع', 'sell_price', 'price', 'سعر بيع الوحدة'
  ],
  purchase_price: [
    'purchase_price', 'سعر الشراء', 'buy_price', 'cost', 'سعر شراء الوحدة'
  ],
  min_stock: ['min_stock', 'الحد الأدنى', 'الحد الادنى', 'حد النواقص', 'minimum'],
  strips_per_box: ['strips_per_box', 'عدد الشرائط', 'الشرائط', 'شرائط العلبة'],
  tablets_per_box: ['tablets_per_box', 'عدد البرشامات', 'البرشامات', 'برشامات العلبة']
};

// تحويل صفوف جدول نصية (ترويسة + صفوف بيانات، كما يعيدها
// parseXlsx) إلى كائنات أدوية — مرآة دقيقة لدالة csvRowsToMedicines
// في الواجهة: الأرقام الصالحة تُمرَّر أرقامًا، والخانات الفارغة
// تُحذف (فتسري الافتراضيات في النواة)، والقيم غير الرقمية تُمرَّر
// كما هي لتُرفض في نواة الاستيراد كخطأ في صفها تحديدًا.
function medicineObjectsFromTableRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('الملف فارغ');
  }

  if (rows.length > 100001) {
    throw new Error(
      'عدد صفوف الملف أكبر من الحد المسموح (100000 صف بيانات)'
    );
  }

  // صفوف بأرقامها الحقيقية وعلم إخفائها (parseXlsxRows)،
  // أو مصفوفات عادية كما كانت: تُطبَّع لشكل واحد هنا.
  const tableRows = rows.map((row, index) => {
    if (Array.isArray(row)) {
      return { rowNumber: index + 1, hidden: false, cells: row };
    }
    return {
      rowNumber: Number.isInteger(row.rowNumber)
        ? row.rowNumber : index + 1,
      hidden: Boolean(row.hidden),
      cells: Array.isArray(row.cells) ? row.cells : []
    };
  });

  const normalizeHeader = (value) =>
    String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');

  const headerFieldFor = (headers) => {
    const columnFor = {};
    Object.entries(MEDICINE_IMPORT_HEADER_ALIASES)
      .forEach(([field, aliases]) => {
        const index = headers.findIndex(
          (h) => aliases.includes(h)
        );
        if (index >= 0) {
          columnFor[field] = index;
        }
      });
    return columnFor;
  };

  // الترويسة قد لا تكون أول صف (عنوان فوقها): أول صف ظاهر
  // فيه عمودا الاسم وسعر البيع معًا هو الترويسة.
  let headerIndex = -1;
  let headers = null;
  let columnFor = null;
  for (let i = 0; i < Math.min(tableRows.length, 10); i += 1) {
    if (tableRows[i].hidden) {
      continue;
    }
    if (tableRows[i].cells.length > 50) {
      throw new Error('ترويسات الملف غير صحيحة');
    }
    const candidate = tableRows[i].cells.map(normalizeHeader);
    const fields = headerFieldFor(candidate);
    if (fields.name !== undefined &&
        fields.selling_price !== undefined) {
      headerIndex = i;
      headers = candidate;
      columnFor = fields;
      break;
    }
  }

  if (headerIndex < 0) {
    throw new Error(
      'ترويسات الملف غير مكتملة: عمودا الاسم وسعر البيع مطلوبان'
    );
  }

  // ترويسة مكررة لنفس الحقل: اختيار أول عمود بصمت كان
  // يضيّع بيانات العمود الثاني؛ تُرفض بوضوح ليُصلح الملف.
  for (const [field, aliases] of
    Object.entries(MEDICINE_IMPORT_HEADER_ALIASES)) {
    const matches = headers.filter(
      (h) => aliases.includes(h)
    );
    if (matches.length > 1) {
      throw new Error(
        'ترويسة مكررة في الملف لعمود «' + matches[0] +
        '»؛ احذف العمود المكرر أو أعد تسميته ثم أعد الاستيراد'
      );
    }
    void field;
  }

  const cell = (cells, field) => {
    const index = columnFor[field];

    if (index === undefined) {
      return '';
    }

    return String(cells[index] ?? '').trim();
  };

  const numericOrRaw = (value) => {
    if (value === '') {
      return undefined;
    }

    const number = Number(value);

    return Number.isFinite(number) ? number : value;
  };

  const medicines = [];
  const hiddenRows = [];
  const repeatedHeaderRows = [];

  for (let i = headerIndex + 1; i < tableRows.length; i += 1) {
    const tableRow = tableRows[i];

    // صف مخفي/مصفّى في Excel لا يُستورد بصمت ولا يختفي
    // بصمت: يُتخطى ويُبلَّغ برقمه في نتيجة الاستيراد.
    if (tableRow.hidden) {
      hiddenRows.push(tableRow.rowNumber);
      continue;
    }

    // صف ترويسة مكرر وسط البيانات (طباعة صفحات): يُتخطى
    // ويُبلَّغ، لا يدخل دواءً اسمه name ولا خطأ سعر.
    const nameCell = normalizeHeader(cell(tableRow.cells, 'name'));
    const priceCell = normalizeHeader(
      cell(tableRow.cells, 'selling_price')
    );
    if (MEDICINE_IMPORT_HEADER_ALIASES.name.includes(nameCell) &&
        MEDICINE_IMPORT_HEADER_ALIASES.selling_price
          .includes(priceCell)) {
      repeatedHeaderRows.push(tableRow.rowNumber);
      continue;
    }

    const medicine = {
      name: cell(tableRow.cells, 'name'),
      selling_price: numericOrRaw(
        cell(tableRow.cells, 'selling_price')
      ),
      source_row: tableRow.rowNumber
    };

    const barcode = cell(tableRow.cells, 'barcode');

    if (barcode !== '') {
      medicine.barcode = barcode;
    }

    const purchasePrice = numericOrRaw(
      cell(tableRow.cells, 'purchase_price')
    );

    if (purchasePrice !== undefined) {
      medicine.purchase_price = purchasePrice;
    }

    const minStock = numericOrRaw(cell(tableRow.cells, 'min_stock'));

    if (minStock !== undefined) {
      medicine.min_stock = minStock;
    }

    const stripsPerBox = numericOrRaw(
      cell(tableRow.cells, 'strips_per_box')
    );

    if (stripsPerBox !== undefined) {
      medicine.strips_per_box = stripsPerBox;
    }

    const tabletsPerBox = numericOrRaw(
      cell(tableRow.cells, 'tablets_per_box')
    );

    if (tabletsPerBox !== undefined) {
      medicine.tablets_per_box = tabletsPerBox;
    }

    medicines.push(medicine);
  }

  medicines.hiddenRows = hiddenRows;
  medicines.repeatedHeaderRows = repeatedHeaderRows;
  return medicines;
}

// استيراد الأدوية من ملف Excel ‏(.xlsx): الواجهة ترسل محتوى الملف
// Base64، ويُحلَّل هنا بـ parseXlsx (xlsx.js)، ثم تمر صفوفه على
// نفس نواة الاستيراد المشتركة مع CSV حرفيًا. ملف فاسد أو مقطوع
// أو ليس xlsx أصلًا يُرفض برسالة عربية واضحة من parseXlsx قبل
// إدخال أي صف.
ipcMain.handle('medicines:importXlsx', (event, base64) => {
  assertWritable();
  requirePermission('medicines:add');

  if (typeof base64 !== 'string' || !base64) {
    throw new Error('بيانات ملف Excel غير صحيحة');
  }

  // سقف حجم معقول لملف استيراد أدوية (نحو 25MB قبل الترميز):
  // يمنع ملفًا ضخمًا شاذًا من استنزاف ذاكرة العملية الرئيسية.
  if (base64.length > 35000000) {
    throw new Error('ملف Excel أكبر من الحد المسموح لملفات الاستيراد');
  }

  const rows = parseXlsxRows(Buffer.from(base64, 'base64'));
  const medicines = medicineObjectsFromTableRows(rows);

  if (medicines.length === 0) {
    throw new Error('الملف لا يحتوي على صفوف بيانات');
  }

  const result = importMedicineRows(medicines, 'Excel');
  result.hiddenRows = medicines.hiddenRows || [];
  result.repeatedHeaderRows =
    medicines.repeatedHeaderRows || [];
  return result;
});


// دليل الأدوية المدمج: قائمة أدوية
// مصرية جاهزة تتشحن مع التطبيق أوفلاين (drug-directory.json.gz)
// حتى لا يدخّل العميل الجديد آلاف الأصناف بيده قبل أول بيعة.
// البيانات من قاعدة أدوية مفتوحة مرخّصة CC BY 4.0 (النسبة في
// الإعدادات والدليل وملف الترخيص)، منظّفة عند البناء: بلا سعر
// أو مكرر الاسم حُذف، والباركود غير الصالح أو المكرر أُسقط
// وحده وبقي الصنف، وعدد الشرائط/البرشامات لا يُسجَّل إلا حيث
// تحقق حسابيًا من اسم العبوة. الأسعار لقطة وقت البناء وقد
// تتغير؛ المالك يراجعها عند الاستلام كما يفعل دائمًا.
let drugDirectoryCache = null;

function normalizeDirectoryName(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/\s+/g, ' ')
    .trim();
}

// مفتاح باركود قانوني واحد للإنشاء والبحث والاستيراد:
// حالة الأحرف والمسافات والشرطات والشرطة السفلية والأصفار
// البادئة والأرقام العربية لا تصنع باركودًا آخر. ABC-123
// وabc 123 وabc123 و0123/123 كلها مفتاح واحد، لأن بحث
// الكاونتر يعاملها واحدًا فإنشاؤها أصنافًا يصنع توأمًا
// يلتبس عند المسح أو الكتابة اليدوية.
function barcodeZeroNormalized(value) {
  const text = normalizeDirectoryName(value)
    .replace(/[\s\-_]+/g, '');
  if (!text) return '';
  return text.replace(/^0+/, '') || '0';
}

// توأم باركود قانوني: باركود مسجل لا يفرق عن الجديد إلا
// بالحالة/المسافات/الشرطات/الأصفار البادئة — بأي اسم،
// لأن الباركود هوية فريدة لا زوج (اسم، باركود).
function findZeroBarcodeTwin(name, barcode, excludeId) {
  if (!barcode) return null;
  const barcodeKey = barcodeZeroNormalized(barcode);
  if (!barcodeKey) return null;
  const rows = db.prepare(
    'SELECT id, name, barcode FROM medicines ' +
    'WHERE barcode IS NOT NULL'
  ).all();
  return rows.find((row) =>
    row.id !== excludeId &&
    row.barcode !== barcode &&
    barcodeZeroNormalized(row.barcode) === barcodeKey
  ) || null;
}

function directoryBarcodeMatchesSearch(barcode, wanted) {
  if (!barcode || !wanted) return false;
  const storedKey = barcodeZeroNormalized(barcode);
  const queryKey = barcodeZeroNormalized(wanted);
  if (!storedKey || !queryKey) return false;
  if (storedKey === queryKey) return true;
  return wanted.startsWith('0') && queryKey.length >= 3 &&
    storedKey.startsWith(queryKey);
}

function loadDrugDirectory() {
  if (drugDirectoryCache !== null) {
    return drugDirectoryCache;
  }

  const filePath = path.join(__dirname, 'drug-directory.json.gz');
  const raw = zlib.gunzipSync(fs.readFileSync(filePath));
  const parsed = JSON.parse(raw.toString('utf8'));

  if (!Array.isArray(parsed)) {
    throw new Error('ملف دليل الأدوية غير صالح');
  }

  drugDirectoryCache = parsed.map((entry, index) => ({
    id: index,
    name: String(entry[0] || ''),
    arabic: String(entry[1] || ''),
    barcode: String(entry[2] || '') || null,
    selling_price: Number(entry[3]) || 0,
    strips_per_box: Number(entry[4]) >= 2 ? Number(entry[4]) : null,
    tablets_per_box: Number(entry[5]) >= 1 ? Number(entry[5]) : null,
    searchKey: normalizeDirectoryName(
      String(entry[0] || '') + ' ' + String(entry[1] || '') +
      ' ' + String(entry[2] || '')
    )
  }));

  return drugDirectoryCache;
}

// بحث/معاينة الدليل: بصلاحية إضافة الأدوية نفسها، يعيد العدد
// الكلي وأول 100 مطابقة، وكل صنف موسوم هل هو مسجل أصلًا
// (باركود أو اسم) حتى يعرف المالك قبل الاستيراد ما سيُتخطى.
ipcMain.handle('medicines:directorySearch', (event, query) => {
  requirePermission('medicines:add');

  const directory = loadDrugDirectory();
  const wanted = normalizeDirectoryName(
    typeof query === 'string' ? query.slice(0, 200) : ''
  );
  const existingRows = db.prepare(
    'SELECT name, barcode FROM medicines'
  ).all();
  const existingPairs = new Set(existingRows.map((row) =>
    normalizeDirectoryName(row.name) + '\u0000' +
    (row.barcode ? barcodeZeroNormalized(row.barcode) : '')));
  const existingNames = new Set(existingRows.map((row) =>
    normalizeDirectoryName(row.name)));
  const existingBarcodes = new Set(existingRows
    .filter((row) => row.barcode)
    .map((row) => barcodeZeroNormalized(row.barcode)));

  const matches = wanted
    ? directory.filter((item) =>
        item.searchKey.includes(wanted) ||
        directoryBarcodeMatchesSearch(item.barcode, wanted))
    : directory;

  return {
    total: directory.length,
    matched: matches.length,
    items: matches.slice(0, 100).map((item) => ({
      id: item.id,
      name: item.name,
      arabic: item.arabic,
      barcode: item.barcode,
      selling_price: roundedSellingPrice(item.selling_price),
      strips_per_box: item.strips_per_box,
      tablets_per_box: item.tablets_per_box,
      // «مسجل أصلًا» بنفس قاعدة الاستيراد: نفس
      // الاسم والباركود معًا، أو باركود مسجل لاسم مختلف،
      // أو اسم مسجل لصنف بلا باركود يميّزه؛ نفس الاسم
      // بباركود مختلف صنف جديد لا يُوسم موجودًا.
      exists: existingPairs.has(
          normalizeDirectoryName(item.name) + '\u0000' +
          (item.barcode
            ? barcodeZeroNormalized(item.barcode) : '')
        ) ||
        (item.barcode !== null &&
          existingBarcodes.has(
            barcodeZeroNormalized(item.barcode))) ||
        (item.barcode === null &&
          existingNames.has(normalizeDirectoryName(item.name)))
    }))
  };
});

// استيراد من الدليل: إما الكل أو أصناف مختارة بمعرّفاتها في
// الدليل. يمر على نواة الاستيراد المشتركة نفسها (تخطي الاسم
// والباركود معًا، معاملة واحدة، سجل عمليات) فلا مسار
// إدخال ثانٍ ولا مساس بأسعار أو مخزون قائم، والمستورد بلا
// مخزون ولا تشغيلات — الكمية تدخل بالاستلام كالمعتاد.
ipcMain.handle('medicines:directoryImport', (event, payload) => {
  requirePermission('medicines:add');
  assertWritable();

  const directory = loadDrugDirectory();
  let selected;

  if (payload && payload.all === true) {
    selected = directory;
  } else if (payload && Array.isArray(payload.ids)) {
    if (payload.ids.length > 50000) {
      throw new Error('عدد الأصناف المختارة أكبر من الحد المسموح');
    }
    const seen = new Set();
    selected = [];

    payload.ids.forEach((id) => {
      if (
        Number.isInteger(id) && id >= 0 && id < directory.length &&
        !seen.has(id)
      ) {
        seen.add(id);
        selected.push(directory[id]);
      }
    });

    if (selected.length === 0) {
      throw new Error('اختر دواءً واحدًا على الأقل من الدليل');
    }
  } else {
    throw new Error('بيانات استيراد الدليل غير صحيحة');
  }

  return importMedicineRows(
    selected.map((item) => ({
      name: item.name,
      barcode: item.barcode || undefined,
      selling_price: item.selling_price,
      // أصناف الدليل تعريفات بداية بلا مخزون: حدها
      // الأدنى صفر حتى لا تغرق شارة النواقص بآلاف الأصناف
      // التي لم تشتغل بعد؛ المالك يضبط حد ما يبيعه فعلًا.
      min_stock: 0,
      strips_per_box: item.strips_per_box || undefined,
      tablets_per_box: item.tablets_per_box || undefined
    })),
    'دليل الأدوية',
    { defaultMinStock: 0 }
  );
});

ipcMain.handle('medicines:delete', (event, id) => {
  requirePermission('medicines:delete');
  assertWritable();

  if (!Number.isInteger(id) || id < 1) {
    throw new Error('رقم الدواء غير صحيح');
  }

  const medicine = db.prepare(
    'SELECT id, name FROM medicines WHERE id = ?'
  ).get(id);

  if (!medicine) {
    throw new Error('الدواء غير موجود');
  }

  const usage = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM batches
        WHERE medicine_id = ?) AS batches_count,
      (SELECT COUNT(*) FROM purchase_items
        WHERE medicine_id = ?) AS purchase_items_count,
      (SELECT COUNT(*) FROM sale_items
        WHERE medicine_id = ?) AS sale_items_count
  `).get(id, id, id);

  if (
    usage.batches_count > 0 ||
    usage.purchase_items_count > 0 ||
    usage.sale_items_count > 0
  ) {
    throw new Error(
      'لا يمكن حذف هذا الدواء نهائيًا لأنه مرتبط بتعاملات سابقة ' +
      '(تشغيلات أو مشتريات أو مبيعات). استخدم الأرشفة بدلًا من الحذف ' +
      'لإخفائه من قوائم البيع والشراء مع الحفاظ على سجلاته التاريخية.'
    );
  }

  db.transaction(() => {
    db.prepare('DELETE FROM medicines WHERE id = ?').run(id);
    logAudit(
      'medicine_delete',
      'medicines',
      id,
      'حذف دواء نهائيًا: ' + medicine.name
    );
  })();

  return { success: true };
});

ipcMain.handle('medicines:setArchived', (event, data) => {
  requirePermission('medicines:archive');
  assertWritable();

  if (
    !data ||
    !Number.isInteger(data.id) ||
    data.id < 1 ||
    typeof data.archived !== 'boolean'
  ) {
    throw new Error('بيانات الأرشفة غير صحيحة');
  }

  db.transaction(() => {
    const result = db.prepare(`
      UPDATE medicines
      SET is_archived = ?
      WHERE id = ?
    `).run(data.archived ? 1 : 0, data.id);

    if (result.changes !== 1) {
      throw new Error('الدواء غير موجود');
    }

    logAudit(
      data.archived ? 'medicine_archive' : 'medicine_unarchive',
      'medicines',
      data.id,
      data.archived ? 'أرشفة دواء' : 'إلغاء أرشفة دواء'
    );
  })();

  return {
    success: true,
    id: data.id,
    is_archived: data.archived ? 1 : 0
  };
});

ipcMain.handle('sales:complete', (event, payload) => {
    const saleActor = requirePermission('sales:create');
    assertWritable();

    const saleAttempt = beginAttempt(
      'sale_create', saleActor, payload
    );
    if (saleAttempt && saleAttempt.previousResult) {
      return saleAttempt.previousResult;
    }

    // الحمولة إما مصفوفة أصناف مباشرة (الشكل الأصلي)
    // أو كائن { items, discount, paidCash, paidCard }. الخصم
    // وتقسيم الدفع غيابهما يعني بلا خصم وكاشًا كاملًا.
    // يقبل الكائن أيضًا customerId وpaidDeferred
    // (جزء آجل على حساب عميل) — انظر قسم العملاء أدناه.
    // paidWallet وpaidInstapay وسيلتا دفع
    // إضافيتان (محفظة إلكترونية وإنستا باي) بنفس قواعد الفيزا.
    let items = payload;
    let discountInput;
    let discountTypeInput;
    let discountValueInput;
    let paidCashInput;
    let paidCardInput;
    let paidWalletInput;
    let paidInstapayInput;
    let customerIdInput;
    let paidDeferredInput;
    let confirmedOverridesInput;
    let confirmBelowCostInput = false;

    if (
      payload &&
      typeof payload === 'object' &&
      !Array.isArray(payload)
    ) {
      items = payload.items;
      discountInput = payload.discount;
      discountTypeInput = payload.discountType;
      discountValueInput = payload.discountValue;
      paidCashInput = payload.paidCash;
      paidCardInput = payload.paidCard;
      paidWalletInput = payload.paidWallet;
      paidInstapayInput = payload.paidInstapay;
      customerIdInput = payload.customerId;
      paidDeferredInput = payload.paidDeferred;
      confirmedOverridesInput = payload.confirmedOverrides;
      confirmBelowCostInput =
        payload.confirmBelowCost === true;
    }

    // confirmedOverridesInput توافق خلفي مهمل عمدًا: الخادم
    // يحسب تجاوز الخصم والكمية من الفاتورة الفعلية ويسجلهما
    // بنفسه، فعلم الواجهة لا يصنع سجلًا ولا يخفي تجاوزًا.
    void confirmedOverridesInput;

    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('الفاتورة فارغة');
    }

    if (items.length > 1000) {
      throw new Error(
        'عدد أصناف الفاتورة أكبر من الحد المعقول (1000)'
      );
    }

    if (
      discountInput !== undefined &&
      discountInput !== null &&
      (
        typeof discountInput !== 'number' ||
        !Number.isFinite(discountInput) ||
        discountInput < 0
      )
    ) {
      throw new Error('بيانات الخصم غير صحيحة');
    }

    // نوع الخصم وقيمته الأصلية (اختياريان للتوافق مع الحمولة
    // القديمة التي تحمل المبلغ فقط): بهما يميّز الخادم خصم نسبة
    // عند سقف الوردية بالضبط — يمر ويُقرَّب لأعلى — من مبلغ
    // مكتوب يدويًا يحاول استغلال التقريب لتجاوز السقف.
    const hasDiscountType =
      discountTypeInput !== undefined && discountTypeInput !== null;
    const hasDiscountValue =
      discountValueInput !== undefined && discountValueInput !== null;

    if (
      hasDiscountType !== hasDiscountValue ||
      (hasDiscountType &&
        discountTypeInput !== 'amount' &&
        discountTypeInput !== 'percent') ||
      (hasDiscountValue &&
        (typeof discountValueInput !== 'number' ||
          !Number.isFinite(discountValueInput) ||
          discountValueInput < 0))
    ) {
      throw new Error('بيانات الخصم غير صحيحة');
    }

    // نسبة الخصم عدد صحيح فقط (قرار المالك 2026-12-19):
    // 3٪ و4٪ و5٪ و6٪، ولا 5.1٪ ولا 5.01٪ أصلًا. الواجهة
    // تمنع كتابة الكسر، والخادم يرفض أي حمولة ملعوب فيها.
    if (
      discountTypeInput === 'percent' &&
      !Number.isInteger(discountValueInput)
    ) {
      throw new Error(
        'نسبة الخصم يجب أن تكون عددًا صحيحًا بدون كسور ' +
        '(مثل 3٪ أو 5٪)'
      );
    }

    const hasPaymentSplit =
      (paidCashInput !== undefined && paidCashInput !== null) ||
      (paidCardInput !== undefined && paidCardInput !== null) ||
      (paidWalletInput !== undefined && paidWalletInput !== null) ||
      (paidInstapayInput !== undefined && paidInstapayInput !== null) ||
      (paidDeferredInput !== undefined && paidDeferredInput !== null);

    const paymentValueInvalid = (value) =>
      value !== undefined &&
      value !== null &&
      (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value < 0
      );

    if (
      hasPaymentSplit &&
      (paymentValueInvalid(paidCashInput) ||
        paymentValueInvalid(paidCardInput) ||
        paymentValueInvalid(paidWalletInput) ||
        paymentValueInvalid(paidInstapayInput) ||
        paymentValueInvalid(paidDeferredInput))
    ) {
      throw new Error('بيانات الدفع غير صحيحة');
    }

    // رقم العميل إن حضر يجب أن يكون عددًا صحيحًا
    // موجبًا؛ وجوده الفعلي في جدول العملاء يُتحقق منه داخل
    // المعاملة قبل الحفظ.
    if (
      customerIdInput !== undefined &&
      customerIdInput !== null &&
      (!Number.isInteger(customerIdInput) || customerIdInput < 1)
    ) {
      throw new Error('بيانات العميل غير صحيحة');
    }

    // دمج بنود الدواء الواحد المكررة في الحمولة (دفعة إصلاحات
    // المراجعة): فحص التوفر داخل المعاملة لكل بند على حدة كان
    // يجعل رسالة «الكمية غير كافية» مضللة عند تكرار الدواء نفسه
    // في بندين (كلٌّ منهما يكفي وحده ولا يكفيان معًا)؛ بعد الدمج
    // يُفحص التوفر على الكمية الإجمالية فتصح الرسالة دائمًا.
    // البيع بالشريط: البند قد يحمل unit —
    // 'box' (الافتراضي عند غيابها، سلوك كل الحمولات التاريخية)
    // أو 'strip' — والدمج يتم على (الدواء، الوحدة) معًا فتبقى
    // بنود العلب وبنود الشرائط للدواء نفسه منفصلة كما ستُحفظ.
    const mergedItems = [];
    const mergedById = new Map();

    for (const item of items) {
      if (
        !item ||
        !Number.isInteger(item.id) ||
        item.id < 1 ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 1000000
      ) {
        throw new Error('بيانات الصنف أو الكمية غير صحيحة');
      }

      const unit = item.unit === undefined || item.unit === null
        ? 'box'
        : item.unit;

      if (unit !== 'box' && unit !== 'strip' && unit !== 'tablet') {
        throw new Error('وحدة بيع الصنف غير صحيحة');
      }

      const mergeKey = item.id + '|' + unit;
      const existingMerged = mergedById.get(mergeKey);

      if (existingMerged) {
        existingMerged.quantity += item.quantity;
      } else {
        const copy = { id: item.id, quantity: item.quantity, unit };
        mergedById.set(mergeKey, copy);
        mergedItems.push(copy);
      }
    }

    items = mergedItems;

    const completeSale = db.transaction(() => {
      let total = 0;
      const details = [];
      const abnormalQuantityOverrides = [];


    const getMedicine = db.prepare(
       'SELECT * FROM medicines WHERE id = ?'
    );

    const getBatches = db.prepare(`
       SELECT *
       FROM batches
       WHERE medicine_id = ?
       AND quantity > 0
       AND date(expiry_date) >= date('now', 'localtime')
       ORDER BY date(expiry_date) ASC, id ASC
  `);

    // البيع بالشريط: دفعات الرصيد المفتوح
    // الصالحة لهذا الدواء بترتيب FEFO نفسه، وعمليات فتح علبة
    // وخصم شرائط دفعة — تُنفَّذ داخل المعاملة نفسها فتفشل أو
    // تنجح مع البيع كله.
    const getOpenedLots = db.prepare(`
       SELECT *
       FROM opened_stock
       WHERE medicine_id = ?
       AND strips_remaining > 0
       AND date(expiry_date) >= date('now', 'localtime')
       ORDER BY date(expiry_date) ASC, id ASC
  `);

    const insertOpenedLot = db.prepare(`
       INSERT INTO opened_stock (
        medicine_id,
        source_batch_id,
        expiry_date,
        strips_total,
        strips_remaining,
        box_cost_cents,
        tablets_per_strip
       )
       VALUES (?, ?, ?, ?, ?, ?, ?)
     `);

    const updateOpenedLot = db.prepare(`
       UPDATE opened_stock
       SET strips_remaining = ?, cost_out_cents = ?
       WHERE id = ?
     `);

    const decrementBatchForOpen = db.prepare(`
       UPDATE batches
       SET quantity = quantity - ?
       WHERE id = ? AND quantity >= ?
     `);

    // التكلفة التراكمية الدقيقة بالقروش لأول outCount شريطًا
    // خارجًا من دفعة فرط: round_half_up(outCount × تكلفة العلبة
    // بالقروش / عدد شرائطها) بعدّ صحيح — انضباط دفعة محاكاة
    // منطق 3 سنوات نفسه في المرتجعات — فيغلق مجموع تكلفة كل
    // شرائط الدفعة على تكلفة علبتها بالضبط بلا كسور قرش. فوق
    // حد الأمان (علبة تتجاوز نصف مليون جنيه) يسلك التقريب
    // العائم كما في مسار المرتجعات الاحتياطي.
    const stripCumulativeCents = (lot, outCount) => {
      if (lot.box_cost_cents <= 50000000) {
        return Math.floor(
          (2 * outCount * lot.box_cost_cents + lot.strips_total) /
            (2 * lot.strips_total)
        );
      }

      return Math.round(
        outCount * lot.box_cost_cents / lot.strips_total
      );
    };

    // تجميع بنود الدواء الواحد (علب + شرائط) بترتيب أول ظهور،
    // حتى تُفحص الكفاية وتُخصم الكميات مرة واحدة لكل دواء.
    const medicineGroups = [];
    const medicineGroupById = new Map();

    for (const item of items) {
      let group = medicineGroupById.get(item.id);

      if (!group) {
        group = {
          id: item.id, boxQuantity: 0, stripQuantity: 0,
          tabletQuantity: 0
        };
        medicineGroupById.set(item.id, group);
        medicineGroups.push(group);
      }

      if (item.unit === 'strip') {
        group.stripQuantity += item.quantity;
      } else if (item.unit === 'tablet') {
        group.tabletQuantity += item.quantity;
      } else {
        group.boxQuantity += item.quantity;
      }
    }

   for (const group of medicineGroups) {
        const medicine = getMedicine.get(group.id);


        if (!medicine) {
          throw new Error('الدواء غير موجود');
        }

        // دواء مؤرشف لا يُباع : الأرشفة
        // تعني إخراجه من التداول، وقائمة الواجهة تخفيه أصلًا،
        // لكن الفرض هنا في العملية الرئيسية لأي حمولة تصل.
        if (medicine.is_archived) {
          throw new Error(
            'الدواء «' + medicine.name + '» مؤرشف ولا يمكن بيعه؛ ' +
            'ألغِ أرشفته أولًا إن أردت بيعه'
          );
        }

        // دواء قديم سعره صفر/سالب لا يباع ببلاش (2026-12-20).
        if (roundedSellingPrice(medicine.selling_price) <= 0) {
          throw new Error(
            'لا يمكن بيع «' + medicine.name + '» لأن سعر بيعه ' +
            'غير محدد أو صفر؛ حدّد سعر بيع أكبر من صفر من ' +
            'شاشة الأدوية أولًا'
          );
        }

        // تجاوز الكمية يولده الخادم من مجموع الدواء كله في
        // الفاتورة (علب + شرائط + برشامات بمكافئ العلبة)،
        // فتقسيم الكمية على بنود لا يخفي كمية شاذة، والسجل
        // يرتبط برقم الفاتورة بعد إنشائها داخل المعاملة نفسها.
        const boxEquivalent =
          group.boxQuantity +
          (medicine.strips_per_box
            ? group.stripQuantity / medicine.strips_per_box
            : group.stripQuantity) +
          (medicine.tablets_per_box
            ? group.tabletQuantity / medicine.tablets_per_box
            : group.tabletQuantity);
        if (boxEquivalent >= 50) {
          abnormalQuantityOverrides.push({
            medicineName: medicine.name,
            boxQuantity: group.boxQuantity,
            stripQuantity: group.stripQuantity,
            tabletQuantity: group.tabletQuantity,
            boxEquivalent
          });
        }

        const batches = getBatches.all(medicine.id);

        // مسار العلب الخالص (كل فواتير ما قبل البيع بالشريط
        // وكل دواء بلا بنود شرائط): منطق التوفر والخصم FEFO
        // كما كان حرفيًا. استثناء واحد: دواء معرّف الشرائط
        // تنقصه العلب المقفلة وحدها لكن رصيده المفتوح قد يغطي
        // علبًا كاملة بالشرائط (دفعة استُعيدت بالمرتجع حتى
        // امتلأت مثلًا) — هذا يهبط للمسار العام أدناه الذي
        // يفحص كفاية مجموع الشرائط، فلا يُرفض بيع يكفيه
        // المخزون الفعلي المعروض متقسمًا في الواجهة.
        if (
          group.stripQuantity === 0 &&
          group.tabletQuantity === 0 &&
          (
            !medicine.strips_per_box ||
            batches.reduce(
              (sum, batch) => sum + batch.quantity, 0
            ) >= group.boxQuantity
          )
        ) {
          const available = batches.reduce(
            (sum, batch) => sum + batch.quantity,
              0
          );

          // الرسالة تذكر المتاح فقط
          // المالك ): «شيل رساله توضيح الناقص دي هي
          // غير مفيده خلي يظهر المتاح وخلاص» — اسم الدواء
          // والمتاح، بلا مطلوب ولا ناقص.
          if (available < group.boxQuantity) { throw new Error('المتاح من «' + medicine.name + '»: ' + available + ' علبة.'); }

          let remaining = group.boxQuantity;
          let totalCost = 0;
          const allocations = [];

          for (const batch of batches) {
            if (remaining === 0) break;

            const taken = Math.min(batch.quantity, remaining);

            allocations.push({
              batchId: batch.id,
              quantity: taken,
              unitCost: batch.purchase_price
            });

            totalCost += taken * batch.purchase_price;
            remaining -= taken;
          }

          const unitPrice = roundedSellingPrice(medicine.selling_price);
          // إجمالي السطر مقرب لخانتين حتى
          // لا تتسرب كسور أدق من القرش من ضرب سعر قديم غير مقرب.
          const lineTotal = Math.round(unitPrice * group.boxQuantity * 100) / 100;

          total += lineTotal;

          details.push({
            id: medicine.id,
            name: medicine.name,
            quantity: group.boxQuantity,
            unit: 0,
            unitCost: totalCost / group.boxQuantity,
            unitPrice,
            lineTotal,
            allocations,
            openedAllocations: []
          });

          continue;
        }

        // ===== مسار البيع بالشريط (الإصدار 2.0.0) =====
        const stripsPerBox = medicine.strips_per_box;

        if (!stripsPerBox) {
          throw new Error(
            'الدواء «' + medicine.name + '» غير معرّف له البيع ' +
            'بالشريط؛ عرّف عدد الشرائط في العلبة من شاشة الأدوية أولًا'
          );
        }

        // البيع بالبرشامة: تعريف البرشامات
        // الاختياري — إجمالي برشامات العلبة يقسم شرائطها
        // بالتساوي دائمًا (مفروض عند الإدخال)، فبرشامات الشريط
        // عدد صحيح ثابت للدواء.
        const tabletsPerBox = medicine.tablets_per_box || null;

        if (group.tabletQuantity > 0 && !tabletsPerBox) {
          throw new Error(
            'الدواء «' + medicine.name + '» غير معرّف له البيع ' +
            'بالبرشامة؛ عرّف إجمالي عدد البرشامات في العلبة من ' +
            'شاشة الأدوية أولًا'
          );
        }

        const tabletsPerStrip = tabletsPerBox
          ? tabletsPerBox / stripsPerBox
          : null;

        // أصغر وحدة تعيش بها دفعات فرط هذا الدواء: الشريط
        // عادة، والبرشامة لأدوية البرشامات (عدّادا دفعاتها
        // بالبرشامات حينها) — وكل حساب المسار التالي بوحدة
        // الدفعة الأصلية، فيعمل بلا تغيير لأدوية الشرائط.
        const unitsPerBox = tabletsPerBox || stripsPerBox;
        const unitsPerStrip = tabletsPerStrip || 1;

        // تحليل الكمية (قاعدة المالك ممتدة بمستوى): الطلب كله
        // يُجمع بأصغر وحدة ثم يُحلَّل علبًا كاملة + شرائط +
        // برشامات — 4 شرائط والعلبة 3 = علبة + شريط، وبنفس
        // الروح برشامات تتجمع شرائط وعلبًا في العرض والحفظ.
        const demandUnits =
          group.boxQuantity * unitsPerBox +
          group.stripQuantity * unitsPerStrip +
          group.tabletQuantity;

        const totalBoxes = Math.floor(demandUnits / unitsPerBox);
        const remainderUnits = demandUnits % unitsPerBox;
        const remainderStrips = tabletsPerBox
          ? Math.floor(remainderUnits / tabletsPerStrip)
          : remainderUnits;
        const remainderTablets = tabletsPerBox
          ? remainderUnits % tabletsPerStrip
          : 0;

        // سعر الشريط المشتق:
        // يُحسب هنا لحظة البيع من سعر العلبة الحالي ويُختم على
        // بند الفاتورة لقطةً، فتغيّر سعر العلبة لاحقًا لا يمس
        // فواتير الماضي، ومرتجعاتها تُبنى على اللقطة كما
        // دائمًا. بلا سعر علبة موجب لا يمكن اشتقاق سعر شريط
        // فيُرفض بيع الشرائط (بيع العلب نفسها يبقى كما كان).
        const stripUnitPriceCents =
          remainderStrips > 0 || remainderTablets > 0
            ? derivedStripPriceCents(
                medicine.selling_price, stripsPerBox
              )
            : 0;

        if (
          (remainderStrips > 0 || remainderTablets > 0) &&
          stripUnitPriceCents <= 0
        ) {
          throw new Error(
            'لا يمكن بيع شرائط «' + medicine.name + '» قبل ' +
            'تحديد سعر بيع علبته؛ سعر الشريط يُحسب من سعر العلبة'
          );
        }

        // سعر البرشامة المشتق: من لقطة سعر
        // الشريط أعلاه ÷ برشاماته، مقرّبًا لأعلى لأقرب نصف
        // جنيه — ويُختم على بند الفاتورة كسعر الشريط تمامًا.
        const tabletUnitPriceCents = remainderTablets > 0
          ? derivedTabletPriceCents(
              stripUnitPriceCents, tabletsPerStrip
            )
          : 0;

        if (remainderTablets > 0 && tabletUnitPriceCents <= 0) {
          throw new Error(
            'لا يمكن بيع برشامات «' + medicine.name + '» قبل ' +
            'تحديد سعر بيع علبته؛ سعر البرشامة يُحسب من سعر ' +
            'الشريط المحسوب من سعر العلبة'
          );
        }

        // نسخ عمل قابلة للتعديل أثناء التخصيص داخل المعاملة.
        const batchRows = batches.map(batch => ({ ...batch }));
        const lotRows = getOpenedLots.all(medicine.id)
          .map(lot => ({ ...lot }));

        const openedAvailable = () => lotRows.reduce(
          (sum, lot) => sum + lot.strips_remaining, 0
        );

        const sealedAvailable = () => batchRows.reduce(
          (sum, batch) => sum + batch.quantity, 0
        );

        // الكفاية تُفحص بالشرائط على المجموع الكلي (علب مقفلة
        // × شرائطها + رصيد مفتوح) مقابل الطلب الكلي بالشرائط.
        // الرسالة تذكر المتاح فقط بأصغر وحدة
        // قرار المالك: المتاح وخلاص، بلا مطلوب ولا ناقص).
        if (
          sealedAvailable() * unitsPerBox + openedAvailable() <
          demandUnits
        ) {
          const totalAvailableUnits =
            sealedAvailable() * unitsPerBox + openedAvailable();
          const smallestUnitName = tabletsPerBox
            ? 'برشامة'
            : 'شريط';

          throw new Error(
            'المتاح من «' + medicine.name + '»: ' +
            totalAvailableUnits + ' ' + smallestUnitName + '.'
          );
        }

        // خصم شرائط من دفعة فرط واحدة بتكلفة قروش دقيقة،
        // ويُحدَّث صف الدفعة فورًا داخل المعاملة.
        const takeFromLot = (lot, take, sink) => {
          const outBefore = lot.strips_total - lot.strips_remaining;
          const costCents = Math.max(
            0,
            stripCumulativeCents(lot, outBefore + take) -
              lot.cost_out_cents
          );

          lot.strips_remaining -= take;
          lot.cost_out_cents += costCents;

          updateOpenedLot.run(
            lot.strips_remaining, lot.cost_out_cents, lot.id
          );

          sink.push({
            openedId: lot.id,
            quantity: take,
            totalCost: costCents / 100,
            stripsPerBox,
            tabletsPerStrip: lot.tablets_per_strip != null
              ? lot.tablets_per_strip
              : null
          });

          return costCents / 100;
        };

        // فتح علبة تلقائيًا من تشغيلة FEFO الأولى المتاحة:
        // التشغيلة تنقص علبة ودفعة فرط جديدة تولد بشرائطها
        // وصلاحية مصدرها وتكلفة علبتها بالقروش.
        const openOneBox = () => {
          const batch = batchRows.find(b => b.quantity > 0);

          if (!batch) {
            throw new Error(
              'المتاح من «' + medicine.name +
              '»: لا توجد علب مقفلة متاحة للفتح.'
            );
          }

          const update = decrementBatchForOpen.run(
            1, batch.id, 1
          );

          if (update.changes !== 1) {
            throw new Error('تعذر تحديث الدفعة');
          }

          batch.quantity -= 1;

          const lotResult = insertOpenedLot.run(
            medicine.id,
            batch.id,
            batch.expiry_date,
            unitsPerBox,
            unitsPerBox,
            Math.round(batch.purchase_price * 100),
            tabletsPerStrip
          );

          const lotId = Number(lotResult.lastInsertRowid);

          stampCreatedBy('opened_stock', lotId);

          const lot = {
            id: lotId,
            medicine_id: medicine.id,
            source_batch_id: batch.id,
            expiry_date: batch.expiry_date,
            strips_total: unitsPerBox,
            strips_remaining: unitsPerBox,
            box_cost_cents: Math.round(batch.purchase_price * 100),
            cost_out_cents: 0,
            tablets_per_strip: tabletsPerStrip
          };

          // الدفعة الجديدة تدخل قائمة العمل بترتيب الصلاحية
          // لا في آخرها: شراء لاحق قد يجلب تشغيلة أقرب انتهاءً
          // من دفعات مفتوحة قائمة، وFEFO يفرض استهلاكها قبلها.
          const insertAt = lotRows.findIndex(
            l => l.expiry_date > lot.expiry_date
          );

          if (insertAt === -1) {
            lotRows.push(lot);
          } else {
            lotRows.splice(insertAt, 0, lot);
          }

          return lot;
        };

        // 1) البواقي أولًا بأصغر وحدة: من الرصيد المفتوح FEFO،
        // مع فتح علب تلقائيًا حتى يكتمل — بلا أي خطوة على
        // الكاشير. البرشامات تُستهلك أولًا ثم الشرائط (بوحدة
        // الدفعة)، وكلٌّ يُسجَّل على بنده.
        const consumeUnits = (needUnits, sink) => {
          let cost = 0;
          let need = needUnits;

          while (need > 0) {
            let lot = lotRows.find(l => l.strips_remaining > 0);

            if (!lot) {
              lot = openOneBox();
            }

            const take = Math.min(lot.strips_remaining, need);
            cost += takeFromLot(lot, take, sink);
            need -= take;
          }

          return cost;
        };

        const tabletAllocations = [];
        let tabletCost = 0;

        if (remainderTablets > 0) {
          tabletCost = consumeUnits(
            remainderTablets, tabletAllocations
          );
        }

        const stripAllocations = [];
        let stripCost = 0;

        if (remainderStrips > 0) {
          stripCost = consumeUnits(
            remainderStrips * unitsPerStrip, stripAllocations
          );
        }

        // 2) العلب الكاملة: من التشغيلات المقفلة FEFO كما في
        // المسار الخالص؛ وإن نفدت المقفلة وبقي طلب (حالة لا
        // تحدث إلا ورصيد مفتوح يغطي بالشرائط) تُغطى العلبة من
        // الرصيد المفتوح بعدد شرائطها حتى لا يُرفض بيع يكفيه
        // المخزون الفعلي كله.
        const boxAllocations = [];
        const boxOpenedAllocations = [];
        let boxCost = 0;
        let boxesRemaining = totalBoxes;

        for (const batch of batchRows) {
          if (boxesRemaining === 0) break;

          const taken = Math.min(batch.quantity, boxesRemaining);

          if (taken <= 0) continue;

          boxAllocations.push({
            batchId: batch.id,
            quantity: taken,
            unitCost: batch.purchase_price
          });

          boxCost += taken * batch.purchase_price;
          batch.quantity -= taken;
          boxesRemaining -= taken;
        }

        while (boxesRemaining > 0) {
          let stripsForBox = unitsPerBox;

          while (stripsForBox > 0) {
            const lot = lotRows.find(l => l.strips_remaining > 0);

            if (!lot) {
              throw new Error(
                'المتاح من «' + medicine.name +
                '»: لا يوجد رصيد مفتوح متاح.'
              );
            }

            const take = Math.min(lot.strips_remaining, stripsForBox);
            boxCost += takeFromLot(lot, take, boxOpenedAllocations);
            stripsForBox -= take;
          }

          boxesRemaining -= 1;
        }

        if (totalBoxes > 0) {
          const unitPrice = roundedSellingPrice(medicine.selling_price);
          const lineTotal =
            Math.round(unitPrice * totalBoxes * 100) / 100;

          total += lineTotal;

          details.push({
            id: medicine.id,
            name: medicine.name,
            quantity: totalBoxes,
            unit: 0,
            unitCost: boxCost / totalBoxes,
            unitPrice,
            lineTotal,
            allocations: boxAllocations,
            openedAllocations: boxOpenedAllocations
          });
        }

        if (remainderStrips > 0) {
          const unitPrice = stripUnitPriceCents / 100;
          const lineTotal =
            Math.round(unitPrice * remainderStrips * 100) / 100;

          total += lineTotal;

          details.push({
            id: medicine.id,
            name: medicine.name,
            quantity: remainderStrips,
            unit: 1,
            unitCost: stripCost / remainderStrips,
            unitPrice,
            lineTotal,
            allocations: [],
            openedAllocations: stripAllocations
          });
        }

        if (remainderTablets > 0) {
          const unitPrice = tabletUnitPriceCents / 100;
          const lineTotal =
            Math.round(unitPrice * remainderTablets * 100) / 100;

          total += lineTotal;

          details.push({
            id: medicine.id,
            name: medicine.name,
            quantity: remainderTablets,
            unit: 2,
            unitCost: tabletCost / remainderTablets,
            unitPrice,
            lineTotal,
            allocations: [],
            openedAllocations: tabletAllocations
          });
        }
 }

      // الخصم وتقسيم الدفع. «total» حتى هنا هو مجموع
      // بنود الفاتورة قبل الخصم (subtotal)؛ ما يُحفظ في sales.total
      // هو الصافي بعده كما اعتادت تقارير الأرباح والخزينة دائمًا،
      // والخصم محفوظ في عموده لعرضه في التقارير والفاتورة.
      const subtotal = total;

      if (Math.round(subtotal * 100) > 1e9 * 100) {
        throw new Error(
          'إجمالي فاتورة البيع أكبر من الحد المعقول (مليار جنيه)'
        );
      }
      // مبلغ الخصم الفعلي مقرّب دائمًا لأعلى إلى أقرب نصف
      // جنيه (قرار المالك 2026-12-19)، فيبقى الصافي مضاعفات
      // نصف جنيه لأن أسعار البيع نفسها كذلك. الخادم يعيد
      // الحساب من النوع والقيمة الأصليين ولا يثق بالمبلغ
      // المرسل؛ الحمولة القديمة بلا نوع تُعامل مبلغًا يدويًا.
      const subtotalCents = Math.round(subtotal * 100);
      const discountType = hasDiscountType
        ? discountTypeInput
        : 'amount';
      const discountValue = hasDiscountValue
        ? discountValueInput
        : (discountInput == null ? 0 : discountInput);
      let discountCents;
      let discountPercentWhole = null;

      if (discountType === 'percent') {
        discountPercentWhole = discountValue;
        discountCents = percentDiscountCents(
          subtotalCents, discountPercentWhole * 100
        );
      } else {
        const requestedDiscountCents =
          Math.round(discountValue * 100);

        if (requestedDiscountCents > subtotalCents) {
          throw new Error('الخصم أكبر من إجمالي الفاتورة');
        }

        discountCents = Math.min(
          roundedDiscountCents(requestedDiscountCents),
          subtotalCents
        );
      }

      const discount = discountCents / 100;

      if (
        hasDiscountType &&
        discountInput != null &&
        Math.round(discountInput * 100) !== discountCents
      ) {
        throw new Error('بيانات الخصم غير صحيحة');
      }

      // سقف خصم الوردية (افتراضي 5٪، يضبطه المالك، والمالك
      // نفسه بلا سقف) مع تقريب الخصم لأعلى:
      // - خصم النسبة يُفحص بنسبة الكاشير نفسها قبل التقريب،
      //   فخصم 5٪ على 10.50 يمر ولو أصبح مبلغه المقرب 1.00
      //   (نحو 9.5٪)؛ فرق التقريب مقبول بقرار المالك.
      // - الخصم المكتوب مبلغًا يُفحص بمبلغه المقرب نفسه، فلا
      //   يستطيع الكاشير كتابة 0.51 على فاتورة 10.50 ليأخذ
      //   1.00 بالتقريب متجاوزًا سقفه بيده؛ 0.50 تمر و0.51
      //   تُرفض. نسبة أكبر من السقف ولو بشعرة تُرفض كذلك.
      if (
        saleActor.role !== 'owner' &&
        discountCents > 0 &&
        subtotalCents > 0
      ) {
        const { discountCapPercent } = shiftControlSettings();
        const overCap = discountType === 'percent'
          ? discountPercentWhole > discountCapPercent
          : discountCents * 100 >
            subtotalCents * discountCapPercent;

        if (overCap) {
          throw new Error(
            'الخصم (' + discount + ' جنيه) يتجاوز سقف خصم ' +
            'الوردية المسموح (' + discountCapPercent +
            '٪ من إجمالي الفاتورة)؛ الخصم الأكبر من ذلك ' +
            'يتممه المالك بحسابه'
          );
        }
      }

      const netTotal = Math.round((subtotal - discount) * 100) / 100;

      // أقل من التكلفة للمالك وحده (قرار المالك 2026-12-20):
      // صافي كل بند بعد توزيع الخصم تناسبيًا يقارن بتكلفة
      // تشغيلاته الفعلية (علب وشرائط وبرشامات). الكاشير يُرفض
      // برسالة تحتاج المالك، والمالك يؤكد مرة واحدة صراحة
      // ويُسجل البيع في التدقيق باسمه والأرقام.
      const belowCostLines = [];
      if (subtotalCents > 0) {
        for (const detail of details) {
          const lineCents = Math.round(detail.lineTotal * 100);
          const lineNetCents = lineCents - Math.round(
            discountCents * lineCents / subtotalCents
          );
          const lineCostCents = Math.round(
            detail.unitCost * detail.quantity * 100
          );
          if (lineNetCents < lineCostCents) {
            belowCostLines.push({
              name: detail.name,
              quantity: detail.quantity,
              unit: detail.unit,
              net: lineNetCents / 100,
              cost: lineCostCents / 100
            });
          }
        }
      }
      if (belowCostLines.length > 0) {
        const first = belowCostLines[0];
        if (saleActor.role !== 'owner') {
          throw new Error(
            'البيع أقل من التكلفة للمالك فقط: «' + first.name +
            '» صافيها ' + first.net.toFixed(2) +
            ' جنيه وتكلفتها ' + first.cost.toFixed(2) +
            ' جنيه؛ يتمم المالك البيع بحسابه'
          );
        }
        if (!confirmBelowCostInput) {
          throw new Error(
            'BELOW_COST_CONFIRM: بيع أقل من التكلفة: «' +
            first.name + '» صافيها ' + first.net.toFixed(2) +
            ' جنيه وتكلفتها ' + first.cost.toFixed(2) + ' جنيه'
          );
        }
      }

      // العميل والآجل. العميل المختار يجب أن يكون
      // موجودًا فعلًا، وأي مبلغ آجل يستلزم عميلًا — دين بلا صاحب
      // لا يُسجَّل أبدًا.
      const customerId = customerIdInput == null
        ? null
        : customerIdInput;

      let saleCustomer = null;
      if (customerId !== null) {
        const customer = db.prepare(
          'SELECT id, name FROM customers WHERE id = ?'
        ).get(customerId);

        if (!customer) {
          throw new Error('العميل غير موجود');
        }
        saleCustomer = customer;
      }

      let paidCash = netTotal;
      let paidCard = 0;
      let paidWallet = 0;
      let paidInstapay = 0;
      let paidDeferred = 0;

      if (hasPaymentSplit) {
        paidCash = paidCashInput == null
          ? 0
          : Math.round(paidCashInput * 100) / 100;
        paidCard = paidCardInput == null
          ? 0
          : Math.round(paidCardInput * 100) / 100;
        paidWallet = paidWalletInput == null
          ? 0
          : Math.round(paidWalletInput * 100) / 100;
        paidInstapay = paidInstapayInput == null
          ? 0
          : Math.round(paidInstapayInput * 100) / 100;
        paidDeferred = paidDeferredInput == null
          ? 0
          : Math.round(paidDeferredInput * 100) / 100;

        // المقارنة بالقروش الصحيحة: مقارنة
        // الفاصلة العائمة كانت ترفض فرق قرش واحد مشروع
        // لأن غبار الفاصلة يجعل الفرق أكبر من
        // 0.01 بشعرة.
        const splitCents =
          Math.round(paidCash * 100) +
          Math.round(paidCard * 100) +
          Math.round(paidWallet * 100) +
          Math.round(paidInstapay * 100) +
          Math.round(paidDeferred * 100);

        if (Math.abs(splitCents - Math.round(netTotal * 100)) > 1) {
          throw new Error(
            'مجموع المدفوع بكل وسائل الدفع يجب أن يساوي صافي الفاتورة'
          );
        }

        // تثبيت المكونات على الصافي (،
        // وموسّع في 2.7.0 للوسائل الخمس): السماحية ±0.01 كانت
        // تترك قرشًا وهميًا — مجموع المكونات المحفوظة يختلف عن
        // الصافي المحفوظ بقرش. الآن يُعدَّل الكاش بالفرق فيساوي
        // مجموع المكونات الصافيَ بالضبط، وإن لم يكفِ الكاش وحده
        // للفرق السالب يُخصم من الفيزا ثم المحفظة ثم إنستا باي
        // ثم الآجل بنفس الترتيب، فلا يخرج أي مكوّن سالبًا أبدًا.
        paidCash = Math.round(
          (netTotal - paidCard - paidWallet - paidInstapay -
            paidDeferred) * 100
        ) / 100;

        if (paidCash < 0) {
          paidCard = Math.round(
            (netTotal - paidWallet - paidInstapay - paidDeferred) *
              100
          ) / 100;
          paidCash = 0;

          if (paidCard < 0) {
            paidWallet = Math.round(
              (netTotal - paidInstapay - paidDeferred) * 100
            ) / 100;
            paidCard = 0;

            if (paidWallet < 0) {
              paidInstapay = Math.round(
                (netTotal - paidDeferred) * 100
              ) / 100;
              paidWallet = 0;

              if (paidInstapay < 0) {
                paidDeferred = netTotal;
                paidInstapay = 0;
              }
            }
          }
        }
      }

      if (paidDeferred > 0 && customerId === null) {
        throw new Error('البيع الآجل يتطلب اختيار عميل');
      }

      const result = db.prepare(
        'INSERT INTO sales (total, discount, paid_cash, paid_card, customer_id, deferred_amount, paid_wallet, paid_instapay) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        netTotal, discount, paidCash, paidCard, customerId,
        paidDeferred, paidWallet, paidInstapay
      );

      const saleId = Number(result.lastInsertRowid);

      stampCreatedBy('sales', saleId);

      // لقطة اسم العميل وقت البيع :
      // تُنسخ من جدول العملاء الآن حتى تبقى الفاتورة باسمها
      // التاريخي ولو تغيّر اسم العميل لاحقًا.
      if (customerId !== null) {
        db.prepare(`
          UPDATE sales
          SET customer_name = (
            SELECT name FROM customers WHERE id = ?
          )
          WHERE id = ?
        `).run(customerId, saleId);
      }

      const insertItem = db.prepare(`
       INSERT INTO sale_items (
        sale_id,
        medicine_id,
        medicine_name,
        quantity,
        unit_price,
        line_total,
        unit_cost,
        cost_recorded
        )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insertAllocation = db.prepare(`
       INSERT INTO sale_item_batches (
        sale_item_id,
        batch_id,
        quantity,
        unit_cost
       )
       VALUES (?, ?, ?, ?)
     `);

      // البيع بالشريط: وحدة البند تُختم بتحديث
      // لاحق للإدخال (نمط ختم created_by نفسه) حتى تبقى عبارة
      // إدخال البنود التاريخية كما هي، وتخصيصات الفرط تُسجَّل
      // في جدولها الموازي.
      const setItemUnit = db.prepare(`
       UPDATE sale_items
       SET unit = ?
       WHERE id = ?
     `);

      const insertOpenedAllocation = db.prepare(`
       INSERT INTO sale_item_opened (
        sale_item_id,
        opened_id,
        quantity,
        total_cost,
        strips_per_box,
        tablets_per_strip
       )
       VALUES (?, ?, ?, ?, ?, ?)
     `);

      const updateBatch = db.prepare(`
        UPDATE batches
        SET quantity = quantity - ?
        WHERE id = ? AND quantity >= ?
      `);

      for (const item of details) {
  const itemResult = insertItem.run(
    saleId,
    item.id,
    item.name,
    item.quantity,
    item.unitPrice,
    item.lineTotal,
    item.unitCost,
    1
  );

  const saleItemId = Number(itemResult.lastInsertRowid);

  for (const allocation of item.allocations) {
    const update = updateBatch.run(
      allocation.quantity,
      allocation.batchId,
      allocation.quantity
    );

    if (update.changes !== 1) {
      throw new Error('تعذر تحديث الدفعة');
    }

    insertAllocation.run(
      saleItemId,
      allocation.batchId,
      allocation.quantity,
      allocation.unitCost
    );
  }

  if (item.unit === 1 || item.unit === 2) {
    setItemUnit.run(item.unit, saleItemId);
  }

  for (const openedAllocation of item.openedAllocations || []) {
    insertOpenedAllocation.run(
      saleItemId,
      openedAllocation.openedId,
      openedAllocation.quantity,
      openedAllocation.totalCost,
      openedAllocation.stripsPerBox,
      openedAllocation.tabletsPerStrip != null
        ? openedAllocation.tabletsPerStrip
        : null
    );
  }
}

      // الخزينة تسجل النقد الفعلي الداخل إلى الدرج فقط (paidCash)؛
      // مدفوعات الفيزا والمحفظة وإنستا باي ليست نقد درج فلا
      // تُسجل كحركة خزينة أبدًا .
      if (paidCash > 0) {
        recordCashbox('in', 'sale', saleId, paidCash);
      }

      // سجلات التجاوز يولدها الخادم من أرقام الفاتورة
      // الفعلية داخل معاملتها: خصم يتجاوز حد التنبيه المضبوط
      // وكمية شاذة بمكافئ العلبة، بلا اعتماد على علم واجهة.
      const warnPercent = ownerDiscountWarnPercent();
      if (
        warnPercent > 0 &&
        discountCents > 0 &&
        subtotalCents > 0 &&
        discountCents * 100 >
          subtotalCents * warnPercent
      ) {
        const actualDiscountPercent =
          Math.round(discountCents / subtotalCents * 1000) / 10;
        logAudit(
          'sale_override_discount', 'sales', saleId,
          'خصم كبير تجاوز حد التنبيه (' +
            warnPercent + '٪): ' + discount +
            ' جنيه (' + actualDiscountPercent + '٪) في فاتورة ' +
            saleId
        );
      }
      for (const override of abnormalQuantityOverrides) {
        const parts = [];
        if (override.boxQuantity > 0) {
          parts.push(override.boxQuantity + ' علبة');
        }
        if (override.stripQuantity > 0) {
          parts.push(override.stripQuantity + ' شريط');
        }
        if (override.tabletQuantity > 0) {
          parts.push(override.tabletQuantity + ' برشامة');
        }
        logAudit(
          'sale_override_quantity', 'sales', saleId,
          'كمية شاذة في فاتورة ' + saleId + ': ' +
            parts.join(' + ') + ' من «' +
            override.medicineName + '» (مكافئ ' +
            Math.round(override.boxEquivalent * 100) / 100 +
            ' علبة)'
        );
      }

      // sale_create يبين وسائل الدفع والعميل والآجل بأرقامها
      // الفعلية، فبيع فيزا أو آجل لا يختفي خلف إجمالي وحده.
      const paymentParts = [];
      if (paidCash > 0) paymentParts.push('كاش ' + paidCash);
      if (paidCard > 0) paymentParts.push('فيزا/كارت ' + paidCard);
      if (paidWallet > 0) {
        paymentParts.push('محفظة إلكترونية ' + paidWallet);
      }
      if (paidInstapay > 0) {
        paymentParts.push('إنستا باي ' + paidInstapay);
      }
      if (paidDeferred > 0) paymentParts.push('آجل ' + paidDeferred);
      logAudit(
        'sale_create',
        'sales',
        saleId,
        'فاتورة بيع بإجمالي ' + netTotal +
          (discount > 0
            ? ' (قبل الخصم ' + subtotal + ' — خصم ' + discount + ')'
            : '') +
          ' — الدفع: ' +
          (paymentParts.length ? paymentParts.join('، ') : 'بلا دفع') +
          ' — العميل: ' +
          (saleCustomer
            ? saleCustomer.name + ' (رقم ' + saleCustomer.id + ')'
            : 'بدون عميل') +
          ' — الآجل: ' + paidDeferred
      );

      if (belowCostLines.length > 0) {
        logAudit(
          'sale_below_cost', 'sales', saleId,
          'بيع أقل من التكلفة بموافقة المالك في فاتورة ' +
            saleId + ': ' + belowCostLines.map((line) =>
              '«' + line.name + '» × ' + line.quantity +
              ' صافي ' + line.net.toFixed(2) +
              ' وتكلفة ' + line.cost.toFixed(2)
            ).join('، ')
        );
      }

      return {
        saleId,
        total: netTotal,
        subtotal,
        discount,
        paidCash,
        paidCard,
        paidWallet,
        paidInstapay,
        paidDeferred,
        customerId
      };
    });

    // ترجمة خطأ امتلاء القرص: معاملة البيع ذرية
    // فتفشل كلها ولا يُحفظ نصف بيع، لكن خطأ SQLite الخام
    // (SQLITE_FULL: database or disk is full) كان يصل إلى الواجهة
    // كما هو وتعرضه للمستخدم؛ هنا يُترجم لرسالة عربية واضحة.
    try {
      return executeDurableAttempt(
        saleAttempt, () => completeSale()
      );
    } catch (error) {
      if (isDiskFullError(error)) {
        throw new Error(diskFullUserMessage());
      }

      throw error;
    }
});

// منع تنفيذ مرتجع البيع نفسه مرتين: الواجهة ترسل
// مفتاح محاولة واحدًا لكل تأكيد، فإعادة إرسال الطلب نفسه
// (نقرة مزدوجة/إعادة IPC) تعيد نتيجة المرتجع الأول ولا
// تخرج فلوسًا ثانية. مرتجع جزئي جديد لاحقًا بمفتاح جديد
// يبقى مسموحًا كالمعتاد. الذاكرة قصيرة العمر ومحدودة الحجم.

// وسيلة رد المرتجع الافتراضية (موافقة المالك،
// نفس وسيلة دفع الفاتورة الأصلية، والكاشير يقدر
// يغيرها لو الرد الفعلي بوسيلة تانية. المختلط: الوسيلة
// الأكبر مبلغًا في الدفع الأصلي (وعند التساوي أولها بترتيب
// كاش/فيزا/محفظة/إنستا باي). فاتورة آجلة بالكامل أو قديمة
// بلا تقسيم دفع: كاش، لأن وسيلة سداد الدين غير محفوظة على
// الفاتورة والكاش هو الرد العملي المعتاد.
const REFUND_METHOD_LABELS = {
  cash: 'كاش',
  card: 'فيزا/كارت',
  wallet: 'محفظة إلكترونية',
  instapay: 'إنستا باي'
};

function originalPaymentMethod(saleRow) {
  if (!saleRow) return 'cash';
  const amounts = [
    ['cash', saleRow.paid_cash],
    ['card', saleRow.paid_card],
    ['wallet', saleRow.paid_wallet],
    ['instapay', saleRow.paid_instapay]
  ];
  let best = 'cash';
  let bestAmount = 0;
  for (const [method, amount] of amounts) {
    const value = Number(amount) || 0;
    if (value > bestAmount) {
      best = method;
      bestAmount = value;
    }
  }
  return best;
}

const completedSaleReturnRequests = new Map();

function handleSaleReturn(data, previewOnly) {
  const returnActor = requirePermission('sales:return');
  assertWritable();

  if (
    !data ||
    !Number.isInteger(data.saleId) ||
    data.saleId < 1 ||
    !Array.isArray(data.items) ||
    data.items.length === 0
  ) {
    throw new Error('بيانات المرتجع غير صحيحة');
  }

  // سبب المرتجع إلزامي عند خروج نقد من الدرج
  // كان السبب يُحفظ
  // فارغًا بصمت (trim || null بلا رفض) فتخرج مرتجعات
  // نقدية بلا أي تفسير، بعكس تسوية الجرد التي تشترط السبب
  // عند أي فرق. الفاتورة التي دُفعت كاشًا (أو بلا تقسيم
  // محفوظ = كاش كامل) مرتجعها نقدي فيُشترط سببه هنا قبل
  // بدء المعاملة؛ فاتورة آجلة/فيزا بالكامل لا نقد فيها
  // فلا يُشترط.
  const returnReason = typeof data.reason === 'string'
    ? data.reason.trim()
    : '';

  if (returnReason.length > 500) {
    throw new Error('سبب المرتجع أطول من اللازم (500 حرف كحد أقصى)');
  }

  if (data.items.length > 1000) {
    throw new Error('عدد أصناف المرتجع أكبر من الحد المعقول (1000)');
  }

  // وسيلة رد الفائض فوق الدين (قرار المالك،
  // ما تجاوز دين العميل يُصرف له بوسيلة يختارها
  // الكاشير — كاش/فيزا/محفظة/إنستا باي — فتتسجل وتدخل
  // تقفيل وسيلتها؛ الكاش وحده يمس الدرج. غيابها يعني كاش
  // (سلوك ما قبل هذا الإصدار)، وقيمة غريبة تُرفض.
  // غياب الاختيار يعني الافتراضي: وسيلة دفع الفاتورة
  // الأصلية نفسها (لا كاش دائمًا) — فمرتجع فاتورة فيزا
  // يرد على الفيزا ما لم يغير الكاشير الوسيلة صراحة.
  const originalMethodRow = db.prepare(
    'SELECT paid_cash, paid_card, paid_wallet, paid_instapay ' +
    'FROM sales WHERE id = ?'
  ).get(data.saleId);
  const defaultExcessRefundMethod =
    originalPaymentMethod(originalMethodRow);
  const excessRefundMethod =
    data.excessRefundMethod === undefined ||
    data.excessRefundMethod === null ||
    data.excessRefundMethod === ''
      ? defaultExcessRefundMethod
      : data.excessRefundMethod;

  if (!isPaymentMethod(excessRefundMethod)) {
    throw new Error(
      'وسيلة رد المرتجع غير صحيحة؛ اختر كاش أو فيزا/كارت ' +
      'أو محفظة إلكترونية أو إنستا باي'
    );
  }

  const requestKey = previewOnly ? null : attemptKeyOf(data);
  const requestFingerprint = requestKey
    ? stableAttemptStringify({
        scope: 'sale_return',
        saleId: data.saleId,
        items: canonicalAttemptPayload(
          'sale_return', { items: data.items }
        ).items,
        reason: returnReason,
        excessRefundMethod
      })
    : null;

  if (requestKey) {
    const now = Date.now();
    for (const [key, entry] of completedSaleReturnRequests) {
      if (now - entry.at > 10 * 60 * 1000) {
        completedSaleReturnRequests.delete(key);
      }
    }

    const previous = completedSaleReturnRequests.get(requestKey);
    if (previous) {
      if (!attemptFingerprintsMatch(
        previous.fingerprint, requestFingerprint
      )) {
        throw new Error(
          'مفتاح محاولة المرتجع مستخدم لطلب مختلف؛ أعد فتح المرتجع وحاول من جديد'
        );
      }
      return JSON.parse(JSON.stringify(previous.result));
    }
    const durable = durableAttemptLookup(
      requestKey, requestFingerprint, 'sale_return'
    );
    if (durable) {
      return durable;
    }
  }

  const salePaymentRow = db.prepare(
    'SELECT paid_cash FROM sales WHERE id = ?'
  ).get(data.saleId);

  if (
    salePaymentRow &&
    (salePaymentRow.paid_cash === null ||
      salePaymentRow.paid_cash > 0) &&
    !returnReason
  ) {
    throw new Error(
      'سبب المرتجع مطلوب لأن هذا المرتجع يُخرج نقدًا من ' +
      'الدرج؛ اكتب سببًا واضحًا (مثال: العميل غيّر رأيه، ' +
      'صنف خاطئ) ثم أعد المحاولة'
    );
  }

  const completeReturn = db.transaction(() => {
    const sale = db.prepare(
      'SELECT id, total, customer_id, deferred_amount FROM sales WHERE id = ?'
    ).get(data.saleId);

    if (!sale) {
      throw new Error('فاتورة البيع غير موجودة');
    }

    // الاسترداد النقدي يُحسب بمعامل خصم الفاتورة
    // الأصلية — ما دفعه العميل فعلًا عن كل صنف هو قيمته مضروبة
    // في (صافي الفاتورة / مجموع بنودها) — فلا يُسترد أكثر مما
    // دُفع. الكميات والتكلفة تُعاد كما هي دون تغيير؛ المعامل
    // يخص النقد المسترد فقط، وبسقف إجمالي لا يتجاوز صافي
    // الفاتورة مطروحًا منه ما استُرد لها سابقًا.
    const itemsSubtotal = db.prepare(`
      SELECT COALESCE(SUM(line_total), 0) AS subtotal
      FROM sale_items
      WHERE sale_id = ?
    `).get(data.saleId).subtotal;

    const previouslyRefunded = db.prepare(`
      SELECT COALESCE(SUM(total_refund), 0) AS refunded
      FROM sale_returns
      WHERE sale_id = ?
    `).get(data.saleId).refunded;

    // إجمالي قيمة ما سبق إرجاعه قبل الخصم (كمية × سعر البند
    // المحفوظ): أساس التقريب التراكمي أدناه، حتى يمتص آخر
    // بند باقي تقريب البنود السابقة ويغلق إرجاع الفاتورة
    // كلها على صافي المدفوع بالضبط لا ينقص قرشًا.
    const previouslyReturnedGross = db.prepare(`
      SELECT COALESCE(SUM(sri.quantity * sri.unit_price), 0)
        AS gross
      FROM sale_return_items sri
      JOIN sale_returns sr ON sr.id = sri.sale_return_id
      WHERE sr.sale_id = ?
    `).get(data.saleId).gross;

    const discountFactor = itemsSubtotal > 0
      ? sale.total / itemsSubtotal
      : 1;

    // حساب بقروش صحيحة (دفعة محاكاة منطق 3 سنوات): تقريب
    // Math.round(قيمة × معامل) بالفاصلة العائمة ينحرف قرشًا
    // كاملًا عن الحساب العشري الدقيق كلما وقع الناتج الدقيق
    // على نصف قرش تمامًا (التمثيل الثنائي يقع أدنى منه بشعرة
    // فيُقرَّب لأسفل) — رُصد في المحاكاة: بنود مرتجعات قلّ
    // استردادها قرشًا، وقروش تنقلت بين الفيزا والآجل فأفسدت
    // أرصدة عملاء بالقرش. لذلك تُحسب القيم المضروبة في المعامل
    // ونسب التقسيم التراكمية بعدّ قروش صحيح دقيق:
    // round_half_up(a × b / c) = floor((2ab + c) / 2c) بأعداد
    // صحيحة لا كسور فيها. حد الأمان: الصافي ومجموع البنود حتى
    // 50,000,000 قرش (500 ألف جنيه) يبقى معه 2ab أدنى من 2^53
    // بهامش مريح فتظل العملية دقيقة تمامًا؛ ما فوقه (فاتورة
    // تتجاوز نصف مليون جنيه — خارج واقع صيدلية) يسلك مسار
    // الفاصلة العائمة الأصلي كما هو.
    const CENTS_SAFE_LIMIT = 50000000;
    const netCentsTotal = Math.round(sale.total * 100);
    const subtotalCentsTotal = Math.round(itemsSubtotal * 100);
    const useCentsMath =
      netCentsTotal >= 0 &&
      netCentsTotal <= CENTS_SAFE_LIMIT &&
      subtotalCentsTotal <= CENTS_SAFE_LIMIT;

    // النصيب التراكمي الدقيق لوسيلة دفع من مبلغ مسترد تراكمي:
    // round_half_up(تراكمي × نصيب الوسيلة الأصلي / صافي الفاتورة)
    // كله بالقروش الصحيحة.
    const shareCumulativeCents = (cumCents, partCents) => {
      if (netCentsTotal <= 0 || partCents <= 0 || cumCents <= 0) {
        return 0;
      }

      return Math.floor(
        (2 * cumCents * partCents + netCentsTotal) /
          (2 * netCentsTotal)
      );
    };

    let refundAllowance = Math.max(
      0,
      Math.round((sale.total - previouslyRefunded) * 100) / 100
    );

    // حالة التقريب التراكمي: قيمة المرتجع قبل الخصم حتى
    // الآن (سابق + بنود هذا الطلب) وما استُرد فعليًا حتى
    // الآن؛ نصيب كل بند هو فرق الهدف التراكمي المقرب،
    // فيتوزع باقي التقريب على البنود ولا يضيع قرش عند
    // إرجاع الكل، ولا يتجاوز جزئيٌّ هدفه التراكمي.
    let cumulativeGrossCents = Math.max(
      0, Math.round(previouslyReturnedGross * 100)
    );
    let cumulativeRefundedCents = Math.max(
      0, Math.round(previouslyRefunded * 100)
    );
    let cumulativeGross = Math.max(0, previouslyReturnedGross);
    let cumulativeRefunded = Math.max(0, previouslyRefunded);

    const returnedIds = new Set();
    let totalRefund = 0;
    // بنود المرتجع بقيمها المستردة الفعلية بندًا بندًا (بعد
    // معامل الخصم والسقف) لتُبنى منها مطبوعة المرتجع في الواجهة
    // من بيانات الخادم لا من تقدير محلي .
    const returnedItems = [];

    const returnRecord = db.prepare(`
      INSERT INTO sale_returns (sale_id, reason)
      VALUES (?, ?)
    `).run(
      data.saleId,
      typeof data.reason === 'string'
        ? data.reason.trim() || null
        : null
    );

    const returnId = Number(returnRecord.lastInsertRowid);

    const getSaleItem = db.prepare(`
      SELECT *
      FROM sale_items
      WHERE id = ? AND sale_id = ?
    `);

    // تخصيصات مكررة لنفس الدفعة داخل بند واحد (علبة امتدت
    // على دفعات فرط جزئية فعادت الدفعة نفسها في العلبة
    // التالية) تُجمَع أولًا: المرتجعات السابقة تُخصم مرة
    // واحدة من مجموع الدفعة، لا من كل صف على حدة — وإلا
    // استحال مرتجع العلبة الثانية ولو كانت شرائطها باقية.
    const getAllocations = db.prepare(`
      SELECT
        MIN(sib.id) AS id,
        sib.batch_id,
        SUM(sib.quantity) AS quantity,
        CASE WHEN COUNT(*) = 1 THEN MIN(sib.unit_cost)
          ELSE SUM(sib.quantity * sib.unit_cost) /
            SUM(sib.quantity) END AS unit_cost,
        SUM(sib.quantity) - COALESCE((
          SELECT SUM(srib.quantity)
          FROM sale_return_item_batches srib
          JOIN sale_return_items sri
            ON sri.id = srib.sale_return_item_id
          WHERE sri.sale_item_id = MAX(sib.sale_item_id)
            AND srib.batch_id = sib.batch_id
        ), 0) AS remaining_quantity
      FROM sale_item_batches sib
      WHERE sib.sale_item_id = ?
      GROUP BY sib.batch_id
      ORDER BY MIN(sib.id) ASC
    `);

    // البيع بالشريط: تخصيصات الفرط لبند البيع
    // مع متبقيها وتكلفة ما سبق إرجاعه منها، بموازاة تخصيصات
    // التشغيلات تمامًا — مرتجع بند الشريط يعيد شرائطه إلى
    // الدفعات نفسها التي خرجت منها.
    const getOpenedAllocations = db.prepare(`
      SELECT
        MIN(sio.id) AS id,
        sio.opened_id,
        SUM(sio.quantity) AS quantity,
        SUM(sio.total_cost) AS total_cost,
        MIN(sio.strips_per_box) AS strips_per_box,
        MIN(sio.tablets_per_strip) AS tablets_per_strip,
        SUM(sio.quantity) - COALESCE((
          SELECT SUM(srio.quantity)
          FROM sale_return_item_opened srio
          JOIN sale_return_items sri
            ON sri.id = srio.sale_return_item_id
          WHERE sri.sale_item_id = MAX(sio.sale_item_id)
            AND srio.opened_id = sio.opened_id
        ), 0) AS remaining_quantity,
        COALESCE((
          SELECT SUM(srio.total_cost)
          FROM sale_return_item_opened srio
          JOIN sale_return_items sri
            ON sri.id = srio.sale_return_item_id
          WHERE sri.sale_item_id = MAX(sio.sale_item_id)
            AND srio.opened_id = sio.opened_id
        ), 0) AS returned_cost
      FROM sale_item_opened sio
      WHERE sio.sale_item_id = ?
      GROUP BY sio.opened_id
      ORDER BY MIN(sio.id) ASC
    `);

    const insertReturnItem = db.prepare(`
      INSERT INTO sale_return_items (
        sale_return_id,
        sale_item_id,
        quantity,
        unit_price,
        line_total
      )
      VALUES (?, ?, ?, ?, ?)
    `);

    const insertReturnBatch = db.prepare(`
      INSERT INTO sale_return_item_batches (
        sale_return_item_id,
        batch_id,
        quantity,
        unit_cost
      )
      VALUES (?, ?, ?, ?)
    `);

    const insertReturnOpened = db.prepare(`
      INSERT INTO sale_return_item_opened (
        sale_return_item_id,
        opened_id,
        quantity,
        total_cost
      )
      VALUES (?, ?, ?, ?)
    `);

    const updateBatch = db.prepare(`
      UPDATE batches
      SET quantity = quantity + ?
      WHERE id = ?
    `);

    // استعادة دفعة الفرط بسقف على العدد والقيمة معًا
    // صياغة التسوية في 2.8.1 بقرار المالك): حتى 2.6.0 كانت
    // الاستعادة تضيف للمتبقي بلا قصر على إجمالي الدفعة
    // وتخصم من التكلفة الخارجة بلا حد أدنى؛ جرد يرفع رصيد
    // دفعة ثم مرتجع قديم لها (نفس الشرائط دخلت الحساب من
    // بابين: الجرد والمرتجع) كان قد يجعل المتبقي أكبر من
    // إجمالي الدفعة وتكلفتها سالبة فتتلوث قيمة المخزون
    // وتكلفة ما يخرج منها لاحقًا. الآن تُقصر الاستعادة
    // عددًا على strips_total (شرائط أو برشامات بوحدة الدفعة)
    // وقيمةً بتصفير التكلفة الخارجة عند الصفر كحد أدنى،
    // فالزيادة لا تُضاف مخزونًا وهميًا، وأي فائض يُسوّى
    // صراحة داخل نفس المعاملة ويُدوَّن بالعدد ووحدته
    // والقيمة بالجنيه في تفاصيل تدقيق المرتجع فقط
    // (lotSettlementNotes) — بلا أي ظهور في الرئيسية بقرار
    // المالك. المرتجع الشرعي لا يضرب السقف أبدًا لأن كل
    // شريط يعود للدفعة التي خرج منها.
    const getOpenedLotState = db.prepare(`
      SELECT strips_total, strips_remaining, cost_out_cents,
        tablets_per_strip
      FROM opened_stock
      WHERE id = ?
    `);

    const applyOpenedRestore = db.prepare(`
      UPDATE opened_stock
      SET strips_remaining = ?, cost_out_cents = ?
      WHERE id = ?
    `);

    const lotSettlementNotes = [];

    const restoreOpenedLotCapped = (
      openedId,
      addQuantity,
      costCents
    ) => {
      const lot = getOpenedLotState.get(openedId);

      if (!lot) {
        return false;
      }

      const wantedRemaining = lot.strips_remaining + addQuantity;
      const newRemaining = Math.min(
        lot.strips_total,
        wantedRemaining
      );
      const wantedCostOut = lot.cost_out_cents - costCents;
      const newCostOut = Math.max(0, wantedCostOut);

      if (
        newRemaining !== wantedRemaining ||
        newCostOut !== wantedCostOut
      ) {
        // التسوية بالعدد ووحدته والقيمة بالجنيه
        // حتى هذا الإصدار كانت تُدوَّن كمية بلا وحدة
        // (شريط أم برشامة؟) وتكلفة بالقروش، فلا يقرأها المالك
        // بوضوح عند فتح سجل العمليات.
        const excessQuantity = wantedRemaining - newRemaining;
        const excessValueCents =
          wantedCostOut < 0 ? -wantedCostOut : 0;
        const lotUnitName = lot.tablets_per_strip
          ? 'برشامة'
          : 'شريط';

        lotSettlementNotes.push(
          'تسوية فائض استعادة دفعة فرط رقم ' + openedId +
          ': كمية زائدة ' + excessQuantity + ' ' + lotUnitName +
          ' لم تُضف للمخزون، وقيمة زائدة ' +
          (excessValueCents / 100).toFixed(2) + ' جنيه'
        );
      }

      applyOpenedRestore.run(newRemaining, newCostOut, openedId);

      return true;
    };

    for (const item of data.items) {
      if (
        !item ||
        !Number.isInteger(item.saleItemId) ||
        item.saleItemId < 1 ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        returnedIds.has(item.saleItemId)
      ) {
        throw new Error('بيانات صنف المرتجع غير صحيحة أو مكررة');
      }

      returnedIds.add(item.saleItemId);

      const saleItem = getSaleItem.get(
        item.saleItemId,
        data.saleId
      );

      if (!saleItem) {
        throw new Error('الصنف غير موجود في فاتورة البيع');
      }

      const allocations = getAllocations.all(saleItem.id);

      // البيع بالشريط: بند الشريط تخصيصاته
      // كلها على دفعات الفرط، وبند العلبة تخصيصاته على
      // التشغيلات وقد يكملها فرط (علب غُطيت بشرائط مفتوحة عند
      // نفاد المقفلة) — سلامة البند تُفحص بمجموع مصدريه معًا
      // بوحدة البند نفسه، ولقطة عدد الشرائط المحفوظة على
      // التخصيص هي مرجع التحويل لا تعريف الدواء الحالي.
      const openedAllocations = getOpenedAllocations.all(saleItem.id);
      const isStripLine = saleItem.unit === 1;
      const isTabletLine = saleItem.unit === 2;

      const batchAllocated = allocations.reduce(
        (sum, a) => sum + a.quantity, 0
      );
      // البيع بالبرشامة: كميات التخصيصات
      // محفوظة بوحدة دفعتها الأصلية (شرائط لدفعات الشرائط،
      // برشامات لدفعات البرشامات). تخصيصات بند واحد متجانسة
      // دائمًا (بيع واحد في لحظة واحدة)، والفحص يكون على
      // المجاميع بوحدة الدفعة — لا على كل تخصيص منفردًا —
      // لأن شريطًا أو علبة قد يمتد بيعُه على دفعتين فلا يكون
      // نصيب الدفعة الواحدة عددًا كاملًا من وحدة البند.
      const allocTps = a => a.tablets_per_strip || 1;
      const openedTps = openedAllocations.length > 0
        ? allocTps(openedAllocations[0])
        : 1;
      const openedAllocatedNative = openedAllocations.reduce(
        (sum, a) => sum + a.quantity, 0
      );
      const openedRemainingNative = openedAllocations.reduce(
        (sum, a) => sum + a.remaining_quantity, 0
      );
      const openedStripsPerBox = openedAllocations.length > 0
        ? openedAllocations[0].strips_per_box
        : null;

      let allocationsComplete;

      if (isTabletLine) {
        allocationsComplete =
          openedAllocations.length > 0 &&
          batchAllocated === 0 &&
          openedAllocations.every(a => a.tablets_per_strip) &&
          openedAllocatedNative === saleItem.quantity;
      } else if (isStripLine) {
        allocationsComplete =
          openedAllocations.length > 0 &&
          batchAllocated === 0 &&
          openedAllocations.every(
            a => allocTps(a) === openedTps
          ) &&
          openedAllocatedNative === saleItem.quantity * openedTps;
      } else {
        allocationsComplete =
          (allocations.length > 0 || openedAllocations.length > 0) &&
          openedAllocations.every(
            a => allocTps(a) === openedTps
          ) &&
          openedAllocatedNative %
            ((openedStripsPerBox || 1) * openedTps) === 0 &&
          batchAllocated +
            (openedStripsPerBox
              ? openedAllocatedNative /
                (openedStripsPerBox * openedTps)
              : 0) === saleItem.quantity;
      }

      if (!allocationsComplete) {
        throw new Error(
          isStripLine || isTabletLine
            ? 'لا يمكن إرجاع هذا الصنف لعدم وجود بيانات الرصيد المفتوح الأصلية'
            : 'لا يمكن إرجاع هذا الصنف لعدم وجود بيانات التشغيلات الأصلية'
        );
      }

      const batchAvailable = allocations.reduce(
        (sum, a) => sum + a.remaining_quantity,
        0
      );
      const available = isTabletLine
        ? openedRemainingNative
        : isStripLine
          ? Math.floor(openedRemainingNative / openedTps)
          : batchAvailable +
            (openedStripsPerBox
              ? Math.floor(
                  openedRemainingNative /
                    (openedStripsPerBox * openedTps)
                )
              : 0);

      if (item.quantity > available) {
        throw new Error(
         ` الكمية المرتجعة أكبر من الكمية المتبقية من ${saleItem.medicine_name}`
        );
      }

      // قيمة الصنف المسترد نقدًا: الهدف التراكمي المقرب
      // لقيمة كل ما أُرجع حتى هذا البند بمعامل الخصم، مطروحًا
      // منه ما استُرد فعليًا قبلًا — لا تقريب كل بند وحده،
      // فبنود 1+2+7.50 بخصم 0.50 كانت ترجع 9.99 لا 10.
      // التقريب بعدّ قروش صحيح (انظر تعريف useCentsMath أعلاه)
      // وبسقف المتبقي من صافي الفاتورة، فلا يتجاوز جزئيٌّ
      // المدفوع ولا ينقص الكامل عنه.
      const grossLineTotal = item.quantity * saleItem.unit_price;
      let factoredLineTotal;

      if (useCentsMath && subtotalCentsTotal > 0) {
        const grossCents = Math.round(grossLineTotal * 100);
        cumulativeGrossCents = Math.min(
          subtotalCentsTotal,
          cumulativeGrossCents + grossCents
        );
        const cumulativeTargetCents = Math.floor(
          (2 * cumulativeGrossCents * netCentsTotal +
            subtotalCentsTotal) /
            (2 * subtotalCentsTotal)
        );
        factoredLineTotal = Math.max(
          0,
          cumulativeTargetCents - cumulativeRefundedCents
        ) / 100;
      } else {
        cumulativeGross = Math.min(
          itemsSubtotal, cumulativeGross + grossLineTotal
        );
        const cumulativeTarget =
          Math.round(cumulativeGross * discountFactor * 100) / 100;
        factoredLineTotal = Math.max(
          0,
          Math.round(
            (cumulativeTarget - cumulativeRefunded) * 100
          ) / 100
        );
      }
      const lineTotal = Math.max(
        0,
        Math.min(factoredLineTotal, refundAllowance)
      );

      cumulativeRefundedCents += Math.round(lineTotal * 100);
      cumulativeRefunded =
        Math.round((cumulativeRefunded + lineTotal) * 100) / 100;
      refundAllowance =
        Math.round((refundAllowance - lineTotal) * 100) / 100;

      returnedItems.push({
        medicine_name: saleItem.medicine_name,
        quantity: item.quantity,
        unit_price: saleItem.unit_price,
        line_total: lineTotal,
        unit: isTabletLine
          ? 'tablet'
          : isStripLine
            ? 'strip'
            : 'box'
      });

      const returnItemResult = insertReturnItem.run(
        returnId,
        saleItem.id,
        item.quantity,
        saleItem.unit_price,
        lineTotal
      );

      const returnItemId = Number(
        returnItemResult.lastInsertRowid
      );

      let remaining = item.quantity;

      for (const allocation of allocations) {
        if (remaining === 0) break;

        const canReturn = Math.min(
          allocation.remaining_quantity,
          remaining
        );

        if (canReturn <= 0) continue;

        const update = updateBatch.run(
          canReturn,
          allocation.batch_id
        );

        if (update.changes !== 1) {
          throw new Error('تعذر إعادة الكمية للمخزون');
        }insertReturnBatch.run(
          returnItemId,
          allocation.batch_id,
          canReturn,
          allocation.unit_cost
        );

        remaining -= canReturn;
      }

      // إعادة كميات الفرط إلى دفعاتها (الإصدار 2.0.0، وبوحدة
      // الدفعة الأصلية ): بند البرشامة يُرجع برشاماته
      // كما هي، وبند الشريط يُرجع شرائطه × برشامات الشريط،
      // وحصة بند العلبة الفرطية تُرجع × شرائط العلبة ×
      // برشامات الشريط — والتوزيع على التخصيصات بوحدة الدفعة
      // فيعبر حدود الدفعات كما خرج البيع تمامًا (شريط أو علبة
      // امتد على دفعتين يعود عليهما معًا). تكلفة الجزء
      // المرتجع من كل تخصيص تُحسب تراكميًا بعدّ قروش صحيح على
      // تكلفة التخصيص الكلية فتغلق عند إرجاعه كله على تكلفته
      // بالضبط، وتُخصم من تكلفة الدفعة الخارجة (cost_out_cents)
      // بقدرها.
      let remainingNative = isTabletLine
        ? item.quantity
        : isStripLine
          ? item.quantity * openedTps
          : openedAllocations.length > 0
            ? remaining * (openedStripsPerBox || 1) * openedTps
            : 0;

      for (const allocation of openedAllocations) {
        if (remainingNative === 0) break;

        const returnStrips = Math.min(
          allocation.remaining_quantity,
          remainingNative
        );

        if (returnStrips <= 0) continue;

        const returnedBefore =
          allocation.quantity - allocation.remaining_quantity;
        const allocationCostCents = Math.round(
          allocation.total_cost * 100
        );
        const returnedCostBeforeCents = Math.round(
          allocation.returned_cost * 100
        );
        const cumulativeAfterCents = Math.floor(
          (2 * (returnedBefore + returnStrips) *
            allocationCostCents + allocation.quantity) /
            (2 * allocation.quantity)
        );
        const returnCostCents =
          cumulativeAfterCents - returnedCostBeforeCents;

        const restored = restoreOpenedLotCapped(
          allocation.opened_id,
          returnStrips,
          returnCostCents
        );

        if (!restored) {
          throw new Error('تعذر إعادة الكمية للمخزون');
        }

        insertReturnOpened.run(
          returnItemId,
          allocation.opened_id,
          returnStrips,
          returnCostCents / 100
        );

        remainingNative -= returnStrips;
      }

      if (remainingNative !== 0) {
        throw new Error('تعذر توزيع كمية المرتجع على التشغيلات');
      }

      remaining = 0;

      totalRefund += lineTotal;
    }

    // إجمالي الاسترداد يُقرَّب لخانتين قبل التقسيم والحفظ
    // (دفعة محاكاة منطق 3 سنوات): جمعه بالفاصلة العائمة من
    // بنود مقربة كان يخزن كسورًا أدق من القرش (مثل
    // في 134 من 2905 مرتجعًا بالمحاكاة،
    // فيختلف المخزون عن مجموع أجزائه المقربة ويتسرب الغبار
    // إلى مجاميع التقارير والخزينة.
    totalRefund = Math.round(totalRefund * 100) / 100;

    // مرتجعات الوردية بلا حد مبلغ
    // المالك، عكس حد من 2.6.0): البائع يرجّع
    // بأي مبلغ بلا سقف ولا خطوة موافقة حتى لا يتعطل الكاونتر،
    // ورقابة المالك مراجعة لاحقة: كل مرتجع منسوب لمنفّذه
    // (created_by) ومدقّق، ويظهر مجمّعًا في ملخص ورديته وفي
    // سجل الفواتير. فلا فحص مبلغ هنا إطلاقًا لأي دور.

    // تقسيم الاسترداد على وسائل دفع الفاتورة الأصلية
    // الإصلاحات النهائية، وموسّع في 2.7.0 للمحفظة وإنستا
    // باي): الاسترداد الكلي (totalRefund بمعامل الخصم وسقفه
    // كما هو) يُقسَّم تناسبيًا على نسب وسائل الدفع الخمس في
    // الفاتورة الأصلية — فما دُفع بالفيزا أو المحفظة أو
    // إنستا باي يعود على وسيلته ولا يخرج من الدرج، وما دُفع
    // كاشًا يخرج نقدًا، ونصيب الآجل يخفض دين العميل. التقريب
    // تراكمي على مستوى الفاتورة لكل وسيلة غير نقدية، والكاش
    // هو الباقي، فيساوي مجموع الأجزاء الخمسة الاستردادَ
    // الكلي بالضبط.
    // نصيب الآجل لا يُحتسب كله تخفيض دين: إن كان العميل قد سدد
    // دينه كله أو بعضه قبل المرتجع، فالتخفيض محدود بالدين
    // القائم الآن، والفائض فوقه يتحول نقدًا يخرج من الدرج —
    // وإلا صار رصيد العميل سالبًا بقيمة لم يأخذها نقدًا أبدًا.
    const salePayment = db.prepare(
      'SELECT discount, paid_cash, paid_card, paid_wallet, paid_instapay FROM sales WHERE id = ?'
    ).get(data.saleId);

    const netTotal = sale.total;

    // فواتير ما قبل تقسيم الدفع paid_cash فيها NULL وباقي
    // المكونات صفر، فتخرج أنصبة الوسائل غير النقدية كلها
    // صفرًا ويكون الاسترداد كله نقدًا كما كان دائمًا.

    let cardRefund = 0;
    let walletRefund = 0;
    let instapayRefund = 0;
    let deferredGross = 0;
    let cashPart = 0;
    // قيمة الآجل بالقروش حين يُستخدم مسار القروش الصحيحة،
    // حتى يُطبَّق سقف الدين أدناه بالقروش دون عودة للفاصلة.
    let deferredGrossCents = null;

    if (useCentsMath) {
      // التقسيم التراكمي بعدّ قروش صحيح (دفعة محاكاة منطق
      // 3 سنوات): بصيغة الفاصلة العائمة كان النصيب التراكمي
      // للفيزا/الآجل ينحرف قرشًا عند وقوع الناتج الدقيق على
      // نصف قرش، فتتنقل قروش بين الوسائل وتختل أرصدة العملاء
      // والدرج بالقرش عبر مرتجعات متكررة.
      const previouslyCents = Math.round(previouslyRefunded * 100);
      const totalRefundCents = Math.round(totalRefund * 100);
      const cardCentsTotal =
        Math.round((salePayment.paid_card || 0) * 100);
      const walletCentsTotal =
        Math.round((salePayment.paid_wallet || 0) * 100);
      const instapayCentsTotal =
        Math.round((salePayment.paid_instapay || 0) * 100);
      const deferredCentsTotal =
        Math.round((sale.deferred_amount || 0) * 100);

      let cardRefundCents =
        shareCumulativeCents(
          previouslyCents + totalRefundCents, cardCentsTotal
        ) -
        shareCumulativeCents(previouslyCents, cardCentsTotal);

      let walletRefundCents =
        shareCumulativeCents(
          previouslyCents + totalRefundCents, walletCentsTotal
        ) -
        shareCumulativeCents(previouslyCents, walletCentsTotal);

      let instapayRefundCents =
        shareCumulativeCents(
          previouslyCents + totalRefundCents, instapayCentsTotal
        ) -
        shareCumulativeCents(previouslyCents, instapayCentsTotal);

      let deferredGrossCentsCalc =
        shareCumulativeCents(
          previouslyCents + totalRefundCents, deferredCentsTotal
        ) -
        shareCumulativeCents(previouslyCents, deferredCentsTotal);

      let cashPartCents =
        totalRefundCents - cardRefundCents - walletRefundCents -
        instapayRefundCents - deferredGrossCentsCalc;

      // حماية من كسور قرش سالبة في الحالات الحدّية: الفرق
      // يُمتص من الفيزا ثم المحفظة ثم إنستا باي ثم الآجل حتى
      // لا يخرج أي جزء سالبًا.
      if (cashPartCents < 0) {
        cardRefundCents = Math.max(
          0, cardRefundCents + cashPartCents
        );
        cashPartCents =
          totalRefundCents - cardRefundCents - walletRefundCents -
          instapayRefundCents - deferredGrossCentsCalc;

        if (cashPartCents < 0) {
          walletRefundCents = Math.max(
            0, walletRefundCents + cashPartCents
          );
          cashPartCents =
            totalRefundCents - cardRefundCents - walletRefundCents -
            instapayRefundCents - deferredGrossCentsCalc;

          if (cashPartCents < 0) {
            instapayRefundCents = Math.max(
              0, instapayRefundCents + cashPartCents
            );
            cashPartCents =
              totalRefundCents - cardRefundCents -
              walletRefundCents - instapayRefundCents -
              deferredGrossCentsCalc;

            if (cashPartCents < 0) {
              deferredGrossCentsCalc =
                totalRefundCents - cardRefundCents -
                walletRefundCents - instapayRefundCents;
              cashPartCents = 0;
            }
          }
        }
      }

      cardRefund = cardRefundCents / 100;
      walletRefund = walletRefundCents / 100;
      instapayRefund = instapayRefundCents / 100;
      deferredGross = deferredGrossCentsCalc / 100;
      cashPart = cashPartCents / 100;
      deferredGrossCents = deferredGrossCentsCalc;
    } else if (netTotal > 0) {
      const cardShare = (salePayment.paid_card || 0) / netTotal;
      const walletShare = (salePayment.paid_wallet || 0) / netTotal;
      const instapayShare =
        (salePayment.paid_instapay || 0) / netTotal;
      const deferredShare = (sale.deferred_amount || 0) / netTotal;

      const sharePart = (share) => {
        const before =
          Math.round(previouslyRefunded * share * 100) / 100;
        const after = Math.round(
          (previouslyRefunded + totalRefund) * share * 100
        ) / 100;
        return Math.round((after - before) * 100) / 100;
      };

      cardRefund = sharePart(cardShare);
      walletRefund = sharePart(walletShare);
      instapayRefund = sharePart(instapayShare);
      deferredGross = sharePart(deferredShare);

      cashPart = Math.round(
        (totalRefund - cardRefund - walletRefund -
          instapayRefund - deferredGross) * 100
      ) / 100;

      // حماية من كسور قرش سالبة في الحالات الحدّية: الفرق
      // يُمتص من الفيزا ثم المحفظة ثم إنستا باي ثم الآجل حتى
      // لا يخرج أي جزء سالبًا.
      if (cashPart < 0) {
        cardRefund = Math.max(
          0, Math.round((cardRefund + cashPart) * 100) / 100
        );
        cashPart = Math.round(
          (totalRefund - cardRefund - walletRefund -
            instapayRefund - deferredGross) * 100
        ) / 100;

        if (cashPart < 0) {
          walletRefund = Math.max(
            0, Math.round((walletRefund + cashPart) * 100) / 100
          );
          cashPart = Math.round(
            (totalRefund - cardRefund - walletRefund -
              instapayRefund - deferredGross) * 100
          ) / 100;

          if (cashPart < 0) {
            instapayRefund = Math.max(
              0, Math.round((instapayRefund + cashPart) * 100) / 100
            );
            cashPart = Math.round(
              (totalRefund - cardRefund - walletRefund -
                instapayRefund - deferredGross) * 100
            ) / 100;

            if (cashPart < 0) {
              deferredGross = Math.round(
                (totalRefund - cardRefund - walletRefund -
                  instapayRefund) * 100
              ) / 100;
              cashPart = 0;
            }
          }
        }
      }
    }

    let deferredCredit = deferredGross;

    if (sale.customer_id) {
      // الدين القائم على العميل الآن (قبل هذا المرتجع): آجل
      // فواتيره − دفعاته − تخفيضات مرتجعاته المخزونة سابقًا.
      // صف هذا المرتجع نفسه ما زالت deferred_credit فيه صفرًا
      // في هذه اللحظة فلا يدخل الحساب.
      const debtRow = db.prepare(`
        SELECT
          COALESCE((
            SELECT SUM(deferred_amount)
            FROM sales
            WHERE customer_id = ?
          ), 0)
          - COALESCE((
            SELECT SUM(amount)
            FROM customer_payments
            WHERE customer_id = ?
          ), 0)
          - COALESCE((
            SELECT SUM(sr.deferred_credit)
            FROM sale_returns sr
            JOIN sales s ON s.id = sr.sale_id
            WHERE s.customer_id = ?
          ), 0) AS balance
      `).get(
        sale.customer_id, sale.customer_id, sale.customer_id
      );

      const currentDebt = Math.round(
        (debtRow ? debtRow.balance : 0) * 100
      ) / 100;

      if (deferredGrossCents !== null) {
        // سقف الدين بالقروش الصحيحة على مسار القروش.
        const currentDebtCents = Math.round(currentDebt * 100);

        deferredCredit = Math.max(
          0, Math.min(deferredGrossCents, currentDebtCents)
        ) / 100;
      } else {
        deferredCredit = Math.max(
          0, Math.min(deferredGross, currentDebt)
        );
        deferredCredit = Math.round(deferredCredit * 100) / 100;
      }
    }

    // لا رصيد دائن للعميل أبدًا (قرار المالك،
    // نصيب الآجل يخفض الدين القائم فقط، وما تجاوزه
    // يُصرف كاشًا مسجلًا وقت المرتجع نفسه. فاتورة آجلة قديمة
    // بلا عميل لا صاحب لدينها، فنصيبها كله نقد خارج مسجل —
    // لا يختفي ولا يتكون به رصيد لأحد.
    if (!sale.customer_id) {
      deferredCredit = 0;
    }

    const deferredExcess = Math.round(
      (deferredGross - deferredCredit) * 100
    ) / 100;

    // الفائض فوق الدين يُرد بوسيلة اختيار الكاشير
    // فيدخل عمود وسيلته وتسويتها وتقاريرها؛ الكاش وحده نقد
    // درج وحركة خزينة، وغير النقدي ينقص تسوية وسيلته.
    if (deferredExcess > 0) {
      if (excessRefundMethod === 'card') {
        cardRefund = Math.round(
          (cardRefund + deferredExcess) * 100) / 100;
      } else if (excessRefundMethod === 'wallet') {
        walletRefund = Math.round(
          (walletRefund + deferredExcess) * 100) / 100;
      } else if (excessRefundMethod === 'instapay') {
        instapayRefund = Math.round(
          (instapayRefund + deferredExcess) * 100) / 100;
      }
    }
    const cashRefund = Math.round(
      (cashPart +
        (excessRefundMethod === 'cash' ? deferredExcess : 0)) * 100
    ) / 100;

    // سبب إلزامي لأي مبلغ مصروف فعليًا (2.13.1، وموسع
    // فائض الآجل فوق الدين يُصرف للعميل بأي وسيلة
    // حتى لو الفاتورة بلا كاش أصلي، فسببه مكتوب دائمًا.
    if ((cashRefund > 0 || deferredExcess > 0) && !returnReason) {
      throw new Error(
        'سبب المرتجع مطلوب لأن هذا المرتجع يُخرج نقدًا من ' +
        'الدرج؛ اكتب سببًا واضحًا ثم أعد المحاولة'
      );
    }

    db.prepare(`
      UPDATE sale_returns
      SET total_refund = ?, cash_refund = ?, card_refund = ?,
          deferred_credit = ?
      WHERE id = ?
    `).run(
      totalRefund, cashRefund, cardRefund, deferredCredit, returnId
    );

    // مكوّنا المحفظة وإنستا باي يُختمان بتحديث لاحق داخل نفس
    // المعاملة (الإصدار 2.7.0، بنمط ختم created_by ووحدة
    // البند) حتى تبقى عبارة التحديث التاريخية كما هي.
    db.prepare(`
      UPDATE sale_returns
      SET wallet_refund = ?, instapay_refund = ?
      WHERE id = ?
    `).run(walletRefund, instapayRefund, returnId);

    if (deferredExcess > 0) {
      db.prepare(
        'UPDATE sale_returns SET excess_refund_method = ? WHERE id = ?'
      ).run(excessRefundMethod, returnId);
    }

    stampCreatedBy('sale_returns', returnId);

    // حركة الخزينة الخارجة هي الجزء النقدي فقط: الفيزا
    // والمحفظة وإنستا باي تعود على وسائلها خارج الدرج،
    // وتخفيض الدين لا نقد فيه أصلًا.
    if (cashRefund > 0) {
      recordCashbox('out', 'sale_return', returnId, cashRefund);
    }

    logAudit(
      'sale_return',
      'sale_returns',
      returnId,
      'مرتجع بيع لفاتورة ' + data.saleId +
        ' بمبلغ مسترد ' + totalRefund +
        // تسويات فائض استعادة دفعات الفرط
        // ) تُدوَّن صراحة هنا فلا تضيع بصمت.
        ' — نقد خارج من الدرج ' + cashRefund +
        '، تخفيض دين العميل ' + deferredCredit +
        (deferredExcess > 0
          ? '، فائض فوق الدين رُد ' + deferredExcess +
            ' بوسيلة: ' +
        paymentMethodLabel(REFUND_METHOD_LABELS, excessRefundMethod) +
            (excessRefundMethod !== defaultExcessRefundMethod
              ? ' (مختلفة عن وسيلة الدفع الأصلية: ' +
                paymentMethodLabel(
                  REFUND_METHOD_LABELS, defaultExcessRefundMethod
                ) + ')'
              : '')
          : '') +
        (lotSettlementNotes.length > 0
          ? ' — ' + lotSettlementNotes.join('؛ ')
          : '')
    );

    const returnMeta = db.prepare(`
      SELECT sr.created_at,
        COALESCE(s.customer_name, c.name) AS customer_name
      FROM sale_returns sr
      JOIN sales s ON s.id = sr.sale_id
      LEFT JOIN customers c ON c.id = s.customer_id
      WHERE sr.id = ?
    `).get(returnId) || {};

    const result = {
      success: true,
      returnId,
      saleId: data.saleId,
      returnDate: returnMeta.created_at || null,
      customerName: returnMeta.customer_name || '',
      cashierName: returnActor.display_name ||
        returnActor.username || '',
      reason: returnReason,
      totalRefund,
      cashRefund,
      cardRefund,
      walletRefund,
      instapayRefund,
      deferredRefund: deferredCredit,
      excessRefund: deferredExcess,
      excessRefundMethod:
        deferredExcess > 0 ? excessRefundMethod : null,
      defaultExcessRefundMethod,
      saleDiscount: salePayment.discount || 0,
      items: returnedItems
    };

    // معاينة: نفس الحساب حرفيًا ثم تراجع كامل،
    // فالرقم المؤكَّد هو الرقم المنفَّذ بالقرش وتقسيمه.
    if (previewOnly) {
      throw new Error('RETURN_PREVIEW:' + JSON.stringify(result));
    }

    return result;
  });

  const result = executeDurableAttempt(
    requestKey ? {
      key: requestKey,
      fingerprint: requestFingerprint,
      scope: 'sale_return',
      actorId: returnActor.id,
      previousResult: null
    } : null,
    () => completeReturn()
  );

  if (requestKey) {
    completedSaleReturnRequests.set(requestKey, {
      at: Date.now(),
      fingerprint: requestFingerprint,
      result: JSON.parse(JSON.stringify(result))
    });
    while (completedSaleReturnRequests.size > 100) {
      completedSaleReturnRequests.delete(
        completedSaleReturnRequests.keys().next().value
      );
    }
  }

  return result;
}

ipcMain.handle('sales:return', (event, data) =>
  handleSaleReturn(data, false));

ipcMain.handle('sales:returnPreview', (event, data) => {
  try {
    return handleSaleReturn(data, true);
  } catch (error) {
    const match = /RETURN_PREVIEW:(\{.*\})$/.exec(error.message || '');
    if (match) {
      return JSON.parse(match[1]);
    }
    throw error;
  }
});


ipcMain.handle('sales:getAll', (event, options) => {
    // مرتجع البيع وحده يفتح قائمة الفواتير لمنتقي
    // المرتجعات (2.19.22) كنظيره مرتجع الشراء؛ بلا
    // عرض كانت القائمة فارغة والبحث بالرقم وحده يعمل.
    requireAnyPermission(['sales:view', 'sales:return']);

    // اسم العميل والآجل يرافقان الفاتورة لعرضهما في
    // الفاتورة المطبوعة (LEFT JOIN: الفواتير النقدية بلا عميل).
    // لقطة الاسم وقت البيع
    // (sales.customer_name) تُفضَّل على الاسم الحي؛ اللقطة فارغة
    // في فواتير ما قبلها فيسري الاسم الحي كما كان.
    // حدّ وبحث اختياريان
    // حتى هذا الإصدار كان كل مستهلك يجلب كل الفواتير
    // (منتقي المرتجعات يعرض 20 منها، والطباعة تحتاج واحدة)؛
    // الآن يقبل المعالج limit (حتى 1000) وsearch (رقم فاتورة
    // أو اسم عميل) فيُدفعان إلى SQL نفسه. بلا خيارات يبقى
    // السلوك التاريخي الكامل كما هو لتوافق المستهلكين القدام.
    const opts = options && typeof options === 'object'
      ? options
      : {};

    let limit = null;

    if (opts.limit !== undefined && opts.limit !== null) {
      if (!Number.isInteger(opts.limit) || opts.limit < 1) {
        throw new Error('حد عدد الفواتير غير صحيح');
      }

      limit = Math.min(opts.limit, 1000);
    }

    const search = typeof opts.search === 'string'
      ? opts.search.trim().slice(0, 200)
      : '';

    // بلا خيارات: الاستعلام التاريخي الحرفي كما هو.
    if (limit === null && !search) {
      return db.prepare(`
        SELECT s.id, s.total, s.discount, s.paid_cash, s.paid_card,
               s.paid_wallet, s.paid_instapay,
               s.customer_id, s.deferred_amount,
               COALESCE(s.customer_name, c.name) AS customer_name,
               s.created_at
        FROM sales s
        LEFT JOIN customers c ON c.id = s.customer_id
        ORDER BY s.id DESC
        LIMIT 5000
      `).all();
    }

    const where = [];
    const params = [];

    if (search) {
      if (/^\d+$/.test(search)) {
        where.push('s.id = ?');
        params.push(Number(search));
      } else {
        where.push(
          'COALESCE(s.customer_name, c.name) LIKE ?'
        );
        params.push('%' + search + '%');
      }
    }

    let sql =
      'SELECT s.id, s.total, s.discount, s.paid_cash, s.paid_card, ' +
      's.paid_wallet, s.paid_instapay, ' +
      's.customer_id, s.deferred_amount, ' +
      'COALESCE(s.customer_name, c.name) AS customer_name, ' +
      's.created_at ' +
      'FROM sales s ' +
      'LEFT JOIN customers c ON c.id = s.customer_id ';

    if (where.length > 0) {
      sql += 'WHERE ' + where.join(' AND ') + ' ';
    }

    sql += 'ORDER BY s.id DESC';

    sql += ' LIMIT ?';
    params.push(limit === null ? 5000 : limit);

    return db.prepare(sql).all(...params);
});

// فاتورة واحدة برأسها: الطباعة
// وإعادة الطباعة كانتا تجلبان قائمة الفواتير كلها ثم تبحثان
// فيها عن فاتورة واحدة، وقد تفشل المطبوعة برسالة «مش لاقي
// بيانات الفاتورة» إن اختلفت لحظة الجلبين. الآن معالج واحد
// يعيد الفاتورة وبنودها معًا من مصدر واحد.
ipcMain.handle('sales:getById', (event, saleId) => {
  requireAnyPermission(['sales:view', 'sales:return', 'sales:create']);

  if (!Number.isInteger(saleId) || saleId < 1) {
    throw new Error('رقم الفاتورة غير صحيح');
  }

  const sale = db.prepare(`
    SELECT s.id, s.total, s.discount, s.paid_cash, s.paid_card,
           s.paid_wallet, s.paid_instapay,
           s.customer_id, s.deferred_amount,
           COALESCE(s.customer_name, c.name) AS customer_name,
           s.created_at
    FROM sales s
    LEFT JOIN customers c ON c.id = s.customer_id
    WHERE s.id = ?
  `).get(saleId);

  if (!sale) {
    return null;
  }

  const items = db.prepare(`
    SELECT id, medicine_id, medicine_name, quantity,
           unit_price, line_total, unit
    FROM sale_items
    WHERE sale_id = ?
    ORDER BY id ASC
  `).all(saleId);

  return { ...sale, items };
});

// تدقيق طلب إعادة طباعة مستند سابق: الطبعة الأولى بعد
// الإتمام مباشرة لا تُسجَّل (فعل روتيني متوقع)، وطلب إعادة
// طباعة مستند قديم يُسجَّل في سجل العمليات باسم من طلبه —
// إيصال مكرر قد يُستخدم اجتماعيًا دون علم المالك. الوصف
// «طلب» لا فعل مؤكد: في مسار حوار ويندوز تنادي الواجهة هذا
// المعالج قبل فتح الحوار، فإلغاء الحوار قد يترك طلبًا
// مسجلًا بلا ورقة. لا آلية تأكيد ورقة هنا.
function logDocumentReprint(kind, id) {
  assertNotFrozen();
  const config = {
    sale: {
      permissions: ['sales:view', 'sales:create'],
      action: 'sale_reprint', entity: 'sales',
      table: 'sales', label: 'طلب إعادة طباعة فاتورة بيع رقم '
    },
    sale_return: {
      permissions: ['sales:return', 'sales:view'],
      action: 'sale_return_reprint', entity: 'sale_returns',
      table: 'sale_returns',
      label: 'طلب إعادة طباعة إيصال مرتجع بيع رقم '
    },
    purchase: {
      permissions: ['purchases:view', 'purchases:return'],
      action: 'purchase_reprint', entity: 'purchases',
      table: 'purchases', label: 'طلب إعادة طباعة فاتورة شراء رقم '
    }
  }[kind];
  if (!config) {
    throw new Error('نوع المستند غير صحيح');
  }
  requireAnyPermission(config.permissions);
  if (!Number.isInteger(id) || id < 1) {
    throw new Error('رقم المستند غير صحيح');
  }
  const exists = db.prepare(
    'SELECT id FROM ' + config.table + ' WHERE id = ?'
  ).get(id);
  if (!exists) {
    throw new Error('المستند غير موجود');
  }
  logAudit(config.action, config.entity, id, config.label + id);
  return { success: true };
}

ipcMain.handle('sales:logReprint', (event, saleId) =>
  logDocumentReprint('sale', saleId));

ipcMain.handle('print:logReprint', (event, data) =>
  logDocumentReprint(
    data && data.kind, data && Number(data.id)
  ));

// إيصال مرتجع محفوظ لإعادة طباعته لاحقًا من بياناته
// المخزونة نفسها (لا من ذاكرة الواجهة): التاريخ والعميل
// والكاشير وتقسيم الاسترداد والبنود بقيمها المستردة.
ipcMain.handle('sales:getReturnPrint', (event, returnId) => {
  requireAnyPermission(['sales:return', 'sales:view']);
  if (!Number.isInteger(returnId) || returnId < 1) {
    throw new Error('رقم المرتجع غير صحيح');
  }
  const row = db.prepare(`
    SELECT sr.id, sr.sale_id, sr.total_refund, sr.reason,
      sr.created_at, sr.cash_refund, sr.card_refund,
      sr.wallet_refund, sr.instapay_refund,
      sr.deferred_credit, s.discount AS sale_discount,
      COALESCE(s.customer_name, c.name) AS customer_name,
      COALESCE(u.display_name, u.username) AS cashier_name
    FROM sale_returns sr
    JOIN sales s ON s.id = sr.sale_id
    LEFT JOIN customers c ON c.id = s.customer_id
    LEFT JOIN users u ON u.id = sr.created_by
    WHERE sr.id = ?
  `).get(returnId);
  if (!row) {
    throw new Error('المرتجع غير موجود');
  }
  const items = db.prepare(`
    SELECT si.medicine_name, sri.quantity,
      sri.unit_price, sri.line_total, si.unit
    FROM sale_return_items sri
    JOIN sale_items si ON si.id = sri.sale_item_id
    WHERE sri.sale_return_id = ?
    ORDER BY sri.id ASC
  `).all(returnId).map(item => ({
    ...item,
    unit: item.unit === 1 ? 'strip'
      : item.unit === 2 ? 'tablet' : 'box'
  }));
  return {
    returnId: row.id,
    saleId: row.sale_id,
    returnDate: row.created_at,
    customerName: row.customer_name || '',
    cashierName: row.cashier_name || '',
    reason: row.reason || '',
    totalRefund: row.total_refund,
    cashRefund: row.cash_refund,
    cardRefund: row.card_refund,
    walletRefund: row.wallet_refund,
    instapayRefund: row.instapay_refund,
    deferredRefund: row.deferred_credit,
    saleDiscount: row.sale_discount || 0,
    items
  };
});

ipcMain.handle('sales:getReturnDetails', (event, saleId) => {
  requirePermission('sales:return');

  if (!Number.isInteger(saleId) || saleId < 1) {
    throw new Error('رقم الفاتورة غير صحيح');
  }

  const sale = db.prepare(`
    SELECT id, total, created_at,
      paid_cash, paid_card, paid_wallet, paid_instapay,
      deferred_amount
    FROM sales
    WHERE id = ?
  `).get(saleId);

  if (!sale) {
    throw new Error('فاتورة البيع غير موجودة');
  }

  const items = db.prepare(`
    SELECT
      si.id,
      si.medicine_name,
      si.quantity,
      si.unit_price,
      si.line_total,
      si.unit,

      COALESCE((
        SELECT SUM(sri.quantity)
        FROM sale_return_items sri
        WHERE sri.sale_item_id = si.id
      ), 0) AS returned_quantity,

      si.quantity - COALESCE((
        SELECT SUM(sri.quantity)
        FROM sale_return_items sri
        WHERE sri.sale_item_id = si.id
      ), 0) AS remaining_quantity

    FROM sale_items si
    WHERE si.sale_id = ?
    ORDER BY si.id ASC
  `).all(saleId);

  // ما استُرد لهذه الفاتورة سابقًا:
  // تحتاجه الواجهة لحساب مبلغ تأكيد المرتجع بنفس حساب
  // الخادم بالضبط (معامل الخصم وسقف المتبقي) بدل تقدير خام.
  const previouslyRefunded = db.prepare(`
    SELECT COALESCE(SUM(total_refund), 0) AS refunded
    FROM sale_returns
    WHERE sale_id = ?
  `).get(saleId).refunded;

  // الافتراضي المعروض في منتقي وسيلة الرد: وسيلة دفع
  // الفاتورة الأصلية (الأكبر في المختلط)، والتغيير حر.
  const previousReturns = db.prepare(`
    SELECT id, total_refund, created_at
    FROM sale_returns
    WHERE sale_id = ?
    ORDER BY id DESC
  `).all(saleId);

  return {
    sale,
    items,
    previouslyRefunded,
    previousReturns,
    defaultExcessRefundMethod: originalPaymentMethod(sale)
  };
});

ipcMain.handle('expenses:add', (event, expense) => {
  const expenseActor = requirePermission('expenses:add');
  assertWritable();

  // حارس حمولة ورفض مبلغ غير رقمي النوع
  // النهائية) كسائر المسارات المالية: كان Number يقبل مبلغًا
  // نصيًا بصمت، وكانت حمولة فارغة تنهار قبل أي رسالة واضحة.
  if (
    !expense ||
    typeof expense.amount !== 'number' ||
    !Number.isFinite(expense.amount)
  ) {
    throw new Error(
      'بيانات المصروف غير صحيحة: العنوان والتصنيف مطلوبان والمبلغ رقم أكبر من صفر'
    );
  }

  const title = String(expense.title || '').trim();
  // أكثر من خانتين عشريتين يُرفض ولا يُقرَّب صامتًا
  // (جزء المحاسبين 4)؛ التقريب بعده لغبار الفاصلة فقط.
  assertTwoDecimals(expense.amount, 'مبلغ المصروف');
  const amount = Math.round(expense.amount * 100) / 100;
  const category = String(expense.category || '').trim();
  const notes = String(expense.notes || '').trim();
  const paymentMethod = expensePaymentMethodOf(expense);

  if (!title || !category || amount <= 0) {
    throw new Error(
      'بيانات المصروف غير صحيحة: العنوان والتصنيف مطلوبان والمبلغ أكبر من صفر'
    );
  }

  if (
    title.length > 200 || category.length > 100 ||
    notes.length > 500
  ) {
    throw new Error(
      'بيانات المصروف أطول من اللازم: العنوان 200 حرف، ' +
      'والتصنيف 100، والملاحظات 500 كحد أقصى'
    );
  }

  // سقف مبلغ معقول (دفعة محاكاة غلطات البشر) كما في سقف الأسعار
  // (مليار) تمامًا: مبلغ مباشر فوق ذلك لا معنى له في صيدلية،
  // وبأحجام الفاصلة العائمة الأكبر منه يفقد المبلغ تمثيله الدقيق
  // بالقروش فيلوث مجموع الخزينة كله بأخطاء من جنيهات كاملة.
  if (amount > 1e9) {
    throw new Error('المبلغ أكبر من الحد المعقول (مليار)');
  }

  // قرار المالك: المصروف يتسجل بوقت كتابته ومين
  // كتبه، بلا خانة اختيار تاريخ — أي تاريخ مرسل في الحمولة
  // يُتجاهل، ومن أراد تذكير نفسه بشيء كتبه في الملاحظات.
  // كده يستحيل مصروف مؤرخ يدخل فترة مقفلة بأثر رجعي.

  const addExpense = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO expenses (
        title, amount, category, notes, payment_method
      )
      VALUES (?, ?, ?, ?, ?)
    `).run(title, amount, category, notes, paymentMethod);

    const expenseId = Number(result.lastInsertRowid);

    stampCreatedBy('expenses', expenseId);

    recordExpenseMovement(
      expenseId, 'out', amount, paymentMethod
    );
    if (paymentMethod === 'cash') {
      recordCashbox('out', 'expense', expenseId, amount, title);
    }

    logAudit(
      'expense_add',
      'expenses',
      expenseId,
      'مصروف: ' + title + ' — ' + amount +
      ' — ' + EXPENSE_PAYMENT_METHOD_LABELS[paymentMethod]
    );

    return expenseId;
  });

  return runWithDurableAttemptKey(
    'expense-add', expenseActor, expense,
    () => ({ success: true, id: addExpense() })
  );
});

ipcMain.handle('expenses:getAll', (event, options) => {
  requireAnyPermission(['expenses:view', 'expenses:manage']);

  // حدّ اختياري: بلا خيارات يبقى
  // السلوك التاريخي الكامل كما هو.
  const limit = options &&
    Number.isInteger(options.limit) &&
    options.limit >= 1
    ? Math.min(options.limit, 1000)
    : null;

  if (limit === null) {
    return db.prepare(`
      SELECT e.*, u.display_name AS created_by_name
      FROM expenses e
      LEFT JOIN users u ON u.id = e.created_by
      ORDER BY datetime(e.created_at) DESC, e.id DESC
      LIMIT 5000
    `).all();
  }

  return db.prepare(`
    SELECT e.*, u.username AS created_by_name
    FROM expenses e
    LEFT JOIN users u ON u.id = e.created_by
    ORDER BY datetime(e.created_at) DESC, e.id DESC
    LIMIT ?
  `).all(limit);
});

ipcMain.handle('expenses:getSummary', () => {
  requireAnyPermission(['expenses:view', 'expenses:manage']);
  // شهر المصروف بتوقيته المحلي في الطرفين (جزء
  // المحاسبين 6): created_at مخزون UTC، ومقارنة شهره
  // الخام بشهر «الآن» المحلي كانت تُسقط مصروف أول
  // الشهر محليًا من كل الشهور وتُدخل مصروف أول الشهر
  // التالي في الشهر الحالي.
  const row = db.prepare(`
    SELECT COUNT(*) AS count,
      COALESCE(SUM(ROUND(amount * 100)), 0) AS total_cents,
      COALESCE(SUM(CASE
        WHEN strftime('%Y-%m', created_at, 'localtime') =
             strftime('%Y-%m', 'now', 'localtime')
        THEN ROUND(amount * 100) ELSE 0 END), 0) AS month_cents
    FROM expenses
  `).get();
  return {
    count: row.count,
    total: row.total_cents / 100,
    monthTotal: row.month_cents / 100
  };
});

ipcMain.handle('expenses:delete', (event, id) => {
  requirePermission('expenses:manage');
  assertWritable();

  const expenseId = Number(id);

  if (!Number.isInteger(expenseId) || expenseId <= 0) {
    throw new Error('رقم المصروف غير صحيح');
  }

  const expense = db.prepare(`
    SELECT id, title, amount, created_by,
      COALESCE(payment_method, 'cash') AS payment_method
    FROM expenses
    WHERE id = ?
  `).get(expenseId);

  if (!expense) {
    throw new Error('المصروف غير موجود');
  }

  const deleteExpense = db.transaction(() => {
    const result = db.prepare(`
      DELETE FROM expenses
      WHERE id = ?
    `).run(expenseId);

    if (result.changes === 0) {
      throw new Error('المصروف غير موجود');
    }

    // قرار خزينة: لا تُحذف حركة الخزينة الأصلية الخاصة بالمصروف؛
    // يُسجَّل بدلًا منها حركة عكسية (in) بنفس المبلغ لتصحيح الرصيد
    // مع بقاء السجل التاريخي كاملًا وقابلًا للتدقيق.
    // العكس يُنسب لصاحب المصروف الأصلي لا للحاذف، فيبقى
    // ملخص ورديته متسقًا كما في عكس دفعة العميل.
    recordExpenseMovement(
      expenseId, 'in', expense.amount,
      expense.payment_method, expense.created_by
    );
    if (expense.payment_method === 'cash') {
      recordCashbox(
        'in',
        'expense_reversal',
        expenseId,
        expense.amount,
        'عكس مصروف محذوف: ' + expense.title,
        expense.created_by
      );
    }

    logAudit(
      'expense_delete',
      'expenses',
      expenseId,
      'حذف مصروف: ' + expense.title + ' — ' + expense.amount +
      ' — ' +
      EXPENSE_PAYMENT_METHOD_LABELS[expense.payment_method]
    );
  });

  deleteExpense();

  return { success: true };
});

ipcMain.handle('expenses:update', (event, expense) => {
  requirePermission('expenses:manage');
  assertWritable();

  // حارس حمولة ورفض مبلغ غير رقمي النوع
  // النهائية) كبند الإضافة أعلاه.
  if (
    !expense ||
    typeof expense.amount !== 'number' ||
    !Number.isFinite(expense.amount)
  ) {
    throw new Error('بيانات المصروف غير صحيحة');
  }

  const id = Number(expense.id);
  const title = String(expense.title || '').trim();
  // رفض أكثر من خانتين عشريتين كبند الإضافة أعلاه.
  assertTwoDecimals(expense.amount, 'مبلغ المصروف');
  const amount = Math.round(expense.amount * 100) / 100;
  const category = String(expense.category || '').trim();
  const notes = String(expense.notes || '').trim();

  if (!Number.isInteger(id) || id <= 0  || !title || !category || amount <= 0) {
    throw new Error('بيانات المصروف غير صحيحة');
  }

  if (
    title.length > 200 || category.length > 100 ||
    notes.length > 500
  ) {
    throw new Error(
      'بيانات المصروف أطول من اللازم: العنوان 200 حرف، ' +
      'والتصنيف 100، والملاحظات 500 كحد أقصى'
    );
  }

  // سقف المبلغ المعقول نفسه كما في الإضافة أعلاه.
  if (amount > 1e9) {
    throw new Error('المبلغ أكبر من الحد المعقول (مليار)');
  }

  const existing = db.prepare(`
    SELECT id, title, amount, category, notes, created_by,
      COALESCE(payment_method, 'cash') AS payment_method
    FROM expenses
    WHERE id = ?
  `).get(id);

  if (!existing) {
    throw new Error('المصروف غير موجود');
  }

  const paymentMethod = expensePaymentMethodOf(
    expense, existing.payment_method
  );

  const updateExpense = db.transaction(() => {
    const result = db.prepare(`
      UPDATE expenses
      SET title = ?, amount = ?, category = ?, notes = ?,
        payment_method = ?
      WHERE id = ?
    `).run(title, amount, category, notes, paymentMethod, id);

    if (result.changes === 0) {
      throw new Error('المصروف غير موجود');
    }

    // قرار خزينة: لا تُعدَّل حركة الخزينة الأصلية عند تغيّر مبلغ
    // المصروف؛ تُسجَّل حركة تسوية بالفرق فقط (out عند الزيادة،
    // in عند النقص) ليبقى السجل التاريخي كما حدث فعلًا.
    // الفرق مقرب لخانتين (دفعة محاكاة منطق 3 سنوات): طرح
    // قيمتين مقربتين بالفاصلة العائمة كان يخزن مبالغ تسوية
    // بكسور أدق من القرش (مثل 483.58000000000004) في أكثر من
    // نصف حركات التسوية بالمحاكاة، مخالفًا اتفاق «كل مبلغ
    // مخزون مقرب لخانتين» الساري في بقية المسارات.
    const difference = Math.round(
      (amount - existing.amount) * 100
    ) / 100;

    if (paymentMethod !== existing.payment_method) {
      // تغيير الوسيلة: عكس القديم كاملًا بوسيلته وإثبات
      // الجديد كاملًا بوسيلته، فلا يبقى أثر في درج أو
      // تسوية وسيلة لم يخرج منها المال فعلًا.
      recordExpenseMovement(
        id, 'in', existing.amount,
        existing.payment_method, existing.created_by
      );
      recordExpenseMovement(
        id, 'out', amount, paymentMethod, existing.created_by
      );
      if (existing.payment_method === 'cash') {
        recordCashbox(
          'in', 'expense_adjustment', id, existing.amount,
          'عكس وسيلة دفع مصروف: ' + title,
          existing.created_by
        );
      }
      if (paymentMethod === 'cash') {
        recordCashbox(
          'out', 'expense_adjustment', id, amount,
          'تسوية وسيلة دفع مصروف: ' + title,
          existing.created_by
        );
      }
    } else if (difference > 0) {
      recordExpenseMovement(
        id, 'out', difference, paymentMethod,
        existing.created_by
      );
      if (paymentMethod === 'cash') {
        recordCashbox(
          'out',
          'expense_adjustment',
          id,
          difference,
          'تسوية زيادة مبلغ مصروف: ' + title,
          existing.created_by
        );
      }
    } else if (difference < 0) {
      recordExpenseMovement(
        id, 'in', -difference, paymentMethod,
        existing.created_by
      );
      if (paymentMethod === 'cash') {
        recordCashbox(
          'in',
          'expense_adjustment',
          id,
          -difference,
          'تسوية نقص مبلغ مصروف: ' + title,
          existing.created_by
        );
      }
    }

    logAudit(
      'expense_update',
      'expenses',
      id,
      'تعديل مصروف: العنوان «' + existing.title + '» ← «' +
        title + '»، المبلغ ' + existing.amount + ' ← ' + amount +
        '، التصنيف «' + existing.category + '» ← «' + category +
        '»، الملاحظات «' + (existing.notes || '') + '» ← «' +
        notes + '»، وسيلة الدفع «' +
        EXPENSE_PAYMENT_METHOD_LABELS[existing.payment_method] +
        '» ← «' +
        EXPENSE_PAYMENT_METHOD_LABELS[paymentMethod] + '»'
    );
  });

  updateExpense();

  return { success: true };
});


ipcMain.handle('reports:getProfit', (event, period) => {
  requirePermission('reports:view');

  let dateFilter = '';
  let expenseDateFilter = '';
  let returnDateFilter = '';
  let adjustmentDateFilter = '';

  if (period === 'today') {
    dateFilter = salesPeriodFilter('today');

    expenseDateFilter = `
      AND date(e.created_at, 'localtime') =
          date('now', 'localtime')
    `;

    returnDateFilter = `
      AND date(sr.created_at, 'localtime') =
          date('now', 'localtime')
    `;

    adjustmentDateFilter = `
      AND date(ic.created_at, 'localtime') =
          date('now', 'localtime')
    `;
  } else if (period === 'week') {
    dateFilter = salesPeriodFilter('week');

    expenseDateFilter = `
      AND date(e.created_at, 'localtime') >=
          date('now', 'localtime', '-6 days')
      AND date(e.created_at, 'localtime') <=
          date('now', 'localtime')
    `;

    returnDateFilter = `
      AND date(sr.created_at, 'localtime') >=
          date('now', 'localtime', '-6 days')
      AND date(sr.created_at, 'localtime') <=
          date('now', 'localtime')
    `;

    adjustmentDateFilter = `
      AND date(ic.created_at, 'localtime') >=
          date('now', 'localtime', '-6 days')
      AND date(ic.created_at, 'localtime') <=
          date('now', 'localtime')
    `;
  } else if (period === 'month') {
    dateFilter = salesPeriodFilter('month');

    expenseDateFilter = `
      AND strftime('%Y-%m', e.created_at, 'localtime') =
          strftime('%Y-%m', 'now', 'localtime')
   ` ;

    returnDateFilter = `
      AND strftime('%Y-%m', sr.created_at, 'localtime') =
          strftime('%Y-%m', 'now', 'localtime')
    `;

    adjustmentDateFilter = `
      AND strftime('%Y-%m', ic.created_at, 'localtime') =
          strftime('%Y-%m', 'now', 'localtime')
    `;
  } else if (period === 'year') {
    // فترة «السنة الحالية» بنفس أسلوب
    // periodFilter في التقارير الذكية، وكانت مفقودة هنا فيُعامل
    // طلبها سابقًا كأنه «كل الفترات» بصمت.
    dateFilter = salesPeriodFilter('year');

    expenseDateFilter = `
      AND strftime('%Y', e.created_at, 'localtime') =
          strftime('%Y', 'now', 'localtime')
    `;

    returnDateFilter = `
      AND strftime('%Y', sr.created_at, 'localtime') =
          strftime('%Y', 'now', 'localtime')
    `;

    adjustmentDateFilter = `
      AND strftime('%Y', ic.created_at, 'localtime') =
          strftime('%Y', 'now', 'localtime')
    `;
  } else if (
    period &&
    typeof period === 'object' &&
    typeof period.from === 'string' &&
    typeof period.to === 'string'
  ) {
    // فترة مخصصة من/إلى
    // المالك كان حبيس اليوم/الأسبوع/الشهر/السنة فقط
    // بلا أي فترة حرة لمطابقة كشف بنك أو شهر سابق. التاريخان
    // يُتحقق منهما بصرامة (صيغة YYYY-MM-DD وتاريخ حقيقي)
    // قبل تضمينهما حرفيًا في الفلاتر — فلا يمر منهما إلا
    // أرقام وشرطات، ولا سطح حقن.
    const validRangeDate = (value) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
      }

      const parts = value.split('-').map(Number);
      const d = new Date(parts[0], parts[1] - 1, parts[2]);

      return d.getFullYear() === parts[0] &&
        d.getMonth() === parts[1] - 1 &&
        d.getDate() === parts[2];
    };

    if (!validRangeDate(period.from) || !validRangeDate(period.to)) {
      throw new Error(
        'فترة التقرير المخصصة غير صحيحة؛ اختر تاريخ بداية ونهاية حقيقيين'
      );
    }

    if (period.from > period.to) {
      throw new Error('تاريخ بداية الفترة بعد تاريخ نهايتها');
    }

    const rangeFilter = (alias) => `
      AND date(${alias}.created_at, 'localtime') >=
          date('${period.from}')
      AND date(${alias}.created_at, 'localtime') <=
          date('${period.to}')
    `;

    // حدود خام مكافئة لفترة المبيعات وحدها حتى يستخدم
    // فهرس sales.created_at؛ باقي الجداول كما كانت حرفيًا.
    dateFilter = salesPeriodFilter(period);
    expenseDateFilter = rangeFilter('e');
    returnDateFilter = rangeFilter('sr');
    adjustmentDateFilter = rangeFilter('ic');
  }
  // «كل الفترات» بطلب صريح 'all' فقط (2.14.12 — تقرير ربح
  // بفترة محددة): قيمة غير معروفة كانت تسقط صامتة إلى كل
  // الفترات فتظهر أرقام عمر الصيدلية كأنها فترة مختارة.
  // الآن تُرفض صراحة؛ المعادلات نفسها لم تتغير إطلاقًا.
  if (
    period !== 'all' &&
    period !== 'today' &&
    period !== 'week' &&
    period !== 'month' &&
    period !== 'year' &&
    !(
      period &&
      typeof period === 'object' &&
      typeof period.from === 'string' &&
      typeof period.to === 'string'
    )
  ) {
    throw new Error('فترة تقرير الأرباح غير صحيحة');
  }


  const salesReport = db.prepare(`
    SELECT
      COUNT(DISTINCT si.sale_id) AS invoice_count,
      COALESCE(SUM(si.line_total), 0) AS total_sales,

      COALESCE(SUM(
        CASE WHEN si.cost_recorded = 1
        THEN CASE
          WHEN batch_costs.total_cost IS NULL
            AND opened_costs.total_cost IS NULL
          THEN si.quantity * si.unit_cost
          ELSE COALESCE(batch_costs.total_cost, 0)
            + COALESCE(opened_costs.total_cost, 0)
        END
        ELSE 0 END
      ), 0) AS total_cost,

      COALESCE(SUM(
        CASE WHEN si.cost_recorded = 1
        THEN si.line_total - CASE
          WHEN batch_costs.total_cost IS NULL
            AND opened_costs.total_cost IS NULL
          THEN si.quantity * si.unit_cost
          ELSE COALESCE(batch_costs.total_cost, 0)
            + COALESCE(opened_costs.total_cost, 0)
        END
        ELSE 0 END
      ), 0) AS gross_profit

    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    LEFT JOIN (
     SELECT
      sale_item_id,
      SUM(quantity * unit_cost) AS total_cost
     FROM sale_item_batches
     GROUP BY sale_item_id
    ) batch_costs ON batch_costs.sale_item_id = si.id
    LEFT JOIN (
     SELECT
      sale_item_id,
      SUM(total_cost) AS total_cost
     FROM sale_item_opened
     GROUP BY sale_item_id
    ) opened_costs ON opened_costs.sale_item_id = si.id
    WHERE 1 = 1
    ${dateFilter}
  `).get();

  // خصومات الفترة ومدفوعات الفيزا، بنفس فلتر تاريخ
  // المبيعات. paid_card معلومة عرض فقط (ليست نقد درج)، أما الخصم
  // فيدخل حساب صافي المبيعات أدناه. الإصدار 2.7.0: المحفظة
  // وإنستا باي بنفس منطق العرض والتسوية.
  const salesMoney = db.prepare(`
    SELECT
      COALESCE(SUM(s.discount), 0) AS total_discount,
      COALESCE(SUM(s.paid_card), 0) AS total_card,
      COALESCE(SUM(s.paid_wallet), 0) AS total_wallet,
      COALESCE(SUM(s.paid_instapay), 0) AS total_instapay
    FROM sales s
    WHERE 1 = 1
    ${dateFilter}
  `).get();

  // مصروفات الفترة من حركات الخزينة
  // بدل جدول expenses: تعديل مصروف قديم أو حذفه لا يغيّر حركة
  // إضافته التاريخية بل يسجل حركة تسوية/عكس بتاريخ التعديل
  // نفسه، فقراءة الجدول كانت تنسب أثر التعديل لفترة الإضافة
  // الأصلية وتخالف الخزينة. هنا: مصدر expense (خارج) −
  // expense_reversal (داخل) ± expense_adjustment (باتجاهها)،
  // وكلها بفلتر تاريخ الحركة نفسها فيتطابق الرقم مع سجل
  // الخزينة في أي فترة.
  const expenseReport = db.prepare(`
    SELECT COALESCE(SUM(
      CASE WHEN e.direction = 'out' THEN e.amount ELSE -e.amount END
    ), 0) AS total_expenses
    FROM expense_movements e
    WHERE 1 = 1
    ${expenseDateFilter}
  `).get();

  // الحركات اليدوية سطر مستقل في تقرير الربح: قبضها وصرفها
  // وصافيها بنفس فلتر الفترة، فحركة يدوية تغطي عجزًا لا
  // تختفي من صورة الربح. صافي الربح التشغيلي يبقى كما هو،
  // ويعرض بعده صافي بعد الحركات اليدوية حتى لا تُسمى حركة
  // رأس مال أو تصحيح ربحًا تشغيليًا بلا بيان.
  const manualReport = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN e.direction = 'in'
        THEN e.amount ELSE 0 END), 0) AS manual_in,
      COALESCE(SUM(CASE WHEN e.direction = 'out'
        THEN e.amount ELSE 0 END), 0) AS manual_out
    FROM cashbox_transactions e
    WHERE e.source = 'manual'
    ${expenseDateFilter}
  `).get();
  const manualIn = Math.round(manualReport.manual_in * 100) / 100;
  const manualOut = Math.round(manualReport.manual_out * 100) / 100;
  const manualNet = Math.round((manualIn - manualOut) * 100) / 100;

  // قيمة تسويات الجرد في الفترة :
  // فرق الجرد الفعلي عن المسجل × سعر شراء تشغيلته — فائض يزيد
  // الربح وعجز ينقصه، ويدخل صافي الربح أدناه بسطر مستقل معروض.
  // البيع بالشريط: صف جرد الرصيد المفتوح
  // (unit = 1) فرقه بالشرائط، فيُقيَّم بمتوسط تكلفة شريط دفعته
  // (تكلفة علبتها بالقروش / عدد شرائطها) لا بسعر العلبة كاملة؛
  // صفوف جرد التشغيلات (unit = 0) كما كانت حرفيًا.
  const adjustmentReport = db.prepare(`
    SELECT COALESCE(
      SUM(
        CASE WHEN ic.adjustment_value_cents IS NOT NULL
        THEN ic.adjustment_value_cents / 100.0
        WHEN ic.unit IN (1, 2)
        THEN ic.difference * os.box_cost_cents * 1.0
          / os.strips_total / 100.0
        ELSE ic.difference * b.purchase_price END
      ), 0
    ) AS total_inventory_adjustment
    FROM inventory_counts ic
    JOIN batches b ON b.id = ic.batch_id
    LEFT JOIN opened_stock os ON os.id = ic.opened_id
    WHERE 1 = 1
    ${adjustmentDateFilter}
  `).get();

  const returnsReport = db.prepare(`
    SELECT
      (
        SELECT COALESCE(SUM(sri.line_total), 0)
        FROM sale_return_items sri
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE 1 = 1
        ${returnDateFilter}
      ) AS total_returns,

      (
        SELECT COALESCE(SUM(srib.quantity * srib.unit_cost), 0)
        FROM sale_return_item_batches srib
        JOIN sale_return_items sri
          ON sri.id = srib.sale_return_item_id
        JOIN sale_items si
          ON si.id = sri.sale_item_id AND si.cost_recorded = 1
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE 1 = 1
        ${returnDateFilter}
      ) + (
        SELECT COALESCE(SUM(srio.total_cost), 0)
        FROM sale_return_item_opened srio
        JOIN sale_return_items sri
          ON sri.id = srio.sale_return_item_id
        JOIN sale_items si
          ON si.id = sri.sale_item_id AND si.cost_recorded = 1
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE 1 = 1
        ${returnDateFilter}
      ) AS total_return_cost,

      (
        SELECT COALESCE(SUM(sr.card_refund), 0)
        FROM sale_returns sr
        WHERE 1 = 1
        ${returnDateFilter}
      ) AS card_refunds,
      (
        SELECT COALESCE(SUM(sr.wallet_refund), 0)
        FROM sale_returns sr
        WHERE 1 = 1
        ${returnDateFilter}
      ) AS wallet_refunds,
      (
        SELECT COALESCE(SUM(sr.instapay_refund), 0)
        FROM sale_returns sr
        WHERE 1 = 1
        ${returnDateFilter}
      ) AS instapay_refunds,
      (
        SELECT COALESCE(SUM(
          si.line_total * s.total / NULLIF((
            SELECT SUM(si2.line_total) FROM sale_items si2
            WHERE si2.sale_id = si.sale_id
          ), 0)
        ), 0)
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        WHERE si.cost_recorded = 0
        ${dateFilter}
      ) AS uncosted_net_sales,
      (
        SELECT COALESCE(SUM(sri.line_total), 0)
        FROM sale_return_items sri
        JOIN sale_items si
          ON si.id = sri.sale_item_id AND si.cost_recorded = 0
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE 1 = 1
        ${returnDateFilter}
      ) AS uncosted_returns
  `).get();

  const totalReturns = returnsReport.total_returns;
  const totalReturnCost = returnsReport.total_return_cost;

  // Net sales / net cost after returns. gross_profit is recalculated
  // from the net figures while keeping uncosted sales excluded from
  // profit, exactly as before:
  // (net_sales - uncosted_net) - net_cost
  // == old gross_profit - total_returns + total_return_cost
  // total_sales محسوب من بنود الفواتير (قبل أي خصم)،
  // لذلك يُطرح خصم الفترة هنا — وبدونه يُحتسب الخصم الممنوح
  // للعميل ربحًا وهميًا. لكل الفواتير السابقة لهذه المرحلة
  // discount = 0 فلا يتغير أي رقم تاريخي إطلاقًا.
  const netSales =
    salesReport.total_sales - salesMoney.total_discount - totalReturns;
  const netCost = salesReport.total_cost - totalReturnCost;
  // بلا تكلفة صافيًا: إيراده بعد خصم فاتورته مطروحًا
  // منه مرتجعاته، لا الخام — بيع بلا تكلفة بخصم كان يظهر
  // ربحًا سالبًا، ومرتجعه الكامل ربحًا سالبًا بقيمته كلها.
  // والسطر المعروض هو هذا الصافي المطروح نفسه لا الخام
  // (جزء المحاسبين 6): كان يعرض 1000 والمطروح من الربح
  // 600 فتكذب الشاشة والمطبوعة معًا. يُقرَّب للقرش حتى
  // تطابق هوية الشاشة (صافي − بلا تكلفة − تكلفة = ربح)
  // بالقرش المعروض نفسه.
  const uncostedNet = Math.round(
    (returnsReport.uncosted_net_sales -
      returnsReport.uncosted_returns) * 100
  ) / 100;
  const grossProfit = (netSales - uncostedNet) - netCost;

  return {
    invoice_count: salesReport.invoice_count,
    total_sales: netSales,
    total_cost: netCost,
    gross_profit: grossProfit,
    uncosted_sales: uncostedNet,
    total_returns: totalReturns,
    total_return_cost: totalReturnCost,
    total_discount: salesMoney.total_discount,
    total_card: salesMoney.total_card - returnsReport.card_refunds,
    total_wallet:
      salesMoney.total_wallet - returnsReport.wallet_refunds,
    total_instapay:
      salesMoney.total_instapay - returnsReport.instapay_refunds,
    total_expenses: expenseReport.total_expenses,
    total_inventory_adjustment:
      adjustmentReport.total_inventory_adjustment,
    total_manual_in: manualIn,
    total_manual_out: manualOut,
    total_manual_net: manualNet,
    net_profit:
      grossProfit - expenseReport.total_expenses +
      adjustmentReport.total_inventory_adjustment,
    net_profit_after_manual:
      grossProfit - expenseReport.total_expenses +
      adjustmentReport.total_inventory_adjustment + manualNet
  };
});

// بانٍ موحّد لفلاتر الفترة للتقارير الذكية. الشروط
// نفسها حرفيًا في reports:getProfit أعلاه (اليوم بالتاريخ المحلي،
// آخر 7 أيام شاملة اليوم، الشهر الحالي، وكل الفترات بلا فلتر)،
// مع إضافة «السنة الحالية» بنفس الأسلوب، ومُعمَّمة على أي اسم
// جدول مستعار (alias) حتى تُستخدم مع كل جداول الحركة.
// حدود فترة المبيعات الخام (2.19.2): تُحسب لحظة منتصف
// الليل المحلي بجافاسكربت لا بتحويل SQL، لأن منتصف ليل
// بدء التوقيت الصيفي المصري لا يوجد محليًا وتحويل SQL
// يزيح الحد ساعة فيقسم التقرير على نفسه. الصيغة UTC
// بنفس صيغة created_at المخزنة.
function salesPeriodBounds(period) {
  const formatUtc = (date) =>
    date.toISOString().slice(0, 19).replace('T', ' ');
  const now = new Date();
  let start;
  let end;
  if (period === 'today') {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  } else if (period === 'week') {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  } else if (period === 'month') {
    start = new Date(now.getFullYear(), now.getMonth(), 1);
    end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  } else if (period === 'year') {
    start = new Date(now.getFullYear(), 0, 1);
    end = new Date(now.getFullYear() + 1, 0, 1);
  } else if (
    period && typeof period === 'object' &&
    /^\d{4}-\d{2}-\d{2}$/.test(period.from || '') &&
    /^\d{4}-\d{2}-\d{2}$/.test(period.to || '')
  ) {
    const from = period.from.split('-').map(Number);
    const to = period.to.split('-').map(Number);
    start = new Date(from[0], from[1] - 1, from[2]);
    end = new Date(to[0], to[1] - 1, to[2] + 1);
  } else {
    return null;
  }
  return [formatUtc(start), formatUtc(end)];
}

function salesPeriodFilter(period) {
  const bounds = salesPeriodBounds(period);
  if (!bounds) return '';
  return `
    AND s.created_at >= '${bounds[0]}'
    AND s.created_at < '${bounds[1]}'
  `;
}

function periodFilter(period, alias) {
  // المبيعات وحدها بحدود خام مكافئة (2.19.2) لتفعيل
  // idx_sales_created؛ المعنى المحلي والحسابات بلا تغيير،
  // وباقي الجداول تبقى بصيغتها التاريخية حرفيًا.
  if (alias === 's') {
    return salesPeriodFilter(period);
  }

  if (period === 'today') {
    return `
      AND date(${alias}.created_at, 'localtime') =
          date('now', 'localtime')
    `;
  }

  if (period === 'week') {
    return `
      AND date(${alias}.created_at, 'localtime') >=
          date('now', 'localtime', '-6 days')
      AND date(${alias}.created_at, 'localtime') <=
          date('now', 'localtime')
    `;
  }

  if (period === 'month') {
    return `
      AND strftime('%Y-%m', ${alias}.created_at, 'localtime') =
          strftime('%Y-%m', 'now', 'localtime')
    `;
  }

  if (period === 'year') {
    return `
      AND strftime('%Y', ${alias}.created_at, 'localtime') =
          strftime('%Y', 'now', 'localtime')
    `;
  }

  // مدى تاريخ مخصص
  // period كائن {from, to} بصيغة YYYY-MM-DD بعد تحقق
  // صارم من المعالج المستدعي؛ يُعاد التحقق هنا بالنمط نفسه
  // قبل أي إلصاق في SQL، وأي خلل يعني بلا قيد بدل SQL مكسور.
  // (الفرع أخيرًا عمدًا: بطاريات التقارير تقرأ قوالب الفترات
  // المسماة بترتيبها today/week/month/year.)
  if (
    period && typeof period === 'object' &&
    /^\d{4}-\d{2}-\d{2}$/.test(period.from || '') &&
    /^\d{4}-\d{2}-\d{2}$/.test(period.to || '')
  ) {
    return `
      AND date(${alias}.created_at, 'localtime') >=
          date('${period.from}')
      AND date(${alias}.created_at, 'localtime') <=
          date('${period.to}')
    `;
  }

  return '';
}

// تاريخ حقيقي بصيغة YYYY-MM-DD: مرفوض لا
// يُرحَّل لشهر آخر ولا يسقط التقرير لكل الفترات صامتًا.
function isRealReportDate(value) {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parts = value.split('-').map(Number);
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  return date.getFullYear() === parts[0] &&
    date.getMonth() === parts[1] - 1 &&
    date.getDate() === parts[2];
}

// فترة تقرير صالحة فقط: اسم معروف أو مدى من/إلى حقيقي.
// الغياب وحده يعني كل الفترات؛ قيمة غريبة تُرفض صراحة.
function validateReportPeriod(period) {
  if (period === undefined || period === null || period === '') {
    return 'all';
  }

  if (['all', 'today', 'week', 'month', 'year'].includes(period)) {
    return period;
  }

  if (
    period && typeof period === 'object' &&
    !Array.isArray(period)
  ) {
    if (!isRealReportDate(period.from) ||
        !isRealReportDate(period.to)) {
      throw new Error(
        'فترة التقرير غير صحيحة؛ اختر تاريخ بداية ونهاية حقيقيين'
      );
    }
    if (period.from > period.to) {
      throw new Error('تاريخ بداية الفترة بعد تاريخ نهايتها');
    }
    return { from: period.from, to: period.to };
  }

  throw new Error('فترة التقرير غير صحيحة');
}

ipcMain.handle('reports:topMedicines', (event, payload) => {
  requirePermission('reports:view');

  const options = typeof payload === 'string'
    ? { period: payload }
    : (payload || {});

  // مدى تاريخ مخصص: «الأكثر مبيعًا»
  // كان بفترات جاهزة فقط كبقية التقارير؛ من/إلى صالحان
  // يحوّلان الفترة لكائن مدى يفهمه periodFilter، وأي صيغة
  // فاسدة تُرفض برسالة واضحة بدل تجاهل صامت.
  let period = options.period;

  if (options.from != null || options.to != null) {
    if (!isRealReportDate(options.from) ||
        !isRealReportDate(options.to)) {
      throw new Error('راجع تاريخ بداية ونهاية المدى المطلوب');
    }

    if (options.from > options.to) {
      throw new Error('تاريخ البداية بعد تاريخ النهاية — راجع المدى');
    }

    period = { from: options.from, to: options.to };
  }

  period = validateReportPeriod(period);

  if (
    options.sort !== undefined && options.sort !== null &&
    options.sort !== '' &&
    !['quantity', 'profit', 'revenue'].includes(options.sort)
  ) {
    throw new Error('ترتيب تقرير الأكثر مبيعًا غير صحيح');
  }

  let limit = Number(options.limit);

  if (!Number.isInteger(limit) || limit < 1) {
    limit = 20;
  }

  if (limit > 100) {
    limit = 100;
  }

  // ترتيب النتائج
  // كان الترتيب بالكمية فقط، والمالك يريد أحيانًا
  // «الأعلى ربحًا» أو «الأعلى إيرادًا»؛ الخيارات قائمة
  // بيضاء ثابتة فلا يصل أي نص حر إلى ORDER BY.
  const orderBy = options.sort === 'profit'
    ? 'profit DESC, revenue DESC'
    : options.sort === 'revenue'
      ? 'revenue DESC, profit DESC'
      : 'net_qty DESC, revenue DESC';

  // الأكثر مبيعًا في الفترة: لكل دواء كمية مباعة ومرتجعة من
  // المبيعات وإيراد من بنود الفواتير والمرتجعات، وتكلفة من
  // تشغيلات البيع مطروحًا منها تكلفة تشغيلات المرتجعات
  // المستردة، والربح هو الفرق.
  // إيراد بعد الخصم: إيراد البيع
  // هنا = مجموع (إجمالي كل بند × معامل فاتورته: صافيها ÷
  // مجموع بنودها) فيوزَّع خصم الفاتورة على بنودها تناسبيًا،
  // وقيمة المرتجعات مخزونة بعد الخصم أصلًا، فيتطابق ربح الصنف
  // مع تقرير الأرباح العام بدل أن يتضخم بالخصم الممنوح.
  // البيع بالشريط: كميات الدواء المعرّف
  // شرائطه تُعبَّر هنا بأصغر وحدة متعقبة له — الشريط — فبند
  // العلبة يُحتسب بعدد شرائطه وبند الشريط كما هو، وتُرجع
  // strips_per_box مع الصف حتى تعرض الواجهة الصافي متقسمًا
  // (علب + شرائط). دواء بلا تعريف يبقى عدده بالعلب كما كان.
  // التكلفة تجمع تخصيصات التشغيلات وتخصيصات الفرط معًا.
  return db.prepare(`
    SELECT
      m.id AS medicine_id,
      m.name AS name,
      m.barcode AS barcode,
      m.strips_per_box AS strips_per_box,
      m.tablets_per_box AS tablets_per_box,
      COALESCE(sold.sold_qty, 0) AS sold_qty,
      COALESCE(ret.returned_qty, 0) AS returned_qty,
      COALESCE(sold.sold_qty, 0) -
        COALESCE(ret.returned_qty, 0) AS net_qty,
      COALESCE(sold.revenue, 0) -
        COALESCE(ret.revenue, 0) AS revenue,
      (COALESCE(sold_cost.cost, 0) +
        COALESCE(sold_opened_cost.cost, 0)) -
        (COALESCE(ret_cost.cost, 0) +
          COALESCE(ret_opened_cost.cost, 0)) AS cost,
      (COALESCE(sold.revenue, 0) - COALESCE(ret.revenue, 0)) -
        ((COALESCE(sold_cost.cost, 0) +
          COALESCE(sold_opened_cost.cost, 0)) -
          (COALESCE(ret_cost.cost, 0) +
            COALESCE(ret_opened_cost.cost, 0))) AS profit
    FROM medicines m
    LEFT JOIN (
      SELECT
        si.medicine_id AS medicine_id,
        SUM(si.quantity * CASE
          WHEN si.unit = 2 THEN 1
          WHEN si.unit = 1 THEN COALESCE(
            med.tablets_per_box / med.strips_per_box, 1)
          ELSE COALESCE(
            med.tablets_per_box, med.strips_per_box, 1)
        END) AS sold_qty,
        SUM(CASE WHEN si.cost_recorded = 1
          THEN si.line_total * s.total / NULLIF((
            SELECT SUM(si2.line_total)
            FROM sale_items si2
            WHERE si2.sale_id = si.sale_id
          ), 0)
          ELSE 0 END) AS revenue
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      JOIN medicines med ON med.id = si.medicine_id
      WHERE 1 = 1
      ${periodFilter(period, 's')}
      GROUP BY si.medicine_id
    ) sold ON sold.medicine_id = m.id
    LEFT JOIN (
      SELECT
        si.medicine_id AS medicine_id,
        SUM(sib.quantity * sib.unit_cost) AS cost
      FROM sale_item_batches sib
      JOIN sale_items si
        ON si.id = sib.sale_item_id AND si.cost_recorded = 1
      JOIN sales s ON s.id = si.sale_id
      WHERE 1 = 1
      ${periodFilter(period, 's')}
      GROUP BY si.medicine_id
    ) sold_cost ON sold_cost.medicine_id = m.id
    LEFT JOIN (
      SELECT
        si.medicine_id AS medicine_id,
        SUM(sio.total_cost) AS cost
      FROM sale_item_opened sio
      JOIN sale_items si
        ON si.id = sio.sale_item_id AND si.cost_recorded = 1
      JOIN sales s ON s.id = si.sale_id
      WHERE 1 = 1
      ${periodFilter(period, 's')}
      GROUP BY si.medicine_id
    ) sold_opened_cost ON sold_opened_cost.medicine_id = m.id
    LEFT JOIN (
      SELECT
        si.medicine_id AS medicine_id,
        SUM(sri.quantity * CASE
          WHEN si.unit = 2 THEN 1
          WHEN si.unit = 1 THEN COALESCE(
            med.tablets_per_box / med.strips_per_box, 1)
          ELSE COALESCE(
            med.tablets_per_box, med.strips_per_box, 1)
        END) AS returned_qty,
        SUM(CASE WHEN si.cost_recorded = 1
          THEN sri.line_total ELSE 0 END) AS revenue
      FROM sale_return_items sri
      JOIN sale_items si ON si.id = sri.sale_item_id
      JOIN medicines med ON med.id = si.medicine_id
      JOIN sale_returns sr ON sr.id = sri.sale_return_id
      WHERE 1 = 1
      ${periodFilter(period, 'sr')}
      GROUP BY si.medicine_id
    ) ret ON ret.medicine_id = m.id
    LEFT JOIN (
      SELECT
        si.medicine_id AS medicine_id,
        SUM(srib.quantity * srib.unit_cost) AS cost
      FROM sale_return_item_batches srib
      JOIN sale_return_items sri
        ON sri.id = srib.sale_return_item_id
      JOIN sale_items si
        ON si.id = sri.sale_item_id AND si.cost_recorded = 1
      JOIN sale_returns sr ON sr.id = sri.sale_return_id
      WHERE 1 = 1
      ${periodFilter(period, 'sr')}
      GROUP BY si.medicine_id
    ) ret_cost ON ret_cost.medicine_id = m.id
    LEFT JOIN (
      SELECT
        si.medicine_id AS medicine_id,
        SUM(srio.total_cost) AS cost
      FROM sale_return_item_opened srio
      JOIN sale_return_items sri
        ON sri.id = srio.sale_return_item_id
      JOIN sale_items si
        ON si.id = sri.sale_item_id AND si.cost_recorded = 1
      JOIN sale_returns sr ON sr.id = sri.sale_return_id
      WHERE 1 = 1
      ${periodFilter(period, 'sr')}
      GROUP BY si.medicine_id
    ) ret_opened_cost ON ret_opened_cost.medicine_id = m.id
    WHERE COALESCE(sold.sold_qty, 0) > 0
      OR COALESCE(ret.returned_qty, 0) > 0
    ORDER BY ${orderBy}
    LIMIT ?
  `).all(limit);
});

ipcMain.handle('reports:medicineMovement', (event, payload) => {
  requirePermission('reports:view');

  const options = payload || {};
  const medicineId = Number(options.medicineId);
  let period = options.period;

  if (options.from != null || options.to != null) {
    if (!isRealReportDate(options.from) ||
        !isRealReportDate(options.to)) {
      throw new Error('راجع تاريخ بداية ونهاية المدى المطلوب');
    }
    if (options.from > options.to) {
      throw new Error('تاريخ البداية بعد تاريخ النهاية — راجع المدى');
    }
    period = { from: options.from, to: options.to };
  }

  period = validateReportPeriod(period);

  if (!Number.isInteger(medicineId) || medicineId < 1) {
    throw new Error('رقم الدواء غير صحيح');
  }

  const medicine = db.prepare(`
    SELECT id, name, barcode, strips_per_box, tablets_per_box
    FROM medicines
    WHERE id = ?
  `).get(medicineId);

  if (!medicine) {
    throw new Error('الدواء غير موجود');
  }

  // كارت حركة صنف واحد في الفترة: مشتريات ومبيعات ومرتجعات
  // بنوعيها وتسويات الجرد، ثم رصيده الحالي ومنتهيه الآن
  // (الرصيد الحالي بلا فلتر فترة لأنه حالة لحظية، وبنفس تعريف
  // medicines:getAll: الصالح غير المنتهي منفصل عن المنتهي).
  const movement = db.prepare(`
    SELECT
      (
        SELECT COALESCE(SUM(pi.quantity), 0)
        FROM purchase_items pi
        JOIN purchases p ON p.id = pi.purchase_id
        WHERE pi.medicine_id = ?
        ${periodFilter(period, 'p')}
      ) AS purchased_qty,

      (
        SELECT COALESCE(SUM(pi.quantity * pi.purchase_price), 0)
        FROM purchase_items pi
        JOIN purchases p ON p.id = pi.purchase_id
        WHERE pi.medicine_id = ?
        ${periodFilter(period, 'p')}
      ) AS purchase_cost,

      (
        SELECT COALESCE(SUM(si.quantity), 0)
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        WHERE si.medicine_id = ?
        ${periodFilter(period, 's')}
      ) AS sold_qty,

      (
        SELECT COALESCE(SUM(si.line_total * s.total / NULLIF((
          SELECT SUM(si2.line_total)
          FROM sale_items si2
          WHERE si2.sale_id = si.sale_id
        ), 0)), 0)
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        WHERE si.medicine_id = ?
        ${periodFilter(period, 's')}
      ) AS revenue,

      (
        SELECT COALESCE(SUM(sri.quantity), 0)
        FROM sale_return_items sri
        JOIN sale_items si ON si.id = sri.sale_item_id
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE si.medicine_id = ?
        ${periodFilter(period, 'sr')}
      ) AS sales_returned_qty,

      (
        SELECT COALESCE(SUM(sri.line_total), 0)
        FROM sale_return_items sri
        JOIN sale_items si ON si.id = sri.sale_item_id
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE si.medicine_id = ?
        ${periodFilter(period, 'sr')}
      ) AS returns_value,

      (
        SELECT COALESCE(SUM(pri.quantity), 0)
        FROM purchase_return_items pri
        JOIN purchase_returns pr ON pr.id = pri.purchase_return_id
        JOIN purchase_items pi ON pi.id = pri.purchase_item_id
        WHERE pi.medicine_id = ?
        ${periodFilter(period, 'pr')}
      ) AS purchase_returned_qty,

      (
        SELECT COALESCE(SUM(ic.difference), 0)
        FROM inventory_counts ic
        WHERE ic.medicine_id = ?
        ${periodFilter(period, 'ic')}
      ) AS adjustments_net,

      (
        SELECT COALESCE(SUM(b.quantity), 0)
        FROM batches b
        WHERE b.medicine_id = ?
          AND b.quantity > 0
          AND date(b.expiry_date) >= date('now', 'localtime')
      ) AS current_stock,

      (
        SELECT COALESCE(SUM(b.quantity), 0)
        FROM batches b
        WHERE b.medicine_id = ?
          AND b.quantity > 0
          AND date(b.expiry_date) < date('now', 'localtime')
      ) AS expired_stock
  `).get(
    medicineId, medicineId, medicineId, medicineId, medicineId,
    medicineId, medicineId, medicineId, medicineId, medicineId
  );

  // البيع بالشريط: حقول إضافية للدواء المعرّف
  // شرائطه — رصيده المفتوح الحالي (صالح/منتهٍ)، ومبيعاته
  // ومرتجعاته مقسمة علبًا وشرائط في الفترة نفسها، وتسويات جرد
  // شرائطه، ورصيده الكلي متقسمًا (علب + شرائط) كما في كل
  // عروض المخزون. الحقول التاريخية أعلاه تبقى كما هي (كمية
  // مباعة/مرتجعة بمجموع وحدات بنودها) لتوافق العروض القائمة،
  // والتقسيم الدقيق في الحقول الجديدة. الاستعلامات هنا منفصلة
  // حتى يبقى استعلام الحركة الأساسي أعلاه كما هو حرفيًا.
  const stripsPerBox = medicine.strips_per_box || null;
  const tabletsPerBox = medicine.tablets_per_box || null;

  const openedRow = db.prepare(`
    SELECT
      COALESCE(SUM(CASE
        WHEN tablets_per_strip IS NULL AND
          date(expiry_date) >= date('now', 'localtime')
        THEN strips_remaining ELSE 0 END), 0) AS opened_stock,
      COALESCE(SUM(CASE
        WHEN tablets_per_strip IS NULL AND
          date(expiry_date) < date('now', 'localtime')
        THEN strips_remaining ELSE 0 END), 0) AS expired_opened_stock,
      COALESCE(SUM(CASE
        WHEN tablets_per_strip IS NOT NULL AND
          date(expiry_date) >= date('now', 'localtime')
        THEN strips_remaining ELSE 0 END), 0) AS opened_tablets_stock,
      COALESCE(SUM(CASE
        WHEN tablets_per_strip IS NOT NULL AND
          date(expiry_date) < date('now', 'localtime')
        THEN strips_remaining ELSE 0 END), 0) AS expired_opened_tablets_stock
    FROM opened_stock
    WHERE medicine_id = ? AND strips_remaining > 0
  `).get(medicineId);

  const unitSplit = db.prepare(`
    SELECT
      (
        SELECT COALESCE(SUM(si.quantity), 0)
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        WHERE si.medicine_id = ? AND si.unit = 0
        ${periodFilter(period, 's')}
      ) AS sold_boxes_qty,
      (
        SELECT COALESCE(SUM(si.quantity), 0)
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        WHERE si.medicine_id = ? AND si.unit = 1
        ${periodFilter(period, 's')}
      ) AS sold_strips_qty,
      (
        SELECT COALESCE(SUM(sri.quantity), 0)
        FROM sale_return_items sri
        JOIN sale_items si ON si.id = sri.sale_item_id
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE si.medicine_id = ? AND si.unit = 0
        ${periodFilter(period, 'sr')}
      ) AS returned_boxes_qty,
      (
        SELECT COALESCE(SUM(sri.quantity), 0)
        FROM sale_return_items sri
        JOIN sale_items si ON si.id = sri.sale_item_id
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE si.medicine_id = ? AND si.unit = 1
        ${periodFilter(period, 'sr')}
      ) AS returned_strips_qty,
      (
        SELECT COALESCE(SUM(ic.difference), 0)
        FROM inventory_counts ic
        WHERE ic.medicine_id = ? AND ic.unit = 1
        ${periodFilter(period, 'ic')}
      ) AS strip_adjustments_net,
      (
        SELECT COALESCE(SUM(si.quantity), 0)
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        WHERE si.medicine_id = ? AND si.unit = 2
        ${periodFilter(period, 's')}
      ) AS sold_tablets_qty,
      (
        SELECT COALESCE(SUM(sri.quantity), 0)
        FROM sale_return_items sri
        JOIN sale_items si ON si.id = sri.sale_item_id
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE si.medicine_id = ? AND si.unit = 2
        ${periodFilter(period, 'sr')}
      ) AS returned_tablets_qty,
      (
        SELECT COALESCE(SUM(ic.difference), 0)
        FROM inventory_counts ic
        WHERE ic.medicine_id = ? AND ic.unit = 2
        ${periodFilter(period, 'ic')}
      ) AS tablet_adjustments_net,
      (
        SELECT COALESCE(SUM(ic.difference), 0)
        FROM inventory_counts ic
        WHERE ic.medicine_id = ? AND ic.unit = 0
        ${periodFilter(period, 'ic')}
      ) AS box_adjustments_net
  `).get(
    medicineId, medicineId, medicineId, medicineId, medicineId,
    medicineId, medicineId, medicineId, medicineId
  );

  const totalStripsNow = stripsPerBox && !tabletsPerBox
    ? movement.current_stock * stripsPerBox + openedRow.opened_stock
    : null;

  // مخزون دواء البرشامات الحالي بالبرشامات
  const totalTabletsNow = tabletsPerBox
    ? movement.current_stock * tabletsPerBox +
      openedRow.opened_tablets_stock
    : null;
  const tabletsPerStripNow = tabletsPerBox
    ? tabletsPerBox / stripsPerBox
    : null;

  // الإيراد المعروض صافي: بعد خصم الفاتورة الموزع وبعد قيمة
  // المرتجعات (كما في الأكثر مبيعًا)، مع إظهار قيمة المرتجعات
  // وصافي الكمية منفصلين في الكارت.
  return {
    medicine_id: medicine.id,
    name: medicine.name,
    barcode: medicine.barcode,
    purchased_qty: movement.purchased_qty,
    purchase_cost: movement.purchase_cost,
    sold_qty: movement.sold_qty,
    revenue: movement.revenue - movement.returns_value,
    returns_value: movement.returns_value,
    sales_returned_qty: movement.sales_returned_qty,
    net_qty: movement.sold_qty - movement.sales_returned_qty,
    purchase_returned_qty: movement.purchase_returned_qty,
    adjustments_net: movement.adjustments_net,
    current_stock: movement.current_stock,
    expired_stock: movement.expired_stock,
    strips_per_box: stripsPerBox,
    tablets_per_box: tabletsPerBox,
    opened_stock: openedRow.opened_stock,
    expired_opened_stock: openedRow.expired_opened_stock,
    opened_tablets_stock: openedRow.opened_tablets_stock,
    expired_opened_tablets_stock: openedRow.expired_opened_tablets_stock,
    sold_boxes_qty: unitSplit.sold_boxes_qty,
    sold_strips_qty: unitSplit.sold_strips_qty,
    returned_boxes_qty: unitSplit.returned_boxes_qty,
    returned_strips_qty: unitSplit.returned_strips_qty,
    strip_adjustments_net: unitSplit.strip_adjustments_net,
    sold_tablets_qty: unitSplit.sold_tablets_qty,
    returned_tablets_qty: unitSplit.returned_tablets_qty,
    tablet_adjustments_net: unitSplit.tablet_adjustments_net,
    box_adjustments_net: unitSplit.box_adjustments_net,
    current_boxes: totalTabletsNow !== null
      ? Math.floor(totalTabletsNow / tabletsPerBox)
      : totalStripsNow === null
        ? null
        : Math.floor(totalStripsNow / stripsPerBox),
    current_strips: totalTabletsNow !== null
      ? Math.floor(
          (totalTabletsNow % tabletsPerBox) / tabletsPerStripNow
        )
      : totalStripsNow === null
        ? null
        : totalStripsNow % stripsPerBox,
    current_tablets: totalTabletsNow !== null
      ? (totalTabletsNow % tabletsPerBox) % tabletsPerStripNow
      : null
  };
});

// سلسلة الدرج التكاملية: الورديات تكمل بعضها طول اليوم في
// كل وسائل الدفع، فلا خانة فكة. المتوقع = معدود آخر تقفيل
// سابق + صافي حركات الدرج بعده حتى نهاية الفترة، بكل
// المنفذين، فالفكة الباقية لا تصنع فرقًا وهميًا. تسوية
// المالك تقطع السلسلة وتبدأ الوردية التالية من صفر في كل
// الوسائل. حد القطع بمعرّف آخر حركة كان موجودًا قبله
// (cashbox_cutoff_id) لا بالثانية وحدها: حركة في بقية
// ثانية القطع ختمها نفس الثانية لكن معرّفها بعده فتدخل
// السلسلة التالية ولا تضيع. الصفوف القديمة بلا حد تعمل
// بالحد الزمني كما كانت. تسوية بلا أي تقفيل سابق تحسب
// الدرج كله من أول حركة، فلا تسجل صفرًا والفكة موجودة.
// «اليوم» للإجمالي التراكمي: اليوم المحلي لنهاية الفترة،
// وكل وسيلة صافية من بيع وسداد ومرتجع ومدفوعات موردين
// ومرتجعات شراء بوسيلتها. حدث التسوية نفسه يقطع السلسلة،
// لا وقوع حركة درج بينها وبين التقفيل: إن لم تقع حركة
// تساوى حدّا الحركات وبقي ترتيب الحدثين هو الحاسم، فلا
// يفتح التالي برصيد ما قبل التسوية ولا يستلمها ثانية.
// تقفيل صفري الطول أُدخل بعد فترته الماضية بزمن لا يصلح
// أساسًا للسلسلة، فلا يزرع معدوده رصيد أول وهميًا.
function shiftChainContext(fromIso, toIso, options) {
  const forSettlement = Boolean(options && options.forSettlement);
  const previousBoundIso = forSettlement ? toIso : fromIso;

  const previous = db.prepare(`
    SELECT id, period_from, period_to, counted_cents,
           created_at, cashbox_cutoff_id
    FROM shift_closings
    WHERE datetime(period_to) <= datetime(?)
      AND NOT (
        datetime(period_from) = datetime(period_to)
        AND datetime(created_at) >
          datetime(period_to, '+2 seconds')
      )
    ORDER BY datetime(period_to) DESC, id DESC
    LIMIT 1
  `).get(previousBoundIso);

  const settlement = db.prepare(`
    SELECT id, amount_cents, created_at, cashbox_cutoff_id,
           sales_cutoff_id, customer_payments_cutoff_id,
           sale_returns_cutoff_id, purchases_cutoff_id,
           supplier_payments_cutoff_id,
           purchase_returns_cutoff_id,
           expense_movements_cutoff_id
    FROM owner_settlements
    WHERE datetime(created_at) <= datetime(?)
    ORDER BY datetime(created_at) DESC, id DESC
    LIMIT 1
  `).get(toIso);

  // التسوية تقطع ما لم يبتلعها تقفيل عدّ الدرج بعدها.
  // خارج فترة التقفيل يحسم الوقت الفعّال: تسوية بعد نهاية
  // فترته تقطع ولو أُدخل تقفيله متأخرًا بعدها، وتقفيل
  // فترته تبدأ بعدها يبتلعها. داخل فترته أو عند حدّها
  // يحسم ترتيب إدخال الحدثين في التدقيق، فتسوية صفرية
  // بلا حركة خروج لا تمحو معدود تقفيل وقع بعدها، وتسوية
  // وقعت بعد تقفيل بلا حركة بينهما تقطع رغم تساوي الحدين.
  let settlementCuts = false;
  if (settlement) {
    if (!previous) {
      settlementCuts = true;
    } else {
      const settlementTime =
        new Date(settlement.created_at).getTime();
      const previousFromTime =
        new Date(previous.period_from).getTime();
      const previousToTime =
        new Date(previous.period_to).getTime();

      if (settlementTime > previousToTime) {
        settlementCuts = true;
      } else if (settlementTime < previousFromTime) {
        settlementCuts = false;
      } else {
        const settlementAudit = db.prepare(`
          SELECT MAX(id) AS id FROM audit_log
          WHERE action = 'owner_settlement'
            AND entity = 'owner_settlements'
            AND entity_id = ?
        `).get(settlement.id);
        const closingAudit = db.prepare(`
          SELECT MAX(id) AS id FROM audit_log
          WHERE action = 'shift_close'
            AND entity = 'shift_closings'
            AND entity_id = ?
        `).get(previous.id);

        if (settlementAudit && settlementAudit.id !== null &&
            closingAudit && closingAudit.id !== null) {
          settlementCuts =
            Number(settlementAudit.id) > Number(closingAudit.id);
        } else if (
          settlement.cashbox_cutoff_id !== null &&
          settlement.cashbox_cutoff_id !== undefined &&
          previous.cashbox_cutoff_id !== null &&
          previous.cashbox_cutoff_id !== undefined
        ) {
          // صفوف قديمة بلا تدقيق: حد أكبر يعني حركة بين
          // التقفيل والتسوية. التساوي مع مبلغ موجب يعني
          // حركة خروج التسوية نفسها لم تدخل حد التقفيل،
          // فالتسوية بعده. التساوي الصفري يبقي المعدود.
          settlementCuts =
            settlement.cashbox_cutoff_id >
              previous.cashbox_cutoff_id ||
            (settlement.cashbox_cutoff_id ===
              previous.cashbox_cutoff_id &&
              Number(settlement.amount_cents) > 0);
        } else {
          settlementCuts =
            settlementTime >= previousToTime &&
            new Date(
              String(previous.created_at).replace(' ', 'T') + 'Z'
            ).getTime() <= settlementTime;
        }
      }
    }
  }

  const openingCents = settlementCuts
    ? 0
    : previous ? previous.counted_cents : 0;
  // بلا تقفيل سابق ولا تسوية قاطعة: مرساة السلسلة بداية
  // التشغيل كلها لا بداية فترة هذا التقفيل، فأول تقفيل
  // بفترة تبدأ بعد بيع لا يمسح كاش ما قبل فترته من الدرج.
  const chainFromIso = settlementCuts
    ? settlement.created_at
    : previous
      ? previous.period_to
      : '1970-01-01T00:00:00.000Z';
  const cutoffId = settlementCuts
    ? settlement.cashbox_cutoff_id
    : previous
      ? previous.cashbox_cutoff_id
      : null;

  // حد المعرّف مقيد بنافذة ثانية القطع: حركة مؤرخة بأثر
  // رجعي قبل فترة التقفيل السابق لا تدخل السلسلة من باب
  // معرّفها الجديد، وحركة بقية ثانية القطع وحدها تنجو.
  const cutoffFromIso = new Date(
    new Date(chainFromIso).getTime() - 1000
  ).toISOString();
  // تقسيم صافي السلسلة لمنفذ الوردية ومنفذين آخرين وبلا
  // منفذ، بنفس نافذة السلسلة وحدها بالضبط، حتى يفسر ملخص
  // الوردية حركة حساب آخر على نفس الجهاز بسطر واحد وتقفل
  // المعادلة: أول الفترة + صافي صاحبها + صافي الآخرين
  // وبلا منفذ = الدرج، بلا تغيير أي حساب نقدية أو تقفيل.
  const splitTargetId = options && options.targetUserId !== undefined
    ? Number(options.targetUserId) : null;
  const chainSelect = `
        SELECT COALESCE(SUM(CASE
          WHEN direction = 'in' THEN amount ELSE -amount END), 0)
          AS net,
          COALESCE(SUM(CASE WHEN created_by = ? THEN CASE
            WHEN direction = 'in' THEN amount ELSE -amount END
            ELSE 0 END), 0) AS target_net,
          COALESCE(SUM(CASE WHEN created_by IS NOT NULL
            AND created_by <> ? THEN CASE
            WHEN direction = 'in' THEN amount ELSE -amount END
            ELSE 0 END), 0) AS other_net,
          COALESCE(SUM(CASE WHEN created_by IS NULL THEN CASE
            WHEN direction = 'in' THEN amount ELSE -amount END
            ELSE 0 END), 0) AS unattributed_net,
          COALESCE(SUM(CASE WHEN created_by IS NOT NULL
            AND created_by <> ? THEN 1 ELSE 0 END), 0)
            AS other_count
        FROM cashbox_transactions
        WHERE source <> 'owner_settlement'`;
  const chain = cutoffId !== null && cutoffId !== undefined
    ? db.prepare(chainSelect + `
          AND id > ?
          AND datetime(created_at) >= datetime(?)
          AND datetime(created_at) < datetime(?)
      `).get(splitTargetId, splitTargetId, splitTargetId,
        cutoffId, cutoffFromIso, toIso)
    : db.prepare(chainSelect + `
          AND datetime(created_at) >= datetime(?)
          AND datetime(created_at) < datetime(?)
      `).get(splitTargetId, splitTargetId, splitTargetId,
        chainFromIso, toIso);

  const chainNetCents = Math.round(chain.net * 100);

  // يوم نهاية الفترة محليًا؛ نهاية عند منتصف الليل بالضبط
  // تنتمي لليوم الذي انتهى توًا لا لليوم الجديد الفارغ.
  const toDate = new Date(toIso);
  const dayRef = new Date(Math.max(
    new Date(fromIso).getTime(), toDate.getTime() - 1
  ));
  const dayStart = new Date(
    dayRef.getFullYear(), dayRef.getMonth(), dayRef.getDate()
  );
  // إجمالي اليوم يتصفر عند تسوية اليوم نفسها ولو ابتلعها
  // تقفيل لاحق أساسًا للدرج؛ فالتقفيل لا يعيد ما قبل
  // التسوية إلى إجمالي يوم ما بعدها.
  const settlementResetsDay = Boolean(settlement) &&
    new Date(settlement.created_at).getTime() >=
      dayStart.getTime();
  const dayFromIso = settlementResetsDay
    ? settlement.created_at
    : dayStart.toISOString();

  // نافذة اليوم بعد تسوية اليوم بحدود معرّفاتها إن وُجدت،
  // فحركة وسيلة غير نقدية في بقية ثانية التسوية تدخل
  // إجمالي يومها الجديد ولا تضيع مع ختم الثانية.
  const dayWindow = (cutoffColumn) => {
    const cutoff = settlementResetsDay
      ? settlement[cutoffColumn]
      : null;
    if (cutoff !== null && cutoff !== undefined &&
        settlementResetsDay) {
      return {
        clause:
          'id > ? ' +
          'AND datetime(created_at) >= datetime(?) ' +
          'AND datetime(created_at) < datetime(?)',
        params: [
          cutoff,
          new Date(
            new Date(settlement.created_at).getTime() - 1000
          ).toISOString(),
          toIso
        ]
      };
    }
    return {
      clause:
        'datetime(created_at) >= datetime(?) ' +
        'AND datetime(created_at) < datetime(?)',
      params: [dayFromIso, toIso]
    };
  };

  const salesWindow = dayWindow('sales_cutoff_id');
  const daySales = db.prepare(`
    SELECT
      COALESCE(SUM(paid_card), 0) AS card_total,
      COALESCE(SUM(paid_wallet), 0) AS wallet_total,
      COALESCE(SUM(paid_instapay), 0) AS instapay_total
    FROM sales
    WHERE ${salesWindow.clause}
  `).get(...salesWindow.params);

  const paymentsWindow =
    dayWindow('customer_payments_cutoff_id');
  const dayPayments = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN payment_method = 'card'
        THEN amount ELSE 0 END), 0) AS card_total,
      COALESCE(SUM(CASE WHEN payment_method = 'wallet'
        THEN amount ELSE 0 END), 0) AS wallet_total,
      COALESCE(SUM(CASE WHEN payment_method = 'instapay'
        THEN amount ELSE 0 END), 0) AS instapay_total
    FROM customer_payments
    WHERE ${paymentsWindow.clause}
  `).get(...paymentsWindow.params);

  const returnsWindow = dayWindow('sale_returns_cutoff_id');
  const dayReturns = db.prepare(`
    SELECT
      COALESCE(SUM(card_refund), 0) AS card_total,
      COALESCE(SUM(wallet_refund), 0) AS wallet_total,
      COALESCE(SUM(instapay_refund), 0) AS instapay_total
    FROM sale_returns
    WHERE ${returnsWindow.clause}
  `).get(...returnsWindow.params);

  // مدفوعات الموردين غير النقدية تنقص تسوية وسيلتها،
  // وفائض مرتجع شراء غير نقدي يرجع إليها فيزيدها: الصافي
  // هو ما يطابق كشف الوسيلة. الكاش داخل حركات الدرج.
  const purchasesWindow = dayWindow('purchases_cutoff_id');
  const dayPurchaseOut = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN payment_method = 'card'
        THEN paid ELSE 0 END), 0) AS card_total,
      COALESCE(SUM(CASE WHEN payment_method = 'wallet'
        THEN paid ELSE 0 END), 0) AS wallet_total,
      COALESCE(SUM(CASE WHEN payment_method = 'instapay'
        THEN paid ELSE 0 END), 0) AS instapay_total
    FROM (
      SELECT COALESCE(paid_now, total) AS paid,
             COALESCE(payment_method, 'cash') AS payment_method,
             id, created_at
      FROM purchases
    )
    WHERE payment_method <> 'cash'
      AND ${purchasesWindow.clause}
  `).get(...purchasesWindow.params);

  const supplierPaymentsWindow =
    dayWindow('supplier_payments_cutoff_id');
  const daySupplierPayments = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN payment_method = 'card'
        THEN amount ELSE 0 END), 0) AS card_total,
      COALESCE(SUM(CASE WHEN payment_method = 'wallet'
        THEN amount ELSE 0 END), 0) AS wallet_total,
      COALESCE(SUM(CASE WHEN payment_method = 'instapay'
        THEN amount ELSE 0 END), 0) AS instapay_total
    FROM supplier_payments
    WHERE payment_method <> 'cash'
      AND ${supplierPaymentsWindow.clause}
  `).get(...supplierPaymentsWindow.params);

  const purchaseReturnsWindow =
    dayWindow('purchase_returns_cutoff_id');
  const dayPurchaseReturns = db.prepare(`
    SELECT
      COALESCE(SUM(card_refund), 0) AS card_total,
      COALESCE(SUM(wallet_refund), 0) AS wallet_total,
      COALESCE(SUM(instapay_refund), 0) AS instapay_total
    FROM purchase_returns
    WHERE ${purchaseReturnsWindow.clause}
  `).get(...purchaseReturnsWindow.params);

  const expenseMovementsWindow =
    dayWindow('expense_movements_cutoff_id');
  const dayExpenseMovements = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN payment_method = 'card'
        THEN CASE WHEN direction = 'out'
          THEN amount ELSE -amount END ELSE 0 END), 0)
        AS card_total,
      COALESCE(SUM(CASE WHEN payment_method = 'wallet'
        THEN CASE WHEN direction = 'out'
          THEN amount ELSE -amount END ELSE 0 END), 0)
        AS wallet_total,
      COALESCE(SUM(CASE WHEN payment_method = 'instapay'
        THEN CASE WHEN direction = 'out'
          THEN amount ELSE -amount END ELSE 0 END), 0)
        AS instapay_total
    FROM expense_movements
    WHERE payment_method <> 'cash'
      AND ${expenseMovementsWindow.clause}
  `).get(...expenseMovementsWindow.params);

  const cashWindow = dayWindow('cashbox_cutoff_id');
  const dayCash = db.prepare(`
    SELECT COALESCE(SUM(CASE
      WHEN direction = 'in' THEN amount ELSE -amount END), 0) AS net
    FROM cashbox_transactions
    WHERE source <> 'owner_settlement'
      AND ${cashWindow.clause}
  `).get(...cashWindow.params);

  const cents = (value) => Math.round(value * 100);
  const supplierOutCents = (method) =>
    cents(dayPurchaseOut[method]) +
    cents(daySupplierPayments[method]) -
    cents(dayPurchaseReturns[method]);

  return {
    previous_closing_id: previous ? previous.id : null,
    settlement_id: settlementCuts ? settlement.id : null,
    opening_cents: openingCents,
    chain_from: chainFromIso,
    chain_net_cents: chainNetCents,
    target_chain_net_cents: Math.round(chain.target_net * 100),
    other_chain_net_cents: Math.round(chain.other_net * 100),
    other_chain_count: Number(chain.other_count) || 0,
    unattributed_chain_net_cents:
      Math.round(chain.unattributed_net * 100),
    expected_cents: openingCents + chainNetCents,
    day_from: dayFromIso,
    day_cash_cents: cents(dayCash.net),
    day_card_cents: cents(
      daySales.card_total + dayPayments.card_total -
        dayReturns.card_total
    ) - supplierOutCents('card_total') -
      cents(dayExpenseMovements.card_total),
    day_wallet_cents: cents(
      daySales.wallet_total + dayPayments.wallet_total -
        dayReturns.wallet_total
    ) - supplierOutCents('wallet_total') -
      cents(dayExpenseMovements.wallet_total),
    day_instapay_cents: cents(
      daySales.instapay_total + dayPayments.instapay_total -
        dayReturns.instapay_total
    ) - supplierOutCents('instapay_total') -
      cents(dayExpenseMovements.instapay_total)
  };
}

// أكبر معرّف صف كان موجودًا قبل لحظة قطع: حد السلسلة
// التالية بلا اعتماد على دقة الثانية.
function maxRowId(table) {
  const row = db.prepare(
    'SELECT COALESCE(MAX(id), 0) AS max_id FROM ' + table
  ).get();
  return row ? Number(row.max_id) || 0 : 0;
}

function cutoffIdBefore(table, boundIso) {
  const row = db.prepare(
    'SELECT COALESCE(MAX(id), 0) AS max_id FROM ' + table +
    ' WHERE datetime(created_at) < datetime(?)'
  ).get(boundIso);
  return row ? Number(row.max_id) || 0 : 0;
}

// تقفيل الوردية — ملخص نشاط مستخدم واحد في فترة
// (افتراضيًا جلسته الحالية) لتسليم الدرج بورقة لا بالكلام.
// الحراسة: تسجيل الدخول فقط، فكل مستخدم يرى نفسه؛ والمالك
// وحده قد يطلب مستخدمًا آخر بـ userId، وأي userId يرسله غير
// المالك يُتجاهل تمامًا ويُلخَّص لنفسه. الأرقام من جداول
// الحركات نفسها بختم created_by: المبيعات والمرتجعات
// والتحصيلات من جداولها، وحركات الدرج من cashbox_transactions
// مجمعة بالمصدر والاتجاه، وصافي الدرج المتوقع = داخل حركاته
// − خارجها في الفترة بالضبط. الفترات تُقارن بـ datetime
// لأن created_at مخزنة بتوقيت UTC وصيغة ISO المرسلة كذلك.
ipcMain.handle('reports:shiftSummary', (event, payload) => {
  const actor = requireLogin();

  const options = payload || {};

  let targetId = actor.id;

  if (
    actor.role === 'owner' &&
    options.userId !== undefined &&
    options.userId !== null &&
    options.userId !== ''
  ) {
    targetId = Number(options.userId);

    if (!Number.isInteger(targetId) || targetId < 1) {
      throw new Error('رقم المستخدم غير صحيح');
    }
  }

  const target = db.prepare(`
    SELECT id, username, display_name, role
    FROM users
    WHERE id = ?
  `).get(targetId);

  if (!target) {
    throw new Error('المستخدم المطلوب غير موجود');
  }

  // الفترة: قيم from/to المرسلة تُحترم بعد التحقق من صيغتها
  // كتواريخ صالحة. الافتراضي: من بداية جلسة صاحب الجلسة إن
  // كان هو المستهدف نفسه، وإلا من بداية اليوم المحلي، وحتى
  // الآن في الحالتين.
  const now = new Date();

  let fromDate = null;

  if (options.from) {
    fromDate = new Date(options.from);

    if (Number.isNaN(fromDate.getTime())) {
      throw new Error('تاريخ بداية الفترة غير صحيح');
    }
  } else if (targetId === actor.id && actor.startedAt) {
    fromDate = new Date(actor.startedAt);

    // دقة created_at ثانية واحدة بينما بداية الجلسة بالميللي
    // ثانية؛ فبدون التقريب لأعلى قد تدخل عملية من نفس ثانية
    // الدخول لكن قبل الدخول فعليًا في ملخص الوردية الجديدة.
    // التقريب لأعلى لثانية كاملة يجعل حد الوردية آمنًا: لا
    // يُنسب للوافد الجديد إلا ما وقع بعد دخوله بيقين.
    if (fromDate.getMilliseconds() > 0) {
      fromDate = new Date(Math.ceil(fromDate.getTime() / 1000) * 1000);
    }
  } else {
    fromDate = new Date(
      now.getFullYear(), now.getMonth(), now.getDate()
    );
  }

  // نهاية الملخص الحالي بسقف الثانية كالتقفيل والتسوية،
  // فتسوية وقعت توًا بختم مقرّب لأعلى لا تختفي من ملخص
  // يُفتح في بقية ثانيتها ويظهر الدرج قبلها لحظيًا.
  let toDate = new Date(Math.ceil(now.getTime() / 1000) * 1000);

  if (options.to) {
    toDate = new Date(options.to);

    if (Number.isNaN(toDate.getTime())) {
      throw new Error('تاريخ نهاية الفترة غير صحيح');
    }
  }

  if (fromDate.getTime() > toDate.getTime()) {
    // أول ثانية بعد الدخول: بداية الجلسة تُقرَّب لأعلى
    // لثانية كاملة فقد تتجاوز «الآن» بأقل من ثانية؛
    // الملخص فارغ لحظتها لا خطأ يرمي في وجه الكاشير.
    if (!options.from &&
        fromDate.getTime() - toDate.getTime() <= 1000) {
      fromDate = toDate;
    } else {
      throw new Error('بداية الفترة بعد نهايتها');
    }
  }

  const fromIso = fromDate.toISOString();
  const toIso = toDate.toISOString();

  // حدود الفترة نصف مفتوحة
  // عيون» ): كانت النهاية شاملة (<=) فتظهر عملية الثانية
  // الحدّية في ملخصين متتاليين معًا؛ الآن [from, to) فلكل
  // عملية ملخص واحد فقط. الخصومات وإجمالي المرتجعات
  // يُجمعان هنا أيضًا ( وو-م5) لعرضهما في شاشة الوردية
  // وطباعتها — أرقام عرض من نفس الجداول، لا حساب جديد.
  // مدفوع الفيزا/الكارت وحده:
  // الكاشير نفسه يراه عند التقفيل فيراجع مجموع الكارت مع
  // تسوية ماكينة الكارت ويبلّغ المالك بأي فرق. رقم عرض من
  // نفس الجدول ونفس النافذة: لا يُحفظ ولا يدخل أي حساب.
  // فواتير ما قبل تقسيم الدفع paid_cash فيها NULL وpaid_card
  // فيها صفر افتراضيًا فتسهم بصفر كما هو متوقع.
  // المحفظة الإلكترونية وإنستا باي بنفس
  // المنطق حرفيًا — صورة التقفيل كما أكدها المالك: العدّ
  // والفرق للكاش، وكل وسيلة غير نقدية تُراجَع بإجمالي
  // فواتيرها وعددها مع تسويتها.
  const sales = db.prepare(`
    SELECT
      COUNT(*) AS sales_count,
      COALESCE(SUM(s.total), 0) AS sales_total,
      COALESCE(SUM(s.discount), 0) AS discounts_total,
      COALESCE(SUM(s.paid_card), 0) AS card_total,
      COALESCE(SUM(CASE WHEN s.paid_card > 0 THEN 1 ELSE 0 END), 0)
        AS card_count,
      COALESCE(SUM(s.paid_wallet), 0) AS wallet_total,
      COALESCE(SUM(CASE WHEN s.paid_wallet > 0 THEN 1 ELSE 0 END), 0)
        AS wallet_count,
      COALESCE(SUM(s.paid_instapay), 0) AS instapay_total,
      COALESCE(SUM(CASE WHEN s.paid_instapay > 0 THEN 1 ELSE 0 END), 0)
        AS instapay_count
    FROM sales s
    WHERE s.created_by = ?
      AND datetime(s.created_at) >= datetime(?)
      AND datetime(s.created_at) < datetime(?)
  `).get(targetId, fromIso, toIso);

  const returns = db.prepare(`
    SELECT
      COUNT(*) AS returns_count,
      COALESCE(SUM(sr.total_refund), 0) AS returns_total,
      COALESCE(SUM(sr.card_refund), 0) AS card_refund_total,
      COALESCE(SUM(sr.wallet_refund), 0) AS wallet_refund_total,
      COALESCE(SUM(sr.instapay_refund), 0) AS instapay_refund_total,
      COALESCE(SUM(CASE WHEN sr.card_refund > 0 THEN 1 ELSE 0 END), 0)
        AS card_refund_count,
      COALESCE(SUM(CASE WHEN sr.wallet_refund > 0 THEN 1 ELSE 0 END), 0)
        AS wallet_refund_count,
      COALESCE(SUM(CASE WHEN sr.instapay_refund > 0 THEN 1 ELSE 0 END), 0)
        AS instapay_refund_count
    FROM sale_returns sr
    WHERE sr.created_by = ?
      AND datetime(sr.created_at) >= datetime(?)
      AND datetime(sr.created_at) < datetime(?)
  `).get(targetId, fromIso, toIso);

  // تحصيلات الآجل مقسمة بالوسيلة: غير
  // النقدي منها ينضم لسطر تسوية وسيلته مع مبيعاتها بالأسفل
  // حتى يطابق إجمالي الوسيلة كشف تسويتها فعلًا (سداد محفظة
  // يظهر في تسوية المحفظة لا في الدرج)، والنقدي يبقى وحده
  // داخل حركات الخزينة كالمعتاد. الصفوف القديمة وسيلتها
  // 'cash' افتراضيًا لأنها كانت نقد درج فعلًا.
  const customerPayments = db.prepare(`
    SELECT
      COUNT(*) AS payments_count,
      COALESCE(SUM(cp.amount), 0) AS payments_total,
      COALESCE(SUM(CASE
        WHEN COALESCE(cp.payment_method, 'cash') = 'cash'
        THEN cp.amount ELSE 0 END), 0) AS payments_cash_total,
      COALESCE(SUM(CASE
        WHEN cp.payment_method = 'card'
        THEN cp.amount ELSE 0 END), 0) AS payments_card_total,
      COALESCE(SUM(CASE
        WHEN cp.payment_method = 'card' THEN 1 ELSE 0 END), 0)
        AS payments_card_count,
      COALESCE(SUM(CASE
        WHEN cp.payment_method = 'wallet'
        THEN cp.amount ELSE 0 END), 0) AS payments_wallet_total,
      COALESCE(SUM(CASE
        WHEN cp.payment_method = 'wallet' THEN 1 ELSE 0 END), 0)
        AS payments_wallet_count,
      COALESCE(SUM(CASE
        WHEN cp.payment_method = 'instapay'
        THEN cp.amount ELSE 0 END), 0) AS payments_instapay_total,
      COALESCE(SUM(CASE
        WHEN cp.payment_method = 'instapay' THEN 1 ELSE 0 END), 0)
        AS payments_instapay_count
    FROM customer_payments cp
    WHERE cp.created_by = ?
      AND datetime(cp.created_at) >= datetime(?)
      AND datetime(cp.created_at) < datetime(?)
  `).get(targetId, fromIso, toIso);

  // مدفوعات الموردين في فترة المستهدف: المدفوع
  // الآن عند الاستلام ودفعات السداد اللاحقة، مقسمة
  // بالوسيلة. غير النقدي ينقص سطر تسوية وسيلته بالأسفل
  // (مال خرج من حسابها)، والكاش وحده داخل حركات الدرج
  // (out:purchase وout:supplier_payment) فلا يُخصم ثانية.
  const supplierOut = db.prepare(`
    SELECT
      COUNT(*) AS payments_count,
      COALESCE(SUM(amount), 0) AS payments_total,
      COALESCE(SUM(CASE WHEN payment_method = 'cash'
        THEN amount ELSE 0 END), 0) AS cash_total,
      COALESCE(SUM(CASE WHEN payment_method = 'card'
        THEN amount ELSE 0 END), 0) AS card_total,
      COALESCE(SUM(CASE WHEN payment_method = 'card'
        THEN 1 ELSE 0 END), 0) AS card_count,
      COALESCE(SUM(CASE WHEN payment_method = 'wallet'
        THEN amount ELSE 0 END), 0) AS wallet_total,
      COALESCE(SUM(CASE WHEN payment_method = 'wallet'
        THEN 1 ELSE 0 END), 0) AS wallet_count,
      COALESCE(SUM(CASE WHEN payment_method = 'instapay'
        THEN amount ELSE 0 END), 0) AS instapay_total,
      COALESCE(SUM(CASE WHEN payment_method = 'instapay'
        THEN 1 ELSE 0 END), 0) AS instapay_count
    FROM (
      SELECT COALESCE(paid_now, total) AS amount,
             COALESCE(payment_method, 'cash') AS payment_method,
             created_at, created_by
      FROM purchases
      WHERE COALESCE(paid_now, total) > 0
      UNION ALL
      SELECT amount, payment_method, created_at, created_by
      FROM supplier_payments
    )
    WHERE created_by = ?
      AND datetime(created_at) >= datetime(?)
      AND datetime(created_at) < datetime(?)
  `).get(targetId, fromIso, toIso);

  const supplierPayments = db.prepare(`
    SELECT
      COUNT(*) AS payments_count,
      COALESCE(SUM(amount), 0) AS payments_total,
      COALESCE(SUM(CASE WHEN payment_method = 'cash'
        THEN amount ELSE 0 END), 0) AS cash_total,
      COALESCE(SUM(CASE WHEN payment_method = 'card'
        THEN amount ELSE 0 END), 0) AS card_total,
      COALESCE(SUM(CASE WHEN payment_method = 'wallet'
        THEN amount ELSE 0 END), 0) AS wallet_total,
      COALESCE(SUM(CASE WHEN payment_method = 'instapay'
        THEN amount ELSE 0 END), 0) AS instapay_total
    FROM supplier_payments
    WHERE created_by = ?
      AND datetime(created_at) >= datetime(?)
      AND datetime(created_at) < datetime(?)
  `).get(targetId, fromIso, toIso);

  // فائض مرتجعات شراء المستهدف بوسيلته: غير النقدي يرجع
  // لحساب وسيلته فيزيد تسويتها، والكاش داخل الدرج أصلًا.
  const purchaseReturnRefunds = db.prepare(`
    SELECT
      COUNT(*) AS returns_count,
      COALESCE(SUM(cash_refund), 0) AS cash_total,
      COALESCE(SUM(card_refund), 0) AS card_total,
      COALESCE(SUM(wallet_refund), 0) AS wallet_total,
      COALESCE(SUM(instapay_refund), 0) AS instapay_total,
      COALESCE(SUM(CASE WHEN card_refund > 0
        THEN 1 ELSE 0 END), 0) AS card_count,
      COALESCE(SUM(CASE WHEN wallet_refund > 0
        THEN 1 ELSE 0 END), 0) AS wallet_count,
      COALESCE(SUM(CASE WHEN instapay_refund > 0
        THEN 1 ELSE 0 END), 0) AS instapay_count
    FROM purchase_returns
    WHERE created_by = ?
      AND datetime(created_at) >= datetime(?)
      AND datetime(created_at) < datetime(?)
  `).get(targetId, fromIso, toIso);

  // مصروفات المستهدف غير النقدية تنقص تسوية وسيلتها،
  // وعكسها يرجع إليها؛ الكاش داخل حركات الدرج أصلًا.
  const expenseMovements = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN payment_method = 'card'
        THEN CASE WHEN direction = 'out'
          THEN amount ELSE -amount END ELSE 0 END), 0)
        AS card_total,
      COALESCE(SUM(CASE WHEN payment_method = 'wallet'
        THEN CASE WHEN direction = 'out'
          THEN amount ELSE -amount END ELSE 0 END), 0)
        AS wallet_total,
      COALESCE(SUM(CASE WHEN payment_method = 'instapay'
        THEN CASE WHEN direction = 'out'
          THEN amount ELSE -amount END ELSE 0 END), 0)
        AS instapay_total,
      COALESCE(SUM(CASE WHEN payment_method = 'card'
        THEN 1 ELSE 0 END), 0) AS card_count,
      COALESCE(SUM(CASE WHEN payment_method = 'wallet'
        THEN 1 ELSE 0 END), 0) AS wallet_count,
      COALESCE(SUM(CASE WHEN payment_method = 'instapay'
        THEN 1 ELSE 0 END), 0) AS instapay_count
    FROM expense_movements
    WHERE created_by = ?
      AND payment_method <> 'cash'
      AND datetime(created_at) >= datetime(?)
      AND datetime(created_at) < datetime(?)
  `).get(targetId, fromIso, toIso);

  // حركات درج المستهدف مجمعة بالمصدر والاتجاه؛ الاسترداد
  // النقدي للمرتجعات هو صف (out, sale_return) منها نفسه، فلا
  // مصدر ثانٍ قد يختلف عنه.
  const cashboxRows = db.prepare(`
    SELECT
      ct.source AS source,
      ct.direction AS direction,
      COUNT(*) AS movement_count,
      COALESCE(SUM(ct.amount), 0) AS total
    FROM cashbox_transactions ct
    WHERE ct.created_by = ?
      AND datetime(ct.created_at) >= datetime(?)
      AND datetime(ct.created_at) < datetime(?)
    GROUP BY ct.source, ct.direction
    ORDER BY ct.direction ASC, ct.source ASC
  `).all(targetId, fromIso, toIso);

  let totalIn = 0;
  let totalOut = 0;
  let returnsCashTotal = 0;
  let manualInTotal = 0;
  let manualOutTotal = 0;
  let manualCount = 0;

  cashboxRows.forEach(row => {
    if (row.direction === 'in') {
      totalIn += row.total;
    } else {
      totalOut += row.total;
    }

    if (row.source === 'sale_return' && row.direction === 'out') {
      returnsCashTotal = row.total;
    }
    if (row.source === 'manual') {
      manualCount += row.movement_count;
      if (row.direction === 'in') manualInTotal += row.total;
      else manualOutTotal += row.total;
    }
  });

  const audit = db.prepare(`
    SELECT COUNT(*) AS audit_count
    FROM audit_log al
    WHERE al.user_id = ?
      AND datetime(al.created_at) >= datetime(?)
      AND datetime(al.created_at) < datetime(?)
  `).get(targetId, fromIso, toIso);

  // حركات بلا منفّذ : حركات خزينة
  // الفترة التي created_by فيها فارغ (حركات ما قبل ختم المنفذ)
  // لا تظهر في ملخص أي مستخدم، فتُنبَّه الوردية لوجودها حتى لا
  // يُفسر غيابها من الأرقام كفقدان نقد.
  const unattributed = db.prepare(`
    SELECT COUNT(*) AS movement_count
    FROM cashbox_transactions ct
    WHERE ct.created_by IS NULL
      AND datetime(ct.created_at) >= datetime(?)
      AND datetime(ct.created_at) < datetime(?)
  `).get(fromIso, toIso);

  // كل المخرجات المالية مقربة لخانتين
  // النهائية) حتى لا تتسرب كسور عائمة لأرقام التقفيل.
  cashboxRows.forEach(row => {
    row.total = Math.round(row.total * 100) / 100;
    row.source_label = cashboxSourceLabel(row.source);
  });

  // التكامل: رصيد أول الفترة من معدود التقفيل
  // السابق ومتوقع الدرج الكلي وإجمالي اليوم التراكمي لكل
  // وسيلة — بجانب أرقام فترة المستخدم نفسه أعلاه كما هي.
  const chain = shiftChainContext(fromIso, toIso, {
    targetUserId: targetId
  });
  // الدرج الفعلي عند نهاية الفترة يرسو على آخر تقفيل أو
  // تسوية حتى نهايتها، لا على تقفيل ما قبل بدايتها وحده:
  // فترة تعبر تقفيلًا صباحيًا متوقعه 5,000 ومعدوده 4,900
  // ثم زيادة مسائية 3,000 درجها الفعلي 7,900 لا 8,000،
  // فلا يُتهم المسائي بفرق الصباحي. الفرق الصافي بين
  // الفعلي وسلسلة الحركات هو سطر «فرق تقفيل داخل الفترة»
  // عند عدم الصفر، وبه تقفل معادلة الملخص بالقرش حتى مع
  // أكثر من تقفيل أو تسوية داخل الفترة، بلا عدّ فرق مرتين.
  const actualChain = shiftChainContext(toIso, toIso, {
    forSettlement: true,
    targetUserId: targetId
  });
  const closingVarianceInsideCents =
    actualChain.expected_cents - chain.expected_cents;

  // التقفيل المسجل لهذه الفترة: الملخص والمطبوعة
  // يعرضان متوقعه ومعدوده وفرقه كما حُفظت، فلا يضيع المعدود
  // والفرق عند إعادة تحميل الملخص قبل الطباعة ولا يلتصق
  // تقفيل جلسة بفترة أو مستخدم آخر.
  const recordedClosingRow = db.prepare(`
    SELECT id, period_from, period_to, opening_cents,
      expected_cents, counted_cents, variance_cents, created_at
    FROM shift_closings
    WHERE user_id = ?
      AND datetime(period_from) >= datetime(?)
      AND datetime(period_from) < datetime(?)
      AND datetime(period_to) <= datetime(?)
    ORDER BY id DESC
    LIMIT 1
  `).get(targetId, fromIso, toIso, toIso);
  const recordedClosing = recordedClosingRow ? {
    id: recordedClosingRow.id,
    from: recordedClosingRow.period_from,
    to: recordedClosingRow.period_to,
    period_from: recordedClosingRow.period_from,
    period_to: recordedClosingRow.period_to,
    opening: recordedClosingRow.opening_cents / 100,
    expected: recordedClosingRow.expected_cents / 100,
    counted: recordedClosingRow.counted_cents / 100,
    variance: recordedClosingRow.variance_cents / 100,
    created_at: recordedClosingRow.created_at
  } : null;

  return {
    user_id: target.id,
    username: target.username,
    display_name: target.display_name,
    role: target.role,
    from: fromIso,
    to: toIso,
    closing: recordedClosing,
    sales_count: sales.sales_count,
    sales_total: Math.round(sales.sales_total * 100) / 100,
    // سطور تسوية الوسائل غير النقدية: مبيعات
    // الوسيلة + تحصيلات آجلها في الفترة، بالمبلغ وعدد
    // العمليات — فإجمالي كل وسيلة هو ما يجب أن يطابق كشف
    // تسويتها، لا مبيعاتها وحدها.
    // التسوية صافية: مرتجع الوسيلة في الفترة ينقص
    // تسويتها — بيع فيزا 1000 ومرتجع 400 تسويته 600 لا 1000.
    // صافية أيضًا من مدفوعات الموردين غير النقدية
    // بيع فيزا 10000 وشراء دُفع منه 4000 فيزا
    // تسويته 6000 — كشف ماكينة الكارت وحسابها يريان
    // الصافي فعلًا.
    card_total: Math.round(
      (sales.card_total + customerPayments.payments_card_total -
        returns.card_refund_total - supplierOut.card_total +
        purchaseReturnRefunds.card_total -
        expenseMovements.card_total)
        * 100
    ) / 100,
    card_count:
      sales.card_count + customerPayments.payments_card_count +
      returns.card_refund_count + supplierOut.card_count +
      purchaseReturnRefunds.card_count +
      expenseMovements.card_count,
    wallet_total: Math.round(
      (sales.wallet_total +
        customerPayments.payments_wallet_total -
        returns.wallet_refund_total - supplierOut.wallet_total +
        purchaseReturnRefunds.wallet_total -
        expenseMovements.wallet_total) * 100
    ) / 100,
    wallet_count:
      sales.wallet_count + customerPayments.payments_wallet_count +
      returns.wallet_refund_count + supplierOut.wallet_count +
      purchaseReturnRefunds.wallet_count +
      expenseMovements.wallet_count,
    instapay_total: Math.round(
      (sales.instapay_total +
        customerPayments.payments_instapay_total -
        returns.instapay_refund_total -
        supplierOut.instapay_total +
        purchaseReturnRefunds.instapay_total -
        expenseMovements.instapay_total) * 100
    ) / 100,
    instapay_count:
      sales.instapay_count +
        customerPayments.payments_instapay_count +
        returns.instapay_refund_count + supplierOut.instapay_count +
        purchaseReturnRefunds.instapay_count +
        expenseMovements.instapay_count,
    purchase_return_refund_cash_total: Math.round(
      purchaseReturnRefunds.cash_total * 100
    ) / 100,
    purchase_return_refund_card_total: Math.round(
      purchaseReturnRefunds.card_total * 100
    ) / 100,
    purchase_return_refund_wallet_total: Math.round(
      purchaseReturnRefunds.wallet_total * 100
    ) / 100,
    purchase_return_refund_instapay_total: Math.round(
      purchaseReturnRefunds.instapay_total * 100
    ) / 100,
    discounts_total: Math.round(sales.discounts_total * 100) / 100,
    returns_count: returns.returns_count,
    returns_total: Math.round(returns.returns_total * 100) / 100,
    returns_cash_total: Math.round(returnsCashTotal * 100) / 100,
    customer_payments_count: customerPayments.payments_count,
    customer_payments_total:
      Math.round(customerPayments.payments_total * 100) / 100,
    // تقسيم التحصيلات بالوسيلة لعرضه مع إجماليها:
    // النقدي وحده داخل الدرج، والباقي في سطور تسوياته أعلاه.
    customer_payments_cash_total: Math.round(
      customerPayments.payments_cash_total * 100
    ) / 100,
    customer_payments_card_total: Math.round(
      customerPayments.payments_card_total * 100
    ) / 100,
    customer_payments_wallet_total: Math.round(
      customerPayments.payments_wallet_total * 100
    ) / 100,
    customer_payments_instapay_total: Math.round(
      customerPayments.payments_instapay_total * 100
    ) / 100,
    // سداد مستحقات الموردين في الفترة مقسمًا بالوسيلة
    // الكاش منه داخل خارج الدرج أصلًا، وغير
    // النقدي منقوص من سطور تسوياته أعلاه — فيبان للكاشير
    // ليه تسوية وسيلة أقل من مبيعاتها.
    supplier_payments_count: supplierPayments.payments_count,
    supplier_payments_total: Math.round(
      supplierPayments.payments_total * 100
    ) / 100,
    supplier_payments_cash_total: Math.round(
      supplierPayments.cash_total * 100
    ) / 100,
    supplier_payments_card_total: Math.round(
      supplierPayments.card_total * 100
    ) / 100,
    supplier_payments_wallet_total: Math.round(
      supplierPayments.wallet_total * 100
    ) / 100,
    supplier_payments_instapay_total: Math.round(
      supplierPayments.instapay_total * 100
    ) / 100,
    // كل ما خرج للموردين في الفترة (مدفوع الآن + سداد
    // لاحق) مقسمًا بالوسيلة، وهو ما خُصم غيرُ نقديه من
    // التسويات أعلاه.
    supplier_out_total: Math.round(
      supplierOut.payments_total * 100
    ) / 100,
    supplier_out_cash_total: Math.round(
      supplierOut.cash_total * 100
    ) / 100,
    supplier_out_card_total: Math.round(
      supplierOut.card_total * 100
    ) / 100,
    supplier_out_wallet_total: Math.round(
      supplierOut.wallet_total * 100
    ) / 100,
    supplier_out_instapay_total: Math.round(
      supplierOut.instapay_total * 100
    ) / 100,
    expense_card_total: Math.round(
      expenseMovements.card_total * 100
    ) / 100,
    expense_wallet_total: Math.round(
      expenseMovements.wallet_total * 100
    ) / 100,
    expense_instapay_total: Math.round(
      expenseMovements.instapay_total * 100
    ) / 100,
    manual_count: manualCount,
    manual_in_total: Math.round(manualInTotal * 100) / 100,
    manual_out_total: Math.round(manualOutTotal * 100) / 100,
    manual_net_total:
      Math.round((manualInTotal - manualOutTotal) * 100) / 100,
    cashbox: cashboxRows,
    total_in: Math.round(totalIn * 100) / 100,
    total_out: Math.round(totalOut * 100) / 100,
    expected_drawer_net:
      Math.round((totalIn - totalOut) * 100) / 100,
    opening_counted: chain.opening_cents / 100,
    previous_closing_id: chain.previous_closing_id,
    settlement_id: chain.settlement_id,
    chain_net: chain.chain_net_cents / 100,
    target_chain_net: chain.target_chain_net_cents / 100,
    other_executors_net: chain.other_chain_net_cents / 100,
    other_executors_count: chain.other_chain_count,
    unattributed_chain_net:
      chain.unattributed_chain_net_cents / 100,
    closing_variance_inside_period:
      closingVarianceInsideCents / 100,
    expected_drawer_total: actualChain.expected_cents / 100,
    day_from: chain.day_from,
    day_cash_total: chain.day_cash_cents / 100,
    day_card_total: chain.day_card_cents / 100,
    day_wallet_total: chain.day_wallet_cents / 100,
    day_instapay_total: chain.day_instapay_cents / 100,
    audit_count: audit.audit_count,
    unattributed_count: unattributed.movement_count
  };
});

// تقفيل وردية بمبلغ معدود
// عيون» ): أخطر فجوة رقابية في النظام — كان «إغلاق
// الوردية» عرض ملخص وطباعته فقط، ولا يوجد في أي مكان مبلغ
// معدود فعليًا ولا فرق محسوب، فالنقص يُكتشف بإحساس المالك
// لا بسجل. الآن: الكاشير يعدّ الدرج ويدخل المعدود، والخادم
// يعيد حساب المتوقع بنفس تجميع حركات الدرج في الملخص (لا
// رقم يرسله العميل يُصدَّق)، ويُحفظ سجل دائم (متوقع/معدود/
// فرق) في جدول shift_closings ويُدوَّن في التدقيق. السجل
// رقابي كتابي فقط: لا يدخل في أي حساب ولا يغيّر أي رصيد.
// تقفيل فترة ماضية منسية
// التقفيل يقبل فترة مقفولة من–إلى في الماضي
// فيُحسب المتوقع على نافذتها بالضبط، حتى يقفّل البائع
// وردية أمس التي نسيها. البائع يقفّل ورديته بنفسه (رفض
// المالك قصرها على حسابه: «خلي البائع يقدر يعملها عادي
// تاني يوم لو نسي وكدا كدا المالك يقدر يراجعها»)، والمالك
// يراجع السجل بعدها. السجل يُحفظ باسم صاحب الفترة (اختيار
// اللوحة للمالك، وإجبار الذات لحسابات الوردية كما في
// الملخص)، ومن نفّذ التقفيل فعليًا يظهر في سجل التدقيق.
// ضابط وحيد رافض: فترة تتداخل مع تقفيل موجود لنفس
// المستخدم تُرفض — لا سجلين لنفس الفلوس. التقفيل الطبيعي
// في وقته (بلا نهاية مرسلة) كما كان حرفيًا: حتى الآن.
ipcMain.handle('reports:closeShift', (event, payload) => {
  // التقفيل بالمعدود يزرع رقمًا في سلسلة الدرج، فهو عمل
  // كاونتر لصاحب صلاحية إنشاء فواتير البيع القائمة نفسها
  // (المالك يملكها دائمًا) — لا صلاحية جديدة، وحساب بلا
  // بيع أو بتدريب فقط يُرفض هنا في الخادم قبل أي زرع.
  const actor = requirePermission('sales:create');
  assertWritable();

  const options = payload || {};
  // المعدود رقم صريح: غيابه أو null لا يعني صفرًا صامتًا،
  // فالدرج الفارغ يُكتب صفرًا بقصد صاحبه.
  const counted = options.counted;

  if (
    typeof counted !== 'number' ||
    !Number.isFinite(counted) ||
    counted < 0 ||
    counted > 1e9
  ) {
    throw new Error(
      'المبلغ المعدود غير صحيح؛ عدّ درجك واكتب ما فيه فعلًا ' +
      '(صفر إن كان فارغًا)'
    );
  }

  // المعدود بالقرش كما عُدّ فعلًا: أكثر من خانتين
  // عشريتين يُرفض ولا يُقرَّب صامتًا فيتحرك الفرق بقرش
  // لم يكن في الدرج (جزء المحاسبين 4).
  assertTwoDecimals(counted, 'المبلغ المعدود');

  // صاحب الفترة: المالك وحده قد يختار مستخدمًا آخر، وأي
  // userId يرسله غير المالك يُتجاهل ويُقفَّل لنفسه — نفس
  // قاعدة ملخص الوردية حرفيًا.
  let targetId = actor.id;

  if (
    actor.role === 'owner' &&
    options.userId !== undefined &&
    options.userId !== null &&
    options.userId !== ''
  ) {
    targetId = Number(options.userId);

    if (!Number.isInteger(targetId) || targetId < 1) {
      throw new Error('رقم المستخدم غير صحيح');
    }
  }

  const target = db.prepare(`
    SELECT id, username, display_name, role
    FROM users
    WHERE id = ?
  `).get(targetId);

  if (!target) {
    throw new Error('المستخدم المطلوب غير موجود');
  }

  const now = new Date();
  let fromDate = null;

  if (options.from) {
    fromDate = new Date(options.from);

    if (Number.isNaN(fromDate.getTime())) {
      throw new Error('تاريخ بداية الفترة غير صحيح');
    }
  } else if (targetId === actor.id && actor.startedAt) {
    fromDate = new Date(actor.startedAt);

    if (fromDate.getMilliseconds() > 0) {
      fromDate = new Date(Math.ceil(fromDate.getTime() / 1000) * 1000);
    }
  } else {
    fromDate = new Date(
      now.getFullYear(), now.getMonth(), now.getDate()
    );
  }

  // نهاية الفترة: المرسلة تُحترم إن كانت في الماضي (تقفيل
  // وردية منسية)، والمستقبلية تُقصّ عند «الآن» بسقف الثانية
  // التالية — لا تقفيل لزمن لم يأتِ بعد. وبلا نهاية مرسلة
  // النهاية هي الآن بسقف الثانية كما كان دائمًا: datetime
  // في SQLite يقتطع الكسور، فبقاء «الآن» كما هو كان سيُسقط
  // من المتوقع أي حركة حدثت في نفس ثانية التقفيل — في سجل
  // دائم لا في عرض عابر.
  const nowCeil = new Date(
    Math.ceil(now.getTime() / 1000) * 1000
  );
  let toDate = nowCeil;

  if (options.to) {
    toDate = new Date(options.to);

    if (Number.isNaN(toDate.getTime())) {
      throw new Error('تاريخ نهاية الفترة غير صحيح');
    }

    if (toDate.getTime() > nowCeil.getTime()) {
      toDate = nowCeil;
    }
  }

  if (fromDate.getTime() > toDate.getTime()) {
    throw new Error('بداية الفترة بعد نهايتها');
  }

  // تقفيل صفري الطول في الماضي لا فترة له تُحاسَب،
  // ومعدوده كان يزرع رصيد أول للسلسلة التالية بلا وردية.
  // تقفيل وردية منسية يكون بفترتها الحقيقية من–إلى.
  if (fromDate.getTime() === toDate.getTime() &&
      toDate.getTime() < nowCeil.getTime()) {
    throw new Error(
      'فترة التقفيل صفرية وفي الماضي؛ اختر بداية ونهاية ' +
      'الوردية الحقيقية قبل التقفيل'
    );
  }

  const fromIso = fromDate.toISOString();
  const toIso = toDate.toISOString();

  // رفض التداخل: فترة تتقاطع مع تقفيل
  // موجود لنفس صاحب الفترة تعني سجلين لنفس الفلوس وفرقين
  // لنفس الدرج. الفترات نصف مفتوحة [من، إلى) فتقفيل يبدأ
  // من حيث انتهى سابقه بالضبط لا يتداخل معه.
  const doClose = db.transaction(() => {
  // الدرج واحد مشترك: التداخل ممنوع عالميًا لا لكل
  // مستخدم وحده، فلا يقفّل مستخدمان الفترة نفسها بسجلين
  // لنفس الفلوس. الفترة صفرية الطول لا تتقاطع مع شيء
  // بنصف الفتحة، فتُمنع تكرارها بمطابقة حدّيها بالضبط.
  const overlapping = db.prepare(`
    SELECT id, period_from, period_to, display_name, username
    FROM shift_closings
    WHERE (
        datetime(period_from) < datetime(?)
        AND datetime(period_to) > datetime(?)
      )
      OR (
        datetime(period_from) = datetime(?)
        AND datetime(period_to) = datetime(?)
      )
    ORDER BY id ASC
    LIMIT 1
  `).get(toIso, fromIso, fromIso, toIso);

  if (overlapping) {
    throw new Error(
      'الفترة دي متداخلة مع تقفيل مسجل قبل كده' +
      (overlapping.display_name || overlapping.username
        ? ' لحساب ' +
          (overlapping.display_name || overlapping.username)
        : '') +
      ' (تقفيل رقم ' + overlapping.id + ' من ' +
      overlapping.period_from + ' إلى ' +
      overlapping.period_to + ') — نفس الفلوس ما تتقفلش ' +
      'مرتين. لو قصدك تقفل اللي بعدها، خلّي بداية الفترة ' +
      'من نهاية التقفيل اللي فات.'
    );
  }

  // المتوقع تكاملي: معدود آخر تقفيل سابق متصل +
  // صافي كل حركات الدرج منذ نهاية فترته — لا صافي فترة
  // صاحب التقفيل وحده، فالفكة الباقية وسحب المالك المسجل
  // مصروفًا بيد غير الكاشير يدخلان الحساب كما وقعا فعلًا.
  const chain = shiftChainContext(fromIso, toIso);
  const openingCents = chain.opening_cents;
  const expectedCents = chain.expected_cents;
  const countedCents = Math.round(counted * 100);
  const varianceCents = countedCents - expectedCents;

  // حد القطع: تقفيل لحظته يقطع عند آخر حركة موجودة الآن،
  // وتقفيل متأخر لفترة ماضية يقطع عند آخر حركة قبل نهاية
  // فترته حتى لا يبتلع حركات ما بعدها من السلسلة.
  const cashboxCutoffId =
    now.getTime() - toDate.getTime() <= 2000
      ? maxRowId('cashbox_transactions')
      : cutoffIdBefore('cashbox_transactions', toIso);

  const result = db.prepare(`
    INSERT INTO shift_closings (
      user_id, username, display_name,
      period_from, period_to,
      opening_cents,
      expected_cents, counted_cents, variance_cents,
      cashbox_cutoff_id
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    target.id,
    target.username,
    target.display_name || target.username,
    fromIso,
    toIso,
    openingCents,
    expectedCents,
    countedCents,
    varianceCents,
    cashboxCutoffId
  );

  const closingId = Number(result.lastInsertRowid);

  // التدقيق باسم من نفّذ التقفيل فعليًا (logAudit يختم
  // الجلسة الحالية)، والتفاصيل تذكر صاحب الفترة وفترتها
  // حين لا يكون المنفّذ هو صاحبها أو حين يكون التقفيل
  // متأخرًا عن نهاية فترته، حتى يقرأ المالك السجل بلا
  // تخمين.
  const isLateClosing =
    now.getTime() - toDate.getTime() > 60 * 60 * 1000;

  logAudit(
    'shift_close',
    'shift_closings',
    closingId,
    'تقفيل وردية' +
      (targetId !== actor.id
        ? ' لحساب ' + (target.display_name || target.username)
        : '') +
      (isLateClosing
        ? ' عن فترة ماضية (' + fromIso + ' إلى ' + toIso + ')'
        : '') +
      ': أول الفترة ' + (openingCents / 100) +
      ' جنيه، الدرج ' + (expectedCents / 100) +
      ' جنيه، المعدود ' + (countedCents / 100) +
      ' جنيه، الفرق ' + (varianceCents / 100) + ' جنيه'
  );

  return {
    id: closingId,
    user_id: target.id,
    username: target.username,
    display_name: target.display_name || target.username,
    from: fromIso,
    to: toIso,
    period_from: fromIso,
    period_to: toIso,
    opening: openingCents / 100,
    previous_closing_id: chain.previous_closing_id,
    expected: expectedCents / 100,
    counted: countedCents / 100,
    variance: varianceCents / 100,
    day_cash_total: chain.day_cash_cents / 100,
    day_card_total: chain.day_card_cents / 100,
    day_wallet_total: chain.day_wallet_cents / 100,
    day_instapay_total: chain.day_instapay_cents / 100
  };
  });

  return doClose();
});

// سجل تقفيلات الورديات للمالك: يرى
// المالك كل تقفيل بمتوقعه ومعدوده وفرقه ومن قفّل ومتى.
ipcMain.handle('reports:getShiftClosings', (event, options) => {
  // بوابة الدخول فقط كبوابة ملخص الوردية نفسه (حسابات الوردية
  // بلا reports:view)، والتقييد بالذات لغير المالك بالداخل.
  const actor = requireLogin();

  const limit = options &&
    Number.isInteger(options.limit) &&
    options.limit >= 1
    ? Math.min(options.limit, 500)
    : 100;

  // المالك يرى تقفيلات الكل؛ حساب الوردية يرى تقفيلاته هو
  // فقط (نفس قاعدة إجبار الذات في ملخص الوردية).
  if (actor.role === 'owner') {
    return db.prepare(`
      SELECT
        id, user_id, username, display_name,
        period_from, period_to, opening_cents,
        expected_cents, counted_cents, variance_cents,
        created_at
      FROM shift_closings
      ORDER BY id DESC
      LIMIT ?
    `).all(limit);
  }

  return db.prepare(`
    SELECT
      id, user_id, username, display_name,
      period_from, period_to,
      expected_cents, counted_cents, variance_cents,
      created_at
    FROM shift_closings
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT ?
  `).all(actor.id, limit);
});

// تسوية/تصفية المالك: المالك ييجي
// آخر اليوم أو الصبح يسوّي بتاع امبارح، يستلم نقد الدرج
// فتبدأ الوردية التالية كله صفرًا. الخادم يحسب متوقع الدرج
// لحظتها بنفس سلسلة التقفيل، ويسجل الاستلام حركة خزينة
// خارجة بمصدر owner_settlement (إن كان المبلغ موجبًا) وسجل
// تسوية دائمًا بكاتبه ووقته حتى لو صفرًا، وسجل عمليات. قطع
// التراكم في shiftChainContext من لحظة التسوية.
// معاينة تسوية المالك (2.19.25): مبلغ التأكيد يُجلب طازجًا
// من مصدر التسوية نفسه لحظة الضغط، لا من ملخص وردية معروض
// قد يكون لفترة أو مستخدم آخر أو قبل بيع/مصروف لاحق، فلا
// يوافق المالك على مبلغ وينفذ الخادم مبلغًا آخر. قراءة فقط:
// لا تسوية ولا حركة درج ولا تدقيق، وللمالك وحده كالتسوية.
ipcMain.handle('reports:ownerSettlementPreview', () => {
  const actor = requireLogin();

  if (actor.role !== 'owner') {
    throw new Error('تسوية المالك للمالك فقط');
  }

  const now = new Date();
  const nowCeil = new Date(
    Math.ceil(now.getTime() / 1000) * 1000
  );
  const previewAtIso = nowCeil.toISOString();
  const chain = shiftChainContext(
    previewAtIso, previewAtIso, { forSettlement: true }
  );
  const expectedCents = chain.expected_cents;

  return {
    amount: Math.max(expectedCents, 0) / 100,
    expected: expectedCents / 100,
    as_of: previewAtIso
  };
});

ipcMain.handle('reports:ownerSettlement', (event, payload) => {
  const actor = requireLogin();
  assertWritable();

  if (actor.role !== 'owner') {
    throw new Error('تسوية المالك للمالك فقط');
  }

  return runWithAttemptKey(
    'owner_settlement', actor, payload || {}, () => {
      const now = new Date();
      const nowCeil = new Date(
        Math.ceil(now.getTime() / 1000) * 1000
      );
      const settledAtIso = nowCeil.toISOString();

      const doSettle = db.transaction(() => {
        // حارس التسوية المزدوجة في نفس الثانية: تسوية
        // مسجلة بلحظة القطع نفسها هي هذه التسوية، تُرجع
        // نتيجتها ولا يُخصم الدرج مرتين.
        const sameSecond = db.prepare(`
          SELECT id, amount_cents, expected_cents, created_at
          FROM owner_settlements
          WHERE datetime(created_at) >= datetime(?)
          ORDER BY id DESC
          LIMIT 1
        `).get(settledAtIso);

        if (sameSecond) {
          return {
            id: sameSecond.id,
            amount: sameSecond.amount_cents / 100,
            expected: sameSecond.expected_cents / 100,
            created_at: sameSecond.created_at,
            duplicate: true
          };
        }

        const chain = shiftChainContext(
          settledAtIso, settledAtIso, { forSettlement: true }
        );
        const expectedCents = chain.expected_cents;
        const amountCents = Math.max(expectedCents, 0);

        const cutoffs = {
          cashbox: maxRowId('cashbox_transactions'),
          sales: maxRowId('sales'),
          customerPayments: maxRowId('customer_payments'),
          saleReturns: maxRowId('sale_returns'),
          purchases: maxRowId('purchases'),
          supplierPayments: maxRowId('supplier_payments'),
          purchaseReturns: maxRowId('purchase_returns'),
          expenseMovements: maxRowId('expense_movements')
        };

        const result = db.prepare(`
          INSERT INTO owner_settlements (
            amount_cents, expected_cents,
            created_by, username, created_at,
            cashbox_cutoff_id, sales_cutoff_id,
            customer_payments_cutoff_id,
            sale_returns_cutoff_id, purchases_cutoff_id,
            supplier_payments_cutoff_id,
            purchase_returns_cutoff_id,
            expense_movements_cutoff_id
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          amountCents,
          expectedCents,
          actor.id,
          actor.username,
          settledAtIso,
          cutoffs.cashbox,
          cutoffs.sales,
          cutoffs.customerPayments,
          cutoffs.saleReturns,
          cutoffs.purchases,
          cutoffs.supplierPayments,
          cutoffs.purchaseReturns,
          cutoffs.expenseMovements
        );

        const settlementId = Number(result.lastInsertRowid);

        if (amountCents > 0) {
          recordCashbox(
            'out',
            'owner_settlement',
            settlementId,
            amountCents / 100,
            'تسوية المالك واستلام الدرج'
          );
          db.prepare(`
            UPDATE cashbox_transactions
            SET created_at = ?
            WHERE source = 'owner_settlement'
              AND reference_id = ?
          `).run(
            settledAtIso.slice(0, 19).replace('T', ' '),
            settlementId
          );
        }

        logAudit(
          'owner_settlement',
          'owner_settlements',
          settlementId,
          'تسوية المالك واستلام الدرج: ' +
            (amountCents / 100) +
            ' جنيه (الدرج ' + (expectedCents / 100) +
            ' جنيه) — الوردية التالية تبدأ من صفر'
        );

        return {
          id: settlementId,
          amount: amountCents / 100,
          expected: expectedCents / 100,
          created_at: settledAtIso
        };
      });

      return doSettle();
    }
  );
});
// لوحة قيمة المخزون المنتهي والقريب من الانتهاء بسعر الشراء
// (و-م8 في 2.6.0) أُزيلت من التقارير في الإصدار 2.8.0 بقرار
// المالك («الغي النقطه دي ملهاش لازمه»): الرقم المالي معلومة
// بلا قرار وراءها، وتنبيهات قرب الانتهاء في الرئيسية وشاشة
// الأدوية — وهي ما يحرّك التصرف — باقية كما هي تمامًا.

// أرقام اليوم في الرئيسية
// عيون» وو-م3): الشاشة الرئيسية لم تكن تحمل أي رقم
// مالي، والمالك يفتح أربع شاشات ليعرف مبيعات اليوم ورصيد
// الدرج والمستحق على العملاء ومشتريات اليوم. مشتريات اليوم
// ظاهرة هنا خصوصًا لأن حسابات الوردية تملك إنشاء فواتير
// الشراء (عمل كاونتر مقصود)، فتعويض غياب موافقة المالك
// المسبقة هو ظهور أثرها فورًا أمامه وفي سجل التدقيق.
ipcMain.handle('reports:getHomeSummary', () => {
  requireLogin();
  const round2 = (value) => Math.round(Number(value) * 100) / 100;
  // أرقام الرئيسية ظاهرة لكل المستخدمين بقرار المالك
  // «رصيد الدرج والكاش والفيزا وكله كل المستخدمين
  // يشوفهم عادي عشان لو غلطة يقول للمالك علطول» — عكس
  // تقييد 2.13.1. صلاحيات الأقسام نفسها كما هي.

  const todaySales = db.prepare(`
    SELECT COALESCE(SUM(total), 0) AS total
    FROM sales
    WHERE date(created_at, 'localtime') = date('now', 'localtime')
  `).get();

  const todayPurchases = db.prepare(`
    SELECT COALESCE(SUM(total), 0) AS total
    FROM purchases
    WHERE date(created_at, 'localtime') = date('now', 'localtime')
  `).get();

  // رصيد الدرج هو متوقع السلسلة الآن، لا مجموع كل حركات
  // الخزينة منذ الأزل: عجز صادق ثم تسوية كانا يتركان في
  // المجموع التراكمي مبلغ العجز وهميًا والدرج فارغًا.
  // السلسلة تبدأ من معدود آخر تقفيل أو صفر آخر تسوية
  // قاطعة، وتضيف حركات ما بعد حدّهما فقط.
  const homeNowCeil = new Date(
    Math.ceil(Date.now() / 1000) * 1000
  ).toISOString();
  const drawerChain = shiftChainContext(
    homeNowCeil, homeNowCeil, { forSettlement: true }
  );

  const receivables = db.prepare(`
    SELECT COALESCE(SUM(
      CASE WHEN balance > 0 THEN balance ELSE 0 END
    ), 0) AS total_receivables
    FROM (
      SELECT
        COALESCE(d.total_deferred, 0)
        - COALESCE(p.total_paid, 0)
        - COALESCE(cr.return_credits, 0) AS balance
      FROM customers c
      LEFT JOIN (
        SELECT customer_id, SUM(deferred_amount) AS total_deferred
        FROM sales
        WHERE customer_id IS NOT NULL
        GROUP BY customer_id
      ) d ON d.customer_id = c.id
      LEFT JOIN (
        SELECT customer_id, SUM(amount) AS total_paid
        FROM customer_payments
        GROUP BY customer_id
      ) p ON p.customer_id = c.id
      LEFT JOIN (
        SELECT
          s.customer_id AS customer_id,
          SUM(sr.deferred_credit) AS return_credits
        FROM sale_returns sr
        JOIN sales s ON s.id = sr.sale_id
        WHERE s.customer_id IS NOT NULL
        GROUP BY s.customer_id
      ) cr ON cr.customer_id = c.id
    )
  `).get();

  return {
    today_sales: round2(todaySales.total),
    today_purchases: round2(todayPurchases.total),
    drawer_balance: drawerChain.expected_cents / 100,
    total_receivables: round2(receivables.total_receivables)
  };
});

ipcMain.handle('sales:getDetails', (event, saleId) => {
  requireAnyPermission(['sales:view', 'sales:return', 'sales:create']);

  saleId = Number(saleId);

  if (!Number.isInteger(saleId) || saleId < 1) {
    throw new Error('رقم الفاتورة غير صحيح');
  }

  return db.prepare(`
    SELECT
      medicine_name,
      quantity,
      unit_price,
      line_total,
      unit
    FROM sale_items
    WHERE sale_id = ?
    ORDER BY id ASC
  `).all(saleId);
});


// ===== الشراء الآجل من المورد (الإصدار 2.14.13) =====
// فاتورة الشراء تحمل paid_now (ما دُفع وقت الاستلام) ووسيلته،
// والباقي مستحق للمورد. مستحق أي فاتورة يُشتق دائمًا ولا
// يُخزَّن: الإجمالي − المدفوع الآن − دفعات لاحقة مخصصة لها
// − إزاحات مرتجعاتها (due_offset)، ولا ينزل تحت الصفر.
// الدفعات اللاحقة (supplier_payments) تُخصَّص لأقدم فاتورة
// مستحقة أولًا (FIFO بتاريخ الفاتورة ثم رقمها) بنفس منطق
// أعمار ديون العملاء: مجموع المتبقي يساوي رصيد المورد
// بالضبط لأن مكوناته هي مكونات صيغة الرصيد نفسها موزعة.
// كل الحساب بقروش صحيحة فلا كسور عائمة في مستحق أو سداد.
// الكاش وحده يمس الدرج (حركة خزينة) في الشراء والدفعة
// اللاحقة معًا؛ غير النقدي ينقص تسوية وسيلته في ملخص
// الوردية واليوم التراكمي (انظر shiftChainContext وملخص
// الوردية). فواتير ما قبل هذا الإصدار مدفوعة كاملة كاش
// بالترحيل الرجعي في database.js، وغياب الحقلين من طلب
// شراء جديد يعني المعنى نفسه حرفيًا.
const SUPPLIER_PAYMENT_METHOD_LABELS = {
  cash: 'كاش',
  card: 'فيزا/كارت',
  wallet: 'محفظة إلكترونية',
  instapay: 'إنستا باي'
};

function parseSupplierPaymentMethod(value) {
  const method =
    value === undefined || value === null || value === ''
      ? 'cash'
      : value;

  if (!isPaymentMethod(method)) {
    throw new Error(
      'وسيلة الدفع غير صحيحة؛ اختر كاش أو فيزا/كارت ' +
      'أو محفظة إلكترونية أو إنستا باي'
    );
  }

  return method;
}

// حالة كل فاتورة شراء ماليًا (مدفوع/مستحق) بتخصيص دفعات
// موردها FIFO. بلا وسيط: كل الفواتير مجمعة بمورديها؛
// وبمورد محدد: فواتيره وحده. ترجع قائمة مرتبة بالمورد ثم
// الأقدم فالأحدث، وكل مبلغ فيها بقروش صحيحة.
function supplierInvoiceStates(supplierId) {
  const purchases = supplierId === undefined ||
    supplierId === null
    ? db.prepare(`
        SELECT id, supplier_id, invoice_number, total,
               paid_now, payment_method, created_at
        FROM purchases
        ORDER BY supplier_id ASC, created_at ASC, id ASC
      `).all()
    : db.prepare(`
        SELECT id, supplier_id, invoice_number, total,
               paid_now, payment_method, created_at
        FROM purchases
        WHERE supplier_id = ?
        ORDER BY created_at ASC, id ASC
      `).all(supplierId);

  const returnRows = db.prepare(`
    SELECT purchase_id,
           COALESCE(SUM(ROUND(due_offset * 100)), 0)
             AS offset_cents,
           COALESCE(SUM(ROUND(cash_refund * 100)), 0)
             AS cash_refund_cents,
           COALESCE(SUM(ROUND(card_refund * 100)), 0)
             AS card_refund_cents,
           COALESCE(SUM(ROUND(wallet_refund * 100)), 0)
             AS wallet_refund_cents,
           COALESCE(SUM(ROUND(instapay_refund * 100)), 0)
             AS instapay_refund_cents,
           COALESCE(SUM(ROUND(total_refund * 100)), 0)
             AS refund_cents
    FROM purchase_returns
    GROUP BY purchase_id
  `).all();
  const returnsByPurchase = new Map(returnRows.map(row => [
    row.purchase_id, row
  ]));

  const paymentRows = db.prepare(`
    SELECT supplier_id,
           COALESCE(SUM(ROUND(amount * 100)), 0) AS paid_cents
    FROM supplier_payments
    GROUP BY supplier_id
  `).all();
  const poolBySupplier = new Map(paymentRows.map(row => [
    row.supplier_id, Math.max(0, Math.round(row.paid_cents))
  ]));

  return purchases.map(purchase => {
    const totalCents = Math.round(Number(purchase.total) * 100);
    // غياب paid_now (بيانات قبل الترحيل لم تُستكمل بعد)
    // يعني مدفوعًا كاملًا كاش كما كان تاريخيًا.
    const paidNowCents = purchase.paid_now === null ||
      purchase.paid_now === undefined
      ? totalCents
      : Math.round(Number(purchase.paid_now) * 100);
    const returns = returnsByPurchase.get(purchase.id) || {};
    const offsetCents = Math.max(
      0, Math.round(Number(returns.offset_cents) || 0)
    );
    const grossDueCents = Math.max(
      0, totalCents - paidNowCents - offsetCents
    );

    let pool = poolBySupplier.get(purchase.supplier_id) || 0;
    const allocatedCents = Math.min(pool, grossDueCents);
    pool -= allocatedCents;
    poolBySupplier.set(purchase.supplier_id, pool);

    return {
      purchase_id: purchase.id,
      supplier_id: purchase.supplier_id,
      invoice_number: purchase.invoice_number,
      created_at: purchase.created_at,
      total_cents: totalCents,
      paid_now_cents: paidNowCents,
      payment_method: purchase.payment_method || 'cash',
      due_offset_cents: offsetCents,
      cash_refund_cents: Math.max(
        0, Math.round(Number(returns.cash_refund_cents) || 0)
      ),
      card_refund_cents: Math.max(
        0, Math.round(Number(returns.card_refund_cents) || 0)
      ),
      wallet_refund_cents: Math.max(
        0, Math.round(Number(returns.wallet_refund_cents) || 0)
      ),
      instapay_refund_cents: Math.max(
        0,
        Math.round(Number(returns.instapay_refund_cents) || 0)
      ),
      refund_cents: Math.max(
        0, Math.round(Number(returns.refund_cents) || 0)
      ),
      allocated_payment_cents: allocatedCents,
      paid_total_cents: paidNowCents + allocatedCents,
      due_cents: grossDueCents - allocatedCents
    };
  });
}

function supplierBalanceCents(supplierId) {
  return supplierInvoiceStates(supplierId)
    .reduce((sum, state) => sum + state.due_cents, 0);
}

// حقول المدفوع/المستحق المعروضة لفاتورة واحدة من حالتها:
// paid_total هو المدفوع الآن + دفعات لاحقة مخصصة لها،
// وdue_amount متبقيها الحالي — نفس أرقام سجل المشتريات
// وتفاصيل الفاتورة ومطبوعتها وكشف المورد.
function purchaseStateFields(state) {
  if (!state) return {};
  return {
    paid_now: state.paid_now_cents / 100,
    payment_method: state.payment_method,
    allocated_payments: state.allocated_payment_cents / 100,
    paid_total: state.paid_total_cents / 100,
    due_offset: state.due_offset_cents / 100,
    cash_refund: state.cash_refund_cents / 100,
    card_refund: state.card_refund_cents / 100,
    wallet_refund: state.wallet_refund_cents / 100,
    instapay_refund: state.instapay_refund_cents / 100,
    // فائض المرتجعات الذي رُدّ من المورد بكل الوسائل،
    // لا الكاش وحده، حتى تطابق الشاشة والمطبوعة المخزن.
    refund_amount: (
      state.cash_refund_cents + state.card_refund_cents +
      state.wallet_refund_cents + state.instapay_refund_cents
    ) / 100,
    // سطر مطبوعة الشراء المفسر: إجمالي المرتجعات وما
    // خُصم منها من مستحق المورد وما رُدّ من المورد بكل وسيلة.
    returns_total: state.refund_cents / 100,
    return_deduction_from_due: state.due_offset_cents / 100,
    due_amount: state.due_cents / 100
  };
}

function purchaseStateById(purchaseId, supplierId) {
  return supplierInvoiceStates(supplierId)
    .find(state => state.purchase_id === purchaseId) || null;
}

ipcMain.handle('suppliers:getAll', () => {
  requireAnyPermission([
    'suppliers:view', 'suppliers:add', 'purchases:create'
  ]);

  const suppliers = db.prepare(`
    SELECT *
    FROM suppliers
    ORDER BY name ASC
    LIMIT 10000
  `).all();

  // رصيد كل مورد المستحق من حالات فواتيره
  // نفسها بتخصيص FIFO، فلا رقم ثانٍ قد يختلف عن كشفه.
  const states = supplierInvoiceStates();
  const bySupplier = new Map();

  for (const state of states) {
    const entry = bySupplier.get(state.supplier_id) || {
      balance_cents: 0,
      open_invoices_count: 0,
      oldest_due_at: null,
      total_purchases_cents: 0,
      total_paid_now_cents: 0,
      total_offset_cents: 0
    };
    entry.balance_cents += state.due_cents;
    entry.total_purchases_cents += state.total_cents;
    entry.total_paid_now_cents += state.paid_now_cents;
    entry.total_offset_cents += state.due_offset_cents;
    if (state.due_cents > 0) {
      entry.open_invoices_count += 1;
      if (!entry.oldest_due_at) {
        entry.oldest_due_at = state.created_at;
      }
    }
    bySupplier.set(state.supplier_id, entry);
  }

  const paymentRows = db.prepare(`
    SELECT supplier_id,
           COALESCE(SUM(ROUND(amount * 100)), 0) AS paid_cents
    FROM supplier_payments
    GROUP BY supplier_id
  `).all();
  const paymentsBySupplier = new Map(paymentRows.map(row => [
    row.supplier_id, Math.round(row.paid_cents)
  ]));

  for (const supplier of suppliers) {
    const entry = bySupplier.get(supplier.id) || {
      balance_cents: 0,
      open_invoices_count: 0,
      oldest_due_at: null,
      total_purchases_cents: 0,
      total_paid_now_cents: 0,
      total_offset_cents: 0
    };
    supplier.balance_due = entry.balance_cents / 100;
    supplier.open_invoices_count = entry.open_invoices_count;
    supplier.oldest_due_at = entry.oldest_due_at;
    supplier.total_purchases =
      entry.total_purchases_cents / 100;
    supplier.total_paid_now =
      entry.total_paid_now_cents / 100;
    supplier.total_payments =
      (paymentsBySupplier.get(supplier.id) || 0) / 100;
    supplier.total_due_offset =
      entry.total_offset_cents / 100;
  }

  return suppliers;
});

ipcMain.handle('suppliers:add', (event, supplier) => {
  const supplierActor = requirePermission('suppliers:add');
  assertWritable();

  const supplierAttempt = beginAttempt(
    'supplier-add', supplierActor, supplier
  );
  if (supplierAttempt && supplierAttempt.previousResult) {
    return supplierAttempt.previousResult;
  }

  // تحقق نوع/طول على نمط requests:add
  // الاسم كان يُفحص بـtrim
  // مباشرة فينهار اسم رقمي بخطأ خام يصل للمستخدم، وبقية
  // الحقول بلا أي سقف طول.
  if (
    !supplier ||
    typeof supplier.name !== 'string' ||
    !supplier.name.trim()
  ) {
    throw new Error('اسم المورد مطلوب');
  }

  if (supplier.name.trim().length > 200) {
    throw new Error('اسم المورد أطول من اللازم (200 حرف كحد أقصى)');
  }

  const cleanSupplierField = (value, label, max) => {
    if (value == null) return null;
    if (typeof value !== 'string') {
      throw new Error(label + ' يجب أن يكون نصًا');
    }
    const trimmed = value.trim();
    if (trimmed.length > max) {
      throw new Error(
        label + ' أطول من اللازم (' + max + ' حرفًا كحد أقصى)'
      );
    }
    return trimmed || null;
  };

  let supplierId = null;

  const addSupplier = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO suppliers (name, phone, address, notes)
      VALUES (?, ?, ?, ?)
    `).run(
      supplier.name.trim(),
      cleanSupplierField(supplier.phone, 'رقم تليفون المورد', 50),
      cleanSupplierField(supplier.address, 'عنوان المورد', 200),
      cleanSupplierField(supplier.notes, 'ملاحظات المورد', 500)
    );

    supplierId = Number(result.lastInsertRowid);

    logAudit(
      'supplier_add',
      'suppliers',
      supplierId,
      'إضافة مورد: ' + supplier.name.trim()
    );
  });

  return executeDurableAttempt(supplierAttempt, () => {
    addSupplier();
    return { success: true, id: supplierId };
  });
});

// تعديل مورد: الاسم والهاتف والعنوان والملاحظات بصلاحية
// إضافة المورد نفسها (المالك)، مع تدقيق يحفظ القيم
// القديمة والجديدة. العنوان كان يُدخل عند الإضافة فقط
// ولا سبيل لتصحيحه بعدها.
ipcMain.handle('suppliers:update', (event, data) => {
  requirePermission('suppliers:add');
  assertWritable();

  if (
    !data ||
    !Number.isInteger(data.id) ||
    data.id < 1 ||
    typeof data.name !== 'string' ||
    !data.name.trim()
  ) {
    throw new Error('بيانات تعديل المورد غير صحيحة: الاسم مطلوب');
  }

  // أسقف طول عند التعديل أيضًا .
  if (data.name.trim().length > 200) {
    throw new Error('اسم المورد أطول من اللازم (200 حرف كحد أقصى)');
  }

  // حقل غائب (undefined) يعني «اتركه كما هو» فلا يمسح
  // تعديل جزئي بيانات محفوظة، ونص فارغ يعني مسحًا مقصودًا،
  // وقيمة غير نصية تُرفض بدل أن تمسح الحقل بصمت.
  const cleanUpdateField = (value, label, max) => {
    if (value === undefined) {
      return undefined;
    }
    if (value === null) {
      return null;
    }
    if (typeof value !== 'string') {
      throw new Error(label + ' يجب أن يكون نصًا');
    }
    const trimmed = value.trim();
    if (trimmed.length > max) {
      throw new Error(
        label + ' أطول من اللازم (' + max + ' حرفًا كحد أقصى)'
      );
    }
    return trimmed || null;
  };

  const phoneInput = cleanUpdateField(
    data.phone, 'رقم تليفون المورد', 50
  );
  const addressInput = cleanUpdateField(
    data.address, 'عنوان المورد', 200
  );
  const notesInput = cleanUpdateField(
    data.notes, 'ملاحظات المورد', 500
  );

  const existing = db.prepare(
    'SELECT * FROM suppliers WHERE id = ?'
  ).get(data.id);

  if (!existing) {
    throw new Error('المورد غير موجود');
  }

  const phone = phoneInput === undefined
    ? existing.phone : phoneInput;
  const address = addressInput === undefined
    ? existing.address : addressInput;
  const notes = notesInput === undefined
    ? existing.notes : notesInput;

  db.transaction(() => {
    db.prepare(`
      UPDATE suppliers
      SET name = ?, phone = ?, address = ?, notes = ?
      WHERE id = ?
    `).run(data.name.trim(), phone, address, notes, data.id);

    logAudit(
      'supplier_update',
      'suppliers',
      data.id,
      'تعديل مورد: الاسم «' + existing.name + '» ← «' +
        data.name.trim() + '»، الهاتف «' + (existing.phone || '—') +
        '» ← «' + (phone || '—') + '»، العنوان «' +
        (existing.address || '—') + '» ← «' +
        (address || '—') + '»، الملاحظات «' +
        (existing.notes || '—') + '» ← «' + (notes || '—') + '»'
    );
  })();

  return { success: true };
});

// كشف حساب مورد: خط زمني واحد برصيد
// جارٍ — الفاتورة ترفع المستحق بباقيها بعد المدفوع الآن
// فقط، والدفعة اللاحقة تخفضه، ومرتجع الشراء يخفضه بإزاحته
// (due_offset) وحدها بينما فائضه الذي رُدّ من المورد بوسيلته
// معلومة مرافقة لا تمس الرصيد لأنه مال عاد فعلًا. الفواتير المفتوحة في
// آخره بتخصيص FIFO نفسه الذي يبني رصيد شاشة الموردين،
// فمجموع متبقيها يساوي رصيد الكشف بالضبط.
ipcMain.handle('suppliers:getStatement', (event, data) => {
  requireAnyPermission([
    'suppliers:view', 'suppliers:add', 'purchases:create'
  ]);

  const supplierId = data && Number.isInteger(data.supplierId)
    ? data.supplierId
    : null;

  if (supplierId === null || supplierId < 1) {
    throw new Error('رقم المورد غير صحيح');
  }

  const supplier = db.prepare(`
    SELECT id, name, phone, address, notes, created_at
    FROM suppliers
    WHERE id = ?
  `).get(supplierId);

  if (!supplier) {
    throw new Error('المورد غير موجود');
  }

  const purchases = db.prepare(`
    SELECT id, invoice_number, total, paid_now,
           payment_method, notes, created_at, created_by
    FROM purchases
    WHERE supplier_id = ?
    ORDER BY created_at ASC, id ASC
  `).all(supplierId);

  const payments = db.prepare(`
    SELECT id, amount, payment_method, notes,
           created_at, created_by
    FROM supplier_payments
    WHERE supplier_id = ?
    ORDER BY created_at ASC, id ASC
  `).all(supplierId);

  const returns = db.prepare(`
    SELECT pr.id, pr.purchase_id, pr.total_refund,
           pr.due_offset, pr.cash_refund, pr.card_refund,
           pr.wallet_refund, pr.instapay_refund,
           pr.refund_method, pr.reason,
           pr.created_at, pr.created_by
    FROM purchase_returns pr
    JOIN purchases p ON p.id = pr.purchase_id
    WHERE p.supplier_id = ?
    ORDER BY pr.created_at ASC, pr.id ASC
  `).all(supplierId);

  const entries = [];

  for (const purchase of purchases) {
    const totalCents = Math.round(purchase.total * 100);
    const paidNowCents = purchase.paid_now === null ||
      purchase.paid_now === undefined
      ? totalCents
      : Math.round(purchase.paid_now * 100);
    entries.push({
      type: 'purchase',
      id: purchase.id,
      invoice_number: purchase.invoice_number,
      created_at: purchase.created_at,
      total: totalCents / 100,
      paid_now: paidNowCents / 100,
      payment_method: purchase.payment_method || 'cash',
      amount: Math.max(0, totalCents - paidNowCents) / 100,
      notes: purchase.notes,
      created_by: purchase.created_by
    });
  }

  for (const purchaseReturn of returns) {
    entries.push({
      type: 'purchase_return',
      id: purchaseReturn.id,
      purchase_id: purchaseReturn.purchase_id,
      created_at: purchaseReturn.created_at,
      total_refund: purchaseReturn.total_refund,
      due_offset: purchaseReturn.due_offset || 0,
      cash_refund: purchaseReturn.cash_refund || 0,
      card_refund: purchaseReturn.card_refund || 0,
      wallet_refund: purchaseReturn.wallet_refund || 0,
      instapay_refund: purchaseReturn.instapay_refund || 0,
      // إجمالي الفائض الذي رُدّ من المورد بكل الوسائل؛
      // غير النقدي لا يظهر صفرًا لمجرد أن الكاش صفر.
      refund_amount: (
        Math.round((purchaseReturn.cash_refund || 0) * 100) +
        Math.round((purchaseReturn.card_refund || 0) * 100) +
        Math.round((purchaseReturn.wallet_refund || 0) * 100) +
        Math.round((purchaseReturn.instapay_refund || 0) * 100)
      ) / 100,
      refund_method: purchaseReturn.refund_method || 'cash',
      amount: purchaseReturn.due_offset || 0,
      reason: purchaseReturn.reason,
      created_by: purchaseReturn.created_by
    });
  }

  for (const payment of payments) {
    entries.push({
      type: 'payment',
      id: payment.id,
      created_at: payment.created_at,
      amount: payment.amount,
      payment_method: payment.payment_method || 'cash',
      notes: payment.notes,
      created_by: payment.created_by
    });
  }

  const typeRank = { purchase: 0, purchase_return: 1, payment: 2 };

  entries.sort((a, b) => {
    if (a.created_at !== b.created_at) {
      return a.created_at < b.created_at ? -1 : 1;
    }
    if (typeRank[a.type] !== typeRank[b.type]) {
      return typeRank[a.type] - typeRank[b.type];
    }
    return a.id - b.id;
  });

  let balanceCents = 0;

  for (const entry of entries) {
    const amountCents = Math.round(entry.amount * 100);
    balanceCents += entry.type === 'purchase'
      ? amountCents
      : -amountCents;
    // الرصيد المعروض لا ينزل تحت الصفر أبدًا؛ الحساب
    // الجاري بلا قصّ حتى لا يأكل القصّ جزءًا من دفعة أو
    // إزاحة في ترتيب زمني متداخل فيختلف رصيد الكشف عن
    // مجموع الحركات (نفس قاعدة كشف العميل).
    entry.balance_after = Math.max(0, balanceCents) / 100;
  }

  let entriesLimit = data && Number(data.limit);
  if (!Number.isInteger(entriesLimit) || entriesLimit < 1) {
    entriesLimit = 1000;
  }
  if (entriesLimit > 5000) {
    entriesLimit = 5000;
  }

  const entriesTotal = entries.length;
  const shownEntries = entriesTotal > entriesLimit
    ? entries.slice(entriesTotal - entriesLimit)
    : entries;

  const states = supplierInvoiceStates(supplierId);
  const openInvoices = states
    .filter(state => state.due_cents > 0)
    .map(state => ({
      purchase_id: state.purchase_id,
      invoice_number: state.invoice_number,
      created_at: state.created_at,
      total: state.total_cents / 100,
      paid_now: state.paid_now_cents / 100,
      allocated_payments:
        state.allocated_payment_cents / 100,
      due_offset: state.due_offset_cents / 100,
      due: state.due_cents / 100
    }));

  const sumCents = (rows, pick) => rows.reduce(
    (sum, row) => sum + Math.round(pick(row) * 100), 0
  );

  return {
    supplier,
    entries: shownEntries,
    entries_total: entriesTotal,
    entries_truncated: entriesTotal > entriesLimit,
    balance_due: Math.max(0, balanceCents) / 100,
    open_invoices: openInvoices,
    totals: {
      total_purchases: sumCents(purchases, p => p.total) / 100,
      total_paid_now: purchases.reduce((sum, p) => sum + (
        p.paid_now === null || p.paid_now === undefined
          ? Math.round(p.total * 100)
          : Math.round(p.paid_now * 100)
      ), 0) / 100,
      total_payments: sumCents(payments, p => p.amount) / 100,
      total_due_offset:
        sumCents(returns, r => r.due_offset || 0) / 100,
      total_cash_refund:
        sumCents(returns, r => r.cash_refund || 0) / 100,
      total_card_refund:
        sumCents(returns, r => r.card_refund || 0) / 100,
      total_wallet_refund:
        sumCents(returns, r => r.wallet_refund || 0) / 100,
      total_instapay_refund:
        sumCents(returns, r => r.instapay_refund || 0) / 100,
      total_refund_amount: returns.reduce((sum, r) => sum +
        Math.round((r.cash_refund || 0) * 100) +
        Math.round((r.card_refund || 0) * 100) +
        Math.round((r.wallet_refund || 0) * 100) +
        Math.round((r.instapay_refund || 0) * 100), 0) / 100,
      total_returns:
        sumCents(returns, r => r.total_refund || 0) / 100
    }
  };
});

// سداد مستحق مورد بصلاحية إنشاء
// المشتريات نفسها: من يستلم الفواتير يسدد مستحقاتها،
// وكل دفعة منسوبة لمنفّذها ومدققة. دفعة أكبر من إجمالي
// المستحق تُرفض كاملة — لا رصيد دائن للمورد عند الصيدلية
// ولا مال يخرج بلا دين يقابله. التخصيص FIFO لأقدم فاتورة
// مستحقة ويُعاد في النتيجة ويُدوَّن في التدقيق. الكاش
// وحده حركة خزينة خارجة؛ غير النقدي ينقص تسوية وسيلته
// في ملخص الوردية ولا يلمس الدرج.
ipcMain.handle('suppliers:pay', (event, data) => {
  const supplierPayActor =
    requirePermission('purchases:create');
  assertWritable();

  const supplierPayAttempt = beginAttempt(
    'supplier_payment', supplierPayActor, data
  );
  if (supplierPayAttempt &&
      supplierPayAttempt.previousResult) {
    return supplierPayAttempt.previousResult;
  }

  if (
    !data ||
    !Number.isInteger(data.supplierId) ||
    data.supplierId < 1 ||
    typeof data.amount !== 'number' ||
    !Number.isFinite(data.amount) ||
    data.amount <= 0
  ) {
    throw new Error(
      'بيانات الدفعة غير صحيحة: المورد والمبلغ ' +
      '(أكبر من صفر) مطلوبان'
    );
  }

  assertTwoDecimals(data.amount, 'مبلغ دفعة المورد');

  const amountCents = Math.round(data.amount * 100);

  if (amountCents <= 0) {
    throw new Error(
      'بيانات الدفعة غير صحيحة: المورد والمبلغ ' +
      '(أكبر من صفر) مطلوبان'
    );
  }

  if (amountCents > 1e9 * 100) {
    throw new Error('المبلغ أكبر من الحد المعقول (مليار)');
  }

  const paymentMethod =
    parseSupplierPaymentMethod(data.paymentMethod);

  let notes = null;
  if (data.notes !== undefined && data.notes !== null &&
      data.notes !== '') {
    if (typeof data.notes !== 'string') {
      throw new Error('ملاحظات الدفعة يجب أن تكون نصًا');
    }
    notes = data.notes.trim() || null;
    if (notes && notes.length > 500) {
      throw new Error(
        'ملاحظات الدفعة أطول من اللازم (500 حرف كحد أقصى)'
      );
    }
  }

  const amount = amountCents / 100;

  const recordPayment = db.transaction(() => {
    const supplier = db.prepare(
      'SELECT id, name FROM suppliers WHERE id = ?'
    ).get(data.supplierId);

    if (!supplier) {
      throw new Error('المورد غير موجود');
    }

    const states = supplierInvoiceStates(data.supplierId);
    const balanceCents = states.reduce(
      (sum, state) => sum + state.due_cents, 0
    );

    if (amountCents > balanceCents) {
      throw new Error(
        'مبلغ الدفعة ' + amount.toFixed(2) +
        ' جنيه أكبر من مستحق المورد ' + supplier.name +
        ' البالغ ' + (balanceCents / 100).toFixed(2) +
        ' جنيه؛ لا يمكن سداد أكثر من المستحق'
      );
    }

    // تخصيص هذه الدفعة FIFO على الفواتير المفتوحة الآن:
    // أقدم مستحق يُغلق أولًا ثم الذي يليه.
    let remainingCents = amountCents;
    const allocations = [];

    for (const state of states) {
      if (remainingCents <= 0) break;
      if (state.due_cents <= 0) continue;
      const allocated = Math.min(
        remainingCents, state.due_cents
      );
      allocations.push({
        purchase_id: state.purchase_id,
        amount: allocated / 100
      });
      remainingCents -= allocated;
    }

    const result = db.prepare(`
      INSERT INTO supplier_payments
        (supplier_id, amount, payment_method, notes)
      VALUES (?, ?, ?, ?)
    `).run(data.supplierId, amount, paymentMethod, notes);

    const paymentId = Number(result.lastInsertRowid);

    stampCreatedBy('supplier_payments', paymentId);

    if (paymentMethod === 'cash') {
      recordCashbox(
        'out',
        'supplier_payment',
        paymentId,
        amount,
        'سداد مستحق مورد: ' + supplier.name +
          (notes ? ' — ' + notes : '')
      );
    }

    const balanceAfterCents = balanceCents - amountCents;

    logAudit(
      'supplier_payment',
      'supplier_payments',
      paymentId,
      'دفعة سداد لمستحق المورد ' + supplier.name +
        ' بمبلغ ' + amount +
        ' بوسيلة دفع: ' +
        SUPPLIER_PAYMENT_METHOD_LABELS[paymentMethod] +
        ' — خُصصت لأقدم المستحقات (فاتورة ' +
        allocations.map(a =>
          a.purchase_id + ': ' + a.amount.toFixed(2)
        ).join('، فاتورة ') +
        ') — المتبقي للمورد ' +
        (balanceAfterCents / 100) + ' جنيه' +
        (notes ? ' — ' + notes : '')
    );

    return {
      success: true,
      id: paymentId,
      amount,
      paymentMethod,
      allocations,
      balance_due: balanceAfterCents / 100
    };
  });

  return executeDurableAttempt(
    supplierPayAttempt, () => recordPayment()
  );
});

// سقف مستقبلي واحد لصلاحية التشغيلات: غلطة سنة (2082 بدل
// 2028) تدفن التشغيلة في FEFO وتسكت تنبيه القرب وقد تُباع
// منتهية فعليًا، فتُرفض سنة أبعد من الحالية + 10 في المدققين.
const MAX_EXPIRY_YEARS_AHEAD = 10;

function expiryYearTooFar(year) {
  return year > new Date().getFullYear() + MAX_EXPIRY_YEARS_AHEAD;
}

// تاريخ صلاحية صالح للتشغيلات: صيغة YYYY-MM-DD حقيقية (شهر/يوم
// موجودان فعلًا) وليست منتهية. تاريخ غير صالح الصيغة يجعل
// date(expiry_date) في SQLite يعيد NULL فتختفي الكمية من البيع
// ومن تقارير الانتهاء معًا رغم دفع ثمنها — لذلك يُرفض عند الإدخال.
function isValidFutureExpiryDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const parts = value.split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);

  if (
    d.getFullYear() !== parts[0] ||
    d.getMonth() !== parts[1] - 1 ||
    d.getDate() !== parts[2] ||
    expiryYearTooFar(parts[0])
  ) {
    return false;
  }

  const now = new Date();
  const today =
    now.getFullYear() + '-' +
    String(now.getMonth() + 1).padStart(2, '0') + '-' +
    String(now.getDate()).padStart(2, '0');

  return value >= today;
}

// تصحيح صلاحية تشغيلة قائمة: صيغة حقيقية فقط، ويُسمح
// بتاريخ ماضٍ لأن التصحيح قد يثبت أن التشغيلة منتهية أصلًا
// فتُحجر من البيع بدل بقاء تاريخ مستقبلي خاطئ يبيع منتهيًا.
function parseStrictExpiryDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const parts = value.split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (
    d.getFullYear() !== parts[0] ||
    d.getMonth() !== parts[1] - 1 ||
    d.getDate() !== parts[2] ||
    expiryYearTooFar(parts[0])
  ) {
    return null;
  }
  return value;
}

// تنبيه وصول صنف مطلوب: بعد إتمام فاتورة شراء،
// تُجمَّع الطلبات المعلّقة المرتبطة بالأصناف المشتراة للتو
// (medicine_id مطابق وحالة pending فقط؛ الطلبات المتمّمة أو
// الملغاة لا تُنبَّه، والطلبات باسم حر بلا medicine_id لا
// تُنبَّه تلقائيًا — حدّ تصميمي موثّق). هذه قراءة لاحقة لنجاح
// الشراء فقط؛ لا تغيّر منطق الشراء ولا معاملته في شيء.
function pendingRequestAlerts(medicineIds) {
  const ids = [...new Set(medicineIds || [])].filter(
    (id) => Number.isInteger(id) && id > 0
  );

  if (ids.length === 0) {
    return [];
  }

  const placeholders = ids.map(() => '?').join(', ');

  const rows = db.prepare(`
    SELECT
      cr.id,
      cr.customer_name,
      cr.phone,
      cr.medicine_id,
      cr.medicine_name,
      cr.quantity,
      cr.created_at
    FROM customer_requests cr
    WHERE cr.status = 'pending'
      AND cr.medicine_id IN (${placeholders})
    ORDER BY cr.medicine_id ASC, cr.created_at ASC, cr.id ASC
  `).all(...ids);

  const groups = new Map();

  for (const row of rows) {
    if (!groups.has(row.medicine_id)) {
      groups.set(row.medicine_id, {
        medicine_id: row.medicine_id,
        medicine_name: row.medicine_name,
        count: 0,
        requesters: []
      });
    }

    const group = groups.get(row.medicine_id);

    group.count += 1;
    group.requesters.push({
      id: row.id,
      customer_name: row.customer_name,
      phone: row.phone,
      quantity: row.quantity,
      created_at: row.created_at
    });
  }

  return [...groups.values()];
}

ipcMain.handle('purchases:complete', (event, purchase) => {
  const purchaseActor = requirePermission('purchases:create');
  assertWritable();

  const purchaseAttempt = beginAttempt(
    'purchase_create', purchaseActor, purchase
  );
  if (purchaseAttempt && purchaseAttempt.previousResult) {
    return purchaseAttempt.previousResult;
  }

  if (
    !purchase ||
    !Number.isInteger(purchase.supplierId) ||
    !Array.isArray(purchase.items) ||
    purchase.items.length === 0 ||
    purchase.items.length > 1000
  ) {
    throw new Error('بيانات فاتورة الشراء غير صحيحة');
  }

  if (
    purchase.notes !== undefined &&
    purchase.notes !== null &&
    (typeof purchase.notes !== 'string' ||
      purchase.notes.trim().length > 500)
  ) {
    throw new Error(
      'ملاحظات فاتورة الشراء أطول من اللازم (500 حرف كحد أقصى)'
    );
  }

  // دمج البنود المكررة
  // نفس الدواء بنفس التشغيلة والصلاحية وسعري الشراء
  // والبيع في بندين كان ينتج تشغيلتين منفصلتين بنفس الرقم
  // (تدخلان FEFO والجرد كدفعتين)؛ الآن يُدمجان في بند واحد
  // بمجموع الكمية قبل بدء المعاملة، بنفس منطق البيع.
  if (Array.isArray(purchase.items)) {
    const mergedItems = [];
    const mergedIndex = new Map();

    for (const item of purchase.items) {
      if (!item || typeof item !== 'object') {
        mergedItems.push(item);
        continue;
      }

      const mergeKey = [
        item.medicineId,
        item.batchNumber,
        item.expiryDate,
        item.purchasePrice,
        item.sellingPrice
      ].join('|');
      const existingIndex = mergedIndex.get(mergeKey);

      if (existingIndex === undefined) {
        mergedIndex.set(mergeKey, mergedItems.length);
        mergedItems.push({ ...item });
      } else {
        mergedItems[existingIndex].quantity += item.quantity;
      }
    }

    purchase.items = mergedItems;
  }

  // رقم فاتورة المورد : اختياري، كان
  // العمود purchases.invoice_number موجودًا ويُعرض في السجل
  // لكن لا مسار يكتب فيه أبدًا. يُقصّ ويُحفظ كما أرسله المورد
  // بحد أقصى 50 حرفًا.
  let invoiceNumber = null;

  if (
    purchase.invoiceNumber !== undefined &&
    purchase.invoiceNumber !== null &&
    purchase.invoiceNumber !== ''
  ) {
    if (typeof purchase.invoiceNumber !== 'string') {
      throw new Error('رقم فاتورة المورد غير صحيح');
    }

    invoiceNumber = purchase.invoiceNumber.trim() || null;

    if (invoiceNumber && invoiceNumber.length > 50) {
      throw new Error(
        'رقم فاتورة المورد أطول من اللازم (50 حرفًا كحد أقصى)'
      );
    }
  }

  const completePurchase = db.transaction(() => {
    const supplier = db.prepare(
      'SELECT id FROM suppliers WHERE id = ?'
    ).get(purchase.supplierId);

    if (!supplier) {
      throw new Error('المورد غير موجود');
    }

    // سقوف معقولة: صفر زائد في الكمية كان يضاعف
    // المخزون وحركة الخزينة على الورق بلا أي حارس.
    if (purchase.items.length > 1000) {
      throw new Error('عدد أصناف الفاتورة أكبر من الحد المعقول (1000)');
    }

    // تحذير تكرار فاتورة مورد: نفس المورد ونفس الرقم
    // المسجل — تحذير لا منع، والتجاوز يُدوَّن في التدقيق.
    let duplicateInvoice = null;
    if (invoiceNumber) {
      duplicateInvoice = db.prepare(`
        SELECT id, total, created_at FROM purchases
        WHERE supplier_id = ? AND invoice_number = ?
        ORDER BY id DESC LIMIT 1
      `).get(purchase.supplierId, invoiceNumber);
      if (duplicateInvoice && !purchase.confirmDuplicateInvoice) {
        throw new Error(
          'DUPLICATE_INVOICE:' + duplicateInvoice.id + ':' +
          duplicateInvoice.total + ':' + duplicateInvoice.created_at
        );
      }
    }

    let total = 0;

    for (const item of purchase.items) {
      if (
        !item || typeof item !== 'object' ||
        !Number.isInteger(item.medicineId) ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 1000000 ||
        typeof item.batchNumber !== 'string' ||
        !item.batchNumber.trim() ||
        item.batchNumber.trim().length > 100 ||
        !item.expiryDate ||
        !Number.isFinite(item.purchasePrice) ||
        !Number.isFinite(item.sellingPrice)
      ) {
        throw new Error('بيانات أحد الأصناف غير صحيحة');
      }

      if (item.purchasePrice <= 0) {
        throw new Error(
          'سعر شراء أحد الأصناف يجب أن يكون أكبر من صفر'
        );
      }

      // سعر الشراء بالقرش كما في فاتورة المورد: أكثر من
      // خانتين عشريتين يُرفض ولا يُقرَّب صامتًا فتختلف
      // الشاشة عن المخزن (جزء المحاسبين 4). سعر البيع
      // وحده تحكمه قاعدة التقريب لأعلى لنصف جنيه.
      assertTwoDecimals(item.purchasePrice, 'سعر شراء أحد الأصناف');

      if (item.sellingPrice <= 0) {
        throw new Error(
          'سعر بيع أحد الأصناف يجب أن يكون أكبر من صفر'
        );
      }

      if (!isValidFutureExpiryDate(item.expiryDate)) {
        throw new Error(
          'تاريخ صلاحية أحد الأصناف غير صحيح أو منتهٍ أو أبعد ' +
          'من 10 سنوات؛ استخدم صيغة YYYY-MM-DD وتاريخًا لم ' +
          'ينتهِ بعد ولا يتجاوز 10 سنوات من اليوم'
        );
      }

      const medicine = db.prepare(
        'SELECT id, name, is_archived FROM medicines WHERE id = ?'
      ).get(item.medicineId);

      if (!medicine) {
        throw new Error('أحد الأدوية غير موجود');
      }

      // دواء مؤرشف لا يُشترى : الشراء
      // يعيد إحياء صنف أُخرج من التداول؛ ألغِ أرشفته أولًا.
      if (medicine.is_archived) {
        throw new Error(
          'الدواء «' + medicine.name + '» مؤرشف ولا يمكن شراؤه؛ ' +
          'ألغِ أرشفته أولًا إن أردت شراءه'
        );
      }

      // تقريب أسعار الوحدة لخانتين عند الإدخال (دفعة إصلاحات
      // المراجعة) حتى تتطابق التشغيلات والفواتير والخزينة.
      item.purchasePrice =
        Math.round(item.purchasePrice * 100) / 100;
      item.sellingPrice = roundedSellingPrice(item.sellingPrice);

      if (item.purchasePrice <= 0) {
        throw new Error(
          'سعر شراء أحد الأصناف يجب أن يكون أكبر من صفر'
        );
      }

      if (item.sellingPrice <= 0) {
        throw new Error(
          'سعر بيع أحد الأصناف يجب أن يكون أكبر من صفر'
        );
      }

      // سقف أسعار معقول كما في
      // إضافة الأدوية واستيرادها.
      if (item.purchasePrice > 1e9 || item.sellingPrice > 1e9) {
        throw new Error('أسعار أحد الأصناف أكبر من الحد المعقول (مليار)');
      }

      total += item.quantity * item.purchasePrice;
    }

    total = Math.round(total * 100) / 100;

    if (total > 1e9) {
      throw new Error('إجمالي الفاتورة أكبر من الحد المعقول (مليار)');
    }

    // المدفوع الآن ووسيلته: غياب الحقلين
    // يعني مدفوعًا كاملًا كاش كما كان قبل الشراء الآجل
    // حرفيًا، فلا ينكسر أي مسار قديم. المدفوع بين صفر
    // والإجمالي بالقروش الصحيحة؛ أكبر من الإجمالي يُرفض
    // فلا يخرج مال بلا مقابل ولا يصير للمورد رصيد دائن.
    const totalCents = Math.round(total * 100);
    const rawPaidNow = purchase.paidNow !== undefined
      ? purchase.paidNow
      : purchase.paid_now;
    const paymentMethod = parseSupplierPaymentMethod(
      purchase.paymentMethod !== undefined
        ? purchase.paymentMethod
        : purchase.payment_method
    );
    let paidNowCents = totalCents;

    if (rawPaidNow !== undefined && rawPaidNow !== null &&
        rawPaidNow !== '') {
      if (typeof rawPaidNow !== 'number' ||
          !Number.isFinite(rawPaidNow) || rawPaidNow < 0) {
        throw new Error(
          'المبلغ المدفوع الآن غير صحيح؛ اكتب صفرًا أو أكثر ' +
          'ولا يتجاوز إجمالي الفاتورة'
        );
      }
      assertTwoDecimals(rawPaidNow, 'المبلغ المدفوع الآن');
      paidNowCents = Math.round(rawPaidNow * 100);
      if (paidNowCents > totalCents) {
        throw new Error(
          'المبلغ المدفوع الآن ' +
          (paidNowCents / 100).toFixed(2) +
          ' جنيه أكبر من إجمالي الفاتورة ' +
          total.toFixed(2) +
          ' جنيه؛ المدفوع لا يتجاوز الإجمالي'
        );
      }
    }

    const paidNow = paidNowCents / 100;
    const dueNow = (totalCents - paidNowCents) / 100;

    // لقطة آخر سعر شراء معروف لكل صنف قبل إدخال هذه الفاتورة
    // سعر الشراء
    // هو باب الفلوس الخارجة — تضخيمه على الورق (الصنف بـ2.5
    // يُكتب 3) يطلع الفرق من الخزينة لجيب الموظف، وكان هذا
    // التغيير صامتًا تمامًا بينما سعر البيع وحده متدقَّق.
    // «آخر سعر» هو أحدث بند شراء مسجل (MAX(id)) — نفس تعريف
    // تعبئة شاشة الاستلام — ويُلتقط قبل إدخال بنود الفاتورة
    // الحالية حتى لا يقارن السطر بنفسه ولا بسطر أخيه في نفس
    // الفاتورة. صنف بلا شراء سابق لا سعر له في اللقطة،
    // فأول شراء له ليس «تغييرًا» ولا يُدوَّن.
    const lastPurchasePriceByMedicine = new Map();
    const lastPurchasePriceQuery = db.prepare(`
      SELECT purchase_price
      FROM purchase_items
      WHERE medicine_id = ?
      ORDER BY id DESC
      LIMIT 1
    `);

    for (const item of purchase.items) {
      if (!lastPurchasePriceByMedicine.has(item.medicineId)) {
        const lastRow = lastPurchasePriceQuery.get(item.medicineId);
        lastPurchasePriceByMedicine.set(
          item.medicineId,
          lastRow ? Number(lastRow.purchase_price) : null
        );
      }
    }

    const result = db.prepare(`
      INSERT INTO purchases (
        supplier_id, invoice_number, total, notes,
        paid_now, payment_method
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      purchase.supplierId,
      invoiceNumber,
      total,
      purchase.notes || null,
      paidNow,
      paymentMethod
    );

    const purchaseId = Number(result.lastInsertRowid);

    stampCreatedBy('purchases', purchaseId);

    for (const item of purchase.items) {
      const batchResult = db.prepare(`
        INSERT INTO batches (
          medicine_id,
          batch_number,
          quantity,
          purchase_price,
          selling_price,
          expiry_date
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        item.medicineId,
        item.batchNumber,
        item.quantity,
        item.purchasePrice,
        item.sellingPrice,
        item.expiryDate
      );

      const batchId = Number(batchResult.lastInsertRowid);

      db.prepare(`
        INSERT INTO purchase_items (
          purchase_id,
          medicine_id,
          batch_id,
          quantity,
          purchase_price,
          selling_price,
          expiry_date
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        purchaseId,
        item.medicineId,
        batchId,
        item.quantity,
        item.purchasePrice,
        item.sellingPrice,
        item.expiryDate
      );

      // تدقيق تغيير سعر البيع
      // كان هذا التحديث أخطر تغيير صامت في
      // النظام — خطأ إصبع في «سعر البيع» بفاتورة شراء يعيد
      // تسعير المخزون كله بلا أي أثر. الآن يُقرأ السعر الحالي
      // قبل التحديث، وإن تغيّر يُسجَّل في التدقيق (اسم الدواء
      // ومن/إلى ورقم فاتورة الشراء) داخل نفس المعاملة —
      // سجل كتابي فقط لا يدخل في أي حساب.
      const priceBefore = db.prepare(
        'SELECT name, selling_price FROM medicines WHERE id = ?'
      ).get(item.medicineId);

      db.prepare(`
        UPDATE medicines
        SET selling_price = ?
        WHERE id = ?
      `).run(item.sellingPrice, item.medicineId);

      if (
        priceBefore &&
        Number(priceBefore.selling_price) !== item.sellingPrice
      ) {
        logAudit(
          'medicine_price_change',
          'medicines',
          item.medicineId,
          'تغيّر سعر بيع «' + priceBefore.name +
            '» من ' + priceBefore.selling_price +
            ' إلى ' + item.sellingPrice +
            ' جنيه عبر فاتورة شراء رقم ' + purchaseId
        );
      }

      // تدقيق تغيير سعر الشراء: أي سطر سعر
      // شراؤه يختلف — بالقروش الصحيحة، فلا فروق كسور وهمية —
      // عن آخر سعر شراء مسجل لنفس الدواء قبل هذه الفاتورة
      // يُدوَّن هنا داخل نفس المعاملة باسم الدواء والقديم
      // والجديد ورقم الفاتورة، وفاعل التدقيق هو منفّذ
      // الاستلام كالمعتاد. سجل كتابي فقط لا يدخل في أي حساب:
      // المالك يراه وهو يراجع بدل أن يقارن بنفسه فاتورة
      // فاتورة. السعر المطابق وأول شراء لا يُدوَّنان.
      const lastPurchasePrice =
        lastPurchasePriceByMedicine.get(item.medicineId);

      if (
        lastPurchasePrice !== null &&
        lastPurchasePrice !== undefined &&
        Math.round(lastPurchasePrice * 100) !==
          Math.round(item.purchasePrice * 100)
      ) {
        logAudit(
          'medicine_purchase_price_change',
          'medicines',
          item.medicineId,
          'تغيّر سعر شراء «' +
            (priceBefore ? priceBefore.name : item.medicineId) +
            '» من ' + lastPurchasePrice +
            ' إلى ' + item.purchasePrice +
            ' جنيه عبر فاتورة شراء رقم ' + purchaseId
        );
      }
    }

    // الكاش وحده يخرج من الدرج وبقدر المدفوع الآن فقط
    // فاتورة 10000 دُفع منها 4000 كاش
    // تنقص الدرج 4000 لا 10000، والباقي مستحق للمورد لا
    // نقد خرج. غير النقدي لا يلمس الدرج وينقص تسوية
    // وسيلته في ملخص الوردية، والآجل الكامل بلا حركة.
    if (paymentMethod === 'cash' && paidNowCents > 0) {
      recordCashbox('out', 'purchase', purchaseId, paidNow);
    }

    logAudit(
      'purchase_create',
      'purchases',
      purchaseId,
      'فاتورة شراء بإجمالي ' + total +
        ' — المدفوع الآن ' + paidNow +
        ' بوسيلة دفع: ' +
        SUPPLIER_PAYMENT_METHOD_LABELS[paymentMethod] +
        ' — المستحق للمورد ' + dueNow +
        (duplicateInvoice
          ? ' — تجاوز تحذير تكرار رقم فاتورة المورد «' +
            invoiceNumber + '» المسجلة قبلًا برقم داخلي ' +
            duplicateInvoice.id
          : '')
    );

    return {
      success: true,
      purchaseId,
      total,
      paidNow,
      paymentMethod,
      due: dueNow
    };
  });

  return executeDurableAttempt(purchaseAttempt, () => {
    const result = completePurchase();

    // تنبيه طلبات العملاء: هل وصل صنف كان مطلوبًا؟
    return {
      ...result,
      requestAlerts: pendingRequestAlerts(
        purchase.items.map((item) => item.medicineId)
      )
    };
  });
});

ipcMain.handle('purchases:getAll', (event, options) => {
  requireAnyPermission(['purchases:view', 'purchases:return']);

  // حدّ اختياري: بلا خيارات يبقى
  // السلوك التاريخي الكامل كما هو.
  const limit = options &&
    Number.isInteger(options.limit) &&
    options.limit >= 1
    ? Math.min(options.limit, 1000)
    : null;

  // بحث سجل المشتريات: مورد/رقم فاتورة
  // بتوحيد حروف عربية، وتاريخ من/إلى بحدود اليوم المحلي.
  const search = options && typeof options.search === 'string'
    ? normalizeDirectoryName(options.search.slice(0, 200))
    : '';
  const dayBound = (value, addDays) => {
    if (typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [y, m, d] = value.split('-').map(Number);
    const date = new Date(y, m - 1, d + addDays);
    if (Number.isNaN(date.getTime())) return null;
    return date.toISOString().slice(0, 19).replace('T', ' ');
  };
  const fromBound = options ? dayBound(options.dateFrom, 0) : null;
  const toBound = options ? dayBound(options.dateTo, 1) : null;

  const clauses = [];
  const params = [];
  if (fromBound) { clauses.push('p.created_at >= ?'); params.push(fromBound); }
  if (toBound) { clauses.push('p.created_at < ?'); params.push(toBound); }
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';

  let rows = db.prepare(`
    SELECT
      p.id,
      p.supplier_id,
      p.invoice_number,
      s.name AS supplier_name,
      p.total,
      p.paid_now,
      p.payment_method,
      p.created_at,
      COUNT(pi.id) AS items_count
    FROM purchases p
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    LEFT JOIN purchase_items pi ON pi.purchase_id = p.id
    ${where}
    GROUP BY p.id
    ORDER BY p.id DESC
  `).all(...params);

  // المدفوع والمستحق الحاليان لكل فاتورة من
  // حالات FIFO نفسها، فالسجل يطابق كشف المورد دائمًا.
  const statesByPurchase = new Map(
    supplierInvoiceStates().map(state => [
      state.purchase_id, state
    ])
  );
  for (const row of rows) {
    Object.assign(
      row,
      purchaseStateFields(statesByPurchase.get(row.id))
    );
  }

  if (search) {
    rows = rows.filter((row) =>
      normalizeDirectoryName(row.supplier_name).includes(search) ||
      normalizeDirectoryName(row.invoice_number).includes(search) ||
      String(row.id) === search
    );
  }
  return rows.slice(0, limit === null ? 5000 : limit);
});

ipcMain.handle('purchases:getDetails', (event, purchaseId) => {
  requireAnyPermission(['purchases:view', 'purchases:return']);

  if (!Number.isInteger(purchaseId) || purchaseId < 1) {
    throw new Error('رقم الفاتورة غير صحيح');
  }

  const purchase = db.prepare(`
    SELECT
      p.*,
      s.name AS supplier_name
    FROM purchases p
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.id = ?
  `).get(purchaseId);

  if (!purchase) {
    throw new Error('الفاتورة غير موجودة');
  }

  // المدفوع والمستحق الحاليان لشاشة التفاصيل
  // ومطبوعة فاتورة الشراء من حالة FIFO نفسها.
  Object.assign(purchase, purchaseStateFields(
    purchaseStateById(purchaseId, purchase.supplier_id)
  ));

  const items = db.prepare(`
    SELECT
      pi.*,
      m.name AS medicine_name,
      b.batch_number
    FROM purchase_items pi
    JOIN medicines m ON m.id = pi.medicine_id
    LEFT JOIN batches b ON b.id = pi.batch_id
    WHERE pi.purchase_id = ?
  `).all(purchaseId);

  return { purchase, items };
});

// القابل للإرجاع للمورد — تعريف واحد (2.19.19) يستخدمه
// تنفيذ مرتجع الشراء وشاشة تفاصيله معًا، فلا تعد الشاشة
// بأكثر مما يقبله الخادم: المتبقي من بند الشراء بعد
// مرتجعاته السابقة، ناقص صافي العلب المباعة من تشغيلته،
// ناقص كل علبة خرجت من التشغيلة نفسها إلى الرصيد المفتوح
// للبيع بالفرط أيًا كان متبقي دفعتها (كاملة أعادها مرتجع
// بيع، أو جزئية، أو مستهلكة صفرًا) — فالعلبة المفتوحة لا
// تعود أبدًا إلى كمية التشغيلة علبةً مقفلة، ومحدود بكمية
// التشغيلة الحالية. بلا خصمها كلها كان جرد يعدّ العلبة
// المفتوحة مقفلة يجعلها قابلة للإرجاع للمورد وشرائطها
// باقية للبيع معًا، ولو أعادها مرتجع البيع كاملة.
function purchaseReturnableQuantity(parts) {
  return Math.max(0, Math.min(
    parts.remainingQuantity -
      parts.netSoldQuantity -
      parts.openedQuantity,
    parts.batchQuantity
  ));
}

const purchaseNetSoldSql = (batchExpr) => `
  MAX(0,
    COALESCE((SELECT SUM(quantity) FROM sale_item_batches
              WHERE batch_id = ${batchExpr}), 0) -
    COALESCE((SELECT SUM(quantity)
              FROM sale_return_item_batches
              WHERE batch_id = ${batchExpr}), 0)
  )`;

const purchaseOpenedSql = (batchExpr) => `
  (SELECT COUNT(*) FROM opened_stock
   WHERE source_batch_id = ${batchExpr})`;

// منع تنفيذ مرتجع الشراء نفسه مرتين: نفس نمط
// مرتجع البيع — الواجهة ترسل مفتاح محاولة واحدًا لكل تأكيد،
// فإعادة إرسال الطلب نفسه (نقرة مزدوجة/إعادة IPC) تعيد
// نتيجة المرتجع الأول ولا تخصم مخزونًا ولا تدخل فلوسًا
// ثانية. مرتجع جزئي جديد لاحقًا بمفتاح جديد يبقى مسموحًا.
// الذاكرة قصيرة العمر ومحدودة الحجم.
const completedPurchaseReturnRequests = new Map();

ipcMain.handle('purchases:return', (event, data) => {
  const returnActor = requirePermission('purchases:return');
  assertWritable();

  if (
    !data ||
    !Number.isInteger(data.purchaseId) ||
    data.purchaseId < 1 ||
    !Array.isArray(data.items) ||
    data.items.length === 0 ||
    data.items.length > 1000
  ) {
    throw new Error('بيانات مرتجع الشراء غير صحيحة');
  }

  const returnReason = typeof data.reason === 'string'
    ? data.reason.trim()
    : '';

  if (returnReason.length > 500) {
    throw new Error('سبب المرتجع أطول من اللازم (500 حرف كحد أقصى)');
  }

  // وسيلة رد الفائض فوق المستحق: اختيارية، وافتراضيها
  // وسيلة دفع الشراء الأصلية. تُقبل visa مرادفًا لفيزا
  // (card داخليًا كسائر الوسائل).
  const purchaseMethodRow = db.prepare(
    'SELECT payment_method FROM purchases WHERE id = ?'
  ).get(data.purchaseId);
  const rawRefundMethod =
    data.refund_method !== undefined
      ? data.refund_method
      : data.refundMethod;
  let refundMethod =
    rawRefundMethod === undefined ||
    rawRefundMethod === null ||
    rawRefundMethod === ''
      ? (purchaseMethodRow &&
          purchaseMethodRow.payment_method) || 'cash'
      : rawRefundMethod;
  if (refundMethod === 'visa') {
    refundMethod = 'card';
  }
  if (!isPaymentMethod(refundMethod)) {
    throw new Error(
      'وسيلة رد مرتجع الشراء غير صحيحة؛ اختر كاش أو ' +
      'فيزا/كارت أو محفظة إلكترونية أو إنستا باي'
    );
  }

  const requestKey = attemptKeyOf(data);
  const requestFingerprint = requestKey
    ? stableAttemptStringify({
        scope: 'purchase_return',
        purchaseId: data.purchaseId,
        items: canonicalAttemptPayload(
          'purchase_return', { items: data.items }
        ).items,
        reason: returnReason,
        refundMethod
      })
    : null;

  if (requestKey) {
    const now = Date.now();
    for (const [key, entry] of completedPurchaseReturnRequests) {
      if (now - entry.at > 10 * 60 * 1000) {
        completedPurchaseReturnRequests.delete(key);
      }
    }

    const previous = completedPurchaseReturnRequests.get(requestKey);
    if (previous) {
      if (!attemptFingerprintsMatch(
        previous.fingerprint, requestFingerprint
      )) {
        throw new Error(
          'مفتاح محاولة مرتجع الشراء مستخدم لطلب مختلف؛ ' +
          'أعد فتح المرتجع وحاول من جديد'
        );
      }
      return JSON.parse(JSON.stringify(previous.result));
    }
    const durable = durableAttemptLookup(
      requestKey, requestFingerprint, 'purchase_return'
    );
    if (durable) {
      return durable;
    }
  }

  const completePurchaseReturn = db.transaction(() => {
    const purchase = db.prepare(
      'SELECT id, supplier_id FROM purchases WHERE id = ?'
    ).get(data.purchaseId);

    if (!purchase) {
      throw new Error('فاتورة الشراء غير موجودة');
    }

    const returnedIds = new Set();
    let totalRefund = 0;

    const returnRecord = db.prepare(`
      INSERT INTO purchase_returns (purchase_id, reason)
      VALUES (?, ?)
    `).run(
      data.purchaseId,
      returnReason || null
    );

    const returnId = Number(returnRecord.lastInsertRowid);

    const getPurchaseItem = db.prepare(`
      SELECT
        pi.*,
        m.name AS medicine_name
      FROM purchase_items pi
      JOIN medicines m ON m.id = pi.medicine_id
      WHERE pi.id = ? AND pi.purchase_id = ?
    `);

    const getReturnedQuantity = db.prepare(`
      SELECT COALESCE(SUM(quantity), 0) AS returned_quantity
      FROM purchase_return_items
      WHERE purchase_item_id = ?
    `);

    const getBatch = db.prepare(
      'SELECT id, quantity FROM batches WHERE id = ?'
    );

    const insertReturnItem = db.prepare(`
      INSERT INTO purchase_return_items (
        purchase_return_id,
        purchase_item_id,
        batch_id,
        quantity,
        unit_cost,
        line_total
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const updateBatch = db.prepare(`
      UPDATE batches
      SET quantity = quantity - ?
      WHERE id = ? AND quantity >= ?
    `);

    for (const item of data.items) {
      if (
        !item ||
        !Number.isInteger(item.purchaseItemId) ||
        item.purchaseItemId < 1 ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        returnedIds.has(item.purchaseItemId)
      ) {
        throw new Error('بيانات صنف مرتجع الشراء غير صحيحة أو مكررة');
      }

      returnedIds.add(item.purchaseItemId);

      const purchaseItem = getPurchaseItem.get(
        item.purchaseItemId,
        data.purchaseId
      );

      if (!purchaseItem) {
        throw new Error('الصنف غير موجود في فاتورة الشراء');
      }

      const returnedQuantity = Number(
        getReturnedQuantity.get(purchaseItem.id).returned_quantity
      );

      const remainingQuantity =
        purchaseItem.quantity - returnedQuantity;

      if (item.quantity > remainingQuantity) {
        throw new Error(
          `الكمية المرتجعة أكبر من الكمية المتبقية من ${purchaseItem.medicine_name}`
        );
      }

      const batch = getBatch.get(purchaseItem.batch_id);

      if (!batch) {
        throw new Error('تشغيلة الصنف غير موجودة');
      }

      const soldRow = db.prepare(`
        SELECT
          ${purchaseNetSoldSql('?')} AS net_sold,
          ${purchaseOpenedSql('?')}
            AS opened_quantity
      `).get(
        purchaseItem.batch_id,
        purchaseItem.batch_id,
        purchaseItem.batch_id
      );
      const netSold = Math.max(0, Number(soldRow.net_sold) || 0);
      const openedBoxes = Math.max(
        0, Number(soldRow.opened_quantity) || 0
      );
      const returnableQuantity = purchaseReturnableQuantity({
        remainingQuantity,
        netSoldQuantity: netSold,
        openedQuantity: openedBoxes,
        batchQuantity: batch.quantity
      });
      if (item.quantity > returnableQuantity) {
        throw new Error(
          'لا يمكن إرجاع ' + item.quantity + ' من ' +
          purchaseItem.medicine_name + ' للمورد: بيع منها ' +
          netSold + ' علبة' +
          (openedBoxes > 0
            ? '، وفُتح منها ' + openedBoxes +
              ' علبة للبيع بالفرط'
            : '') +
          '، والمتبقي القابل للإرجاع ' +
          returnableQuantity + ' فقط'
        );
      }

      if (item.quantity > batch.quantity) {
        throw new Error(
          `لا يمكن إرجاع ${item.quantity} من ${purchaseItem.medicine_name} للمورد: كمية التشغيلة الحالية ${batch.quantity} فقط، ولا يمكن إرجاع ما تم بيعه أو صرفه`
        );
      }

      const update = updateBatch.run(
        item.quantity,
        purchaseItem.batch_id,
        item.quantity
      );

      if (update.changes !== 1) {
        throw new Error('تعذر خصم الكمية من التشغيلة');
      }

      // تقريب كل سطر لخانتين :
      // أسعار قديمة غير مقربة كانت تترك كسورًا أدق من القرش
      // في إجمالي المرتجع وحركة الخزينة.
      const lineTotal = Math.round(
        item.quantity * purchaseItem.purchase_price * 100
      ) / 100;

      insertReturnItem.run(
        returnId,
        purchaseItem.id,
        purchaseItem.batch_id,
        item.quantity,
        purchaseItem.purchase_price,
        lineTotal
      );

      totalRefund += lineTotal;
    }

    totalRefund = Math.round(totalRefund * 100) / 100;

    // تقسيم المرتجع: يخصم مستحق
    // فاتورته الحالي أولًا (due_offset) فلا نقد يتحرك عن
    // دين لم يُدفع أصلًا، والفائض فوق المستحق وحده نقد
    // داخل الدرج (cash_refund). مرتجع قبل أي سداد لفاتورة
    // آجلة كلها إزاحة؛ وبعد سدادها كلها نقد داخل؛ وأكبر
    // من المستحق ينقسم بين الاثنين. المستحق لا ينزل تحت
    // الصفر أبدًا لأن الإزاحة محدودة به قبل المرتجع.
    const stateBefore = purchaseStateById(
      data.purchaseId, purchase.supplier_id
    );
    const dueBeforeCents = stateBefore
      ? stateBefore.due_cents
      : 0;
    const totalRefundCents = Math.round(totalRefund * 100);
    const dueOffsetCents = Math.min(
      totalRefundCents, dueBeforeCents
    );
    const cashRefundCents =
      totalRefundCents - dueOffsetCents;
    const dueOffset = dueOffsetCents / 100;
    // الفائض وحده يتحرك بالوسيلة المختارة: الكاش يدخل
    // الدرج، وغير النقدي يرجع لحساب وسيلته فينقص
    // تسويتها ولا يصنع نقدًا وهميًا في الدرج.
    const refundByMethod = {
      cash: 0, card: 0, wallet: 0, instapay: 0
    };
    refundByMethod[refundMethod] = cashRefundCents;
    const cashRefund = refundByMethod.cash / 100;

    db.prepare(`
      UPDATE purchase_returns
      SET total_refund = ?, due_offset = ?, cash_refund = ?
      WHERE id = ?
    `).run(totalRefund, dueOffset, cashRefund, returnId);

    db.prepare(`
      UPDATE purchase_returns
      SET card_refund = ?, wallet_refund = ?,
          instapay_refund = ?, refund_method = ?
      WHERE id = ?
    `).run(
      refundByMethod.card / 100,
      refundByMethod.wallet / 100,
      refundByMethod.instapay / 100,
      refundMethod, returnId
    );

    stampCreatedBy('purchase_returns', returnId);

    if (refundByMethod.cash > 0) {
      recordCashbox(
        'in', 'purchase_return', returnId, cashRefund
      );
    }

    logAudit(
      'purchase_return',
      'purchase_returns',
      returnId,
      'مرتجع شراء لفاتورة ' + data.purchaseId +
        ' بقيمة ' + totalRefund +
        ' — خُصم من مستحق الفاتورة ' + dueOffset +
        '، والفائض ' + (cashRefundCents / 100) +
        ' رُدّ من المورد بوسيلة: ' +
        SUPPLIER_PAYMENT_METHOD_LABELS[refundMethod] +
        (refundMethod === 'cash'
          ? ' داخل الدرج'
          : ' خارج الدرج') +
        '، والمستحق المتبقي للفاتورة ' +
        ((dueBeforeCents - dueOffsetCents) / 100)
    );

    return {
      success: true,
      returnId,
      totalRefund,
      dueOffset,
      cashRefund,
      cardRefund: refundByMethod.card / 100,
      walletRefund: refundByMethod.wallet / 100,
      instapayRefund: refundByMethod.instapay / 100,
      refundAmount: cashRefundCents / 100,
      refund_method: refundMethod,
      refundMethod,
      dueAfter: (dueBeforeCents - dueOffsetCents) / 100
    };
  });

  const result = executeDurableAttempt(
    requestKey ? {
      key: requestKey,
      fingerprint: requestFingerprint,
      scope: 'purchase_return',
      actorId: returnActor.id,
      previousResult: null
    } : null,
    () => completePurchaseReturn()
  );

  if (requestKey) {
    completedPurchaseReturnRequests.set(requestKey, {
      at: Date.now(),
      fingerprint: requestFingerprint,
      result: JSON.parse(JSON.stringify(result))
    });
    while (completedPurchaseReturnRequests.size > 100) {
      completedPurchaseReturnRequests.delete(
        completedPurchaseReturnRequests.keys().next().value
      );
    }
  }

  return result;
});

ipcMain.handle('purchases:getReturnDetails', (event, purchaseId) => {
  requirePermission('purchases:return');

  if (!Number.isInteger(purchaseId) || purchaseId < 1) {
    throw new Error('رقم الفاتورة غير صحيح');
  }

  const purchase = db.prepare(`
    SELECT
      p.*,
      s.name AS supplier_name
    FROM purchases p
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.id = ?
  `).get(purchaseId);

  if (!purchase) {
    throw new Error('فاتورة الشراء غير موجودة');
  }

  Object.assign(purchase, purchaseStateFields(
    purchaseStateById(purchaseId, purchase.supplier_id)
  ));

  const items = db.prepare(`
    SELECT
      pi.id,
      pi.medicine_id,
      m.name AS medicine_name,
      pi.batch_id,
      b.batch_number,
      pi.quantity AS purchased_quantity,

      COALESCE((
        SELECT SUM(pri.quantity)
        FROM purchase_return_items pri
        WHERE pri.purchase_item_id = pi.id
      ), 0) AS returned_quantity,

      pi.quantity - COALESCE((
        SELECT SUM(pri.quantity)
        FROM purchase_return_items pri
        WHERE pri.purchase_item_id = pi.id
      ), 0) AS remaining_quantity,

      COALESCE(b.quantity, 0) AS batch_quantity,

      ${purchaseNetSoldSql('pi.batch_id')}
        AS net_sold_quantity,

      ${purchaseOpenedSql('pi.batch_id')}
        AS opened_quantity,

      pi.purchase_price,
      pi.expiry_date

    FROM purchase_items pi
    JOIN medicines m ON m.id = pi.medicine_id
    LEFT JOIN batches b ON b.id = pi.batch_id
    WHERE pi.purchase_id = ?
    ORDER BY pi.id ASC
  `).all(purchaseId);

  // القابل للإرجاع بالتعريف المشترك نفسه الذي يفرضه
  // تنفيذ المرتجع (purchaseReturnableQuantity)، فالشاشة
  // تعرض ما يقبله الخادم بالضبط — بما فيه خصم كل علبة
  // فُتحت للفرط أيًا كان متبقي دفعتها (2.19.19).
  for (const item of items) {
    item.returnable_quantity = purchaseReturnableQuantity({
      remainingQuantity: item.remaining_quantity,
      netSoldQuantity: item.net_sold_quantity,
      openedQuantity: item.opened_quantity,
      batchQuantity: item.batch_quantity
    });
  }

  return { purchase, items };
});

// جرد الرصيد المفتوح: عدّ شرائط دفعة فرط
// واحدة وتسوية رصيدها، بموازاة جرد التشغيلات تمامًا — صف جرد
// بوحدة الشريط (unit = 1) وbatch_id هو تشغيلة مصدر الدفعة،
// وتكلفة الدفعة الخارجة تُعاد مزامنتها على العدد الفعلي
// (F(المتبقي الفعلي) بنفس دالة التكلفة التراكمية في البيع)
// حتى تبقى تكلفة ما يخرج بعد الجرد دقيقة بالقروش.
// كمية دخلت بفائض منتهٍ قيمته صفر ولم تخرج بعد:
// خروجها بعجز لاحق بصفر أيضًا فلا خسارة مزدوجة،
// والعجز يستهلكها أولًا قبل الكمية المحمولة بالتكلفة.
function zeroValueQuantity(batchId, openedId) {
  const rows = openedId
    ? db.prepare(
        'SELECT difference, adjustment_value_cents ' +
        'FROM inventory_counts WHERE opened_id = ? ORDER BY id ASC'
      ).all(openedId)
    : db.prepare(
        'SELECT difference, adjustment_value_cents ' +
        'FROM inventory_counts WHERE batch_id = ? ' +
        'AND opened_id IS NULL ORDER BY id ASC'
      ).all(batchId);
  let zero = 0;
  for (const row of rows) {
    if (row.difference > 0 &&
        row.adjustment_value_cents === 0) {
      zero += row.difference;
    } else if (row.difference < 0) {
      zero = Math.max(0, zero + row.difference);
    }
  }
  return zero;
}

function applyOpenedStockCount(data) {
  const reason = typeof data.reason === 'string'
    ? data.reason.trim()
    : '';

  const applyCount = db.transaction(() => {
    const lot = db.prepare(`
      SELECT
        o.*,
        m.name AS medicine_name,
        b.batch_number AS batch_number
      FROM opened_stock o
      JOIN medicines m ON m.id = o.medicine_id
      JOIN batches b ON b.id = o.source_batch_id
      WHERE o.id = ?
    `).get(data.openedId);

    if (!lot) {
      throw new Error('دفعة الرصيد المفتوح غير موجودة');
    }

    const lotUnitName = lot.tablets_per_strip ? 'برشامة' : 'شريط';

    if (data.countedQuantity > lot.strips_total) {
      throw new Error(
        'العدد الفعلي (' + data.countedQuantity + ') أكبر من عدد ' +
        (lot.tablets_per_strip ? 'برشامات' : 'شرائط') +
        ' العلبة التي فُتحت منها هذه الدفعة (' +
        lot.strips_total + ')؛ الزائد يخص علبًا مفتوحة ' +
        'أخرى — وزّع العدّ على دفعات الرصيد المفتوح لهذا الدواء'
      );
    }

    const systemQuantity = lot.strips_remaining;
    const difference = data.countedQuantity - systemQuantity;

    if (difference !== 0 && !reason) {
      throw new Error(
        'سبب التسوية مطلوب عند وجود فرق بين العدد الفعلي وكمية النظام'
      );
    }

    // قيمة التسوية مختومة الآن: فائض منتهٍ صفر،
    // وغيره فرق × تكلفة الوحدة من تكلفة علبة الدفعة.
    const lotExpired = db.prepare(
      "SELECT date(?) < date('now', 'localtime') AS expired"
    ).get(lot.expiry_date).expired === 1;
    const lotZeroQty = difference < 0
      ? zeroValueQuantity(lot.source_batch_id, lot.id)
      : 0;
    const adjustmentValueCents =
      difference > 0 && lotExpired
        ? 0
        : difference < 0
          ? -Math.round(
              Math.max(0, -difference - lotZeroQty) *
                lot.box_cost_cents / lot.strips_total
            )
          : Math.round(
              difference * lot.box_cost_cents / lot.strips_total
            );

    const countResult = db.prepare(`
      INSERT INTO inventory_counts (
        medicine_id,
        batch_id,
        counted_quantity,
        system_quantity,
        difference,
        reason,
        opened_id,
        unit,
        adjustment_value_cents
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      lot.medicine_id,
      lot.source_batch_id,
      data.countedQuantity,
      systemQuantity,
      difference,
      reason || null,
      lot.id,
      lot.tablets_per_strip ? 2 : 1,
      adjustmentValueCents
    );

    const outAfter = lot.strips_total - data.countedQuantity;
    const costOutAfter = lot.box_cost_cents <= 50000000
      ? Math.floor(
          (2 * outAfter * lot.box_cost_cents + lot.strips_total) /
            (2 * lot.strips_total)
        )
      : Math.round(
          outAfter * lot.box_cost_cents / lot.strips_total
        );

    const update = db.prepare(`
      UPDATE opened_stock
      SET strips_remaining = ?, cost_out_cents = ?
      WHERE id = ?
    `).run(data.countedQuantity, costOutAfter, lot.id);

    if (update.changes !== 1) {
      throw new Error('تعذر تحديث كمية الرصيد المفتوح');
    }

    const countId = Number(countResult.lastInsertRowid);

    stampCreatedBy('inventory_counts', countId);

    logAudit(
      'inventory_adjust',
      'inventory_counts',
      countId,
      'جرد رصيد مفتوح #' + lot.id + ' (تشغيلة #' +
        lot.source_batch_id + ' ' + lot.batch_number +
        ') للدواء ' + lot.medicine_name +
        ': نظام ' + systemQuantity +
        ' ' + lotUnitName + ' / فعلي ' + data.countedQuantity +
        ' / فرق ' + difference +
        (reason ? ' / السبب: ' + reason : '')
    );
    return {
      success: true,
      countId,
      medicineName: lot.medicine_name,
      systemQuantity,
      countedQuantity: data.countedQuantity,
      difference,
      unit: 'strip'
    };
  });

  return applyCount();
}

ipcMain.handle('inventory:adjust', (event, data) => {
  requirePermission('inventory:adjust');
  assertWritable();

  // البيع بالشريط: حمولة تحمل openedId تعني
  // جرد دفعة رصيد مفتوح (كمياتها بالشرائط) لا جرد تشغيلة.
  if (data && data.openedId !== undefined && data.openedId !== null) {
    if (
      !Number.isInteger(data.openedId) ||
      data.openedId < 1 ||
      !Number.isInteger(data.countedQuantity) ||
      data.countedQuantity < 0
    ) {
      throw new Error('بيانات الجرد غير صحيحة');
    }

    return applyOpenedStockCount(data);
  }

  if (
    !data ||
    !Number.isInteger(data.batchId) ||
    data.batchId < 1 ||
    !Number.isInteger(data.countedQuantity) ||
    data.countedQuantity < 0
  ) {
    throw new Error('بيانات الجرد غير صحيحة');
  }

  const reason = typeof data.reason === 'string'
    ? data.reason.trim()
    : '';

  const applyCount = db.transaction(() => {
    const batch = db.prepare(`
      SELECT
        b.*,
        m.name AS medicine_name
      FROM batches b
      JOIN medicines m ON m.id = b.medicine_id
      WHERE b.id = ?
    `).get(data.batchId);

    if (!batch) {
      throw new Error('التشغيلة غير موجودة');
    }

    const systemQuantity = batch.quantity;

    // سقف جرد مع استثناء النزول من رصيد قديم فوقه.
    if (data.countedQuantity > 1000000 &&
        data.countedQuantity > systemQuantity) {
      throw new Error('كمية الجرد أكبر من الحد المعقول');
    }

    // سقف فيزيائي (2.19.21): لا علب شبحية فوق ما دخل
    // التشغيلة فعلًا — مشترى − مرتجع شراء − صافي مباع
    // − علب فُتحت للفرط، مع بقاء النزول/الثبات من رصيد
    // حالي أعلى مسموحًا فلا يُحبس تصحيح رصيد قديم.
    const physical = db.prepare(`
      SELECT
        (SELECT COALESCE(SUM(quantity), 0) FROM purchase_items
          WHERE batch_id = ?) AS purchased,
        (SELECT COALESCE(SUM(quantity), 0)
          FROM purchase_return_items WHERE batch_id = ?)
          AS purchase_returned,
        (SELECT COALESCE(SUM(quantity), 0)
          FROM sale_item_batches WHERE batch_id = ?) AS sold,
        (SELECT COALESCE(SUM(quantity), 0)
          FROM sale_return_item_batches WHERE batch_id = ?)
          AS sale_returned,
        (SELECT COUNT(*) FROM opened_stock
          WHERE source_batch_id = ?) AS opened_boxes
    `).get(batch.id, batch.id, batch.id, batch.id, batch.id);
    const physicalCap = physical.purchased -
      physical.purchase_returned -
      (physical.sold - physical.sale_returned) -
      physical.opened_boxes;

    if (data.countedQuantity > Math.max(systemQuantity, physicalCap)) {
      throw new Error(
        'العدد الفعلي (' + data.countedQuantity +
        ') أكبر مما يمكن أن يكون في هذه التشغيلة (' +
        Math.max(systemQuantity, physicalCap) +
        '): مشترى ' + physical.purchased +
        ' − مرتجع شراء ' + physical.purchase_returned +
        ' − صافي مباع ' +
        (physical.sold - physical.sale_returned) +
        ' − علب مفتوحة للفرط ' + physical.opened_boxes +
        '. راجع العدّ أو التشغيلة المختارة؛ ' +
        'علب البونص غير المفوترة تُدخل بفاتورة شراء أولًا'
      );
    }

    const difference = data.countedQuantity - systemQuantity;

    if (difference !== 0 && !reason) {
      throw new Error(
        'سبب التسوية مطلوب عند وجود فرق بين العدد الفعلي وكمية النظام'
      );
    }

    // قيمة التسوية مختومة الآن: فائض منتهٍ صفر فلا
    // ربح وهمي، وعجز المنتهي خسارة بسعر الشراء.
    const batchExpired = db.prepare(
      "SELECT date(?) < date('now', 'localtime') AS expired"
    ).get(batch.expiry_date).expired === 1;
    const batchZeroQty = difference < 0
      ? zeroValueQuantity(batch.id, null)
      : 0;
    const adjustmentValueCents =
      difference > 0 && batchExpired
        ? 0
        : difference < 0
          ? -Math.max(0, -difference - batchZeroQty) *
              Math.round(batch.purchase_price * 100)
          : difference * Math.round(batch.purchase_price * 100);

    const countResult = db.prepare(`
      INSERT INTO inventory_counts (
        medicine_id,
        batch_id,
        counted_quantity,
        system_quantity,
        difference,
        reason,
        adjustment_value_cents
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      batch.medicine_id,
      batch.id,
      data.countedQuantity,
      systemQuantity,
      difference,
      reason || null,
      adjustmentValueCents
    );

    const update = db.prepare(`
      UPDATE batches
      SET quantity = ?
      WHERE id = ?
    `).run(data.countedQuantity, batch.id);

    if (update.changes !== 1) {
      throw new Error('تعذر تحديث كمية التشغيلة');
    }

    const countId = Number(countResult.lastInsertRowid);

    stampCreatedBy('inventory_counts', countId);

    logAudit(
      'inventory_adjust',
      'inventory_counts',
      countId,
      'جرد تشغيلة #' + batch.id + ' ' + batch.batch_number +
        ' للدواء ' + batch.medicine_name +
        ': نظام ' + systemQuantity +
        ' / فعلي ' + data.countedQuantity +
        ' / فرق ' + difference +
        (reason ? ' / السبب: ' + reason : '')
    );
    return {
      success: true,
      countId: Number(countResult.lastInsertRowid),
      medicineName: batch.medicine_name,
      systemQuantity,
      countedQuantity: data.countedQuantity,
      difference
    };
  });

  return applyCount();
});

ipcMain.handle('inventory:getCounts', () => {
  requirePermission('inventory:adjust');

  return db.prepare(`
    SELECT
      ic.id,
      ic.medicine_id,
      m.name AS medicine_name,
      ic.batch_id,
      b.batch_number,
      b.expiry_date,
      ic.counted_quantity,
      ic.system_quantity,
      ic.difference,
      ic.reason,
      ic.opened_id,
      ic.unit,
      ic.adjustment_value_cents,
      ic.created_at,
      u.username AS created_by_name
    FROM inventory_counts ic
    JOIN medicines m ON m.id = ic.medicine_id
    JOIN batches b ON b.id = ic.batch_id
    LEFT JOIN users u ON u.id = ic.created_by
    ORDER BY ic.id DESC
    LIMIT 100
  `).all();
});

ipcMain.handle('inventory:getBatches', (event, options) => {
  requirePermission('inventory:adjust');

  // تصفية بالدواء خادميًا (2.19.21): قائمة كل الأدوية
  // مقصوصة عند 20000 فتختفي أدوية آخر الأبجدية صامتًا؛
  // اختيار دواء يجلب تشغيلاته كلها بلا قصّ. سعر الشراء
  // وتاريخ الإنشاء لتمييز صفوف متطابقة الرقم والصلاحية.
  const medicineId = options &&
    Number.isInteger(options.medicineId) &&
    options.medicineId >= 1
    ? options.medicineId
    : null;
  const limit = options &&
    Number.isInteger(options.limit) &&
    options.limit >= 1
    ? Math.min(options.limit, 1000)
    : null;

  // قائمة أدوية الجرد: كل دواء له تشغيلة أو رصيد
  // مفتوح، بلا قصّ وبلا أدوية دليل بلا مخزون.
  if (options && options.medicineList === true) {
    return db.prepare(`
      SELECT m.id AS medicine_id, m.name AS medicine_name
      FROM medicines m
      WHERE EXISTS (
        SELECT 1 FROM batches b WHERE b.medicine_id = m.id
      ) OR EXISTS (
        SELECT 1 FROM opened_stock o WHERE o.medicine_id = m.id
      )
      ORDER BY m.name ASC, m.id ASC
    `).all();
  }

  const rows = db.prepare(`
    SELECT
      b.id,
      b.medicine_id,
      m.name AS medicine_name,
      b.batch_number,
      b.quantity,
      b.expiry_date,
      b.purchase_price,
      b.created_at
    FROM batches b
    JOIN medicines m ON m.id = b.medicine_id
    ${medicineId ? 'WHERE b.medicine_id = ?' : ''}
    ORDER BY m.name ASC, date(b.expiry_date) ASC, b.id ASC
    ${medicineId ? '' : 'LIMIT ?'}
  `).all(...(medicineId ? [medicineId] : [limit || 20000]));

  return rows;
});

// دفعات الرصيد المفتوح: قائمة جرد الشرائط —
// كل دفعة فرط بمصدرها وصلاحيتها وشرائطها الكلية والمتبقية،
// بصلاحية الجرد نفسها (للمالك). الدفعات الفارغة تبقى ظاهرة
// حتى يمكن جردها إن وُجدت شرائطها فعليًا في الدرج.
ipcMain.handle('inventory:getOpened', (event, options) => {
  requirePermission('inventory:adjust');

  // تصفية بالدواء خادميًا كما في getBatches، وتكلفة
  // العلبة وتاريخ الفتح لتمييز دفعات متطابقة.
  const medicineId = options &&
    Number.isInteger(options.medicineId) &&
    options.medicineId >= 1
    ? options.medicineId
    : null;
  const limit = options &&
    Number.isInteger(options.limit) &&
    options.limit >= 1
    ? Math.min(options.limit, 1000)
    : null;

  return db.prepare(`
    SELECT
      o.id,
      o.medicine_id,
      m.name AS medicine_name,
      o.source_batch_id,
      b.batch_number,
      o.expiry_date,
      o.strips_total,
      o.strips_remaining,
      o.tablets_per_strip,
      o.box_cost_cents,
      o.created_at,
      m.strips_per_box,
      m.tablets_per_box
    FROM opened_stock o
    JOIN medicines m ON m.id = o.medicine_id
    JOIN batches b ON b.id = o.source_batch_id
    ${medicineId ? 'WHERE o.medicine_id = ?' : ''}
    ORDER BY m.name ASC, date(o.expiry_date) ASC, o.id ASC
    ${medicineId ? '' : 'LIMIT ?'}
  `).all(...(medicineId ? [medicineId] : [limit || 20000]));
});

// تعديل تشغيلة : رقم التشغيلة وتاريخ
// الصلاحية فقط — لا أسعار ولا كميات (الأسعار تاريخية في بنود
// الشراء، والكمية تُصحح بالجرد فقط). بصلاحية الجرد (المالك)،
// وبتحقق الصلاحية الصارم نفسه المستخدم في الشراء، وتدقيق
// بالقديم والجديد.
ipcMain.handle('batches:update', (event, data) => {
  requirePermission('inventory:adjust');
  assertWritable();

  if (
    !data ||
    !Number.isInteger(data.batchId) ||
    data.batchId < 1
  ) {
    throw new Error('بيانات تعديل التشغيلة غير صحيحة');
  }

  const batch = db.prepare(
    'SELECT * FROM batches WHERE id = ?'
  ).get(data.batchId);

  if (!batch) {
    throw new Error('التشغيلة غير موجودة');
  }

  let batchNumber = batch.batch_number;
  let expiryDate = batch.expiry_date;

  if (data.batchNumber !== undefined) {
    if (
      typeof data.batchNumber !== 'string' ||
      !data.batchNumber.trim()
    ) {
      throw new Error('رقم التشغيلة لا يمكن أن يكون فارغًا');
    }

    batchNumber = data.batchNumber.trim();
  }

  if (data.expiryDate !== undefined) {
    expiryDate = parseStrictExpiryDate(data.expiryDate);

    if (!expiryDate) {
      throw new Error(
        'تاريخ انتهاء الصلاحية غير صحيح أو أبعد من 10 سنوات؛ ' +
        'أدخل تاريخًا حقيقيًا بصيغة YYYY-MM-DD لا يتجاوز ' +
        '10 سنوات من اليوم'
      );
    }
  }

  if (
    batchNumber === batch.batch_number &&
    expiryDate === batch.expiry_date
  ) {
    return { success: true, unchanged: true };
  }

  // ذريًا مع مزامنة النسخ المنسوخة من الصلاحية: الدفعات المفتوحة
  // (FEFO يقرأها) وبنود الشراء (تظهر في التفاصيل والمرتجع)،
  // والتدقيق داخل نفس المعاملة فلا تغيير بلا أثر منسوب.
  db.transaction(() => {
    db.prepare(`
      UPDATE batches
      SET batch_number = ?, expiry_date = ?
      WHERE id = ?
    `).run(batchNumber, expiryDate, data.batchId);
    db.prepare(
      'UPDATE opened_stock SET expiry_date = ? WHERE source_batch_id = ?'
    ).run(expiryDate, data.batchId);
    db.prepare(
      'UPDATE purchase_items SET expiry_date = ? WHERE batch_id = ?'
    ).run(expiryDate, data.batchId);
    logAudit(
      'batch_update',
      'batches',
      data.batchId,
      'تعديل تشغيلة: الرقم «' + batch.batch_number + '» ← «' +
        batchNumber + '»، الصلاحية ' + batch.expiry_date + ' ← ' +
        expiryDate
    );
  })();

  return { success: true };
});

ipcMain.handle('treasury:getSummary', () => {
  requirePermission('treasury:view');

  const totals = db.prepare(`
    SELECT
      COALESCE(SUM(
        CASE WHEN direction = 'in' THEN amount ELSE 0 END
      ), 0) AS total_in,

      COALESCE(SUM(
        CASE WHEN direction = 'out' THEN amount ELSE 0 END
      ), 0) AS total_out,

      COUNT(*) AS transactions_count

    FROM cashbox_transactions
  `).get();

  const today = db.prepare(`
    SELECT
      COALESCE(SUM(
        CASE WHEN direction = 'in' THEN amount ELSE 0 END
      ), 0) AS today_in,

      COALESCE(SUM(
        CASE WHEN direction = 'out' THEN amount ELSE 0 END
      ), 0) AS today_out

    FROM cashbox_transactions
    WHERE date(created_at, 'localtime') =
          date('now', 'localtime')
  `).get();

  // كل المخرجات مقربة لخانتين .
  const round2 = (value) => Math.round(value * 100) / 100;

  // الرصيد الحالي متوقع سلسلة الدرج الآن كالرئيسية، لا
  // مجموع الحركات التاريخي الذي يبقي العجوزات المسوّاة
  // رصيدًا وهميًا. داخل/خارج الكلي يبقيان تاريخيين كما هما.
  const treasuryNowCeil = new Date(
    Math.ceil(Date.now() / 1000) * 1000
  ).toISOString();
  const treasuryChain = shiftChainContext(
    treasuryNowCeil, treasuryNowCeil, { forSettlement: true }
  );

  return {
    balance: treasuryChain.expected_cents / 100,
    total_in: round2(totals.total_in),
    total_out: round2(totals.total_out),
    today_in: round2(today.today_in),
    today_out: round2(today.today_out),
    today_balance: round2(today.today_in - today.today_out),
    transactions_count: totals.transactions_count
  };
});

ipcMain.handle('treasury:getTransactions', (event, limit) => {
  requirePermission('treasury:view');

  let effectiveLimit = 100;

  if (limit !== undefined && limit !== null) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error('حد عدد الحركات غير صحيح');
    }

    effectiveLimit = Math.min(limit, 200);
  }

  // اسم المنفّذ يرافق كل حركة
  // كانت حركات الدرج بلا اسم من نفّذها
  // فلا تُنسب حركة لمسؤولها؛ created_by مختوم أصلًا على كل
  // صف، والآن يُربط باسم صاحبه للعرض (حركات ما قبل الختم
  // تبقى بلا اسم كما هي).
  return db.prepare(`
    SELECT
      ct.id,
      ct.direction,
      ct.source,
      ct.reference_id,
      ct.amount,
      ct.notes,
      ct.created_at,
      ct.created_by,
      COALESCE(u.display_name, u.username) AS actor_name
    FROM cashbox_transactions ct
    LEFT JOIN users u ON u.id = ct.created_by
    ORDER BY ct.id DESC
    LIMIT ?
  `).all(effectiveLimit).map((row) => ({
    ...row,
    source_label: cashboxSourceLabel(row.source)
  }));
});

ipcMain.handle('treasury:addManual', (event, data) => {
  const treasuryActor = requirePermission('treasury:manual');
  assertWritable();

  // أكثر من خانتين عشريتين يُرفض ولا يُقرَّب صامتًا
  // (جزء المحاسبين 4)؛ التقريب بعده لغبار الفاصلة فقط.
  if (data && Number.isFinite(data.amount)) {
    assertTwoDecimals(data.amount, 'مبلغ حركة الخزينة');
  }
  const amount = data && Number.isFinite(data.amount)
    ? Math.round(data.amount * 100) / 100
    : NaN;

  if (
    !data ||
    (data.direction !== 'in' && data.direction !== 'out') ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    typeof data.notes !== 'string' ||
    !data.notes.trim()
  ) {
    throw new Error('بيانات حركة الخزينة غير صحيحة: الاتجاه والمبلغ والبيان مطلوبة');
  }

  // سقف المبلغ المعقول نفسه كما في المصروفات والأسعار.
  if (amount > 1e9) {
    throw new Error('المبلغ أكبر من الحد المعقول (مليار)');
  }

  if (data.notes.trim().length > 500) {
    throw new Error('بيان حركة الخزينة أطول من اللازم (500 حرف كحد أقصى)');
  }

  const addManual = db.transaction(() => {
    const result = insertCashbox.run(
      data.direction, 'manual', null, amount, data.notes.trim()
    );
    const id = Number(result.lastInsertRowid);
    stampCreatedBy('cashbox_transactions', id);
    logAudit(
      'treasury_manual', 'cashbox_transactions', id,
      'حركة خزينة يدوية ' +
        (data.direction === 'in' ? 'قبض' : 'صرف') +
        ' بمبلغ ' + amount + ': ' + data.notes.trim()
    );
    return id;
  });

  return runWithDurableAttemptKey(
    'treasury-manual', treasuryActor, data,
    () => ({ success: true, id: addManual() })
  );
});

// ===== المرحلة 6هـ: العملاء والبيع الآجل وكشوف الحساب =====
// رصيد العميل المستحق يُشتق دائمًا ولا يُخزَّن في أي عمود:
// مجموع deferred_amount لفواتيره
// − مجموع مدفوعاته (customer_payments)
// − أرصدة مرتجعاته: نصيب الآجل من مرتجعات كل فاتورة يُحسب
// تراكميًا على مستوى الفاتورة :
// ROUND(إجمالي total_refund لمرتجعات الفاتورة ×
// deferred_amount / صافي الفاتورة) — فإرجاع الفاتورة كاملة
// يخصم آجلها كله بالضبط دون كسور تقريب متراكمة، وsales:return
// يقسم استرداد كل مرتجع بنفس الصيغة التراكمية بين نقد الدرج
// وتخفيض الدين، فتتطابق كل الأرقام من مصدر واحد دون جدول
// وسيط.
// الصلاحيات: customers:view للمالك والورديات (العرض والإضافة
// وتسجيل الدفعات — التحصيل عمل كاونتر)، وcustomers:manage
// للمالك فقط (التعديل والحذف).

// أعمار الديون لكل دين على حدة
// المالك: «نخليه يظهر كل دين من امتي لنفس
// العميل، يبقا كله ميبقاش على أول دين»): كان رصيد العميل
// كله يُصنَّف بعمر أقدم فاتورة آجلة عنده، فدين جديد فوق
// دين قديم يظهر كله قديمًا. الآن كل دين غير مسدد يُصنَّف
// بتاريخ فاتورته هو: تخفيض مرتجع الفاتورة (deferred_credit
// المخزون) ينقص دين فاتورته نفسها أولًا لأنه أثرها هي،
// ودفعات العميل تسدد الأقدم أولًا (FIFO) عبر المتبقي،
// وباقي كل فاتورة يحتفظ بتاريخها الأصلي ويقع في خانته
// (حالي حتى 30 يوم / أكثر من 30 / أكثر من 60 — نفس حدود
// التصنيف القديم). الحساب كله بقروش صحيحة، ومجموع
// المتبقي يساوي رصيد العميل المستحق بالضبط متى كان
// موجبًا، لأن مكوناته هي مكونات صيغة الرصيد نفسها
// (آجل الفواتير − الدفعات − تخفيضات المرتجعات) موزعة لا
// مُعاد حسابها من مصدر آخر.
function allocateCustomerOpenDebts(
  debts, paymentsCents, creditsBySaleId, nowMs
) {
  let poolCents = Math.max(0, Math.round(paymentsCents || 0));

  const remainders = (debts || []).map(debt => {
    const deferredCents = Math.max(
      0, Math.round(Number(debt.deferred_cents) || 0)
    );
    const creditCents = Math.max(
      0,
      Math.round(Number(creditsBySaleId[debt.sale_id]) || 0)
    );

    // تخفيض مرتجع الفاتورة لا يتجاوز آجلها في أي بيانات
    // سليمة (نصيب تراكمي من صافيها)؛ وأي فائض شاذ يدخل
    // مجمع التسديد حتى يبقى المجموع مطابقًا للرصيد دائمًا.
    if (creditCents > deferredCents) {
      poolCents += creditCents - deferredCents;
    }

    return {
      sale_id: debt.sale_id,
      created_at: debt.created_at,
      remainder_cents: deferredCents -
        Math.min(creditCents, deferredCents)
    };
  });

  // الدفعات تسدد الأقدم أولًا: القائمة مرتبة بتاريخ
  // الفاتورة تصاعديًا من المستدعي.
  for (const item of remainders) {
    if (poolCents <= 0) {
      break;
    }

    const settled = Math.min(poolCents, item.remainder_cents);
    item.remainder_cents -= settled;
    poolCents -= settled;
  }

  const bucketsCents = { current: 0, over30: 0, over60: 0 };
  const openDebts = [];
  let openTotalCents = 0;

  for (const item of remainders) {
    if (item.remainder_cents <= 0) {
      continue;
    }

    const createdMs = Date.parse(
      String(item.created_at).replace(' ', 'T') + 'Z'
    );
    const ageDaysFloat = Number.isNaN(createdMs)
      ? 0
      : (nowMs - createdMs) / 86400000;
    const bucket = ageDaysFloat > 60
      ? 'over60'
      : ageDaysFloat > 30
        ? 'over30'
        : 'current';

    bucketsCents[bucket] += item.remainder_cents;
    openTotalCents += item.remainder_cents;
    openDebts.push({
      sale_id: item.sale_id,
      created_at: item.created_at,
      amount_cents: item.remainder_cents,
      age_days: Math.max(0, Math.floor(ageDaysFloat)),
      bucket
    });
  }

  return { openDebts, bucketsCents, openTotalCents };
}

ipcMain.handle('customers:getAll', () => {
  requireAnyPermission([
    'customers:view', 'customers:manage', 'sales:create'
  ]);

  // الإصدار 2.6.0 : العمود الأخير oldest_debt_at هو
  // تاريخ أقدم فاتورة آجلة للعميل. (التعليق هنا لا داخل نص
  // الاستعلام: بطاريات الاختبار تستخرج نص الاستعلام حرفيًا
  // بعد طيّ المسافات.) الإصدار 2.7.0: خانات أعمار الديون
  // لكل دين على حدة تُرفق بالصفوف بعد الاستعلام نفسه دون
  // تغييره (allocateCustomerOpenDebts)، والواجهة تعرض أقدم
  // دين مفتوح فعلًا لا أقدم فاتورة آجلة تاريخيًا.
  const customers = db.prepare(`
    SELECT
      c.id,
      c.name,
      c.phone,
      c.notes,
      c.created_at,

      ROUND(COALESCE(deferred.total_deferred, 0), 2)
        AS total_deferred,
      ROUND(COALESCE(payments.total_paid, 0), 2)
        AS total_paid,
      ROUND(COALESCE(credits.return_credits, 0), 2)
        AS return_credits,
      ROUND(MAX(0,
        COALESCE(deferred.total_deferred, 0)
        - COALESCE(payments.total_paid, 0)
        - COALESCE(credits.return_credits, 0)
      ), 2) AS balance,

      (SELECT MIN(s2.created_at)
       FROM sales s2
       WHERE s2.customer_id = c.id
         AND s2.deferred_amount > 0) AS oldest_debt_at

    FROM customers c

    LEFT JOIN (
      SELECT customer_id, SUM(deferred_amount) AS total_deferred
      FROM sales
      WHERE customer_id IS NOT NULL
      GROUP BY customer_id
    ) deferred ON deferred.customer_id = c.id

    LEFT JOIN (
      SELECT customer_id, SUM(amount) AS total_paid
      FROM customer_payments
      GROUP BY customer_id
    ) payments ON payments.customer_id = c.id

    LEFT JOIN (
      SELECT
        s.customer_id AS customer_id,
        SUM(sr.deferred_credit) AS return_credits
      FROM sale_returns sr
      JOIN sales s ON s.id = sr.sale_id
      WHERE s.customer_id IS NOT NULL
      GROUP BY s.customer_id
    ) credits ON credits.customer_id = c.id

    ORDER BY c.name ASC
    LIMIT 20000
  `).all();

  // خانات أعمار الديون لكل عميل: ثلاث
  // قراءات مجمعة واحدة لكل العملاء (فواتير آجلة، دفعات،
  // تخفيضات مرتجعات لكل فاتورة) ثم تخصيص FIFO في الذاكرة
  // بقروش صحيحة — لا استعلام لكل عميل على حدة.
  const debtRows = db.prepare(`
    SELECT customer_id, id AS sale_id, deferred_amount, created_at
    FROM sales
    WHERE customer_id IS NOT NULL AND deferred_amount > 0
    ORDER BY customer_id ASC, created_at ASC, id ASC
  `).all();

  const paymentRows = db.prepare(`
    SELECT customer_id, SUM(amount) AS total_paid
    FROM customer_payments
    GROUP BY customer_id
  `).all();

  const creditRows = db.prepare(`
    SELECT s.customer_id AS customer_id, sr.sale_id AS sale_id,
           SUM(sr.deferred_credit) AS credit
    FROM sale_returns sr
    JOIN sales s ON s.id = sr.sale_id
    WHERE s.customer_id IS NOT NULL
    GROUP BY s.customer_id, sr.sale_id
  `).all();

  const debtsByCustomer = new Map();
  for (const row of debtRows) {
    if (!debtsByCustomer.has(row.customer_id)) {
      debtsByCustomer.set(row.customer_id, []);
    }
    debtsByCustomer.get(row.customer_id).push({
      sale_id: row.sale_id,
      created_at: row.created_at,
      deferred_cents: Math.round(row.deferred_amount * 100)
    });
  }

  const paymentsByCustomer = new Map(
    paymentRows.map(row => [
      row.customer_id,
      Math.round((row.total_paid || 0) * 100)
    ])
  );

  const creditsByCustomer = new Map();
  for (const row of creditRows) {
    if (!creditsByCustomer.has(row.customer_id)) {
      creditsByCustomer.set(row.customer_id, {});
    }
    creditsByCustomer.get(row.customer_id)[row.sale_id] =
      Math.round((row.credit || 0) * 100);
  }

  const nowMs = Date.now();

  for (const customer of customers) {
    const allocation = allocateCustomerOpenDebts(
      debtsByCustomer.get(customer.id) || [],
      paymentsByCustomer.get(customer.id) || 0,
      creditsByCustomer.get(customer.id) || {},
      nowMs
    );

    customer.aging_current =
      allocation.bucketsCents.current / 100;
    customer.aging_over30 =
      allocation.bucketsCents.over30 / 100;
    customer.aging_over60 =
      allocation.bucketsCents.over60 / 100;
    customer.open_debts_count = allocation.openDebts.length;
    customer.oldest_open_debt_at =
      allocation.openDebts.length > 0
        ? allocation.openDebts[0].created_at
        : null;
  }

  return customers;
});

// توحيد رقم التليفون للمقارنة بين العملاء: أرقام فقط، والصيغ
// المختلفة لنفس الرقم المصري (01... / ‎+20... / ‎0020...) ترجع
// لصيغة دولية واحدة حتى لا يفلت التكرار بتغيير طريقة الكتابة.
function normalizePhoneForCompare(rawPhone) {
  // الأرقام العربية المشرقية والمغربية تُحوَّل للاتينية أولًا
  // رقم مكتوب
  // بلوحة عربية (٠١٠…) كان يُفرَّغ كله بحارس \D فيضيع كشف
  // التكرار والمطابقة.
  const digits = String(rawPhone || '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6F0))
    .replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0020')) return digits.slice(2);
  if (digits.startsWith('20') && digits.length === 12) return digits;
  if (digits.startsWith('0')) return '20' + digits.slice(1);
  if (digits.startsWith('1') && digits.length === 10) return '20' + digits;
  return digits;
}

function normalizeCustomerNameForCompare(rawName) {
  return String(rawName || '').trim().replace(/\s+/g, ' ');
}

// منع تسجيل نفس العميل مرتين: نفس رقم
// التليفون بأي صيغة كتابة يعني نفس العميل، ونفس الاسم من غير
// تليفون على الجانبين يعني نفس البيانات حرفيًا. التكرار بيشقّ
// حساب الآجل على سجلين ويلخبط كشوف الحساب والمطالبات، فيُرفض
// من المعالج نفسه وليس من الواجهة فقط. يرجع سجل العميل الموجود
// أو null.
function findDuplicateCustomer(name, phone, excludeId) {
  const wantedName = normalizeCustomerNameForCompare(name);
  const wantedPhone = normalizePhoneForCompare(phone);

  // ترشيح SQL أولًا
  // حتى هذا الإصدار كانت الدالة تحمل جدول العملاء
  // كله في الذاكرة وتطبّع كل رقم في كل إضافة/تعديل عميل —
  // عمل ينمو مع قاعدة العملاء في عملية كاونتر متكررة.
  // الآن يُرشَّح المرشحون بعمود phone_normalized المفهرس
  // (يُكتب عند الإضافة والتعديل ويُستكمل للقديم عند بدء
  // التشغيل)، ويبقى منطق المطابقة نفسه حرفيًا: تطابق الرقم
  // المطبّع، أو تطابق الاسم حين لا رقم على الجانبين.
  if (wantedPhone) {
    const row = excludeId
      ? db.prepare(
          'SELECT id, name, phone FROM customers ' +
          'WHERE phone_normalized = ? AND id <> ? LIMIT 1'
        ).get(wantedPhone, excludeId)
      : db.prepare(
          'SELECT id, name, phone FROM customers ' +
          'WHERE phone_normalized = ? LIMIT 1'
        ).get(wantedPhone);

    return row || null;
  }

  const phonelessRows = db.prepare(
    "SELECT id, name, phone FROM customers " +
    "WHERE phone_normalized IS NULL OR phone_normalized = ''"
  ).all();

  for (const row of phonelessRows) {
    if (excludeId && Number(row.id) === Number(excludeId)) continue;
    if (normalizeCustomerNameForCompare(row.name) === wantedName) {
      return row;
    }
  }
  return null;
}

function duplicateCustomerError(duplicate, phone) {
  return normalizePhoneForCompare(phone)
    ? 'رقم التليفون ده مسجل بالفعل لعميل موجود: «' + duplicate.name +
      '» — استخدم العميل الموجود بدل تسجيل نسخة تانية بنفس البيانات'
    : 'العميل «' + duplicate.name +
      '» مسجل بالفعل بنفس الاسم ومن غير رقم تليفون';
}

ipcMain.handle('customers:add', (event, data) => {
  requirePermission('customers:view');
  assertWritable();

  const name = data && typeof data.name === 'string'
    ? data.name.trim()
    : '';
  const phone = data && typeof data.phone === 'string'
    ? data.phone.trim() || null
    : null;
  const notes = data && typeof data.notes === 'string'
    ? data.notes.trim() || null
    : null;

  if (!name) {
    throw new Error('اسم العميل مطلوب');
  }

  // أسقف أطوال الحقول النصية .
  if (name.length > 200 || (phone && phone.length > 50) ||
      (notes && notes.length > 500)) {
    throw new Error(
      'بيانات العميل أطول من اللازم: الاسم 200 حرف، ' +
      'والتليفون 50، والملاحظات 500 كحد أقصى'
    );
  }

  const duplicateOnAdd = findDuplicateCustomer(name, phone, null);
  if (duplicateOnAdd) {
    throw new Error(duplicateCustomerError(duplicateOnAdd, phone));
  }

  const customerId = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO customers (name, phone, notes)
      VALUES (?, ?, ?)
    `).run(name, phone, notes);

    const createdId = Number(result.lastInsertRowid);

    db.prepare(
      'UPDATE customers SET phone_normalized = ? WHERE id = ?'
    ).run(normalizePhoneForCompare(phone) || null, createdId);

    stampCreatedBy('customers', createdId);

    logAudit(
      'customer_add',
      'customers',
      createdId,
      'إضافة عميل: ' + name
    );

    return createdId;
  })();

  return { success: true, id: customerId };
});

ipcMain.handle('customers:update', (event, data) => {
  requirePermission('customers:manage');
  assertWritable();

  const name = data && typeof data.name === 'string'
    ? data.name.trim()
    : '';
  const phone = data && typeof data.phone === 'string'
    ? data.phone.trim() || null
    : null;
  const notes = data && typeof data.notes === 'string'
    ? data.notes.trim() || null
    : null;

  if (
    !data ||
    !Number.isInteger(data.id) ||
    data.id < 1 ||
    !name
  ) {
    throw new Error('بيانات العميل غير صحيحة: الاسم مطلوب');
  }

  // أسقف أطوال الحقول النصية .
  if (name.length > 200 || (phone && phone.length > 50) ||
      (notes && notes.length > 500)) {
    throw new Error(
      'بيانات العميل أطول من اللازم: الاسم 200 حرف، ' +
      'والتليفون 50، والملاحظات 500 كحد أقصى'
    );
  }

  const existing = db.prepare(
    'SELECT id FROM customers WHERE id = ?'
  ).get(data.id);

  if (!existing) {
    throw new Error('العميل غير موجود');
  }

  const duplicateOnUpdate = findDuplicateCustomer(name, phone, data.id);
  if (duplicateOnUpdate) {
    throw new Error(duplicateCustomerError(duplicateOnUpdate, phone));
  }

  db.transaction(() => {
    db.prepare(`
      UPDATE customers
      SET name = ?, phone = ?, notes = ?
      WHERE id = ?
    `).run(name, phone, notes, data.id);

    db.prepare(
      'UPDATE customers SET phone_normalized = ? WHERE id = ?'
    ).run(normalizePhoneForCompare(phone) || null, data.id);

    logAudit(
      'customer_update',
      'customers',
      data.id,
      'تعديل بيانات عميل: ' + name
    );
  })();

  return { success: true };
});

ipcMain.handle('customers:delete', (event, id) => {
  requirePermission('customers:manage');
  assertWritable();

  if (!Number.isInteger(id) || id < 1) {
    throw new Error('رقم العميل غير صحيح');
  }

  const customer = db.prepare(
    'SELECT id, name FROM customers WHERE id = ?'
  ).get(id);

  if (!customer) {
    throw new Error('العميل غير موجود');
  }

  // عميل له فواتير أو دفعات له تاريخ مالي لا يُمحى؛ حذفه يكسر
  // كشوف الحساب والروابط المحاسبية، فيُرفض تمامًا.
  const salesCount = db.prepare(
    'SELECT COUNT(*) AS count FROM sales WHERE customer_id = ?'
  ).get(id).count;

  const paymentsCount = db.prepare(
    'SELECT COUNT(*) AS count FROM customer_payments WHERE customer_id = ?'
  ).get(id).count;

  if (salesCount > 0 || paymentsCount > 0) {
    throw new Error(
      'لا يمكن حذف عميل له فواتير أو دفعات مسجلة'
    );
  }

  db.transaction(() => {
    db.prepare('DELETE FROM customers WHERE id = ?').run(id);

    logAudit(
      'customer_delete',
      'customers',
      id,
      'حذف عميل: ' + customer.name
    );
  })();

  return { success: true };
});


// فائض مرتجع البيع فوق دين العميل لكل مرتجع: نصيب الآجل
// التراكمي من قيمة المرتجع (نفس صيغة تقسيم المرتجع وقت
// إنشائه، بالقروش الصحيحة) مطروحًا منه ما خُفّض به الدين
// فعلًا (deferred_credit المخزون). الباقي هو ما صُرف للعميل
// فعلًا بوسيلة excess_refund_method (والقديم قبل العمود كان
// كاشًا). يُستخدم في كشف العميل وحارس حذف الدفعة حتى يقرأ
// السطحان الرقم نفسه من مصدر واحد. الصفوف مرتبة
// sale_id ثم id من المستدعي.
function saleReturnExcessById(rows) {
  const excessById = new Map();
  const stateBySale = new Map();

  for (const row of rows || []) {
    const state = stateBySale.get(row.sale_id) || { refundedCents: 0 };
    const netCents = Math.round((Number(row.sale_total) || 0) * 100);
    const deferredCents = Math.round(
      (Number(row.sale_deferred) || 0) * 100
    );
    const refundCents = Math.round(
      (Number(row.total_refund) || 0) * 100
    );
    const shareCumulative = (cumCents) => {
      if (netCents <= 0 || deferredCents <= 0 || cumCents <= 0) {
        return 0;
      }
      if (netCents <= 50000000) {
        return Math.floor(
          (2 * cumCents * deferredCents + netCents) /
            (2 * netCents)
        );
      }
      return Math.round(cumCents * deferredCents / netCents);
    };
    const deferredGrossCents =
      shareCumulative(state.refundedCents + refundCents) -
      shareCumulative(state.refundedCents);
    const creditCents = Math.round(
      (Number(row.deferred_credit) || 0) * 100
    );
    const excessCents = Math.max(
      0, deferredGrossCents - creditCents
    );

    excessById.set(row.id, {
      excess_cents: excessCents,
      excess_refund: excessCents / 100,
      excess_refund_method: excessCents > 0
        ? (row.excess_refund_method || 'cash')
        : null
    });
    state.refundedCents += refundCents;
    stateBySale.set(row.sale_id, state);
  }

  return excessById;
}

ipcMain.handle('customers:getStatement', (event, data) => {
  requireAnyPermission(['customers:view', 'customers:manage']);

  const customerId = data && Number.isInteger(data.customerId)
    ? data.customerId
    : null;

  if (customerId === null || customerId < 1) {
    throw new Error('رقم العميل غير صحيح');
  }

  const customer = db.prepare(`
    SELECT id, name, phone, notes, created_at
    FROM customers
    WHERE id = ?
  `).get(customerId);

  if (!customer) {
    throw new Error('العميل غير موجود');
  }

  const sales = db.prepare(`
    SELECT id, total, discount, paid_cash, paid_card,
           deferred_amount, created_at
    FROM sales
    WHERE customer_id = ?
    ORDER BY created_at ASC, id ASC
  `).all(customerId);

  const payments = db.prepare(`
    SELECT id, amount, notes, created_at, created_by,
           payment_method
    FROM customer_payments
    WHERE customer_id = ?
    ORDER BY created_at ASC, id ASC
  `).all(customerId);

  const returns = db.prepare(`
    SELECT
      sr.id,
      sr.sale_id,
      sr.total_refund,
      sr.deferred_credit,
      sr.excess_refund_method,
      sr.created_at,
      s.total AS sale_total,
      s.deferred_amount AS sale_deferred

    FROM sale_returns sr
    JOIN sales s ON s.id = sr.sale_id
    WHERE s.customer_id = ?
    ORDER BY sr.id ASC
  `).all(customerId);

  // نصيب الآجل من كل مرتجع مقروء من عمود deferred_credit
  // المخزون وقت الإرجاع نفسه : كان
  // يُشتق هنا بصيغة تراكمية، فأي اختلاف بين الاشتقاق وما حدث
  // فعلًا وقت المرتجع (كسداد الدين قبله وتحويل الفائض نقدًا)
  // كان يحرّف الكشف. الترحيل الرجعي في database.js ملأ الصفوف
  // القديمة بالصيغة التراكمية نفسها فلا يتغير كشف قديم.

  // دمج الحركات الثلاث في خط زمني واحد برصيد جارٍ: الفاتورة
  // ترفع الرصيد بآجلها فقط، والدفعة تخفضه، والمرتجع يخفضه
  // بجزئه الآجل. عند تساوي الطابع الزمني (نفس الثانية) يأتي
  // البيع قبل المرتجع قبل الدفعة ثم الأقدم رقمًا.
  const entries = [];

  for (const sale of sales) {
    entries.push({
      type: 'sale',
      id: sale.id,
      created_at: sale.created_at,
      total: sale.total,
      deferred: sale.deferred_amount,
      amount: sale.deferred_amount
    });
  }

  const excessByReturnId = saleReturnExcessById(returns);

  for (const saleReturn of returns) {
    const excess = excessByReturnId.get(saleReturn.id) || {
      excess_refund: 0, excess_refund_method: null
    };
    entries.push({
      type: 'return',
      id: saleReturn.id,
      sale_id: saleReturn.sale_id,
      created_at: saleReturn.created_at,
      total_refund: saleReturn.total_refund,
      deferred_credit: saleReturn.deferred_credit,
      // الفائض المصروف فعلًا ووسيلته: رقم مسجل لازم يظهر
      // على ورقة العميل لا يختفي خلف تخفيض الدين وحده.
      excess_refund: excess.excess_refund,
      excess_refund_method: excess.excess_refund_method,
      amount: saleReturn.deferred_credit
    });
  }

  for (const payment of payments) {
    entries.push({
      type: 'payment',
      id: payment.id,
      created_at: payment.created_at,
      amount: payment.amount,
      notes: payment.notes,
      created_by: payment.created_by,
      // وسيلة السداد في الكشف؛ القديم كاش.
      payment_method: payment.payment_method || 'cash'
    });
  }

  const typeRank = { sale: 0, return: 1, payment: 2 };

  entries.sort((a, b) => {
    if (a.created_at !== b.created_at) {
      return a.created_at < b.created_at ? -1 : 1;
    }

    if (typeRank[a.type] !== typeRank[b.type]) {
      return typeRank[a.type] - typeRank[b.type];
    }

    return a.id - b.id;
  });

  let balance = 0;

  for (const entry of entries) {
    const delta = entry.type === 'sale'
      ? entry.amount
      : -entry.amount;

    // الرصيد المعروض لا ينزل تحت الصفر أبدًا:
    // العميل لا يكون له رصيد عند الصيدلية. القصّ للعرض
    // فقط، والحساب الجاري بلا قصّ حتى لا يأكل القصّ جزءًا
    // من تخفيض دين أو دفعة في ترتيب زمني متداخل فيختلف
    // رصيد الكشف عن مجموع الحركات.
    balance = Math.round((balance + delta) * 100) / 100;
    entry.balance_after = Math.max(0, balance);
  }

  const totalDeferred = sales.reduce(
    (sum, sale) => sum + sale.deferred_amount, 0
  );
  const totalPaid = payments.reduce(
    (sum, payment) => sum + payment.amount, 0
  );
  const totalReturnCredits = returns.reduce(
    (sum, saleReturn) => sum + saleReturn.deferred_credit, 0
  );

  // حد عرض الكشف
  // كشف عميل قديم كان يُبنى ويُرسل كاملًا عند كل
  // عرض/طباعة مهما كبر. الأرصدة والإجماليات بالأعلى محسوبة
  // من التاريخ الكامل دائمًا، والمعروض هو أحدث entriesLimit
  // حركة فقط (رصيد كل حركة مختوم عليها قبل القص فلا يتغير
  // أي رقم)، مع علم الواجهة بالقص لتنبيه المستخدم.
  let entriesLimit = data && Number(data.limit);

  if (!Number.isInteger(entriesLimit) || entriesLimit < 1) {
    entriesLimit = 1000;
  }

  if (entriesLimit > 5000) {
    entriesLimit = 5000;
  }

  const entriesTotal = entries.length;
  const shownEntries = entriesTotal > entriesLimit
    ? entries.slice(entriesTotal - entriesLimit)
    : entries;

  // الديون المفتوحة واحدًا واحدًا: كل دين
  // غير مسدد برقم فاتورته وتاريخها ومتبقيه وعمره، بتخصيص
  // FIFO نفسه الذي يبني خانات أعمار شاشة العملاء — فمجموع
  // المتبقي هنا يساوي رصيد الكشف متى كان موجبًا.
  const creditsBySaleId = {};
  for (const saleReturn of returns) {
    creditsBySaleId[saleReturn.sale_id] =
      (creditsBySaleId[saleReturn.sale_id] || 0) +
      Math.round((saleReturn.deferred_credit || 0) * 100);
  }

  const allocation = allocateCustomerOpenDebts(
    sales
      .filter(sale => sale.deferred_amount > 0)
      .map(sale => ({
        sale_id: sale.id,
        created_at: sale.created_at,
        deferred_cents: Math.round(sale.deferred_amount * 100)
      })),
    Math.round(totalPaid * 100),
    creditsBySaleId,
    Date.now()
  );

  return {
    customer,
    entries: shownEntries,
    entries_total: entriesTotal,
    entries_truncated: entriesTotal > entriesLimit,
    balance: Math.max(0, balance),
    open_debts: allocation.openDebts.map(debt => ({
      sale_id: debt.sale_id,
      created_at: debt.created_at,
      amount: debt.amount_cents / 100,
      age_days: debt.age_days,
      bucket: debt.bucket
    })),
    aging: {
      current: allocation.bucketsCents.current / 100,
      over30: allocation.bucketsCents.over30 / 100,
      over60: allocation.bucketsCents.over60 / 100
    },
    totals: {
      total_deferred: Math.round(totalDeferred * 100) / 100,
      total_paid: Math.round(totalPaid * 100) / 100,
      return_credits: Math.round(totalReturnCredits * 100) / 100
    }
  };
});

// وسائل دفع سداد الآجل: نفس وسائل فاتورة
// البيع. غياب الوسيلة من الطلب يعني كاش (سلوك ما قبل هذا
// الإصدار حرفيًا)، وقيمة غريبة تُرفض بدل أن تُفسَّر بصمت
// فتروح الفلوس لمكان غلط.
const CUSTOMER_PAYMENT_METHOD_LABELS = {
  cash: 'كاش',
  card: 'فيزا/كارت',
  wallet: 'محفظة إلكترونية',
  instapay: 'إنستا باي'
};

ipcMain.handle('customers:recordPayment', (event, data) => {
  const paymentActor = requirePermission('customers:view');
  assertWritable();

  const paymentAttempt = beginAttempt(
    'customer_payment', paymentActor, data
  );
  if (paymentAttempt && paymentAttempt.previousResult) {
    return paymentAttempt.previousResult;
  }

  if (
    !data ||
    !Number.isInteger(data.customerId) ||
    data.customerId < 1 ||
    typeof data.amount !== 'number' ||
    !Number.isFinite(data.amount) ||
    data.amount <= 0
  ) {
    throw new Error(
      'بيانات الدفعة غير صحيحة: العميل والمبلغ (أكبر من صفر) مطلوبان'
    );
  }

  assertTwoDecimals(data.amount, 'مبلغ دفعة العميل');

  const amount = Math.round(data.amount * 100) / 100;

  if (amount <= 0) {
    throw new Error(
      'بيانات الدفعة غير صحيحة: العميل والمبلغ (أكبر من صفر) مطلوبان'
    );
  }

  // سقف المبلغ المعقول نفسه كما في المصروفات والأسعار.
  if (amount > 1e9) {
    throw new Error('المبلغ أكبر من الحد المعقول (مليار)');
  }

  if (
    data.notes !== undefined && data.notes !== null &&
    typeof data.notes !== 'string'
  ) {
    throw new Error('ملاحظات الدفعة يجب أن تكون نصًا');
  }

  const notes = typeof data.notes === 'string'
    ? data.notes.trim() || null
    : null;

  if (notes && notes.length > 500) {
    throw new Error('ملاحظات الدفعة أطول من اللازم (500 حرف كحد أقصى)');
  }

  const paymentMethod =
    data.paymentMethod === undefined ||
    data.paymentMethod === null ||
    data.paymentMethod === ''
      ? 'cash'
      : data.paymentMethod;

  if (!isPaymentMethod(paymentMethod)) {
    throw new Error(
      'وسيلة دفع الدفعة غير صحيحة؛ اختر كاش أو فيزا/كارت ' +
      'أو محفظة إلكترونية أو إنستا باي'
    );
  }

  const recordPayment = db.transaction(() => {
    const customer = db.prepare(
      'SELECT id, name FROM customers WHERE id = ?'
    ).get(data.customerId);

    if (!customer) {
      throw new Error('العميل غير موجود');
    }

    // رفض كامل لسداد يتجاوز رصيد العميل (قرار المالك
    // صفر زيادة لا يمر بتأكيد ولا يصنع رصيدًا
    // دائنًا؛ السداد لا يزيد أبدًا عما على العميل فعلًا.
    // الرصيد = آجل الفواتير − الدفعات − أرصدة مرتجعات
    // الآجل، بالقروش الصحيحة داخل نفس المعاملة.
    const balanceRow = db.prepare(`
      SELECT
        COALESCE((
          SELECT SUM(ROUND(deferred_amount * 100))
          FROM sales WHERE customer_id = ?
        ), 0)
        - COALESCE((
          SELECT SUM(ROUND(amount * 100))
          FROM customer_payments WHERE customer_id = ?
        ), 0)
        - COALESCE((
          SELECT SUM(ROUND(sr.deferred_credit * 100))
          FROM sale_returns sr
          JOIN sales s ON s.id = sr.sale_id
          WHERE s.customer_id = ?
        ), 0) AS balance_cents
    `).get(data.customerId, data.customerId, data.customerId);
    const balanceCents = Math.max(
      0, Math.round(Number(balanceRow.balance_cents) || 0)
    );
    const amountCents = Math.round(amount * 100);

    if (amountCents > balanceCents) {
      throw new Error(
        'مبلغ السداد ' + amount.toFixed(2) +
        ' جنيه أكبر من رصيد العميل ' + customer.name +
        ' المستحق ' + (balanceCents / 100).toFixed(2) +
        ' جنيه؛ لا يمكن سداد أكثر مما على العميل'
      );
    }

    const result = db.prepare(`
      INSERT INTO customer_payments
        (customer_id, amount, notes, payment_method)
      VALUES (?, ?, ?, ?)
    `).run(data.customerId, amount, notes, paymentMethod);

    const paymentId = Number(result.lastInsertRowid);

    stampCreatedBy('customer_payments', paymentId);

    // الكاش وحده نقد يدخل الدرج فعليًا فيُسجَّل واردًا في
    // الخزينة داخل نفس المعاملة، بنوع مستقل يميزه عن نقد
    // المبيعات. غير النقدي (فيزا/محفظة/إنستا باي) لا يلمس
    // الدرج أبدًا: سداد العميل من بيته
    // بمحفظة كان يرفع الدرج المتوقع بمبلغ لم يدخله فيصنع
    // عجزًا وهميًا عند التقفيل؛ مكانه الصحيح سطر تسوية
    // وسيلته في ملخص الوردية. رصيد العميل ينقص بالمبلغ
    // كاملًا أيًا كانت الوسيلة — الدين سُدّد فعلًا.
    if (paymentMethod === 'cash') {
      recordCashbox('in', 'customer_payment', paymentId, amount);
    }

    logAudit(
      'customer_payment',
      'customer_payments',
      paymentId,
      'دفعة آجل من العميل ' + customer.name +
        ' بمبلغ ' + amount +
        ' بوسيلة دفع: ' +
        paymentMethodLabel(
          CUSTOMER_PAYMENT_METHOD_LABELS, paymentMethod
        )
    );

    return { success: true, id: paymentId, paymentMethod };
  });

  return executeDurableAttempt(
    paymentAttempt, () => recordPayment()
  );
});

// حذف دفعة عميل : للمالك فقط. حذف صف
// الدفعة وحده كان سيترك نقدها داخل رصيد الخزينة كأنه ما زال
// موجودًا، لذلك يُعكَس التحصيل بحركة خزينة خارجة بنفس النوع
// والمبلغ داخل نفس المعاملة، ويُسجَّل الحذف في سجل التدقيق —
// فيعود رصيد العميل ورصيد الدرج معًا إلى ما قبل الدفعة بالضبط.
ipcMain.handle('customers:deletePayment', (event, data) => {
  // صلاحية الحذف
  // صاحب صلاحية إدارة العملاء يحذف أي دفعة (بقيد
  // سبب الأيام السابقة بالأسفل)، وحساب الوردية يستطيع حذف
  // دفعته هو المسجلة اليوم فقط — تصحيح خطأ إدخال لحظي في
  // ورديته دون انتظار المالك، ودفعات غيره أو الأيام
  // السابقة تبقى للمالك. الفحص الفعلي داخل المعاملة بعد
  // جلب الدفعة (صاحبها ويومها من القاعدة لا من الطلب).
  // سحب صلاحية العملاء يسري فورًا: بلا customers:view أو
  // customers:manage لا حذف ولو لدفعته هو بتاعة النهاردة.
  const actor = requireAnyPermission([
    'customers:view', 'customers:manage'
  ]);
  assertWritable();

  if (
    !data ||
    !Number.isInteger(data.paymentId) ||
    data.paymentId < 1
  ) {
    throw new Error('رقم الدفعة غير صحيح');
  }

  if (
    data.reason !== undefined &&
    data.reason !== null &&
    typeof data.reason !== 'string'
  ) {
    throw new Error('سبب حذف الدفعة يجب أن يكون نصًا');
  }
  const deleteReason = typeof data.reason === 'string'
    ? data.reason.trim()
    : '';
  if (!deleteReason) {
    throw new Error(
      'اكتب سبب الحذف أولًا ليُحفظ مع العملية في سجل العمليات'
    );
  }
  if (deleteReason.length > 500) {
    throw new Error('سبب حذف الدفعة أطول من اللازم (500 حرف كحد أقصى)');
  }

  const deletePayment = db.transaction(() => {
    const payment = db.prepare(`
      SELECT
        p.id, p.customer_id, p.amount, p.created_by, p.created_at,
        p.payment_method,
        c.name AS customer_name
      FROM customer_payments p
      JOIN customers c ON c.id = p.customer_id
      WHERE p.id = ?
    `).get(data.paymentId);

    if (!payment) {
      throw new Error('الدفعة غير موجودة');
    }

    // قيد زمني/سببي على حذف الدفعات
    // كان الحذف متاحًا لأي دفعة مهما
    // قَدُمت وبلا سبب يفسّر عكس تحصيل قديم. الآن دفعة اليوم
    // تُحذف كما هي (خطأ إدخال لحظي)، ودفعة يوم سابق لا
    // تُحذف إلا بسبب مكتوب يُحفظ في تدقيق الحذف.
    const dayRow = db.prepare(`
      SELECT
        date('now', 'localtime') AS today,
        date(?, 'localtime') AS payment_day
    `).get(payment.created_at);

    // حد الوردية: بلا صلاحية إدارة
    // العملاء، الحذف مسموح لدفعة سجّلها الحاذف نفسه اليوم
    // فقط؛ أي دفعة أخرى تُرفض مهما كان السبب المكتوب.
    if (!hasPermission(actor, 'customers:manage')) {
      const ownToday =
        Number(payment.created_by) === Number(actor.id) &&
        dayRow &&
        dayRow.payment_day === dayRow.today;

      if (!ownToday) {
        throw new Error(
          'حساب الوردية يقدر يحذف دفعته هو بتاعة النهاردة بس؛ ' +
          'أي دفعة تانية حذفها من صلاحيات المالك'
        );
      }
    }


    // حارس مرتجع الفائض اللاحق: آجل 500 سُدد ثم رُجع
    // البضاعة فخرج الفائض 500 للعميل. حذف الدفعة بعدها
    // كان يحيي المستحق 500 ويعكس كاشًا وهميًا رغم أن
    // العميل أخذ فائضه فعلًا. أي مرتجع فائض بعد هذه
    // الدفعة (بترتيب سجل العمليات، وبالطابع الزمني عند
    // غيابه) يمنع الحذف؛ التصحيح يكون بحركة جديدة
    // مدققة لا بمحو الدفعة التي بُني عليها الرد.
    const customerReturns = db.prepare(`
      SELECT
        sr.id, sr.sale_id, sr.total_refund,
        sr.deferred_credit, sr.excess_refund_method,
        sr.created_at,
        s.total AS sale_total,
        s.deferred_amount AS sale_deferred
      FROM sale_returns sr
      JOIN sales s ON s.id = sr.sale_id
      WHERE s.customer_id = ?
      ORDER BY sr.sale_id ASC, sr.id ASC
    `).all(payment.customer_id);
    const excessById = saleReturnExcessById(customerReturns);
    const paymentAudit = db.prepare(`
      SELECT MAX(id) AS id FROM audit_log
      WHERE action = 'customer_payment'
        AND entity = 'customer_payments'
        AND entity_id = ?
    `).get(payment.id);

    for (const customerReturn of customerReturns) {
      const excess = excessById.get(customerReturn.id);
      if (!excess || excess.excess_cents <= 0) continue;

      const returnAudit = db.prepare(`
        SELECT MAX(id) AS id FROM audit_log
        WHERE action = 'sale_return'
          AND entity = 'sale_returns'
          AND entity_id = ?
      `).get(customerReturn.id);
      const later = paymentAudit && paymentAudit.id &&
          returnAudit && returnAudit.id
        ? returnAudit.id > paymentAudit.id
        : customerReturn.created_at >= payment.created_at;

      if (later) {
        throw new Error(
          'لا يمكن حذف هذه الدفعة لأن بعدها مرتجعًا رُدّ فيه ' +
          'فائض ' + excess.excess_refund.toFixed(2) +
          ' جنيه للعميل؛ حذفها هيرجّع دينًا اتسدد واترد ' +
          'فائضه. صحّح بحركة جديدة مسجلة بدل حذف الدفعة'
        );
      }
    }

    db.prepare(
      'DELETE FROM customer_payments WHERE id = ?'
    ).run(payment.id);

    // حركة العكس تُختم بجامع الدفعة الأصلي
    // النهائية) لا بالحاذف: ملخص وردية الجامع كان يبقى موجبًا
    // بمبلغ لم يعد في الدرج بعد الحذف. سجل التدقيق يبقى باسم
    // الحاذف (المالك) لأنه فعله هو. والعكس للكاش وحده
    // بنفس قاعدة الإنشاء: دفعة غير نقدية لم
    // تدخل الخزينة أصلًا فحذفها لا يخرج منها شيئًا، وغيابها
    // من سطر تسوية وسيلتها بعد الحذف تلقائي لأن السطر يُجمع
    // من صفوف الدفعات نفسها.
    const paymentMethod = payment.payment_method || 'cash';

    if (paymentMethod === 'cash') {
      recordCashbox(
        'out',
        'customer_payment',
        payment.id,
        payment.amount,
        'عكس تحصيل محذوف من العميل ' + payment.customer_name,
        payment.created_by
      );
    }

    logAudit(
      'customer_payment_delete',
      'customer_payments',
      payment.id,
      'حذف دفعة عميل ' + payment.customer_name +
        ' بمبلغ ' + payment.amount +
        ' بوسيلة دفع: ' +
        paymentMethodLabel(
          CUSTOMER_PAYMENT_METHOD_LABELS, paymentMethod
        ) +
        (paymentMethod === 'cash'
          ? ' (عُكست حركتها في الخزينة)'
          : ' (غير نقدية — لم تمس الخزينة)') +
        ' — السبب: ' + deleteReason
    );

    return { success: true, id: payment.id };
  });

  return deletePayment();
});

// ===== طلبات العملاء (الإصدار 1.6.0): دفتر طلبات الأدوية الناقصة =====
// عميل يسأل عن دواء غير متوفر فيُسجَّل طلبه هنا (اسم ورقم وصنف)،
// وعند وصول الصنف في فاتورة شراء يُنبَّه الكاشير بالطالبين (انظر
// pendingRequestAlerts عند purchases:complete). الصلاحيات على
// نمط العملاء: العرض والإضافة وتغيير الحالة عمل كاونتر
// (requests:view للمالك والورديات)، والحذف النهائي للمالك فقط
// (requests:manage). مؤشر التوفر الحي في القائمة يُشتق بنفس
// تعريف مخزون medicines:getAll (مجموع التشغيلات غير المنتهية
// ذات الكمية الموجبة) حتى لا تختلف الشاشتان في معنى «متوفر».
ipcMain.handle('requests:list', (event, data) => {
  requireAnyPermission(['requests:view', 'requests:manage']);

  const status = data && typeof data.status === 'string'
    ? data.status
    : 'all';

  if (!['all', 'pending', 'fulfilled', 'cancelled'].includes(status)) {
    throw new Error('حالة الطلبات المطلوبة غير صحيحة');
  }

  const search = data && typeof data.search === 'string'
    ? data.search.trim().slice(0, 200)
    : '';

  const conditions = [];
  const params = [];

  if (status !== 'all') {
    conditions.push('cr.status = ?');
    params.push(status);
  }

  if (search) {
    conditions.push(
      '(cr.customer_name LIKE ? OR cr.medicine_name LIKE ? ' +
      'OR cr.phone LIKE ?)'
    );
    params.push('%' + search + '%', '%' + search + '%', '%' + search + '%');
  }

  const where = conditions.length
    ? 'WHERE ' + conditions.join(' AND ')
    : '';

  const rows = db.prepare(`
    SELECT
      cr.id,
      cr.customer_name,
      cr.phone,
      cr.medicine_id,
      cr.medicine_name,
      cr.quantity,
      cr.notes,
      cr.status,
      cr.created_at,
      cr.fulfilled_at,
      creator.display_name AS created_by_name,
      fulfiller.display_name AS fulfilled_by_name,

      CASE WHEN cr.medicine_id IS NULL THEN NULL ELSE
        COALESCE((
          SELECT SUM(b.quantity)
          FROM batches b
          WHERE b.medicine_id = cr.medicine_id
            AND b.quantity > 0
            AND date(b.expiry_date) >= date('now', 'localtime')
        ), 0)
      END AS available_quantity

    FROM customer_requests cr
    LEFT JOIN users creator ON creator.id = cr.created_by
    LEFT JOIN users fulfiller ON fulfiller.id = cr.fulfilled_by
    ${where}
    ORDER BY
      CASE cr.status WHEN 'pending' THEN 0 ELSE 1 END,
      cr.created_at DESC,
      cr.id DESC
    LIMIT 500
  `).all(...params);
  // سقف 500 طلب في العرض: القائمة
  // كانت بلا حد فتنمو بلا سقف مع تراكم الطلبات المتممة
  // والملغاة؛ الأحدث والمعلّقة أولًا بالترتيب نفسه فلا يضيع
  // عمليًا شيء من شاشة العمل اليومي.

  // البيع بالشريط: لدواء معرّف الشرائط يُقاس
  // التوفر بالشرائط — علب صالحة × شرائطها + رصيد مفتوح صالح —
  // ويُرفق strips_per_box بالصف حتى تعرض الواجهة العدد
  // متقسمًا (علب + شرائط)؛ لغيره يبقى available_quantity عدد
  // العلب كما كان دائمًا.
  const medicineIds = [
    ...new Set(
      rows
        .map(row => row.medicine_id)
        .filter(id => id !== null && id !== undefined)
    )
  ];

  if (medicineIds.length > 0) {
    const placeholders = medicineIds.map(() => '?').join(', ');
    const stripRows = db.prepare(`
      SELECT
        m.id,
        m.strips_per_box,
        m.tablets_per_box,
        COALESCE((
          SELECT SUM(o.strips_remaining)
          FROM opened_stock o
          WHERE o.medicine_id = m.id
            AND o.strips_remaining > 0
            AND o.tablets_per_strip IS NULL
            AND date(o.expiry_date) >= date('now', 'localtime')
        ), 0) AS opened_quantity,
        COALESCE((
          SELECT SUM(o.strips_remaining)
          FROM opened_stock o
          WHERE o.medicine_id = m.id
            AND o.strips_remaining > 0
            AND o.tablets_per_strip IS NOT NULL
            AND date(o.expiry_date) >= date('now', 'localtime')
        ), 0) AS opened_tablets_quantity
      FROM medicines m
      WHERE m.id IN (${placeholders})
    `).all(...medicineIds);

    const stripById = new Map(
      stripRows.map(row => [row.id, row])
    );

    for (const row of rows) {
      const info = row.medicine_id !== null
        ? stripById.get(row.medicine_id)
        : undefined;

      row.strips_per_box = info ? info.strips_per_box : null;
      row.tablets_per_box = info ? info.tablets_per_box : null;

      if (info && info.tablets_per_box) {
        // توفر دواء البرشامات يُقاس بالبرشامات
        row.available_quantity =
          row.available_quantity * info.tablets_per_box +
          info.opened_tablets_quantity;
      } else if (info && info.strips_per_box) {
        row.available_quantity =
          row.available_quantity * info.strips_per_box +
          info.opened_quantity;
      }
    }
  }

  return rows;
});

ipcMain.handle('requests:add', (event, data) => {
  const requestActor = requirePermission('requests:view');
  assertWritable();

  const requestAttempt = beginAttempt(
    'customer-request-add', requestActor, data
  );
  if (requestAttempt && requestAttempt.previousResult) {
    return requestAttempt.previousResult;
  }

  const customerName = data && typeof data.customerName === 'string'
    ? data.customerName.trim()
    : '';

  if (!customerName) {
    throw new Error('اسم العميل مطلوب');
  }

  if (customerName.length > 100) {
    throw new Error('اسم العميل أطول من اللازم (100 حرف كحد أقصى)');
  }

  const phone = data && typeof data.phone === 'string'
    ? data.phone.trim() || null
    : null;

  if (phone && phone.length > 30) {
    throw new Error('رقم التليفون أطول من اللازم (30 حرفًا كحد أقصى)');
  }

  const notes = data && typeof data.notes === 'string'
    ? data.notes.trim() || null
    : null;

  if (notes && notes.length > 500) {
    throw new Error('الملاحظات أطول من اللازم (500 حرف كحد أقصى)');
  }

  const quantity = data && data.quantity !== undefined
    ? data.quantity
    : 1;

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000000) {
    throw new Error('كمية الطلب غير صحيحة (عدد صحيح من 1 إلى 1000000)');
  }

  // الصنف: إما دواء من الكتالوج (يُخزَّن اسمه لقطةً وقت الطلب)
  // أو اسم حر لصنف غير موجود بالكتالوج أصلًا — أحدهما إلزامي.
  let medicineId = null;
  let medicineName = '';

  if (
    data &&
    data.medicineId !== undefined &&
    data.medicineId !== null &&
    data.medicineId !== ''
  ) {
    if (!Number.isInteger(data.medicineId) || data.medicineId < 1) {
      throw new Error('رقم الدواء غير صحيح');
    }

    const medicine = db.prepare(
      'SELECT id, name FROM medicines WHERE id = ?'
    ).get(data.medicineId);

    if (!medicine) {
      throw new Error('الدواء غير موجود في الكتالوج');
    }

    medicineId = medicine.id;
    medicineName = medicine.name;
  } else {
    medicineName = data && typeof data.medicineName === 'string'
      ? data.medicineName.trim()
      : '';

    if (!medicineName) {
      throw new Error('اختر الدواء من الكتالوج أو اكتب اسمه');
    }

    if (medicineName.length > 200) {
      throw new Error('اسم الدواء أطول من اللازم (200 حرف كحد أقصى)');
    }
  }

  const addRequest = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO customer_requests (
        customer_name, phone, medicine_id, medicine_name,
        quantity, notes, status
      )
      VALUES (?, ?, ?, ?, ?, ?, 'pending')
    `).run(
      customerName, phone, medicineId, medicineName,
      quantity, notes
    );

    const createdId = Number(result.lastInsertRowid);

    stampCreatedBy('customer_requests', createdId);

    logAudit(
      'customer_request_add',
      'customer_requests',
      createdId,
      'طلب عميل: ' + customerName + ' — ' + medicineName +
        ' (كمية ' + quantity + ')'
    );

    return createdId;
  });

  return executeDurableAttempt(requestAttempt, () => ({
    success: true, id: addRequest()
  }));
});

ipcMain.handle('requests:setStatus', (event, data) => {
  const user = requirePermission('requests:view');
  assertWritable();

  if (
    !data ||
    !Number.isInteger(data.id) ||
    data.id < 1 ||
    !['fulfilled', 'cancelled'].includes(data.status)
  ) {
    throw new Error(
      'بيانات تغيير حالة الطلب غير صحيحة (الإتمام أو الإلغاء فقط)'
    );
  }

  const request = db.prepare(`
    SELECT id, customer_name, medicine_name, status
    FROM customer_requests WHERE id = ?
  `).get(data.id);

  if (!request) {
    throw new Error('الطلب غير موجود');
  }

  if (request.status !== 'pending') {
    throw new Error('هذا الطلب منتهٍ بالفعل ولا يمكن تغيير حالته');
  }

  db.transaction(() => {
    if (data.status === 'fulfilled') {
      db.prepare(`
        UPDATE customer_requests
        SET status = 'fulfilled',
            fulfilled_by = ?,
            fulfilled_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(user.id, data.id);
    } else {
      db.prepare(`
        UPDATE customer_requests
        SET status = 'cancelled'
        WHERE id = ?
      `).run(data.id);
    }

    logAudit(
      data.status === 'fulfilled'
        ? 'customer_request_fulfill'
        : 'customer_request_cancel',
      'customer_requests',
      data.id,
      (data.status === 'fulfilled'
        ? 'إتمام طلب عميل: '
        : 'إلغاء طلب عميل: ') +
        request.customer_name + ' — ' + request.medicine_name
    );
  })();

  return { success: true };
});

ipcMain.handle('requests:delete', (event, id) => {
  requirePermission('requests:manage');
  assertWritable();

  if (!Number.isInteger(id) || id < 1) {
    throw new Error('رقم الطلب غير صحيح');
  }

  const request = db.prepare(`
    SELECT id, customer_name, medicine_name
    FROM customer_requests WHERE id = ?
  `).get(id);

  if (!request) {
    throw new Error('الطلب غير موجود');
  }

  db.transaction(() => {
    db.prepare(
      'DELETE FROM customer_requests WHERE id = ?'
    ).run(id);

    logAudit(
      'customer_request_delete',
      'customer_requests',
      id,
      'حذف طلب عميل: ' + request.customer_name +
        ' — ' + request.medicine_name
    );
  })();

  return { success: true };
});

// ===== دفتر ملاحظات الورديات (الإصدار 2.7.0) =====
// نوته حرة لتسليم الورديات بقرار المالك: الكل
// يكتب ويقرأ، و«تم» تخفي الملاحظة من القائمة المفتوحة
// وتبقيها محفوظة باسم من أنجزها ووقته (المالك يعرض
// المنجزة متى شاء)، والحذف متاح في أي وقت. الإنجاز
// والحذف لصاحب الملاحظة أو المالك كما وافق المالك على
// الصورة المعروضة، والحذف نفسه يُدوَّن في سجل التدقيق
// (من حذف ملاحظة من ومتى ونصها) فلا تختفي ملاحظة بلا أثر.
// لا صلاحيات جديدة: تسجيل الدخول يكفي، والقيود بالداخل.
ipcMain.handle('notes:list', (event, data) => {
  const actor = requireLogin();

  const includeDone = Boolean(data && data.includeDone);

  // المنجزة يعرضها المالك فقط (سجل متابعة)؛ القائمة
  // المفتوحة للكل. طلب غير المالك للمنجزة يُتجاهل بهدوء
  // ويرى المفتوحة كما هي.
  const showDone = includeDone && actor.role === 'owner';

  const rows = db.prepare(`
    SELECT
      id, text, created_by, author_name, created_at,
      done_by, done_by_name, done_at
    FROM shift_notes
    ${showDone ? '' : 'WHERE done_at IS NULL'}
    ORDER BY
      CASE WHEN done_at IS NULL THEN 0 ELSE 1 END,
      created_at DESC,
      id DESC
    LIMIT 500
  `).all();

  const openCount = db.prepare(`
    SELECT COUNT(*) AS count
    FROM shift_notes
    WHERE done_at IS NULL
  `).get().count;

  return { notes: rows, open_count: openCount };
});

ipcMain.handle('notes:add', (event, data) => {
  const actor = requireLogin();
  assertWritable();

  const noteAttempt = beginAttempt(
    'shift-note-add', actor, data
  );
  if (noteAttempt && noteAttempt.previousResult) {
    return noteAttempt.previousResult;
  }

  const text = data && typeof data.text === 'string'
    ? data.text.trim()
    : '';

  if (!text) {
    throw new Error('اكتب نص الملاحظة أولًا');
  }

  if (text.length > 1000) {
    throw new Error('الملاحظة أطول من اللازم (1000 حرف كحد أقصى)');
  }

  const addNote = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO shift_notes (text, created_by, author_name)
      VALUES (?, ?, ?)
    `).run(
      text,
      actor.id,
      actor.display_name || actor.username
    );

    const createdId = Number(result.lastInsertRowid);

    logAudit(
      'shift_note_add',
      'shift_notes',
      createdId,
      'ملاحظة وردية جديدة: ' + text
    );

    return createdId;
  });

  return executeDurableAttempt(noteAttempt, () => ({
    success: true, id: addNote()
  }));
});

ipcMain.handle('notes:setDone', (event, data) => {
  const actor = requireLogin();
  assertWritable();

  if (!data || !Number.isInteger(data.id) || data.id < 1) {
    throw new Error('رقم الملاحظة غير صحيح');
  }

  const note = db.prepare(`
    SELECT id, text, created_by, author_name, done_at
    FROM shift_notes WHERE id = ?
  `).get(data.id);

  if (!note) {
    throw new Error('الملاحظة غير موجودة');
  }

  if (note.done_at) {
    throw new Error('الملاحظة دي منجزة بالفعل');
  }

  if (
    actor.role !== 'owner' &&
    Number(note.created_by) !== Number(actor.id)
  ) {
    throw new Error(
      'إنجاز الملاحظة لصاحبها أو المالك بس'
    );
  }

  db.transaction(() => {
    db.prepare(`
      UPDATE shift_notes
      SET done_by = ?, done_by_name = ?,
          done_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      actor.id,
      actor.display_name || actor.username,
      data.id
    );

    logAudit(
      'shift_note_done',
      'shift_notes',
      data.id,
      'إنجاز ملاحظة وردية لصاحبها ' +
        (note.author_name || 'غير معروف') + ': ' + note.text
    );
  })();

  return { success: true };
});

ipcMain.handle('notes:delete', (event, id) => {
  const actor = requireLogin();
  assertWritable();

  if (!Number.isInteger(id) || id < 1) {
    throw new Error('رقم الملاحظة غير صحيح');
  }

  const note = db.prepare(`
    SELECT id, text, created_by, author_name, done_at
    FROM shift_notes WHERE id = ?
  `).get(id);

  if (!note) {
    throw new Error('الملاحظة غير موجودة');
  }

  if (
    actor.role !== 'owner' &&
    Number(note.created_by) !== Number(actor.id)
  ) {
    throw new Error(
      'حذف الملاحظة لصاحبها أو المالك بس'
    );
  }

  db.transaction(() => {
  db.prepare('DELETE FROM shift_notes WHERE id = ?').run(id);

  // الحذف مُدوَّن بنص الملاحظة وصاحبها (طلب المالك
  // الحذف متاح في أي وقت، لكن لا شيء يختفي
  // من غير أثر يقرأه المالك في سجل العمليات.
  logAudit(
    'shift_note_delete',
    'shift_notes',
    id,
    'حذف ملاحظة وردية لصاحبها ' +
      (note.author_name || 'غير معروف') + ': ' + note.text
  );
  })();

  return { success: true };
});

// ثوابت النسخ الاحتياطي وDatabase معرّفة قبل app.whenReady
// أعلى الملف: مسار استرجاع الطوارئ والتعافي من استعادة منقطعة
// يعملان في أول whenReady قبل فتح القاعدة، فلو بقيت التهيئة هنا
// لوقع المساران في TDZ ورفضا نسخة سليمة لحظة تلف القاعدة.

function backupsDir() {
  const dir = path.join(app.getPath('userData'), 'backups');

  fs.mkdirSync(dir, { recursive: true });

  return dir;
}

// طابع زمني محلي بصيغة YYYYMMDD-HHmmss لأسماء ملفات النسخ.
function backupTimestamp(date) {
  const d = date || new Date();
  const pad = (n) => String(n).padStart(2, '0');

  return (
    d.getFullYear() +
    pad(d.getMonth() + 1) +
    pad(d.getDate()) +
    '-' +
    pad(d.getHours()) +
    pad(d.getMinutes()) +
    pad(d.getSeconds())
  );
}

// فحص ملف قاعدة بيانات قائم على القرص دون لمس الاتصال الحالي:
// يفتحه للقراءة فقط ويعيد نتيجة فحص السلامة والجداول الموجودة
// والمفقودة من الجداول الأساسية وأعداد صفوفها وإصدار المخطط.
// يرمي خطأ إن لم يكن الملف قاعدة SQLite قابلة للفتح أصلًا.
function inspectDatabaseFile(filePath) {
  let other = null;

  try {
    other = new Database(filePath, {
      readonly: true,
      fileMustExist: true
    });

    // كاش صفحات 64MB كما في database.js: فحص السلامة الكامل
    // نفسه بلا إضعاف، بلا إعادة قراءة الصفحات من القرص مرارًا.
    other.pragma('cache_size = -65536');

    const integrity = other.pragma('integrity_check', {
      simple: true
    });

    const tables = other
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table'"
      )
      .all()
      .map((row) => row.name);

    // كائنات غير متوقعة: قاعدة النظام لا تنشئ أي Triggers أو Views
    // أبدًا؛ وجود أي منها يعني أن الملف عُبث به (Trigger خبيث قد
    // يعمل بصمت بعد الاستعادة مع أول عملية) فيجب رفضه.
    const suspiciousObjects = other
      .prepare(
        "SELECT type, name FROM sqlite_master " +
        "WHERE type IN ('trigger', 'view')"
      )
      .all();

    const counts = {};

    for (const table of BACKUP_CORE_TABLES) {
      if (tables.includes(table)) {
        counts[table] = other
          .prepare('SELECT COUNT(*) AS c FROM ' + table)
          .get().c;
      }
    }

    // فحوص إضافية : أعمدة حرجة، وسلامة
    // العلاقات الخارجية، ووجود مالك نشط واحد على الأقل — قاعدة
    // بلا مالك نشط لا يمكن تسجيل الدخول إليها بعد الاستعادة
    // فتصبح البيانات محبوسة، لذلك تُرفض من هنا.
    const missingColumns = [];

    for (const [table, required] of
      Object.entries(BACKUP_REQUIRED_COLUMNS)) {
      if (!tables.includes(table)) {
        continue;
      }

      const present = other
        .prepare('PRAGMA table_info(' + table + ')')
        .all()
        .map((column) => column.name);

      for (const column of required) {
        if (!present.includes(column)) {
          missingColumns.push(table + '.' + column);
        }
      }
    }

    const foreignKeyIssues =
      other.pragma('foreign_key_check').length;

    let hasActiveOwner = false;

    if (
      tables.includes('users') &&
      !missingColumns.some((entry) => entry.startsWith('users.'))
    ) {
      const userColumns = other
        .prepare('PRAGMA table_info(users)')
        .all()
        .map((column) => column.name);

      if (
        userColumns.includes('role') &&
        userColumns.includes('is_active')
      ) {
        hasActiveOwner = other.prepare(`
          SELECT COUNT(*) AS c
          FROM users
          WHERE role = 'owner' AND is_active = 1
        `).get().c > 0;
      }
    }

    // هوية ملف الاستعادة لعرضها قبل الاستبدال:
    // اسم الصيدلية وآخر نشاط مسجل، حتى لا تُستعاد نسخة
    // قديمة أو نسخة صيدلية أخرى بالغلط.
    let pharmacyName = '';
    if (tables.includes('settings')) {
      const settingColumns = other
        .prepare('PRAGMA table_info(settings)')
        .all()
        .map((column) => column.name);
      if (settingColumns.includes('key') &&
          settingColumns.includes('value')) {
        const nameRow = other.prepare(
          "SELECT value FROM settings WHERE key = 'pharmacy_name'"
        ).get();
        pharmacyName = nameRow ? String(nameRow.value || '') : '';
      }
    }

    let isTrainingDb = false;
    if (tables.includes('settings')) {
      const cols = other.prepare('PRAGMA table_info(settings)')
        .all().map((c) => c.name);
      if (cols.includes('key') && cols.includes('value')) {
        const mark = other.prepare(
          "SELECT value FROM settings WHERE key = 'is_training_db'"
        ).get();
        isTrainingDb = !!(mark && String(mark.value) === '1');
      }
    }
    let latestActivityAt = null;
    for (const table of ['sales', 'purchases', 'audit_log']) {
      if (!tables.includes(table)) continue;
      const columns = other
        .prepare('PRAGMA table_info(' + table + ')')
        .all()
        .map((column) => column.name);
      if (!columns.includes('created_at')) continue;
      const row = other.prepare(
        'SELECT MAX(created_at) AS latest FROM ' + table
      ).get();
      if (row && row.latest &&
          (!latestActivityAt || row.latest > latestActivityAt)) {
        latestActivityAt = row.latest;
      }
    }

    return {
      integrity,
      pharmacyName,
      latestActivityAt,
      tables,
      missing: BACKUP_CORE_TABLES.filter(
        (table) => !tables.includes(table)
      ),
      missingForRestore: RESTORE_REQUIRED_TABLES.filter(
        (table) => !tables.includes(table)
      ),
      hasUsersTable: tables.includes('users'),
      missingColumns,
      foreignKeyIssues,
      hasActiveOwner,
      isTrainingDb,
      suspicious: suspiciousObjects,
      counts,
      userVersion: other.pragma('user_version', { simple: true })
    };
  } finally {
    if (other) {
      other.close();
    }
  }
}

// بوابة قبول واحدة لملف الاستعادة في المسارين العادي والطوارئ:
// لا مسار أخف عند تلف القاعدة، لأن لحظة الطوارئ هي أخطر لحظة
// لاستبدال بيانات الصيدلية بنسخة ناقصة أو ملعوب فيها.
function validateRestoreCandidate(info) {
  if (info.integrity !== 'ok') {
    throw new Error(
      'الملف المختار تالف (فشل فحص السلامة) ولا يمكن استعادته؛ ' +
      'اختر نسخة احتياطية أخرى سليمة'
    );
  }
  if (info.isTrainingDb) {
    throw new Error(
      'الملف المختار قاعدة وضع التدريب، واستعادتها فوق ' +
      'بيانات الصيدلية الحقيقية ممنوعة حفاظًا عليها'
    );
  }
  if (!info.hasUsersTable) {
    throw new Error(
      'الملف المختار نسخة قديمة جدًا من ما قبل إضافة حسابات ' +
      'المستخدمين: لا يحتوي على جدول المستخدمين، فلا يوجد حساب ' +
      'مالك يمكن الدخول به بعد الاستعادة، لذلك رُفضت'
    );
  }
  if (info.missingForRestore.length > 0) {
    throw new Error(
      'الملف المختار ليس نسخة من قاعدة بيانات هذا النظام؛ ' +
      'جداول أساسية مفقودة: ' + info.missingForRestore.join(', ')
    );
  }
  if (info.suspicious.length > 0) {
    throw new Error(
      'الملف المختار يحتوي على عناصر غير متوقعة داخل قاعدة البيانات (' +
      info.suspicious.map((o) => o.type + ': ' + o.name).join(', ') +
      ') ولا يمكن استعادته لأسباب أمنية'
    );
  }
  if (info.missingColumns.length > 0) {
    throw new Error(
      'الملف المختار من إصدار أقدم من النظام؛ ' +
      'أعمدة أساسية مفقودة: ' + info.missingColumns.join(', ')
    );
  }
  if (info.foreignKeyIssues > 0) {
    throw new Error(
      'الملف المختار يحتوي على ' + info.foreignKeyIssues +
      ' من العلاقات الخارجية المكسورة ولا يمكن استعادته'
    );
  }
  if (!info.hasActiveOwner) {
    throw new Error(
      'الملف المختار لا يحتوي على حساب مالك نشط؛ ' +
      'استعادته ستقفل الدخول إلى النظام نهائيًا، لذلك رُفضت'
    );
  }
  if (info.userVersion > SUPPORTED_USER_VERSION) {
    throw new Error(
      'إصدار مخطط الملف المختار (' + info.userVersion +
      ') أحدث من إصدار البرنامج الحالي (' +
      SUPPORTED_USER_VERSION +
      ') ولا يمكن استعادته'
    );
  }
  return info;
}

function inspectRestoreCandidate(sourcePath) {
  let info;
  try {
    info = inspectDatabaseFile(sourcePath);
  } catch (error) {
    console.error('تعذر فحص ملف الاستعادة:', error);
    if (isDiskFullError(error)) {
      throw new Error(diskFullUserMessage());
    }
    // خطأ إدخال/إخراج من محرك SQLite أثناء الفحص
    // (SQLITE_IOERR بصوره الممتدة): ليس دليلًا على تلف
    // الملف — على قرص ممتلئ يفشل إنشاء الملفات الجانبية
    // (-wal/-shm) أو قراءة الصفحات، ونزع وحدة التخزين
    // أثناء الفحص يعطي الخطأ نفسه. لذلك لا يُصنَّف امتلاءً
    // مؤكدًا في isDiskFullError عمومًا، لكنه هنا يُترجم
    // لرسالة تذكر تعذر القراءة والاحتمالين والتصرف، بدل
    // اتهام النسخة بأنها ليست قاعدة صالحة. الملفات التالفة
    // فعلًا (SQLITE_NOTADB/SQLITE_CORRUPT) لا تمر من هنا
    // وتبقى مرفوضة بالرسالة الأخيرة كما هي.
    if (
      String(error.code || '').startsWith('SQLITE_IOERR') ||
      /SQLITE_IOERR|disk i\/o error/i.test(error.message || '')
    ) {
      throw new Error(
        'تعذر قراءة ملف النسخة المختار أثناء فحصه؛ ' +
        'قد يكون القرص ممتلئًا أو تم نزع وحدة التخزين ' +
        '(مثل فلاشة USB). حرّر مساحة على القرص أو أعد ' +
        'توصيل وحدة التخزين، ثم حاول من جديد'
      );
    }
    // ملف اختفى بعد اختياره (فلاشة اتشالت) أو لا صلاحية لفتحه:
    // سبب وتصرف بالعربية، لا رسالة امتلاء قرص مضللة ولا نص خام.
    if (
      error.code === 'ENOENT' ||
      error.code === 'ENOTDIR' ||
      error.code === 'EACCES' ||
      error.code === 'EPERM' ||
      error.code === 'SQLITE_READONLY' ||
      (error.code === 'SQLITE_CANTOPEN' && !fs.existsSync(sourcePath)) ||
      /no such file or directory|directory does not exist|cannot open database|unable to open|permission denied|readonly/i
        .test(error.message || '')
    ) {
      throw new Error(
        'تعذر فتح ملف النسخة المختار: ' +
        userFacingError(error).message
      );
    }
    throw new Error(
      'الملف المختار ليس قاعدة بيانات SQLite صالحة للاستعادة؛ ' +
      'اختر ملف نسخة احتياطية سليمًا من هذا النظام'
    );
  }
  return validateRestoreCandidate(info);
}

// عرض موحد بالتوقيت المحلي لحوارات الاستعادة وقائمة النسخ:
// created_at مخزون UTC بصيغة SQLite بلا منطقة زمنية، وكان
// يظهر خامًا جنب وقت تعديل محلي في نفس الحوار فيضلل اختيار
// النسخة بساعتين. القيمة بلا منطقة تُفسَّر UTC ثم تُحوَّل
// لمحلي، وصيغة العرض واحدة: YYYY-MM-DD HH:MM.
function formatLocalDateTimeValue(value) {
  if (!value) {
    return 'غير معروف';
  }
  let parsed;
  if (value instanceof Date) {
    parsed = value;
  } else {
    let text = String(value);
    if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(text)) {
      text = text.replace(' ', 'T') + 'Z';
    }
    parsed = new Date(text);
  }
  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }
  const pad = (n) => String(n).padStart(2, '0');
  return (
    parsed.getFullYear() + '-' +
    pad(parsed.getMonth() + 1) + '-' +
    pad(parsed.getDate()) + ' ' +
    pad(parsed.getHours()) + ':' +
    pad(parsed.getMinutes())
  );
}

function restoreIdentityLines(sourcePath, info, emergency) {
  const sourceStat = fs.statSync(sourcePath);
  const countOf = (table) =>
    info.counts && info.counts[table] !== undefined
      ? info.counts[table]
      : '—';
  return [
    'الملف: ' + path.basename(sourcePath),
    'الصيدلية: ' + (info.pharmacyName || 'غير مسجل اسمها'),
    'آخر نشاط مسجل: ' +
      formatLocalDateTimeValue(info.latestActivityAt),
    'الأدوية: ' + countOf('medicines') +
      ' — فواتير البيع: ' + countOf('sales') +
      ' — فواتير الشراء: ' + countOf('purchases') +
      ' — العملاء: ' + countOf('customers'),
    'تاريخ تعديل الملف: ' +
      formatLocalDateTimeValue(sourceStat.mtime),
    'حجم الملف: ' +
      (sourceStat.size / (1024 * 1024)).toFixed(2) + ' ميجابايت',
    '',
    emergency
      ? 'الاستعادة هتستبدل البيانات الحالية بالنسخة دي، ' +
        'والقاعدة الحالية هتتحفظ جانبًا قبل الاستبدال، ' +
        'ثم يعاد تشغيل البرنامج.'
      : 'الاستعادة تستبدل البيانات الحالية بالكامل بعد أخذ نسخة أمان منها، ثم يعاد تشغيل البرنامج.',
    'تنبيه: كلمات المرور والصلاحيات والترخيص وسؤال الأمان سترجع كما كانت وقت هذه النسخة.'
  ];
}

function assertRestoreFreeSpace(dirPath, requiredBytes) {
  if (typeof fs.statfsSync !== 'function') {
    return;
  }
  let stats;
  try {
    stats = fs.statfsSync(dirPath);
  } catch (error) {
    throw userFacingError(error);
  }
  const freeBytes = Number(stats.bavail) * Number(stats.bsize);
  if (Number.isFinite(freeBytes) && freeBytes < requiredBytes) {
    throw new Error(diskFullUserMessage());
  }
}

async function createRestoreSnapshot(sourcePath, dir) {
  let sourceSize;
  try {
    sourceSize = fs.statSync(sourcePath).size;
    // لقطة موثقة ثم ملف استبدال مؤقت: نحجز مساحة الاثنين قبل البدء
    // حتى لا نكتشف امتلاء القرص بعد لمس القاعدة الحالية.
    assertRestoreFreeSpace(dir, sourceSize * 2 + 1024 * 1024);
  } catch (error) {
    throw userFacingError(error);
  }

  let snapshotPath = path.join(
    dir,
    'restore-snapshot-' + backupTimestamp() + '.db'
  );
  while (fs.existsSync(snapshotPath)) {
    snapshotPath = snapshotPath.replace(/\.db$/,
      '-' + Math.random().toString(36).slice(2, 6) + '.db');
  }

  let sourceDb = null;
  try {
    sourceDb = new Database(sourcePath, {
      readonly: true,
      fileMustExist: true
    });
    await sourceDb.backup(snapshotPath);
    sourceDb.close();
    sourceDb = null;
    fsyncFile(snapshotPath);
    validateRestoreCandidate(inspectDatabaseFile(snapshotPath));
    return snapshotPath;
  } catch (error) {
    if (sourceDb) {
      try { sourceDb.close(); } catch (closeError) { /* لا شيء */ }
    }
    removeTempDbFile(snapshotPath);
    if (isDiskFullError(error)) {
      throw new Error(diskFullUserMessage());
    }
    if (error && /الملف المختار|قاعدة وضع التدريب/.test(error.message || '')) {
      throw error;
    }
    throw new Error(
      'تعذر قراءة ملف الاستعادة قراءة كاملة، ' +
      'فأُلغيت الاستعادة حفاظًا على البيانات الحالية'
    );
  }
}

function currentCoreCounts() {
  const counts = {};

  for (const table of BACKUP_CORE_TABLES) {
    counts[table] = db
      .prepare('SELECT COUNT(*) AS c FROM ' + table)
      .get().c;
  }

  return counts;
}

// أخطاء امتلاء القرص: عندما يمتلئ القرص تصل أخطاء
// تقنية خام من طبقتين — ENOSPC من نظام الملفات عبر fs، و
// SQLITE_FULL من SQLite عبر better-sqlite3 (رسالته الإنجليزية
// "database or disk is full"). الواجهة تعرض error.message كما هو،
// فكانت الرسالة الخام تصل للمستخدم. هاتان الدالتان تترجمان أي
// خطأ امتلاء إلى رسالة عربية واحدة واضحة تشرح السبب والتصرف،
// وتُستخدمان في مسارات الحفظ (البيع) والنسخ والاستعادة.
function isDiskFullError(error) {
  if (!error) {
    return false;
  }

  const code = String(error.code || '');
  const message = String(error.message || error);

  return (
    code === 'ENOSPC' ||
    code === 'SQLITE_FULL' ||
    message.includes('SQLITE_FULL') ||
    message.includes('database or disk is full') ||
    message.includes('no space left on device')
  );
}

function diskFullUserMessage() {
  return (
    'القرص ممتلئ ولا توجد مساحة كافية لإتمام العملية؛ ' +
    'حرّر مساحة على القرص ثم حاول من جديد'
  );
}

// مترجم الأخطاء المركزي
// حتى هذا الإصدار كانت ترجمة امتلاء القرص موجودة في
// البيع والنسخ فقط، وأي خطأ SQLite آخر (database is locked،
// SQLITE_IOERR…) يصل المستخدم نصًا إنجليزيًا تقنيًا بلا تصرّف
// مقترح. هذه الدالة هي البوابة الواحدة: الأخطاء العربية من
// طبقة التطبيق تمر كما هي (رسائلها مقصودة)، وأخطاء المحرك
// المعروفة تُترجم لعربية تقول السبب والتصرف، والباقي يُخفى
// خلف رسالة عامة تحمل رمز الخطأ مرجعًا للدعم بدل نصه الخام.
function userFacingError(error) {
  if (!error) {
    return new Error(
      'حدث خطأ غير متوقع؛ أعد المحاولة، وإن تكرر أعد تشغيل البرنامج'
    );
  }

  if (isDiskFullError(error)) {
    return new Error(diskFullUserMessage());
  }

  const code = String(error.code || '');
  const message = String(error.message || error);

  // تلف القاعدة أو ملف ليس قاعدة أصلًا: رسالة المحرك الخام
  // («file is not a database») كانت تظهر في حوار الطوارئ نفسه.
  // تُفحص قبل تمرير العربية لأن رسالة عربية قد تحمل ذيلًا
  // إنجليزيًا من نتيجة فحص السلامة.
  if (
    code === 'SQLITE_NOTADB' ||
    code === 'SQLITE_CORRUPT' ||
    /file is not a database|not a database|database disk image is malformed/i
      .test(message) ||
    // سطور نتيجة فحص السلامة الخام من SQLite (*** in database
    // main *** / Page N / row N missing from index...) قد تصل
    // ملحقة برسالة عربية؛ تُخفى كلها خلف التفسير العربي
    // وتبقى تفاصيلها في وحدة التحكم فقط.
    /\*\*\* in database|Page \d+|row \d+ missing from index|wrong # of entries|integrity_check/i
      .test(message)
  ) {
    console.error('تفاصيل تلف قاعدة البيانات (للسجل فقط):', message);
    return new Error(
      'قاعدة البيانات تالفة أو الملف ليس قاعدة بيانات صالحة؛ ' +
      'استعد نسخة احتياطية سليمة قبل إعادة المحاولة'
    );
  }

  // وجهة نسخ اختفت (فلاشة USB اتشالت أو مجلد اتحذف): رسالة
  // better-sqlite3 الخام «Cannot save backup because the
  // directory does not exist» وأخطاء نظام الملفات المشابهة
  // تُترجم لتصرف واضح بدل ذيل إنجليزي بعد بادئة عربية.
  if (
    code === 'ENOENT' ||
    code === 'ENOTDIR' ||
    code === 'SQLITE_CANTOPEN' ||
    /cannot save backup because the directory does not exist|directory does not exist|no such file or directory|unable to open database file/i
      .test(message)
  ) {
    return new Error(
      'المجلد أو الملف المختار غير موجود، وربما تم فصل وحدة ' +
      'التخزين (مثل فلاشة USB)؛ وصّلها من جديد واختر مجلدًا ' +
      'موجودًا ثم حاول مرة أخرى'
    );
  }

  if (
    code === 'EACCES' ||
    code === 'EPERM' ||
    code === 'EROFS' ||
    code === 'SQLITE_READONLY' ||
    /readonly|read-only|permission denied|operation not permitted/i
      .test(message)
  ) {
    return new Error(
      'لا توجد صلاحية للكتابة في المكان المختار أو أنه للقراءة ' +
      'فقط؛ اختر مجلدًا مسموحًا بالكتابة فيه ثم حاول مرة أخرى'
    );
  }

  if (
    code === 'SQLITE_BUSY' ||
    message.includes('database is locked') ||
    message.includes('database table is locked')
  ) {
    return new Error(
      'قاعدة البيانات مشغولة في هذه اللحظة؛ انتظر بضع ثوانٍ ثم أعد المحاولة'
    );
  }

  if (
    code.startsWith('SQLITE_') ||
    message.includes('SQLITE_') ||
    code === 'ERR_SQLITE_ERROR'
  ) {
    return new Error(
      'حدث خطأ في قاعدة البيانات (' +
      (code || 'SQLITE') +
      ')؛ أعد المحاولة، وإن تكرر الخطأ فاستعد نسخة احتياطية ' +
      'حديثة أو تواصل مع الدعم واذكر هذا الرمز'
    );
  }

  // قوائم المعرفات الإنجليزية الملحقة برسائل رفض الاستعادة
  // (أسماء جداول/أعمدة/عناصر) لا تفيد صاحب الصيدلية في حوار
  // الطوارئ؛ تُخفى خلف التفسير العربي وتبقى في وحدة التحكم.
  if (/جداول أساسية مفقودة:/.test(message)) {
    console.error('تفاصيل رفض ملف الاستعادة (للسجل فقط):', message);
    return new Error(
      'الملف المختار ليس نسخة من قاعدة بيانات هذا النظام؛ ' +
      'تنقصه جداول أساسية، فاختر نسخة احتياطية سليمة من هذا النظام'
    );
  }
  if (/عناصر غير متوقعة داخل قاعدة البيانات \(/.test(message)) {
    console.error('تفاصيل رفض ملف الاستعادة (للسجل فقط):', message);
    return new Error(
      'الملف المختار يحتوي على عناصر غير متوقعة داخل قاعدة ' +
      'البيانات ولا يمكن استعادته لأسباب أمنية؛ ' +
      'اختر نسخة احتياطية سليمة من هذا النظام'
    );
  }
  if (/أعمدة أساسية مفقودة:/.test(message)) {
    console.error('تفاصيل رفض ملف الاستعادة (للسجل فقط):', message);
    return new Error(
      'الملف المختار من إصدار أقدم من النظام وتنقصه أعمدة ' +
      'أساسية؛ اختر نسخة احتياطية أحدث من هذا النظام'
    );
  }

  // رسائل التطبيق العربية المقصودة تمر كما هي حرفيًا.
  if (/[\u0600-\u06FF]/.test(message)) {
    return error instanceof Error ? error : new Error(message);
  }

  // أي نص تقني إنجليزي آخر لا يصل المستخدم خامًا؛ رمز الخطأ
  // وحده يبقى مرجعًا للدعم إن وُجد.
  return new Error(
    'حدث خطأ غير متوقع' +
    (code ? ' (' + code + ')' : '') +
    '؛ أعد المحاولة، وإن تكرر أعد تشغيل البرنامج أو تواصل مع الدعم'
  );
}

// حذف ملف قاعدة مؤقت مع ملفيه الجانبيين (-wal/-shm) إن وُجدا:
// فتح ملف نسخة للفحص قد يترك هذين الملفين بجانبه، فحذف الملف
// الرئيسي وحده كان يترك بقايا يتيمة بجانب النسخ .
// تُستخدم للملفات المؤقتة (نسخة تلقائية .tmp، لقطة استعادة، ملف
// استبدال) ولنسخة فاشلة تُحذف في createVerifiedBackup — لا تُستخدم
// أبدًا على ملف نسخة صالحة قائمة بذاتها.
function removeTempDbFile(filePath) {
  for (const target of [filePath, filePath + '-wal', filePath + '-shm']) {
    try {
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    } catch (cleanupError) {
      console.error('تعذر حذف ملف مؤقت:', target, cleanupError);
    }
  }
}

// إنشاء نسخة احتياطية موثّقة في المسار المطلوب: نسخ عبر backup
// API ثم فتح النسخة والتحقق من سلامتها ومن تطابق أعداد صفوف
// الجداول الأساسية مع القاعدة الحالية. عند أي فشل تُحذف النسخة
// الناقصة ويُرمى خطأ، فلا تبقى نسخة فاسدة توهم بأنها سليمة.
// تعافي استعادة منقطعة: علامة restore-pending
// موجودة تعني انقطاعًا أثناء الاستبدال. إن كانت القاعدة
// الحالية سليمة (الاستبدال تم أو لم يبدأ) تُحذف العلامة
// بعد إكمال سطر السجل إن لزم؛ وإن كانت تالفة تُستبدل
// بنسخة الأمان بإعادة تسمية.

// أثر الاستعادة هو صف التدقيق نفسه، يُزرع داخل اللقطة قبل
// الاستبدال بمعرف فريد في تفاصيله: فشل قبل الاستبدال يترك
// القاعدة الحالية بلا أي تدقيق استعادة كاذب، ونجاح أو
// انقطاع بعد الاستبدال يترك تدقيقًا واحدًا داخل المستعادة
// نفسها. العلامة الخارجية restore-pending.json تحمل
// المعرف وسطر restore-log.txt الجاهز وتبقى حتى يكتمل
// السطر؛ الإكمال بعد التثبيت أو عند الإقلاع هو التأكد أن
// السطر بالمعرف موجود مرة واحدة فقط. وجود صف التدقيق
// بالمعرف في القاعدة دليل أن الاستبدال تم، وغيابه يعني أن
// الاستبدال لم يبدأ أو رجعنا لنسخة الأمان فلا سطر سجل.
// جدول restore_trace من إصدار سابق إن وُجد في قاعدة قديمة
// يُتجاهل تمامًا ولا يُعتمد عليه ولا يُحذف.
function plantRestoreAudit(dbFilePath, userId, username, details) {
  const restoredDb = new Database(dbFilePath);
  try {
    restoredDb.prepare(`
      INSERT INTO audit_log (
        user_id, username, action, entity, entity_id, details
      )
      VALUES (?, ?, 'backup_restore', 'backup', NULL, ?)
    `).run(userId, username, details);
    try {
      restoredDb.pragma('wal_checkpoint(TRUNCATE)');
    } catch (checkpointError) { /* الإغلاق يكفي */ }
  } finally {
    restoredDb.close();
  }
  fsyncFile(dbFilePath);
  for (const suffix of ['-wal', '-shm']) {
    try { fs.unlinkSync(dbFilePath + suffix); } catch (e) { /* لا شيء */ }
  }
  return true;
}

function newRestoreOperation(info) {
  return {
    restoreId: crypto.randomBytes(16).toString('hex'),
    sourcePath: info.sourcePath || 'غير معروف',
    safetyPath: info.safetyPath || null,
    corruptPath: info.corruptPath || null,
    userId: info.userId === undefined ? null : info.userId,
    username: info.username || 'غير معروف',
    emergency: !!info.emergency,
    startedAt: new Date().toISOString()
  };
}

function restoreAuditDetails(operation) {
  const startedLocal =
    formatLocalDateTimeValue(operation.startedAt);
  return operation.emergency
    ? 'استُعيدت قاعدة البيانات من نسخة احتياطية عبر ' +
      'استعادة الطوارئ عند بدء التشغيل: ' + operation.sourcePath +
      ' — القاعدة السابقة محفوظة جانبًا: ' +
      (operation.corruptPath || 'غير معروف') +
      ' — وقت بدء الاستعادة: ' + startedLocal +
      ' — رقم عملية الاستعادة: ' + operation.restoreId
    : 'استُعيدت قاعدة البيانات من نسخة احتياطية: ' +
      operation.sourcePath +
      ' — نسخة أمان قبل الاستعادة: ' +
      (operation.safetyPath || 'غير معروف') +
      ' — بواسطة ' + operation.username +
      ' — وقت بدء الاستعادة: ' + startedLocal +
      ' — رقم عملية الاستعادة: ' + operation.restoreId;
}

function restoreLogLine(operation) {
  return operation.emergency
    ? operation.startedAt +
      ' | emergency restored from: ' + operation.sourcePath +
      ' | corrupt preserved: ' +
      (operation.corruptPath || 'غير معروف') +
      ' | restore-id: ' + operation.restoreId + '\n'
    : operation.startedAt +
      ' | restored from: ' + operation.sourcePath +
      ' | safety backup: ' +
      (operation.safetyPath || 'غير معروف') +
      ' | by user: ' + operation.username +
      ' | restore-id: ' + operation.restoreId + '\n';
}

function restoreMarkerFromOperation(operation, extra) {
  return Object.assign({
    restoreId: operation.restoreId,
    at: operation.startedAt,
    sourcePath: operation.sourcePath,
    safetyPath: operation.safetyPath,
    corruptPath: operation.corruptPath,
    userId: operation.userId,
    username: operation.username,
    emergency: operation.emergency,
    logLine: restoreLogLine(operation)
  }, extra || {});
}

// زرع صف التدقيق داخل ملف اللقطة قبل نسخها للاستبدال.
// فشل الزرع يرمي خطأ فيوقف الاستعادة قبل لمس الحالية.
function plantRestoreAuditInSnapshot(snapshotPath, operation) {
  plantRestoreAudit(
    snapshotPath,
    operation.userId,
    operation.username,
    restoreAuditDetails(operation)
  );
}

function hasRestoreAudit(dbFilePath, restoreId) {
  let other = null;
  try {
    other = new Database(dbFilePath, {
      readonly: true, fileMustExist: true
    });
    return !!other.prepare(
      "SELECT id FROM audit_log " +
      "WHERE action = 'backup_restore' " +
      'AND instr(details, ?) > 0 LIMIT 1'
    ).get(restoreId);
  } finally {
    if (other) {
      other.close();
    }
  }
}

// إكمال سطر restore-log.txt لاستعادة مثبّتة فعلًا، مرة
// واحدة بالمعرف مهما تكرر الإقلاع أو انقطع الإكمال نفسه
// (سطر مكتوب والعلامة باقية، أو سطر ناقص من انقطاع أثناء
// الإلحاق، أو تكرار). يعيد 'completed' إن اكتمل السطر،
// و'not-installed' إن غاب صف التدقيق بالمعرف (لم يبدأ
// الاستبدال أو رجعنا للأمان فلا سطر)، و'failed' إن تعذر
// الإكمال فتبقى العلامة للإقلاع التالي.
function completeRestoreLog(dbFilePath, backupDir, marker) {
  try {
    if (!marker || !marker.restoreId) {
      return 'not-installed';
    }
    if (!hasRestoreAudit(dbFilePath, marker.restoreId)) {
      return 'not-installed';
    }
    const line = marker.logLine &&
        String(marker.logLine).includes(marker.restoreId)
      ? String(marker.logLine).replace(/\n?$/, '\n')
      : restoreLogLine({
          restoreId: marker.restoreId,
          sourcePath: marker.sourcePath || 'غير معروف',
          safetyPath: marker.safetyPath || null,
          corruptPath: marker.corruptPath || null,
          username: marker.username || 'غير معروف',
          emergency: !!marker.emergency,
          startedAt: marker.at || new Date().toISOString()
        });
    const lineText = line.replace(/\n$/, '');
    const logPath = path.join(backupDir, 'restore-log.txt');
    let logText = '';
    try {
      logText = fs.readFileSync(logPath, 'utf8');
    } catch (readError) { /* لا سجل بعد */ }
    const lines = logText ? logText.split('\n') : [];
    const exactCount =
      lines.filter((entry) => entry === lineText).length;
    // بقايا سطر هذا المعرف: تحمل المعرف، أو هي بادئة مقطوعة
    // من السطر الكامل انقطع إلحاقها قبل بلوغ المعرف.
    const isFragment = (entry) => entry !== '' &&
      entry !== lineText &&
      (entry.includes(marker.restoreId) ||
        lineText.startsWith(entry));
    const fragmentCount = lines.filter(isFragment).length;
    if (exactCount === 1 && fragmentCount === 0 &&
        logText.endsWith('\n')) {
      return 'completed';
    }
    if (exactCount === 0 && fragmentCount === 0) {
      fs.appendFileSync(
        logPath,
        (logText && !logText.endsWith('\n') ? '\n' : '') + line,
        'utf8'
      );
      fsyncFile(logPath);
      return 'completed';
    }
    // سطر ناقص أو مكرر من إكمال منقطع: إعادة كتابة ذرية
    // تبقي السطر الكامل مرة واحدة وتحذف بقاياه المكررة.
    const kept = [];
    let keptExact = false;
    for (const entry of lines) {
      if (entry === lineText) {
        if (!keptExact) {
          kept.push(entry);
          keptExact = true;
        }
      } else if (!isFragment(entry)) {
        kept.push(entry);
      }
    }
    while (kept.length && kept[kept.length - 1] === '') {
      kept.pop();
    }
    if (!keptExact) {
      kept.push(lineText);
    }
    writeFileAtomic(logPath, kept.join('\n') + '\n');
    return 'completed';
  } catch (error) {
    console.error('تعذر إكمال سطر سجل الاستعادة:', error);
    return 'failed';
  }
}

function recoverInterruptedRestore() {
  try {
    const dir = path.join(app.getPath('userData'), 'backups');
    const markerPath = path.join(dir, 'restore-pending.json');
    if (!fs.existsSync(markerPath)) {
      return { state: 'none' };
    }
    const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    const dbFilePath = path.join(
      app.getPath('userData'), 'pharmacy.db'
    );

    let healthy = false;
    try {
      const check = new Database(dbFilePath, {
        readonly: true, fileMustExist: true
      });
      try {
        check.pragma('cache_size = -65536');
        healthy =
          check.pragma('integrity_check', { simple: true }) === 'ok';
      } finally {
        check.close();
      }
    } catch (checkError) {
      healthy = false;
    }

    if (healthy) {
      // قاعدة سليمة مع علامة: إما الاستبدال تم وانقطعت
      // الكهرباء قبل سطر السجل (صف التدقيق بالمعرف داخلها
      // فيُكمل السطر الآن مرة واحدة)، أو لم يبدأ أصلًا (لا
      // صف بالمعرف فلا سطر). العلامة لا تُحذف إلا بعد
      // الإكمال أو ثبوت عدم التثبيت؛ إن تعذر الإكمال تبقى
      // للإقلاع التالي ولا تعطل التشغيل.
      if (marker.restoreId) {
        const logResult =
          completeRestoreLog(dbFilePath, dir, marker);
        if (logResult !== 'failed') {
          fs.unlinkSync(markerPath);
          if (marker.emergency && marker.safetyPath) {
            removeTempDbFile(marker.safetyPath);
          }
        }
        return {
          state: logResult === 'completed'
            ? 'restore-completed' : 'healthy'
        };
      }
      fs.unlinkSync(markerPath);
      if (marker.emergency && marker.safetyPath) {
        removeTempDbFile(marker.safetyPath);
      }
      return { state: 'healthy' };
    }

    let safetyValid = false;
    if (marker.safetyPath && fs.existsSync(marker.safetyPath)) {
      try {
        validateRestoreCandidate(
          inspectDatabaseFile(marker.safetyPath)
        );
        safetyValid = true;
      } catch (safetyError) {
        console.error(
          'لقطة الاستعادة المنقطعة غير صالحة:', safetyError
        );
      }
    }

    if (!safetyValid) {
      if (!fs.existsSync(dbFilePath) && marker.corruptPath &&
          fs.existsSync(marker.corruptPath)) {
        moveDatabaseAside(marker.corruptPath, dbFilePath);
        fs.unlinkSync(markerPath);
        return { state: 'corrupt-restored' };
      }
      if (!fs.existsSync(dbFilePath)) {
        return {
          state: 'needs-emergency',
          error: new Error(
            'الاستعادة السابقة لم تكتمل واللقطة المحفوظة غير صالحة؛ ' +
            'اختر نسخة احتياطية سليمة للاستعادة'
          )
        };
      }
      fs.unlinkSync(markerPath);
      return { state: 'corrupt-present' };
    }

    const tmpPath = dbFilePath + '.restore-tmp-' +
      Math.random().toString(36).slice(2, 8);
    try {
      assertRestoreFreeSpace(
        path.dirname(dbFilePath),
        fs.statSync(marker.safetyPath).size + 1024 * 1024
      );
      fs.copyFileSync(marker.safetyPath, tmpPath);
      fsyncFile(tmpPath);
      validateRestoreCandidate(inspectDatabaseFile(tmpPath));

      if (marker.emergency && fs.existsSync(dbFilePath)) {
        let corruptPath = marker.corruptPath || path.join(
          dir,
          'corrupt-' + backupTimestamp() + '.db'
        );
        while (fs.existsSync(corruptPath)) {
          corruptPath = corruptPath.replace(/\.db$/,
            '-' + Math.random().toString(36).slice(2, 6) + '.db');
        }
        moveDatabaseAside(dbFilePath, corruptPath);
      } else {
        for (const suffix of ['-wal', '-shm']) {
          try {
            fs.unlinkSync(dbFilePath + suffix);
          } catch (e) { /* لا شيء */ }
        }
      }

      fs.renameSync(tmpPath, dbFilePath);
      fsyncDirBestEffort(path.dirname(dbFilePath));
      console.error(
        'استُرجعت نسخة الأمان بعد استعادة منقطعة:', marker.safetyPath
      );
    } catch (recoveryError) {
      removeTempDbFile(tmpPath);
      // العلامة واللقطة تبقيان، والمستدعي ممنوع من فتح
      // database.js حتى لا ينشئ قاعدة فاضية مكان المفقودة.
      return { state: 'needs-emergency', error: recoveryError };
    }

    // إكمال استعادة منقطعة: صف التدقيق بالمعرف داخل
    // المثبّتة يعني أن الاستبدال تم فيُكمل سطر السجل مرة
    // واحدة؛ الرجوع لنسخة أمان استعادة عادية لا صف فيه
    // فلا سطر سجل. علامة قديمة بلا معرف (قبل هذا الإصدار)
    // تبقى على زرع التدقيق السابق كما هي، وتعذره لا يمس
    // الاستعادة المكتملة.
    let logResult = 'completed';
    if (marker.restoreId) {
      logResult = completeRestoreLog(dbFilePath, dir, marker);
    } else if (marker.emergency) {
      try {
        plantRestoreAudit(
          dbFilePath,
          null,
          'استعادة طوارئ',
          'استُعيدت قاعدة البيانات عبر استعادة الطوارئ عند بدء ' +
            'التشغيل بعد استعادة سابقة منقطعة'
        );
      } catch (auditError) {
        console.error(
          'تعذر زرع أثر الاستعادة في القاعدة المستعادة:',
          auditError
        );
      }
    }
    if (logResult !== 'failed') {
      fs.unlinkSync(markerPath);
    }
    if (marker.emergency && marker.safetyPath) {
      removeTempDbFile(marker.safetyPath);
    }
    return { state: 'recovered' };
  } catch (error) {
    console.error('تعذر فحص علامة الاستعادة المنقطعة:', error);
    const dbFilePath = path.join(
      app.getPath('userData'), 'pharmacy.db'
    );
    if (!fs.existsSync(dbFilePath)) {
      return { state: 'needs-emergency', error };
    }
    return { state: 'check-failed', error };
  }
}

function fsyncFile(filePath) {
  // 'r+' لا 'r': ويندوز يرفض fsync على مقبض قراءة فقط
  // (FlushFileBuffers يحتاج صلاحية كتابة)، فكانت كل نسخة
  // احتياطية قد تفشل عنده رغم سلامتها.
  const fd = fs.openSync(filePath, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function fsyncDirBestEffort(dirPath) {
  try {
    const fd = fs.openSync(dirPath, 'r');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    // Windows قد يرفض مزامنة المجلد — أفضل جهد فقط.
  }
}

// كتابة ذرية: مؤقت في نفس المجلد + fsync + إعادة
// تسمية، فلا ملف ناقص باسم نهائي ولا تدمير سابق قبل بديله.
function writeFileAtomic(destPath, data) {
  const tmpPath = destPath + '.tmp-' + process.pid + '-' +
    Math.random().toString(36).slice(2, 8);
  try {
    fs.writeFileSync(tmpPath, data);
    fsyncFile(tmpPath);
    fs.renameSync(tmpPath, destPath);
    fsyncDirBestEffort(path.dirname(destPath));
  } catch (error) {
    try { fs.unlinkSync(tmpPath); } catch (e) { /* لا شيء */ }
    throw error;
  }
}

function moveDatabaseAside(dbPath, asidePath) {
  const moved = [];
  try {
    for (const suffix of ['', '-wal', '-shm']) {
      const current = dbPath + suffix;
      if (fs.existsSync(current)) {
        fs.renameSync(current, asidePath + suffix);
        moved.push(suffix);
      }
    }
    return moved;
  } catch (error) {
    for (const suffix of moved.reverse()) {
      try {
        fs.renameSync(asidePath + suffix, dbPath + suffix);
      } catch (rollbackError) {
        console.error(
          'تعذر إرجاع القاعدة الحالية بعد فشل حفظها جانبًا:',
          rollbackError
        );
      }
    }
    throw error;
  }
}

function installEmergencySnapshot(
  snapshotPath, dbPath, backupDir, operationInfo
) {
  const stamp = backupTimestamp() + '-' +
    Math.random().toString(36).slice(2, 8);
  const corruptPath = path.join(
    backupDir,
    'corrupt-' + stamp + '.db'
  );
  const restoreTmpPath = dbPath + '.restore-tmp-' +
    Math.random().toString(36).slice(2, 8);
  const markerPath = path.join(backupDir, 'restore-pending.json');
  let preserved = false;
  let installed = false;
  let markerWritten = false;

  // صف تدقيق الاستعادة نفسه داخل اللقطة قبل أي استبدال،
  // بمعرف فريد تحمله العلامة الخارجية مع سطر السجل:
  // انقطاع بعد التثبيت وقبل السطر يكمله الإقلاع التالي
  // مرة واحدة، وفشل قبله لا يترك تدقيقًا في الحالية.
  const operation = newRestoreOperation(Object.assign({}, operationInfo, {
    safetyPath: snapshotPath,
    corruptPath,
    emergency: true,
    username: (operationInfo && operationInfo.username) ||
      'استعادة طوارئ',
    userId: operationInfo && operationInfo.userId !== undefined
      ? operationInfo.userId : null
  }));
  const marker = restoreMarkerFromOperation(operation);
  if (operationInfo) {
    operationInfo.marker = marker;
    operationInfo.operation = operation;
  }

  try {
    assertRestoreFreeSpace(
      path.dirname(dbPath),
      fs.statSync(snapshotPath).size + 1024 * 1024
    );
    plantRestoreAuditInSnapshot(snapshotPath, operation);
    fs.copyFileSync(snapshotPath, restoreTmpPath);
    fsyncFile(restoreTmpPath);
    validateRestoreCandidate(inspectDatabaseFile(restoreTmpPath));

    // العلامة قبل لمس الحالية: لو قطعت الكهرباء بعدها، يعرف بدء
    // التشغيل أن عليه حفظ التالفة جانبًا ثم تثبيت اللقطة الموثقة.
    writeFileAtomic(markerPath, JSON.stringify(marker));
    markerWritten = true;

    moveDatabaseAside(dbPath, corruptPath);
    preserved = true;

    // إعادة تسمية داخل نفس المجلد: إما تظهر القاعدة المستعادة
    // كاملة أو لا تظهر، ولا نسخ فوق ملف حي أو نصف مكتوب.
    fs.renameSync(restoreTmpPath, dbPath);
    installed = true;
    fsyncDirBestEffort(path.dirname(dbPath));

    // العلامة تبقى حتى يكمل المستدعي (أو الإقلاع التالي عند
    // انقطاع) سطر السجل؛ حذفها هنا كان يضيع إكماله لو قطعت
    // الكهرباء قبل كتابته.
    removeTempDbFile(snapshotPath);
    return corruptPath;
  } catch (error) {
    removeTempDbFile(restoreTmpPath);
    if (installed) {
      return corruptPath;
    }
    if (!fs.existsSync(dbPath) && fs.existsSync(corruptPath)) {
      try {
        moveDatabaseAside(corruptPath, dbPath);
        try { fs.unlinkSync(markerPath); } catch (e) { /* لا شيء */ }
      } catch (rollbackError) {
        console.error(
          'تعذر إرجاع القاعدة الحالية؛ علامة الاستعادة باقية للتعافي:',
          rollbackError
        );
        error.recoveryPending = true;
      }
    } else if (!preserved && markerWritten) {
      // لا نحذف إلا علامة كتبتها هذه المحاولة؛ علامة سابقة من
      // استعادة منقطعة أقدم يجب أن تبقى حتى لا يفتح تشغيل تالٍ
      // قاعدة فاضية مكان المفقودة.
      try { fs.unlinkSync(markerPath); } catch (e) { /* لا شيء */ }
    }
    error.markerWritten = markerWritten;
    try {
      const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
      error.snapshotReferenced = marker.safetyPath === snapshotPath;
    } catch (markerError) {
      error.snapshotReferenced = false;
    }
    if (isDiskFullError(error)) {
      const wrapped = new Error(diskFullUserMessage());
      wrapped.markerWritten = error.markerWritten;
      wrapped.snapshotReferenced = error.snapshotReferenced;
      wrapped.recoveryPending = !!error.recoveryPending;
      throw wrapped;
    }
    throw error;
  }
}

async function runEmergencyRestore(startupError) {
  if (TRAINING_MODE) {
    dialog.showMessageBoxSync({
      type: 'error',
      title: 'برشامة Bershama',
      message: 'تعذر فتح بيانات التدريب',
      detail:
        'الاستعادة من نسخة حقيقية ممنوعة داخل وضع التدريب ' +
        'حتى لا تختلط البيانات. أغلق البرنامج واخرج من التدريب أولًا.',
      buttons: ['إغلاق'],
      noLink: true
    });
    return false;
  }

  const choice = dialog.showMessageBoxSync({
    type: 'error',
    title: 'برشامة Bershama',
    message: 'تعذر فتح بيانات الصيدلية',
    detail:
      userFacingError(startupError).message +
      '\n\nتقدر تستعيد نسخة احتياطية سليمة دلوقتي. ' +
      'هنفحص النسخة ونوريك اسم الصيدلية وآخر نشاط قبل أي استبدال، ' +
      'والقاعدة الحالية هتتحفظ جانبًا.',
    buttons: ['استعادة نسخة احتياطية', 'إغلاق'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  });
  if (choice !== 0) {
    return false;
  }

  const userData = app.getPath('userData');
  const dbPath = path.join(userData, 'pharmacy.db');
  const backupDir = path.join(userData, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });

  while (true) {
    const picked = dialog.showOpenDialogSync({
      title: 'اختيار ملف نسخة احتياطية للاستعادة',
      // يفتح على مجلد النسخ حيث تعيش نسخ الأمان pre-restore
      // والتلقائية، فطريق الرجوع منها مفهوم من نفس الحوار.
      defaultPath: backupDir,
      properties: ['openFile'],
      filters: [
        { name: 'قاعدة بيانات SQLite', extensions: ['db'] }
      ]
    });
    if (!picked || !picked.length) {
      return false;
    }

    const sourcePath = picked[0];
    let snapshotPath = null;
    try {
      const info = inspectRestoreCandidate(sourcePath);
      const confirm = dialog.showMessageBoxSync({
        type: 'warning',
        title: 'تأكيد استعادة نسخة احتياطية',
        message: 'متأكد إن دي النسخة الصح للاستعادة؟',
        detail: restoreIdentityLines(sourcePath, info, true).join('\n'),
        buttons: ['استعادة هذه النسخة', 'اختيار نسخة تانية', 'إلغاء'],
        defaultId: 1,
        cancelId: 2,
        noLink: true
      });
      if (confirm === 1) {
        continue;
      }
      if (confirm !== 0) {
        return false;
      }

      snapshotPath = await createRestoreSnapshot(sourcePath, backupDir);
      const operationInfo = {
        sourcePath,
        userId: null,
        username: 'استعادة طوارئ'
      };
      installEmergencySnapshot(
        snapshotPath,
        dbPath,
        backupDir,
        operationInfo
      );
      snapshotPath = null;

      // إكمال سطر restore-log مرة واحدة بالمعرف (التدقيق
      // مزروع داخل المستعادة أصلًا). تعذره لا يُفشل
      // الاستعادة المكتملة — العلامة تبقى فيكمله الإقلاع
      // التالي قبل فتح القاعدة.
      if (completeRestoreLog(
        dbPath, backupDir, operationInfo.marker
      ) === 'completed') {
        try {
          fs.unlinkSync(
            path.join(backupDir, 'restore-pending.json')
          );
        } catch (markerError) { /* الإقلاع التالي ينظفها */ }
      }
      return true;
    } catch (error) {
      if (snapshotPath && !(error && error.snapshotReferenced) &&
          !(error && error.recoveryPending)) {
        removeTempDbFile(snapshotPath);
      }
      if (error && error.recoveryPending) {
        throw new Error(
          'توقفت الاستعادة في المنتصف؛ أعد تشغيل البرنامج ' +
          'وسيكمل التعافي من اللقطة الموثقة مع حفظ القاعدة الحالية جانبًا'
        );
      }
      const retry = dialog.showMessageBoxSync({
        type: 'error',
        title: 'برشامة Bershama',
        message: 'النسخة دي ما تنفعش للاستعادة',
        detail:
          userFacingError(error).message +
          '\n\nالبيانات الحالية لم تُستبدل.',
        buttons: ['اختيار نسخة تانية', 'إغلاق'],
        defaultId: 0,
        cancelId: 1,
        noLink: true
      });
      if (retry !== 0) {
        return false;
      }
    }
  }
}

// حارس التدريب: نسخة يدوية من التدريب باسم لا
// يميزها قد تحل محل الحقيقية أو تُستعاد فوقها، واستعادة
// حقيقية داخل التدريب تُدخل بيانات حقيقية لبيئة التدريب.
function assertNotTraining(actionLabel) {
  if (TRAINING_MODE) {
    throw new Error(
      actionLabel + ' غير متاح في وضع التدريب — اخرج من ' +
      'التدريب أولًا حتى لا تختلط بيانات التدريب بالحقيقية'
    );
  }
}

// قفل تزامن واحد للنسخ والاستعادة والتصدير .
let backupChain = Promise.resolve();
function withBackupLock(fn) {
  const run = backupChain.then(fn, fn);
  backupChain = run.catch(() => {});
  return run;
}

async function createVerifiedBackup(destPath) {
  const tmpPath = destPath + '.tmp-' + process.pid + '-' +
    Math.random().toString(36).slice(2, 8);
  try {
    await db.backup(tmpPath);
    const info = inspectDatabaseFile(tmpPath);
    if (info.integrity !== 'ok') {
      throw new Error(
        'فشل فحص سلامة النسخة الاحتياطية؛ لم تُحفظ نسخة ناقصة، ' +
        'تأكد من مساحة القرص وحاول من جديد'
      );
    }
    if (info.missing.length > 0) {
      throw new Error(
        'النسخة الاحتياطية ناقصة جداول: ' + info.missing.join(', ')
      );
    }
    if (info.foreignKeyIssues > 0) {
      throw new Error('النسخة الاحتياطية فيها علاقات خارجية مكسورة');
    }
    // لا مقارنة أعداد مع القاعدة الحية بعد النسخ:
    // بيع أثناء النسخ كان يُفشل نسخة سليمة، والكتابة مباشرة
    // للوجهة كانت تدمر نسخة سابقة عند أي فشل.
    fsyncFile(tmpPath);
    fs.renameSync(tmpPath, destPath);
    fsyncDirBestEffort(path.dirname(destPath));
    removeTempDbFile(tmpPath);
    return info;
  } catch (error) {
    removeTempDbFile(tmpPath);
    // وجهة USB منزوعة وأشباهها تُترجم هنا مرة واحدة فيصل
    // معالج النسخ اليدوي ونسخة أمان الاستعادة رسالة عربية
    // مفسرة، ورسائل العربية المقصودة أعلاه تمر كما هي.
    throw userFacingError(error);
  }
}

function backupFileMtimeMs(fullPath) {
  try {
    return fs.statSync(fullPath).mtimeMs;
  } catch (error) {
    return 0;
  }
}

// فحص خفيف لوجود مالك نشط في ملف نسخة: نسخة أول يوم فارغة
// بلا مالك مرفوضة للاستعادة أصلًا (بوابة الاستعادة)، فلا
// تُحسب نسخة صالحة لليوم ولا آخر نسخة، ولا تحجب نسخة
// صحيحة لاحقة في نفس اليوم بعد إنشاء المالك.
function backupHasActiveOwner(fullPath) {
  let other = null;
  try {
    other = new Database(fullPath, {
      readonly: true, fileMustExist: true
    });
    const columns = other
      .prepare('PRAGMA table_info(users)')
      .all()
      .map((column) => column.name);
    if (!columns.includes('role') ||
        !columns.includes('is_active')) {
      return false;
    }
    return other.prepare(
      "SELECT COUNT(*) AS c FROM users " +
      "WHERE role = 'owner' AND is_active = 1"
    ).get().c > 0;
  } catch (error) {
    return false;
  } finally {
    if (other) {
      other.close();
    }
  }
}

// ملفات النسخ التلقائية فقط مرتبة بوقت التعديل الفعلي لا
// بالاسم: نسخ مؤرخة في المستقبل (ساعة قُدّمت ثم صُححت)
// كانت تتصدر ترتيب الاسم فتطرد نسخة اليوم الحقيقية عند
// التقليم وتبدو هي الأحدث في الحالة.
function autoBackupFiles(dir) {
  return fs
    .readdirSync(dir)
    .map((name) => {
      const match = name.match(
        /^pharmacy-auto-(\d{8})-\d{6}\.db$/
      );
      if (!match) {
        return null;
      }
      const fullPath = path.join(dir, name);
      return {
        name,
        date: match[1],
        fullPath,
        mtimeMs: backupFileMtimeMs(fullPath)
      };
    })
    .filter(Boolean)
    .sort((a, b) =>
      b.mtimeMs - a.mtimeMs ||
      b.name.localeCompare(a.name));
}

// بقايا يتيمة في مجلد النسخ: ملفات مؤقتة من انقطاع أثناء
// نسخ/استعادة، لقطات استعادة لا تشير إليها علامة معلقة،
// وملفات جانبية بلا قاعدة. تُنظَّف تحت قفل النسخ حتى لا
// تتراكم حتى يمتلئ القرص؛ نسخ الأمان والتالفة المحفوظة
// جانبًا لا تُمس هنا.
function cleanupOrphanBackupFiles(dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (error) {
    return;
  }
  let referencedSnapshot = null;
  try {
    const marker = JSON.parse(fs.readFileSync(
      path.join(dir, 'restore-pending.json'), 'utf8'
    ));
    if (marker && marker.safetyPath) {
      referencedSnapshot = path.basename(marker.safetyPath);
    }
  } catch (error) { /* لا علامة معلقة */ }

  for (const name of names) {
    const fullPath = path.join(dir, name);
    const isTmp = name.includes('.tmp-') ||
      name.endsWith('.tmp');
    const isSnapshot = /^restore-snapshot-.*\.db$/.test(name) &&
      name !== referencedSnapshot;
    const sidecarBase = name.replace(/-(wal|shm)$/, '');
    const isOrphanSidecar = sidecarBase !== name &&
      !fs.existsSync(path.join(dir, sidecarBase));
    if (!isTmp && !isSnapshot && !isOrphanSidecar) {
      continue;
    }
    try {
      if (isSnapshot) {
        removeTempDbFile(fullPath);
      } else {
        fs.unlinkSync(fullPath);
      }
    } catch (error) {
      console.error('تعذر حذف بقايا نسخ يتيمة:', fullPath, error);
    }
  }
}

// الاحتفاظ بآخر 14 نسخة تلقائية وحذف ما عداها: بمعدل نسختين
// يوميًا تقريبًا (فتح + دورية/إغلاق) تغطي نقاط الرجوع أسبوعًا
// كاملًا كما كانت السبع اليومية من قبل. نسخ الأمان قبل
// الاستعادة (pre-restore-*) لا تُحذف هنا.
function pruneAutoBackups(dir) {
  const files = autoBackupFiles(dir);

  for (const file of files.slice(14)) {
    try {
      fs.unlinkSync(file.fullPath);
    } catch (error) {
      console.error(
        'تعذر حذف نسخة تلقائية قديمة:',
        file.fullPath,
        error
      );
    }
  }
}

// النسخ التلقائية بثلاثة مشغّلات:
// - عند بدء التشغيل (startup): تُنشأ فقط إن لم توجد نسخة سليمة
// بتاريخ اليوم.
// - دوريًا أثناء التشغيل (interval — الإصدار 2.4.1 بطلب المالك):
// كل 12 ساعة من لحظة بدء التشغيل تُنشأ نسخة جديدة إضافية
// باسم لحظتها، دون حذف أو استبدال أي نسخة قائمة.
// - عند الإغلاق النظيف (shutdown): تُستبدل نسخ اليوم بنسخة
// واحدة أحدث تعكس بيانات نهاية اليوم.
// أي فشل هنا لا يمنع تشغيل التطبيق أو إغلاقه أبدًا؛ يُسجَّل في
// وحدة التحكم، وفي سجل العمليات عند وجود جلسة مسجلة فقط.
let lastAutoBackupError = null;
async function runAutoBackupInner(reason) {
  // بعد إغلاق القاعدة (أو قبل إنشائها) لا نسخ إطلاقًا: إطلاق
  // المؤقّت الدوري المتأخر بعد بدء الإغلاق يمر من هنا بصمت
  // ولا يلمس اتصالًا مغلقًا .
  if (!db || dbClosed) {
    return false;
  }

  // مسار الملف المؤقت محفوظ خارج كتلة المحاولة حتى
  // تستطيع كتلة الخطأ تنظيفه: فشل db.backup عند امتلاء القرص كان
  // يترك الملف المؤقت الناقص (وملفّيه الجانبيين) على القرص.
  let autoTmpPath = null;

  try {
    const dir = backupsDir();
    cleanupOrphanBackupFiles(dir);
    const today = backupTimestamp().slice(0, 8);
    const todaysFiles = autoBackupFiles(dir).filter(
      (file) => file.date === today
    );

    if (reason === 'startup' && todaysFiles.length > 0) {
      // توجد نسخة باسم اليوم: لا تُعتبر نسخة اليوم إلا إن كانت
      // سليمة فعلًا وفيها مالك نشط — ملف ناقص خلّفه انقطاع
      // أثناء كتابة نسخة سابقة، أو نسخة أول يوم فارغة بلا
      // مالك (مرفوضة للاستعادة أصلًا)، كانا سيمنعان إعادة
      // المحاولة طوال اليوم ويتركان اليوم بلا نسخة صالحة
      // حتى بعد إنشاء المالك.
      let todayValid = false;

      for (const file of todaysFiles) {
        try {
          const info = inspectDatabaseFile(file.fullPath);
          if (info.integrity === 'ok' && info.hasActiveOwner) {
            todayValid = true;
            break;
          }
        } catch (inspectError) { /* نسخة يوم ناقصة */ }
      }

      if (todayValid) {
        lastAutoBackupError = null;
        return false;
      }
      // نسخ اليوم الناقصة/الفارغة تُحذف بعد نجاح البديل لا قبله.
    }

    // البناء باسم مؤقت أولًا ثم التحقق ثم الاستبدال الذري
    // بإعادة التسمية : انقطاع أثناء
    // الكتابة يترك ملفًا مؤقتًا ناقصًا لا نسخة يوم فاسدة.
    // الاسم النهائي فريد دائمًا: الطابع بدقة
    // الثانية الواحدة، ونسختان في الثانية نفسها (دورية لحظة
    // الإغلاق مثلًا، أو استدعاءان متتاليان) كانتا ستصطدمان على
    // الاسم نفسه فتستبدل إحداهما الأخرى؛ يُزاح الطابع ثانية
    // واحدة كل مرة حتى يخلو الاسم، فيبقى ترتيب الأسماء زمنيًا
    // ولا تُستبدل نسخة قائمة أبدًا. والاسم المؤقت يحمل سبب
    // النسخ حتى لا تتشارك نسختان متزامنتان ملفًا مؤقتًا واحدًا
    // فتفسد إحداهما كتابة الأخرى.
    let stampDate = new Date();
    let finalName =
      'pharmacy-auto-' + backupTimestamp(stampDate) + '.db';
    let destPath = path.join(dir, finalName);

    while (fs.existsSync(destPath)) {
      stampDate = new Date(stampDate.getTime() + 1000);
      finalName =
        'pharmacy-auto-' + backupTimestamp(stampDate) + '.db';
      destPath = path.join(dir, finalName);
    }

    const tmpPath = destPath + '.' + reason + '.tmp';
    autoTmpPath = tmpPath;

    await db.backup(tmpPath);

    let info = null;
    try {
      info = inspectDatabaseFile(tmpPath);
    } catch (inspectError) {
      info = { integrity: String(inspectError.message || inspectError) };
    }

    if (info.integrity !== 'ok') {
      removeTempDbFile(tmpPath);
      autoTmpPath = null;
      lastAutoBackupError = {
        at: new Date().toISOString(),
        message:
          'فشل فحص سلامة النسخة التلقائية؛ ' +
          'تأكد من مساحة القرص وحاول إنشاء نسخة يدوية'
      };

      console.error(
        'فشل فحص سلامة النسخة التلقائية:',
        info.integrity
      );

      return false;
    }

    // حماية نسخة اليوم: قاعدة فارغة بلا مالك (فُتحت مكان
    // مفقودة/صفرية) لا تستبدل نسخة اليوم السليمة عند
    // الإغلاق ولا تحذفها؛ تبقى السليمة هي نسخة اليوم.
    if (!info.hasActiveOwner && todaysFiles.length > 0) {
      let todayHasOwner = false;
      for (const file of todaysFiles) {
        try {
          const todayInfo = inspectDatabaseFile(file.fullPath);
          if (todayInfo.integrity === 'ok' &&
              todayInfo.hasActiveOwner) {
            todayHasOwner = true;
            break;
          }
        } catch (inspectError) { /* نسخة يوم ناقصة */ }
      }
      if (todayHasOwner) {
        removeTempDbFile(tmpPath);
        autoTmpPath = null;
        lastAutoBackupError = {
          at: new Date().toISOString(),
          message:
            'القاعدة الحالية فارغة بلا حساب مالك، فلم تُستبدل ' +
            'نسخة اليوم السليمة بها؛ استعد النسخة السليمة'
        };
        console.error(lastAutoBackupError.message);
        return false;
      }
    }

    fsyncFile(tmpPath);
    fs.renameSync(tmpPath, destPath);
    fsyncDirBestEffort(dir);
    autoTmpPath = null;

    // بعد نجاح البديل فقط: الإغلاق يستبدل نسخ اليوم
    // بنسخة واحدة، وبدء التشغيل يحذف نسخ اليوم الناقصة.
    if (reason === 'shutdown' || reason === 'startup') {
      for (const file of todaysFiles) {
        if (file.fullPath === destPath) continue;
        try {
          fs.unlinkSync(file.fullPath);
        } catch (error) {
          console.error(
            'تعذر حذف نسخة يوم سابقة:', file.fullPath, error
          );
        }
      }
    }

    // حذف بقايا الملف المؤقت الجانبية (-wal/-shm) التي تركها فحص
    // السلامة بجانب الاسم المؤقت قبل إعادة التسمية:
    // الملف الرئيسي انتقل لاسمه النهائي وبقيت البقايا يتيمة.
    removeTempDbFile(tmpPath);

    pruneAutoBackups(dir);
    lastAutoBackupError = null;

    if (currentUser) {
      try {
        logAudit(
          'backup_auto',
          'backup',
          null,
          'نسخة احتياطية تلقائية (' +
            (reason === 'shutdown'
              ? 'عند الإغلاق'
              : reason === 'interval'
                ? 'دورية كل 12 ساعة'
                : 'عند بدء التشغيل') +
            '): ' + path.basename(destPath)
        );
      } catch (auditError) {
        console.error(
          'تعذر تسجيل النسخة التلقائية في سجل العمليات:',
          auditError
        );
      }
    }

    return true;
  } catch (error) {
    console.error('فشل النسخ الاحتياطي التلقائي:', error);
    lastAutoBackupError = {
      at: new Date().toISOString(),
      message: isDiskFullError(error)
        ? diskFullUserMessage()
        : 'تعذر إنشاء النسخة التلقائية؛ تأكد من مساحة القرص'
    };

    // تنظيف الملف المؤقت الناقص عند أي فشل — ومنه
    // امتلاء القرص أثناء db.backup — فلا يبقى أثر نصف مكتوب.
    if (autoTmpPath) {
      removeTempDbFile(autoTmpPath);
    }

    return false;
  }
}

function runAutoBackup(reason) {
  if (TRAINING_MODE) {
    return Promise.resolve(false);
  }
  return withBackupLock(() => runAutoBackupInner(reason));
}

// تقليم نسخ الأمان قبل الاستعادة :
// الاحتفاظ بآخر 3 فقط، فلا تتراكم نسخة كاملة من القاعدة مع كل
// استعادة حتى يمتلئ القرص. يُقلم عند إنشاء نسخة الأمان أيضًا
// (مع حمايتها هي) فلا تكدس الاستعادات الفاشلة المتكررة نسخًا
// فوق الثلاث حتى أول نجاح، ويُقلم بعد النجاح كذلك.
function prunePreRestoreBackups(dir, protectedPath) {
  // الصورة ذات لاحقة عشوائية عند تصادم الثانية نفسها
  // (pre-restore-...-ab12.db) تدخل التقليم أيضًا وبوقت
  // التعديل لا بالاسم. نسخة أمان العملية الجارية محمية
  // دائمًا ولو كان وقت تعديلها الأقدم (ساعة رجعت مثلًا):
  // تبقى هي وأحدث نسختين غيرها، فالمجموع آخر 3 أبدًا.
  let files;
  try {
    files = fs
      .readdirSync(dir)
      .filter((name) =>
        /^pre-restore-\d{8}-\d{6}(-[a-z0-9]+)?\.db$/.test(name))
      .sort((a, b) =>
        backupFileMtimeMs(path.join(dir, b)) -
          backupFileMtimeMs(path.join(dir, a)) ||
        b.localeCompare(a));
  } catch (error) {
    return;
  }
  const protectedName = protectedPath
    ? path.basename(protectedPath) : null;
  const keep = new Set(files
    .filter((name) => name !== protectedName)
    .slice(0, protectedName && files.includes(protectedName)
      ? 2 : 3));
  if (protectedName && files.includes(protectedName)) {
    keep.add(protectedName);
  }

  for (const name of files) {
    if (keep.has(name)) {
      continue;
    }
    try {
      fs.unlinkSync(path.join(dir, name));
    } catch (error) {
      console.error(
        'تعذر حذف نسخة أمان قديمة قبل الاستعادة:',
        name,
        error
      );
    }
  }
}

// إغلاق آمن لاتصال القاعدة مرة واحدة فقط: نقطة حفظ WAL كاملة
// (TRUNCATE) ثم إغلاق. يُستخدم عند الإغلاق النظيف وقبل استبدال
// ملف القاعدة في الاستعادة.
function closeDatabase() {
  if (dbClosed || !db) {
    return;
  }

  dbClosed = true;

  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch (error) {
    console.error('فشل wal_checkpoint عند الإغلاق:', error);
  }

  try {
    db.close();
  } catch (error) {
    console.error('فشل إغلاق قاعدة البيانات:', error);
  }
}

// ===== التصدير الشامل للبيانات (المسار 4 — حزمة العمر الطويل) =====
// كل الجداول التشغيلية بترتيب ثابت (الأدوية أولًا حتى تكون ورقة
// الأدوية هي الأولى في ملف Excel فيقرأها مسار الاستيراد مباشرة).
// أسماء الجداول مطابقة لما في database.js حرفيًا.
const EXPORT_TABLES = [
  'medicines',
  'batches',
  'suppliers',
  'purchases',
  'purchase_items',
  'purchase_returns',
  'purchase_return_items',
  'sales',
  'sale_items',
  'sale_item_batches',
  'sale_returns',
  'sale_return_items',
  'sale_return_item_batches',
  'customers',
  'customer_payments',
  'expenses',
  'cashbox_transactions',
  'inventory_counts',
  'customer_requests',
  'opened_stock',
  'shift_notes',
  'sale_item_opened',
  'sale_return_item_opened',
  'shift_closings',
  'supplier_payments',
  'owner_settlements',
  'expense_movements',
  'audit_log',
  'settings'
];

// نواة تجميع التصدير: لكل جدول أعمدته الفعلية (PRAGMA table_info)
// وصفوفه مرتبة بـ rowid، والقيم كما هي في القاعدة (رقم/نص/null).
// تأخذ اتصال القاعدة معاملًا حتى تعمل في الاختبارات على قاعدة
// حقيقية من database.js دون Electron.
// إعدادات التصدير للمحاسب قائمة بيضاء فقط: مفتاح
// الترخيص وأكواد الاستعادة المستعملة وأقفال الدخول وأي مفتاح
// داخلي مستقبلي لا تخرج في ملف التصدير الشامل. النسخة
// الاحتياطية نفسها لا تُمس، فالاستعادة المشروعة كما هي.
const EXPORT_SETTINGS_KEYS = (() => {
  try {
    return SETTINGS_KEYS;
  } catch (error) {
    return [
        'pharmacy_name', 'pharmacy_address', 'pharmacy_phone',
        'pharmacy_logo_text', 'receipt_footer', 'low_stock_default',
        'expiry_alert_days', 'backup_reminder', 'receipt_printer',
        'whatsapp_number', 'shift_discount_cap_percent',
        'shift_return_limit', 'first_run_guide_state'
    ];
  }
})();

// تصنيف صريح لكل مفتاح إعدادات معروف (2.14.10 — حارس قائمة
// التصدير): ما يُصدَّر هو SETTINGS_KEYS أعلاه فقط، والمفاتيح
// التالية لا تُصدَّر أبدًا. أي مفتاح إعدادات جديد يجب تصنيفه
// هنا أو في SETTINGS_KEYS قبل شحنه — بطارية phase50 تفشل لو
// وجدت مفتاحًا في الكود غير مصنف، فلا يخرج ملف المحاسب ناقصًا
// بصمت ولا تتسرب قيمة سرية.
const NON_EXPORT_SETTINGS_KEYS = [
  'license_key',
  'used_recovery_codes',
  'first_run_training_entered',
  // أرضية الساعة ضد رجوع وقت الجهاز: قيمة داخلية لحماية
  // الترخيص/الأقفال، لا معنى لها عند المحاسب ولا تُصدَّر.
  'clock_floor_ms',
  // علامة قاعدة التدريب: خروجها في ملف تصدير قد يوسم قاعدة
  // حقيقية بالتدريب عند أي استيراد لاحق، فلا تُصدَّر أبدًا.
  'is_training_db'
];

// مفاتيح مركبة ببادئة: أقفال الدخول لكل مستخدم، ومنها حد
// تخمين كلمة المرور الحالية (login_lock:pw_verify:<id>).
const NON_EXPORT_SETTINGS_KEY_PREFIXES = [
  'login_lock:',
  'pw_verify:'
];

// سعر شراء الأدوية في التصدير: عمود medicines.purchase_price
// القديم يبقى صفرًا دائمًا (الإضافة والاستلام لا يكتبانه)، فتصديره
// كما هو كان يصدّر صفرًا يرفضه الاستيراد نفسه («سعر الشراء يجب أن
// يكون أكبر من صفر») فينكسر نقل الأدوية بالتصدير. القاعدة: عمود
// موجب يخرج كما هو؛ وصفر (أو غير موجب) يُستبدل بآخر سعر شراء
// موجب مسجل في purchase_items لنفس الدواء، وإن لم يوجد شراء
// موجب يخرج فارغًا (null) فيقبله الاستيراد بلا سعر شراء. الاستيراد
// نفسه لم يُضعف: صفر صريح في ملف ما زال مرفوضًا.
function lastPositivePurchasePrices(database) {
  const prices = new Map();
  let rows = [];
  try {
    rows = database.prepare(
      'SELECT medicine_id, purchase_price FROM purchase_items ' +
      'WHERE purchase_price > 0 ORDER BY id ASC'
    ).all();
  } catch (error) {
    // قاعدة أقدم بلا جدول بنود شراء: لا بديل، فيخرج السعر فارغًا.
    return prices;
  }
  for (const row of rows) {
    // الترتيب تصاعدي بالمعرف، فآخر كتابة هي أحدث شراء موجب.
    prices.set(row.medicine_id, row.purchase_price);
  }
  return prices;
}

function exportRowValues(name, columns, row, purchasePrices) {
  return columns.map((column) => {
    const value = row[column] === undefined ? null : row[column];
    if (
      name === 'medicines' &&
      column === 'purchase_price' &&
      !(Number(value) > 0)
    ) {
      const last = purchasePrices
        ? purchasePrices.get(row.id)
        : undefined;
      return last === undefined ? null : last;
    }
    return value;
  });
}

function exportTableRows(database, name, columns) {
  const rows = database
    .prepare('SELECT * FROM ' + name + ' ORDER BY rowid')
    .all()
    .filter((row) => name !== 'settings' ||
      EXPORT_SETTINGS_KEYS.includes(row.key));

  const purchasePrices = name === 'medicines'
    ? lastPositivePurchasePrices(database)
    : null;

  return rows.map((row) =>
    exportRowValues(name, columns, row, purchasePrices));
}

function collectExportTables(database) {
  return EXPORT_TABLES.map((name) => {
    const columns = database
      .prepare('PRAGMA table_info(' + name + ')')
      .all()
      .map((column) => column.name);

    const rows = exportTableRows(database, name, columns);

    return { name, columns, rows };
  });
}

// نسخة مجزأة من الجمع للتصدير الشامل
// النسخة المتزامنة تجمّد العملية الرئيسية
// (والواجهة معها) طوال قراءة كل الجداول في قواعد كبيرة؛ هذه
// النسخة تسلّم التحكم لدورة الأحداث بين كل جدولين فتبقى
// الواجهة حية، ومخرجاتها مطابقة للأصلية جدولًا بجدول.
async function collectExportTablesChunked(database) {
  const tables = [];

  for (const name of EXPORT_TABLES) {
    const columns = database
      .prepare('PRAGMA table_info(' + name + ')')
      .all()
      .map((column) => column.name);

    const rows = [];
    let sinceYield = 0;
    const purchasePrices = name === 'medicines'
      ? lastPositivePurchasePrices(database)
      : null;

    for (const row of database
      .prepare('SELECT * FROM ' + name + ' ORDER BY rowid')
      .iterate()) {
      if (name === 'settings' &&
          !EXPORT_SETTINGS_KEYS.includes(row.key)) {
        continue;
      }
      rows.push(exportRowValues(name, columns, row, purchasePrices));
      sinceYield += 1;
      if (sinceYield >= 5000) {
        sinceYield = 0;
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    tables.push({ name, columns, rows });

    await new Promise((resolve) => setImmediate(resolve));
  }

  return tables;
}

// نص CSV لجدول واحد: ترويسة بأسماء الأعمدة ثم الصفوف، باقتباس
// قياسي للحقول المحتوية فواصل أو اقتباسًا أو أسطرًا، وبعلامة BOM
// في المقدمة حتى يقرأ Excel العربيَ صحيحًا.
function buildCsvText(table) {
  const escapeCell = (value) => {
    if (value === null || value === undefined) {
      return '';
    }

    let text = String(value);

    // حقن صيغ CSV: خلية نصية تبدأ بـ = + - @ تُفتح
    // في Excel كصيغة؛ تُسبق بفاصلة عليا. الأرقام لا تُمس.
    if (
      typeof value === 'string' &&
      /^\s*[=+\-@\t\r]/.test(text)
    ) {
      text = "'" + text;
    }

    return /[",\n\r]/.test(text)
      ? '"' + text.replace(/"/g, '""') + '"'
      : text;
  };

  const lines = [table.columns.map(escapeCell).join(',')];

  for (const row of table.rows) {
    lines.push(row.map(escapeCell).join(','));
  }

  return '﻿' + lines.join('\r\n') + '\r\n';
}

// كتابة مجلد CSV: ملف لكل جدول باسم الجدول، بتسليم
// التحكم لدورة الأحداث بين الجداول حتى لا تجمد الواجهة.
function writeExportCsvFolder(dirPath, tables, options) {
  const tmpDir = dirPath + '.tmp-' + process.pid;
  const writeTable = (table) => writeFileAtomic(
    path.join(tmpDir, table.name + '.csv'),
    buildCsvText(table)
  );
  const finish = () => {
    fs.renameSync(tmpDir, dirPath);
    return tables.length;
  };
  const cleanup = () => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (e) { /* لا شيء */ }
  };
  fs.mkdirSync(tmpDir, { recursive: true });
  // المسار المجزأ يعيد وعدًا ويسلّم التحكم بين الجداول حتى
  // لا تجمد الواجهة؛ والمسار المتزامن يبقى كما هو لمن
  // يستدعيه مباشرة.
  if (options && options.chunked) {
    return (async () => {
      try {
        for (const table of tables) {
          writeTable(table);
          await new Promise((resolve) => setImmediate(resolve));
        }
        return finish();
      } catch (error) {
        cleanup();
        throw error;
      }
    })();
  }
  try {
    for (const table of tables) writeTable(table);
    return finish();
  } catch (error) {
    cleanup();
    throw error;
  }
}

// اسم صريح للمسار المجزأ الذي تستخدمه قناة data:exportAll
// مع collectExportTablesChunked.
function writeExportCsvFolderChunked(dirPath, tables) {
  return writeExportCsvFolder(dirPath, tables, { chunked: true });
}
// ===== نهاية نواة التصدير الشامل =====

// التصدير الشامل (للمالك فقط — نفس حارس قنوات النسخ الاحتياطي
// backup:manage): صيغة Excel ‏(ملف xlsx واحد متعدد الأوراق عبر
// buildXlsx) أو صيغة CSV ‏(مجلد فيه ملف لكل جدول). العملية
// تُدقَّق في سجل العمليات بـ data_export.
async function handleExportAll(event, format) {
  requirePermission('backup:manage');
  assertNotTraining('التصدير الشامل');
  return withBackupLock(async () => {

  // لقطة واحدة متسقة: معاملة قراءة حول جمع كل الجداول مع
  // تجميد الكتابة، فلا فاتورة بلا بنودها ولا كتابة تنضم
  // للمعاملة وتتأخر ثباتها. التجميد يرفع قبل حوار الحفظ.
  writesFrozenReason = 'تصدير البيانات';
  let tables;
  try {
    db.exec('BEGIN DEFERRED');
    try {
      tables = await collectExportTablesChunked(db);
      db.exec('COMMIT');
    } catch (collectError) {
      try { db.exec('ROLLBACK'); } catch (e) { /* لا شيء */ }
      throw collectError;
    }
  } finally {
    writesFrozenReason = null;
  }
  const totalRows = tables.reduce((sum, t) => sum + t.rows.length, 0);

  if (format === 'csv') {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'اختيار مجلد لحفظ ملفات CSV المصدَّرة',
      properties: ['openDirectory', 'createDirectory']
    });

    if (result.canceled || !result.filePaths.length) {
      return { canceled: true };
    }

    const dirPath = path.join(
      result.filePaths[0],
      'pharmacy-export-' + backupTimestamp()
    );

    try {
      await writeExportCsvFolder(dirPath, tables, { chunked: true });
    } catch (error) {
      console.error('فشل التصدير الشامل بصيغة CSV:', error);

      // رسالة مترجمة للمستخدم: نص
      // الخطأ الخام كان يصل إنجليزيًا تقنيًا.
      throw new Error(
        'فشل تصدير البيانات إلى CSV: ' +
        userFacingError(error).message
      );
    }

    logAudit(
      'data_export',
      'data',
      null,
      'تصدير شامل للبيانات بصيغة CSV: ' + tables.length +
        ' جدولًا، ' + totalRows + ' صفًا، إلى المجلد ' + dirPath
    );

    return {
      success: true,
      format: 'csv',
      directory: dirPath,
      tables: tables.length,
      rows: totalRows
    };
  }

  const defaultName =
    'pharmacy-export-' + backupTimestamp().slice(0, 13) + '.xlsx';

  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'حفظ التصدير الشامل كملف Excel',
    defaultPath: defaultName,
    filters: [
      { name: 'ملف Excel', extensions: ['xlsx'] }
    ]
  });

  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  try {
    writeFileAtomic(
      result.filePath,
      buildXlsx(tables.map((table) => ({
        name: table.name,
        rows: [table.columns, ...table.rows]
      })))
    );
  } catch (error) {
    console.error('فشل التصدير الشامل بصيغة Excel:', error);

    throw new Error(
      'فشل تصدير البيانات إلى Excel: ' +
      userFacingError(error).message
    );
  }

  logAudit(
    'data_export',
    'data',
    null,
    'تصدير شامل للبيانات بصيغة Excel: ' + tables.length +
      ' جدولًا، ' + totalRows + ' صفًا، إلى الملف ' + result.filePath
  );

  return {
    success: true,
    format: 'xlsx',
    filePath: result.filePath,
    tables: tables.length,
    rows: totalRows
  };
  });
}
ipcMain.handle('data:exportAll', handleExportAll);
ipcMain.handle('export:chunked', handleExportAll);

ipcMain.handle('backup:createManual', async () => {
  requirePermission('backup:manage');
  assertNotTraining('النسخ الاحتياطي اليدوي');
  return withBackupLock(async () => {

  const defaultName =
    'pharmacy-backup-' + backupTimestamp().slice(0, 13) + '.db';

  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'حفظ نسخة احتياطية من قاعدة البيانات',
    defaultPath: defaultName,
    filters: [
      { name: 'قاعدة بيانات SQLite', extensions: ['db'] }
    ]
  });

  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  const destPath = result.filePath;

  try {
    await createVerifiedBackup(destPath);
  } catch (error) {
    console.error('فشل إنشاء نسخة احتياطية يدوية:', error);

    throw new Error(
      'فشل إنشاء النسخة الاحتياطية: ' +
      userFacingError(error).message
    );
  }

  logAudit(
    'backup_create',
    'backup',
    null,
    'نسخة احتياطية يدوية موثقة: ' + destPath
  );

  return { success: true, filePath: destPath };
  });
});

ipcMain.handle('backup:listAuto', () => {
  requirePermission('backup:manage');
  assertNotTraining('عرض النسخ الاحتياطية');

  const dir = backupsDir();

  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.db'))
    .map((name) => {
      const stat = fs.statSync(path.join(dir, name));

      return {
        name,
        kind: name.startsWith('pre-restore-')
          ? 'pre-restore'
          : name.startsWith('pharmacy-auto-')
            ? 'auto'
            : 'other',
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        // نسخة بلا مالك نشط مرفوضة للاستعادة، فلا تُحسب
        // نسخة اليوم في شارة الواجهة (نسخة أول يوم فارغة).
        hasActiveOwner: backupHasActiveOwner(
          path.join(dir, name)
        )
      };
    })
    .sort((a, b) =>
      String(b.modifiedAt).localeCompare(String(a.modifiedAt)) ||
      b.name.localeCompare(a.name));
});

// فتح مجلد النسخ في مستكشف الملفات: نسخ الأمان قبل
// الاستعادة (pre-restore-*) تعيش هناك، والرجوع منها يكون
// باختيارها من حوار الاستعادة نفسه الذي يفتح على المجلد.
ipcMain.handle('backup:openFolder', async () => {
  requirePermission('backup:manage');
  assertNotTraining('فتح مجلد النسخ الاحتياطي');

  const dir = backupsDir();
  const openError = await shell.openPath(dir);
  if (openError) {
    throw new Error(
      'تعذر فتح مجلد النسخ الاحتياطي: ' +
      userFacingError(new Error(openError)).message
    );
  }
  return { success: true, directory: dir };
});

// حالة النسخ الاحتياطي للمالك
// صحة النسخ كانت غير مرئية تمامًا —
// آخر نسخة يدوية (الأهم، لأنها نسخة الفلاشة) لا يعرف المالك
// متى أخذها حتى يفوت الأوان. الآن: آخر نسخة تلقائية من
// ملفات مجلد النسخ، وآخر نسخة يدوية من سجل التدقيق
// (backup_create)، وتنبيه صريح إن مرّت 30 يومًا بلا نسخة
// يدوية (حدّ تنبيه ثابت موثّق هنا، لا إعداد مخفي).
ipcMain.handle('backup:getStatus', () => {
  requirePermission('backup:manage');
  assertNotTraining('حالة النسخ الاحتياطي');

  let lastAuto = null;

  try {
    const dir = backupsDir();
    const autoFiles = autoBackupFiles(dir);

    // آخر نسخة صالحة: نسخة بلا مالك نشط (أول يوم فارغة)
    // مرفوضة للاستعادة فلا تُعرض كآخر نسخة تحمي اليوم.
    const latestValid = autoFiles.find((file) =>
      backupHasActiveOwner(file.fullPath));

    if (latestValid) {
      const stat = fs.statSync(latestValid.fullPath);

      lastAuto = {
        name: latestValid.name,
        at: stat.mtime.toISOString()
      };
    }
  } catch (error) {
    lastAuto = null;
  }

  const manualRow = db.prepare(`
    SELECT created_at
    FROM audit_log
    WHERE action = 'backup_create'
    ORDER BY id DESC
    LIMIT 1
  `).get();

  const lastManualAt = manualRow ? manualRow.created_at : null;

  const MANUAL_BACKUP_STALE_DAYS = 30;
  let manualStale = true;

  if (lastManualAt) {
    const manualTime = new Date(
      String(lastManualAt).replace(' ', 'T') + 'Z'
    ).getTime();

    if (!Number.isNaN(manualTime)) {
      manualStale =
        Date.now() - manualTime >
        MANUAL_BACKUP_STALE_DAYS * 24 * 60 * 60 * 1000;
    }
  }

  return {
    last_auto: lastAuto,
    last_auto_error: lastAutoBackupError,
    last_manual_backup_at: lastManualAt,
    manual_stale: manualStale,
    manual_stale_days: MANUAL_BACKUP_STALE_DAYS
  };
});

ipcMain.handle('backup:restore', async () => {
  requirePermission('backup:manage');
  assertNotTraining('الاستعادة');
  return withBackupLock(async () => {

  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'اختيار ملف نسخة احتياطية للاستعادة',
    // يفتح على مجلد النسخ حيث تعيش نسخ الأمان pre-restore
    // والتلقائية، فالرجوع منها يكون من نفس الحوار.
    defaultPath: backupsDir(),
    properties: ['openFile'],
    filters: [
      { name: 'قاعدة بيانات SQLite', extensions: ['db'] }
    ]
  });

  if (result.canceled || !result.filePaths.length) {
    return { canceled: true };
  }

  const sourcePath = result.filePaths[0];

  const info = inspectRestoreCandidate(sourcePath);

  // تأكيد أخير بهوية الملف قبل أي استبدال.
  const identityLines = restoreIdentityLines(sourcePath, info, false);
  const identityConfirm = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: 'تأكيد استعادة نسخة احتياطية',
    message: 'متأكد إن دي النسخة الصح للاستعادة؟',
    detail: identityLines.join('\n'),
    buttons: ['استعادة هذه النسخة', 'إلغاء'],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  });

  if (identityConfirm.response !== 0) {
    return { canceled: true };
  }

  // من التأكيد حتى الاستبدال الكتابة مجمدة: بيع يُسجل
  // أثناء تجهيز اللقطة كان يضيع عند استبدال الملف.
  writesFrozenReason = 'استعادة نسخة احتياطية';

  // نسخة أمان موثقة من القاعدة الحالية قبل أي استبدال، حتى يمكن
  // الرجوع إليها إن حدث أي خطأ لاحق.
  const dir = backupsDir();
  let safetyPath = path.join(
    dir,
    'pre-restore-' + backupTimestamp() + '.db'
  );
  while (fs.existsSync(safetyPath)) {
    safetyPath = safetyPath.replace(/\.db$/,
      '-' + Math.random().toString(36).slice(2, 6) + '.db');
  }

  try {
    await createVerifiedBackup(safetyPath);
    // تقليم فوري مع حماية نسخة هذه العملية: استعادات
    // فاشلة متكررة لا تكدس نسخ أمان فوق آخر 3.
    prunePreRestoreBackups(dir, safetyPath);
  } catch (error) {
    writesFrozenReason = null;
    console.error('فشل إنشاء نسخة الأمان قبل الاستعادة:', error);

    throw new Error(
      'تعذر إنشاء نسخة أمان من البيانات الحالية، ' +
      'فأُلغيت الاستعادة حفاظًا عليها: ' +
      userFacingError(error).message
    );
  }

  let snapshotPath;
  let restoringUser;
  let restoreOperation;
  try {
    snapshotPath = await createRestoreSnapshot(sourcePath, dir);

    // إعادة فحص الصلاحية لحظة الاستبدال الفعلي: الجلسة قد تكون
    // أُبطلت (تعطيل الحساب مثلًا) منذ بدء العملية الطويلة.
    restoringUser = requirePermission('backup:manage');

    // صف تدقيق الاستعادة نفسه داخل اللقطة قبل الاستبدال
    // بمعرف فريد: فشل قبل الاستبدال لا يترك تدقيقًا كاذبًا
    // في الحالية، وانقطاع بعده يترك تدقيقًا واحدًا ويكمل
    // الإقلاع التالي سطر السجل مرة واحدة.
    restoreOperation = newRestoreOperation({
      sourcePath,
      safetyPath,
      userId: restoringUser.id,
      username: restoringUser.username,
      emergency: false
    });
    plantRestoreAuditInSnapshot(snapshotPath, restoreOperation);
  } catch (error) {
    writesFrozenReason = null;
    if (snapshotPath) {
      removeTempDbFile(snapshotPath);
    }
    throw error;
  }

  // من هنا لا عودة عبر الـ Handlers: نغلق الاتصال ونستبدل الملف
  // ثم نعيد تشغيل التطبيق ليفتح القاعدة المستعادة من الصفر.
  const dbFilePath = db.__dbPath;

  closeDatabase();

  // مسار ملف الاستبدال المؤقت محفوظ خارج كتلة المحاولة
  // 11) حتى تستطيع كتلة الخطأ حذفه إن فشل النسخ في منتصفه.
  const restoreTmpPath = dbFilePath + '.restore-tmp';
  const restoreMarkerPath = path.join(dir, 'restore-pending.json');

  try {
    // علامة استعادة جارية تُكتب وتُزامَن قبل الاستبدال
    // بالمعرف نفسه وسطر السجل الجاهز: انقطاع كهرباء في
    // المنتصف يجدها بدء التشغيل التالي فيرجع لنسخة الأمان
    // بدل قاعدة ممزقة، وانقطاع بعد الاستبدال يكمل سطر
    // السجل لأن صف التدقيق بالمعرف داخل المستعادة.
    writeFileAtomic(restoreMarkerPath, JSON.stringify(
      restoreMarkerFromOperation(restoreOperation)
    ));

    fs.copyFileSync(snapshotPath, restoreTmpPath);
    fsyncFile(restoreTmpPath);

    // حذف بقايا WAL/SHM قبل الاستبدال (الاتصال مغلق ونقطة
    // الحفظ تمت) حتى لا تُقرأ مع القاعدة المستعادة.
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = dbFilePath + suffix;
      if (fs.existsSync(sidecar)) {
        fs.unlinkSync(sidecar);
      }
    }

    // إعادة تسمية فقط — لا نسخ فوق القاعدة الحية أبدًا
    // فشلها يبقي القديمة سليمة كما هي.
    fs.renameSync(restoreTmpPath, dbFilePath);
    fsyncDirBestEffort(path.dirname(dbFilePath));

    // العلامة تبقى حتى إكمال سطر السجل أسفل؛ حذفها هنا
    // كان يضيع إكماله لو قطعت الكهرباء قبل كتابته.
  } catch (error) {
    console.error(
      'فشل استبدال ملف القاعدة أثناء الاستعادة:',
      error
    );

    removeTempDbFile(restoreTmpPath);
    try {
      fs.unlinkSync(restoreMarkerPath);
    } catch (markerError) { /* لا شيء */ }

    // القاعدة القديمة لم تُمس (الاستبدال بإعادة التسمية
    // فقط) — إعادة تشغيل تفتحها كما كانت.
    internalQuit = true;
    app.relaunch();
    app.quit();

    throw new Error(
      'حدث خطأ أثناء استبدال ملف قاعدة البيانات؛ ' +
      'بياناتك الحالية سليمة كما هي وسيعاد تشغيل البرنامج — ' +
      'أعد محاولة الاستعادة بعدها'
    );
  }

  // إكمال سطر restore-log.txt الدائم مرة واحدة بالمعرف
  // الفريد (تدقيق backup_restore مزروع داخل المستعادة
  // أصلًا قبل الاستبدال). تعذر الإكمال هنا لا يمس
  // الاستعادة المكتملة — العلامة تبقى فيكمله الإقلاع
  // التالي.
  if (completeRestoreLog(
    dbFilePath, dir, restoreMarkerFromOperation(restoreOperation)
  ) === 'completed') {
    try {
      fs.unlinkSync(restoreMarkerPath);
    } catch (markerError) { /* الإقلاع التالي ينظفها */ }
  }

  // حذف لقطة الاستعادة وملفيها الجانبيين بعد تثبيتها
  // 11): فحص اللقطة كان يترك -wal/-shm يتيمين بجانب النسخ.
  removeTempDbFile(snapshotPath);

  prunePreRestoreBackups(dir);

  // إغلاق داخلي لإعادة التشغيل بعد الاستعادة
  // يتجاوز تأكيد الخروج كما في مسار التراجع أعلاه.
  internalQuit = true;
  app.relaunch();
  app.quit();

  return { success: true, safetyBackup: safetyPath };
  });
});

// نسخة تلقائية عند بدء التشغيل (أول نسخة في اليوم) — لا تنتظر
// ولا تمنع ظهور النافذة، وفشلها لا يمنع التشغيل.
runAutoBackup('startup');

// نسخة تلقائية دورية كل 12 ساعة أثناء التشغيل
// بطلب المالك): المؤقّت يبدأ من لحظة بدء التشغيل نفسه،
// فالفاصل يُقاس بزمن تشغيل البرنامج لا بساعات الحائط (لا منتصف
// ليل ولا ظهيرة في الجدولة): صيدلية تعمل 09:00–02:00 تأخذ
// نسخة الفتح 09:00 ونسخة دورية نحو 21:00 ونسخة الإغلاق 02:00،
// ومن يعمل أقل من 12 ساعة تكفيه نسختا الفتح والإغلاق. ولا شيء
// يُجدوَل والبرنامج مغلق أصلًا. يُلغى المؤقّت في مسار الإغلاق
// حتى لا يطلق نسخة بعد إغلاق القاعدة (وفوقه حارس dbClosed
// داخل runAutoBackup نفسه)، وunref حتى لا يُبقي العملية حية
// وحده أبدًا.
const AUTO_BACKUP_INTERVAL_MS = 12 * 60 * 60 * 1000;
const autoBackupTimer = setInterval(() => {
  runAutoBackup('interval');
}, AUTO_BACKUP_INTERVAL_MS);

if (typeof autoBackupTimer.unref === 'function') {
  autoBackupTimer.unref();
}

// إغلاق نظيف: عند طلب الإغلاق نمنعه مؤقتًا حتى تنتهي النسخة
// التلقائية عند الإغلاق ونقطة حفظ WAL والإغلاق الآمن للاتصال،
// ثم نكمل الإغلاق. إن كانت القاعدة أُغلقت بالفعل (كما في
// الاستعادة) أو الإغلاق جارٍ، نترك الإغلاق يمر مباشرة.
let quitInProgress = false;

app.on('before-quit', (event) => {
  // إيقاف المؤقّت الدوري أولًا: لا نسخ دورية
  // بعد بدء الإغلاق، حتى في مسارات الخروج المبكر أدناه.
  clearInterval(autoBackupTimer);

  if (!db || dbClosed || quitInProgress) {
    return;
  }

  event.preventDefault();
  quitInProgress = true;

  (async () => {
    await runAutoBackup('shutdown');
    closeDatabase();
  })()
    .catch((error) => {
      console.error('خطأ أثناء إجراءات الإغلاق:', error);
      closeDatabase();
    })
    .finally(() => {
      app.quit();
    });
});

  // وضع التدريب: زرع البيانات الوهمية عند أول دخول ودخول تلقائي
  // بحساب المالك التجريبي — العرض يبدأ من القائمة الرئيسية مباشرة.
  // أي فشل في التجهيز (قرص ممتلئ لحظة الزرع أو كتابة الاسم مثلًا)
  // كان ينهار بالعملية بلا رسالة؛ الآن حوار عربي واضح وخروج
  // آمن: الرجوع للوضع الحقيقي بحذف العلامة وإعادة التشغيل، أو
  // الإغلاق مع بقاء العلامة ليُعاد محاولة التدريب بعد تحرير
  // مساحة. في الحالين لا تُفتح نافذة على قاعدة تدريب ناقصة
  // التجهيز، وبيانات الصيدلية الحقيقية لا تُمس أصلًا.
  if (TRAINING_MODE) {
    try {
      // الوسم قبل الزرع: لو فشل الزرع بامتلاء القرص وتراجعت
      // معاملته، تبقى قاعدة التدريب موسومة فلا تُستعاد فوق
      // الحقيقية، ويُعاد الزرع عند الدخول التالي.
      db.prepare(
        "INSERT OR REPLACE INTO settings (key, value) " +
        "VALUES ('is_training_db', '1')"
      ).run();
      seedTrainingData();
      syncTrainingPharmacyName();

      const demoOwner = db.prepare(
        "SELECT id, username, display_name, role FROM users " +
        "WHERE username = 'demo'"
      ).get();

      if (demoOwner) {
        currentUser = {
          id: demoOwner.id,
          username: demoOwner.username,
          display_name: demoOwner.display_name,
          role: demoOwner.role,
          startedAt: new Date().toISOString()
        };
      }
    } catch (trainingError) {
      console.error('تعذر تجهيز وضع التدريب:', trainingError);
      const choice = dialog.showMessageBoxSync({
        type: 'error',
        title: 'برشامة Bershama',
        message: 'تعذر فتح وضع التدريب',
        detail:
          userFacingError(trainingError).message +
          '\n\nبيانات الصيدلية الحقيقية لم تُمس. ' +
          'تقدر ترجع للوضع الحقيقي دلوقتي، أو تغلق البرنامج ' +
          'وتحرّر مساحة على القرص ثم تفتحه فيكمل دخول التدريب.',
        buttons: ['الرجوع للوضع الحقيقي', 'إغلاق البرنامج'],
        defaultId: 0,
        cancelId: 1,
        noLink: true
      });

      if (choice === 0) {
        try { fs.unlinkSync(TRAINING_FLAG_PATH); } catch (e) {}
        try { fs.unlinkSync(TRAINING_NAME_PATH); } catch (e) {}
        app.relaunch();
        app.exit(0);
      } else {
        app.quit();
      }
      return;
    }
  }

  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});