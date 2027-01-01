# Only for the "r8check" build (never sent to a store): what the emulator's tests need to find
# in the app it checks (src/androidTest: VideoEffectsTest, LayoutsTest, and Android's test runner). None of
# it hides a rule missing from proguard-rules.pro: MediaPipe and WebRTC are shrunk as on Google Play.
-keep,allowobfuscation class com.politiqueci.app.VideoEffects { *; }
-keep,allowobfuscation class com.politiqueci.app.ShareActivity { *; }
-keep,allowobfuscation class com.politiqueci.app.Shared { *; }
-keep,allowobfuscation class com.politiqueci.app.Widget* { *; }
-keep class com.politiqueci.app.R$* { *; }
-keep class androidx.tracing.Trace { *; }
-keep class kotlin.Lazy { *; }
-keep class kotlin.LazyKt { *; }
# ShareTest: photos that take time to open, a sheet left while sending.
-keep,allowobfuscation class com.politiqueci.app.ShareQueue* { *; }
-keep,allowobfuscation class com.politiqueci.app.ReplyRules { *; }
# Lives and calls ended in a hurry (CallsTest).
-keep,allowobfuscation class com.politiqueci.app.NativeLive* { *; }
-keep,allowobfuscation class com.politiqueci.app.CallService { *; }
-keep,allowobfuscation class com.politiqueci.app.CameraPick { *; }
-keep,allowobfuscation class com.politiqueci.app.CallAudio { *; }
-keep,allowobfuscation class com.politiqueci.app.NativeCallEngine* { *; }
-keep,allowobfuscation class com.politiqueci.app.NativeCallViews* { *; }
-keep,allowobfuscation class com.politiqueci.app.MainActivity { *; }
-keep,allowobfuscation class com.politiqueci.app.PolitiqueShellPlugin { *; }
# SignalTest: the ringing notification and the calls' channel.
-keep,allowobfuscation class com.politiqueci.app.CallNotifier { *; }
-keep,allowobfuscation class com.politiqueci.app.RealtimeSignal* { *; }
# VideoTest: a chosen video made light.
-keep,allowobfuscation class com.politiqueci.app.VideoLight* { *; }
-keep,allowobfuscation class com.politiqueci.app.VideoRules { *; }
# CallsTest: a page of its own while the phone is locked.
-keep,allowobfuscation class com.getcapacitor.Bridge { android.webkit.WebView getWebView(); }
# ScreensTest: the video player's screen, and a sign-in finished after the app was ended.
-keep,allowobfuscation class com.politiqueci.app.VideoActivity { *; }
-keep,allowobfuscation class com.politiqueci.app.AuthReturn { *; }
-keep class androidx.media3.ui.R$* { *; }
# QueueTest: "Mark as read" without a connection.
-keep,allowobfuscation class com.politiqueci.app.ReplyQueue* { *; }
-keep,allowobfuscation class com.politiqueci.app.Notifier { *; }
