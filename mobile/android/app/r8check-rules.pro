# Only for the "r8check" build (never sent to a store): what the emulator's effects test needs to find
# in the app it checks (src/androidTest/.../VideoEffectsTest.java and Android's test runner). None of
# it hides a rule missing from proguard-rules.pro: MediaPipe and WebRTC are shrunk as on Google Play.
-keep,allowobfuscation class com.politiqueci.app.VideoEffects { *; }
-keep class androidx.tracing.Trace { *; }
-keep class kotlin.Lazy { *; }
-keep class kotlin.LazyKt { *; }
