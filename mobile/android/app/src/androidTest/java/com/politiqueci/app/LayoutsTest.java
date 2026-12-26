package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Bundle;
import android.util.Log;
import android.view.ContextThemeWrapper;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * The parts the app draws itself, measured by the phone at the sizes members have: nothing that can
 * be tapped or must be read is pushed out of a small widget, of large text, or of the share sheet
 * above the keyboard of a 360 x 640 phone. Run by smoke/emulator-smoke.sh.
 */
@RunWith(AndroidJUnit4.class)
public class LayoutsTest {
    private static final long DAY = 24 * 60 * 60 * 1000L;

    private Context app;

    @Before
    public void open() {
        app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Shared.saveToken(app, "pq1.test.9999999999.layouts");
        Shared.saveLang(app, "fr");
    }

    @After
    public void close() {
        WidgetData.clear(app);
        Shared.saveToken(app, null);
    }

    private Context sized(float text) {
        Configuration c = new Configuration(app.getResources().getConfiguration());
        c.fontScale = text;
        return app.createConfigurationContext(c);
    }

    private static int px(Context ctx, float dp) {
        return Math.round(dp * ctx.getResources().getDisplayMetrics().density);
    }

    private static JSONObject pharmacy(String until) throws Exception {
        return new JSONObject().put("name", "PHARMACIE NOTRE DAME DE LA PAIX D'ABOBO").put("zone", "ABOBO - AVOCATIER - AGNISSANKOI").put("phone", "27 24 39 00 00").put("until", until);
    }

    /** What the site answered `ago` ms ago. */
    private void answered(long ago, String until) throws Exception {
        JSONArray list = new JSONArray();
        for (int i = 0; i < 6; i++) list.put(pharmacy(until));
        JSONObject alert = new JSONObject().put("emoji", "⚡").put("title", "Coupure de courant prévue à Abobo Avocatier").put("ends", JSONObject.NULL);
        JSONObject body = new JSONObject()
            .put("lang", "fr")
            .put("commune", new JSONObject().put("id", 1).put("name", "Abobo"))
            .put("alerts", new JSONArray().put(alert).put(alert))
            .put("pharmacies", list)
            .put("prices", new JSONArray())
            .put("reminder", new JSONObject().put("label", "Carte nationale d'identité").put("days", 23))
            .put("unread", new JSONObject().put("messages", 3).put("notifications", 2).put("senders", new JSONArray()));
        WidgetData.prefs(app).edit().putString("body", body.toString()).putLong("at", System.currentTimeMillis() - ago).commit();
    }

