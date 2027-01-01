package org.hkustgz.connect;

import android.content.Context;
import android.content.ContextWrapper;
import android.system.Os;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.function.Consumer;

/** Upgrade fixtures stay in new private directories and use the same sealed APK engine. */
final class EngineUpgradeDeviceCheck {
    private static final String LOCK = "campus-aliases.lock", LEDGER = "campus-aliases.v1";
    private static final String PENDING = "campus-aliases.pending";
    private static final byte[] COMMITTED = "HKGC-ALIAS-LOCK-V1:C\n".getBytes(StandardCharsets.US_ASCII);

    private EngineUpgradeDeviceCheck() {}

    static void legacy(Context owner, Consumer<String> checkpoint) throws Exception {
        checkpoint.accept("legacy fixture setup");
        try (Directory fixture = new Directory(owner)) {
            File lock = new File(fixture.directory, LOCK);
            check(lock.createNewFile());
            Os.chmod(lock.getAbsolutePath(), 0600);
            long inode = Os.stat(lock.getAbsolutePath()).st_ino;
            check(lock.length() == 0);
            EngineStartupDeviceCheck.initialize(fixture.context, "legacy attempt 1 ", checkpoint);
            checkpoint.accept("legacy verify recovery");
            check(Os.stat(lock.getAbsolutePath()).st_ino == inode);
            check(Arrays.equals(read(lock), COMMITTED));
            byte[] ledger = read(new File(fixture.directory, LEDGER));
            check(ledger.length > 0);
            EngineStartupDeviceCheck.initialize(fixture.context, "legacy attempt 2 ", checkpoint);
            checkpoint.accept("legacy verify reopen");
            check(Os.stat(lock.getAbsolutePath()).st_ino == inode);
            check(Arrays.equals(read(lock), COMMITTED));
            check(Arrays.equals(ledger, read(new File(fixture.directory, LEDGER))));
            checkpoint.accept("legacy fixture cleanup");
        }
        checkpoint.accept("legacy complete");
    }

    static void missingLedger(Context owner, Consumer<String> checkpoint) throws Exception {
        checkpoint.accept("missing ledger fixture setup");
        try (Directory fixture = new Directory(owner)) {
            EngineStartupDeviceCheck.initialize(fixture.context, "missing ledger attempt 1 ", checkpoint);
            checkpoint.accept("missing ledger remove fixture ledger");
            File lock = new File(fixture.directory, LOCK);
            File ledger = new File(fixture.directory, LEDGER);
            long inode = Os.stat(lock.getAbsolutePath()).st_ino;
            check(Arrays.equals(read(lock), COMMITTED));
            check(read(ledger).length > 0);
            Files.delete(ledger.toPath());
            EngineStartupDeviceCheck.rejectMissingLedger(fixture.context, "missing ledger attempt 2 ", checkpoint);
            checkpoint.accept("missing ledger verify rejection");
            check(!ledger.exists() && !new File(fixture.directory, PENDING).exists());
            check(Os.stat(lock.getAbsolutePath()).st_ino == inode);
            check(Arrays.equals(read(lock), COMMITTED));
            checkpoint.accept("missing ledger fixture cleanup");
        }
        checkpoint.accept("missing ledger complete");
    }

    private static byte[] read(File file) throws IOException {
        check(file.isFile() && file.length() <= 8192);
        return Files.readAllBytes(file.toPath());
    }

    private static void check(boolean value) {
        if (!value) throw new AssertionError();
    }

    private static final class Directory implements AutoCloseable {
        final File directory;
        final Context context;

        Directory(Context owner) throws Exception {
            directory = Files.createTempDirectory(owner.getNoBackupFilesDir().toPath(), "engine-upgrade-").toFile();
            Os.chmod(directory.getAbsolutePath(), 0700);
            context = new ContextWrapper(owner) {
                @Override public File getNoBackupFilesDir() { return directory; }
            };
        }

        @Override public void close() throws IOException {
            // Remove only fixed fixture filenames inside this newly created directory.
            for (String name : new String[] {PENDING, LEDGER, LOCK})
                Files.deleteIfExists(new File(directory, name).toPath());
            Files.delete(directory.toPath());
        }
    }
}
