// Reply and mark-as-read from a phone notification (lib/app-messages.ts, app/api/app/reply and
// app/api/app/read): the checks that stand in for the database's insert policies, and the marks.
// Run: node --experimental-strip-types tests/app-reply.test.mjs
import assert from "node:assert/strict";

const m = await import("../lib/app-messages.ts");

const ME = "11111111-1111-4111-8111-111111111111";
const YOU = "22222222-2222-4222-8222-222222222222";
const CID = "33333333-3333-4333-8333-333333333333";

// ---- body ----
assert.deepEqual(m.readBody({ conversation: CID, text: "  Salut  " }, true), { cid: CID, text: "Salut" });
assert.deepEqual(m.readBody({ conversation: CID, text: "   " }, true), { status: 400, error: "empty" });
assert.deepEqual(m.readBody({ conversation: CID }, false), { cid: CID, text: "" });
assert.deepEqual(m.readBody({ conversation: "x' or 1=1" }, false), { status: 400, error: "invalid" });
assert.deepEqual(m.readBody(null, true), { status: 400, error: "invalid" });
assert.equal(m.readBody({ conversation: CID, text: "a".repeat(5000) }, true).text.length, 4000);

// ---- the id made from a phone's key: the same key again is the same message ----
{
  const KEY = "44444444-4444-4444-8444-444444444444";
  const id = m.messageIdFor(ME, CID, KEY);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(m.messageIdFor(ME, CID, KEY.toUpperCase()), id);
  // Somebody else's key, or the same share sent to another conversation, never meets it.
  assert.notEqual(m.messageIdFor(YOU, CID, KEY), id);
  assert.notEqual(m.messageIdFor(ME, YOU, KEY), id);
  // The iPhone and older Android builds send none: the database picks the id, as before.
  for (const none of [undefined, null, "", "x", 7, {}]) assert.equal(m.messageIdFor(ME, CID, none), null);
  assert.equal(m.TAKEN, "23505");
}

// ---- a fake service-role client: each table answers from `rows`, filters are recorded ----
function fake(state) {
  const log = [];
  const from = (table) => {
    const q = { table, filters: [], op: "select", values: null };
    const b = {
      select() { return b; },
      update(v) { q.op = "update"; q.values = v; return b; },
      eq(c, v) { q.filters.push(["eq", c, v]); return b; },
      neq(c, v) { q.filters.push(["neq", c, v]); return b; },
      is(c, v) { q.filters.push(["is", c, v]); return b; },
      not(c, o, v) { q.filters.push(["not", c, v]); return b; },
      or(s) { q.filters.push(["or", s]); return b; },
      limit() { return b; },
      order() { return b; },
      range() { return b; },
      maybeSingle() { return Promise.resolve(answer(q, true)); },
      then(ok, ko) { return Promise.resolve(answer(q, false)).then(ok, ko); },
    };
    return b;
  };
  const answer = (q, single) => {
    log.push(q);
    const r = state[q.table]?.(q) ?? { data: single ? null : [] };
    return { error: null, ...r };
  };
  return {
    log,
    from,
    rpc: (fn, args) => { log.push({ rpc: fn, args }); return Promise.resolve(state.rpc?.(fn, args) ?? { data: null, error: null }); },
  };
}

const base = (over = {}) => ({
  profiles: () => ({ data: { id: ME, read_receipts: true } }),
  conversation_members: (q) =>
    q.filters.some((f) => f[0] === "neq") ? { data: [{ user_id: YOU }] } : { data: { user_id: ME, role: "member" } },
  conversations: () => ({ data: { id: CID, is_group: false, send_admins_only: false } }),
  blocks: () => ({ count: 0 }),
  rpc: (fn) => ({ data: fn === "feature_allowed" ? true : fn === "is_suspended" ? false : null }),
  ...over,
});

// A member of a 1:1 with nobody blocked may write.
assert.equal(await m.canSend(fake(base()), ME, CID), null);

// Only an active member: the lookup asks for left_at is null.
{
  const db = fake(base());
  await m.canSend(db, ME, CID);
  const q = db.log.find((x) => x.table === "conversation_members" && !x.filters.some((f) => f[0] === "neq"));
  assert.ok(q.filters.some((f) => f[0] === "is" && f[1] === "left_at" && f[2] === null));
}
assert.deepEqual(await m.canSend(fake(base({ conversation_members: () => ({ data: null }) })), ME, CID), { status: 403, error: "not_member" });
assert.deepEqual(await m.canSend(fake(base({ profiles: () => ({ data: null }) })), ME, CID), { status: 401, error: "signed_out" });
assert.deepEqual(await m.canSend(fake(base({ rpc: (fn) => ({ data: fn === "is_suspended" }) })), ME, CID), { status: 403, error: "suspended" });
assert.deepEqual(await m.canSend(fake(base({ rpc: (fn) => ({ data: fn === "feature_allowed" ? false : false }) })), ME, CID), { status: 403, error: "messages_off" });

// Blocked either way.
{
  const db = fake(base({ blocks: () => ({ count: 1 }) }));
  assert.deepEqual(await m.canSend(db, ME, CID), { status: 403, error: "blocked" });
  const q = db.log.find((x) => x.table === "blocks");
  const or = q.filters.find((f) => f[0] === "or")[1];
  assert.ok(or.includes(`blocker_id.eq.${ME}`) && or.includes(`blocked_id.eq.${ME}`) && or.includes(YOU));
}

