// A page that writes its own <h1> must tell PageHeader so (notHeading): the bar's title then
// stops being a heading, and search engines and screen readers see one h1 per page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

function pages(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...pages(p));
    else if (name === "page.tsx") out.push(p);
  }
  return out;
}

test("pages with their own <h1> mark PageHeader as notHeading", () => {
  const bad = [];
  for (const file of pages("app")) {
    const src = readFileSync(file, "utf8");
    const headers = src.match(/<PageHeader\b[^>]*>/g) ?? [];
    if (!headers.length || !/<h1[\s>]/.test(src)) continue;
    if (headers.some((h) => !/\bnotHeading\b/.test(h))) bad.push(file);
  }
  assert.deepEqual(bad, []);
});
