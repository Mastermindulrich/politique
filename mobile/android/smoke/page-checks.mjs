// Looks inside the page that the app's web view shows, through Chrome's remote debugging (the debug
// build allows it): what the site sees of the app, and what the page can reach.
//
// usage: node page-checks.mjs <http://127.0.0.1:9222/json answer, as a file>
// Prints one line per check, "ok <name>: <detail>" or "FAIL <name>: <detail>", and exits 1 if
// any check failed. Used by emulator-smoke.sh; needs Node 22 (WebSocket built in).
import { readFileSync } from 'node:fs';

const pages = JSON.parse(readFileSync(process.argv[2], 'utf8') || '[]');
const target = (Array.isArray(pages) ? pages : []).find((p) => p.type === 'page' && /politique-ci\.com/.test(p.url || ''));
if (!target?.webSocketDebuggerUrl) {
  console.log('FAIL page: no politique-ci.com page to look into');
  process.exit(1);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
let next = 1;
const waiting = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) {
    waiting.get(msg.id)(msg);
    waiting.delete(msg.id);
  }
};
await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('devtools socket refused')); });

/** Runs an expression in the page; promises are awaited; the value comes back as JSON. */
function run(expression) {
  const id = next++;
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, timeout: 15000 } }));
  return new Promise((ok) => {
    const t = setTimeout(() => ok({ error: 'timeout' }), 20000);
    waiting.set(id, (msg) => { clearTimeout(t); ok(msg.result?.exceptionDetails ? { error: msg.result.exceptionDetails.text } : { value: msg.result?.result?.value }); });
  });
}

let fails = 0;
function report(ok, name, detail) {
  if (!ok) fails++;
  console.log(`${ok ? 'ok' : 'FAIL'} ${name}: ${detail}`);
}

// 0. The engine the page runs in (the phone's web view: Chrome's version).
const engine = await run('navigator.userAgent');
console.log(`ok engine: ${(String(engine.value || '').match(/Chrome\/[0-9.]+/) || [engine.error || 'unknown'])[0]}`);

// 1. The site recognises the Android app (lib/native.ts reads the user agent; build 2 and up).
const ua = await run('navigator.userAgent');
report(/PolitiqueApp\/1\.0 PolitiqueAndroid\/\d+/.test(ua.value || ''), 'user agent', String(ua.value || ua.error).replace(/.*(PolitiqueApp)/, '$1'));

// 2. Capacitor's bridge is there and says Android, with the app's own plugin.
// Written without "?." so that an old web view (Chrome before 80, on phones that never update it)
// runs the question itself: a failing answer then means the site, not this script.
const cap = await run('(function (C) { return JSON.stringify(C ? { platform: C.getPlatform && C.getPlatform(), native: C.isNativePlatform && C.isNativePlatform(), shell: !!(C.isPluginAvailable && C.isPluginAvailable("PolitiqueShell")) } : {}); })(window.Capacitor)');
const c = JSON.parse(cap.value || '{}');
report(c.platform === 'android' && c.native === true && c.shell === true, 'bridge', cap.value || cap.error);

// 3. The back gesture has someone to talk to (app/components/edge-back.tsx).
const back = await run('typeof window.PolitiqueBack === "object" && typeof window.PolitiqueBack.commit === "function"');
report(back.value === true, 'back gesture', back.value === true ? 'window.PolitiqueBack ready' : 'window.PolitiqueBack missing');

// 4. Nothing wider than the screen.
const wide = await run('JSON.stringify([document.documentElement.scrollWidth, window.innerWidth])');
const [sw, iw] = JSON.parse(wide.value || '[0,0]');
report(sw <= iw + 1, 'width', `page ${sw} px, screen ${iw} px`);

