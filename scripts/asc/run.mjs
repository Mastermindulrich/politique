// Entry point for .github/workflows/app-store.yml. The step to run is the first word of scripts/asc/mode.txt:
//   read    print the store listing state
//   apply   fill texts, screenshots, rights, age rating, pricing, then read back
//   submit  apply checks, then add the version to a review submission and submit it
import { readFileSync } from "node:fs";
import { read } from "./read.mjs";

const mode = readFileSync(new URL("./mode.txt", import.meta.url), "utf8").trim().split(/\s+/)[0];
console.log(`mode: ${mode}`);
if (mode === "read") await read();
else if (mode === "apply" || mode === "submit") {
  const { apply } = await import("./apply.mjs");
  await apply({ submit: mode === "submit" });
  await read();
} else throw new Error(`unknown mode ${mode}`);
