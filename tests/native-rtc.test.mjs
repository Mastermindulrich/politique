import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("the page hands accepted 1:1 calls to the iPhone app's engine, with the web engine as fallback", () => {
  const p = read("app/components/call/call-provider.tsx");
  // caller: after "accept"; callee: after answering
  assert.match(p, /goNative\(me, "caller", call\.ice, sig\.f\)/);
  assert.match(p, /goNative\(s, "callee", r\.ice\)/);
  // the app refused: camera reopened in the page and the web engine goes on
  assert.match(p, /native-fallback/);
  // the page's own link leaves without a hangup
  assert.match(p, /s\.close\(false\)/);
});

test("a native call survives the page: no hangup on reload or unmount, and the next page resumes it", () => {
  const p = read("app/components/call/call-provider.tsx");
  assert.match(p, /if \(nativeOn\.current\) return;\n\s+if \(group\.current\) \{\n\s+if \(viewRef\.current\.phase !== "incoming"\) group\.current\.close\(\);/);
  assert.match(p, /\/\/ A native call goes on without the page[^\n]*\n\s+if \(nativeOn\.current\) return;/);
  assert.match(p, /currentNativeCall\(\)/);
  assert.match(p, /native-resumed/);
});

test("the native engine is gated by plugin version and an off switch", () => {
  const n = read("lib/native-rtc.ts");
  assert.match(n, /NEXT_PUBLIC_NATIVE_CALLS === "off"/);
  assert.match(n, /isPluginAvailable\("PolitiqueRTC"\)/);
  assert.match(n, /version \?\? 0\) >= NATIVE_RTC_VERSION/);
});

test("native video shows through the page: slots reported, rest of the page hidden", () => {
  const s = read("app/components/call/call-screen.tsx");
  assert.match(s, /data-native-video=\{who\}/);
  assert.match(s, /nativeRtc\.layout\(remote, local, mini\)/);
  assert.match(read("app/globals.css"), /html\.native-call-under body \*/);
});

test("the iPhone app registers the engine, its CallKit wiring and the WebRTC package", () => {
  const vc = read("mobile/ios/App/App/MainViewController.swift");
  assert.match(vc, /registerPluginInstance\(rtc\)/);
  const cm = read("mobile/ios/App/App/CallManager.swift");
  for (const m of ["adoptNativeCall", "reportConnected", "nativeCallEnded", "CXSetMutedCallAction", "audioActivated"]) assert.ok(cm.includes(m), m);
  const pbx = read("mobile/ios/App/App.xcodeproj/project.pbxproj");
  for (const f of ["NativeCallEngine.swift in Sources", "RealtimeSignal.swift in Sources", "NativeCallViews.swift in Sources", "PolitiqueRTCPlugin.swift in Sources", 'repositoryURL = "https://github.com/stasel/WebRTC"', "WebRTC in Frameworks"]) assert.ok(pbx.includes(f), f);
  // the wire protocol is the web engine's: same channel and signal kinds
  const sig = read("mobile/ios/App/App/RealtimeSignal.swift");
  assert.match(sig, /"event": "sig"/);
  assert.match(read("lib/call-session.ts"), /"sig"/);
});
