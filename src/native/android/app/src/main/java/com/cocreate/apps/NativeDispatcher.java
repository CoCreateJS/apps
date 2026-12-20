package com.cocreate.apps;

import org.json.JSONObject;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

final class NativeDispatcher {
    interface Completion {
        void resolve(JSONObject device);
        void reject(String name, String message, String code);
    }

    interface Handler {
        void execute(JSONObject device, Completion completion) throws Exception;
    }

    private final AppConfig config;
    private final Map<String, Handler> handlers = new HashMap<>();

    NativeDispatcher(AppConfig config) {
        this.config = config;
    }

    void register(String execute, Handler handler) {
        if (!validExecute(execute) || handler == null || handlers.containsKey(execute)) {
            throw new IllegalArgumentException("Invalid or duplicate native operation");
        }
        handlers.put(execute, handler);
    }

    Set<String> capabilities() {
        Set<String> supported = new HashSet<>(handlers.keySet());
        supported.retainAll(config.capabilities);
        return Collections.unmodifiableSet(supported);
    }

    void execute(JSONObject request, Completion completion) {
        Object operation = request.opt("execute");
        Object uuid = request.opt("uuid");
        Object device = request.opt("device");
        if (!(operation instanceof String) || !validExecute((String) operation)
                || !(uuid instanceof String) || ((String) uuid).trim().isEmpty()
                || Boolean.TRUE.equals(request.opt("response"))
                || !(device instanceof JSONObject)) {
            completion.reject("TypeError", "Invalid native request envelope", "INVALID_REQUEST");
            return;
        }
        String execute = (String) operation;
        if (!config.capabilities.contains(execute)) {
            completion.reject("NotAllowedError", "Native operation is not authorized", "CAPABILITY_DENIED");
            return;
        }
        Handler handler = handlers.get(execute);
        if (handler == null) {
            completion.reject("NotSupportedError", "Native operation is unavailable", "UNSUPPORTED_CAPABILITY");
            return;
        }
        try {
            handler.execute((JSONObject) device, completion);
        } catch (Exception exception) {
            completion.reject("Error", "Native operation failed", "NATIVE_ERROR");
        }
    }

    private static boolean validExecute(String execute) {
        return execute != null && execute.matches("device\\.[A-Za-z]\\w*(?:\\.[A-Za-z]\\w*)*");
    }
}
