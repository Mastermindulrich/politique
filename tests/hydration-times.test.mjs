// Times that depend on "now" or the reader's time zone must not be rendered raw in client
// components: the server (UTC, earlier moment) and the browser disagree, React throws #418 and
// redraws the page. Use RelTime / FullTime (app/components/ui/rel-time.tsx) or suppressHydrationWarning.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) { if (f !== "node_modules" && !f.startsWith(".")) walk(p); }
    else if (p.endsWith(".tsx")) files.push(p);
  }
})("app");

const bad = [];
for (const f of files) {
  const src = readFileSync(f, "utf8");
  if (!/^\s*["']use client["']/.test(src)) continue;
  src.split("\n").forEach((line, i) => {
    const raw = /\{timeAgo\(|toLocaleString\(\)|timeStyle:/.test(line);
    if (raw && !line.includes("suppressHydrationWarning") && !f.endsWith("rel-time.tsx")) bad.push(`${f}:${i + 1}`);
  });
}
assert.deepEqual(bad, [], "time rendered without hydration guard:\n" + bad.join("\n"));

const rel = readFileSync("app/components/ui/rel-time.tsx", "utf8");
assert.match(rel, /suppressHydrationWarning/);
assert.match(rel, /useSyncExternalStore\(subscribe, \(\) => now, \(\) => 0\)/);
assert.match(rel, /clearInterval/);
assert.equal((rel.match(/key=\{t \? "c" : "s"\}/g) || []).length, 2, "RelTime and FullTime must remount after hydration");

// Conversations write the hour under each message and cut the list by day: same zone on the server
// and while React takes the page over, then the reader's (seen 2026-12-25: every conversation
// opened from outside UTC was drawn twice).
for (const f of ["app/(app)/messages/[id]/chat.tsx", "app/(app)/messages/[id]/infos/group-info.tsx"]) {
  const src = readFileSync(f, "utf8");
  assert.match(src, /const timeZone = useReaderZone\(\);/, f);
  for (const line of src.split("\n").filter((l) => /toLocale(Date|Time)?String\(|dateText\(/.test(l) && /iso/.test(l))) assert.match(line, /timeZone \}\)/, `${f}: ${line.trim()}`);
}
console.log("hydration-times: ok,", files.length, "files");
