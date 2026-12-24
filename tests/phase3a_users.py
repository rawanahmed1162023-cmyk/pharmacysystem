#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 3A — Users, permissions & audit log test battery
=======================================================

Standalone test (Python stdlib only) covering phase 3A:

  * database.js: new `users` and `audit_log` tables (+ indexes) and
    the `created_by` column added to sales, purchases, expenses,
    sale_returns, purchase_returns, inventory_counts and
    cashbox_transactions.
  * index.js: scrypt password storage, one in-memory session, the
    role/permission matrix enforced in the main process by
    requireLogin / requirePermission at the start of every handler,
    owner-only user management, created_by stamping and audit
    logging.

What is EXTRACTED VERBATIM from the production sources:
  * The schema: every db.exec(...) DDL block of database.js, its
    literal ALTER TABLE migrations, and the `createdByTables` list
    (parsed out of database.js) applied the same conditional way.
  * The permission lists: SHIFT_PERMISSIONS and ALL_PERMISSIONS are
    parsed out of index.js, and every handler's guard
    (requirePermission('...') / requireLogin()) is parsed out of its
    handler block and compared with the expected classification.
  * The audit INSERT statement and the users INSERT / SELECT / UPDATE
    statements, pulled out of index.js.
  * The real hashPassword / verifyPassword functions run under Node
    by tests/phase3a_scrypt.js (a separate battery); this battery
    cross-verifies their output with hashlib.scrypt and vice versa.

What is SIMULATED (documented re-implementation, order-faithful):
  * The IPC layer and the in-memory `currentUser` session: the
    Python functions below mirror the handlers' validation order,
    error conditions and SQL, and decide permissions with the parsed
    production lists. Electron IPC itself is not exercised — the
    live run on Windows remains part of the final acceptance phase.

Run:  python3 tests/phase3a_users.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import hashlib
import re
import secrets
import sqlite3
import subprocess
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
# 1. Schema building from database.js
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

    # The created_by migration in database.js is a JS loop over the
    # `createdByTables` list (string-built ALTERs, so the regex above
    # cannot see them). Parse the list out of the source and apply
    # the same conditional ALTER for each table.
    m = re.search(r"const createdByTables = \[(.*?)\];", database_js, re.S)
    assert m, "createdByTables list not found in database.js"
    created_by_tables = re.findall(r"'(\w+)'", m.group(1))
    for table in created_by_tables:
        existing = [
            row[1] for row in conn.execute(f"PRAGMA table_info({table})")
        ]
        if "created_by" not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN created_by INTEGER")

    if "user_version" in database_js:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        if version < 1:
            conn.execute("PRAGMA user_version = 1")

    return created_by_tables


def fresh_db():
    conn = sqlite3.connect(":memory:")
    conn.isolation_level = None
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    tables = build_schema(conn, DATABASE_JS)
    return conn, tables


# ---------------------------------------------------------------------------
# 2. Extraction: permissions, handler guards, SQL
# ---------------------------------------------------------------------------

def _parse_string_list(src, const_name):
    m = re.search(
        r"const " + const_name + r" = \[(.*?)\];", src, re.S
    )
    assert m, f"{const_name} not found in index.js"
    return re.findall(r"'([^']+)'", m.group(1))


SHIFT_PERMISSIONS = _parse_string_list(INDEX_JS, "SHIFT_PERMISSIONS")
ALL_PERMISSIONS = _parse_string_list(INDEX_JS, "ALL_PERMISSIONS")


def handler_blocks(src):
    # Slice from each "ipcMain.handle('" occurrence (prefix kept, so
    # the quotes inside each block stay correctly paired for the SQL
    # candidate extractor).
    starts = [m.start() for m in re.finditer(r"ipcMain\.handle\('", src)]
    blocks = {}
    for i, start in enumerate(starts):
        end = starts[i + 1] if i + 1 < len(starts) else len(src)
        block = src[start:end]
        channel = block.split("'")[1]
        blocks[channel] = block
    return blocks


BLOCKS = handler_blocks(INDEX_JS)
BLOCKS["sales:returnPreview"] = BLOCKS.get("sales:returnPreview", "") + INDEX_JS[INDEX_JS.index("function handleSaleReturn"):INDEX_JS.index("ipcMain.handle('sales:getAll'")]
BLOCKS["sales:return"] += INDEX_JS[INDEX_JS.index("function handleSaleReturn"):INDEX_JS.index("ipcMain.handle('sales:getAll'")]
# v2.15.0 (8b): data:exportAll and export:chunked both register
# the named handleExportAll; its body carries the guard.
_export_body = INDEX_JS[INDEX_JS.index("async function handleExportAll"):INDEX_JS.index("ipcMain.handle('data:exportAll', handleExportAll);")]
BLOCKS["data:exportAll"] += _export_body
BLOCKS["export:chunked"] += _export_body
# v2.15.0 (5b/8b restructure): backup/export helpers now sit
# between notes:delete and the next handler, so bound its block
# at the handler's own closing brace.
BLOCKS["notes:delete"] = BLOCKS["notes:delete"].split("\n});\n")[0]


