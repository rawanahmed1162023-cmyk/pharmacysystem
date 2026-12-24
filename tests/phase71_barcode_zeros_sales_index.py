"""المرحلة 71 (2.19.2): أصفار باركود بادئة وفهرس مبيعات الفترة."""
import json
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
HTML = (REPO / "index.html").read_text(encoding="utf-8")
JS = (REPO / "index.js").read_text(encoding="utf-8")
DB = (REPO / "database.js").read_text(encoding="utf-8")
VERSION = json.loads(
    (REPO / "package.json").read_text(encoding="utf-8"))["version"]
checks = failures = 0


def check(name, cond):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name)


check("version badge matches package.json",
      f"الإصدار {VERSION}" in HTML)
check("barcode helper wired in sale/purchase/medicines/labels",
      HTML.count("medicineBarcodeMatchesQuery(") >= 2
      and HTML.count("medicineMatchesQuery(") >= 4)
check("literal-first exact helper", "if (literal.length > 0) return literal;" in HTML)
check("ambiguity shown with barcode, no silent select",
      "exactMatches.length > 1" in HTML
      and "if (exactMatches.length === 1)" in HTML
      and "purchaseExact.length > 1" in HTML)
check("directory barcode search normalized",
      "directoryBarcodeMatchesSearch(item.barcode, wanted)" in JS)
check("sales created index idempotent",
      "CREATE INDEX IF NOT EXISTS idx_sales_created" in DB
      and "ON sales(created_at)" in DB)
check("sales period filters use raw bounds",
      JS.count("salesPeriodFilter(") >= 6
      and JS.count("periodFilter(") >= 10
      and "date(s.created_at, 'localtime')" not in JS
      and "strftime('%Y-%m', s.created_at" not in JS)

env = dict(os.environ)
bs3 = Path.home() / "workspace/tools/bs3/node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" /
                 "phase71_barcode_zeros_sales_index_node.js")],
    capture_output=True, text=True, env=env)
print(result.stdout, end="")
if result.returncode != 0:
    print(result.stderr, file=sys.stderr)
check("node battery", result.returncode == 0)
print(f"phase71: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
