package com.cocreate.apps;

import java.net.URI;
import java.net.URISyntaxException;

final class AppEntryUrl {
    private AppEntryUrl() {}

    static URI parseLocal(String entry) {
        final URI parsed;
        try {
            parsed = new URI(entry);
        } catch (URISyntaxException exception) {
            throw new IllegalArgumentException("Invalid application entry", exception);
        }
        String path = parsed.getRawPath();
        if (parsed.isAbsolute() || parsed.getRawAuthority() != null || path == null || path.isEmpty()
                || path.startsWith("/")) throw new IllegalArgumentException("Invalid application entry");
        for (String segment : path.split("/", -1)) {
            if (segment.isEmpty()) throw new IllegalArgumentException("Invalid application entry");
            final String decoded;
            try {
                decoded = new URI("https://entry.invalid/" + segment).getPath().substring(1);
            } catch (URISyntaxException exception) {
                throw new IllegalArgumentException("Invalid application entry", exception);
            }
            if (decoded.isEmpty() || ".".equals(decoded) || "..".equals(decoded)
                    || decoded.indexOf('/') >= 0 || decoded.indexOf('\\') >= 0
                    || decoded.indexOf(':') >= 0 || decoded.indexOf(0) >= 0)
                throw new IllegalArgumentException("Invalid application entry");
        }
        return parsed;
    }

    static String toLaunchUrl(String origin, URI entry) {
        return URI.create(origin + "/").resolve(entry).toASCIIString();
    }
}
