#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 22 (الإصدار 2.4.0): البيع بالبرشامة (علبة / شريط /
برشامة) — قرار المالك 2026-12-08 بعكس استبعاد مستوى الحباية
السابق، وبامتداده «في كل حاجة»: إدخال الدواء وفاتورة البيع
وكل ما يعرض وحدة أو مخزونًا.

فحوص ساكنة (المخطط الإضافي، التعريف والاشتقاق، قنوات وواجهة
وتقارير) + بطارية Node بالـ Handlers الحقيقية
(phase22_tablet_selling_node.js): التعريف الاختياري وقسمة
الإجمالي على الشرائط بالتساوي، سلسلة الأسعار المشتقة
علبة ← شريط ← برشامة بتقريب نصف الجنيه، مثال المالك
(3 شرائط و3 برشامات)، الفتح التلقائي والتحليل بثلاثة
مستويات، مرتجعات كل المستويات (ومرتجع علبة امتدت تغطيتها
على دفعتين مفتوحتين — إصلاح مسار المرتجعات كله)، حماية
التعريف، جرد البرشامات، الأكثر مبيعًا وبطاقة الحركة
ودفتر الطلبات بالبرشامات.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
PRELOAD = (REPO / "preload.js").read_text(encoding="utf-8")
USER_GUIDE = (REPO / "USER_GUIDE.md").read_text(encoding="utf-8")
PACKAGE_JSON = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
PACKAGE_LOCK = json.loads((REPO / "package-lock.json").read_text(encoding="utf-8"))
# الإصدار يُشتق من package.json ويُتحقق من اتساق badge/lock، لا يُثبَّت برقم تاريخي
VERSION = PACKAGE_JSON["version"]

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))


print("== A) Schema: additive tablet-selling storage ==")
check("medicines gain tablets_per_box", "ADD COLUMN tablets_per_box INTEGER" in DATABASE_JS)
check("opened_stock gains tablets_per_strip snapshot", "ALTER TABLE opened_stock ADD COLUMN tablets_per_strip INTEGER" in DATABASE_JS)
check("sale_item_opened gains tablets_per_strip snapshot", "ALTER TABLE sale_item_opened ADD COLUMN tablets_per_strip INTEGER" in DATABASE_JS)
check("user_version doctrine kept (no bump to 2)", "user_version = 2" not in DATABASE_JS)

print("== B) Server: definition, derivation, engine ==")
check("tablet definition validator exists", "function validateTabletDefinition" in INDEX_JS)
check("server derives the tablet price from the strip price", "function derivedTabletPriceCents" in INDEX_JS)
check("packaging change guard exists", "function assertPackagingDefinitionChangeable" in INDEX_JS)
check("sales accept the tablet unit", "unit !== 'box' && unit !== 'strip' && unit !== 'tablet'" in INDEX_JS)
check("tablet line stamped unit 2", "unit: 2," in INDEX_JS)
check("opened insert carries the tablet snapshot", "tablets_per_strip\n       )\n       VALUES (?, ?, ?, ?, ?, ?, ?)" in INDEX_JS)
check("no stored tablet price anywhere", "tablet_price" not in INDEX_JS and "tablet_price" not in DATABASE_JS)
check("requests availability measured in tablets for tablet medicines", "info.tablets_per_box" in INDEX_JS)
check("top medicines converts all units to the smallest unit", "WHEN si.unit = 2 THEN 1" in INDEX_JS)
check("item card exposes tablet splits", "sold_tablets_qty" in INDEX_JS and "opened_tablets_stock" in INDEX_JS)
check("profit adjustment values tablet counts at the lot unit cost", "ic.unit IN (1, 2)" in INDEX_JS)

print("== C) UI wiring ==")
check("medicine form has tablets-per-box input", 'id="medTabletsPerBox"' in INDEX_HTML)
check("medicine form shows the derived tablet price preview", 'id="medTabletPricePreview"' in INDEX_HTML)
check("renderer derives the tablet price", "function derivedTabletPrice" in INDEX_HTML)
check("sales unit selector offers tablets", '<option value="tablet">برشامة</option>' in INDEX_HTML)
check("stock label decomposes three levels", "' برشامة'" in INDEX_HTML and "medicineTotalUnits" in INDEX_HTML)
check("invoice print labels tablet lines", "item.medicine_name + ' (برشامة)'" in INDEX_HTML)
check("UI version badge matches package.json version", f"— الإصدار {VERSION}" in INDEX_HTML)

print("== D) Docs and version ==")
check("package-lock version matches package.json", PACKAGE_LOCK["version"] == VERSION and PACKAGE_LOCK["packages"][""]["version"] == VERSION)
check("user guide documents tablet selling", "البيع بالبرشامة" in USER_GUIDE)
check("user guide documents the derived tablet price", "سعر البرشامة محسوب دائمًا" in USER_GUIDE)

print("== E) Node battery (real handlers) ==")
proc = subprocess.run(
    ["node", str(REPO / "tests" / "phase22_tablet_selling_node.js")],
    capture_output=True, text=True,
    env={"PATH": "/usr/local/bin:/usr/bin:/bin", "NODE_PATH": "/tmp/bs3/node_modules"},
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
