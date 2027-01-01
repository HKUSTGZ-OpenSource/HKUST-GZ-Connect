package org.hkustgz.connect;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Stable Android release identity; display names never participate in comparison. */
final class ReleaseVersion implements Comparable<ReleaseVersion> {
    private static final Pattern FORMAT = Pattern.compile(
            "v?([1-9][0-9]{0,3})\\.(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,2})");
    final String name;
    private final long code;

    private ReleaseVersion(String name, long code) {
        this.name = name;
        this.code = code;
    }

    static ReleaseVersion parse(String value) {
        if (value == null || value.length() > 16) return null;
        Matcher parts = FORMAT.matcher(value);
        if (!parts.matches()) return null;
        long code = Long.parseLong(parts.group(1)) * 1_000_000
                + Long.parseLong(parts.group(2)) * 1_000 + Long.parseLong(parts.group(3));
        if (code > 2_100_000_000L) return null;
        return new ReleaseVersion(parts.group(1) + "." + parts.group(2) + "." + parts.group(3), code);
    }

    @Override public int compareTo(ReleaseVersion other) {
        return Long.compare(code, other.code);
    }

    static boolean shouldRemind(String current, String latest, boolean enabled, String skipped) {
        ReleaseVersion installed = parse(current), offered = parse(latest), ignored = parse(skipped);
        return enabled && installed != null && offered != null && offered.compareTo(installed) > 0
                && (ignored == null || offered.compareTo(ignored) != 0);
    }

    static boolean elapsed(long now, long previous, long interval) {
        return previous <= 0 || previous > now || now - previous >= interval;
    }
}
