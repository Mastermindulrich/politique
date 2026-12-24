// Every page a visitor (or a search engine) can open either describes itself or says it is not for
// search engines. A page without its own description falls back to the site's generic sentence, so
// Google showed the same snippet for /idees, /listes and /ma-commune/alertes; members-only pages
// that redirect only once they stream answered 200 "index, follow" with an empty shell.
// Rule checked here, for each fixed address (app/**/page.tsx without [params]):
//   - members-only in middleware.ts (PROTECTED / PROTECTED_EXACT): the visitor gets a real redirect, fine;
//   - otherwise its metadata has a description, or `index: false`;
//   - an indexable page that redirects visitors itself (`if (!viewer) redirect(`) must be members-only in the middleware.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const mw = readFileSync(join(root, "middleware.ts"), "utf8");
const list = (name) => [...mw.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]`))[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const PROTECTED = list("PROTECTED");
const PROTECTED_EXACT = list("PROTECTED_EXACT");
const membersOnly = (path) => PROTECTED.some((p) => path === p || path.startsWith(p + "/")) || PROTECTED_EXACT.includes(path);

// Described by a helper in an open change (lib/price-meta.ts); remove once it is on main.
const PENDING = new Set(["/ma-commune/prix"]);

function pages(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!name.startsWith("[") && name !== "api") pages(p, out);
    } else if (name === "page.tsx") out.push(p);
  }
  return out;
}
const routeOf = (file) => "/" + relative(join(root, "app"), file).split("/").slice(0, -1).filter((s) => !s.startsWith("(")).join("/");

const all = pages(join(root, "app")).map((f) => ({ file: f, route: routeOf(f).replace(/\/$/, "") || "/", src: readFileSync(f, "utf8") }));

test("the middleware lists were read", () => {
  assert.ok(PROTECTED.includes("/accueil"), "PROTECTED not found in middleware.ts");
  assert.ok(PROTECTED_EXACT.includes("/ma-commune"));
  assert.ok(all.length > 30, `only ${all.length} pages found`);
});

for (const { route, src } of all) {
  if (membersOnly(route) || PENDING.has(route)) continue;
  test(`${route} describes itself or is kept out of search engines`, () => {
    const noindex = /index:\s*false/.test(src);
    const at = src.search(/generateMetadata|export const metadata/);
    // Only the metadata itself counts (pages also have "description" fields in their data).
    const described = at >= 0 && /\bdescription\s*:/.test(src.slice(at, src.indexOf("\n}", at) + 2));
    assert.ok(noindex || described, `${route}: add a description to its metadata, or robots { index: false } if it is not for visitors`);
  });
  test(`${route} does not redirect visitors after streaming`, () => {
    if (/index:\s*false/.test(src)) return; // kept out of search engines: a late redirect harms no one
    assert.doesNotMatch(src, /if \(!viewer\) redirect\(/, `${route} redirects visitors in the page: list it in PROTECTED in middleware.ts so they get a real redirect`);
  });
}
