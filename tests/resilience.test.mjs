// Forced failures: what happens when the network drops, the session ends or a tap repeats.
// Run: node --experimental-strip-types --test tests/resilience.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      yield* files(p);
    } else if (/\.tsx?$/.test(name)) yield p;
  }
}

// A server action called without waiting for it ("void action()") rejects when the phone is offline
// or the site was just updated. Without a catch that is an unhandled rejection on every such call.
test("fire-and-forget server actions in the browser always catch", () => {
  const bad = [];
  for (const root of ["app", "lib"]) {
    for (const f of files(root)) {
      const src = readFileSync(f, "utf8");
      if (!src.startsWith('"use client"')) continue;
      const names = [...src.matchAll(/import \{([^}]*)\} from "@\/lib\/[a-z-]*actions"/g)]
        .flatMap((m) => m[1].split(","))
        .map((x) => x.trim().replace(/^type\s+.*/, "").replace(/\s+as\s+.*/, ""))
        .filter(Boolean);
      const lines = src.split("\n");
      lines.forEach((line, i) => {
        for (const n of names) {
          if (!new RegExp(`\\bvoid ${n}\\(`).test(line)) continue;
          const around = lines.slice(i, i + 14).join("\n");
          if (!/\.catch\(/.test(around)) bad.push(`${f}:${i + 1}  ${line.trim()}`);
        }
      });
    }
  }
  assert.deepEqual(bad, []);
});

test("an action that fails because the session ended says so, with a way to sign in again", () => {
  const src = readFileSync("lib/safe-transition.ts", "utf8");
  assert.match(src, /"signedOut"/);
  assert.match(src, /sessionEnded\(\)/);
  assert.match(src, /\/connexion\?next=/);
});

test("a direct message that cannot leave stays on screen with a retry, and goes when back online", () => {
  const src = readFileSync("app/(app)/messages/[id]/chat.tsx", "utf8");
  assert.match(src, /Non envoyé · Réessayer/);
  assert.match(src, /addEventListener\("online", again\)/);
  // Two messages sent in the same millisecond keep two names.
  assert.doesNotMatch(src, /id: `tmp-\$\{Date\.now\(\)\}`/);
  // An "ok" already on screen does not swallow the "ok" being sent.
  assert.match(src, /const fresh = rows\.filter\(\(r\) => !byId\.has\(r\.id\)\)/);
});

test("ids from the page are checked before they reach a query", () => {
  const src = readFileSync("lib/actions.ts", "utf8");
  for (const fn of ["toggleFollow", "toggleBlock", "toggleMute"]) {
    const body = src.slice(src.indexOf(`export async function ${fn}(`), src.indexOf(`export async function ${fn}(`) + 400);
    assert.match(body, /isId\(userId\)/, fn);
  }
  assert.match(src.slice(src.indexOf("async function toggle("), src.indexOf("async function toggle(") + 300), /isId\(postId\)/);
});

test("post drafts are kept per place and forgotten once published", async () => {
  const mem = new Map();
  globalThis.window = globalThis;
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const { getPostDraft, setPostDraft, postDraftKey } = await import("../lib/post-drafts.ts");
  assert.equal(postDraftKey(null, null), "post");
  assert.equal(postDraftKey("a", null), "reply:a");
  assert.equal(postDraftKey(null, "b"), "quote:b");
  setPostDraft("post", "Bonjour Cocody");
  setPostDraft("reply:a", "Merci");
  assert.equal(getPostDraft("post"), "Bonjour Cocody");
  assert.equal(getPostDraft("reply:a"), "Merci");
  setPostDraft("post", "");
  assert.equal(getPostDraft("post"), "");
  assert.equal(getPostDraft("reply:a"), "Merci");
  // A broken store never breaks the box.
  mem.set("post-drafts", "{not json");
  assert.equal(getPostDraft("post"), "");
});

