#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 6G — Shelf price/barcode labels (ملصقات الأسعار والباركود) battery
=========================================================================

Standalone test (Python stdlib only + Node for executing the real
generator) covering phase 6G, a renderer/print-only phase:

  * A pure-JavaScript Code39 generator inside index.html: the full
    standard pattern table (digits, uppercase letters, the symbols
    - . space $ / + % and the * start/stop character), a normaliser
    that uppercases input and rejects empty text or unsupported
    symbols instead of drawing a corrupt barcode, and a DOM
    renderer that draws the bars as divs of two widths.
  * A labels panel in the inventory section: instant search,
    a checkbox list of medicines filled from api.getMedicines,
    copies-per-label count, label size choice (large/medium/small
    driving grid columns and font sizes through CSS classes) and
    a preview/print button. All DOM is built with textContent.
  * A new labelsPrint print section registered in
    PRINT_SECTION_IDS and in the @media print visibility rules:
    a grid of labels (medicine name, selling price, barcode and
    its human-readable number), no store header (shelf labels),
    page-break-inside: avoid on every label.

What is verified COMPUTATIONALLY (not re-implemented):
  * The pattern table is EXTRACTED from index.html and compared
    character-by-character against an independent standard Code39
    table written below in bit form (1 = wide, 0 = narrow, in
    bar/space element order).
  * The real generator functions (CODE39_PATTERNS +
    code39Normalize + code39Error + code39ElementSequence) are
    EXTRACTED VERBATIM from the page and executed in Node; the
    element sequences they produce for known barcodes ('12345',
    'PHARM1', lowercase 'pharm1') are compared element-by-element
    against sequences computed in Python from the independent
    standard table, and the rejection paths (empty, unsupported
    symbol, literal '*') are executed for real.
  * Both <script> blocks of index.html are extracted and passed
    through `node --check`.

What is covered by STATIC checks:
  * Print registration, panel controls, size classes, the
    openInventory hook, absence of innerHTML in the whole labels
    JS block (medicine data reaches the DOM only via textContent),
    absence of a store header in the labels print section, and
    the user-guide paragraph. Electron's live print dialog on
    Windows remains part of the final acceptance phase.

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
# 1. Independent standard Code39 table (bit form: 1 = wide, 0 = narrow;
#    elements in order bar, space, bar, space, ... — 9 elements, 3 wide)
# ---------------------------------------------------------------------------

STANDARD_CODE39_BITS = {
    '0': '000110100', '1': '100100001', '2': '001100001',
    '3': '101100000', '4': '000110001', '5': '100110000',
    '6': '001110000', '7': '000100101', '8': '100100100',
    '9': '001100100',
    'A': '100001001', 'B': '001001001', 'C': '101001000',
    'D': '000011001', 'E': '100011000', 'F': '001011000',
    'G': '000001101', 'H': '100001100', 'I': '001001100',
    'J': '000011100', 'K': '100000011', 'L': '001000011',
    'M': '101000010', 'N': '000010011', 'O': '100010010',
    'P': '001010010', 'Q': '000000111', 'R': '100000110',
    'S': '001000110', 'T': '000010110',
    'U': '110000001', 'V': '011000001', 'W': '111000000',
    'X': '010010001', 'Y': '110010000', 'Z': '011010000',
    '-': '010000101', '.': '110000100', ' ': '011000100',
    '$': '010101000', '/': '010100010', '+': '010001010',
    '%': '000101010', '*': '010010100',
}


def bits_to_nw(bits):
    return ''.join('w' if b == '1' else 'n' for b in bits)


def expected_sequence(text):
    """Element sequence for a barcode, computed from the standard
    table: '*' + text + '*', each character 9 elements alternating
    bar/space starting with a bar, one narrow space between
    characters. Tokens: 'B'/'S' + 'N'/'W'."""
    full = '*' + text.strip().upper() + '*'
    sequence = []
    for ci, ch in enumerate(full):
        bits = STANDARD_CODE39_BITS[ch]
        for i, bit in enumerate(bits):
            sequence.append(
                ('B' if i % 2 == 0 else 'S') + ('W' if bit == '1' else 'N')
            )
        if ci < len(full) - 1:
            sequence.append('SN')
    return sequence


# ---------------------------------------------------------------------------
# 2. Extract the pattern table from index.html and compare it
# ---------------------------------------------------------------------------

print("== Code39 pattern table vs the independent standard ==")

m = re.search(r"const CODE39_PATTERNS = \{(.*?)\};", INDEX_HTML, re.S)
check("CODE39_PATTERNS table exists in index.html", m is not None)

page_patterns = {}
if m:
    for ch, pattern in re.findall(r"'(.?)':\s*'([nw]+)'", m.group(1)):
        page_patterns[ch] = pattern

check(
    "table holds exactly the 44 standard characters",
    set(page_patterns) == set(STANDARD_CODE39_BITS),
    f"page={sorted(page_patterns)}",
)

mismatches = [
    ch for ch, bits in STANDARD_CODE39_BITS.items()
    if page_patterns.get(ch) != bits_to_nw(bits)
]
check(
    "every pattern matches the standard table",
    not mismatches,
    f"mismatches: {mismatches}",
)

check(
    "every pattern has 9 elements with exactly 3 wide",
    all(
        len(p) == 9 and p.count('w') == 3
        for p in page_patterns.values()
    ),
)

# ---------------------------------------------------------------------------
# 3. Execute the real generator in Node and compare sequences
# ---------------------------------------------------------------------------

print("== Real generator executed in Node ==")

start = INDEX_HTML.index("const CODE39_PATTERNS")
end_marker = "// يبني عنصر DOM للباركود"
end = INDEX_HTML.index(end_marker)
pure_js = INDEX_HTML[start:end]

