import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const DIR = "mobile/android/app/src/main/java/com/politiqueci/app";

test("the widgets get the end of a pharmacy's turn and of an alert, and use them offline", () => {
  const route = read("app/api/app/widget/route.ts");
  assert.match(route, /until: p\.ends_on/);
  assert.match(route, /ends: a\.ends_at/);
  const data = read(`${DIR}/WidgetData.java`);
  assert.match(data, /inForce\(text\(p, "until"\)/);
  assert.match(data, /running\(moment\(text\(a, "ends"\)\)/);
});

test("the widgets are drawn again without a network, and a refresh never runs without one", () => {
  const job = read(`${DIR}/WidgetJob.java`);
  const redraw = job.split("\n").find((l) => l.includes("new JobInfo.Builder(REDRAW"));
  assert.ok(redraw && !redraw.includes("setRequiredNetworkType"));
  // A deadline makes Android run the job without its network once it has passed.
  assert.doesNotMatch(job, /\.setOverrideDeadline\(/);
});

test("no two background jobs of the app share a number", () => {
  // Two jobs with one number: Android drops the first when the second is scheduled.
  const ids = readdirSync(new URL(`../${DIR}`, import.meta.url)).filter((f) => f.endsWith(".java"))
    .flatMap((f) => [...read(`${DIR}/${f}`).matchAll(/static final int \w+ = (71\d\d);/g)].map((m) => m[1]));
  assert.ok(ids.length >= 4, "the jobs were found");
  assert.equal(new Set(ids).size, ids.length);
});

test("an effect picked again after a failure is drawn again", () => {
  assert.match(read(`${DIR}/VideoEffects.java`), /failures = 0;\s*broken = false;/);
});

test("the emulator runs the layout test of the widgets and the share sheet", () => {
  assert.match(read("mobile/android/smoke/emulator-smoke.sh"), /\$PKG\.LayoutsTest/);
  assert.match(read("mobile/android/app/r8check-rules.pro"), /class com\.politiqueci\.app\.Widget\* /);
});

test("a face too old to draw is read again at once, in the browser and on Android", () => {
  const web = read("lib/call-effects.ts"), phone = read(`${DIR}/VideoEffects.java`);
  assert.match(web, /ts - this\.ptsAt >= FACE_KEPT\)\) \{/);
  assert.match(phone, /ms - ptsAt >= FACE_KEPT\);/);
  assert.equal(web.match(/FACE_KEPT = (\d+)/)[1], phone.match(/FACE_KEPT = (\d+)/)[1]);
});
