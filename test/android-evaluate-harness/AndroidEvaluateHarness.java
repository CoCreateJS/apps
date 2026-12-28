package com.cocreate.apps;

import java.nio.file.Files;
import java.nio.file.Path;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

public final class AndroidEvaluateHarness {
    private static int unexpected;
    private static int currentPassed;
    private static int currentErrors;
    private static int proposedPassed;
    private static int proposedExpectedErrors;
    private static int nativePassed;

    public static void main(String[] args) throws Exception {
        if (args.length != 1) throw new IllegalArgumentException("Usage: AndroidEvaluateHarness <shared-fixture.json>");
        Map<?, ?> fixture = asMap(new Json(Files.readString(Path.of(args[0]))).parse(), "fixture");
        if (!"cocreate-native-ast-conformance/v1".equals(fixture.get("format")))
            throw new IllegalArgumentException("Unsupported shared fixture format");

        runCurrentCases(list(fixture.get("cases"), "cases"));
        runProposedCases(list(fixture.get("proposedStructuredReferences"), "proposed cases"));
        runNativeRegressions();
        System.out.printf("Android evaluator harness: current %d pass (%d expected errors); " +
                "structured %d pass, %d expected errors; Android regressions %d pass; unexpected %d.%n",
                currentPassed, currentErrors, proposedPassed, proposedExpectedErrors, nativePassed, unexpected);
        if (unexpected != 0) throw new AssertionError("Android evaluator harness had " + unexpected + " unexpected failures");
    }

    private static void runCurrentCases(List<?> cases) throws Exception {
        ExecutorService executor = Executors.newSingleThreadExecutor();
        NativeEvaluate evaluator = new NativeEvaluate(Set.of(), executor);
        try {
          for (Object raw : cases) {
            Map<?, ?> item = asMap(raw, "fixture case");
            String id = string(item.get("id"), "case id");
            Map<String, ?> bindings = item.containsKey("initialBindings")
                    ? stringMap(item.get("initialBindings"), id + " bindings") : Map.of();
            if (item.containsKey("expectedError")) {
                Map<?, ?> expected = asMap(item.get("expectedError"), id + " expectedError");
                String expectedType = androidException(string(expected.get("windows"), id + " Windows error"));
                Throwable error = evaluateError(evaluator, item.get("ast"), bindings);
                if (error != null && error.getClass().getSimpleName().equals(expectedType)) currentErrors++;
                else fail("current " + id + ": expected " + expectedType + ", got " + describe(error));
            } else {
                try {
                    Object actual = evaluator.evaluate(item.get("ast"), bindings);
                    if (equal(actual, item.get("expected"))) currentPassed++;
                    else fail("current " + id + ": expected " + item.get("expected") + ", got " + actual);
                } catch (Throwable error) {
                    fail("current " + id + " threw " + describe(error));
                }
            }
          }
        } finally {
            executor.shutdownNow();
        }
    }

    private static void runProposedCases(List<?> cases) throws Exception {
        NativeEvaluate evaluator = new NativeEvaluate(Set.of());
        for (Object raw : cases) {
            Map<?, ?> item = asMap(raw, "proposed fixture case");
            String id = string(item.get("id"), "proposed case id");
            if (item.containsKey("expectedError")) {
                Map<?, ?> expected = asMap(item.get("expectedError"), id + " expectedError");
                String expectedType = androidException(string(expected.get("windows"), id + " Windows error"));
                Throwable error = evaluateError(evaluator, item.get("ast"), Map.of());
                if (error != null && error.getClass().getSimpleName().equals(expectedType)) proposedExpectedErrors++;
                else fail("proposed " + id + ": expected Android " + expectedType + ", got " + describe(error));
            } else {
                try {
                    Object actual = evaluator.evaluate(item.get("ast"));
                    if (equal(actual, item.get("expected"))) proposedPassed++;
                    else fail("proposed " + id + ": expected " + item.get("expected") + ", got " + actual);
                } catch (Throwable error) {
                    fail("proposed " + id + " threw " + describe(error));
                }
            }
        }
    }

