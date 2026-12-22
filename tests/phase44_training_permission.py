#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 44 (2.14.8): صلاحية دخول وضع التدريب قابلة للمنح."""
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


shift_block = INDEX_JS[INDEX_JS.index("const SHIFT_PERMISSIONS"):
                       INDEX_JS.index("const ALL_PERMISSIONS")]
all_block = INDEX_JS[INDEX_JS.index("const ALL_PERMISSIONS"):
                     INDEX_JS.index("const ROLE_PERMISSIONS")]
check("training:enter in ALL_PERMISSIONS", "'training:enter'" in all_block)
check("training:enter not in shift template",
      "'training:enter'" not in shift_block)
check("label in permissions editor",
      "'training:enter': 'دخول وضع التدريب'" in INDEX_HTML)
check("server fresh check",
      "hasPermission(freshActor, 'training:enter')" in INDEX_JS)
import json as _json
_VERSION = _json.loads(
    (REPO / "package.json").read_text(encoding="utf-8"))["version"]
check("version badge matches package.json",
      f"الإصدار {_VERSION}" in INDEX_HTML)

env = dict(os.environ)
env.setdefault("NODE_PATH", "/tmp/bs3/node_modules")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase44_training_permission_node.js")],
    capture_output=True, text=True, env=env)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-2000:])
check("node battery", result.returncode == 0)

print(f"phase44: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
