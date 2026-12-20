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
}
