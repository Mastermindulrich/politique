// Brings one official React fix to the React copy that Next 15 carries inside itself.
//
// The bug: when a page's scripts are ready before the end of its HTML (a visitor who comes back,
// scripts already on the phone, slow network), React starts, waits a moment for the rest, and goes
// on. It then forgot its place in the page, believed the HTML was wrong (React error #418), threw
// the page away and drew it a second time: a flash, lost taps, and sometimes "Cannot read
// properties of null (reading 'parentNode')". Any page, now and then, which is why it looked random.
//
// Fixed by the React team in https://github.com/facebook/react/pull/35494 (issue #35210). It is in
// React 19.3 and Next 16; Next 15.5 (checked up to 15.5.31) still carries the August 2025 React.
// This is the same code, in the same place. It takes itself out of the way once Next brings a React
// that has the fix, and stops the build if Next's React changes in a way it does not know.
//
//   node scripts/react-hydration-fix.mjs           before `next build` and `next dev`
//   node scripts/react-hydration-fix.mjs --check   after `next build`: the pages' script has the fix
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export const FILES = ["react-dom", "react-dom-experimental"].flatMap((d) =>
  ["client.production", "client.development", "profiling.profiling", "profiling.development"].map((f) => `node_modules/next/dist/compiled/${d}/cjs/react-dom-${f}.js`),
);

// replaySuspendedUnitOfWork, `case 5` (an HTML element): the only place followed by `default:`.
const BROKEN = /(case 5:\s*resetHooksOnUnwind\((\w+)\);)(\s*default:\s*unwindInterruptedWork\()/g;
const FIXED = /case 5:\s*resetHooksOnUnwind\(\w+\);\s*(?:var \w+ = \w+;\s*)?(?:\w+ === hydrationParentFiber|popHydrationStateOnInterruptedWork\()/;

/** The source with the fix; the same source when React already has it. */
export function fixSource(src, name = "react-dom") {
  if (FIXED.test(src)) return src;
  if ([...src.matchAll(BROKEN)].length !== 1) throw new Error(`react-hydration-fix: ${name} is not the React this fix was written for. See whether it has facebook/react#35494; if so, remove scripts/react-hydration-fix.mjs.`);
  // popHydrationStateOnInterruptedWork of the pull request, written in place.
  return src.replace(BROKEN, (_, head, f, tail) => `${head}
      ${f} === hydrationParentFiber &&
        (isHydrating
          ? (popToNextHostParent(${f}),
            null != ${f}.stateNode && (nextHydratableInstance = ${f}.stateNode))
          : (popToNextHostParent(${f}), (isHydrating = !0)));${tail}`);
}

/** The same place once minified: `…stateNode&&(cursor=….stateNode)):(…` right before `default:`. */
export const inBundle = (js) => /null!=(\w+)\.stateNode&&\(\w+=\1\.stateNode\)\):\(\w+\(\1\),\w+=!0\)\);default:/.test(js);

function patch() {
  let done = 0;
  for (const f of FILES) {
    const file = join(root, f);
    const src = readFileSync(file, "utf8");
    const out = fixSource(src, f);
    if (out !== src) { writeFileSync(file, out); done++; }
  }
  // The build cache trusts node_modules by package version, so it would hand back the React it
  // compiled before the fix (Vercel keeps that cache between deploys). Start it afresh, once.
  const cache = join(root, ".next/cache");
  const stamp = join(cache, "react-hydration-fix-1");
  if (!existsSync(stamp)) {
    rmSync(join(cache, "webpack"), { recursive: true, force: true });
    mkdirSync(cache, { recursive: true });
    writeFileSync(stamp, "");
  }
  console.log(`react hydration fix (facebook/react#35494): ${done ? `added to ${done} files` : "already there"}`);
}

function check() {
  const dir = join(root, ".next/static/chunks");
  const react = readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => readFileSync(join(dir, f), "utf8")).filter((js) => js.includes("hydrateRoot") && js.includes("reconcilerVersion"));
  if (!react.length || !react.every(inBundle)) throw new Error("react-hydration-fix: the built pages do not carry the fix");
  console.log("react hydration fix: in the built pages");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) (process.argv.includes("--check") ? check : patch)();
