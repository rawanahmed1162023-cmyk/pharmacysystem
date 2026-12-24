#!/usr/bin/env python3
"""المرحلة 101: دفعة الملصقات (4 دفعات معتمدة من أحمد).

UI behavior in phase101_labels_node.js, server price changes
in phase101_labels_server_node.js; textual checks here for
logout clearing, delete refresh, A4 header decision, roll
long-name CSS, and guide honesty.
"""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


check("1 logout clears copies and search, keeps paper/size",
      "clearValue('labelCopies', '1')" in HTML
      and "clearValue('labelSearch', '')" in HTML
      and "clearValue('labelPaper'" not in HTML
      and "clearValue('labelSize'" not in HTML)
check("1 delete medicine refreshes labels panel",
      "await api.deleteMedicine(m.id);\n        await loadMedicines();"
      "\n        loadLabelsPanel();" in HTML)
check("1 clear selection button present and wired",
      'id="clearLabelsSelectionBtn"' in HTML
      and HTML.count("clearLabelsSelectionBtn") >= 2)
check("2 summary is no-print and printed label unchanged",
      'id="labelsPrintSummary" class="no-print"' in HTML
      and "renderLabelsPrintSummary(selected, copies)" in HTML)
check("3 server returns actual price changes only",
      "priceChange:" in JS and "priceChanges:" in JS
      and "labelPriceChanges" in JS
      and "labelReprintAlertText(result.priceChanges)" in HTML
      and HTML.count("labelReprintAlertText(result.priceChanges)") == 3
      and "updateResult.priceChange" in HTML)
check("4 size disabled with roll, A4 labels no header/footer",
      "size.disabled = paper.value !== 'a4'" in HTML
      and "visibleId === 'labelsPrint'" in HTML
      and "'@page { size: A4; margin: 10mm; }'" in HTML)
check("4 long pharmacy name clamped, price never pushed out",
      "-webkit-line-clamp: 2" in HTML
      and ".labels-roll .label-price" in HTML
      and "flex: 0 0 auto" in HTML)
check("guide honest about copies, size, summary, reprint",
      "من 1 إلى 100 بالأرقام الإنجليزية" in GUIDE
      and "حجم الملصق (كبير/متوسط/صغير) لورق A4 بس" in GUIDE
      and "ملخص مرقم لا يُطبع بترتيب خروجها الفعلي" in GUIDE
      and "أعد طباعة ملصقاتها" in GUIDE
      and "ملصقات A4 بلا ترويسة ولا ترقيم صفحات" in GUIDE)
check("report documents labels batch",
      "## إصلاحات 2.19.28 (دفعة الملصقات)" in REPORT)
check("no killed hanika built",
      "labels:audit" not in JS and "labelPrintAudit" not in HTML
      and "تحديد المعروض" not in HTML)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
for script in ("phase101_labels_node.js",
               "phase101_labels_server_node.js"):
    result = subprocess.run(
        ["node", str(ROOT / "tests" / script)],
        cwd=ROOT, env=env, text=True, capture_output=True,
        timeout=300)
    print(result.stdout.strip())
    if result.returncode != 0:
        print(result.stderr.strip())
    check(f"{script} passes", result.returncode == 0)
print(f"phase101: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
