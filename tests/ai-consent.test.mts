import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { summons } from "../lib/summons.ts";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("a text only goes to the AI company after a notice that names it and a yes", () => {
  const notice = read("app/components/ai-consent.ts");
  assert.equal(notice.match(/Anthropic/g)!.length >= 4, true);
  const composer = read("app/components/composer.tsx");
  assert.ok(composer.indexOf('summons(text) && !(await aiOk("assistant"))') < composer.indexOf("await createPost("));
  const translate = read("app/components/post/translatable-text.tsx");
  assert.match(translate, /if \(!\(await aiOk\("translate"\)\)\) return;\s*start\(async \(\) => \{\s*const r = await translatePost\(/);
});

test("@politique is recognised as its own word only", () => {
  for (const t of ["@politique vrai ?", "Est-ce vrai @Politique", "(@POLITIQUE)"]) assert.equal(summons(t), true, t);
  for (const t of ["@politique_ci", "mail@politique.ci", "politique"]) assert.equal(summons(t), false, t);
});