def guard_of(channel):
    block = BLOCKS[channel]
    if "requireOwner()" in block:
        return ("owner", None)
    m = re.search(r"requirePermission\('([^']+)'\)", block)
    if m:
        return ("permission", m.group(1))
    m = re.search(r"requireAnyPermission\(\[\s*'([^']+)'", block)
    if m:
        return ("permission", m.group(1))
    if "requireLogin()" in block:
        return ("login", None)
    return (None, None)


def _sql_candidates(block):
    out = []
    for m in re.findall(r"`([^`]*)`", block, re.S):
        out.append(" ".join(m.split()))
    for m in re.findall(r"'((?:[^'\\]|\\.)*)'", block):
        out.append(" ".join(m.split()))
    return out


def _find_sql(block, *needles):
    for cand in _sql_candidates(block):
        if all(n in cand for n in needles):
            return cand
    raise AssertionError(f"SQL not found: {needles}")


SQL = {
    "user_insert": _find_sql(
        BLOCKS["users:create"], "INSERT INTO users"
    ),
    "owner_insert": _find_sql(
        BLOCKS["auth:setupOwner"], "INSERT INTO users"
    ),
    "user_by_username": _find_sql(
        BLOCKS["auth:login"], "SELECT * FROM users WHERE username = ?"
    ),
    "user_set_active": _find_sql(
        BLOCKS["users:setActive"], "UPDATE users SET is_active = ?"
    ),
    "audit_insert": _find_sql(INDEX_JS, "INSERT INTO audit_log"),
    "audit_list": _find_sql(
        BLOCKS["audit:getLog"], "FROM audit_log", "LIMIT ?"
    ),
}

