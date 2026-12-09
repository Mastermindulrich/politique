// The Android app's side of the site: the App Links file, and that the page and the native code
// still agree on the names they exchange. Run: node --experimental-strip-types --test tests/android-app.test.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fingerprints } from "../lib/assetlinks.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const A = "14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5";

test("assetlinks fingerprints: any hand-typed form, nothing else", () => {
  assert.deepEqual(fingerprints(A), [A]);
  assert.deepEqual(fingerprints(A.replace(/:/g, "").toLowerCase()), [A]);
  assert.deepEqual(fingerprints(` ${A},\n${A.replace("14", "15")} ; ${A}`), [A, A.replace("14", "15")]);
  assert.deepEqual(fingerprints(undefined), []);
  assert.deepEqual(fingerprints("not-a-print, 12:34"), []);
});

test("the app and the site use the same package and shell version", () => {
  const config = read("mobile/capacitor.config.ts");
  assert.match(config, /appId: "com\.politiqueci\.app"/);
  assert.match(config, /PolitiqueApp\/1\.0 PolitiqueAndroid\/2/);
  assert.match(read("app/.well-known/assetlinks.json/route.ts"), /com\.politiqueci\.app/);
  assert.match(read("lib/native.ts"), /PolitiqueAndroid\\\/\(\\d\+\)/);
});

test("every notification key the server sends as data is one the app reads", () => {
  const notifier = read("mobile/android/app/src/main/java/com/politiqueci/app/Notifier.java");
  const sender = read("lib/native-push.ts");
  const block = sender.slice(sender.indexOf("export function fcmDataMessage"), sender.indexOf("// iPhone: APNs"));
  const keys = new Set([...block.matchAll(/data\.(\w+) =/g)].map((m) => m[1]).concat(["type", "url", "tag", "title", "body"]));
  assert.ok(keys.size >= 10);
  for (const k of keys) assert.ok(notifier.includes(`d.get("${k}")`), `Notifier.java reads "${k}"`);
});

test("the page answers the names the Android app calls", () => {
  const main = read("mobile/android/app/src/main/java/com/politiqueci/app/MainActivity.java");
  const back = read("app/components/shell/edge-back.tsx");
  assert.ok(main.includes("window.PolitiqueBack"));
  for (const fn of ["start", "progress", "cancel", "commit"]) assert.match(back, new RegExp(`\\b${fn}\\(`), `PolitiqueBack.${fn}`);
  assert.ok(main.includes("politique:pip") && read("app/components/call/call-screen.tsx").includes("politique:pip"));
  assert.ok(main.includes("politique:hangup") && read("app/components/call/call-provider.tsx").includes("politique:hangup"));
  const plugin = read("mobile/android/app/src/main/java/com/politiqueci/app/PolitiqueShellPlugin.java");
  const shell = read("lib/android-shell.ts");
  for (const [, name] of shell.matchAll(/^  (\w+)\(o?/gm)) assert.match(plugin, new RegExp(`public void ${name}\\(PluginCall`), `PolitiqueShellPlugin.${name}`);
});
