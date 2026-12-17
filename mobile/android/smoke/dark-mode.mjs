// What the page in the app's web view makes of the phone's dark mode, through Chrome's remote
// debugging (the debug build allows it). The site follows the phone's setting unless the member
// chose a look (lib/boot-prefs.ts, in-app.tsx): the web view must tell it the phone's setting
// (prefers-color-scheme), at launch and when the member flips dark mode while the app is open.
//
// usage: node dark-mode.mjs <http://127.0.0.1:9222/json answer, as a file> [page address pattern]
// The pattern picks the page to read (default: the site; the night offline step also accepts the
// app's own offline.html).
// Prints one line: "<dark|light> bg=<r,g,b> lum=<0..1> origin=<performance.timeOrigin> theme=<data-theme>"
// or "FAIL <why>". lum is the page background's brightness: under 0.3 is a dark page.
// Needs Node 22 (WebSocket built in).
import { readFileSync } from 'node:fs';

const pages = JSON.parse(readFileSync(process.argv[2], 'utf8') || '[]');
const want = new RegExp(process.argv[3] || 'politique-ci\\.com');
const target = (Array.isArray(pages) ? pages : []).find((p) => p.type === 'page' && want.test(p.url || ''));
if (!target?.webSocketDebuggerUrl) {
  console.log(`FAIL no page matching ${want}`);
  process.exit(1);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('devtools socket refused')); }).catch((e) => {
  console.log(`FAIL ${e.message}`);
  process.exit(1);
});
// The first painted background from the body up (a transparent body shows the html's).
const expression = `(() => {
  const els = [document.body, document.documentElement].filter(Boolean);
  let rgb = null;
  for (const el of els) {
    const m = getComputedStyle(el).backgroundColor.match(/[\\d.]+/g);
    if (m && (m.length < 4 || Number(m[3]) > 0)) { rgb = m.slice(0, 3).map(Number); break; }
  }
  rgb = rgb || [255, 255, 255];
  const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  return [matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    'bg=' + rgb.join(','), 'lum=' + lum.toFixed(2), 'origin=' + performance.timeOrigin,
    'theme=' + (document.documentElement.getAttribute('data-theme') || 'system'), 'title=' + JSON.stringify(document.title)].join(' ');
})()`;
const answer = await new Promise((ok) => {
  const t = setTimeout(() => ok(null), 10000);
  ws.onmessage = (m) => { clearTimeout(t); ok(JSON.parse(m.data)); };
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
});
console.log(String(answer?.result?.result?.value ?? `FAIL no answer ${JSON.stringify(answer?.result?.exceptionDetails?.text || '')}`));
ws.close();
process.exit(0);
