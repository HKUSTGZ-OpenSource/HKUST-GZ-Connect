package org.hkustgz.connect;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.VpnService;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.system.OsConstants;
import java.util.Arrays;
import org.hkustgz.connect.CampusConnection.Failure;
import org.hkustgz.connect.CampusConnection.Phase;

/** The user's explicit connect action owns one foreground, non-sticky VPN. */
public final class CampusVpnService extends VpnService {
    private static final String CHANNEL = "campus_connection";
    private static final String DISCONNECT = "org.hkustgz.connect.DISCONNECT";
    private static final int NOTICE = 12;
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile long generation;
    private ConnectivityManager manager;
    private Network underlay;
    private ConnectivityManager.NetworkCallback callback;
    private volatile EngineSession session;
    private volatile boolean stopping;
    private Failure stopReason = Failure.NONE;
    private boolean destroyed;

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        long id = intent == null ? 0 : intent.getLongExtra(CampusConnection.GENERATION, 0);
        if (intent != null && DISCONNECT.equals(intent.getAction())) {
            if (CampusConnection.attached(this, id)) requestStop(Failure.NONE);
            else if (session == null) stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (session != null) return START_NOT_STICKY;
        byte[] login = CampusConnection.claim(this, id);
        if (login == null) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        generation = id;
        stopping = false;
        stopReason = Failure.NONE;
        try {
            if (VpnService.prepare(this) != null || isAlwaysOn() || isLockdownEnabled()) {
                finish(Failure.PERMISSION, false);
                return START_NOT_STICKY;
            }
            Notification notice = notice(R.string.vpn_starting);
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED);
            } else {
                startForeground(NOTICE, notice);
            }
            // Publish attachment before acquiring any network resource. A
            // synchronous stop or system revocation cannot start a late login.
            CampusConnection.advance(this, id, Phase.STARTING);
            if (stopping) {
                finish(stopReason, false);
                return START_NOT_STICKY;
            }
            manager = getSystemService(ConnectivityManager.class);
            underlay = manager.getActiveNetwork();
            Failure preflight = Underlay.check(manager, underlay);
            if (preflight != Failure.NONE) {
                finish(preflight, false);
                return START_NOT_STICKY;
            }
            watchUnderlay(id);
            session = new EngineSession(this, underlay, login);
            new Thread(session, "Campus engine session").start();
            login = null;
        } catch (RuntimeException unavailable) {
            finish(Failure.PERMISSION, false);
        } finally {
            if (login != null) Arrays.fill(login, (byte) 0);
        }
        return START_NOT_STICKY;
    }

    private void watchUnderlay(long id) {
        callback = new ConnectivityManager.NetworkCallback() {
            private boolean active() { return CampusConnection.attached(CampusVpnService.this, id); }

            @Override public void onAvailable(Network network) {
                if (active() && !network.equals(underlay)) requestStop(Failure.NETWORK);
            }
            @Override public void onLost(Network network) {
                if (active() && network.equals(underlay)) requestStop(Failure.NETWORK);
            }
            @Override public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
                if (active() && network.equals(underlay)
                        && (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                        || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN))) {
                    requestStop(Failure.NETWORK);
                }
            }
            @Override public void onLinkPropertiesChanged(Network network, LinkProperties links) {
                if (active() && network.equals(underlay)) {
                    Failure reason = Underlay.checkLinks(links);
                    if (reason != Failure.NONE) requestStop(reason);
                }
            }
        };
        manager.registerDefaultNetworkCallback(callback, main);
    }

    ParcelFileDescriptor establishLink(EngineSession caller) {
        if (session != caller || stopping) return null;
        try {
            Failure failure = Underlay.check(manager, underlay);
            if (failure != Failure.NONE) {
                abort(caller, failure);
                return null;
            }
            if (VpnService.prepare(this) != null) {
                abort(caller, Failure.PERMISSION);
                return null;
            }
            // No system-wide proxy, default route, real campus IP or local LAN range.
            // This UID (including the APK-owned engine child) stays on the underlay.
            ParcelFileDescriptor fd = new Builder()
                    .setSession(getString(R.string.app_name))
                    .setConfigureIntent(openApp())
                    .setMtu(EngineWire.MTU)
                    .setBlocking(false)
                    .setMetered(false)
                    .setUnderlyingNetworks(new Network[] {underlay})
                    .addDisallowedApplication(getPackageName())
                    .addAddress(Underlay.CLIENT, 32)
                    .addRoute(Underlay.SUBNET, Underlay.PREFIX)
                    .addDnsServer(Underlay.DNS)
                    .allowFamily(OsConstants.AF_INET6)
                    .establish();
            if (fd == null) abort(caller, Failure.PERMISSION);
            return fd;
        } catch (PackageManager.NameNotFoundException | RuntimeException unavailable) {
            abort(caller, Failure.TUNNEL);
            return null;
        }
    }

    void phase(EngineSession caller, Phase phase) {
        main.post(() -> {
            if (session != caller || stopping) return;
            CampusConnection.advance(this, generation, phase);
            if (!stopping && phase == Phase.CONNECTED) refresh(R.string.vpn_connected);
        });
    }

    void abort(EngineSession caller, Failure reason) {
        main.post(() -> {
            if (session == caller) requestStop(reason);
        });
    }

    void requestStop(Failure reason) {
        if (stopping || !CampusConnection.attached(this, generation)) return;
        stopping = true;
        stopReason = reason;
        if (session != null) session.cancel();
        CampusConnection.advance(this, generation, Phase.STOPPING);
        refresh(R.string.vpn_stopping);
    }

    void completed(EngineSession caller, Failure reason, boolean cleanup) {
        main.post(() -> {
            if (session == caller) finish(stopping ? stopReason : reason, cleanup);
        });
    }

    private void finish(Failure failure, boolean cleanup) {
        session = null;
        if (callback != null) {
            try { manager.unregisterNetworkCallback(callback); }
            catch (RuntimeException ignored) { cleanup = true; }
            callback = null;
        }
        if (!destroyed) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
        }
        CampusConnection.finish(this, generation, failure, cleanup);
    }

    @Override public void onRevoke() {
        long id = generation;
        if (Looper.myLooper() == Looper.getMainLooper()) requestStop(Failure.PERMISSION);
        else main.post(() -> {
            if (CampusConnection.attached(this, id)) requestStop(Failure.PERMISSION);
        });
    }

    @Override public void onDestroy() {
        destroyed = true;
        requestStop(Failure.NONE);
        super.onDestroy();
    }

    private PendingIntent openApp() {
        return PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification notice(int message) {
        NotificationManager notices = getSystemService(NotificationManager.class);
        notices.createNotificationChannel(new NotificationChannel(CHANNEL,
                getString(R.string.vpn_channel), NotificationManager.IMPORTANCE_LOW));
        Intent stop = new Intent(this, CampusVpnService.class).setAction(DISCONNECT)
                .putExtra(CampusConnection.GENERATION, generation);
        PendingIntent action = PendingIntent.getService(this, (int) generation, stop,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder builder = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_vpn_status)
                .setContentTitle(getString(R.string.app_name))
                .setContentText(getString(message))
                .setOnlyAlertOnce(true).setOngoing(true).setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(openApp());
        if (!stopping) builder.addAction(new Notification.Action.Builder(null,
                getString(R.string.vpn_disconnect), action).build());
        return builder.build();
    }

    private void refresh(int message) {
        if (destroyed) return;
        try { getSystemService(NotificationManager.class).notify(NOTICE, notice(message)); }
        catch (SecurityException denied) { /* The foreground service remains visible in system settings. */ }
    }
}
