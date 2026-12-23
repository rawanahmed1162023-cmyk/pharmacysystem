#!/usr/bin/env python3
"""المرحلة 80 (2.19.11): سقف تاريخ الصلاحية 10 سنوات.

غلطة سنة (2082 بدل 2028) كانت تمر فتدفن التشغيلة في FEFO
وتسكت تنبيه القرب. السقف في المدققين من ثابت واحد.
"""
import json
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
LOCK = (ROOT / "package-lock.json").read_text(encoding="utf-8")

checks = failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


VERSION = PACKAGE["version"]
check("current version consistent across surfaces",
      LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT
      and "## إصلاحات 2.19.11" in REPORT)
check("single cap constant",
      JS.count("const MAX_EXPIRY_YEARS_AHEAD = 10;") == 1
      and JS.count("expiryYearTooFar(parts[0])") == 2)
check("arabic messages mention cap",
      JS.count("10 سنوات") >= 2
      and "10 سنوات من اليوم" in GUIDE)

node = r"""
const fs = require('fs');
const src = fs.readFileSync('index.js', 'utf8');
function extract(name) {
  const start = src.indexOf('function ' + name + '(');
  let depth = 0, seen = false;
  for (let i = start; i < src.length; i++) {
    if (src[i] === '{') { depth++; seen = true; }
    if (src[i] === '}') { depth--; if (seen && depth === 0)
      return src.slice(start, i + 1); }
  }
  throw new Error(name);
}
const constLine = src.match(/const MAX_EXPIRY_YEARS_AHEAD = \d+;/)[0];
eval(constLine + '\n' + extract('expiryYearTooFar') + '\n' +
  extract('isValidFutureExpiryDate') + '\n' +
  extract('parseStrictExpiryDate'));
const y = new Date().getFullYear();
const cases = [
  ['typo 2082 purchase rejected', isValidFutureExpiryDate('2082-01-01'), false],
  ['typo 2082 correction rejected', parseStrictExpiryDate('2082-01-01'), null],
  ['cap year accepted', isValidFutureExpiryDate((y+10)+'-12-31'), true],
  ['cap year correction accepted', parseStrictExpiryDate((y+10)+'-12-31'), (y+10)+'-12-31'],
  ['cap+1 rejected', isValidFutureExpiryDate((y+11)+'-01-01'), false],
  ['cap+1 correction rejected', parseStrictExpiryDate((y+11)+'-01-01'), null],
  ['near expiry accepted', isValidFutureExpiryDate((y+2)+'-06-15'), true],
  ['past correction still allowed', parseStrictExpiryDate('2020-01-01'), '2020-01-01'],
  ['past purchase rejected', isValidFutureExpiryDate('2020-01-01'), false],
  ['fake date rejected', isValidFutureExpiryDate((y+1)+'-02-30'), false],
];
let bad = 0;
for (const [name, got, want] of cases) {
  if (got !== want) { bad++; console.log('FAIL', name, got, want); }
}
console.log('phase80 node: ' + (cases.length-bad) + '/' + cases.length);
process.exit(bad ? 1 : 0);
"""
result = subprocess.run(["node", "-e", node], cwd=ROOT,
                        text=True, capture_output=True, timeout=60)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase80 node battery passes", result.returncode == 0)

print(f"phase80: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
