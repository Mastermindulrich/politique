// Apple's web push service (web.push.apple.com) refuses "Urgency: normal" with 400 BadUrgency,
// so every non-urgent notification (prices, likes, follows...) failed on Safari and iPhone
// home-screen apps. lib/push.ts sends "high" there. Source check, no network.
// Run: node tests/web-push-urgency.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../lib/push.ts", import.meta.url), "utf8");
const m = src.match(/export const isApple = \(endpoint: string\) => (\/.+\/)\.test\(endpoint\);/);
assert.ok(m, "isApple helper exists");
const re = eval(m[1]);
assert.ok(re.test("https://web.push.apple.com/QGx3abc"));
assert.ok(!re.test("https://fcm.googleapis.com/fcm/send/abc"));
assert.ok(!re.test("https://native.invalid/ios/abc"));
assert.match(src, /urgency: [^\n]*isApple\(s\.endpoint\) \? "high" : "normal"/, "Apple endpoints get high urgency");
assert.match(src, /console\.error\("push failed", code, [^\n]*body/, "push failures log the service's reason");
console.log("web-push urgency: ok");