    private static void runNativeRegressions() throws Exception {
        String type = NativeFixture.class.getName();
        String callback = IntMapper.class.getName();
        Set<String> grants = Set.of(type, type + ".staticEcho", type + ".add", type + ".value",
                type + ".invoke", type + ".nativeMap", callback, callback + ".apply");
        NativeEvaluate evaluator = new NativeEvaluate(grants);

        nativeCheck("authorized static method", () -> {
            Object result = evaluator.evaluate(map("$" + type + ".staticEcho", List.of("static")));
            return "static".equals(result);
        });

        nativeCheck("authorized constructor and instance method", () -> {
            Object result = evaluator.evaluate(map("fixture", map("$" + type, List.of(5)),
                    "result", map("$fixture.add", List.of(3))));
            return result instanceof Map<?, ?> values && equal(values.get("result"), 8);
        });

        nativeCheck("authorized native field assignment and read", () -> {
            Object result = evaluator.evaluate(map("fixture", map("$" + type, List.of(2)),
                    "$fixture.value", 8, "result", "$fixture.value"));
            return result instanceof Map<?, ?> values && equal(values.get("result"), 8);
        });

        nativeCheck("mixed structured and authorized native traversal", () -> {
            Object result = evaluator.evaluate(map("data", map("box", map("$" + type, List.of(6))),
                    "result", "$data.box.value"));
            return result instanceof Map<?, ?> values && equal(values.get("result"), 6);
        });

        nativeCheck("mixed structured native invocation", () -> {
            Object result = evaluator.evaluate(map("data", map("box", map("$" + type, List.of(6))),
                    "result", map("$data.box.add", List.of(4))));
            return result instanceof Map<?, ?> values && equal(values.get("result"), 10);
        });

        nativeCheck("mixed structured native authorization remains enforced", () -> {
            NativeEvaluate denied = new NativeEvaluate(Set.of(type));
            return evaluateError(denied, map("data", map("box", map("$" + type, List.of(6))),
                    "result", "$data.box.value"), Map.of()) instanceof SecurityException;
        });

        nativeCheck("native collection binding is not treated as structured AST", () -> {
            Map<String, Object> nativeMap = new LinkedHashMap<>();
            nativeMap.put("value", 8);
            return evaluateError(new NativeEvaluate(Set.of()), "$native.value", Map.of("native", nativeMap))
                    instanceof SecurityException;
        });

        nativeCheck("native-returned collection remains behind reflection authorization", () ->
                evaluateError(evaluator, map("fixture", map("$" + type, List.of()),
                        "native", map("$fixture.nativeMap", List.of()), "result", "$native.value"), Map.of())
                        instanceof SecurityException);

        nativeCheck("terminal structured null is preserved", () -> {
            Object result = evaluator.evaluate(map("data", map("value", null), "result", "$data.value"));
            return result instanceof Map<?, ?> values && values.containsKey("result") && values.get("result") == null;
        });

        nativeCheck("null root binding without a path returns null", () ->
                evaluator.evaluate("$data", map("data", null)) == null);

        nativeCheck("null root followed by a member preserves the reference", () ->
                "$data.name".equals(evaluator.evaluate("$data.name", map("data", null))));

        nativeCheck("null root followed by an array index preserves the reference", () ->
                "$data[0]".equals(evaluator.evaluate("$data[0]", map("data", null))));

        nativeCheck("local null binding shadows a non-null parent", () -> {
            Object result = evaluator.evaluate(map("value", "parent",
                    "nested", map("value", null, "result", "$value.name")));
            return result instanceof Map<?, ?> values && values.get("nested") instanceof Map<?, ?> nested &&
                    "$value.name".equals(nested.get("result"));
        });

        nativeCheck("missing root binding remains an error", () ->
                evaluateError(new NativeEvaluate(Set.of()), "$missing", Map.of()) instanceof IllegalArgumentException);

        nativeCheck("dotted numeric array index", () -> {
            Object result = evaluator.evaluate(map("items", List.of("zero", "one"), "result", "$items.1"));
            return result instanceof Map<?, ?> values && "one".equals(values.get("result"));
        });

        nativeCheck("native array index", () -> {
            Object result = evaluator.evaluate("$items[1]", Map.of("items", new int[]{3, 7}));
            return equal(result, 7);
        });

        nativeCheck("malformed reference path is rejected", () ->
                evaluateError(new NativeEvaluate(Set.of()), "$data..name", Map.of("data", Map.of()))
                        instanceof IllegalArgumentException);

        nativeCheck("unauthorized native access", () -> evaluateError(new NativeEvaluate(Set.of()),
                map("$" + type + ".staticEcho", List.of("denied")), Map.of()) instanceof SecurityException);

        nativeCheck("Java interface callback and return conversion", () -> {
            Object result = evaluator.evaluate(map(
                    "fixture", map("$" + type, List.of(0)),
                    "result", map("$fixture.invoke", List.of(
                            map("$function", map("params", List.of("value"), "body", "$value")), 37))));
            return result instanceof Map<?, ?> values && equal(values.get("result"), 37);
        });

        nativeCheck("asynchronous function execution and await", () -> {
            ExecutorService executor = Executors.newSingleThreadExecutor();
            try {
                NativeEvaluate asyncEvaluator = new NativeEvaluate(Set.of(), executor);
                Object result = asyncEvaluator.evaluate(map(
                        "fn", map("$async", map("$function", map("params", List.of("value"), "body", "$value"))),
                        "result", map("$await", map("$fn", List.of(41)))));
                return result instanceof Map<?, ?> values && equal(values.get("result"), 41);
            } finally {
                executor.shutdownNow();
            }
        });

        NativeEvaluate isolated = new NativeEvaluate(Set.of());
        nativeCheck("independent initial scope", () -> equal(isolated.evaluate("$seed", Map.of("seed", 3)), 3));
        nativeCheck("independent root scope", () -> evaluateError(isolated, "$seed", Map.of()) instanceof IllegalArgumentException);

        nativeCheck("owned asynchronous task cancellation", () -> {
            ExecutorService executor = Executors.newSingleThreadExecutor();
            try {
                NativeEvaluate.Tasks tasks = new NativeEvaluate.Tasks();
                CountDownLatch started = new CountDownLatch(1);
                FutureTask<Object> task = tasks.submit(() -> {
                    started.countDown();
                    new CountDownLatch(1).await();
                    return null;
                }, executor);
                if (!started.await(2, TimeUnit.SECONDS)) return false;
                tasks.cancel();
                return task.isCancelled();
            } finally {
                executor.shutdownNow();
            }
        });
    }

