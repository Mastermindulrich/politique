import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const IOS = "mobile/ios/App/App/NativeLive.swift";
const IOS_PLUGIN = "mobile/ios/App/App/PolitiqueRTCPlugin.swift";
const AND = "mobile/android/app/src/main/java/com/politiqueci/app/NativeLive.java";
const AND_PLUGIN = "mobile/android/app/src/main/java/com/politiqueci/app/PolitiqueRTCPlugin.java";
const METHODS = ["liveOpen", "liveOffer", "liveAnswer", "liveMic", "liveCamera", "liveStop", "liveCurrent"];

test("both apps offer the same live methods and say so in info()", () => {
  const ios = read(IOS_PLUGIN);
  const and = read(AND_PLUGIN);
  for (const m of METHODS) {
    assert.ok(ios.includes(`CAPPluginMethod(name: "${m}"`), `iOS registers ${m}`);
    assert.ok(ios.includes(`@objc func ${m}(`), `iOS implements ${m}`);
    assert.ok(new RegExp(`@PluginMethod\\s+public void ${m}\\(`).test(and), `Android implements ${m}`);
  }
  assert.match(ios, /"live": true/);
  assert.match(and, /r\.put\("live", true\)/);
  assert.match(read("lib/native-rtc.ts"), /live: info\.live === true/);
});

test("the apps send the same versions of the picture as the web (simulcast layers)", () => {
  const web = read("lib/live-client.ts");
  const layers = (src, re) => [...src.matchAll(re)].map((m) => m.slice(1).map((x) => x.replace(/_/g, "")).join(","));
  const w = layers(web, /rid: "(\w)", maxBitrate: ([\d_]+), maxFramerate: (\d+), scaleResolutionDownBy: (\d+)/g);
  const i = layers(read(IOS), /layer\("(\w)", ([\d_]+), (\d+), (\d+)\)/g);
  const a = layers(read(AND), /layer\("(\w)", ([\d_]+), (\d+), (\d+)\)/g);
  assert.equal(w.length, 8);
  // Web order: host1080, host720, guest; the apps list guest first.
  const sorted = (x) => [...x].sort();
  assert.deepEqual(sorted(i), sorted(w));
  assert.deepEqual(sorted(a), sorted(w));
  // iPhone: VP8 first so the phone makes every version; Android: the simulcast encoder factory.
  assert.match(read(IOS), /preferVP8/);
  assert.match(read(AND), /new SimulcastVideoEncoderFactory\(/);
});

test("a live and a call never share the camera", () => {
  assert.match(read("mobile/ios/App/App/NativeCallEngine.swift"), /if NativeLive\.shared\.open \{ return "busy" \}/);
  assert.match(read("mobile/android/app/src/main/java/com/politiqueci/app/NativeCallEngine.java"), /onAir != null && onAir\.isOpen\(\)\) return "busy"/);
  assert.match(read(IOS), /if NativeCallEngine\.shared\.active \{ return "busy" \}/);
  assert.match(read(AND), /if \(engine\(\)\.active\(\)\) return "busy"/);
});

test("Android keeps the live's camera with the app in the background, and the notification can end it", () => {
  const svc = read("mobile/android/app/src/main/java/com/politiqueci/app/CallService.java");
  assert.match(svc, /R\.string\.live_ongoing/);
  assert.match(svc, /onAir != null && onAir\.isOpen\(\)/);
  assert.match(read(AND), /CallService\.start\(ctx, title, true, "\/direct", true\)/);
  assert.match(read("mobile/android/app/src/main/java/com/politiqueci/app/CallActionReceiver.java"), /onAir\.stop\(true\)/);
  for (const f of ["values", "values-en"]) {
    const x = read(`mobile/android/app/src/main/res/${f}/strings.xml`);
    assert.match(x, /name="live_ongoing"/);
    assert.match(x, /name="live_end"/);
  }
});

test("the Xcode project builds NativeLive.swift", () => {
  const pbx = read("mobile/ios/App/App.xcodeproj/project.pbxproj");
  assert.equal(pbx.split("NativeLive.swift").length - 1, 6);
});

test("the go-live screen and the live room use the app's camera when there is one, the web's otherwise", () => {
  const go = read("app/(app)/direct/nouveau/go-live.tsx");
  assert.match(go, /NativePublisher\.resume\(\)/);
  assert.match(go, /NativePublisher\.open\(/);
  assert.match(go, /openApp\(\)\.then\(\(ok\) => !ok && !gone\.current && openCam\(\)\)/);
  assert.match(go, /publisher\.setTag\(/);
  assert.match(go, /data-native-video="local"/);
  const room = read("app/components/live/live-room.tsx");
  assert.match(room, /NativePublisher\.open\(\{ role: "guest"/);
  assert.match(room, /native=\{mine && nat\}/);
  assert.match(room, /isNative\(p\) \? await p\.flip\(want\)/);
  assert.match(room, /p\.onStopped = /);
  assert.match(room, /data-call-root=\{natOn \? "" : undefined\}/);
  assert.match(read("app/components/live/room-parts.tsx"), /data-native-video="local"/);
  // Off switch.
  assert.match(read("lib/native-rtc.ts"), /NEXT_PUBLIC_NATIVE_LIVES === "off"/);
});

test("sheets and toasts stay visible over video the app draws under the page", () => {
  assert.match(read("app/components/ui/sheet.tsx"), /<div data-over-call className="kb-fit fixed inset-0 z-\[70\]/);
  assert.match(read("app/components/ui/toast.tsx"), /data-over-call/);
  assert.match(read("app/globals.css"), /html\.native-call-under \[data-over-call\] \*/);
});
