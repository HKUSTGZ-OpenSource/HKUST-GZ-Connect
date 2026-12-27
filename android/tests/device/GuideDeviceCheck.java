package org.hkustgz.connect;

import android.app.ActivityManager;
import android.app.AlertDialog;
import android.app.Instrumentation;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentProvider;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.PowerManager;
import android.view.Window;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicBoolean;

/** The dedicated emulator has a fresh clipboard. Never run on a personal device. */
final class GuideDeviceCheck {
    private static final String FILE = "network-integration.md";
    private static final Uri LOCATION = Uri.parse("content://isolated.test/document");

    static String run(Instrumentation runner, MainActivity activity) throws Exception {
        GuideDocument document = GuideDocument.read(activity);
        byte[] packaged;
        try (InputStream in = activity.getAssets().open(FILE)) {
            ByteArrayOutputStream plain = new ByteArrayOutputStream();
            byte[] buffer = new byte[1024];
            int n;
            while ((n = in.read(buffer)) != -1) plain.write(buffer, 0, n);
            packaged = plain.toByteArray();
        }
        check(Arrays.equals(packaged, document.text.getBytes(StandardCharsets.UTF_8)));
        Intent picker = GuideDocument.destination();
        check(Intent.ACTION_CREATE_DOCUMENT.equals(picker.getAction()));
        check(picker.hasCategory(Intent.CATEGORY_OPENABLE));
        check("text/markdown".equals(picker.getType()) && FILE.equals(picker.getStringExtra(Intent.EXTRA_TITLE)));
        File output = File.createTempFile("offline-guide-", ".md", activity.getCacheDir());
        try {
            ContentResolver resolver = ContentResolver.wrap(new Destination(output));
            try {
                document.save(resolver, Uri.fromFile(output));
                throw new AssertionError();
            } catch (IOException expected) { }
            document.save(resolver, LOCATION);
            check(Arrays.equals(packaged, Files.readAllBytes(output.toPath())));
        } finally {
            Files.deleteIfExists(output.toPath());
        }
        AlertDialog[] dialog = new AlertDialog[1];
        String[] observed = new String[1];
        AtomicBoolean saved = new AtomicBoolean();
        AtomicBoolean shown = new AtomicBoolean();
        runner.runOnMainSync(() -> dialog[0] = GuidePanel.show(activity, document, () -> saved.set(true), null));
        runner.waitForIdleSync();
        try {
            runner.runOnMainSync(() -> {
                observed[0] = backdrop(activity, dialog[0].getWindow());
                TextView body = dialog[0].findViewById(R.id.guide_body);
                shown.set(document.text.contentEquals(body.getText()));
                dialog[0].findViewById(R.id.guide_save).performClick();
                dialog[0].findViewById(R.id.guide_copy).performClick();
            });
            check(saved.get() && shown.get() && observed[0] != null);
            ClipboardManager manager = activity.getSystemService(ClipboardManager.class);
            ClipData clip = manager.getPrimaryClip();
            check(clip != null && clip.getItemCount() == 1);
            check(document.text.contentEquals(clip.getItemAt(0).getText()));
            manager.clearPrimaryClip();
            return observed[0];
        } finally {
            runner.runOnMainSync(() -> dialog[0].dismiss());
            runner.waitForIdleSync();
        }
    }

    // Inspect window parameters only. This cannot prove how a particular GPU renders blur.
    private static String backdrop(MainActivity activity, Window window) {
        float dim = window.getAttributes().dimAmount;
        if (dim >= 0.4f && window.getDecorView().getBackground().getAlpha() == 255) {
            return "opaque-fallback";
        }
        if (Build.VERSION.SDK_INT >= 31 && !activity.getSystemService(ActivityManager.class).isLowRamDevice()
                && !activity.getSystemService(PowerManager.class).isPowerSaveMode()
                && activity.getWindowManager().isCrossWindowBlurEnabled() && dim < 0.4f) {
            return "blur-requested";
        }
        return null;
    }

    private static void check(boolean pass) {
        if (!pass) throw new AssertionError();
    }

    /** An in-process SAF destination. No exported provider or external storage permission. */
    private static final class Destination extends ContentProvider {
        private final File output;
        Destination(File output) { this.output = output; }
        @Override public boolean onCreate() { return true; }
        @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
            if (!LOCATION.equals(uri) || !"wt".equals(mode)) throw new FileNotFoundException();
            return ParcelFileDescriptor.open(output, ParcelFileDescriptor.parseMode(mode));
        }
        @Override public String getType(Uri uri) { return "text/markdown"; }
        @Override public Cursor query(Uri uri, String[] fields, String where, String[] args, String sort) { return null; }
        @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
        @Override public int update(Uri uri, ContentValues values, String where, String[] args) { return 0; }
        @Override public int delete(Uri uri, String where, String[] args) { return 0; }
    }
}
