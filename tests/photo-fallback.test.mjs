// Photos that live on other sites (Wikimedia, Openverse, news sites) and profile photos can vanish
// or fail on a weak network: each has something to show in their place, never a broken picture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const files = readdirSync("app", { recursive: true }).filter((f) => f.endsWith(".tsx")).map((f) => `app/${f}`);
const tags = (src, name) => src.match(new RegExp(`<${name}\\b[\\s\\S]*?/>`, "g")) ?? [];

test("a photo from another site always has a fallback", () => {
  const outside = /src=\{(photoUrl\(|photoSrc\(|link\.image|card\.image)/;
  let seen = 0;
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    for (const t of tags(src, "img")) assert.doesNotMatch(t, outside, `${f}: use SmartImg with a fallback`);
    for (const t of tags(src, "SmartImg").filter((x) => outside.test(x))) {
      seen++;
      assert.match(t, /fallback=\{/, `${f}: ${t.slice(0, 80)}`);
    }
  }
  assert.ok(seen >= 9, `found only ${seen}`);
});

test("a profile photo that cannot load shows the initials", () => {
  assert.match(readFileSync("app/components/ui/avatar.tsx", "utf8"), /<SmartImg src=\{src\} fallback=\{letters\}/);
});
