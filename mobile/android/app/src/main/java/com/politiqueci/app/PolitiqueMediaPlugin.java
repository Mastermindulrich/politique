package com.politiqueci.app;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.graphics.Matrix;
import android.media.AudioManager;
import android.media.AudioRecordingConfiguration;
import android.media.ExifInterface;
import android.media.MediaRecorder;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.database.Cursor;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * The phone's own media tools for the site (window.Capacitor plugin "PolitiqueMedia",
 * lib/native-media.ts), the Android side of PolitiqueMediaPlugin.swift, same contract.
 *
 * pickMedia opens Android's photo picker and sizes photos down on the phone (standard 2048 px,
 * HD 4096 px, as WhatsApp does), sampled while decoding so a 50-megapixel photo never sits whole
 * in memory, turned the right way up, without its hidden data (GPS position, camera). readFile
 * hands prepared files to the page in slices. saveToPhotos, share (the web view has no
 * navigator.share on Android), playVideo (Media3, full screen, picture in picture) and voice notes
 * with MediaRecorder (AAC), which keep recording with the screen off or behind another app thanks
 * to RecordService (a "microphone" foreground service; without it Android hands a background app
 * only silence).
 */
@CapacitorPlugin(
    name = "PolitiqueMedia",
    permissions = {
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
        @Permission(alias = "storage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }),
    }
)
public class PolitiqueMediaPlugin extends Plugin {
    static final int VERSION = 1;
    private static final int CHUNK = 2 * 1024 * 1024;

    private final Map<String, File> files = new HashMap<>();
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private OkHttpClient http;

    private MediaRecorder recorder;
    private File recordFile;
    private String recordId;
    private final List<Float> samples = new ArrayList<>();
    private long recordedBefore = 0;
    /** The choice being prepared: another one, or stopPreparing, ends the work on the one before. */
    private final AtomicInteger choice = new AtomicInteger();
    private long runStarted = 0;
    private final Runnable levelTick = this::level;
    /** Hears Android silence our microphone (AudioManager.AudioRecordingCallback, Android 10+). */
    private Object silenceWatch;

    private File folder() {
        File dir = new File(getContext().getCacheDir(), "politique-media");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    /** Emptied once per launch of the app (see load). */
    private static boolean emptied = false;

    @Override
    public void load() {
        // A fresh start: last launch's prepared files are of no use any more. Once per process only:
        // a conversation's bubble is a second page of the same app, and opening one while the app
        // recorded a voice note or held picked photos used to erase them.
        if (emptied) return;
        emptied = true;
        File[] old = folder().listFiles();
        if (old != null) for (File f : old) f.delete();
    }

    private synchronized void remember(String id, File f) { files.put(id, f); }
    private synchronized File fileOf(String id) { return files.get(id); }
    private synchronized File forget(String id) { return files.remove(id); }

    private OkHttpClient http() {
        if (http == null) http = new OkHttpClient();
        return http;
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject out = new JSObject();
        out.put("version", VERSION);
        out.put("platform", "android");
        call.resolve(out);
    }

    // ---- picking

    @PluginMethod
    public void pickMedia(PluginCall call) {
        int limit = Math.max(1, Math.min(call.getInt("limit", 1), 30));
        boolean videos = call.getBoolean("videos", false);
        Context ctx = getContext();
        Intent intent;
        if (ActivityResultContracts.PickVisualMedia.isPhotoPickerAvailable(ctx)) {
            ActivityResultContracts.PickVisualMedia.VisualMediaType type = videos
                ? ActivityResultContracts.PickVisualMedia.ImageAndVideo.INSTANCE
                : ActivityResultContracts.PickVisualMedia.ImageOnly.INSTANCE;
            PickVisualMediaRequest request = new PickVisualMediaRequest.Builder().setMediaType(type).build();
            intent = limit > 1
                ? new ActivityResultContracts.PickMultipleVisualMedia(limit).createIntent(ctx, request)
                : new ActivityResultContracts.PickVisualMedia().createIntent(ctx, request);
        } else {
            intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.setType(videos ? "*/*" : "image/*");
            if (videos) intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "image/*", "video/*" });
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, limit > 1);
        }
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        List<Uri> uris = new ArrayList<>();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
            else if (data.getData() != null) uris.add(data.getData());
        }
        int limit = Math.max(1, Math.min(call.getInt("limit", 1), 30));
        int edge = call.getBoolean("hd", false) ? 4096 : 2048;
        // The page's own limits (lib/native-media.ts), 0 when it gives none.
        long maxVideo = call.getData().optLong("maxVideo", 0);
        long maxImage = call.getData().optLong("maxImage", 0);
        List<Uri> chosen = uris.subList(0, Math.min(uris.size(), limit));
        int mine = choice.incrementAndGet();
        BooleanSupplier dropped = () -> choice.get() != mine;
        work.execute(() -> {
            JSArray list = new JSArray();
            int tooLarge = 0;
            for (Uri uri : chosen) {
                if (dropped.getAsBoolean()) break;
                try {
                    JSObject item = prepare(uri, edge, maxVideo, maxImage, dropped);
                    if (item != null) list.put(item);
                } catch (TooLarge t) {
                    tooLarge++;
                } catch (Throwable t) {
                    android.util.Log.w("PolitiqueMedia", "prepare failed", t);
                }
            }
            JSObject out = new JSObject();
            if (dropped.getAsBoolean()) {
                // Nobody will read them.
                for (int i = 0; i < list.length(); i++) {
                    File f = forget(list.optJSONObject(i).optString("id"));
                    if (f != null) f.delete();
                }
                out.put("files", new JSArray());
                out.put("stopped", true);
                call.resolve(out);
                return;
            }
            out.put("files", list);
            out.put("failed", chosen.size() - list.length() - tooLarge);
            out.put("tooLarge", tooLarge);
            call.resolve(out);
        });
    }

    /** Larger than the page accepts. */
    static final class TooLarge extends java.io.IOException {}

    /**
     * Copies to a file, or leaves none: a phone whose storage fills up halfway does not keep half a
     * video. Stops as soon as the copy passes `max` bytes (0: no limit).
     */
    static void copy(InputStream in, File out, long max) throws java.io.IOException {
        boolean whole = false;
        try (OutputStream os = new FileOutputStream(out)) {
            byte[] buf = new byte[256 * 1024];
            long total = 0;
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (max > 0 && total > max) throw new TooLarge();
                os.write(buf, 0, n);
            }
            whole = true;
        } finally {
            if (!whole) out.delete();
        }
    }

    /** The size the sharing app announces, 0 when it does not say. */
    private long announced(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.SIZE }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getLong(0);
        } catch (Exception ignored) {}
        return 0;
    }

    private JSObject prepare(Uri uri, int edge, long maxVideo, long maxImage, BooleanSupplier dropped) throws Exception {
        ContentResolver cr = getContext().getContentResolver();
        String mime = cr.getType(uri);
        if (mime == null) mime = "";
        String name = displayName(uri);
        if (mime.startsWith("video/")) {
            JSObject light = lighten(uri, name, maxVideo, dropped);
            if (light != null || dropped.getAsBoolean()) return light;
            // The phone could not work on it: it goes as it is. One the page would refuse is not copied.
            if (maxVideo > 0 && announced(uri) > maxVideo) throw new TooLarge();
            String ext = mime.contains("webm") ? "webm" : mime.contains("3gpp") ? "3gp" : "mp4";
            String id = UUID.randomUUID().toString();
            File out = new File(folder(), id + "." + ext);
            try (InputStream in = cr.openInputStream(uri)) {
                if (in == null) return null;
                copy(in, out, maxVideo);
            }
            remember(id, out);
            JSObject o = new JSObject();
            o.put("id", id);
            o.put("mime", mime.contains("webm") ? "video/webm" : mime.contains("3gpp") ? "video/3gpp" : "video/mp4");
            o.put("name", name != null ? name : "video." + ext);
            o.put("size", out.length());
            o.put("kind", "video");
            return o;
        }
        if (mime.equals("image/gif")) {
            // A GIF keeps its animation: copied, not redrawn.
            String id = UUID.randomUUID().toString();
            File out = new File(folder(), id + ".gif");
            try (InputStream in = cr.openInputStream(uri)) {
                if (in == null) return null;
                copy(in, out, maxImage);
            }
            remember(id, out);
            JSObject o = new JSObject();
            o.put("id", id);
            o.put("mime", "image/gif");
            o.put("name", name != null ? name : "image.gif");
            o.put("size", out.length());
            o.put("kind", "image");
            return o;
        }
        Bitmap bmp = decode(uri, edge);
        if (bmp == null) return null;
        String id = UUID.randomUUID().toString();
        File out = new File(folder(), id + ".jpg");
        String written = null;
        try (OutputStream os = new FileOutputStream(out)) {
            written = Shared.writePhoto(bmp, os);
        } finally {
            if (written == null) out.delete();
        }
        if (written == null) return null;
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("mime", written);
        String base = name != null ? name.replaceAll("\\.[A-Za-z0-9]{2,5}$", "") : "photo";
        o.put("name", base.replaceAll("[\\\\/]", "_") + (written.endsWith("webp") ? ".webp" : ".jpg"));
        o.put("size", out.length());
        o.put("width", bmp.getWidth());
        o.put("height", bmp.getHeight());
        o.put("kind", "image");
        bmp.recycle();
        remember(id, out);
        return o;
    }

    /** The video as VideoRules wants it, null when the original is the one to send. */
    private JSObject lighten(Uri uri, String name, long max, BooleanSupplier dropped) throws TooLarge {
        VideoLight.Facts facts = VideoLight.look(getContext(), uri);
        if (facts.bytes <= 0) facts.bytes = announced(uri);
        VideoRules rules = VideoRules.of(facts.bytes, facts.durationMs, facts.width, facts.height, facts.plain, max);
        if (rules.action == VideoRules.TOO_LARGE) throw new TooLarge();
        if (rules.action == VideoRules.COPY) return null;
        String id = UUID.randomUUID().toString();
        File out = new File(folder(), id + ".mp4");
        preparing(0);
        boolean made = VideoLight.make(getContext(), uri, facts, rules, out, new VideoLight.Watch() {
            @Override public void percent(int percent) { preparing(percent); }
            @Override public boolean stopped() { return dropped.getAsBoolean(); }
        });
        if (!made || dropped.getAsBoolean() || !rules.keep(out.length(), facts.bytes, max)) {
            out.delete();
            return null;
        }
        remember(id, out);
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("mime", "video/mp4");
        o.put("name", (name != null ? name.replaceAll("\\.[A-Za-z0-9]{2,5}$", "").replaceAll("[\\\\/]", "_") : "video") + ".mp4");
        o.put("size", out.length());
        o.put("duration", facts.durationMs / 1000.0);
        o.put("kind", "video");
        return o;
    }

    /** How far the current video is, for the page ("preparing", lib/native-media.ts). */
    private void preparing(int percent) {
        JSObject o = new JSObject();
        o.put("percent", percent);
        notifyListeners("preparing", o);
    }

    /** The member no longer wants the videos being prepared: pickMedia then answers with none. */
    @PluginMethod
    public void stopPreparing(PluginCall call) {
        choice.incrementAndGet();
        call.resolve();
    }

    /** The photo at no more than `edge` pixels on its longest side, the right way up. */
    private Bitmap decode(Uri uri, int edge) throws Exception {
        ContentResolver cr = getContext().getContentResolver();
        if (Build.VERSION.SDK_INT >= 28) {
            ImageDecoder.Source src = ImageDecoder.createSource(cr, uri);
            return ImageDecoder.decodeBitmap(src, (decoder, info, s) -> {
                int w = info.getSize().getWidth(), h = info.getSize().getHeight();
                float scale = Math.min(1f, edge / (float) Math.max(w, h));
                if (scale < 1f) decoder.setTargetSize(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            });
        }
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream in = cr.openInputStream(uri)) { BitmapFactory.decodeStream(in, null, bounds); }
        int sample = 1;
        while (Math.max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= edge) sample *= 2;
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = sample;
        Bitmap bmp;
        try (InputStream in = cr.openInputStream(uri)) { bmp = BitmapFactory.decodeStream(in, null, opts); }
        if (bmp == null) return null;
        int rotate = 0;
        try (InputStream in = cr.openInputStream(uri)) {
            if (in != null) {
                int o = new ExifInterface(in).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
                rotate = o == ExifInterface.ORIENTATION_ROTATE_90 ? 90 : o == ExifInterface.ORIENTATION_ROTATE_180 ? 180 : o == ExifInterface.ORIENTATION_ROTATE_270 ? 270 : 0;
            }
        } catch (Exception ignored) {}
        float scale = Math.min(1f, edge / (float) Math.max(bmp.getWidth(), bmp.getHeight()));
        if (rotate == 0 && scale >= 1f) return bmp;
        Matrix m = new Matrix();
        if (scale < 1f) m.postScale(scale, scale);
        if (rotate != 0) m.postRotate(rotate);
        Bitmap out = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
        if (out != bmp) bmp.recycle();
        return out;
    }

    private String displayName(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) return c.getString(0);
        } catch (Exception ignored) {}
        return null;
    }

    // ---- handing files to the page

    @PluginMethod
    public void readFile(PluginCall call) {
        String id = call.getString("id");
        File f = id == null ? null : fileOf(id);
        if (f == null || !f.exists()) {
            call.reject("unknown file");
            return;
        }
        long offset = Math.max(0, call.getInt("offset", 0));
        work.execute(() -> {
            try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
                long total = raf.length();
                raf.seek(Math.min(offset, total));
                int len = (int) Math.min(CHUNK, Math.max(0, total - offset));
                byte[] buf = new byte[len];
                raf.readFully(buf);
                JSObject out = new JSObject();
                out.put("data", Base64.encodeToString(buf, Base64.NO_WRAP));
                out.put("next", offset + len);
                out.put("total", total);
                out.put("done", offset + len >= total);
                call.resolve(out);
            } catch (Exception e) {
                call.reject("unreadable");
            }
        });
    }

    @PluginMethod
    public void dropFile(PluginCall call) {
        String id = call.getString("id");
        File f = id == null ? null : forget(id);
        if (f != null) f.delete();
        call.resolve();
    }

    /** The file behind `url` (https) or `data` (base64), in the cache folder. Off the main thread. */
    private File localCopy(PluginCall call) throws Exception {
        String mime = call.getString("mime", "");
        String ext = mime.contains("png") ? "png" : mime.startsWith("video") ? "mp4" : mime.contains("gif") ? "gif" : "jpg";
        String name = call.getString("name", "");
        // The page's name is only a file name: no folders, and never ".." or a hidden file.
        name = name == null ? "" : name.replaceAll("[\\\\/]", "_").replaceFirst("^\\.+", "");
        if (name.length() > 120) name = name.substring(name.length() - 120);
        File out = new File(folder(), name.contains(".") ? name : UUID.randomUUID() + "." + ext);
        String data = call.getString("data");
        if (data != null) {
            try (OutputStream os = new FileOutputStream(out)) { os.write(Base64.decode(data, Base64.DEFAULT)); }
            return out;
        }
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) return null;
        try (Response r = http().newCall(new Request.Builder().url(url).build()).execute()) {
            if (!r.isSuccessful() || r.body() == null) return null;
            try (InputStream in = r.body().byteStream()) {
                copy(in, out, 0);
            }
        }
        return out;
    }

    @PluginMethod
    public void saveToPhotos(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29 && getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "storageAnswered");
            return;
        }
        doSave(call);
    }

    @PermissionCallback
    private void storageAnswered(PluginCall call) {
        if (getPermissionState("storage") != PermissionState.GRANTED) {
            JSObject out = new JSObject();
            out.put("saved", false);
            out.put("reason", "denied");
            call.resolve(out);
            return;
        }
        doSave(call);
    }

    private void doSave(PluginCall call) {
        work.execute(() -> {
            JSObject out = new JSObject();
            File f = null;
            Uri item = null;
            boolean written = false;
            try {
                f = localCopy(call);
                if (f == null) {
                    out.put("saved", false);
                    out.put("reason", "download");
                    call.resolve(out);
                    return;
                }
                boolean video = call.getString("mime", "").startsWith("video") || f.getName().endsWith(".mp4");
                String mime = video ? "video/mp4" : f.getName().endsWith(".png") ? "image/png" : f.getName().endsWith(".gif") ? "image/gif" : f.getName().endsWith(".webp") ? "image/webp" : "image/jpeg";
                ContentResolver cr = getContext().getContentResolver();
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, f.getName());
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                Uri collection;
                if (Build.VERSION.SDK_INT >= 29) {
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH, (video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES) + "/POLITIQUE");
                    v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                    collection = video ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY) : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES), "POLITIQUE");
                    dir.mkdirs();
                    v.put(MediaStore.MediaColumns.DATA, new File(dir, f.getName()).getAbsolutePath());
                    collection = video ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                }
                item = cr.insert(collection, v);
                if (item == null) throw new IllegalStateException("insert");
                try (OutputStream os = cr.openOutputStream(item); InputStream in = new java.io.FileInputStream(f)) {
                    byte[] buf = new byte[256 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                }
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    cr.update(item, done, null, null);
                }
                written = true;
                out.put("saved", true);
            } catch (Exception e) {
                out.put("saved", false);
                out.put("reason", "write");
            } finally {
                // Memory full halfway: no half photo stays behind in the gallery.
                if (!written && item != null) {
                    try {
                        getContext().getContentResolver().delete(item, null, null);
                    } catch (Exception ignored) {
                        // Android clears unfinished entries itself after a week.
                    }
                }
                if (f != null) f.delete();
            }
            call.resolve(out);
        });
    }

    @PluginMethod
    public void share(PluginCall call) {
        String text = call.getString("text");
        String link = call.getString("link");
        String title = call.getString("title");
        boolean withFile = call.getString("url") != null || call.getString("data") != null;
        work.execute(() -> {
            try {
                Intent send = new Intent(Intent.ACTION_SEND);
                String body = text == null ? link : link == null ? text : text + "\n" + link;
                if (withFile) {
                    File f = localCopy(call);
                    if (f == null) throw new IllegalStateException("download");
                    Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
                    send.setType(call.getString("mime", "image/jpeg"));
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.setClipData(ClipData.newRawUri("", uri));
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } else {
                    send.setType("text/plain");
                }
                if (body != null) send.putExtra(Intent.EXTRA_TEXT, body);
                if (title != null) send.putExtra(Intent.EXTRA_TITLE, title);
                Intent chooser = Intent.createChooser(send, title);
                main.post(() -> {
                    try {
                        getActivity().startActivity(chooser);
                        JSObject out = new JSObject();
                        out.put("shared", true);
                        call.resolve(out);
                    } catch (Exception e) {
                        call.reject("no app");
                    }
                });
            } catch (Exception e) {
                call.reject("share failed");
            }
        });
    }

    @PluginMethod
    public void playVideo(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) {
            call.reject("bad url");
            return;
        }
        Intent i = new Intent(getContext(), VideoActivity.class);
        i.putExtra("url", url);
        i.putExtra("time", (long) (call.getDouble("time", 0d) * 1000));
        getActivity().startActivity(i);
        call.resolve();
    }

    // ---- voice notes

    @PluginMethod
    public void recordStart(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "micAnswered");
            return;
        }
        startRecorder(call);
    }

    @PermissionCallback
    private void micAnswered(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) call.reject("denied");
        else startRecorder(call);
    }

    private void startRecorder(PluginCall call) {
        main.post(() -> {
            stopRecorder(false);
            String id = UUID.randomUUID().toString();
            File out = new File(folder(), id + ".m4a");
            MediaRecorder r = Build.VERSION.SDK_INT >= 31 ? new MediaRecorder(getContext()) : new MediaRecorder();
            try {
                r.setAudioSource(MediaRecorder.AudioSource.MIC);
                r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
                r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                r.setAudioChannels(1);
                r.setAudioSamplingRate(44100);
                r.setAudioEncodingBitRate(64000);
                r.setOutputFile(out.getAbsolutePath());
                r.prepare();
                r.start();
            } catch (Exception e) {
                r.release();
                call.reject("unsupported");
                return;
            }
            recorder = r;
            // Started now, while the member is on screen (Android refuses it from the background).
            RecordService.start(getContext());
            watchSilence(r);
            recordFile = out;
            recordId = id;
            remember(id, out);
            samples.clear();
            recordedBefore = 0;
            runStarted = System.currentTimeMillis();
            main.postDelayed(levelTick, 80);
            JSObject o = new JSObject();
            o.put("id", id);
            call.resolve(o);
        });
    }

    /**
     * A phone call takes the microphone: Android keeps our recording going but fills it with silence.
     * What was said is kept, the clock stops, and the page shows the note as paused, ready to go on or
     * be sent. (Before Android 10 there is no way to know.)
     */
    private void watchSilence(MediaRecorder r) {
        silenceWatch = null;
        if (Build.VERSION.SDK_INT < 29) return;
        AudioManager.AudioRecordingCallback cb = new AudioManager.AudioRecordingCallback() {
            @Override
            public void onRecordingConfigChanged(List<AudioRecordingConfiguration> configs) {
                if (recorder != r || runStarted == 0) return;
                for (AudioRecordingConfiguration c : configs) {
                    if (c.isClientSilenced()) {
                        pauseRecorder();
                        JSObject o = new JSObject();
                        o.put("seconds", elapsed());
                        notifyListeners("paused", o);
                        return;
                    }
                }
            }
        };
        try {
            r.registerAudioRecordingCallback(getContext().getMainExecutor(), cb);
            silenceWatch = cb;
        } catch (RuntimeException ignored) {
            // The note records as before, only without this pause.
        }
    }

    private void pauseRecorder() {
        if (recorder == null || runStarted == 0) return;
        try { recorder.pause(); } catch (Exception ignored) {}
        recordedBefore += System.currentTimeMillis() - runStarted;
        runStarted = 0;
    }

    private double elapsed() {
        return (recordedBefore + (runStarted > 0 ? System.currentTimeMillis() - runStarted : 0)) / 1000.0;
    }

    private void level() {
        if (recorder == null) return;
        if (runStarted > 0) {
            float amp = 0;
            try { amp = recorder.getMaxAmplitude() / 32767f; } catch (Exception ignored) {}
            samples.add(amp);
            float loud = (float) Math.min(1, Math.pow(amp, 0.6) * 1.3);
            JSObject o = new JSObject();
            o.put("value", loud);
            o.put("seconds", elapsed());
            notifyListeners("level", o);
            if (elapsed() >= 300) {
                finishRecording(null);
                return;
            }
        }
        main.postDelayed(levelTick, 80);
    }

    @PluginMethod
    public void recordPause(PluginCall call) {
        main.post(() -> {
            pauseRecorder();
            JSObject o = new JSObject();
            o.put("seconds", elapsed());
            call.resolve(o);
        });
    }

    @PluginMethod
    public void recordResume(PluginCall call) {
        main.post(() -> {
            if (recorder != null && runStarted == 0) {
                try {
                    recorder.resume();
                    runStarted = System.currentTimeMillis();
                } catch (Exception ignored) {}
            }
            JSObject o = new JSObject();
            o.put("recording", runStarted > 0);
            call.resolve(o);
        });
    }

    @PluginMethod
    public void recordStop(PluginCall call) {
        main.post(() -> finishRecording(call));
    }

    @PluginMethod
    public void recordCancel(PluginCall call) {
        main.post(() -> {
            stopRecorder(false);
            call.resolve();
        });
    }

    private void finishRecording(PluginCall call) {
        if (recorder == null || recordFile == null) {
            if (call != null) call.resolve(new JSObject());
            return;
        }
        double duration = elapsed();
        String id = recordId;
        File f = recordFile;
        JSArray peaks = bars(samples, 48);
        stopRecorder(true);
        JSObject note = new JSObject();
        note.put("id", id);
        note.put("mime", "audio/mp4");
        note.put("duration", duration);
        note.put("peaks", peaks);
        note.put("size", f.length());
        if (call != null) call.resolve(note);
        else notifyListeners("limit", note);
    }

    private void stopRecorder(boolean keep) {
        main.removeCallbacks(levelTick);
        if (recorder != null) {
            if (Build.VERSION.SDK_INT >= 29 && silenceWatch != null) {
                try { recorder.unregisterAudioRecordingCallback((AudioManager.AudioRecordingCallback) silenceWatch); } catch (RuntimeException ignored) {}
            }
            silenceWatch = null;
            try { recorder.stop(); } catch (Exception ignored) {}
            recorder.release();
            RecordService.stop(getContext());
        }
        if (!keep && recordFile != null) {
            recordFile.delete();
            if (recordId != null) forget(recordId);
        }
        recorder = null;
        recordFile = null;
        recordId = null;
        runStarted = 0;
    }

    private static JSArray bars(List<Float> s, int n) {
        JSArray out = new JSArray();
        if (s.isEmpty()) {
            for (int i = 0; i < n; i++) out.put(8);
            return out;
        }
        float[] v = new float[n];
        float top = 0.01f;
        for (int i = 0; i < n; i++) {
            int a = (i * s.size()) / n, b = Math.max(a + 1, ((i + 1) * s.size()) / n);
            float m = 0;
            for (int j = a; j < Math.min(b, s.size()); j++) m = Math.max(m, s.get(j));
            v[i] = m;
            top = Math.max(top, m);
        }
        for (int i = 0; i < n; i++) out.put(Math.max(8, Math.min(100, Math.round(v[i] / top * 100))));
        return out;
    }

    @Override
    protected void handleOnDestroy() {
        stopRecorder(false);
        // The page that asked is gone: a long video still being made light would only use the battery.
        choice.incrementAndGet();
        work.shutdown();
    }
}