check(
    "extracted chunk contains the three pure functions",
    all(
        name in pure_js
        for name in (
            "function code39Normalize",
            "function code39Error",
            "function code39ElementSequence",
        )
    ),
)

driver = pure_js + """
const out = {
  seq12345: code39ElementSequence('12345'),
  seqPharm: code39ElementSequence('PHARM1'),
  seqLower: code39ElementSequence('pharm1'),
  seqSpaced: code39ElementSequence('A B-2'),
  emptyResult: code39ElementSequence(''),
  blankResult: code39ElementSequence('   '),
  unsupportedResult: code39ElementSequence('12@45'),
  starResult: code39ElementSequence('12*45'),
  errEmpty: code39Error(''),
  errUnsupported: code39Error('12@45'),
  errValid: code39Error('PHARM1')
};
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
check("node executed the extracted generator", proc.returncode == 0,
      proc.stderr.strip()[:300])

results = {}
if proc.returncode == 0:
    results = json.loads(proc.stdout.strip().splitlines()[-1])

if results:
    check(
        "sequence for '12345' matches element-by-element",
        results["seq12345"] == expected_sequence('12345'),
        f"len page={len(results['seq12345'] or [])} "
        f"expected={len(expected_sequence('12345'))}",
    )
    check(
        "sequence for 'PHARM1' matches element-by-element",
        results["seqPharm"] == expected_sequence('PHARM1'),
    )
    check(
        "lowercase input is normalised to the same barcode",
        results["seqLower"] == results["seqPharm"],
    )
    check(
        "space and dash barcode 'A B-2' matches the standard",
        results["seqSpaced"] == expected_sequence('A B-2'),
    )
    check(
        "empty barcode is rejected (null), not drawn",
        results["emptyResult"] is None and results["blankResult"] is None,
    )
    check(
        "unsupported symbol '@' is rejected (null), not drawn",
        results["unsupportedResult"] is None,
    )
    check(
        "literal '*' inside the data is rejected (null)",
        results["starResult"] is None,
    )
    check(
        "error message for an empty barcode is explicit",
        bool(results["errEmpty"]) and 'فارغ' in results["errEmpty"],
    )
    check(
        "error message names the unsupported symbol",
        bool(results["errUnsupported"]) and '@' in results["errUnsupported"],
    )
    check(
        "a valid barcode produces no error",
        results["errValid"] is None,
    )

# ---------------------------------------------------------------------------
# 4. node --check on both extracted UI script blocks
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
# 5. Static checks: print section, panel, safety
# ---------------------------------------------------------------------------

print("== Static checks ==")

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

media_print = INDEX_HTML[INDEX_HTML.index("@media print"):]
media_print = media_print[:media_print.index("\n}\n") + 3] \
    if "\n}\n" in media_print else media_print
check(
    "@media print makes labelsPrint visible",
    "#labelsPrint" in media_print and "visibility: visible" in media_print,
)

check(
    "labels never split across pages (page-break-inside: avoid)",
    re.search(
        r"\.price-label \{[^}]*page-break-inside: avoid",
        INDEX_HTML,
    ) is not None,
)

labels_section = INDEX_HTML[
    INDEX_HTML.index('<section id="labelsPrint"'):
    INDEX_HTML.index('</section>', INDEX_HTML.index('<section id="labelsPrint"'))
]
check(
    "labels print section has no store header (shelf labels)",
    "data-print-name" not in labels_section
    and "data-print-header" not in labels_section,
)
check(
    "labels print section reuses the shared print/close actions",
    "printDocument('a4')" in labels_section
    and "hidePrintSection('labelsPrint')" in labels_section,
)

for element_id in (
    "medicineLabelsPanel", "labelSearch", "labelCopies", "labelSize",
    "labelsMedicineList", "printLabelsBtn", "labelsMessage",
):
    check(f"panel element #{element_id} exists", f'id="{element_id}"' in INDEX_HTML)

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
    "copies input defaults to 1",
    re.search(
        r'id="labelCopies"[^>]*value="1"', INDEX_HTML
    ) is not None,
)

labels_js_start = INDEX_HTML.index("مولّد Code39 بجافاسكربت")
labels_js_end = INDEX_HTML.index(
    "addEventListener('click', printSelectedLabels);"
) + len("addEventListener('click', printSelectedLabels);")
labels_js = INDEX_HTML[labels_js_start:labels_js_end]

check(
    "labels JS never uses innerHTML (medicine data via textContent)",
    "innerHTML" not in labels_js,
)
check(
    "medicine name and price reach labels via textContent",
    "nameEl.textContent = medicine.name" in labels_js
    and "priceEl.textContent" in labels_js,
)
check(
    "panel list is filled from api.getMedicines",
    "labelsMedicines = await api.getMedicines();" in labels_js,
)
check(
    "instant search re-renders the checkbox list",
    "getElementById('labelSearch')" in labels_js
    and "addEventListener('input', renderLabelsMedicineList)" in labels_js,
)
check(
    "printing validates every selected barcode before building",
    "code39Error(medicine.barcode)" in labels_js,
)
check(
    "openInventory loads the labels panel",
    re.search(
        r"function openInventory\(\) \{[^}]*loadLabelsPanel\(\);",
        INDEX_HTML,
    ) is not None,
)

check(
    "user guide documents the labels and Code39 readability",
    "ملصقات الأسعار والباركود" in USER_GUIDE and "Code39" in USER_GUIDE,
)

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

print()
print(f"TOTAL: {PASSED + FAILED} checks — {PASSED} passed, {FAILED} failed")
if FAILURES:
    print("FAILURES:")
    for name in FAILURES:
        print(f"  - {name}")
    sys.exit(1)
print("ALL CHECKS PASSED")
