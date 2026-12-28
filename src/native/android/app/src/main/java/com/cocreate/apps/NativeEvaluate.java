package com.cocreate.apps;

import java.lang.reflect.*;
import java.util.*;
import java.util.concurrent.*;
import java.math.BigDecimal;

/** Standalone AST evaluator. Input is decoded JSON (ordered maps, lists, scalars). */
public final class NativeEvaluate {
    private final Set<String> allowed;
    private final Executor executor;
    private final Thread nonBlockingThread;
    private final Executor mainExecutor;
    public NativeEvaluate(Set<String> allowed) {
        this(allowed, null);
    }

    public NativeEvaluate(Set<String> allowed, Executor executor) {
        this(allowed, executor, null);
    }

    public NativeEvaluate(Set<String> allowed, Executor executor, Thread nonBlockingThread) {
        this(allowed, executor, nonBlockingThread, null);
    }

    public NativeEvaluate(Set<String> allowed, Executor executor, Thread nonBlockingThread, Executor mainExecutor) {
        this.executor = executor;
        this.nonBlockingThread = nonBlockingThread;
        this.mainExecutor = mainExecutor;
        Set<String> copy = new HashSet<>(allowed);
        if (copy.contains(null)) throw new NullPointerException("allowed contains null");
        this.allowed = Collections.unmodifiableSet(copy);
    }

    public Object evaluate(Object ast) throws ReflectiveOperationException {
        return evaluate(ast, Collections.emptyMap());
    }

    public Object evaluate(Object ast, Map<String, ?> initialBindings) throws ReflectiveOperationException {
        return evaluate(ast, initialBindings, new Tasks());
    }

    Object evaluate(Object ast, Map<String, ?> initialBindings, Tasks tasks) throws ReflectiveOperationException {
        Objects.requireNonNull(initialBindings, "initialBindings");
        Scope root = new Scope(null, tasks);
        root.values.putAll(initialBindings);
        try {
            return await(eval(ast, root), root);
        } catch (ReturnControl control) {
            return await(control.value, root);
        }
    }

    private static final class ReturnControl extends RuntimeException {
        final Object value;
        ReturnControl(Object value) {
            this.value = value;
        }
        @Override public Throwable fillInStackTrace() { return this; }
    }

    private static final ThreadLocal<Tasks> currentTasks = new ThreadLocal<>();

    static <T> CompletableFuture<T> ownCurrent(CompletableFuture<T> future) {
        Tasks tasks = currentTasks.get();
        return tasks == null ? future : tasks.own(future);
    }

    static final class Tasks {
        private final Set<Future<?>> pending = new HashSet<>();
        private boolean cancelled;

        synchronized void check() {
            if (cancelled) throw new CancellationException();
        }

        FutureTask<Object> submit(Callable<Object> action, Executor executor) {
            return submit(action, executor, true);
        }

        FutureTask<Object> submit(Callable<Object> action, Executor executor, boolean interruptible) {
            FutureTask<Object> task = new FutureTask<>(action) {
                @Override public boolean cancel(boolean mayInterruptIfRunning) {
                    return super.cancel(interruptible && mayInterruptIfRunning);
                }
                @Override protected void done() {
                    synchronized (Tasks.this) { pending.remove(this); }
                }
            };
            synchronized (this) {
                check();
                pending.add(task);
            }
            try {
                executor.execute(task);
            } catch (RuntimeException | Error error) {
                task.cancel(false);
                throw error;
            }
            return task;
        }

        <T> CompletableFuture<T> own(CompletableFuture<T> future) {
            boolean reject;
            synchronized (this) {
                reject = cancelled;
                if (!reject) pending.add(future);
            }
            if (reject) future.cancel(false);
            else future.whenComplete((value, error) -> {
                synchronized (Tasks.this) { pending.remove(future); }
            });
            return future;
        }

        void cancel() {
            List<Future<?>> snapshot;
            synchronized (this) {
                cancelled = true;
                snapshot = new ArrayList<>(pending);
            }
            for (Future<?> task : snapshot) task.cancel(true);
        }
    }

