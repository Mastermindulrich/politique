import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const DIR = "mobile/android/app/src/main/java/com/politiqueci/app/";

test("Android native calls and lives bring their camera back when another app took it", () => {
  const watch = read(DIR + "CameraWatch.java");
  // the events WebRTC's Android capturer gives up on
  for (const e of ["onCameraError", "onCameraDisconnected", "onCameraFreezed", "onFirstFrameAvailable"]) {
    assert.match(watch, new RegExp(`public void ${e}\\(`), e);
  }
  // keeps trying, with a growing wait capped at 10 s, only while the camera is still wanted
  assert.match(watch, /MAX_WAIT_MS = 10_000/);
  assert.match(watch, /wanted\.getAsBoolean\(\)/);
  // camera-thread events are handled on the main thread
  assert.match(watch, /main\.post\(\(\) -> lost\("disconnected"\)\)/);
  for (const f of ["NativeCallEngine.java", "NativeLive.java"]) {
    const src = read(DIR + f);
    assert.match(src, /cams\.createCapturer\(pick, camWatch\)/, f);
    assert.doesNotMatch(src, /createCapturer\(pick, null\)/, f);
    assert.match(src, /new CameraWatch\("\w+", \(\) -> [^,]+, this::restartCamera[,)]/, f);
    assert.match(src, /private void restartCamera\(\) \{[\s\S]*?capturer\.stopCapture\(\);[\s\S]*?startCamera\(\);/, f);
  }
  // coming back to the app retries at once
  assert.match(read(DIR + "MainActivity.java"), /onResume\(\) \{[\s\S]*?CameraWatch\.resumeAll\(\);/);
});
