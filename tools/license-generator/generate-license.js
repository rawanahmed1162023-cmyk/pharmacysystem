#!/usr/bin/env node
// =====================================================================
// أداة البائع لإصدار مفاتيح تفعيل «نظام إدارة الصيدلية».
//
// الاستخدام:
//   node generate-license.js <machineCode> <customerName> [days]
//   node generate-license.js <machineCode> <customerName> --expires YYYY-MM-DD
//   node generate-license.js --reset <machineCode> [days]
//
//   machineCode : بصمة الجهاز التي يعرضها البرنامج على شاشة
//                 التفعيل عند العميل (بشرطات أو بدونها — تُطبَّع هنا).
//   customerName: اسم العميل/الصيدلية كما سيظهر في الترخيص.
//   days        : اختياري — مدة الترخيص بالأيام. غيابه = دائم.
//   --expires   : تاريخ انتهاء صريح (آخر يوم شاملًا) بدل
//                 الأيام — لنقل الملكية حتى يكمل المالك
//                 الجديد نفس تاريخ الانتهاء المتبقي بلا
//                 تقريب أيام يمتد أو ينقص ساعات.
//
//   --reset     : كود استعادة كلمة مرور المالك (الإصدار 2.6.0):
//                 يوقّع حمولة kind:'owner-reset' قصيرة العمر
//                 (يومان افتراضيًا) يستخدمها المالك من شاشة
//                 الدخول لضبط كلمة مرور جديدة عندما ينساها،
//                 بدل أي تدخل خارجي على قاعدة بياناته. الكود
//                 يعمل مرة واحدة فقط على جهاز العميل نفسه.
//
// المفتاح الخاص يُقرأ من متغير البيئة LICENSE_PRIVATE_KEY_PATH
// أو من ملف private-key.pem بجانب هذا السكربت. المفتاح الخاص
// لا يدخل المستودع أبدًا ولا يُشارك مع أي عميل — من يملكه
// يستطيع إصدار تراخيص لأي جهاز.
// =====================================================================
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function fail(message) {
  console.error('خطأ: ' + message);
  process.exit(1);
}

const rawArgs = process.argv.slice(2);
const resetMode = rawArgs[0] === '--reset';

const [machineCode, customerName, daysArg] = resetMode
  ? [rawArgs[1], 'OWNER-RESET', rawArgs[2]]
  : rawArgs;

if (!machineCode || !customerName) {
  fail(
    'الاستخدام: node generate-license.js ' +
    '<machineCode> <customerName> [days]\n' +
    'أو: node generate-license.js --reset <machineCode> [days]'
  );
}

let days = null;
let expiresAtOverride = null;

if (!resetMode && daysArg === '--expires') {
  const dateArg = rawArgs[3];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateArg || ''))) {
    fail('--expires يحتاج تاريخًا بصيغة YYYY-MM-DD');
  }
  const parts = dateArg.split('-').map(Number);
  const endOfDay = new Date(
    parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999);
  if (endOfDay.getFullYear() !== parts[0] ||
      endOfDay.getMonth() !== parts[1] - 1 ||
      endOfDay.getDate() !== parts[2]) {
    fail('تاريخ --expires غير صحيح: ' + dateArg);
  }
  if (endOfDay.getTime() <= Date.now()) {
    fail('تاريخ --expires فات فعلًا: ' + dateArg);
  }
  expiresAtOverride = endOfDay.toISOString();
} else if (daysArg !== undefined) {
  days = Number(daysArg);

  if (!Number.isInteger(days) || days <= 0) {
    fail('عدد الأيام يجب أن يكون عددًا صحيحًا موجبًا');
  }
}

// كود الاستعادة قصير العمر دائمًا: يومان إن لم تُحدَّد مدة،
// ولا يتجاوز 7 أيام أبدًا حتى لا يبقى مفتاحًا دائمًا متنقلًا.
if (resetMode) {
  days = days === null ? 2 : Math.min(days, 7);
}

const keyPath =
  process.env.LICENSE_PRIVATE_KEY_PATH ||
  path.join(__dirname, 'private-key.pem');

if (!fs.existsSync(keyPath)) {
  fail(
    'المفتاح الخاص غير موجود: ' + keyPath + '\n' +
    'حدّد مساره بمتغير البيئة LICENSE_PRIVATE_KEY_PATH أو ضع ' +
    'ملف private-key.pem بجانب الأداة — ولا ترفعه للمستودع أبدًا.'
  );
}

let privateKey;

try {
  privateKey = crypto.createPrivateKey(
    fs.readFileSync(keyPath, 'utf8')
  );
} catch (error) {
  fail('تعذّرت قراءة المفتاح الخاص: ' + error.message);
}

if (privateKey.asymmetricKeyType !== 'ed25519') {
  fail('المفتاح الخاص يجب أن يكون من نوع Ed25519');
}

// نفس تطبيع البرنامج: حروف وأرقام فقط بأحرف كبيرة.
const normalizeMachineCode = (code) =>
  String(code || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();

const machine = normalizeMachineCode(machineCode);

if (machine.length !== 20) {
  fail(
    'بصمة الجهاز غير مكتملة: المتوقع 20 حرفًا بعد إزالة ' +
    'الشرطات، وصل ' + machine.length
  );
}

const now = new Date();

const payload = {
  v: 1,
  // صيغة البصمة الجديدة: البرنامج لا يقبل بهذا الوسم إلا
  // بصمة MachineGuid المعروضة حاليًا متى توفرت، ويرفض
  // البصمة المركبة التاريخية المسجلة عند البائع من قبل.
  // عند التجديد اطلب البصمة الظاهرة على شاشة العميل الآن،
  // لا البصمة القديمة المحفوظة في سجلاتك.
  fingerprintVersion: 2,
  machine,
  name: customerName,
  issuedAt: now.toISOString(),
  expiresAt: expiresAtOverride || (days
    ? new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString()
    : null)
};

if (resetMode) {
  payload.kind = 'owner-reset';
}

const payloadB64 = Buffer
  .from(JSON.stringify(payload), 'utf8')
  .toString('base64url');

const signature = crypto.sign(
  null,
  Buffer.from(payloadB64, 'utf8'),
  privateKey
);

// المخرج الوحيد على stdout: مفتاح الترخيص نفسه، جاهزًا للإرسال
// إلى العميل ليلصقه في شاشة التفعيل.
console.log(payloadB64 + '.' + signature.toString('base64url'));
