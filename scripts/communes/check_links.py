"""Check the Wikipedia links of the people listed in data/communes/enrich.

For each URL, asks the Wikipedia API whether the page exists, whether it is a
disambiguation page, and returns its short description, so a reviewer can
confirm the link points at the right person. Writes data/communes/extra/linkcheck.json.
"""
import glob, json, time, urllib.parse, urllib.request

UA = "politique-communes-linkcheck/1.0 (https://www.politique-ci.com)"
people = {}
for f in sorted(glob.glob("data/communes/enrich/*.json")):
    for e in json.load(open(f)):
        for p in e.get("people", []):
            if p.get("u"):
                people.setdefault(p["u"], []).append({"id": e["id"], "n": p["n"], "d": p["d"]})

out = {}
for url, who in people.items():
    host = urllib.parse.urlparse(url).netloc
    title = urllib.parse.unquote(url.split("/wiki/", 1)[1]).replace("_", " ")
    q = urllib.parse.urlencode({"action": "query", "format": "json", "redirects": 1, "titles": title,
                                "prop": "pageprops|description|extracts", "exintro": 1, "explaintext": 1, "exchars": 300})
    try:
        req = urllib.request.Request(f"https://{host}/w/api.php?{q}", headers={"User-Agent": UA})
        data = json.load(urllib.request.urlopen(req, timeout=30))
        page = next(iter(data["query"]["pages"].values()))
        out[url] = {"who": who, "missing": "missing" in page, "title": page.get("title"),
                    "disambiguation": "disambiguation" in page.get("pageprops", {}),
                    "description": page.get("description"), "extract": page.get("extract")}
    except Exception as ex:  # keep going
        out[url] = {"who": who, "error": str(ex)}
    time.sleep(0.3)

json.dump(out, open("data/communes/extra/linkcheck.json", "w"), ensure_ascii=False, indent=1)
print(len(out), "links;", sum(1 for v in out.values() if v.get("missing") or v.get("disambiguation") or v.get("error")), "problems")
