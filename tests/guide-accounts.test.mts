// The tour's record follows the account (lib/guide.ts accountTourKey).
// Run: node --experimental-strip-types --import ./tests/alias-loader.mjs --test tests/guide-accounts.test.mts
import { test } from "node:test";
import assert from "node:assert/strict";

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};

const { accountTourKey, guideDue, guideDone, TOUR_KEY } = await import("@/lib/guide");

test("an account from before keeps what the phone remembered", () => {
  store.clear();
  store.set(TOUR_KEY, JSON.stringify({ shown: 1, done: "end" }));
  const key = accountTourKey("old", "2026-11-20T10:00:00Z");
  assert.equal(key, `${TOUR_KEY}:old`);
  assert.equal(guideDue(key), false);
});

test("a new account starts fresh, even where another account finished the tour", () => {
  store.clear();
  store.set(TOUR_KEY, JSON.stringify({ shown: 3, done: "never" }));
  const key = accountTourKey("new", "2026-12-09T08:00:00Z");
  assert.equal(guideDue(key), true);
});

test("each account settles its own tour", () => {
  store.clear();
  const a = accountTourKey("a", "2026-12-10T00:00:00Z");
  const b = accountTourKey("b", "2026-12-10T00:00:00Z");
  guideDone(a, "never");
  assert.equal(guideDue(a), false);
  assert.equal(guideDue(b), true);
});

test("the old record is copied once, not again over the account's own", () => {
  store.clear();
  store.set(TOUR_KEY, JSON.stringify({ shown: 0 }));
  const key = accountTourKey("old", "2026-11-01T00:00:00Z");
  guideDone(key, "end");
  accountTourKey("old", "2026-11-01T00:00:00Z");
  assert.equal(guideDue(key), false);
});
