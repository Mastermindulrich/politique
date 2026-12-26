package com.politiqueci.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The home-screen widgets:
 *
 * - Ma commune (wide): six pages turned with its arrows without opening the app: today at a
 *   glance, alerts, on-duty pharmacies (a tap calls), official prices, the officials' latest post,
 *   document deadlines.
 * - Pharmacie de garde, Alertes, Mes papiers (small): one answer each.
 * - Messages (small): unread conversations with the faces of who wrote.
 *
 * They take the wallpaper's colours on Android 12 and later (res/values-v31/colors.xml), the
 * brand's before; they follow dark mode; their texts are in the member's language on POLITIQUE.
 * Data comes from WidgetData, refreshed by WidgetJob. The iPhone twin is
 * mobile/ios/App/PolitiqueWidgets/PolitiqueWidgets.swift.
 */
public final class Widgets {

    static final String ACTION_PAGE = "com.politiqueci.app.WIDGET_PAGE";
    private static final int PAGES = 6;
    private static final long PREVIEW_EVERY = 24 * 60 * 60 * 1000L;

    private static final Class<?>[] ALL = { Commune.class, Pharmacy.class, Messages.class, Papers.class, Alerts.class };

    private Widgets() {}

    static boolean any(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        if (mgr == null) return false;
        for (Class<?> c : ALL) if (mgr.getAppWidgetIds(new ComponentName(ctx, c)).length > 0) return true;
        return false;
    }

    /** Draws every widget again from what the phone holds. Cheap: no network. */
    static void redraw(Context context) {
        Context ctx = context.getApplicationContext();
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        if (mgr == null) return;
        for (Class<?> c : ALL) {
            ComponentName name = new ComponentName(ctx, c);
            for (int id : mgr.getAppWidgetIds(name)) draw(ctx, mgr, c, id);
        }
        previews(ctx, mgr);
    }

    private static void draw(Context ctx, AppWidgetManager mgr, Class<?> kind, int id) {
        try {
            mgr.updateAppWidget(id, views(ctx, kind, id, mgr.getAppWidgetOptions(id)));
        } catch (Exception ignored) {
            // A widget that cannot be drawn keeps its last picture.
        }
    }

    /**
     * Android 15 and later: the widget gallery shows each widget with the member's own commune and
     * numbers instead of a sample. Android limits how often this may be set, so once a day is plenty.
     */
    private static void previews(Context ctx, AppWidgetManager mgr) {
        if (Build.VERSION.SDK_INT < 35 || WidgetData.state(ctx) != WidgetData.READY) return;
        long last = WidgetData.prefs(ctx).getLong("previews", 0);
        if (System.currentTimeMillis() - last < PREVIEW_EVERY) return;
        WidgetData.prefs(ctx).edit().putLong("previews", System.currentTimeMillis()).apply();
        for (Class<?> c : ALL) {
            try {
                mgr.setWidgetPreview(new ComponentName(ctx, c), android.appwidget.AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN, views(ctx, c, 0, null));
            } catch (Exception ignored) {
                // Over the limit or not supported by this launcher: the sample stays.
            }
        }
    }

    /** One widget as it would be drawn now at this size (also asked by the emulator's LayoutsTest). */
    static RemoteViews views(Context ctx, Class<?> kind, int id, Bundle options) {
        if (kind == Commune.class) return commune(ctx, id, options);
        if (kind == Messages.class) return messages(ctx);
        return small(ctx, kind, options);
    }

    // ---------------------------------------------------------------------------------------
    // Taps
    // ---------------------------------------------------------------------------------------

