package com.politiqueci.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import java.io.File;
import java.io.FileOutputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the home-screen widgets and the quick settings tile show: the answer of /api/app/widget
 * (app/api/app/widget/route.ts on the site), asked with the member's device token and kept on the
 * phone, so a widget is drawn at once from the last answer and refreshed in the background
 * (WidgetJob). The photos of the people shown are kept small beside it.
 * The iPhone twin is mobile/ios/App/PolitiqueWidgets/WidgetData.swift.
 */
final class WidgetData {

    static final int READY = 0;
    static final int SIGNED_OUT = 1;
    static final int OFFLINE = 2;

    private static final String PREFS = "politique.widgets";
    private static final String KEY_BODY = "body";
    private static final String KEY_AT = "at";
    private static final String KEY_TRIED = "tried";

    private WidgetData() {}

    static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * The last answer without what is over since (WidgetRules), or null (never fetched, signed out,
     * unreadable).
     */
    static JSONObject cached(Context ctx) {
        String body = prefs(ctx).getString(KEY_BODY, null);
        if (body == null) return null;
        try {
            return current(new JSONObject(body), at(ctx), System.currentTimeMillis());
        } catch (Exception e) {
            return null;
        }
    }

    /** When the answer shown was given, 0 when unknown. */
    static long at(Context ctx) {
        return prefs(ctx).getLong(KEY_AT, 0);
    }

    /** The answer as it stands now: pharmacies no longer on duty and finished alerts leave, days left are counted again. */
    static JSONObject current(JSONObject data, long at, long now) throws JSONException {
        JSONArray pharmacies = data.optJSONArray("pharmacies");
        if (pharmacies != null) {
            JSONArray on = new JSONArray();
            for (int i = 0; i < pharmacies.length(); i++) {
                JSONObject p = pharmacies.optJSONObject(i);
                if (p != null && WidgetRules.inForce(text(p, "until"), now)) on.put(p);
            }
            // "Not published yet" would be wrong: the phone simply has not seen the new list.
            if (on.length() == 0 && pharmacies.length() > 0) data.put("pharmaciesOver", true);
            data.put("pharmacies", on);
        }
        JSONArray alerts = data.optJSONArray("alerts");
        if (alerts != null) {
            JSONArray on = new JSONArray();
            for (int i = 0; i < alerts.length(); i++) {
                JSONObject a = alerts.optJSONObject(i);
                if (a != null && WidgetRules.running(moment(text(a, "ends")), now)) on.put(a);
            }
            data.put("alerts", on);
        }
        JSONObject reminder = data.optJSONObject("reminder");
        if (reminder != null) reminder.put("days", WidgetRules.daysLeft(reminder.optInt("days", 0), at, now));
        return data;
    }

    /** "2026-12-26T09:00:00+00:00" (the site writes UTC) as milliseconds, 0 when empty or unreadable. */
    private static long moment(String iso) {
        if (iso.length() < 19) return 0;
        try {
            SimpleDateFormat in = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
            in.setTimeZone(TimeZone.getTimeZone("UTC"));
            Date d = in.parse(iso.substring(0, 19));
            return d == null ? 0 : d.getTime();
        } catch (Exception e) {
            return 0;
        }
    }

    /** "Mis à jour il y a 2 j" when the phone has not reached the site for hours, else empty. */
    static String age(Context ctx, Context text) {
        long at = at(ctx);
        if (!WidgetRules.old(at, System.currentTimeMillis())) return "";
        return text.getString(R.string.w_updated, since(text, at));
    }

    static int state(Context ctx) {
        if (!Shared.signedIn(ctx)) return SIGNED_OUT;
        return cached(ctx) != null ? READY : OFFLINE;
    }

    /** When the server was last asked, whatever it answered. */
    static long triedAt(Context ctx) {
        return prefs(ctx).getLong(KEY_TRIED, 0);
    }

    /** Asks the server. Runs on a background thread. False when it gave no usable answer: worth asking again. */
    static boolean fetch(Context ctx) {
        prefs(ctx).edit().putLong(KEY_TRIED, System.currentTimeMillis()).apply();
        if (!Shared.signedIn(ctx)) {
            clear(ctx);
            return true;
        }
        Shared.Response r = Shared.get(ctx, "/api/app/widget", 12000);
        if (r.code == 401) {
            // The token is no longer accepted (signed out elsewhere, account closed): nothing of the account stays.
            Shared.saveToken(ctx, null);
            clear(ctx);
            return true;
        }
        if (r.code != 200) return false;
        JSONObject data;
        try {
            data = new JSONObject(r.body);
        } catch (Exception e) {
            return false;
        }
        String lang = data.optString("lang", "");
        if (!lang.isEmpty()) Shared.saveLang(ctx, lang);
        photos(ctx, data);
        prefs(ctx).edit().putString(KEY_BODY, r.body).putLong(KEY_AT, System.currentTimeMillis()).apply();
        return true;
    }

    static void clear(Context ctx) {
        prefs(ctx).edit().remove(KEY_BODY).remove(KEY_AT).apply();
        File[] files = dir(ctx).listFiles();
        if (files != null) for (File f : files) f.delete();
    }

    // ---------------------------------------------------------------------------------------
    // Photos
    // ---------------------------------------------------------------------------------------

