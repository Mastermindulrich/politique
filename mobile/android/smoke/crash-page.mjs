// Ends the page's own process (the web view's renderer), as Android does to a page on a 2 GB phone
// or as a page crash would, through Chrome's remote debugging (the debug build allows it).
// The app must stay open and show the site again by itself (LoadGuard.onRenderProcessGone).
//
// usage: node crash-page.mjs <http://127.0.0.1:9222/json answer, as a file>
// Prints "sent" once the order went out, "FAIL <why>" otherwise. Needs Node 22 (WebSocket built in).
import { readFileSync } from 'node:fs';

const pages = JSON.parse(readFileSync(process.argv[2], 'utf8') || '[]');
const target = (Array.isArray(pages) ? pages : []).find((p) => p.type === 'page' && /politique-ci\.com/.test(p.url || ''));
if (!target?.webSocketDebuggerUrl) {
  console.log('FAIL no politique-ci.com page to end');
  process.exit(1);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('devtools socket refused')); }).catch((e) => {
  console.log(`FAIL ${e.message}`);
  process.exit(1);
});
// Page.crash gets no answer: the process it would answer from is gone.
ws.send(JSON.stringify({ id: 1, method: 'Page.crash' }));
await new Promise((ok) => setTimeout(ok, 1500));
console.log('sent');
try { ws.close(); } catch { /* already closed with the page */ }
process.exit(0);