# Expected classification of every pre-existing + new handler.
EXPECTED_GUARDS = {
    "auth:status": (None, None),
    "auth:getCurrentUser": (None, None),
    "auth:setupOwner": (None, None),
    "auth:login": (None, None),
    "auth:logout": (None, None),
    # Added in v1.3.0 (licensing): the two license channels are
    # the program's front gate — open before any activation or
    # login by design, hence no session guard. The gate itself
    # lives INSIDE auth:login / auth:setupOwner
    # (requireValidLicense), which the phase 9 battery checks.
    "license:getStatus": (None, None),
    "license:activate": (None, None),
    # Added in v2.1.0 (training/demo mode): app:getMode must be
    # readable before login so the UI can paint the training
    # banner; training:exit carries no session guard because its
    # whole body is gated on TRAINING_MODE itself (outside the
    # mode it throws) and all it can do is remove the flag file
    # and relaunch into the real database.
    "app:getMode": (None, None),
    "training:enter": ("login", None),
    "training:exit": (None, None),
    "auth:changePassword": ("login", None),
    "users:list": ("owner", None),
    "users:create": ("owner", None),
    "users:setActive": ("owner", None),
    "users:resetPassword": ("owner", None),
    # Added in the final-fixes batch (user edit): display name +
    # shift role, owner-only like every user-management handler.
    "users:update": ("owner", None),
    "audit:getLog": ("permission", "audit:view"),
    "audit:filterOptions": ("permission", "audit:view"),
    "sales:returnPreview": ("permission", "sales:return"),
    # Added in phase 3B (backup handlers, owner-only by design);
    # extending this map is how later phases register new handlers.
    "backup:createManual": ("permission", "backup:manage"),
    "backup:restore": ("permission", "backup:manage"),
    "backup:listAuto": ("permission", "backup:manage"),
    # Added in phase 13 / track 4 (full data export): owner-only,
    # guarded exactly like the backup channels it sits beside.
    "data:exportAll": ("permission", "backup:manage"),
    # v2.15.0 (8b): chunked export channel, same named handler
    # and same owner-only guard as data:exportAll.
    "export:chunked": ("permission", "backup:manage"),
    # Added in phase 4A (settings in the database): reading the
    # settings needs any logged-in user (the UI needs pharmacy info
    # for printing and the expiry-alert window); updating them is
    # owner-only via settings:manage.
    "settings:getAll": ("login", None),
    "guide:getStatus": ("owner", None),
    "audit:logOverride": ("permission", "sales:create"),
    # Added in v2.0.3 (direct receipt printing): both channels
    # only need a logged-in session (any role that can sell can
    # print; the printer choice itself is an owner setting).
    "printers:list": ("login", None),
    "print:direct": ("login", None),
    "settings:update": ("permission", "settings:manage"),
    "medicines:getAll": ("permission", "medicines:view"),
    "medicines:add": ("permission", "medicines:add"),
    # Added in phase 6B (CSV import): same permission as adding a
    # medicine by hand, so shifts are denied and the owner is allowed.
    "medicines:import": ("permission", "medicines:add"),
    # Added in phase 13 / track 4 (Excel medicines import): the
    # xlsx twin of the CSV import, same permission, same core.
    "medicines:importXlsx": ("permission", "medicines:add"),
    # Added in 2.14.0 (bundled drug directory): search + import,
    # same permission as adding a medicine.
    "medicines:directorySearch": ("permission", "medicines:add"),
    "medicines:directoryImport": ("permission", "medicines:add"),
    # Added in the final-fixes batch (medicine edit): same
    # permission as adding a medicine.
    "medicines:update": ("permission", "medicines:add"),
    "medicines:delete": ("permission", "medicines:delete"),
    "medicines:setArchived": ("permission", "medicines:archive"),
    "sales:complete": ("permission", "sales:create"),
    "sales:return": ("permission", "sales:return"),
    "sales:getAll": ("permission", "sales:view"),
    "sales:getReturnDetails": ("permission", "sales:return"),
    "sales:getDetails": ("permission", "sales:view"),
    "expenses:add": ("permission", "expenses:add"),
    "expenses:getAll": ("permission", "expenses:view"),
    # Server-side expense totals (home/expenses screens):
    # requireAnyPermission(['expenses:view', 'expenses:manage'])
    # in the handler — view is the shift-reachable leg.
    "expenses:getSummary": ("permission", "expenses:view"),
    "expenses:delete": ("permission", "expenses:manage"),
    "expenses:update": ("permission", "expenses:manage"),
    "reports:getProfit": ("permission", "reports:view"),
    # Added in phase 6D (smart reports): same owner-only
    # reports:view permission as the profit report.
    "reports:topMedicines": ("permission", "reports:view"),
    "reports:medicineMovement": ("permission", "reports:view"),
    # Added in phase 6F (shift closing): any logged-in user may
    # summarise his own shift; the handler itself forces the
    # target to the session user unless the actor is the owner.
    "reports:shiftSummary": ("login", None),
    # Added in v2.6.0 (four-eyes review): counted shift closing
    # is counter work; since the 2026-12-22 audit fix it needs
    # the existing sales:create permission (owner always has
    # it, a no-permission or training-only account cannot plant
    # a closing in the drawer chain). The closings register and
    # the expiry-loss valuation are owner reports, the home
    # summary is any logged-in user, and the single-sale fetch
    # shares sales:view with the other sale reads.
    "reports:closeShift": ("permission", "sales:create"),
    # getShiftClosings is login-gated like the shift summary
    # itself (shift accounts hold no reports:view); non-owners
    # are restricted to their own closings inside the handler.
    "reports:getShiftClosings": ("login", None),
    # v2.14.4: owner settlement is login-gated at the channel
    # and owner-only inside the handler itself.
    "reports:ownerSettlement": ("login", None),
    # v2.19.25: fresh settlement amount for the confirmation;
    # login-gated at the channel, owner-only inside, read-only.
    "reports:ownerSettlementPreview": ("login", None),
    # v2.8.0: reports:getExpiryLosses removed with the expiry
    # stock-value panel (owner decision 2026-12-11); near-expiry
    # alerts on Home/medicines are untouched.
    "reports:getHomeSummary": ("login", None),
    "sales:getById": ("permission", "sales:view"),
    # v2.6.0 (س-م4): reprint auditing shares sales:view.
    "sales:logReprint": ("permission", "sales:view"),
    # Added in v2.6.0: per-user permission overrides are
    # owner-only user management; the backup status read shares
    # backup:manage; owner-password recovery is a pre-login
    # channel guarded by the signed code itself, like activate.
    "users:setPermissions": ("owner", None),
    "backup:getStatus": ("permission", "backup:manage"),
    # v2.19.17: open backups folder shares backup:manage.
    "backup:openFolder": ("permission", "backup:manage"),
    "auth:recoverOwnerPassword": (None, None),
    # v2.8.0: security-question recovery — question fetch and
    # answer execution are pre-login channels guarded by the
    # license gate + escalating attempt lock inside; status and
    # set/change need a live (owner) session.
    "auth:getSecurityQuestion": (None, None),
    "auth:recoverWithSecurityAnswer": (None, None),
    "auth:getSecurityQuestionStatus": ("login", None),
    "auth:setSecurityQuestion": ("login", None),
    "suppliers:getAll": ("permission", "suppliers:view"),
    "suppliers:add": ("permission", "suppliers:add"),
    # Added in the final-fixes batch (supplier edit): same
    # permission as adding a supplier.
    "suppliers:update": ("permission", "suppliers:add"),
    # 2.14.13 supplier credit: statement is a suppliers view,
    # paying a due needs the purchase-creation permission.
    "suppliers:getStatement": ("permission", "suppliers:view"),
    "suppliers:pay": ("permission", "purchases:create"),
    "purchases:complete": ("permission", "purchases:create"),
    "purchases:getAll": ("permission", "purchases:view"),
    "purchases:getDetails": ("permission", "purchases:view"),
    "purchases:return": ("permission", "purchases:return"),
    "purchases:getReturnDetails": ("permission", "purchases:return"),
    "inventory:adjust": ("permission", "inventory:adjust"),
    "inventory:getCounts": ("permission", "inventory:adjust"),
    "inventory:getBatches": ("permission", "inventory:adjust"),
    # Added in the final-fixes batch (batch number/expiry edit):
    # same owner-only inventory permission.
    "batches:update": ("permission", "inventory:adjust"),
    "treasury:getSummary": ("permission", "treasury:view"),
    "treasury:getTransactions": ("permission", "treasury:view"),
    "treasury:addManual": ("permission", "treasury:manual"),
    # Added in phase 6E (customers & deferred sales): viewing,
    # adding customers and recording their payments are counter
    # work guarded by customers:view (shifts included); editing
    # or deleting a customer is owner-only via customers:manage.
    "customers:getAll": ("permission", "customers:view"),
    "customers:add": ("permission", "customers:view"),
    "customers:update": ("permission", "customers:manage"),
    "customers:delete": ("permission", "customers:manage"),
    "customers:getStatement": ("permission", "customers:view"),
    "customers:recordPayment": ("permission", "customers:view"),
    # Added in v2.7.0 (shift notes notebook): every logged-in
    # user writes; done/delete are restricted to the author or
    # the owner INSIDE the handlers, completed notes are
    # owner-visible inside notes:list.
    "notes:list": ("login", None),
    "notes:add": ("login", None),
    "notes:setDone": ("login", None),
    "notes:delete": ("login", None),
    # Added by the five-pass review fixes: deleting a customer
    # payment reverses its cashbox movement, so it is owner-only
    # via customers:manage like customer update/delete.
    # v2.6.0 (و-ك8): login gate + in-handler rule — managers
    # delete any payment (old ones need a written reason);
    # shift accounts delete only their own same-day payment,
    # enforced inside the transaction from the stored row.
    # v2.19.6: revoked customers permission blocks deletion too.
    "customers:deletePayment": ("permission", "customers:view"),
    # Added in v1.6.0 (customer requests notebook): listing,
    # adding and fulfilling/cancelling requests are counter work
    # guarded by requests:view (shifts included, exactly like
    # customers:view); permanent deletion is owner-only via
    # requests:manage.
    "requests:list": ("permission", "requests:view"),
    "requests:add": ("permission", "requests:view"),
    "requests:setStatus": ("permission", "requests:view"),
    "requests:delete": ("permission", "requests:manage"),
    # Added in v2.0.0 (strip selling): the opened-stock list
    # feeds the strip counts panel, guarded by inventory:adjust
    # exactly like inventory:getBatches beside it (owner only).
    "inventory:getOpened": ("permission", "inventory:adjust"),
}

