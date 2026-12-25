'use strict';

// الجزء الثالث: حدث تسوية المالك نفسه يقطع سلسلة الدرج،
// حتى بلا حركة درج بين التقفيل والتسوية. كل سيناريو في
// عملية وقاعدة وهمية مستقلتين، بالمعالجات الحقيقية من
// index.js على database.js الحقيقية.

const { spawnSync } = require('child_process');

const SCENARIOS = [
  'S18', 'S17', 'two-shortage-days', 'zero-after-closing',
  'zero-then-closing', 'no-closing', 'negative-expected',
  'home-matches-count', 'day-totals-after-closing',
  'settlement-inside-closing', 'past-zero-closing',
  'legacy-equal-cutoff', 'legacy-zero-then-closing'
];

if (!process.env.PHASE65_SCENARIO) {
  let failures = 0;
  for (const scenario of SCENARIOS) {
    const result = spawnSync(process.execPath, [__filename], {
      env: { ...process.env, PHASE65_SCENARIO: scenario },
      encoding: 'utf8',
      timeout: 120000
    });
    process.stdout.write(result.stdout || '');
    if (result.status !== 0) {
      failures++;
      process.stderr.write(result.stderr || '');
    }
  }
  console.log(
    'phase65 settlement chain: ' + SCENARIOS.length +
    ' scenarios, ' + failures + ' failed scenarios'
  );
  process.exit(failures ? 1 : 0);
}

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const scenario = process.env.PHASE65_SCENARIO;

let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL [' + scenario + '] ' + name +
      (detail !== undefined ? ' :: ' + detail : ''));
  }
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase65-'));
const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => 'phase65-test' },
  ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
  BrowserWindow: function () {},
  dialog: {},
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};

const db = require(path.join(REPO, 'database.js'));
const app = electronStub.app;
const dialog = electronStub.dialog;
const ipcMain = electronStub.ipcMain;
const mainWindow = null;
const TRAINING_MODE = false;

async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return {
      success: false,
      message: String(error && error.message ? error.message : error)
    };
  }
}

function sliceBetween(startMarker, endMarker) {
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) throw new Error('start marker not found: ' + startMarker);
  const end = INDEX_JS.indexOf(endMarker, start + startMarker.length);
  if (end < 0) throw new Error('end marker not found: ' + endMarker);
  return INDEX_JS.slice(start, end);
}
function sliceHandler(channel) {
  const startMarker = "ipcMain.handle('" + channel + "'";
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) throw new Error('handler not found: ' + channel);
  const end = INDEX_JS.indexOf(
    '\nipcMain.handle(', start + startMarker.length);
  return INDEX_JS.slice(start, end < 0 ? undefined : end + 1);
}

const combined =
  sliceBetween('const SCRYPT_N', 'let currentUser') +
  sliceBetween('let currentUser', 'const insertAudit') +
  sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function normalizeDirectoryName',
    '// مفتاح باركود قانوني') +
  sliceBetween('function hasMoreThanTwoDecimals',
    '// مبلغ الخصم نفسه') +
  sliceBetween('function salesPeriodBounds',
    'function salesPeriodFilter') +
  sliceBetween('function utcBoundText',
    '// تاريخ حقيقي بصيغة') +
  sliceBetween('function shiftChainContext',
    "ipcMain.handle('reports:shiftSummary'") +
  sliceHandler('reports:shiftSummary') +
  sliceHandler('reports:closeShift') +
  sliceHandler('reports:getShiftClosings') +
  sliceHandler('reports:ownerSettlement') +
  sliceHandler('reports:getHomeSummary') +
  sliceHandler('treasury:getSummary');

const exported = {};
const __exports = exported;
eval(
  combined +
  '\n;__exports.setCurrentUser = (u) => { currentUser = u; };' +
  '\n__exports.hashPassword = hashPassword;'
);

function seedUser(username, displayName, role) {
  const info = db.prepare(
    'INSERT INTO users (username, display_name, password_hash, role) ' +
    'VALUES (?, ?, ?, ?)'
  ).run(username, displayName,
    __exports.hashPassword('password123'), role);
  return db.prepare('SELECT * FROM users WHERE id = ?')
    .get(Number(info.lastInsertRowid));
}
const owner = seedUser('owner65', 'المالك', 'owner');
const cashier = seedUser('cashier65', 'الكاشير', 'morning');
function asUser(user) {
  __exports.setCurrentUser(user ? { ...user } : null);
}

