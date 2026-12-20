package com.cocreate.apps;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;

final class NativeEvaluate implements NativeDispatcher.Handler {
    @Override
    public void execute(Object ast, NativeDispatcher.Completion completion) throws JSONException {
        completion.resolve(evaluate(ast));
    }

    Object evaluate(Object ast) throws JSONException {
        if (ast == null || ast == JSONObject.NULL) return JSONObject.NULL;
        if (ast instanceof JSONObject) {
            JSONObject source = (JSONObject) ast;
            JSONObject result = new JSONObject();
            java.util.Iterator<String> keys = source.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                if (key.startsWith("$")) {
                    throw new UnsupportedOperationException("Native operators are not enabled");
                }
                result.put(key, evaluate(source.get(key)));
            }
            return result;
        }
        if (ast instanceof JSONArray) {
            JSONArray source = (JSONArray) ast;
            JSONArray result = new JSONArray();
            for (int i = 0; i < source.length(); i++) {
                result.put(evaluate(source.get(i)));
            }
            return result;
        }
        if (ast instanceof String) {
            if (((String) ast).startsWith("$")) {
                throw new UnsupportedOperationException("Native references are not enabled");
            }
            return ast;
        }
        if (ast instanceof Number || ast instanceof Boolean) return ast;
        throw new IllegalArgumentException("Invalid native AST value");
    }
}
