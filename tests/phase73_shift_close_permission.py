#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""إصلاح تدقيق 2026-12-22 (الجزآن 4 و5): تقفيل الوردية
بالمعدود مربوط بصلاحية البيع القائمة sales:create من الخادم،
بلا صلاحية جديدة؛ بلا صلاحية/تدريب فقط يُرفض ولا يُزرع
تقفيل، والكاشير صاحب البيع والمالك يقفّلان والسلسلة
والتسوية كما هما (الفحص الفعلي في بطارية node)."""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
USER_GUIDE = (REPO / "USER_GUIDE.md").read_text(encoding="utf-8")
PHASE3A = (REPO / "tests" / "phase3a_users.py").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))


start = INDEX_JS.index("ipcMain.handle('reports:closeShift'")
end = INDEX_JS.index("\nipcMain.handle(", start)
handler = INDEX_JS[start:end]

check("closeShift guarded by existing sales:create on server",
      "const actor = requirePermission('sales:create');" in handler)
check("closeShift no longer login-only",
      "requireLogin()" not in handler)
check("no new shift-close permission invented",
      "shift:close" not in INDEX_JS and "shifts:close" not in INDEX_JS)
check("phase3a matrix expects sales:create for closeShift",
      '"reports:closeShift": ("permission", "sales:create")' in PHASE3A)
check("user guide no longer promises closing to every account",
      "متاحة لكل حساب" not in USER_GUIDE
      and "تقفيل الوردية — لصاحب صلاحية البيع" in USER_GUIDE)

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase73_shift_close_permission_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=180,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase73 node battery passes", result.returncode == 0)

print(f"phase73: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
