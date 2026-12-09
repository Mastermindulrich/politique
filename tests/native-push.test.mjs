// Checks the native push sender without reaching Google or Apple: token parsing,
// the FCM service-account JWT and message shape, and the APNs ES256 key handling.
// Run: node --experimental-strip-types tests/native-push.test.mjs
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";

const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
process.env.FCM_SERVICE_ACCOUNT = Buffer.from(
  JSON.stringify({ project_id: "politique-test", client_email: "push@politique-test.iam.gserviceaccount.com", private_key: rsa.privateKey.export({ type: "pkcs8", format: "pem" }) }),
).toString("base64");
process.env.APNS_KEY = ec.privateKey.export({ type: "pkcs8", format: "pem" }).replace(/\n/g, "\\n");
process.env.APNS_KEY_ID = "ABC123DEFG";
process.env.APNS_TEAM_ID = "TEAM123456";

const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), init });
  if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "ya29.test", expires_in: 3600 }), { status: 200 });
  const token = JSON.parse(init.body).message.token;
  if (token === "dead") return new Response(JSON.stringify({ error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }), { status: 404 });
  return new Response("{}", { status: 200 });
};

const m = await import("../lib/native-push.ts");

assert.deepEqual(m.parseNative("https://native.invalid/android/abc:DEF_1"), { platform: "android", token: "abc:DEF_1" });
assert.deepEqual(m.parseNative("https://native.invalid/ios/0a1b2c"), { platform: "ios", token: "0a1b2c" });
assert.equal(m.parseNative("https://fcm.googleapis.com/fcm/send/x"), null);
assert.equal(m.parseNative("https://native.invalid/web/x"), null);
assert.ok(m.fcmConfigured());
assert.ok(m.apnsConfigured());

const msg = { title: "Awa", body: "Bonjour", url: "/messages/1", tag: "conv-1", type: "message", urgent: true, ttlSeconds: 86400, badge: 3 };
assert.equal(await m.sendNative("https://native.invalid/android/tok1", msg), "ok");
const oauth = calls.find((c) => c.url.includes("oauth2"));
const jwt = new URLSearchParams(oauth.init.body).get("assertion");
const [h, c, s] = jwt.split(".");
const v = createVerify("RSA-SHA256");
v.update(`${h}.${c}`);
assert.ok(v.verify(rsa.publicKey, Buffer.from(s, "base64url")), "FCM JWT signature");
assert.equal(JSON.parse(Buffer.from(c, "base64url")).scope, "https://www.googleapis.com/auth/firebase.messaging");
const send = calls.find((x) => x.url.includes("messages:send"));
assert.equal(send.url, "https://fcm.googleapis.com/v1/projects/politique-test/messages:send");
const body = JSON.parse(send.init.body).message;
assert.equal(body.data.url, "/messages/1");
assert.equal(body.android.notification.channel_id, "messages");
assert.equal(body.android.priority, "high");
assert.equal(await m.sendNative("https://native.invalid/android/dead", msg), "gone");
// The OAuth token is reused, not fetched for every message.
assert.equal(calls.filter((x) => x.url.includes("oauth2")).length, 1);

// Calls: Android rings from a data-only message; the end of the call stops it.
assert.deepEqual(m.parseNative("https://native.invalid/ios-voip/ffee"), { platform: "ios-voip", token: "ffee" });
const ring = { ...msg, type: "call", tag: "call-1", ttlSeconds: 60, call: { id: "c1", caller: "Awa", video: true, ringing: true } };
const fr = m.fcmCallMessage("tok1", ring);
assert.equal(fr.notification, undefined, "no notification block: the app rings by itself");
assert.equal(fr.data.type, "call");
assert.equal(fr.data.call_id, "c1");
assert.equal(fr.data.video, "1");
assert.equal(fr.android.priority, "high");
assert.ok(Object.values(fr.data).every((v) => typeof v === "string"), "FCM data values are strings");
assert.equal(m.fcmCallMessage("tok1", { ...ring, call: { ...ring.call, ringing: false } }).data.type, "call_cancel");
calls.length = 0;
assert.equal(await m.sendNative("https://native.invalid/android/tok1", ring), "ok");
assert.equal(JSON.parse(calls.at(-1).init.body).message.data.type, "call");
// Missed: stop ringing, then the "missed call" notification.
calls.length = 0;
await m.sendNative("https://native.invalid/android/tok1", { ...ring, type: "message", call: { ...ring.call, ringing: false } });
const sent = calls.filter((x) => x.url.includes("messages:send")).map((x) => JSON.parse(x.init.body).message);
assert.equal(sent.length, 2);
assert.equal(sent[0].data.type, "call_cancel");
assert.ok(sent[1].notification);
// Declined or busy: stop ringing only.
calls.length = 0;
await m.sendNative("https://native.invalid/android/tok1", { ...ring, type: "message", call: { ...ring.call, ringing: false, cancelOnly: true } });
assert.equal(calls.filter((x) => x.url.includes("messages:send")).length, 1);
assert.deepEqual(m.voipPayload(ring), { type: "call", call_id: "c1", caller: "Awa", video: "1", url: "/messages/1" });
assert.equal(m.voipPayload({ ...ring, call: { ...ring.call, ringing: false } }).type, "call_cancel");

