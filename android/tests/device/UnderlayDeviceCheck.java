package org.hkustgz.connect;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import java.util.ArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import org.hkustgz.connect.CampusConnection.Failure;

/** Exercise production callbacks without registering a VPN or opening a network socket. */
final class UnderlayDeviceCheck {
    static void run(Context context) {
        ConnectivityManager manager = context.getSystemService(ConnectivityManager.class);
        Network network = manager.getActiveNetwork();
        if (network == null) throw new AssertionError("emulator underlay required");
        AtomicBoolean active = new AtomicBoolean(true);
        ArrayList<Failure> stopped = new ArrayList<>();
        Underlay.Watch watch = new Underlay.Watch(network, active::get, stopped::add);
        NetworkCapabilities internet = manager.getNetworkCapabilities(network);
        if (internet == null || !internet.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                || !internet.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)) {
            throw new AssertionError("emulator physical internet capability required");
        }
        watch.onAvailable(network);
        watch.onBlockedStatusChanged(network, false);
        watch.onCapabilitiesChanged(network, internet);
        if (!stopped.isEmpty()) throw new AssertionError("healthy underlay stopped");
        watch.onBlockedStatusChanged(network, true);
        if (stopped.size() != 1 || stopped.get(0) != Failure.NETWORK) {
            throw new AssertionError("blocked underlay kept connected");
        }
        stopped.clear();
        active.set(false);
        watch.onBlockedStatusChanged(network, true);
        watch.onLost(network);
        watch.onCapabilitiesChanged(network, new NetworkCapabilities());
        watch.onLinkPropertiesChanged(network, null);
        if (!stopped.isEmpty()) throw new AssertionError("retired callback stopped replacement");
        active.set(true);
        watch.onLost(network);
        if (stopped.size() != 1 || stopped.get(0) != Failure.NETWORK) {
            throw new AssertionError("lost underlay kept connected");
        }
    }

    private UnderlayDeviceCheck() {}
}
