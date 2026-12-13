#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 48 (2.14.8): طباعة الوردية بالمعدود والفرق والمتوقع."""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
env = dict(os.environ)
env.setdefault("NODE_PATH", "/tmp/bs3/node_modules")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase48_shift_print_node.js")],
    capture_output=True, text=True, env=env)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-3000:])
print(f"phase48: {1 if result.returncode == 0 else 0}/1")
sys.exit(1 if result.returncode else 0)
