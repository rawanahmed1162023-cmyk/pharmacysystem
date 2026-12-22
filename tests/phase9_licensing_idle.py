#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 9 — Licensing (anti-copy) + idle auto-lock battery (v1.3.0)
================================================================

Covers:

  1. The production Ed25519 verification logic, extracted verbatim
     from index.js (normalizeMachineCode + verifyLicenseKey) and
     executed in Node against a THROWAWAY test keypair (the
     production private key is never used or needed):
       - a correctly signed key for this machine is accepted
         (perpetual and time-limited);
       - a key for a different machine is rejected ('machine');
       - a tampered payload and a key signed by another key are
         rejected ('signature');
       - an expired key is rejected ('expired');
       - malformed keys are rejected ('format');
       - machine-code normalisation makes dashed/undashed and
         lower-case forms equivalent.
     The embedded production public key is also asserted to be
     exactly the v1.3.0 production key and to parse as Ed25519.

  2. The seller generator tool end-to-end with the same throwaway
     keypair: it issues keys the production verifier accepts
     (perpetual + 30-day), normalises a dashed machine code, and
     fails with a clear error when the private key file is absent.

  3. Static wiring: the license gate is the first statement of
     auth:login and auth:setupOwner; auth:status reports
     `licensed`; license:getStatus / license:activate exist,
     activation is audited by customer name only (never the key),
     and license_key is NOT in the settings:update whitelist.
     Preload exposes both channels; the activation screen, the
     machine-code field and the activation flow exist in the UI;
     getMachineCode uses the registry/MAC/hostname/CPU factors.

  4. Idle auto-lock statics: IDLE_LOCK_MS is exactly two hours,
     the five activity events reset it, it starts on login and
     stops on logout, and the auto-logout message is the agreed
     Arabic text.

  5. Repository hygiene: no "PRIVATE KEY" material anywhere in
     the repo (this battery file itself excluded — it names the
     pattern it searches for), no *.pem file in the repo, and
     the generator folder ignores *.pem.

Run:  python3 tests/phase9_licensing_idle.py
Exit code 0 = every check passed, 1 = at least one failure.
"""

import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE / "mega"))

from harness import Checks  # noqa: E402

INDEX_JS = (ROOT / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD_JS = (ROOT / "preload.js").read_text(encoding="utf-8")
USER_GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER_GUIDE = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
GENERATOR = (
    ROOT / "tools" / "license-generator" / "generate-license.js"
).read_text(encoding="utf-8")

checks = Checks("phase9_licensing_idle")

PRODUCTION_PUBLIC_KEY = (
    "-----BEGIN PUBLIC KEY-----\n"
    "MCowBQYDK2VwAyEADhbSm61wr1XGvLzo4+DIEoA3LCpgRPHpeq39I/g4z6M=\n"
    "-----END PUBLIC KEY-----"
)


def handler_block(source, channel):
    start = source.index(f"ipcMain.handle('{channel}'")
    nxt = source.find("ipcMain.handle('", start + 10)
    return source[start:nxt if nxt != -1 else len(source)]


def run_node(script):
    with tempfile.NamedTemporaryFile(
        "w", suffix=".js", delete=False, encoding="utf-8"
    ) as handle:
        handle.write(script)
        path = handle.name
    try:
        proc = subprocess.run(
            ["node", path], capture_output=True, text=True, timeout=60
        )
        return proc
    finally:
        os.unlink(path)


# ---------------------------------------------------------------------------
# 1. Production verification logic under a throwaway keypair
# ---------------------------------------------------------------------------

print("== L1) Extracted production verifier vs throwaway keypair ==")

region_start = INDEX_JS.index("function normalizeMachineCode")
region_end = INDEX_JS.index("function readStoredLicenseKey")
# verifyLicenseKey يستدعي effectiveNowMs (أرضية الساعة) عند فحص
# الانتهاء، وهي خارج شريحة المدقق؛ تُستخرج حرفيًا معه حتى تعمل
# فحوص المفاتيح المؤقتة/المنتهية فعليًا لا تنهار بـReferenceError.
clock_start = INDEX_JS.index("function effectiveNowMs")
clock_end = INDEX_JS.index("function readLoginLock")
verifier_region = (
    INDEX_JS[clock_start:clock_end]
    + INDEX_JS[region_start:region_end]
)
checks.check(
    "verifier region contains verifyLicenseKey + effectiveNowMs",
    "function verifyLicenseKey" in verifier_region
    and "function effectiveNowMs" in verifier_region,
)
# effectiveNowMs يقرأ/يكتب clock_floor_ms عبر db؛ بديل ذاكري بنفس
# واجهة better-sqlite3 (prepare/get/run) حتى يعمل كود الإنتاج كما هو.
DB_STUB = """
let clockFloorValue = null;
const db = {
  prepare(sql) {
    return {
      get() {
        return clockFloorValue === null
          ? undefined : { value: clockFloorValue };
      },
      run(value) { clockFloorValue = String(value); }
    };
  }
};
"""

pem_match = re.search(
    r"const LICENSE_PUBLIC_KEY_PEM = `([^`]*)`;", INDEX_JS
)
checks.check("embedded public key constant found", pem_match is not None)
embedded_pem = pem_match.group(1) if pem_match else ""
checks.eq(
    "embedded public key is the v1.3.0 production key",
    embedded_pem,
    PRODUCTION_PUBLIC_KEY,
)

driver = (
    "const crypto = require('crypto');\n"
    + DB_STUB
    + verifier_region
    + r"""
