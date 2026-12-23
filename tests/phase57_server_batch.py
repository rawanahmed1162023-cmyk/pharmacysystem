"""دفعة 2026-12-14 الخادمية (phase57).

فحوص ثابتة على التوصيلات التي لا تظهر في بطارية node
(قناة التصدير المجزأ وذرية الترخيص)، ثم بطارية node
بالمعالجات الحقيقية على قاعدة حقيقية.
"""
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
JS = (REPO / "index.js").read_text(encoding="utf-8")
DB = (REPO / "database.js").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, cond):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name)


def handler_block(src, channel):
    start = src.find("ipcMain.handle('" + channel + "'")
    if start < 0:
        return ""
    nxt = src.find("ipcMain.handle('", start + 1)
    return src[start:nxt if nxt >= 0 else len(src)]


# v2.15.0 (8b): named handleExportAll serves both channels.
_eb_start = JS.index("async function handleExportAll")
_eb_end = JS.index(
    "ipcMain.handle('export:chunked', handleExportAll);")
export_block = JS[_eb_start:_eb_end]
check("8b exportAll collects chunked",
      "collectExportTablesChunked(db)" in export_block)
check("8b exportAll writes csv chunked",
      "writeExportCsvFolder(dirPath, tables, { chunked: true })"
      in export_block)
license_block = handler_block(JS, "license:activate")
check("5b license activation atomic with audit",
      "db.transaction" in license_block
      and "license_activate" in license_block)
check("5a attempt_key accepted",
      "attempt_key" in JS and "runWithAttemptKey" in JS)
check("2b refund_method columns migrated",
      "refund_method" in DB and "card_refund" in DB
      and "wallet_refund" in DB and "instapay_refund" in DB)
check("1c cutoff columns migrated",
      "cashbox_cutoff_id" in DB
      and "purchase_returns_cutoff_id" in DB)
check("4c owner_settlements exported and backed up",
      JS.count("'owner_settlements'") >= 2)

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" /
                 "phase57_server_batch_node.js")],
    env=env, capture_output=True, text=True,
)
print(result.stdout, end="")
if result.returncode != 0:
    print(result.stderr, file=sys.stderr)
check("node battery", result.returncode == 0)

print(f"phase57: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
