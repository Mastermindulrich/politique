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
/** One console argument as text: an object shows its fields (Chrome's preview), not just "Object". */
function shown(a) {
  if (a.value !== undefined) return typeof a.value === 'string' ? a.value : JSON.stringify(a.value);
  const p = a.preview;
  if (p && p.properties && p.subtype !== 'error') {
    const body = p.properties.map((f) => `${f.name}: ${f.value ?? f.type}`).join(', ') + (p.overflow ? ', …' : '');
    return p.subtype === 'array' ? `[${body}]` : `${a.className && a.className !== 'Object' ? a.className + ' ' : ''}{${body}}`;
  }
  return a.description ?? a.unserializableValue ?? a.type ?? '';
}

// What the page's first draw sent by the server and the page React built differ in (information
// only). React's error #418 ("Hydration failed: the server rendered HTML didn't match the client")
// says neither where nor why. The page fetches its own address again (same cookies, same user
// agent), finishes the streamed parts the way React's inline script does (S:n into B:n), then walks
// both element trees and prints the first places they part. Elements the page adds after loading
// (sheets, toasts) show up too: compare with the other emulator, where #418 does not happen.
const SHAPE_DIFF = `(function () {
  var SKIP = { SCRIPT: 1, STYLE: 1, LINK: 1, TEMPLATE: 1, NOSCRIPT: 1, META: 1, TITLE: 1, "NEXT-ROUTE-ANNOUNCER": 1 };
  function label(el) {
    var c = (el.getAttribute("class") || "").trim().split(/\\s+/).slice(0, 2).join(".");
    return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (c ? "." + c : "");
  }
  function walk(root) {
    var out = [];
    (function go(el, path, depth) {
      for (var i = 0; i < el.children.length; i++) {
        var k = el.children[i];
        if (SKIP[k.tagName] || (k.hasAttribute("hidden") && /^S:/.test(k.id))) continue;
        var here = path + " > " + label(k);
        out.push({ path: here, el: k });
        if (depth < 40) go(k, here, depth + 1);
      }
    })(root, "body", 0);
    return out;
  }
  function settle(doc) {
    var held = doc.querySelectorAll("div[hidden][id^='S:']");
    for (var i = 0; i < held.length; i++) {
      var s = held[i], b = doc.getElementById("B:" + s.id.slice(2));
      if (!b || !b.parentNode) continue;
      var parent = b.parentNode, n = b.nextSibling, depth = 0;
      while (n) {
        if (n.nodeType === 8) {
          if (n.data === "/$" || n.data === "/&") { if (depth === 0) break; depth--; }
          else if (/^(\\$|\\$\\?|\\$~|\\$!|&)$/.test(n.data)) depth++;
        }
        var next = n.nextSibling; parent.removeChild(n); n = next;
      }
      while (s.firstChild) parent.insertBefore(s.firstChild, n);
      parent.removeChild(b);
    }
    return doc;
  }
  return fetch(location.href, { credentials: "include" }).then(function (r) { return r.text(); }).then(function (html) {
    var server = walk(settle(new DOMParser().parseFromString(html, "text/html")).body);
    var client = walk(document.body);
    var parts = [], i = 0, j = 0;
    while (i < server.length && j < client.length && parts.length < 4) {
      if (server[i].path === client[j].path) { i++; j++; continue; }
      var ahead = function (list, from, path) { for (var k = 1; k <= 60 && from + k < list.length; k++) if (list[from + k].path === path) return k; return 0; };
      var inPage = ahead(server, i, client[j].path), inServer = ahead(client, j, server[i].path);
      if (inServer && (!inPage || inServer <= inPage)) {
        parts.push({ only: "page", path: client[j].path.slice(-220), html: client[j].el.outerHTML.slice(0, 160) });
        j += inServer;
      } else if (inPage) {
        parts.push({ only: "server", path: server[i].path.slice(-220), html: server[i].el.outerHTML.slice(0, 160) });
        i += inPage;
      } else {
        parts.push({ only: "server", path: server[i].path.slice(-220), html: server[i].el.outerHTML.slice(0, 160), page: client[j].path.slice(-220), pageHtml: client[j].el.outerHTML.slice(0, 160) });
        var sp = server[i].path, cp = client[j].path;
        while (i < server.length && server[i].path.indexOf(sp) === 0) i++;
        while (j < client.length && client[j].path.indexOf(cp) === 0) j++;
      }
    }
    return JSON.stringify({ server: server.length, client: client.length, parts: parts });
  });
})()`;