# Channels a shift (morning/evening) session may use, besides auth:*.
SHIFT_ALLOWED_CHANNELS = {
    "medicines:getAll",
    "sales:complete",
    "audit:logOverride",
    "sales:return",
    "sales:returnPreview",
    "sales:getAll",
    "sales:getReturnDetails",
    "sales:getDetails",
    "expenses:getAll",
    # expenses:view leg of expenses:getSummary (totals only).
    "expenses:getSummary",
    "suppliers:getAll",
    # 2.14.13: shift views supplier statement and pays dues
    # (suppliers:view + purchases:create are shift permissions).
    "suppliers:getStatement",
    "suppliers:pay",
    "purchases:complete",
    "purchases:getAll",
    "purchases:getDetails",
    # Phase 6E: customers:view channels (view/add/statement/payment).
    "customers:getAll",
    "customers:add",
    "customers:getStatement",
    "customers:recordPayment",
    # v2.19.6: own same-day deletion, gated on customers:view.
    "customers:deletePayment",
    # v1.6.0: requests:view channels (list/add/status change);
    # requests:delete stays owner-only via requests:manage.
    "requests:list",
    "requests:add",
    "requests:setStatus",
    # v2.6.0 (و-ك8): treasury:manual joined the shift set, so
    # the manual-movement channel is shift-reachable now.
    "treasury:addManual",
    # v2.6.0: sales:getById shares sales:view with shifts.
    "sales:getById",
    # v2.6.0 (س-م4): reprint auditing shares sales:view too.
    "sales:logReprint",
    # Counted closing needs sales:create, which shifts hold.
    "reports:closeShift",
}


def permissions_for(role):
    if role == "owner":
        return list(ALL_PERMISSIONS)
    if role in ("morning", "evening"):
        return list(SHIFT_PERMISSIONS)
    return []


def can(role, permission):
    return permission in permissions_for(role)


# ---------------------------------------------------------------------------
# 3. Password hashing — Python mirror + Node cross-checks
# ---------------------------------------------------------------------------

def py_hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode(), salt=salt, n=16384, r=8, p=1, dklen=64
    )
    return f"scrypt:{salt.hex()}:{digest.hex()}"


