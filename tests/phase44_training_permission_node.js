'use strict';
// المرحلة 44 (2.14.8): صلاحية دخول وضع التدريب قابلة للمنح.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + (detail ? ' :: ' + detail : '')); }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase44-'));
const handlers = {};
let relaunches = 0;
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.14.8-test',
    relaunch: () => { relaunches++; }, exit: () => {} },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; } },
  BrowserWindow: function () {}, dialog: {}, shell: {}
};
const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
const app = electronStub.app;
const ipcMain = electronStub.ipcMain;
const TRAINING_MODE = false;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH = path.join(tempDir, 'training-pharmacy-name.txt');
const TRAINING_PRINTER_PATH = path.join(tempDir, 'training-receipt-printer.txt');
let rendererCartCount = 0;
let rendererPurchaseCartCount = 0;
let rendererStashedCartCount = 0;
let rendererCartIdentity = '';
function clearTrainingSidecars() {
  for (const sidecar of [TRAINING_NAME_PATH, TRAINING_PRINTER_PATH]) {
    try { fs.unlinkSync(sidecar); } catch (e) { /* غائب */ }
  }
}
// نسخة إغلاق اليوم قبل دخول التدريب: الحزام يثبت نجاحها
// (بطارية phase97 تثبت النسخة الحقيقية ورفض فشلها).
async function runAutoBackup() { return true; }
function writeFileAtomic(p, data) { fs.writeFileSync(p, data); }
function assertWritable() {}
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (e) { return { success: false, message: String(e.message || e) }; }
}
function sliceBetween(a, b) {
  const s = INDEX_JS.indexOf(a); if (s < 0) throw new Error(a);
  const e = INDEX_JS.indexOf(b, s + a.length); if (e < 0) throw new Error(b);
  return INDEX_JS.slice(s, e);
}
function sliceHandler(channel) {
  const marker = "ipcMain.handle('" + channel + "'";
  const s = INDEX_JS.indexOf(marker); if (s < 0) throw new Error(channel);
  const e = INDEX_JS.indexOf('\nipcMain.handle(', s + marker.length);
  return INDEX_JS.slice(s, e < 0 ? undefined : e + 1);
}
const combined =
  sliceBetween('const SCRYPT_N', 'let currentUser') +
  sliceBetween('let currentUser', 'const insertAudit') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function normalizeDirectoryName',
    '// مفتاح باركود قانوني') +
  sliceHandler('training:enter') +
  sliceHandler('users:setPermissions');
const exported = {}; const __exports = exported;
eval(combined +
  '\n;__exports.setCurrentUser=(u)=>{currentUser=u;};' +
  '\n__exports.hashPassword=hashPassword;' +
  '\n__exports.permissionsForUser=permissionsForUser;');
function seedUser(username, role) {
  const info = db.prepare(
    'INSERT INTO users (username, display_name, password_hash, role) VALUES (?,?,?,?)'
  ).run(username, username, __exports.hashPassword('password123'), role);
  return db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
}
function asUser(u) {
  __exports.setCurrentUser({ id: u.id, username: u.username,
    display_name: u.display_name, role: u.role,
    permissions_override: u.permissions_override || null });
}
(async () => {
  const owner = seedUser('owner44', 'owner');
  const shift = seedUser('shift44', 'morning');
  check('shift default lacks training:enter',
    !__exports.permissionsForUser(shift).includes('training:enter'));
  check('owner has training:enter',
    __exports.permissionsForUser(owner).includes('training:enter'));

  // وردية بلا صلاحية: رفض خادمي وبلا علم ولا إعادة تشغيل
  asUser(shift);
  let r = await call('training:enter');
  check('shift without permission refused', r.success === false, JSON.stringify(r));
  check('no flag written on refusal', !fs.existsSync(TRAINING_FLAG_PATH));

  // المالك يمنح من معالج الصلاحيات الحقيقي
  asUser(owner);
  r = await call('users:setPermissions',
    { id: shift.id, add: ['training:enter'], remove: [] });
  check('owner grants training:enter', r.success === true, JSON.stringify(r));

  // الممنوحة تدخل (جلسة قديمة بلا تجاوز: القراءة الطازجة تسري)
  asUser(shift);
  r = await call('training:enter');
  check('granted shift enters', r === true, JSON.stringify(r));
  check('flag written on entry', fs.existsSync(TRAINING_FLAG_PATH));
  fs.unlinkSync(TRAINING_FLAG_PATH);

  // السحب يسري فورًا
  asUser(owner);
  r = await call('users:setPermissions',
    { id: shift.id, add: [], remove: [] });
  check('owner revokes', r.success === true, JSON.stringify(r));
  asUser(shift);
  r = await call('training:enter');
  check('revoked shift refused', r.success === false, JSON.stringify(r));
  check('no flag after revoke refusal', !fs.existsSync(TRAINING_FLAG_PATH));

  // المالك يدخل دائمًا
  asUser(owner);
  r = await call('training:enter');
  check('owner enters', r === true, JSON.stringify(r));

  // إدارة المستخدمين ما زالت للمالك فقط
  asUser(shift);
  r = await call('users:setPermissions',
    { id: shift.id, add: ['training:enter'], remove: [] });
  check('shift cannot grant itself', r.success === false, JSON.stringify(r));

  console.log('phase44 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})();