// What React threw away while the page loaded (information only). SHAPE_DIFF compares element
// trees and found them equal on the small emulator, yet #418 keeps coming (2026-12-18, still there
// after #185). When hydration fails React drops the server's nodes and draws its own: this watcher,
// put in the page before any of the site's code runs, keeps every element removed and the element
// of the same tag later put into the same parent during the first 8 s, then walks both side by side and
// prints the first text or attributes that differ. That names the part the server and the phone
// disagree on. Written in ES5 so the oldest web views run it as well.
const HYDRATION_WATCH = `(function () {
  if (window.top !== window) return;
  var log = { removed: [], added: [] };
  window.__hydrationLog = log;
  var start = Date.now();
  function watch() {
    var mo = new MutationObserver(function (recs) {
      var at = Date.now() - start, parsing = document.readyState === "loading";
      for (var r = 0; r < recs.length; r++) {
        var rec = recs[r], i;
        if (rec.type !== "childList") continue;
        for (i = 0; i < rec.removedNodes.length && log.removed.length < 400; i++) if (rec.removedNodes[i].nodeType === 1) log.removed.push({ at: at, parsing: parsing, parent: rec.target, el: rec.removedNodes[i] });
        for (i = 0; i < rec.addedNodes.length && log.added.length < 400; i++) if (rec.addedNodes[i].nodeType === 1) log.added.push({ at: at, parsing: parsing, parent: rec.target, el: rec.addedNodes[i] });
      }
      if (at > 8000) mo.disconnect();
    });
    mo.observe(document, { childList: true, subtree: true });
  }
  watch();
  // The whole page as the parser left it (2026-12-19): the replaced elements and everything inside
  // them agree with what React drew, so the difference is above them or beside them. A copy taken
  // when parsing ends holds what React found when it started, nodes a script put in while the page
  // was still being parsed included (the "alone" list leaves those out).
  document.addEventListener("readystatechange", function () {
    if (document.readyState !== "interactive" || log.parsed) return;
    var early = 0, i;
    for (i = 0; i < log.removed.length; i++) if (!log.removed[i].parsing) early++;
    for (i = 0; i < log.added.length; i++) if (!log.added[i].parsing) early++;
    log.parsed = { at: Date.now() - start, changedBefore: early, copy: document.documentElement.cloneNode(true) };
  });
})()`;

