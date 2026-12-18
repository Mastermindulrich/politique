// 2026-12-17: a video call died when a photo was opened (iOS killed the page for memory), and the
// phone's call screen then stayed on with nobody in the call. These checks keep the fixes in place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("photo viewer only loads the photo on screen and its neighbours", () => {
  const v = read("app/components/ui/photo-viewer.tsx");
  assert.match(v, /Math\.abs\(i - cur\) <= 1/);
  assert.match(v, /\{src && <img/);
  assert.match(v, /inCall \? "light-until-zoom" : "full"/);
  assert.match(read("app/(app)/messages/[id]/chat.tsx"), /light: a\.preview \? urls\[copyPath\(a\.path\)\] : null/);
});

test("a new page ends CallKit calls left by a page that died mid-call", () => {
  const p = read("app/components/call/call-provider.tsx");
  assert.match(p, /endStrayNativeCalls\(id, live\?\.callId \?\? null\)/);
  assert.match(p, /rememberNativeCall\(id\)/);
  const n = read("lib/native-call.ts");
  assert.match(n, /export function endStrayNativeCalls/);
  assert.match(n, /setOwned\(owned\(\)\.filter\(\(x\) => x !== callId\)\)/);
});

test("leaving the app during a video call tells the other person the video is paused", () => {
  const p = read("app/components/call/call-provider.tsx");
  assert.match(p, /cam: false, away: true/);
  assert.match(p, /remoteAway: Boolean\(d\.away\)/);
  assert.match(read("app/components/call/call-screen.tsx"), /t\.awayRemote/);
});
