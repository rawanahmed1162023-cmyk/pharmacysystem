#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""تقريب مبلغ الخصم لأعلى إلى أقرب نصف جنيه دائمًا (2026-12-19).

فحوص ثابتة لربط الواجهة والخادم والدليل + استخراج دوال
الواجهة الحقيقية وتشغيلها + بطارية Node بالمعالجات الحقيقية:
نسبة عند سقف الوردية، مبلغ يدوي بلا استغلال تقريب، مرتجع،
آجل، تقسيم دفع، ربح، وتنبيه مالك فوق 25٪.
"""
import json
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
USER_GUIDE = (REPO / "USER_GUIDE.md").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + (" :: " + str(detail)[:220] if detail else ""))


check("server discount rounding helpers exist",
      "function roundedDiscountCents" in INDEX_JS
      and "function percentDiscountCents" in INDEX_JS)
check("renderer discount rounding helpers exist",
      "function roundedDiscountCents" in INDEX_HTML
      and "function percentDiscountCents" in INDEX_HTML)
check("payload carries discount type and original value",
      "...currentSaleDiscountInput()" in INDEX_HTML
      and "discountTypeInput = payload.discountType" in INDEX_JS
      and "discountValueInput = payload.discountValue" in INDEX_JS)
check("shift cap: whole percent checked pre-rounding, amount post-rounding",
      "discountPercentWhole > discountCapPercent" in INDEX_JS
      and "discountCents * 100 >" in INDEX_JS)
check("server refuses fractional discount percent",
      "discountTypeInput === 'percent'" in INDEX_JS
      and "!Number.isInteger(discountValueInput)" in INDEX_JS
      and "نسبة الخصم يجب أن تكون عددًا صحيحًا بدون كسور" in INDEX_JS)
check("renderer prevents and reports fractional discount percent",
      "function saleDiscountPercentError" in INDEX_HTML
      and "preventFractionTyping" in INDEX_HTML
      and "SALE_DISCOUNT_PERCENT_ERROR" in INDEX_HTML
      and "syncSaleDiscountInputMode" in INDEX_HTML)
check("settings discount percents are whole in UI and server",
      "settingShiftDiscountCap" in INDEX_HTML
      and "settingOwnerDiscountWarn" in INDEX_HTML
      and "نسبة الخصم في الإعدادات يجب أن تكون عددًا صحيحًا" in INDEX_JS
      and "Number.isInteger(cap)" in INDEX_JS)
check("guide documents discount rounding and cap rule",
      "خصم 5٪ من 10.50 يصبح 1.00" in USER_GUIDE
      and "لا يُستغل التقريب يدويًا" in USER_GUIDE
      and "عددًا صحيحًا فقط" in USER_GUIDE
      and "لا تُقبل 5.1%" in USER_GUIDE)

# استخراج دوال الواجهة الحقيقية وتشغيلها بقيم حدودية
extract = r"""
const fs = require('fs');
const html = fs.readFileSync(process.argv[1], 'utf8');
function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error('unterminated ' + name);
}
eval(extractFunction(html, 'percentDiscountCents'));
eval(extractFunction(html, 'roundedDiscountCents'));
const uiElements = {
  saleDiscountType: { value: 'percent' },
  saleDiscountValue: {
    value: '5.1', step: '', inputMode: '', max: '',
    removeAttribute(name) { if (name === 'max') this.max = ''; }
  }
};
const document = { getElementById: id => uiElements[id] };
const uiStart = html.indexOf('const SALE_DISCOUNT_PERCENT_ERROR');
const uiEnd = html.indexOf('// الخصم الفعّال', uiStart);
eval(html.slice(uiStart, uiEnd));
eval(extractFunction(html, 'saleDiscountFor'));
const uiCases = [];
for (const [type, value] of [
  ['percent', '3'], ['percent', '4'], ['percent', '5'],
  ['percent', '6'], ['percent', '5.1'], ['percent', '5.01'],
  ['percent', '5.0'], ['percent', '101'], ['amount', '5.25']
]) {
  uiElements.saleDiscountType.value = type;
  uiElements.saleDiscountValue.value = value;
  uiCases.push(saleDiscountPercentError() === '');
}
uiElements.saleDiscountType.value = 'percent';
syncSaleDiscountInputMode();
uiCases.push(
  uiElements.saleDiscountValue.step === '1' &&
  uiElements.saleDiscountValue.inputMode === 'numeric' &&
  uiElements.saleDiscountValue.max === '100');
let prevented = false;
preventFractionTyping({
  data: '.', preventDefault: () => { prevented = true; }
});
uiCases.push(prevented);
uiElements.saleDiscountType.value = 'amount';
syncSaleDiscountInputMode();
uiCases.push(
  uiElements.saleDiscountValue.step === '0.01' &&
  uiElements.saleDiscountValue.inputMode === 'decimal' &&
  uiElements.saleDiscountValue.max === '');
const cases = [
  [10.5, 5, 'percent'], [10.5, 4.99, 'percent'],
  [10.5, 4, 'percent'], [10.5, 3, 'percent'],
  [10.5, 0.51, 'amount'], [10.5, 0.5, 'amount'],
  [100, 5.25, 'amount'], [100, 33.33, 'percent'],
  [100, 33, 'percent'], [100, 6, 'percent'],
  [10.5, 0.01, 'amount'], [10.5, 25, 'percent'],
  [10.5, 0, 'percent'], [10.5, 150, 'percent'],
  [21, 5, 'percent']
];
console.log(JSON.stringify({
  discounts: cases.map(([s, v, t]) => saleDiscountFor(s, v, t)),
  uiCases
}));
"""
result = subprocess.run(
    ["node", "-e", extract, str(REPO / "index.html")],
    cwd=REPO, text=True, capture_output=True, timeout=60,
)
payload = json.loads(result.stdout) if result.returncode == 0 else {}
values = payload.get("discounts", [])
check("renderer saleDiscountFor boundaries",
      values == [1, 0, 0.5, 0.5, 1, 0.5, 5.5, 0, 33, 6,
                 0.5, 3, 0, 10.5, 1.5],
      values or result.stderr)
check("renderer whole-percent validation and input mode",
      payload.get("uiCases") == [
          True, True, True, True, False, False, False, False,
          True, True, True, True
      ],
      payload.get("uiCases") or result.stderr)

env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase62_discount_rounding_node.js")],
    cwd=REPO, env=env, text=True, capture_output=True, timeout=120,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase62 node battery passes", result.returncode == 0)

print(f"phase62: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
