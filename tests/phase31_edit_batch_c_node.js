'use strict';

// =============================================================
// المرحلة 31 (الإصدار 2.8.0): دفعة تعديلات المالك الثالثة
// 2026-12-11 — بطارية Node بالـ Handlers الحقيقية من
// index.js وقاعدة database.js الحقيقية:
// (1) لوحة قيمة المخزون المنتهي/القريب أُزيلت من التقارير
//     بقرار المالك — المعالج غائب (فحوص الواجهة والتنبيهات
//     الباقية في phase31_edit_batch_c.py).
// (2) استعادة كلمة مرور المالك بسؤال أمان: ضبط عند إعداد
//     الحساب ومن الإعدادات بكلمة المرور الحالية، إجابة
//     مطبّعة تطبيعًا خفيفًا ومخزنة هاشًا، قفل متصاعد بصياغة
//     المالك (5 خطأ = 15 دقيقة، 5 = 30، 5 = ساعة، 5 = قفل
//     نهائي لا يفتحه إلا كود البائع)، تصفير بالدخول الناجح
//     أو الإجابة الصحيحة أو كود البائع، تدقيق كل محاولة،
//     وبقاء كود البائع شغالًا كما هو. مرور وقت القفل يُحاكى
//     بضبط أعمدة الحالة في القاعدة (الحالة محفوظة فيها لا في
//     الذاكرة، فهذا نفسه فحص صمودها عبر إعادة التشغيل).
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    console.log(
      'FAIL: ' + name +
      (detail !== undefined ? ' :: ' + detail : '')
    );
  }
}

function expectError(name, result, needle) {
  check(
    name,
    result && result.success === false &&
      String(result.message || '').includes(needle),
    JSON.stringify(result).slice(0, 240)
  );
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase31-'));
const handlers = {};

const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.8.0-test' },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {}
  },
  BrowserWindow: function () {},
  dialog: {
    showSaveDialog: async () => ({ canceled: true }),
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showMessageBox: async () => ({ response: 0 })
  },
  shell: {}
};

const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return electronStub;
  }
  return originalLoad.call(this, request, parent, isMain);
};

const db = require(path.join(REPO, 'database.js'));
const ipcMain = electronStub.ipcMain;
const TRAINING_MODE = false;

async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return {
      success: false,
      message: String(
        error && error.message ? error.message : error
      )
    };
  }
}

function sliceBetween(startMarker, endMarker) {
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) {
    throw new Error('start marker not found: ' + startMarker);
  }
  const end = INDEX_JS.indexOf(
    endMarker, start + startMarker.length
  );
  if (end < 0) {
    throw new Error('end marker not found: ' + endMarker);
  }
  return INDEX_JS.slice(start, end);
}

const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export({
  type: 'spki', format: 'pem'
});

let licenseRegion = sliceBetween(
  'const LICENSE_PUBLIC_KEY_PEM', 'function requireValidLicense'
);
licenseRegion = licenseRegion.replace(
  /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
  'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;'
);

const combined =
  sliceBetween('const SCRYPT_N', 'let currentUser') +
  sliceBetween('let currentUser', 'const insertAudit') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function normalizeDirectoryName',
    '// مفتاح باركود قانوني') +
  sliceBetween('function validateUserFields', '\n}\n') + '}\n' +
  licenseRegion +
  sliceBetween(
    'function requireValidLicense',
    "ipcMain.handle('license:getStatus'"
  ) +
  sliceBetween(
    "ipcMain.handle('auth:setupOwner'",
    'const LICENSE_PUBLIC_KEY_PEM'
  ) +
  sliceBetween(
    'function verifyRecoveryCode',
    "ipcMain.handle('users:list'"
  );

