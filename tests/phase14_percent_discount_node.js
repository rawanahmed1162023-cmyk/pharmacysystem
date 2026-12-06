#!/usr/bin/env node
// -*- coding: utf-8 -*-
/*
Phase 14 — Real Node helper for the percent-discount battery
================================================================

Extracts percentDiscountCents VERBATIM from index.html (brace-
matched, no re-implementation), evaluates it, and runs the case
table supplied by the Python battery as JSON in argv[2]:
[[subtotalCents, pctHundredths], ...]. Prints one line:
RESULT_JSON {"count": N, "results": [...]} for the battery to
compare against Fraction-exact expectations.

The function is pure (Math only), so no Electron/database stubs
are needed.
*/
'use strict';

const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');

function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) {
    throw new Error('function not found in index.html: ' + name);
  }
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') {
      depth++;
    } else if (src[i] === '}') {
      depth--;
      if (depth === 0) {
        return src.slice(start, i + 1);
      }
    }
  }
  throw new Error('unterminated function: ' + name);
}

const fnSource = extractFunction(html, 'percentDiscountCents');
// eslint-disable-next-line no-eval
const percentDiscountCents = eval('(' + fnSource + ')');

const cases = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const results = cases.map(
  ([subtotalCents, pctHundredths]) =>
    percentDiscountCents(subtotalCents, pctHundredths)
);

console.log(
  'RESULT_JSON ' +
    JSON.stringify({ count: cases.length, results })
);
