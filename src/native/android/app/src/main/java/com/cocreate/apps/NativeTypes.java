package com.cocreate.apps;

import java.math.BigDecimal;
import java.lang.reflect.Array;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class NativeTypes {
    private NativeTypes() {}

    static Object convert(Object value, Class<?> target) {
        if (value == null || value == JSONObject.NULL) {
            if (target.isPrimitive()) throw incompatible(target);
            return null;
        }
        if (target.isInstance(value)) return value;
        if (target.isArray() && value instanceof JSONArray) {
            JSONArray source = (JSONArray) value;
            Class<?> component = target.getComponentType();
            Object result = Array.newInstance(component, source.length());
            try {
                for (int i = 0; i < source.length(); i++) {
                    Array.set(result, i, convert(source.get(i), component));
                }
            } catch (JSONException exception) {
                throw incompatible(target);
            }
            return result;
        }
        if (target == boolean.class && value instanceof Boolean) return value;
        if ((target == char.class || target == Character.class)
                && value instanceof String && ((String) value).length() == 1) {
            return ((String) value).charAt(0);
        }
        if (target == char.class && value instanceof Character) return value;
        if (value instanceof Number) {
            Number number = (Number) value;
            try {
                if (target == double.class || target == Double.class) {
                    double converted = number.doubleValue();
                    if (Double.isFinite(converted)) return converted;
                } else if (target == float.class || target == Float.class) {
                    float converted = number.floatValue();
                    if (Float.isFinite(converted)) return converted;
                } else {
                    BigDecimal decimal = new BigDecimal(number.toString());
                    if (target == byte.class || target == Byte.class) return decimal.byteValueExact();
                    if (target == short.class || target == Short.class) return decimal.shortValueExact();
                    if (target == int.class || target == Integer.class) return decimal.intValueExact();
                    if (target == long.class || target == Long.class) return decimal.longValueExact();
                }
            } catch (ArithmeticException | NumberFormatException exception) {
                throw incompatible(target);
            }
        }
        throw incompatible(target);
    }

    private static IllegalArgumentException incompatible(Class<?> target) {
        return new IllegalArgumentException("Cannot convert native argument to " + target.getName());
    }
}
