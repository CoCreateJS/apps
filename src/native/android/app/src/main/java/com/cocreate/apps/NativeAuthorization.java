package com.cocreate.apps;

import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

final class NativeAuthorization {
    private final Set<String> allowed;

    NativeAuthorization(Set<String> allowed) {
        this.allowed = Collections.unmodifiableSet(new HashSet<>(allowed));
    }

    void require(String operation) {
        if (operation == null || !allowed.contains(operation)) {
            throw new SecurityException("Native operation is not authorized");
        }
    }
}