const pair = crypto.generateKeyPairSync('ed25519');
const pubPem = pair.publicKey.export({ type: 'spki', format: 'pem' });
const other = crypto.generateKeyPairSync('ed25519');

function makeKey(payload, priv) {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8')
    .toString('base64url');
  const sig = crypto.sign(
    null, Buffer.from(b64, 'utf8'), priv || pair.privateKey
  );
  return b64 + '.' + sig.toString('base64url');
}

const MACHINE_FORMATTED = '01234-56789-ABCDE-F0123';
const MACHINE_RAW = '0123456789ABCDEF0123';
const base = {
  v: 1,
  machine: MACHINE_RAW,
  name: 'صيدلية الاختبار',
  issuedAt: new Date().toISOString(),
  expiresAt: null
};

const out = {};

out.validPerpetual = verifyLicenseKey(
  makeKey(base), MACHINE_FORMATTED, pubPem
);
out.validDashedPayload = verifyLicenseKey(
  makeKey({ ...base, machine: MACHINE_FORMATTED }),
  MACHINE_RAW.toLowerCase(),
  pubPem
);
out.validTimed = verifyLicenseKey(
  makeKey({
    ...base,
    expiresAt: new Date(Date.now() + 30 * 86400000).toISOString()
  }),
  MACHINE_FORMATTED,
  pubPem
);
out.wrongMachine = verifyLicenseKey(
  makeKey({ ...base, machine: '99998888777766665555' }),
  MACHINE_FORMATTED,
  pubPem
);

// Tamper: re-encode a changed payload, keep the old signature.
const good = makeKey(base);
const [goodPayload, goodSig] = good.split('.');
const tamperedPayload = Buffer.from(
  JSON.stringify({ ...base, name: 'اسم مزوّر' }), 'utf8'
).toString('base64url');
out.tampered = verifyLicenseKey(
  tamperedPayload + '.' + goodSig, MACHINE_FORMATTED, pubPem
);

out.wrongSigner = verifyLicenseKey(
  makeKey(base, other.privateKey), MACHINE_FORMATTED, pubPem
);
out.expired = verifyLicenseKey(
  makeKey({ ...base, expiresAt: '2020-01-01T00:00:00.000Z' }),
  MACHINE_FORMATTED,
  pubPem
);
// Clock floor: a key expiring tomorrow must read 'expired' once
// the stored floor is 2 days ahead (device clock turned back) —
// proves effectiveNowMs is really wired into the verifier.
clockFloorValue = String(Date.now() + 2 * 86400000);
out.clockFloorExpired = verifyLicenseKey(
  makeKey({
    ...base,
    expiresAt: new Date(Date.now() + 86400000).toISOString()
  }),
  MACHINE_FORMATTED,
  pubPem
);
clockFloorValue = null;
out.empty = verifyLicenseKey('', MACHINE_FORMATTED, pubPem);
out.noDot = verifyLicenseKey('abcdef', MACHINE_FORMATTED, pubPem);
out.threeParts = verifyLicenseKey('a.b.c', MACHINE_FORMATTED, pubPem);
out.notJson = verifyLicenseKey(
  Buffer.from('not json', 'utf8').toString('base64url') + '.' + goodSig,
  MACHINE_FORMATTED,
  pubPem
);
out.wrongVersion = verifyLicenseKey(
  makeKey({ ...base, v: 2 }), MACHINE_FORMATTED, pubPem
);

try {
  const prodKey = crypto.createPublicKey(
    process.env.PROD_PEM.replace(/\\n/g, '\n')
  );
  out.prodKeyType = prodKey.asymmetricKeyType;
} catch (error) {
  out.prodKeyType = 'ERROR: ' + error.message;
}

