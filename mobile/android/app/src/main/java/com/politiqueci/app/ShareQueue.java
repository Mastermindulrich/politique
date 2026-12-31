package com.politiqueci.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.graphics.Bitmap;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What is sent from the share sheet (ShareActivity), kept on the phone until the site has it.
 *
 * Android closes that sheet as soon as the member goes back to what they were doing, and may stop
 * the app with it: photos still on their way over a slow network were then lost, and nobody was told.
 * As in WhatsApp, what was sent is written down first. While the sheet is open it says how it went;
 * once it is left, a job finishes the sending when there is a connection, and a notification says so
 * if the site refuses it in the end.
 *
 * The key of the share goes with every try: the site never posts or sends the same one twice
 * (lib/app-messages.ts). The text is encrypted like the device token (Shared.seal), the photos stay in
 * the app's private storage, out of backups; both are tied to the account and erased on sign-out.
 */
public class ShareQueue extends JobService {

    private static final int JOB = 7105;
    private static final int TIMEOUT_MS = 60_000;
    /** One share at a time: the sheet's own try is over before the job looks at what is left. */
    private static final Object SENDING = new Object();

    static final class Share {

        String key;
        /** Private messages to `to`; otherwise a post on the member's feed. */
        boolean message;
        String text = "";
        final List<String> to = new ArrayList<>();
        /** The names of `to`, in the same order ("" when unknown). */
        final List<String> names = new ArrayList<>();

        private final List<int[]> sizes = new ArrayList<>();
        private String account;
        private long at;
    }

    static final class Result {

        /** The HTTP status, 0 when the site could not be reached, -1 when the phone could not keep the share. */
        final int code;
        /** The chats that did not get it although others did ({ failed: [{ conversation }] }). */
        final List<String> missed = new ArrayList<>();

        Result(int code) {
            this.code = code;
        }
    }

    // ---------------------------------------------------------------------------------------
    // On the phone: <key>.json, <key>-0.jpg..., and <key>.go once the sheet was left
    // ---------------------------------------------------------------------------------------

    private static File dir(Context ctx) {
        File d = new File(ctx.getNoBackupFilesDir(), "shares");
        d.mkdirs();
        return d;
    }

    private static File file(Context ctx, String key, String end) {
        return new File(dir(ctx), key + end);
    }

    /** Written down before anything is sent. Not on the main thread. */
    static boolean keep(Context ctx, Share s, List<Bitmap> photos) {
        try {
            JSONArray sizes = new JSONArray();
            for (int i = 0; i < photos.size(); i++) {
                Bitmap b = photos.get(i);
                try (OutputStream out = new FileOutputStream(file(ctx, s.key, "-" + i + ".jpg"))) {
                    if (Shared.writePhoto(b, out) == null) throw new IOException("photo");
                }
                sizes.put(new JSONArray().put(b.getWidth()).put(b.getHeight()));
            }
            JSONObject o = new JSONObject()
                .put("account", ReplyRules.account(Shared.token(ctx)))
                .put("message", s.message)
                .put("text", s.text)
                .put("to", new JSONArray(s.to))
                .put("names", new JSONArray(s.names))
                .put("sizes", sizes)
                .put("at", System.currentTimeMillis());
            try (OutputStream out = new FileOutputStream(file(ctx, s.key, ".json"))) {
                out.write(Shared.seal(o.toString()).getBytes(StandardCharsets.UTF_8));
            }
            return true;
        } catch (Exception | OutOfMemoryError e) {
            forget(ctx, s.key);
            return false;
        }
    }

    private static Share read(Context ctx, String key) {
        try (InputStream in = new FileInputStream(file(ctx, key, ".json"))) {
            JSONObject o = new JSONObject(Shared.open(new String(Shared.readAll(in, 512 * 1024), StandardCharsets.UTF_8)));
            Share s = new Share();
            s.key = key;
            s.account = o.getString("account");
            s.message = o.getBoolean("message");
            s.text = o.getString("text");
            s.at = o.getLong("at");
            JSONArray to = o.getJSONArray("to");
            JSONArray names = o.getJSONArray("names");
            for (int i = 0; i < to.length(); i++) {
                s.to.add(to.getString(i));
                s.names.add(names.optString(i, ""));
            }
            JSONArray sizes = o.getJSONArray("sizes");
            for (int i = 0; i < sizes.length(); i++) s.sizes.add(new int[] { sizes.getJSONArray(i).getInt(0), sizes.getJSONArray(i).getInt(1) });
            return s;
        } catch (Exception e) {
            return null;
        }
    }

