"""Fetch more public sources for each commune's "Découvertes" showcase.

Complements fetch.py (French Wikipedia text, first photos, population). Runs on GitHub
Actions (the build container cannot reach Wikimedia). For every commune in communes.tsv it
writes data/communes/extra/<id>.json with:

- more free photos from Wikimedia Commons: the commune's Commons category (and its
  sub-categories), and file searches on the commune's name, each with its author, licence,
  description and categories;
- Wikidata facts: area, altitude, creation date, official website, twin towns;
- notable people born in the commune (Wikidata, with their French Wikipedia article);
- places located in the commune that have their own Wikidata entry (monuments, parks,
  churches, mosques, markets, schools...);
- the English Wikipedia article text, which sometimes has details the French one lacks;
- the department's French Wikipedia article (context for small communes).

It also writes contact sheets of the photos (data/communes/extra/sheets/<id>.jpg, numbered
like the "images" list) so the photos can be checked by eye before they are chosen. The
sheets are temporary and are removed before merging.
"""
import io
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from fetch import BAD, COMMONS, OVERRIDES, UA, get, norm  # noqa: E402

OUT = "data/communes/extra"
SRC = "data/communes/sources"
HERE = os.path.dirname(__file__)
SPARQL = "https://query.wikidata.org/sparql"
WD = "https://www.wikidata.org/w/api.php"
EN = "https://en.wikipedia.org/w/api.php"
FR = "https://fr.wikipedia.org/w/api.php"
ONLY = {int(x) for x in os.environ.get("ONLY", "").split(",") if x.strip()}
SHARD = os.environ.get("SHARD", "")  # "i/n": only the communes whose id % n == i


