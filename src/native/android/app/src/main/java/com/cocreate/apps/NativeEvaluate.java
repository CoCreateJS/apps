package com.cocreate.apps;

import java.lang.reflect.Method;
import java.lang.reflect.Constructor;
import java.lang.reflect.Executable;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;

final class NativeEvaluate implements NativeDispatcher.Handler {
    private final NativeOperators operators;

    NativeEvaluate() {
        this(new NativeOperators(new NativeAuthorization(java.util.Collections.emptySet())));
    }

    NativeEvaluate(NativeOperators operators) {
        this.operators = operators;
    }

    @Override
    public void execute(Object ast, NativeDispatcher.Completion completion) throws ReflectiveOperationException, JSONException {
        completion.resolve(evaluate(ast));
    }

    private Object evaluateOperator(String operator, Object argument, NativeScope scope) throws ReflectiveOperationException, JSONException {
        Executable[] candidates;
        try {
            candidates = operators.resolveConstructors(operator);
        } catch (ClassNotFoundException exception) {
            candidates = operators.resolveStaticMethods(operator);
        }
        if (candidates.length == 0) {
            throw new IllegalArgumentException("No authorized native executable");
        }
        Object[] arguments = evaluateArguments(argument, scope.child());
        NativeOverloads.Match<Executable> match = NativeOverloads.resolve(candidates, arguments);
        Object result = match.executable instanceof Constructor
                ? ((Constructor<?>) match.executable).newInstance(match.arguments)
                : ((Method) match.executable).invoke(null, match.arguments);
        return result == null ? JSONObject.NULL : result;
    }

    Object[] evaluateArguments(Object argument, NativeScope scope) throws ReflectiveOperationException, JSONException {
        if (argument instanceof JSONArray) {
            JSONArray source = (JSONArray) argument;
            Object[] arguments = new Object[source.length()];
            for (int i = 0; i < source.length(); i++) {
                arguments[i] = evaluate(source.get(i), scope);
            }
            return arguments;
        }
        return new Object[] { evaluate(argument, scope) };
    }

    Object evaluate(Object ast) throws ReflectiveOperationException, JSONException {
        return evaluate(ast, new NativeScope());
    }

    private Object evaluate(Object ast, NativeScope scope) throws ReflectiveOperationException, JSONException {
        if (ast == null || ast == JSONObject.NULL) return JSONObject.NULL;
        if (ast instanceof JSONObject) {
            JSONObject source = (JSONObject) ast;
            JSONObject result = new JSONObject();
            java.util.Iterator<String> keys = source.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                if (key.startsWith("$")) {
                    if (source.length() != 1) {
                        throw new IllegalArgumentException("Native operator must be a single-entry expression");
                    }
                    return evaluateOperator(key, source.get(key), scope);
                }
                Object value = evaluate(source.get(key), scope.child());
                scope.set(key, value);
                result.put(key, value);
            }
            return result;
        }
        if (ast instanceof JSONArray) {
            JSONArray source = (JSONArray) ast;
            JSONArray result = new JSONArray();
            for (int i = 0; i < source.length(); i++) {
                result.put(evaluate(source.get(i), scope.child()));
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