// Groups: no block check; admins-only groups only for admins.
const group = (role, adminsOnly) => base({
  conversations: () => ({ data: { id: CID, is_group: true, send_admins_only: adminsOnly } }),
  conversation_members: () => ({ data: { user_id: ME, role } }),
  blocks: () => { throw new Error("no block check in a group"); },
});
assert.equal(await m.canSend(fake(group("member", false)), ME, CID), null);
assert.deepEqual(await m.canSend(fake(group("member", true)), ME, CID), { status: 403, error: "admins_only" });
assert.equal(await m.canSend(fake(group("admin", true)), ME, CID), null);

// ---- mark read ----
{
  const updates = [];
  const db = fake(base({
    conversation_members: (q) => { if (q.op === "update") updates.push(q); return { data: [{ user_id: ME }] }; },
  }));
  assert.equal(await m.markReadFor(db, ME, CID), "ok");
  const u = updates[0];
  assert.equal(u.values.marked_unread, false);
  assert.ok(u.values.last_read_at && u.values.read_receipt_at, "receipt written when the member sends them");
  assert.ok(u.filters.some((f) => f[1] === "user_id" && f[2] === ME), "only the member's own row");
  assert.ok(db.log.some((x) => x.rpc === "mark_delivered" && x.args.who === ME && x.args.cid === CID));
}
{
  const updates = [];
  const db = fake(base({
    profiles: () => ({ data: { id: ME, read_receipts: false } }),
    conversation_members: (q) => { if (q.op === "update") updates.push(q); return { data: [{ user_id: ME }] }; },
  }));
  await m.markReadFor(db, ME, CID);
  assert.equal(updates[0].values.read_receipt_at, undefined, "no receipt when they are off");
}
// Not a member: nothing updated, refused.
assert.equal(await m.markReadFor(fake(base({ conversation_members: () => ({ data: [] }) })), ME, CID), "not_member");
// The database did not answer: the phone must try again, not hear "not a member" and forget the mark.
{
  const down = { data: null, error: { code: "57014", message: "timeout" } };
  assert.equal(await m.markReadFor(fake(base({ conversation_members: () => down })), ME, CID), "unavailable");
  const db = fake(base({ profiles: () => down }));
  assert.equal(await m.markReadFor(db, ME, CID), "unavailable");
  assert.ok(!db.log.some((q) => q.op === "update"), "no read receipt by guess when the member's choice is not known");
}

// ---- mark read later: up to what the notification showed, never further, never back ----
assert.deepEqual(m.readAgo({ conversation: CID }), { ago: null });
assert.deepEqual(m.readAgo({ ago: 90_000 }), { ago: 90_000 });
assert.deepEqual(m.readAgo({ ago: -5 }), { ago: 0 }, "a phone whose clock was set back");
for (const bad of ["1", {}, [], true, Infinity, 1e15]) assert.deepEqual(m.readAgo({ ago: bad }), { status: 400, error: "invalid" });
{
  const updates = [];
  const db = fake(base({
    conversation_members: (q) => { if (q.op === "update") updates.push(q); return { data: [{ user_id: ME }] }; },
  }));
  const before = Date.now();
  assert.equal(await m.markReadFor(db, ME, CID, 3_600_000), "ok");
  const at = Date.parse(updates[0].values.last_read_at);
  assert.ok(at >= before - 3_600_000 && at <= Date.now() - 3_600_000, "a message sent during that hour stays unread");
  assert.equal(updates[0].values.read_receipt_at, updates[0].values.last_read_at, "its sender does not see it as read either");
  const or = updates[0].filters.find((f) => f[0] === "or")[1];
  assert.equal(or, `last_read_at.is.null,last_read_at.lt.${updates[0].values.last_read_at}`);
}
{
  // Opened in the app since: nothing to write, and that is not a refusal.
  const since = (mine) => base({ conversation_members: (q) => (q.op === "update" ? { data: [] } : { data: mine }) });
  assert.equal(await m.markReadFor(fake(since({ user_id: ME })), ME, CID, 60_000), "ok");
  assert.equal(await m.markReadFor(fake(since(null)), ME, CID, 60_000), "not_member");
}

// ---- badge ----
{
  const db = fake(base({
    notifications: () => ({ count: 2 }),
    conversation_members: () => ({ data: [
      { last_read_at: "2026-12-09T01:00:00Z", conversations: { last_message_at: "2026-12-09T02:00:00Z" } },
      { last_read_at: "2026-12-09T03:00:00Z", conversations: { last_message_at: "2026-12-09T02:00:00Z" } },
      { last_read_at: null, conversations: [{ last_message_at: "2026-12-09T02:00:00Z" }] },
    ] }),
  }));
  assert.equal(await m.badgeFor(db, ME), 4);
}

// ---- the APNs payload carries the category for messages only ----
{
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../lib/native-push.ts", import.meta.url), "utf8");
  assert.match(src, /m\.type === "message" \? \{ category: "message" \}/);
  const swift = fs.readFileSync(new URL("../mobile/ios/App/App/NotificationActions.swift", import.meta.url), "utf8");
  assert.match(swift, /static let category = "message"/);
  assert.match(swift, /\/api\/app\/reply/);
  assert.match(swift, /\/api\/app\/read/);
}

console.log("app-reply: ok");
