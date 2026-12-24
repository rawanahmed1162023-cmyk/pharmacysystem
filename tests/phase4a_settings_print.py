#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 4A — Settings in DB, printing & unified navigation test battery
=====================================================================

Standalone test (Python stdlib only) covering phase 4A:

  * database.js: new `settings` key/value table.
  * index.js: `settings:getAll` (any logged-in user) and
    `settings:update` (owner only, new `settings:manage` permission)
    with a strict key whitelist and integer validation.
  * index.html: settings screen backed by the API (no localStorage
    writes), one-time gentle migration of the legacy localStorage
    settings after an owner login, the expiry-alert window taken
    from the `expiry_alert_days` setting, print views for the last
    sale / a purchase / the last sale return with A4 + thermal 80mm
    sizes, a unified `showSection` navigation used by every open*/
    showHome wrapper, sanitization of the previously raw innerHTML
    in loadSuppliers / renderPurchaseCart / loadPurchases, and a
    Content-Security-Policy meta tag.

What is EXTRACTED VERBATIM from the production sources:
  * The schema: every db.exec(...) DDL block of database.js (same
    builder approach as the phase 3A battery).
  * SETTINGS_KEYS / SETTINGS_DEFAULTS parsed out of index.js, the
    settings INSERT ... ON CONFLICT upsert statement and the
    settings SELECT statement pulled out of the handler /
    readAllSettings source, and the handler guards parsed out of
    their handler blocks.
  * Function bodies of index.html sliced out of the page source for
    the navigation / sanitization / migration / print checks.

What is SIMULATED (documented re-implementation, order-faithful):
  * The settings handlers' validation + transaction flow and the
    renderer's localStorage migration decision logic, mirrored in
    Python over the extracted SQL. Electron IPC, real DOM and
    window.print are not exercised — the live run on Windows
    remains part of the final acceptance phase.

Run:  python3 tests/phase4a_settings_print.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import re
import sqlite3
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")
PRELOAD_JS = (REPO / "preload.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")

PASSED = 0
FAILED = 0
FAILURES = []


def check(name, condition, detail=""):
    global PASSED, FAILED
    if condition:
        PASSED += 1
        print(f"  PASS  {name}")
    else:
        FAILED += 1
        FAILURES.append(name)
        print(f"  FAIL  {name}  {detail}")


# ---------------------------------------------------------------------------
# 1. Schema building from database.js (same approach as phase 3A)
# ---------------------------------------------------------------------------

def build_schema(conn, database_js):
    for block in re.findall(r"db\.exec\(`(.*?)`\s*\)", database_js, re.S):
        if block.strip().upper().startswith("ALTER TABLE"):
            continue
        conn.executescript(block)

    seen = set()
    for stmt, table, column in re.findall(
        r"(ALTER TABLE\s+(\w+)\s+ADD COLUMN\s+(\w+)(?:[^'\"`]|(?<=DEFAULT )'[^']*')+)",  # v2.7.1: quoted DEFAULT (payment_method)
        database_js,
    ):
        if (table, column) in seen:
            continue
        seen.add((table, column))
        existing = [
            row[1] for row in conn.execute(f"PRAGMA table_info({table})")
        ]
        if column not in existing:
            conn.execute(" ".join(stmt.split()).rstrip(")"))

    m = re.search(r"const createdByTables = \[(.*?)\];", database_js, re.S)
    assert m, "createdByTables list not found in database.js"
    for table in re.findall(r"'(\w+)'", m.group(1)):
        existing = [
            row[1] for row in conn.execute(f"PRAGMA table_info({table})")
        ]
        if "created_by" not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN created_by INTEGER")

    if "user_version" in database_js:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version < 1:
            conn.execute("PRAGMA user_version = 1")


def fresh_db():
    conn = sqlite3.connect(":memory:")
    conn.isolation_level = None
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    build_schema(conn, DATABASE_JS)
    return conn


# ---------------------------------------------------------------------------
# 2. Extraction helpers
# ---------------------------------------------------------------------------

