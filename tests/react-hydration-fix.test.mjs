// The React fix put into Next's own copy of React (scripts/react-hydration-fix.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FILES, fixSource, inBundle } from "../scripts/react-hydration-fix.mjs";

test("every React build Next can use takes the fix, once", () => {
  for (const f of FILES) {
    const src = readFileSync(f, "utf8");
    const out = fixSource(src, f);
    assert.match(out, /resetHooksOnUnwind\((\w+)\);\s*\1 === hydrationParentFiber &&/, f);
    assert.equal(fixSource(out, f), out, `${f}: running it again changes nothing`);
  }
});

test("React with the official fix is left alone; a React we don't know stops the build", () => {
  const official = "case 5:\n resetHooksOnUnwind(next);\n var fiber = next;\n fiber === hydrationParentFiber && 1;\n default:\n unwindInterruptedWork(current, next)";
  assert.equal(fixSource(official), official);
  assert.throws(() => fixSource("function somethingElse() {}"), /35494/);
});

test("the build adds the fix before compiling and checks the result after", () => {
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8"));
  assert.match(scripts.build, /react-hydration-fix\.mjs && .*next build && node scripts\/react-hydration-fix\.mjs --check/);
  assert.ok(inBundle("case 5:rx(n),n===pt&&(ft?(mt(n),null!=n.stateNode&&(ht=n.stateNode)):(mt(n),ft=!0));default:uu(t,n)"));
  assert.ok(!inBundle("case 5:rx(n);default:uu(t,n)"));
});

test("source links carry no bare apostrophe (it would cut the address the weekly check reads)", () => {
  for (const f of ["lib/demarches.ts", "lib/library.ts", "lib/everyday.ts"]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /"https:\/\/[^"\s]*'[^"]*"/, f);
  }
});
