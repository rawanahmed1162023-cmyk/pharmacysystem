#!/usr/bin/env python3
"""المرحلة 86 (2.19.17): دفعة النسخ الاحتياطي 1 و2."""
import json, os, pathlib, re, subprocess, sys, zipfile
import xml.etree.ElementTree as ET
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
XLSX_JS = (ROOT / "xlsx.js").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
LOCK = (ROOT / "package-lock.json").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

VERSION = PACKAGE["version"]
check("current version consistent across surfaces",
      LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT
      and "## إصلاحات 2.19.17" in REPORT)
check("simplified restore audit wired, no trace table logic",
      "function plantRestoreAuditInSnapshot" in JS
      and "function completeRestoreLog" in JS
      and JS.count("plantRestoreAuditInSnapshot(") >= 3
      and JS.count("completeRestoreLog(") >= 4
      and "CREATE TABLE IF NOT EXISTS restore_trace" not in JS
      and "FROM restore_trace" not in JS
      and "restoreTraceMatchesMarker" not in JS
      and "discardPendingRestoreTraces" not in JS)
restore_handler = JS.split("ipcMain.handle('backup:restore'")[1]
check("no pre-replacement backup_restore audit in current db",
      "logAudit(" not in restore_handler.split("closeDatabase()")[0]
      and restore_handler.index("plantRestoreAuditInSnapshot(")
      < restore_handler.index("fs.renameSync(restoreTmpPath"))
check("marker carries log line until completion",
      "logLine: restoreLogLine(operation)" in JS
      and "العلامة تبقى حتى إكمال سطر السجل" in JS
      and "العلامة تبقى حتى يكمل المستدعي" in JS)
check("pre-restore pruned at safety creation protecting current",
      "prunePreRestoreBackups(dir, safetyPath)" in JS
      and "prunePreRestoreBackups(dir)" in JS)
check("no-owner backup not counted",
      "function backupHasActiveOwner" in JS
      and "hasActiveOwner: backupHasActiveOwner" in JS
      and "f.hasActiveOwner !== false" in HTML)
check("excel control-char sanitization in escapeXmlText",
      r"[\u0000-\u0008\u000B\u000C\u000E-\u001F" in XLSX_JS
      and "escapeXmlText(value)" in XLSX_JS
      and "escapeXmlAttr(sheet.name" in XLSX_JS)
check("local times in dialog and list",
      "formatLocalDateTimeValue(info.latestActivityAt)" in JS
      and "formatLocalDateTime(file.modifiedAt)" in HTML
      and "file.modifiedAt ||" not in HTML)
check("restore dialog defaultPath backups folder",
      "defaultPath: backupsDir()" in JS
      and "defaultPath: backupDir" in JS)
check("open backups folder button/channel/preload",
      'id="openBackupsFolderBtn"' in HTML
      and "فتح مجلد النسخ" in HTML
      and "doOpenBackupsFolder" in HTML
      and "backup:openFolder" in JS
      and "shell.openPath(dir)" in JS
      and "openBackupsFolder" in PRELOAD
      and "backup:openFolder" in PRELOAD)
check("guide explains pre-restore return path",
      "pre-restore" in GUIDE
      and "آخر 3" in GUIDE
      and "نفس حوار" in GUIDE
      and "فتح مجلد النسخ" in GUIDE)
check("no per-row restore button",
      "restoreRowBtn" not in HTML and "استعادة هذه النسخة</button>" not in HTML)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase86_backup_batch12_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase86 node battery passes", result.returncode == 0)

# فك XLSX المصدَّر بحرف تحكم: XML سليم قابل للتحليل وبلا الحرف.
match = re.search(r"XLSX_PATH=(.+)", result.stdout)
xlsx_path = match.group(1).strip() if match else ""
xml_ok = False
no_control = False
cell_text = ""
try:
    with zipfile.ZipFile(xlsx_path) as archive:
        sheet_name = [n for n in archive.namelist()
                      if n.startswith("xl/worksheets/")][0]
        sheet_xml = archive.read(sheet_name).decode("utf-8")
        workbook_xml = archive.read("xl/workbook.xml").decode("utf-8")
    ET.fromstring(sheet_xml)
    ET.fromstring(workbook_xml)
    xml_ok = True
    no_control = not re.search(
        r"[\x00-\x08\x0b\x0c\x0e-\x1f]", sheet_xml + workbook_xml)
    cell_text = sheet_xml
except Exception as error:  # noqa: BLE001
    cell_text = str(error)
check("exported xlsx unzips with valid XML", xml_ok, cell_text[:200])
check("exported xlsx xml has no control chars", no_control)
check("exported xlsx keeps cleaned medicine text",
      "دواءمهم" in cell_text and "عميل" in cell_text, cell_text[:200])
try:
    import openpyxl
    if not xlsx_path or not pathlib.Path(xlsx_path).exists():
        raise ImportError("no xlsx produced")
    workbook = openpyxl.load_workbook(xlsx_path)
    value = workbook.active["A1"].value
    check("openpyxl opens exported xlsx cleaned",
          value == "دواءمهم\tسطر\nجديد", repr(value))
except ImportError:
    print("openpyxl unavailable; zip/XML checks above stand")

print(f"phase86: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
