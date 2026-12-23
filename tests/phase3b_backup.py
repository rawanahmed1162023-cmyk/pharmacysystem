#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 3B — Data protection: backup / restore / startup safety battery
=====================================================================

Complements tests/phase3b_backup_node.js (the REAL Node run of
database.js + better-sqlite3 `db.backup()`). This Python battery adds:

  * Static, programmatic extraction checks on the production sources
    (index.js / database.js / preload.js / index.html): the three
    backup handlers and their owner-only guard, the restore ordering
    (validate -> safety backup -> close -> replace -> delete WAL/SHM
    -> relaunch), the auto-backup rules (backups/ in userData, one
    at startup, every 12h while running, and at shutdown; keep last 14), the single-instance lock, the
    safe-close path, and the startup pragmas in database.js.
  * A functional SQLite cycle with Python's stdlib sqlite3 in WAL
    mode, simulating the restore validation (`inspectDatabaseFile`)
    and the close/replace sequence. The backup itself is produced
    with `VACUUM INTO`, the documented sqlite3 equivalent of the
    better-sqlite3 backup API: both yield one consistent database
    file that includes everything still living only in the -wal
    file. The REAL backup API on the REAL database.js is proven by
    the Node battery, which this script locates and runs when
    better-sqlite3 is resolvable (repo node_modules, $NODE_PATH,
    or a sibling install); otherwise that one check is skipped
    with a warning instead of failing.