const exported = {};
const __exports = exported;
eval(
  combined +
  '\n;__exports.setCurrentUser = (u) => { currentUser = u; };' +
  '\n__exports.hashPassword = hashPassword;' +
  '\n__exports.verifyPassword = verifyPassword;' +
  '\n__exports.getMachineCodes = getMachineCodes;' +
  '\n__exports.normalizeSecurityAnswer = normalizeSecurityAnswer;'
);

function signPayload(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
    .toString('base64url');
  const signature = crypto.sign(
    null, Buffer.from(body, 'utf8'), testPair.privateKey
  ).toString('base64url');
  return body + '.' + signature;
}

function ownerRow() {
  return db.prepare(
    "SELECT * FROM users WHERE role = 'owner' ORDER BY id LIMIT 1"
  ).get();
}

function auditRows(action) {
  return db.prepare(
    'SELECT * FROM audit_log WHERE action = ? ORDER BY id'
  ).all(action);
}

async function wrongAnswers(count, label) {
  let last = null;
  for (let i = 0; i < count; i++) {
    last = await call('auth:recoverWithSecurityAnswer', {
      answer: 'إجابة خاطئة ' + label + ' ' + i,
      newPassword: 'whateverpass1'
    });
  }
  return last;
}

// محاكاة مرور وقت القفل: الحالة كلها في أعمدة القاعدة،
// فتقديم نهايته وأرضية الساعة للماضي هو ما يراه البرنامج
// بعد انتظار حقيقي وإعادة تشغيل معًا.
function simulateLockExpiry() {
  const past = Date.now() - 1000;
  db.prepare(`
    UPDATE users
    SET security_recovery_locked_until = ?,
        security_recovery_clock_floor = ?
    WHERE role = 'owner'
  `).run(past, past - 60 * 60 * 1000);
}

