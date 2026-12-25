#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 43 (الإصدار 2.14.11): تقفيل ورديات تكاملي — فحوص
ساكنة (دالة السلسلة في الخادم، سطور الشاشة/الطباعة، عمود
رصيد أول الفترة) + بطارية Node بالـ Handlers الحقيقية
(phase43_cumulative_shift_node.js) بمثال المالك حرفيًا
درج 100 وفترة ثانية 50 بلا إعادة عدّ، وفكة باقية، وسحب مالك مصروفًا، وسداد/
مرتجع كل وسيلة صافيًا، وتقفيل متأخر لا يكسر السلسلة.
"""

import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL:", name, detail)


print("== A) Server chain ==")
check("shiftChainContext exists",
      "function shiftChainContext" in INDEX_JS)
check("previous closing any user by period_to",
      "ORDER BY datetime(period_to) DESC, id DESC" in INDEX_JS)
check("summary exposes actual period-end drawer total",
      "expected_drawer_total: actualChain.expected_cents / 100" in INDEX_JS
      and "closing_variance_inside_period" in INDEX_JS)
check("summary exposes day totals per method",
      all(k in INDEX_JS for k in (
          "day_cash_total", "day_card_total",
          "day_wallet_total", "day_instapay_total")))
check("closeShift expected from chain",
      "const expectedCents = chain.expected_cents;" in INDEX_JS)
check("opening_cents migration",
      "ADD COLUMN opening_cents" in DATABASE_JS)

print("== B) Screen and print lines ==")
entries_start = INDEX_HTML.index("function shiftSummaryEntries")
entries = INDEX_HTML[entries_start:entries_start + 16000]
for label in ("رصيد أول الفترة", "الدرج",
              "إجمالي فترة التقفيل — كاش",
              "إجمالي فترة التقفيل — فيزا/كارت",
              "إجمالي فترة التقفيل — محفظة إلكترونية",
              "إجمالي فترة التقفيل — إنستا باي"):
    check("entry label: " + label, label in entries)
check("print uses expected drawer total",
      "summary.expected_drawer_total" in INDEX_HTML)

print("== C) Node battery ==")
env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase43_cumulative_shift_node.js")],
    cwd=REPO, env=env, capture_output=True, text=True)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("node battery passes", result.returncode == 0)

print(f"phase43: {checks} checks, {failures} failures")
sys.exit(1 if failures else 0)
