// node --experimental-strip-types --import ./tests/alias-loader.mjs --test tests/pharmacies-week.test.mts
// On Saturday both last week's and the new week's lists are in the database. Every place that
// shows "on duty" pharmacies must keep only the list in force, decided over the whole list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const { keepNewestWeek } = await import("../lib/data/everyday.ts");

const ABJ = "https://www.pharmacies-de-garde.ci/abidjan/";
const INT = "https://www.pharmacies-de-garde.ci/interieur/";
const row = (name: string, source_url: string, starts_on: string) => ({ name, source_url, source_label: "pharmacies-de-garde.ci", starts_on });

test("Saturday after the update: last week's rows are dropped, per list", () => {
  const rows = [row("MERMOZ", ABJ, "2026-12-12"), row("NOUVELLE", ABJ, "2026-12-19"), row("BOUAKE", INT, "2026-12-19")];
  assert.deepEqual(keepNewestWeek(rows, rows).map((r) => r.name), ["NOUVELLE", "BOUAKE"]);
});

test("a search that only matched last week's pharmacy gives nothing", () => {
  const weeks = [row("x", ABJ, "2026-12-12"), row("y", ABJ, "2026-12-19")];
  assert.deepEqual(keepNewestWeek([row("MERMOZ", ABJ, "2026-12-12")], weeks), []);
});

test("Saturday before the update: last week's list stays (still in force until 8 AM)", () => {
  const rows = [row("MERMOZ", ABJ, "2026-12-12"), row("BOUAKE", INT, "2026-12-19")];
  assert.deepEqual(keepNewestWeek(rows, rows).map((r) => r.name), ["MERMOZ", "BOUAKE"]);
});

test("pharmacies_garde is read for display only through lib/data/everyday.ts", () => {
  const allowed = new Set(["lib/data/everyday.ts", "lib/pharmacy-import.ts", "lib/notify-detail.ts"]);
  const bad: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(f) && !allowed.has(p) && /from\(\s*["']pharmacies_garde["']\s*\)\s*\.select/.test(readFileSync(p, "utf8"))) bad.push(p);
    }
  };
  walk("app");
  walk("lib");
  assert.deepEqual(bad, [], "use pharmaciesNow / searchPharmacies so last week's list never shows as on duty");
});
