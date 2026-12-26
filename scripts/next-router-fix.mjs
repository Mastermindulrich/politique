// Keeps the whole app from falling over when a page sends on to another one (redirect()).
//
// The bug: when a redirect lands while something else is still loading (the app has just come back
// to the front, a badge is being counted, a button's answer is on its way), React loses count of
// the hooks of Next's Router component: "Rendered more hooks than during the previous render"
// (React error #310). Router is above every error screen of ours, so the member is left with
// "Application error: a client-side exception has occurred" on a blank page. Seen on an iPhone on
// 2026-12-26, tapping the card of a live that was over (/direct/... sends on to the post).
//
// It is a React bug (facebook/react#33556, vercel/next.js#63121) without a released Next that has
// the correction. The way round proposed there: the hook that can wait must be the LAST one of its
// component. Here Router only reads the router's state, and everything else it did moves, unchanged,
// into a child, RouterView, that receives that state. Same page, same behaviour.
//
//   node scripts/next-router-fix.mjs           before `next build` and `next dev`
//   node scripts/next-router-fix.mjs --check   after `next build`: the pages' script has the fix
//
// When moving to another Next: if its Router no longer matches, the build stops here. See whether
// the React correction (facebook/react#36911) is in it; if so, remove this file.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const FILES = ["node_modules/next/dist/client/components/app-router.js", "node_modules/next/dist/esm/client/components/app-router.js"];

const BROKEN = /function Router\(param\) \{\s*let \{ actionQueue, assetPrefix, globalError \} = param;\s*const state = ((?:\(0, _useactionqueue\.useActionQueue\)|useActionQueue)\(actionQueue\));/;
const FIXED = /function RouterView\(param\)/;

/** The source with the fix; the same source when it already has it. */
export function fixSource(src, name = "app-router") {
  if (FIXED.test(src)) return src;
  const found = src.match(BROKEN);
  if (!found) throw new Error(`next-router-fix: ${name} is not the Next this fix was written for. See scripts/next-router-fix.mjs.`);
  const jsx = found[1].startsWith("(0,") ? "(0, _jsxruntime.jsx)" : "_jsx";
  return src.replace(BROKEN, `function Router(param) {
    const pqRouterState = ${found[1].replace("(actionQueue)", "(param.actionQueue)")};
    return ${jsx}(RouterView, { ...param, pqRouterState });
}
function RouterView(param) {
    let { actionQueue, assetPrefix, globalError, pqRouterState: state } = param;`);
}

function patch() {
  let done = 0;
  for (const f of FILES) {
    const file = join(root, f);
    const src = readFileSync(file, "utf8");
    const out = fixSource(src, f);
    if (out !== src) { writeFileSync(file, out); done++; }
  }
  // The build cache trusts node_modules by package version (see react-hydration-fix.mjs): start it
  // afresh, once.
  const cache = join(root, ".next/cache");
  const stamp = join(cache, "next-router-fix-1");
  if (!existsSync(stamp)) {
    rmSync(join(cache, "webpack"), { recursive: true, force: true });
    mkdirSync(cache, { recursive: true });
    writeFileSync(stamp, "");
  }
  console.log(`next router fix (vercel/next.js#63121): ${done ? `added to ${done} files` : "already there"}`);
}

function check() {
  const dir = join(root, ".next/static/chunks");
  const ok = readdirSync(dir).some((f) => f.endsWith(".js") && readFileSync(join(dir, f), "utf8").includes("pqRouterState"));
  if (!ok) throw new Error("next-router-fix: the built pages do not carry the fix");
  console.log("next router fix: in the built pages");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) (process.argv.includes("--check") ? check : patch)();