    static boolean kept(Context ctx, String key) {
        return file(ctx, key, ".json").exists();
    }

    static void forget(Context ctx, String key) {
        File[] all = dir(ctx).listFiles((d, name) -> name.startsWith(key));
        if (all != null) for (File f : all) f.delete();
    }

    /** Signed out: what was still waiting is not sent for anyone else. */
    static void clear(Context ctx) {
        File[] all = dir(ctx).listFiles();
        if (all != null) for (File f : all) f.delete();
        try {
            JobScheduler js = ctx.getSystemService(JobScheduler.class);
            if (js != null) js.cancel(JOB);
        } catch (Exception ignored) {
            // The job finds nothing to send.
        }
    }

    // ---------------------------------------------------------------------------------------
    // Sending
    // ---------------------------------------------------------------------------------------

    /** One try. Not on the main thread. */
    static Result send(Context ctx, String key) {
        synchronized (SENDING) {
            Share s = read(ctx, key);
            return s == null ? new Result(-1) : upload(ctx, s);
        }
    }

    private static Result upload(Context ctx, Share s) {
        HttpURLConnection c = null;
        try {
            c = Shared.request(ctx, s.message ? "/api/app/send" : "/api/app/share", "POST", TIMEOUT_MS);
            if (c == null) return new Result(401);
            String boundary = "pq-" + UUID.randomUUID();
            c.setDoOutput(true);
            c.setChunkedStreamingMode(64 * 1024);
            c.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
            try (OutputStream out = c.getOutputStream()) {
                if (s.message) for (String id : s.to) field(out, boundary, "conversation", id);
                field(out, boundary, "key", s.key);
                field(out, boundary, "text", s.text);
                byte[] part = new byte[32 * 1024];
                for (int i = 0; i < s.sizes.size(); i++) {
                    field(out, boundary, "w" + i, String.valueOf(s.sizes.get(i)[0]));
                    field(out, boundary, "h" + i, String.valueOf(s.sizes.get(i)[1]));
                    try (InputStream in = new FileInputStream(file(ctx, s.key, "-" + i + ".jpg"))) {
                        // What Shared.writePhoto wrote: a JPEG, or a WebP ("RIFF...") for a photo with transparent parts.
                        int first = in.read();
                        boolean webp = first == 'R';
                        write(out, "--" + boundary + "\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"photo" + i + (webp ? ".webp" : ".jpg") + "\"\r\nContent-Type: image/" + (webp ? "webp" : "jpeg") + "\r\n\r\n");
                        if (first >= 0) out.write(first);
                        for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
                    }
                    write(out, "\r\n");
                }
                write(out, "--" + boundary + "--\r\n");
            }
            Result r = new Result(c.getResponseCode());
            if (r.code == 200 && s.message) missed(c, r.missed);
            return r;
        } catch (Exception | OutOfMemoryError e) {
            return new Result(0);
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static void write(OutputStream out, String text) throws IOException {
        out.write(text.getBytes(StandardCharsets.UTF_8));
    }

    private static void field(OutputStream out, String boundary, String name, String value) throws IOException {
        write(out, "--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + name + "\"\r\n\r\n" + value + "\r\n");
    }

    /**
     * Which of the chats did not get it, from the answer's "failed" list (a member who blocked them, a
     * group they left, the hourly limit reached halfway); unreadable = none.
     */
    private static void missed(HttpURLConnection c, List<String> out) {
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
    }

    // ---------------------------------------------------------------------------------------
    // What the member is told
    // ---------------------------------------------------------------------------------------

    /** Sent, in one line: the feed, one chat, several, or which ones did not get it. */
    static String said(Context text, Share s, List<String> missed) {
        if (!s.message) return text.getString(R.string.share_done);
        if (s.to.size() < 2) return text.getString(R.string.share_sent);
        if (missed.isEmpty()) return text.getString(R.string.share_sent_many, s.to.size());
        List<String> who = new ArrayList<>();
        for (String id : missed) {
            int at = s.to.indexOf(id);
            if (at >= 0 && !s.names.get(at).isEmpty()) who.add(s.names.get(at));
        }
        String some = text.getString(R.string.share_sent_partial, Math.max(1, s.to.size() - missed.size()), s.to.size());
        return who.isEmpty() ? some : some + " " + text.getString(R.string.share_not_to, String.join(", ", who));
    }

    /** Why it did not go. */
    static int why(int code, boolean message) {
        return code == 0 ? R.string.share_offline
            : code == 401 ? R.string.share_sign_in_again
            : code == 403 ? (message ? R.string.share_msg_refused : R.string.share_refused)
            : code == 409 ? R.string.share_duplicate
            : code == 422 ? R.string.share_content
            : code == 429 ? (message ? R.string.share_msg_rate : R.string.share_rate)
            : message ? R.string.share_msg_failed
            : R.string.share_failed;
    }

    /** Its people come first in the phone's own share sheet next time. */
    static void used(Context ctx, Share s, List<String> missed) {
        if (s.message) for (String id : s.to) if (!missed.contains(id)) Conversations.used(ctx, id);
    }

    // ---------------------------------------------------------------------------------------
    // The sheet was left
    // ---------------------------------------------------------------------------------------

    /** The member left the sheet while it was sending: from now on the job sees to it. */
    static void leave(Context ctx, String key) {
        try {
            if (!kept(ctx, key)) return;
            new FileOutputStream(file(ctx, key, ".go")).close();
            schedule(ctx);
        } catch (Exception ignored) {
            // No room to write: the try under way still goes on.
        }
    }

    /** The sheet is on screen after all: it has the share again. */
    static void back(Context ctx, String key) {
        file(ctx, key, ".go").delete();
    }

    /** How a try went for a share whose sheet is gone: told, or tried again when there is a connection. */
    static void settle(Context ctx, String key, Result r) {
        synchronized (SENDING) {
            Share s = read(ctx, key);
            // Signed out, or already settled by the job.
            if (s == null) return;
            ReplyRules.Next next = ReplyRules.afterShare(r.code);
            if (next == ReplyRules.Next.LATER && !ReplyRules.tooOld(s.at, System.currentTimeMillis())) {
                leave(ctx, key);
                return;
            }
            forget(ctx, key);
            Context text = Shared.localized(ctx);
            if (next != ReplyRules.Next.SENT) {
                Notifier.shareLost(ctx, s, text.getString(why(r.code, s.message)));
                return;
            }
            used(ctx, s, r.missed);
            String said = said(text, s, r.missed);
            if (s.to.size() > 1 && !r.missed.isEmpty()) Notifier.shareLost(ctx, s, said);
            else new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> Toast.makeText(ctx.getApplicationContext(), said, Toast.LENGTH_SHORT).show());
        }
    }

    /** Sends what was left behind. True when nothing waits any more. Not on the main thread. */
    static boolean flush(Context ctx) {
        File[] all = dir(ctx).listFiles((d, name) -> name.endsWith(".json"));
        if (all == null) return true;
        for (File f : all) {
            String key = f.getName().substring(0, f.getName().length() - 5);
            synchronized (SENDING) {
                if (!f.exists()) continue;
                Share s = read(ctx, key);
                if (s == null || !s.account.equals(ReplyRules.account(Shared.token(ctx)))) {
                    forget(ctx, key); // unreadable, or typed by another account
                    continue;
                }
                if (!file(ctx, key, ".go").exists()) {
                    // A sheet that is still open has it; one that is a day old was closed with the phone.
                    if (ReplyRules.tooOld(s.at, System.currentTimeMillis())) forget(ctx, key);
                    continue;
                }
                settle(ctx, key, upload(ctx, s));
            }
        }
        // Looked at again: another sheet may have been left meanwhile.
        String[] waiting = dir(ctx).list((d, name) -> name.endsWith(".go"));
        return waiting == null || waiting.length == 0;
    }

    /** As soon as there is a connection, then after 30 s, 1 min, 2 min... while something waits. */
    private static void schedule(Context ctx) {
        try {
            JobScheduler js = ctx.getSystemService(JobScheduler.class);
            if (js == null || js.getPendingJob(JOB) != null) return;
            js.schedule(
                new JobInfo.Builder(JOB, new ComponentName(ctx, ShareQueue.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setBackoffCriteria(30_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                    .build()
            );
        } catch (Exception ignored) {
            // The phone refused the job: it goes the next time the app opens (resume).
        }
    }

    /** The app is open: a restart of the phone drops the job. */
    static void resume(Context ctx) {
        final Context app = ctx.getApplicationContext();
        Shared.IO.execute(() -> {
            String[] some = dir(app).list();
            if (some != null && some.length > 0 && !flush(app)) schedule(app);
        });
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        final Context ctx = getApplicationContext();
        Shared.IO.execute(() -> {
            boolean done = false;
            try {
                done = flush(ctx);
            } finally {
                jobFinished(params, !done);
            }
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        // The network went away again: later.
        return true;
    }
}
