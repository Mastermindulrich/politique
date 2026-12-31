package com.politiqueci.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Shader;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.os.Build;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Shared by the app and everything native around it (widgets, share sheet, notifications, quick
 * settings tiles): where the site is, the member's language, and the device token that lets native
 * code act for the member signed in to the app (lib/app-token.ts on the site).
 *
 * The token is written by the page after every launch (PolitiqueShell.setDeviceToken) and erased
 * on sign-out. It is kept encrypted with a key that never leaves this phone's keystore, in storage
 * that is excluded from backups and phone-to-phone transfers (res/xml/data_extraction_rules.xml).
 * The iPhone twin of this file is mobile/ios/App/Shared/PolitiqueShared.swift.
 */
final class Shared {

    static final String SITE = "https://www.politique-ci.com";
    /** The same suffix the web view sends (mobile/capacitor.config.ts). */
    static final String USER_AGENT = "PolitiqueApp/1.0 PolitiqueAndroid/2";
    static final Set<String> HOSTS = new HashSet<>(Arrays.asList("www.politique-ci.com", "politique-ci.com", "politique.prototypex.org"));

    private static final String PREFS = "politique.shared";
    private static final String KEY_TOKEN = "device-token";
    private static final String KEY_LANG = "lang";
    private static final String KEYSTORE_ALIAS = "politique.device-token";

    /** Network and disk work that must not run on the main thread. */
    static final ExecutorService IO = Executors.newCachedThreadPool();
    /** The faces of a list: a few at a time, so sixty photos are never decoded at once on a 2 GB phone. */
    static final ExecutorService FACES = Executors.newFixedThreadPool(4);

    private Shared() {}

    static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // ---------------------------------------------------------------------------------------
    // Language
    // ---------------------------------------------------------------------------------------

    /** "fr" or "en": the member's language on POLITIQUE once the app has sent it, else the phone's. */
    static String lang(Context ctx) {
        String saved = prefs(ctx).getString(KEY_LANG, null);
        if ("fr".equals(saved) || "en".equals(saved)) return saved;
        // The same rule as the app's first screen: English only when it is the phone's language.
        return "en".equals(Locale.getDefault().getLanguage()) ? "en" : "fr";
    }

    static boolean french(Context ctx) {
        return !"en".equals(lang(ctx));
    }

    static void saveLang(Context ctx, String lang) {
        if (!"fr".equals(lang) && !"en".equals(lang)) return;
        prefs(ctx).edit().putString(KEY_LANG, lang).apply();
    }

    /** A context whose texts (res/values, res/values-en) are in the member's language. */
    static Context localized(Context ctx) {
        Configuration c = new Configuration(ctx.getResources().getConfiguration());
        c.setLocale(new Locale(lang(ctx)));
        return ctx.createConfigurationContext(c);
    }

    static String text(Context ctx, int id, Object... args) {
        return localized(ctx).getString(id, args);
    }

    // ---------------------------------------------------------------------------------------
    // Device token
    // ---------------------------------------------------------------------------------------

    /** null or empty erases it. Returns true when the stored value changed. */
    static boolean saveToken(Context ctx, String token) {
        String before = token(ctx);
        SharedPreferences.Editor e = prefs(ctx).edit();
        if (token == null || token.isEmpty()) e.remove(KEY_TOKEN);
        else e.putString(KEY_TOKEN, seal(token));
        e.apply();
        return before == null ? token != null && !token.isEmpty() : !before.equals(token);
    }

    /** The stored value last opened, and what it holds. */
    private static volatile String[] opened;

    /**
     * Asked for on every letter typed in the share sheet, by every widget and notification. The phone's
     * keystore takes 10 to 100 ms to answer on an entry-level phone (its secure chip does the work, one
     * request at a time), so it is asked once per stored value.
     */
    static String token(Context ctx) {
        String raw = prefs(ctx).getString(KEY_TOKEN, null);
        if (raw == null || raw.isEmpty()) return null;
        String[] known = opened;
        if (known != null && known[0].equals(raw)) return known[1];
        String t = open(raw);
        if (t == null || t.isEmpty()) return null; // the keystore may answer next time: not remembered
        opened = new String[] { raw, t };
        return t;
    }

