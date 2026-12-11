# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Preserve JavascriptInterface for WebView bridges (such as AndroidPrinter)
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Preserve Capacitor Bridge, Cordova and Plugins
-keep class com.getcapacitor.** { *; }
-keep interface com.getcapacitor.** { *; }
-keep public class * extends com.getcapacitor.Plugin
-keep public class * extends com.getcapacitor.BridgeActivity
-keep public class * extends org.apache.cordova.CordovaPlugin

-keepattributes *Annotation*
-keepattributes JavascriptInterface
-dontwarn com.getcapacitor.**
-dontwarn org.apache.cordova.**

# Google sign-in (Credential Manager)
-keep class androidx.credentials.playservices.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }
-keep class com.posflow.app.auth.** { *; }
-keep class com.posflow.app.security.** { *; }

# LAN plugins are invoked by Capacitor reflection and the foreground service by manifest.
-keep class com.posflow.app.lan.** { *; }
