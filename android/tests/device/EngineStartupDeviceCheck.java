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
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.hkustgz.connect.CampusConnection.Failure;

/** Runs only with emulator radios disabled; never supplies real account data. */
final class EngineStartupDeviceCheck {
    private EngineStartupDeviceCheck() {}

    static void run(Context context, Consumer<String> checkpoint) throws Exception {
        // The first launch creates the private alias ledger; the next reopens it.
        for (int attempt = 0; attempt < 2; ++attempt) {
            String prefix = "engine attempt " + (attempt + 1) + " ";
            initialize(context, prefix, checkpoint);
        }
    }

    static void initialize(Context context, String prefix, Consumer<String> checkpoint) throws Exception {
        probe(context, prefix, checkpoint, false);
    }

    static void rejectMissingLedger(Context context, String prefix, Consumer<String> checkpoint) throws Exception {
        probe(context, prefix, checkpoint, true);
    }

    private static void probe(Context context, String prefix, Consumer<String> checkpoint,
                              boolean expectRejection) throws Exception {
        checkpoint.accept(prefix + "preflight");
        ConnectivityManager networks = context.getSystemService(ConnectivityManager.class);
        check(networks != null && networks.getActiveNetwork() == null);
        check(CampusConnection.owner == null
                && CampusConnection.snapshot().phase == CampusConnection.Phase.IDLE);
        checkpoint.accept(prefix + "launch");
        Process child = EngineProcess.launch(context);
        ExecutorService reader = Executors.newSingleThreadExecutor();
        try {
            Future<Failure> exchange = reader.submit(() -> exchange(child, prefix, checkpoint, expectRejection));
            Failure terminal;
            try {
                terminal = exchange.get(12, TimeUnit.SECONDS);
            } catch (ExecutionException wrapper) {
                Throwable failure = wrapper.getCause();
                if (failure instanceof Error) throw (Error) failure;
                if (failure instanceof Exception) throw (Exception) failure;
                throw new AssertionError();
            }
            checkpoint.accept(prefix + "exit");
            check(child.waitFor(5, TimeUnit.SECONDS));
            int code = child.exitValue();
            checkpoint.accept(prefix + "exit " + (code == 0 ? "0" : code == 1 ? "1" : "other"));
            check(code == (terminal == Failure.NONE ? 0 : 1));
        } finally {
            if (child.isAlive()) child.destroyForcibly();
            reader.shutdownNow();
            if (!child.waitFor(2, TimeUnit.SECONDS)) {
                checkpoint.accept(prefix + "retire child");
                throw new AssertionError();
            }
            if (!reader.awaitTermination(2, TimeUnit.SECONDS)) {
                checkpoint.accept(prefix + "retire reader");
                throw new AssertionError();
            }
        }
        checkpoint.accept(prefix + "complete");
    }

    private static Failure exchange(Process child, String prefix, Consumer<String> checkpoint,
                                    boolean expectRejection) throws Exception {
        OutputStream input = child.getOutputStream();
        try (DataInputStream status = new DataInputStream(child.getInputStream())) {
            checkpoint.accept(prefix + "hello");
            EngineWire.hello(status);
            checkpoint.accept(prefix + "login");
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
            checkpoint.accept(prefix + "auth");
            int kind = status.readUnsignedByte(), size = status.readUnsignedShort();
            if (kind == EngineWire.CLOSED && size == 2) {
                // Preserve only the public terminal enum, never native output or messages.
                Failure rejected = terminal(status, prefix, "closed before auth", checkpoint);
                check(expectRejection && rejected == Failure.ENGINE);
                // The terminal was observed before closing stdin; EOF cannot mask the rejection.
                closeInput(input);
                checkpoint.accept(prefix + "eof");
                check(status.read() == -1);
                return rejected;
            }
            check(!expectRejection);
            check(kind == EngineWire.AUTH && size == 0);
            checkpoint.accept(prefix + "stop");
            try {
                input.write(EngineWire.HALT);
                input.flush();
            } catch (IOException alreadyClosed) {
                // Offline failure can close stdin first. The typed terminal
                // frame, cleanup flag, EOF and process exit still must pass.
                checkpoint.accept(prefix + "stop pipe closed");
            }
            closeInput(input);
            checkpoint.accept(prefix + "closed");
            check(status.readUnsignedByte() == EngineWire.CLOSED && status.readUnsignedShort() == 2);
            Failure terminal = terminal(status, prefix, "closed", checkpoint);
            // Offline DNS failure can win the race with STOP after AUTH.
            check(terminal == Failure.NONE || terminal == Failure.GATEWAY);
            checkpoint.accept(prefix + "eof");
            check(status.read() == -1);
            return terminal;
        } finally {
            closeInput(input);
        }
    }

    private static Failure terminal(DataInputStream status, String prefix, String phase,
                                    Consumer<String> checkpoint) throws Exception {
        checkpoint.accept(prefix + phase);
        Failure failure = EngineWire.failure(status.readUnsignedByte());
        checkpoint.accept(prefix + phase + " " + failure.name() + " cleanup");
        int cleanup = status.readUnsignedByte();
        checkpoint.accept(prefix + phase + " " + failure.name() + " cleanup "
                + (cleanup == 0 ? "0" : cleanup == 1 ? "1" : "invalid"));
        check(cleanup == 0);
        return failure;
    }

    private static void closeInput(OutputStream input) {
        try { input.close(); }
        catch (IOException alreadyClosed) { /* The owner still requires a valid terminal frame. */ }
    }

    private static void check(boolean value) {
        if (!value) throw new AssertionError();
    }
}