def py_verify_password(password, stored):
    try:
        scheme, salt_hex, hash_hex = str(stored).split(":")
        if scheme != "scrypt":
            return False
        expected = bytes.fromhex(hash_hex)
        actual = hashlib.scrypt(
            password.encode(),
            salt=bytes.fromhex(salt_hex),
            n=16384, r=8, p=1, dklen=len(expected),
        )
        return secrets.compare_digest(actual, expected)
    except Exception:
        return False


def node_scrypt_checks():
    proc = subprocess.run(
        ["node", str(REPO / "tests" / "phase3a_scrypt.js")],
        capture_output=True, text=True,
    )
    sample = None
    for line in proc.stdout.splitlines():
        if line.startswith("SAMPLE_HASH="):
            sample = line.split("=", 1)[1].strip()
    return proc.returncode, sample, proc.stdout + proc.stderr


def node_verify(stored, password):
    proc = subprocess.run(
        [
            "node",
            str(REPO / "tests" / "phase3a_scrypt.js"),
            "verify", stored, password,
        ],
        capture_output=True, text=True,
    )
    return proc.stdout.strip() == "true"


# ---------------------------------------------------------------------------
# 4. Simulated auth/user handlers (mirror index.js order & rules)
# ---------------------------------------------------------------------------

class HandlerError(Exception):
    pass