def handler_blocks(src):
    starts = [m.start() for m in re.finditer(r"ipcMain\.handle\('", src)]
    blocks = {}
    for i, start in enumerate(starts):
        end = starts[i + 1] if i + 1 < len(starts) else len(src)
        block = src[start:end]
        channel = block.split("'")[1]
        blocks[channel] = block
    return blocks


BLOCKS = handler_blocks(INDEX_JS)


def js_function_body(src, name):
    """Slice a top-level function out of a JS source by finding its
    declaration and cutting at the next top-level function."""
    m = re.search(
        r"^(?:async\s+)?function\s+" + re.escape(name) + r"\s*\(",
        src,
        re.M,
    )
    assert m, f"function {name} not found"
    start = m.start()
    nxt = re.search(
        r"^(?:async\s+)?function\s+\w+\s*\(",
        src[start + 1:],
        re.M,
    )
    end = start + 1 + nxt.start() if nxt else len(src)
    return src[start:end]


def parse_string_list(src, const_name):
    m = re.search(
        r"const " + const_name + r" = \[(.*?)\];", src, re.S
    )
    assert m, f"{const_name} not found"
    return re.findall(r"'([^']+)'", m.group(1))


SETTINGS_KEYS = parse_string_list(INDEX_JS, "SETTINGS_KEYS")
INTEGER_KEYS = parse_string_list(INDEX_JS, "SETTINGS_INTEGER_KEYS")
ALL_PERMISSIONS = parse_string_list(INDEX_JS, "ALL_PERMISSIONS")
SHIFT_PERMISSIONS = parse_string_list(INDEX_JS, "SHIFT_PERMISSIONS")

m = re.search(r"const SETTINGS_DEFAULTS = \{(.*?)\};", INDEX_JS, re.S)
assert m, "SETTINGS_DEFAULTS not found"
SETTINGS_DEFAULTS = dict(
    re.findall(r"(\w+):\s*'([^']*)'", m.group(1))
)

# SQL pulled verbatim out of the production sources.
UPSERT_SQL = None
for cand in re.findall(r"`([^`]*)`", BLOCKS["settings:update"], re.S):
    flat = " ".join(cand.split())
    if "INSERT INTO settings" in flat:
        UPSERT_SQL = flat
assert UPSERT_SQL, "settings upsert SQL not found"

read_fn = js_function_body(INDEX_JS, "readAllSettings")
SELECT_SQL = None
for cand in re.findall(r"`([^`]*)`", read_fn, re.S):
    flat = " ".join(cand.split())
    if "FROM settings" in flat:
        SELECT_SQL = flat
assert SELECT_SQL, "settings select SQL not found"


# ---------------------------------------------------------------------------
# 3. Simulated settings handlers (mirror index.js order & rules)
# ---------------------------------------------------------------------------

class HandlerError(Exception):
    pass


def settings_get_all(conn):
    result = dict(SETTINGS_DEFAULTS)
    for row in conn.execute(SELECT_SQL):
        if row["key"] in SETTINGS_KEYS:
            result[row["key"]] = (
                "" if row["value"] is None else str(row["value"])
            )
    return result


def _js_string(value):
    # Mirrors String(rawValue) for the accepted scalar types, with
    # JS boolean spellings.
    if isinstance(value, bool):
        return "true" if value else "false"
    return str(value)


def settings_update(conn, data):
    if not isinstance(data, dict) or len(data) == 0:
        raise HandlerError("بيانات الإعدادات غير صحيحة")

    entries = list(data.items())
    conn.execute("BEGIN")
    try:
        for key, raw in entries:
            if key not in SETTINGS_KEYS:
                raise HandlerError("مفتاح إعدادات غير مسموح: " + key)
            if raw is not None and not isinstance(
                raw, (str, int, float, bool)
            ):
                raise HandlerError("قيمة الإعداد غير صحيحة: " + key)
            value = "" if raw is None else _js_string(raw).strip()
            if (
                value != ""
                and key in INTEGER_KEYS
                and not re.fullmatch(r"\d+", value)
            ):
                raise HandlerError(
                    "قيمة الإعداد يجب أن تكون عددًا صحيحًا غير سالب: "
                    + key
                )
            conn.execute(UPSERT_SQL, (key, value))
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    return settings_get_all(conn)


