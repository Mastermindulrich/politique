import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const DIR = "mobile/android/app/src/main/java/com/politiqueci/app/";

test("Android native calls and lives capture at a size the phone can carry, and step down when it heats up", () => {
  const size = read(DIR + "CaptureSize.java");
  // device class: Android Go, under 2.5 GB, or four cores or fewer
  assert.match(size, /isLowRamDevice\(\)/);
  assert.match(size, /LOW_MEMORY_BYTES = 2_500L \* 1024 \* 1024/);
  assert.match(size, /availableProcessors\(\) <= 4/);
  assert.match(size, /lowEnd\(ctx\) \? smaller\(want, P540\) : want/);
  // heat: moderate 720p, severe 540p, critical and above 360p 20 fps
  assert.match(size, /if \(status >= 4\) return P360;/);
  assert.match(size, /if \(status == 3\) return P540;/);
  assert.match(size, /if \(status == 2\) return P720;/);
  assert.match(size, /P360 = \{640, 360, 20\}/);
  // thermal listener only where Android has it, and removed when the capture ends
  assert.match(size, /SDK_INT >= 29\) \{\s*PowerManager pm[\s\S]*?addThermalStatusListener\(ctx\.getMainExecutor\(\), l\)/);
  assert.match(size, /removeThermalStatusListener/);

  for (const f of ["NativeCallEngine.java", "NativeLive.java"]) {
    const src = read(DIR + f);
    assert.match(src, /this\.size = new CaptureSize\(ctx, "\w+", this::resizeCamera\);/, f);
    // no fixed capture size left: the camera starts at size.now()
    assert.doesNotMatch(src, /startCapture\(\d/, f);
    assert.match(src, /size\.start\((720|maxHeight)\);\s*int\[\] at = size\.now\(\);\s*capturer\.startCapture\(at\[0\], at\[1\], at\[2\]\);/, f);
    assert.match(src, /private void resizeCamera\(\) \{[\s\S]*?capturer\.changeCaptureFormat\(at\[0\], at\[1\], at\[2\]\);/, f);
    assert.match(src, /size\.stop\(\);/, f);
  }
  // a live sends the 1080p set of versions only where the phone is not low-end
  assert.match(read(DIR + "NativeLive.java"), /maxHeight = height == 1080 && !CaptureSize\.lowEnd\(ctx\) \? 1080 : 720;/);
});

test("iPhone native calls and lives step the camera down when the phone heats up", () => {
  const e = read("mobile/ios/App/App/NativeCallEngine.swift");
  assert.match(e, /case \.critical: return Size\(width: 640, height: 360, fps: 20\)/);
  assert.match(e, /case \.serious: return Size\(width: 960, height: 540, fps: 30\)/);
  assert.match(e, /thermalStateDidChangeNotification/);
  for (const [f, wish] of [["NativeCallEngine.swift", "720"], ["NativeLive.swift", "maxHeight"]]) {
    const src = read("mobile/ios/App/App/" + f);
    assert.match(src, new RegExp(`heat\\.size\\(lines: ${wish}\\)`), f);
    assert.match(src, /heat\.stop\(\)/, f);
  }
});