class Session:
    def __init__(self, conn):
        self.conn = conn
        self.current_user = None

    # -- guards ------------------------------------------------------
    def require_login(self):
        if not self.current_user:
            raise HandlerError("يجب تسجيل الدخول أولًا")
        return self.current_user

    def require_permission(self, permission):
        user = self.require_login()
        if not can(user["role"], permission):
            raise HandlerError("هذه العملية غير مسموحة لحساب الوردية")
        return user

    def guard_for(self, channel):
        kind, permission = EXPECTED_GUARDS[channel]
        if kind == "owner":
            user = self.require_login()
            if user["role"] != "owner":
                raise HandlerError("هذه العملية لحساب المالك فقط")
            return user
        if kind == "permission":
            return self.require_permission(permission)
        if kind == "login":
            return self.require_login()
        return None

    # -- audit -------------------------------------------------------
    def log_audit(self, action, entity=None, entity_id=None,
                  details=None, user=None):
        actor = user or self.current_user
        self.conn.execute(
            SQL["audit_insert"],
            (
                actor["id"] if actor else None,
                actor["username"] if actor else None,
                action, entity, entity_id, details,
            ),
        )

    # -- auth --------------------------------------------------------
    def setup_owner(self, username, display_name, password):
        count = self.conn.execute(
            "SELECT COUNT(*) FROM users"
        ).fetchone()[0]
        if count > 0:
            raise HandlerError("تم إعداد حساب المالك من قبل")
        if not username.strip() or not display_name.strip() \
                or len(password) < 4:
            raise HandlerError("بيانات المستخدم غير صحيحة")
        cur = self.conn.execute(
            SQL["owner_insert"],
            # v2.8.0: security question/answer bindings (NULL).
            (username.strip(), display_name.strip(),
             py_hash_password(password), None, None),
        )
        owner = {
            "id": cur.lastrowid, "username": username.strip(),
            "display_name": display_name.strip(), "role": "owner",
        }
        self.log_audit("setup_owner", "users", owner["id"],
                       "إعداد حساب المالك لأول مرة", user=owner)
        return owner

    def login(self, username, password):
        user = self.conn.execute(
            SQL["user_by_username"], (username.strip(),)
        ).fetchone()
        if user is None or not py_verify_password(
            password, user["password_hash"]
        ):
            raise HandlerError("اسم المستخدم أو كلمة المرور غير صحيحة")
        if user["is_active"] != 1:
            raise HandlerError("هذا الحساب معطّل، راجع مالك النظام")
        self.current_user = {
            "id": user["id"], "username": user["username"],
            "display_name": user["display_name"], "role": user["role"],
        }
        self.log_audit("login", "users", user["id"], "تسجيل دخول")
        return self.current_user

    def logout(self):
        if self.current_user:
            self.log_audit("logout", "users",
                           self.current_user["id"], "تسجيل خروج")
        self.current_user = None

    # -- user management (owner only) --------------------------------
    def create_user(self, username, display_name, password, role):
        self.require_permission("users:manage")
        if role not in ("morning", "evening"):
            raise HandlerError("يمكن إنشاء حسابات ورديات فقط")
        if not username.strip() or not display_name.strip() \
                or len(password) < 4:
            raise HandlerError("بيانات المستخدم غير صحيحة")
        try:
            cur = self.conn.execute(
                SQL["user_insert"],
                (username.strip(), display_name.strip(),
                 py_hash_password(password), role),
            )
        except sqlite3.IntegrityError:
            raise HandlerError("اسم المستخدم مستخدم من قبل")
        new_id = cur.lastrowid
        self.log_audit("user_create", "users", new_id,
                       f"إنشاء مستخدم وردية: {username} ({role})")
        return new_id

    def set_active(self, user_id, is_active):
        actor = self.require_permission("users:manage")
        if user_id == actor["id"]:
            raise HandlerError("لا يمكنك تعطيل حسابك الحالي")
        target = self.conn.execute(
            "SELECT id, username, role FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
        if target is None:
            raise HandlerError("المستخدم غير موجود")
        if target["role"] == "owner":
            raise HandlerError("لا يمكن تعطيل حساب المالك")
        self.conn.execute(
            SQL["user_set_active"], (1 if is_active else 0, user_id)
        )
        self.log_audit(
            "user_activate" if is_active else "user_deactivate",
            "users", user_id,
            ("تفعيل مستخدم: " if is_active else "تعطيل مستخدم: ")
            + target["username"],
        )


def expect_reject(name, fn, needle=""):
    try:
        fn()
    except Exception as e:
        check(name, needle in str(e), f"(message: {e})")
        return
    check(name, False, "(no error raised)")


# ---------------------------------------------------------------------------
# 5. Static checks: guards, matrix, preload, UI
# ---------------------------------------------------------------------------

print("== S) Static checks: handler guards & permission matrix ==")
check(
    "every handler in index.js is classified in the expected map",
    set(BLOCKS) == set(EXPECTED_GUARDS),
    f"(extra: {set(BLOCKS) - set(EXPECTED_GUARDS)}, "
    f"missing: {set(EXPECTED_GUARDS) - set(BLOCKS)})",
)
for channel, expected in sorted(EXPECTED_GUARDS.items()):
    check(f"guard of {channel} == {expected}", guard_of(channel) == expected)

print("== S2) Permission matrix content ==")
for perm in [
    "sales:create", "sales:view", "sales:return", "medicines:view",
    "suppliers:view", "purchases:create", "purchases:view",
    "customers:view", "requests:view",
    # v2.6.0 (و-ك8): manual treasury movements were dead code
    # for shifts (button visible, handler owner-only); the
    # shift set now includes treasury:manual deliberately —
    # every manual movement is audited and stamped.
    "treasury:manual",
]:
    check(f"shift HAS {perm}", perm in SHIFT_PERMISSIONS)
for perm in [
    "medicines:add", "medicines:delete", "medicines:archive",
    "suppliers:add", "purchases:return", "expenses:view", "expenses:add",
    "expenses:manage", "reports:view", "treasury:view",
    "inventory:adjust", "users:manage",
    "audit:view", "backup:manage", "settings:manage",
    "customers:manage", "requests:manage",
]:
    check(f"shift LACKS {perm}", perm not in SHIFT_PERMISSIONS)
check(
    "owner has every permission in ALL_PERMISSIONS",
    all(can("owner", p) for p in ALL_PERMISSIONS),
)
check(
    "shift channel access matches the allowed set exactly",
    {
        ch for ch, (kind, perm) in EXPECTED_GUARDS.items()
        if kind == "permission" and can("morning", perm)
    } == SHIFT_ALLOWED_CHANNELS,
)
check(
    "evening shift has the same access as morning",
    {
        ch for ch, (kind, perm) in EXPECTED_GUARDS.items()
        if kind == "permission" and can("evening", perm)
    } == SHIFT_ALLOWED_CHANNELS,
)

print("== S3) Static checks: preload & UI wiring ==")
for channel in [
    "auth:status", "auth:getCurrentUser", "auth:setupOwner",
    "auth:login", "auth:logout", "auth:changePassword",
    "users:list", "users:create", "users:setActive",
    "users:resetPassword", "audit:getLog",
]:
    check(f"preload exposes {channel}", channel in PRELOAD_JS)
for marker in [
    'id="loginScreen"', 'id="setupScreen"', 'id="userBar"',
    'id="users"', 'id="audit"', 'data-perm="reports:view"',
    'data-perm-any="treasury:view,treasury:manual"', 'data-perm="users:manage"',
    'data-perm="audit:view"', "initAuth();",
]:
    check(f"index.html contains {marker}", marker in INDEX_HTML)

# ---------------------------------------------------------------------------
# 6. Schema checks
# ---------------------------------------------------------------------------

print("== A) Schema: users, audit_log, created_by ==")
conn, created_by_tables = fresh_db()

tables = {
    row[0]
    for row in conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table'"
    )
}
check("table exists: users", "users" in tables)
check("table exists: audit_log", "audit_log" in tables)

indexes = {
    row[0]
    for row in conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'index'"
    )
}
check("index exists: idx_audit_log_created", "idx_audit_log_created" in indexes)
check("index exists: idx_audit_log_user", "idx_audit_log_user" in indexes)