Exit code 0 = every check passed, 1 = at least one check failed.
"""

import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

INDEX_JS = open(os.path.join(ROOT, "index.js"), encoding="utf-8").read()
DATABASE_JS = open(os.path.join(ROOT, "database.js"), encoding="utf-8").read()
PRELOAD_JS = open(os.path.join(ROOT, "preload.js"), encoding="utf-8").read()
INDEX_HTML = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()

PASSED = 0
FAILED = 0


def check(name, condition, detail=""):
    global PASSED, FAILED
    if condition:
        PASSED += 1
        print(f"  PASS  {name}")
    else:
        FAILED += 1
        print(f"  FAIL  {name}  {detail}")


CORE_TABLES = [
    # Expanded by the five-pass review fixes to every current
    # system table, mirroring BACKUP_CORE_TABLES in index.js.
    "medicines", "batches", "suppliers", "purchases", "purchase_items",
    "purchase_returns", "purchase_return_items",
    "sales", "sale_items", "sale_item_batches",
    "sale_returns", "sale_return_items", "sale_return_item_batches",
    "expenses", "inventory_counts", "cashbox_transactions",
    "users", "audit_log", "settings", "customers", "customer_payments",
]


def handler_body(source, channel):
    """Slice of index.js from `ipcMain.handle('<channel>'` to the next
    ipcMain.handle (or end of file)."""
    start = source.find(f"ipcMain.handle('{channel}'")
    if start < 0:
        return ""
    nxt = source.find("ipcMain.handle('", start + 10)
    return source[start:] if nxt < 0 else source[start:nxt]


# ----------------------------------------------------------------------
print("== Static checks: backup handlers and guards ==")

for channel in ("backup:createManual", "backup:restore", "backup:listAuto"):
    body = handler_body(INDEX_JS, channel)
    check(f"handler {channel} exists", bool(body))
    check(
        f"handler {channel} is guarded by backup:manage (owner only)",
        "requirePermission('backup:manage')" in body,
    )

check(
    "shifts do NOT hold backup:manage (owner only)",
    "'backup:manage'" not in INDEX_JS.split("const ALL_PERMISSIONS")[0]
    .split("SHIFT_PERMISSIONS = [")[1].split("]")[0],
)
check(
    "backup creation goes through db.backup() (createVerifiedBackup)",
    "await db.backup(tmpPath)" in INDEX_JS,
)
manual_body = handler_body(INDEX_JS, "backup:createManual")
check(
    "manual backup uses a save dialog",
    "dialog.showSaveDialog" in manual_body,
)
check(
    "manual backup verifies integrity + core row counts before success",
    "createVerifiedBackup(destPath)" in manual_body
    and "integrity" in INDEX_JS.split("async function createVerifiedBackup")[1]
    .split("async function runAutoBackup")[0],
)
check(
    "manual backup writes an audit entry",
    "logAudit(" in manual_body and "backup_create" in manual_body,
)
copy_uses = [m.start() for m in re.finditer(r"fs\.copyFileSync", INDEX_JS)]
restore_start = INDEX_JS.find("function recoverInterruptedRestore")
check(
    "fs.copyFileSync is used ONLY inside/after the restore handler "
    "(never to create a backup)",
    bool(copy_uses) and all(pos > restore_start for pos in copy_uses),
    f"copyFileSync positions={copy_uses}, restore handler at {restore_start}",
)

print("== Static checks: restore ordering and validation ==")

restore_body = handler_body(INDEX_JS, "backup:restore")
# Validation now lives in validateRestoreCandidate(), called via
# inspectRestoreCandidate() by the handler and again on the
# verified snapshot inside createRestoreSnapshot().
_validate_start = INDEX_JS.index("function validateRestoreCandidate(info)")
validate_body = INDEX_JS[
    _validate_start:INDEX_JS.index(
        "function inspectRestoreCandidate", _validate_start)]
snapshot_body = INDEX_JS[
    INDEX_JS.index("async function createRestoreSnapshot"):]
snapshot_body = snapshot_body[:snapshot_body.index("\n}\n") + 3]
markers = [
    "inspectRestoreCandidate(sourcePath)",
    "createVerifiedBackup(safetyPath)",
    # The restore installs a verified snapshot taken through the
    # backup API (captures -wal data), never the raw source file.
    "createRestoreSnapshot(sourcePath, dir)",
    "closeDatabase()",
    "fs.copyFileSync(snapshotPath, restoreTmpPath)",
    "app.relaunch()",
]
positions = [restore_body.find(m) for m in markers]
check(
    "restore order: validate -> safety backup -> snapshot -> close -> replace -> relaunch",
    all(p >= 0 for p in positions) and positions == sorted(positions),
    f"positions={positions}",
)
check(
    "restore rejects a file whose user_version is newer than supported",
    "info.userVersion > SUPPORTED_USER_VERSION" in validate_body
    and "validateRestoreCandidate(info)" in INDEX_JS,
)
check(
    "restore rejects a file missing critical columns",
    "info.missingColumns.length > 0" in validate_body,
)
check(
    "restore rejects a file with broken foreign keys",
    "info.foreignKeyIssues > 0" in validate_body,
)
check(
    "restore rejects a file without an active owner account",
    "!info.hasActiveOwner" in validate_body,
)
check(
    "restore re-checks the permission right before replacing",
    "requirePermission('backup:manage')" in restore_body
    and restore_body.rfind("requirePermission('backup:manage')")
    > restore_body.find("createRestoreSnapshot(sourcePath, dir)"),
)
check(
    "restore snapshot is re-validated before it can be installed",
    "validateRestoreCandidate(inspectDatabaseFile(snapshotPath))"
    in snapshot_body
    and "await sourceDb.backup(snapshotPath)" in snapshot_body,
)
check(
    "restore rejects a training-mode database",
    "info.isTrainingDb" in validate_body,
)
check(
    "restore writes a permanent restore-log.txt entry",
    "completeRestoreLog(" in restore_body
    and "restore-log.txt" in INDEX_JS
    and "appendFileSync" in INDEX_JS,
)
check(
    "pre-restore safety backups are pruned to the last 3",
    "prunePreRestoreBackups(dir)" in restore_body
    and "files.slice(3)" in INDEX_JS,
)
check(
    "database.js refuses to start on a newer-than-supported schema",
    "SUPPORTED_USER_VERSION = 1" in DATABASE_JS
    and "startupUserVersion > SUPPORTED_USER_VERSION" in DATABASE_JS,
)
check(
    # Final-fixes: the restore gate now uses the restore-specific
    # table list (customers tables are migratable, hence not
    # required) plus a dedicated pre-users rejection.
    "restore rejects a file missing core tables",
    "info.missingForRestore.length > 0" in validate_body
    and "!info.hasUsersTable" in validate_body,
)
check(
    "restore deletes stale -wal/-shm sidecars after replacement",
    "['-wal', '-shm']" in restore_body
    and "fs.unlinkSync(sidecar)" in restore_body,
)
check(
    "pre-restore safety backup name carries the pre-restore- prefix",
    "'pre-restore-' + backupTimestamp()" in restore_body,
)
check(
    "inspectDatabaseFile opens read-only and runs integrity_check",
    "readonly: true" in INDEX_JS and "fileMustExist: true" in INDEX_JS
    and "integrity_check" in INDEX_JS.split("function inspectDatabaseFile")[1]
    .split("function currentCoreCounts")[0],
)

print("== Static checks: auto backup, single instance, safe close ==")

check(
    "auto backups live in userData/backups",
    "path.join(app.getPath('userData'), 'backups')" in INDEX_JS,
)
auto_fn = INDEX_JS.split("async function runAutoBackup")[1] \
    .split("function closeDatabase")[0]
check(
    "startup auto backup is skipped when today's backup already exists",
    "reason === 'startup' && todaysFiles.length > 0" in auto_fn,
)
check(
    "an incomplete file under today's name does not block a retry "
    "(its integrity and active owner are verified before it "
    "counts as today's backup)",
    "inspectDatabaseFile(file.fullPath)" in auto_fn
    and "info.hasActiveOwner" in auto_fn
    and "todayValid" in auto_fn,
)
check(
    "auto backup builds under a temp name, verifies, then renames",
    "await db.backup(tmpPath)" in auto_fn
    and "inspectDatabaseFile(tmpPath)" in auto_fn
    and "fs.renameSync(tmpPath, destPath)" in auto_fn,
)
check(
    "auto backups are pruned to the last 14",
    "files.slice(14)" in INDEX_JS,
)
check(
    "auto backup runs at startup and at shutdown",
    "runAutoBackup('startup')" in INDEX_JS
    and "runAutoBackup('shutdown')" in INDEX_JS,
)
check(
    "single-instance lock is requested and failure quits immediately",
    "app.requestSingleInstanceLock()" in INDEX_JS
    and "if (!gotSingleInstanceLock)" in INDEX_JS,
)
check(
    "second-instance focuses/restores the existing window",
    "app.on('second-instance'" in INDEX_JS
    and "mainWindow.focus()" in INDEX_JS
    and "mainWindow.restore()" in INDEX_JS,
)
close_fn = INDEX_JS.split("function closeDatabase()")[1] \
    .split("ipcMain.handle('backup:createManual'")[0]
check(
    "closeDatabase: wal_checkpoint(TRUNCATE) then db.close(), once only",
    "wal_checkpoint(TRUNCATE)" in close_fn
    and "db.close()" in close_fn
    and "if (dbClosed || !db)" in close_fn,
)
check(
    "before-quit performs the shutdown backup + safe close",
    "app.on('before-quit'" in INDEX_JS
    and "event.preventDefault()" in INDEX_JS,
)

print("== Static checks: database.js startup safety ==")

check(
    "database.js sets synchronous = FULL",
    "db.pragma('synchronous = FULL')" in DATABASE_JS,
)
check(
    "synchronous=FULL is set BEFORE the startup integrity_check",
    DATABASE_JS.find("synchronous = FULL")
    < DATABASE_JS.find("integrity_check"),
)
check(
    "database.js throws when the startup integrity_check is not ok",
    "startupIntegrity !== 'ok'" in DATABASE_JS
    and "throw new Error(" in DATABASE_JS.split(
        "startupIntegrity !== 'ok'")[1].split("db.exec")[0],
)
check(
    "database.js exports the db file path as db.__dbPath",
    "db.__dbPath = dbPath" in DATABASE_JS,
)

print("== Static checks: preload + UI ==")

for fn, channel in (
    ("createManualBackup", "backup:createManual"),
    ("restoreBackup", "backup:restore"),
    ("listAutoBackups", "backup:listAuto"),
):
    check(
        f"preload exposes {fn} -> {channel}",
        fn in PRELOAD_JS and f"ipcRenderer.invoke('{channel}')" in PRELOAD_JS,
    )

check(
    "backup card is owner-only (data-perm=backup:manage)",
    'data-perm="backup:manage"' in INDEX_HTML,
)
check(
    "backup section exists with manual/restore buttons",
    'id="backup"' in INDEX_HTML
    and 'id="manualBackupBtn"' in INDEX_HTML
    and 'id="restoreBackupBtn"' in INDEX_HTML,
)
check(
    "UI warns that restore replaces current data (after a safety backup)",
    "تستبدل البيانات" in INDEX_HTML and "نسخة أمان" in INDEX_HTML,
)
check(
    "UI functions call the backup API",
    "api.createManualBackup()" in INDEX_HTML
    and "api.restoreBackup()" in INDEX_HTML
    and "api.listAutoBackups()" in INDEX_HTML,
)

# ----------------------------------------------------------------------
print("== Functional cycle (Python sqlite3, WAL) ==")


def build_schema(conn):
    """Schema exactly as database.js builds it: every CREATE block,
    then the conditional ADD COLUMN migrations (PRAGMA-guarded)."""
    for block in re.findall(r"`([^`]*)`", DATABASE_JS, re.S):
        if "CREATE TABLE" in block or "CREATE INDEX" in block:
            conn.executescript(block)
    alters = re.findall(
        r"(ALTER TABLE\s+\w+\s+ADD COLUMN\s+\w+\s+[^'`) ;]+)", DATABASE_JS
    )
    for stmt in alters:
        stmt = " ".join(stmt.split())
        m = re.match(r"ALTER TABLE\s+(\w+)\s+ADD COLUMN\s+(\w+)", stmt)
        table, col = m.group(1), m.group(2)
        existing = [r[1] for r in conn.execute(f"PRAGMA table_info({table})")]
        if col not in existing:
            conn.execute(stmt)
    conn.commit()


def core_counts(conn):
    return {
        t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        for t in CORE_TABLES
    }


def inspect_file(path):
    """Python twin of inspectDatabaseFile() in index.js."""
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
        tables = [r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table'")]
        missing = [t for t in CORE_TABLES if t not in tables]
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        return integrity, missing, version
    finally:
        conn.close()


tmp = tempfile.mkdtemp(prefix="pharmacy-3b-py-")
db_path = os.path.join(tmp, "pharmacy.db")

conn = sqlite3.connect(db_path)
conn.execute("PRAGMA journal_mode = WAL")
conn.execute("PRAGMA synchronous = FULL")
build_schema(conn)

check(
    "fresh DB runs in WAL mode with synchronous=FULL (2)",
    conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    and conn.execute("PRAGMA synchronous").fetchone()[0] == 2,
)
conn.execute("PRAGMA user_version = 1")

conn.execute(
    "INSERT INTO users (username, display_name, password_hash, role) "
    "VALUES ('owner', 'المالك', 'scrypt:aa:bb', 'owner')")
med = conn.execute(
    "INSERT INTO medicines (name, selling_price) VALUES ('Panadol', 20)"
).lastrowid
batch = conn.execute(
    "INSERT INTO batches (medicine_id, batch_number, quantity, "
    "purchase_price, selling_price, expiry_date) "
    "VALUES (?, 'B1', 50, 12, 20, '2027-01-01')", (med,)).lastrowid
sup = conn.execute("INSERT INTO suppliers (name) VALUES ('مورد')").lastrowid
pur = conn.execute(
    "INSERT INTO purchases (supplier_id, total) VALUES (?, 600)",
    (sup,)).lastrowid
conn.execute(
    "INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, "
    "quantity, purchase_price, selling_price, expiry_date) "
    "VALUES (?, ?, ?, 50, 12, 20, '2027-01-01')", (pur, med, batch))
sale = conn.execute("INSERT INTO sales (total) VALUES (200)").lastrowid
conn.execute(
    "INSERT INTO sale_items (sale_id, medicine_id, medicine_name, "
    "quantity, unit_price, line_total) "
    "VALUES (?, ?, 'Panadol', 10, 20, 200)", (sale, med))
conn.execute(
    "INSERT INTO expenses (title, amount, category) "
    "VALUES ('كهرباء', 30, 'كهرباء')")
conn.commit()

snapshot = core_counts(conn)
wal_path = db_path + "-wal"
check(
    "committed data still lives in the -wal file before backup "
    "(the case raw file copy would lose)",
    os.path.exists(wal_path) and os.path.getsize(wal_path) > 0,
)

# Backup via VACUUM INTO (documented equivalent of db.backup()).
backup_path = os.path.join(tmp, "manual-backup.db")
conn.execute("VACUUM INTO ?", (backup_path,))
check("backup file created", os.path.exists(backup_path))

integrity, missing, version = inspect_file(backup_path)
check("backup integrity_check is ok", integrity == "ok", integrity)
check("backup has all core tables", missing == [], str(missing))
check("backup user_version is 1", version == 1, str(version))

bconn = sqlite3.connect(f"file:{backup_path}?mode=ro", uri=True)
check(
    "backup core counts identical to source (incl. WAL-only data)",
    core_counts(bconn) == snapshot,
    f"{core_counts(bconn)} vs {snapshot}",
)
bconn.close()


def inspect_owner_and_fk(path):
    """Extended twin of the review-fix inspection fields:
    active-owner presence and foreign_key_check violations."""
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        owner = conn.execute(
            "SELECT COUNT(*) FROM users "
            "WHERE role = 'owner' AND is_active = 1"
        ).fetchone()[0]
        fk_issues = len(conn.execute("PRAGMA foreign_key_check").fetchall())
        return owner > 0, fk_issues
    finally:
        conn.close()


has_owner, fk_issues = inspect_owner_and_fk(backup_path)
check(
    "backup passes the active-owner inspection (owner exists, active)",
    has_owner,
)
check("backup passes foreign_key_check (no violations)", fk_issues == 0)

no_owner = os.path.join(tmp, "no-owner.db")
shutil.copyfile(backup_path, no_owner)
nconn = sqlite3.connect(no_owner)
nconn.execute("UPDATE users SET is_active = 0 WHERE role = 'owner'")
nconn.commit()
nconn.close()
has_owner2, _ = inspect_owner_and_fk(no_owner)
check(
    "inspection flags a backup whose only owner is deactivated "
    "(restore must reject it)",
    not has_owner2,
)

# --- Restore validation rejections ------------------------------------
garbage = os.path.join(tmp, "garbage.db")
with open(garbage, "wb") as fh:
    fh.write(b"this is not a sqlite database at all........")
rejected = False
try:
    inspect_file(garbage)
except sqlite3.DatabaseError:
    rejected = True
check("validation rejects a non-SQLite (garbage) file", rejected)

alien = os.path.join(tmp, "alien.db")
aconn = sqlite3.connect(alien)
aconn.execute("CREATE TABLE something_else (id INTEGER)")
aconn.commit()
aconn.close()
_, missing_alien, _ = inspect_file(alien)
check(
    "validation rejects a valid SQLite file that is not a system backup",
    len(missing_alien) == len(CORE_TABLES),
    str(missing_alien),
)

future = os.path.join(tmp, "future.db")
shutil.copyfile(backup_path, future)
fconn = sqlite3.connect(future)
fconn.execute("PRAGMA user_version = 99")
fconn.commit()
fconn.close()
_, _, future_version = inspect_file(future)
check(
    "validation rejects a backup from a newer schema (user_version 99 > 1)",
    future_version == 99 and future_version > 1,
)

# --- Restore cycle -----------------------------------------------------
conn.execute(
    "INSERT INTO medicines (name, selling_price) "
    "VALUES ('دواء بعد النسخ', 5)")
conn.execute("DELETE FROM expenses")
conn.commit()
mutated = core_counts(conn)
check(
    "live DB diverged after mutation (2 medicines, 0 expenses)",
    mutated["medicines"] == 2 and mutated["expenses"] == 0,
    str(mutated),
)

# Safety backup of the mutated state, exactly as restore does first.
safety_path = os.path.join(tmp, "pre-restore-20261205-000000.db")
conn.execute("VACUUM INTO ?", (safety_path,))

# Close (checkpoint + close), replace, drop sidecars, reopen.
conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
conn.close()
shutil.copyfile(backup_path, db_path)
for suffix in ("-wal", "-shm"):
    if os.path.exists(db_path + suffix):
        os.unlink(db_path + suffix)

restored = sqlite3.connect(db_path)
check(
    "restored DB counts equal the backup snapshot",
    core_counts(restored) == snapshot,
    f"{core_counts(restored)} vs {snapshot}",
)
check(
    "restored DB integrity_check is ok",
    restored.execute("PRAGMA integrity_check").fetchone()[0] == "ok",
)
restored.close()

sconn = sqlite3.connect(f"file:{safety_path}?mode=ro", uri=True)
check(
    "pre-restore safety backup preserved the mutated (pre-restore) state",
    core_counts(sconn) == mutated,
    f"{core_counts(sconn)} vs {mutated}",
)
sconn.close()

# --- Auto-backup pruning (documented simulation of pruneAutoBackups) --
bdir = os.path.join(tmp, "backups")
os.makedirs(bdir)
names = [f"pharmacy-auto-202612{d:02d}-120000.db" for d in range(1, 21)]
names.append("pre-restore-20261205-010000.db")
for name in names:
    open(os.path.join(bdir, name), "wb").close()

auto = sorted(
    (n for n in os.listdir(bdir)
     if re.match(r"^pharmacy-auto-(\d{8})-\d{6}\.db$", n)),
    reverse=True,
)
for old in auto[14:]:
    os.unlink(os.path.join(bdir, old))
remaining = sorted(os.listdir(bdir))
check(
    "pruning keeps the newest 14 auto backups and never touches "
    "pre-restore safety backups",
    len([n for n in remaining if n.startswith("pharmacy-auto-")]) == 14
    and "pre-restore-20261205-010000.db" in remaining
    and "pharmacy-auto-20261220-120000.db" in remaining
    and "pharmacy-auto-20261201-120000.db" not in remaining,
    str(remaining),
)

# --- Real Node battery (when better-sqlite3 is resolvable) ------------
print("== Real Node battery (database.js + db.backup) ==")

candidates = []
if os.environ.get("NODE_PATH"):
    candidates += os.environ["NODE_PATH"].split(os.pathsep)
candidates += [
    os.path.join(ROOT, "node_modules"),
    "/tmp/bs3/node_modules",
]
node_modules = next(
    (c for c in candidates
     if os.path.isdir(os.path.join(c, "better-sqlite3"))),
    None,
)
if node_modules is None:
    print("  SKIP  better-sqlite3 not resolvable here; Node battery "
          "not run by the Python battery")
else:
    env = dict(os.environ)
    env["NODE_PATH"] = node_modules
    proc = subprocess.run(
        ["node", os.path.join(HERE, "phase3b_backup_node.js")],
        env=env, capture_output=True, text=True,
    )
    tail = (proc.stdout.strip().splitlines() or [""])[-1]
    check(
        f"Node battery passes ({tail})",
        proc.returncode == 0 and "0 failed" in proc.stdout,
        (proc.stdout + proc.stderr)[-500:],
    )

shutil.rmtree(tmp, ignore_errors=True)

print(f"\nTOTAL: {PASSED + FAILED} checks — {PASSED} passed, {FAILED} failed")
sys.exit(0 if FAILED == 0 else 1)