const HYDRATION_REPORT = `(function () {
  var log = window.__hydrationLog;
  if (!log) return JSON.stringify({ watched: false });
  // Pair each element taken out with the first element of the same tag later put into the same
  // parent (React removes the server's nodes and appends its own in separate steps).
  var pairs = [], used = [];
  for (var r = 0; r < log.removed.length; r++) {
    var g = log.removed[r];
    // Not hydration: the head's tags, and the streamed parts Next moves into place (S:n, B:n).
    if (/^(SCRIPT|STYLE|LINK|TEMPLATE|NOSCRIPT|META)$/.test(g.el.tagName) || g.parent === document.head || /^[SB]:\\d+$/.test(g.el.id || "")) continue;
    for (var a = 0; a < log.added.length; a++) {
      var n = log.added[a];
      if (used[a] || n.at < g.at || n.parent !== g.parent || n.el.tagName !== g.el.tagName) continue;
      used[a] = true;
      pairs.push({ at: g.at, gone: g.el, put: n.el });
      break;
    }
  }
  var SKIP = { SCRIPT: 1, STYLE: 1, LINK: 1, TEMPLATE: 1, NOSCRIPT: 1, META: 1 };
  function label(el) {
    var s = el.tagName.toLowerCase();
    if (el.id) s += "#" + el.id;
    var c = (el.getAttribute("class") || "").trim().split(/\\s+/).filter(Boolean).slice(0, 2);
    if (c.length) s += "." + c.join(".");
    return s;
  }
  function attrs(el) {
    var o = {};
    for (var i = 0; i < el.attributes.length; i++) o[el.attributes[i].name] = el.attributes[i].value;
    // The server writes "a:b", React writes "a: b;": the same style.
    if (o.style !== undefined) o.style = o.style.replace(/\\s+/g, "").replace(/;$/, "");
    // React focuses the field itself and never writes autofocus back: not a difference.
    delete o.autofocus;
    return o;
  }
  function kids(el) {
    var out = [];
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 && n.nodeValue.trim()) out.push(n);
      else if (n.nodeType === 1 && !SKIP[n.tagName]) out.push(n);
    }
    return out;
  }
  function cut(s) { s = String(s).replace(/\\s+/g, " "); return s.length > 120 ? s.slice(0, 120) + "…" : s; }
  var found = [];
  function compare(x, y, path) {
    if (found.length >= 6) return;
    if (x.nodeType !== y.nodeType || (x.nodeType === 1 && x.tagName !== y.tagName)) {
      found.push({ path: path, kind: "node", server: cut(x.nodeType === 1 ? "<" + label(x) + ">" : x.nodeValue), page: cut(y.nodeType === 1 ? "<" + label(y) + ">" : y.nodeValue) });
      return;
    }
    if (x.nodeType === 3) {
      if (x.nodeValue.trim() !== y.nodeValue.trim()) found.push({ path: path, kind: "text", server: cut(x.nodeValue), page: cut(y.nodeValue) });
      return;
    }
    var ax = attrs(x), ay = attrs(y), k;
    for (k in ax) if (ay[k] !== ax[k]) found.push({ path: path, kind: "attribute " + k, server: cut(ax[k]), page: ay[k] === undefined ? "(none)" : cut(ay[k]) });
    for (k in ay) if (!(k in ax)) found.push({ path: path, kind: "attribute " + k, server: "(none)", page: cut(ay[k]) });
    var cx = kids(x), cy = kids(y);
    if (cx.length !== cy.length) found.push({ path: path, kind: "children", server: cx.length + "", page: cy.length + "" });
    for (var i = 0; i < Math.min(cx.length, cy.length); i++) compare(cx[i], cy[i], path + " > " + (cx[i].nodeType === 1 ? label(cx[i]) : "text"));
  }
  for (var p = 0; p < pairs.length && found.length < 6; p++) compare(pairs[p].gone, pairs[p].put, label(pairs[p].gone));
  // Second pass, because on the small emulator the elements, text and attributes all agree
  // (2026-12-18): compare what the first pass leaves out, which React still checks or keeps in step: comments
  // (React's own markers such as <!--$--> around Suspense and <!-- --> between text parts), text
  // made only of spaces, and the script, style, template and noscript tags inside the body.
  function every(el) {
    var out = [];
    // React's own markers stay in the server's copy and never in the one React draws: leave them
    // out, so only a comment that is not React's (or a marker the page changed) shows up.
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 8 && /^(\\$|\\/\\$|\\$\\?|\\$!|\\s?|&|\\/&)$/.test(n.nodeValue)) continue;
      if (n.nodeType === 1 || n.nodeType === 3 || n.nodeType === 8) out.push(n);
    }
    return out;
  }
  function show(n) {
    if (n.nodeType === 8) return "<!--" + n.nodeValue + "-->";
    if (n.nodeType === 3) return JSON.stringify(n.nodeValue.length > 40 ? n.nodeValue.slice(0, 40) + "…" : n.nodeValue);
    return SKIP[n.tagName] ? cut(n.outerHTML) : "<" + label(n) + ">";
  }
  var hidden = [];
  function strict(x, y, path) {
    if (hidden.length >= 6) return;
    var cx = every(x), cy = every(y), i, j;
    var sx = [], sy = [];
    for (i = 0; i < cx.length; i++) sx.push(show(cx[i]));
    for (i = 0; i < cy.length; i++) sy.push(show(cy[i]));
    if (sx.join("|") !== sy.join("|")) {
      // First place the two lists part, with two neighbours on each side.
      for (i = 0; i < Math.max(sx.length, sy.length) && sx[i] === sy[i]; i++);
      hidden.push({ path: path, kind: "hidden children (" + cx.length + " vs " + cy.length + ")", server: cut(sx.slice(Math.max(0, i - 1), i + 2).join(" ")), page: cut(sy.slice(Math.max(0, i - 1), i + 2).join(" ")) });
    }
    for (i = 0, j = 0; i < cx.length && j < cy.length; i++, j++) {
      if (cx[i].nodeType === 1 && cy[j].nodeType === 1 && cx[i].tagName === cy[j].tagName) {
        if (SKIP[cx[i].tagName]) { if (cx[i].outerHTML !== cy[j].outerHTML) hidden.push({ path: path + " > " + label(cx[i]), kind: "tag content", server: cut(cx[i].outerHTML), page: cut(cy[j].outerHTML) }); }
        else strict(cx[i], cy[j], path + " > " + label(cx[i]));
      }
    }
  }
  for (p = 0; p < pairs.length && hidden.length < 6; p++) strict(pairs[p].gone, pairs[p].put, label(pairs[p].gone));
  for (p = 0; p < hidden.length; p++) found.push(hidden[p]);
  // Taken out or put in with no partner (head tags included): when the pairs above are equal,
  // the element React disagreed on is among these.
  var alone = [], paired = [];
  for (p = 0; p < pairs.length; p++) { paired.push(pairs[p].gone); paired.push(pairs[p].put); }
  function lone(list, how) {
    for (var i = 0; i < list.length && alone.length < 10; i++) {
      var e = list[i];
      // The parser building the page, and the tags React moves into the head, are not hydration.
      if (e.parsing || paired.indexOf(e.el) >= 0 || e.at > 3000 || e.parent === document.head || /^(LINK|SCRIPT|META|TITLE|NEXT-ROUTE-ANNOUNCER)$/.test(e.el.tagName) || /^[SB]:\\d+$/.test(e.el.id || "")) continue;
      alone.push(how + " " + e.at + " ms in " + (e.parent.nodeType === 1 ? label(e.parent) : "document") + ": " + cut(e.el.outerHTML));
    }
  }
  lone(log.removed, "removed");
  lone(log.added, "added");
  return JSON.stringify({ watched: true, replaced: pairs.length, first: pairs.length ? pairs[0].at + " ms " + label(pairs[0].gone) : null, found: found, alone: alone });
})()`;

