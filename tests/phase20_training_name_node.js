/*
 * NOTE: no 'use strict' here on purpose — the extracted production
 * function is eval'd into this scope, like phase18/19.
 *
 * Phase 20 runtime — training mode carries the real pharmacy name
 * (v2.2.3). Extracts the REAL syncTrainingPharmacyName from
 * index.js and runs it against a real better-sqlite3 in-memory
 * database with the real settings schema, with the sidecar file
 * in a temp directory.
 *
 * Output: one "PASS <name>" / "FAIL <name>" line per check.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');

let failures = 0;
function check(name, ok) {
  if (ok) console.log('PASS ' + name);
  else { failures += 1; console.log('FAIL ' + name); }
}

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('function not found: ' + name);
  let depth = 0;
  let end = -1;
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  if (end < 0) throw new Error('unterminated function: ' + name);
  return source.slice(start, end);
}

const Database = require('better-sqlite3');
const db = new Database(':memory:');
db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
  .run('pharmacy_name', 'صيدلية النور — وضع التدريب');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase20-'));
let TRAINING_MODE = true;
let TRAINING_NAME_PATH = path.join(tmpDir, 'training-pharmacy-name.txt');

eval(extractFunction(INDEX_JS, 'syncTrainingPharmacyName'));

const currentName = () => (db.prepare(
  "SELECT value FROM settings WHERE key = 'pharmacy_name'"
).get() || {}).value;

// 1) No sidecar file at all: seed default stays, no crash.
syncTrainingPharmacyName();
check('missing sidecar keeps the seed name',
  currentName() === 'صيدلية النور — وضع التدريب');

// 2) Sidecar with the real name: training takes the real name.
fs.writeFileSync(TRAINING_NAME_PATH, 'صيدلية الشفاء — د. أحمد');
syncTrainingPharmacyName();
check('sidecar name replaces the seed name',
  currentName() === 'صيدلية الشفاء — د. أحمد');

// 3) Empty sidecar: previous name stays (no blanking).
fs.writeFileSync(TRAINING_NAME_PATH, '   ');
syncTrainingPharmacyName();
check('empty sidecar does not blank the name',
  currentName() === 'صيدلية الشفاء — د. أحمد');

// 4) Outside training mode the function is a no-op.
TRAINING_MODE = false;
fs.writeFileSync(TRAINING_NAME_PATH, 'اسم لا يجب أن يصل');
syncTrainingPharmacyName();
check('no-op outside training mode',
  currentName() === 'صيدلية الشفاء — د. أحمد');

db.close();
fs.rmSync(tmpDir, { recursive: true, force: true });
process.exit(failures === 0 ? 0 : 1);