    private static final class Scope {
        final Scope parent;
        final Map<String,Object> values = Collections.synchronizedMap(new HashMap<>());
        final Tasks tasks;
        Scope(Scope parent) { this(parent, parent.tasks); }
        Scope(Scope parent, Tasks tasks) { this.parent = parent; this.tasks = tasks; }
        Scope find(String key) {
            for (Scope scope = this; scope != null; scope = scope.parent)
                if (scope.values.containsKey(key)) return scope;
            return null;
        }
        Object get(String key) {
            Scope scope = find(key);
            if (scope == null) throw new IllegalArgumentException("Unknown reference: " + key);
            return scope.values.get(key);
        }
    }

    private record ASTFunction(List<String> params, Object body, Scope scope, Object receiver, boolean async) {}

    private ASTFunction function(Object definition, Scope scope, boolean async) throws ReflectiveOperationException {
        if (!(definition instanceof Map<?,?> map) || !map.containsKey("body") || map.containsKey("async"))
            throw new IllegalArgumentException("Invalid AST function definition");
        Object parameters = map.get("params");
        List<String> params = new ArrayList<>();
        if (parameters != null) {
            if (!(parameters instanceof List<?> list))
                throw new IllegalArgumentException("AST function params must be an array");
            for (Object parameter : list) {
                if (!(parameter instanceof String name))
                    throw new IllegalArgumentException("AST function parameter must be a string");
                params.add(name.startsWith("$") ? name.substring(1) : name);
            }
        }
        Object receiver = map.containsKey("bind") ? eval(map.get("bind"), scope) : null;
        return new ASTFunction(params, map.get("body"), scope, receiver, async);
    }

    private Object call(ASTFunction function, Object[] args) throws ReflectiveOperationException {
        if (!function.async) return execute(function, args);
        if (executor == null) throw new IllegalStateException("Async executor not configured");
        return function.scope.tasks.submit(() -> execute(function, args), executor);
    }

    private Object execute(ASTFunction function, Object[] args) throws ReflectiveOperationException {
        Scope local = new Scope(function.scope);
        local.values.put("this", function.receiver);
        local.values.put("$this", function.receiver);
        for (int i = 0; i < function.params.size(); i++) {
            String name = function.params.get(i);
            Object value = i < args.length ? args[i] : null;
            local.values.put(name, value);
            local.values.put("$" + name, value);
        }
        try {
            return eval(function.body, local);
        } catch (ReturnControl control) {
            return control.value;
        }
    }

    private Object await(Object value, Scope scope) throws ReflectiveOperationException {
        while (value instanceof Future<?> future) {
            if (!future.isDone() && Thread.currentThread() == nonBlockingThread)
                throw new IllegalStateException("Cannot await an incomplete Future on the nonblocking thread");
            scope.tasks.check();
            try {
                value = future.get();
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                throw new ReflectiveOperationException("Await interrupted", error);
            } catch (ExecutionException error) {
                Throwable cause = error.getCause();
                if (cause instanceof ReflectiveOperationException reflection) throw reflection;
                if (cause instanceof RuntimeException runtime) throw runtime;
                if (cause instanceof Error fatal) throw fatal;
                throw new ReflectiveOperationException("Async execution failed", cause);
            }
        }
        scope.tasks.check();
        return value;
    }

    private void require(String path) {
        if (!allowed.contains(path)) throw new SecurityException("Unauthorized: " + path);
    }
    private void member(Class<?> type, String name) {
        require(type.getName()); require(type.getName() + "." + name);
    }
    private Class<?> type(String path) throws ClassNotFoundException {
        require(path);
        Class<?> type = Class.forName(path, false, NativeEvaluate.class.getClassLoader());
        if (!Modifier.isPublic(type.getModifiers())) throw new SecurityException("Nonpublic class");
        return type;
    }
    private static final java.util.regex.Pattern IDENTIFIER = java.util.regex.Pattern.compile("[A-Za-z_$][A-Za-z0-9_$]*");
    private static final Object MISSING = new Object();
    private static final class StructuredMap extends LinkedHashMap<String,Object> {}
    private static final class StructuredList extends ArrayList<Object> {}
    private record PathPart(String value, boolean index) {}
    private record Target(Class<?> type, Object receiver, String name) {}

