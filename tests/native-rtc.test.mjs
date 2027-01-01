import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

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
  assert.match(s, /useNativeSlots\(nat, mini, under\)/);
  assert.match(read("app/components/call/native-slots.ts"), /nativeRtc\.layout\(remote, local, mini, group\)/);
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
  assert.match(sig, /event: String = "sig"/);
  assert.match(sig, /"event": event/);
  assert.match(read("lib/call-session.ts"), /"sig"/);
});

test("the Android app runs the same engine contract, kept alive by CallService", () => {
  const dir = "mobile/android/app/src/main/java/com/politiqueci/app/";
  const plugin = read(dir + "PolitiqueRTCPlugin.java");
  assert.match(plugin, /@CapacitorPlugin\(name = "PolitiqueRTC"\)/);
  for (const m of ["info", "start", "current", "hangup", "detach", "setMic", "setCamera", "setSpeaker", "send", "layout", "stats"]) assert.match(plugin, new RegExp(`public void ${m}\\(PluginCall call\\)`), m);
  assert.match(read(dir + "MainActivity.java"), /registerPlugin\(PolitiqueRTCPlugin\.class\)/);
  // the notification's "Hang up" and swiping the app away end the native call directly
  assert.match(read(dir + "CallActionReceiver.java"), /engine\.finish\("ended", true, "notification"\)/);
  assert.match(read(dir + "CallService.java"), /FOREGROUND_SERVICE_TYPE_CAMERA/);
  const manifest = read("mobile/android/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /foregroundServiceType="microphone\|camera"/);
  assert.match(manifest, /FOREGROUND_SERVICE_CAMERA/);
  assert.match(read("mobile/android/app/build.gradle"), /io\.github\.webrtc-sdk:android/);
  assert.match(read(dir + "RealtimeSignal.java"), /"sig"/);
});

test("the apps read the other phone's signals: a broadcast is matched on the channel's own event", () => {
  // A broadcast frame is {event:"broadcast", payload:{event:"sig"|"g", payload:{...}}}. Both apps once
  // compared the inner event with the frame's outer one ("broadcast"), so no offer or answer ever
  // reached a native call (fixed 2026-12-24).
  const swift = read("mobile/ios/App/App/RealtimeSignal.swift");
  const handle = swift.slice(swift.indexOf("private func handle("), swift.indexOf("private func dropped("));
  assert.doesNotMatch(handle, /\blet event\b/, "no local named event shadows the channel's event");
  assert.match(handle, /\(p\["event"\] as\? String\) == self\.event/);
  const dir = "mobile/android/app/src/main/java/com/politiqueci/app/";
  const java = read(dir + "RealtimeSignal.java");
  const jhandle = java.slice(java.indexOf("private void handle("), java.indexOf("private void dropped("));
  assert.doesNotMatch(jhandle, /String event\s*=/, "no local named event shadows the channel's event");
  assert.match(jhandle, /SignalFrame\.kind\(m, topic, joinRef, event\)/);
  assert.match(jhandle, /SignalFrame\.signal\(m, topic, event\)/);
  const frame = read(dir + "SignalFrame.java");
  assert.match(frame, /channelEvent\.equals\(p\.optString\("event"\)\)/);
  assert.match(frame, /"broadcast"\.equals\(frame\.optString\("event"\)\)/);
  // the real frames are read on the build machine in the android job
  const unit = read("mobile/android/app/src/test/java/com/politiqueci/app/SignalFrameTest.java");
  for (const t of ["offerFromTheOtherPhoneReachesTheCall", "groupCallsListenToTheirOwnEvent", "otherChannelsAndOtherEventsAreLeftAlone", "joinReplyAndErrors"]) assert.ok(unit.includes(t), t);
  assert.match(read(".github/workflows/mobile.yml"), /gradlew testDebugUnitTest/);
  assert.match(read("mobile/android/app/build.gradle"), /testImplementation "org\.json:json:/);
  // and the web engine sends exactly that shape
  assert.match(read("lib/call-session.ts"), /send\(\{ type: "broadcast", event: "sig", payload \}\)/);
});

test("group calls run in the apps' engine too, same protocol as lib/group-call.ts", () => {
  const ios = read("mobile/ios/App/App/NativeCallEngine.swift");
  const android = read("mobile/android/app/src/main/java/com/politiqueci/app/NativeCallEngine.java");
  // channel and event of the web group engine
  assert.match(ios, /o\.group \? "gcall-\\\(o\.callId\)" : "call-\\\(o\.callId\)"/);
  assert.match(ios, /event: o\.group \? "g" : "sig"/);
  assert.match(android, /\(opts\.group \? "gcall-" : "call-"\) \+ opts\.callId, opts\.group \? "g" : "sig"/);
  // same pairs: the smaller device id makes the offers
  assert.match(ios, /polite: o\.deviceId > device/);
  assert.match(android, /o\.deviceId\.compareTo\(device\) > 0/);
  // goodbye instead of hangup, and the same upload sharing
  assert.match(ios, /signal\?\.leave\(\["k": o\.group \? "bye" : "hangup"/);
  assert.match(android, /message\(o\.group \? "bye" : "hangup", null, null\)/);
  // The goodbye still leaves when the channel is not open at that moment (slow 3G, Wi-Fi to mobile data).
  assert.match(android, /if \(s != null && goodbye != null\) s\.leave\(goodbye\);/);
  for (const src of [ios, android]) assert.match(src, /2_600_000 \/ n/);
  const g = read("lib/group-call.ts");
  assert.match(g, /if \(!this\.nativeMembers\) this\.send\("bye"\);/);
  const p = read("app/components/call/call-provider.tsx");
  assert.match(p, /if \(\(nativeCapable\.current \|\| [^\n]*nativeRtcAvailable\(\)\)\)\) && \(await goNativeGroup\(g, ice\)\)\) return;/);
  assert.match(p, /g\.setNativeMembers\(n\.members \?\? \[\]\)/);
  assert.match(read("app/components/call/group-parts.tsx"), /data-native-video=\{tile\.me \? "local" : `g:\$\{tile\.device\}`\}/);
  assert.match(read("app/components/call/native-slots.ts"), /nativeRtc\.layout\(remote, local, mini, group\)/);
});

test("Android 1:1 native call keeps looking for a new path while reconnecting, not a single ICE restart", () => {
  const e = read("mobile/android/app/src/main/java/com/politiqueci/app/NativeCallEngine.java");
  // the timer re-arms itself every 3 s while the call is reconnecting
  assert.match(e, /rescue\(\);\n\s+main\.postDelayed\(this, 3000\);/);
  // a restart offer with no answer is sent again, otherwise a fresh restart every 8 s
  assert.match(e, /private void rescue\(\) \{[\s\S]*?HAVE_LOCAL_OFFER\) \{\n\s+resend\(\);[\s\S]*?>= 8000\) restart\(\);/);
  // still bounded: the 25 s give-up stays
  assert.match(e, /finish\("failed", true, "reconnect-timeout"\)/);
});

test("Android: native calls and lives take the phone's sound like a phone call and move it one way only", () => {
  const dir = "mobile/android/app/src/main/java/com/politiqueci/app/";
  const audio = read(dir + "CallAudio.java");
  // audio focus for a voice call: other apps' music pauses during the call and resumes after it
  assert.match(audio, /AUDIOFOCUS_GAIN_TRANSIENT/);
  assert.match(audio, /USAGE_VOICE_COMMUNICATION/);
  assert.match(audio, /abandonAudioFocusRequest/);
  // the output moves through the shell's route (setCommunicationDevice on Android 12+), never directly
  assert.match(audio, /PolitiqueShellPlugin\.speaker\(/);
  assert.match(audio, /PolitiqueShellPlugin\.release\(am\)/);
  for (const f of ["NativeCallEngine.java", "NativeLive.java"]) {
    const src = read(dir + f);
    assert.match(src, /CallAudio\.begin\(ctx, /, f);
    assert.match(src, /CallAudio\.end\(ctx\)/, f);
    assert.doesNotMatch(src, /setSpeakerphoneOn|setMode\(/, f);
  }
  // a refused camera type keeps the microphone service instead of dropping the call's notification
  assert.match(read(dir + "CallService.java"), /startForeground\(this, ID, n, ServiceInfo\.FOREGROUND_SERVICE_TYPE_MICROPHONE\)/);
});

test("a dropped call keeps looking for a new path on the iPhone and on the site too, and heals fully", () => {
  const ios = read("mobile/ios/App/App/NativeCallEngine.swift");
  assert.match(ios, /interval: 3, repeats: true\)[\s\S]{0,200}self\.rescue\(\)/);
  assert.match(ios, /signalingState == \.haveLocalOffer \{ resend\(\); return \}/);
  assert.match(read("lib/call-session.ts"), /rescue\(\) \{[\s\S]{0,200}"have-local-offer"\) this\.resend\(\);\s*else if \(Date\.now\(\) - this\.restartedAt >= 8000\) this\.restart\(\);/);
  const p = read("app/components/call/call-provider.tsx");
  // a recovery cancels the give-up timer: a second drop gets its own 25 s
  const on = p.slice(p.indexOf("const onConnection = useCallback"), p.indexOf("const handlers = useCallback"));
  assert.match(on, /if \(state === "connected"\) \{\s*for \(const t of \[failTimer, giveUpTimer\]\)/);
  assert.doesNotMatch(on, /later\(/);
});

test("calls start on the headset when one is connected, on every platform", () => {
  const ios = read("mobile/ios/App/App/NativeCallEngine.swift");
  assert.match(ios, /let speaker = loud && \(speakerChoice == true \|\| !NativeCallEngine\.onHeadset\)/);
  // WebRTC re-applies its own settings when it starts the sound: it must hold ours
  assert.match(ios, /RTCAudioSessionConfiguration\.setWebRTC\(conf\)/);
  assert.match(read("mobile/android/app/src/main/java/com/politiqueci/app/PolitiqueShellPlugin.java"), /out\.put\("headset", hasExternal\(am\)\)/);
  assert.match(read("lib/call-audio.ts"), /video && !\(now\.headset \?\? now\.external\)/);
  assert.match(read("app/components/call/call-provider.tsx"), /startCallAudio\(v\.video \|\| v\.camOn\)/);
});

test("a native call never leaves a dead call on the phone's screen, nor starts without the microphone", () => {
  const ios = read("mobile/ios/App/App/NativeCallEngine.swift");
  const start = ios.slice(ios.indexOf('return "busy"'), ios.indexOf("adoptNativeCall(uuid"));
  assert.match(start, /return "permission"/);
  assert.match(start, /return "bad-realtime-url"/);
  const cm = read("mobile/ios/App/App/CallManager.swift");
  assert.match(cm, /neverPickedUp\(uuid\)/);
  assert.match(cm, /info\["native"\] == nil, info\["page"\] == nil/);
  const p = read("app/components/call/call-provider.tsx");
  assert.match(p, /s\.connect\(r\.ice, stream, "callee"\);\s*pageRunsCall\(call\.id\);/);
  // moving to a group call: the old call is let go before the system is told it ended
  assert.match(p, /callRef\.current = null;\s*await nativeRtc\.detach\(\);\s*if \(id\) endNativeCall\(id\);/);
  // Android: a late report from an ended connection never touches the next call
  assert.match(read("mobile/android/app/src/main/java/com/politiqueci/app/NativeCallEngine.java"), /if \(o != null && p != null && p == pc\) connectionChanged\(state\);/);
});

test("Android: a page that loads again does not end the app's own call, and the end does not need the page", () => {
  const dir = "mobile/android/app/src/main/java/com/politiqueci/app/";
  const shell = read(dir + "PolitiqueShellPlugin.java");
  assert.match(shell, /if \(!active && MainActivity\.nativeOwnsCall\(\)\) return true;/);
  for (const f of ["NativeCallEngine.java", "NativeLive.java"]) assert.match(read(dir + f), /CallService\.stop\(ctx\);\s*MainActivity\.callOver\(\);/, f);
  // A picture decides, not what the call began as (camera turned on in a voice call, a member of a group).
  const p = read("app/components/call/call-provider.tsx");
  assert.match(p, /const callPicture = view\.camOn \|\| view\.remoteCam \|\| Boolean\(view\.group\?\.members\.some\(\(m\) => m\.media\.cam\)\);/);
  assert.match(p, /callState\(onCall \? \{ active: true, video: callPicture,/);
  assert.match(read(dir + "NativeCallEngine.java"), /return o != null && \(o\.video \|\| camOn\);/);
  // The screen's video views are given back with the screen.
  assert.match(read(dir + "PolitiqueRTCPlugin.java"), /views\.release\(\);\s*views = null;/);
});

test("a voice call that becomes a video call moves to the loudspeaker, unless the member chose", () => {
  const page = read("app/components/call/call-provider.tsx");
  // My own camera only: when just the other person's comes on, my phone may still be at my ear.
  assert.match(page, /if \(!view\.camOn \|\| viewRef\.current\.phase !== "active" \|\| soundChoice\.current\) return;\s*void startCallAudio\(true\)/);
  assert.match(page, /\}, \[view\.camOn\]\);/);
  assert.match(page, /soundChoice\.current = null;/);
  const svc = read("mobile/android/app/src/main/java/com/politiqueci/app/CallService.java");
  const engine = read("mobile/android/app/src/main/java/com/politiqueci/app/NativeCallEngine.java");
  // The service learns that my camera is on, or Android cuts it behind other apps.
  assert.match(svc, /static void cameraChanged\(\)/);
  assert.match(engine, /CallService\.cameraChanged\(\)/);
});

test("Android: a call over the lock screen stays there while it rings, and only the call shows", () => {
  const dir = "mobile/android/app/src/main/java/com/politiqueci/app/";
  const page = read("app/components/call/call-provider.tsx");
  const shell = read(dir + "PolitiqueShellPlugin.java");
  const main = read(dir + "MainActivity.java");
  // The page says that it rings, which call it means, and when the call is small over the rest of the app.
  assert.match(page, /\{ active: true, video: callPicture, [^}]*call: id, small: mini \} : \{ active: false, ringing, call:/);
  for (const k of ["ringing", "small"]) assert.match(shell, new RegExp(`getBoolean\\("${k}"`), k);
  assert.match(shell, /if \(id != null && \(active \|\| ringing\)\) CallNotifier\.cancel\(getContext\(\), id\);/);
  assert.match(shell, /a\.pageCall\(active, ringing, small\)/);
  // A page that has just loaded says "no call": only LockCall decides when the lock screen comes back.
  assert.doesNotMatch(shell, /setShowWhenLocked|lockEnd/);
  assert.match(main, /lock\.page\(active, ringing\)/);
  assert.match(main, /postDelayed\(lockWait, LockCall\.WAIT_MS\)/);
  // Reading everything never silences a ringing call.
  assert.match(read(dir + "CallNotifier.java"), /putString\("type", "call"\)/);
  assert.match(read("lib/native.ts"), /type\?: unknown \} \| undefined\)\?\.type === "call"/);
});

test("Android: a photo with transparent parts is never sent as a JPEG, which turns them black", () => {
  const dir = "mobile/android/app/src/main/java/com/politiqueci/app/";
  assert.match(read(dir + "PolitiqueMediaPlugin.java"), /written = Shared\.writePhoto\(bmp, os\);[\s\S]*o\.put\("mime", written\);/);
  assert.match(read(dir + "ShareQueue.java"), /Shared\.writePhoto\(b, out\)/);
  for (const f of readdirSync(new URL(`../${dir}`, import.meta.url)).filter((n) => n.endsWith(".java")))
    if (f !== "Shared.java") assert.doesNotMatch(read(dir + f), /CompressFormat\.JPEG/, `${f}: use Shared.writePhoto`);
});

test("Android: in a video call the small picture is always over the big one", () => {
  const v = read("mobile/android/app/src/main/java/com/politiqueci/app/NativeCallViews.java");
  // One picture above the others, never two of the same kind (Android then stacks them by age).
  assert.equal(v.match(/setZOrder\w+\(/g).length, 1);
  assert.match(v, /in\.removeView\(v\);\s*v\.setZOrderMediaOverlay\(over\);/);
  assert.match(v, /place\(local, localTrack, l, layer, density, true, mineOver\)/);
});
