package com.cocreate.apps;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Locale;
import java.util.Map;
import java.util.Collections;

final class AssetClient extends WebViewClient {
    static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST;
    private final AssetManager assets;
    private final Map<String, String> mimeTypes;
    private final AppConfig config;

    AssetClient(AssetManager assets, AppConfig config) {
        this.assets = assets;
        this.config = config;
        this.mimeTypes = config.mimeTypes;
    }

    static boolean isAppOrigin(Uri uri) {
        return uri != null && "https".equalsIgnoreCase(uri.getScheme())
                && HOST.equalsIgnoreCase(uri.getHost())
                && uri.getUserInfo() == null
                && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    private boolean isAllowedNavigation(Uri uri) {
        if (isAppOrigin(uri)) return true;
        String origin = AppConfig.httpsOrigin(uri.toString());
        return origin != null && config.allowedOrigins.contains(origin);
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return !isAllowedNavigation(request.getUrl());
    }

    @Override
    public boolean shouldOverrideUrlLoading(WebView view, String url) {
        return !isAllowedNavigation(Uri.parse(url));
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!HOST.equalsIgnoreCase(uri.getHost())) {
            return null;
        }
        if (!isAppOrigin(uri) || !"GET".equals(request.getMethod())) {
            return error(403, "Forbidden");
        }

        String path = uri.getPath();
        if (path == null || !path.startsWith("/") || path.indexOf('\\') >= 0
                || path.indexOf(0) >= 0) {
            return error(400, "Bad Request");
        }
        path = path.substring(1);
        for (String segment : path.split("/", -1)) {
            if (segment.isEmpty() || ".".equals(segment) || "..".equals(segment)) {
                return error(404, "Not Found");
            }
        }

        int dot = path.lastIndexOf('.');
        String extension = dot > path.lastIndexOf('/') ? path.substring(dot).toLowerCase(Locale.ROOT) : "";
        String mime = mimeTypes.get(extension);
        if (mime == null) mime = "application/octet-stream";

        try {
            return new WebResourceResponse(mime, null, 200, "OK",
                    Collections.singletonMap("X-Content-Type-Options", "nosniff"),
                    assets.open(path, AssetManager.ACCESS_STREAMING));
        } catch (IOException exception) {
            return error(404, "Not Found");
        }
    }

    private static WebResourceResponse error(int status, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", status, reason,
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }
}
