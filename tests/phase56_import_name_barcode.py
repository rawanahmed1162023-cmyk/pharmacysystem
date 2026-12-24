"""المرحلة 56 (2.14.13): تخطي الاستيراد بالاسم والباركود معًا.

باركود مختلف يعني صنفًا مختلفًا حتى لو الاسم واحد،
وإعادة استيراد نفس الملف بلا باركود بلا توائم، وتقرير
المتخطى واضح السبب لكل صف (يتحقق منها node بالنواة
الحقيقية)، ووسم «مسجل عندك» في الدليل بنفس القاعدة.
"""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
JS = (REPO / "index.js").read_text(encoding="utf-8")
HTML = (REPO / "index.html").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, cond):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name)


check("pair identity in import core",
      "existingIdentityIndex" in JS and "seenIdentityIndex" in JS)
check("name-only skip only without barcode",
      "صف بلا باركود لا شيء يميّزه" in JS)
check("clear same-pair reason",
      "هوية الاسم ونفس الباركود مسجلان مسبقًا" in JS)
check("clear barcode-other-name reason",
      "مسجل مسبقًا لدواء بهوية اسم مختلفة" in JS)
check("directory exists follows pair rule",
      "«مسجل أصلًا» بنفس قاعدة الاستيراد" in JS)
check("no stale skipExistingNames option",
      "skipExistingNames" not in JS)
check("import report lists skipped reasons",
      "تُخطي الصف " in HTML
      and "صفوف متخطاة أخرى" in HTML)

env = dict(os.environ)
bs3 = Path.home() / "workspace/tools/bs3/node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" /
                 "phase56_import_name_barcode_node.js")],
    capture_output=True, text=True, env=env,
)
print(result.stdout, end="")
if result.returncode != 0:
    print(result.stderr, file=sys.stderr)
check("node battery", result.returncode == 0)

print(f"phase56: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
