#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 45 (2.14.8): بحث سجل المشتريات بالمورد والرقم والتاريخ."""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name, detail)


for el in ("purchaseHistorySearch", "purchaseHistoryFrom",
           "purchaseHistoryTo", "clearPurchaseHistorySearch",
           "نتائج البحث", "لا توجد فواتير مطابقة للبحث",
           "مرتجع شراء"):
    check(f"ui has {el}", el in INDEX_HTML)
import json as _json
_VERSION = _json.loads(
    (REPO / "package.json").read_text(encoding="utf-8"))["version"]
check("version badge matches package.json",
      f"الإصدار {_VERSION}" in INDEX_HTML)
handler = INDEX_JS[INDEX_JS.index("ipcMain.handle('purchases:getAll'"):
                   INDEX_JS.index("ipcMain.handle('purchases:getDetails'")]
check("server permission kept", "purchases:view" in handler and "requireAnyPermission" in handler)
check("server normalized search", "normalizeDirectoryName" in handler)
check("server date bounds", "dateFrom" in handler and "dateTo" in handler)

env = dict(os.environ)
env.setdefault("NODE_PATH", "/tmp/bs3/node_modules")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase45_purchase_history_search_node.js")],
    capture_output=True, text=True, env=env)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-2000:])
check("node battery", result.returncode == 0)

print(f"phase45: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
