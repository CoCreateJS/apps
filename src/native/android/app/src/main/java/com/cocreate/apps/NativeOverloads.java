package com.cocreate.apps;

import java.lang.reflect.Executable;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

final class NativeOverloads {
    private NativeOverloads() {}

    static final class Match<T extends Executable> {
        final T executable;
        final Object[] arguments;
        private final int[] ranks;

        Match(T executable, Object[] arguments, int[] ranks) {
            this.executable = executable;
            this.arguments = arguments;
            this.ranks = ranks;
        }
    }

    static <T extends Executable> Match<T> resolve(T[] candidates, Object[] arguments) {
        List<Match<T>> matches = new ArrayList<>();
        for (T candidate : candidates) {
            Class<?>[] types = candidate.getParameterTypes();
            if (types.length != arguments.length) continue;
            Object[] converted = new Object[types.length];
            int[] ranks = new int[types.length];
            try {
                for (int i = 0; i < types.length; i++) {
                    converted[i] = NativeTypes.convert(arguments[i], types[i]);
                    ranks[i] = rank(arguments[i], types[i]);
                }
                matches.add(new Match<>(candidate, converted, ranks));
            } catch (IllegalArgumentException ignored) {
                // This signature cannot accept the supplied arguments.
            }
        }

        Match<T> best = null;
        for (Match<T> match : matches) {
            boolean dominated = false;
            for (Match<T> other : matches) {
                if (other != match && better(other, match)) {
                    dominated = true;
                    break;
                }
            }
            if (dominated) continue;
            if (best != null) throw new IllegalArgumentException("Ambiguous native overload");
            best = match;
        }
        if (best == null) throw new IllegalArgumentException("No compatible native overload");
        return best;
    }

    private static boolean better(Match<?> left, Match<?> right) {
        boolean strict = false;
        for (int i = 0; i < left.ranks.length; i++) {
            if (left.ranks[i] > right.ranks[i]) return false;
            if (left.ranks[i] < right.ranks[i]) strict = true;
        }
        if (strict) return true;

        Class<?>[] a = left.executable.getParameterTypes();
        Class<?>[] b = right.executable.getParameterTypes();
        for (int i = 0; i < a.length; i++) {
            if (a[i] == b[i]) continue;
            if (!b[i].isAssignableFrom(a[i]) && !widens(a[i], b[i])) return false;
            strict = true;
        }
        return strict;
    }

    private static int rank(Object value, Class<?> target) {
        if (value == null || value == JSONObject.NULL) return 2;
        Class<?> source = value.getClass();
        if (source == target) return 0;
        if (primitive(source) == target) return 1;
        if (target.isAssignableFrom(source)) return 2;
        if (widens(primitive(source), target)) return 3;
        return 4;
    }

    private static Class<?> primitive(Class<?> type) {
        if (type == Boolean.class) return boolean.class;
        if (type == Character.class) return char.class;
        if (type == Byte.class) return byte.class;
        if (type == Short.class) return short.class;
        if (type == Integer.class) return int.class;
        if (type == Long.class) return long.class;
        if (type == Float.class) return float.class;
        if (type == Double.class) return double.class;
        return type;
    }

    private static boolean widens(Class<?> from, Class<?> to) {
        if (from == to) return false;
        if (from == byte.class && to == short.class) return true;
        if ((from == byte.class || from == short.class || from == char.class)
                && to == int.class) return true;
        if ((from == byte.class || from == short.class || from == char.class
                || from == int.class) && to == long.class) return true;
        if ((from == byte.class || from == short.class || from == char.class
                || from == int.class || from == long.class) && to == float.class) return true;
        return (from == byte.class || from == short.class || from == char.class
                || from == int.class || from == long.class || from == float.class)
                && to == double.class;
    }
}
