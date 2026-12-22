package com.cocreate.apps;

import android.app.Activity;
import android.content.Intent;
import java.util.HashMap;
import java.util.Map;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import android.os.Looper;
import org.json.JSONException;

public final class MainActivity extends Activity {
    private WebView webView;
    private AppConfig config;
    private AssetClient assetClient;
    private ExecutorService executor;
    private final Map<Integer, ActivityResult> activityResults = new HashMap<>();
    private int nextRequestCode = 1;

    interface ActivityResult {
        void complete(int resultCode, Intent data);
    }

    public record Result(int resultCode, Intent data) {}

    public CompletableFuture<Result> launchForResult(Intent intent) {
        CompletableFuture<Result> future = new CompletableFuture<>();
        runOnUiThread(() -> {
            if (future.isDone()) return;
            try {
                launchForResult(intent, (resultCode, data) ->
                        future.complete(new Result(resultCode, data)));
            } catch (RuntimeException exception) {
                future.completeExceptionally(exception);
            }
        });
        return future;
    }

    void launchForResult(Intent intent, ActivityResult callback) {
        if (Looper.myLooper() != Looper.getMainLooper())
            throw new IllegalStateException("Activity launch requires the main thread");
        if (isFinishing() || isDestroyed())
            throw new IllegalStateException("Activity is unavailable");
        if (callback == null) throw new IllegalArgumentException("Missing result callback");
        if (nextRequestCode > 0xffff) throw new IllegalStateException("Activity request codes exhausted");
        int requestCode = nextRequestCode++;
        activityResults.put(requestCode, callback);
        try {
            startActivityForResult(intent, requestCode);
        } catch (RuntimeException exception) {
            activityResults.remove(requestCode);
            throw exception;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        ActivityResult callback = activityResults.remove(requestCode);
        if (callback != null) callback.complete(resultCode, data);
    }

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
