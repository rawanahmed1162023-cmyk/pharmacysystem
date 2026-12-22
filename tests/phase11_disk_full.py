#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 11 — Disk-full battery (sale / backup / restore under ENOSPC)
====================================================================

Simulation method (documented as required)
-------------------------------------------
The task's first choice was a small loop-mounted ext4 image
(dd + mkfs.ext4 + mount -o loop). That was TRIED FIRST in this
environment and is impossible here: the process runs as root but
WITHOUT CAP_SYS_ADMIN in its effective capability set
(`capsh --print` shows cap_sys_admin in the bounding set only), so
`mount -o loop` fails with "mount failed". Filling the host disk was
rejected outright: other agents work in parallel on this machine.

Alternative used (isolated, same kernel semantics): a size-limited
tmpfs (32MB) mounted INSIDE a fresh user+mount namespace:

    unshare -rm bash -c 'mount -t tmpfs -o size=32M tmpfs <mnt>; node …'

Inside the namespace the process is namespace-root and may mount;
outside it nothing changes. The tmpfs returns REAL ENOSPC from the
kernel once full, so SQLite and Node's fs layer see exactly the
errors a full Windows disk produces (SQLITE_FULL / SQLITE_IOERR /
ENOSPC) — no error is mocked. The mount, the test database, every
backup and the filler file all live on that tmpfs and VANISH when
the namespace process exits; the Python wrapper additionally removes
the (by then plain, empty) mount-point directory and verifies the
host mount table and free space are untouched. Cleanup therefore
happens even when the Node battery fails or crashes.

