package com.politiqueci.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ProviderInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcelable;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * "POLITIQUE" in the share sheet of other apps, as WhatsApp does it: a link, a text or up to four
 * photos go privately to up to five of the member's chats and groups (recent ones first, a
 * search: /api/app/conversations, then /api/app/send), or become a post on their feed, from a
 * sheet over the app the member is in, without opening POLITIQUE.
 *
 * Android also lists the member's recent conversations in that share sheet, as people
 * (Conversations.java, res/xml/shortcuts.xml). Tapping one opens this same sheet addressed to that
 * conversation: what is shared is then sent as a private message (/api/app/send), never posted.
 *
 * The post is sent with the device token to /api/app/share (app/api/app/share/route.ts), which
 * applies the same rules as posting from the app. Photos are drawn again as JPEG before they leave
 * the phone, at most 2048 pixels on the long side: their location and other hidden data stay behind.
 * The iPhone twin is mobile/ios/App/PolitiqueShare/ShareViewController.swift.
 */
public class ShareActivity extends Activity {

    private static final int MAX_TEXT = 1000;
    private static final int MAX_MESSAGE = 4000;
    private static final int MAX_PHOTOS = 4;
    private static final int MAX_SIDE = 2048;
    private static final int MAX_CHATS = 5;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<Bitmap> photos = new ArrayList<>();
    private android.content.Context text;
    private EditText input;
    private TextView post;
    private TextView count;
    private TextView error;
    private View progress;
    private LinearLayout strip;
    private boolean busy;
    /** The conversation this sheet sends into, or null when it publishes a post. */
    private String conversation;
    private int maxText = MAX_TEXT;
    /** Opened from POLITIQUE itself in the share sheet: the member picks the feed or chats. */
    private boolean chooser;
    private boolean toFeed;
    private final List<String> picked = new ArrayList<>();
    private final Map<String, String> names = new HashMap<>();
    private final Map<String, Bitmap> faces = new HashMap<>();
    private LinearLayout list;
    private TextView audience;
    private Runnable pendingSearch;
    private int searchRound;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        text = Shared.localized(this);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE | WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
        setContentView(R.layout.activity_share);

        View scrim = findViewById(R.id.share_scrim);
        final View sheet = findViewById(R.id.share_sheet);
        input = findViewById(R.id.share_text);
        post = findViewById(R.id.share_post);
        count = findViewById(R.id.share_count);
        error = findViewById(R.id.share_error);
        progress = findViewById(R.id.share_progress);
        strip = findViewById(R.id.share_photos);
        TextView cancel = findViewById(R.id.share_cancel);
        audience = findViewById(R.id.share_public);

