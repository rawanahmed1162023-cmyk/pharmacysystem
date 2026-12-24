/*
 * NOTE: no 'use strict' here on purpose — the extracted production
 * functions are eval'd into this scope, like phase18.
 *
 * Phase 19 runtime — duplicate-customer guard (v2.2.1)
 *
 * Extracts the REAL normalizePhoneForCompare /
 * normalizeCustomerNameForCompare / findDuplicateCustomer functions
 * from index.js and runs them against a real better-sqlite3
 * in-memory database with the real customers schema and fixture
 * rows, asserting the owner's rule: the same customer must not be
 * registered twice with the same data.
 *
 * Output: one "PASS <name>" / "FAIL <name>" line per check.
 * Exit code 0 only when every check passed.
 */

const fs = require('fs');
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

// The extracted findDuplicateCustomer references the module-scope
// `db` of index.js; provide a real one here.
const Database = require('better-sqlite3');
const db = new Database(':memory:');
db.exec(`
  CREATE TABLE customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    created_by INTEGER,
    phone_normalized TEXT
  );
`);

eval(extractFunction(INDEX_JS, 'normalizePhoneForCompare'));
eval(extractFunction(INDEX_JS, 'normalizeCustomerNameForCompare'));
eval(extractFunction(INDEX_JS, 'findDuplicateCustomer'));

// v2.6.0 (س-ب12): app writes stamp phone_normalized (and the
// startup backfill covers legacy rows), so rows simulated here
// must carry it too — the guard now prefilters on that column.
const addStatement = db.prepare(
  'INSERT INTO customers (name, phone, phone_normalized) VALUES (?, ?, ?)'
);
const add = {
  run(name, phone) {
    return addStatement.run(
      name, phone, normalizePhoneForCompare(phone) || null
    );
  }
};
const ahmed = add.run('أحمد محمد', '01012345678').lastInsertRowid;
add.run('سارة علي', null);                       // no phone at all
add.run('محمود حسن', '01198765432');

check('exact same phone is a duplicate',
  findDuplicateCustomer('أحمد محمد', '01012345678', null) !== null);
check('same phone in +20 format is a duplicate',
  findDuplicateCustomer('اسم تاني', '+20 101 234 5678', null) !== null);
check('same phone in 0020 format is a duplicate',
  findDuplicateCustomer('اسم تاني', '00201012345678', null) !== null);
check('same phone without the leading zero is a duplicate',
  findDuplicateCustomer('اسم تاني', '1012345678', null) !== null);
check('same phone with dashes is a duplicate',
  findDuplicateCustomer('اسم تاني', '0101-234-5678', null) !== null);
check('different name but same phone is a duplicate (phone rule)',
  findDuplicateCustomer('شخص مختلف', '01012345678', null) !== null);
const differentPhoneWarning =
  findDuplicateCustomer('احمد محمد', '01255554444', null);
check('same full name with a different phone warns',
  !!differentPhoneWarning &&
  differentPhoneWarning.namesakeWarning === true &&
  differentPhoneWarning.id === Number(ahmed));
findDuplicateCustomer.allowNamesake = true;
check('confirmed genuine namesake with different phone passes',
  findDuplicateCustomer('أحمد محمد', '01255554444', null) === null);
check('confirmation never overrides the same phone',
  findDuplicateCustomer('أحمد محمد', '01012345678', null) !== null);
findDuplicateCustomer.allowNamesake = false;
check('same name with no phone on both sides is a duplicate',
  findDuplicateCustomer('سارة علي', '', null) !== null);
const phonelessNewWarning =
  findDuplicateCustomer('أحمد محمد', '', null);
check('same name, existing has a phone, new one has none: warns',
  !!phonelessNewWarning &&
  phonelessNewWarning.namesakeWarning === true);
check('same name with extra spaces still matches (no-phone case)',
  findDuplicateCustomer('  سارة   علي ', null, null) !== null);
check('updating the customer himself is not a duplicate',
  findDuplicateCustomer('أحمد محمد', '01012345678', ahmed) === null);
check('updating another customer onto a taken phone is a duplicate',
  findDuplicateCustomer('محمود حسن', '01012345678', 3) !== null);
check('a brand-new customer passes clean',
  findDuplicateCustomer('عميل جديد', '01500001111', null) === null);

db.close();
process.exit(failures === 0 ? 0 : 1);
