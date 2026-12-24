#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 46 (2.14.8): إصلاحات معتمدة ١،٢،٣،٤،٥،٦،٧،١٠."""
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


import json as _json
_VERSION = _json.loads(
    (REPO / "package.json").read_text(encoding="utf-8"))["version"]
check("version badge matches package.json",
      f"الإصدار {_VERSION}" in INDEX_HTML)
check("directory min zero", "min_stock: 0" in INDEX_HTML or
      "min_stock: 0" in INDEX_JS)
check("import-all count confirm",
      "drugDirectoryTotal + ' دواءً'" in INDEX_HTML)
check("return request key server", "completedSaleReturnRequests" in INDEX_JS)
check("return guard UI", "completeReturnInner" in INDEX_HTML)
check("purchase cache sync", "syncPurchaseMedicineCache" in INDEX_HTML)
check("name+barcode skip all imports",
      "قاعدة التخطي: باركودان مختلفان فعلًا" in INDEX_JS
      and "existingIdentityIndex" in INDEX_JS)
check("export whitelist", "EXPORT_SETTINGS_KEYS" in INDEX_JS)
check("overpayment hard reject",
      "رفض كامل لسداد يتجاوز رصيد العميل" in INDEX_JS)
check("purchase price alert",
      "purchasePriceNeedsAlert" in INDEX_HTML and
      "confirmPurchasePriceAlert(purchaseCart)" in INDEX_HTML)
check("restore identity confirm",
      "تأكيد أخير بهوية الملف" in INDEX_JS and
      "pharmacyName" in INDEX_JS)

env = dict(os.environ)
env.setdefault("NODE_PATH", "/tmp/bs3/node_modules")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase46_approved_fixes_node.js")],
    capture_output=True, text=True, env=env)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-3000:])
check("node battery", result.returncode == 0)

print(f"phase46: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
