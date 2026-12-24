#!/usr/bin/env node
'use strict';
// Phase 150: نقل بصمة الترخيص لصيغة أقوى.
// البصمة المركبة التاريخية (hostname+MAC+CPU) قابلة
// للانتحال، فلا تُقبل لإصدار جديد متى توفر MachineGuid،
// والصادر قبل قطع 2026-12-25 يبقى مقبولًا بلا كسر قائم.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const GENERATOR = fs.readFileSync(
  path.join(REPO, 'tools/license-generator/generate-license.js'),
  'utf8');
const SELLER_GUIDE = fs.readFileSync(
  path.join(REPO, 'SELLER_GUIDE.md'), 'utf8');

let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}

// محاكاة Windows ببصمتين مختلفتين فعلًا: MachineGuid ثابت
// ومركّبة من hostname/MAC/CPU.
Object.defineProperty(process, 'platform', { value: 'win32' });
const os = {
  hostname: () => 'PHARMACY-PC',
  networkInterfaces: () => ({
    Ethernet: [{
      internal: false,
      mac: 'aa:bb:cc:dd:ee:ff'
    }]
  }),
  cpus: () => [{ model: 'Trial CPU' }]
};
const execFileSync = () =>
  '    MachineGuid    REG_SZ    ' +
  '11111111-2222-3333-4444-555555555555\r\n';
const effectiveNowMs = () => Date.parse('2026-12-26T12:00:00.000Z');

const combined = sliceBetween(
  INDEX_JS,
  "const LICENSE_SETTING_KEY = 'license_key';",
  '\nfunction readStoredLicenseKey()'
);
const __exports = {};
eval(combined + `
;__exports.getMachineCodes = getMachineCodes;
;__exports.getGuidMachineCode = getGuidMachineCode;
;__exports.verifyLicenseKeyForThisMachine =
  verifyLicenseKeyForThisMachine;
;__exports.cutoff = LEGACY_MACHINE_CODE_CUTOFF_MS;
;__exports.normalizeMachineCode = normalizeMachineCode;
`);

const codes = __exports.getMachineCodes();
const guidCode = __exports.getGuidMachineCode();
const legacyCode = codes.find((code) => code !== guidCode);
check('guid code is displayed first', codes[0] === guidCode,
  JSON.stringify(codes));
check('legacy composite differs from guid code',
  Boolean(legacyCode) && legacyCode !== guidCode,
  JSON.stringify(codes));
check('cutoff is 2026-12-25 UTC',
  __exports.cutoff === Date.parse('2026-12-25T00:00:00.000Z'));

const pair = crypto.generateKeyPairSync('ed25519');
const pubPem = pair.publicKey.export({ type: 'spki', format: 'pem' });
function sign(payload) {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8')
    .toString('base64url');
  const sig = crypto.sign(null, Buffer.from(b64, 'utf8'),
    pair.privateKey);
  return b64 + '.' + sig.toString('base64url');
}
const future = '2027-12-26T00:00:00.000Z';
const past = '2026-12-20T00:00:00.000Z';
function licence(machine, issuedAt, extra) {
  return sign(Object.assign({
    v: 1,
    machine,
    name: 'Trial Pharmacy',
    issuedAt,
    expiresAt: future
  }, extra || {}));
}
function verify(key) {
  return __exports.verifyLicenseKeyForThisMachine(key, pubPem);
}

// قائم قبل القطع بالمركبة: يفضل شغالًا، دائمًا أو محددًا.
check('pre-cutoff legacy licence still valid',
  verify(licence(legacyCode, '2026-12-24T23:59:59.000Z')).valid);
check('pre-cutoff legacy permanent licence still valid',
  verify(sign({
    v: 1, machine: legacyCode, name: 'Trial',
    issuedAt: '2026-01-01T00:00:00.000Z', expiresAt: null
  })).valid);

// إصدار جديد بالمركبة: مرفوض بالوسم وبالتاريخ معًا،
// وبالمولّد القديم غير الموسوم بعد القطع أيضًا.
check('post-cutoff legacy licence rejected',
  verify(licence(legacyCode, '2026-12-25T00:00:00.000Z'))
    .reason === 'machine');
check('fingerprintVersion 2 legacy rejected even if backdated',
  verify(licence(legacyCode, '2026-12-20T00:00:00.000Z',
    { fingerprintVersion: 2 })).reason === 'machine');
check('legacy licence without issuedAt rejected',
  verify(sign({
    v: 1, machine: legacyCode, name: 'Trial', expiresAt: future
  })).reason === 'machine');
check('legacy licence with invalid issuedAt rejected',
  verify(licence(legacyCode, 'not-a-date')).reason === 'machine');

// الصيغة الأقوى: MachineGuid يقبل قبل القطع وبعده وبالوسم.
check('guid licence post-cutoff valid',
  verify(licence(guidCode, '2026-12-26T00:00:00.000Z',
    { fingerprintVersion: 2 })).valid);
check('guid licence pre-cutoff valid',
  verify(licence(guidCode, '2026-12-20T00:00:00.000Z')).valid);
check('guid licence without issuedAt still valid',
  verify(sign({
    v: 1, machine: guidCode, name: 'Trial', expiresAt: future
  })).valid);

