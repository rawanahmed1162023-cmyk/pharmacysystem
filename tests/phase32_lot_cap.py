#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 32 (الإصدار 2.9.0، توقعات النسخة محدثة لـ2.9.0): بند المالك المعتمد 2026-12-11
«سقف استعادة العلبة المفتوحة على العدد والقيمة معًا» —
فحوص ساكنة (النسخة، صياغة التسوية بالعدد ووحدته والقيمة
بالجنيه، وغياب أي ظهور للتسوية في الرئيسية/الواجهة بقرار
المالك) + بطارية Node بالـ Handlers الحقيقية
(phase32_lot_cap_node.js): حساب مزدوج جرد+مرتجع بالشرائط
والبرشامات، مرتجع شرعي أكبر من علبة موزع على علبتين بلا
تسوية، مرتجع جزئي متكرر يعبر السقف، وقيمة مخزون وربح بعد
التسوية.
"""

import json
import re
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
PACKAGE_JSON = json.loads(
    (REPO / "package.json").read_text(encoding="utf-8"))
PACKAGE_LOCK = json.loads(
    (REPO / "package-lock.json").read_text(encoding="utf-8"))

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL:", name, detail)


VERSION = PACKAGE_JSON["version"]
print("== Version consistency (derived from package.json) ==")
check("package.json version is semver", bool(re.fullmatch(r"\d+\.\d+\.\d+", VERSION)), VERSION)
check("package-lock version matches package.json", PACKAGE_LOCK["version"] == VERSION, PACKAGE_LOCK["version"])
check("package-lock root version matches package.json",
      PACKAGE_LOCK["packages"][""]["version"] == VERSION,
      PACKAGE_LOCK["packages"][""]["version"])
check("UI version badge matches package.json", f"— الإصدار {VERSION}" in INDEX_HTML, VERSION)

print("== Item: opened-lot restore cap, quantity + value ==")
check("restore caps quantity at the lot total",
      "Math.min(\n        lot.strips_total," in INDEX_JS)
check("restore floors cost_out at zero (value cap)",
      "const newCostOut = Math.max(0, wantedCostOut);" in INDEX_JS)
check("settlement records quantity with its unit",
      "': كمية زائدة ' + excessQuantity + ' ' + lotUnitName" in INDEX_JS
      and "'برشامة'" in INDEX_JS and "'شريط'" in INDEX_JS)
check("settlement records value in EGP, not piasters",
      "(excessValueCents / 100).toFixed(2) + ' جنيه'" in INDEX_JS)
check("settlement stays in the audit log only",
      "lotSettlementNotes.join('؛ ')" in INDEX_JS)
check("no settlement surface on Home or anywhere in the UI",
      "تسوية فائض استعادة" not in INDEX_HTML
      and "lotSettlement" not in INDEX_HTML)

print("== Node battery (real handlers) ==")
env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase32_lot_cap_node.js")],
    env=env, capture_output=True, text=True, timeout=600,
)
sys.stdout.write(result.stdout)
sys.stderr.write(result.stderr)
node_checks = 0
for line in result.stdout.splitlines():
    if line.startswith("phase32 node:"):
        node_checks = int(line.split(":")[1].split("checks")[0])
check("node battery passes", result.returncode == 0,
      f"exit={result.returncode}")
checks += node_checks

print(f"phase32: {checks} checks, {failures} failures")
sys.exit(1 if failures else 0)
