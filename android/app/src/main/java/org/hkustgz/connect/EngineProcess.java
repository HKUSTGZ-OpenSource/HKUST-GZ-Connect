package org.hkustgz.connect;

import android.content.Context;
import java.io.File;
import java.io.IOException;

/** The package manager owns the only executable path. No files are extracted by the app. */
final class EngineProcess {
    static Process launch(Context context) throws IOException {
        String directory = context.getApplicationInfo().nativeLibraryDir;
        if (directory == null) throw new IOException();
        File executable = new File(directory, "libconnect.so");
        if (!executable.isFile() || !executable.canExecute() || executable.canWrite()
                || !executable.getCanonicalFile().equals(executable.getAbsoluteFile())) {
            throw new IOException();
        }
        File state = context.getNoBackupFilesDir();
        if (state == null || !state.isDirectory()) throw new IOException();
        ProcessBuilder builder = new ProcessBuilder(executable.getAbsolutePath());
        builder.directory(state);
        builder.environment().clear();
        // Control and status are typed private pipe frames only. Never forward
        // diagnostic or gateway text into logcat, status strings or storage.
        builder.redirectError(new File("/dev/null"));
        return builder.start();
    }

    private EngineProcess() {}
}