console.log(JSON.stringify(out));
"""
)

env = dict(os.environ)
env["PROD_PEM"] = embedded_pem.replace("\n", "\\n")
proc = subprocess.run(
    ["node", "-e", driver],
    capture_output=True, text=True, timeout=60, env=env,
)
checks.eq("verifier driver exits cleanly", proc.returncode, 0)
results = {}
if proc.returncode == 0:
    results = json.loads(proc.stdout.strip().splitlines()[-1])

checks.check(
    "valid perpetual key accepted",
    results.get("validPerpetual", {}).get("valid") is True,
)
checks.eq(
    "valid key returns the customer name",
    results.get("validPerpetual", {}).get("payload", {}).get("name"),
    "صيدلية الاختبار",
)
checks.check(
    "dashed payload machine == raw machine (normalisation)",
    results.get("validDashedPayload", {}).get("valid") is True,
)
checks.check(
    "valid time-limited key accepted",
    results.get("validTimed", {}).get("valid") is True,
)
checks.eq(
    "different machine rejected as 'machine'",
    results.get("wrongMachine", {}).get("reason"),
    "machine",
)
checks.eq(
    "tampered payload rejected as 'signature'",
    results.get("tampered", {}).get("reason"),
    "signature",
)
checks.eq(
    "foreign signer rejected as 'signature'",
    results.get("wrongSigner", {}).get("reason"),
    "signature",
)
checks.eq(
    "expired key rejected as 'expired'",
    results.get("expired", {}).get("reason"),
    "expired",
)
for label, key in [
    ("empty key", "empty"),
    ("key without separator", "noDot"),
    ("key with three parts", "threeParts"),
    ("non-JSON payload", "notJson"),
    ("payload version 2", "wrongVersion"),
]:
    checks.eq(
        f"{label} rejected as 'format'",
        results.get(key, {}).get("reason"),
        "format",
    )
checks.eq(
    "clock floor makes a tomorrow-expiring key 'expired'",
    results.get("clockFloorExpired", {}).get("reason"),
    "expired",
)
checks.eq(
    "embedded production public key parses as Ed25519",
    results.get("prodKeyType"),
    "ed25519",
)

# ---------------------------------------------------------------------------
# 2. Seller generator end-to-end (throwaway keypair, outside the repo)
# ---------------------------------------------------------------------------

print("== L2) Seller generator tool end-to-end ==")

with tempfile.TemporaryDirectory() as tmp:
    keygen = run_node(
        "const c = require('crypto');\n"
        "const fs = require('fs');\n"
        "const k = c.generateKeyPairSync('ed25519');\n"
        f"fs.writeFileSync({json.dumps(tmp + '/private-key.pem')}, "
        "k.privateKey.export({ type: 'pkcs8', format: 'pem' }));\n"
        f"fs.writeFileSync({json.dumps(tmp + '/public.pem')}, "
        "k.publicKey.export({ type: 'spki', format: 'pem' }));\n"
    )
    checks.eq("throwaway keypair generated", keygen.returncode, 0)

    gen_env = dict(os.environ)
    gen_env["LICENSE_PRIVATE_KEY_PATH"] = tmp + "/private-key.pem"
    generator_path = str(
        ROOT / "tools" / "license-generator" / "generate-license.js"
    )

    def run_generator(*args, env_override=None):
        return subprocess.run(
            ["node", generator_path, *args],
            capture_output=True, text=True, timeout=60,
            env=env_override if env_override is not None else gen_env,
        )

    issued = run_generator("01234-56789-ABCDE-F0123", "عميل تجريبي")
    checks.eq("generator issues a perpetual key", issued.returncode, 0)
    issued_key = issued.stdout.strip()

    issued_timed = run_generator(
        "01234-56789-ABCDE-F0123", "عميل تجريبي", "30"
    )
    checks.eq("generator issues a 30-day key", issued_timed.returncode, 0)
    timed_key = issued_timed.stdout.strip()

    public_pem = Path(tmp, "public.pem").read_text(encoding="utf-8")
    verify_driver = (
        "const crypto = require('crypto');\n"
        + DB_STUB
        + verifier_region
        + "\nconst pub = process.env.PUB_PEM.replace(/\\\\n/g, '\\n');\n"
        + "const a = verifyLicenseKey(process.env.KEY_A, "
          "'01234-56789-ABCDE-F0123', pub);\n"
        + "const b = verifyLicenseKey(process.env.KEY_B, "
          "'01234-56789-ABCDE-F0123', pub);\n"
        + "console.log(JSON.stringify({\n"
        + "  aValid: a.valid, aName: a.payload && a.payload.name,\n"
        + "  aMachine: a.payload && a.payload.machine,\n"
        + "  aExpires: a.payload && a.payload.expiresAt,\n"
        + "  bValid: b.valid,\n"
        + "  bExpires: b.payload && b.payload.expiresAt\n"
        + "}));\n"
    )
    verify_env = dict(os.environ)
    verify_env["PUB_PEM"] = public_pem.replace("\n", "\\n")
    verify_env["KEY_A"] = issued_key
    verify_env["KEY_B"] = timed_key
    verified = subprocess.run(
        ["node", "-e", verify_driver],
        capture_output=True, text=True, timeout=60, env=verify_env,
    )
    checks.eq("generator output verification runs", verified.returncode, 0)
    v = {}
    if verified.returncode == 0:
        v = json.loads(verified.stdout.strip().splitlines()[-1])
    checks.check(
        "generated perpetual key verifies with production logic",
        v.get("aValid") is True,
    )
    checks.eq(
        "generated key carries the customer name",
        v.get("aName"),
        "عميل تجريبي",
    )
    checks.eq(
        "generated key machine is normalised (no dashes)",
        v.get("aMachine"),
        "0123456789ABCDEF0123",
    )
    checks.check(
        "perpetual key has no expiry",
        v.get("aExpires") is None,
    )
    checks.check(
        "generated 30-day key verifies and carries an expiry",
        v.get("bValid") is True and bool(v.get("bExpires")),
    )

    missing_env = dict(os.environ)
    missing_env["LICENSE_PRIVATE_KEY_PATH"] = tmp + "/does-not-exist.pem"
    refused = run_generator(
        "01234-56789-ABCDE-F0123", "عميل تجريبي",
        env_override=missing_env,
    )
    checks.check(
        "generator refuses without a private key file",
        refused.returncode != 0
        and "المفتاح الخاص غير موجود" in (refused.stderr + refused.stdout),
    )

# ---------------------------------------------------------------------------
# 3. Static wiring: gate, channels, storage, UI
# ---------------------------------------------------------------------------

print("== L3) Static wiring: gate, channels, storage, UI ==")

login_block = handler_block(INDEX_JS, "auth:login")
setup_block = handler_block(INDEX_JS, "auth:setupOwner")
status_block = handler_block(INDEX_JS, "auth:status")
activate_block = handler_block(INDEX_JS, "license:activate")

checks.check(
    "auth:login is gated by the license status check",
    # v2.6.0 (و-م11): login reads computeLicenseStatus() and
    # refuses every state except licensed or authentic-expired
    # (the latter enters read-only mode) — the hard
    # requireValidLicense gate remains on setupOwner only.
    "computeLicenseStatus()" in login_block
    and "loginLicenseStatus.reason !== 'expired'" in login_block,
)
checks.check(
    "license gate runs before the user lookup in auth:login",
    login_block.index("computeLicenseStatus()")
    < login_block.index("SELECT * FROM users WHERE username = ?"),
)
checks.check(
    "auth:setupOwner is gated by requireValidLicense",
    "requireValidLicense();" in setup_block,
)
checks.check(
    "license gate runs before the users count in auth:setupOwner",
    setup_block.index("requireValidLicense();")
    < setup_block.index("SELECT COUNT(*) AS count FROM users"),
)
checks.check(
    "auth:status reports licensed",
    # v2.6.0 (و-م11): the status is computed once into a local
    # and both the flag and the full status object are
    # reported (the UI needs the expired reason).
    "const licenseStatus = computeLicenseStatus();" in status_block
    and "licensed: licenseStatus.licensed" in status_block
    and "license: licenseStatus" in status_block,
)
checks.check(
    "license:getStatus handler exists",
    "ipcMain.handle('license:getStatus'" in INDEX_JS,
)
checks.check(
    "activation is audited as license_activate",
    "'license_activate'" in activate_block,
)
checks.check(
    "activation audit names the customer, never the key",
    "result.payload.name" in activate_block
    and "data.key" not in activate_block.split("logAudit")[1],
)
checks.check(
    "license stored under the license_key settings key",
    "LICENSE_SETTING_KEY = 'license_key'" in INDEX_JS
    and "LICENSE_SETTING_KEY, key" in activate_block,
)

settings_keys_match = re.search(
    r"const SETTINGS_KEYS = \[(.*?)\];", INDEX_JS, re.S
)
checks.check(
    "license_key is NOT in the settings:update whitelist",
    settings_keys_match is not None
    and "license_key" not in settings_keys_match.group(1),
)
checks.check(
    "machine code uses the Windows MachineGuid factor",
    "MachineGuid" in INDEX_JS and "execFileSync" in INDEX_JS,
)
checks.check(
    "machine code uses hostname/MAC/CPU factors + SHA-256",
    "os.hostname()" in INDEX_JS
    and "os.networkInterfaces()" in INDEX_JS
    and "os.cpus()" in INDEX_JS
    and "createHash('sha256')" in INDEX_JS,
)
checks.check(
    "preload exposes getLicenseStatus",
    "getLicenseStatus" in PRELOAD_JS
    and "license:getStatus" in PRELOAD_JS,
)
checks.check(
    "preload exposes activateLicense",
    "activateLicense" in PRELOAD_JS
    and "license:activate" in PRELOAD_JS,
)
checks.check(
    "activation screen exists in the UI",
    'id="activationScreen"' in INDEX_HTML
    and 'id="machineCodeText"' in INDEX_HTML
    and 'id="licenseKeyInput"' in INDEX_HTML
    and 'id="activateLicenseBtn"' in INDEX_HTML,
)
checks.check(
    "activation screen is part of the navigation sections",
    "'activationScreen'" in INDEX_HTML,
)
checks.check(
    "initAuth asks the license status before the auth status",
    INDEX_HTML.index("api.getLicenseStatus()")
    < INDEX_HTML.index("const status = await api.getAuthStatus();"),
)
checks.check(
    "activation success re-runs initAuth",
    "await initAuth();" in INDEX_HTML,
)

# ---------------------------------------------------------------------------
# 4. Idle auto-lock statics
# ---------------------------------------------------------------------------

print("== L4) Idle auto-lock statics ==")

checks.check(
    "IDLE_LOCK_MS is exactly two hours",
    "const IDLE_LOCK_MS = 2 * 60 * 60 * 1000;" in INDEX_HTML,
)
for event_name in ["mousedown", "keydown", "click", "touchstart", "wheel"]:
    checks.check(
        f"activity event '{event_name}' resets the idle timer",
        f"'{event_name}'" in INDEX_HTML
        and "resetIdleTimer" in INDEX_HTML,
    )
checks.check(
    "idle watcher starts on login",
    "startIdleWatcher();" in INDEX_HTML,
)
logout_block_start = INDEX_HTML.index("async function doLogout()")
logout_block = INDEX_HTML[
    logout_block_start:logout_block_start + 400
]
checks.check(
    "idle watcher stops on logout",
    "stopIdleWatcher();" in logout_block,
)
checks.check(
    "idle timeout goes through doLogout with the agreed message",
    "تم تسجيل الخروج تلقائيًا بعد ساعتين دون نشاط" in INDEX_HTML
    and "await doLogout();" in INDEX_HTML,
)
checks.check(
    "idle timer only runs with a live session",
    "if (!currentUserInfo)" in INDEX_HTML,
)

# ---------------------------------------------------------------------------
# 5. Repository hygiene + docs
# ---------------------------------------------------------------------------

print("== L5) Repository hygiene + docs ==")

secret_hits = []
for path in ROOT.rglob("*"):
    if not path.is_file():
        continue
    rel = path.relative_to(ROOT)
    if rel.parts[0] in (".git", "node_modules"):
        continue
    if "__pycache__" in rel.parts:
        continue
    if path == Path(__file__).resolve():
        continue  # this battery names the pattern it searches for
    if path.suffix.lower() not in (
        ".js", ".html", ".json", ".md", ".py", ".txt",
    ):
        continue
    try:
        text = path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        continue
    if "PRIVATE KEY" in text or "BEGIN PRIVATE" in text:
        secret_hits.append(str(rel))

checks.eq(
    "no private-key material anywhere in the repo",
    secret_hits,
    [],
)
pem_files = [
    str(p.relative_to(ROOT))
    for p in ROOT.rglob("*.pem")
    if ".git" not in p.parts and "node_modules" not in p.parts
]
checks.eq("no .pem files in the repo", pem_files, [])
tool_gitignore = (
    ROOT / "tools" / "license-generator" / ".gitignore"
).read_text(encoding="utf-8")
checks.check(
    "generator folder git-ignores *.pem",
    "*.pem" in tool_gitignore,
)
checks.check(
    "generator reads the private key from outside the repo",
    "LICENSE_PRIVATE_KEY_PATH" in GENERATOR
    and "private-key.pem" in GENERATOR,
)
checks.check(
    "USER_GUIDE documents activation for the buyer",
    "## تفعيل البرنامج" in USER_GUIDE,
)
checks.check(
    "SELLER_GUIDE documents selling + activation + key safety",
    "generate-license" in SELLER_GUIDE
    and "المفتاح الخاص" in SELLER_GUIDE,
)

sys.exit(checks.finish())
