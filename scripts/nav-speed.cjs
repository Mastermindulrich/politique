// How fast the app goes from screen to screen, with limits (2026-12-27). Both daily health checks
// run it, once per phone:
//
//   node scripts/nav-speed.cjs            (Android)
//   OS=ios node scripts/nav-speed.cjs     (iPhone)
//
// It needs the local backend (node scripts/dev-backend.mjs), the built site on port 3100, and
// Playwright, and nothing else heavy running (two runs at once slow each other). It plays a member far from the server on an ordinary phone: every page or data
// request waits 300 ms more (Abidjan to the servers) and the processor is four times slower. It
// taps through the main screens, leaves the phone alone for 32 s (longer than the framework
// keeps a screen by itself), and taps through them again.
//
//   first    ms from the tap to the new screen being drawn
//   content  ms from the tap to the screen being complete, with no grey outline left
//
// 200 ms is what Google calls a good answer to a tap (web.dev/articles/inp). A screen already
// seen must be complete within 250 ms, however long ago that was. Exit code 1 when over a limit.
// One line a little over can be the machine: run again, and treat a line that repeats as a bug.
const http = require("http");
const { chromium } = require("playwright");

const SITE = +(process.env.PORT || 3100);
const BACK = process.env.BACK || "http://localhost:54321";
const DELAY = +(process.env.DELAY || 300);
const CPU = +(process.env.CPU || 4);
const REST = +(process.env.REST || 32000);
const IOS = process.env.OS === "ios";
const LIMIT = { first: 200, seen: 250, fresh: 1000 };

const UA = IOS
  ? "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 PolitiqueApp/1.0"
  : "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 PolitiqueApp/1.0 PolitiqueAndroid/2";

const tab = (h) => `.tabbar-track a[href="${h}"]`;
// [name, what to tap ("back" = go back), address expected, screen new to the phone in the first round]
const WALKS = [
  [
    ["home > explore", tab("/explorer"), "^/explorer"],
    ["explore > my commune", tab("/ma-commune"), "^/ma-commune$"],
    ["my commune > pharmacies", 'main a[href^="/ma-commune/pharmacies"]', "pharmacies", true],
    ["back to my commune", "back", "^/ma-commune$"],
    ["my commune > official", 'main a[href^="/elus/"]', "^/elus/.", true],
    ["back to my commune (2)", "back", "^/ma-commune$"],
    ["my commune > home", tab("/accueil"), "^/accueil"],
  ],
  [
    ["home > messages", tab("/messages"), "^/messages$"],
    ["messages > conversation", 'main a[href^="/messages/"]:not([href$="nouveau"])', "^/messages/.", true],
    ["back to messages", "back", "^/messages$"],
    ["messages > home", tab("/accueil"), "^/accueil"],
    ["home > post", 'main article a[href^="/p/"]', "^/p/", true],
    ["back to home", "back", "^/accueil"],
    ["home > profile", 'main article a[href^="/u/"]', "^/u/", true],
    ["back to home (2)", "back", "^/accueil"],
  ],
];

/** The site as seen from far away. */
function farAway() {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 200 });
  const server = http.createServer((q, s) => {
    const file = q.url.startsWith("/_next/static") || /\.(png|jpg|webp|svg|woff2|ico)(\?|$)/.test(q.url);
    setTimeout(() => {
      const up = http.request({ agent, host: "127.0.0.1", port: SITE, path: q.url, method: q.method, headers: q.headers }, (r) => {
        s.writeHead(r.statusCode, r.rawHeaders);
        r.pipe(s);
      });
      up.on("error", () => s.destroy());
      q.pipe(up);
    }, file ? 0 : DELAY);
  });
  return new Promise((done) => server.listen(0, () => done({ server, base: `http://localhost:${server.address().port}` })));
}

