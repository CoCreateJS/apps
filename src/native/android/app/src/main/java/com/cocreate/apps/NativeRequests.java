package com.cocreate.apps;

import android.os.Handler;
import android.os.Looper;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.util.Log;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.HashMap;
import java.util.Map;
import java.util.WeakHashMap;
import java.util.Collections;
import java.util.Set;

final class NativeRequests implements NativeTransport.Receiver {
    private final NativeDispatcher dispatcher;
    private final Handler main = new Handler(Looper.getMainLooper());
    private static final class Pending {
        Runnable cancel = () -> {};
    }
    private final Map<WebMessagePort, Map<String, Pending>> pending = new WeakHashMap<>();

    private final Set<WebMessagePort> closed = Collections.newSetFromMap(new WeakHashMap<>());

    NativeRequests(NativeDispatcher dispatcher) {
        this.dispatcher = dispatcher;
    }

    @Override
    public void receive(String message, WebMessagePort reply) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post(() -> receive(message, reply));
            return;
        }
        if (closed.contains(reply)) return;
        final JSONObject request;
        try {
            request = new JSONObject(message);
        } catch (JSONException exception) {
            return;
        }
        Object id = request.opt("uuid");
        if (!(id instanceof String) || ((String) id).trim().isEmpty()) return;
        String uuid = (String) id;
        Map<String, Pending> active = pending.get(reply);
        if (Boolean.TRUE.equals(request.opt("cancel"))) {
            if (active == null) return;
            Pending token = active.remove(uuid);
            if (active.isEmpty()) pending.remove(reply);
            if (token != null) token.cancel.run();
            return;
        }
        if (active == null) {
            active = new HashMap<>();
            pending.put(reply, active);
        }
        // A duplicate must not settle the original request's promise.
        if (active.containsKey(uuid)) return;
        Pending token = new Pending();
        active.put(uuid, token);
        token.cancel = dispatcher.execute(request, new NativeDispatcher.Completion() {
            @Override
            public void resolve(Object result) {
                main.post(() -> finish(reply, uuid, token, request, result, null, null, null));
            }

            @Override
            public void reject(String name, String message, String code) {
                main.post(() -> finish(reply, uuid, token, request, null, name, message, code));
            }
        });
    }

    @Override
    public void close(WebMessagePort reply) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post(() -> close(reply));
            return;
        }
        closed.add(reply);
        Map<String, Pending> active = pending.remove(reply);
        if (active != null) for (Pending token : active.values()) token.cancel.run();
    }

    private void finish(WebMessagePort reply, String uuid, Pending token, JSONObject request,
            Object result, String name, String message, String code) {
        Map<String, Pending> active = pending.get(reply);
        if (active == null || active.get(uuid) != token) return;
        active.remove(uuid);
        if (active.isEmpty()) pending.remove(reply);
        try {
            JSONObject response;
            if (name == null) {
                try {
                    response = NativeResponse.resolve(request, result);
                } catch (JSONException | RuntimeException exception) {
                    response = NativeResponse.reject(request, "TypeError",
                            "Native result is not JSON serializable", "INVALID_NATIVE_RESULT");
                }
            } else {
                response = NativeResponse.reject(request, name, message, code);
            }
            reply.postMessage(new WebMessage(response.toString()));
        } catch (JSONException | RuntimeException exception) {
            Log.w("CoCreateApps", "Native response delivery failed");
        }
    }
}
