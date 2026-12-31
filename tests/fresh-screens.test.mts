// Moving between screens (2026-12-27): what may open from an old copy, and how a feed catches up.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { holdsServerError, longMemory, oldAfter } from "../lib/screen-memory.ts";
import { mergeFeed } from "../lib/merge-feed.ts";
import { corrected, didNow } from "../lib/server-value.ts";


const id = "0b43d176-c2d6-453b-9b0d-93ce8acf9c2d";
const post = (n: string, at: string, likes = 0) => ({ id: n, created_at: at, like_count: likes }) as never;

test("screens that are read open from memory, forms and staff pages never from an old copy", () => {
  for (const p of ["/accueil", "/messages", `/messages/${id}`, `/p/${id}`, "/u/aya_kone", "/ma-commune/pharmacies", "/demarches/emplois", `/demarches/emplois/${id}`, "/notifications"]) assert.ok(longMemory(p), p);
  for (const p of ["/parametres", "/controle", "/admin", "/partager", "/messages/nouveau", `/messages/${id}/infos`, "/direct/nouveau", `/direct/${id}`, "/demarches/emplois/publier", "/demarches/emplois/mon-espace", "/listes/nouvelle", "/connexion", "/inscription", "/bienvenue"]) assert.ok(!longMemory(p), p);
  assert.ok(oldAfter("/messages") < oldAfter("/accueil"));
});

test("a feed catching up keeps its order and pages, and only grows on top for a reader at the top", () => {
  const shown = [post("b", "2026-12-27T10:00"), post("a", "2026-12-27T09:00"), post("old", "2026-12-01T00:00")];
  const sent = [post("c", "2026-12-27T11:00"), post("a", "2026-12-27T09:00", 5), post("z", "2026-12-26T00:00"), post("b", "2026-12-27T10:00", 2)];
  const top = mergeFeed(shown, sent, true) as { id: string; like_count: number }[];
  assert.deepEqual(top.map((p) => p.id), ["c", "b", "a", "old"]);
  assert.deepEqual(top.map((p) => p.like_count), [0, 2, 5, 0]);
  assert.deepEqual(mergeFeed(shown, sent, false).map((p) => p.id), ["b", "a", "old"]);
  assert.deepEqual(mergeFeed([], sent, false).length, 4);
});

test("a like given on one screen shows on the older copy of another, once", () => {
  assert.deepEqual(corrected("like:1", false, 3), { on: false, count: 3 });
  didNow("like:1", true);
  assert.deepEqual(corrected("like:1", false, 3), { on: true, count: 4 });
  assert.deepEqual(corrected("like:1", true, 4), { on: true, count: 4 });
  didNow("like:1", false);
  assert.deepEqual(corrected("like:1", false, 3), { on: false, count: 3 });
});

test("the router's memory and its keeper go together", () => {
  const config = readFileSync("next.config.js", "utf8");
  assert.match(config, /staleTimes: \{ dynamic: 1800, static: 1800 \}/);
  assert.match(readFileSync("app/components/shell/shell.tsx", "utf8"), /<KeepScreensFresh tabs=/);
});

test("nothing the page does by itself goes through a server action", () => {
  // A tap that meets one empties the router's memory: these three use app/api/seen.
  assert.doesNotMatch(readFileSync("lib/actions.ts", "utf8"), /function (recordViews|markConversationRead)/);
  for (const f of ["app/components/feed.tsx", "app/(app)/messages/[id]/chat.tsx", "app/components/shell/activity-ping.tsx"]) assert.match(readFileSync(f, "utf8"), /tellSeen\(/, f);
});

test("every section answers a tap with its outline", () => {
  for (const d of ["ma-commune", "demarches", "bibliotheque", "decouvertes", "elus", "direct", "listes", "messages", "messages/[id]", "notifications", "parametres", "p/[id]", "u/[handle]"]) assert.ok(existsSync(`app/(app)/${d}/loading.tsx`), d);
  // A page with sub-pages of its own answers for them too.
  for (const d of readdirSync("app/(app)/ma-commune", { withFileTypes: true })) if (d.isDirectory() && existsSync(`app/(app)/ma-commune/${d.name}/page.tsx`)) assert.ok(existsSync(`app/(app)/ma-commune/${d.name}/loading.tsx`), d.name);
});

test("an answer with a failed read inside is told from a normal one", () => {
  assert.ok(holdsServerError('1:"$Sreact.fragment"\n7:E{"digest":"2338571163"}\n'));
  assert.ok(holdsServerError('5:I[4617,["1","static/chunks/1.js"],"LoadFailed"]\n'));
  assert.match(readFileSync("app/components/ui/load-failed.tsx", "utf8"), /"use client"[\s\S]*export function LoadFailed/);
  assert.ok(!holdsServerError('7:E{"digest":"NEXT_HTTP_ERROR_FALLBACK;404"}\n'));
  assert.ok(!holdsServerError('7:E{"digest":"NEXT_REDIRECT;replace;/accueil;307;"}\n'));
  assert.ok(!holdsServerError('7:["$","p",null,{"children":"rien"}]\n'));
});

test("home draws its first posts before the rest, except where a place in the list is put back", () => {
  const feed = readFileSync("app/components/feed.tsx", "utf8");
  assert.match(feed, /useAfterFirstDraw\(\(restored\.current\?\.scrollY \?\? 0\) > 0\)/);
  // While only the first posts are there, the end of the list is close: it must not ask for more.
  assert.match(feed, /\{whole && !done && !failed && !pending && \(\s*<div ref=\{sentinel\}/);
  // What the server sends is whole: readers without scripts and search engines see every post.
  // Nor is a screen reached by a step back cut short: the place in it would be lost.
  assert.match(readFileSync("lib/use-after-first-draw.ts", "utf8"), /useState\(\(\) => now \|\| !byTap \|\| cameBack\(\)\)/);
  assert.match(readFileSync("lib/use-after-first-draw.ts", "utf8"), /useSyncExternalStore\(never, \(\) => true, \(\) => false\)/);
});
