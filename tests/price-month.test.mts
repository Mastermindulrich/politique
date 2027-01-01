// The monthly price list: which month comes next, its exact days, and its source in both languages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { monthIsDue, monthRange, monthSource, monthToEnter, priceSource } from "@/lib/price-month";

test("the month to enter: this one while it is missing, else the next", () => {
  const dec = [{ valid_from: "2026-11-01" }, { valid_from: "2026-12-01" }];
  assert.equal(monthToEnter(dec, "2026-12-31"), "2027-01");
  assert.equal(monthToEnter(dec, "2027-01-01"), "2027-01");
  assert.equal(monthToEnter(dec, "2027-02-03"), "2027-02");
  assert.equal(monthToEnter([...dec, { valid_from: "2027-01-01" }], "2026-12-31"), "2027-02");
  assert.equal(monthToEnter([], "2027-01-01"), "2027-01");
});

test("a month runs to its real last day", () => {
  assert.deepEqual(monthRange("2027-01"), { from: "2027-01-01", to: "2027-01-31" });
  assert.deepEqual(monthRange("2027-02"), { from: "2027-02-01", to: "2027-02-28" });
  assert.deepEqual(monthRange("2028-02"), { from: "2028-02-01", to: "2028-02-29" });
  assert.deepEqual(monthRange("2026-12"), { from: "2026-12-01", to: "2026-12-31" });
});

test("English readers get the whole source line in English", () => {
  const fr = monthSource("Linfodrome", "2027-01");
  assert.equal(fr, "Prix maxima du ministère des Mines, du Pétrole et de l'Énergie (Direction générale des hydrocarbures), rapportés par Linfodrome, janvier 2027");
  assert.equal(priceSource(fr, "fr"), fr);
  assert.equal(priceSource(fr, "en"), "Maximum prices set by the Ministry of Mines, Petroleum and Energy (Directorate General of Hydrocarbons), reported by Linfodrome, January 2027");
  assert.match(priceSource("Prix maxima du ministère des Mines, du Pétrole et de l'Énergie (Direction générale des hydrocarbures), rapportés par Koaci, 1er décembre 2026", "en"), /reported by Koaci, 1 December 2026$/);
});

test("the source line always fits the 160 characters the database keeps", () => {
  for (let m = 1; m <= 12; m++) assert.ok(monthSource("x".repeat(24), `2027-${String(m).padStart(2, "0")}`).length <= 160);
});

test("next month's form opens in the last days of the month, a missing month's at once", () => {
  assert.equal(monthIsDue("2027-02", "2027-01-20"), false);
  assert.equal(monthIsDue("2027-02", "2027-01-30"), true);
  assert.equal(monthIsDue("2027-01", "2027-01-04"), true);
});
