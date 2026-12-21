package com.cocreate.apps;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import java.io.IOException;
import org.json.JSONException;

public final class MainActivity extends Activity {
    private WebView webView;
    private AppConfig config;
    private AssetClient assetClient;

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
        NativeDispatcher dispatcher = new NativeDispatcher(config);
        dispatcher.register(new NativeEvaluate(java.util.Collections.emptySet()));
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
        if (webView != null) {
            setContentView(new android.widget.FrameLayout(this));
            webView.stopLoading();
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