    private static List<PathPart> pathParts(String path) {
        List<PathPart> parts = new ArrayList<>();
        int i = 0;
        while (i < path.length()) {
            int start = i;
            while (i < path.length() && pathChar(path.charAt(i))) i++;
            if (start == i) throw new IllegalArgumentException("Invalid reference path: " + path);
            parts.add(new PathPart(path.substring(start, i), false));
            while (i < path.length() && path.charAt(i) == '[') {
                int number = ++i;
                while (i < path.length() && path.charAt(i) >= '0' && path.charAt(i) <= '9') i++;
                if (number == i || i == path.length() || path.charAt(i++) != ']')
                    throw new IllegalArgumentException("Invalid reference path: " + path);
                parts.add(new PathPart(path.substring(number, i - 1), true));
            }
            if (i == path.length()) break;
            if (path.charAt(i++) != '.' || i == path.length())
                throw new IllegalArgumentException("Invalid reference path: " + path);
        }
        return parts;
    }

    private static boolean pathChar(char c) {
        return c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9'
                || c == '_' || c == '$' || c == '-';
    }

    private static Integer index(PathPart part) {
        if (part.index || part.value.chars().allMatch(Character::isDigit)) {
            try { return Integer.valueOf(part.value); }
            catch (NumberFormatException ignored) { return -1; }
        }
        return null;
    }

    private static boolean structured(Object value) {
        return value instanceof StructuredMap || value instanceof StructuredList || value != null && value.getClass().isArray();
    }

    private static Object structuredValue(Object value, PathPart part) {
        if (value instanceof StructuredMap map)
            return !part.index && map.containsKey(part.value) ? map.get(part.value) : MISSING;
        Integer position = index(part);
        if (position == null) return MISSING;
        if (value instanceof StructuredList list)
            return position >= 0 && position < list.size() ? list.get(position) : MISSING;
        if (value != null && value.getClass().isArray())
            return position >= 0 && position < Array.getLength(value) ? Array.get(value, position) : MISSING;
        return MISSING;
    }

    private Object reference(String path, String original, Scope scope) throws ReflectiveOperationException {
        List<PathPart> parts = pathParts(path);
        if (parts.isEmpty()) throw new IllegalArgumentException("Invalid reference path: " + original);
        Scope binding = scope.find(parts.get(0).value);
        if (binding == null) {
            if (parts.size() == 1) return scope.get(parts.get(0).value);
            if (parts.stream().anyMatch(PathPart::index)) throw new IllegalArgumentException("Invalid reference path: " + original);
            return read(target(path, scope));
        }
        Object value = binding.values.get(parts.get(0).value);
        if (value == null && parts.size() > 1) return original;
        for (int i = 1; i < parts.size(); i++) {
            value = await(value, scope);
            PathPart part = parts.get(i);
            if (structured(value)) {
                value = structuredValue(value, part);
                if (value == MISSING || value == null && i + 1 < parts.size()) return original;
            } else if (part.index) {
                throw new IllegalArgumentException("Invalid reference path: " + original);
            } else {
                if (value == null) throw new IllegalArgumentException("Null receiver");
                value = read(new Target(value.getClass(), value, part.value));
            }
        }
        return value;
    }

