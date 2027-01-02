# Native call engine (iPhone and Android apps)

Decision: Ulrich, 2026-12-18, after a video call died when a photo was opened and left a ghost
call on the iPhone call screen. "A permanent and structural fix, the way WhatsApp does it."

## Why the web engine cannot reach WhatsApp's level

Until now a call in the apps ran inside the app's web page (WKWebView on iPhone, WebView on
Android): WebRTC, camera, microphone, signalling, all JavaScript. Three consequences:

1. **The call lives and dies with the page.** iOS kills a page that uses too much memory (big
   photos, effects), Android can recreate the activity, a deploy can reload it: the call is gone,
   and on iPhone CallKit keeps showing a call nobody is in.
2. **No video outside the app.** iPhone stops the camera of a web page in the background and a
   WKWebView cannot hand WebRTC video to Picture in Picture.
3. **The phone's call system only half knows the call.** CallKit and Android's telecom stack
   manage audio routing, interruptions (a GSM call arriving), Bluetooth and the lock screen for
   calls they own; ours was only reported when ringing.

WhatsApp, Signal, Messenger and FaceTime all run the call in native code owned by the phone's call
system, with the screen as a remote control. That is the design below.

## Design

```
 page (React)  ── remote control ──►  native call engine  ◄── CallKit / ConnectionService
   ringing, UI, buttons                 WebRTC (libwebrtc)        audio session, lock screen,
   rects of video frames                camera + microphone       Bluetooth, GSM interruptions
                                         signalling socket ─────► Supabase Realtime `call-<id>`
                                         video views + PiP
```

- **Same wire protocol.** The native engine speaks the exact signalling of `lib/call-session.ts`
  (`{k, f, t, u, d}` on broadcast event `sig` of the public channel `call-<id>`), so an app on the
  native engine and a browser on the web engine call each other with no server change.
- **Own signalling socket.** The engine opens its own Phoenix websocket to Supabase Realtime
  (anon key, public channel, like the page does today). A page reload never touches it.
- **Handoff point.** The page keeps ringing, `startCall` / `answerIce`, the accept/taken handshake
  and all UI. When the media should start, it calls `PolitiqueRTC.start(...)` with the call id,
  role, device ids, TURN servers and the Realtime URL + anon key, and closes its own channel. From
  then on the engine owns the call; the page only sends commands (mic, camera, flip, react,
  hang up, layout) and receives events (state, remote mic/cam, reactions, stats).
- **Survives the page.** On start the page asks `PolitiqueRTC.current()`. If a call is running it
  re-attaches: the call screen comes back with its timer. While the page is gone (reloading), the
  system shows the call: CallKit's screen, green pill and Dynamic Island on iPhone; the ongoing
  call notification with its timer and "Hang up" on Android. The page does not hang up on
  `pagehide` or unmount any more for a native call.
- **iPhone: CallKit owns every call**, outgoing and answered-in-the-app included
  (CXStartCallAction, `CallManager.adoptNativeCall`). Ending from the phone's call screen, the
  Dynamic Island, a Bluetooth headset or the page all go through one path (CXEndCallAction ->
  engine.finish), mute follows CXSetMutedCallAction, and the audio session is the one CallKit
  activates. No ghost calls by construction.
- **Android: CallService** (foreground service, types microphone + camera for video, CallStyle
  notification) keeps the process, microphone and camera alive behind other apps and in Picture in
  Picture; "Hang up" on the notification ends the call in the engine directly, page or no page.
  Next step: a self-managed ConnectionService (Jetpack Core-Telecom) so Bluetooth car kits and
  Android Auto see the call like WhatsApp's.
- **Video.** Native views (RTCMTLVideoView on iPhone, SurfaceViewRenderer on Android) sit behind
  the transparent web view at the rectangles the page reports, so the React call screen keeps its
  look and draws its buttons over the video. No more canvas painting on WebKit.
- **Picture in Picture.** iPhone (iOS 15+): AVPictureInPictureVideoCallViewController fed by an
  AVSampleBufferDisplayLayer renderer; the camera keeps running in the background because the app
  declares the `voip` background mode and links iOS 18 (AVCaptureSession
  isMultitaskingCameraAccessSupported). Android: the activity enters PiP with the remote video.
- **Same media settings as the web engine**: relay-only ICE through Cloudflare TURN (no IP
  addresses exchanged), Opus mono 48 kHz with audio priority high, HD video 720p30 up to 1080p,
  2.5 Mb/s cap, "balanced" degradation, perfect negotiation (callee polite), ICE restart after
  4 s disconnected, end after 25 s without a path.

## Files

- Site: `lib/native-rtc.ts` (bridge), `app/components/call/call-provider.tsx` (`goNative`,
  `leaveNative`, resume on load), `call-screen.tsx` (`data-native-video` slots, `useNativeSlots`),
  `app/globals.css` (`html.native-call-under`).