def migrate_legacy(conn, legacy, role, local_storage):
    """Mirror of migrateLegacySettingsIfNeeded() in index.html.

    local_storage is a dict standing in for window.localStorage;
    returns the settings the UI ends up displaying."""
    displayed = settings_get_all(conn)

    if not isinstance(legacy, dict):
        return displayed

    db_empty = not (
        displayed["pharmacy_name"]
        or displayed["pharmacy_address"]
        or displayed["pharmacy_phone"]
    )
    legacy_has = bool(
        legacy.get("name") or legacy.get("address") or legacy.get("phone")
    )

    if not db_empty:
        local_storage.pop("pharmacySettings", None)
        return displayed

    if db_empty and legacy_has and role == "owner":
        displayed = settings_update(conn, {
            "pharmacy_name": legacy.get("name") or "",
            "pharmacy_address": legacy.get("address") or "",
            "pharmacy_phone": legacy.get("phone") or "",
        })
        local_storage.pop("pharmacySettings", None)

    return displayed


# ---------------------------------------------------------------------------
# S. Static checks: schema, whitelist, guards, preload
# ---------------------------------------------------------------------------

print("== S) Static: settings schema, whitelist, guards ==")
check(
    "database.js creates settings table with key TEXT PRIMARY KEY",
    re.search(
        r"CREATE TABLE IF NOT EXISTS settings \(\s*key TEXT PRIMARY KEY,"
        r"\s*value TEXT\s*\)",
        DATABASE_JS,
    )
    is not None,
)
check(
    "SETTINGS_KEYS is exactly the expected whitelist",
    SETTINGS_KEYS == [
        "pharmacy_name", "pharmacy_address", "pharmacy_phone",
        "pharmacy_logo_text", "receipt_footer", "low_stock_default",
        "expiry_alert_days", "backup_reminder", "receipt_printer",
        "whatsapp_number",
        # v2.6.0 (ع-3/ع-4): shift discount cap % and shift
        # return limit — owner-tunable control settings.
        "shift_discount_cap_percent",
        # Owner below-cost discount warning threshold %.
        "owner_discount_warn_percent",
        "shift_return_limit",
        # v2.13.0: first-run guide state (pending/done/skipped).
        "first_run_guide_state",
    ],
    f"(got {SETTINGS_KEYS})",
)
check(
    "SETTINGS_DEFAULTS expiry_alert_days is '30'",
    SETTINGS_DEFAULTS.get("expiry_alert_days") == "30",
)
check(
    "SETTINGS_DEFAULTS control defaults are conservative",
    # Shift cap default 5% and owner warning at 25% (owner
    # decisions); return limit kept stored for compatibility.
    SETTINGS_DEFAULTS.get("shift_discount_cap_percent") == "5"
    and SETTINGS_DEFAULTS.get("owner_discount_warn_percent") == "25"
    and SETTINGS_DEFAULTS.get("shift_return_limit") == "500",
)
check(
    "integer-validated keys include the control keys",
    INTEGER_KEYS == [
        "low_stock_default", "expiry_alert_days",
        "shift_discount_cap_percent",
        "owner_discount_warn_percent", "shift_return_limit",
    ],
)
check(
    "settings:manage is an owner permission",
    "settings:manage" in ALL_PERMISSIONS,
)
check(
    "settings:manage is NOT a shift permission",
    "settings:manage" not in SHIFT_PERMISSIONS,
)
check(
    "settings:getAll guard is requireLogin only",
    "requireLogin()" in BLOCKS["settings:getAll"]
    and "requirePermission" not in BLOCKS["settings:getAll"],
)
check(
    "settings:update guard is settings:manage",
    "requirePermission('settings:manage')" in BLOCKS["settings:update"],
)
check(
    "settings:update enforces the whitelist in code",
    "SETTINGS_KEYS.includes(key)" in BLOCKS["settings:update"],
)
check(
    "settings:update upserts with ON CONFLICT",
    "ON CONFLICT(key) DO UPDATE" in UPSERT_SQL,
)
check(
    "settings:update writes an audit entry",
    "logAudit(" in BLOCKS["settings:update"]
    and "settings_update" in BLOCKS["settings:update"],
)
check(
    "preload exposes settings:getAll",
    "ipcRenderer.invoke('settings:getAll')" in PRELOAD_JS,
)
check(
    "preload exposes settings:update",
    "ipcRenderer.invoke('settings:update'" in PRELOAD_JS,
)