    private static File dir(Context ctx) {
        File d = new File(ctx.getCacheDir(), "widgets");
        d.mkdirs();
        return d;
    }

    private static File file(Context ctx, String url) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(url.getBytes(StandardCharsets.UTF_8));
            return new File(dir(ctx), new BigInteger(1, h).toString(16).substring(0, 24) + ".png");
        } catch (Exception e) {
            return new File(dir(ctx), Integer.toHexString(url.hashCode()) + ".png");
        }
    }

    /** Downloads the faces the answer names (at most four) and forgets the others. */
    private static void photos(Context ctx, JSONObject data) {
        Set<String> keep = new HashSet<>();
        JSONObject unread = data.optJSONObject("unread");
        JSONArray senders = unread == null ? null : unread.optJSONArray("senders");
        for (int i = 0; senders != null && i < senders.length() && i < 3; i++) save(ctx, senders.optJSONObject(i), keep);
        save(ctx, data.optJSONObject("elus"), keep);
        File[] files = dir(ctx).listFiles();
        if (files != null) for (File f : files) if (!keep.contains(f.getName())) f.delete();
    }

    private static void save(Context ctx, JSONObject person, Set<String> keep) {
        String url = person == null || person.isNull("avatar") ? "" : person.optString("avatar", "");
        if (url.isEmpty()) return;
        File f = file(ctx, url);
        keep.add(f.getName());
        if (f.exists() && f.length() > 0) return;
        // Small on purpose: Android caps the memory one widget update may carry.
        Bitmap face = Shared.circle(Shared.photo(url, 192, 6000), 96);
        if (face == null) return;
        try (FileOutputStream out = new FileOutputStream(f)) {
            face.compress(Bitmap.CompressFormat.PNG, 100, out);
        } catch (Exception e) {
            f.delete();
        }
    }

    /** The face saved for this address, or a disc with the person's initial. */
    static Bitmap face(Context ctx, String url, String name, int background) {
        if (url != null && !url.isEmpty() && !"null".equals(url)) {
            File f = file(ctx, url);
            if (f.exists()) {
                Bitmap b = BitmapFactory.decodeFile(f.getPath());
                if (b != null) return b;
            }
        }
        return Shared.initial(name, 96, background, 0xFFFFFFFF);
    }

    // ---------------------------------------------------------------------------------------
    // Wording
    // ---------------------------------------------------------------------------------------

    static String text(JSONObject o, String key) {
        return o == null || o.isNull(key) ? "" : o.optString(key, "");
    }

    /** "905 F" */
    static String fcfa(double v) {
        NumberFormat f = NumberFormat.getIntegerInstance(Locale.FRANCE);
        return f.format(Math.round(v)).replace(' ', ' ').replace(' ', ' ') + " F";
    }

    /** "jusqu'au ven. 12" from 2026-12-12. */
    static String until(Context text, String day) {
        try {
            SimpleDateFormat in = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            Date d = in.parse(day);
            if (d == null) return "";
            Locale l = text.getResources().getConfiguration().getLocales().get(0);
            return text.getString(R.string.w_until, new SimpleDateFormat("EEE d", l).format(d));
        } catch (Exception e) {
            return "";
        }
    }

    /** "il y a 3 h" */
    static String ago(Context text, String iso) {
        long at = moment(iso);
        return at == 0 ? "" : since(text, at);
    }

    private static String since(Context text, long at) {
        try {
            Date d = new Date(at);
            Locale l = text.getResources().getConfiguration().getLocales().get(0);
            Locale before = Locale.getDefault();
            // DateUtils words its answer in the default locale; ask in the member's language.
            long minutes = Math.max(0, (System.currentTimeMillis() - d.getTime()) / 60000);
            boolean fr = !"en".equals(l.getLanguage());
            if (minutes < 1) return fr ? "à l'instant" : "just now";
            if (minutes < 60) return fr ? "il y a " + minutes + " min" : minutes + " min ago";
            long hours = minutes / 60;
            if (hours < 24) return fr ? "il y a " + hours + " h" : hours + " h ago";
            long days = hours / 24;
            if (days < 30) return fr ? "il y a " + days + " j" : days + " d ago";
            return new SimpleDateFormat("d MMM", before.getLanguage().equals(l.getLanguage()) ? before : l).format(d);
        } catch (Exception e) {
            return "";
        }
    }

    /** "expire dans 23 jours" */
    static String expiry(Context text, int days) {
        if (days < 0) return text.getString(R.string.w_expired);
        if (days == 0) return text.getString(R.string.w_expires_today);
        return text.getResources().getQuantityString(R.plurals.w_expires_in, days, days);
    }

    /** "PHARMACIE SAINTE FAMILLE" as "Pharmacie Sainte Famille". */
    static String pretty(String name) {
        if (name == null) return "";
        String s = name.trim();
        if (s.isEmpty() || !s.equals(s.toUpperCase(Locale.FRENCH))) return s;
        StringBuilder out = new StringBuilder();
        boolean start = true;
        for (int i = 0; i < s.length(); ) {
            int c = s.codePointAt(i);
            out.appendCodePoint(start ? Character.toTitleCase(c) : Character.toLowerCase(c));
            start = Character.isWhitespace(c) || c == '-' || c == '\'';
            i += Character.charCount(c);
        }
        return out.toString();
    }
}
