// An arrow effect without braces returns whatever its body returns, and React keeps that as the
// effect's cleanup. A call that returns a Promise (or anything else that is not a function) then
// crashes the page when the effect is cleaned up: the DM photo viewer did exactly that when a
// photo was swiped away. setState calls return undefined and are fine; anything else must use
// braces.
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
    } else if (/\.(tsx?|mjs)$/.test(name)) yield p;
  }
}

test("no effect returns the result of a call as its cleanup", () => {
  const bad = [];
  for (const root of ["app", "lib"]) {
    for (const f of files(root)) {
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          const m = line.match(/use(?:Layout|Insertion)?Effect\(\s*\(\)\s*=>\s*(?:void\s+)?([\w.?]+)\s*\(/);
          if (m && !/^set[A-Z]\w*$/.test(m[1]) && !/\bvoid\s/.test(line)) bad.push(`${f}:${i + 1}  ${line.trim()}`);
        });
    }
  }
  assert.deepEqual(bad, [], "wrap these effect bodies in braces:\n" + bad.join("\n"));
});
