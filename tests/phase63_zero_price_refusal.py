#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""رفض سعر البيع/الشراء صفر أو سالب (قرار المالك 2026-12-20).

فحوص ثابتة لرسائل الواجهة وبقاء تنبيه أقل من جنيه للأسعار
الموجبة الصغيرة + بطارية Node بالمعالجات الحقيقية على قاعدة
مؤقتة: إضافة/تعديل/استيراد/استلام/بيع قديم صفر وسالب.
"""
import os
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
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))


check("server refuses zero selling on add/update",
      INDEX_JS.count("سعر بيع الدواء يجب أن يكون أكبر من صفر") >= 2)
check("server refuses zero prices on receiving",
      "سعر شراء أحد الأصناف يجب أن يكون أكبر من صفر" in INDEX_JS
      and "سعر بيع أحد الأصناف يجب أن يكون أكبر من صفر" in INDEX_JS)
check("server refuses legacy zero-price sale",
      "غير محدد أو صفر؛ حدّد سعر بيع أكبر من صفر" in INDEX_JS)
check("ui purchase messages say greater than zero",
      "اكتب سعر شراء صحيح — أكبر من صفر" in INDEX_HTML
      and "اكتب سعر بيع صحيح — أكبر من صفر" in INDEX_HTML)
check("ui zero-price confirmations removed",
      "سعر الشراء صفر — بونص" not in INDEX_HTML
      and "سيصبح سعر الدواء على الرف صفرًا" not in INDEX_HTML)
check("low box price warning kept for small positive prices",
      "function confirmLowBoxSalePrice" in INDEX_HTML
      and "أقل من جنيه" in INDEX_HTML)

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase63_zero_price_refusal_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=120,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase63 node battery passes", result.returncode == 0)

print(f"phase63: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