    private View widget(Class<?> kind, int width, int height, float text) {
        Context ctx = sized(text);
        Bundle size = new Bundle();
        size.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, height);
        View[] out = new View[1];
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            FrameLayout home = new FrameLayout(ctx);
            View v = Widgets.views(ctx, kind, 0, size).apply(ctx, home);
            home.addView(v, new FrameLayout.LayoutParams(-1, -1));
            lay(home, px(ctx, width), px(ctx, height));
            out[0] = v;
        });
        return out[0];
    }

    private static void lay(View v, int w, int h) {
        v.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY));
        v.layout(0, 0, w, h);
    }

    /** Every text and button that is shown stands whole inside `root`. */
    private static void whole(String what, ViewGroup root) {
        List<View> all = new ArrayList<>();
        leaves(root, all);
        for (View v : all) {
            int top = 0;
            for (View p = v; p != root; p = (View) p.getParent()) top += p.getTop();
            String name = v.getId() == View.NO_ID ? v.getClass().getSimpleName() : v.getResources().getResourceEntryName(v.getId());
            assertTrue(what + ": " + name + " ends at " + (top + v.getHeight()) + " of " + root.getHeight(), top + v.getHeight() <= root.getHeight());
            if (v instanceof TextView && ((TextView) v).getLayout() != null) {
                TextView t = (TextView) v;
                int lines = Math.min(t.getLineCount(), t.getMaxLines());
                int needed = t.getLayout().getLineTop(lines) + t.getCompoundPaddingTop() + t.getCompoundPaddingBottom();
                assertTrue(what + ": " + name + " is cut (" + v.getHeight() + " of " + needed + ")", v.getHeight() >= needed - 2);
            }
        }
    }

    private static void leaves(ViewGroup g, List<View> out) {
        for (int i = 0; i < g.getChildCount(); i++) {
            View c = g.getChildAt(i);
            if (c.getVisibility() != View.VISIBLE) continue;
            if (c instanceof ViewGroup) leaves((ViewGroup) c, out);
            else out.add(c);
        }
    }

    private static String text(View root, int id) {
        return ((TextView) root.findViewById(id)).getText().toString();
    }

    @Test
    public void widgetsStandWholeAtEverySize() throws Exception {
        answered(3 * DAY, "2099-12-31");
        for (float scale : new float[] { 1f, 1.3f }) {
            for (int height : new int[] { 130, 150, 180, 230 }) {
                for (Class<?> kind : new Class<?>[] { Widgets.Pharmacy.class, Widgets.Alerts.class, Widgets.Papers.class }) {
                    whole(kind.getSimpleName() + " " + height + " dp, text " + scale, (ViewGroup) widget(kind, 150, height, scale));
                }
                whole("Commune " + height + " dp, text " + scale, (ViewGroup) widget(Widgets.Commune.class, 320, height, scale));
            }
        }
    }

    @Test
    public void aWeekThatIsOverIsNotOnDuty() throws Exception {
        answered(3 * DAY, WidgetRules.today(System.currentTimeMillis() - DAY));
        View v = widget(Widgets.Pharmacy.class, 160, 260, 1f);
        assertEquals("nobody is sent to a closed pharmacy", View.GONE, v.findViewById(R.id.w_action).getVisibility());
        assertTrue(text(v, R.id.w_sub), text(v, R.id.w_sub).contains(Shared.text(app, R.string.w_pharmacies_over)));
        v = widget(Widgets.Papers.class, 160, 260, 1f);
        assertTrue(text(v, R.id.w_sub), text(v, R.id.w_sub).contains("20 jours") && text(v, R.id.w_sub).contains("il y a 3 j"));
        answered(0, WidgetRules.today(System.currentTimeMillis()));
        v = widget(Widgets.Pharmacy.class, 160, 260, 1f);
        assertEquals("on duty until tonight", View.VISIBLE, v.findViewById(R.id.w_action).getVisibility());
        assertTrue(text(v, R.id.w_sub), !text(v, R.id.w_sub).contains("il y a"));
    }

    /** The share sheet with photos, chats and an error, above the keyboard. */
    @Test
    public void theShareSheetFitsAboveTheKeyboard() {
        for (float scale : new float[] { 1f, 1.3f }) {
            // Typing the note, searching a chat, only looking (the keyboard closed), or no chats at all.
            for (String how : new String[] { "note", "search", "looking", "post" }) {
                boolean chats = !"post".equals(how);
                boolean keyboard = !"looking".equals(how);
                Context ctx = new ContextThemeWrapper(sized(scale), R.style.ShareTheme);
                InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
                    ViewGroup root = (ViewGroup) LayoutInflater.from(ctx).inflate(R.layout.activity_share, null);
                    LinearLayout photos = root.findViewById(R.id.share_photos);
                    photos.setVisibility(View.VISIBLE);
                    photos.addView(new View(ctx), new LinearLayout.LayoutParams(px(ctx, 76), px(ctx, 76)));
                    TextView note = root.findViewById(R.id.share_text);
                    note.setText("Une\nlongue\nnote\nsur\nplusieurs\nlignes\nencore\nune");
                    if (chats) {
                        note.setMinLines(2);
                        note.setMaxLines(4);
                        root.findViewById(R.id.share_targets).setVisibility(View.VISIBLE);
                        LinearLayout list = root.findViewById(R.id.share_list);
                        for (int i = 0; i < 12; i++) list.addView(new View(ctx), new LinearLayout.LayoutParams(-1, px(ctx, 56)));
                    }
                    TextView error = root.findViewById(R.id.share_error);
                    error.setVisibility(View.VISIBLE);
                    error.setText("Pas de connexion. Réessayez.");
                    View list = root.findViewById(R.id.share_list_scroll);
                    View end = root.findViewById(R.id.share_public);
                    // 640 dp less the status bar and a keyboard, or less the bars alone.
                    int height = keyboard ? 350 : 568;
                    {
                        // As on a phone: the sheet stands with the keyboard closed, a tap puts the
                        // cursor in a field, and only then does the keyboard take its room.
                        if (chats) ShareActivity.fit(root, false, px(ctx, 568), true);
                        lay(root, px(ctx, 360), px(ctx, 568));
                        if (chats && keyboard) {
                            assertTrue(how + ", text " + scale + ": the field takes the cursor", root.findViewById("note".equals(how) ? R.id.share_text : R.id.share_search).requestFocus());
                            ShareActivity.fit(root, true, px(ctx, height), true);
                        }
                        lay(root, px(ctx, 360), px(ctx, height));
                        String what = how + ", " + height + " dp, text " + scale;
                        Log.i("LayoutsTest", what + ": list " + list.getHeight() + " px, note " + note.getHeight() + " px");
                        for (View v : new View[] { error, end }) {
                            int[] at = { 0 };
                            for (View p = v; p != root; p = (View) p.getParent()) at[0] += p.getTop();
                            assertTrue(what + ": " + ctx.getResources().getResourceEntryName(v.getId()) + " is below the sheet", v.getHeight() > 0 && at[0] + v.getHeight() <= root.getHeight());
                        }
                        if (chats && !"note".equals(how)) assertTrue(what + ": room for a chat and a half at least, " + list.getHeight() + " px", list.getHeight() >= px(ctx, 84));
                        if (!"search".equals(how)) assertTrue(what + ": the note shows two lines", note.getHeight() >= 2 * note.getLineHeight());
                    }
                });
            }
        }
    }
}
