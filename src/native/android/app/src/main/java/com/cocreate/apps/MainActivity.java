package com.cocreate.apps;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import android.os.Looper;
import org.json.JSONException;

public final class MainActivity extends Activity {
    private WebView webView;
    private AppConfig config;
    private AssetClient assetClient;
    private ExecutorService executor;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        try {
            config = AppConfig.load(getAssets());
        } catch (IOException | JSONException exception) {
            throw new IllegalStateException("Unable to load prepared application configuration", exception);
        }

        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        assetClient = new AssetClient(getAssets(), config);
        executor = Executors.newCachedThreadPool();
        NativeDispatcher dispatcher = new NativeDispatcher(config, this, executor);
        dispatcher.register(new NativeEvaluate(config.nativeAuthorization, executor,
                Looper.getMainLooper().getThread(), this::runOnUiThread));
        NativeTransport transport = new NativeTransport(config, new NativeRequests(dispatcher));
        assetClient.setTransport(transport, dispatcher.capabilities());
        webView.setWebViewClient(assetClient);
        setContentView(webView);
        webView.loadUrl(config.entryUrl());
    }

    @Override
    protected void onDestroy() {
        if (assetClient != null) {
            assetClient.closeTransport();
            assetClient = null;
        }
        if (executor != null) {
            executor.shutdownNow();
            executor = null;
        }
        if (webView != null) {
            setContentView(new android.widget.FrameLayout(this));
            webView.stopLoading();
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
