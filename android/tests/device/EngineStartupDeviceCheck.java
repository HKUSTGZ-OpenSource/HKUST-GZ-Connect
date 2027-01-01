package org.hkustgz.connect;

import android.content.Context;
import android.net.ConnectivityManager;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.hkustgz.connect.CampusConnection.Failure;

/** Runs only with emulator radios disabled; never supplies real account data. */
final class EngineStartupDeviceCheck {
    private EngineStartupDeviceCheck() {}

    static void run(Context context) throws Exception {
        ConnectivityManager networks = context.getSystemService(ConnectivityManager.class);
        // The first launch creates the private alias ledger; the next reopens it.
        for (int attempt = 0; attempt < 2; ++attempt) {
            check(networks != null && networks.getActiveNetwork() == null);
            check(CampusConnection.owner == null
                    && CampusConnection.snapshot().phase == CampusConnection.Phase.IDLE);
            probe(context);
        }
    }

    private static void probe(Context context) throws Exception {
        Process child = EngineProcess.launch(context);
        ExecutorService reader = Executors.newSingleThreadExecutor();
        try {
            Future<Failure> exchange = reader.submit(() -> exchange(child));
            Failure terminal = exchange.get(12, TimeUnit.SECONDS);
            check(child.waitFor(5, TimeUnit.SECONDS));
            check(child.exitValue() == (terminal == Failure.NONE ? 0 : 1));
        } finally {
            if (child.isAlive()) child.destroyForcibly();
            reader.shutdownNow();
            check(child.waitFor(2, TimeUnit.SECONDS));
            check(reader.awaitTermination(2, TimeUnit.SECONDS));
        }
    }

    private static Failure exchange(Process child) throws Exception {
        OutputStream input = child.getOutputStream();
        try (DataInputStream status = new DataInputStream(child.getInputStream())) {
            EngineWire.hello(status);
            byte[] login = "offline-fixture\nunused\n".getBytes(StandardCharsets.UTF_8);
            byte[] frame = EngineWire.frame(EngineWire.LOGIN, login, login.length);
            try {
                input.write(frame);
                input.flush();
            } finally {
                Arrays.fill(login, (byte) 0);
                Arrays.fill(frame, (byte) 0);
            }
            // AUTH follows real profile validation and alias-ledger opening.
            // Sending STOP sooner would let cancellation mask either failure.
            check(status.readUnsignedByte() == EngineWire.AUTH && status.readUnsignedShort() == 0);
            try {
                input.write(EngineWire.HALT);
                input.flush();
            } catch (IOException alreadyClosed) {
                // Offline failure can close stdin first. The typed terminal
                // frame, cleanup flag, EOF and process exit still must pass.
            }
            closeInput(input);
            check(status.readUnsignedByte() == EngineWire.CLOSED && status.readUnsignedShort() == 2);
            Failure terminal = EngineWire.failure(status.readUnsignedByte());
            // Offline DNS failure can win the race with STOP after AUTH.
            check(terminal == Failure.NONE || terminal == Failure.GATEWAY);
            check(status.readUnsignedByte() == 0);
            check(status.read() == -1);
            return terminal;
        } finally {
            closeInput(input);
        }
    }

    private static void closeInput(OutputStream input) {
        try { input.close(); }
        catch (IOException alreadyClosed) { /* The owner still requires a valid terminal frame. */ }
    }

    private static void check(boolean value) {
        if (!value) throw new AssertionError();
    }
}
