#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 20 — Training mode carries the real pharmacy name (v2.2.3)
==================================================================

Owner's request (2026-12-08): inside training mode the pharmacy
name must be the same as outside — his own pharmacy's name from
the real settings, not a fictional demo name.

Design: the real database is still never opened in training
mode. At training:enter (running in real mode) the handler copies
the current pharmacy_name into a tiny sidecar text file next to
the training flag; at training startup, syncTrainingPharmacyName
applies it over the seed default in the training database. An
empty or missing sidecar leaves the seed name untouched, and the
exit handler removes the sidecar.

Covers the static wiring plus a runtime battery running the REAL
sync function against a real database.

Run:  python3 tests/phase20_training_name.py
Exit code 0 = every check passed, 1 = at least one failure.
"""

import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE / "mega"))

from harness import Checks  # noqa: E402

INDEX_JS = (ROOT / "index.js").read_text(encoding="utf-8")

checks = Checks("phase20_training_name")

# ---------------------------------------------------------------------------
print("== S1) Sidecar wiring ==")
# ---------------------------------------------------------------------------

checks.check(
    "the sidecar path lives next to the training flag",
    "training-pharmacy-name.txt" in INDEX_JS
    and "const TRAINING_NAME_PATH" in INDEX_JS,
)
checks.check(
    "training:enter captures the real pharmacy name",
    "writeFileAtomic(TRAINING_NAME_PATH, realName);" in INDEX_JS
    and "\"SELECT value FROM settings WHERE key = 'pharmacy_name'\""
    in INDEX_JS,
)
checks.check(
    "the sync function exists and upserts pharmacy_name",
    "function syncTrainingPharmacyName()" in INDEX_JS
    and "'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)'"
    in INDEX_JS,
)
checks.check(
    "startup syncs right after seeding",
    "seedTrainingData();\n      syncTrainingPharmacyName();\n      syncTrainingPrinter();" in INDEX_JS,
)
checks.check(
    "training:exit removes the sidecar",
    "clearTrainingSidecars();" in INDEX_JS
    and "TRAINING_NAME_PATH, TRAINING_PRINTER_PATH" in INDEX_JS,
)
checks.check(
    "the seed keeps its fallback demo name",
    "setSetting.run('pharmacy_name', 'صيدلية النور — وضع التدريب');"
    in INDEX_JS,
)

# ---------------------------------------------------------------------------
print("== S2) Runtime: real sync against a real database (Node) ==")
# ---------------------------------------------------------------------------

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
proc = subprocess.run(
    ["node", str(HERE / "phase20_training_name_node.js")],
    env=env, capture_output=True, text=True, timeout=120, cwd=str(ROOT),
)

passes = 0
for line in proc.stdout.splitlines():
    if line.startswith("PASS "):
        passes += 1
    elif line.startswith("FAIL "):
        checks.check("sync runtime: " + line[5:], False)

checks.check(
    "sync runtime battery fully green (4 checks)",
    proc.returncode == 0 and passes == 4,
    f"(rc={proc.returncode}, passes={passes}) "
    + (proc.stderr or "")[-300:],
)

sys.exit(checks.finish())
