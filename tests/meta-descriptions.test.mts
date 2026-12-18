// Search snippets: whole words, at most ~158 characters, and the public section pages each
// describe themselves instead of falling back to the site's generic sentence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { clipDescription } from "../lib/meta-text.ts";

test("short text is kept as is (spaces tidied)", () => {
  assert.equal(clipDescription("  Abobo,   la commune  "), "Abobo, la commune");
});

test("long text is cut on a word boundary with an ellipsis", () => {
  const long = "La commune qui ne dort jamais, et le premier musée d'art contemporain du pays. Deuxième commune la plus peuplée du district d'Abidjan, Abobo est née autour d'une des premières gares de la ligne Abidjan-Niger.";
  const out = clipDescription(long);
  assert.ok(out.length <= 158, `length ${out.length}`);
  assert.ok(out.endsWith("…"));
  const words = new Set(long.split(/\s+/).map((w) => w.replace(/[,.]$/, "")));
  const last = out.slice(0, -1).split(" ").pop()!.replace(/[,.]$/, "");
  assert.ok(words.has(last), `last word "${last}" was cut in half`);
});

test("no trailing punctuation before the ellipsis", () => {
  const out = clipDescription("mot ".repeat(30) + "fin, " + "x".repeat(200), 130);
  assert.doesNotMatch(out, /[,;:.\s]…$/);
});

const pages: Record<string, string> = {
  numeros: "app/(app)/ma-commune/numeros/page.tsx",
  explorer: "app/(app)/explorer/page.tsx",
  direct: "app/(app)/direct/page.tsx",
  elections: "app/(app)/demarches/elections/page.tsx",
};
for (const [name, path] of Object.entries(pages)) {
  test(`${name} has its own description in both languages, within 160 characters`, () => {
    const src = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    const meta = src.slice(src.indexOf("generateMetadata"), src.indexOf("generateMetadata") + 1200);
    const texts = [...meta.matchAll(/\?\s*"([^"]{40,})"\s*:\s*"([^"]{40,})"/g)].flatMap((m) => [m[1], m[2]]);
    assert.ok(meta.includes("description"), "no description");
    assert.ok(texts.length >= 2, "description must exist in French and English");
    for (const t of texts) assert.ok(t.length <= 160, `${t.length} chars: ${t}`);
  });
}

test("Découvertes descriptions are clipped on words, not sliced", () => {
  const src = readFileSync(new URL("../app/(app)/decouvertes/[slug]/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /intro\}`\.slice\(/);
  assert.match(src, /clipDescription\(/);
});