def sparql(q, tries=4):
    for i in range(tries):
        try:
            req = urllib.request.Request(SPARQL + "?" + urllib.parse.urlencode({"query": q, "format": "json"}),
                                         headers={"User-Agent": UA, "Accept": "application/sparql-results+json"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)["results"]["bindings"]
        except Exception as e:  # noqa: BLE001
            print("sparql retry", e, file=sys.stderr)
            time.sleep(3 + 5 * i)
    return []


def v(row, k):
    return (row.get(k) or {}).get("value", "")


def claims(qid):
    d = get(WD, {"action": "wbgetentities", "ids": qid, "props": "claims|sitelinks|labels", "languages": "fr|en"})
    return d.get("entities", {}).get(qid, {})


def amount(c):
    try:
        return float(c["mainsnak"]["datavalue"]["value"]["amount"])
    except Exception:  # noqa: BLE001
        return None


def unit(c):
    try:
        return c["mainsnak"]["datavalue"]["value"].get("unit", "").rsplit("/", 1)[-1]
    except Exception:  # noqa: BLE001
        return ""


def facts(ent):
    cl = ent.get("claims", {})
    out = {}
    for c in cl.get("P2046", [])[:1]:  # area
        a, u = amount(c), unit(c)
        if a:
            out["area_km2"] = a / 100 if u == "Q35852" else a  # Q35852 = hectare
    for c in cl.get("P2044", [])[:1]:  # elevation
        if amount(c) is not None:
            out["elevation_m"] = amount(c)
    for c in cl.get("P571", [])[:1]:  # inception
        try:
            out["inception"] = c["mainsnak"]["datavalue"]["value"]["time"][1:11]
        except Exception:  # noqa: BLE001
            pass
    for c in cl.get("P856", [])[:1]:  # official website
        try:
            out["website"] = c["mainsnak"]["datavalue"]["value"]
        except Exception:  # noqa: BLE001
            pass
    for c in cl.get("P373", [])[:1]:  # Commons category
        try:
            out["commonsCategory"] = c["mainsnak"]["datavalue"]["value"]
        except Exception:  # noqa: BLE001
            pass
    twins = [c["mainsnak"]["datavalue"]["value"]["id"] for c in cl.get("P190", []) if c["mainsnak"].get("datavalue")]
    if twins:
        d = get(WD, {"action": "wbgetentities", "ids": "|".join(twins[:20]), "props": "labels|claims", "languages": "fr|en"})
        out["twinTowns"] = [
            (e.get("labels", {}).get("fr") or e.get("labels", {}).get("en") or {}).get("value", q)
            for q, e in d.get("entities", {}).items()
        ]
    return out


def find_qid(name, dep):
    """Wikidata item of a commune that has no French Wikipedia article."""
    d = get(WD, {"action": "wbsearchentities", "search": name, "language": "fr", "limit": 10, "type": "item"})
    for hit in d.get("search", []):
        desc = (hit.get("description") or "").lower()
        if norm(hit.get("label", "")) == norm(name) and ("ivoir" in desc or "côte" in desc):
            return hit["id"]
    rows = sparql(f'''SELECT ?x WHERE {{ ?x rdfs:label "{name}"@fr; wdt:P17 wd:Q1008. }} LIMIT 3''')
    return v(rows[0], "x").rsplit("/", 1)[-1] if rows else None


def people(qid):
    rows = sparql(f'''
SELECT ?p ?pLabel ?pDescription ?birth ?death ?fr ?en ?links (GROUP_CONCAT(DISTINCT ?occL; separator=", ") AS ?occ) WHERE {{
  ?p wdt:P19 wd:{qid}; wdt:P31 wd:Q5; wikibase:sitelinks ?links.
  OPTIONAL {{ ?p wdt:P569 ?birth. }}
  OPTIONAL {{ ?p wdt:P570 ?death. }}
  OPTIONAL {{ ?fr schema:about ?p; schema:isPartOf <https://fr.wikipedia.org/>. }}
  OPTIONAL {{ ?en schema:about ?p; schema:isPartOf <https://en.wikipedia.org/>. }}
  OPTIONAL {{ ?p wdt:P106 ?o. ?o rdfs:label ?occL. FILTER(LANG(?occL) = "fr") }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "fr,en". }}
}} GROUP BY ?p ?pLabel ?pDescription ?birth ?death ?fr ?en ?links ORDER BY DESC(?links) LIMIT 40''')
    return [{
        "qid": v(r, "p").rsplit("/", 1)[-1], "name": v(r, "pLabel"), "description": v(r, "pDescription"),
        "occupations": v(r, "occ"), "born": v(r, "birth")[:10], "died": v(r, "death")[:10],
        "fr": v(r, "fr"), "en": v(r, "en"), "sitelinks": int(v(r, "links") or 0),
    } for r in rows]


def places(qid):
    rows = sparql(f'''
SELECT ?x ?xLabel ?xDescription ?typeLabel ?img ?fr ?links WHERE {{
  ?x wdt:P131 wd:{qid}; wikibase:sitelinks ?links.
  FILTER NOT EXISTS {{ ?x wdt:P31 wd:Q5. }}
  OPTIONAL {{ ?x wdt:P31 ?type. }}
  OPTIONAL {{ ?x wdt:P18 ?img. }}
  OPTIONAL {{ ?fr schema:about ?x; schema:isPartOf <https://fr.wikipedia.org/>. }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "fr,en". }}
}} ORDER BY DESC(?links) LIMIT 60''')
    seen, out = set(), []
    for r in rows:
        q = v(r, "x").rsplit("/", 1)[-1]
        if q in seen:
            continue
        seen.add(q)
        out.append({"qid": q, "name": v(r, "xLabel"), "description": v(r, "xDescription"), "type": v(r, "typeLabel"),
                    "image": urllib.parse.unquote(v(r, "img").rsplit("/", 1)[-1]) if v(r, "img") else "",
                    "fr": v(r, "fr"), "sitelinks": int(v(r, "links") or 0)})
    return out


def article(api, title, limit):
    d = get(api, {"action": "query", "titles": title, "redirects": 1, "prop": "extracts|info",
                  "explaintext": 1, "exsectionformat": "wiki", "inprop": "url"})
    p = (d.get("query", {}).get("pages") or [{}])[0]
    if not p or p.get("missing") or not p.get("extract"):
        return None
    return {"title": p["title"], "url": p.get("fullurl"), "text": p["extract"][:limit]}


def en_title(qid):
    ent = get(WD, {"action": "wbgetentities", "ids": qid, "props": "sitelinks", "sitefilter": "enwiki"})
    return ent.get("entities", {}).get(qid, {}).get("sitelinks", {}).get("enwiki", {}).get("title")


def category_files(cat, depth=1, seen=None):
    seen = seen if seen is not None else set()
    if cat in seen or len(seen) > 25:
        return []
    seen.add(cat)
    d = get(COMMONS, {"action": "query", "list": "categorymembers", "cmtitle": f"Category:{cat}", "cmlimit": 200,
                      "cmtype": "file|subcat"})
    files, subs = [], []
    for m in d.get("query", {}).get("categorymembers", []):
        (subs if m["ns"] == 14 else files).append(m["title"])
    if depth > 0:
        for s in subs[:20]:
            files += category_files(s.split(":", 1)[1], depth - 1, seen)
    return files


def commons_search(q):
    d = get(COMMONS, {"action": "query", "list": "search", "srnamespace": 6, "srlimit": 50, "srsearch": q})
    return [h["title"] for h in d.get("query", {}).get("search", [])]


def file_info(files):
    out = []
    for chunk in [files[i:i + 40] for i in range(0, len(files), 40)]:
        d = get(COMMONS, {"action": "query", "titles": "|".join(chunk), "prop": "imageinfo|categories",
                          "iiprop": "url|extmetadata|size|mime", "iiurlwidth": 1280, "cllimit": 500, "clshow": "!hidden"})
        for f in d.get("query", {}).get("pages", []):
            info = (f.get("imageinfo") or [{}])[0]
            meta = info.get("extmetadata", {})
            val = lambda k: re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", (meta.get(k) or {}).get("value", ""))).strip()
            lic = val("LicenseShortName")
            if not info.get("thumburl") or not lic:
                continue
            if not re.search(r"(CC|Public domain|Domaine public|PD|GFDL)", lic, re.I) or re.search(r"NC|ND", lic):
                continue
            if info.get("width", 0) < 800 or info.get("mime") not in ("image/jpeg", "image/png", "image/webp"):
                continue
            out.append({
                "file": f["title"], "thumb": info["thumburl"], "page": info.get("descriptionurl"),
                "width": info.get("width"), "height": info.get("height"),
                "artist": val("Artist")[:160], "license": lic, "licenseUrl": val("LicenseUrl"),
                "description": val("ImageDescription")[:500], "date": val("DateTimeOriginal")[:20],
                "categories": [c["title"].split(":", 1)[1] for c in f.get("categories", [])][:15],
            })
    return out


def photos(name, dep, cat, have):
    cands = []
    for c in [cat, name, f"{name}, Côte d'Ivoire", f"{name} (Côte d'Ivoire)", f"{name}, Ivory Coast"]:
        if c:
            cands += category_files(c)
        if len(cands) > 10:
            break
    key = norm(name)
    for q in [f'"{name}" Côte d\'Ivoire', f'"{name}" Ivory Coast', f'"{name}" {dep}']:
        for t in commons_search(q):
            if f" {key} " in f" {norm(t)} " or len(key) > 6:
                cands.append(t)
    cands = [f for f in dict.fromkeys(cands) if f not in have and re.search(r"\.(jpe?g|png|webp)$", f, re.I)
             and not re.search(BAD, f, re.I)]
    infos = file_info(cands[:160])
    out = []
    for im in infos:
        blob = norm(" ".join([im["file"], im["description"], " ".join(im["categories"])]))
        if f" {key} " in f" {blob} " or (cat and norm(cat) in blob):
            out.append(im)
    # Prefer large, described photos; keep a varied set.
    out.sort(key=lambda i: (-(len(i["description"]) > 20), -(i["width"] or 0)))
    return out[:36]


def sheet(cid, imgs):
    """A numbered contact sheet of the photos, to check them by eye."""
    try:
        from PIL import Image, ImageDraw
    except ImportError:
        return
    tiles = []
    for n, im in enumerate(imgs):
        url = re.sub(r"/\d+px-", "/250px-", im["thumb"].split("?")[0])
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                t = Image.open(io.BytesIO(r.read())).convert("RGB")
            t.thumbnail((250, 190))
            tile = Image.new("RGB", (250, 210), "white")
            tile.paste(t, ((250 - t.width) // 2, 0))
            ImageDraw.Draw(tile).text((4, 193), im["_src"], fill="black")
            tiles.append(tile)
        except Exception as e:  # noqa: BLE001
            print("thumb fail", url, e, file=sys.stderr)
        time.sleep(0.15)
    if not tiles:
        return
    cols = 6
    rows = (len(tiles) + cols - 1) // cols
    canvas = Image.new("RGB", (cols * 250, rows * 210), "white")
    for i, t in enumerate(tiles):
        canvas.paste(t, ((i % cols) * 250, (i // cols) * 210))
    os.makedirs(f"{OUT}/sheets", exist_ok=True)
    canvas.save(f"{OUT}/sheets/{cid}.jpg", quality=70)


def main():
    os.makedirs(OUT, exist_ok=True)
    deps = {}
    for line in open(os.path.join(HERE, "communes.tsv"), encoding="utf-8"):
        cid, name, dep, region = line.rstrip("\n").split("\t")
        cid = int(cid)
        if ONLY and cid not in ONLY:
            continue
        if SHARD and cid % int(SHARD.split("/")[1]) != int(SHARD.split("/")[0]):
            continue
        src = json.load(open(f"{SRC}/{cid}.json", encoding="utf-8")) if os.path.exists(f"{SRC}/{cid}.json") else {}
        qid = src.get("wikidata") or find_qid(name, dep)
        rec = {"id": cid, "name": name, "department": dep, "region": region, "wikidata": qid}
        cat = None
        if qid:
            ent = claims(qid)
            rec["facts"] = facts(ent)
            cat = rec["facts"].get("commonsCategory")
            rec["people"] = people(qid)
            rec["places"] = places(qid)
            t = en_title(qid)
            if t:
                rec["en"] = article(EN, t, 20000)
        if dep not in deps:
            title = OVERRIDES.get(dep, dep)
            deps[dep] = (article(FR, f"Département de {title}", 6000) or article(FR, f"Département de {title} (Côte d'Ivoire)", 6000))
        rec["departmentArticle"] = deps[dep]
        if src.get("url") and len(src.get("text") or "") >= 14000:
            full = article(FR, src["title"], 60000)
            if full:
                rec["frFull"] = full["text"]
        have = {i["file"] for i in src.get("images", [])}
        rec["images"] = photos(name, dep, cat, have)
        for n, im in enumerate(src.get("images", [])):
            im["_src"] = f"s{n}"
        for n, im in enumerate(rec["images"]):
            im["_src"] = f"x{n}"
        sheet(cid, src.get("images", []) + rec["images"])
        for im in rec["images"]:
            im.pop("_src", None)
        with open(f"{OUT}/{cid}.json", "w", encoding="utf-8") as f:
            json.dump(rec, f, ensure_ascii=False, indent=1)
        print(cid, name, qid, len(rec["images"]), "photos", len(rec.get("people", [])), "people",
              len(rec.get("places", [])), "places", "en" if rec.get("en") else "")
        time.sleep(0.2)


if __name__ == "__main__":
    main()
