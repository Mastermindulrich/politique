import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isSeen } from "../lib/seen.ts";
import { hrefFor, type NotifType } from "../lib/notify.ts";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const P = "0b9cb19c-4eb8-4f6b-9cbe-c72cc086d0f5", Q = "94ba1f00-29c7-4f22-9a58-2b018a39242a";
const see = (type: NotifType, where: string, o: { post?: string; ref?: string; handle?: string; shown?: string[] } = {}) => {
  const n = { type, post_id: o.post ?? null, ref_id: o.ref ?? null };
  return isSeen(n, hrefFor({ ...n, actorHandle: o.handle }), `https://www.politique-ci.com${where}`, new Set(o.shown));
};

test("opening what a notification is about marks it seen, whatever the way in", () => {
  assert.ok(see("like", `/p/${P}`, { post: P }));
  assert.ok(see("reply", `/p/${P}?x=1`, { post: P }));
  // A live that is over sends on to its post.
  assert.ok(see("live", `/p/${P}`, { post: P }));
  assert.ok(see("live", `/direct/${P}`, { post: P }));
  assert.ok(see("follow", "/u/awa", { handle: "awa" }));
  assert.ok(see("pharmacy", "/ma-commune/pharmacies?commune=3"));
  assert.ok(see("interpellation_answer", `/interpellations/${Q}`, { ref: Q }));
  assert.ok(see("verification", "/parametres#verification"));
});

test("nothing else is touched", () => {
  assert.ok(!see("like", `/p/${Q}`, { post: P }));
  assert.ok(!see("follow", "/u/kofi", { handle: "awa" }));
  assert.ok(!see("verification", "/parametres#langue"));
  assert.ok(!see("report_update", "/idees"));
  assert.ok(!see("price", "/ma-commune/pharmacies"));
});

test("a post read in the feed is seen; one's own liked post scrolling by is not", () => {
  assert.ok(see("following_post", "/accueil", { post: P, shown: [P] }));
  assert.ok(see("mention", "/accueil", { post: P, shown: [P] }));
  assert.ok(!see("following_post", "/accueil", { post: P, shown: [Q] }));
  assert.ok(!see("like", "/accueil", { post: P, shown: [P] }));
  assert.equal(read("app/components/post/post-card.tsx").match(/data-post-id=\{post\.id\}/g)?.length, 2);
});

test("a live's card is closed even when its token comes after the end", () => {
  const la = read("lib/live-activity.ts");
  // kept until the phone was told
  assert.match(la, /if \(x !== "error"\) done\.push/);
  assert.match(la, /if \(error\) return 0; \/\/ not known/);
  const route = read("app/api/app/live-activity/route.ts");
  assert.ok(route.indexOf(".upsert(") < route.indexOf('from("lives")'), "the token is kept before the live is looked at");
  assert.match(route, /over: true/);
  assert.match(read("app/api/app/open/route.ts"), /platform === "ios"\) after\(\(\) => closeOverCards\(viewer\.id\)/);
  assert.match(read("app/api/cron/daily/route.ts"), /closeOverCards\(\)/);
  const swift = read("mobile/ios/App/App/LiveActivities.swift");
  assert.match(swift, /beginBackgroundTask/);
  assert.match(swift, /json\["over"\] as\? Bool == true \{ over\(\) \}/);
});
