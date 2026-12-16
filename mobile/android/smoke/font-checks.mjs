// Looks at the page the app shows while the phone's "font size" setting is bigger (emulator-smoke.sh
// sets 130 %), through Chrome's remote debugging (the debug build allows it).
//
// Most phones in Côte d'Ivoire are bought with the text already set large, and many people turn
// it up further. The app passes that setting to the page itself (MainActivity.textZoom: up to
// 130 %, and again when the setting changes while the app is open, onConfigurationChanged). This
// checks both halves: that the page's text really grew, and that nothing then runs past the
// right edge of the screen (a page that scrolls sideways, a button cut in half).
//
// usage: node font-checks.mjs <http://127.0.0.1:9222/json answer, as a file> <expected %, e.g. 130>
// Prints one line per check, "ok <name>: <detail>" or "FAIL <name>: <detail>", and exits 1 if any
// check failed. Needs Node 22 (WebSocket built in).
// Written without "?." in the page's code: phones that never update their web view run Chrome 83.
import { readFileSync } from 'node:fs';

const pages = JSON.parse(readFileSync(process.argv[2], 'utf8') || '[]');
const want = Number(process.argv[3] || 130);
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
  if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
};
await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('devtools socket refused')); }).catch((e) => {
  console.log(`FAIL page: ${e.message}`);
  process.exit(1);
});
function run(expression) {
  const id = next++;
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, timeout: 15000 } }));
  return new Promise((ok) => {
    const t = setTimeout(() => ok({ error: 'timeout' }), 20000);
    waiting.set(id, (msg) => { clearTimeout(t); ok(msg.result && msg.result.exceptionDetails ? { error: msg.result.exceptionDetails.text } : { value: msg.result && msg.result.result && msg.result.result.value }); });
  });
}
let fails = 0;
function report(ok, name, detail) {
  if (!ok) fails++;
  console.log(`${ok ? 'ok' : 'FAIL'} ${name}: ${detail}`);
}

const at = await run('location.pathname');
console.log(`ok page: ${at.value || at.error}`);

// 1. The text really grew: a line of text set at 16 px is drawn taller than at 100 %. The line's
//    height is measured, not the computed size, which some web views leave at 16 px while zooming.
const grew = await run(`(function () {
  var box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText = "position:absolute;left:-9999px;top:0;font:16px/1 sans-serif;white-space:nowrap";
  box.textContent = "Mg";
  document.body.appendChild(box);
  var h = box.getBoundingClientRect().height;
  var fs = getComputedStyle(box).fontSize;
  document.body.removeChild(box);
  return JSON.stringify({ h: Math.round(h * 10) / 10, fs: fs });
})()`);
const g = JSON.parse(grew.value || '{}');
const ratio = g.h ? Math.round((g.h / 16) * 100) : 0;
// 16 px with line-height 1 is a 16 px line at 100 %; 130 % gives about 20.8 px.
report(want <= 100 || ratio >= Math.round(want * 0.92), 'text size', `16 px text drawn ${g.h || '?'} px high (${ratio} %, computed ${g.fs || grew.error}), phone set to ${want} %`);

// 2. Nothing runs past the right edge: the page does not scroll sideways, and no visible element
//    (outside the strips that scroll sideways on purpose) ends beyond the screen.
const wide = await run(`(function () {
  var W = document.documentElement.clientWidth;
  var out = [];
  var all = document.querySelectorAll("body *");
  for (var i = 0; i < all.length && out.length < 4; i++) {
    var e = all[i];
    var r = e.getBoundingClientRect();
    if (!r.width || !r.height || r.right <= W + 2 || r.left >= W) continue;
    var s = getComputedStyle(e);
    if (s.position === "fixed" || s.visibility === "hidden") continue;
    var p = e.parentElement, scrolls = false;
    while (p && p !== document.body) {
      var ps = getComputedStyle(p);
      if (ps.overflowX === "auto" || ps.overflowX === "scroll" || ps.overflowX === "hidden" || p.getAttribute("aria-hidden") === "true") { scrolls = true; break; }
      p = p.parentElement;
    }
    if (scrolls) continue;
    var name = e.tagName.toLowerCase() + (e.className && typeof e.className === "string" ? "." + e.className.split(" ").slice(0, 2).join(".") : "");
    out.push(name + " to " + Math.round(r.right) + " px \\"" + (e.textContent || "").trim().slice(0, 30) + "\\"");
  }
  return JSON.stringify({ sw: document.documentElement.scrollWidth, w: W, out: out });
})()`);
const w = JSON.parse(wide.value || '{}');
report(w.sw <= w.w + 1, 'width', `page ${w.sw} px, screen ${w.w} px`);
report(!(w.out && w.out.length), 'past the edge', w.out && w.out.length ? w.out.join('; ') : (wide.error || 'nothing'));

// 3. Buttons whose label no longer fits are cut ("Continu…"): shown as a note, since a label that
//    ends in "…" on purpose looks the same from here.
const cut = await run(`(function () {
  var out = [];
  var all = document.querySelectorAll("button, a.btn-primary, a.btn-dark, [role=button]");
  for (var i = 0; i < all.length && out.length < 4; i++) {
    var b = all[i];
    if (!b.offsetParent && getComputedStyle(b).position !== "fixed") continue;
    if (b.scrollWidth > b.clientWidth + 1 && getComputedStyle(b).overflow !== "visible") out.push("\\"" + (b.textContent || b.getAttribute("aria-label") || "").trim().slice(0, 30) + "\\" " + b.scrollWidth + "/" + b.clientWidth + " px");
  }
  return out.join("; ");
})()`);
console.log(`ok cut labels (note only): ${cut.value || cut.error || 'none'}`);

ws.close();
process.exit(fails ? 1 : 0);
