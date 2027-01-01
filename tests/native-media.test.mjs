import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const IOS = "mobile/ios/App/App/PolitiqueMediaPlugin.swift";
const ANDROID = "mobile/android/app/src/main/java/com/politiqueci/app/PolitiqueMediaPlugin.java";
const METHODS = ["info", "pickMedia", "readFile", "dropFile", "saveToPhotos", "share", "playVideo", "recordStart", "recordPause", "recordResume", "recordStop", "recordCancel"];

test("both apps offer the same PolitiqueMedia methods the page calls", () => {
  const ios = read(IOS), android = read(ANDROID), js = read("lib/native-media.ts");
  for (const m of METHODS) {
    assert.match(ios, new RegExp(`CAPPluginMethod\\(name: "${m}"`), `iOS lacks ${m}`);
    assert.match(ios, new RegExp(`@objc func ${m}\\(`), `iOS lacks func ${m}`);
    assert.match(android, new RegExp(`@PluginMethod\\s+public void ${m}\\(`), `Android lacks ${m}`);
    assert.match(js, new RegExp(`\\b${m}: \\(`), `page type lacks ${m}`);
  }
  assert.match(read("mobile/ios/App/App/MainViewController.swift"), /registerPluginInstance\(PolitiqueMediaPlugin\(\)\)/);
  assert.match(read("mobile/android/app/src/main/java/com/politiqueci/app/MainActivity.java"), /registerPlugin\(PolitiqueMediaPlugin\.class\)/);
  const pbx = read("mobile/ios/App/App.xcodeproj/project.pbxproj");
  assert.equal((pbx.match(/PolitiqueMediaPlugin\.swift/g) || []).length, 6, "Xcode project: file ref, build file (twice), group, sources");
});

test("photos are sized on the phone without decoding them whole, standard 2048 / HD 4096, no hidden data", () => {
  const ios = read(IOS), android = read(ANDROID);
  assert.match(ios, /pickHD \? 4096 : 2048/);
  assert.match(ios, /kCGImageSourceThumbnailMaxPixelSize: edge/);
  assert.match(ios, /kCGImageSourceCreateThumbnailWithTransform: true/);
  assert.match(ios, /AVMetadataItemFilter\.forSharing\(\)/);
  assert.match(android, /"hd", false\) \? 4096 : 2048/);
  assert.match(android, /decoder\.setTargetSize/);
  assert.match(android, /inSampleSize/);
});

