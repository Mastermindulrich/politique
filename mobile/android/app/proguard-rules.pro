# R8 rules for POLITIQUE (used by the "r8check" test build now, by release builds once R8 is on).
#
# Already kept without a line here:
#   - every activity, service, receiver, provider and widget named in AndroidManifest.xml (aapt);
#   - Capacitor plugins, their @PluginMethod and callback methods (Capacitor's own consumer rules),
#     which covers PolitiqueShell, PolitiqueAuth, PolitiqueRTC, PolitiqueVault, PolitiqueMedia and
#     the plugins from npm, loaded by class name from assets/capacitor.plugins.json;
#   - Firebase, OkHttp, Media3 and AndroidX (rules inside their own libraries).

# WebRTC's native library calls Java methods and reads fields by name (JNI, @CalledByNative):
# renaming or removing any of them crashes a call, not the build. The whole package stays.
-keep class org.webrtc.** { *; }
-keepclasseswithmembernames,includedescriptorclasses class * { native <methods>; }

# Crash reports and Play Console's Android vitals show real file names and lines (the mapping
# file inside the bundle turns renamed classes back into ours).
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
