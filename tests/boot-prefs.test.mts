// The head script's marks (lib/boot-prefs.ts): what it sets, that it can run twice, and that the
// page runs it again once React has drawn it (a hydration error used to wipe `in-app` and
// `android`, seen on Android 11 with its original web view, Chrome 83).
// Run: node --experimental-strip-types --test tests/boot-prefs.test.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BOOT_PREFS, GET_APP_KEY } from "../lib/boot-prefs.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

function fakePage(ua: string, cookie = "", extra: Record<string, unknown> = {}) {
  const classes = new Set<string>();
  const attrs: Record<string, string> = {};
  const html = {
    lang: "fr",
    classList: { add: (c: string) => classes.add(c), contains: (c: string) => classes.has(c) },
    setAttribute: (k: string, v: string) => { attrs[k] = v; },
  };
  const doc = { cookie, documentElement: html };
  const nav = { userAgent: ua, language: "fr-CI", ...extra };
  const run = () => new Function("document", "navigator", BOOT_PREFS)(doc, nav);
  return { classes, attrs, html, doc, run };
}

const APP = "Mozilla/5.0 (Linux; Android 11; sdk_gphone_x86_64) AppleWebKit/537.36 Chrome/83.0.4103.106 Mobile Safari/537.36 PolitiqueApp/1.0 PolitiqueAndroid/2";

test("in the Android app: in-app, android, glass-lite on a small phone, theme and language from cookies", () => {
  const p = fakePage(APP, "theme=dark; lang=en", { deviceMemory: 2, hardwareConcurrency: 4 });
  p.run();
  assert.deepEqual([...p.classes].sort(), ["android", "glass-lite", "in-app"]);
  assert.equal(p.attrs["data-theme"], "dark");
  assert.equal(p.html.lang, "en");
});

test("a browser on a computer gets none of the app marks", () => {
  const p = fakePage("Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36");
  p.run();
  assert.equal(p.classes.size, 0);
});

test("running it twice gives the same page (BootPrefs runs it again after React draws)", () => {
  const p = fakePage(APP, "theme=light", { deviceMemory: 8, hardwareConcurrency: 8 });
  p.run();
  const once = JSON.stringify([[...p.classes].sort(), p.attrs, p.html.lang, p.doc.cookie]);
  p.run();
  assert.equal(JSON.stringify([[...p.classes].sort(), p.attrs, p.html.lang, p.doc.cookie]), once);
});

test("plain ES5: no arrow, let/const, template or optional chaining for old web views", () => {
  assert.doesNotMatch(BOOT_PREFS, /=>|\blet\b|\bconst\b|`|\?\.|\?\?/);
});

test("the layout runs the script in <head> and mounts BootPrefs before the app shell", () => {
  const layout = read("app/layout.tsx");
  assert.match(layout, /__html: BOOT_PREFS/);
  assert.ok(layout.indexOf("<BootPrefs />") > 0 && layout.indexOf("<BootPrefs />") < layout.indexOf("<InAppShell />"));
  const boot = read("app/components/shell/boot-prefs.tsx");
  assert.match(boot, /useLayoutEffect/);
  assert.match(boot, /BOOT_PREFS/);
});

test("takes out the blank text the Android bridge leaves in <head> (React #418 on old web views)", () => {
  // Capacitor on web views without document-start scripts writes "\n<script>…</script>\n" right
  // after <head>; the server never writes blank text there.
  type N = { nodeType: number; nodeValue?: string; nextSibling: N | null; parentNode?: unknown; name: string };
  const nodes: N[] = [
    { nodeType: 3, nodeValue: "\n", name: "blank before", nextSibling: null },
    { nodeType: 1, name: "bridge script", nextSibling: null },
    { nodeType: 3, nodeValue: "\n  ", name: "blank after", nextSibling: null },
    { nodeType: 1, name: "meta", nextSibling: null },
    { nodeType: 3, nodeValue: "text", name: "real text", nextSibling: null },
    { nodeType: 1, name: "boot script", nextSibling: null },
  ];
  const head = {
    get firstChild() { return nodes[0] ?? null; },
    removeChild(n: N) { nodes.splice(nodes.indexOf(n), 1); },
  };
  nodes.forEach((n, i) => { n.nextSibling = nodes[i + 1] ?? null; n.parentNode = head; });
  const p = fakePage(APP);
  (p.doc as Record<string, unknown>).head = head;
  p.run();
  assert.deepEqual(nodes.map((n) => n.name), ["bridge script", "meta", "real text", "boot script"]);
  assert.ok(p.classes.has("in-app"));
  // And it keeps working where there is no head (or nothing to take out).
  const q = fakePage(APP);
  q.run();
  assert.ok(q.classes.has("in-app"));
});

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36";

test("get-app: phones in a browser, not the app, not the home screen, not a computer", () => {
  const marks = (ua: string, extra = {}) => { const p = fakePage(ua, "", { deviceMemory: 8, hardwareConcurrency: 8, ...extra }); p.run(); return [...p.classes].sort(); };
  assert.deepEqual(marks(IPHONE), ["get-app", "os-ios"]);
  assert.deepEqual(marks(ANDROID), ["android", "get-app"]);
  assert.deepEqual(marks("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.2 Safari/605.1.15", { maxTouchPoints: 5 }), ["get-app", "os-ios"]);
  assert.deepEqual(marks("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.2 Safari/605.1.15", { maxTouchPoints: 0 }), []);
  assert.deepEqual(marks(IPHONE, { standalone: true }), ["os-ios"]);
  assert.deepEqual(marks(`${IPHONE} PolitiqueApp/1.0`), ["in-app", "os-ios"]);
});

test("get-app: closed once stays away 30 days, closed twice for good", () => {
  const shown = (note: string | null) => {
    const p = fakePage(IPHONE);
    const store = { getItem: (k: string) => (k === GET_APP_KEY ? note : null) };
    new Function("document", "navigator", "localStorage", BOOT_PREFS)(p.doc, { userAgent: IPHONE }, store);
    return p.classes.has("get-app");
  };
  const day = 86400000;
  assert.equal(shown(null), true);
  assert.equal(shown(`1:${Date.now() - day}`), false);
  assert.equal(shown(`1:${Date.now() - 31 * day}`), true);
  assert.equal(shown(`2:${Date.now() - 400 * day}`), false);
});
