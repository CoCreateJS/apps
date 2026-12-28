package com.cocreate.apps;

import android.app.Activity;
import android.content.Context;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Future;
import java.util.concurrent.ExecutorService;

final class NativeDispatcher {
    private static final String EXECUTE = "apps.android";
    private static final String INVALID_REQUEST = "INVALID_REQUEST";
    private static final String UNSUPPORTED_PLATFORM = "UNSUPPORTED_PLATFORM";
    private static final String CAPABILITY_DENIED = "CAPABILITY_DENIED";

    interface Completion {
        void resolve(Object result);
        void reject(String name, String message, String code);
    }

    private final AppConfig config;
    private final Activity activity;
    private final Context context;
    private NativeEvaluate evaluator;
    private final ExecutorService executor;

    NativeDispatcher(AppConfig config, Activity activity, ExecutorService executor) {
        this.executor = executor;
        this.config = config;
        this.activity = activity;
        this.context = activity.getApplicationContext();
    }

    void register(NativeEvaluate evaluator) {
        if (evaluator == null || this.evaluator != null) {
            throw new IllegalArgumentException("Invalid or duplicate Android evaluator");
        }
        this.evaluator = evaluator;
    }

    Set<String> capabilities() {
        return evaluator != null && config.capabilities.contains(EXECUTE)
                ? Collections.singleton(EXECUTE) : Collections.emptySet();
    }

    Runnable execute(JSONObject request, Completion completion) {
        Object executeValue = request.opt("execute");
        String route = executeValue instanceof String ? (String) executeValue : "";
        boolean hasPayload = switch (route) {
            case "apps.android" -> request.has("android");
            case "apps.ios" -> request.has("ios");
            case "apps.windows" -> request.has("windows");
            default -> false;
        };
        String error = requestError(executeValue, request.opt("uuid"), request.opt("response"),
                request.has("clientId"), request.opt("clientId"),
                request.has("frameId"), request.opt("frameId"), hasPayload,
                config.capabilities.contains(EXECUTE));
        if (error != null) {
            if (UNSUPPORTED_PLATFORM.equals(error)) {
                completion.reject("NotSupportedError", "Android execution is unavailable", error);
            } else if (CAPABILITY_DENIED.equals(error)) {
                completion.reject("NotAllowedError", "Android execution is not authorized", error);
            } else {
                completion.reject("TypeError", "Invalid native request envelope", INVALID_REQUEST);
            }
            return () -> {};
        }
        if (evaluator == null) {
            completion.reject("NotSupportedError", "Android evaluator is unavailable", "UNSUPPORTED_PLATFORM");
            return () -> {};
        }
        NativeEvaluate.Tasks tasks = new NativeEvaluate.Tasks();
        try {
            Future<?> task = executor.submit(() -> {
                try {
                    Object decodedAst = decode(request.opt("android"));
                    Map<String, Object> bindings = new HashMap<>();
                    bindings.put("activity", activity);
                    bindings.put("context", context);
                    Object result = evaluator.evaluate(decodedAst, bindings, tasks);
                    completion.resolve(result);
                } catch (Exception exception) {
                    completion.reject("Error", "Native execution failed", "NATIVE_ERROR");
                }
            });
            return () -> {
                tasks.cancel();
                task.cancel(true);
            };
        } catch (RuntimeException exception) {
            completion.reject("Error", "Native execution failed", "NATIVE_ERROR");
            return () -> {};
        }
    }

    static String requestError(Object execute, Object uuid, Object response,
            boolean hasClientId, Object clientId, boolean hasFrameId, Object frameId,
            boolean hasPlatformPayload, boolean androidEnabled) {
        if (!(execute instanceof String)) return INVALID_REQUEST;
        String route = (String) execute;
        if (!EXECUTE.equals(route) && !"apps.ios".equals(route) && !"apps.windows".equals(route))
            return INVALID_REQUEST;
        if (Boolean.TRUE.equals(response) || !(uuid instanceof String) || ((String) uuid).trim().isEmpty()
                || (hasClientId && !(clientId instanceof String))
                || (hasFrameId && !(frameId instanceof String)) || !hasPlatformPayload)
            return INVALID_REQUEST;
        if (!EXECUTE.equals(route)) return UNSUPPORTED_PLATFORM;
        if (!androidEnabled) return CAPABILITY_DENIED;
        return null;
    }

    private static Object decode(Object value) throws JSONException {
        if (value == null || value == JSONObject.NULL) {
            return null;
        }
        if (value instanceof JSONObject) {
            JSONObject object = (JSONObject) value;
            Map<String, Object> decoded = new LinkedHashMap<>();
            Iterator<String> keys = object.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                decoded.put(key, decode(object.get(key)));
            }
            return decoded;
        }
        if (value instanceof JSONArray) {
            JSONArray array = (JSONArray) value;
            List<Object> decoded = new ArrayList<>(array.length());
            for (int i = 0; i < array.length(); i++) {
                decoded.add(decode(array.get(i)));
            }
            return decoded;
        }
        return value;
    }
}