test("pages that only send elsewhere do it before rendering (no #310 flash on a direct visit)", async () => {
  const { default: config } = await import("../next.config.js");
  const list = await config.redirects();
  assert.ok(list.some((r) => r.source === "/mes-elus" && r.destination === "/ma-commune"));
  const tour = readFileSync("app/components/guide/tour.tsx", "utf8");
  assert.ok(!tour.includes('router.push("/mes-elus")'), "the tour goes straight to Ma commune");
  assert.match(readFileSync("app/(app)/ma-commune/page.tsx", "utf8"), /id="elus"/);
});

test("the offline screen speaks the site's language, not only the phone's", () => {
  const sw = readFileSync("public/sw.js", "utf8");
  assert.match(sw, /meta: "pq-meta-v1"/);
  assert.match(sw, /async function offlinePage[\s\S]*await chosenLang\(\)/);
  const strip = readFileSync("app/components/shell/offline-strip.tsx", "utf8");
  assert.match(strip, /caches\.open\("pq-meta-v1"\)[\s\S]*"\/__lang"/);
});

// Words typed in the last moment before leaving (swipe back, another tab, app put away) are kept:
// the delayed save is written at once when the box goes away or the page is hidden.
test("drafts keep the last words typed before leaving", async () => {
  const saver = readFileSync("lib/use-draft-saver.ts", "utf8");
  assert.match(saver, /addEventListener\("pagehide"/);
  assert.match(saver, /visibilitychange/);
  assert.match(saver, /return \(\) => \{[\s\S]*flush\(\);\s*\};/);
  for (const f of ["app/(app)/messages/[id]/chat.tsx", "app/components/composer.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /useDraftSaver\(/, f);
    // Sent words must not come back as a draft.
    assert.match(src, /draftSaver\.discard\(\)/, f);
    assert.doesNotMatch(src, /setTimeout\(\(\) => set(Post)?Draft\(/, f);
  }
  // An unsent reply shows on its post's reply button, and the button hears the change at once.
  const fired = [];
  globalThis.dispatchEvent = (e) => fired.push(e.type);
  const { setPostDraft, POST_DRAFTS_EVENT } = await import("../lib/post-drafts.ts");
  setPostDraft("reply:z", "pas fini");
  assert.ok(fired.includes(POST_DRAFTS_EVENT));
  assert.match(readFileSync("app/components/post/post-card.tsx", "utf8"), /useHasPostDraft\(postDraftKey\(post\.id\)\)/);
});

// A phone has two boxes for a new post (the Publier window and the home page's box) and they swap
// when it turns sideways: the box that is not being typed in follows the kept draft, so the words
// are where the person looks. Writing the same words again must not echo between the boxes.
test("every box of a place shows the same draft, without echoes", async () => {
  const fired = [];
  globalThis.dispatchEvent = (e) => fired.push(e.type);
  const { setPostDraft, getPostDraft, POST_DRAFTS_EVENT } = await import("../lib/post-drafts.ts");
  setPostDraft("post", "Bonjour Bouaké");
  const n = fired.filter((t) => t === POST_DRAFTS_EVENT).length;
  setPostDraft("post", "Bonjour Bouaké");
  assert.equal(fired.filter((t) => t === POST_DRAFTS_EVENT).length, n, "same words again tell no one");
  assert.equal(getPostDraft("post"), "Bonjour Bouaké");
  setPostDraft("post", "");
  setPostDraft("post", "   ");
  assert.equal(fired.filter((t) => t === POST_DRAFTS_EVENT).length, n + 1, "clearing twice tells once");
  const src = readFileSync("app/components/composer.tsx", "utf8");
  assert.match(src, /addEventListener\(POST_DRAFTS_EVENT, follow\)/);
  // The box being typed in is never overwritten, nor words typed only in this box.
  assert.match(src, /if \(typingHere\) return;/);
  assert.match(src, /cur === before \|\| !cur\.trim\(\)/);
});

test("a box filled while hidden is not squeezed to nothing", () => {
  const src = readFileSync("app/components/composer.tsx", "utf8");
  assert.match(src, /if \(el\.scrollHeight\) el\.style\.height = /);
});
