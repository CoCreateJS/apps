package com.cocreate.apps;

final class AndroidRequestValidationHarness {
    private static int passed;

    private static void expect(String name, String expected, String route, Object uuid, Object response,
            boolean hasClientId, Object clientId, boolean hasFrameId, Object frameId,
            boolean hasPayload, boolean androidEnabled) {
        String actual = NativeDispatcher.requestError(route, uuid, response, hasClientId, clientId,
                hasFrameId, frameId, hasPayload, androidEnabled);
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(name + ": expected " + expected + ", got " + actual);
        }
        passed++;
    }

    public static void main(String[] args) {
        expect("valid Android request", null, "apps.android", "id", false,
                false, null, false, null, true, true);
        expect("absent correlation fields", null, "apps.android", "id", false,
                false, null, false, null, true, true);
        expect("valid string correlation fields", null, "apps.android", "id", false,
                true, "", true, "frame", true, true);
        expect("explicit null clientId", "INVALID_REQUEST", "apps.android", "id", false,
                true, null, false, null, true, true);
        expect("non-string clientId", "INVALID_REQUEST", "apps.android", "id", false,
                true, 7, false, null, true, true);
        expect("non-string frameId", "INVALID_REQUEST", "apps.android", "id", false,
                false, null, true, false, true, true);
        expect("both correlation fields malformed", "INVALID_REQUEST", "apps.android", "id", false,
                true, null, true, 7, true, true);
        expect("valid foreign iOS request", "UNSUPPORTED_PLATFORM", "apps.ios", "id", false,
                false, null, false, null, true, true);
        expect("valid foreign Windows request", "UNSUPPORTED_PLATFORM", "apps.windows", "id", false,
                false, null, false, null, true, true);
        expect("foreign iOS request missing payload", "INVALID_REQUEST", "apps.ios", "id", false,
                false, null, false, null, false, true);
        expect("foreign Windows request missing payload", "INVALID_REQUEST", "apps.windows", "id", false,
                false, null, false, null, false, true);
        expect("unknown execution route", "INVALID_REQUEST", "apps.unknown", "id", false,
                false, null, false, null, true, true);
        expect("non-string execution route", "INVALID_REQUEST", null, "id", false,
                false, null, false, null, true, true);
        expect("disabled Android capability", "CAPABILITY_DENIED", "apps.android", "id", false,
                false, null, false, null, true, false);
        expect("malformed correlation precedes foreign route handling", "INVALID_REQUEST", "apps.ios", "id", false,
                true, 7, false, null, true, true);
        expect("Android payload is required", "INVALID_REQUEST", "apps.android", "id", false,
                false, null, false, null, false, true);
        expect("response envelope is not an execution request", "INVALID_REQUEST", "apps.android", "id", true,
                false, null, false, null, true, true);
        expect("empty uuid is invalid", "INVALID_REQUEST", "apps.android", "  ", false,
                false, null, false, null, true, true);
        System.out.println("AndroidRequestValidationHarness: " + passed + "/" + passed + " checks passed");
    }
}
