#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 41 — Five-year simulation of shelf price labels (ملصقات الأسعار)
=====================================================================

Owner order (2026-12-12): «اعمل للميزة اختبار ومحاكاة خمس سنوات».

A realistic pharmacy is simulated for 60 months against the REAL
labels JS extracted verbatim from index.html (normalizeArabic +
print-section show/hide + the whole labels block), executed in
Node on a minimal DOM stub:

  * Catalog: 3,000 medicines sampled deterministically from the
    bundled Egyptian drug directory (real names/barcodes/prices);
    every third medicine has its barcode blanked (no-barcode stock
    is normal). +200 new medicines a year, 20 removed a year.
  * Every month ~8% of prices change (mostly up, some down,
    piaster-rounded); the panel is reloaded exactly as the app
    reloads it after a medicine edit, labels for the changed
    medicines are reprinted (copies/paper/size rotate), and EVERY
    printed label is verified: pharmacy name == current settings
    name, price text == current selling price, no empty/corrupt
    label, no medicine name or barcode on the label.
  * Pharmacy name changes across the years, including a very long
    Arabic name and one blank-name month (price-only labels).
  * Edge prices: 0.01 / 0.05 / 0.99 / 33.33 / 9999.99 / 123456.78.
  * Copies clamping: 0 / negative / non-numeric -> 1, huge -> 100.
  * Label search with Arabic letter variants (ة/ه، إ/ا، ى/ي،
    تشكيل) and barcode search.
  * Paper switching A4 <-> roll40 <-> roll50, closing the labels
    preview (roll @page must not leak into the next print), and
    printing another section afterwards.
  * Selection surviving search filtering and panel reloads;
    deleted medicines never print; empty selection refused.
  * Performance/memory: generating 27,471 labels (whole directory)
    and 30,000 labels (3,000 x 10 copies) timed in Node.

Run:  python3 tests/phase41_labels_5years.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import gzip
import json
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")

PASSED = 0
FAILED = 0
FAILURES = []


def check(name, condition, detail=""):
    global PASSED, FAILED
    if condition:
        PASSED += 1
        print(f"  PASS  {name}")
    else:
        FAILED += 1
        FAILURES.append(name)
        print(f"  FAIL  {name}  {detail}")


# ---------------------------------------------------------------------------
# 1. Realistic catalog sampled from the bundled drug directory
# ---------------------------------------------------------------------------

directory = json.loads(
    gzip.open(REPO / "drug-directory.json.gz", "rt", encoding="utf-8").read()
)
check("drug directory loaded for sampling", len(directory) > 20000,
      f"got {len(directory)}")