const iso = (ms) => new Date(ms).toISOString();
const sqlTime = (ms) => iso(ms).slice(0, 19).replace('T', ' ');
const ago = (seconds) => Date.now() - seconds * 1000;

const insertSale = db.prepare(
  'INSERT INTO sales (total, paid_cash, paid_card, paid_wallet, ' +
  'paid_instapay, created_by, created_at) VALUES (?, ?, ?, 0, 0, ?, ?)'
);
const insertCashbox = db.prepare(
  'INSERT INTO cashbox_transactions ' +
  '(direction, source, amount, created_by, created_at) ' +
  'VALUES (?, ?, ?, ?, ?)'
);
function sale(cash, card, atMs, user) {
  const actor = user || cashier;
  insertSale.run(cash + card, cash, card, actor.id, sqlTime(atMs));
  if (cash > 0) {
    insertCashbox.run('in', 'sale', cash, actor.id, sqlTime(atMs));
  }
}
async function close(counted, fromMs, toMs, user) {
  asUser(user || cashier);
  return call('reports:closeShift', {
    counted, from: iso(fromMs), to: iso(toMs)
  });
}
async function summary(fromMs, toMs, user) {
  asUser(user || cashier);
  const payload = { from: iso(fromMs) };
  if (toMs) payload.to = iso(toMs);
  return call('reports:shiftSummary', payload);
}
async function home() {
  asUser(owner);
  return call('reports:getHomeSummary');
}
async function treasury() {
  asUser(owner);
  return call('treasury:getSummary');
}
// التسوية تقع الآن بالمعالج الحقيقي، ثم يُرجع ختمها لمحاكاة
// مرور وقت قبل بيع/تقفيل لاحقين. ترتيب التدقيق لا يتغير.
async function settleBackdated(secondsAgo) {
  asUser(owner);
  const settlement = await call('reports:ownerSettlement');
  if (settlement && settlement.id) {
    const atMs = ago(secondsAgo);
    db.prepare(
      'UPDATE owner_settlements SET created_at = ? WHERE id = ?'
    ).run(iso(atMs), settlement.id);
    db.prepare(
      "UPDATE cashbox_transactions SET created_at = ? " +
      "WHERE source = 'owner_settlement' AND reference_id = ?"
    ).run(sqlTime(atMs), settlement.id);
  }
  return settlement;
}

