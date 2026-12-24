#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 39 (الإصدار 2.14.11): دليل الأدوية المدمج.
فحوص ساكنة (النسخة، الزرار، النسبة الهادية، ملف الدليل في
البناء) + سلامة بيانات الدليل نفسه + بطارية Node بالـ Handlers
الحقيقية (بحث عربي/إنجليزي/باركود، استيراد مختار/الكل، تخطي
موجود، ذرية، صلاحية)."""
import gzip
import json
import re
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
H = (REPO / "index.html").read_text(encoding="utf-8")
JS = (REPO / "index.js").read_text(encoding="utf-8")
PRE = (REPO / "preload.js").read_text(encoding="utf-8")
PKG = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
LOCK = json.loads((REPO / "package-lock.json").read_text(encoding="utf-8"))
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name, detail)


VERSION = PKG["version"]
print("== Version consistency (derived from package.json) ==")
check("package.json version is semver", bool(re.fullmatch(r"\d+\.\d+\.\d+", VERSION)), VERSION)
check("package-lock version matches package.json", LOCK["version"] == VERSION, LOCK["version"])
check("package-lock root version matches package.json", LOCK["packages"][""]["version"] == VERSION)
check("UI version badge matches package.json", f"— الإصدار {VERSION}" in H, VERSION)
check("directory file in build",
      "drug-directory.json.gz" in PKG["build"]["files"])
check("license file in build", "LICENSE-DATA" in PKG["build"]["files"])

print("== UI ==")
check("directory fold in medicines", 'id="drugDirectoryFold"' in H
      and "استيراد من دليل الأدوية" in H)
check("fold gated by medicines:add",
      'data-perm="medicines:add" id="drugDirectoryFold"' in H)
check("search + selected + all buttons",
      all(x in H for x in ['id="directorySearch"',
                           'id="directoryImportSelectedBtn"',
                           'id="directoryImportAllBtn"']))
check("preload bridges", "medicines:directorySearch" in PRE
      and "medicines:directoryImport" in PRE)
check("attribution quiet in settings",
      "Egyptian Drug Database (eg-drugs) by Mahmoud Mohamed" in H
      and H.count("Mahmoud Mohamed") == 1)
check("no attribution on import button area",
      "Mahmoud" not in H[H.index('id="drugDirectoryFold"'):
                         H.index('id="drugDirectoryFold"') + 2000])

print("== Server ==")
check("handlers exist", "medicines:directorySearch" in JS
      and "medicines:directoryImport" in JS)
check("permission on both",
      JS.count("requirePermission('medicines:add');") >= 5)
check("reuses import core with name skip",
      "existingIdentityIndex" in JS and "'دليل الأدوية'" in JS)
check("offline bundled file", "drug-directory.json.gz" in JS
      and "gunzipSync" in JS)

print("== Directory data ==")
raw = gzip.decompress((REPO / "drug-directory.json.gz").read_bytes())
data = json.loads(raw.decode("utf-8"))
check("count 27471", len(data) == 27471, len(data))
check("all priced > 0", all(x[3] > 0 for x in data))
names = [x[0].lower() for x in data]
check("names unique", len(set(names)) == len(names))
bcs = [x[2] for x in data if x[2]]
check("barcodes unique digits", len(set(bcs)) == len(bcs)
      and all(b.isdigit() and 8 <= len(b) <= 14 for b in bcs),
      len(bcs))
check("barcodes > 10000", len(bcs) > 10000, len(bcs))
strips = [x for x in data if x[4] >= 2]
check("verified strips > 6000", len(strips) > 6000, len(strips))
check("tablets divide by strips",
      all(x[5] % x[4] == 0 for x in strips))
check("arabic names present",
      sum(1 for x in data if x[1]) > 27000)
check("gz size reasonable",
      (REPO / "drug-directory.json.gz").stat().st_size < 1024 * 1024)
lic = (REPO / "LICENSE-DATA").read_text(encoding="utf-8")
check("license attribution file",
      "Mahmoud Mohamed" in lic and "CC BY 4.0" in lic)

print("== Node battery ==")
env = dict(os.environ)
env["NODE_PATH"] = str(Path.home() / "workspace/tools/bs3/node_modules")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase39_drug_directory_node.js")],
    capture_output=True, text=True, env=env)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-2000:])
check("node battery green", result.returncode == 0)

print(f"phase39: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
