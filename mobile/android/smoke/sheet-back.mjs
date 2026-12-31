// Opens one of the site's sheets inside the app and reports what the page shows, through Chrome's
// remote debugging (the debug build allows it). emulator-smoke.sh then presses Android's back and
// asks again: the sheet must close, the page must stay where it was and must not load again.
//
// A sheet is a step in the page's history (app/components/ui/sheet.tsx) that Android's back
// gesture takes out (lib/back.ts). A site change that answers such a step with a whole new page
// load (as PR #176 nearly did after each deploy) makes every closed sheet cost a reload: on a
// 2 GB phone on 3G, seconds of white screen. Signed out, the app's only sheet is on the second
// step of /inscription (the community rules, app/(auth)/legal-link.tsx): the first step is filled
// with made-up answers to get there. Nothing is sent: an account is only made after step 2.
//
// usage: node sheet-back.mjs <http://127.0.0.1:9222/json answer, as a file> open|state
// Prints one JSON line {dialogs, at, origin, note}. Needs Node 22 (WebSocket built in).
// Written without "?." in the page's code: phones that never update their web view run Chrome 83.
import { readFileSync } from 'node:fs';

const pages = JSON.parse(readFileSync(process.argv[2], 'utf8') || '[]');
const target = (Array.isArray(pages) ? pages : []).find((p) => p.type === 'page' && /politique-ci\.com/.test(p.url || ''));
if (!target?.webSocketDebuggerUrl) {
  console.log(JSON.stringify({ note: 'no politique-ci.com page to look into' }));
  process.exit(1);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
let next = 1;
const waiting = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
};
await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('devtools socket refused')); }).catch((e) => {
  console.log(JSON.stringify({ note: e.message }));
  process.exit(1);
});
function run(expression) {
  const id = next++;
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, timeout: 20000 } }));
  return new Promise((ok) => {
    const t = setTimeout(() => ok({ error: 'timeout' }), 25000);
    waiting.set(id, (msg) => { clearTimeout(t); ok(msg.result && msg.result.exceptionDetails ? { error: msg.result.exceptionDetails.text } : { value: msg.result && msg.result.result && msg.result.result.value }); });
  });
}

const STATE = `JSON.stringify({ dialogs: document.querySelectorAll('[role="dialog"][aria-modal="true"]').length, at: location.pathname + location.search, origin: performance.timeOrigin })`;

const OPEN = `(function () {
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function put(el, value) {
    var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  // The date of birth is three lists, each of which reads the other two: one at a time.
  function choose(part, value) {
    var el = document.querySelector('select[autocomplete="bday-' + part + '"]');
    if (!el) return Promise.resolve();
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return wait(100);
  }
  function legalButton() {
    var all = document.querySelectorAll("button");
    for (var i = 0; i < all.length; i++) {
      var b = all[i];
      if (/r\\u00e8gles de la communaut\\u00e9|community rules/i.test(b.textContent || "") && b.offsetParent !== null) return b;
    }
    return null;
  }
  var form = document.querySelector("form");
  var name = document.querySelector('input[autocomplete="name"]');
  var handle = document.querySelector('input[autocomplete="username"]');
  var mail = document.querySelector('input[type="email"]');
  if (!form || !name || !handle || !mail) return Promise.resolve("first step not found (name " + !!name + ", handle " + !!handle + ", e-mail " + !!mail + ")");
  put(name, "Test Emulateur");
  put(handle, "emu" + Date.now().toString(36).slice(-8));
  put(mail, "emulateur@example.com");
  return choose("day", "15").then(function () { return choose("month", "6"); }).then(function () { return choose("year", "1990"); }).then(function () { return wait(3000); }).then(function () {
    if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    return wait(1500);
  }).then(function () {
    var b = legalButton();
    if (!b) {
      var alert = document.querySelector('[role="alert"]');
      return "second step not reached" + (alert ? ": " + alert.textContent : "");
    }
    b.click();
    return wait(1500).then(function () { return "sheet asked"; });
  });
})()`;

const out = {};
if (process.argv[3] === 'open') {
  const r = await run(OPEN);
  out.note = r.value || r.error || '';
}
const s = await run(STATE);
try { Object.assign(out, JSON.parse(s.value || '{}')); } catch { out.note = `${out.note || ''} ${s.error || ''}`.trim(); }
console.log(JSON.stringify(out));
ws.close();
process.exit(0);
