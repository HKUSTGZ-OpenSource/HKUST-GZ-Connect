package org.hkustgz.connect;

/** Executes the production version/reminder policy without Android or network dependencies. */
public final class UpdateVersionTest {
    private static int checks;
    private static void check(boolean condition) {
        checks++;
        if (!condition) throw new AssertionError("Update policy check " + checks);
    }

    public static void main(String[] args) {
        check(ReleaseVersion.parse("v2.2.10").compareTo(ReleaseVersion.parse("2.2.9")) > 0);
        check(ReleaseVersion.parse("2.10.0").compareTo(ReleaseVersion.parse("2.9.99")) > 0);
        check(ReleaseVersion.parse("2.2.2").compareTo(ReleaseVersion.parse("v2.2.2")) == 0);
        for (String bad : new String[] {null, "", "2.2", "2.2.2-beta", "2.2.0_final", "2.2.2+1",
                "2.02.2", "v2.2.2/../../bad", "2.2.2\n", "2148.0.0", "999999999.0.0"})
            check(ReleaseVersion.parse(bad) == null);
        check(ReleaseVersion.shouldRemind("2.2.1", "v2.2.2", true, ""));
        check(!ReleaseVersion.shouldRemind("2.2.1", "2.2.2", false, ""));
        check(!ReleaseVersion.shouldRemind("2.2.1", "2.2.2", true, "v2.2.2"));
        check(ReleaseVersion.shouldRemind("2.2.1", "2.2.3", true, "2.2.2"));
        check(!ReleaseVersion.shouldRemind("2.2.2", "2.2.1", true, ""));
        check(!ReleaseVersion.shouldRemind("2.2.2", "2.2.2", true, ""));
        check(!ReleaseVersion.shouldRemind("unknown", "2.2.2", true, ""));
        check(!ReleaseVersion.shouldRemind("2.2.1", "unknown", true, ""));
        check(ReleaseVersion.elapsed(10000, 0, 1000));
        check(!ReleaseVersion.elapsed(10000, 9500, 1000));
        check(ReleaseVersion.elapsed(10000, 9000, 1000));
        check(ReleaseVersion.elapsed(10000, 11000, 1000));
        System.out.println("Android update policy: " + checks + " checks passed");
    }
}
