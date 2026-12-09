package com.politiqueci.app;

import android.net.Uri;
import android.webkit.ValueCallback;
import android.webkit.WebView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;

import java.util.List;

/**
 * "Add a photo" opens Android's photo picker (the sheet of recent photos and albums that Google
 * Photos and Messages use), not the file browser. The picker needs no permission: the app only
 * ever sees the photos the member picked. Phones without it (very old ones without Google Play
 * services) and anything that is not purely photos or videos (a PDF for a document, the camera)
 * keep Capacitor's own chooser, untouched.
 */
final class MediaChrome extends BridgeWebChromeClient {

    /** The most photos one pick may return; the page keeps what its form allows. */
    private static final int MAX = 10;

    private final Bridge bridge;
    private final ActivityResultLauncher<PickVisualMediaRequest> one;
    private final ActivityResultLauncher<PickVisualMediaRequest> many;
    private ValueCallback<Uri[]> waiting;

    MediaChrome(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
        one = bridge.registerForActivityResult(new PickVisualMedia(), (uri) -> answer(uri == null ? null : new Uri[] { uri }));
        many = bridge.registerForActivityResult(new ActivityResultContracts.PickMultipleVisualMedia(MAX), (List<Uri> uris) -> answer(uris == null || uris.isEmpty() ? null : uris.toArray(new Uri[0])));
    }

    private void answer(Uri[] picked) {
        ValueCallback<Uri[]> callback = waiting;
        waiting = null;
        // Always answered, with null when nothing was picked: the web view opens no other chooser until then.
        if (callback != null) callback.onReceiveValue(picked);
    }

    @Override
    public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams params) {
        PickVisualMedia.VisualMediaType type = params.isCaptureEnabled() ? null : media(params.getAcceptTypes());
        if (type == null || waiting != null || !PickVisualMedia.isPhotoPickerAvailable(bridge.getContext())) {
            return super.onShowFileChooser(webView, filePathCallback, params);
        }
        try {
            waiting = filePathCallback;
            PickVisualMediaRequest request = new PickVisualMediaRequest.Builder().setMediaType(type).build();
            (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE ? many : one).launch(request);
            return true;
        } catch (Exception e) {
            waiting = null;
            return super.onShowFileChooser(webView, filePathCallback, params);
        }
    }

    /** Photos, videos or both when the page asks for nothing else; null for any other kind of file. */
    static PickVisualMedia.VisualMediaType media(String[] accept) {
        boolean image = false;
        boolean video = false;
        if (accept == null) return null;
        for (String entry : accept) {
            if (entry == null) continue;
            for (String raw : entry.split(",")) {
                String t = raw.trim().toLowerCase(java.util.Locale.ROOT);
                if (t.isEmpty()) continue;
                if (t.startsWith("image/")) image = true;
                else if (t.startsWith("video/")) video = true;
                else return null;
            }
        }
        if (image && video) return PickVisualMedia.ImageAndVideo.INSTANCE;
        if (image) return PickVisualMedia.ImageOnly.INSTANCE;
        if (video) return PickVisualMedia.VideoOnly.INSTANCE;
        return null;
    }
}
