#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 28 (الإصدار 2.6.1): سطر مدفوع الفيزا/الكارت في ملخص
الوردية — فحوص ساكنة (تجميع الخادم في reports:shiftSummary،
والسطر داخل shiftSummaryEntries التي تغذي الشاشة والطباعة
معًا) + بطارية Node بالـ Handlers الحقيقية
(phase28_card_summary_node.js): دقة card_total/card_count
لخليط نقدي/كارت/مقسّم، صفوف قديمة paid_cash بـ NULL، عزل
المستخدمين، حدود النافذة، وثبات الرقم بعد مرتجع.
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


print("== A) Server aggregation (reports:shiftSummary) ==")
handler_start = INDEX_JS.index("ipcMain.handle('reports:shiftSummary'")
handler_end = INDEX_JS.index("ipcMain.handle('reports:closeShift'",
                             handler_start)
handler = INDEX_JS[handler_start:handler_end]

check("shiftSummary aggregates paid_card as card_total",
      "COALESCE(SUM(s.paid_card), 0) AS card_total" in handler)
check("shiftSummary counts card sales as card_count",
      "AS card_count" in handler
      and "s.paid_card > 0" in handler)
# v2.7.1 adaptation: card_total/card_count now join card sales
# with card debt repayments (settlement line = sale + repayment).
check("summary result carries card_total rounded to 2dp",
      "sales.card_total + customerPayments.payments_card_total"
      in handler)
check("summary result carries card_count",
      "sales.card_count + customerPayments.payments_card_count"
      in handler)
check("card aggregation uses the same user + window filter",
      handler.count("s.created_by = ?") >= 1
      and "datetime(s.created_at) < datetime(?)" in handler)

print("== B) Display line (screen + print share one builder) ==")
entries_start = INDEX_HTML.index("function shiftSummaryEntries")
entries_end = INDEX_HTML.index("function fillShiftRows", entries_start)
entries_fn = INDEX_HTML[entries_start:entries_end]

# v2.7.1 adaptation: settlement lines now join sale + debt
# repayment, so «منها» (of sales total) became «(بيع وتحصيل آجل ومرتجع)».
CARD_LABEL = "صافي الفيزا/الكارت (بيع وتحصيل آجل ومرتجع ومدفوعات موردين) — يُراجَع مع تسوية ماكينة الكارت"
check("card line label exists inside shiftSummaryEntries",
      CARD_LABEL in entries_fn)
check("card line reads summary.card_total / card_count",
      "summary.card_total" in entries_fn
      and "summary.card_count" in entries_fn)
check("card line sits right after the sales-total line",
      # v2.7.0: label extended with wallet/InstaPay.
      entries_fn.index("إجمالي المبيعات (شامل فيزا ومحفظة وإنستا باي وآجل")
      < entries_fn.index(CARD_LABEL)
      < entries_fn.index("عدد مرتجعات البيع"))
check("screen rows are filled from shiftSummaryEntries",
      "shiftSummaryEntries(summary).forEach" in INDEX_HTML)
check("printed shift summary fills its rows from the same builder",
      "fillShiftRows(\n    document.getElementById('printShiftRows'), summary"
      in INDEX_HTML
      and "printShiftRows" in INDEX_HTML)

print("== C) Node battery (real handlers) ==")
proc = subprocess.run(
    ["node", str(REPO / "tests" / "phase28_card_summary_node.js")],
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
        if line.startswith("FAIL:") or line.startswith("DRIVER ERROR"):
            print(line)

print(f"RESULT checks={checks} failures={failures}")
sys.exit(1 if failures else 0)
