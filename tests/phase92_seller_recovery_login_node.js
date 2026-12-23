'use strict';

// المرحلة 92: مسار كود البائع من شاشة الدخول واضح وآمن على
// غلطات البشر — التأكيد الغلط لا يستهلك الكود الواحد، لصق
// الكود بمسافات أطراف يصل الخادم قانونيًا، والدوسة المكررة
// لا ترسل مرتين. تُستخرج دالة الواجهة الفعلية وتُشغّل على
// DOM مصغر وواجهة API مسجلة.
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');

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

const helperStart = HTML.indexOf(
  'function clearSecurityRecoverySecrets()');
const helperEnd = HTML.indexOf(
  '// استعادة كلمة مرور المالك بسؤال الأمان', helperStart);
const start = HTML.indexOf('let recoveryInFlight = false;');
const end = HTML.indexOf(
  '// Enter من أي خانة في شاشتي الدخول', start);
if (helperStart < 0 || helperEnd < 0 || start < 0 || end < 0) {
  console.log('FAIL: recovery function slice missing');
  process.exit(1);
}
const source = HTML.slice(helperStart, helperEnd) + '\n' +
  HTML.slice(start, end);

const copyStart = HTML.indexOf('async function doCopyMachineCode');
const copyEnd = HTML.indexOf('// ===== قفل الخمول', copyStart);
if (copyStart < 0 || copyEnd < 0) {
  console.log('FAIL: copy function slice missing');
  process.exit(1);
}
const copySource = HTML.slice(copyStart, copyEnd);

function makeWorld(apiImpl) {
  const elements = {};
  for (const id of [
    'recoveryMessage', 'recoveryCode', 'recoveryNewPassword',
    'recoveryConfirmPassword', 'recoverOwnerPasswordBtn',
    'loginUsername', 'loginPassword', 'recoveryMachineCode',
    'securityAnswer', 'securityNewPassword',
    'securityRecoveryMessage'
  ]) {
    elements[id] = {
      id,
      value: '',
      textContent: '',
      disabled: false,
      focused: false,
      focus() { this.focused = true; }
    };
  }
  const calls = [];
  const document = {
    getElementById: (id) => elements[id]
  };
  const api = {
    recoverOwnerPassword: async (data) => {
      calls.push(data);
      return apiImpl(data);
    }
  };
  const friendlyErrorMessage = (error) => error.message;
  const factory = new Function(
    'document', 'api', 'friendlyErrorMessage',
    source + '\nreturn { recover: doRecoverOwnerPassword,' +
      ' clearRecoverySecrets, clearSecurityRecoverySecrets };'
  );
  const fns = factory(document, api, friendlyErrorMessage);
  return { elements, calls, ...fns };
}

