package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import android.view.View;
import android.webkit.WebView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** The video player's screen, and a sign-in that comes back to an app no longer waiting for it. Run by smoke/emulator-smoke.sh. */
@RunWith(AndroidJUnit4.class)
public class ScreensTest {
    private static final String TAG = "ScreensTest";

    private Instrumentation phone;
    private Context app;

    @Before
    public void open() {
        phone = InstrumentationRegistry.getInstrumentation();
        app = phone.getTargetContext();
    }

    private boolean soon(int seconds, BooleanSupplier what) throws Exception {
        AtomicBoolean yes = new AtomicBoolean();
        for (int i = 0; i < seconds * 5 && !yes.get(); i++) {
            if (i > 0) Thread.sleep(200);
            phone.runOnMainSync(() -> yes.set(what.getAsBoolean()));
        }
        return yes.get();
    }

    private void shell(String command) throws Exception {
        phone.getUiAutomation().executeShellCommand(command).close();
    }

    @Test
    public void aVideoKeepsTheScreenOnAndItsControlsClearOfTheBars() throws Exception {
        // An address on this phone where nothing answers: the player waits, tries again, then says so.
        Intent i = new Intent(app, VideoActivity.class).putExtra("url", "https://127.0.0.1:9/video.mp4").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity a = phone.startActivitySync(i);
        try {
            View player = a.findViewById(androidx.media3.ui.R.id.exo_content_frame);
            assertNotNull(player);
            View screen = (View) player.getParent();
            assertTrue("the screen stays on while the video is on its way", soon(5, screen::getKeepScreenOn));
            View message = a.findViewById(androidx.media3.ui.R.id.exo_error_message);
            assertTrue("a cut connection is said", soon(40, () -> message.getVisibility() == View.VISIBLE));
            assertTrue("the phone may sleep again", soon(5, () -> !screen.getKeepScreenOn()));
            phone.runOnMainSync(() -> {
                assertEquals(Shared.text(app, R.string.video_offline), ((android.widget.TextView) message).getText().toString());
                @SuppressWarnings("deprecation")
                int bars = screen.getRootWindowInsets().getStableInsetBottom();
                View controls = a.findViewById(androidx.media3.ui.R.id.exo_controller);
                View bottom = a.findViewById(androidx.media3.ui.R.id.exo_bottom_bar);
                int[] at = new int[2];
                bottom.getLocationInWindow(at);
                Log.i(TAG, "bars " + bars + ", controls padding " + controls.getPaddingBottom() + ", bottom bar " + at[1] + "+" + bottom.getHeight() + " of " + screen.getHeight());
                assertTrue("this phone has bars", bars > 0);
                assertTrue("the seek bar is above the phone's buttons", controls.getPaddingBottom() >= bars);
            });
        } finally {
            phone.runOnMainSync(a::finish);
        }
    }

    private boolean pageHas(String part) {
        MainActivity m = MainActivity.current();
        WebView web = m == null || m.getBridge() == null ? null : m.getBridge().getWebView();
        String url = web == null ? null : web.getUrl();
        return url != null && url.contains(part);
    }

    private void answer() throws Exception {
        // No sign-in was really started, so the site refuses this code and says so on its sign-in page.
        shell("am start -a android.intent.action.VIEW -d com.politiqueci.app://auth?mode=signin&next=%2Faccueil&code=smoke-test -n " + app.getPackageName() + "/com.politiqueci.app.MainActivity");
    }

    @Test
    public void aSignInIsFinishedWhenNothingWaitsForIt() throws Exception {
        phone.runOnMainSync(() -> {
            if (MainActivity.current() != null) MainActivity.current().finishAndRemoveTask();
        });
        assertTrue(soon(20, () -> MainActivity.current() == null || MainActivity.current().isDestroyed()));
        AuthReturn.left(app, "https://accounts.google.com/");
        answer();
        assertTrue("a closed app opens on the end of the sign-in", soon(60, () -> pageHas("erreur=fournisseur")));
        assertFalse("the one-time code stays in the address", soon(1, () -> pageHas("code=")));
        Log.i(TAG, "closed app: sign-in finished by the site");

        // Same with the app there but its page gone (the browser took the memory).
        phone.runOnMainSync(() -> MainActivity.current().getBridge().getWebView().loadUrl(Shared.SITE + "/confidentialite"));
        assertTrue(soon(60, () -> pageHas("/confidentialite")));
        AuthReturn.left(app, "https://accounts.google.com/");
        answer();
        assertTrue("an open app goes to the end of the sign-in", soon(60, () -> pageHas("erreur=fournisseur")));
        Log.i(TAG, "open app: sign-in finished by the site");

        // An answer nobody asked for changes nothing.
        phone.runOnMainSync(() -> MainActivity.current().getBridge().getWebView().loadUrl(Shared.SITE + "/confidentialite"));
        assertTrue(soon(60, () -> pageHas("/confidentialite")));
        answer();
        Thread.sleep(4000);
        assertFalse("not asked for", soon(1, () -> pageHas("erreur=")));
    }
}
