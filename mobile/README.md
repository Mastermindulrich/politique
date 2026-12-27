# POLITIQUE for Android and iOS

The apps are a [Capacitor](https://capacitorjs.com) shell around the live site
(`https://www.politique-ci.com`). Everything deployed to Vercel reaches the apps at once;
only changes inside this folder (native code, plugins, icons, splash) need a new store build.

What is native:

- **Push notifications**: FCM on Android, APNs on iPhone. The site detects the app
  (`window.Capacitor`, user agent `PolitiqueApp/1.0`) and switches from Web Push to native
  push (`lib/native.ts`). Devices are saved in `politique.push_subscriptions` with the endpoint
  `https://native.invalid/<android|ios>/<token>`, and `lib/native-push.ts` sends to them. No
  database change was needed.
- **Incoming calls ring like a phone call**, even on a locked phone:
  - Android: a data-only FCM message (`type: "call"`) makes the app show a full-screen call
    notification with Answer / Decline and the ringtone (`CallNotifier.java`,
    `CallMessagingService.java`). "Answer" opens the conversation with `?call=<id>&answer=1` and
    the site picks the call up (`lib/native-call.ts`, `call-provider.tsx`). `call_cancel` stops it.
    "Decline" tells the caller at once, with the app closed (`CallActionReceiver.java`,
    `/api/app/decline`).
  - iPhone: a **VoIP push** (PushKit) wakes the app and **CallKit** shows the native call screen
    (`CallManager.swift`, plugin `PolitiqueCall`). The VoIP token is saved as
    `https://native.invalid/ios-voip/<token>`; it is used for calls only (one push to ring, one to
    stop). It uses the same APNs key as normal push (topic `com.politiqueci.app.voip`).
  - When the app is already on screen, the page rings by itself and the native screen is skipped.
- Icon, splash screen, status bar, notification channels ("Messages" and "Activité"), tap on a
  notification opens the right page.
- Links to other sites open in the phone's browser; `www/offline.html` shows when there is no
  connection.
- The iPhone's own features (widgets, share sheet, Siri, notification photos) are in
  `ios/`; Android's are listed below.

## Android: what the shell adds

The second version of the Android shell says so in its user agent (`PolitiqueAndroid/2`); the site
switches each feature on only for builds that have it (`lib/native.ts`, `lib/android-shell.ts`).
All of it is Java in `android/app/src/main/java/com/politiqueci/app/`, with no extra library
beyond Google Play's review and update sheets.

| What the member sees | Where |
|---|---|
| Notifications drawn by the app: a conversation with the sender's photo, **Répondre** and **Marquer comme lu** on the banner, post photos, one stack per conversation | `Notifier.java`, `NotifyActionReceiver.java`; the server sends data-only messages to devices registered as `native2` (`lib/native-push.ts`), and `/api/app/reply`, `/api/app/read`, `/api/app/delivered` are the ones the iPhone uses |
| Calls ring full screen with the caller's photo; an answered call lives on behind other apps with a hang-up button in the status bar, the screen goes dark against the ear, a video call floats in a small window | `CallNotifier.java`, `CallService.java` (foreground service, type microphone), `MainActivity` (picture-in-picture) |
| Back gesture: the screen shrinks under the finger and shows the one behind it; on the home tab Android shows the phone's home screen | `MainActivity.listenBack` hands the gesture to `window.PolitiqueBack` (`app/components/shell/edge-back.tsx`) |
| Five home-screen widgets (Ma commune with pages, pharmacy on duty, messages, papers, alerts), sized by the launcher, in the wallpaper's colours on Android 12+ | `Widgets.java`, `WidgetData.java`, `WidgetJob.java` (refresh every 30 min, only with a network; drawn again every 6 h without one), `WidgetRules.java`: a phone left offline stops showing a pharmacy whose turn is over, counts the days itself and says how old the rest is |
| Quick Settings tiles "Publier" and "Messages"; long-press on the icon for Publier, Messages, Rechercher, Ma commune | `PostTile.java`, `MessagesTile.java`, `Shortcuts.java` |
| "Share" from Photos, Chrome or any app publishes to POLITIQUE without opening it | `ShareActivity.java` to `/api/app/share` |
| The member's recent conversations appear as people in every app's share sheet; tapping one sends the text, link or photos straight into that conversation | `Conversations.java` (one long-lived shortcut per conversation, from `/api/app/conversations` and from each message notification), `res/xml/shortcuts.xml`, `ShareActivity.java` to `/api/app/send` |
| A conversation can float as a bubble over other apps (Android 11+, when the member asks for it on the notification) | `Notifier.bubble`, `BubbleActivity.java`: the app's own screen started on the conversation; the site sees `PolitiqueBubble/1` in the user agent (`inBubble` in `lib/native.ts`) and leaves out calls and tours, back folds the bubble |
| Edge to edge on every Android version, system bars follow the page's light or dark look, themed (monochrome) icon, animated splash | `MainActivity.paint`, `res/drawable*/`, `res/values*/` |
| A link to politique-ci.com tapped anywhere opens the app (not `/api/`, not the sign-in hand-off) | manifest App Links filter + `/.well-known/assetlinks.json` on the site (env `ANDROID_CERT_SHA256`) |
| No connection: the app's own screen, and "Réessayer" returns to the page that failed | `LoadGuard.java`, `www/offline.html` |
| Update required: Google Play's update sheet over the app | `PolitiqueShellPlugin.update` |
| Settings > Notifications tells the member what the phone holds back (notifications off, calls not allowed on the lock screen, a battery saver that closes apps, the maker's "auto-start" switch on Tecno, Infinix, itel, Xiaomi, Oppo, Vivo, Huawei) with the button that opens the right screen | `PolitiqueShellPlugin.info`, `openSettings`, `Makers.java` |
| A cold start does its waiting side by side: the web view's engine starts while Android creates the screen, the page to show is fetched while the bridge is built, the database host is reached over HTTP/3, and up to 120 MB of the site stays on the phone | `PolitiqueApp.java`, `Start.java` (AndroidX WebKit 1.18); each call is checked against what the phone's web view has, and the lot falls back to a plain start |
| "Add a photo" opens Android's photo picker (recent photos and albums, no permission asked) | `MediaChrome.java`; documents and the camera keep Capacitor's chooser |

One door for everything that opens the app from outside (widgets, tiles, shortcuts, notifications,
links): an `ACTION_VIEW` intent on `https://www.politique-ci.com/<path>` to `MainActivity`
(`Shared.open`). A closed app starts directly on that page; a running one gets `appUrlOpen` and
the site navigates.

Kept out on purpose: a per-app language in Android's settings (the language is chosen in
POLITIQUE and follows the account), one-tap Google sign-in (needs Google Cloud setup by the
owner), and a location permission (the site never asks where the phone is).

Three switches to fall back on, all Vercel variables: `FCM_RICH=off` makes the server send every
Android phone the older, system-drawn notification again; `FCM_BUBBLES=off` keeps the app-drawn
notifications but stops offering bubbles; `ANDROID_START=lite` stops fetching the page ahead of a
cold start and `ANDROID_START=off` stops everything `Start.java` does (the app learns it at its
next launch and applies it from the one after).

On Android everything that sits above a page is drawn the Android way (Material 3 Expressive) by
the site itself: `html.android` in `app/globals.css`, for the app and for browsers. That covers
the phone bar, the button to post, bottom sheets (no "Cancel" row), top bars (flat, tinted once
the page scrolls under them), menus, confirmations (a dialog in the middle of the screen),
switches, chips, the short message at the bottom (a snackbar) and what a press looks like. Nothing
there uses blur. A component keeps its iPhone markup and only carries a class name the Android
rules hang on (`tests/android-app.test.mts` checks each one is still there).

While the app is on screen the page shows its own banner for a new message; a bubble or the share
sheet on screen does not count as the app (`MainActivity.onScreen`), so the phone still notifies.

App id (both stores): `com.politiqueci.app`.

## Build

GitHub Actions (`.github/workflows/mobile.yml`) builds on every change to `mobile/`:

- **Android test app**: download `politique-android-test-apk` from the run's Artifacts,
  copy it to an Android phone and open it (allow "install unknown apps").
- **Play Store bundle** (`.aab`): built when the keystore secrets exist.
- **Emulator smoke test** (job `android-emulator`, after the build): the test app on an Android 15
  emulator: install, cold start, the site in the web view and checks inside the page (user agent,
  bridge, back gesture, width, Capacitor's file route refusing the phone's files:
  `page-checks.mjs`, which also reloads the page and prints every console error in full, plus
  where the server's HTML and the page React built differ: the place to look when React reports
  error #418 on an old web view), a politique-ci.com link, the Publier
  shortcut, back, a text shared from another app, dark mode, 130 % text, the widgets and the share sheet drawn at
  small sizes with nothing cut (`LayoutsTest`), and what the app declares
  (`mobile/android/smoke/emulator-smoke.sh`). Screenshots, device log and dumps: artifact
  `android-emulator-smoke`. It fails on a crash, an ANR, or a page that is not the site.
- **iPhone**: compiled for the simulator on every change, including merges to main.
  Nothing is uploaded to TestFlight automatically: **only the owner decides when a new build
  goes out.** After his OK, run "Mobile apps" by hand (Actions → Mobile apps → Run workflow,
  branch `main`, tick "Upload to TestFlight"), or from a session:
  `gh api -X POST repos/Mastermindulrich/politique/actions/workflows/mobile.yml/dispatches -f ref=main -f 'inputs[upload_testflight]=true'`.
  Google Play is never uploaded by CI; the signed `.aab` is only kept as a run artifact.

Locally: `npm ci && npx cap sync`, then `npx cap open android` (Android Studio) or
`npx cap open ios` (Xcode, Mac only). Regenerate icons and splash from `assets/` with
`npm run assets`.

## One-time setup (owner)

### 1. Firebase (Android push), free

1. https://console.firebase.google.com → Add project "POLITIQUE" (Analytics not needed).
2. Add an Android app with package name `com.politiqueci.app`. Download
   `google-services.json` to `android/app/` (done: project `politique-42372`; it is a public
   config file, not a secret). The secret `GOOGLE_SERVICES_JSON` can override it.
3. Project settings → Service accounts → Generate new private key. Put the whole JSON in the
   Vercel env var `FCM_SERVICE_ACCOUNT` (production + preview) of project `politique`.

### 2. Apple (iPhone push and App Store), 99 USD per year

1. Enrol at https://developer.apple.com/programs/ (as an organisation this needs a D-U-N-S
   number; as an individual it's faster).
2. Certificates, IDs & Profiles → Identifiers → register App ID `com.politiqueci.app`
   with **Push Notifications** enabled.
3. Keys → create a key with **Apple Push Notifications service (APNs)**. Download the `.p8`
   (only once). Vercel env vars: `APNS_KEY` (file content), `APNS_KEY_ID`, `APNS_TEAM_ID`
   (`APNS_BUNDLE_ID` defaults to `com.politiqueci.app`).
4. App Store Connect → create the app "POLITIQUE" with that bundle id, then an
   **App Store Connect API key** with the **Admin** role (Users and Access → Integrations →
   App Store Connect API). Add GitHub secrets `APPSTORE_API_KEY_ID`, `APPSTORE_API_ISSUER_ID`,
   `APPSTORE_API_KEY_P8` (the downloaded `.p8` content) and `APPLE_TEAM_ID`. From then on,
   a manual run of "Mobile apps" with "Upload to TestFlight" ticked signs the iPhone app and
   uploads it to TestFlight (merges to main never upload).
5. TestFlight → create an external testing group with a **public link** and share it with
   the first users (they install Apple's TestFlight app, then POLITIQUE).

### 3. Google Play, 25 USD once

1. https://play.google.com/console → create a developer account (identity check takes a few
   days; new personal accounts must run a closed test with 12 testers for 14 days before
   production).
2. Create the app "POLITIQUE". Use **Play App Signing**.
3. Create an upload keystore once, keep it safe, and add the secrets
   `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
   `ANDROID_KEY_PASSWORD`:

   ```sh
   keytool -genkeypair -v -keystore upload.jks -alias politique -keyalg RSA -keysize 2048 -validity 10000
   base64 -i upload.jks | pbcopy   # macOS; on Linux: base64 -w0 upload.jks
   ```

### Calls and the stores

- Apple: enable **Push Notifications** on the App ID (VoIP pushes need nothing more with a .p8
  key). The app declares the `voip` and `audio` background modes; App Review accepts them because
  the app makes real voice and video calls. Explain in the review notes: "Voice and video calls
  between members; incoming calls ring through CallKit."
- Google Play: the app uses `USE_FULL_SCREEN_INTENT` for incoming calls. In Play Console →
  App content → **Full-screen intent**, choose "Calling" (Android 14+ only grants it to calling
  and alarm apps).

### Store listing checklist

Privacy policy URL `https://www.politique-ci.com/confidentialite`, support e-mail,
screenshots (phone), short and long description (FR + EN), content rating questionnaire,
data safety form (e-mail, voting place kept private, user content), account deletion
(in app: Paramètres → Supprimer mon compte), user reporting and blocking (present).