    private static Throwable evaluateError(NativeEvaluate evaluator, Object ast, Map<String, ?> bindings) {
        try {
            evaluator.evaluate(ast, bindings);
            return null;
        } catch (Throwable error) {
            return error;
        }
    }

    private static String androidException(String windowsType) {
        return switch (windowsType) {
            case "ArgumentException" -> "IllegalArgumentException";
            case "SecurityException" -> "SecurityException";
            case "NullReferenceException" -> "IllegalArgumentException";
            default -> throw new IllegalArgumentException("No Android expectation mapping for " + windowsType);
        };
    }

    private static boolean equal(Object actual, Object expected) {
        if (actual instanceof Number a && expected instanceof Number b)
            return new BigDecimal(a.toString()).compareTo(new BigDecimal(b.toString())) == 0;
        if (actual instanceof Map<?, ?> a && expected instanceof Map<?, ?> b) {
            if (!new ArrayList<>(a.keySet()).equals(new ArrayList<>(b.keySet()))) return false;
            for (Object key : a.keySet()) if (!equal(a.get(key), b.get(key))) return false;
            return true;
        }
        if (actual instanceof List<?> a && expected instanceof List<?> b) {
            if (a.size() != b.size()) return false;
            for (int i = 0; i < a.size(); i++) if (!equal(a.get(i), b.get(i))) return false;
            return true;
        }
        return java.util.Objects.equals(actual, expected);
    }

    private static void nativeCheck(String name, NativeCheck test) {
        try {
            if (test.run()) nativePassed++;
            else fail("Android regression " + name);
        } catch (Throwable error) {
            fail("Android regression " + name + " threw " + describe(error));
        }
    }

    private static void fail(String message) {
        unexpected++;
        System.err.println("UNEXPECTED: " + message);
    }

    private static String describe(Throwable error) {
        return error == null ? "no error" : error.getClass().getSimpleName();
    }

    private static Map<?, ?> asMap(Object value, String name) {
        if (value instanceof Map<?, ?> result) return result;
        throw new IllegalArgumentException(name + " must be an object");
    }

    private static Map<String, Object> map(Object... pairs) {
        if (pairs.length % 2 != 0) throw new IllegalArgumentException("Map requires key/value pairs");
        LinkedHashMap<String, Object> result = new LinkedHashMap<>();
        for (int i = 0; i < pairs.length; i += 2) {
            if (!(pairs[i] instanceof String key)) throw new IllegalArgumentException("Map keys must be strings");
            result.put(key, pairs[i + 1]);
        }
        return result;
    }

