#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 47 (2.14.8): اتساق كل الصلاحيات بابًا وخادمًا."""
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


check("treasury card any-perm",
      'data-perm-any="treasury:view,treasury:manual"' in INDEX_HTML)
check("data-perm-any handler", "data-perm-any" in INDEX_HTML and
      "permissions.some" in INDEX_HTML)
check("training card permission",
      "!hasPerm('training:enter')" in INDEX_HTML)

env = dict(os.environ)
env.setdefault("NODE_PATH", "/tmp/bs3/node_modules")
result = subprocess.run(
    ["node",
     str(REPO / "tests" / "phase47_permission_consistency_node.js")],
    capture_output=True, text=True, env=env)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-3000:])
check("node battery", result.returncode == 0)
print(f"phase47: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