    static boolean signedIn(Context ctx) {
        return token(ctx) != null;
    }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        KeyStore.Entry entry = ks.getEntry(KEYSTORE_ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(
            new KeyGenParameterSpec.Builder(KEYSTORE_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return g.generateKey();
    }

    /** "k:" + base64(iv + ciphertext). A phone whose keystore fails keeps it as is ("p:"), in the app's private storage. */
    static String seal(String plain) {
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] iv = c.getIV();
            byte[] body = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
            byte[] out = new byte[1 + iv.length + body.length];
            out[0] = (byte) iv.length;
            System.arraycopy(iv, 0, out, 1, iv.length);
            System.arraycopy(body, 0, out, 1 + iv.length, body.length);
            return "k:" + Base64.encodeToString(out, Base64.NO_WRAP);
        } catch (Exception e) {
            return "p:" + plain;
        }
    }

    static String open(String stored) {
        if (stored.startsWith("p:")) return stored.substring(2);
        if (!stored.startsWith("k:")) return null;
        try {
            byte[] raw = Base64.decode(stored.substring(2), Base64.NO_WRAP);
            int n = raw[0];
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, raw, 1, n));
            return new String(c.doFinal(raw, 1 + n, raw.length - 1 - n), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    // ---------------------------------------------------------------------------------------
    // Pages of the site
    // ---------------------------------------------------------------------------------------

    /** A page of the site, for a widget tap, a shortcut or a notification. Only a path on the site is accepted. */
    static Uri page(String path) {
        if (path == null || !path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) path = "/accueil";
        return Uri.parse(SITE + path);
    }

    static boolean siteLink(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && uri.getHost() != null && HOSTS.contains(uri.getHost().toLowerCase(Locale.ROOT));
    }

    /** Path and query of a site link, as the page's own router wants them. */
    static String pathOf(Uri uri) {
        String p = uri.getEncodedPath();
        if (p == null || p.isEmpty()) p = "/";
        String q = uri.getEncodedQuery();
        return q == null || q.isEmpty() ? p : p + "?" + q;
    }

    /** Opens the app on a page, like a tapped politique-ci.com link (MainActivity, then lib/native.ts on the site). */
    static Intent open(Context ctx, String path) {
        return new Intent(Intent.ACTION_VIEW, page(path), ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    // ---------------------------------------------------------------------------------------
    // Network
    // ---------------------------------------------------------------------------------------

    static final class Response {

        final int code;
        final String body;

        Response(int code, String body) {
            this.code = code;
            this.body = body;
        }
    }

    /** A request to the site with the device token, or null when nobody is signed in. */
    static HttpURLConnection request(Context ctx, String path, String method, int timeoutMs) throws Exception {
        String token = token(ctx);
        if (token == null) return null;
        HttpURLConnection c = (HttpURLConnection) new URL(SITE + path).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(timeoutMs);
        c.setReadTimeout(timeoutMs);
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setRequestProperty("Authorization", "Bearer " + token);
        c.setRequestProperty("User-Agent", USER_AGENT);
        c.setRequestProperty("Accept", "application/json");
        return c;
    }

    static Response get(Context ctx, String path, int timeoutMs) {
        HttpURLConnection c = null;
        try {
            c = request(ctx, path, "GET", timeoutMs);
            if (c == null) return new Response(401, "");
            return read(c);
        } catch (Exception e) {
            return new Response(0, "");
        } finally {
            if (c != null) c.disconnect();
        }
    }

    static Response postJson(Context ctx, String path, String json, int timeoutMs) {
        HttpURLConnection c = null;
        try {
            c = request(ctx, path, "POST", timeoutMs);
            if (c == null) return new Response(401, "");
            byte[] body = json.getBytes(StandardCharsets.UTF_8);
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(body.length);
            c.setRequestProperty("Content-Type", "application/json");
            try (OutputStream out = c.getOutputStream()) {
                out.write(body);
            }
            return read(c);
        } catch (Exception e) {
            return new Response(0, "");
        } finally {
            if (c != null) c.disconnect();
        }
    }

    static Response read(HttpURLConnection c) throws Exception {
        int code = c.getResponseCode();
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        if (in == null) return new Response(code, "");
        try (InputStream s = in) {
            return new Response(code, new String(readAll(s, 512 * 1024), StandardCharsets.UTF_8));
        }
    }

    static byte[] readAll(InputStream in, int max) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[16 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) {
            if (out.size() + n > max) throw new java.io.IOException("too large");
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    /** A public photo (an avatar, a post's photo), decoded small. null on any failure: it is only decoration. */
    static Bitmap photo(String url, int maxSide, int timeoutMs) {
        if (url == null || !url.startsWith("https://")) return null;
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(timeoutMs);
            c.setReadTimeout(timeoutMs);
            c.setRequestProperty("User-Agent", USER_AGENT);
            if (c.getResponseCode() != 200) return null;
            byte[] raw;
            try (InputStream in = c.getInputStream()) {
                raw = readAll(in, 10 * 1024 * 1024);
            }
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(raw, 0, raw.length, bounds);
            int side = Math.max(bounds.outWidth, bounds.outHeight);
            if (side <= 0) return null;
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inSampleSize = Math.max(1, Integer.highestOneBit(Math.max(1, side / maxSide)));
            return BitmapFactory.decodeByteArray(raw, 0, raw.length, o);
        } catch (Exception | OutOfMemoryError e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** A round picture of `size` pixels, centre-cropped. */
    static Bitmap circle(Bitmap src, int size) {
        if (src == null) return null;
        try {
            int side = Math.min(src.getWidth(), src.getHeight());
            Bitmap out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(out);
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
            BitmapShader shader = new BitmapShader(src, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
            android.graphics.Matrix m = new android.graphics.Matrix();
            float k = (float) size / side;
            m.setScale(k, k);
            m.postTranslate(-(src.getWidth() - side) / 2f * k, -(src.getHeight() - side) / 2f * k);
            shader.setLocalMatrix(m);
            paint.setShader(shader);
            canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint);
            return out;
        } catch (OutOfMemoryError e) {
            return null;
        }
    }

    /**
     * A round picture as Android wants the icon of a bubble: a square a third larger than the
     * picture, which the phone then cuts to its own shape (the middle two thirds stay visible).
     */
    static Bitmap adaptive(Bitmap round, int background) {
        if (round == null) return null;
        try {
            int size = 324;
            int inner = 216;
            Bitmap out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(out);
            canvas.drawColor(background);
            float pad = (size - inner) / 2f;
            canvas.drawBitmap(round, null, new android.graphics.RectF(pad, pad, pad + inner, pad + inner), new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG));
            return out;
        } catch (OutOfMemoryError e) {
            return null;
        }
    }

    /** The first letter of a name on a round coloured disc, when there is no photo. */
    static Bitmap initial(String name, int size, int background, int ink) {
        Bitmap out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(background);
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint);
        String letter = name == null || name.trim().isEmpty() ? "?" : name.trim().substring(0, name.trim().offsetByCodePoints(0, 1)).toUpperCase(Locale.ROOT);
        paint.setColor(ink);
        paint.setTextSize(size * 0.46f);
        paint.setFakeBoldText(true);
        paint.setTextAlign(Paint.Align.CENTER);
        Paint.FontMetrics fm = paint.getFontMetrics();
        canvas.drawText(letter, size / 2f, size / 2f - (fm.ascent + fm.descent) / 2f, paint);
        return out;
    }

    // ---------------------------------------------------------------------------------------
    // Photos written down to be sent
    // ---------------------------------------------------------------------------------------

    /**
     * Writes a photo the way it is sent: JPEG, or WebP when parts of it are transparent (a logo, a
     * sticker). JPEG has no transparency and turned those parts black; the website keeps them with
     * WebP as well (lib/image-shrink.ts). Returns the type written, null when it could not be.
     */
    @SuppressWarnings("deprecation")
    static String writePhoto(Bitmap photo, OutputStream out) {
        if (!seeThrough(photo)) return photo.compress(Bitmap.CompressFormat.JPEG, 90, out) ? "image/jpeg" : null;
        Bitmap.CompressFormat webp = Build.VERSION.SDK_INT >= 30 ? Bitmap.CompressFormat.WEBP_LOSSY : Bitmap.CompressFormat.WEBP;
        return photo.compress(webp, 90, out) ? "image/webp" : null;
    }

    /** Many PNG files say they may be transparent and are not (screenshots): this looks at the picture. */
    static boolean seeThrough(Bitmap photo) {
        if (!photo.hasAlpha()) return false;
        int w = photo.getWidth(), h = photo.getHeight();
        int[] row = new int[w];
        for (int y = 0; y < h; y += Math.max(1, h / 256)) {
            photo.getPixels(row, 0, w, 0, y, w, 1);
            for (int x = 0; x < w; x += Math.max(1, w / 256)) if ((row[x] >>> 24) < 250) return true;
        }
        return false;
    }
}
