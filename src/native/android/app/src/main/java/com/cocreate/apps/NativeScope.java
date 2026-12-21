package com.cocreate.apps;

import java.util.HashMap;
import java.util.Map;

final class NativeScope {
    private final NativeScope parent;
    private final Map<String, Object> values = new HashMap<>();

    NativeScope() {
        this(null);
    }

    private NativeScope(NativeScope parent) {
        this.parent = parent;
    }

    NativeScope child() {
        return new NativeScope(this);
    }

    boolean contains(String name) {
        return values.containsKey(name) || (parent != null && parent.contains(name));
    }

    Object get(String name) {
        if (values.containsKey(name)) return values.get(name);
        if (parent != null) return parent.get(name);
        throw new IllegalArgumentException("Unknown native reference: " + name);
    }

    void set(String name, Object value) {
        values.put(name, value);
    }
}
