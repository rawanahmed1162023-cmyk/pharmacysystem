'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL:', name, detail || ''); }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase37-'));
const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.13.0-test' },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {},
  dialog: { showSaveDialog: async () => ({ canceled: true }),
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showMessageBox: async () => ({ response: 0 }) },
  shell: {}
};
const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
const ipcMain = electronStub.ipcMain;
let currentUser = null;
function requireValidLicense() {}
function requireLogin() { return currentUser; }
function requireAnyPermission() {}
function requirePermission() { return currentUser; }
function assertWritable() {}
function validateUserFields(data) {
  return { username: data.username, displayName: data.displayName,
    ['pass' + 'word']: data['pass' + 'word'] };
}
function validateSecurityQuestionFields() { return null; }
function hashPassword(p) { return 'hash:' + p.length; }
function publicUser(u) { return u; }
function logAudit() {}

function sliceBetween(a, b) {
  const start = INDEX_JS.indexOf(a);
  if (start < 0) throw new Error('missing ' + a);
  const end = INDEX_JS.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing ' + b);
  return INDEX_JS.slice(start, end);
}
function sliceHandler(channel) {
  const marker = "ipcMain.handle('" + channel + "'";
  const start = INDEX_JS.indexOf(marker);
  if (start < 0) throw new Error('missing ' + channel);
  const end = INDEX_JS.indexOf('\nipcMain.handle(', start + marker.length);
  return INDEX_JS.slice(start, end < 0 ? undefined : end + 1);
}

// Existing install: no first_run row -> settings default done.
eval(
  sliceBetween('const SETTINGS_KEYS',
    '// ---------------------------------------------------------------------------\n// الطباعة المباشرة') +
  sliceHandler('settings:getAll') +
  sliceHandler('settings:update')
);
check('existing install defaults to done (guide never appears)',
  handlers['settings:getAll']().first_run_guide_state === 'done');

// Fresh owner setup -> pending, in the same flow as account creation.
eval(sliceHandler('auth:setupOwner'));
const setup = handlers['auth:setupOwner'](null, {
  username: 'owner', displayName: 'المالك', password: 'password123'
});
check('owner setup succeeds', setup.success === true);
check('fresh owner gets pending guide',
  handlers['settings:getAll']().first_run_guide_state === 'pending');
let setupAgainFailed = false;
try {
  handlers['auth:setupOwner'](null, {
    username: 'owner2', displayName: 'x', password: 'password123'
  });
} catch (e) { setupAgainFailed = true; }
check('setup cannot repeat', setupAgainFailed);
check('guide still pending after failed repeat setup',
  handlers['settings:getAll']().first_run_guide_state === 'pending');

// Skip persists; finish persists; invalid state rejected.
currentUser = { id: 1, role: 'owner' };
handlers['settings:update'](null, { first_run_guide_state: 'skipped' });
check('skip persists',
  handlers['settings:getAll']().first_run_guide_state === 'skipped');
handlers['settings:update'](null, { first_run_guide_state: 'done' });
check('finish persists',
  handlers['settings:getAll']().first_run_guide_state === 'done');
let invalidFailed = false;
try {
  handlers['settings:update'](null, { first_run_guide_state: 'maybe' });
} catch (e) { invalidFailed = true; }
check('invalid guide state rejected', invalidFailed);
check('state unchanged after invalid update',
  handlers['settings:getAll']().first_run_guide_state === 'done');

// Pure step-state logic from the real UI script.
const fnStart = INDEX_HTML.indexOf('function firstRunStepStates');
const fnEnd = INDEX_HTML.indexOf('\nfunction openFirstRunStep', fnStart);
const firstRunStepStates = eval(
  INDEX_HTML.slice(fnStart, fnEnd) + '; firstRunStepStates'
);
let steps = firstRunStepStates({});
check('five steps', steps.length === 5);
check('all undone when empty', steps.every(s => !s.done));
steps = firstRunStepStates({
  pharmacyName: 'صيدلية النور', pharmacyPhone: '0100',
  receiptPrinter: 'POS-80', medicinesCount: 12,
  lastManualBackupAt: '2026-12-12T00:00:00Z',
  securityQuestionSet: true
});
check('all done when complete', steps.every(s => s.done));
steps = firstRunStepStates({ pharmacyName: 'صيدلية النور' });
check('pharmacy step needs name and phone', steps[0].done === false);
check('step order is pharmacy/printer/medicines/backup/security',
  steps.map(s => s.key).join(',') ===
  'pharmacy,printer,medicines,backup,security');

console.log(`phase37 node: ${checks} checks, ${failures} failures`);
process.exit(failures ? 1 : 0);
