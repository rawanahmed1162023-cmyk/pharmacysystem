#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 51 (2.14.11): لا رصيد دائن للعميل أبدًا."""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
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
check("no credit-balance wording in UI",
      "له رصيد دائن" not in INDEX_HTML)

env = dict(os.environ)
env.setdefault("NODE_PATH", "/tmp/bs3/node_modules")
for script in ("phase51_no_customer_credit_node.js",
               "phase51_legacy_heal_node.js"):
    result = subprocess.run(
        ["node", str(REPO / "tests" / script)],
        capture_output=True, text=True, env=env)
    print(result.stdout.strip())
    if result.returncode != 0:
        print(result.stderr.strip()[-3000:])
    check(script, result.returncode == 0)

print(f"phase51: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
