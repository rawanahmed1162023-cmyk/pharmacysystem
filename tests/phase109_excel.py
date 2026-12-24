#!/usr/bin/env python3
"""المرحلة 109: دفعة Excel كاملة (1 سلامة أسعار الاستيراد،
2 ملخص أسباب وأرقام عربية، 3 نص اقرأني والدليل) داخل 2.19.28."""
import os
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
XLSX = (ROOT / "xlsx.js").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


def aliases_block(src, const_name):
    start = src.index(const_name)
    return src[start:src.index("};", start)]


for label, src, const_name in (
        ("server", JS, "const MEDICINE_IMPORT_HEADER_ALIASES"),
        ("ui", HTML, "const CSV_HEADER_ALIASES")):
    block = aliases_block(src, const_name)
    check(f"1 {label} aliases: price/code removed, cost kept",
          "'price'" not in block and "'code'" not in block
          and "'cost'" in block
          and "'selling_price'" in block
          and "'purchase_price'" in block, block)

check("1 csv cell-count row error in ui parser",
      "rows[i].length !== headers.length" in HTML
      and "rowErrors" in HTML
      and "cell_count" in JS)
check("1 csv strict utf-8 then windows-1256",
      "new TextDecoder('utf-8', { fatal: true })" in HTML
      and "new TextDecoder('windows-1256')" in HTML
      and "readAsText(file, 'UTF-8')" not in HTML)
check("1 replacement-char name rejected server-side",
      "kind: 'name_encoding'" in JS and "includes('�')" in JS)
check("1 first visible sheet + hidden columns blanked/reported",
      "state === 'hidden'" in XLSX
      and "veryHidden" in XLSX
      and "hiddenSheetNames" in XLSX
      and "hiddenColumns" in XLSX
      and "blankedColIndexes" in XLSX)
check("1 summary channels guarded, preload exposed, no write",
      JS.count("requirePermission('medicines:add')") >= 4
      and "medicines:importSummary" in JS
      and "medicines:importXlsxSummary" in JS
      and "importMedicinesSummary" in PRELOAD
      and "importMedicinesXlsxSummary" in PRELOAD
      and "function importFileSummary" in JS)
check("1 one confirm before save, same numbers in result",
      "confirmImportSummary(summary)" in HTML
      and "importSummaryLines(result.fileSummary)" in HTML
      and "importFileSummary(rows, importMeta)" in JS)
check("1 ignored columns announced both paths",
      "ignoredColumns" in JS and "ignoredColumns" in HTML
      and "أعمدة في الملف لن تُستورد" in HTML)
check("2 error summary mirror + labels",
      "errorSummary" in JS and "errorSummaryText" in HTML
      and "ERROR_KIND_LABELS" in HTML
      and "cell_count: 'خانات الصف لا تطابق الترويسة'" in HTML)
check("2 arabic numerals normalized server and ui",
      "function normalizeImportDigits" in JS
      and "٫" in JS and "٫" in HTML
      and "normalizeImportDigits(row.barcode" in JS)
check("3 readme rows: debt/net/stock/definitions",
      "deferred_credit" in JS.split("buildExportReadmeTable")[1][:9000]
      and "sales.total" in JS.split("buildExportReadmeTable")[1][:9000]
      and "medicines.quantity" in JS.split(
          "buildExportReadmeTable")[1][:9000]
      and "تعريفات" in JS.split("buildExportReadmeTable")[1][:9000])
check("3 guide corrected: definitions only, no as-is restore",
      "تصلح كما هي لإعادة الاستيراد" not in GUIDE
      and "تعريفاتٍ فقط" in GUIDE
      and "مش استعادة نسخة احتياطية" in GUIDE
      and "أول ورقة ظاهرة" in GUIDE)
check("batch line in system report, version untouched",
      "دفعة Excel 1 و2 و3" in REPORT
      and '"version": "2.19.30"' in
      (ROOT / "package.json").read_text(encoding="utf-8"))
check("no killed hanika built",
      "medicines:importPreview" not in JS
      and "importPreview" not in HTML
      and "منتقي أوراق" not in HTML
      and not re.search(r"sellingPrice <= purchasePrice.*errors\.push",
                        JS, re.S))

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase109_excel_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase109 node battery passes", result.returncode == 0)
print(f"phase109: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
