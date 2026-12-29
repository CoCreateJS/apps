package com.cocreate.apps;

import android.content.res.AssetManager;
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashSet;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

final class AppConfig {
    final String appId;
    final String name;
    final String version;
    final String entry;
    final boolean remote;
    final Set<String> capabilities;
    final Set<String> nativeAuthorization;
    final Set<String> allowedOrigins;
    final Map<String, String> mimeTypes;
    private static final Pattern NATIVE_AUTHORIZATION_NAME = Pattern.compile(
            "[A-Za-z_$][A-Za-z0-9_$]*(?:\\.[A-Za-z_$][A-Za-z0-9_$]*)*(?:\\.[A-Za-z_$][A-Za-z0-9_$]*(?::[A-Za-z_$][A-Za-z0-9_$]*)*:)?");

    private AppConfig(JSONObject config) throws JSONException {
        appId = config.getString("appId");
        name = config.getString("name");
        version = config.getString("version");
        entry = config.getString("entry");
        if (config.getInt("protocolVersion") != 1) {
            throw new JSONException("Unsupported app protocol version");
        }
        capabilities = readSet(config.getJSONArray("capabilities"));
        for (String execute : capabilities) {
            if (!"apps.android".equals(execute) && !"apps.windows".equals(execute)
                    && !"apps.ios".equals(execute)) {
                throw new JSONException("Invalid platform execution destination: " + execute);
            }
        }
        nativeAuthorization = readNativeAuthorization(config);
        allowedOrigins = readSet(config.getJSONArray("allowedOrigins"));
        remote = entry.regionMatches(true, 0, "https://", 0, 8);
        if (remote) {
            String origin = httpsOrigin(entry);
            if (origin == null || !allowedOrigins.contains(origin)) {
                throw new JSONException("Remote entry requires an explicitly allowed HTTPS origin");
            }
        } else {
            for (String segment : entry.split("/", -1)) {
                if (segment.isEmpty() || ".".equals(segment) || "..".equals(segment)
                        || segment.indexOf('\\') >= 0 || segment.indexOf(0) >= 0
                        || segment.indexOf(':') >= 0) {
                    throw new JSONException("Invalid application entry");
                }
            }
        }
        mimeTypes = readMimeTypes(config.getJSONObject("mimeTypes"));
    }

    static AppConfig load(AssetManager assets) throws IOException, JSONException {
        try (InputStream input = assets.open("app.json");
                ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int length;
            while ((length = input.read(buffer)) != -1) {
                output.write(buffer, 0, length);
            }
            return new AppConfig(new JSONObject(new String(output.toByteArray(), StandardCharsets.UTF_8)));
        }
    }

    String entryUrl() {
        if (remote) return entry;
        return Uri.parse(AssetClient.ORIGIN).buildUpon().path("/" + entry).build().toString();
    }

    static String httpsOrigin(String url) {
        try {
            URI uri = new URI(url);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null
                    || uri.getRawUserInfo() != null || uri.getPort() > 65535) return null;
            int port = uri.getPort();
            return "https://" + uri.getHost().toLowerCase(Locale.ROOT)
                    + (port == -1 || port == 443 ? "" : ":" + port);
        } catch (URISyntaxException exception) {
            return null;
        }
    }

    private static Map<String, String> readMimeTypes(JSONObject object) throws JSONException {
        Map<String, String> values = new HashMap<>();
        Iterator<String> keys = object.keys();
        while (keys.hasNext()) {
            String extension = keys.next();
            Object value = object.get(extension);
            if (!extension.startsWith(".") || extension.length() < 2
                    || !(value instanceof String) || !((String) value).matches("[a-zA-Z0-9!#$&^_.+-]+/[a-zA-Z0-9!#$&^_.+-]+")) {
                throw new JSONException("Invalid MIME mapping: " + extension);
            }
            values.put(extension, (String) value);
        }
        return Collections.unmodifiableMap(values);
    }

    private static Set<String> readSet(JSONArray array) throws JSONException {
        Set<String> values = new HashSet<>();
        for (int i = 0; i < array.length(); i++) {
            Object value = array.get(i);
            if (!(value instanceof String) || ((String) value).isEmpty()) {
                throw new JSONException("Expected nonempty string in application configuration");
            }
            values.add((String) value);
        }
        return Collections.unmodifiableSet(values);
    }

    private static Set<String> readNativeAuthorization(JSONObject config) throws JSONException {
        if (!config.has("nativeAuthorization")) return Collections.emptySet();
        Object value = config.get("nativeAuthorization");
        if (!(value instanceof JSONArray)) {
            throw new JSONException("Native authorization must be an array");
        }
        Set<String> values = readSet((JSONArray) value);
        for (String entry : values) {
            if (!NATIVE_AUTHORIZATION_NAME.matcher(entry).matches()) {
                throw new JSONException("Invalid native authorization entry: " + entry);
            }
        }
        return values;
    }
}
