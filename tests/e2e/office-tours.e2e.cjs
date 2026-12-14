// The office accounts' tours (app/components/guide/office-tour.tsx), end to end in a real browser:
// each opens by itself for its accounts, every step advances, and a reload in the middle comes
// back to the same tour at the same step. Seed: scripts/dev-seed.mjs (the Cocody town hall's
// office account, its holder s_kone, Koffi as admin, Mariam as contributor).
// Needs the same local backend and build as tour.e2e.cjs. Runs in .github/workflows/tour-check.yml.
const { chromium, devices } = require("playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const BACKEND = process.env.BACKEND || "http://localhost:54321";
const STEP_MAX = 8000;
let failures = 0;
const fail = (m) => {
  failures++;
  console.log(`  FAIL ${m}`);
};

async function session(email) {
  const r = await fetch(`${BACKEND}/auth/v1/verify`, { method: "POST", headers: { "content-type": "application/json", apikey: "dev-anon" }, body: JSON.stringify({ email, token: "123456", type: "email" }) });
  if (!r.ok) throw new Error(`dev backend sign-in ${email}: ${r.status}`);
  return "base64-" + Buffer.from(JSON.stringify(await r.json())).toString("base64url");
}

async function officeId() {
  const r = await fetch(`${BACKEND}/rest/v1/officials?select=id&mandate=eq.maire&personal_profile_id=not.is.null&limit=1`, { headers: { apikey: "dev-service", authorization: "Bearer dev-service", "accept-profile": "politique" } });
  const rows = await r.json();
  if (!rows[0]) throw new Error("no claimed mayor's office in the seed");
  return rows[0].id;
}

const title = (p) => p.locator("#tour-title").textContent();

async function run(name, email, firstTitle, steps, act) {
  console.log(`\n# ${name}`);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 1, locale: "fr-FR" });
  const cookies = [{ name: "sb-localhost-auth-token", value: await session(email), url: BASE }];
  if (act) cookies.push({ name: "pq-act", value: act, url: BASE });
  await ctx.addCookies(cookies);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => fail(`page error: ${String(e).slice(0, 200)}`));
  await p.goto(`${BASE}/accueil`, { waitUntil: "networkidle" });
  const auto = await p.waitForSelector("#tour-title", { timeout: 10000 }).then(() => true, () => false);
  if (!auto) return fail("did not open by itself"), browser.close();
  const first = await title(p);
  if (!first.includes(firstTitle)) fail(`opened "${first}", expected "${firstTitle}"`);
  else console.log(`  ok opens by itself: ${first}`);

  let n = 0;
  for (; n < 40; n++) {
    const before = await title(p);
    const go = p.locator(".gx-card button.gx-go").first();
    if (!(await go.count())) {
      // The last card: "Terminer".
      await p.locator('.gx-card button:text-is("Terminer")').first().click();
      break;
    }
    const label = await go.textContent();
    if (n === 4) {
      // A reload in the middle (a site update) comes back to the same tour, same step.
      await p.reload({ waitUntil: "networkidle" });
      const back = await p.waitForFunction((t) => document.querySelector("#tour-title")?.textContent === t, before, { timeout: 12000 }).then(() => true, () => false);
      if (!back) fail(`reload lost the step "${before}"`);
      else console.log(`  ok reload kept the step: ${before}`);
    }
    const t0 = Date.now();
    await p.locator(".gx-card button.gx-go").first().click();
    if (/Terminer|Finish/.test(label ?? "")) break;
    const ok = await p
      .waitForFunction((b) => { const c = document.querySelector(".gx-card"); const t = document.querySelector("#tour-title")?.textContent; return c && t && t !== b && !c.classList.contains("is-away"); }, before, { timeout: STEP_MAX, polling: 100 })
      .then(() => true, () => false);
    if (!ok) {
      fail(`stuck on "${before}" (${await p.evaluate(() => location.pathname)})`);
      break;
    }
    console.log(`  ok ${String(Date.now() - t0).padStart(5)} ms  ${(await p.evaluate(() => location.pathname + location.hash)).slice(0, 26).padEnd(26)} ${await title(p)}`);
  }
  if (n + 1 !== steps) fail(`${n + 1} cards, expected ${steps}`);
  const closed = await p.waitForFunction(() => !document.querySelector(".gx-card"), null, { timeout: 4000 }).then(() => true, () => false);
  if (!closed) fail("Terminer did not close the tour");
  // Settled: not offered again in a new opening.
  await p.evaluate(() => sessionStorage.clear());
  await p.goto(`${BASE}/accueil`, { waitUntil: "networkidle" });
  const again = await p.waitForSelector("#tour-title", { timeout: 4000 }).then(async () => title(p), () => null);
  if (again && again.includes(firstTitle)) fail(`offered again after finishing: ${again}`);
  else console.log("  ok not offered again once finished");
  await browser.close();
}

(async () => {
  const office = await officeId();
  await run("The town hall's own account", "mairie@demo.ci", "guide du compte de fonction", 16);
  await run("The mayor's personal account (holder)", "s@demo.ci", "le guide de votre fonction", 17);
  await run("Admin, on their own account", "koffi@demo.ci", "bienvenue dans l'équipe", 14);
  await run("Contributor, acting for the office", "mariam@demo.ci", "bienvenue dans l'équipe", 13, office);
  console.log(failures ? `\n${failures} failure(s)` : "\nOffice tours check passed");
  process.exit(failures ? 1 : 0);
})();
