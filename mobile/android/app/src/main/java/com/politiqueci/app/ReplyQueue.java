package com.politiqueci.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.json.JSONObject;

/**
 * Replies typed in a message notification, kept until the site has them. On a weak network the reply
 * used to be tried once and then lost. As in WhatsApp, it is now written down first, tried at once,
 * and goes by itself when the connection is back, even if Android has closed the app meanwhile: a job
 * waits for the network, then tries again at growing intervals.
 *
 * Each reply carries a key of its own, made when it is typed. The site gives the message an id made
 * from that key (lib/app-messages.ts, messageIdFor), so a reply whose answer got lost on the way back
 * and is sent again never appears twice.
 *
 * "Mark as read" waits the same way, and says how far the member had seen: a message that came in
 * while the phone had no network stays unread (lib/app-messages.ts, markReadFor).
 *
 * The texts are encrypted like the device token (Shared.seal), left out of backups, tied to the
 * account that typed them, and erased on sign-out.
 */
public class ReplyQueue extends JobService {

    private static final String PREFS = "politique.replies";
    private static final int JOB = 7103;
    /** Below what Android gives a notification's button before it calls the app frozen. */
    private static final int TRY_MS = 8000;
    /** One sender at a time: replies leave in the order they were typed. */
    private static final Object SENDING = new Object();

    private static final class Reply {
        String key;
        String account;
        String conversation;
        String tag;
        /** What was typed; null for "mark as read". */
        String text;
        /** When the newest message of the notification reached this phone ("mark as read" only). */
        long seen;
        long at;
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** Written down before anything is sent. False when nobody is signed in or it could not be kept. */
    static boolean add(Context ctx, String conversation, String tag, String text) {
        return keep(ctx, conversation, tag, text.length() > 4000 ? text.substring(0, 4000) : text, 0);
    }

    /** "Mark as read", up to the message that reached this phone at `seen`. */
    static boolean addRead(Context ctx, String conversation, String tag, long seen) {
        return keep(ctx, conversation, tag, null, seen);
    }

    private static boolean keep(Context ctx, String conversation, String tag, String text, long seen) {
        String account = ReplyRules.account(Shared.token(ctx));
        if (account.isEmpty()) return false;
        try {
            JSONObject o = new JSONObject()
                .put("account", account)
                .put("conversation", conversation)
                .put("tag", tag)
                .put("text", text)
                .put("seen", seen)
                .put("at", System.currentTimeMillis());
            if (!prefs(ctx).edit().putString(UUID.randomUUID().toString(), Shared.seal(o.toString())).commit()) return false;
        } catch (Exception e) {
            return false;
        }
        // The job is set before the first try: should Android stop the app in the middle, it still goes.
        schedule(ctx);
        return true;
    }

    private static List<Reply> waiting(Context ctx) {
        List<Reply> out = new ArrayList<>();
        SharedPreferences p = prefs(ctx);
        for (String key : p.getAll().keySet()) {
            try {
                String plain = Shared.open(p.getString(key, ""));
                JSONObject o = new JSONObject(plain);
                Reply r = new Reply();
                r.key = key;
                r.account = o.getString("account");
                r.conversation = o.getString("conversation");
                r.tag = o.getString("tag");
                r.text = o.has("text") ? o.getString("text") : null;
                r.seen = o.optLong("seen", 0);
                r.at = o.getLong("at");
                out.add(r);
            } catch (Exception e) {
                // Unreadable (the phone's keystore was reset): nothing can be done with it.
                forget(ctx, key);
            }
        }
        // The replies first, in the order they were typed: a mark never holds back somebody's words.
        out.sort((a, b) -> (a.text == null) != (b.text == null) ? (a.text == null ? 1 : -1) : Long.compare(a.at, b.at));
        return out;
    }

    /** How many replies and "mark as read" still wait to reach the site. */
    static int size(Context ctx) {
        return prefs(ctx).getAll().size();
    }

    private static void forget(Context ctx, String key) {
        prefs(ctx).edit().remove(key).commit();
    }

    /** Signed out: what was still waiting is not sent for anyone else. */
    static void clear(Context ctx) {
        prefs(ctx).edit().clear().apply();
        try {
            JobScheduler js = ctx.getSystemService(JobScheduler.class);
            if (js != null) js.cancel(JOB);
        } catch (Exception ignored) {
            // The job finds nothing to send.
        }
    }

    /** Sends what is waiting, oldest first. Returns true when nothing is left. Not on the main thread. */
    static boolean flush(Context ctx) {
        synchronized (SENDING) {
            for (Reply r : waiting(ctx)) {
                if (!r.account.equals(ReplyRules.account(Shared.token(ctx)))) {
                    forget(ctx, r.key);
                    continue;
                }
                ReplyRules.Next next = ReplyRules.Next.REFUSED;
                long now = System.currentTimeMillis();
                if (!ReplyRules.tooOld(r.at, now)) {
                    next = ReplyRules.after(
                        r.text == null
                            ? Shared.postJson(ctx, "/api/app/read", ReplyRules.readBody(r.conversation, r.seen, now), TRY_MS).code
                            : Shared.postJson(ctx, "/api/app/reply", "{\"conversation\":\"" + r.conversation + "\",\"key\":\"" + r.key + "\",\"text\":" + JSONObject.quote(r.text) + "}", TRY_MS).code
                    );
                }
                // Signed out while it was on its way: the shade was cleared, nothing more to say.
                if (!prefs(ctx).contains(r.key)) continue;
                if (r.text == null) {
                    // Its notification went when the member tapped: nothing to show either way.
                    if (next == ReplyRules.Next.LATER) return false;
                    forget(ctx, r.key);
                    continue;
                }
                if (next == ReplyRules.Next.LATER) {
                    NotifyActionReceiver.settle(ctx, r.tag, r.text, next);
                    return false;
                }
                forget(ctx, r.key);
                if (!NotifyActionReceiver.settle(ctx, r.tag, r.text, next) && next == ReplyRules.Next.REFUSED) Notifier.notSent(ctx, r.conversation, r.tag, r.text);
            }
            return true;
        }
    }

    /** As soon as there is a connection, then after 30 s, 1 min, 2 min... while something waits. */
    private static void schedule(Context ctx) {
        try {
            JobScheduler js = ctx.getSystemService(JobScheduler.class);
            if (js == null) return;
            js.schedule(
                new JobInfo.Builder(JOB, new ComponentName(ctx, ReplyQueue.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setMinimumLatency(TRY_MS)
                    .setBackoffCriteria(30_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                    .build()
            );
        } catch (Exception ignored) {
            // The phone refused the job: the reply goes the next time the app opens (resume).
        }
    }

    /** The app is open, or a push just came in (so there is a network): a restart of the phone drops the job. */
    static void resume(Context ctx) {
        if (prefs(ctx).getAll().isEmpty()) return;
        schedule(ctx);
        final Context app = ctx.getApplicationContext();
        Shared.IO.execute(() -> flush(app));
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
