package org.hkustgz.connect;

import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharsetEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

final class CampusInput {
    private CampusInput() {}

    // Read Editable directly. Avoid an immutable String containing the password.
    static byte[] encode(CharSequence input) {
        if (input.length() < 1 || input.length() > 1024) return null;
        for (int i = 0; i < input.length(); ++i) {
            char c = input.charAt(i);
            if (c == 0 || c == '\r' || c == '\n') return null;
        }
        ByteBuffer bytes = ByteBuffer.allocate(1024);
        try {
            CharsetEncoder encoder = StandardCharsets.UTF_8.newEncoder();
            if (!encoder.encode(CharBuffer.wrap(input), bytes, true).isUnderflow()
                    || !encoder.flush(bytes).isUnderflow()) return null;
            return Arrays.copyOf(bytes.array(), bytes.position());
        } finally {
            Arrays.fill(bytes.array(), (byte) 0);
        }
    }
}
