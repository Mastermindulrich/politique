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
  re-attaches: the call screen comes back with its timer. If the page is gone (reloading), the
  engine shows its own minimal call bar (name, timer, hang up) so the call is never invisible.
- **CallKit / ConnectionService own every call**, outgoing included (CXStartCallAction /
  self-managed ConnectionService). Ending from the phone's call screen, the Dynamic Island, a
  Bluetooth headset or the page all go through one path. No ghost calls by construction.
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

## What stays on the web engine

- Browsers (website): unchanged.
- Group calls (mesh up to 8): web engine in a first step, native next.
- Video effects (MediaPipe filters, backgrounds, faces): they need the page's camera. In native
  calls the effects button is hidden until they are rebuilt natively (Vision person segmentation +
  Core Image on iPhone, ML Kit selfie segmentation on Android).
- Screen sharing: computers only, as today.

## Rollout

- Native only when the app build supports it (`PolitiqueRTC.version >= 1`); older builds keep the
  web engine, so the website deploy and the app build can ship in any order.
- Kill switch: Vercel env `NATIVE_CALLS=off` sends every app back to the web engine.
- Needs one new iPhone build and one new Android build (never uploaded without Ulrich's OK).

## Photos (same change, WhatsApp's model)

- Sending: photos are resized on the phone before upload (standard: 2048 px long side, JPEG/WebP
  ~0.82); an "HD" switch in the composer sends up to 4096 px. Originals of 24 MP are never stored
  or downloaded by default.
- Viewing: the viewer shows a screen-size copy; the full file only loads on zoom or save; only the
  photo on screen and its neighbours are kept in memory (PR #188).
