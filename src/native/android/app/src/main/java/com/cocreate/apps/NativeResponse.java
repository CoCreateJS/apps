package com.cocreate.apps;

import org.json.JSONException;
import org.json.JSONObject;

final class NativeResponse {
    private NativeResponse() {}

    static JSONObject resolve(JSONObject request, JSONObject device) throws JSONException {
        JSONObject response = envelope(request);
        response.put("device", device == null ? new JSONObject() : device);
        return response;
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
