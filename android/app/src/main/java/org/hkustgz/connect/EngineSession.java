package org.hkustgz.connect;

import android.net.Network;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.hkustgz.connect.CampusConnection.Failure;
import org.hkustgz.connect.CampusConnection.Phase;

/** One private child, one packet link, no credentials in an Intent, argument or file. */
final class EngineSession implements Runnable {
    private final CampusVpnService service;
    private final byte[] login;
    private final DirectDns dns;
    private final ArrayBlockingQueue<byte[]> commands = new ArrayBlockingQueue<>(128);
    private final AtomicBoolean cancelled = new AtomicBoolean();
    private final Handler deadlines = new Handler(Looper.getMainLooper());
    private final Runnable startupTimeout = () -> abort(Failure.GATEWAY);
    private final Runnable hardStop = () -> {
        Process child = process();
        if (child != null && child.isAlive()) {
            // Process.destroyForcibly can close pipes. Never invoke it on the UI thread.
            new Thread(child::destroyForcibly, "Campus engine stop").start();
        }
    };
    private volatile Process child;
    private volatile TunLink tunnel;
    private volatile boolean cleanupUnconfirmed;
    private Thread writer;
    private Failure result = Failure.ENGINE;
    private boolean terminal;
    private boolean submitted;

    EngineSession(CampusVpnService service, Network network, byte[] login) {
        this.service = service;
        this.login = login;
        this.dns = new DirectDns(network, (id, bytes) -> {
            if (!cancelled.get()) commands.offer(EngineWire.dnsReply(id, bytes));
        });
    }

    private Process process() { return child; }

    private void abort(Failure failure) {
        service.abort(this, failure);
    }

    void cancel() {
        if (!cancelled.compareAndSet(false, true)) return;
        deadlines.removeCallbacks(startupTimeout);
        deadlines.postDelayed(hardStop, 8000);
        closeLink();
        commands.clear();
        commands.offer(EngineWire.HALT);
    }

    private void closeLink() {
        TunLink link = tunnel;
        if (link != null) {
            try { link.close(); } catch (IOException failed) { cleanupUnconfirmed = true; }
        }
    }

    @Override public void run() {
        try {
            if (cancelled.get()) return;
            deadlines.postDelayed(startupTimeout, 90000);
            child = EngineProcess.launch(service);
            if (cancelled.get()) {
                child.destroyForcibly();
                return;
            }
            try (DataInputStream input = new DataInputStream(child.getInputStream())) {
                EngineWire.hello(input);
                OutputStream output = child.getOutputStream();
                if (!cancelled.get()) {
                    byte[] frame = EngineWire.frame(EngineWire.LOGIN, login, login.length);
                    try {
                        submitted = true;
                        output.write(frame);
                        output.flush();
                    } finally {
                        Arrays.fill(frame, (byte) 0);
                        Arrays.fill(login, (byte) 0);
                    }
                }
                writer = new Thread(() -> writeCommands(output), "Campus engine input");
                writer.start();
                readEvents(input);
            }
        } catch (IOException | RuntimeException failed) {
            result = Failure.ENGINE;
        } finally {
            Arrays.fill(login, (byte) 0);
            retire();
            service.completed(this, result, cleanupUnconfirmed);
        }
    }

    private void writeCommands(OutputStream output) {
        try (OutputStream stream = output) {
            while (true) {
                byte[] frame = commands.take();
                stream.write(frame);
                stream.flush();
                if (frame == EngineWire.HALT) return;
            }
        } catch (IOException failure) {
            if (!cancelled.get()) abort(Failure.ENGINE);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    private void readEvents(DataInputStream input) throws IOException {
        int expected = EngineWire.AUTH;
        while (true) {
            int kind = input.readUnsignedByte();
            int size = input.readUnsignedShort();
            if (kind == EngineWire.CLOSED && size == 2) {
                Failure failure = EngineWire.failure(input.readUnsignedByte());
                int cleanup = input.readUnsignedByte();
                if (cleanup > 1 || failure == Failure.NONE && !cancelled.get()) throw new IOException();
                if (cleanup != 0) cleanupUnconfirmed = true;
                result = failure;
                terminal = true;
                return;
            }
            if (kind == EngineWire.RETIRING && expected > EngineWire.READY && size == 1) {
                Failure reason = EngineWire.failure(input.readUnsignedByte());
                if (reason == Failure.NONE) throw new IOException();
                abort(reason);
                cancel();
                continue;
            }
            if (kind == expected && size == 0 && kind <= EngineWire.READY) {
                expected++;
                if (cancelled.get()) continue;
                if (kind == EngineWire.READY) {
                    ParcelFileDescriptor fd = service.establishLink(this);
                    if (fd == null) {
                        cancel();
                        continue;
                    }
                    tunnel = new TunLink(fd, commands, () -> abort(Failure.TUNNEL));
                    if (cancelled.get()) {
                        closeLink();
                        continue;
                    }
                    tunnel.start();
                    deadlines.removeCallbacks(startupTimeout);
                    service.phase(this, Phase.CONNECTED);
                } else {
                    service.phase(this, kind == EngineWire.AUTH ? Phase.AUTHENTICATING : Phase.PREPARING);
                }
            } else if (expected > EngineWire.READY && kind == EngineWire.PACKET
                    && size >= 20 && size <= EngineWire.MTU) {
                byte[] packet = new byte[size];
                input.readFully(packet);
                if (!cancelled.get()) tunnel.deliver(packet);
            } else if (expected > EngineWire.READY && kind == EngineWire.DNS_QUERY
                    && size >= 16 && size <= 4100) {
                int id = input.readInt();
                byte[] query = new byte[size - 4];
                input.readFully(query);
                if (!cancelled.get()) dns.query(id, query);
            } else {
                throw new IOException();
            }
        }
    }

    private void retire() {
        cancel();
        dns.close();
        if (submitted && !terminal) cleanupUnconfirmed = true;
        try {
            if (child != null) {
                if (writer == null) child.destroyForcibly();
                if (!child.waitFor(8, TimeUnit.SECONDS)) {
                    cleanupUnconfirmed = true;
                    child.destroyForcibly();
                    child.waitFor(2, TimeUnit.SECONDS);
                }
            }
            if (writer != null) {
                writer.join(1000);
                if (writer.isAlive()) {
                    writer.interrupt();
                    cleanupUnconfirmed = true;
                }
            }
            if (tunnel != null && !tunnel.awaitClosed()) cleanupUnconfirmed = true;
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            cleanupUnconfirmed = true;
            if (child != null) child.destroyForcibly();
        } finally {
            deadlines.removeCallbacksAndMessages(null);
            commands.clear();
        }
    }
}
