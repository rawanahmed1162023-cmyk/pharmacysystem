#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 21 — Bershama branding + identity stability battery (v2.3.0)
====================================================================

Owner's decision (2026-12-08): the system's commercial name is
«برشامة Bershama», written in Arabic and English together.

The danger this battery guards: renaming an Electron product can
silently move app.getPath('userData') — and with it the customer's
database and license. So the rebrand is display-only:

  * index.js pins userData to the original «pharmacysystem»
    folder BEFORE anything reads the path (before the training
    flag computation that derives REAL_USER_DATA_PATH from it).
  * package.json keeps "name": "pharmacysystem" and
    build.appId "com.pharmacysystem.app" untouched.
  * Only display surfaces carry the brand: build productName,
    installer artifact name, shortcut name, window titles, the
    page title, the header brand and the activation heading.

Run:  python3 tests/phase21_branding.py
Exit code 0 = every check passed, 1 = at least one failure.
"""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE / "mega"))

from harness import Checks  # noqa: E402

INDEX_JS = (ROOT / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
PACKAGE_LOCK = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
# الإصدار يُشتق من package.json ويُتحقق من اتساق badge/lock
VERSION = PACKAGE["version"]

checks = Checks("phase21_branding")

# ---------------------------------------------------------------------------
print("== B1) Identity stability — the data must never move ==")
# ---------------------------------------------------------------------------

pin_pos = INDEX_JS.find("path.join(app.getPath('appData'), 'pharmacysystem')")
real_pos = INDEX_JS.find("const REAL_USER_DATA_PATH")
checks.check(
    "userData is pinned to the original pharmacysystem folder",
    "app.setPath(" in INDEX_JS and pin_pos > -1,
)
checks.check(
    "the pin runs before REAL_USER_DATA_PATH is derived",
    -1 < pin_pos < real_pos,
)
checks.check(
    "package name stays pharmacysystem",
    PACKAGE["name"] == "pharmacysystem",
)
checks.check(
    "appId stays com.pharmacysystem.app",
    PACKAGE["build"]["appId"] == "com.pharmacysystem.app",
)

# ---------------------------------------------------------------------------
print("== B2) Brand on every display surface ==")
# ---------------------------------------------------------------------------

checks.check(
    "installer productName and artifact carry Bershama",
    PACKAGE["build"]["productName"] == "Bershama"
    and PACKAGE["build"]["artifactName"].startswith("Bershama-Setup-"),
)
checks.check(
    "shortcut name is bilingual",
    PACKAGE["build"]["nsis"]["shortcutName"] == "برشامة Bershama",
)
checks.check(
    "window titles carry the brand (normal + training)",
    "'برشامة Bershama — نظام إدارة الصيدلية'," in INDEX_JS
    and "'برشامة Bershama — نظام إدارة الصيدلية — وضع التدريب'"
    in INDEX_JS,
)
checks.check(
    "page title and header brand carry the name",
    "<title>برشامة Bershama — نظام إدارة الصيدلية</title>" in INDEX_HTML
    and '<img src="icon.png"' in INDEX_HTML and "برشامة Bershama</h1>" in INDEX_HTML,
)
checks.check(
    "activation heading carries the brand",
    "<h2>🔑 تفعيل برشامة Bershama</h2>" in INDEX_HTML,
)
checks.check(
    "the pill icon files exist and are real artwork",
    (ROOT / "icon.ico").stat().st_size > 20000
    and (ROOT / "icon.png").stat().st_size > 20000,
)
checks.check(
    "UI badge and package-lock match package.json version",
    f"— الإصدار {VERSION}" in INDEX_HTML
    and PACKAGE_LOCK["version"] == VERSION
    and PACKAGE_LOCK["packages"][""]["version"] == VERSION,
)

sys.exit(checks.finish())