    private static PendingIntent open(Context ctx, String path) {
        return PendingIntent.getActivity(ctx, 0, Shared.open(ctx, path), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** The phone's dialer with the number typed in: the member presses call. No permission needed. */
    private static PendingIntent dial(Context ctx, String phone) {
        String digits = phone.replaceAll("[^0-9+]", "");
        Intent i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + digits)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(ctx, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static boolean dialable(String phone) {
        return phone != null && phone.replaceAll("[^0-9]", "").length() >= 8;
    }

    // ---------------------------------------------------------------------------------------
    // Why there is nothing to show
    // ---------------------------------------------------------------------------------------

    /** {title, text, page to open} when the widget has no data to draw, or null. */
    private static String[] problem(Context ctx, Context text, JSONObject data, boolean needsCommune) {
        int state = WidgetData.state(ctx);
        if (state == WidgetData.SIGNED_OUT) return new String[] { text.getString(R.string.w_signed_out), text.getString(R.string.w_signed_out_sub), "/accueil" };
        if (state == WidgetData.OFFLINE || data == null) return new String[] { text.getString(R.string.w_offline), text.getString(R.string.w_offline_sub), "/accueil" };
        if (needsCommune && data.optJSONObject("commune") == null) return new String[] { text.getString(R.string.w_no_commune), text.getString(R.string.w_no_commune_sub), "/parametres" };
        return null;
    }

    private static JSONArray list(JSONObject data, String key) {
        JSONArray a = data == null ? null : data.optJSONArray(key);
        return a == null ? new JSONArray() : a;
    }

    // ---------------------------------------------------------------------------------------
    // Small widgets: Pharmacie de garde, Alertes, Mes papiers
    // ---------------------------------------------------------------------------------------

    private static RemoteViews small(Context ctx, Class<?> kind, Bundle options) {
        Context text = Shared.localized(ctx);
        JSONObject data = WidgetData.cached(ctx);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_small);
        int icon = kind == Pharmacy.class ? R.drawable.ic_w_cross : kind == Alerts.class ? R.drawable.ic_w_alert : R.drawable.ic_w_doc;
        int label = kind == Pharmacy.class ? R.string.w_on_duty : kind == Alerts.class ? R.string.w_alerts : R.string.w_papers;
        String page = kind == Pharmacy.class ? "/ma-commune/pharmacies" : kind == Alerts.class ? "/ma-commune/alertes" : "/ma-commune#rappels";
        v.setImageViewResource(R.id.w_icon, icon);
        v.setTextViewText(R.id.w_label, text.getString(label));
        v.setViewVisibility(R.id.w_action, View.GONE);
        v.setViewVisibility(R.id.w_more, View.GONE);

        String[] problem = problem(ctx, text, data, kind != Papers.class);
        if (problem != null) {
            v.setTextViewText(R.id.w_title, problem[0]);
            v.setTextViewText(R.id.w_sub, problem[1]);
            v.setOnClickPendingIntent(android.R.id.background, open(ctx, problem[2]));
            return v;
        }
        String title;
        String sub;
        if (kind == Pharmacy.class) {
            JSONArray list = list(data, "pharmacies");
            JSONObject first = list.optJSONObject(0);
            if (first == null) {
                title = text.getString(R.string.w_pharmacies);
                sub = text.getString(noPharmacy(data));
            } else {
                title = WidgetData.pretty(WidgetData.text(first, "name"));
                String zone = WidgetData.pretty(WidgetData.text(first, "zone"));
                String until = WidgetData.until(text, WidgetData.text(first, "until"));
                sub = zone.isEmpty() ? until : until.isEmpty() ? zone : zone + "\n" + until;
                String phone = WidgetData.text(first, "phone");
                if (dialable(phone)) {
                    v.setViewVisibility(R.id.w_action, View.VISIBLE);
                    v.setTextViewText(R.id.w_action, text.getString(R.string.w_call));
                    v.setOnClickPendingIntent(R.id.w_action, dial(ctx, phone));
                }
                if (list.length() > 1) {
                    v.setViewVisibility(R.id.w_more, View.VISIBLE);
                    v.setTextViewText(R.id.w_more, text.getResources().getQuantityString(R.plurals.w_more, list.length() - 1, list.length() - 1));
                }
            }
        } else if (kind == Alerts.class) {
            JSONArray list = list(data, "alerts");
            JSONObject first = list.optJSONObject(0);
            JSONObject commune = data.optJSONObject("commune");
            if (first == null) {
                title = text.getString(R.string.w_alerts_none);
                sub = WidgetData.text(commune, "name");
            } else {
                title = (WidgetData.text(first, "emoji") + " " + WidgetData.text(first, "title")).trim();
                sub = WidgetData.text(commune, "name");
                if (list.length() > 1) {
                    v.setViewVisibility(R.id.w_more, View.VISIBLE);
                    v.setTextViewText(R.id.w_more, text.getResources().getQuantityString(R.plurals.w_more, list.length() - 1, list.length() - 1));
                }
            }
        } else {
            JSONObject reminder = data.optJSONObject("reminder");
            if (reminder == null) {
                title = text.getString(R.string.w_papers_none);
                sub = text.getString(R.string.w_papers_none_sub);
            } else {
                title = WidgetData.text(reminder, "label");
                sub = WidgetData.expiry(text, reminder.optInt("days", 0));
            }
        }
        String age = WidgetData.age(ctx, text);
        if (!age.isEmpty()) sub = sub.isEmpty() ? age : age + "\n" + sub;
        v.setTextViewText(R.id.w_title, title);
        v.setTextViewText(R.id.w_sub, sub);
        // The call button is never the one pushed out: with a small widget or large text, the lines under the name give way.
        float scale = scale(ctx);
        boolean foot = kind == Pharmacy.class && (sizeOf(data, "pharmacies") > 0) || kind == Alerts.class && sizeOf(data, "alerts") > 1;
        int height = height(options);
        float fixed = 36 + (16 + (foot ? 18 : 0)) * scale + (foot ? 14 : 0);
        int titleLines = Math.max(1, WidgetRules.lines(height, fixed, 20, scale, 2));
        int subLines = WidgetRules.lines(height, fixed + 2 + titleLines * 20 * scale, 16, scale, 3);
        v.setInt(R.id.w_title, "setMaxLines", titleLines);
        v.setInt(R.id.w_sub, "setMaxLines", Math.max(1, subLines));
        v.setViewVisibility(R.id.w_sub, subLines == 0 || sub.isEmpty() ? View.GONE : View.VISIBLE);
        v.setOnClickPendingIntent(android.R.id.background, open(ctx, page));
        return v;
    }

    private static int sizeOf(JSONObject data, String key) {
        return list(data, key).length();
    }

    /** The list was there and its week is over: the phone needs a connection, the list is not late. */
    private static int noPharmacy(JSONObject data) {
        return data.optBoolean("pharmaciesOver") ? R.string.w_pharmacies_over : R.string.w_pharmacies_none;
    }

    /** The phone's text size: 1.3 for 130 %. */
    private static float scale(Context ctx) {
        return Math.max(1f, ctx.getResources().getConfiguration().fontScale);
    }

    // ---------------------------------------------------------------------------------------
    // Messages
    // ---------------------------------------------------------------------------------------

    private static RemoteViews messages(Context ctx) {
        Context text = Shared.localized(ctx);
        JSONObject data = WidgetData.cached(ctx);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_messages);
        v.setTextViewText(R.id.w_label, text.getString(R.string.sc_messages));
        int[] faces = { R.id.w_a1, R.id.w_a2, R.id.w_a3 };
        for (int f : faces) v.setViewVisibility(f, View.GONE);
        v.setViewVisibility(R.id.w_notifs, View.GONE);
        v.setOnClickPendingIntent(android.R.id.background, open(ctx, "/messages"));

        String[] problem = problem(ctx, text, data, false);
        if (problem != null) {
            v.setViewVisibility(R.id.w_count, View.GONE);
            v.setTextViewText(R.id.w_sub, problem[0]);
            return v;
        }
        JSONObject unread = data.optJSONObject("unread");
        int count = unread == null ? 0 : unread.optInt("messages", 0);
        int notifs = unread == null ? 0 : unread.optInt("notifications", 0);
        v.setViewVisibility(R.id.w_count, View.VISIBLE);
        v.setTextViewText(R.id.w_count, count > 99 ? "99+" : String.valueOf(count));
        v.setTextViewText(R.id.w_sub, count == 0 ? text.getString(R.string.w_nothing_new) : text.getResources().getQuantityString(R.plurals.w_unread, count, count));
        JSONArray senders = unread == null ? null : unread.optJSONArray("senders");
        int accent = ContextCompat.getColor(ctx, R.color.notificationAccent);
        for (int i = 0; senders != null && i < senders.length() && i < faces.length; i++) {
            JSONObject s = senders.optJSONObject(i);
            v.setViewVisibility(faces[i], View.VISIBLE);
            v.setImageViewBitmap(faces[i], WidgetData.face(ctx, WidgetData.text(s, "avatar"), WidgetData.text(s, "name"), accent));
            v.setContentDescription(faces[i], WidgetData.text(s, "name"));
        }
        if (notifs > 0) {
            v.setViewVisibility(R.id.w_notifs, View.VISIBLE);
            v.setTextViewText(R.id.w_notifs, text.getResources().getQuantityString(R.plurals.w_notifications, notifs, notifs));
            v.setOnClickPendingIntent(R.id.w_notifs, open(ctx, "/notifications"));
        }
        return v;
    }

    // ---------------------------------------------------------------------------------------
    // Ma commune
    // ---------------------------------------------------------------------------------------

    private static final class Row {

        final String title;
        final String sub;
        final PendingIntent tap;

        Row(String title, String sub, PendingIntent tap) {
            this.title = title;
            this.sub = sub;
            this.tap = tap;
        }
    }

    private static int page(Context ctx, int id) {
        return Math.floorMod(WidgetData.prefs(ctx).getInt("page-" + id, 0), PAGES);
    }

    private static RemoteViews commune(Context ctx, int id, Bundle options) {
        Context text = Shared.localized(ctx);
        JSONObject data = WidgetData.cached(ctx);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_commune);
        int[] rows = { R.id.w_row1, R.id.w_row2, R.id.w_row3, R.id.w_row4 };
        int[] titles = { R.id.w_row1_title, R.id.w_row2_title, R.id.w_row3_title, R.id.w_row4_title };
        int[] subs = { R.id.w_row1_sub, R.id.w_row2_sub, R.id.w_row3_sub, R.id.w_row4_sub };
        for (int r : rows) v.setViewVisibility(r, View.GONE);
        v.setViewVisibility(R.id.w_empty, View.GONE);

        String[] problem = problem(ctx, text, data, true);
        if (problem != null) {
            v.setTextViewText(R.id.w_page, text.getString(R.string.sc_commune));
            v.setTextViewText(R.id.w_place, "");
            v.setViewVisibility(R.id.w_prev, View.INVISIBLE);
            v.setViewVisibility(R.id.w_next, View.INVISIBLE);
            v.setViewVisibility(R.id.w_empty, View.VISIBLE);
            v.setTextViewText(R.id.w_empty, problem[0] + "\n" + problem[1]);
            v.setOnClickPendingIntent(android.R.id.background, open(ctx, problem[2]));
            return v;
        }

        int page = page(ctx, id);
        int[] names = { R.string.sc_commune, R.string.w_alerts, R.string.w_on_duty, R.string.w_prices, R.string.w_officials, R.string.w_deadlines };
        String[] pages = { "/ma-commune", "/ma-commune/alertes", "/ma-commune/pharmacies", "/ma-commune/prix", "/ma-commune", "/ma-commune#rappels" };
        List<Row> list = new ArrayList<>();
        String empty = null;
        String target = pages[page];
        JSONObject commune = data.optJSONObject("commune");
        JSONArray alerts = list(data, "alerts");
        JSONArray pharmacies = list(data, "pharmacies");
        JSONArray prices = list(data, "prices");
        JSONObject reminder = data.optJSONObject("reminder");
        JSONObject unread = data.optJSONObject("unread");
        JSONObject elus = data.optJSONObject("elus");

        switch (page) {
            case 0: // Today at a glance
                if (alerts.length() > 0) {
                    JSONObject a = alerts.optJSONObject(0);
                    list.add(new Row((WidgetData.text(a, "emoji") + " " + WidgetData.text(a, "title")).trim(), alerts.length() > 1 ? text.getResources().getQuantityString(R.plurals.w_more, alerts.length() - 1, alerts.length() - 1) : "", open(ctx, "/ma-commune/alertes")));
                } else {
                    list.add(new Row("✓ " + text.getString(R.string.w_alerts_none), "", open(ctx, "/ma-commune/alertes")));
                }
                if (pharmacies.length() > 0) {
                    JSONObject p = pharmacies.optJSONObject(0);
                    list.add(new Row("✚ " + WidgetData.pretty(WidgetData.text(p, "name")), text.getString(R.string.w_on_duty) + " · " + WidgetData.until(text, WidgetData.text(p, "until")), open(ctx, "/ma-commune/pharmacies")));
                }
                if (reminder != null) list.add(new Row(WidgetData.text(reminder, "label"), WidgetData.expiry(text, reminder.optInt("days", 0)), open(ctx, "/ma-commune#rappels")));
                if (unread != null && (unread.optInt("messages", 0) > 0 || unread.optInt("notifications", 0) > 0)) {
                    int m = unread.optInt("messages", 0);
                    int n = unread.optInt("notifications", 0);
                    String line = m > 0 ? text.getResources().getQuantityString(R.plurals.w_unread_messages, m, m) : "";
                    if (n > 0) line += (line.isEmpty() ? "" : " · ") + text.getResources().getQuantityString(R.plurals.w_notifications, n, n);
                    list.add(new Row(line, "", open(ctx, m > 0 ? "/messages" : "/notifications")));
                }
                break;
            case 1:
                for (int i = 0; i < alerts.length(); i++) {
                    JSONObject a = alerts.optJSONObject(i);
                    list.add(new Row((WidgetData.text(a, "emoji") + " " + WidgetData.text(a, "title")).trim(), "", open(ctx, "/ma-commune/alertes")));
                }
                empty = text.getString(R.string.w_alerts_empty);
                break;
            case 2:
                for (int i = 0; i < pharmacies.length(); i++) {
                    JSONObject p = pharmacies.optJSONObject(i);
                    String phone = WidgetData.text(p, "phone");
                    String zone = WidgetData.pretty(WidgetData.text(p, "zone"));
                    String sub = dialable(phone) ? "☎ " + phone + (zone.isEmpty() ? "" : " · " + zone) : zone;
                    list.add(new Row(WidgetData.pretty(WidgetData.text(p, "name")), sub, dialable(phone) ? dial(ctx, phone) : open(ctx, "/ma-commune/pharmacies")));
                }
                empty = text.getString(noPharmacy(data));
                break;
            case 3:
                for (int i = 0; i < prices.length(); i++) {
                    JSONObject p = prices.optJSONObject(i);
                    String unit = WidgetData.text(p, "unit");
                    list.add(new Row(WidgetData.text(p, "label"), WidgetData.fcfa(p.optDouble("price", 0)) + (unit.isEmpty() ? "" : " / " + unit), open(ctx, "/ma-commune/prix")));
                }
                empty = text.getString(R.string.w_prices_none);
                break;
            case 4:
                if (elus != null) {
                    target = WidgetData.text(elus, "url").startsWith("/") ? WidgetData.text(elus, "url") : target;
                    list.add(new Row(WidgetData.text(elus, "name") + " · " + WidgetData.ago(text, WidgetData.text(elus, "at")), WidgetData.text(elus, "text").replace('\n', ' '), open(ctx, target)));
                }
                empty = text.getString(R.string.w_officials_none);
                break;
            default:
                if (reminder != null) list.add(new Row(WidgetData.text(reminder, "label"), WidgetData.expiry(text, reminder.optInt("days", 0)), open(ctx, "/ma-commune#rappels")));
                empty = text.getString(R.string.w_papers_none) + " " + text.getString(R.string.w_papers_none_sub);
        }

        v.setTextViewText(R.id.w_page, text.getString(names[page]));
        String age = WidgetData.age(ctx, text);
        v.setTextViewText(R.id.w_place, WidgetData.text(commune, "name") + "  ·  " + (page + 1) + "/" + PAGES + (age.isEmpty() ? "" : "  ·  " + age));
        v.setViewVisibility(R.id.w_prev, View.VISIBLE);
        v.setViewVisibility(R.id.w_next, View.VISIBLE);
        v.setContentDescription(R.id.w_prev, text.getString(R.string.w_prev));
        v.setContentDescription(R.id.w_next, text.getString(R.string.w_next));
        v.setOnClickPendingIntent(R.id.w_prev, turn(ctx, id, -1));
        v.setOnClickPendingIntent(R.id.w_next, turn(ctx, id, 1));
        v.setOnClickPendingIntent(android.R.id.background, open(ctx, target));

        if (list.isEmpty()) {
            v.setViewVisibility(R.id.w_empty, View.VISIBLE);
            v.setTextViewText(R.id.w_empty, empty == null ? "" : empty);
            return v;
        }
        // As many lines as the size the member gave the widget can hold. The officials' post is one
        // tall line: it gets the room of two.
        float scale = scale(ctx);
        int fit = Math.max(1, WidgetRules.lines(height(options), 28 + 40 * scale, 42, scale, rows.length));
        boolean tall = page == 4;
        for (int i = 0; i < list.size() && i < fit; i++) {
            Row r = list.get(i);
            v.setViewVisibility(rows[i], View.VISIBLE);
            v.setTextViewText(titles[i], r.title);
            v.setTextViewText(subs[i], r.sub);
            v.setViewVisibility(subs[i], r.sub.isEmpty() ? View.GONE : View.VISIBLE);
            v.setInt(subs[i], "setMaxLines", tall ? Math.max(1, WidgetRules.lines(height(options), 34 + 60 * scale, 17, scale, 4)) : 1);
            v.setOnClickPendingIntent(rows[i], r.tap);
        }
        return v;
    }

