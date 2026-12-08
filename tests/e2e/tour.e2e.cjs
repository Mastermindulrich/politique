// The guided tour, end to end, in a real browser: every step must advance, Back must work across
// screens, and a page reload in the middle (what a site update does) must bring the tour back at
// the same step. Runs on every pull request (.github/workflows/tour-check.yml).
//
// Needs the local backend and a production build pointed at it:
//   node scripts/dev-backend.mjs &
//   NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=dev-anon \
//   SUPABASE_SERVICE_ROLE_KEY=dev-service npm run build && npx next start -p 3100 &
//   node tests/e2e/tour.e2e.cjs            (BASE=http://localhost:3100 by default)
const { chromium, devices } = require("playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const BACKEND = process.env.BACKEND || "http://localhost:54321";
/** The slowest a step may take to show, screen change included. A member would call it frozen. */
const STEP_MAX = 8000;

let failures = 0;
const fail = (msg) => {
  failures++;
  console.log(`  FAIL ${msg}`);
};

async function session() {
  const r = await fetch(`${BACKEND}/auth/v1/verify`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: "dev-anon" },
    body: JSON.stringify({ email: "yao@demo.ci", token: "123456", type: "email" }),
  });
  if (!r.ok) throw new Error(`dev backend sign-in: ${r.status}`);
  return "base64-" + Buffer.from(JSON.stringify(await r.json())).toString("base64url");
}

const card = () => {
  const c = document.querySelector(".gx-card");
  const t = document.querySelector("#tour-title")?.textContent ?? null;
  const count = /(\d+)\/(\d+)/.exec(c?.querySelector("p")?.textContent ?? "");
  return { t, away: Boolean(c?.classList.contains("is-away")), n: count ? +count[1] : null, of: count ? +count[2] : null, path: location.pathname };
};

async function waitCard(p, before, ms = STEP_MAX) {
  const t0 = Date.now();
  const ok = await p
    .waitForFunction((t) => {
      const c = document.querySelector(".gx-card");
      const now = document.querySelector("#tour-title")?.textContent;
      return c && now && now !== t && !c.classList.contains("is-away");
    }, before, { timeout: ms, polling: 100 })
    .then(() => true, () => false);
  return { ok, ms: Date.now() - t0, now: await p.evaluate(card) };
}

async function run(name, device) {
  console.log(`\n# ${name}`);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...device, deviceScaleFactor: 1, locale: "fr-FR" });
  await ctx.addCookies([{ name: "sb-localhost-auth-token", value: await session(), url: BASE }]);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => fail(`page error: ${String(e).slice(0, 200)}`));
  await p.goto(`${BASE}/accueil`, { waitUntil: "networkidle" });
  await p.evaluate(() => window.dispatchEvent(new Event("politique:tour")));
  await p.waitForSelector("#tour-title", { timeout: 15000 });
  await p.waitForTimeout(500);

  const next = () => p.locator(".gx-card button.gx-go").first();
  const back = () => p.locator('.gx-card button:text-is("Retour")').first();
  const press = async (btn, label) => {
    const before = await p.evaluate(card);
    await btn().click();
    const r = await waitCard(p, before.t);
    if (!r.ok) fail(`${label} on "${before.t}" (${before.path}): nothing after ${STEP_MAX} ms, still "${r.now.t}" on ${r.now.path}`);
    else console.log(`  ok ${String(r.ms).padStart(5)} ms  ${r.now.n ?? "-"}/${r.now.of ?? "-"}  ${r.now.path.padEnd(20)} ${r.now.t}`);
    return { before, after: r.now };
  };

  // Forward through every step, counting them.
  const seen = [];
  for (let i = 0; i < 40; i++) {
    const { before, after } = await press(next, "Next");
    if (after.n !== null && before.n !== null && after.n !== before.n + 1) fail(`step count went ${before.n} -> ${after.n}`);
    if (after.t === before.t) break;
    seen.push(after);
    if (after.n === null && seen.length > 2) break; // the last card has no count
    await p.waitForTimeout(250);
  }
  const of = seen.find((s) => s.of)?.of;
  const counted = seen.filter((s) => s.n !== null).length;
  if (!of || counted !== of) fail(`went through ${counted} counted steps, the tour has ${of}`);

  // Back across screens: from the end, back past the jobs step to the procedures.
  for (let i = 0; i < 5; i++) {
    await press(back, "Back");
    await p.waitForTimeout(250);
  }

  // A reload in the middle (a site update does that) brings the tour back at the same step.
  const here = await p.evaluate(card);
  await p.reload({ waitUntil: "domcontentloaded" });
  const back1 = await waitCard(p, null, 15000);
  if (!back1.ok || back1.now.t !== here.t) fail(`after a reload the tour should be back on "${here.t}", got "${back1.now.t}"`);
  else console.log(`  ok reload kept the step: ${back1.now.t}`);

  // A reload while it is on its way to another screen resumes where it was going.
  const before = await p.evaluate(card);
  await next().click();
  await p.waitForTimeout(300);
  await p.reload({ waitUntil: "domcontentloaded" });
  const back2 = await waitCard(p, null, 15000);
  if (!back2.ok || back2.now.n !== (before.n ?? 0) + 1) fail(`reload on the way: expected step ${(before.n ?? 0) + 1}, got ${back2.now.n} "${back2.now.t}"`);
  else console.log(`  ok reload on the way resumed at ${back2.now.n}: ${back2.now.t}`);

  // Closing ends it for good: no tour after the next reload.
  await p.locator('.gx-card button:text-is("Passer")').first().click();
  await p.waitForTimeout(400);
  await p.reload({ waitUntil: "networkidle" });
  await p.waitForTimeout(2500);
  if (await p.locator("#tour-title").count()) fail("the tour came back after it was closed");
  else console.log("  ok closed tour stays closed after a reload");

  await browser.close();
}

(async () => {
  // The iPhone app runs this same site; it only adds the home-screen widget step, which stays on
  // the current screen.
  await run("iPhone", devices["iPhone 13"]);
  await run("Desktop", { viewport: { width: 1280, height: 860 } });
  console.log(failures ? `\n${failures} failure(s)` : "\nTour check passed");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
