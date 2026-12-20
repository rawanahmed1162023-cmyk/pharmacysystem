#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""تقريب سعر بيع العلبة لأعلى لأقرب نصف جنيه دائمًا (2026-12-19).

فحوص ثابتة لربط الواجهة والملصقات والدليل + بطارية Node
بالمعالجات الحقيقية: حدود، إضافة/تعديل/استيراد/دليل/شراء،
بيع قديم قرشي بخصم وردية وتقسيم وآجل، شريط وقرص، مرتجع،
ربح، ورفض استغلال تقريب الخصم يدويًا عند إجمالي 10.50.
"""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
USER_GUIDE = (REPO / "USER_GUIDE.md").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + (" :: " + str(detail)[:220] if detail else ""))


check("server rounding helper exists",
      "function roundedSellingPriceCents" in INDEX_JS
      and "function roundedSellingPrice" in INDEX_JS)
check("renderer rounding helper exists",
      "function roundedSellingPriceCents" in INDEX_HTML
      and "function roundedSellingPrice" in INDEX_HTML)
check("both sale box paths round",
      INDEX_JS.count(
          "const unitPrice = roundedSellingPrice(medicine.selling_price);"
      ) == 2)
check("strip derivation starts from rounded box price",
      "const sellingCents = roundedSellingPriceCents(sellingPrice);"
      in INDEX_JS)
check("renderer strip/tablet derive from rounded box price",
      INDEX_HTML.count(
          "const sellingCents = roundedSellingPriceCents(medicine.selling_price);"
      ) == 2)
check("sale search shows rounded box price",
      "roundedSellingPrice(medicine.selling_price).toFixed(2)"
      in INDEX_HTML)
check("labels list and print show rounded price",
      INDEX_HTML.count(
          "roundedSellingPrice(medicine.selling_price).toFixed(2) + ' جنيه'"
      ) == 2)
check("directory search returns rounded price",
      "selling_price: roundedSellingPrice(item.selling_price)"
      in INDEX_JS)
check("purchase receiving normalizes selling only",
      "item.sellingPrice = roundedSellingPrice(item.sellingPrice);"
      in INDEX_JS
      and "Math.round(item.purchasePrice * 100) / 100" in INDEX_JS)
check("guide documents box rounding and piaster purchase",
      "19.99 تُباع وتُلصق بـ20.00" in USER_GUIDE
      and "سعر الشراء من المورد وحده يبقى بالقرش" in USER_GUIDE)

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase61_selling_price_rounding_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=120,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase61 node battery passes", result.returncode == 0)

print(f"phase61: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
