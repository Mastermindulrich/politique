package com.politiqueci.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

/**
 * Keeps the widgets current without costing battery: Android runs this about every half hour, only
 * while there is a network connection and at least one POLITIQUE widget on the home screen, at a
 * moment it chooses (it batches such work across apps). Opening the app refreshes them at once.
 */
public class WidgetJob extends JobService {

    private static final int PERIODIC = 7101;
    private static final int NOW = 7102;
    private static final long EVERY = 30 * 60 * 1000L;
    /** A widget that is drawn again (phone restarted, resized) asks for news only when its own are older than this. */
    private static final long STALE = 15 * 60 * 1000L;

    /** Starts the half-hourly refresh while a widget exists, stops it when the last one is removed. */
    static void schedule(Context ctx) {
        try {
            JobScheduler js = ctx.getSystemService(JobScheduler.class);
            if (js == null) return;
            if (!Widgets.any(ctx)) {
                js.cancel(PERIODIC);
                return;
            }
            if (js.getPendingJob(PERIODIC) != null) return;
            js.schedule(new JobInfo.Builder(PERIODIC, new ComponentName(ctx, WidgetJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(EVERY).build());
        } catch (Exception ignored) {
            // The phone refused the job: widgets still refresh each time the app opens.
        }
    }

    /** As soon as there is a connection. Nothing is asked when no widget or tile would show the answer. */
    static void refreshNow(Context ctx) {
        try {
            if (!Widgets.any(ctx)) return;
            JobScheduler js = ctx.getSystemService(JobScheduler.class);
            if (js == null) return;
            js.schedule(new JobInfo.Builder(NOW, new ComponentName(ctx, WidgetJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setOverrideDeadline(10_000).build());
        } catch (Exception ignored) {
            // See schedule().
        }
    }

    static void refreshIfStale(Context ctx) {
        if (System.currentTimeMillis() - WidgetData.triedAt(ctx) > STALE) refreshNow(ctx);
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        final Context ctx = getApplicationContext();
        Shared.IO.execute(() -> {
            try {
                WidgetData.fetch(ctx);
                Widgets.redraw(ctx);
            } catch (Exception ignored) {
                // The next run tries again.
            } finally {
                jobFinished(params, false);
            }
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;
    }
}
