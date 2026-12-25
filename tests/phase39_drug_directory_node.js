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
// وصنف الدليل بباركود: غياب الباركود من طرف القائم لا
// يميّز أحدهما فيُتخطى توأمًا (بوابة رحلة الدواء)،
// والشارة تعرض القائم بسعره. باركودان مختلفان فعلًا
// وحدهما صنفان.
const other = search('augmentin').items[0];
db.prepare(`INSERT INTO medicines (name, selling_price)
  VALUES (?, 55)`).run(other.name);
const otherBadge = search('augmentin').items
  .find(i => i.id === other.id);
check('badge sees barcodeless owner medicine at price 55',
  otherBadge.exists === true &&
  otherBadge.existing_selling_price === 55,
  JSON.stringify(otherBadge));
const r3 = imp({ ids: [other.id] });
check('owner barcodeless same name, directory barcode: skipped twin',
  r3.inserted === 0 && r3.skipped === 1 &&
  r3.skippedSummary.name_no_barcode === 1, JSON.stringify(r3));
// جولة 16:29: باركود التوأم يُلصق بالقائم بلا باركود فلا
// يضيع من مسح الكاونتر، بلا تغيير سعر القائم (55).
check('twin barcode attached to barcodeless owner medicine',
  r3.barcodeAttachedCount === 1 &&
  r3.skippedDetails[0].barcodeAttachedTo &&
  r3.skippedDetails[0].barcodeAttachedTo.barcode ===
    other.barcode &&
  db.prepare('SELECT barcode, selling_price FROM medicines ' +
    'WHERE name = ?').get(other.name).barcode === other.barcode &&
  db.prepare('SELECT selling_price FROM medicines WHERE name = ?')
    .get(other.name).selling_price === 55,
  JSON.stringify(r3.barcodesAttached));
const r3b = imp({ ids: [other.id] });
check('re-import same name barcodeless owner still skipped',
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
// رجوع كريم والمحاسب على الـ151: تعميم الاسم العربي
// هويةً كان يحجب 151 صنف دليل عند استيراده كله لمجرد
// تطابق arabic_name مع صنف سابق مختلف الاسم الأساسي.
// القاعدة الاتجاهية (اسم الوارد = اسم القائم أو اسمه
// العربي، أو الاسم العربي الوارد = اسم القائم؛ والاسم
// العربي الوارد = الاسم العربي القائم وحده ليس هوية)
// تدخل 150 منهم أصنافًا مستقلة، ويبقى متخطًّى واحد
// بهوية حقيقية: «سرنجة اعطاء دواء» اسمها الوارد نفسه
// هو الاسم العربي لقائم بلا باركود (syringe of
// medication) وهي بباركود. فمن قاعدة فارغة: أُدخل
// 27470 وتُخطي 1؛ وهنا فوق الأربعة المسجلة قبل
// استيراد الكل يُتخطى 5.
// توائم الدليل الداخلية 36 (صفوف مكررة الهوية داخل
// الدليل نفسه) تُتخطى كما هي، وفوقها القائم قبل الكل.
check('import all inserts rest, directory twins skipped',
  rAll.inserted === all.total - 40 &&
  rAll.skipped === 40 && rAll.errors.length === 0 &&
  rAll.skippedSummary.duplicate_in_file === 36 &&
  rAll.skippedSummary.already_registered === 4 &&
  rAll.barcodeAttachedCount >= 1,
  JSON.stringify({ i: rAll.inserted, s: rAll.skipped,
    e: rAll.errors.length, sum: rAll.skippedSummary }));
check('count matches', medCount() === beforeAll + rAll.inserted);
// الأمثلة الأربعة التي كانت محجوبة بالاسم العربي وحده
// دخلت أصنافًا مستقلة كلٌّ بسعره هو، وشارة كل صنف
// تعرضه مسجلًا بسعره هو لا بسعر شريكه في الاسم العربي.
const arabicOnlyPairs = [
  ['antimigrozan', 'antimigrozan 2.5mg 6 dis. tabs', 36,
    'antimigrozan 5mg 6 dis. tabs', 48],
  ['humulin', 'humulin n 100 i.u./ml 5 cartridge', 338,
    'humulin r 100 i.u./ml 5 cartridge', 338],
  ['ceftriaxone-eva 1 gm', 'ceftriaxone-eva 1 gm i.m. vial', 74,
    'ceftriaxone-eva 1 gm i.v. vial', 74],
  ['dozova flexeta', 'dozova flexeta 30 f.c. tabs', 390,
    'dozova flexeta 60 f.c. tabs', 490]
];
arabicOnlyPairs.forEach(([query, nameA, priceA, nameB, priceB]) => {
  const rowsA = db.prepare(
    'SELECT selling_price, arabic_name FROM medicines WHERE name = ?'
  ).all(nameA);
  const rowsB = db.prepare(
    'SELECT selling_price, arabic_name FROM medicines WHERE name = ?'
  ).all(nameB);
  check('arabic-only pair both independent rows: ' + nameB,
    rowsA.length === 1 && rowsB.length === 1 &&
    rowsA[0].selling_price === priceA &&
    rowsB[0].selling_price === priceB &&
    rowsA[0].arabic_name === rowsB[0].arabic_name,
    JSON.stringify({ rowsA, rowsB }));
  const badgeItems = search(query).items;
  const badgeA = badgeItems.find(i => i.name === nameA);
  const badgeB = badgeItems.find(i => i.name === nameB);
  check('arabic-only pair badge each at own price: ' + nameB,
    badgeA && badgeB && badgeA.exists === true &&
    badgeB.exists === true &&
    badgeA.existing_selling_price === priceA &&
    badgeB.existing_selling_price === priceB,
    JSON.stringify({ badgeA, badgeB }));
});
const rAll2 = imp({ all: true });
check('second import all inserts 0, no twins',
  rAll2.inserted === 0 && rAll2.skipped === all.total &&
  medCount() === beforeAll + rAll.inserted,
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