async function main() {
  // تأكيد غلط: لا نداء للخادم أصلًا، فالكود لا يُستهلك.
  let world = makeWorld(async () => ({ success: true }));
  world.elements.recoveryCode.value = 'valid.code';
  world.elements.recoveryNewPassword.value = 'NewOwnerPass92';
  world.elements.recoveryConfirmPassword.value = 'NewOwnerPass29';
  await world.recover();
  check('mismatched confirm never reaches the server',
    world.calls.length === 0, JSON.stringify(world.calls));
  check('mismatch message says the code is still unused',
    world.elements.recoveryMessage.textContent
      .includes('لسه ما اتستخدمش'),
    world.elements.recoveryMessage.textContent);
  check('code stays in place after mismatch',
    world.elements.recoveryCode.value === 'valid.code');
  check('focus returns to confirm field',
    world.elements.recoveryConfirmPassword.focused === true);

  // كلمة قصيرة وكود فارغ بعد القص: لا نداء أيضًا.
  world = makeWorld(async () => ({ success: true }));
  world.elements.recoveryCode.value = '  \n ';
  world.elements.recoveryNewPassword.value = 'NewOwnerPass92';
  world.elements.recoveryConfirmPassword.value = 'NewOwnerPass92';
  await world.recover();
  check('blank pasted code refused in UI',
    world.calls.length === 0 &&
    world.elements.recoveryMessage.textContent.includes('الصق'));
  world.elements.recoveryCode.value = 'valid.code';
  world.elements.recoveryNewPassword.value = 'short';
  world.elements.recoveryConfirmPassword.value = 'short';
  await world.recover();
  check('short password refused before consuming code',
    world.calls.length === 0 &&
    world.elements.recoveryMessage.textContent.includes('8 و200'));

  // لصق بمسافات وسطر أطراف: يصل الخادم الشكل القانوني وحده،
  // والنجاح يملأ اسم المستخدم ويمسح الكود وكلمتي المرور.
  world = makeWorld(async () => ({
    success: true, username: 'owner92'
  }));
  world.elements.recoveryCode.value = ' \nvalid.code\n ';
  world.elements.recoveryNewPassword.value = 'NewOwnerPass92';
  world.elements.recoveryConfirmPassword.value = 'NewOwnerPass92';
  await world.recover();
  check('pasted code trimmed to canonical form',
    world.calls.length === 1 &&
    world.calls[0].code === 'valid.code' &&
    world.calls[0].newPassword === 'NewOwnerPass92',
    JSON.stringify(world.calls));
  check('success fills username and clears secrets',
    world.elements.loginUsername.value === 'owner92' &&
    world.elements.recoveryCode.value === '' &&
    world.elements.recoveryNewPassword.value === '' &&
    world.elements.recoveryConfirmPassword.value === '');
  check('success message names username and focuses login',
    world.elements.recoveryMessage.textContent
      .includes('اسم المستخدم: owner92') &&
    world.elements.loginPassword.focused === true);
  check('button re-enabled after success',
    world.elements.recoverOwnerPasswordBtn.disabled === false);

  // دوسة مكررة أثناء التنفيذ: نداء واحد وزر معطّل حتى الرد.
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  world = makeWorld(async () => {
    await gate;
    return { success: true, username: 'owner92' };
  });
  world.elements.recoveryCode.value = 'valid.code';
  world.elements.recoveryNewPassword.value = 'NewOwnerPass92';
  world.elements.recoveryConfirmPassword.value = 'NewOwnerPass92';
  const first = world.recover();
  const second = world.recover();
  check('double click sends the one-time code once',
    world.calls.length === 1, JSON.stringify(world.calls));
  check('button disabled while recovery runs',
    world.elements.recoverOwnerPasswordBtn.disabled === true);
  release();
  await Promise.all([first, second]);
  check('button re-enabled after double-click run',
    world.elements.recoverOwnerPasswordBtn.disabled === false);

  // خطأ خادم: الحقول تبقى للتصحيح والزر يرجع.
  world = makeWorld(async () => {
    throw new Error('كود الاستعادة غير صحيح');
  });
  world.elements.recoveryCode.value = 'bad.code';
  world.elements.recoveryNewPassword.value = 'NewOwnerPass92';
  world.elements.recoveryConfirmPassword.value = 'NewOwnerPass92';
  await world.recover();
  check('server error keeps fields for correction',
    world.elements.recoveryCode.value === 'bad.code' &&
    world.elements.recoveryNewPassword.value ===
      'NewOwnerPass92' &&
    world.elements.recoveryMessage.textContent
      .includes('غير صحيح'));
  check('button re-enabled after error',
    world.elements.recoverOwnerPasswordBtn.disabled === false);

  // قفل/تبديل اللوحة يمسح الأسرار ويبقي البصمة.
  world = makeWorld(async () => ({ success: true }));
  world.elements.recoveryMachineCode.value = 'ABCDE-FGHIJ';
  world.elements.recoveryCode.value = 'valid.code';
  world.elements.recoveryNewPassword.value = 'NewOwnerPass92';
  world.elements.recoveryConfirmPassword.value = 'NewOwnerPass92';
  world.elements.recoveryMessage.textContent = 'رسالة';
  world.clearRecoverySecrets();
  check('closing seller panel clears code and passwords',
    world.elements.recoveryCode.value === '' &&
    world.elements.recoveryNewPassword.value === '' &&
    world.elements.recoveryConfirmPassword.value === '' &&
    world.elements.recoveryMessage.textContent === '');
  check('fingerprint survives secret clearing',
    world.elements.recoveryMachineCode.value === 'ABCDE-FGHIJ');
  world.elements.securityAnswer.value = 'إجابة سرية طويلة';
  world.elements.securityNewPassword.value = 'NewOwnerPass92';
  world.elements.securityRecoveryMessage.textContent = 'رسالة';
  world.clearSecurityRecoverySecrets();
  check('closing security panel clears answer and password',
    world.elements.securityAnswer.value === '' &&
    world.elements.securityNewPassword.value === '' &&
    world.elements.securityRecoveryMessage.textContent === '');

  // رسالة النسخ صادقة: نتيجة البديل هي الحكم.
  async function copyCase(clipboardImpl, execResult, value) {
    const input = {
      value,
      selected: false,
      select() { this.selected = true; }
    };
    const document = {
      getElementById: () => input,
      execCommand: () => execResult
    };
    const navigator = { clipboard: { writeText: clipboardImpl } };
    const factory = new Function(
      'document', 'navigator',
      copySource + '\nreturn doCopyMachineCode;'
    );
    return factory(document, navigator)('recoveryMachineCode');
  }
  check('clipboard success reports copied',
    await copyCase(async () => {}, false, 'ABCDE') === true);
  check('clipboard refusal plus fallback failure reports not copied',
    await copyCase(
      async () => { throw new Error('denied'); },
      false, 'ABCDE') === false);
  check('fallback success reports copied',
    await copyCase(
      async () => { throw new Error('denied'); },
      true, 'ABCDE') === true);
  check('empty fingerprint reports not copied',
    await copyCase(async () => {}, true, '') === false);

  console.log('phase92 node: ' +
    (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.log('FAIL: phase92 node crashed :: ' +
    (error && error.stack ? error.stack : error));
  process.exit(1);
});