check(
    "createdByTables parsed from database.js is the expected 7 tables",
    created_by_tables == [
        "sales", "purchases", "expenses", "sale_returns",
        "purchase_returns", "inventory_counts", "cashbox_transactions",
    ],
    f"(got {created_by_tables})",
)
for table in created_by_tables:
    cols = [row[1] for row in conn.execute(f"PRAGMA table_info({table})")]
    check(f"{table} has created_by column", "created_by" in cols)

users_cols = [row[1] for row in conn.execute("PRAGMA table_info(users)")]
check(
    "users columns complete",
    users_cols == [
        "id", "username", "display_name", "password_hash", "role",
        "is_active", "created_at",
        # v2.6.0 (و-م4): per-user permission override JSON.
        "permissions_override",
        # v2.8.0: owner security-question recovery (question,
        # answer hash, escalating-lock state, clock floor).
        "security_question", "security_answer_hash",
        "security_recovery_failures",
        "security_recovery_locked_until",
        "security_recovery_permanent_lock",
        "security_recovery_clock_floor",
    ],
    f"(got {users_cols})",
)
version = conn.execute("PRAGMA user_version").fetchone()[0]
check("user_version stamped 2", version == 2, f"(got {version})")

expect_reject(
    "users CHECK rejects an invalid role",
    lambda: conn.execute(
        "INSERT INTO users (username, display_name, password_hash, role) "
        "VALUES ('x', 'x', 'h', 'admin')"
    ),
)

# ---------------------------------------------------------------------------
# 7. Password hashing cross-checks (Node <-> Python)
# ---------------------------------------------------------------------------

print("== B) scrypt: Node battery & cross-implementation verification ==")
rc, sample_hash, node_out = node_scrypt_checks()
check(
    "node phase3a_scrypt.js battery passes (8 checks)",
    rc == 0 and "8 passed, 0 failed" in node_out,
    f"(rc={rc})",
)
check(
    "Python hashlib.scrypt verifies the Node-produced hash",
    sample_hash is not None
    and py_verify_password("pharmacy-test-123", sample_hash),
)
check(
    "Python rejects a wrong password against the Node hash",
    sample_hash is not None
    and not py_verify_password("wrong-password", sample_hash),
)
py_hash = py_hash_password("shift-pass-456")
check(
    "Node verifyPassword accepts a Python-produced hash",
    node_verify(py_hash, "shift-pass-456"),
)
check(
    "Node verifyPassword rejects a wrong password for the Python hash",
    not node_verify(py_hash, "shift-pass-457"),
)

# ---------------------------------------------------------------------------
# 8. Auth scenario: setup, login, shifts, disabling
# ---------------------------------------------------------------------------

print("== C) Scenario: owner setup, login rules, user management ==")
session = Session(conn)

expect_reject(
    "protected handler rejects when nobody is logged in",
    lambda: session.guard_for("sales:complete"),
    "يجب تسجيل الدخول أولًا",
)
expect_reject(
    "profit report rejects when nobody is logged in",
    lambda: session.guard_for("reports:getProfit"),
    "يجب تسجيل الدخول أولًا",
)

owner = session.setup_owner("owner", "مالك الصيدلية", "owner-pass")
check("owner setup succeeds and returns role owner",
      owner["role"] == "owner" and owner["id"] == 1)
expect_reject(
    "second owner setup is rejected",
    lambda: session.setup_owner("other", "آخر", "pass-1234"),
    "تم إعداد حساب المالك من قبل",
)
expect_reject(
    "login with a wrong password is rejected",
    lambda: session.login("owner", "owner-pass-WRONG"),
    "اسم المستخدم أو كلمة المرور غير صحيحة",
)
expect_reject(
    "login with an unknown username is rejected",
    lambda: session.login("ghost", "owner-pass"),
    "اسم المستخدم أو كلمة المرور غير صحيحة",
)

session.login("owner", "owner-pass")
check("owner login succeeds", session.current_user["username"] == "owner")
check(
    "owner session passes every handler guard",
    all(
        session.guard_for(ch) is not None or True
        for ch in EXPECTED_GUARDS
        if EXPECTED_GUARDS[ch][0] is not None
    ),
)

shift_id = session.create_user(
    "morning1", "وردية صباحية 1", "shift-pass", "morning"
)
check("owner creates a morning shift user", shift_id == 2)
expect_reject(
    "creating a second owner through users:create is rejected",
    lambda: session.create_user("boss2", "مالك ثان", "pass-1234", "owner"),
    "يمكن إنشاء حسابات ورديات فقط",
)
expect_reject(
    "duplicate username is rejected",
    lambda: session.create_user("morning1", "مكرر", "pass-1234", "evening"),
    "اسم المستخدم مستخدم من قبل",
)
expect_reject(
    "owner cannot deactivate his own account",
    lambda: session.set_active(owner["id"], False),
    "لا يمكنك تعطيل حسابك الحالي",
)

session.logout()
check("logout clears the session", session.current_user is None)

