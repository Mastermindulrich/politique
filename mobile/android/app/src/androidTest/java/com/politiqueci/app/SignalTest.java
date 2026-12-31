package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.Manifest;
import android.app.Instrumentation;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;
import android.security.NetworkSecurityPolicy;
import android.service.notification.StatusBarNotification;
import android.util.Base64;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.ArrayList;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * What a call says to the other phone when it ends, and when this phone rings or stays silent. The
 * calls' channel talks to a small server inside this test, slow on purpose: nothing leaves the
 * phone. Run by smoke/emulator-smoke.sh.
 */
@RunWith(AndroidJUnit4.class)
public class SignalTest {
    private static final String TAG = "SignalTest";

    private Instrumentation phone;
    private Context app;

    @Before
    public void open() {
        phone = InstrumentationRegistry.getInstrumentation();
        app = phone.getTargetContext();
        if (Build.VERSION.SDK_INT >= 33) phone.getUiAutomation().grantRuntimePermission(app.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
    }

    /** A websocket server for one text conversation at a time; answers a join after `joinDelay` ms. */
    private static final class Server implements AutoCloseable {
        final ServerSocket door = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"));
        final List<String> broadcasts = Collections.synchronizedList(new ArrayList<>());
        final List<String> events = Collections.synchronizedList(new ArrayList<>());
        /** Connections dropped before the join is answered. */
        volatile int refuse;
        volatile long joinDelay;
        /** Connections the server says goodbye to (a restart) right after their join. */
        volatile int closing;

        Server(long joinDelay, int refuse) throws IOException {
            this.joinDelay = joinDelay;
            this.refuse = refuse;
            Thread t = new Thread(() -> {
                while (!door.isClosed()) {
                    try {
                        Socket s = door.accept();
                        new Thread(() -> talk(s)).start();
                    } catch (IOException e) {
                        return;
                    }
                }
            });
            t.setDaemon(true);
            t.start();
        }

        String url() {
            return "http://127.0.0.1:" + door.getLocalPort();
        }

        private void talk(Socket s) {
            try (Socket socket = s) {
                DataInputStream in = new DataInputStream(socket.getInputStream());
                OutputStream out = socket.getOutputStream();
                String key = null;
                for (String line = line(in); !line.isEmpty(); line = line(in)) {
                    if (line.toLowerCase(java.util.Locale.ROOT).startsWith("sec-websocket-key:")) key = line.substring(line.indexOf(':') + 1).trim();
                }
                byte[] sum = MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII));
                out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + Base64.encodeToString(sum, Base64.NO_WRAP) + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                out.flush();
                while (true) {
                    int op = in.readUnsignedByte() & 0x0F;
                    int len = in.readUnsignedByte() & 0x7F;
                    if (len == 126) len = in.readUnsignedShort();
                    else if (len == 127) len = (int) in.readLong();
                    byte[] mask = new byte[4];
                    in.readFully(mask);
                    byte[] data = new byte[len];
                    in.readFully(data);
                    for (int i = 0; i < len; i++) data[i] ^= mask[i % 4];
                    if (op == 8) {
                        events.add("closed");
                        return;
                    }
                    if (op != 1) continue;
                    JSONObject m = new JSONObject(new String(data, StandardCharsets.UTF_8));
                    String event = m.optString("event");
                    events.add(event);
                    if ("phx_join".equals(event)) {
                        if (refuse > 0) {
                            refuse--;
                            return;
                        }
                        Thread.sleep(joinDelay);
                        write(out, new JSONObject().put("topic", m.optString("topic")).put("event", "phx_reply").put("ref", m.optString("ref"))
                            .put("payload", new JSONObject().put("status", "ok").put("response", new JSONObject())).toString());
                        if (closing > 0) {
                            closing--;
                            Thread.sleep(300);
                            // 1012: service restart. The connection itself stays up, as it does on a phone.
                            out.write(new byte[] {(byte) 0x88, 2, 0x03, (byte) 0xF4});
                            out.flush();
                        }
                    } else if ("broadcast".equals(event)) {
                        broadcasts.add(m.getJSONObject("payload").getJSONObject("payload").optString("k"));
                    }
                }
            } catch (Exception e) {
                events.add("gone");
            }
        }

        private static String line(DataInputStream in) throws IOException {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            for (int c = in.read(); c != '\n'; c = in.read()) {
                if (c < 0) throw new IOException("end");
                if (c != '\r') b.write(c);
            }
            return b.toString("US-ASCII");
        }

        private static void write(OutputStream out, String text) throws IOException {
            byte[] d = text.getBytes(StandardCharsets.UTF_8);
            out.write(0x81);
            if (d.length < 126) out.write(d.length);
            else {
                out.write(126);
                out.write(d.length >> 8);
                out.write(d.length & 0xFF);
            }
            out.write(d);
            out.flush();
        }

