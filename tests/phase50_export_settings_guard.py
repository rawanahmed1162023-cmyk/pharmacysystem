#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 50 (2.14.11): حارس قائمة تصدير الإعدادات."""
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
check("non-export classification present",
      "NON_EXPORT_SETTINGS_KEYS" in INDEX_JS and
      "NON_EXPORT_SETTINGS_KEY_PREFIXES" in INDEX_JS)

env = dict(os.environ)
env.setdefault("NODE_PATH", "/tmp/bs3/node_modules")
result = subprocess.run(
    ["node",
     str(REPO / "tests" / "phase50_export_settings_guard_node.js")],
    capture_output=True, text=True, env=env)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-3000:])
check("node battery", result.returncode == 0)

print(f"phase50: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
