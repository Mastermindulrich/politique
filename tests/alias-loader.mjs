// Lets plain `node --experimental-strip-types` tests import app modules that use the "@/"
// path alias of tsconfig.json. Use: node --experimental-strip-types --import ./tests/alias-loader.mjs tests/x.test.mts
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`
  const root = ${JSON.stringify(new URL("../", import.meta.url).href)};
  export async function resolve(spec, ctx, next) {
    if (spec.startsWith("@/")) {
      const base = root + spec.slice(2);
      for (const ext of ["", ".ts", ".tsx", "/index.ts"]) { try { return await next(base + ext, ctx); } catch {} }
    }
    // App modules import each other without extensions ("./ci-geo"), as Next allows.
    if (spec.startsWith(".") && ctx.parentURL?.startsWith(root) && !/\.[cm]?[jt]sx?$|\.json$/.test(spec)) {
      for (const ext of [".ts", ".tsx"]) { try { return await next(spec + ext, ctx); } catch {} }
    }
    // "next/server", "next/cache": Next's package has no exports map, plain node wants the file.
    if (/^next\\/[a-z]+$/.test(spec)) return next(spec + ".js", ctx);
    return next(spec, ctx);
  }
`));
