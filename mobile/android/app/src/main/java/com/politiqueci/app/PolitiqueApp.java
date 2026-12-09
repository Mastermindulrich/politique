package com.politiqueci.app;

import android.app.Application;

/**
 * The first code of the app to run, before any screen. It does one thing: when the process is
 * being created to show the app, the web view's engine starts loading at once (Start.early).
 */
public class PolitiqueApp extends Application {

    @Override
    public void onCreate() {
        super.onCreate();
        Start.early(this);
    }
}
