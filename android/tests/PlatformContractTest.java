package org.hkustgz.connect;

import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.util.Arrays;
import org.hkustgz.connect.CampusConnection.Failure;

/** Host-only checks of the real route mask, private framing and typed status codes. */
public final class PlatformContractTest {
    private static void check(boolean pass) {
        if (!pass) throw new AssertionError();
    }

    private static boolean overlap(int prefix, int a, int b, int c, int d) {
        return Underlay.overlaps(new byte[] {(byte) a, (byte) b, (byte) c, (byte) d}, prefix);
    }

    private static boolean accepts(byte[] bytes) {
        try {
            EngineWire.hello(new DataInputStream(new ByteArrayInputStream(bytes)));
            return true;
        } catch (IOException expected) {
            return false;
        }
    }

    public static void main(String[] args) throws IOException {
        check(Underlay.PREFIX == 20 && Underlay.SUBNET.equals("198.18.0.0"));
        check(Underlay.DNS.equals("198.18.0.1") && Underlay.CLIENT.equals("198.18.0.2"));
        check(!overlap(0, 0, 0, 0, 0));
        check(!Underlay.overlaps(new byte[16], 64));
        check(overlap(15, 198, 18, 0, 0));
        check(overlap(16, 198, 18, 0, 0));
        check(overlap(20, 198, 18, 0, 0));
        check(overlap(24, 198, 18, 15, 0));
        check(overlap(32, 198, 18, 15, 255));
        check(!overlap(32, 198, 18, 16, 0));
        check(!overlap(16, 198, 19, 0, 0));
        check(!overlap(8, 10, 0, 0, 0));

        byte[] hello = {1, 0, 1, 1};
        check(accepts(hello));
        for (int i = 0; i < hello.length; i++) {
            check(!accepts(Arrays.copyOf(hello, i)));
            byte[] wrong = hello.clone();
            wrong[i] ^= 1;
            check(!accepts(wrong));
        }
        check(EngineWire.MTU == 1400);
        check(Arrays.equals(EngineWire.HALT, new byte[] {4, 0, 0}));
        byte[] reply = EngineWire.dnsReply(0x01020304, new byte[4096]);
        check(reply.length == 4103);
        check(Arrays.equals(Arrays.copyOf(reply, 7), new byte[] {3, 16, 4, 1, 2, 3, 4}));
        try {
            EngineWire.dnsReply(1, new byte[4097]);
            throw new AssertionError();
        } catch (IllegalArgumentException expected) { }
        Failure[] failures = {Failure.NONE, Failure.INVALID_INPUT, Failure.AUTH_REJECTED,
                Failure.AUTH_UNKNOWN, Failure.AUTH_UNSUPPORTED, Failure.GATEWAY,
                Failure.TUNNEL, Failure.ENGINE};
        for (int code = 0; code < failures.length; code++) {
            check(EngineWire.failure(code) == failures[code]);
        }
        try {
            EngineWire.failure(8);
            throw new AssertionError();
        } catch (IOException expected) { }
        System.out.println("Android route and engine framing contracts passed");
    }
}
