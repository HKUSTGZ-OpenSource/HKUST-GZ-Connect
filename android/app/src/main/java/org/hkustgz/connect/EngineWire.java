package org.hkustgz.connect;

import java.io.DataInputStream;
import java.io.IOException;
import org.hkustgz.connect.CampusConnection.Failure;

/** Version 1 of the app's private, two-direction, length-prefixed engine pipe. */
final class EngineWire {
    static final int HELLO = 1, AUTH = 2, PREPARING = 3, READY = 4, PACKET = 5, DNS_QUERY = 6, CLOSED = 7, RETIRING = 8;
    static final int LOGIN = 1, INGRESS = 2, DNS_REPLY = 3, STOP = 4;
    static final int MTU = 1400;
    static final byte[] HALT = {STOP, 0, 0};

    static byte[] frame(int kind, byte[] payload, int length) {
        if (length < 0 || length > 4100 || length > payload.length) throw new IllegalArgumentException();
        byte[] result = new byte[length + 3];
        result[0] = (byte) kind;
        result[1] = (byte) (length >>> 8);
        result[2] = (byte) length;
        System.arraycopy(payload, 0, result, 3, length);
        return result;
    }

    static byte[] dnsReply(int id, byte[] response) {
        if (response.length > 4096) throw new IllegalArgumentException();
        byte[] payload = new byte[4 + response.length];
        for (int i = 0; i < 4; i++) payload[i] = (byte) (id >>> (24 - i * 8));
        System.arraycopy(response, 0, payload, 4, response.length);
        return frame(DNS_REPLY, payload, payload.length);
    }

    static void hello(DataInputStream input) throws IOException {
        if (input.readUnsignedByte() != HELLO || input.readUnsignedShort() != 1
                || input.readUnsignedByte() != 1) throw new IOException();
    }

    static Failure failure(int code) throws IOException {
        switch (code) {
            case 0: return Failure.NONE;
            case 1: return Failure.INVALID_INPUT;
            case 2: return Failure.AUTH_REJECTED;
            case 3: return Failure.AUTH_UNKNOWN;
            case 4: return Failure.AUTH_UNSUPPORTED;
            case 5: return Failure.GATEWAY;
            case 6: return Failure.TUNNEL;
            case 7: return Failure.ENGINE;
            default: throw new IOException();
        }
    }

    private EngineWire() {}
}