    private Target target(String path, Scope scope) throws ReflectiveOperationException {
        List<PathPart> parsed = pathParts(path);
        String[] parts = parsed.stream().map(PathPart::value).toArray(String[]::new);
        if (parts.length < 2) throw new IllegalArgumentException("Expected member path: " + path);
        Object receiver = null;
        Class<?> owner = null;
        int i = 1;
        Scope binding = scope.find(parts[0]);
        if (binding != null) {
            receiver = binding.values.get(parts[0]);
        } else {
            if (parsed.stream().anyMatch(PathPart::index)) throw new IllegalArgumentException("Invalid member path: " + path);
            for (String part : parts) {
                if (!IDENTIFIER.matcher(part).matches())
                    throw new IllegalArgumentException("Invalid member path: " + path);
            }
            // Find the longest authorized class prefix without initializing it.
            int end = path.length();
            for (i = parts.length - 1; i > 0; i--) {
                end -= parts[i].length() + 1;
                String prefix = path.substring(0, end);
                if (!allowed.contains(prefix)) continue;
                try { owner = type(prefix); break; }
                catch (ClassNotFoundException ignored) {}
            }
            if (owner == null) throw new SecurityException("Unauthorized class path: " + path);
        }
        if (binding != null) {
            for (i = 1; i < parts.length; i++) {
                PathPart part = parsed.get(i);
                if (i == parts.length - 1) {
                    if (part.index || !IDENTIFIER.matcher(part.value).matches())
                        throw new IllegalArgumentException("Invalid member path: " + path);
                    receiver = await(receiver, scope);
                    if (receiver == null) throw new IllegalArgumentException("Null receiver");
                    return new Target(receiver.getClass(), receiver, part.value);
                }
                receiver = await(receiver, scope);
                if (structured(receiver)) {
                    receiver = structuredValue(receiver, part);
                    if (receiver == MISSING) throw new IllegalArgumentException("Invalid member path: " + path);
                } else {
                    if (part.index) throw new IllegalArgumentException("Invalid member path: " + path);
                    if (receiver == null) throw new IllegalArgumentException("Null receiver");
                    receiver = read(new Target(receiver.getClass(), receiver, part.value));
                }
            }
            throw new IllegalArgumentException("Expected member path: " + path);
        }
        if (parsed.stream().anyMatch(PathPart::index)) throw new IllegalArgumentException("Invalid member path: " + path);
        for (; i < parts.length; i++) {
            if (owner == null) {
                receiver = await(receiver, scope);
                if (receiver == null) throw new IllegalArgumentException("Null receiver");
                owner = receiver.getClass();
            }
            Target target = new Target(owner, receiver, parts[i]);
            if (i == parts.length - 1) return target;
            receiver = read(target);
            owner = null;
        }
        throw new IllegalArgumentException("Expected member path: " + path);
    }

