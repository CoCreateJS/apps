package com.cocreate.apps;

final class NativeOperators {
    private final NativeAuthorization authorization;

    NativeOperators(NativeAuthorization authorization) {
        this.authorization = authorization;
    }

    String resolve(String operator) {
        if (operator == null || !operator.startsWith("$")) {
            throw new IllegalArgumentException("Invalid native operator");
        }
        String path = operator.substring(1);
        if (!path.matches("[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)+")) {
            throw new IllegalArgumentException("Invalid native operator path");
        }
        authorization.require(path);
        return path;
    }
    Class<?> resolveClass(String className) throws ClassNotFoundException {
        String path = resolve("$" + className);
        Class<?> type = Class.forName(path, false, NativeOperators.class.getClassLoader());
        if (!java.lang.reflect.Modifier.isPublic(type.getModifiers())) {
            throw new SecurityException("Native class is not public");
        }
        return type;
    }
    java.lang.reflect.Constructor<?>[] resolveConstructors(String operator)
            throws ClassNotFoundException {
        String path = resolve(operator);
        Class<?> type = resolveClass(path);
        int modifiers = type.getModifiers();
        if (type.isInterface() || type.isEnum()
                || java.lang.reflect.Modifier.isAbstract(modifiers)) {
            throw new IllegalArgumentException("Native class cannot be constructed");
        }
        java.util.List<java.lang.reflect.Constructor<?>> constructors = new java.util.ArrayList<>();
        for (java.lang.reflect.Constructor<?> constructor : type.getConstructors()) {
            if (!constructor.isSynthetic()) constructors.add(constructor);
        }
        return constructors.toArray(new java.lang.reflect.Constructor<?>[0]);
    }

    java.lang.reflect.Method[] resolveStaticMethods(String operator)
            throws ClassNotFoundException {
        String path = resolve(operator);
        int separator = path.lastIndexOf('.');
        Class<?> type = resolveClass(path.substring(0, separator));
        String name = path.substring(separator + 1);
        java.util.List<java.lang.reflect.Method> methods = new java.util.ArrayList<>();
        for (java.lang.reflect.Method method : type.getDeclaredMethods()) {
            int modifiers = method.getModifiers();
            if (method.getName().equals(name)
                    && java.lang.reflect.Modifier.isPublic(modifiers)
                    && java.lang.reflect.Modifier.isStatic(modifiers)
                    && !method.isBridge() && !method.isSynthetic()) {
                methods.add(method);
            }
        }
        return methods.toArray(new java.lang.reflect.Method[0]);
    }
    java.lang.reflect.Method[] resolveInstanceMethods(Object receiver, String name) {
        if (receiver == null || receiver == org.json.JSONObject.NULL
                || name == null || !name.matches("[A-Za-z_][A-Za-z0-9_]*")) {
            throw new IllegalArgumentException("Invalid native instance method");
        }
        Class<?> type = receiver.getClass();
        authorization.require(type.getName());
        authorization.require(type.getName() + "." + name);
        java.util.List<java.lang.reflect.Method> methods = new java.util.ArrayList<>();
        for (java.lang.reflect.Method method : type.getMethods()) {
            int modifiers = method.getModifiers();
            if (method.getName().equals(name)
                    && java.lang.reflect.Modifier.isPublic(modifiers)
                    && !java.lang.reflect.Modifier.isStatic(modifiers)
                    && java.lang.reflect.Modifier.isPublic(method.getDeclaringClass().getModifiers())
                    && !method.isBridge() && !method.isSynthetic()) {
                authorization.require(method.getDeclaringClass().getName());
                authorization.require(method.getDeclaringClass().getName() + "." + name);
                methods.add(method);
            }
        }
        return methods.toArray(new java.lang.reflect.Method[0]);
    }
}
