#!/usr/bin/env python3
"""Downloads every file of the Supabase project's storage buckets into OUT_DIR/<bucket>/<path>,
for the nightly backup (.github/workflows/backup.yml). Prints counts only: the workflow logs of
this public repository must never show file names (they contain member and conversation ids).

Environment: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OUT_DIR.
"""
import json
import os
import sys
import urllib.parse
import urllib.request

URL = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
OUT = os.environ["OUT_DIR"]
H = {"Authorization": f"Bearer {KEY}", "apikey": KEY}


def call(method, path, body=None, headers=None):
    req = urllib.request.Request(f"{URL}{path}", data=body, method=method, headers={**H, **(headers or {})})
    with urllib.request.urlopen(req, timeout=300) as r:
        return r.read()


def listing(bucket, prefix):
    out, offset = [], 0
    while True:
        body = json.dumps({"prefix": prefix, "limit": 1000, "offset": offset, "sortBy": {"column": "name", "order": "asc"}}).encode()
        rows = json.loads(call("POST", f"/storage/v1/object/list/{bucket}", body, {"Content-Type": "application/json"}))
        out += rows
        if len(rows) < 1000:
            return out
        offset += 1000


def walk(bucket, prefix=""):
    for row in listing(bucket, prefix):
        path = f"{prefix}{row['name']}"
        if row.get("id") is None:  # a folder
            yield from walk(bucket, path + "/")
        else:
            yield path


def main():
    buckets = json.loads(call("GET", "/storage/v1/bucket"))
    total = failed = size = 0
    for b in buckets:
        name = b["id"]
        n = 0
        for path in walk(name):
            dest = os.path.join(OUT, name, path)
            if os.path.commonpath([os.path.abspath(dest), os.path.abspath(OUT)]) != os.path.abspath(OUT):
                failed += 1
                continue
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            try:
                data = call("GET", f"/storage/v1/object/{name}/{urllib.parse.quote(path)}")
                with open(dest, "wb") as f:
                    f.write(data)
                n += 1
                size += len(data)
            except Exception:  # noqa: BLE001 - one unreadable file must not stop the backup
                failed += 1
        total += n
        print(f"bucket {name}: {n} files")
    print(f"storage: {total} files, {size // (1024 * 1024)} MB, {failed} failed")
    sys.exit(1 if failed and not total else 0)


if __name__ == "__main__":
    main()
