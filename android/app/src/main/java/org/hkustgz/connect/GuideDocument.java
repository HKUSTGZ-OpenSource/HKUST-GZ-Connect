package org.hkustgz.connect;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

/** One immutable public file. Never consult user input, connection state or the clipboard. */
final class GuideDocument {
    private static final String NAME = "network-integration.md";
    private final byte[] bytes;
    final String text;

    private GuideDocument(byte[] data) throws IOException {
        bytes = data;
        text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
        if (!text.startsWith("# ") || !text.endsWith("\n")) throw new IOException();
    }

    static GuideDocument read(Context context) throws IOException {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        try (InputStream input = context.getAssets().open(NAME)) {
            byte[] block = new byte[4096];
            int count;
            while ((count = input.read(block)) != -1) {
                if (data.size() + count > 64 * 1024) throw new IOException();
                data.write(block, 0, count);
            }
        }
        return new GuideDocument(data.toByteArray());
    }

    void copy(Context owner) {
        ClipboardManager manager = owner.getSystemService(ClipboardManager.class);
        manager.setPrimaryClip(ClipData.newPlainText(NAME, text));
    }

    static Intent destination() {
        return new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("text/markdown").putExtra(Intent.EXTRA_TITLE, NAME);
    }

    void save(ContentResolver resolver, Uri destination) throws IOException {
        if (destination == null || !ContentResolver.SCHEME_CONTENT.equals(destination.getScheme())) {
            throw new IOException();
        }
        try (OutputStream output = resolver.openOutputStream(destination, "wt")) {
            if (output == null) throw new IOException();
            output.write(bytes);
        }
    }
}
