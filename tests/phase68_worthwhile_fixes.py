#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""أجزاء 6-10 بمنطق المالك: ما يستاهل فعلًا فقط."""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
PRELOAD = (REPO / "preload.js").read_text(encoding="utf-8")
PACKAGE = (REPO / "package.json").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))


check("below cost owner only with confirm and audit",
      "البيع أقل من التكلفة للمالك فقط" in INDEX_JS
      and "BELOW_COST_CONFIRM" in INDEX_JS
      and "sale_below_cost" in INDEX_JS
      and "confirmBelowCost" in INDEX_HTML)
check("sale-only cashier can print",
      "['sales:view', 'sales:return', 'sales:create']" in INDEX_JS)
check("dynamic thermal height and page",
      "heightMicrons" in INDEX_JS and "heightMicrons" in INDEX_HTML
      and "@page { size: 80mm" in INDEX_HTML
      and "box-sizing: border-box" in INDEX_HTML)
check("training tag all prints and labels",
      "print-training-tag" in INDEX_HTML
      and INDEX_HTML.count("وضع التدريب") >= 3)
check("purchase refund print all methods",
      "result.purchase.card_refund" in INDEX_HTML
      and "result.purchase.instapay_refund" in INDEX_HTML)
check("corrupt db recovery dialog",
      "تعذر فتح بيانات الصيدلية" in INDEX_JS
      and "استعادة نسخة احتياطية" in INDEX_JS
      and "corrupt-" in INDEX_JS)
check("training db restore refused and warning",
      "is_training_db" in INDEX_JS
      and "قاعدة وضع التدريب" in INDEX_JS
      and "كلمات المرور والصلاحيات وسؤال الأمان" in INDEX_JS
      and "الترخيص فيبقى الأبعد انتهاءً بين الحالي والمستعاد" in INDEX_JS)
check("training flag expires 12h",
      "12 * 60 * 60 * 1000" in INDEX_JS)
check("clock floor license seller login",
      "clock_floor_ms" in INDEX_JS
      and INDEX_JS.count("effectiveNowMs()") >= 4)
check("purchase return net sold cap",
      "net_sold" in INDEX_JS and "بيع منها" in INDEX_JS)
check("expenses summary server",
      "expenses:getSummary" in INDEX_JS
      and "getExpensesSummary" in PRELOAD
      and "getExpensesSummary" in INDEX_HTML)
check("medicines render cap and debounce",
      "filtered.slice(0, 300)" in INDEX_HTML
      and "medicineSearchTimer" in INDEX_HTML)
check("auto backup failure in backup section",
      "last_auto_error" in INDEX_JS
      and "آخر نسخة تلقائية فشلت" in INDEX_HTML)
check("guide shipped in installer",
      "USER_GUIDE.md" in PACKAGE)
check("no owner alerts reintroduced",
      "owner_alert" not in INDEX_JS and "owner_alert" not in INDEX_HTML)

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase68_worthwhile_fixes_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=180,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase68 node battery passes", result.returncode == 0)

print(f"phase68: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
