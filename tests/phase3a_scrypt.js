#!/usr/bin/env node
// -*- coding: utf-8 -*-
/**
 * Phase 3A — scrypt password hashing test (real Node execution)
 * =============================================================
 *
 * Extracts the ACTUAL `hashPassword` / `verifyPassword` function
 * sources from ../index.js (brace-balanced extraction, no re-typing)
 * and runs them with Node's built-in crypto, exactly as the main
 * process does. No Electron and no external packages are involved:
 * the two functions only depend on `crypto`.
 *
 * Modes:
 *   node tests/phase3a_scrypt.js
 *       Runs the assertion battery and prints
 *       "SAMPLE_HASH=<hash>" for the fixed password
 *       "pharmacy-test-123" so the Python battery can cross-verify
 *       the same stored value with hashlib.scrypt.
 *   node tests/phase3a_scrypt.js verify <stored> <password>
 *       Prints "true"/"false" — used by the Python battery to verify
 *       hashes produced by Python's hashlib.scrypt (cross-check in
 *       the other direction).
 *
 * Exit code 0 = every check passed, 1 = at least one check failed.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const INDEX_JS = fs.readFileSync(
  path.join(__dirname, '..', 'index.js'),
  'utf8'
);

function extractFunction(src, name) {
  const start = src.indexOf('function ' + name);
  if (start === -1) {
    throw new Error('function not found in index.js: ' + name);
  }
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}') {
      depth--;
      if (depth === 0) {
        return src.slice(start, i + 1);
      }
    }
  }
  throw new Error('unbalanced braces for function: ' + name);
}

const factory = new Function(
  'crypto',
  'const SCRYPT_N = 16384; const SCRYPT_R = 8; ' +
    'const SCRYPT_P = 1;\n' +
  extractFunction(INDEX_JS, 'hashPassword') +
    '\n' +
    extractFunction(INDEX_JS, 'verifyPassword') +
    '\nreturn { hashPassword, verifyPassword };'
);

const { hashPassword, verifyPassword } = factory(crypto);

if (process.argv[2] === 'verify') {
  const stored = process.argv[3];
  const password = process.argv[4];
  console.log(verifyPassword(password, stored) ? 'true' : 'false');
  process.exit(0);
}

let passed = 0;
let failed = 0;

function check(name, condition) {
  if (condition) {
    passed++;
    console.log('  PASS  ' + name);
  } else {
    failed++;
    console.log('  FAIL  ' + name);
  }
}

const FORMAT = /^scrypt:16384:8:1:[0-9a-f]{32}:[0-9a-f]{128}$/;

const hash1 = hashPassword('pharmacy-test-123');
check(
  'hash format is scrypt:N:r:p:<salt hex>:<hash hex>',
  FORMAT.test(hash1)
);
check(
  'verify accepts the correct password',
  verifyPassword('pharmacy-test-123', hash1) === true
);
check(
  'verify rejects a wrong password',
  verifyPassword('pharmacy-test-124', hash1) === false
);
check(
  'verify rejects an empty password',
  verifyPassword('', hash1) === false
);

const hash2 = hashPassword('pharmacy-test-123');
check(
  'two hashes of the same password differ (random per-user salt)',
  hash1 !== hash2
);
check(
  'the second salted hash verifies too',
  verifyPassword('pharmacy-test-123', hash2) === true
);

const tampered =
  hash1.slice(0, -1) + (hash1.endsWith('0') ? '1' : '0');
check(
  'verify rejects a tampered hash',
  verifyPassword('pharmacy-test-123', tampered) === false
);
check(
  'verify rejects malformed stored values',
  verifyPassword('x', '') === false &&
    verifyPassword('x', 'not-a-hash') === false &&
    verifyPassword('x', 'scrypt:zz:yy') === false &&
    verifyPassword('x', null) === false &&
    verifyPassword('x', undefined) === false
);

console.log('SAMPLE_HASH=' + hash1);
console.log(
  `TOTAL: ${passed + failed} checks — ${passed} passed, ${failed} failed`
);
process.exit(failed === 0 ? 0 : 1);