    private Field field(Target t) throws NoSuchFieldException {
        member(t.type, t.name);
        Field f = t.type.getField(t.name);
        if (Modifier.isStatic(f.getModifiers()) != (t.receiver == null) || f.isSynthetic()
                || !Modifier.isPublic(f.getDeclaringClass().getModifiers())) throw new NoSuchFieldException(t.name);
        member(f.getDeclaringClass(), t.name);
        return f;
    }
    private Object read(Target t) throws ReflectiveOperationException { return field(t).get(t.receiver); }
    private Object eval(Object ast, Scope scope) throws ReflectiveOperationException {
        scope.tasks.check();
        if (ast instanceof String s && s.startsWith("$")) {
            String path = s.substring(1);
            return reference(path, s, scope);
        }
        if (ast instanceof Map<?,?> map) {
            if (map.size() == 1 && map.containsKey("$main")) {
                if (mainExecutor == null) throw new IllegalStateException("Main executor not configured");
                return scope.tasks.submit(() -> eval(map.get("$main"), scope),
                        Thread.currentThread() == nonBlockingThread ? Runnable::run : mainExecutor, false);
            }
            if (map.size() == 1 && map.containsKey("$await")) return await(eval(map.get("$await"), scope), scope);
            if (map.size() == 1 && map.containsKey("$function")) return function(map.get("$function"), scope, false);
            if (map.size() == 1 && map.containsKey("$async")) {
                if (!(map.get("$async") instanceof Map<?,?> nested) || nested.size() != 1 || !nested.containsKey("$function"))
                    throw new IllegalArgumentException("AST async requires a nested function definition");
                return function(nested.get("$function"), scope, true);
            }
            Scope local = new Scope(scope);
            Map<String,Object> result = new StructuredMap();
            for (var entry : map.entrySet()) {
                if (!(entry.getKey() instanceof String))
                    throw new IllegalArgumentException("AST map keys must be strings");
                String key = (String) entry.getKey();
                if ("$return".equals(key)) throw new ReturnControl(eval(entry.getValue(), local));
                if (key.startsWith("$")) {
                    Object value = operation(key.substring(1), entry.getValue(), local);
                    if (map.size() == 1) return value;
                    result.put(key,await(value, local));
                } else {
                    Object value = await(eval(entry.getValue(),local), local);
                    local.values.put(key,value); result.put(key,value);
                }
            }
            return result;
        }
        if (ast instanceof List<?> list) {
            List<Object> result = new StructuredList();
            for (Object item : list) result.add(eval(item, scope));
            for (int i = 0; i < result.size(); i++) result.set(i, await(result.get(i), scope));
            return result;
        }
        if (ast == null || ast instanceof String || ast instanceof Number || ast instanceof Boolean) return ast;
        throw new IllegalArgumentException("Invalid AST value");
    }
    private Object operation(String path, Object arg, Scope scope) throws ReflectiveOperationException {
        Scope binding = scope.find(path);
        if (binding != null) {
            Object current = binding.values.get(path);
            if (current instanceof ASTFunction function) return call(function, args(arg, scope));
            Object value = eval(arg,scope); binding.values.put(path,value); return value;
        }
        // Resolve constructors only when the complete class path is explicitly authorized.
        Class<?> constructor = null;
        if (scope.find(path.substring(0, path.indexOf('.') < 0 ? path.length() : path.indexOf('.'))) == null && allowed.contains(path)) {
            try { constructor = type(path); } catch (ClassNotFoundException ignored) {}
        }
        if (constructor != null) return invoke((Object[])constructor.getConstructors(), null, args(arg,scope));
        if (path.indexOf('.') < 0) throw new SecurityException("Unauthorized constructor: " + path);
        Target t = target(path,scope);
        member(t.type,t.name);
        List<Method> methods = new ArrayList<>();
        boolean unauthorizedMethod = false;
        for (Method m : t.type.getMethods()) {
            if (m.getName().equals(t.name) && Modifier.isStatic(m.getModifiers()) == (t.receiver == null)
                    && !m.isBridge() && !m.isSynthetic() && Modifier.isPublic(m.getDeclaringClass().getModifiers())) {
                if (allowed.contains(m.getDeclaringClass().getName())
                        && allowed.contains(m.getDeclaringClass().getName()+"."+t.name)) methods.add(m);
                else unauthorizedMethod = true;
            }
        }
        if (!methods.isEmpty()) {
            Object[] arguments = args(arg, scope);
            Tasks previous = currentTasks.get();
            currentTasks.set(scope.tasks);
            try {
                return invoke(methods.toArray(new Method[methods.size()]), t.receiver, arguments);
            } finally {
                if (previous == null) currentTasks.remove();
                else currentTasks.set(previous);
            }
        }
        Field f;
        try { f = field(t); }
        catch (NoSuchFieldException e) {
            if (unauthorizedMethod) throw new SecurityException("Unauthorized method: " + path);
            throw e;
        }
        if (Modifier.isFinal(f.getModifiers())) throw new SecurityException("Final field: " + path);
        Object value = convert(eval(arg,scope),f.getType()).value;
        f.set(t.receiver,value); return value;
    }
    private static final Object[] EMPTY_ARGS = new Object[0];
    private Object[] args(Object arg, Scope scope) throws ReflectiveOperationException {
        if (!(arg instanceof List<?> list)) return new Object[]{eval(arg,scope)};
        if (list.isEmpty()) return EMPTY_ARGS;
        Object[] result = new Object[list.size()];
        for (int i=0;i<result.length;i++) result[i]=eval(list.get(i),scope);
        return result;
    }
    private record Conversion(Object value,int rank) {}
    private static final Map<Class<?>, Class<?>> BOXES;
    private static final List<Class<?>> NUMERIC_ORDER;
    static {
        Map<Class<?>,Class<?>> boxes = new HashMap<>();
        boxes.put(boolean.class,Boolean.class); boxes.put(char.class,Character.class);
        boxes.put(byte.class,Byte.class); boxes.put(short.class,Short.class);
        boxes.put(int.class,Integer.class); boxes.put(long.class,Long.class);
        boxes.put(float.class,Float.class); boxes.put(double.class,Double.class);
        BOXES = Collections.unmodifiableMap(boxes);
        NUMERIC_ORDER = Collections.unmodifiableList(Arrays.asList(
                Byte.class, Short.class, Integer.class, Long.class, Float.class, Double.class));
    }
    private static Class<?> box(Class<?> t) {
        return t.isPrimitive() ? BOXES.get(t) : t;
    }
    private static boolean widens(Class<?> from, Class<?> to) {
        from = box(from); to = box(to);
        if (from == to) return false;
        if (from == Character.class) return to == Integer.class || to == Long.class
                || to == Float.class || to == Double.class;
        int a = NUMERIC_ORDER.indexOf(from), b = NUMERIC_ORDER.indexOf(to);
        return a >= 0 && b > a;
    }
    private Conversion convert(Object v, Class<?> t) {
        if (v == null && !t.isPrimitive()) return new Conversion(null,2);
        if (v != null) {
            Class<?> source = v.getClass(), b = box(t);
            if (source==t) return new Conversion(v,0);
            if (source==b) return new Conversion(v,1);
            if (v instanceof ASTFunction function) {
                if (!t.isInterface() || !Modifier.isPublic(t.getModifiers()) || !allowed.contains(t.getName()))
                    throw new IllegalArgumentException("Unauthorized or incompatible callback interface");
                Method callback = null;
                for (Method method : t.getMethods()) {
                    if (!Modifier.isAbstract(method.getModifiers())) continue;
                    String name = method.getName();
                    Class<?>[] parameters = method.getParameterTypes();
                    if ((parameters.length == 0 && ("toString".equals(name) || "hashCode".equals(name)))
                            || (parameters.length == 1 && "equals".equals(name)
                                    && parameters[0] == Object.class)) continue;
                    if (callback != null && (!callback.getName().equals(method.getName())
                            || !Arrays.equals(callback.getParameterTypes(), method.getParameterTypes())))
                        throw new IllegalArgumentException("Expected a functional interface");
                    callback = method;
                }
                if (callback == null || !allowed.contains(t.getName() + "." + callback.getName())
                        || !allowed.contains(callback.getDeclaringClass().getName())
                        || !allowed.contains(callback.getDeclaringClass().getName() + "." + callback.getName()))
                    throw new IllegalArgumentException("Unauthorized or incompatible callback method");
                if (function.async && !callback.getReturnType().isAssignableFrom(FutureTask.class))
                    throw new IllegalArgumentException("Async callback requires a compatible Future return type");
                final Method target = callback;
                Object proxy = Proxy.newProxyInstance(t.getClassLoader(), new Class<?>[]{t}, (self, method, arguments) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        switch (method.getName()) {
                            case "equals": return self == arguments[0];
                            case "hashCode": return System.identityHashCode(self);
                            case "toString": return "ASTFunction";
                        }
                    }
                    if (!method.getName().equals(target.getName())
                            || !Arrays.equals(method.getParameterTypes(), target.getParameterTypes()))
                        throw new UnsupportedOperationException("Unsupported callback method");
                    Object result = call(function, arguments == null ? EMPTY_ARGS : arguments);
                    return method.getReturnType() == void.class ? null : convert(result, method.getReturnType()).value;
                });
                return new Conversion(proxy,4);
            }
            if (t.isInstance(v)) return new Conversion(v,2);
            if (t.isArray() && v instanceof List<?> l) {
                Object a=Array.newInstance(t.getComponentType(),l.size());
                for(int i=0;i<l.size();i++) Array.set(a,i,convert(l.get(i),t.getComponentType()).value);
                return new Conversion(a,4);
            }
            if (b==Character.class && v instanceof String s && s.length()==1) return new Conversion(s.charAt(0),4);
            if (v instanceof Character c && t.isPrimitive() && widens(Character.class,t))
                return new Conversion(convert((int)c,t).value,3);
            if (v instanceof Number n) {
                try {
                    Object x=null;
                    if (b==Float.class || b==Double.class) {
                        boolean widening = t.isPrimitive() && widens(source,t);
                        if (b==Float.class && (widening || Float.isFinite(n.floatValue())))
                            return new Conversion(n.floatValue(),widening ? 3 : 4);
                        if (b==Double.class && (widening || Double.isFinite(n.doubleValue())))
                            return new Conversion(n.doubleValue(),widening ? 3 : 4);
                        throw new IllegalArgumentException("Nonfinite conversion");
                    }
                    BigDecimal d=new BigDecimal(n.toString());
                    if(b==Byte.class)x=d.byteValueExact(); else if(b==Short.class)x=d.shortValueExact();
                    else if(b==Integer.class)x=d.intValueExact(); else if(b==Long.class)x=d.longValueExact();
                    if(x!=null)return new Conversion(x,t.isPrimitive() && widens(source,t) ? 3 : 4);
                } catch(ArithmeticException | NumberFormatException ignored) {}
            }
        }
        throw new IllegalArgumentException("Cannot convert to " + t.getName());
    }
    private record Match(Object executable,Object[] args,int[] ranks,Class<?>[] types) {}
    private static boolean better(Match a,Match b) {
        boolean strict=false;
        for(int i=0;i<a.ranks.length;i++){if(a.ranks[i]>b.ranks[i])return false;strict|=a.ranks[i]<b.ranks[i];}
        if(strict)return true;
        Class<?>[] x=a.types,y=b.types;
        if(x.length!=y.length)return false;
        for(int i=0;i<x.length;i++){if(x[i]==y[i])continue;if(!y[i].isAssignableFrom(x[i]) && !(x[i].isPrimitive() && y[i].isPrimitive() && widens(x[i],y[i])))return false;strict=true;}
        return strict;
    }
    private static Object invokeCandidate(Object candidate,Object receiver,Object[] args) throws ReflectiveOperationException {
        return candidate instanceof Method method ? method.invoke(receiver,args) : ((Constructor<?>)candidate).newInstance(args);
    }
    private Match select(Object[] candidates, Object[] args, boolean expand) {
        List<Match> matches = new ArrayList<>();
        for (Object candidate : candidates) {
            Class<?>[] types;
            if (candidate instanceof Method method) {
                // operation() already filters synthetic and bridge methods.
                if (expand && !method.isVarArgs()) continue;
                types = method.getParameterTypes();
            } else {
                Constructor<?> constructor = (Constructor<?>)candidate;
                if (constructor.isSynthetic() || (expand && !constructor.isVarArgs())) continue;
                types = constructor.getParameterTypes();
            }
            int fixed = types.length - (expand ? 1 : 0);
            if (expand ? args.length < fixed : args.length != fixed) continue;
            Object[] packed = new Object[types.length];
            int[] ranks = new int[args.length];
            Class<?> component = expand ? types[fixed].getComponentType() : null;
            try {
                Object tail = expand ? Array.newInstance(component, args.length-fixed) : null;
                for (int i=0;i<args.length;i++) {
                    Conversion c = convert(args[i], i<fixed ? types[i] : component);
                    ranks[i] = c.rank;
                    if (i<fixed) packed[i] = c.value; else Array.set(tail,i-fixed,c.value);
                }
                if (expand) {
                    packed[fixed] = tail;
                    types = Arrays.copyOf(types, args.length+1);
                    Arrays.fill(types, fixed, types.length, component);
                }
                matches.add(new Match(candidate,packed,ranks,types));
            } catch (IllegalArgumentException ignored) {}
        }
        Match best = null;
        outer: for (Match m : matches) {
            for (Match other : matches) if (other != m && better(other,m)) continue outer;
            if (best != null) throw new IllegalArgumentException(expand ? "Ambiguous varargs overload" : "Ambiguous overload");
            best = m;
        }
        return best;
    }
    private Object invoke(Object[] candidates,Object receiver,Object[] args) throws ReflectiveOperationException {
        Match best = select(candidates,args,false);
        if (best == null) best = select(candidates,args,true);
        if (best == null) throw new IllegalArgumentException("No compatible overload");
        return invokeCandidate(best.executable,receiver,best.args);
    }
}
