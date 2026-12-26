// Next's Router keeps count of its hooks when a page redirects (scripts/next-router-fix.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FILES, fixSource } from "../scripts/next-router-fix.mjs";

test("in Router, the hook that can wait is the only one: the rest lives in a child", () => {
  for (const f of FILES) {
    const out = fixSource(readFileSync(f, "utf8"), f);
    const router = out.match(/function Router\(param\) \{([\s\S]*?)\n\}/)[1];
    assert.equal([...router.matchAll(/\buse[A-Z]\w*\)?\(/g)].length, 1, f);
    assert.match(out, /function RouterView\(param\) \{\s*let \{ actionQueue, assetPrefix, globalError, pqRouterState: state \} = param;\s*const \{ canonicalUrl \} = state;/, f);
    assert.equal(fixSource(out, f), out, `${f}: running it again changes nothing`);
  }
});

test("a Next we don't know stops the build, and the build checks the result", () => {
  assert.throws(() => fixSource("function somethingElse() {}"), /next-router-fix/);
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  assert.match(scripts.build, /next-router-fix\.mjs && next build && .*next-router-fix\.mjs --check$/);
});
