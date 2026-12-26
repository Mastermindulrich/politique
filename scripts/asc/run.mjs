// Entry point for .github/workflows/app-store.yml. The step to run is the first word of scripts/asc/mode.txt:
//   read    print the store listing state
//   apply   fill texts, screenshots, rights, age rating, pricing, then read back
//   check   apply, then add the version to a draft review submission without submitting (shows Apple's blockers)
//   tools   App Analytics request, identifier capabilities, events, experiments (apple-tools.mjs)
//   submit  apply checks, then add the version to a review submission and submit it
import { readFileSync } from "node:fs";
import { read } from "./read.mjs";

const mode = readFileSync(new URL("./mode.txt", import.meta.url), "utf8").trim().split(/\s+/)[0];
console.log(`mode: ${mode}`);
if (mode === "read") await read();
else if (mode === "contact") await import("./contact.mjs");
else if (mode === "testers") await import("./testers.mjs");
else if (mode === "tools") await import("./apple-tools.mjs");
else if (mode === "release") { await import("./release.mjs"); }
else if (mode === "resubmit") { await import("./resubmit.mjs"); await read(); }
else if (["apply", "check", "submit"].includes(mode)) {
  const { apply } = await import("./apply.mjs");
  const { submitStaged } = await import("./submit-staged.mjs");
  if (!(mode === "submit" && (await submitStaged()))) await apply({ submit: mode === "submit", check: mode === "check" });
  await read();
} else throw new Error(`unknown mode ${mode}`);