    /** The widget's height in dp as the member sized it; a standard two-row widget when unknown (the gallery's preview). */
    private static int height(Bundle options) {
        if (options == null) return 150;
        int h = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        return h > 0 ? h : 150;
    }

    private static PendingIntent turn(Context ctx, int id, int by) {
        Intent i = new Intent(ctx, Commune.class).setAction(ACTION_PAGE).putExtra("id", id).putExtra("by", by);
        // One intent per widget and direction.
        i.setData(Uri.parse("politique-widget://page/" + id + "/" + by));
        return PendingIntent.getBroadcast(ctx, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ---------------------------------------------------------------------------------------
    // The five widgets, as Android wants them declared
    // ---------------------------------------------------------------------------------------

    abstract static class Base extends AppWidgetProvider {

        @Override
        public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
            for (int id : ids) draw(ctx, mgr, getClass(), id);
            WidgetJob.schedule(ctx);
            WidgetJob.refreshIfStale(ctx);
        }

        @Override
        public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle options) {
            draw(ctx, mgr, getClass(), id);
        }

        @Override
        public void onDeleted(Context ctx, int[] ids) {
            android.content.SharedPreferences.Editor e = WidgetData.prefs(ctx).edit();
            for (int id : ids) e.remove("page-" + id);
            e.apply();
        }

        @Override
        public void onDisabled(Context ctx) {
            WidgetJob.schedule(ctx);
        }
    }

    public static final class Commune extends Base {

        @Override
        public void onReceive(Context ctx, Intent intent) {
            if (intent != null && ACTION_PAGE.equals(intent.getAction())) {
                int id = intent.getIntExtra("id", 0);
                int by = intent.getIntExtra("by", 1);
                if (id == 0) return;
                WidgetData.prefs(ctx).edit().putInt("page-" + id, Math.floorMod(page(ctx, id) + by, PAGES)).apply();
                AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
                if (mgr != null) draw(ctx, mgr, Commune.class, id);
                WidgetJob.refreshIfStale(ctx);
                return;
            }
            super.onReceive(ctx, intent);
        }
    }

    public static final class Pharmacy extends Base {}

    public static final class Messages extends Base {}

    public static final class Papers extends Base {}

    public static final class Alerts extends Base {}
}
