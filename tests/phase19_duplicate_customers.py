#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 19 — Duplicate-customer guard battery (v2.2.1)
======================================================

Owner's request (2026-12-08): the same customer must not be
registerable twice with the same data — a duplicate splits the
deferred account across two records and corrupts statements and
collections.

Covers:

  1. Static wiring: the guard helpers exist in index.js, both
     customers:add and customers:update consult
     findDuplicateCustomer BEFORE writing (update excludes the
     customer being edited), and the refusal message names the
     existing customer.

  2. Runtime (phase19_duplicate_customers_node.js): the REAL
     functions extracted from index.js run against a real
     database — same phone in any written form (01... / +20 /
     0020 / no leading zero / dashes) is a duplicate, same name
     with no phone on both sides is a duplicate, same name with a
     different phone is allowed, and editing a customer without
     changing his data is not blocked.

Run:  python3 tests/phase19_duplicate_customers.py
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

checks = Checks("phase19_duplicate_customers")

# ---------------------------------------------------------------------------
print("== S1) Guard wiring in the handlers ==")
# ---------------------------------------------------------------------------

checks.check(
    "the guard helpers exist",
    "function normalizePhoneForCompare(" in INDEX_JS
    and "function findDuplicateCustomer(" in INDEX_JS
    and "function duplicateCustomerError(" in INDEX_JS,
)
checks.check(
    "customers:add refuses a duplicate before inserting",
    "const duplicateOnAdd = findDuplicateCustomer(name, phone, null);"
    in INDEX_JS
    and "throw new Error(duplicateCustomerError(duplicateOnAdd, phone));"
    in INDEX_JS,
)
checks.check(
    "customers:update refuses a duplicate, excluding itself",
    "const duplicateOnUpdate = findDuplicateCustomer(name, phone, data.id);"
    in INDEX_JS
    and "throw new Error(duplicateCustomerError(duplicateOnUpdate, phone));"
    in INDEX_JS,
)
checks.check(
    "the refusal names the existing customer",
    "مسجل بالفعل لعميل موجود" in INDEX_JS
    and "استخدم العميل الموجود بدل تسجيل نسخة تانية" in INDEX_JS,
)

# ---------------------------------------------------------------------------
print("== S2) Runtime: real guard against a real database (Node) ==")
# ---------------------------------------------------------------------------

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
proc = subprocess.run(
    ["node", str(HERE / "phase19_duplicate_customers_node.js")],
    env=env, capture_output=True, text=True, timeout=120, cwd=str(ROOT),
)

passes = 0
for line in proc.stdout.splitlines():
    if line.startswith("PASS "):
        passes += 1
    elif line.startswith("FAIL "):
        checks.check("guard runtime: " + line[5:], False)

checks.check(
    "guard runtime battery fully green (13 checks)",
    proc.returncode == 0 and passes == 13,
    f"(rc={proc.returncode}, passes={passes}) "
    + (proc.stderr or "")[-300:],
)

sys.exit(checks.finish())
