package com.politiqueci.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Keeps the member's sign-in in the Android Keystore (plugin "PolitiqueVault", lib/session-backup.ts),
 * the way native apps keep theirs. The web view's cookies can be lost (storage cleared, a WebView
 * update reset), and the member then found themselves on the join screen, signed out for no reason.
 * The page keeps its current refresh token here, encrypted with a key that never leaves the phone's
 * Keystore (AES-GCM), and a page that wakes up with no session uses it to sign the member back in.
 * Signing out erases it. Twin of mobile/ios/App/App/PolitiqueVaultPlugin.swift.
 */
@CapacitorPlugin(name = "PolitiqueVault")
public class PolitiqueVaultPlugin extends Plugin {

    private static final String ALIAS = "politique-session-v1";
    private static final String PREFS = "politique-vault";

    private static boolean allowed(String key) {
        return "session".equals(key);
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(ALIAS, null)).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return g.generateKey();
    }

    @PluginMethod
    public void get(PluginCall call) {
        String k = call.getString("key");
        if (!allowed(k)) {
            call.reject("bad key");
            return;
        }
        String stored = prefs().getString(k, null);
        JSObject r = new JSObject();
        if (stored != null) {
            try {
                String[] parts = stored.split(":", 2);
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
                r.put("value", new String(c.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
            } catch (Exception e) {
                // Unreadable (the key was reset): forget it; the member signs in once.
                prefs().edit().remove(k).apply();
            }
        }
        call.resolve(r);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String k = call.getString("key");
        String v = call.getString("value");
        if (!allowed(k) || v == null || v.isEmpty() || v.length() >= 4096) {
            call.reject("bad value");
            return;
        }
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] out = c.doFinal(v.getBytes(StandardCharsets.UTF_8));
            prefs().edit().putString(k, Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(out, Base64.NO_WRAP)).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject("keystore");
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        String k = call.getString("key");
        if (!allowed(k)) {
            call.reject("bad key");
            return;
        }
        prefs().edit().remove(k).apply();
        call.resolve();
    }
}
