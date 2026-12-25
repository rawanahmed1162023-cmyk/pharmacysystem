'use strict';
// جولة 2026-12-25 18:39: بحث الدليل بعد استيراده كاملًا
// كان يطبّع كل الأصناف القائمة ويمسحها 100 مرة مع كل
// بحث متزامنًا فيجمّد البيع (1.25-1.36 ثانية مقاسة على
// 27,471 صنفًا). فهرس Map + كاش يبطله total_changes عند
// أي كتابة: نفس دلالات «مسجل أصلًا» حرفيًا بلا شارة قديمة.
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL:', name, detail || ''); }
  else console.log('ok -', name);
}
try {
  require.resolve('better-sqlite3');
} catch (e) {
  const fallback = path.join(
    os.homedir(), 'workspace', 'tools', 'bs3', 'node_modules');
  if (fs.existsSync(path.join(fallback, 'better-sqlite3'))) {
    process.env.NODE_PATH =
      fallback + path.delimiter + (process.env.NODE_PATH || '');
    Module._initPaths();
  }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase182-'));
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => 'phase182-test' },
  ipcMain: { handle: () => {} },
  BrowserWindow: function () {},
  dialog: {}, shell: {}
};
const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
function requireAnyPermission() {}
function requirePermission() {}
function assertWritable() {}
function readAllSettings() { return {}; }
function logAudit() {}
const handlers = {};
const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
const REPO_DIR = REPO;
function sliceBetween(a, b) {
  const start = INDEX_JS.indexOf(a);
  if (start < 0) throw new Error('missing ' + a);
  const end = INDEX_JS.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing ' + b);
  return INDEX_JS.slice(start, end);
}
eval(
  sliceBetween('function validateStripDefinition',
    '// تعديل دواء قائم') +
  sliceBetween('function importMedicineRows',
    '// أسماء ترويسات استيراد الأدوية') +
  sliceBetween('// دليل الأدوية المدمج',
    "ipcMain.handle('medicines:delete'")
    .replace('path.join(__dirname,', 'path.join(REPO_DIR,')
);
const search = (q) => handlers['medicines:directorySearch'](null, q);
const imp = (payload) =>
  handlers['medicines:directoryImport'](null, payload);

// كتالوج بحجم الدليل الكامل تقريبًا
const insert = db.prepare(
  'INSERT INTO medicines (name, arabic_name, barcode, ' +
  'selling_price, min_stock) VALUES (?, ?, ?, ?, 0)');
db.transaction(() => {
  for (let i = 0; i < 27000; i++) {
    insert.run('Synth Med ' + i + ' 500mg', 'دواء تجريبي ' + i,
      '182' + String(100000 + i), 50);
  }
})();

const t0 = Date.now();
const first = search('panadol extra');
const firstMs = Date.now() - t0;
const t1 = Date.now();
const second = search('panadol extra');
const secondMs = Date.now() - t1;
console.log('directory search ms first=' + firstMs +
  ' second=' + secondMs);
check('search finds panadol', first.matched > 0, first.matched);
check('second search same result',
  JSON.stringify(second.items) === JSON.stringify(first.items));
check('cached search fast on 27k catalog', secondMs < 500, secondMs);
check('none exists yet', first.items.every((i) => !i.exists));

// استيراد صنف واحد: الكتابة تبطل الكاش فتظهر الشارة
const target = first.items.find((i) => i.barcode) || first.items[0];
imp({ ids: [target.id] });
const afterImport = search('panadol extra');
const importedItem = afterImport.items.find((i) => i.id === target.id);
check('exists after import (cache invalidated by write)',
  importedItem && importedItem.exists === true &&
  importedItem.match_kind === 'identity',
  JSON.stringify(importedItem));

// تغيير السعر كتابةً يظهر فورًا لا من كاش قديم
db.prepare('UPDATE medicines SET selling_price = 777 ' +
  'WHERE name = ?').run(target.name);
const afterPrice = search('panadol extra')
  .items.find((i) => i.id === target.id);
check('existing price fresh after write',
  afterPrice && afterPrice.existing_selling_price === 777,
  JSON.stringify(afterPrice));

// أرشفة القائم: شارة مؤرشف لا موجود
db.prepare('UPDATE medicines SET is_archived = 1 WHERE name = ?')
  .run(target.name);
const afterArchive = search('panadol extra')
  .items.find((i) => i.id === target.id);
check('archived badge after archive write',
  afterArchive && afterArchive.archived === true &&
  afterArchive.exists === false,
  JSON.stringify(afterArchive));

console.log('\nphase182: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
