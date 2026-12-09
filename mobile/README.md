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
  - iPhone: a **VoIP push** (PushKit) wakes the app and **CallKit** shows the native call screen
    (`CallManager.swift`, plugin `PolitiqueCall`). The VoIP token is saved as
    `https://native.invalid/ios-voip/<token>`; it is used for calls only (one push to ring, one to
    stop). It uses the same APNs key as normal push (topic `com.politiqueci.app.voip`).
  - When the app is already on screen, the page rings by itself and the native screen is skipped.
- Icon, splash screen, status bar, Android back button, notification channels
  ("Messages" and "Activité"), tap on a notification opens the right page.
- Links to other sites open in the phone's browser; `www/offline.html` shows when there is no
  connection.

App id (both stores): `com.politiqueci.app`.

## Build

GitHub Actions (`.github/workflows/mobile.yml`) builds on every change to `mobile/`:

- **Android test app**: download `politique-android-test-apk` from the run's Artifacts,
  copy it to an Android phone and open it (allow "install unknown apps").
- **Play Store bundle** (`.aab`): built when the keystore secrets exist.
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