What runs on the mount is tests/phase11_disk_full_node.js: the REAL
database.js plus the REAL sales:complete, backup:createManual,
backup:listAuto, backup:restore, createVerifiedBackup and
runAutoBackup code, extracted verbatim from index.js and evaluated
(only Electron plumbing — dialogs, ipcMain capture, relaunch/quit,
app.getPath — and the permission/session gate are stubbed; see the
Node file's header for the full declaration).

This Python battery adds static checks on the production sources:
the disk-full error translation must exist and be wired into the
sale / backup / restore paths, and the temp-file cleanups (auto
backup .tmp, restore snapshot, restore .restore-tmp) must be present
in the failure branches — the branches a pure happy-path review
never reaches.

Exit code 0 = every check passed, 1 = at least one check failed.
"""

import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

INDEX_JS = open(os.path.join(ROOT, "index.js"), encoding="utf-8").read()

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


def handler_body(source, channel):
    start = source.find(f"ipcMain.handle('{channel}'")
    if start < 0:
        return ""
    nxt = source.find("ipcMain.handle('", start + 10)
    return source[start:] if nxt < 0 else source[start:nxt]


def function_body(source, marker):
    start = source.find(marker)
    if start < 0:
        return ""
    nxt = source.find("\nfunction ", start + len(marker))
    nxt_ipc = source.find("\nipcMain.handle('", start + len(marker))
    ends = [p for p in (nxt, nxt_ipc) if p >= 0]
    return source[start:min(ends)] if ends else source[start:]


# ----------------------------------------------------------------------
print("== Static checks: disk-full translation and temp cleanup ==")

check(
    "a disk-full error classifier exists (ENOSPC / SQLITE_FULL / "
    "'disk is full')",
    "function isDiskFullError" in INDEX_JS
    and "ENOSPC" in INDEX_JS
    and "SQLITE_FULL" in INDEX_JS,
)
check(
    "a clean Arabic disk-full user message exists",
    "function diskFullUserMessage" in INDEX_JS
    and "القرص ممتلئ" in INDEX_JS,
)

sale_body = handler_body(INDEX_JS, "sales:complete")
check(
    "sales:complete translates disk-full errors before they reach "
    "the renderer (which displays error.message verbatim)",
    "isDiskFullError" in sale_body and "diskFullUserMessage" in sale_body,
)

cvb_body = function_body(INDEX_JS, "async function createVerifiedBackup")
ufe_body = function_body(INDEX_JS, "function userFacingError")
check(
    "createVerifiedBackup deletes the partial destination (incl. "
    "sidecars, via removeTempDbFile) AND translates disk-full "
    "errors via the central userFacingError translator (covers "
    "manual backup and the pre-restore safety backup, which "
    "both go through it)",
    "removeTempDbFile(tmpPath)" in cvb_body
    and "throw userFacingError(error)" in cvb_body
    and "isDiskFullError" in ufe_body
    and "diskFullUserMessage" in ufe_body,
)

auto_body = function_body(INDEX_JS, "async function runAutoBackupInner")
check(
    "runAutoBackup cleans its .tmp file (incl. -wal/-shm sidecars) "
    "in the failure (catch) path and after the rename, via the "
    "shared temp-file remover",
    auto_body.count("removeTempDbFile(") >= 2,
    "removeTempDbFile occurrences in runAutoBackup: "
    + str(auto_body.count("removeTempDbFile(")),
)

restore_body = handler_body(INDEX_JS, "backup:restore")
# إنشاء اللقطة انتقل إلى الدالة المساعدة createRestoreSnapshot
# (إعادة بناء الاستعادة الطارئة)؛ التنظيف عند الفشل داخلها،
# والمعالج يستدعيها ثم ينظّف اللقطة بعد نجاح الاستعادة.
snap_body = function_body(INDEX_JS, "async function createRestoreSnapshot")
snap_idx = snap_body.find("await sourceDb.backup(snapshotPath);")
snap_catch = snap_body.find("catch", snap_idx) if snap_idx >= 0 else -1
check(
    "restore deletes a partial snapshot file when sourceDb.backup() "
    "fails (a leftover restore-snapshot-*.db would be listed as a "
    "backup by backup:listAuto)",
    snap_idx >= 0
    and snap_catch > snap_idx
    and "removeTempDbFile(snapshotPath)" in snap_body[snap_catch:snap_catch + 600]
    and "createRestoreSnapshot(sourcePath, dir)" in restore_body,
)
repl_idx = restore_body.find("فشل استبدال ملف القاعدة")
repl_segment = restore_body[repl_idx:repl_idx + 1600] if repl_idx >= 0 else ""
check(
    "restore cleans the .restore-tmp file in the replacement "
    "failure branch",
    repl_idx >= 0 and "removeTempDbFile(restoreTmpPath)" in repl_segment,
)
check(
    "restore cleans the snapshot and its sidecars after a "
    "successful restore (removeTempDbFile on snapshotPath in the "
    "handler, plus the failure-path cleanup in createRestoreSnapshot)",
    restore_body.count("removeTempDbFile(snapshotPath)") >= 1
    and snap_body.count("removeTempDbFile(snapshotPath)") >= 1,
)

manual_body = handler_body(INDEX_JS, "backup:createManual")
check(
    "manual backup handler still wraps failures in its Arabic "
    "prefix (so the translated disk-full message reaches the user)",
    "فشل إنشاء النسخة الاحتياطية: " in manual_body,
)

# ----------------------------------------------------------------------
print("== Functional battery (Node, real production code, tiny tmpfs) ==")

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
    check(
        "better-sqlite3 resolvable for the Node battery",
        False,
        "looked in: " + ", ".join(candidates),
    )
else:
    check("better-sqlite3 resolvable for the Node battery", True)

    mount_point = f"/tmp/ph11-mnt-{os.getpid()}"
    os.makedirs(mount_point, exist_ok=True)

    def host_free_kb():
        st = os.statvfs("/tmp")
        return st.f_bavail * st.f_frsize // 1024

    free_before = host_free_kb()
    mounts_before = open("/proc/mounts").read().count("ph11-mnt")

    env = dict(os.environ)
    env["NODE_PATH"] = node_modules
    env["PH11_MOUNT"] = mount_point

    inner = (
        "mount -t tmpfs -o size=32M tmpfs \"$PH11_MOUNT\" && "
        "exec node \"$1\""
    )
    try:
        proc = subprocess.run(
            ["unshare", "-rm", "bash", "-c", inner, "_",
             os.path.join(HERE, "phase11_disk_full_node.js")],
            env=env, capture_output=True, text=True, timeout=600,
        )
        sys.stdout.write(proc.stdout)
        if proc.stderr:
            sys.stdout.write(proc.stderr)
        tail = (proc.stdout.strip().splitlines() or [""])[-1]
        check(
            f"Node disk-full battery passes ({tail})",
            proc.returncode == 0 and "0 failed" in proc.stdout,
            f"exit={proc.returncode}",
        )
    except subprocess.TimeoutExpired:
        check("Node disk-full battery passes", False, "timed out after 600s")
    finally:
        # The namespace is gone, so the tmpfs is gone with it; the
        # mount point is now a plain empty directory on the host.
        shutil.rmtree(mount_point, ignore_errors=True)

    check(
        "cleanup: test mount point removed and no ph11 mount remains "
        "in the host mount table",
        not os.path.exists(mount_point)
        and open("/proc/mounts").read().count("ph11-mnt") == mounts_before,
    )
    check(
        "cleanup: host /tmp free space unchanged by the battery "
        "(the filler never touched the host disk)",
        abs(host_free_kb() - free_before) < 50 * 1024,
        f"before={free_before}KB after={host_free_kb()}KB",
    )

print(f"\nTOTAL: {PASSED + FAILED} checks — {PASSED} passed, {FAILED} failed")
sys.exit(0 if FAILED == 0 else 1)
