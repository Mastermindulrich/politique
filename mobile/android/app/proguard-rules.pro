# R8 rules for POLITIQUE (release builds, and their "r8check" twin that the emulator tests).
#
# Already kept without a line here:
#   - every activity, service, receiver, provider and widget named in AndroidManifest.xml (aapt);
#   - Capacitor plugins, their @PluginMethod and callback methods (Capacitor's own consumer rules),
#     which covers PolitiqueShell, PolitiqueAuth, PolitiqueRTC, PolitiqueVault, PolitiqueMedia and
#     the plugins from npm, loaded by class name from assets/capacitor.plugins.json;
#   - Firebase, OkHttp, Media3 and AndroidX (rules inside their own libraries).

# WebRTC's native library calls Java methods and reads fields by name (JNI, @CalledByNative):
# renaming or removing any of them crashes a call, not the build. Both packages stay whole:
# org.jni_zero holds the helpers the library looks up as it loads (without them the app closes on the
# first call or live).
-keep class org.webrtc.** { *; }
-keep class org.jni_zero.** { *; }
# Named by the library, not shipped in it, never called (its own class loader hook).
-dontwarn org.jni_zero.JniZeroJni
-keepclasseswithmembernames,includedescriptorclasses class * { native <methods>; }

# Crash reports and Play Console's Android vitals show real file names and lines (the mapping
# file inside the bundle turns renamed classes back into ours).
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Video effects (MediaPipe): its native library calls Java and reads protobuf fields by name.
-keep class com.google.mediapipe.** { *; }
-keepclassmembers class * extends com.google.protobuf.GeneratedMessageLite { <fields>; }
# MediaPipe's logger finds who logs by looking for its own class on the call stack: merged into its
# caller, it throws and no outline or face is ever found.
-keep class com.google.common.flogger.** { *; }
-dontwarn com.google.mediapipe.**
-dontwarn com.google.auto.value.**
-dontwarn javax.lang.model.**
# MediaPipe would report how often its models run to Google. Nothing about an effect leaves the
# phone: the call that sends it is taken out.
-assumenosideeffects interface com.google.mediapipe.tasks.core.logging.LoggingClient { void logEvent(...); }
-assumenosideeffects class com.google.mediapipe.tasks.core.logging.RemoteLoggingClient { void logEvent(...); }
