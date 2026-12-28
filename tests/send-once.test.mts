// A message sent again because the answer to the first try was lost must not arrive twice, a slow
// database must not empty the sitemap, and nothing on the way may drop the key that makes it safe.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { messageIdFor, postIdFor } from "@/lib/app-messages";
import { newSendKey } from "@/lib/send-key";
import { withRetries } from "@/lib/with-retries";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const uid = "11111111-1111-4111-8111-111111111111";
const cid = "22222222-2222-4222-8222-222222222222";

test("a message's name is one the server accepts, and never the same twice", () => {
  const keys = Array.from({ length: 200 }, newSendKey);
  assert.equal(new Set(keys).size, 200);
  assert.ok(keys.every((k) => messageIdFor(uid, cid, k)));
});

test("phones without crypto.randomUUID get a valid name too", () => {
  const real = crypto.randomUUID;
  Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
  try {
    const k = newSendKey();
    assert.match(k, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    Object.defineProperty(crypto, "randomUUID", { value: real, configurable: true });
  }
});

test("the same key is the same message; another member or conversation is not", () => {
  const k = newSendKey();
  assert.equal(messageIdFor(uid, cid, k), messageIdFor(uid, cid, k));
  assert.notEqual(messageIdFor(uid, cid, k), messageIdFor(cid, cid, k));
  assert.notEqual(messageIdFor(uid, cid, k), messageIdFor(uid, uid, k));
});

test("every message the page sends carries its key", () => {
  const chat = read("app/(app)/messages/[id]/chat.tsx");
  // One way out for texts, photos, voice notes, stickers and GIFs: the outbox, with the key.
  assert.doesNotMatch(chat, /\bsendMessage\b/);
  assert.equal(chat.match(/\bsendKept\(/g)?.length, 1);
  assert.match(read("lib/dm-outbox.ts"), /sendMessage\([^\n]*sendKeyOf\(m\)\)/);
  assert.match(read("app/components/share/send-to-chat.tsx"), /sendToChats\([^\n]*sending\.current\.key\)/);
  assert.match(read("lib/share-actions.ts"), /sendMessage\([^\n]*, key\)/);
});

test("a read that fails is tried again, and gives up with its error", async () => {
  let n = 0;
  assert.equal(await withRetries(async () => { if (++n < 3) throw new Error("slow"); return "ok"; }, [1, 1]), "ok");
  assert.equal(n, 3);
  await assert.rejects(withRetries(async () => { throw new Error("down"); }, [1]), /down/);
});

test("the sitemap never answers with a short list when the database is slow", () => {
  const s = read("app/sitemap.ts");
  assert.match(s, /officials\.error \?\? jobs\.error/);
  assert.match(s, /NEXT_PHASE !== "phase-production-build"\) throw/);
});

test("a post published again after a lost answer is the same post", () => {
  const k = newSendKey();
  assert.equal(postIdFor(uid, k), postIdFor(uid, k));
  assert.notEqual(postIdFor(uid, k), postIdFor(cid, k));
  assert.notEqual(postIdFor(uid, k), postIdFor(uid, newSendKey()));
  assert.equal(postIdFor(uid, "not-a-key"), null);
  assert.equal(postIdFor(uid, undefined), null);
  assert.match(postIdFor(uid, k)!, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("every way to publish carries the key, and a second tap waits for the first", () => {
  const composer = read("app/components/composer.tsx");
  assert.equal(composer.match(/\bcreatePost\(/g)?.length, 1);
  assert.match(composer, /createPost\(\{ \.\.\.post, key: sendKey\.current\.key \}\)/);
  assert.match(composer, /if \(!canPost \|\| sending\.current\) return;\s*sending\.current = true;/);
  assert.match(read("app/api/app/share/route.ts"), /postIdFor\(uid, form\.get\("key"\)\)/);
  const share = read("mobile/android/app/src/main/java/com/politiqueci/app/ShareActivity.java");
  assert.match(share, /\n\s*field\(out, boundary, "key", sendKey\);/);
});

test("what has not left is kept on the phone, leaves from any screen, and goes with the account", () => {
  assert.match(read("app/(app)/layout.tsx"), /<OutboxSender viewerId=\{viewer\.id\} \/>/);
  assert.match(read("lib/sign-out.ts"), /deleteDatabase\("pq-outbox"\)/);
  const box = read("lib/dm-outbox.ts");
  assert.match(box, /const DB = "pq-outbox"/);
  // Taken out only once the server has answered.
  assert.match(box, /if \(r\.ok\) \{\s*await letGo\(k\.id\);/);
});
