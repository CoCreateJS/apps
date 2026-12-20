package com.cocreate.apps;

import org.json.JSONObject;
import java.util.Collections;
import java.util.Set;

final class NativeDispatcher {
    private static final String EXECUTE = "apps.android";

    interface Completion {
        void resolve(Object result);
        void reject(String name, String message, String code);
    }

    interface Handler {
        void execute(Object ast, Completion completion) throws Exception;
    }

    private final AppConfig config;
    private Handler evaluator;

    NativeDispatcher(AppConfig config) {
        this.config = config;
    }

    void register(Handler evaluator) {
        if (evaluator == null || this.evaluator != null) {
            throw new IllegalArgumentException("Invalid or duplicate Android evaluator");
        }
        this.evaluator = evaluator;
    }

    Set<String> capabilities() {
        return evaluator != null && config.capabilities.contains(EXECUTE)
                ? Collections.singleton(EXECUTE) : Collections.emptySet();
    }

    void execute(JSONObject request, Completion completion) {
        Object uuid = request.opt("uuid");
        if (!EXECUTE.equals(request.opt("execute"))
                || !(uuid instanceof String) || ((String) uuid).trim().isEmpty()
                || Boolean.TRUE.equals(request.opt("response"))
                || !request.has("android")) {
            completion.reject("TypeError", "Invalid native request envelope", "INVALID_REQUEST");
            return;
        }
        if (!config.capabilities.contains(EXECUTE)) {
            completion.reject("NotAllowedError", "Android execution is not authorized", "CAPABILITY_DENIED");
            return;
        }
        if (evaluator == null) {
            completion.reject("NotSupportedError", "Android evaluator is unavailable", "UNSUPPORTED_PLATFORM");
            return;
        }
        try {
            evaluator.execute(request.opt("android"), completion);
        } catch (Exception exception) {
            completion.reject("Error", "Native execution failed", "NATIVE_ERROR");
        }
    }
}
