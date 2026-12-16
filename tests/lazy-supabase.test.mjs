// The Supabase browser library is ~64 KB (gzip). Components that sit on the home page or the
// jobs pages must load it on demand (lib/supabase/lazy.ts), never with a static import: a
// static import in app/components/jobs.tsx made /accueil 297 KB instead of 233 KB.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const LAZY_ONLY = ["app/components/jobs.tsx", "app/components/composer.tsx", "app/components/feed.tsx"];

test("home and jobs components load the Supabase browser client lazily", () => {
  for (const f of LAZY_ONLY) {
    const src = readFileSync(new URL("../" + f, import.meta.url), "utf8");
    assert.doesNotMatch(src, /^import\s+\{[^}]*\bsupabaseBrowser\b[^}]*\}\s+from\s+["'](@\/lib|\.)\/?supabase\/client["']/m, f + " imports the Supabase client statically");
    assert.doesNotMatch(src, /^import\s[^;]*from\s+["']@supabase\/(supabase-js|ssr)["']/m, f + " imports @supabase directly");
  }
});
