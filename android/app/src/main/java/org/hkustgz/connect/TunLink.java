package org.hkustgz.connect;

import android.os.HandlerThread;
import android.os.MessageQueue;
import android.os.ParcelFileDescriptor;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import java.io.FileDescriptor;
import java.io.IOException;
import java.util.concurrent.ArrayBlockingQueue;

/** One event-driven, non-blocking TUN owner. No periodic polling while idle. */
final class TunLink implements AutoCloseable {
    private final ParcelFileDescriptor tunnel;
    private final HandlerThread reader = new HandlerThread("Campus packet input");
    private final byte[] receive = new byte[EngineWire.MTU + 1];
    private final ArrayBlockingQueue<byte[]> commands;
    private final Runnable failure;
    private boolean closed;

    TunLink(ParcelFileDescriptor tunnel, ArrayBlockingQueue<byte[]> commands, Runnable failure) {
        this.tunnel = tunnel;
        this.commands = commands;
        this.failure = failure;
    }

    synchronized void start() {
        if (closed) return;
        reader.start();
        reader.getLooper().getQueue().addOnFileDescriptorEventListener(tunnel.getFileDescriptor(),
                MessageQueue.OnFileDescriptorEventListener.EVENT_INPUT, this::onInput);
    }

    private synchronized int onInput(FileDescriptor descriptor, int events) {
        if (closed) return 0;
        if ((events & MessageQueue.OnFileDescriptorEventListener.EVENT_ERROR) == 0) {
            try {
                int n = Os.read(descriptor, receive, 0, receive.length);
                if (n > 0) {
                    if (n >= 20 && n <= EngineWire.MTU) {
                        commands.offer(EngineWire.frame(EngineWire.INGRESS, receive, n));
                    }
                    return MessageQueue.OnFileDescriptorEventListener.EVENT_INPUT;
                }
            } catch (ErrnoException e) {
                if (e.errno == OsConstants.EAGAIN || e.errno == OsConstants.EINTR) {
                    return MessageQueue.OnFileDescriptorEventListener.EVENT_INPUT;
                }
            } catch (IOException ignored) {
                // Descriptor loss is terminal.
            }
        }
        failure.run();
        return 0;
    }

    synchronized void deliver(byte[] packet) throws IOException {
        if (closed) return;
        try {
            if (Os.write(tunnel.getFileDescriptor(), packet, 0, packet.length) != packet.length) {
                throw new IOException();
            }
        } catch (ErrnoException e) {
            if (e.errno != OsConstants.EAGAIN && e.errno != OsConstants.EINTR) throw new IOException();
        }
    }

    @Override public synchronized void close() throws IOException {
        if (closed) return;
        closed = true;
        if (reader.isAlive()) {
            reader.getLooper().getQueue().removeOnFileDescriptorEventListener(tunnel.getFileDescriptor());
            reader.quitSafely();
        }
        tunnel.close();
    }

    boolean awaitClosed() throws InterruptedException {
        reader.join(1000);
        return !reader.isAlive();
    }
}