# ---------------------------------------------------------------------------
# F. Functional checks: simulated settings handlers over a real DB
# ---------------------------------------------------------------------------

print("== F) Functional: settings handlers (simulated, real SQL) ==")
conn = fresh_db()
tables = {
    row[0]
    for row in conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table'"
    )
}
check("settings table exists in a fresh DB", "settings" in tables)

initial = settings_get_all(conn)
check(
    "getAll on empty DB returns documented defaults",
    initial["expiry_alert_days"] == "30"
    and initial["backup_reminder"] == "1"
    and initial["pharmacy_name"] == "",
)

saved = settings_update(conn, {
    "pharmacy_name": "صيدلية النور",
    "expiry_alert_days": "45",
})
check(
    "update saves and returns merged settings",
    saved["pharmacy_name"] == "صيدلية النور"
    and saved["expiry_alert_days"] == "45",
)
count = conn.execute("SELECT COUNT(*) FROM settings").fetchone()[0]
check("two rows stored for two keys", count == 2, f"(got {count})")

try:
    settings_update(conn, {"hacker_key": "x"})
    rejected = False
except HandlerError:
    rejected = True
check("a non-whitelisted key is rejected", rejected)

try:
    settings_update(conn, {"pharmacy_phone": "0100", "bad_key": "x"})
    rolled_back = False
except HandlerError:
    rolled_back = (
        settings_get_all(conn)["pharmacy_phone"] == ""
    )
check(
    "a rejected batch rolls back earlier keys of the same update",
    rolled_back,
)

for bad in ["abc", "-5", "1.5"]:
    try:
        settings_update(conn, {"expiry_alert_days": bad})
        ok = False
    except HandlerError:
        ok = True
    check(f"expiry_alert_days value {bad!r} is rejected", ok)

saved = settings_update(conn, {"expiry_alert_days": 30})
check(
    "a JS number value is stored as its string form",
    saved["expiry_alert_days"] == "30",
)
saved = settings_update(conn, {"low_stock_default": "0"})
check(
    "low_stock_default accepts 0",
    saved["low_stock_default"] == "0",
)
saved = settings_update(conn, {"pharmacy_name": "صيدلية الشفاء"})
count = conn.execute(
    "SELECT COUNT(*) FROM settings WHERE key = 'pharmacy_name'"
).fetchone()[0]
check(
    "upsert overwrites in place (still one row per key)",
    count == 1 and saved["pharmacy_name"] == "صيدلية الشفاء",
)
saved = settings_update(conn, {"receipt_footer": ""})
check(
    "an empty string clears a value",
    saved["receipt_footer"] == "",
)

# ---------------------------------------------------------------------------
# M. Legacy localStorage migration (simulated renderer logic)
# ---------------------------------------------------------------------------

print("== M) Legacy localStorage migration (simulated) ==")
legacy = {
    "name": "صيدلية قديمة",
    "address": "شارع الجمهورية",
    "phone": "0123456789",
}

conn = fresh_db()
storage = {"pharmacySettings": legacy}
shown = migrate_legacy(conn, legacy, "owner", storage)
check(
    "owner + empty DB: legacy values are migrated into the DB",
    shown["pharmacy_name"] == "صيدلية قديمة"
    and shown["pharmacy_address"] == "شارع الجمهورية"
    and shown["pharmacy_phone"] == "0123456789",
)
check(
    "owner + empty DB: local copy is removed after migration",
    "pharmacySettings" not in storage,
)

