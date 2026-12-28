import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { declineCall, readDecline } from "../lib/app-calls.ts";

// "Decline" on a ringing call's notification, with the app closed (app/api/app/decline).

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ME = "11111111-1111-4111-8111-111111111111";
const CALL = "22222222-2222-4222-8222-222222222222";
const CID = "33333333-3333-4333-8333-333333333333";

type Answer = { data: unknown; error: unknown };
function db(member: Answer, conv: Answer) {
  const asked: unknown[][] = [];
  const from = (table: string) => {
    const b: Record<string, unknown> = {};
    for (const op of ["eq", "is"]) b[op] = (...a: unknown[]) => (asked.push([table, op, ...a]), b);
    b.select = () => b;
    b.maybeSingle = async () => (table === "conversation_members" ? member : conv);
    return b;
  };
  return { asked, client: { from } as never };
}
const here = { data: { user_id: ME }, error: null };
const oneToOne = { data: { id: CID, is_group: false }, error: null };
const none = { data: null, error: null };

function ears(ok = true) {
  const heard: [string, string, Record<string, unknown>][] = [];
  return { heard, topics: { inbox: "ring-me", broadcast: async (t: string, e: string, p: Record<string, unknown>) => (heard.push([t, e, p]), ok) } };
}

test("the body: two ids, nothing else", () => {
  assert.deepEqual(readDecline({ call: CALL.toUpperCase(), conversation: CID }), { call: CALL, cid: CID });
  for (const bad of [null, "x", [], {}, { call: CALL }, { conversation: CID }, { call: 7, conversation: CID }, { call: `${CALL}x`, conversation: CID }, { call: "../ring", conversation: CID }]) {
    assert.deepEqual(readDecline(bad), { status: 400, error: "invalid" });
  }
});

test("the caller hears \"decline\" as if it were pressed in the app, my open pages stop ringing", async () => {
  const { client, asked } = db(here, oneToOne);
  const { heard, topics } = ears();
  assert.equal(await declineCall(client, ME, { call: CALL, cid: CID }, topics), null);
  assert.deepEqual(heard, [
    ["ring-me", "cancel", { call_id: CALL }],
    [`call-${CALL}`, "sig", { k: "decline", f: `notification-${ME}`, u: ME }],
  ]);
  // Only an active member.
  assert.ok(asked.some((q) => q.join() === ["conversation_members", "eq", "user_id", ME].join()));
  assert.ok(asked.some((q) => q[0] === "conversation_members" && q[1] === "is" && q[2] === "left_at" && q[3] === null));
  // The same channel and event the caller's page listens to, and the same word.
  const session = read("lib/call-session.ts");
  assert.ok(session.includes("supabase.channel(`call-${this.callId}`") && session.includes('ch.on("broadcast", { event: "sig" }'));
  assert.match(read("app/components/call/call-provider.tsx"), /!me\.peerDevice && \(sig\.k === "decline"/);
});

test("already on another call: the caller hears \"busy\", and leaves a missed call", async () => {
  assert.deepEqual(readDecline({ call: CALL, conversation: CID, busy: true }), { call: CALL, cid: CID, busy: true });
  assert.deepEqual(readDecline({ call: CALL, conversation: CID, busy: "yes" }), { call: CALL, cid: CID });
  const { heard, topics } = ears();
  assert.equal(await declineCall(db(here, oneToOne).client, ME, { call: CALL, cid: CID, busy: true }, topics), null);
  assert.deepEqual(heard[1], [`call-${CALL}`, "sig", { k: "busy", f: `notification-${ME}`, u: ME }]);
  const page = read("app/components/call/call-provider.tsx");
  assert.match(page, /sig\.k === "decline" \|\| sig\.k === "busy"/);
  assert.match(page, /endRing\(call\.id, call\.conversationId, sig\.k === "busy"\)/);
});

test("answered on one device, the member's Android phones stop ringing, and only those", () => {
  const page = read("app/components/call/call-provider.tsx");
  assert.match(page, /send\("taken", undefined, sig\.f\);\s+void stopOtherPhones\(call\.id, call\.conversationId\)/);
  assert.match(read("lib/call-actions.ts"), /cancelOnly: true, answered: true/);
  // An iPhone shows every VoIP push as a call, even on the phone that is talking.
  assert.match(read("lib/push.ts"), /call\?\.answered && !s\.endpoint\.startsWith\(`\$\{NATIVE_PREFIX\}android\/`\)\) return;/);
});

