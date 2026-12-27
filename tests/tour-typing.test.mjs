// The guided tour never opens over words being written on the home page (a computer's inline box).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the tour waits while a post is being written", () => {
  const src = readFileSync("app/components/guide/guides.tsx", "utf8");
  const covered = src.slice(src.indexOf("function covered()"), src.indexOf("export function Guides"));
  assert.match(covered, /document\.activeElement/);
  assert.match(covered, /querySelectorAll\("textarea"\)/);
});
