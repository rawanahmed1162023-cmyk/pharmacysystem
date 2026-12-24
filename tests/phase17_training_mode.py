#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 17 — Training / demo mode battery (v2.1.0)
=================================================

Covers:

  1. Static wiring of the mode switch: the training flag lives in
     the REAL userData folder, the userData path is redirected only
     when the flag exists, and the decision happens before
     database.js is required (its path is built from userData at
     load time).

  2. Safety of the real side: the license bypass exists ONLY as an
     early return inside computeLicenseStatus guarded by
     TRAINING_MODE (the real verification path is untouched), and
     training:enter requires a logged-in user while training:exit
     refuses to run outside training mode.

  3. Renderer wiring: the persistent training banner, the exit
     button, the home-screen entry card, the login-screen demo
     credentials hint, and the preload bridge (getMode /
     enterTraining / exitTraining).

  4. Runtime: the REAL seedTrainingData extracted from index.js is
     executed in Node against a REAL fresh database (see
     phase17_seed_node.js) and every seeded invariant is verified:
     stock equals batch sums, sale totals equal their lines minus
     discount, payment splits sum to totals, batch allocations sum
     to sold quantities, cashbox sale rows equal total paid cash,
     the two seeded deferred balances are exact, integrity and
     foreign keys are clean, and seeding is idempotent.