console.log("native push: all checks passed");

// Android builds that draw their own notifications ("native2"): everything travels as data,
// with no "notification" part, so the app's own service always receives it.
{
  const rich = { ...msg, rich: true, sender: { id: "u1", name: "Awa Koné", avatar: "https://cdn.example/a.jpg" }, image: null, group: true };
  const d = m.fcmDataMessage("tok1", rich);
  assert.equal(d.notification, undefined, "data only");
  assert.equal(d.android.notification, undefined, "nothing for Android to draw by itself");
  assert.deepEqual(d.data, { type: "message", url: "/messages/1", tag: "conv-1", title: "Awa", body: "Bonjour", badge: "3", sender_id: "u1", sender_name: "Awa Koné", sender_avatar: "https://cdn.example/a.jpg", group: "1" });
  assert.ok(Object.values(d.data).every((v) => typeof v === "string"), "FCM data values are strings");
  assert.equal(d.android.priority, "high");
  assert.equal(d.android.collapse_key, "conv-1");
  // No sender, no badge, a post photo: only the keys that say something.
  const plain = m.fcmDataMessage("tok1", { ...msg, type: "reply", tag: "n1", badge: undefined, rich: true, image: "https://cdn.example/p.jpg" });
  assert.deepEqual(Object.keys(plain.data).sort(), ["body", "image", "tag", "title", "type", "url"]);

  calls.length = 0;
  await m.sendNative("https://native.invalid/android/tok1", rich);
  assert.equal(JSON.parse(calls.at(-1).init.body).message.notification, undefined, "a rich device gets data");
  // Older builds, and every build while the switch is off, keep Android's own notification.
  calls.length = 0;
  await m.sendNative("https://native.invalid/android/tok1", { ...rich, rich: false });
  assert.ok(JSON.parse(calls.at(-1).init.body).message.notification, "an older build gets a notification");
  process.env.FCM_RICH = "off";
  calls.length = 0;
  await m.sendNative("https://native.invalid/android/tok1", rich);
  assert.ok(JSON.parse(calls.at(-1).init.body).message.notification, "FCM_RICH=off falls back");
  delete process.env.FCM_RICH;
  // A post photo also reaches the older builds, in Android's own notification.
  assert.equal(m.fcmNotificationMessage("tok1", { ...msg, image: "https://cdn.example/p.jpg" }).android.notification.image, "https://cdn.example/p.jpg");
  // The caller's photo rides along with the ring.
  assert.equal(m.fcmCallMessage("tok1", { ...ring, call: { ...ring.call, avatar: "https://cdn.example/a.jpg" } }).data.avatar, "https://cdn.example/a.jpg");
  assert.equal("avatar" in m.fcmCallMessage("tok1", ring).data, false);
  // A missed call on a rich device: stop ringing, then the notification as data.
  calls.length = 0;
  await m.sendNative("https://native.invalid/android/tok1", { ...ring, rich: true, type: "message", call: { ...ring.call, ringing: false } });
  const two = calls.filter((x) => x.url.includes("messages:send")).map((x) => JSON.parse(x.init.body).message);
  assert.equal(two.length, 2);
  assert.equal(two[0].data.type, "call_cancel");
  assert.equal(two[1].notification, undefined);
  assert.equal(two[1].data.title, "Awa");
}
