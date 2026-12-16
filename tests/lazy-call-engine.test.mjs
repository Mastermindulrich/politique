// The calling engine (app/components/call/call-provider.tsx: WebRTC, effects, the Supabase
// library) is only for signed-in members. Anything the (app) layout imports statically lands in
// the first download of EVERY page of the app, visitors included (Next lists a layout's client
// chunks on all its pages, rendered or not): a static import of CallProvider in the layout cost
// visitors ~100 KB (gzip) on /demarches, /ma-commune/pharmacies, /explorer...
// So the layout loads it through call-provider-lazy.tsx, and everything that only needs
// useCalls reads it from call-context.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const STATIC_ENGINE = /^import\s[^;]*from\s+["'][^"']*call\/call-provider["']|^import\s[^;]*from\s+["']\.\.?\/call-provider["']/m;

test("the (app) layout loads the calling engine lazily", () => {
  const src = read("app/(app)/layout.tsx");
  assert.doesNotMatch(src, STATIC_ENGINE, "app/(app)/layout.tsx imports call-provider statically");
  assert.match(src, /call-provider-lazy/);
  assert.match(read("app/components/call/call-provider-lazy.tsx"), /dynamic\(\s*\(\)\s*=>\s*import\(["']\.\/call-provider["']\)/);
});

test("components that only need useCalls read it from call-context", () => {
  for (const f of ["app/components/guide/guides.tsx", "app/components/call/call-buttons.tsx", "app/(app)/messages/[id]/infos/group-info.tsx", "app/components/shell/shell.tsx", "app/components/shell/nav.tsx"]) {
    assert.doesNotMatch(read(f), STATIC_ENGINE, f + " imports call-provider (the whole engine) statically");
  }
});

test("the engine and the light context share one React context", () => {
  const engine = read("app/components/call/call-provider.tsx");
  assert.match(engine, /import\s*\{[^}]*\bCallContext\b[^}]*\}\s*from\s*["']\.\/call-context["']/);
  assert.doesNotMatch(engine, /createContext\s*[<(]/, "call-provider.tsx must not create its own context");
});