        // The sheet sits above the keyboard and the navigation bar, whichever is taller.
        final int pad = sheet.getPaddingBottom();
        ViewCompat.setOnApplyWindowInsetsListener(scrim, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, 0);
            sheet.setPadding(sheet.getPaddingLeft(), sheet.getPaddingTop(), sheet.getPaddingRight(), pad + Math.max(bars.bottom, ime.bottom));
            keyboard = ime.bottom > bars.bottom;
            inset = bars.top + Math.max(bars.bottom, ime.bottom);
            fit();
            return WindowInsetsCompat.CONSUMED;
        });

        // Opened from a person in the share sheet: Android names the conversation's shortcut.
        conversation = Conversations.idOf(shortcutId(getIntent()));
        cancel.setText(text.getString(R.string.share_cancel));
        if (conversation != null) {
            maxText = MAX_MESSAGE;
            String name = Conversations.label(this, conversation);
            post.setText(text.getString(R.string.share_send));
            audience.setText(name == null ? text.getString(R.string.share_private) : text.getString(R.string.share_private_to, name));
            input.setHint(text.getString(R.string.reply_hint));
            if (name != null) ((TextView) findViewById(R.id.share_title)).setText(name);
            Bitmap face = Conversations.face(this, conversation);
            ImageView faceView = findViewById(R.id.share_face);
            if (face != null) {
                faceView.setImageBitmap(face);
                faceView.setVisibility(View.VISIBLE);
            }
        } else if (Shared.signedIn(this)) {
            // POLITIQUE itself was tapped: where it goes is picked in the sheet.
            chooser = true;
            maxText = MAX_MESSAGE;
            input.setHint(text.getString(R.string.share_note_hint));
            input.setMinLines(2);
            input.setMaxLines(4);
            input.setOnFocusChangeListener((v, on) -> fit());
            setUpChooser();
        } else {
            post.setText(text.getString(R.string.sc_post));
            audience.setText(text.getString(R.string.share_public));
            input.setHint(text.getString(R.string.share_hint));
        }
        scrim.setOnClickListener(v -> close());
        sheet.setOnClickListener(v -> {}); // taps on the sheet do not fall through to the scrim
        cancel.setOnClickListener(v -> close());
        post.setOnClickListener(v -> publish());

        if (!Shared.signedIn(this)) {
            // Nobody is signed in to the app on this phone: say so, and offer to open it.
            input.setVisibility(View.GONE);
            strip.setVisibility(View.GONE);
            count.setVisibility(View.GONE);
            audience.setVisibility(View.GONE);
            findViewById(R.id.share_face).setVisibility(View.GONE);
            ((TextView) findViewById(R.id.share_title)).setText(text.getString(R.string.app_name));
            error.setVisibility(View.VISIBLE);
            error.setTextColor(input.getCurrentTextColor());
            error.setText(text.getString(R.string.share_signed_out));
            post.setText(text.getString(R.string.share_open));
            post.setOnClickListener(v -> {
                startActivity(Shared.open(this, "/accueil"));
                finish();
            });
            getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_HIDDEN);
        } else {
            input.addTextChangedListener(
                new TextWatcher() {
                    @Override
                    public void beforeTextChanged(CharSequence s, int a, int b, int c) {}

                    @Override
                    public void onTextChanged(CharSequence s, int a, int b, int c) {}

                    @Override
                    public void afterTextChanged(Editable s) {
                        refresh();
                    }
                }
            );
            read(getIntent());
            if (chooser) {
                // The list first: the keyboard comes when the member writes.
                getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE | WindowManager.LayoutParams.SOFT_INPUT_STATE_HIDDEN);
            } else {
                input.requestFocus();
            }
        }
        refresh();

        // Up from the bottom edge, like every Android sheet.
        sheet.post(() -> {
            sheet.setTranslationY(sheet.getHeight());
            sheet.animate().translationY(0).setDuration(220).setInterpolator(new android.view.animation.DecelerateInterpolator(1.6f)).start();
        });
    }

    // ---------------------------------------------------------------------------------------
    // Where it goes: the feed, or up to five chats and groups
    // ---------------------------------------------------------------------------------------

    /** The keyboard is open, and what it (or the navigation bar) and the status bar take of the screen. */
    private boolean keyboard;
    private int inset;

    private void fit() {
        View root = findViewById(R.id.share_scrim);
        int height = root.getRootView().getHeight();
        if (chooser && height > 0) fit(root, keyboard, height - inset, !photos.isEmpty());
    }

    /**
     * A small phone leaves about half its screen above the keyboard: the note, the photos and the
     * chats do not fit together there. As in WhatsApp, what is being written stays and the rest
     * waits for the keyboard to close: the chats while the note is typed, the note and the photos
     * while a chat is searched. `room` is the height left, in pixels.
     */
    static void fit(View root, boolean keyboard, int room, boolean photos) {
        View note = root.findViewById(R.id.share_text);
        float dp = root.getResources().getDisplayMetrics().density;
        float scale = Math.max(1f, root.getResources().getConfiguration().fontScale);
        boolean tight = keyboard && room < 520 * dp * scale;
        boolean writing = tight && note.hasFocus();
        boolean searching = tight && root.findViewById(R.id.share_search).hasFocus();
        show(root.findViewById(R.id.share_targets), !writing);
        show(note, !searching);
        show(root.findViewById(R.id.share_photos), photos && !searching);
        // What gets shorter when even that is too tall: the list when it is there, else the note.
        LinearLayout.LayoutParams p = (LinearLayout.LayoutParams) note.getLayoutParams();
        float weight = writing ? 1 : 0;
        if (p.weight != weight) {
            p.weight = weight;
            note.setLayoutParams(p);
        }
    }

    private static void show(View v, boolean on) {
        int want = on ? View.VISIBLE : View.GONE;
        if (v.getVisibility() != want) v.setVisibility(want);
    }

    private void setUpChooser() {
        findViewById(R.id.share_targets).setVisibility(View.VISIBLE);
        ((TextView) findViewById(R.id.share_to_label)).setText(text.getString(R.string.share_to));
        list = findViewById(R.id.share_list);
        EditText search = findViewById(R.id.share_search);
        search.setHint(text.getString(R.string.share_search));
        search.setOnFocusChangeListener((v, on) -> fit());
        search.addTextChangedListener(
            new TextWatcher() {
                @Override
                public void beforeTextChanged(CharSequence s, int a, int b, int c) {}

                @Override
                public void onTextChanged(CharSequence s, int a, int b, int c) {}

                @Override
                public void afterTextChanged(Editable s) {
                    // Looked up on the site (archived and older chats too) a moment after typing stops.
                    if (pendingSearch != null) main.removeCallbacks(pendingSearch);
                    final String q = s.toString().trim();
                    pendingSearch = () -> loadTargets(q);
                    main.postDelayed(pendingSearch, q.isEmpty() ? 0 : 300);
                }
            }
        );
        showMessage(text.getString(R.string.share_loading));
        loadTargets("");
    }

    private void loadTargets(final String q) {
        final int round = ++searchRound;
        Shared.IO.execute(() -> {
            JSONArray found = null;
            try {
                String path = "/api/app/conversations?limit=60" + (q.isEmpty() ? "" : "&q=" + URLEncoder.encode(q, "UTF-8"));
                Shared.Response r = Shared.get(this, path, 10000);
                if (r.code == 200) found = new JSONObject(r.body).optJSONArray("conversations");
            } catch (Exception ignored) {
                // Shown as an empty list; posting still works.
            }
            final JSONArray answer = found;
            main.post(() -> {
                if (isFinishing() || isDestroyed() || round != searchRound) return;
                drawTargets(answer, q.isEmpty());
            });
        });
    }

    private void showMessage(String message) {
        list.removeAllViews();
        TextView t = new TextView(this);
        t.setText(message);
        t.setTextColor(getColor(R.color.w_ink2));
        t.setTextSize(14);
        t.setPadding(dp(4), dp(12), dp(4), dp(12));
        list.addView(t);
    }

    private void drawTargets(JSONArray found, boolean withFeed) {
        list.removeAllViews();
        // Posting stays one tap away, above the chats.
        if (withFeed) list.addView(row(null, text.getString(R.string.share_feed), text.getString(R.string.share_feed_hint), null, false));
        int shown = 0;
        for (int i = 0; found != null && i < found.length(); i++) {
            JSONObject c = found.optJSONObject(i);
            if (c == null) continue;
            String id = c.optString("id", "");
            if (!id.matches("[0-9a-fA-F-]{36}")) continue;
            // Archived chats only come up in a search, as on WhatsApp.
            if (withFeed && c.optBoolean("archived", false)) continue;
            String name = c.optString("name", "");
            boolean group = c.optBoolean("group", false);
            String sub = group ? text.getString(R.string.share_group_size, c.optInt("members", 2)) : c.isNull("handle") || c.optString("handle", "").isEmpty() ? "" : "@" + c.optString("handle");
            if (c.optBoolean("archived", false)) sub = sub.isEmpty() ? text.getString(R.string.share_archived) : sub + " · " + text.getString(R.string.share_archived);
            names.put(id, name);
            list.addView(row(id, name, sub, c.isNull("avatar") ? null : c.optString("avatar", null), group));
            shown++;
        }
        if (shown == 0 && !withFeed) showMessage(text.getString(R.string.share_none));
    }

    /** One row: a face, a name and what it is, and a round tick at the end (Material list item). */
    private View row(final String id, String name, String sub, String avatar, boolean group) {
        LinearLayout r = new LinearLayout(this);
        r.setOrientation(LinearLayout.HORIZONTAL);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setMinimumHeight(dp(56));
        r.setPadding(dp(4), dp(6), dp(4), dp(6));
        r.setBackgroundResource(R.drawable.share_row);
        r.setClickable(true);
        r.setFocusable(true);

        final ImageView face = new ImageView(this);
        int size = dp(40);
        if (id == null) {
            face.setImageResource(R.drawable.ic_w_post);
            face.setBackgroundResource(R.drawable.share_check_on);
            face.setColorFilter(0xFFFFFFFF);
            face.setPadding(dp(9), dp(9), dp(9), dp(9));
        } else {
            Bitmap known = faces.get(id);
            face.setImageBitmap(known != null ? known : Shared.initial(group ? "#" : name, size, getColor(R.color.w_pill), getColor(R.color.w_on_pill)));
            if (known == null && avatar != null) {
                Shared.IO.execute(() -> {
                    final Bitmap b = Shared.circle(Shared.photo(avatar, 160, 6000), size);
                    if (b == null) return;
                    main.post(() -> {
                        faces.put(id, b);
                        face.setImageBitmap(b);
                    });
                });
            }
        }
        r.addView(face, new LinearLayout.LayoutParams(size, size));

        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setPadding(dp(12), 0, dp(12), 0);
        TextView title = new TextView(this);
        title.setText(name);
        title.setTextColor(getColor(R.color.w_ink));
        title.setTextSize(16);
        title.setMaxLines(1);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        title.setTypeface(title.getTypeface(), android.graphics.Typeface.BOLD);
        words.addView(title);
        if (sub != null && !sub.isEmpty()) {
            TextView under = new TextView(this);
            under.setText(sub);
            under.setTextColor(getColor(R.color.w_ink2));
            under.setTextSize(13);
            under.setMaxLines(1);
            under.setEllipsize(android.text.TextUtils.TruncateAt.END);
            words.addView(under);
        }
        r.addView(words, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        final TextView tick = new TextView(this);
        tick.setGravity(Gravity.CENTER);
        tick.setTextColor(0xFFFFFFFF);
        tick.setTextSize(13);
        r.addView(tick, new LinearLayout.LayoutParams(dp(24), dp(24)));
        paintTick(tick, id == null ? toFeed : picked.contains(id));
        r.setContentDescription(name);

        r.setOnClickListener(v -> {
            if (busy) return;
            if (id == null) {
                toFeed = !toFeed;
                if (toFeed) picked.clear();
            } else if (picked.contains(id)) {
                picked.remove(id);
            } else if (picked.size() >= MAX_CHATS) {
                error.setText(text.getString(R.string.share_max));
                error.setVisibility(View.VISIBLE);
                v.performHapticFeedback(Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS);
                return;
            } else {
                picked.add(id);
                toFeed = false;
            }
            error.setVisibility(View.GONE);
            v.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
            // Every tick on screen follows the choice (the feed and the chats exclude each other).
            for (int i = 0; i < list.getChildCount(); i++) {
                View child = list.getChildAt(i);
                Object tag = child.getTag();
                if (child instanceof LinearLayout && ((LinearLayout) child).getChildCount() == 3) {
                    TextView t = (TextView) ((LinearLayout) child).getChildAt(2);
                    paintTick(t, tag == null ? toFeed : picked.contains((String) tag));
                }
            }
            refresh();
        });
        r.setTag(id);
        return r;
    }

    private void paintTick(TextView tick, boolean on) {
        tick.setText(on ? "✓" : "");
        tick.setBackgroundResource(on ? R.drawable.share_check_on : R.drawable.share_check_off);
    }

    /** The line under the text says where it goes; the button says what it does. */
    private void describe() {
        if (!chooser) return;
        if (toFeed) {
            maxText = MAX_TEXT;
            audience.setText(text.getString(R.string.share_public));
            post.setText(text.getString(R.string.sc_post));
        } else {
            maxText = MAX_MESSAGE;
            List<String> who = new ArrayList<>();
            for (String id : picked) {
                String n = names.get(id);
                if (n != null) who.add(n.split(" ")[0]);
            }
            audience.setText(who.isEmpty() ? text.getString(R.string.share_pick) : text.getString(R.string.share_private_to, String.join(", ", who)));
            post.setText(text.getString(R.string.share_send));
        }
    }

    // ---------------------------------------------------------------------------------------
    // What was shared
    // ---------------------------------------------------------------------------------------

    /** The conversation shortcut Android names when a person was picked in the share sheet; null if unreadable. */
    private static String shortcutId(Intent intent) {
        if (intent == null) return null;
        try {
            return intent.getStringExtra(ShortcutManagerCompat.EXTRA_SHORTCUT_ID);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * The photos another app handed over. Only Uris are kept: a buggy or hostile app can put any
     * object under EXTRA_STREAM, and on Android 12 and older even reading the extras can fail when
     * one of them is a class only the sender knows. Either used to close the app on the spot.
     */
    @SuppressWarnings("deprecation")
    static List<Uri> streams(Intent intent) {
        List<Uri> out = new ArrayList<>();
        try {
            if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                ArrayList<Parcelable> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (many != null) for (Object o : many) if (o instanceof Uri) out.add((Uri) o);
            } else {
                Parcelable one = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (one instanceof Uri) out.add((Uri) one);
            }
        } catch (RuntimeException e) {
            // Unreadable: the text alone is shared.
        }
        return out;
    }

    private void read(Intent intent) {
        if (intent == null) return;
        Set<String> parts = new LinkedHashSet<>(); // the same link often comes twice (as subject and as text)
        CharSequence subject = null;
        CharSequence body = null;
        try {
            subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
            body = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        } catch (RuntimeException e) {
            // Extras this app cannot read (an object only the sending app knows): nothing to prefill.
        }
        if (subject != null && subject.toString().trim().length() > 0 && (body == null || !body.toString().contains(subject))) parts.add(subject.toString().trim());
        if (body != null && body.toString().trim().length() > 0) parts.add(body.toString().trim());
        String joined = String.join("\n", parts);
        if (joined.length() > maxText) joined = joined.substring(0, maxText);
        input.setText(joined);
        input.setSelection(input.length());

        final List<Uri> uris = streams(intent);
        if (uris.isEmpty()) return;
        Shared.IO.execute(() -> {
            final List<Bitmap> loaded = new ArrayList<>();
            int unread = 0;
            for (Uri u : uris) {
                if (loaded.size() >= MAX_PHOTOS) break;
                // Only what another app hands over through Android's sharing; never a path into this app's own files.
                if (u == null || !"content".equals(u.getScheme()) || ours(u)) continue;
                Bitmap b = load(u);
                if (b != null) loaded.add(b);
                else unread++;
            }
            final int skipped = unread;
            main.post(() -> {
                if (isFinishing() || isDestroyed()) return;
                photos.addAll(loaded);
                drawPhotos();
                refresh();
                // A photo that could not be opened is said, not silently left out of the post.
                if (skipped > 0) {
                    error.setText(text.getResources().getQuantityString(R.plurals.share_photo_skipped, skipped, skipped));
                    error.setVisibility(View.VISIBLE);
                }
            });
        });
    }

    /**
     * A content:// address served by this app itself (its FileProvider, Capacitor's or any library's).
     * The share sheet is open to every app, and this app may read its own providers: another app
     * could otherwise slip one of POLITIQUE's private files into a post. Only what the sharing app
     * itself hands over is accepted.
     */
    private boolean ours(Uri uri) {
        String authority = uri.getAuthority();
        if (authority == null) return true;
        try {
            ProviderInfo p = getPackageManager().resolveContentProvider(authority, 0);
            return p == null ? authority.startsWith(getPackageName()) : getPackageName().equals(p.packageName);
        } catch (RuntimeException e) {
            return true;
        }
    }

    /**
     * The photo, upright, at most MAX_SIDE on its long side.
     *
     * Android 9 and later decode it straight at that size (ImageDecoder, which also turns it
     * upright): a 50-megapixel photo never sits whole in memory. Decoding it first at a power of two
     * and shrinking it after needed up to 50 MB for one photo, more than a 2 GB phone gives an app,
     * and the photo was then silently left out of the post.
     */
    private Bitmap load(Uri uri) {
        if (Build.VERSION.SDK_INT >= 28) {
            Bitmap b = decodeSized(uri);
            if (b != null) return b;
        }
        return loadLegacy(uri);
    }

    @androidx.annotation.RequiresApi(28)
    private Bitmap decodeSized(Uri uri) {
        try {
            android.graphics.ImageDecoder.Source source = android.graphics.ImageDecoder.createSource(getContentResolver(), uri);
            return android.graphics.ImageDecoder.decodeBitmap(source, (decoder, info, src) -> {
                int w = info.getSize().getWidth();
                int h = info.getSize().getHeight();
                float k = Math.min(1f, (float) MAX_SIDE / Math.max(1, Math.max(w, h)));
                if (k < 1f) decoder.setTargetSize(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
                // Drawn again as a JPEG before it leaves: a software bitmap the encoder can read.
                decoder.setAllocator(android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE);
                decoder.setMemorySizePolicy(android.graphics.ImageDecoder.MEMORY_POLICY_LOW_RAM);
            });
        } catch (Exception | OutOfMemoryError e) {
            return null;
        }
    }

    private Bitmap loadLegacy(Uri uri) {
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                BitmapFactory.decodeStream(in, null, bounds);
            }
            int side = Math.max(bounds.outWidth, bounds.outHeight);
            if (side <= 0) return null;
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inSampleSize = Math.max(1, Integer.highestOneBit(Math.max(1, side / MAX_SIDE)));
            Bitmap raw;
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                raw = BitmapFactory.decodeStream(in, null, o);
            }
            if (raw == null) return null;
            int turn = 0;
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                if (in != null) {
                    int orientation = new ExifInterface(in).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
                    turn = orientation == ExifInterface.ORIENTATION_ROTATE_90 ? 90 : orientation == ExifInterface.ORIENTATION_ROTATE_180 ? 180 : orientation == ExifInterface.ORIENTATION_ROTATE_270 ? 270 : 0;
                }
            } catch (Exception ignored) {
                // No orientation recorded.
            }
            float k = Math.min(1f, (float) MAX_SIDE / Math.max(raw.getWidth(), raw.getHeight()));
            if (turn == 0 && k >= 1f) return raw;
            Matrix m = new Matrix();
            m.postScale(k, k);
            m.postRotate(turn);
            return Bitmap.createBitmap(raw, 0, 0, raw.getWidth(), raw.getHeight(), m, true);
        } catch (Exception | OutOfMemoryError e) {
            return null;
        }
    }

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private void drawPhotos() {
        strip.removeAllViews();
        strip.setVisibility(photos.isEmpty() ? View.GONE : View.VISIBLE);
        for (final Bitmap b : photos) {
            FrameLayout cell = new FrameLayout(this);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(76), dp(76));
            lp.setMarginEnd(dp(8));
            ImageView image = new ImageView(this);
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);
            image.setImageBitmap(b);
            image.setBackgroundResource(R.drawable.share_photo_bg);
            image.setClipToOutline(true);
            cell.addView(image, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            TextView remove = new TextView(this);
            remove.setText("✕");
            remove.setTextSize(12);
            remove.setTextColor(0xFFFFFFFF);
            remove.setGravity(Gravity.CENTER);
            remove.setBackgroundResource(R.drawable.share_remove_bg);
            remove.setContentDescription(text.getString(R.string.share_remove));
            FrameLayout.LayoutParams rp = new FrameLayout.LayoutParams(dp(24), dp(24), Gravity.TOP | Gravity.END);
            rp.setMargins(0, dp(4), dp(4), 0);
            remove.setOnClickListener(v -> {
                if (busy) return;
                photos.remove(b);
                drawPhotos();
                refresh();
            });
            cell.addView(remove, rp);
            strip.addView(cell, lp);
        }
    }

    private void refresh() {
        describe();
        int n = input.length();
        count.setText(n + "/" + maxText);
        count.setTextColor(n > maxText ? 0xFFD92D20 : getColor(R.color.w_ink2));
        boolean chosen = !chooser || toFeed || !picked.isEmpty();
        boolean can = Shared.signedIn(this) ? !busy && chosen && n <= maxText && (input.getText().toString().trim().length() > 0 || !photos.isEmpty()) : true;
        post.setEnabled(can);
        post.setAlpha(can ? 1f : 0.45f);
    }

    private void close() {
        if (busy) return;
        finish();
    }

    // ---------------------------------------------------------------------------------------
    // Publish
    // ---------------------------------------------------------------------------------------

    private void publish() {
        if (busy) return;
        busy = true;
        error.setVisibility(View.GONE);
        progress.setVisibility(View.VISIBLE);
        input.setEnabled(false);
        refresh();
        final String body = input.getText().toString().trim();
        final List<Bitmap> send = new ArrayList<>(photos);
        Shared.IO.execute(() -> {
            final int code = upload(body, send);
            main.post(() -> done(code));
        });
    }

    /**
     * Chats the site could not deliver to although others got the message (/api/app/send answers 200
     * with { failed: [{ conversation }] }: a member who blocked them, a group they left, the hourly
     * limit reached halfway). Filled by upload(), read by done().
     */
    private final List<String> missed = new ArrayList<>();

    /**
     * One key per share sheet: when the answer got lost on a weak network and the member taps again,
     * the site knows the message it already has (lib/app-messages.ts, messageIdFor).
     */
    private final String sendKey = UUID.randomUUID().toString();

    /** The HTTP status, or 0 when the site could not be reached. */
    private int upload(String body, List<Bitmap> send) {
        HttpURLConnection c = null;
        try {
            final boolean message = conversation != null || (chooser && !toFeed);
            c = Shared.request(this, message ? "/api/app/send" : "/api/app/share", "POST", 60000);
            if (c == null) return 401;
            String boundary = "pq-" + UUID.randomUUID();
            c.setDoOutput(true);
            c.setChunkedStreamingMode(64 * 1024);
            c.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
            try (OutputStream out = c.getOutputStream()) {
                if (conversation != null) field(out, boundary, "conversation", conversation);
                else if (message) for (String id : picked) field(out, boundary, "conversation", id);
                if (message) field(out, boundary, "key", sendKey);
                field(out, boundary, "text", body.length() > maxText ? body.substring(0, maxText) : body);
                for (int i = 0; i < send.size(); i++) {
                    Bitmap b = send.get(i);
                    ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
                    if (!b.compress(Bitmap.CompressFormat.JPEG, 90, jpeg)) continue;
                    field(out, boundary, "w" + i, String.valueOf(b.getWidth()));
                    field(out, boundary, "h" + i, String.valueOf(b.getHeight()));
                    out.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"photo" + i + ".jpg\"\r\nContent-Type: image/jpeg\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                    jpeg.writeTo(out);
                    out.write("\r\n".getBytes(StandardCharsets.UTF_8));
                }
                out.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
            }
            int code = c.getResponseCode();
            if (code == 200 && message) readMissed(c);
            return code;
        } catch (Exception | OutOfMemoryError e) {
            return 0;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Which of the picked chats did not get it, from the answer's "failed" list; unreadable = none. */
    private void readMissed(HttpURLConnection c) {
        final List<String> out = new ArrayList<>();
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            for (int n; (n = in.read(buf)) > 0 && b.size() < 64 * 1024; ) b.write(buf, 0, n);
            JSONArray failed = new JSONObject(b.toString("UTF-8")).optJSONArray("failed");
            for (int i = 0; failed != null && i < failed.length(); i++) {
                JSONObject f = failed.optJSONObject(i);
                String id = f == null ? null : f.optString("conversation", null);
                if (id != null && !out.contains(id)) out.add(id);
            }
        } catch (Exception ignored) {
            // Sent; what went where is only a courtesy.
        }
        main.post(() -> {
            missed.clear();
            missed.addAll(out);
        });
    }

    private static void field(OutputStream out, String boundary, String name, String value) throws java.io.IOException {
        out.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + name + "\"\r\n\r\n" + value + "\r\n").getBytes(StandardCharsets.UTF_8));
    }

    private void done(int code) {
        if (isFinishing() || isDestroyed()) return;
        busy = false;
        progress.setVisibility(View.GONE);
        if (code == 200) {
            post.performHapticFeedback(Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY);
            if (conversation != null) Conversations.used(this, conversation);
            for (String id : picked) if (!missed.contains(id)) Conversations.used(this, id);
            String said = picked.size() > 1 ? text.getString(R.string.share_sent_many, picked.size()) : text.getString(conversation != null || !picked.isEmpty() ? R.string.share_sent : R.string.share_done);
            if (!missed.isEmpty() && picked.size() > 1) {
                // Some chats did not get it: said by name, not hidden behind "sent to 3 chats".
                List<String> who = new ArrayList<>();
                for (String id : missed) {
                    String n = names.get(id);
                    if (n != null) who.add(n);
                }
                int went = Math.max(1, picked.size() - missed.size());
                said = text.getString(R.string.share_sent_partial, went, picked.size()) + (who.isEmpty() ? "" : " " + text.getString(R.string.share_not_to, String.join(", ", who)));
            }
            Toast.makeText(this, said, missed.isEmpty() ? Toast.LENGTH_SHORT : Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        input.setEnabled(true);
        boolean message = conversation != null || (chooser && !toFeed);
        int why = code == 0 ? R.string.share_offline
            : code == 401 ? R.string.share_sign_in_again
            : code == 403 ? (message ? R.string.share_msg_refused : R.string.share_refused)
            : code == 409 ? R.string.share_duplicate
            : code == 422 ? R.string.share_content
            : code == 429 ? (message ? R.string.share_msg_rate : R.string.share_rate)
            : message ? R.string.share_msg_failed
            : R.string.share_failed;
        error.setText(text.getString(why));
        error.setVisibility(View.VISIBLE);
        post.performHapticFeedback(Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS);
        refresh();
    }
}
