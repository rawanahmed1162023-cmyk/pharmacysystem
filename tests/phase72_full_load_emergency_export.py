#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""تحميل كامل لاسترجاع الطوارئ والتعافي ورسائل النسخ وجولة التصدير (2.19.5)."""
import os, subprocess, sys
from pathlib import Path
REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
PACKAGE = (REPO / "package.json").read_text(encoding="utf-8")
LOCK = (REPO / "package-lock.json").read_text(encoding="utf-8")
REPORT = (REPO / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
checks = failures = 0
def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))
import json as _json
VERSION = _json.loads(PACKAGE)["version"]
check("current version consistent across surfaces",
      LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in INDEX_HTML
      and f"**الإصدار:** {VERSION}" in REPORT)
# تهيئة الطوارئ قبل whenReady: Database والثوابت تسبق تسجيل الرد
check("emergency init before whenReady",
      INDEX_JS.index("const Database = require('better-sqlite3');")
      < INDEX_JS.index("app.whenReady().then")
      and INDEX_JS.index("const BACKUP_CORE_TABLES")
      < INDEX_JS.index("app.whenReady().then")
      and INDEX_JS.index("const SUPPORTED_USER_VERSION")
      < INDEX_JS.index("app.whenReady().then"))
check("no raw startup/emergency dialog text",
      "String(startupError.message" not in INDEX_JS
      and "String(restoreError.message" not in INDEX_JS)
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")
check("integrity result stays in console, not user message",
      "'قاعدة البيانات تالفة (' + startupIntegrity" not in DATABASE_JS
      and "fs.mkdirSync(path.dirname(dbPath), { recursive: true })"
      in DATABASE_JS)
check("export purchase-price fallback in both collectors",
      INDEX_JS.count("lastPositivePurchasePrices(database)") >= 2
      and "exportRowValues(name, columns, row, purchasePrices)" in INDEX_JS)
env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase72_full_load_emergency_export_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-2000:])
check("phase72 node battery passes", result.returncode == 0)
print(f"phase72: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