/** Runs in the page: taps, then watches every frame. */
const measure = ({ sel, to }) =>
  new Promise((done) => {
    const want = new RegExp(to);
    const from = location.pathname;
    const t0 = performance.now();
    let first = 0;
    const visible = (e) => !e.closest(".tab-shots, .edge-layer") && e.getClientRects().length > 0;
    const look = () => {
      const now = performance.now() - t0;
      const there = location.pathname !== from && want.test(location.pathname);
      if (there && !first) first = Math.round(now);
      const main = document.querySelector("main");
      const waiting = !main || [...main.querySelectorAll('[aria-busy="true"], .skeleton')].some(visible);
      if (there && !waiting && main.innerText.trim().length > 20) return done({ first, content: Math.round(now) });
      if (now > 9000) return done({ first: first || 9999, content: 9999 });
      requestAnimationFrame(look);
    };
    if (sel === "back") history.back();
    else {
      const all = [...document.querySelectorAll(sel)].filter(visible);
      const it = all.find((e) => { const r = e.getBoundingClientRect(); return r.top > 50 && r.bottom < innerHeight; }) || all[0];
      if (!it) return done({ missing: true });
      it.dispatchEvent(new TouchEvent("touchstart", { bubbles: true }));
      it.click();
    }
    requestAnimationFrame(look);
  });

async function walk(browser, base, steps) {
  const context = await browser.newContext({ viewport: { width: 412, height: 867 }, userAgent: UA, isMobile: true, hasTouch: true, locale: "fr-FR", timezoneId: "Africa/Abidjan" });
  const login = await fetch(`${BACK}/auth/v1/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "yao@demo.ci", token: "123456", type: "email" }) });
  const session = await login.json();
  const parts = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`.match(/.{1,3180}/g);
  await context.addCookies(parts.map((value, i) => ({ name: parts.length > 1 ? `sb-localhost-auth-token.${i}` : "sb-localhost-auth-token", value, url: base })));
  await context.addInitScript(({ id, ios }) => {
    if (ios) window.PolitiqueEdgeBack = true;
    localStorage.setItem("app-setup-v1", "1");
    for (const k of ["guide-tour-v3:", "guide-office-v1:", "guide-team-v1:"]) localStorage.setItem(k + id, JSON.stringify({ shown: 9, done: "never", at: Date.now() }));
  }, { id: session.user.id, ios: IOS });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
  await page.goto(`${base}/accueil`);
  await page.waitForTimeout(4000);
  await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: CPU });
  const rows = [];
  for (const round of [1, 2]) {
    if (round === 2) await page.waitForTimeout(REST);
    for (const [name, sel, to, fresh] of steps) {
      rows.push({ round, name, fresh: !!fresh && round === 1, ...(await page.evaluate(measure, { sel, to })) });
      await page.waitForTimeout(1400);
    }
  }
  await context.close();
  return { rows, errors };
}

(async () => {
  const { server, base } = await farAway();
  const browser = await chromium.launch();
  const results = await Promise.all(WALKS.map((steps) => walk(browser, base, steps)));
  let bad = 0;
  console.log(`${IOS ? "iPhone" : "Android"}, +${DELAY} ms network, processor ${CPU}x slower. Limits: first ${LIMIT.first}, seen ${LIMIT.seen}, new ${LIMIT.fresh} ms.`);
  for (const { rows, errors } of results) {
    for (const r of rows) {
      const over = r.missing || r.first > LIMIT.first || r.content > (r.fresh ? LIMIT.fresh : LIMIT.seen);
      if (over) bad++;
      console.log(`${over ? "SLOW" : "ok  "} ${r.round === 2 ? "after a rest " : "first round  "}${r.name.padEnd(26)} ${r.missing ? "nothing to tap" : `first ${r.first}  content ${r.content}${r.fresh ? "  (new screen)" : ""}`}`);
    }
    for (const e of errors) { bad++; console.log("ERROR", e); }
  }
  console.log(bad ? `${bad} over the limits` : "All within the limits");
  await browser.close();
  server.close();
  server.closeAllConnections();
  process.exitCode = bad ? 1 : 0;
})();