// منتهٍ قائم بالمركبة قبل القطع يظهر منتهيًا لا جهازًا آخر،
// حتى يدخل وضع القراءة ويجدد؛ ومنتهٍ جديد بالمركبة جهاز آخر.
const expiredLegacy = verify(sign({
  v: 1, machine: legacyCode, name: 'Trial',
  issuedAt: '2025-12-20T00:00:00.000Z', expiresAt: past
}));
check('pre-cutoff expired legacy reports expired with payload',
  expiredLegacy.reason === 'expired' && Boolean(expiredLegacy.payload));
check('post-cutoff expired legacy reports machine',
  verify(sign({
    v: 1, machine: legacyCode, name: 'Trial',
    issuedAt: '2026-12-26T00:00:00.000Z', expiresAt: past,
    fingerprintVersion: 2
  })).reason === 'machine');

// كود استعادة ليس ترخيصًا حتى لو صدر بالمركبة بعد القطع.
check('owner-reset code refused as licence with kind reason',
  verify(sign({
    v: 1, machine: legacyCode, name: 'OWNER-RESET',
    kind: 'owner-reset', issuedAt: '2026-12-26T00:00:00.000Z',
    expiresAt: future, fingerprintVersion: 2
  })).reason === 'kind');

// توقيع فاسد لا يمر بأي بصمة.
const forged = licence(guidCode, '2026-12-26T00:00:00.000Z',
  { fingerprintVersion: 2 }).split('.')[0] + '.' +
  Buffer.alloc(64, 7).toString('base64url');
check('forged signature rejected',
  verify(forged).reason === 'signature');

// كود استعادة المالك على نفس القطع: قبل القطع بالمركبة
// يعمل، وبعده لا يعمل إلا ببصمة MachineGuid.
const LICENSE_PUBLIC_KEY_PEM = pubPem;
const getMachineCodes = __exports.getMachineCodes;
const getGuidMachineCode = __exports.getGuidMachineCode;
const normalizeMachineCode = __exports.normalizeMachineCode;
const LEGACY_MACHINE_CODE_CUTOFF_MS = __exports.cutoff;
const recoveryCombined = sliceBetween(
  INDEX_JS,
  'function verifyRecoveryCode(code) {',
  "\nipcMain.handle('auth:recoverOwnerPassword'"
);
const __recovery = {};
eval(recoveryCombined + `
;__recovery.verifyRecoveryCode = verifyRecoveryCode;
`);
function recovery(machine, issuedAt, extra) {
  return sign(Object.assign({
    v: 1,
    kind: 'owner-reset',
    machine,
    name: 'OWNER-RESET',
    issuedAt,
    expiresAt: future
  }, extra || {}));
}
check('pre-cutoff legacy recovery code valid',
  Boolean(__recovery.verifyRecoveryCode(
    recovery(legacyCode, '2026-12-24T12:00:00.000Z'))));
check('post-cutoff legacy recovery code rejected',
  __recovery.verifyRecoveryCode(
    recovery(legacyCode, '2026-12-26T12:00:00.000Z',
      { fingerprintVersion: 2 })) === null);
check('guid recovery code valid',
  Boolean(__recovery.verifyRecoveryCode(
    recovery(guidCode, '2026-12-26T12:00:00.000Z',
      { fingerprintVersion: 2 }))));

// غياب MachineGuid: المركّبة هي المعروضة أصلًا، فلا
// يُحبس الجهاز ولو كان الإصدار جديدًا موسومًا بعد القطع.
(function absentGuid() {
  Object.defineProperty(process, 'platform', { value: 'linux' });
  const os = {
    hostname: () => 'PHARMACY-PC',
    networkInterfaces: () => ({
      Ethernet: [{ internal: false, mac: 'aa:bb:cc:dd:ee:ff' }]
    }),
    cpus: () => [{ model: 'Trial CPU' }]
  };
  const execFileSync = () => {
    throw new Error('no registry');
  };
  const effectiveNowMs = () =>
    Date.parse('2026-12-26T12:00:00.000Z');
  const absentExports = {};
  eval(combined + `
  ;absentExports.getMachineCodes = getMachineCodes;
  ;absentExports.getGuidMachineCode = getGuidMachineCode;
  ;absentExports.verifyLicenseKeyForThisMachine =
    verifyLicenseKeyForThisMachine;
  `);
  const absentCodes = absentExports.getMachineCodes();
  check('absent guid exposes only composite code',
    absentExports.getGuidMachineCode() === null &&
    absentCodes.length === 1,
    JSON.stringify(absentCodes));
  check('absent guid new marked composite licence valid',
    absentExports.verifyLicenseKeyForThisMachine(
      licence(absentCodes[0], '2026-12-26T00:00:00.000Z',
        { fingerprintVersion: 2 }), pubPem).valid);
  Object.defineProperty(process, 'platform', { value: 'win32' });
})();

// المولّد والدليل مربوطان بالصيغة الجديدة.
check('generator stamps fingerprintVersion 2',
  /fingerprintVersion:\s*2/.test(GENERATOR));
check('seller guide renewal asks current displayed code',
  SELLER_GUIDE.includes('لا تصدر من بصمة قديمة مسجلة عندك'));

console.log(
  'phase150 license fingerprint: ' +
  (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
