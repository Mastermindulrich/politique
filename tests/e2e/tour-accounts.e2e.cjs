// The tour follows the account (Ulrich, 2026-12-08): after the first sign-in of any account it
// opens by itself, on the screen a new account lands on ("Ma commune"), even on a device where
// another account already finished it or chose "Ne plus afficher". The review account gets it back
// on its next sign-ins. Same setup as tour.e2e.cjs; runs in .github/workflows/tour-check.yml.
const { chromium, devices } = require("playwright");

const BASE = process.env.BASE || "http://localhost:3100";
const BACKEND = process.env.BACKEND || "http://localhost:54321";
const SERVICE = { apikey: "dev-service", Authorization: "Bearer dev-service", "Accept-Profile": "politique", "Content-Profile": "politique", "content-type": "application/json" };

let failures = 0;
const check = (ok, msg) => {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok" : "FAIL"} ${msg}`);
};

const json = async (r) => {
  if (!r.ok) throw new Error(`${r.url}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json();
};

/** A brand new member, as the sign-up form makes one: returns the browser's session cookie. */
async function newMember(handle) {
  const [yao] = await json(await fetch(`${BACKEND}/rest/v1/profiles?select=id&handle=eq.yao_k`, { headers: SERVICE }));
  const [ref] = await json(await fetch(`${BACKEND}/rest/v1/private_profiles?select=vote_region_id,vote_department_id,vote_commune_id&user_id=eq.${yao.id}`, { headers: SERVICE }));
  const email = `${handle}@demo.ci`;
  const data = { app: "politique", handle, display_name: `Test ${handle}`, vote_region_id: String(ref.vote_region_id), vote_department_id: String(ref.vote_department_id), vote_commune_id: String(ref.vote_commune_id), is_registered_voter: true, birth_date: "1990-01-01" };
  await json(await fetch(`${BACKEND}/auth/v1/otp`, { method: "POST", headers: { "content-type": "application/json", apikey: "dev-anon" }, body: JSON.stringify({ email, data, create_user: true }) }));
  return signIn(email, true);
}

async function signIn(email, join = false) {
  const s = await json(await fetch(`${BACKEND}/auth/v1/verify`, { method: "POST", headers: { "content-type": "application/json", apikey: "dev-anon" }, body: JSON.stringify({ email, token: "123456", type: "email" }) }));
  if (join) {
    await json(await fetch(`${BACKEND}/rest/v1/rpc/join_politique`, { method: "POST", headers: { apikey: "dev-anon", Authorization: `Bearer ${s.access_token}`, "Content-Profile": "politique", "content-type": "application/json" }, body: "{}" }));
    await json(await fetch(`${BACKEND}/rest/v1/profiles?id=eq.${s.user.id}`, { method: "PATCH", headers: SERVICE, body: JSON.stringify({ onboarded_at: new Date().toISOString() }) }));
  }
  return "base64-" + Buffer.from(JSON.stringify(s)).toString("base64url");
}

const tourShows = (p, ms = 9000) => p.waitForSelector("#tour-title", { timeout: ms }).then(() => true, () => false);

(async () => {
  const browser = await chromium.launch();
  // One phone for every account below: what one account did with the tour must not decide for another.
  const ctx = await browser.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 1, locale: "fr-FR" });
  const p = await ctx.newPage();
  const stamp = Date.now().toString(36).slice(-6);
  const as = async (cookie, path) => {
    await ctx.clearCookies();
    await ctx.addCookies([{ name: "sb-localhost-auth-token", value: cookie, url: BASE }]);
    await p.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  };

  console.log("\n# First sign-in of a new account, landing on Ma commune");
  await as(await newMember(`ta_${stamp}`), "/ma-commune");
  check(await tourShows(p), "the tour opens by itself");
  await p.locator('.gx-card button:text-is("Ne plus afficher")').first().click();
  await p.waitForTimeout(400);
  await p.reload({ waitUntil: "domcontentloaded" });
  check(!(await tourShows(p, 4000)), "after Ne plus afficher it stays closed for that account");

  console.log("\n# Second new account on the same phone");
  await as(await newMember(`tb_${stamp}`), "/ma-commune");
  check(await tourShows(p), "the tour opens by itself for the second account too");
  await p.locator('.gx-card button:text-is("Plus tard")').first().click();
  await p.waitForTimeout(400);
  await p.reload({ waitUntil: "domcontentloaded" });
  check(!(await tourShows(p, 4000)), "Plus tard: not again in the same opening");

  console.log("\n# Back to the first account: still settled");
  await as(await signIn(`ta_${stamp}@demo.ci`), "/accueil");
  check(!(await tourShows(p, 4000)), "first account is not asked again");

  console.log("\n# The review account's next sign-in");
  // The server leaves this cookie on each sign-in of the review account (lib/auth-actions.ts).
  await as(await signIn(`tb_${stamp}@demo.ci`), "/accueil");
  await ctx.addCookies([{ name: "guide-review", value: "1", url: BASE }]);
  await p.reload({ waitUntil: "domcontentloaded" });
  check(await tourShows(p), "the tour is offered again after a review sign-in");

  await browser.close();
  console.log(failures ? `\n${failures} failure(s)` : "\nTour accounts check passed");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
