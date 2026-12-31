package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.app.Activity;
import android.app.Instrumentation;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayOutputStream;
import java.util.Collections;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Nothing shared to POLITIQUE is left behind without a word: photos that take time to open, and a
 * sheet the member leaves while it is sending. The member's token is made up, so the site refuses
 * everything and nothing is published. Run by smoke/emulator-smoke.sh.
 */
@RunWith(AndroidJUnit4.class)
public class ShareTest {
    private static final String TAG = "ShareTest";

    private Instrumentation phone;
    private Context app;

    @Before
    public void open() {
        phone = InstrumentationRegistry.getInstrumentation();
        app = phone.getTargetContext();
        if (Build.VERSION.SDK_INT >= 33) phone.getUiAutomation().grantRuntimePermission(app.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        Shared.saveToken(app, "pq1.test.9999999999.share");
        Shared.saveLang(app, "fr");
    }

    @After
    public void close() {
        ShareQueue.clear(app);
        Shared.saveToken(app, null);
    }

    private boolean soon(long ms, BooleanSupplier what) throws Exception {
        boolean[] yes = new boolean[1];
        for (long t = 0; t < ms && !yes[0]; t += 100) {
            if (t > 0) Thread.sleep(100);
            phone.runOnMainSync(() -> yes[0] = what.getAsBoolean());
        }
        return yes[0];
    }

    @Test
    public void sendWaitsForThePhotos() throws Exception {
        Intent i = new Intent(Intent.ACTION_SEND).setClass(app, ShareActivity.class).setType("image/jpeg")
            .putExtra(Intent.EXTRA_TEXT, "Regardez").putExtra(Intent.EXTRA_STREAM, Uri.parse("content://test.slowphotos/1")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        long t0 = System.currentTimeMillis();
        Activity sheet = phone.startActivitySync(i);
        try {
            View send = sheet.findViewById(R.id.share_post);
            ViewGroup photos = sheet.findViewById(R.id.share_photos);
            phone.runOnMainSync(() -> {
                // "Post to my feed" can be chosen before the chats have come.
                ViewGroup list = sheet.findViewById(R.id.share_list);
                assertTrue("the feed is the first choice", list.getChildAt(0).performClick());
                if (System.currentTimeMillis() - t0 < 3500) {
                    assertEquals("the photo is not open yet", 0, photos.getChildCount());
                    assertFalse("text and a choice, and a photo still on its way: not yet", send.isEnabled());
                    assertEquals("and the sheet shows it is busy", View.VISIBLE, sheet.findViewById(R.id.share_progress).getVisibility());
                }
            });
            assertTrue("then the photo is there and it can go", soon(20_000, () -> photos.getChildCount() == 1 && send.isEnabled()));
        } finally {
            phone.runOnMainSync(sheet::finish);
        }
        Log.i(TAG, "a photo that takes 4 s to open: Send waits for it");
    }

    @Test
    public void transparentPartsStayTransparent() throws Exception {
        Bitmap logo = Bitmap.createBitmap(300, 200, Bitmap.Config.ARGB_8888);
        for (int x = 100; x < 200; x++) for (int y = 50; y < 150; y++) logo.setPixel(x, y, 0xFFF07C00);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        assertEquals("image/webp", Shared.writePhoto(logo, out));
        Bitmap back = BitmapFactory.decodeByteArray(out.toByteArray(), 0, out.size());
        assertEquals("the corner is still see-through", 0, back.getPixel(2, 2) >>> 24);
        assertEquals("the logo is still there", 0xFF, back.getPixel(150, 100) >>> 24);
        // A screenshot: could be transparent, is not. A JPEG, as every photo.
        logo.eraseColor(0xFF2E7D32);
        assertTrue(logo.hasAlpha());
        assertEquals("image/jpeg", Shared.writePhoto(logo, new ByteArrayOutputStream()));
        Log.i(TAG, "a logo with transparent parts keeps them, a screenshot goes as a JPEG");
    }

    private Notification told(String key) {
        for (StatusBarNotification n : app.getSystemService(NotificationManager.class).getActiveNotifications()) {
            if (("share-" + key).equals(n.getTag())) return n.getNotification();
        }
        return null;
    }

    private ShareQueue.Share share() {
        ShareQueue.Share s = new ShareQueue.Share();
        s.key = UUID.randomUUID().toString();
        s.message = true;
        s.text = "On se voit samedi";
        s.to.add("11111111-1111-4111-8111-111111111111");
        s.names.add("Awa");
        return s;
    }

    @Test
    public void whatWasLeftWhileSendingIsNeverLostInSilence() throws Exception {
        Bitmap photo = Bitmap.createBitmap(64, 64, Bitmap.Config.ARGB_8888);
        ShareQueue.Share s = share();
        assertTrue(ShareQueue.keep(app, s, Collections.singletonList(photo)));
        assertTrue("a sheet still open keeps its share to itself", ShareQueue.flush(app));
        assertTrue(ShareQueue.kept(app, s.key));

        // No connection: it waits.
        ShareQueue.leave(app, s.key);
        ShareQueue.settle(app, s.key, new ShareQueue.Result(0));
        assertTrue("kept until there is a connection", ShareQueue.kept(app, s.key));
        assertEquals("nothing to say yet", null, told(s.key));

        // Refused in the end: said, with the member's words, and nothing stays on the phone.
        ShareQueue.settle(app, s.key, new ShareQueue.Result(403));
        assertFalse(ShareQueue.kept(app, s.key));
        for (int i = 0; i < 30 && told(s.key) == null; i++) Thread.sleep(100);
        Notification n = told(s.key);
        assertNotNull("the member is told", n);
        assertEquals("On se voit samedi", String.valueOf(n.extras.getCharSequence(Notification.EXTRA_TEXT)));

        // Signed out: gone.
        ShareQueue.Share other = share();
        assertTrue(ShareQueue.keep(app, other, Collections.singletonList(photo)));
        ShareQueue.clear(app);
        assertFalse(ShareQueue.kept(app, other.key));
        Log.i(TAG, "a share left while sending: kept without a connection, said when refused, erased on sign-out");
    }
}