- iPhone: `NativeCallEngine.swift`, `RealtimeSignal.swift`, `NativeCallViews.swift` (Metal views +
  PiP `SampleBufferRenderer`), `PolitiqueRTCPlugin.swift`, `CallManager.swift` (CallKit), WebRTC
  from SPM `stasel/WebRTC` 159.0.0.
- Android: `NativeCallEngine.java`, `RealtimeSignal.java` (OkHttp), `NativeCallViews.java`
  (SurfaceViewRenderer under/over the web view), `PolitiqueRTCPlugin.java`, `CallService.java`,
  WebRTC from `io.github.webrtc-sdk:android` 150.7871.10.

## What stays on the web engine

- Browsers (website): unchanged.
- Group calls: native too (see below). Watching a live (Receiver): web view.
- Screen sharing: computers only, as today.

## Video effects

Filters, drawn styles, touch-up, low light, backgrounds and face effects are drawn by the app, between
the camera and WebRTC, in calls (1:1 and group) and lives. The page keeps the panel and the choice
(`lib/native-effects.ts`) and sends numbers, not names: `nativeLook()` in `lib/call-effects.ts` gives
the colour matrix, the style, the blur and the background picture, so a new colour filter needs no new
app. Only a new style or a new face drawing does.

- iPhone: `VideoEffects.swift` (between camera and WebRTC), `EffectsRenderer.swift` (Metal, Apple's
  Vision for the person's outline and the face points: no model in the app), `FaceArt.swift`.
- Android: `VideoEffects.java`, `EffectsShader.java`, `FaceArt.java`; MediaPipe Tasks 0.10.35 with the
  website's two models in `assets/effects` (selfie_segmenter, face_landmarker). 0.10.35 because later
  versions need Android 9. Its usage reports to Google are cut out by `proguard-rules.pro`.
- No picture leaves the phone. With no effect on, the camera's pictures pass untouched.
- A chosen background never gives way to the room: when the outline is missing, the image is dropped.
  An iPhone app in the background may not draw, so the others then keep the last picture.
- Five pictures in a row that cannot be drawn: the plain camera goes out again and the page gets the
  `effects` event `{state: "failed"}`.
- The page offers the button when `PolitiqueRTC.info().effects >= 1`; older builds keep it hidden.
- The website is the reference. `tests/native-effects.test.mts`, `FaceArtTest.java` and
  `mobile/ios/checks/effects` (run on the Mac in "Mobile apps") compare shaders and drawings with it.

## Rollout

- Native only when the app build supports it (`PolitiqueRTC.version >= 1`); older builds keep the
  web engine, so the website deploy and the app build can ship in any order.
- Kill switch: Vercel env `NEXT_PUBLIC_NATIVE_CALLS=off` (then redeploy) sends every app back to
  the web engine. If the app refuses a call (no relay servers, permission missing, engine busy),
  the page opens its own camera and the web engine takes it, for that call only.
- Needs one new iPhone build and one new Android build (never uploaded without Ulrich's OK).

## Ending and ringing, on a bad network and with several devices

- Hanging up: the goodbye ("hangup", or "bye" in a group) leaves even when the channel is not open at
  that moment (slow 3G, Wi-Fi to mobile data). Android keeps the channel up to 20 s for that one
  message, without a sound (`RealtimeSignal.leave`). iPhone: still to do (it closes after 0.5 s).
- Answered on one device: the caller's page tells the member's Android phones to stop ringing
  (`stopOtherPhones`). Never sent to iPhones, where CallKit shows every VoIP push as a call.
- A call that is over never rings again, even if Google delivers its last ring late (`CallNotifier.over`).
- A second call during a call or a live run by the app: no ringtone; the caller hears "busy" and the
  member gets a missed call (`CallRules.onRing`, `/api/app/decline` with `busy`).

## When the picture is missing or stops (January 2027)

Three video calls in a row had no picture, one rang on after the caller had gone, one never rang. The rules since:

- **The place of a picture and the picture come in any order.** The page gives the place once the call
  starts; the camera and the other person arrive later. Both apps keep the last place and show a picture
  there when it arrives (`placeAgain`), and the page repeats the places, which repairs older builds.
- **Each phone watches its own camera.** `CameraWatch` (Java, and Swift in NativeCallEngine.swift) sees that
  no picture comes out, opens the camera again (at once, then 1, 2, 4, 8, 10 s) and says `cam: false`
  meanwhile: "camera off" is true, a still picture is not.
- **Each page watches the other person's picture** (`lib/call-watch.ts`, every 2 s). Nothing for 4 s while
  their camera is on: it sends `media {mic, cam, stall: n}`, again after 10, 18, 32 and 52 s, and the
  screen says "Video interrupted". The phone that hears `stall` restarts its camera, then its sender,
  then (from the third time) the caller looks for a new path. Builds whose `info()` has `heals: 1` do it in
  the engine; for older ones the page does it with `setCamera`.
- **A ring is only "seen" once it was taken** (`planRing`). Calling back while "Call ended" still shows
  rings; the same person calling during the call waits one ring; two people calling each other keep one call.
- **Ringing and connecting always end.** No ring heard for 11 s, or the connection to Realtime lost: the
  page asks the server if the call is over (`callOver`), and so does answering. Connecting stops after 30 s
  in the apps, 35 s in the page.
- **The record of a call** (`call-trace` in the server log) has a line every 10 s: `h {fps, w, kbps, rtt,
  lost, cam, rcam, outFps, camDown, camRestarts, freezes}`, and `stall` / `stall-rx` when a picture stopped.

Not covered yet: in a group call each camera is watched, but not each received picture.

## Photos (same change, WhatsApp's model)

- Sending: photos are resized on the phone before upload (standard: 2048 px long side, JPEG/WebP
  ~0.82); an "HD" switch in the composer sends up to 4096 px. Originals of 24 MP are never stored
  or downloaded by default.
- Viewing: the viewer shows a screen-size copy; the full file only loads on zoom or save; only the
  photo on screen and its neighbours are kept in memory (PR #188).

## Same update: media done by the phone (plugin "PolitiqueMedia")

Files: `mobile/ios/App/App/PolitiqueMediaPlugin.swift`, `mobile/android/.../PolitiqueMediaPlugin.java`,
`VideoActivity.java` (Media3), `lib/native-media.ts`. Off switch: `NEXT_PUBLIC_NATIVE_MEDIA=off`.

| Feature | Before (web view) | Now (app) | Standard compared with |
|---|---|---|---|
| Picking photos | originals through the page (~100 MB decoded each) | sized on the phone, standard 2048 px / "Photos HD" 4096 px, metadata dropped, file handed over in 2 MB slices | WhatsApp standard/HD |
| Post videos (iPhone) | MOV/HEVC as picked | converted to MP4 1080p, location removed | Instagram / X upload |
| Save a photo | share sheet, then "Save Image" | one tap into Photos / gallery (Pictures/POLITIQUE) | WhatsApp save |
| Share a link | navigator.share (none on Android: copied the link) | the phone's share sheet on both | every native app |
| Watching a post video | inline web player | tap: Apple's / Android's player, full screen, picture in picture | Instagram, X |
| Voice notes | MediaRecorder in the page | AVAudioRecorder / MediaRecorder AAC; keeps recording screen-locked; leaves the call's audio session alone | WhatsApp |

Every page call answers null without the app or with an older build, and the website's own way goes on.
Camera capture and plain files still use the page's inputs (single files, no memory risk).

## Group calls in the apps' engine

Same mesh protocol as `lib/group-call.ts` (channel `gcall-<id>`, event `g`, kinds hello/bye/desc/cand/media/react,
`p` = my profile on hello/desc, smaller device id offers, upload shared 2.6 Mb/s ÷ n, scale 1.5/2, 20 fps from 4),
so app phones and browsers share one call. The page still rings, answers and keeps its channel only to hear
"answered on my other phone"; after answering `enterGroup` hands the call to the app (`goNativeGroup`), the
page's `GroupSession` switches to native mode (members come from the app's `state` events, no "bye" from the
page). Each tile with a camera is a `data-native-video="g:<device>"` slot (mine is `local`); the app puts a
video view per member under the see-through page. PiP shows the first member with video. The app ends the call
itself 50 s after the last member left if the page is gone.

## Lives in the apps' engine (NativeLive)

The streamer and the guests on screen send their camera from the app, not from the web view
(`NativeLive.swift`, `NativeLive.java`, wrapped by `lib/native-live.ts` with the same shape as
`Publisher`). The page keeps everything else: the server's offer/answer (`/api/live`), beats,
guests, comments, and the viewers' `Receiver` (watching stays on the web).

- Same simulcast versions as the web (`LAYERS`: a/b/c for the streamer, b/c for a guest). iPhone
  puts VP8 first in the offer so libvpx makes all versions (the hardware H.264 encoder makes only
  one); Android uses `SimulcastVideoEncoderFactory` (hardware per version, software fallback).
- The preview and the on-air picture are drawn by the app under the see-through page, in the
  `[data-native-video="local"]` slot (`useNativeSlots`, now in `app/components/call/native-slots.ts`).
  Sheets and toasts carry `data-over-call` so they stay visible over it.
- A reload of the page no longer ends the live: `/direct/nouveau` asks `NativePublisher.resume()`;
  the tag stored with the answer (live id, topic, key, title) brings the streamer straight back to
  the room, or publishes again with the same camera if the connection dropped meanwhile.
- Android: `CallService` shows "En direct" with "Terminer le direct" and keeps camera and microphone
  when the streamer switches apps; that button stops the camera and the page ends the live.
- A live and a call never share the camera: each engine answers "busy" while the other is on.
- Effects: as in calls, see "Video effects".
- Off switch: `NEXT_PUBLIC_NATIVE_LIVES=off` (or `NEXT_PUBLIC_NATIVE_CALLS=off`).
