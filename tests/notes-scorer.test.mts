// Pure checks: Notes de contexte scoring (bridging). Run: node --experimental-strip-types tests/notes-scorer.test.mts
import { scoreNotes, type Rating } from "../lib/notes-scorer.ts";

let passed = 0;
const ok = (c: boolean, m: string) => { if (!c) throw new Error(`ASSERT ${m}`); passed++; };

// Two camps of 15 people who disagree on most things, plus 20 "background" partisan notes each
// camp rates its own way: that is what lets the model learn who is on which side.
const A = Array.from({ length: 15 }, (_, i) => `a${i}`);
const B = Array.from({ length: 15 }, (_, i) => `b${i}`);
const ratings: Rating[] = [];
const rate = (note: string, who: string[], value: number) => who.forEach((rater) => ratings.push({ note, rater, value }));
for (let i = 0; i < 10; i++) { rate(`pa${i}`, A, 1); rate(`pa${i}`, B, 0); rate(`pb${i}`, B, 1); rate(`pb${i}`, A, 0); }

rate("both", A, 1); rate("both", B, 1);                       // helpful to everyone
rate("onlyA", A, 1); rate("onlyA", B, 0);                     // one side only
rate("bad", A, 0); rate("bad", B, 0);                         // nobody finds it helpful
rate("mixed", A.slice(0, 10), 1); rate("mixed", B.slice(0, 10), 0.5);
rate("few", A.slice(0, 3), 1); rate("few", B.slice(0, 1), 1); // too few ratings yet

const s = scoreNotes(ratings);
const st = (n: string) => s.get(n)!.status;
ok(st("both") === "utile", `note rated helpful by both sides is shown (${JSON.stringify(s.get("both"))})`);
ok(st("onlyA") === "en_attente", `note rated helpful by one side only is not shown (${JSON.stringify(s.get("onlyA"))})`);
ok(Math.abs(s.get("onlyA")!.factor) > Math.abs(s.get("both")!.factor), "a one-sided note has the larger factor");
ok(st("bad") === "pas_utile", `note nobody likes is marked not helpful (${JSON.stringify(s.get("bad"))})`);
ok(st("few") === "en_attente", "fewer than 5 ratings stays waiting");
ok(st("pa0") !== "utile" && st("pb0") !== "utile", "partisan notes are never shown");
ok(s.get("both")!.count === 30, "count of ratings");

// A crowd of 40 brand-new accounts (one rating each) cannot push a one-sided note.
const crowd = Array.from({ length: 40 }, (_, i) => `new${i}`);
const brigade = [...ratings];
crowd.forEach((rater) => brigade.push({ note: "onlyA", rater, value: 1 }));
ok(scoreNotes(brigade).get("onlyA")!.status === "en_attente", "new accounts in bulk change nothing");

// Same input, same result.
ok(JSON.stringify([...scoreNotes(ratings)]) === JSON.stringify([...s]), "deterministic");
ok(scoreNotes([]).size === 0, "no ratings, no scores");
console.log(`notes-scorer OK: ${passed} checks passed`);
