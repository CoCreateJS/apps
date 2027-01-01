package com.cocreate.apps;

public final class AppEntryUrlValidation {
    private static void expect(String entry, String expected) {
        String actual = AppEntryUrl.toLaunchUrl("https://appassets.androidplatform.net", AppEntryUrl.parseLocal(entry));
        if (!expected.equals(actual)) throw new AssertionError(entry + " -> " + actual + ", expected " + expected);
    }

    private static void rejects(String entry) {
        try {
            AppEntryUrl.parseLocal(entry);
            throw new AssertionError("Expected rejection: " + entry);
        } catch (IllegalArgumentException expected) {}
    }

    public static void main(String[] args) {
        expect("index.html", "https://appassets.androidplatform.net/index.html");
        expect("admin/index.html", "https://appassets.androidplatform.net/admin/index.html");
        expect("admin/index.html?view=dashboard", "https://appassets.androidplatform.net/admin/index.html?view=dashboard");
        expect("admin/index.html#settings", "https://appassets.androidplatform.net/admin/index.html#settings");
        expect("admin/index.html?view=dashboard#settings", "https://appassets.androidplatform.net/admin/index.html?view=dashboard#settings");
        expect("pages/my%20page.html", "https://appassets.androidplatform.net/pages/my%20page.html");
        expect("pages/%E2%9C%93.html", "https://appassets.androidplatform.net/pages/%E2%9C%93.html");
        expect("pages/my%23page%3F.html", "https://appassets.androidplatform.net/pages/my%23page%3F.html");
        expect("pages/100%25.html", "https://appassets.androidplatform.net/pages/100%25.html");
        for (String entry : new String[] { "", "?view=dashboard", "#settings", "/admin/index.html", "../index.html",
                "%2e%2e/index.html", "admin/%2Fsecret.html", "admin/%5csecret.html", "admin/%3Asecret.html",
                "admin//index.html", "https://example.test/index.html", "//example.test/index.html", "broken%2.html" }) rejects(entry);
        System.out.println("Android AppEntryUrl validation passed");
    }
}
