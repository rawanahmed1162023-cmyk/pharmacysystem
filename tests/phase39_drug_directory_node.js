'use strict';
// المرحلة 39 (2.14.0): دليل الأدوية المدمج — Handlers حقيقية
// مستخرجة من index.js على قاعدة database.js الحقيقية وملف
// الدليل المشحون نفسه.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL:', name, detail || ''); }
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase39-'));
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.14.0-test' },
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

// stubs لاعتماديات المنطقة المستخرجة
let permissionGranted = true;
let auditShouldThrow = false;
const auditLog = [];
function requireAnyPermission() {}
function requirePermission() {
  if (!permissionGranted) throw new Error('ليس لديك صلاحية');
}
function assertWritable() {}
function readAllSettings() { return {}; }
function logAudit(action, entity, id, details) {
  if (auditShouldThrow) throw new Error('audit boom');
  auditLog.push({ action, details });
}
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

// تعريفات الشرائط/البرشامات + نواة الاستيراد + الدليل ومعالجاه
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
const imp = (payload) => handlers['medicines:directoryImport'](null, payload);
const medCount = () =>
  db.prepare('SELECT COUNT(*) c FROM medicines').get().c;

// --- البحث ---
const all = search('');
check('directory total > 27000', all.total > 27000, all.total);
check('preview capped at 100', all.items.length === 100);
const ar = search('بنادول');
check('arabic search finds panadol', ar.matched > 0 &&
  ar.items.some(i => /panadol/i.test(i.name)), ar.matched);
const en = search('panadol extra');
check('english search finds', en.matched > 0, en.matched);
const withBarcode = en.items.find(i => i.barcode);
check('barcode present on some', !!withBarcode);
const byBarcode = search(withBarcode.barcode);
check('barcode search finds exact',
  byBarcode.items.some(i => i.id === withBarcode.id));
check('none exists yet', en.items.every(i => !i.exists));

// --- استيراد مختار ---
const pick = en.items.slice(0, 3);
const r1 = imp({ ids: pick.map(i => i.id) });
check('selected inserted', r1.inserted === 3, JSON.stringify(r1));
check('no errors', r1.errors.length === 0);
const row = db.prepare('SELECT * FROM medicines WHERE name = ?')
  .get(pick[0].name);
check('price preserved', row && row.selling_price === pick[0].selling_price);
check('no stock', row && row.quantity === 0);
check('no batches', db.prepare(
  'SELECT COUNT(*) c FROM batches WHERE medicine_id = ?'
).get(row.id).c === 0);
if (pick[0].strips_per_box) {
  check('strips preserved', row.strips_per_box === pick[0].strips_per_box);
}
check('audit logged', auditLog.some(a =>
  a.action === 'medicine_import' && a.details.includes('دليل الأدوية')));

// --- تخطي الموجود (اسم وباركود) بلا مساس ---
db.prepare('UPDATE medicines SET selling_price = 999 WHERE id = ?')
  .run(row.id);
const r2 = imp({ ids: pick.map(i => i.id) });
check('re-import inserts 0', r2.inserted === 0 && r2.skipped === 3,
  JSON.stringify(r2));
check('existing price untouched', db.prepare(
  'SELECT selling_price p FROM medicines WHERE id = ?').get(row.id).p === 999);
const en2 = search('panadol extra');
check('exists flag after import',
  en2.items.filter(i => pick.some(p => p.id === i.id))
    .every(i => i.exists));

// دواء سجّله المالك بنفس اسم صنف في الدليل بلا باركود،
// وصنف الدليل بباركود يميّزه (2.14.13): باركود مختلف
// يعني صنفًا مختلفًا حتى لو الاسم واحد، فيدخل.
const other = search('augmentin').items[0];
db.prepare(`INSERT INTO medicines (name, selling_price)
  VALUES (?, 55)`).run(other.name);
const r3 = imp({ ids: [other.id] });
check('owner same name, directory barcode differs: inserted',
  r3.inserted === 1 && r3.skipped === 0, JSON.stringify(r3));
const r3b = imp({ ids: [other.id] });
check('re-import same name+barcode skipped',
  r3b.inserted === 0 && r3b.skipped === 1, JSON.stringify(r3b));

// --- ذرية: فشل داخل المعاملة يلغي الكل ---
const before = medCount();
auditShouldThrow = true;
let threw = false;
try { imp({ ids: [search('cataflam').items[0].id] }); }
catch (e) { threw = true; }
auditShouldThrow = false;
check('failure throws', threw);
check('atomic rollback', medCount() === before, medCount() + '/' + before);

// --- صلاحية ومدخلات فاسدة ---
permissionGranted = false;
let denied = false;
try { search('panadol'); } catch (e) { denied = true; }
check('search requires permission', denied);
denied = false;
try { imp({ all: true }); } catch (e) { denied = true; }
check('import requires permission', denied);
permissionGranted = true;
let bad = false;
try { imp({ ids: [] }); } catch (e) { bad = true; }
check('empty selection rejected', bad);
bad = false;
try { imp({ ids: [-1, 99999999, 'x'] }); } catch (e) { bad = true; }
check('invalid ids rejected', bad);

// --- استيراد الكل ثم إعادة الاستيراد ---
const beforeAll = medCount();
const rAll = imp({ all: true });
check('import all inserts rest',
  rAll.inserted === all.total - 4 && rAll.errors.length === 0,
  JSON.stringify({ i: rAll.inserted, s: rAll.skipped, e: rAll.errors.length }));
check('count matches', medCount() === beforeAll + rAll.inserted);
const rAll2 = imp({ all: true });
check('second import all inserts 0',
  rAll2.inserted === 0 && rAll2.skipped === all.total,
  JSON.stringify({ i: rAll2.inserted, s: rAll2.skipped }));
const dupBc = db.prepare(`SELECT COUNT(*) c FROM (
  SELECT barcode FROM medicines WHERE barcode IS NOT NULL
  GROUP BY barcode HAVING COUNT(*) > 1)`).get().c;
check('no duplicate barcodes', dupBc === 0);
const stripsCount = db.prepare(
  'SELECT COUNT(*) c FROM medicines WHERE strips_per_box >= 2').get().c;
check('strips definitions imported > 6000', stripsCount > 6000, stripsCount);

db.close();
console.log('phase39 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
