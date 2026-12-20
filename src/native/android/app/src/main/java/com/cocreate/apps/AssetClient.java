package com.cocreate.apps;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URLConnection;
import java.util.Collections;

final class AssetClient extends WebViewClient {
    static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST;
    private final AssetManager assets;

    AssetClient(AssetManager assets) {
        this.assets = assets;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        if (!HOST.equalsIgnoreCase(uri.getHost())) {
            return null;
        }
        if (!"https".equals(uri.getScheme()) || (uri.getPort() != -1 && uri.getPort() != 443)
                || !"GET".equals(request.getMethod())) {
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

        String mime = URLConnection.guessContentTypeFromName(path);
        if (path.endsWith(".js") || path.endsWith(".mjs")) mime = "text/javascript";
        else if (path.endsWith(".css")) mime = "text/css";
        else if (path.endsWith(".json")) mime = "application/json";
        else if (path.endsWith(".wasm")) mime = "application/wasm";
        else if (path.endsWith(".svg")) mime = "image/svg+xml";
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