conn = fresh_db()
settings_update(conn, {"pharmacy_name": "صيدلية القاعدة"})
storage = {"pharmacySettings": legacy}
shown = migrate_legacy(conn, legacy, "owner", storage)
check(
    "non-empty DB wins over legacy values",
    shown["pharmacy_name"] == "صيدلية القاعدة",
)
check(
    "non-empty DB: local copy is removed as redundant",
    "pharmacySettings" not in storage,
)

conn = fresh_db()
storage = {"pharmacySettings": legacy}
shown = migrate_legacy(conn, legacy, "morning", storage)
check(
    "shift user + empty DB: no migration happens",
    shown["pharmacy_name"] == ""
    and conn.execute("SELECT COUNT(*) FROM settings").fetchone()[0]
    == 0,
)
check(
    "shift user + empty DB: local copy is kept for a later owner",
    "pharmacySettings" in storage,
)

print("== M2) Static: migration & settings UI wiring in index.html ==")
on_login = js_function_body(INDEX_HTML, "onLoggedIn")
check(
    "onLoggedIn triggers the legacy migration after login",
    "migrateLegacySettingsIfNeeded(user)" in on_login,
)
migration_fn = js_function_body(
    INDEX_HTML, "migrateLegacySettingsIfNeeded"
)
check(
    "migration reads the legacy pharmacySettings key",
    "localStorage.getItem('pharmacySettings')" in migration_fn,
)
check(
    "migration only writes as owner",
    "user.role === 'owner'" in migration_fn
    and "api.updateSettings" in migration_fn,
)
save_fn = js_function_body(INDEX_HTML, "savePharmacySettings")
check(
    "savePharmacySettings writes through the API",
    "api.updateSettings" in save_fn,
)
durable_fn = js_function_body(INDEX_HTML, "durableAttemptKeyFor")
check(
    "nothing writes settings to localStorage anymore",
    # The only localStorage write left is the durable
    # anti-duplicate attempt key (bershama-pending-attempt),
    # never pharmacy settings.
    INDEX_HTML.count("localStorage.setItem") == 1
    and "localStorage.setItem" in durable_fn
    and "'bershama-pending-attempt:' + kind" in durable_fn
    and "localStorage.setItem('pharmacySettings'" not in INDEX_HTML,
)
for element_id in [
    "settingPharmacyName", "settingPharmacyAddress",
    "settingPharmacyPhone", "settingLogoText", "settingReceiptFooter",
    "settingLowStockDefault", "settingExpiryAlertDays",
    "settingBackupReminder", "settingsMessage",
]:
    check(
        f"settings form contains #{element_id}",
        f'id="{element_id}"' in INDEX_HTML,
    )
check(
    "home has a settings card gated by settings:manage",
    'data-perm="settings:manage"' in INDEX_HTML
    and 'onclick="openSettings()"' in INDEX_HTML,
)
render_meds = js_function_body(INDEX_HTML, "renderMedicines")
check(
    "medicine expiry status uses expiryAlertDays() from settings",
    "expiryAlertDays()" in render_meds,
)
check(
    "the hard-coded 30-day expiry window is gone",
    "30 * 86400000" not in INDEX_HTML,
)

# ---------------------------------------------------------------------------
# N. Unified navigation
# ---------------------------------------------------------------------------

print("== N) Unified navigation: showSection and its wrappers ==")
show_section = js_function_body(INDEX_HTML, "showSection")
check(
    "showSection toggles every known section by id",
    "ALL_SECTION_IDS.forEach" in show_section
    and "classList.toggle('hidden'" in show_section,
)
nav_ids = parse_string_list(INDEX_HTML, "ALL_SECTION_IDS")
for section_id in [
    "home", "sales", "salesHistory", "inventory", "suppliers",
    "purchases", "returns", "pharmacySettings", "reports",
    "expenses", "treasury", "users", "audit", "backup",
    "loginScreen", "setupScreen",
]:
    check(
        f"ALL_SECTION_IDS includes {section_id}",
        section_id in nav_ids,
    )
    check(
        f"section #{section_id} exists in the page",
        f'id="{section_id}"' in INDEX_HTML,
    )

