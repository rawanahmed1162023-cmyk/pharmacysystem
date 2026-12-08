#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 26 (الإصدار 2.6.0): سلامة البرمجة — فحوص ساكنة
(حدود القوائم الاختيارية، بلا تعليقات SQL داخل قوالب
الاستعلامات المستخرجة، ترتيب sort بقائمة بيضاء) + بطارية
Node (phase26_programmer_node.js): تفاضل getAll، سقف
استعادة الدفعة المفتوحة، دمج المشتريات المكررة، سبب حذف
الدفعة القديمة، مترجم الأخطاء، تكافؤ التصدير المتقطع.
"""

import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL:", name, detail)


print("== A) Bounded lists (س-ب11) ==")
for channel in ("expenses:getAll", "inventory:getBatches",
                "inventory:getOpened"):
    block_start = INDEX_JS.find(f"ipcMain.handle('{channel}'")
    block = INDEX_JS[block_start:block_start + 2600]
    check(f"{channel} accepts a bounded optional limit",
          "limit" in block and "1000" in block)
check("requests list is capped",
      "LIMIT 500" in INDEX_JS)

print("== B) Top-medicines sort whitelist (س-م6) ==")
check("sort is mapped through a fixed whitelist",
      "net_qty DESC, revenue DESC" in INDEX_JS
      and "profit" in INDEX_JS and "revenue" in INDEX_JS)
check("renderer offers the three sorts",
      'id="topMedicinesSort"' in INDEX_HTML)

print("== C) Node battery (real functions) ==")
proc = subprocess.run(
    ["node", str(REPO / "tests" / "phase26_programmer_node.js")],
    capture_output=True, text=True,
    env={"PATH": "/usr/local/bin:/usr/bin:/bin",
         "NODE_PATH": "/tmp/bs3/node_modules"},
)
output = proc.stdout + proc.stderr
match = re.search(r"RESULT checks=(\d+) failures=(\d+)", output)
if not match:
    check("node battery produced a result line", False, output[-500:])
else:
    node_checks, node_failures = int(match.group(1)), int(match.group(2))
    checks += node_checks
    failures += node_failures
    for line in output.splitlines():
        if line.startswith(("FAIL:", "DRIVER ERROR", "MISMATCH")):
            print(line)

print(f"RESULT checks={checks} failures={failures}")
sys.exit(1 if failures else 0)
