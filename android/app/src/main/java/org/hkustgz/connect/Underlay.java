package org.hkustgz.connect;

import android.net.ConnectivityManager;
import android.net.IpPrefix;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import org.hkustgz.connect.CampusConnection.Failure;

/** An in-flight session never changes networks, DNS policy or route ownership. */
final class Underlay {
    static final String SUBNET = "198.18.0.0";
    static final int PREFIX = 20;
    static final String DNS = "198.18.0.1";
    static final String CLIENT = "198.18.0.2";

    /** A retired generation cannot stop a replacement connection. */
    static final class Watch extends ConnectivityManager.NetworkCallback {
        private final Network network;
        private final BooleanSupplier active;
        private final Consumer<Failure> stop;

        Watch(Network network, BooleanSupplier active, Consumer<Failure> stop) {
            this.network = network;
            this.active = active;
            this.stop = stop;
        }

        private boolean current(Network candidate) {
            return active.getAsBoolean() && network.equals(candidate);
        }

        @Override public void onAvailable(Network candidate) {
            if (active.getAsBoolean() && !network.equals(candidate)) stop.accept(Failure.NETWORK);
        }

        @Override public void onLost(Network candidate) {
            if (current(candidate)) stop.accept(Failure.NETWORK);
        }

        @Override public void onBlockedStatusChanged(Network candidate, boolean blocked) {
            if (current(candidate) && blocked) stop.accept(Failure.NETWORK);
        }

        @Override public void onCapabilitiesChanged(Network candidate, NetworkCapabilities caps) {
            if (current(candidate) && (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN))) {
                stop.accept(Failure.NETWORK);
            }
        }

        @Override public void onLinkPropertiesChanged(Network candidate, LinkProperties links) {
            if (!current(candidate)) return;
            Failure failure = checkLinks(links);
            if (failure != Failure.NONE) stop.accept(failure);
        }
    }

    static Failure check(ConnectivityManager manager, Network network) {
        if (network == null || !network.equals(manager.getActiveNetwork())) return Failure.NETWORK;
        NetworkCapabilities caps = manager.getNetworkCapabilities(network);
        if (caps == null || !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
            return Failure.NETWORK;
        }
        if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)) {
            return Failure.ROUTE_CONFLICT;
        }
        return checkLinks(manager.getLinkProperties(network));
    }

    static Failure checkLinks(LinkProperties links) {
        if (links == null) return Failure.NETWORK;
        if (links.getPrivateDnsServerName() != null) return Failure.PRIVATE_DNS;
        for (RouteInfo route : links.getRoutes()) {
            IpPrefix destination = route.getDestination();
            if (overlaps(destination.getRawAddress(), destination.getPrefixLength())) {
                return Failure.ROUTE_CONFLICT;
            }
        }
        return Failure.NONE;
    }

    static boolean overlaps(byte[] address, int prefix) {
        if (address.length != 4 || prefix == 0) return false;
        int mask = -1 << (32 - Math.min(prefix, PREFIX));
        int ip = (address[0] & 255) << 24 | (address[1] & 255) << 16
                | (address[2] & 255) << 8 | (address[3] & 255);
        return ((ip ^ 0xc6120000) & mask) == 0;
    }

    private Underlay() {}
}
