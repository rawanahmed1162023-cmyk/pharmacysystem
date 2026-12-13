#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 54 (2.14.13): الشراء الآجل من المورد — مدفوع الآن
ووسيلته، دفعات سداد FIFO، مرتجع يخصم المستحق أولًا، تسويات
الوردية واليوم، صلاحيات، ترحيل قديم، تصدير واستعادة."""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name, detail)


env = dict(os.environ)
env.setdefault("NODE_PATH", "/tmp/bs3/node_modules")
result = subprocess.run(
    ["node", str(REPO / "tests" /
                 "phase54_supplier_credit_node.js")],
    capture_output=True, text=True, env=env)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-3000:])
check("phase54 node", result.returncode == 0)
print(f"phase54: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
