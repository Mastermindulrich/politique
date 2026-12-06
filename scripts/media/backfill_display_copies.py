#!/usr/bin/env python3
"""Creates the light display copy (<file>.d.webp) next to every photo of the public media bucket
that does not have one yet. Photos posted before 2026-12-06 were uploaded without a copy; new
uploads make their own in the browser (lib/display-copy.ts). Safe to run again: existing copies
are skipped and originals are never touched.

Environment: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Optional DRY_RUN=1.
Same sizes as lib/display-copy.ts: avatar 400, banner 1600, other photos 1280 px, WebP q82.
"""
import io
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

from PIL import Image, ImageOps

URL = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
DRY = os.environ.get("DRY_RUN") == "1"
BUCKET = "politique-media"
SUFFIX = ".d.webp"
EDGE = {"avatar": 400, "banner": 1600, "post": 1280}
PHOTO = (".jpg", ".jpeg", ".png", ".webp")


def call(method, path, body=None, headers=None):
    h = {"Authorization": f"Bearer {KEY}", "apikey": KEY}
    h.update(headers or {})
    req = urllib.request.Request(f"{URL}{path}", data=body, method=method, headers=h)
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def listing(prefix):
    out, offset = [], 0
    while True:
        body = json.dumps({"prefix": prefix, "limit": 1000, "offset": offset, "sortBy": {"column": "name", "order": "asc"}}).encode()
        rows = json.loads(call("POST", f"/storage/v1/object/list/{BUCKET}", body, {"Content-Type": "application/json"}))
        out += rows
        if len(rows) < 1000:
            return out
        offset += 1000


def all_files():
    files = []
    for folder in listing(""):
        if folder.get("id") is None:  # a folder: one per member
            for f in listing(folder["name"] + "/"):
                if f.get("id") is not None:
                    files.append(f"{folder['name']}/{f['name']}")
    return files


def kind_of(path):
    name = path.rsplit("/", 1)[-1]
    if name.startswith("avatar-"):
        return "avatar"
    if name.startswith("banner-"):
        return "banner"
    return "post"


def main():
    files = all_files()
    have = set(files)
    todo = [p for p in files if p.lower().endswith(PHOTO) and not p.endswith(SUFFIX) and p + SUFFIX not in have]
    print(f"{len(files)} files, {len(todo)} photos without a display copy")
    made = failed = 0
    for path in todo:
        quoted = urllib.parse.quote(path)
        try:
            raw = call("GET", f"/storage/v1/object/{BUCKET}/{quoted}")
            img = ImageOps.exif_transpose(Image.open(io.BytesIO(raw)))
            img.thumbnail((EDGE[kind_of(path)],) * 2, Image.LANCZOS)
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
            buf = io.BytesIO()
            img.save(buf, "WEBP", quality=82, method=6)
            copy = buf.getvalue()
            mime = "image/webp"
            if len(copy) >= len(raw):  # already small: the original is the lightest copy
                copy, mime = raw, Image.MIME.get(Image.open(io.BytesIO(raw)).format, "image/jpeg")
            print(f"{path}: {len(raw) // 1024} KB -> {len(copy) // 1024} KB")
            if not DRY:
                call("POST", f"/storage/v1/object/{BUCKET}/{quoted}{SUFFIX}", copy, {"Content-Type": mime, "cache-control": "max-age=31536000", "x-upsert": "false"})
            made += 1
        except (urllib.error.URLError, OSError, ValueError) as e:
            failed += 1
            print(f"{path}: FAILED {e}", file=sys.stderr)
    print(f"done: {made} copies{' (dry run)' if DRY else ''}, {failed} failed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
