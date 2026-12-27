package org.hkustgz.connect;

import android.net.DnsResolver;
import android.net.Network;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import java.util.HashMap;

/** Only questions classified as Direct by the engine reach Android's resolver. */
final class DirectDns implements AutoCloseable {
    interface Sink { void reply(int id, byte[] answer); }
    private final Network network;
    private final Sink sink;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final HashMap<Integer, CancellationSignal> active = new HashMap<>();
    private boolean closed;

    DirectDns(Network network, Sink sink) {
        this.network = network;
        this.sink = sink;
    }

    synchronized void query(int id, byte[] bytes) {
        if (closed || active.containsKey(id)) return;
        if (active.size() >= 32) {
            sink.reply(id, new byte[0]);
            return;
        }
        CancellationSignal signal = new CancellationSignal();
        active.put(id, signal);
        Runnable timeout = () -> {
            if (finish(id, signal, null)) signal.cancel();
        };
        handler.postDelayed(timeout, this, 5000);
        try {
            DnsResolver.getInstance().rawQuery(network, bytes, DnsResolver.FLAG_EMPTY,
                    handler::post, signal, new DnsResolver.Callback<byte[]>() {
                        @Override public void onAnswer(byte[] answer, int rcode) {
                            handler.removeCallbacks(timeout);
                            finish(id, signal, answer);
                        }
                        @Override public void onError(DnsResolver.DnsException error) {
                            handler.removeCallbacks(timeout);
                            finish(id, signal, null);
                        }
                    });
        } catch (RuntimeException unavailable) {
            handler.removeCallbacks(timeout);
            finish(id, signal, null);
        }
    }

    private synchronized boolean finish(int id, CancellationSignal signal, byte[] data) {
        if (closed || active.get(id) != signal) return false;
        active.remove(id);
        sink.reply(id, data != null && data.length <= 4096 ? data : new byte[0]);
        return true;
    }

    @Override public void close() {
        CancellationSignal[] signals;
        synchronized (this) {
            closed = true;
            signals = active.values().toArray(new CancellationSignal[0]);
            active.clear();
        }
        // Keep Android's own completion callbacks queued. Only our timeouts
        // belong to this token. Late results cannot re-enter a retired session.
        handler.removeCallbacksAndMessages(this);
        for (CancellationSignal signal : signals) signal.cancel();
    }
}
