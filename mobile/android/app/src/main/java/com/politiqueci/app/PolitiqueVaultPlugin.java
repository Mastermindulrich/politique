package com.politiqueci.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import java.security.KeyStore;
import java.security.UnrecoverableKeyException;
import javax.crypto.AEADBadTagException;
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

    /**
     * The Keystore key. With {@code fresh} the old key is deleted and a new one made: only a write
     * retrying after a failure asks for that (a key some OEM updates left unusable), and it is about
     * to replace the one value the old key protected.
     */
    private static synchronized SecretKey key(boolean fresh) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) {
            if (!fresh) {
                KeyStore.Entry e = ks.getEntry(ALIAS, null);
                if (e instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) e).getSecretKey();
                throw new UnrecoverableKeyException("not a secret key");
            }
            ks.deleteEntry(ALIAS);
        }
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
            for (int attempt = 0; attempt < 2; attempt++) {
                try {
                    r.put("value", open(stored));
                    break;
                } catch (Exception e) {
                    if (lost(e)) {
                        // Never readable again (the key was reset or the text is damaged): forget it;
                        // the member signs in once and set() stores a new one.
                        prefs().edit().remove(k).apply();
                        break;
                    }
                    // Anything else is the Keystore having a bad moment (busy just after boot, a
                    // vendor bug on some phones): keep the session and try once more, then answer
                    // "nothing" for now. Deleting it here signed members out for no reason. Same as
                    // the iPhone, which never erases on a failed read.
                    if (attempt == 0) SystemClock.sleep(300);
                }
            }
        }
        call.resolve(r);
    }

    private static String open(String stored) throws Exception {
        String[] parts = stored.split(":", 2);
        if (parts.length != 2) throw new IllegalArgumentException("damaged");
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        return new String(c.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    /** True when the stored text can never be read again, false when a later try may succeed. */
    static boolean lost(Throwable e) {
        return e instanceof AEADBadTagException
            || e instanceof KeyPermanentlyInvalidatedException
            || e instanceof UnrecoverableKeyException
            || e instanceof IllegalArgumentException;
    }

    @PluginMethod
    public void set(PluginCall call) {
        String k = call.getString("key");
        String v = call.getString("value");
        if (!allowed(k) || v == null || v.isEmpty() || v.length() >= 4096) {
            call.reject("bad value");
            return;
        }
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                // A second try remakes a key the Keystore can no longer use.
                c.init(Cipher.ENCRYPT_MODE, key(attempt > 0));
                byte[] out = c.doFinal(v.getBytes(StandardCharsets.UTF_8));
                // commit(): the token is written before the page is told it is kept.
                prefs().edit().putString(k, Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(out, Base64.NO_WRAP)).commit();
                call.resolve();
                return;
            } catch (Exception e) {
                if (attempt == 0) SystemClock.sleep(300);
            }
        }
        call.reject("keystore");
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