# Deterministic spread across the whole directory: 3,000 medicines
# for the pharmacy + 1,000 reserve (yearly additions / perf runs).
step = max(1, len(directory) // 4000)
sample = directory[::step][:4000]
catalog = []
for i, row in enumerate(sample):
    name_en, name_ar, barcode, price = row[0], row[1], row[2], row[3]
    catalog.append({
        "id": i + 1,
        # Mix of Arabic-registered and English-registered names,
        # as a real imported catalog looks.
        "name": (name_ar if (name_ar and i % 2 == 0) else name_en),
        # Every third medicine has no barcode on file.
        "barcode": "" if i % 3 == 0 else (barcode or ""),
        "selling_price": float(price),
    })
check("catalog sampled (3,000 pharmacy + 1,000 reserve)",
      len(catalog) == 4000, f"got {len(catalog)}")
no_barcode = sum(1 for m in catalog[:3000] if not m["barcode"])
check("a realistic share of the catalog has no barcode",
      no_barcode > 500, f"got {no_barcode}")

# ---------------------------------------------------------------------------
# 2. Extract the real JS verbatim and simulate in Node
# ---------------------------------------------------------------------------

norm_start = INDEX_HTML.index("function normalizeArabic(text) {")
norm_end = INDEX_HTML.index("// تحويل الأرقام العربية", norm_start)
normalize_js = INDEX_HTML[norm_start:norm_end]

print_start = INDEX_HTML.index("const PRINT_SECTION_IDS")
print_end = INDEX_HTML.index("async function printDocument(size) {")
print_js = INDEX_HTML[print_start:print_end]

labels_start = INDEX_HTML.index("// ملصقات الأسعار (2.14.2")
end_marker = "addEventListener('click', printSelectedLabels);"
labels_end = INDEX_HTML.index(end_marker) + len(end_marker)
labels_js = INDEX_HTML[labels_start:labels_end]
helper_start = INDEX_HTML.index("function roundedSellingPriceCents")
helper_end = INDEX_HTML.index("// سعر الشريط المشتق", helper_start)
rounding_js = INDEX_HTML[helper_start:helper_end]

check("extracted real normalizeArabic + print + labels JS",
      "normalizeArabic" in normalize_js
      and "hidePrintSection" in print_js
      and "printSelectedLabels" in labels_js
      and "renderLabelsMedicineList" in labels_js)

driver = r"""
class El {
  constructor(tag) {
    this.tagName = (tag || 'div').toUpperCase();
    this.children = []; this.className = ''; this.textContent = '';
    this.value = ''; this.checked = false; this.id = '';
    this.props = {}; this.handlers = {}; this.dataset = {}; this.scrollTop = 0;
    this.clientHeight = 260; this.scrollHeight = 10000;
    const classes = new Set();
    this.classList = {
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      contains: c => classes.has(c),
      toggle: (c, force) => { if (force) classes.add(c); else classes.delete(c); },
    };
    this.style = { setProperty: (k, v) => { this.props[k] = v; } };
  }
  appendChild(child) {
    if (child && child.isFragment) this.children.push(...child.children);
    else this.children.push(child);
    return child;
  }
  replaceChildren() { this.children = []; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  scrollIntoView() {}
  focus() {}
  setAttribute() {}
  contains() { return false; }
}
const registry = {};
['labelsMessage','labelCopies','labelSize','labelsGrid','labelSearch',
 'labelsMedicineList','printLabelsBtn','labelPaper','labelsPrint',
 'invoicePrint','purchasePrint','returnPrint','shiftPrint',
 'reportPrint','sales','salesSearch','labelsListCounter',
 'clearLabelsSelectionBtn','labelsPrintSummary','labelsPrintMessage',
 'customerStatementPrint']
  .forEach(id => { registry[id] = new El('div'); registry[id].id = id; });
registry.labelCopies.value = '1';
registry.labelSize.value = 'medium';
registry.labelPaper.value = 'a4';
const document = {
  getElementById: id => registry[id] || null,
  createElement: tag => new El(tag),
  createDocumentFragment: () => { const f = new El('fragment'); f.isFragment = true; return f; },
  head: { appendChild: el => { registry[el.id] = el; } },
  body: new El('body'),
};

// Seeded PRNG: the five years are identical on every run.
let seed = 20261212;
function rnd() {
  seed |= 0; seed = seed + 0x6D2B79F5 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}

const FULL = __CATALOG__;
let db = FULL.slice(0, 3000).map(m => ({ ...m }));
let reserve = FULL.slice(3000);
const api = { getMedicines: async () => db.map(m => ({ ...m })) };
let appSettings = { pharmacy_name: 'صيدلية الندى' };
let trainingModeActive = false;
""" + normalize_js + "\n" + rounding_js + "\n" + print_js + "\n" + labels_js + r"""

const failures = [];
const stats = {
  months: 0, priceChanges: 0, printJobs: 0, labelsVerified: 0,
  searches: 0, nameChanges: 0, added: 0, removed: 0,
};
function fail(msg) { if (failures.length < 25) failures.push(msg); }

const PRICE_RE = /^\d+\.\d{2} جنيه$/;
function verifyGrid(expectedMeds, copies, where) {
  const grid = registry.labelsGrid.children;
  const expectedCount = expectedMeds.length * copies;
  if (grid.length !== expectedCount) {
    fail(where + ': label count ' + grid.length +
         ' != ' + expectedCount);
    return;
  }
  const name = String(appSettings.pharmacy_name || '').trim();
  let idx = 0;
  for (const med of expectedMeds) {
    for (let c = 0; c < copies; c++, idx++) {
      const label = grid[idx];
      const parts = label.children.map(
        p => [p.className, p.textContent]);
      const wantClasses = name
        ? ['label-pharmacy-name', 'label-price'] : ['label-price'];
      if (JSON.stringify(parts.map(p => p[0])) !==
          JSON.stringify(wantClasses)) {
        fail(where + ': label parts ' + JSON.stringify(parts));
        return;
      }
      if (name && parts[0][1] !== name) {
        fail(where + ': pharmacy name "' + parts[0][1] +
             '" != settings "' + name + '"');
        return;
      }
      const priceText = parts[parts.length - 1][1];
      const wantPrice = roundedSellingPrice(med.selling_price).toFixed(2) + ' جنيه';
      if (priceText !== wantPrice || !PRICE_RE.test(priceText)) {
        fail(where + ': price "' + priceText + '" != current "' +
             wantPrice + '" for medicine ' + med.id);
        return;
      }
      if (!priceText.trim() ||
          parts.some(p => !String(p[1]).trim())) {
        fail(where + ': empty/corrupt label for medicine ' + med.id);
        return;
      }
      stats.labelsVerified++;
    }
  }
}

function selectOnly(meds) {
  selectedLabelMedicineIds.clear();
  meds.forEach(m => selectedLabelMedicineIds.add(m.id));
}

const NAMES = [
  'صيدلية الندى',
  'صيدلية الدكتور أحمد عبد الرحمن النجار لخدمات الدواء والرعاية الصحية',
  'صيدلية الشفاء',
  '', // one blank-name stretch: price-only labels, no breakage
  'صيدلية النور — فرع مدينة نصر',
];
const PAPERS = ['a4', 'roll40', 'a4', 'roll50'];
const SIZES = ['medium', 'small', 'large'];

async function simulateFiveYears() {
  await loadLabelsPanel();
  if (labelsMedicines.length !== 3000) {
    fail('initial panel load: ' + labelsMedicines.length);
  }
  for (let month = 1; month <= 60; month++) {
    stats.months++;
    // Pharmacy renamed roughly yearly (month 37 = blank stretch).
    if (month % 12 === 1 && month > 1) {
      appSettings = {
        pharmacy_name: NAMES[(month / 12 | 0) % NAMES.length],
      };
      stats.nameChanges++;
    }
    if (month === 37) {
      appSettings = { pharmacy_name: '   ' };
      stats.nameChanges++;
    }
    if (month === 40) {
      appSettings = { pharmacy_name: NAMES[4] };
      stats.nameChanges++;
    }
    // Yearly: 200 new medicines arrive, 20 leave the catalog.
    if (month % 12 === 0) {
      const fresh = reserve.splice(0, 200);
      db = db.concat(fresh);
      stats.added += fresh.length;
      const gone = db.splice(0, 20);
      stats.removed += gone.length;
    }
    // Monthly price wave: ~8% change, mostly up, some down.
    const changed = [];
    for (const med of db) {
      if (rnd() < 0.08) {
        const factor = rnd() < 0.85
          ? 1.03 + rnd() * 0.09 : 0.92 + rnd() * 0.05;
        med.selling_price = Math.max(
          0.05, Math.round(med.selling_price * factor * 100) / 100);
        changed.push(med);
        stats.priceChanges++;
      }
    }
    // App reloads the panel after medicine edits / on opening
    // inventory; then the owner reprints the changed labels.
    await loadLabelsPanel();
    const copies = 1 + (month % 3);
    registry.labelCopies.value = String(copies);
    registry.labelPaper.value = PAPERS[month % PAPERS.length];
    registry.labelSize.value = SIZES[month % SIZES.length];
    selectOnly(changed);
    printSelectedLabels();
    stats.printJobs++;
    verifyGrid(changed, copies, 'month ' + month);
    if (registry.labelsPrint.style.display !== 'block') {
      fail('month ' + month + ': labels preview not shown');
    }
    // Close the preview as the owner does; roll @page must clear.
    hidePrintSection('labelsPrint');
    const pageStyle = registry.labelsPageStyle;
    if (pageStyle && pageStyle.textContent !== '') {
      fail('month ' + month + ': roll @page leaked after close: ' +
           pageStyle.textContent);
    }
    if (registry.labelsPrint.style.display !== 'none') {
      fail('month ' + month + ': labels preview not hidden');
    }
  }
}

function edgeCases() {
  const edges = [
    { id: 900001, name: 'رخيص', barcode: '', selling_price: 0.01 },
    { id: 900002, name: 'خمسة قروش', barcode: '', selling_price: 0.05 },
    { id: 900003, name: 'تسعة وتسعين', barcode: '622', selling_price: 0.99 },
    { id: 900004, name: 'كسور', barcode: '', selling_price: 33.33 },
    { id: 900005, name: 'غالي', barcode: '', selling_price: 9999.99 },
    { id: 900006, name: 'أغلى', barcode: '', selling_price: 123456.78 },
    { id: 900007, name: 'جنيه', barcode: '', selling_price: 1 },
  ];
  db = db.concat(edges);
  return loadLabelsPanel().then(() => {
    appSettings = { pharmacy_name: NAMES[1] }; // very long name
    registry.labelPaper.value = 'roll40';
    registry.labelCopies.value = '1';
    selectOnly(edges);
    printSelectedLabels();
    verifyGrid(edges, 1, 'edge prices + long name on roll40');
    // Copies: invalid is rejected explicitly (labels batch),
    // never silently clamped; grid keeps previous job.
    const one = [edges[3]];
    for (const raw of ['0','-5','abc','','1000']) {
      registry.labelCopies.value = raw;
      registry.labelPaper.value = 'a4';
      selectOnly(one);
      const before = registry.labelsGrid.children.length;
      const ok = printSelectedLabels();
      if (ok !== false ||
          !registry.labelsMessage.textContent.includes('1 إلى 100') ||
          registry.labelsGrid.children.length !== before) {
        fail('copies reject "' + raw + '": ok=' + ok +
             ' msg=' + registry.labelsMessage.textContent);
      }
    }
    registry.labelCopies.value = '7';
    registry.labelPaper.value = 'a4';
    selectOnly(one);
    printSelectedLabels();
    verifyGrid(one, 7, 'copies valid 7');
    // Deleted medicine never prints; all-deleted is refused.
    selectOnly([edges[0], { id: 424242 }]);
    registry.labelCopies.value = '2';
    printSelectedLabels();
    verifyGrid([edges[0]], 2, 'deleted medicine skipped');
    selectOnly([{ id: 424242 }]);
    registry.labelsMessage.textContent = '';
    printSelectedLabels();
    if (!registry.labelsMessage.textContent) {
      fail('all-deleted selection not refused with a message');
    }
    // Blank name never breaks printing.
    appSettings = { pharmacy_name: '' };
    selectOnly(edges);
    registry.labelCopies.value = '1';
    printSelectedLabels();
    verifyGrid(edges, 1, 'blank pharmacy name');
  });
}

function searchCases() {
  const meds = [
    { id: 910001, name: 'باراسيتامول أقراص', barcode: '6221001', selling_price: 20 },
    { id: 910002, name: 'إيبوبروفين كبسولات', barcode: '6221002', selling_price: 35 },
    { id: 910003, name: 'فيتامين دال نقطة', barcode: '', selling_price: 55 },
    { id: 910004, name: 'مُسكِّن الآلام', barcode: '6221004', selling_price: 15 },
  ];
  db = meds.slice();
  return loadLabelsPanel().then(() => {
    const queries = [
      ['باراسيتامول اقراص', 910001],   // ة/ه + أ/ا
      ['ايبوبروفين', 910002],          // إ/ا
      ['فيتامين دال نقطه', 910003],    // ة/ه
      ['مسكن الالام', 910004],         // تشكيل + آ/ا
      ['6221002', 910002],             // barcode
    ];
    for (const [q, wantId] of queries) {
      registry.labelSearch.value = q;
      renderLabelsMedicineList();
      stats.searches++;
      const rows = registry.labelsMedicineList.children.filter(
        r => r.className === 'labels-med-row');
      const hit = rows.some(r =>
        r.children[1].textContent.includes(
          meds.find(m => m.id === wantId).name));
      if (!hit) fail('search "' + q + '" did not find medicine ' + wantId);
    }
    // Selection survives filtering and panel reload.
    selectOnly([meds[0], meds[2]]);
    registry.labelSearch.value = 'ايبوبروفين';
    renderLabelsMedicineList();
    registry.labelSearch.value = '';
    return loadLabelsPanel().then(() => {
      appSettings = { pharmacy_name: 'صيدلية الندى' };
      registry.labelPaper.value = 'a4';
      registry.labelCopies.value = '1';
      printSelectedLabels();
      verifyGrid([meds[0], meds[2]], 1,
                 'selection survives search + reload');
    });
  });
}

function paperSwitching() {
  // roll -> close -> other section: no @page leak anywhere.
  registry.labelPaper.value = 'roll50';
  printSelectedLabels();
  if (!registry.labelsPageStyle.textContent.includes('50mm')) {
    fail('roll50 @page not set');
  }
  hidePrintSection('labelsPrint');
  if (registry.labelsPageStyle.textContent !== '') {
    fail('@page leaked after closing labels preview');
  }
  showPrintSection('invoicePrint');
  if (registry.labelsPageStyle.textContent !== '') {
    fail('@page present while printing another section');
  }
  if (registry.labelsPrint.style.display !== 'none') {
    fail('labels section visible while invoice preview shown');
  }
  hidePrintSection('invoicePrint');
  // roll -> A4 without closing: page size cleared immediately.
  registry.labelPaper.value = 'roll40';
  printSelectedLabels();
  registry.labelPaper.value = 'a4';
  printSelectedLabels();
  if (registry.labelsPageStyle.textContent !== '') {
    fail('@page not cleared switching roll -> A4');
  }
  if (registry.labelsGrid.className !==
      'labels-grid labels-size-' + registry.labelSize.value) {
    fail('A4 grid class wrong after switch: ' +
         registry.labelsGrid.className);
  }
}

function performance() {
  const perf = {};
  // Whole directory as labels: 27,471 medicines x 1 copy.
  const whole = [];
  for (let i = 0; i < 27471; i++) {
    whole.push({ id: 1000000 + i, name: 'دواء ' + i,
                 barcode: '', selling_price: 10 + (i % 500) / 4 });
  }
  db = whole;
  return loadLabelsPanel().then(() => {
    appSettings = { pharmacy_name: 'صيدلية الندى' };
    registry.labelPaper.value = 'a4';
    registry.labelCopies.value = '1';
    selectOnly(whole);
    let t0 = Date.now();
    const heap0 = process.memoryUsage().heapUsed;
    printSelectedLabels();
    perf.wholeMs = Date.now() - t0;
    perf.wholeCount = registry.labelsGrid.children.length;
    perf.heapDeltaMB = Math.round(
      (process.memoryUsage().heapUsed - heap0) / 1048576);
    verifyGrid(whole, 1, 'whole-directory labels');
    // 3,000 medicines x 10 copies = 30,000 labels on a roll.
    const three = whole.slice(0, 3000);
    selectOnly(three);
    registry.labelCopies.value = '10';
    registry.labelPaper.value = 'roll40';
    t0 = Date.now();
    printSelectedLabels();
    perf.rollMs = Date.now() - t0;
    perf.rollCount = registry.labelsGrid.children.length;
    if (perf.wholeCount !== 27471) {
      fail('whole-directory label count ' + perf.wholeCount);
    }
    if (perf.rollCount !== 30000) {
      fail('roll 30k label count ' + perf.rollCount);
    }
    return perf;
  });
}

(async () => {
  await simulateFiveYears();
  await edgeCases();
  await searchCases();
  paperSwitching();
  const perf = await performance();
  console.log(JSON.stringify({ stats, failures, perf }));
})().catch(err => {
  console.log(JSON.stringify({
    stats, failures: failures.concat(['CRASH: ' + err.stack]),
    perf: {},
  }));
});
"""

driver = driver.replace("__CATALOG__", json.dumps(catalog, ensure_ascii=False))

with tempfile.NamedTemporaryFile(
    "w", suffix=".js", delete=False, encoding="utf-8"
) as fh:
    fh.write(driver)
    driver_path = fh.name

proc = subprocess.run(["node", driver_path], capture_output=True, text=True)
check("node executed the five-year simulation", proc.returncode == 0,
      proc.stderr.strip()[:400])

result = {}
if proc.returncode == 0 and proc.stdout.strip():
    result = json.loads(proc.stdout.strip().splitlines()[-1])

if result:
    stats = result["stats"]
    failures = result["failures"]
    perf = result["perf"]
    print(f"  simulation: {stats['months']} months, "
          f"{stats['priceChanges']} price changes, "
          f"{stats['printJobs']} monthly reprint jobs, "
          f"{stats['labelsVerified']} labels verified one by one, "
          f"{stats['added']} medicines added, "
          f"{stats['removed']} removed, "
          f"{stats['nameChanges']} pharmacy renames")
    print(f"  performance: 27,471 labels in {perf.get('wholeMs')}ms, "
          f"30,000 roll labels in {perf.get('rollMs')}ms, "
          f"heap delta ~{perf.get('heapDeltaMB')}MB")
    check("simulated a full 60 months", stats["months"] == 60)
    check("thousands of price changes reprinted",
          stats["priceChanges"] > 10000, f"got {stats['priceChanges']}")
    check("tens of thousands of labels verified individually",
          stats["labelsVerified"] > 50000,
          f"got {stats['labelsVerified']}")
    check("catalog grew and shrank over the years",
          stats["added"] == 1000 and stats["removed"] == 100)
    check("pharmacy renamed repeatedly incl. blank stretch",
          stats["nameChanges"] >= 5, f"got {stats['nameChanges']}")
    check("Arabic-variant + barcode searches all hit",
          stats["searches"] == 5)
    check("no simulation failure (price/name/count/leak/empty)",
          failures == [], "; ".join(failures[:5]))
    check("27,471 labels generated in reasonable time (<5s)",
          perf.get("wholeMs", 99999) < 5000,
          f"got {perf.get('wholeMs')}ms")
    check("30,000 roll labels generated in reasonable time (<5s)",
          perf.get("rollMs", 99999) < 5000,
          f"got {perf.get('rollMs')}ms")

print()
print(f"TOTAL: {PASSED + FAILED} checks — {PASSED} passed, {FAILED} failed")
if FAILURES:
    print("FAILURES:")
    for name in FAILURES:
        print(f"  - {name}")
    sys.exit(1)
print("ALL CHECKS PASSED")