test("a group call goes on for the others", async () => {
  const { heard, topics } = ears();
  assert.equal(await declineCall(db(here, { data: { id: CID, is_group: true }, error: null }).client, ME, { call: CALL, cid: CID }, topics), null);
  assert.deepEqual(heard.map((h) => h[1]), ["cancel"]);
});

test("a group call declined or answered on one device stops the member's other phones", async () => {
  const group = { data: { id: CID, is_group: true }, error: null };
  const stopped: string[] = [];
  const silence = async (call: string) => void stopped.push(call);
  assert.equal(await declineCall(db(here, group).client, ME, { call: CALL, cid: CID }, { ...ears().topics, silence }), null);
  assert.deepEqual(stopped, [CALL]);
  // One phone being busy says nothing for the others; between two, the caller's page does it.
  await declineCall(db(here, group).client, ME, { call: CALL, cid: CID, busy: true }, { ...ears().topics, silence });
  await declineCall(db(here, oneToOne).client, ME, { call: CALL, cid: CID }, { ...ears().topics, silence });
  assert.equal(await declineCall(db(none, group).client, ME, { call: CALL, cid: CID }, { ...ears().topics, silence }).then((r) => r?.status), 403);
  assert.equal(stopped.length, 1);
  // A push that fails does not make the phone send its "no" again.
  assert.equal(await declineCall(db(here, group).client, ME, { call: CALL, cid: CID }, { ...ears().topics, silence: async () => { throw new Error("fcm"); } }), null);
  assert.match(read("app/api/app/decline/route.ts"), /silence: \(call\) => silenceOwnPhones\(uid, call\)/);
  const page = read("app/components/call/call-provider.tsx");
  assert.match(page, /stopMyPhones\(groupInfo\.current\.id, true\)/);
  assert.match(page, /stopMyPhones\(gi\.id, false\)[\s\S]{0,80}await enterGroup/);
  assert.match(read("lib/push.ts"), /function silenceOwnPhones[\s\S]{0,250}cancelOnly: true, answered: true/);
});

test("someone outside the conversation says nothing to anyone; a busy server asks the phone to try again", async () => {
  const quiet = ears();
  assert.deepEqual(await declineCall(db(none, oneToOne).client, ME, { call: CALL, cid: CID }, quiet.topics), { status: 403, error: "not_member" });
  assert.deepEqual(await declineCall(db({ data: null, error: { message: "timeout" } }, oneToOne).client, ME, { call: CALL, cid: CID }, quiet.topics), { status: 503, error: "unavailable" });
  assert.equal(quiet.heard.length, 0);
  assert.deepEqual(await declineCall(db(here, oneToOne).client, ME, { call: CALL, cid: CID }, ears(false).topics), { status: 503, error: "unavailable" });
});

test("Android: Decline carries what the site needs, and flips go to a named camera", () => {
  const java = (f: string) => read(`mobile/android/app/src/main/java/com/politiqueci/app/${f}.java`);
  assert.match(java("CallNotifier"), /setAction\(ACTION_DECLINE\)\.putExtra\("call_id", callId\)\.putExtra\("url", url\)/);
  assert.match(java("CallRules"), /\{\\"call\\":\\"" \+ callId \+ "\\",\\"conversation\\":/);
  // WebRTC's switchCamera(handler) takes the next camera of the list, often a macro or a wide one.
  for (const f of ["NativeCallEngine", "NativeLive"]) {
    const calls = java(f).split("capturer.switchCamera(").slice(1);
    assert.equal(calls.length, 1, f);
    assert.match(calls[0], /\n\s+\}, other\);/, `${f} names the camera`);
  }
  assert.match(read("mobile/android/smoke/emulator-smoke.sh"), /\$PKG\.CallsTest/);
});
