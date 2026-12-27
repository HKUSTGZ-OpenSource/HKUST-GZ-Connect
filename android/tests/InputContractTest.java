package org.hkustgz.connect;

import java.util.Arrays;

public final class InputContractTest {
    public static void main(String[] args) {
        check(CampusInput.encode("") == null);
        check(CampusInput.encode("abc\r") == null);
        check(CampusInput.encode("abc\n") == null);
        check(CampusInput.encode("abc\0") == null);
        check(CampusInput.encode("\udc00") == null);
        check(CampusInput.encode("\ud800") == null);
        check(CampusInput.encode("文".repeat(342)) == null);
        check(CampusInput.encode("x".repeat(1025)) == null);
        check(CampusInput.encode("x".repeat(1024)).length == 1024);
        check(CampusInput.encode("文".repeat(341) + "x").length == 1024);
        check(Arrays.equals(CampusInput.encode(" a "), new byte[] {32, 97, 32}));
        check(Arrays.equals(CampusInput.encode("校"), new byte[] {-26, -96, -95}));
        check(Arrays.equals(CampusInput.encode("🌟"), new byte[] {-16, -97, -116, -97}));
        System.out.println("13 input boundary checks passed");
    }

    private static void check(boolean value) {
        if (!value) throw new AssertionError();
    }
}
