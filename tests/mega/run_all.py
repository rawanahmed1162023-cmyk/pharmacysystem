#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Mega-test runner — runs every tests/mega/megaNN_*.py scenario as
a subprocess and prints a final summary table with the check
count and result of each. Exit code 0 only if all ten pass.

Run:  python3 tests/mega/run_all.py
"""

import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

TESTS = [
    ("mega01", "mega01_full_day.py", "يوم صيدلية كامل"),
    ("mega02", "mega02_discounts_splits.py", "الخصومات والتقسيمات"),
    ("mega03", "mega03_deferred_customers.py", "الآجل والعملاء"),
    ("mega04", "mega04_returns_storm.py", "عاصفة المرتجعات"),
    ("mega05", "mega05_inventory_day.py", "الجرد والتسويات"),
    ("mega06", "mega06_security_permissions.py", "الأمن والصلاحيات"),
    ("mega07", "mega07_disasters_restore.py", "الكوارث والاستعادة"),
    ("mega08", "mega08_edges_zeros.py", "الحدود والأصفار"),
    ("mega09", "mega09_live_migration.py", "الترحيل الحي"),
    ("mega10", "mega10_multiday_shifts.py", "30 يومًا بثلاث ورديات"),
]

TOTAL_RE = re.compile(
    r"TOTAL: (\d+) checks — (\d+) passed, (\d+) failed"
)


def main():
    results = []
    grand_total = grand_passed = grand_failed = 0
    all_ok = True

    for label, filename, title in TESTS:
        proc = subprocess.run(
            [sys.executable, str(HERE / filename)],
            capture_output=True, text=True,
        )
        output = proc.stdout + proc.stderr
        match = TOTAL_RE.search(output)
        if match:
            total, passed, failed = (int(g) for g in match.groups())
        else:
            total = passed = failed = -1
            print(f"--- {label} produced no TOTAL line; output tail:")
            print("\n".join(output.splitlines()[-15:]))
        ok = proc.returncode == 0 and failed == 0
        all_ok = all_ok and ok
        if total > 0:
            grand_total += total
            grand_passed += passed
            grand_failed += failed
        results.append((label, title, total, passed, failed, ok))
        status = "PASS" if ok else "FAIL"
        print(
            f"[{status}] {label} {filename}: "
            f"{passed}/{total} checks passed"
        )
        if not ok:
            for line in output.splitlines():
                if "FAIL:" in line or "Error" in line:
                    print("       " + line.strip())

    print()
    print("=" * 72)
    print(f"{'الاختبار':<10} {'السيناريو':<28} {'فحوص':>6} {'ناجح':>6} {'فاشل':>6}  النتيجة")
    print("-" * 72)
    for label, title, total, passed, failed, ok in results:
        print(
            f"{label:<10} {title:<28} {total:>6} {passed:>6} "
            f"{failed:>6}  {'ناجح' if ok else 'فاشل'}"
        )
    print("-" * 72)
    print(
        f"{'الإجمالي':<10} {'':<28} {grand_total:>6} "
        f"{grand_passed:>6} {grand_failed:>6}  "
        f"{'الكل ناجح' if all_ok else 'توجد إخفاقات'}"
    )
    print("=" * 72)
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