WRAPPERS = {
    "showHome": "home",
    "openInventory": "inventory",
    "openSuppliers": "suppliers",
    "openPurchases": "purchases",
    "openSales": "sales",
    "openSalesHistory": "salesHistory",
    "openExpenses": "expenses",
    "openTreasury": "treasury",
    "openReports": "reports",
    "openReturns": "returns",
    "openUsers": "users",
    "openAudit": "audit",
    "openBackup": "backup",
    "openSettings": "pharmacySettings",
}
for fn_name, section_id in WRAPPERS.items():
    body = js_function_body(INDEX_HTML, fn_name)
    check(
        f"{fn_name}() navigates via showSection('{section_id}')",
        f"showSection('{section_id}')" in body,
    )

settings_section_tag = re.search(
    r'<section id="pharmacySettings"[^>]*>', INDEX_HTML
)
check(
    "pharmacySettings is a normal hidden section in the unified flow",
    settings_section_tag is not None
    and 'class="hidden"' in settings_section_tag.group(0)
    and "display: none" not in settings_section_tag.group(0),
)
check(
    "the old stand-alone settings toggle hack is gone",
    "dataset.open" not in INDEX_HTML,
)

# ---------------------------------------------------------------------------
# P. Printing
# ---------------------------------------------------------------------------

print("== P) Printing: sale, purchase, return + sizes ==")
for section_id in ["invoicePrint", "purchasePrint", "returnPrint"]:
    check(
        f"print section #{section_id} exists",
        f'id="{section_id}"' in INDEX_HTML,
    )
check(
    "thermal 80mm print CSS is present",
    "print-thermal" in INDEX_HTML and "80mm" in INDEX_HTML,
)
def print_section(section_id):
    match = re.search(
        r'<section id="' + section_id + r'"[\s\S]*?</section>', INDEX_HTML
    )
    return match.group(0) if match else ""


invoice_section = print_section("invoicePrint")
return_section = print_section("returnPrint")
purchase_section = print_section("purchasePrint")
shift_section = print_section("shiftPrint")
check(
    "sale invoice preview is thermal-only: no A4 option, direct print + close remain (v2.4.2)",
    "printDocument('a4')" not in invoice_section
    and "طباعة A4" not in invoice_section
    and "printReceiptDirect('invoicePrint')" in invoice_section
    and "hidePrintSection('invoicePrint')" in invoice_section,
)
check(
    "sale return preview is thermal-only: no A4 option, direct print + close remain (v2.4.2)",
    "printDocument('a4')" not in return_section
    and "طباعة A4" not in return_section
    and "printReceiptDirect('returnPrint')" in return_section
    and "hidePrintSection('returnPrint')" in return_section,
)
check(
    "large documents keep their A4 option: purchase invoice (A4 + thermal) and shift summary (A4)",
    "printDocument('a4')" in purchase_section
    # دفعة الإعدادات: حراري الشراء للطابعة المختارة مباشرة
    and "printReceiptDirect('purchasePrint')" in purchase_section
    and "printDocument('a4')" in shift_section,
)
check(
    "exactly five printDocument('a4') buttons remain (purchase, shift, labels, reports, customer statement 2.14.13)",
    INDEX_HTML.count("printDocument('a4')") == 5,
)
print_doc = js_function_body(INDEX_HTML, "printDocument")
check(
    "printDocument toggles the thermal class then prints",
    "print-thermal" in print_doc and "window.print()" in print_doc,
)
check(
    "thermal class is cleaned up after printing",
    "afterprint" in INDEX_HTML,
)

check(
    "sales screen has a print-last-sale button",
    'id="printLastSaleBtn"' in INDEX_HTML
    and 'onclick="printLastSale()"' in INDEX_HTML,
)
complete_sale = js_function_body(INDEX_HTML, "completeSale")
check(
    "completeSale records the last sale and reveals its print button",
    "lastCompletedSaleId" in complete_sale
    and "printLastSaleBtn" in complete_sale,
)
check(
    "showPrintablePurchase is defined",
    "function showPrintablePurchase" in INDEX_HTML,
)
purchase_details = js_function_body(INDEX_HTML, "showPurchaseDetails")
check(
    "purchase details view wires a print button to it",
    "api.getPurchaseDetails(result.purchase.id)" in purchase_details,
)

