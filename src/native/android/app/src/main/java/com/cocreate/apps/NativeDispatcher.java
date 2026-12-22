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
        Object uuid = request.opt("uuid");
        if (!EXECUTE.equals(request.opt("execute"))
                || !(uuid instanceof String) || ((String) uuid).trim().isEmpty()
                || Boolean.TRUE.equals(request.opt("response"))
                || !request.has("android")) {
            completion.reject("TypeError", "Invalid native request envelope", "INVALID_REQUEST");
            return () -> {};
        }
        if (!config.capabilities.contains(EXECUTE)) {
            completion.reject("NotAllowedError", "Android execution is not authorized", "CAPABILITY_DENIED");
            return () -> {};
        }
        if (evaluator == null) {
            completion.reject("NotSupportedError", "Android evaluator is unavailable", "UNSUPPORTED_PLATFORM");
            return () -> {};
        }
        try {
            Object decodedAst = decode(request.opt("android"));
            Map<String, Object> bindings = new HashMap<>();
            bindings.put("activity", activity);
            bindings.put("context", context);
            Object result = evaluator.evaluate(decodedAst, bindings);
            if (result instanceof Future<?> future) {
                // Waiting must not occupy the Android main thread.
                Future<?> waiter;
                try {
                    waiter = executor.submit(() -> {
                    try {
                        Object value = future.get();
                        completion.resolve(value);
                    } catch (InterruptedException exception) {
                        Thread.currentThread().interrupt();
                        completion.reject("Error", "Native execution failed", "NATIVE_ERROR");
                    } catch (Exception exception) {
                        completion.reject("Error", "Native execution failed", "NATIVE_ERROR");
                    }
                    });
                } catch (RuntimeException exception) {
                    future.cancel(true);
                    throw exception;
                }
                return () -> { future.cancel(true); waiter.cancel(true); };
            } else {
                completion.resolve(result);
            }
        } catch (Exception exception) {
            completion.reject("Error", "Native execution failed", "NATIVE_ERROR");
        }
        return () -> {};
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
