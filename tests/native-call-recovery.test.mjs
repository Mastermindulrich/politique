import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// What went wrong in real video calls on 2027-01-01, and must stay fixed in both apps (docs/native-calls.md).
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const IOS = "mobile/ios/App/App/";
const DROID = "mobile/android/app/src/main/java/com/politiqueci/app/";
const part = (s, from, to) => s.slice(s.indexOf(from), s.indexOf(to, s.indexOf(from)));

test("a picture that arrives after its place was given is shown at once", () => {
  const i = read(IOS + "NativeCallViews.swift");
  for (const [f, next] of [["private func setRemote(", "private func setGroup("], ["private func setGroup(", "private func setLocal("], ["private func setLocal(", "private func placeAgain("]]) {
    assert.match(part(i, f, next), /placeAgain\(\)/, f);
  }
  const a = read(DROID + "NativeCallViews.java");
  for (const [f, next] of [["public void remote(", "private void placeAgain("], ["public void local(", "public void group("], ["public void group(", "void layout("]]) {
    assert.match(part(a, f, next), /placeAgain\(\)/, f);
  }
});

test("the smaller picture is over the other one, also after a swap", () => {
  assert.match(read(IOS + "NativeCallViews.swift"), /theirsOver \{ remote\.superview\?\.bringSubviewToFront\(remote\) \}/);
  assert.match(read(DROID + "NativeCallViews.java"), /boolean mineOver =/);
});

test("the iPhone camera is watched and opened again, in calls and lives", () => {
  const e = read(IOS + "NativeCallEngine.swift");
  const watch = part(e, "final class CameraWatch", "// MARK: group calls");
  assert.match(watch, /AVCaptureSessionInterruptionEndedNotification/);
  assert.match(watch, /AVCaptureSessionRuntimeErrorNotification/);
  assert.match(watch, /didBecomeActiveNotification/);
  for (const f of ["NativeCallEngine.swift", "NativeLive.swift"]) {
    const s = read(IOS + f);
    assert.match(s, /RTCCameraVideoCapturer\(delegate: camWatch\)/, f);
    assert.match(s, /camWatch\.begin\(cap\.captureSession\)\s*cap\.startCapture/, f);
    assert.match(s, /camWatch\.end\(\)\s*camWatch\.next = nil/, f);
  }
});

test("a camera that stopped is told to the other side", () => {
  assert.match(part(read(IOS + "NativeCallEngine.swift"), "private func sendMedia()", "}"), /camOn && !camWatch\.down/);
  assert.match(part(read(DROID + "NativeCallEngine.java"), "private void sendMedia()", "send(\"media\""), /camOn && !camWatch\.down\(\)/);
});

test("both engines answer the other side asking for a stopped picture, and say so to the page", () => {
  for (const [f, p] of [[IOS + "NativeCallEngine.swift", IOS + "PolitiqueRTCPlugin.swift"], [DROID + "NativeCallEngine.java", DROID + "PolitiqueRTCPlugin.java"]]) {
    assert.match(read(f), /pictureAsked\(/, f);
    assert.match(read(p), /"heals"[:,] 1/, p);
  }
});

test("connecting always ends, and a repeated offer gets the same answer", () => {
  for (const f of [IOS + "NativeCallEngine.swift", DROID + "NativeCallEngine.java"]) {
    const s = read(f);
    assert.match(s, /"connect-timeout"/, f);
    assert.match(s, /The same offer again/, f);
  }
});

test("the iPhone's goodbye leaves on a weak network, and declining tells the caller", () => {
  const s = read(IOS + "RealtimeSignal.swift");
  assert.match(s, /func leave\(_ goodbye/);
  assert.match(part(read(IOS + "NativeCallEngine.swift"), "func finish(reason", "func detach()"), /signal\?\.leave\(/);
  assert.match(part(read(IOS + "CallManager.swift"), "perform action: CXEndCallAction", "action.fulfill()"), /info\?\["answered"\] == nil \{ tellDeclined/);
});

test("the watch gets the count of decoded pictures, and each call counts its own camera restarts", () => {
  for (const f of [IOS + "NativeCallEngine.swift", DROID + "NativeCallEngine.java"]) assert.match(read(f), /"frames"/, f);
  const page = read("app/components/call/call-provider.tsx");
  assert.match(page, /frames: n\.frames \?\? null/);
  assert.match(page, /frames: s\.frames/);
  // Asking for their picture must not say that my lost camera is on.
  assert.match(page, /cam: \(v\.camOn && !s\.app\?\.camDown\) \|\| v\.sharing/);
  assert.match(part(read(DROID + "NativeCallEngine.java"), "String start(Options opts)", "phase ="), /camWatch\.begin\(\)/);
});
