package com.cocreate.apps;

import java.lang.reflect.Array;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONArray;
import org.json.JSONObject;

final class NativeResponse {
    private NativeResponse() {}

    static JSONObject resolve(JSONObject request, Object result) throws JSONException {
        JSONObject response = envelope(request);
        response.put("android", serialize(result, new IdentityHashMap<>()));
        return response;
    }

    private static Object serialize(Object value, IdentityHashMap<Object, Boolean> active)
            throws JSONException {
        if (value == null) return JSONObject.NULL;
        if (value instanceof String || value instanceof Boolean || value instanceof Character) {
            return value instanceof Character ? value.toString() : value;
        }
        if (value instanceof Number) {
            if (value instanceof Double && (Double.isNaN((Double) value) || Double.isInfinite((Double) value))
                    || value instanceof Float && (Float.isNaN((Float) value) || Float.isInfinite((Float) value))) {
                throw new JSONException("Nonfinite native result number");
            }
            if (value instanceof Byte || value instanceof Short || value instanceof Integer
                    || value instanceof Long || value instanceof Float || value instanceof Double
                    || value instanceof BigInteger || value instanceof BigDecimal) return value;
            throw new JSONException("Unsupported native result number");
        }
        if (value instanceof Map<?, ?> || value instanceof List<?> || value.getClass().isArray()) {
            if (active.put(value, Boolean.TRUE) != null) {
                throw new JSONException("Cyclic native result");
            }
            try {
                if (value instanceof Map<?, ?>) {
                    JSONObject object = new JSONObject();
                    for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) {
                        if (!(entry.getKey() instanceof String)) {
                            throw new JSONException("Native result object keys must be strings");
                        }
                        object.put((String) entry.getKey(), serialize(entry.getValue(), active));
                    }
                    return object;
                }
                JSONArray array = new JSONArray();
                if (value instanceof List<?>) {
                    for (Object item : (List<?>) value) array.put(serialize(item, active));
                } else {
                    int length = Array.getLength(value);
                    for (int i = 0; i < length; i++) array.put(serialize(Array.get(value, i), active));
                }
                return array;
            } finally {
                active.remove(value);
            }
        }
        throw new JSONException("Unsupported native result type");
    }

    static JSONObject reject(JSONObject request, String name, String message, String code)
            throws JSONException {
        JSONObject response = envelope(request);
        JSONObject error = new JSONObject();
        error.put("name", name);
        error.put("message", message);
        if (code != null) error.put("code", code);
        response.put("error", error);
        return response;
    }

    private static JSONObject envelope(JSONObject request) throws JSONException {
        JSONObject response = new JSONObject();
        for (String field : new String[] { "uuid", "execute", "clientId", "frameId" }) {
            Object value = request.opt(field);
            if (value instanceof String) response.put(field, value);
        }
        response.put("response", true);
        return response;
    }
}