// The page as parsing left it (HYDRATION_WATCH's copy) against the server's HTML fetched again,
// node by node over the whole document: elements with their attributes, comments and text. What
// is in one and not the other, above or beside the elements React replaced, is what #418 is about.
// Then the same copy against the page now: what React changed while it took over.
const PARSED_DIFF = `(function () {
  var log = window.__hydrationLog;
  if (!log || !log.parsed) return Promise.resolve(JSON.stringify({ copied: false }));
  function cut(s, n) { s = String(s).replace(/\\s+/g, " "); return s.length > n ? s.slice(0, n) + "…" : s; }
  // React's Suspense markers change as streamed parts arrive ($? then $): the same marker.
  function comment(d) { return /^(\\$|\\$\\?|\\$~|\\$!)$/.test(d) ? "$" : d; }
  function tokens(root) {
    var out = [];
    (function go(el, depth) {
      for (var n = el.firstChild; n && out.length < 4000; n = n.nextSibling) {
        var pad = depth + " ";
        if (n.nodeType === 8) out.push({ t: pad + "<!--" + cut(comment(n.data), 60) + "-->", n: n });
        else if (n.nodeType === 3) { if (n.nodeValue.trim() && el.tagName !== "SCRIPT" && el.tagName !== "STYLE") out.push({ t: pad + JSON.stringify(cut(n.nodeValue.trim(), 60)), n: n }); }
        else if (n.nodeType === 1) {
          // Next streams the page's head tags (icons, title) and React moves them into the head:
          // where they sit is not what hydration compares.
          if (/^(LINK|META|TITLE)$/.test(n.tagName)) continue;
          var a = [], i, script = /^(SCRIPT|STYLE)$/.test(n.tagName);
          for (i = 0; i < n.attributes.length; i++) {
            var at = n.attributes[i], v = at.value;
            if (at.name === "nonce") continue;
            if (at.name === "class") v = v.trim().split(/\\s+/).sort().join(" ");
            if (at.name === "style") v = v.replace(/\\s+/g, "").replace(/;$/, "");
            a.push(at.name + "=" + JSON.stringify(cut(v, 50)));
          }
          a.sort();
          out.push({ t: pad + "<" + n.tagName.toLowerCase() + (a.length ? " " + a.join(" ") : "") + ">", n: n });
          if (!script && n.tagName !== "TEMPLATE") go(n, depth + 1);
        }
      }
    })(root, 0);
    return out;
  }
  // Streamed parts (S:n) put in place of their fallbacks (B:n), as React's inline script does,
  // in the server's copy and in the copy taken when parsing ended (React may not have done it yet).
  function settle(root) {
    var held = root.querySelectorAll("div[hidden][id^='S:']");
    for (var i = 0; i < held.length; i++) {
      var s = held[i], b = root.querySelector("[id='B:" + s.id.slice(2) + "']");
      if (!b || !b.parentNode) continue;
      var parent = b.parentNode, n = b.nextSibling, depth = 0;
      while (n) {
        if (n.nodeType === 8) {
          if (n.data === "/$" || n.data === "/&") { if (depth === 0) break; depth--; }
          else if (/^(\\$|\\$\\?|\\$~|\\$!|&)$/.test(n.data)) depth++;
        }
        var next = n.nextSibling; parent.removeChild(n); n = next;
      }
      while (s.firstChild) parent.insertBefore(s.firstChild, n);
      parent.removeChild(b);
      if (s.parentNode) s.parentNode.removeChild(s);
    }
    return root;
  }
  function where(n) {
    var p = [];
    for (var e = n.parentNode; e && e.nodeType === 1 && p.length < 4; e = e.parentNode) {
      var c = (e.getAttribute("class") || "").trim().split(/\\s+/).slice(0, 1).join("");
      p.unshift(e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (c ? "." + c : ""));
    }
    return p.join(" > ");
  }
  function diff(x, y) {
    var parts = [], i = 0, j = 0;
    function ahead(list, from, t) { for (var k = 1; k <= 80 && from + k < list.length; k++) if (list[from + k].t === t) return k; return 0; }
    while (i < x.length && j < y.length && parts.length < 5) {
      if (x[i].t === y[j].t) { i++; j++; continue; }
      var inY = ahead(y, j, x[i].t), inX = ahead(x, i, y[j].t);
      if (inY && (!inX || inY <= inX)) { parts.push({ only: "second", at: where(y[j].n), node: cut(y.slice(j, j + Math.min(inY, 3)).map(function (o) { return o.t; }).join(" | "), 240) }); j += inY; }
      else if (inX) { parts.push({ only: "first", at: where(x[i].n), node: cut(x.slice(i, i + Math.min(inX, 3)).map(function (o) { return o.t; }).join(" | "), 240) }); i += inX; }
      else { parts.push({ only: "both", at: where(x[i].n), node: cut(x[i].t, 200), other: cut(y[j].t, 200) }); i++; j++; }
    }
    return parts;
  }
  var parsed = tokens(settle(log.parsed.copy)), now = tokens(document.documentElement);
  return fetch(location.href, { credentials: "include" }).then(function (r) { return r.text(); }).then(function (html) {
    var server = tokens(settle(new DOMParser().parseFromString(html, "text/html").documentElement));
    return JSON.stringify({ copied: true, at: log.parsed.at, changedBefore: log.parsed.changedBefore, sizes: [server.length, parsed.length, now.length], serverVsParsed: diff(server, parsed), parsedVsNow: diff(parsed, now) });
  });
})()`;