async function main() {
  if (scenario === 'S18') {
    sale(1000, 0, ago(180));
    const first = await close(1000, ago(240), ago(120));
    eq('first closing variance 0', first.variance, 0);
    const settlement = await settleBackdated(110);
    eq('settlement receives 1000', settlement.amount, 1000);
    sale(200, 0, ago(90));
    const next = await summary(ago(100));
    eq('S18 opening 0', next.opening_counted, 0);
    eq('S18 expected 200', next.expected_drawer_total, 200);
    eq('S18 day cash 200', next.day_cash_total, 200);
    check('S18 settlement id present', next.settlement_id === settlement.id,
      JSON.stringify(next));
    const honest = await close(200, ago(100), ago(10));
    eq('S18 honest closing opening 0', honest.opening, 0);
    eq('S18 honest closing expected 200', honest.expected, 200);
    eq('S18 honest closing variance 0', honest.variance, 0);
  } else if (scenario === 'S17') {
    sale(1000, 0, ago(180));
    await close(1000, ago(240), ago(120));
    const first = await settleBackdated(110);
    eq('first settlement 1000', first.amount, 1000);
    sale(200, 0, ago(90));
    asUser(owner);
    const second = await call('reports:ownerSettlement');
    eq('S17 second settlement receives 200 not 1200', second.amount, 200);
    eq('S17 second settlement expected 200', second.expected, 200);
    const after = await summary(ago(80));
    eq('after second settlement opening 0', after.opening_counted, 0);
    eq('after second settlement expected 0',
      after.expected_drawer_total, 0);
  } else if (scenario === 'two-shortage-days') {
    sale(1000, 0, ago(600));
    const day1 = await close(800, ago(660), ago(540));
    eq('day1 variance -200', day1.variance, -200);
    const settle1 = await settleBackdated(530);
    eq('day1 settlement 800', settle1.amount, 800);
    eq('home after day1 settlement 0', (await home()).drawer_balance, 0);
    sale(1000, 0, ago(300));
    const day2Summary = await summary(ago(360));
    eq('day2 opening 0', day2Summary.opening_counted, 0);
    eq('day2 expected 1000', day2Summary.expected_drawer_total, 1000);
    const day2 = await close(800, ago(360), ago(240));
    eq('day2 variance -200 not inflated', day2.variance, -200);
    const settle2 = await settleBackdated(230);
    eq('day2 settlement 800', settle2.amount, 800);
    eq('home after day2 settlement 0', (await home()).drawer_balance, 0);
  } else if (scenario === 'zero-after-closing') {
    await close(0, ago(240), ago(180));
    const settlement = await settleBackdated(170);
    eq('zero settlement amount 0', settlement.amount, 0);
    eq('zero settlement expected 0', settlement.expected, 0);
    sale(200, 0, ago(90));
    const next = await summary(ago(100));
    eq('zero settlement opening 0', next.opening_counted, 0);
    eq('zero settlement expected 200', next.expected_drawer_total, 200);
    eq('zero settlement day cash 200', next.day_cash_total, 200);
  } else if (scenario === 'zero-then-closing') {
    const settlement = await settleBackdated(240);
    eq('zero settlement amount 0', settlement.amount, 0);
    const closing = await close(500, ago(180), ago(120));
    eq('closing after zero settlement counted 500',
      closing.counted, 500);
    const next = await summary(ago(60));
    eq('zero settlement does not erase later counted opening',
      next.opening_counted, 500);
    eq('expected keeps later counted 500',
      next.expected_drawer_total, 500);
    eq('home keeps later counted 500', (await home()).drawer_balance, 500);
  } else if (scenario === 'no-closing') {
    sale(1000, 0, ago(300));
    const settlement = await settleBackdated(240);
    eq('settlement without closing receives 1000',
      settlement.amount, 1000);
    const after = await summary(ago(180));
    eq('no-closing settlement opening 0', after.opening_counted, 0);
    eq('no-closing settlement expected 0',
      after.expected_drawer_total, 0);
    sale(200, 0, ago(90));
    asUser(owner);
    const second = await call('reports:ownerSettlement');
    eq('second settlement without closing receives 200',
      second.amount, 200);
  } else if (scenario === 'negative-expected') {
    insertCashbox.run('out', 'manual', 400, owner.id, sqlTime(ago(300)));
    const settlement = await settleBackdated(240);
    eq('negative expected settlement amount 0', settlement.amount, 0);
    eq('negative expected recorded -400', settlement.expected, -400);
    const after = await summary(ago(180));
    eq('negative settlement opening 0', after.opening_counted, 0);
    eq('negative settlement expected reset 0',
      after.expected_drawer_total, 0);
    eq('home after negative settlement 0',
      (await home()).drawer_balance, 0);
    sale(200, 0, ago(90));
    const next = await summary(ago(100));
    eq('sale after negative settlement expected 200',
      next.expected_drawer_total, 200);
  } else if (scenario === 'home-matches-count') {
    sale(1000, 0, ago(300));
    eq('home before closing 1000', (await home()).drawer_balance, 1000);
    await close(800, ago(360), ago(240));
    eq('home matches counted 800 after shortage closing',
      (await home()).drawer_balance, 800);
    eq('treasury matches counted 800 after shortage closing',
      (await treasury()).balance, 800);
    const settlement = await settleBackdated(230);
    eq('settlement receives counted 800', settlement.amount, 800);
    eq('home 0 after settlement', (await home()).drawer_balance, 0);
    eq('treasury 0 after settlement', (await treasury()).balance, 0);
    sale(200, 0, ago(90));
    eq('home 200 after new sale', (await home()).drawer_balance, 200);
    eq('treasury 200 after new sale', (await treasury()).balance, 200);
  } else if (scenario === 'day-totals-after-closing') {
    sale(1000, 1000, ago(600));
    await close(1000, ago(660), ago(540));
    await settleBackdated(530);
    sale(200, 200, ago(300));
    const closing = await close(200, ago(360), ago(240));
    eq('closing after settlement variance 0', closing.variance, 0);
    const next = await summary(ago(180));
    eq('opening after post-settlement closing 200',
      next.opening_counted, 200);
    eq('expected after post-settlement closing 200',
      next.expected_drawer_total, 200);
    // قاعدة 2026-12-25: التقفيل يبدأ فترة نظيفة بلا
    // إعادة عدّ، فإجماليات الفترة بعده صفر لا 200 التسوية.
    eq('period cash reset after closing 0', next.day_cash_total, 0);
    eq('period card reset after closing 0', next.day_card_total, 0);
  } else if (scenario === 'settlement-inside-closing') {
    sale(1000, 0, ago(600));
    await settleBackdated(540);
    sale(200, 0, ago(300));
    const closing = await close(200, ago(660), ago(240));
    eq('closing spanning settlement expected 200', closing.expected, 200);
    eq('closing spanning settlement variance 0', closing.variance, 0);
    const next = await summary(ago(180));
    eq('opening after spanning closing 200', next.opening_counted, 200);
    eq('period cash reset after spanning closing 0',
      next.day_cash_total, 0);
  } else if (scenario === 'past-zero-closing') {
    sale(1000, 0, ago(600));
    await close(1000, ago(660), ago(540));
    const refused = await close(5000, ago(480), ago(480));
    check('past zero-length closing refused',
      refused && refused.success === false &&
        String(refused.message).includes('صفرية وفي الماضي'),
      JSON.stringify(refused));
    // صف قديم مزروع قبل الإصلاح: لا يصلح أساسًا للسلسلة.
    db.prepare(
      'INSERT INTO shift_closings (user_id, username, display_name, ' +
      'period_from, period_to, opening_cents, expected_cents, ' +
      'counted_cents, variance_cents, cashbox_cutoff_id, created_at) ' +
      'VALUES (?, ?, ?, ?, ?, 0, 0, 500000, 500000, ?, CURRENT_TIMESTAMP)'
    ).run(cashier.id, cashier.username, cashier.display_name,
      iso(ago(480)), iso(ago(480)),
      db.prepare('SELECT MAX(id) AS id FROM cashbox_transactions')
        .get().id);
    sale(200, 0, ago(300));
    const next = await summary(ago(360));
    eq('legacy past zero closing ignored opening 1000',
      next.opening_counted, 1000);
    eq('legacy past zero closing ignored expected 1200',
      next.expected_drawer_total, 1200);
    eq('home ignores legacy past zero closing',
      (await home()).drawer_balance, 1200);
  } else if (scenario === 'legacy-equal-cutoff') {
    const yesterday = Date.now() - 86400000;
    sale(1000, 0, yesterday);
    const cutoff = db.prepare(
      'SELECT MAX(id) AS id FROM cashbox_transactions'
    ).get().id;
    db.prepare(
      'INSERT INTO shift_closings (user_id, username, display_name, ' +
      'period_from, period_to, opening_cents, expected_cents, ' +
      'counted_cents, variance_cents, cashbox_cutoff_id, created_at) ' +
      'VALUES (?, ?, ?, ?, ?, 0, 100000, 100000, 0, ?, ?)'
    ).run(cashier.id, cashier.username, cashier.display_name,
      iso(yesterday - 3600000), iso(yesterday), cutoff,
      sqlTime(yesterday));
    db.prepare(
      'INSERT INTO owner_settlements (amount_cents, expected_cents, ' +
      'created_by, username, created_at, cashbox_cutoff_id) ' +
      'VALUES (100000, 100000, ?, ?, ?, ?)'
    ).run(owner.id, owner.username, iso(yesterday), cutoff);
    sale(200, 0, ago(90));
    const next = await summary(ago(180));
    eq('legacy equal cutoff opening 0', next.opening_counted, 0);
    eq('legacy equal cutoff expected 200',
      next.expected_drawer_total, 200);
  } else if (scenario === 'legacy-zero-then-closing') {
    const yesterday = Date.now() - 86400000;
    db.prepare(
      'INSERT INTO owner_settlements (amount_cents, expected_cents, ' +
      'created_by, username, created_at, cashbox_cutoff_id) ' +
      'VALUES (0, 0, ?, ?, ?, 0)'
    ).run(owner.id, owner.username, iso(yesterday));
    db.prepare(
      'INSERT INTO shift_closings (user_id, username, display_name, ' +
      'period_from, period_to, opening_cents, expected_cents, ' +
      'counted_cents, variance_cents, cashbox_cutoff_id, created_at) ' +
      'VALUES (?, ?, ?, ?, ?, 0, 0, 50000, 50000, 0, ?)'
    ).run(cashier.id, cashier.username, cashier.display_name,
      iso(yesterday + 3600000), iso(yesterday + 7200000),
      sqlTime(yesterday + 7200000));
    const next = await summary(ago(180));
    eq('legacy zero settlement keeps later counted opening',
      next.opening_counted, 500);
    eq('legacy zero settlement keeps later counted expected',
      next.expected_drawer_total, 500);
  } else {
    throw new Error('unknown scenario ' + scenario);
  }

  console.log('phase65 ' + scenario + ': ' + (checks - failures) +
    '/' + checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
