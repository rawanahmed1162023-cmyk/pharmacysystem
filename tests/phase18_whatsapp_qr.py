#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 18 — WhatsApp order QR on the sale invoice battery (v2.2.0)
==================================================================

Covers:

  1. The vendored QR library: qrcode.js is present with its MIT
     license header (Kazuhiko Arase's qrcode-generator), is loaded
     by index.html under the existing CSP ('self'), and — critical —
     is listed in package.json build.files so the packaged app
     actually ships it.

  2. Settings wiring: whatsapp_number is in the main-process
     whitelist and defaults, the settings form has the field, the
     form fill/save round-trip includes it, and the renderer
     defaults carry it.

  3. Invoice wiring: the QR block + caption exist in the sale
     invoice print view, renderInvoiceWhatsAppQr is called whenever
     the printable invoice is built, it hides the block when no
     number is configured, and it builds a wa.me link with the
     pre-filled order template.

  4. Runtime (phase18_whatsapp_qr_node.js): the REAL vendored
     library generates a QR for the real wa.me link (57-module
     matrix with finder patterns), and the REAL
     normalizeWhatsAppNumber extracted from index.html maps every
     common Egyptian input form to the international wa.me form
     and rejects garbage.

Run:  python3 tests/phase18_whatsapp_qr.py
Exit code 0 = every check passed, 1 = at least one failure.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE / "mega"))

from harness import Checks  # noqa: E402

INDEX_JS = (ROOT / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PACKAGE_JSON = (ROOT / "package.json").read_text(encoding="utf-8")
PACKAGE_LOCK = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
# الإصدار يُشتق من package.json ويُتحقق من اتساق badge/lock
VERSION = json.loads(PACKAGE_JSON)["version"]
QR_LIB = ROOT / "qrcode.js"
QR_LIB_TEXT = QR_LIB.read_text(encoding="utf-8") if QR_LIB.exists() else ""

checks = Checks("phase18_whatsapp_qr")

# ---------------------------------------------------------------------------
print("== L1) Vendored library + packaging ==")
# ---------------------------------------------------------------------------

checks.check(
    "qrcode.js exists with the MIT license header",
    QR_LIB.exists()
    and "Kazuhiko Arase" in QR_LIB_TEXT
    and "MIT license" in QR_LIB_TEXT
    and len(QR_LIB_TEXT) > 40000,
)
checks.check(
    "index.html loads qrcode.js as a local script",
    '<script src="qrcode.js"></script>' in INDEX_HTML,
)
checks.check(
    "package.json build.files ships qrcode.js",
    '"qrcode.js"' in PACKAGE_JSON,
)
checks.check(
    "UI badge and package-lock match package.json version",
    f"— الإصدار {VERSION}" in INDEX_HTML
    and PACKAGE_LOCK["version"] == VERSION
    and PACKAGE_LOCK["packages"][""]["version"] == VERSION,
)

# ---------------------------------------------------------------------------
print("== L2) Settings wiring ==")
# ---------------------------------------------------------------------------

checks.check(
    "whatsapp_number is in the settings whitelist and defaults",
    "'whatsapp_number'" in INDEX_JS and "whatsapp_number: ''" in INDEX_JS,
)
checks.check(
    "settings form has the WhatsApp number field",
    'id="settingWhatsAppNumber"' in INDEX_HTML
    and "رقم واتساب الصيدلية" in INDEX_HTML,
)
checks.check(
    "settings fill + save round-trip includes whatsapp_number",
    "setValue('settingWhatsAppNumber', appSettings.whatsapp_number)"
    in INDEX_HTML
    and "whatsapp_number:" in INDEX_HTML
    and "getElementById('settingWhatsAppNumber')" in INDEX_HTML,
)

# ---------------------------------------------------------------------------
print("== L3) Invoice wiring ==")
# ---------------------------------------------------------------------------

checks.check(
    "invoice print view has the QR block and caption",
    'id="printWhatsAppBlock"' in INDEX_HTML
    and 'id="printWhatsAppQr"' in INDEX_HTML
    and "اطلب دواك واتساب" in INDEX_HTML,
)
checks.check(
    "QR renders whenever the printable invoice is built",
    "renderInvoiceWhatsAppQr();\n\n  showPrintSection('invoicePrint');"
    in INDEX_HTML,
)
checks.check(
    "no configured number hides the block",
    "block.style.display = 'none'" in INDEX_HTML
    and "typeof qrcode === 'undefined'" in INDEX_HTML,
)
checks.check(
    "the link is a wa.me link with the order template",
    "'https://wa.me/' + number" in INDEX_HTML
    and "طلب دواء:" in INDEX_HTML,
)
checks.check(
    "training seed sets a demo WhatsApp number",
    "setSetting.run('whatsapp_number', '01012345678');" in INDEX_JS,
)

# ---------------------------------------------------------------------------
print("== L4) Runtime: real library + real normalize (Node) ==")
# ---------------------------------------------------------------------------

proc = subprocess.run(
    ["node", str(HERE / "phase18_whatsapp_qr_node.js")],
    capture_output=True, text=True, timeout=120, cwd=str(ROOT),
)

passes = 0
for line in proc.stdout.splitlines():
    if line.startswith("PASS "):
        passes += 1
    elif line.startswith("FAIL "):
        checks.check("qr runtime: " + line[5:], False)

checks.check(
    "QR runtime battery fully green (21 checks)",
    proc.returncode == 0 and passes == 21,
    f"(rc={proc.returncode}, passes={passes}) "
    + (proc.stderr or "")[-300:],
)

sample_png = HERE / "phase18_sample_qr.png"
checks.check(
    "a sample QR PNG was rendered by the runtime battery",
    sample_png.exists() and sample_png.stat().st_size > 1000,
)
if sample_png.exists():
    sample_png.unlink()

sys.exit(checks.finish())
