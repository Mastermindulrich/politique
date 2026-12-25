import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("a guide's code is loaded before the last look at what covers the screen", () => {
  const src = readFileSync(new URL("../app/components/guide/guides.tsx", import.meta.url), "utf8");
  assert.match(src, /const ready = await [^\n]+\n\s*if \(!ready \|\| !clear\(\) \|\| openingUsed\(account\)\) return;\n\s*takeOpening\(account\)/);
});

test("the guides promise video effects only where calls have them", () => {
  const read = (f: string) => readFileSync(new URL(`../app/components/guide/${f}`, import.meta.url), "utf8");
  assert.match(read("whats-new.tsx"), /filter\(\(s\) => callFx \|\| !s\.effects\)/);
  assert.match(read("tour.tsx"), /\$\{callFx \? " effets vidéo," : ""\}/);
  assert.match(read("guides.tsx"), /nativeRtcAvailable\(\)/);
});