Run:  python3 tests/phase17_training_mode.py
Exit code 0 = every check passed, 1 = at least one failure.
"""

import json
import os
import pathlib
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE / "mega"))

from harness import Checks  # noqa: E402

INDEX_JS = (ROOT / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD_JS = (ROOT / "preload.js").read_text(encoding="utf-8")
PACKAGE_JSON = (ROOT / "package.json").read_text(encoding="utf-8")
PACKAGE_LOCK = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
# الإصدار يُشتق من package.json ويُتحقق من اتساق badge/lock
VERSION = json.loads(PACKAGE_JSON)["version"]

checks = Checks("phase17_training_mode")


def handler_block(source, channel):
    start = source.index(f"ipcMain.handle('{channel}'")
    nxt = source.find("ipcMain.handle('", start + 10)
    return source[start:nxt if nxt != -1 else len(source)]


def fn_body(source, name):
    start = source.index(f"function {name}(")
    depth = 0
    i = source.index("{", start)
    begin = i
    while i < len(source):
        if source[i] == "{":
            depth += 1
        elif source[i] == "}":
            depth -= 1
            if depth == 0:
                return source[begin:i + 1]
        i += 1
    raise AssertionError("unbalanced function " + name)


# ---------------------------------------------------------------------------
print("== L1) Mode switch wiring ==")
# ---------------------------------------------------------------------------

flag_pos = INDEX_JS.index("TRAINING_FLAG_PATH")
require_pos = INDEX_JS.index("db = require('./database')")

checks.check(
    "training flag path is inside the real userData folder",
    "REAL_USER_DATA_PATH = app.getPath('userData')" in INDEX_JS
    and "'training-mode.flag'" in INDEX_JS,
)
checks.check(
    # قرار المالك: علم التدريب ينتهي بعد 12 ساعة، فلا يبقى
    # البرنامج في التدريب منسيًا؛ العلم الأقدم يُحذف ولا يُفعَّل.
    "TRAINING_MODE needs a flag no older than 12 hours (expired flag deleted)",
    "let TRAINING_MODE = false;" in INDEX_JS
    and "fs.statSync(TRAINING_FLAG_PATH)" in INDEX_JS
    and "flagAgeMs <= 12 * 60 * 60 * 1000" in INDEX_JS
    and "TRAINING_FLAG_STALE" in INDEX_JS
    and "fs.unlinkSync(TRAINING_FLAG_PATH);" in INDEX_JS,
)
checks.check(
    "userData is redirected only under TRAINING_MODE",
    "if (TRAINING_MODE) {" in INDEX_JS
    and "app.setPath(" in INDEX_JS
    and "'pharmacysystem-training'" in INDEX_JS,
)
checks.check(
    "the mode decision precedes requiring database.js",
    flag_pos < require_pos,
)
checks.check(
    "window title announces training mode",
    "وضع التدريب" in INDEX_JS and "TRAINING_MODE" in INDEX_JS,
)

# ---------------------------------------------------------------------------
print("== L2) Real-side safety ==")
# ---------------------------------------------------------------------------

license_body = fn_body(INDEX_JS, "computeLicenseStatus")

checks.check(
    "license bypass is an early TRAINING_MODE return",
    # v2.6.0 (و-ب3): the status now reads the GUID-first code
    # list via getMachineCodes(); the bypass must still come
    # before any machine-code work.
    license_body.index("TRAINING_MODE") < license_body.index("getMachineCodes()"),
)
checks.check(
    "real license verification path is intact",
    # v2.6.0 (و-ب3): verification goes through the dual-code
    # helper, which itself wraps the original verifyLicenseKey.
    "verifyLicenseKeyForThisMachine(" in license_body
    and "LICENSE_PUBLIC_KEY_PEM" in license_body
    and "function verifyLicenseKey(" in INDEX_JS,
)

enter_block = handler_block(INDEX_JS, "training:enter")
exit_block = handler_block(INDEX_JS, "training:exit")

checks.check(
    "training:enter requires login and writes the flag",
    "requireLogin()" in enter_block
    and "writeFileAtomic(TRAINING_FLAG_PATH" in enter_block
    and "app.relaunch()" in enter_block,
)
checks.check(
    "training:exit refuses outside training and removes the flag",
    "if (!TRAINING_MODE)" in exit_block
    and "fs.unlinkSync(TRAINING_FLAG_PATH)" in exit_block
    and "app.relaunch()" in exit_block,
)
checks.check(
    "app:getMode reports the mode without a guard",
    "{ training: TRAINING_MODE }" in handler_block(INDEX_JS, "app:getMode"),
)

seed_body = fn_body(INDEX_JS, "seedTrainingData")

checks.check(
    "seed is a no-op once any user exists",
    "userCount > 0" in seed_body and "return;" in seed_body,
)
checks.check(
    "seed runs inside one transaction",
    "db.transaction(" in seed_body and "seedAll();" in seed_body,
)
checks.check(
    "training init seeds then auto-logs the demo owner",
    "if (TRAINING_MODE) {" in INDEX_JS
    and "seedTrainingData();" in INDEX_JS
    and "username = 'demo'" in INDEX_JS,
)

# ---------------------------------------------------------------------------
print("== L3) Renderer + preload wiring ==")
# ---------------------------------------------------------------------------

checks.check(
    "preload exposes the three training channels",
    "ipcRenderer.invoke('app:getMode')" in PRELOAD_JS
    and "ipcRenderer.invoke('training:enter', options || {})" in PRELOAD_JS
    and "ipcRenderer.invoke('training:exit')" in PRELOAD_JS,
)
checks.check(
    "persistent training banner with exit button exists",
    'id="trainingBanner"' in INDEX_HTML
    and 'onclick="exitTrainingMode()"' in INDEX_HTML
    and "بيانات تجريبية للتعلم فقط" in INDEX_HTML,
)
checks.check(
    "home screen has the training entry card",
    'onclick="enterTrainingMode()"' in INDEX_HTML
    and "تدريب الموظفين بعيدًا عن بياناتك" in INDEX_HTML,
)
checks.check(
    "login screen shows the demo credentials hint in training",
    'id="trainingLoginHint"' in INDEX_HTML and "demo1234" in INDEX_HTML,
)
checks.check(
    "initAuth paints the training UI from getMode",
    "initTrainingUi();" in INDEX_HTML
    and "api.getMode()" in INDEX_HTML,
)
checks.check(
    "UI badge and package-lock match package.json version",
    f"— الإصدار {VERSION}" in INDEX_HTML
    and PACKAGE_LOCK["version"] == VERSION
    and PACKAGE_LOCK["packages"][""]["version"] == VERSION,
)

# ---------------------------------------------------------------------------
print("== L4) Runtime seed invariants (real seed on a real fresh DB) ==")
# ---------------------------------------------------------------------------

env = dict(os.environ)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3)
proc = subprocess.run(
    ["node", str(HERE / "phase17_seed_node.js")],
    capture_output=True, text=True, timeout=120,
    cwd=str(ROOT), env=env,
)

seed_passes = 0
for line in proc.stdout.splitlines():
    if line.startswith("PASS "):
        seed_passes += 1
    elif line.startswith("FAIL "):
        checks.check("seed runtime: " + line[5:], False)

checks.check(
    "seed runtime battery fully green (19 checks)",
    proc.returncode == 0 and seed_passes == 19,
    f"(rc={proc.returncode}, passes={seed_passes}) "
    + (proc.stderr or "")[-300:],
)

sys.exit(checks.finish())
