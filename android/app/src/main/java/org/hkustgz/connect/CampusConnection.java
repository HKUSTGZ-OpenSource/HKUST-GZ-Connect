package org.hkustgz.connect;

import android.content.Context;
import android.content.Intent;
import android.net.VpnService;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;

/** Main-thread state authority. Intents identify a generation, never an account. */
final class CampusConnection {
    enum Phase { IDLE, STARTING, AUTHENTICATING, PREPARING, CONNECTED, STOPPING }
    enum Failure {
        NONE, INVALID_INPUT, PERMISSION, NETWORK, PRIVATE_DNS, ROUTE_CONFLICT,
        AUTH_REJECTED, AUTH_UNKNOWN, AUTH_UNSUPPORTED, GATEWAY, TUNNEL, ENGINE
    }

    static final class Snapshot {
        final Phase phase;
        final Failure failure;
        final boolean cleanupUnconfirmed;
        Snapshot(Phase phase, Failure failure, boolean cleanupUnconfirmed) {
            this.phase = phase;
            this.failure = failure;
            this.cleanupUnconfirmed = cleanupUnconfirmed;
        }
    }

    interface Listener { void onChanged(Snapshot snapshot); }

    static final String GENERATION = "org.hkustgz.connect.GENERATION";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final LinkedHashSet<Listener> listeners = new LinkedHashSet<>();
    private static Snapshot current = new Snapshot(Phase.IDLE, Failure.NONE, false);
    private static long generation = SystemClock.elapsedRealtimeNanos();
    private static byte[] pending;
    static CampusVpnService owner;

    static Snapshot snapshot() { return current; }

    static void observe(Listener listener) {
        listeners.add(listener);
        listener.onChanged(current);
    }

    static void remove(Listener listener) { listeners.remove(listener); }

    private static void publish(Phase phase, Failure failure, boolean cleanupUnconfirmed) {
        current = new Snapshot(phase, failure, cleanupUnconfirmed);
        for (Listener listener : new ArrayList<>(listeners)) listener.onChanged(current);
    }

    private static boolean valid(byte[] bytes) {
        if (bytes == null || bytes.length == 0 || bytes.length > 1024) return false;
        for (byte b : bytes) if (b == 0 || b == 10 || b == 13) return false;
        return true;
    }

    static void connect(Context context, byte[] username, byte[] password) {
        try {
            if (current.phase != Phase.IDLE) return;
            if (!valid(username) || !valid(password)) {
                publish(Phase.IDLE, Failure.INVALID_INPUT, false);
                return;
            }
            if (VpnService.prepare(context) != null) {
                publish(Phase.IDLE, Failure.PERMISSION, false);
                return;
            }
            pending = new byte[username.length + password.length + 2];
            System.arraycopy(username, 0, pending, 0, username.length);
            pending[username.length] = 10;
            System.arraycopy(password, 0, pending, username.length + 1, password.length);
            pending[pending.length - 1] = 10;
            final long id = ++generation;
            publish(Phase.STARTING, Failure.NONE, false);
            if (id != generation || pending == null) return;
            context.startForegroundService(new Intent(context, CampusVpnService.class)
                    .putExtra(GENERATION, id));
            MAIN.postDelayed(() -> {
                if (id == generation && pending != null) discard(Failure.ENGINE);
            }, 10000);
        } catch (RuntimeException denied) {
            discard(Failure.PERMISSION);
        } finally {
            if (username != null) Arrays.fill(username, (byte) 0);
            if (password != null) Arrays.fill(password, (byte) 0);
        }
    }

    static void disconnect(Context context) {
        if (owner != null) owner.requestStop(Failure.NONE);
        else if (pending != null) discard(Failure.NONE);
    }

    private static void discard(Failure failure) {
        if (pending != null) Arrays.fill(pending, (byte) 0);
        pending = null;
        publish(Phase.IDLE, failure, false);
    }

    static byte[] claim(CampusVpnService service, long id) {
        if (id != generation || current.phase != Phase.STARTING || owner != null || pending == null) {
            return null;
        }
        byte[] login = pending;
        pending = null;
        owner = service;
        return login;
    }

    static boolean attached(CampusVpnService service, long id) {
        return owner == service && generation == id;
    }

    static void advance(CampusVpnService service, long id, Phase phase) {
        if (!attached(service, id) || current.phase == Phase.STOPPING) return;
        boolean valid = phase == Phase.STOPPING
                || current.phase == Phase.STARTING && (phase == Phase.STARTING || phase == Phase.AUTHENTICATING)
                || current.phase == Phase.AUTHENTICATING && phase == Phase.PREPARING
                || current.phase == Phase.PREPARING && phase == Phase.CONNECTED;
        if (!valid) {
            service.requestStop(Failure.ENGINE);
            return;
        }
        publish(phase, Failure.NONE, false);
    }

    static void finish(CampusVpnService service, long id, Failure failure, boolean cleanupUnconfirmed) {
        if (!attached(service, id)) return;
        owner = null;
        publish(Phase.IDLE, failure, cleanupUnconfirmed);
    }

    private CampusConnection() {}
}