// 5. Capacitor's internal file route must not hand the page the phone's files (fixed in Capacitor
//    8.6.3): neither the app's private data (its sign-in token) nor system files.
//    Only the files' own content counts as a leak: a request the app does not intercept reaches
//    the website, which answers with a page of its own.
const leak = await run(`Promise.all([
  ["/_capacitor_file_/proc/self/status", /^Name:\\s/m],
  ["/_capacitor_file_/data/data/com.politiqueci.app/shared_prefs/politique.shared.xml", /<map[\\s>]/],
].map(([p, own]) => fetch(p, { redirect: "manual" }).then(async (r) => p.split("/").pop() + " " + r.status + (own.test(await r.text()) ? " READ" : "")).catch(() => p.split("/").pop() + " refused"))).then((a) => a.join(", "))`);
report(!/READ/.test(leak.value || ''), 'file route', leak.value || leak.error);

// 6. The site's own code ran in this engine: the page drew its content and shows no error screen.
//    (On a web view too old for the site, the HTML arrives but nothing reacts.)
const drawn = await run('JSON.stringify({ text: (document.body && document.body.innerText || "").trim().length, error: /Application error|client-side exception|pas pu s.afficher|could not load/i.test(document.body && document.body.innerText || ""), next: !!(window.next && window.next.version) })');
const d = JSON.parse(drawn.value || '{}');
report(d.text > 40 && !d.error && d.next === true, 'site code', drawn.value || drawn.error);

// 7. How long the page took, as the phone measured it.
const nav = await run('JSON.stringify((() => { const n = performance.getEntriesByType("navigation")[0]; return n ? { dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) } : null; })())');
console.log(`ok timing: ${nav.value || nav.error}`);

// 8. What the app shell part of the site did (information only): html classes, the last link it
//    handled, what the App plugin answers, then the page reloaded with every exception and console
//    error of its first 12 s written down. On an old web view, a feature the site's code needs and
//    the engine lacks shows here.
const shellState = await run(`(function () { var C = window.Capacitor, A = C && C.Plugins && C.Plugins.App; return Promise.race([A ? A.getLaunchUrl().then(function (r) { return JSON.stringify(r); }, function (e) { return "error " + e; }) : Promise.resolve("no App plugin"), new Promise(function (r) { setTimeout(function () { r("no answer in 4 s"); }, 4000); })]).then(function (launch) { return JSON.stringify({ html: document.documentElement.className, link: sessionStorage.getItem("app-launch-link"), launch: launch }); }); })()`);
console.log(`ok shell state: ${shellState.value || shellState.error}`);
if (process.argv[3] === 'reload') {
  const seen = [];
  const prev = ws.onmessage;
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails || {};
      seen.push(`exception: ${(d.exception && d.exception.description || d.text || '').split('\n').slice(0, 3).join(' | ')} @ ${d.url || ''}:${d.lineNumber}`);
    } else if (msg.method === 'Runtime.consoleAPICalled' && /error|warning/.test(msg.params.type)) {
      seen.push(`console.${msg.params.type}: ${(msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)}`);
    } else if (msg.method === 'Log.entryAdded' && /error|warning/.test(msg.params.entry.level)) {
      seen.push(`log.${msg.params.entry.level}: ${msg.params.entry.text.slice(0, 300)} ${msg.params.entry.url || ''}`);
    }
    prev(m);
  };
  for (const method of ['Runtime.enable', 'Log.enable', 'Page.enable']) { ws.send(JSON.stringify({ id: next++, method })); }
  ws.send(JSON.stringify({ id: next++, method: 'Page.reload', params: { ignoreCache: false } }));
  await new Promise((r) => setTimeout(r, 12000));
  console.log(`ok reload: ${seen.length} exception(s) or console error(s)`);
  for (const line of [...new Set(seen)].slice(0, 25)) console.log(`  ${line}`);
  const after = await run(`(function () { return JSON.stringify({ html: document.documentElement.className, back: typeof window.PolitiqueBack }); })()`);
  console.log(`ok after reload: ${after.value || after.error}`);
}

ws.close();
process.exit(fails ? 1 : 0);
