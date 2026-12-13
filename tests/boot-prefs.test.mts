// The head script's marks (lib/boot-prefs.ts): what it sets, that it can run twice, and that the
// page runs it again once React has drawn it (a hydration error used to wipe `in-app` and
// `android`, seen on Android 11 with its original web view, Chrome 83).
// Run: node --experimental-strip-types --test tests/boot-prefs.test.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BOOT_PREFS } from "../lib/boot-prefs.ts";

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