if (process.argv[3] === 'reload') {
  const seen = [];
  const prev = ws.onmessage;
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails || {};
      seen.push(`exception: ${(d.exception && d.exception.description || d.text || '').split('\n').slice(0, 3).join(' | ')} @ ${d.url || ''}:${d.lineNumber}`);
    } else if (msg.method === 'Runtime.consoleAPICalled' && /error|warning/.test(msg.params.type)) {
      seen.push(`console.${msg.params.type}: ${(msg.params.args || []).map(shown).join(' ').slice(0, 400)}`);
    } else if (msg.method === 'Log.entryAdded' && /error|warning/.test(msg.params.entry.level)) {
      seen.push(`log.${msg.params.entry.level}: ${msg.params.entry.text.slice(0, 300)} ${msg.params.entry.url || ''}`);
    }
    prev(m);
  };
  for (const method of ['Runtime.enable', 'Log.enable', 'Page.enable']) { ws.send(JSON.stringify({ id: next++, method })); }
  ws.send(JSON.stringify({ id: next++, method: 'Page.addScriptToEvaluateOnNewDocument', params: { source: HYDRATION_WATCH } }));
  ws.send(JSON.stringify({ id: next++, method: 'Page.reload', params: { ignoreCache: false } }));
  await new Promise((r) => setTimeout(r, 12000));
  // A hydration error (React #418, #423, #425) means the page React built did not match the one
  // the server sent: React throws the server's page away and draws it again (slow, flashes, loses
  // what the person typed). Fixed on 2026-12-19 (PR #194, blank text from Capacitor's bridge
  // script in <head>); from now on it fails the run instead of being a note.
  const hydration = seen.filter((l) => /Minified React error #(418|423|425)\b|Hydration failed|hydrating/i.test(l));
  report(hydration.length === 0, 'reload', `${seen.length} exception(s) or console error(s)${hydration.length ? `, ${hydration.length} hydration error(s)` : ''}`);
  for (const line of [...new Set(seen)].slice(0, 25)) console.log(`  ${line}`);
  const after = await run(`(function () { return JSON.stringify({ html: document.documentElement.className, back: typeof window.PolitiqueBack }); })()`);
  console.log(`ok after reload: ${after.value || after.error}`);
  const shape = await run(SHAPE_DIFF);
  let diff = {};
  try { diff = JSON.parse(shape.value || '{}'); } catch { diff = {}; }
  console.log(`ok server vs page: ${diff.server ?? '?'} and ${diff.client ?? '?'} elements, ${(diff.parts || []).length} place(s) differ${shape.error ? ` (${shape.error})` : ''}`);
  for (const p of diff.parts || []) {
    console.log(`  only in the ${p.only === 'page' ? 'page:  ' : 'server:'} ${p.path}\n    ${p.html}`);
    if (p.page) console.log(`  where the page has: ${p.page}\n    ${p.pageHtml}`);
  }
  const hyd = await run(HYDRATION_REPORT);
  let h = {};
  try { h = JSON.parse(hyd.value || '{}'); } catch { h = {}; }
  if (!h.watched) console.log(`ok redrawn on load: not watched${hyd.error ? ` (${hyd.error})` : ''}`);
  else {
    console.log(`ok redrawn on load: ${h.replaced} element(s) replaced by the same tag${h.first ? `, first at ${h.first}` : ''}, ${h.found.length} difference(s)`);
    for (const d of h.found) console.log(`  ${d.kind} at ${d.path}\n    server: ${d.server}\n    page:   ${d.page}`);
    for (const a of h.alone || []) console.log(`  ${a}`);
  }
  const pd = await run(PARSED_DIFF);
  let q = {};
  try { q = JSON.parse(pd.value || '{}'); } catch { q = {}; }
  if (!q.copied) console.log(`ok page as parsed: no copy${pd.error ? ` (${pd.error})` : ''}`);
  else {
    const show = (list, first, second) => {
      for (const d of list) {
        if (d.only === 'both') console.log(`  differs in ${d.at || 'document'}\n    ${first}: ${d.node}\n    ${second}: ${d.other}`);
        else console.log(`  only ${d.only === 'first' ? first : second}, in ${d.at || 'document'}: ${d.node}`);
      }
    };
    console.log(`ok page as parsed (copy at ${q.at} ms, ${q.changedBefore} change(s) by scripts before it; ${q.sizes.join(' / ')} nodes server / parsed / now): ${q.serverVsParsed.length} place(s) differ from the server`);
    show(q.serverVsParsed, 'server', 'parsed');
    console.log(`ok page as parsed vs now: ${q.parsedVsNow.length} place(s) React changed`);
    show(q.parsedVsNow, 'parsed', 'now   ');
  }
}

ws.close();
process.exit(fails ? 1 : 0);
