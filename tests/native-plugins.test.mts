// A Capacitor plugin answers to any name, `then` included. A promise that resolves with one never
// settles: the app waits for ever, without an error. It kept the first native build from saving a
// single phone for notifications (2026-12), then from ever opening the camera of a live.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";

/** Same behaviour as @capacitor/core: a method for every name, `then` too. */
function capacitorPlugin(methods: Record<string, (o?: unknown) => unknown>) {
  return new Proxy({}, {
    get: (_, name: string) => async (o?: unknown) => {
      if (!(name in methods)) throw new Error(`"${name}()" is not implemented`);
      return methods[name](o);
    },
  });
}

/** lib/native-rtc.ts and lib/native-live.ts as they run in the app, on a plugin of our own. */
async function load(plugin: unknown) {
  const code = ["lib/native-rtc.ts", "lib/native-live.ts"]
    .map((f) => ts.transpileModule(readFileSync(f, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText)
    .join("\n")
    .replace(/^import .*$/gm, "")
    .replaceAll('import("@capacitor/core")', "Promise.resolve(globalThis.__capacitor)");
  Object.assign(globalThis, { MediaStream: class {}, __capacitor: { registerPlugin: () => plugin, Capacitor: { isPluginAvailable: () => true } } });
  return import(`data:text/javascript;base64,${Buffer.from(`const nativePlatform = () => "ios";\n${code}`).toString("base64")}`);
}

const within = <T,>(p: Promise<T>) => {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error("still waiting after 1 s")), 1000)))]).finally(() => clearTimeout(t));
};

test("a live opens in the app, and is found again after a reload", async () => {
  const asked: string[] = [];
  const { NativePublisher } = await load(
    capacitorPlugin({
      info: () => ({ version: 1, live: true, effects: 1 }),
      addListener: () => ({ remove: async () => {} }),
      liveOpen: () => (asked.push("open"), { open: true, facing: "environment" }),
      liveCurrent: () => (asked.push("current"), { open: true, facing: "user", role: "host", maxHeight: 720 }),
    }),
  );
  const pub = await within(NativePublisher.open({ role: "host", maxHeight: 720, ice: [], facing: "user", mic: true }));
  assert.equal((pub as { facing: string }).facing, "environment");
  assert.ok(await within(NativePublisher.resume()));
  assert.deepEqual(asked, ["open", "current"]);
});

test("no function promises a plugin itself: it goes in a box", () => {
  const files = ["lib", "app"].flatMap((d) => readdirSync(d, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f)).map((f) => `${d}/${f}`));
  for (const f of files) {
    const s = readFileSync(f, "utf8");
    assert.doesNotMatch(s, /Promise<\s*\w*Plugin\s*(\| *null\s*)?>/, `${f}: resolve with { p } instead`);
    assert.doesNotMatch(s, /then\(\([^)]*registerPlugin[^)]*\) => registerPlugin/, `${f}: resolve with { p } instead`);
  }
});

test("the shrunk Android app keeps what WebRTC and MediaPipe look up by name", () => {
  // Without org.jni_zero the store build closed on the first call or live; debug builds did not.
  const rules = readFileSync("mobile/android/app/proguard-rules.pro", "utf8");
  for (const p of ["org.webrtc", "org.jni_zero", "com.google.mediapipe", "com.google.common.flogger"]) assert.match(rules, new RegExp(`^-keep class ${p.replaceAll(".", "\\.")}\\.\\*\\* \\{ \\*; \\}`, "m"));
});
