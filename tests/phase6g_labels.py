#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 6G — Shelf price labels (ملصقات الأسعار) battery
=======================================================

Updated for 2.14.4 (owner order 2026-12-12): the label prints
the pharmacy name (from settings pharmacy_name) and the selling
price ONLY — no barcode, no medicine name ("اللي لزقه عليه
هيبقى مكتوب عليه العلبة"). The old Code39 generator and the
barcode requirement are gone: a medicine with no barcode (or
any barcode) prints its label normally. If the pharmacy name
is blank in settings, the label prints the price only — no
invented name, printing never breaks.

What is verified COMPUTATIONALLY:
  * The real labels JS block is EXTRACTED VERBATIM from
    index.html and executed in Node against a minimal DOM stub:
    printSelectedLabels builds the grid for real — pharmacy
    name + price per label, copies honoured, no-barcode and
    odd-barcode medicines both print, blank pharmacy name
    yields price-only labels, empty selection is refused with
    a message and no print section shown.
  * Both <script> blocks of index.html pass `node --check`.

Static checks: panel texts, size classes, print registration,
absence of the Code39 generator / barcode label CSS, Arabic
normalisation kept in label search, user-guide paragraph.

Run:  python3 tests/phase6g_labels.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
USER_GUIDE = (REPO / "USER_GUIDE.md").read_text(encoding="utf-8")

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
# 1. Execute the real labels JS in Node with a minimal DOM stub
# ---------------------------------------------------------------------------

print("== Real printSelectedLabels executed in Node ==")

start = INDEX_HTML.index("// ملصقات الأسعار (2.14.2")
end_marker = "addEventListener('click', printSelectedLabels);"
end = INDEX_HTML.index(end_marker) + len(end_marker)
labels_js = INDEX_HTML[start:end]
helper_start = INDEX_HTML.index("function roundedSellingPriceCents")
helper_end = INDEX_HTML.index("// سعر الشريط المشتق", helper_start)
rounding_js = INDEX_HTML[helper_start:helper_end]

check(
    "extracted block holds panel + print functions",
    all(
        name in labels_js
        for name in (
            "function loadLabelsPanel",
            "function renderLabelsMedicineList",
            "function printSelectedLabels",
        )
    ),
)

driver = """
class El {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.className = '';
    this.textContent = ''; this.value = ''; this.checked = false;
    this.id = ''; this.props = {}; this.scrollTop = 0;
    this.clientHeight = 260; this.scrollHeight = 10000;
    this.style = { setProperty: (k, v) => { this.props[k] = v; } };
  }
  appendChild(child) {
    if (child && child.isFragment) this.children.push(...child.children);
    else this.children.push(child);
    return child;
  }
  replaceChildren() { this.children = []; }
  addEventListener() {}
  focus() {}
}
const registry = {};
['labelsMessage', 'labelCopies', 'labelSize', 'labelsGrid',
 'labelSearch', 'labelsMedicineList', 'printLabelsBtn',
 'labelPaper', 'labelsPrint', 'labelsListCounter',
 'clearLabelsSelectionBtn', 'labelsPrintSummary',
 'labelsPrintMessage']
  .forEach(id => { registry[id] = new El('div'); });
registry.labelCopies.value = '2';
registry.labelSize.value = 'medium';
registry.labelPaper.value = 'a4';
const document = {
  getElementById: id => registry[id] || null,
  createElement: tag => new El(tag),
  createDocumentFragment: () => { const f = new El('fragment'); f.isFragment = true; return f; },
  head: { appendChild: el => { registry[el.id] = el; } },
};
const api = { getMedicines: async () => [] };
function normalizeArabic(t) { return String(t || ''); }
let appSettings = { pharmacy_name: 'صيدلية الندى' };
let trainingModeActive = false;
let shownSection = null;
function showPrintSection(id) { shownSection = id; }
function setPrintContext() {}
""" + rounding_js + labels_js + """
function gridSnapshot() {
  return registry.labelsGrid.children.map(label => ({
    className: label.className,
    parts: label.children.map(c => [c.className, c.textContent]),
  }));
}
const out = {};
labelsMedicines = [
  { id: 1, name: 'بانادول', barcode: '', selling_price: 25.5 },
  { id: 2, name: 'فيتامين', barcode: 'ABC@123', selling_price: 19.99 },
];
selectedLabelMedicineIds.add(1);
selectedLabelMedicineIds.add(2);
printSelectedLabels();
out.withName = gridSnapshot();
out.withNameSection = shownSection;
out.withNameMessage = registry.labelsMessage.textContent;
out.gridClass = registry.labelsGrid.className;

appSettings = { pharmacy_name: '   ' };
registry.labelCopies.value = '1';
shownSection = null;
printSelectedLabels();
out.blankName = gridSnapshot();
out.blankNameSection = shownSection;

appSettings = { pharmacy_name: 'صيدلية الندى' };
registry.labelPaper.value = 'roll40';
printSelectedLabels();
out.roll40 = gridSnapshot();
out.roll40GridClass = registry.labelsGrid.className;
out.roll40SectionClass = registry.labelsPrint.className;
out.roll40Props = { ...registry.labelsGrid.props };
out.roll40Page = registry.labelsPageStyle.textContent;

registry.labelPaper.value = 'roll50';
printSelectedLabels();
out.roll50GridClass = registry.labelsGrid.className;
out.roll50Page = registry.labelsPageStyle.textContent;

registry.labelPaper.value = 'a4';
printSelectedLabels();
out.backToA4GridClass = registry.labelsGrid.className;
out.backToA4SectionClass = registry.labelsPrint.className;
out.backToA4Page = registry.labelsPageStyle.textContent;

selectedLabelMedicineIds.clear();
shownSection = null;
printSelectedLabels();
out.noneSelectedMessage = registry.labelsMessage.textContent;
out.noneSelectedSection = shownSection;
console.log(JSON.stringify(out));
"""

with tempfile.NamedTemporaryFile(
    "w", suffix=".js", delete=False, encoding="utf-8"
) as fh:
    fh.write(driver)
    driver_path = fh.name

proc = subprocess.run(
    ["node", driver_path], capture_output=True, text=True
)
check("node executed the extracted labels JS", proc.returncode == 0,
      proc.stderr.strip()[:300])

results = {}
if proc.returncode == 0:
    results = json.loads(proc.stdout.strip().splitlines()[-1])

if results:
    labels = results["withName"]
    check(
        "2 medicines x 2 copies = 4 labels (no-barcode prints too)",
        len(labels) == 4,
        f"got {len(labels)}",
    )
    check(
        "every label is pharmacy name + price only",
        all(
            [p[0] for p in label["parts"]]
            == ["label-pharmacy-name", "label-price"]
            and label["parts"][0][1] == "صيدلية الندى"
            for label in labels
        ),
    )
    check(
        "prices are the selling prices, formatted",
        [label["parts"][1][1] for label in labels]
        == ["25.50 جنيه", "25.50 جنيه", "20.00 جنيه", "20.00 جنيه"],
    )
    check(
        "no medicine name or barcode anywhere on labels",
        all(
            "بانادول" not in p[1] and "فيتامين" not in p[1]
            and "ABC" not in p[1]
            for label in labels for p in label["parts"]
        ),
    )
    check(
        "print section shown, no error message",
        results["withNameSection"] == "labelsPrint"
        and results["withNameMessage"] == "",
    )
    check(
        "grid carries the chosen size class",
        results["gridClass"] == "labels-grid labels-size-medium",
    )
    blank = results["blankName"]
    check(
        "blank pharmacy name -> price-only labels, still prints",
        len(blank) == 2
        and all(
            [p[0] for p in label["parts"]] == ["label-price"]
            for label in blank
        )
        and results["blankNameSection"] == "labelsPrint",
    )
    check(
        "roll 40x30: each label page-sized, name + price only",
        len(results["roll40"]) == 2
        and all(
            [p[0] for p in label["parts"]]
            == ["label-pharmacy-name", "label-price"]
            for label in results["roll40"]
        )
        and results["roll40GridClass"]
            == "labels-grid labels-roll labels-roll-40"
        and results["roll40SectionClass"] == "labels-print labels-roll"
        and results["roll40Props"] == {
            "--label-w": "40mm", "--label-h": "30mm"}
        and results["roll40Page"]
            == "@page { size: 40mm 30mm; margin: 0; }",
    )
    check(
        "roll 50x30: page size follows the choice",
        results["roll50GridClass"]
            == "labels-grid labels-roll labels-roll-50"
        and results["roll50Page"]
            == "@page { size: 50mm 30mm; margin: 0; }",
    )
    check(
        "back to A4 clears the roll page size",
        results["backToA4GridClass"]
            == "labels-grid labels-size-medium"
        and results["backToA4SectionClass"] == "labels-print"
        and results["backToA4Page"] == "",
    )
    check(
        "empty selection refused with message, nothing shown",
        bool(results["noneSelectedMessage"])
        and results["noneSelectedSection"] is None,
    )

# ---------------------------------------------------------------------------
# 2. node --check on the extracted UI script blocks
# ---------------------------------------------------------------------------

print("== UI script syntax ==")

script_blocks = re.findall(r"<script>(.*?)</script>", INDEX_HTML, re.S)
check("index.html exposes script blocks to check", len(script_blocks) >= 1)

for idx, block in enumerate(script_blocks):
    with tempfile.NamedTemporaryFile(
        "w", suffix=".js", delete=False, encoding="utf-8"
    ) as fh:
        fh.write(block)
        block_path = fh.name
    proc = subprocess.run(
        ["node", "--check", block_path], capture_output=True, text=True
    )
    check(f"node --check passes for script block {idx + 1}",
          proc.returncode == 0, proc.stderr.strip()[:300])

# ---------------------------------------------------------------------------
# 3. Static checks: panel, print section, removed barcode machinery
# ---------------------------------------------------------------------------

print("== Static checks ==")

check(
    "Code39 generator fully removed",
    "code39" not in INDEX_HTML.lower()
    and "barcode-bars" not in INDEX_HTML
    and "label-barcode" not in INDEX_HTML
    and "label-med-name" not in INDEX_HTML,
)
check(
    "panel renamed to price labels with the new description",
    "🏷️ ملصقات الأسعار</summary>" in INDEX_HTML
    and "اسم الصيدلية وسعر البيع." in INDEX_HTML
    and "ملصقات الأسعار والباركود" not in INDEX_HTML,
)
check(
    "pharmacy name comes from settings pharmacy_name",
    "appSettings.pharmacy_name" in labels_js,
)
check(
    "no barcode validation blocks printing anymore",
    "medicine.barcode" not in labels_js.split(
        "function printSelectedLabels")[1],
)
check(
    "label search still normalises Arabic letters",
    "medicineMatchesQuery(medicine, rawQuery)" in labels_js,
)
check(
    "labels JS never uses innerHTML (data via textContent)",
    "innerHTML" not in labels_js,
)

m = re.search(r"const PRINT_SECTION_IDS = \[(.*?)\];", INDEX_HTML)
check(
    "labelsPrint is registered in PRINT_SECTION_IDS",
    m is not None and "'labelsPrint'" in m.group(1),
)
check(
    "labelsPrint section exists with its grid",
    '<section id="labelsPrint"' in INDEX_HTML
    and 'id="labelsGrid"' in INDEX_HTML,
)
check(
    "labels never split across pages (page-break-inside: avoid)",
    re.search(
        r"\.price-label \{[^}]*page-break-inside: avoid",
        INDEX_HTML,
    ) is not None,
)

for element_id in (
    "medicineLabelsPanel", "labelSearch", "labelCopies", "labelSize",
    "labelPaper",
    "labelsMedicineList", "printLabelsBtn", "labelsMessage",
):
    check(f"panel element #{element_id} exists",
          f'id="{element_id}"' in INDEX_HTML)

check(
    "size select offers large/medium/small",
    all(
        f'<option value="{size}"' in INDEX_HTML
        for size in ("large", "medium", "small")
    ),
)
check(
    "size CSS classes drive 2/3/4 grid columns",
    all(
        cls in INDEX_HTML
        for cls in (
            ".labels-size-large", ".labels-size-medium",
            ".labels-size-small",
            "grid-template-columns: repeat(2, 1fr)",
            "grid-template-columns: repeat(3, 1fr)",
            "grid-template-columns: repeat(4, 1fr)",
        )
    ),
)
check(
    "paper select offers A4 and 40x30 / 50x30 label rolls",
    all(
        f'<option value="{paper}"' in INDEX_HTML
        for paper in ("a4", "roll40", "roll50")
    )
    and "طابعة ملصقات 40×30 مم" in INDEX_HTML
    and "طابعة ملصقات 50×30 مم" in INDEX_HTML,
)
check(
    "roll CSS: one label per page at exact mm size",
    "page-break-after: always" in INDEX_HTML
    and "width: var(--label-w)" in INDEX_HTML
    and "height: var(--label-h)" in INDEX_HTML,
)
check(
    "closing labels preview clears the roll @page",
    "function hidePrintSection(id)" in INDEX_HTML
    and "clearPrintPageStyles();" in INDEX_HTML.split(
        "function hidePrintSection(id)")[1].split(
        "function printDocument")[0]
    and "'labelsPageStyle'" in INDEX_HTML,
)
check(
    "copies input defaults to 1",
    re.search(r'id="labelCopies"[^>]*value="1"', INDEX_HTML) is not None,
)
check(
    "openInventory loads the labels panel",
    re.search(
        r"function openInventory\(\) \{[\s\S]*?loadLabelsPanel\(\);",
        INDEX_HTML,
    ) is not None,
)
check(
    "user guide documents pharmacy-name + price labels",
    "ملصقات الأسعار للأرفف" in USER_GUIDE
    and "اسم الصيدلية وسعر البيع" in USER_GUIDE
    and "Code39" not in USER_GUIDE,
)

print()
print(f"TOTAL: {PASSED + FAILED} checks — {PASSED} passed, {FAILED} failed")
if FAILURES:
    print("FAILURES:")
    for name in FAILURES:
        print(f"  - {name}")
    sys.exit(1)
print("ALL CHECKS PASSED")