session.login("morning1", "shift-pass")
check("shift login succeeds", session.current_user["role"] == "morning")
check(
    "shift CAN complete a sale (guard passes)",
    session.guard_for("sales:complete")["role"] == "morning",
)
check(
    "shift CAN view medicines and purchases",
    session.guard_for("medicines:getAll") is not None
    and session.guard_for("purchases:getAll") is not None,
)
check(
    "shift CAN view expenses (read-only)",
    session.guard_for("expenses:getAll") is not None,
)
check(
    # v2.6.0 (و-ك8): shifts may now record manual treasury
    # movements (was a visible-but-dead button for them).
    "shift CAN record a manual treasury movement (v2.6.0)",
    session.guard_for("treasury:addManual") is not None,
)
for channel in [
    "reports:getProfit", "treasury:getSummary",
    "users:list", "users:create", "audit:getLog",
    "inventory:adjust", "purchases:return", "medicines:setArchived",
    "medicines:add", "medicines:delete", "expenses:add",
    "expenses:update", "expenses:delete", "suppliers:add",
]:
    expect_reject(
        f"shift is REJECTED from {channel}",
        lambda ch=channel: session.guard_for(ch),
        "المالك فقط" if channel.startswith("users:")
        else "غير مسموحة لحساب الوردية",
    )
session.logout()

session.login("owner", "owner-pass")
session.set_active(shift_id, False)
session.logout()
expect_reject(
    "login of a deactivated user is rejected",
    lambda: session.login("morning1", "shift-pass"),
    "هذا الحساب معطّل",
)
session.login("owner", "owner-pass")
session.set_active(shift_id, True)
session.logout()
session.login("morning1", "shift-pass")
check("re-activated shift user can log in again",
      session.current_user["username"] == "morning1")
session.logout()

# ---------------------------------------------------------------------------
# 9. created_by stamping & audit trail
# ---------------------------------------------------------------------------

print("== D) created_by stamps & audit_log contents ==")
session.login("owner", "owner-pass")

cur = conn.execute(
    "INSERT INTO sales (total) VALUES (250)"
)
sale_id = cur.lastrowid
conn.execute(
    "UPDATE sales SET created_by = ? WHERE id = ?",
    (session.current_user["id"], sale_id),
)
session.log_audit("sale_create", "sales", sale_id,
                  "فاتورة بيع بإجمالي 250")

cur = conn.execute("INSERT INTO sales (total) VALUES (75)")
legacy_sale_id = cur.lastrowid

row = conn.execute(
    "SELECT created_by FROM sales WHERE id = ?", (sale_id,)
).fetchone()
check("sale created by the owner is stamped with his id",
      row["created_by"] == owner["id"])
row = conn.execute(
    "SELECT created_by FROM sales WHERE id = ?", (legacy_sale_id,)
).fetchone()
check("legacy/unstamped sale keeps created_by NULL",
      row["created_by"] is None)

cur = conn.execute(
    "INSERT INTO cashbox_transactions "
    "(direction, source, reference_id, amount, notes) "
    "VALUES ('in', 'manual', NULL, 500, 'رأس مال افتتاحي')"
)
tx_id = cur.lastrowid
conn.execute(
    "UPDATE cashbox_transactions SET created_by = ? WHERE id = ?",
    (session.current_user["id"], tx_id),
)
session.log_audit("treasury_manual", "cashbox_transactions", tx_id,
                  "حركة خزينة يدوية قبض بمبلغ 500")
session.logout()

actions = [
    r["action"]
    for r in conn.execute(
        "SELECT action FROM audit_log ORDER BY id ASC"
    )
]
for expected_action in [
    "setup_owner", "login", "user_create", "logout",
    "user_deactivate", "user_activate", "sale_create",
    "treasury_manual",
]:
    check(f"audit_log contains action: {expected_action}",
          expected_action in actions)

login_rows = conn.execute(
    "SELECT user_id, username FROM audit_log WHERE action = 'login'"
).fetchall()
check(
    "audit login rows carry the acting user's id and username",
    len(login_rows) >= 3
    and all(r["user_id"] is not None and r["username"] for r in login_rows),
    f"(got {[tuple(r) for r in login_rows]})",
)
sale_audit = conn.execute(
    "SELECT entity, entity_id, user_id FROM audit_log "
    "WHERE action = 'sale_create'"
).fetchone()
check(
    "audit sale_create row references the sale and the owner",
    sale_audit is not None
    and sale_audit["entity"] == "sales"
    and sale_audit["entity_id"] == sale_id
    and sale_audit["user_id"] == owner["id"],
)
latest = conn.execute(SQL["audit_list"], (200,)).fetchall()
check(
    "audit:getLog SQL returns rows newest-first",
    len(latest) == len(actions)
    and latest[0]["action"] == actions[-1],
)

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

print()
print(f"TOTAL: {PASSED + FAILED} checks — {PASSED} passed, {FAILED} failed")
if FAILURES:
    print("Failed checks:")
    for name in FAILURES:
        print(f"  - {name}")
    sys.exit(1)
print("ALL CHECKS PASSED")
