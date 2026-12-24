#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""قائمة ملصقات 300 ثم 300 عند التمرير."""
import os, subprocess, sys
from pathlib import Path
REPO = Path(__file__).resolve().parent.parent
HTML = (REPO / "index.html").read_text(encoding="utf-8")
checks = failures = 0
def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))
check("page size 300", "const LABELS_PAGE_SIZE = 300" in HTML)
check("counter exists", 'id="labelsListCounter"' in HTML and "معروض " in HTML)
check("scroll loads more",
      "labelsMedicineList" in HTML and "loadMoreLabelsMedicineRows" in HTML
      and "scrollHeight - 80" in HTML)
check("search debounced 150ms",
      "labelsSearchTimer = setTimeout(renderLabelsMedicineList, 150)" in HTML)
check("selection set preserved", "selectedLabelMedicineIds" in HTML)
check("print rules: copies explicitly rejected, never clipped",
      "labelsMedicines.filter(medicine =>" in HTML
      and "selectedLabelMedicineIds.has(medicine.id)" in HTML
      and "roundedSellingPrice(medicine.selling_price)" in HTML
      and "if (copies > 100) copies = 100" not in HTML
      and "parseLabelCopies" in HTML)
env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(["node", str(REPO / "tests" / "phase70_labels_paging_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=120)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase70 node battery passes", result.returncode == 0)
print(f"phase70: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
