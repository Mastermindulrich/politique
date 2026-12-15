import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the iOS diagnostics endpoint answers 400, not 500, to a body that parses but is not an object", () => {
  const src = read("app/api/app/diagnostics/route.ts");
  const parse = src.indexOf("JSON.parse(text)");
  const guard = src.indexOf('typeof body !== "object"');
  const use = src.indexOf("body.kind");
  assert.ok(parse > 0 && guard > parse && use > guard, "the object check sits between JSON.parse and the first body.kind");
  assert.match(src, /Array\.isArray\(body\)/);
});

test("web vibration waits for the first tap (Chrome logs an error otherwise)", () => {
  const src = read("lib/haptics.ts");
  assert.match(src, /userActivation/);
  assert.doesNotMatch(src, /void navigator\.vibrate\(/);
});