async function main() {
  // ترخيص اختباري صالح لهذا الجهاز حتى تمر بوابات الدخول
  // والإعداد والاستعادة كما في الإنتاج.
  const machineRaw = __exports.getMachineCodes()[0]
    .replace(/-/g, '').toUpperCase();
  const licenseKey = signPayload({
    v: 1,
    machine: machineRaw,
    name: 'صيدلية الاختبار',
    issuedAt: new Date().toISOString(),
    expiresAt: null
  });
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('license_key', ?)"
  ).run(licenseKey);

  // ===== قبل أي مالك: الاستعادة بالسؤال غير متاحة =====
  const noOwner = await call('auth:getSecurityQuestion');
  check('no owner yet: question recovery unavailable',
    noOwner && noOwner.available === false,
    JSON.stringify(noOwner));

  // ===== إعداد المالك مع سؤال أمان =====
  const setup = await call('auth:setupOwner', {
    username: 'owner',
    displayName: 'المالك',
    password: 'ownerpass123',
    securityQuestion: 'اسم أول صيدلية اشتغلت فيها؟',
    securityAnswer: '  Cairo   City  '
  });
  check('setup owner with security question succeeds',
    setup && setup.success === true, JSON.stringify(setup));

  let owner = ownerRow();
  check('question stored, answer stored hashed only',
    owner.security_question === 'اسم أول صيدلية اشتغلت فيها؟' &&
    typeof owner.security_answer_hash === 'string' &&
    owner.security_answer_hash.startsWith('scrypt:') &&
    !owner.security_answer_hash.includes('Cairo') &&
    !owner.security_answer_hash.includes('cairo'));
  check('normalized answer verifies against the hash',
    __exports.verifyPassword(
      'cairo city', owner.security_answer_hash
    ));
  check('normalization is light (trim/collapse/lowercase)',
    __exports.normalizeSecurityAnswer('  Cairo   City ') ===
      'cairo city');

  const questionInfo = await call('auth:getSecurityQuestion');
  check('login screen gets the question, unlocked',
    questionInfo && questionInfo.available === true &&
    questionInfo.question === 'اسم أول صيدلية اشتغلت فيها؟' &&
    questionInfo.locked === false,
    JSON.stringify(questionInfo));
  check('question fetch never leaks the answer or its hash',
    !JSON.stringify(questionInfo).includes('cairo') &&
    !JSON.stringify(questionInfo).includes('scrypt'));

  // ===== محاولات لا تحرق العدّاد =====
  const emptyAnswer = await call(
    'auth:recoverWithSecurityAnswer',
    { answer: '   ', newPassword: 'whateverpass1' }
  );
  expectError('empty answer refused', emptyAnswer, 'إجابة');
  const shortPassword = await call(
    'auth:recoverWithSecurityAnswer',
    { answer: 'wrong answer', newPassword: 'short' }
  );
  expectError('short new password refused before answer check',
    shortPassword, '8 و200');
  check('refused submissions do not burn attempts',
    Number(ownerRow().security_recovery_failures) === 0);

  // ===== الدرجة الأولى: 5 خطأ = قفل 15 دقيقة =====
  await wrongAnswers(4, 'tier1');
  owner = ownerRow();
  check('4 wrong answers counted, not locked yet',
    Number(owner.security_recovery_failures) === 4 &&
    Number(owner.security_recovery_locked_until) === 0);
  const fifth = await wrongAnswers(1, 'tier1-last');
  expectError('5th wrong answer locks recovery',
    fifth, '15 دقيقة');
  owner = ownerRow();
  const tier1Ms =
    Number(owner.security_recovery_locked_until) - Date.now();
  check('tier 1 lock is ~15 minutes and persisted in DB',
    Number(owner.security_recovery_failures) === 5 &&
    tier1Ms > 14 * 60 * 1000 && tier1Ms <= 15 * 60 * 1000,
    'tier1Ms=' + tier1Ms);

  const lockedInfo = await call('auth:getSecurityQuestion');
  check('question fetch reports the temporary lock',
    lockedInfo.locked === true &&
    lockedInfo.permanent === false &&
    lockedInfo.remainingMinutes >= 14,
    JSON.stringify(lockedInfo));

  const duringLock = await call(
    'auth:recoverWithSecurityAnswer',
    { answer: 'cairo city', newPassword: 'whateverpass1' }
  );
  expectError('even the correct answer is refused while locked',
    duringLock, 'مقفولة مؤقتًا');
  check('attempt during lock does not burn a new attempt',
    Number(ownerRow().security_recovery_failures) === 5);

  // تأخير ساعة الجهاز لا يقصّر القفل: أرضية الساعة المحفوظة
  // تجعل الوقت الفعّال عند آخر وقت رُصد على الأقل.
  db.prepare(`
    UPDATE users SET security_recovery_clock_floor = ?
    WHERE role = 'owner'
  `).run(Date.now() + 10 * 60 * 1000);
  const flooredInfo = await call('auth:getSecurityQuestion');
  check('clock floor keeps the lock honest (~5 min remain)',
    flooredInfo.locked === true &&
    flooredInfo.remainingMinutes <= 6 &&
    flooredInfo.remainingMinutes >= 4,
    JSON.stringify(flooredInfo));

  // ===== الدرجة الثانية: 5 خطأ = 30 دقيقة =====
  simulateLockExpiry();
  await wrongAnswers(5, 'tier2');
  owner = ownerRow();
  const tier2Ms =
    Number(owner.security_recovery_locked_until) - Date.now();
  check('tier 2 lock is ~30 minutes at 10 failures',
    Number(owner.security_recovery_failures) === 10 &&
    tier2Ms > 29 * 60 * 1000 && tier2Ms <= 30 * 60 * 1000,
    'tier2Ms=' + tier2Ms);

  // ===== الدرجة الثالثة: 5 خطأ = ساعة =====
  simulateLockExpiry();
  await wrongAnswers(5, 'tier3');
  owner = ownerRow();
  const tier3Ms =
    Number(owner.security_recovery_locked_until) - Date.now();
  check('tier 3 lock is ~60 minutes at 15 failures',
    Number(owner.security_recovery_failures) === 15 &&
    tier3Ms > 59 * 60 * 1000 && tier3Ms <= 60 * 60 * 1000,
    'tier3Ms=' + tier3Ms);

  // ===== الدرجة الأخيرة: 5 خطأ = قفل نهائي =====
  simulateLockExpiry();
  const twentieth = await wrongAnswers(5, 'tier4');
  expectError('20th wrong answer locks recovery permanently',
    twentieth, 'نهائيًا');
  owner = ownerRow();
  check('permanent lock persisted at 20 failures',
    Number(owner.security_recovery_failures) === 20 &&
    Number(owner.security_recovery_permanent_lock) === 1);

  const permanentInfo = await call('auth:getSecurityQuestion');
  check('question fetch reports the permanent lock',
    permanentInfo.locked === true &&
    permanentInfo.permanent === true,
    JSON.stringify(permanentInfo));

  const correctButPermanent = await call(
    'auth:recoverWithSecurityAnswer',
    { answer: 'cairo city', newPassword: 'whateverpass1' }
  );
  expectError('correct answer refused after permanent lock',
    correctButPermanent, 'كود الاستعادة من البائع');

  const failedAudit = auditRows(
    'owner_password_recovery_question_failed'
  );
  check('every failed/locked attempt is audit-logged',
    failedAudit.length >= 22,
    'rows=' + failedAudit.length);
  check('audit never contains the answer text',
    !failedAudit.some(row =>
      String(row.details || '').toLowerCase().includes('cairo')));

  // القفل على الاستعادة وحدها: الدخول بكلمة المرور شغال،
  // ونجاحه يصفّر العدّاد والدرجات والقفل النهائي.
  const login = await call('auth:login', {
    username: 'owner', password: 'ownerpass123'
  });
  check('password login still works during recovery lock',
    login && login.username === 'owner', JSON.stringify(login));
  owner = ownerRow();
  check('successful password login resets counter and tiers',
    Number(owner.security_recovery_failures) === 0 &&
    Number(owner.security_recovery_locked_until) === 0 &&
    Number(owner.security_recovery_permanent_lock) === 0);

  // ===== استعادة صحيحة بالإجابة المطبّعة =====
  __exports.setCurrentUser(null);
  const recovered = await call(
    'auth:recoverWithSecurityAnswer',
    { answer: 'CAIRO    CITY', newPassword: 'newownerpass1' }
  );
  check('correct answer (normalized) recovers the password',
    recovered && recovered.success === true,
    JSON.stringify(recovered));
  owner = ownerRow();
  check('password actually changed by question recovery',
    __exports.verifyPassword('newownerpass1', owner.password_hash) &&
    !__exports.verifyPassword('ownerpass123', owner.password_hash));
  check('successful recovery resets the counter',
    Number(owner.security_recovery_failures) === 0);
  check('successful question recovery is audit-logged',
    auditRows('owner_password_recovery_question').length === 1);

  // ===== ضبط/تغيير السؤال من الإعدادات =====
  const shiftInfo = db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES ('shift1', 'وردية', ?, 'morning')
  `).run(__exports.hashPassword('shiftpass123'));
  const shift = db.prepare('SELECT * FROM users WHERE id = ?')
    .get(Number(shiftInfo.lastInsertRowid));

  __exports.setCurrentUser({ ...shift });
  const shiftStatus = await call('auth:getSecurityQuestionStatus');
  expectError('shift account cannot read question status',
    shiftStatus, 'المالك وحده');
  const shiftSet = await call('auth:setSecurityQuestion', {
    securityQuestion: 'سؤال الموظف؟',
    securityAnswer: 'إجابة الموظف',
    currentPassword: 'shiftpass123'
  });
  expectError('shift account cannot set the owner question',
    shiftSet, 'المالك وحده');

  __exports.setCurrentUser({ ...ownerRow() });
  const status = await call('auth:getSecurityQuestionStatus');
  check('owner status shows the current question',
    status && status.isSet === true &&
    status.question === 'اسم أول صيدلية اشتغلت فيها؟',
    JSON.stringify(status));

  const wrongCurrent = await call('auth:setSecurityQuestion', {
    securityQuestion: 'سؤال جديد؟',
    securityAnswer: 'إجابة جديدة',
    currentPassword: 'wrongpassword1'
  });
  expectError('changing the question needs the current password',
    wrongCurrent, 'الحالية غير صحيحة');

  const changed = await call('auth:setSecurityQuestion', {
    securityQuestion: 'مدينة ميلادك؟',
    securityAnswer: 'المنصورة',
    currentPassword: 'newownerpass1'
  });
  check('owner changes the question with current password',
    changed && changed.success === true &&
    changed.question === 'مدينة ميلادك؟',
    JSON.stringify(changed));
  check('question change is audit-logged without the answer',
    auditRows('security_question_set').length === 1 &&
    !String(
      auditRows('security_question_set')[0].details || ''
    ).includes('المنصورة'));

  __exports.setCurrentUser(null);
  const oldAnswer = await call(
    'auth:recoverWithSecurityAnswer',
    { answer: 'cairo city', newPassword: 'whateverpass1' }
  );
  expectError('old answer no longer works after change',
    oldAnswer, 'غير صحيحة');
  const newAnswer = await call(
    'auth:recoverWithSecurityAnswer',
    { answer: ' المنصورة ', newPassword: 'finalownerpass1' }
  );
  check('new answer recovers after change',
    newAnswer && newAnswer.success === true,
    JSON.stringify(newAnswer));

  // ===== تثبيت قديم بلا سؤال: غير متاحة حتى يُضبط =====
  db.prepare(`
    UPDATE users
    SET security_question = NULL, security_answer_hash = NULL
    WHERE role = 'owner'
  `).run();
  const unsetInfo = await call('auth:getSecurityQuestion');
  check('existing install without question: unavailable',
    unsetInfo && unsetInfo.available === false,
    JSON.stringify(unsetInfo));
  const unsetAttempt = await call(
    'auth:recoverWithSecurityAnswer',
    { answer: 'المنصورة', newPassword: 'whateverpass1' }
  );
  expectError('recovery refused until the question is set',
    unsetAttempt, 'غير مضبوط');

  // ===== كود البائع يفتح القفل النهائي ويصفّره =====
  db.prepare(`
    UPDATE users
    SET security_question = 'مدينة ميلادك؟',
        security_answer_hash = ?,
        security_recovery_failures = 20,
        security_recovery_permanent_lock = 1
    WHERE role = 'owner'
  `).run(__exports.hashPassword('المنصورة'));

  const resetCode = signPayload({
    v: 1,
    machine: machineRaw,
    name: 'استعادة',
    kind: 'owner-reset',
    expiresAt: new Date(Date.now() + 2 * 86400000).toISOString()
  });
  const sellerRecovered = await call(
    'auth:recoverOwnerPassword',
    { code: resetCode, newPassword: 'sellerrescue1' }
  );
  check('seller code still recovers as the last resort',
    sellerRecovered && sellerRecovered.success === true,
    JSON.stringify(sellerRecovered));
  owner = ownerRow();
  check('seller recovery clears permanent lock and counter',
    Number(owner.security_recovery_failures) === 0 &&
    Number(owner.security_recovery_permanent_lock) === 0 &&
    __exports.verifyPassword('sellerrescue1', owner.password_hash));

  const afterSeller = await call(
    'auth:recoverWithSecurityAnswer',
    { answer: 'المنصورة', newPassword: 'afterrescue1' }
  );
  check('question recovery works again after seller rescue',
    afterSeller && afterSeller.success === true,
    JSON.stringify(afterSeller));

  console.log(
    'phase31 node: ' + checks + ' checks, ' +
    failures + ' failures'
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