        @Override
        public void close() throws IOException {
            door.close();
        }
    }

    private static JSONObject word(String k) {
        try {
            return new JSONObject().put("k", k).put("f", "me").put("u", "me");
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    /** Opens a channel, queues one word, hangs up after `wait` ms; what the page heard after the hangup. */
    private List<String> hangUp(Server server, long wait) throws Exception {
        List<String> heard = Collections.synchronizedList(new ArrayList<>());
        AtomicReference<RealtimeSignal> s = new AtomicReference<>();
        phone.runOnMainSync(() -> {
            s.set(new RealtimeSignal(server.url(), "test", "call-test", new RealtimeSignal.Listener() {
                @Override
                public void onMessage(JSONObject sig) {
                    heard.add("message");
                }

                @Override
                public void onJoined() {
                    heard.add("onJoined");
                }

                @Override
                public void onState(String state) {
                    heard.add(state);
                }
            }));
            s.get().connect();
            s.get().send(word("media"));
        });
        Thread.sleep(wait);
        phone.runOnMainSync(() -> {
            heard.clear();
            s.get().leave(word("hangup"));
        });
        return heard;
    }

    private static void waitFor(List<String> list, String what, long ms) throws InterruptedException {
        for (long t = 0; t < ms && !list.contains(what); t += 100) Thread.sleep(100);
    }

    @Test
    public void hangingUpIsHeardOnASlowNetwork() throws Exception {
        // The shrunk build keeps the store's rule: no unencrypted server, even inside the phone.
        assumeTrue(NetworkSecurityPolicy.getInstance().isCleartextTrafficPermitted("127.0.0.1"));
        // The channel needs 2.5 s to open, as on a weak 3G; the member hangs up after 300 ms.
        try (Server slow = new Server(2500, 0)) {
            List<String> heard = hangUp(slow, 300);
            waitFor(slow.broadcasts, "hangup", 8000);
            assertEquals("only the goodbye, once", Collections.singletonList("hangup"), slow.broadcasts);
            waitFor(slow.events, "phx_leave", 3000);
            assertTrue("then the channel closes: " + slow.events, slow.events.contains("phx_leave"));
            assertEquals("nothing more is heard on this phone", Collections.emptyList(), heard);
        }
        // The connection drops at the same moment: the goodbye goes with the next one.
        try (Server cut = new Server(0, 1)) {
            hangUp(cut, 100);
            waitFor(cut.broadcasts, "hangup", 8000);
            assertEquals("after a drop too", Collections.singletonList("hangup"), cut.broadcasts);
        }
        // An open channel: at once.
        try (Server quick = new Server(0, 0)) {
            hangUp(quick, 1500);
            waitFor(quick.broadcasts, "hangup", 1000);
            assertTrue("at once when the channel is open: " + quick.broadcasts, quick.broadcasts.contains("hangup"));
        }
        Log.i(TAG, "hanging up is heard on a slow network, after a drop, and at once on a good one");
    }

    /** Supabase restarts during a call: the next word goes with a new connection at once, not after a lost ping. */
    @Test
    public void aServerThatRestartsIsLeftAtOnce() throws Exception {
        assumeTrue(NetworkSecurityPolicy.getInstance().isCleartextTrafficPermitted("127.0.0.1"));
        try (Server server = new Server(0, 0)) {
            server.closing = 1;
            AtomicReference<RealtimeSignal> s = new AtomicReference<>();
            phone.runOnMainSync(() -> {
                s.set(new RealtimeSignal(server.url(), "test", "call-test", new RealtimeSignal.Listener() {
                    @Override public void onMessage(JSONObject sig) {}
                    @Override public void onJoined() {}
                    @Override public void onState(String state) {}
                }));
                s.get().connect();
            });
            Thread.sleep(1200);
            phone.runOnMainSync(() -> s.get().send(word("media")));
            waitFor(server.broadcasts, "media", 5000);
            assertEquals("heard within seconds: " + server.events, Collections.singletonList("media"), server.broadcasts);
            phone.runOnMainSync(() -> s.get().close());
        }
        Log.i(TAG, "a server that restarts during a call: signals go on over a new connection within seconds");
    }

    private boolean ringing(String callId) {
        for (StatusBarNotification n : app.getSystemService(NotificationManager.class).getActiveNotifications()) {
            if (n.getId() == CallNotifier.idFor(callId)) return true;
        }
        return false;
    }

    private static Map<String, String> ring(String callId) {
        Map<String, String> d = new HashMap<>();
        d.put("type", "call");
        d.put("call_id", callId);
        d.put("caller", "Test");
        d.put("title", "Test");
        d.put("url", "/messages");
        return d;
    }

    /** A busy emulator can take more than a second to put a notification up. */
    private boolean ringsSoon(String id) throws Exception {
        for (int i = 0; i < 100 && !ringing(id); i++) Thread.sleep(100);
        return ringing(id);
    }

    @Test
    public void aRingAfterTheEndStaysSilent() throws Exception {
        String id = UUID.randomUUID().toString();
        CallNotifier.ring(app, ring(id));
        assertTrue("it rings", ringsSoon(id));
        CallNotifier.over(app, id);
        Thread.sleep(700);
        assertFalse("the caller gave up: silent", ringing(id));
        // Google may deliver the caller's last ring after the end.
        CallNotifier.ring(app, ring(id));
        Thread.sleep(1000);
        assertFalse("a late ring of a call that is over", ringing(id));
        String next = UUID.randomUUID().toString();
        CallNotifier.ring(app, ring(next));
        assertTrue("the next call rings", ringsSoon(next));
        CallNotifier.over(app, next);
        Log.i(TAG, "a ring that arrives after the end stays silent, the next call rings");
    }
}