check(
    "returns screen has a print-last-return button",
    'id="printLastReturnBtn"' in INDEX_HTML
    and 'onclick="printLastReturn()"' in INDEX_HTML,
)
complete_return = js_function_body(INDEX_HTML, "completeReturnInner")
check(
    "completeReturn stores printable data for the last return",
    "lastCompletedReturn" in complete_return
    and "printLastReturnBtn" in complete_return,
)
check(
    "showPrintableReturn is defined",
    "function showPrintableReturn" in INDEX_HTML,
)

fill_header = js_function_body(INDEX_HTML, "fillPrintHeader")
check(
    "print headers come from DB settings (name/footer)",
    "appSettings.pharmacy_name" in fill_header
    and "appSettings.receipt_footer" in fill_header,
)
check(
    "all three print views carry the shared header fields",
    INDEX_HTML.count("data-print-name") >= 3
    and INDEX_HTML.count("data-print-address") >= 3
    and INDEX_HTML.count("data-print-phone") >= 3
    and INDEX_HTML.count("data-print-footer") >= 3,
)
invoice_fn = js_function_body(INDEX_HTML, "showPrintableInvoice")
check(
    "sale invoice printing no longer reads localStorage",
    "localStorage" not in invoice_fn
    and "fillPrintHeader" in invoice_fn,
)

# ---------------------------------------------------------------------------
# X. Sanitization
# ---------------------------------------------------------------------------

print("== X) Sanitization of user-data rendering ==")
for fn_name in ["loadSuppliers", "renderPurchaseCart", "loadPurchases"]:
    body = js_function_body(INDEX_HTML, fn_name)
    check(
        f"{fn_name} builds DOM with textContent, no innerHTML use",
        # Actual assignments only: the word itself also appears in
        # the Arabic sanitization comments inside these functions.
        re.search(r"\.innerHTML\s*=", body) is None
        and "textContent" in body,
    )
check(
    "renderPurchaseCart wires removal via addEventListener",
    "addEventListener"
    in js_function_body(INDEX_HTML, "renderPurchaseCart"),
)
bad_templates = []
for block in re.findall(r"innerHTML\s*=\s*`(.*?)`", INDEX_HTML, re.S):
    if "${" in block:
        bad_templates.append(block[:40])
check(
    "no remaining innerHTML template interpolates raw values",
    not bad_templates,
    f"(offenders: {bad_templates})",
)
check(
    "expenses list still escapes user data via escapeHTML",
    "escapeHTML(expense.title)"
    in js_function_body(INDEX_HTML, "loadExpenses"),
)

# ---------------------------------------------------------------------------
# C. Content Security Policy
# ---------------------------------------------------------------------------

print("== C) Content-Security-Policy ==")
csp = re.search(
    r'<meta http-equiv="Content-Security-Policy" content="([^"]*)"',
    INDEX_HTML,
)
check("a CSP meta tag is present", csp is not None)
if csp:
    policy = csp.group(1)
    check(
        "CSP defaults to 'self'",
        "default-src 'self'" in policy,
    )
    check(
        "CSP script-src is 'self' + documented 'unsafe-inline'",
        "script-src 'self' 'unsafe-inline'" in policy,
    )
    check(
        "CSP style-src is 'self' + documented 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'" in policy,
    )
    check(
        "CSP blocks plugins/objects",
        "object-src 'none'" in policy,
    )
check(
    "the unsafe-inline limitation is documented in a comment",
    # Whitespace-collapsed: the Arabic comment wraps across lines.
    "قيد" in INDEX_HTML
    and "إعادة هيكلة" in " ".join(INDEX_HTML.split()),
)

# ---------------------------------------------------------------------------

print()
print(f"TOTAL: {PASSED + FAILED} checks — {PASSED} passed, {FAILED} failed")
if FAILURES:
    print("FAILURES:")
    for name in FAILURES:
        print("  -", name)
    sys.exit(1)
print("ALL CHECKS PASSED")