    private static Map<String, ?> stringMap(Object value, String name) {
        Map<?, ?> input = asMap(value, name);
        LinkedHashMap<String, Object> result = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : input.entrySet()) result.put(string(entry.getKey(), name + " key"), entry.getValue());
        return result;
    }

    private static List<?> list(Object value, String name) {
        if (value instanceof List<?> result) return result;
        throw new IllegalArgumentException(name + " must be an array");
    }

    private static String string(Object value, String name) {
        if (value instanceof String result) return result;
        throw new IllegalArgumentException(name + " must be a string");
    }

    public static final class NativeFixture {
        public int value;
        public NativeFixture() {}
        public NativeFixture(int value) { this.value = value; }
        public static String staticEcho(String value) { return value; }
        public int add(int value) { return this.value + value; }
        public Map<String, Object> nativeMap() { return Map.of("value", 8); }
        public int invoke(IntMapper mapper, int value) { return mapper.apply(value); }
    }

    @FunctionalInterface
    public interface IntMapper { int apply(int value); }

    @FunctionalInterface
    private interface NativeCheck { boolean run() throws Exception; }

    private static final class Json {
        private final String text;
        private int position;

        Json(String text) { this.text = text; }

        Object parse() {
            Object value = value();
            whitespace();
            if (position != text.length()) throw error("trailing input");
            return value;
        }

        private Object value() {
            whitespace();
            if (position == text.length()) throw error("expected value");
            return switch (text.charAt(position)) {
                case '{' -> object();
                case '[' -> array();
                case '"' -> string();
                case 't' -> literal("true", Boolean.TRUE);
                case 'f' -> literal("false", Boolean.FALSE);
                case 'n' -> literal("null", null);
                default -> number();
            };
        }

        private Map<String, Object> object() {
            position++;
            LinkedHashMap<String, Object> result = new LinkedHashMap<>();
            whitespace();
            if (take('}')) return result;
            do {
                whitespace();
                if (position == text.length() || text.charAt(position) != '"') throw error("expected object key");
                String key = string();
                whitespace();
                require(':');
                result.put(key, value());
                whitespace();
                if (take('}')) return result;
                require(',');
            } while (true);
        }

        private List<Object> array() {
            position++;
            ArrayList<Object> result = new ArrayList<>();
            whitespace();
            if (take(']')) return result;
            do {
                result.add(value());
                whitespace();
                if (take(']')) return result;
                require(',');
            } while (true);
        }

        private String string() {
            require('"');
            StringBuilder result = new StringBuilder();
            while (position < text.length()) {
                char current = text.charAt(position++);
                if (current == '"') return result.toString();
                if (current != '\\') { result.append(current); continue; }
                if (position == text.length()) throw error("unfinished escape");
                char escaped = text.charAt(position++);
                switch (escaped) {
                    case '"', '\\', '/' -> result.append(escaped);
                    case 'b' -> result.append('\b');
                    case 'f' -> result.append('\f');
                    case 'n' -> result.append('\n');
                    case 'r' -> result.append('\r');
                    case 't' -> result.append('\t');
                    case 'u' -> {
                        if (position + 4 > text.length()) throw error("unfinished unicode escape");
                        result.append((char) Integer.parseInt(text.substring(position, position + 4), 16));
                        position += 4;
                    }
                    default -> throw error("invalid escape");
                }
            }
            throw error("unterminated string");
        }

        private Object number() {
            int start = position;
            while (position < text.length() && "-+0123456789.eE".indexOf(text.charAt(position)) >= 0) position++;
            if (start == position) throw error("expected number");
            try { return new BigDecimal(text.substring(start, position)); }
            catch (NumberFormatException invalidNumber) { throw error("invalid number"); }
        }

        private Object literal(String token, Object value) {
            if (!text.startsWith(token, position)) throw error("invalid literal");
            position += token.length();
            return value;
        }

        private boolean take(char expected) {
            if (position < text.length() && text.charAt(position) == expected) { position++; return true; }
            return false;
        }

        private void require(char expected) {
            if (!take(expected)) throw error("expected '" + expected + "'");
        }

        private void whitespace() {
            while (position < text.length() && Character.isWhitespace(text.charAt(position))) position++;
        }

        private IllegalArgumentException error(String message) {
            return new IllegalArgumentException("Fixture JSON " + message + " at character " + position);
        }
    }
}
