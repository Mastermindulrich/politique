"""Second photo pass for the communes that still have few free photos.

Adds to data/communes/extra/<id>.json["images"]:
- the Commons photo of each place located in the commune (Wikidata P18 of "places");
- Commons file searches on the name without accents and with "Ivory Coast";
- Openverse results (Flickr and other sources) under licences that allow reuse and
  modification (CC BY, CC BY-SA, CC0, public domain), with their author and licence.
Then redraws the contact sheets (data/communes/extra/sheets/<id>.jpg).
"""
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from enrich import OUT, SRC, commons_search, file_info, sheet  # noqa: E402
from fetch import BAD, UA, norm  # noqa: E402

MIN = int(os.environ.get("MIN", "10"))
OV = "https://api.openverse.org/v1/images/"
ov_blocked = False


def plain(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c))


def openverse(q):
    global ov_blocked
    if ov_blocked:
        return []
    url = OV + "?" + urllib.parse.urlencode({"q": q, "license_type": "commercial,modification", "page_size": 20, "mature": "false"})
    for i in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.load(r).get("results", [])
        except urllib.error.HTTPError as e:
            print("openverse", e.code, q, file=sys.stderr)
            if e.code == 429:
                time.sleep(60 * (i + 1))
                continue
            return []
        except Exception as e:  # noqa: BLE001
            print("openverse", e, file=sys.stderr)
            time.sleep(5)
    ov_blocked = True
    return []


LIC = {"by": "CC BY", "by-sa": "CC BY-SA", "cc0": "CC0", "pdm": "Domaine public"}


def ov_images(name, dep, have):
    out = []
    key = norm(name)
    for q in [f"{plain(name)} Côte d'Ivoire", f"{plain(name)} Ivory Coast", f"{plain(name)} {plain(dep)}"]:
        for r in openverse(q):
            if r.get("source") == "wikimedia" or r.get("license") not in LIC:
                continue
            blob = norm(" ".join([r.get("title") or "", " ".join(t.get("name", "") for t in r.get("tags") or [])]))
            if f" {key} " not in f" {blob} ":
                continue
            if (r.get("width") or 0) and r["width"] < 800:
                continue
            if r["url"] in have:
                continue
            have.add(r["url"])
            out.append({
                "file": f"Openverse:{r['id']}", "thumb": r["url"], "page": r.get("foreign_landing_url") or r.get("url"),
                "width": r.get("width"), "height": r.get("height"), "artist": (r.get("creator") or "")[:160],
                "license": f"{LIC[r['license']]} {r.get('license_version') or ''}".strip(), "licenseUrl": r.get("license_url") or "",
                "description": (r.get("title") or "")[:300], "categories": [t.get("name", "") for t in (r.get("tags") or [])][:10],
                "provider": r.get("provider") or r.get("source"),
            })
        time.sleep(4)
    return out


def main():
    for line in open("scripts/communes/communes.tsv", encoding="utf-8"):
        cid, name, dep, _ = line.rstrip("\n").split("\t")
        p = f"{OUT}/{cid}.json"
        x = json.load(open(p, encoding="utf-8"))
        src = json.load(open(f"{SRC}/{cid}.json", encoding="utf-8")) if os.path.exists(f"{SRC}/{cid}.json") else {}
        have = {i["file"] for i in src.get("images", []) + x.get("images", [])}
        if len(have) >= MIN:
            continue
        before = len(x.get("images", []))
        cands = ["File:" + pl["image"] for pl in x.get("places", []) if pl.get("image")]
        key = norm(name)
        for q in [f"{plain(name)} Ivory Coast", f"{plain(name)} Cote d'Ivoire", f"intitle:{plain(name)}"]:
            for t in commons_search(q):
                if f" {key} " in f" {norm(t)} ":
                    cands.append(t)
        cands = [f for f in dict.fromkeys(cands) if f not in have and re.search(r"\.(jpe?g|png|webp)$", f, re.I) and not re.search(BAD, f, re.I)]
        x.setdefault("images", []).extend(file_info(cands[:80]))
        have |= {i["file"] for i in x["images"]}
        x["images"].extend(ov_images(name, dep, {i.get("thumb") for i in x["images"]}))
        for n, im in enumerate(src.get("images", [])):
            im["_src"] = f"s{n}"
        for n, im in enumerate(x["images"]):
            im["_src"] = f"x{n}"
        if len(x["images"]) > before:
            sheet(int(cid), src.get("images", []) + x["images"])
        for im in x["images"]:
            im.pop("_src", None)
        json.dump(x, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(cid, name, before, "->", len(x["images"]))


if __name__ == "__main__":
    main()
