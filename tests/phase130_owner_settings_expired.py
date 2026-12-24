#!/usr/bin/env python3
"""المرحلة 130: قرارا أحمد 2026-12-24.
1 الإعدادات للمالك بس لا تُمنح، 2 الترخيص المنتهي عرض وإنقاذ بس.
"""
import os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
env = dict(os.environ)
bs3 = pathlib.Path.home() / "workspace/tools/bs3/node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3)
r = subprocess.run(["node", str(ROOT / "tests/phase130_owner_settings_expired_node.js")],
                   env=env, capture_output=True, text=True)
sys.stdout.write(r.stdout); sys.stderr.write(r.stderr)
sys.exit(r.returncode)