test("only files the app prepared can be read, in slices", () => {
  const ios = read(IOS), android = read(ANDROID);
  assert.match(ios, /guard let url = fileURL\(id\) else \{ call\.reject\("unknown file"\)/);
  assert.match(android, /fileOf\(id\);\n\s+if \(f == null \|\| !f\.exists\(\)\) \{\n\s+call\.reject\("unknown file"\)/);
  assert.match(ios, /private static let chunk = 2 \* 1024 \* 1024/);
  assert.match(android, /CHUNK = 2 \* 1024 \* 1024/);
  // downloads only over https
  assert.match(ios, /url\.scheme == "https"/);
  assert.match(android, /url\.startsWith\("https:\/\/"\)/);
});

test("every page use falls back to the website's way without the app", () => {
  const js = read("lib/native-media.ts");
  assert.match(js, /NEXT_PUBLIC_NATIVE_MEDIA === "off"/);
  assert.match(js, /isPluginAvailable\("PolitiqueMedia"\)/);
  const chat = read("app/(app)/messages/[id]/chat.tsx");
  assert.match(chat, /if \(files === null\) libraryRef\.current\?\.click\(\);/);
  assert.match(read("app/components/composer.tsx"), /if \(picked === null\) fileRef\.current\?\.click\(\);/);
  assert.match(read("lib/save-photo.ts"), /native === "saved" \|\| native === "denied"/);
  assert.match(js, /if \(native !== null\) return "native";\n\s+if \(typeof navigator !== "undefined" && navigator\.share\)/);
  for (const f of ["app/components/post/post-card.tsx", "app/components/jobs.tsx", "app/components/live/live-room.tsx"]) {
    assert.match(read(f), /shareLink\(/, f);
  }
  assert.match(read("app/components/post/media-grid.tsx"), /playNative\(media\.url, el\?\.currentTime \?\? 0\)/);
});

test("voice notes: the phone records in the apps, the recorder stops if the chat closes", () => {
  const v = read("lib/voice-recorder.ts");
  assert.match(v, /if \(await nativeVoice\.available\(\)\)/);
  assert.match(v, /if \(nativeOn\.current\) void nativeVoice\.cancel\(\);\n\s+cleanup\(\);/);
  // during a call the call owns the audio session
  assert.match(read(IOS), /if !NativeCallEngine\.shared\.active && !NativeLive\.shared\.open \{\n\s+try\? session\.setCategory\(\.playAndRecord/);
});

test("Android: video player with picture in picture, gallery write permission only on old phones", () => {
  const m = read("mobile/android/app/src/main/AndroidManifest.xml");
  assert.match(m, /android:name="\.VideoActivity"[\s\S]*?android:supportsPictureInPicture="true"/);
  assert.match(m, /WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28"/);
  assert.match(read("mobile/android/app/build.gradle"), /androidx\.media3:media3-exoplayer:/);
});

test("Android video player: audio focus, headphones unplugged, floating window only while playing", () => {
  const v = read("mobile/android/app/src/main/java/com/politiqueci/app/VideoActivity.java");
  // handleAudioFocus = true: music pauses, a ringing call pauses the video.
  assert.match(v, /setAudioAttributes\([\s\S]*?USAGE_MEDIA[\s\S]*?,\s*true\)/);
  assert.match(v, /setHandleAudioBecomingNoisy\(true\)/);
  // Auto-enter (Android 12+) follows isPlaying, which is false when onCreate runs.
  assert.match(v, /onIsPlayingChanged\(boolean \w+\)\s*\{[\s\S]*?pipParams\(\)/);
  assert.match(v, /setAutoEnterEnabled\(player != null && player\.isPlaying\(\)\)/);
  // Closing the floating window ends the activity.
  assert.match(v, /onPictureInPictureModeChanged[\s\S]*?isAtLeast\(Lifecycle\.State\.STARTED\)\)\s*finish\(\)/);
});

test("an Android voice note keeps its microphone with the screen off (RecordService, like iOS's audio background mode)", () => {
  const android = read(ANDROID);
  const svc = read("mobile/android/app/src/main/java/com/politiqueci/app/RecordService.java");
  const manifest = read("mobile/android/app/src/main/AndroidManifest.xml");
  // Started once the recorder runs (the app is on screen then), stopped with it.
  assert.match(android, /r\.start\(\);[\s\S]*?recorder = r;\s*\n(?:\s*\/\/.*\n)*\s*RecordService\.start\(getContext\(\)\)/);
  assert.match(android, /recorder\.release\(\);\n\s+RecordService\.stop\(getContext\(\)\)/);
  assert.match(svc, /startForeground\(this, ID, n, Build\.VERSION\.SDK_INT >= 30 \? ServiceInfo\.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0\)/);
  assert.match(manifest, /android:name="\.RecordService" android:exported="false" android:foregroundServiceType="microphone"/);
  assert.match(manifest, /FOREGROUND_SERVICE_MICROPHONE/);
  assert.match(read("mobile/ios/App/App/Info.plist"), /<string>audio<\/string>/);
  for (const f of ["values", "values-en"]) {
    const s = read(`mobile/android/app/src/main/res/${f}/strings.xml`);
    for (const k of ["ch_recording", "ch_recording_about", "recording_ongoing"]) assert.match(s, new RegExp(`name="${k}"`), `${f} lacks ${k}`);
  }
});

test("Android video player: a media session gives the floating window its buttons and headset control", () => {
  const v = read("mobile/android/app/src/main/java/com/politiqueci/app/VideoActivity.java");
  const g = read("mobile/android/app/build.gradle");
  // All Media3 modules on one version, or classes clash at run time.
  const versions = new Set([...g.matchAll(/androidx\.media3:media3-[\w-]+:([\d.]+)/g)].map((m) => m[1]));
  assert.ok(g.includes("androidx.media3:media3-session:"));
  assert.equal(versions.size, 1, `one Media3 version, found ${[...versions]}`);
  // Built on the player, with an id unique per screen, and released before the player.
  assert.match(v, /new MediaSession\.Builder\(this, player\)\.setId\("video-" \+ System\.nanoTime\(\)\)\.build\(\)/);
  assert.match(v, /onDestroy\(\)\s*\{\s*if \(session != null\) session\.release\(\);[\s\S]*?player\.release\(\)/);
});

test("a phone call during a voice note pauses it on both phones, and the page follows", () => {
  const ios = read("mobile/ios/App/App/PolitiqueMediaPlugin.swift");
  const android = read(ANDROID);
  assert.match(ios, /AVAudioSession\.interruptionNotification/);
  assert.match(ios, /notifyListeners\("paused", data: \["seconds": recordedBefore\]\)/);
  assert.match(android, /isClientSilenced\(\)\) \{\s*pauseRecorder\(\);[\s\S]{0,200}notifyListeners\("paused", o\)/);
  // resuming says whether it worked, so the clock never runs over silence
  assert.match(ios, /call\.resolve\(\["recording": self\.runStarted != nil\]\)/);
  assert.match(android, /o\.put\("recording", runStarted > 0\)/);
  assert.match(read("lib/native-media.ts"), /addListener\("paused"/);
  assert.match(read("lib/voice-recorder.ts"), /nativeVoice\.resume\(\)\.then\(\(on\) => \{\s*if \(on \|\| !nativeOn\.current\) return;\s*paused\.current = true;/);
});

test("the photo picker always answers, and says when something could not be opened", () => {
  const ios = read("mobile/ios/App/App/PolitiqueMediaPlugin.swift");
  assert.match(ios, /func presentationControllerDidDismiss[\s\S]{0,200}call\.resolve\(\["files": \[\]\]\)/);
  assert.match(ios, /"failed": results\.count - files\.count/);
  assert.match(read(ANDROID), /out\.put\("failed", chosen\.size\(\) - list\.length\(\) - tooLarge\)/);
  for (const f of ["app/components/composer.tsx", "app/(app)/messages/[id]/chat.tsx"]) {
    assert.match(read(f), /if \(failed\) setError\(unreadable\(failed, lang\)\)/, f);
  }
});

test("a video the page cannot send never enters the page, and leaves nothing on the phone", () => {
  const lib = read("lib/native-media.ts");
  const pick = lib.slice(lib.indexOf("export async function pickNative"), lib.indexOf("export function unreadable"));
  // Checked before the slices are read, on every build; the app's copy is dropped.
  assert.ok(pick.indexOf("f.size > o.max[f.kind]") > 0 && pick.indexOf("f.size > o.max[f.kind]") < pick.indexOf("fetchFile(p, f)"));
  assert.match(pick, /tooLarge\[f\.kind\]\+\+;\s*void p\.dropFile/);
  assert.match(read("app/components/composer.tsx"), /max: \{ video: VIDEO_MAX, image: IMAGE_MAX \}/);
  const java = read(ANDROID);
  assert.match(java, /if \(maxVideo > 0 && announced\(uri\) > maxVideo\) throw new TooLarge\(\)/);
  assert.match(java, /if \(!whole\) out\.delete\(\)/);
  // One copy routine for the picker and the downloads: no second loop that leaves half a file.
  assert.equal(java.match(/new FileOutputStream\(out\)/g).length, 3);
});

test("Android makes a chosen video light before it is sent, says how far it is, and can be stopped", () => {
  const java = read(ANDROID);
  // Before the copy of the original, which stays the way out when the phone cannot do it.
  assert.ok(java.indexOf("lighten(uri, name, maxVideo, dropped)") > 0 && java.indexOf("lighten(uri, name, maxVideo, dropped)") < java.indexOf("copy(in, out, maxVideo)"));
  assert.match(java, /notifyListeners\("preparing", o\)/);
  assert.match(java, /public void stopPreparing\(PluginCall call\)/);
  const light = read("mobile/android/app/src/main/java/com/politiqueci/app/VideoLight.java");
  // The place where it was filmed never goes out.
  assert.match(light, /removeIf\(e -> e instanceof Mp4LocationData\)/);
  const gradle = read("mobile/android/app/build.gradle");
  const versions = new Set([...gradle.matchAll(/androidx\.media3:media3-\w+:([\d.]+)/g)].map((m) => m[1]));
  assert.equal(versions.size, 1, "one version for every Media3 library");
  const lib = read("lib/native-media.ts");
  assert.match(lib, /addListener\("preparing"/);
  assert.match(lib, /if \(r\.stopped\) return \[\]/);
  assert.match(read("app/components/composer.tsx"), /const canPost = !pending && !uploading && !isPreparing &&/);
  assert.match(read("mobile/android/smoke/emulator-smoke.sh"), /\$PKG\.VideoTest/);
});

test("Android video player: screen kept on, controls clear of the phone's bars, a cut connection said and mended", () => {
  const v = read("mobile/android/app/src/main/java/com/politiqueci/app/VideoActivity.java");
  assert.match(v, /setKeepScreenOn\(p\.getPlayWhenReady\(\) && /);
  assert.match(v, /getInsetsIgnoringVisibility\(WindowInsetsCompat\.Type\.systemBars\(\)\)/);
  assert.match(v, /new Reconnect\(this, this::networkBack\)/);
  assert.match(v, /state != null \? state\.getLong\("at", 0\)/);
  for (const f of ["values", "values-en"]) {
    const s = read(`mobile/android/app/src/main/res/${f}/strings.xml`);
    for (const k of ["video_offline", "video_failed"]) assert.match(s, new RegExp(`name="${k}"`), `${f} lacks ${k}`);
  }
});

test("Android: a Google or Apple sign-in is finished even when the phone ended the app behind the browser", () => {
  const dir = "mobile/android/app/src/main/java/com/politiqueci/app/";
  const plugin = read(dir + "PolitiqueAuthPlugin.java");
  // Written down, and the cookie saved, before the browser opens.
  assert.match(plugin, /AuthReturn\.left\(getContext\(\), url\);\s*try \{ CookieManager\.getInstance\(\)\.flush\(\);[\s\S]*?launchUrl/);
  const main = read(dir + "MainActivity.java");
  assert.match(main, /if \(AuthReturn\.is\(data\)\) return AuthReturn\.path\(this, data\);/);
  assert.match(main, /AuthReturn\.is\(intent\.getData\(\)\) && !signInWaiting\(\)/);
  // A code works once: never fetched ahead by the web view.
  assert.match(main, /start\.startsWith\("\/auth\/"\)/);
  // Old web views: the redirect is theirs to follow, or the spent code stays in the address.
  const guard = read(dir + "LoadGuard.java");
  assert.match(guard, /startsWith\("\/auth\/"\) \|\| !followsRedirectsItself\(\)/);
  assert.equal(guard.match(/= endOfSignIn\(request\)/g).length, 2, "the page's own requests and its service worker's");
  assert.match(guard, /return !WebViewFeature\.isFeatureSupported\(WebViewFeature\.DOCUMENT_START_SCRIPT\)/);
  assert.match(main, /setWebViewClient\(guard\);\s*guard\.guardServiceWorker\(\);\s*if \(afterGuard != null\) web\.loadUrl\(Shared\.SITE \+ afterGuard\);/);
  assert.match(guard, /setInstanceFollowRedirects\(false\)/);
  assert.match(guard, /jar\.setCookie\(url, cookie\)/);
  // The same page, with the same names, as lib/oauth.ts.
  const site = read("lib/oauth.ts");
  assert.match(site, /\/auth\/confirm\?via=\$\{mode === "link" \? "link" : "oauth"\}&p=\$\{provider\}&next=/);
  const ret = read(dir + "AuthReturn.java");
  assert.match(ret, /"\/auth\/confirm\?via="/);
  const route = read("app/auth/confirm/route.ts");
  for (const k of ["next", "code", "error", "error_code", "error_description"]) {
    assert.match(ret, new RegExp(`"${k}"`));
    assert.match(route, new RegExp(`get\\("${k}"\\)`));
  }
});
