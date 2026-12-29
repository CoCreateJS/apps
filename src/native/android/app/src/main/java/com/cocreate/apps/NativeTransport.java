package com.cocreate.apps;

import android.net.Uri;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.Set;

final class NativeTransport {
    interface Receiver {
        void receive(String message, WebMessagePort reply);
        default void close(WebMessagePort reply) {}
    }

    private WebMessagePort port;
    private final AppConfig config;
    private final Receiver receiver;

    NativeTransport(AppConfig config, Receiver receiver) {
        this.config = config;
        this.receiver = receiver;
    }

    void connect(WebView view, String url, Set<String> capabilities) throws JSONException {
        close();
        String origin = AppConfig.httpsOrigin(url);
        if (origin == null || (!AssetClient.ORIGIN.equals(origin)
                && !config.allowedOrigins.contains(origin))) return;

        JSONArray supported = new JSONArray();
        for (String capability : capabilities) {
            if (config.capabilities.contains(capability)) supported.put(capability);
        }
        JSONObject handshake = new JSONObject();
        handshake.put("protocolVersion", 1);
        handshake.put("capabilities", supported);

        WebMessagePort[] channel = view.createWebMessageChannel();
        WebMessagePort local = channel[0];
        port = local;
        try {
            local.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                @Override
                public void onMessage(WebMessagePort source, WebMessage message) {
                    if (port == local && source == local && message.getData() != null) {
                        receiver.receive(message.getData(), local);
                    }
                }
            });
            view.postWebMessage(new WebMessage(handshake.toString(),
                    new WebMessagePort[] { channel[1] }), Uri.parse(origin));
        } catch (RuntimeException exception) {
            close();
            try { channel[1].close(); } catch (RuntimeException ignored) {}
            throw exception;
        }
    }

    void close() {
        WebMessagePort previous = port;
        port = null;
        if (previous != null) {
            try {
                receiver.close(previous);
            } finally {
                previous.close();
            }
        }
    }
}
