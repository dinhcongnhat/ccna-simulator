#!/bin/bash
# Looks for the values of an .env file, and for the instructions of Nori, in what the public can reach or what a
# log keeps. Prints names only, never a value.
# Usage: check-secrets.sh <env file> <web image> <api image> [container to read the log of ...]
set -euo pipefail
umask 077
env=${1:?}; web=${2:?}; api=${3:?}; shift 3
work=$(mktemp -d); trap 'rm -rf "$work"; docker rm -f "$id" >/dev/null 2>&1 || true' EXIT
id=$(docker create "$web")
docker cp -q "$id:/usr/share/nginx/html" "$work/site"
docker cp -q "$id:/etc/nginx" "$work/nginx"
docker inspect "$web" "$api" >"$work/images.json"
docker history --no-trunc "$web" >"$work/web.history"; docker history --no-trunc "$api" >"$work/api.history"
for c in "$@"; do docker logs "$c" >"$work/$c.log" 2>&1; done
python3 -I - "$env" "$work" <<'PY'
import gzip, os, re, sys
env, work = sys.argv[1:]
wanted = {}
for line in open(env, encoding='utf-8'):
    m = re.match(r'\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$', line)
    if not m: continue
    name, value = m.group(1), m.group(2).strip('"\'')
    if re.search(r'KEY|SECRET|PASSWORD|TOKEN|CONNECTION', name) and len(value) >= 8: wanted[name] = value.encode()
if not wanted: sys.exit('No secret found in the env file: nothing was checked.')
marks = {'instructions of Nori': b'nori-harness-', 'instructions of Nori (text)': b'HOW YOU REASON ABOUT'}
found, files = [], 0
for folder, _, names in os.walk(work):
    for n in names:
        path = os.path.join(folder, n)
        if os.path.islink(path): continue
        data = open(path, 'rb').read(); files += 1
        if n.endswith('.gz'): data = gzip.decompress(data)
        for name, value in {**wanted, **marks}.items():
            if value in data: found.append(f'{name} in {os.path.relpath(path, work)}')
if found: sys.exit('FOUND: ' + '; '.join(found))
print(f'{len(wanted)} secrets and the instructions of Nori are in none of {files} files, image settings and logs.')
PY
