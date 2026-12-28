//! Generation-bound Gateway origin, DNS and peer policy.
//!
//! P5a does not change production routing. It defines the immutable contract
//! consumed by later HTTP and special-TLS migrations: one reviewed Profile
//! origin is resolved once, every address is classified before credentials are
//! used, implicit proxies remain disabled, and connected peers must belong to
//! that exact generation's resolution set.

use crate::{Error, ErrorKind, Result};
use reqwest::blocking::ClientBuilder;
use socket2::{Domain, Protocol, Socket, Type};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};
use url::{Host, Url};

#[cfg(target_os = "macos")]
mod macos_bootstrap;

const MAX_PROFILE_ID_BYTES: usize = 64;
const MAX_RESOLVED_ADDRESSES: usize = 16;
const MAX_REVIEWED_FALLBACK_ADDRESSES: usize = 8;

fn is_fake_ip_benchmark(address: IpAddr) -> bool {
    let ipv4 = match address {
        IpAddr::V4(v4) => v4,
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => v4,
            None => return false,
        },
    };
    let octets = ipv4.octets();
    octets[0] == 198 && (18..=19).contains(&octets[1])
}

fn configuration_error(message: impl Into<String>) -> Error {
    Error::classified(ErrorKind::Configuration, message)
}

fn connector_error(message: impl Into<String>) -> Error {
    Error::classified(ErrorKind::GatewayHttp, message)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum AddressScope {
    Public,
    Private,
    Forbidden,
}

fn ipv4_scope(address: Ipv4Addr) -> AddressScope {
    let octets = address.octets();
    if address.is_unspecified()
        || address.is_loopback()
        || address.is_link_local()
        || address.is_multicast()
        || address.is_broadcast()
        || address.is_documentation()
        || octets[0] == 0
        || octets[0] >= 240
        || (octets[0] == 198 && (18..=19).contains(&octets[1]))
    {
        return AddressScope::Forbidden;
    }
    if address.is_private() || (octets[0] == 100 && (64..=127).contains(&octets[1])) {
        AddressScope::Private
    } else {
        AddressScope::Public
    }
}

fn ipv6_scope(address: Ipv6Addr) -> AddressScope {
    if let Some(mapped) = address.to_ipv4_mapped() {
        return ipv4_scope(mapped);
    }
    let segments = address.segments();
    if address.is_unspecified()
        || address.is_loopback()
        || address.is_multicast()
        || (segments[0] & 0xffc0) == 0xfe80
        || (segments[0] == 0x2001 && segments[1] == 0x0db8)
        || (segments[0] & 0xffc0) == 0xfec0
    {
        return AddressScope::Forbidden;
    }
    if (segments[0] & 0xfe00) == 0xfc00 {
        AddressScope::Private
    } else {
        AddressScope::Public
    }
}

fn address_scope(address: IpAddr) -> AddressScope {
    match address {
        IpAddr::V4(address) => ipv4_scope(address),
        IpAddr::V6(address) => ipv6_scope(address),
    }
}

fn valid_profile_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    !bytes.is_empty()
        && bytes.len() <= MAX_PROFILE_ID_BYTES
        && bytes.first().is_some_and(u8::is_ascii_alphanumeric)
        && bytes.last().is_some_and(u8::is_ascii_alphanumeric)
        && bytes
            .iter()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || *byte == b'-')
}

fn normalize_origin(value: &str) -> Result<(String, Host<String>, String, u16)> {
    let url = Url::parse(value).map_err(|_| configuration_error("invalid Gateway origin"))?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(configuration_error(
            "Gateway origin must be a credential-free HTTPS root",
        ));
    }
    let host = url
        .host()
        .ok_or_else(|| configuration_error("Gateway origin has no host"))?
        .to_owned();
    let host_text = url
        .host_str()
        .ok_or_else(|| configuration_error("Gateway origin has no host"))?
        .to_owned();
    let port = url
        .port_or_known_default()
        .ok_or_else(|| configuration_error("Gateway origin has no port"))?;
    Ok((url.origin().ascii_serialization(), host, host_text, port))
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GatewayConnectorGeneration {
    profile_id: String,
    profile_revision: u64,
    generation: u64,
    origin: String,
    host: String,
    port: u16,
    addresses: Vec<SocketAddr>,
    reviewed_private_gateway_allowed: bool,
    source_interface: Option<String>,
    source_address: Option<IpAddr>,
    selected_http_peer: Option<SocketAddr>,
}

impl GatewayConnectorGeneration {
    pub fn configured_reviewed_public_fallbacks(config: &serde_json::Value) -> Result<Vec<IpAddr>> {
        let Some(value) = config.pointer("/gateway_connector/reviewed_public_fallback_addresses")
        else {
            return Ok(Vec::new());
        };
        let entries = value.as_array().ok_or_else(|| {
            configuration_error("Gateway reviewed public fallback addresses must be an array")
        })?;
        if entries.len() > MAX_REVIEWED_FALLBACK_ADDRESSES {
            return Err(configuration_error(
                "Gateway reviewed public fallback address count exceeds limit",
            ));
        }
        let mut fallbacks = Vec::with_capacity(entries.len());
        for entry in entries {
            let ip = entry
                .as_str()
                .and_then(|text| text.parse::<IpAddr>().ok())
                .ok_or_else(|| {
                    configuration_error(
                        "Gateway reviewed public fallback address is not a valid IP",
                    )
                })?;
            if address_scope(ip) != AddressScope::Public {
                return Err(configuration_error(
                    "Gateway reviewed fallback address must be public",
                ));
            }
            if !fallbacks.contains(&ip) {
                fallbacks.push(ip);
            }
        }
        Ok(fallbacks)
    }

    pub fn resolve_with<F>(
        profile_id: &str,
        profile_revision: u64,
        generation: u64,
        origin: &str,
        reviewed_private_gateway_allowed: bool,
        resolver: F,
    ) -> Result<Self>
    where
        F: FnOnce(&str, u16) -> std::io::Result<Vec<SocketAddr>>,
    {
        Self::resolve_with_fallbacks(
            profile_id,
            profile_revision,
            generation,
            origin,
            reviewed_private_gateway_allowed,
            &[],
            None,
            resolver,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn resolve_with_fallbacks<F>(
        profile_id: &str,
        profile_revision: u64,
        generation: u64,
        origin: &str,
        reviewed_private_gateway_allowed: bool,
        reviewed_public_fallbacks: &[IpAddr],
        selected: Option<(&str, IpAddr)>,
        resolver: F,
    ) -> Result<Self>
    where
        F: FnOnce(&str, u16) -> std::io::Result<Vec<SocketAddr>>,
    {
        if !valid_profile_id(profile_id) || profile_revision == 0 || generation == 0 {
            return Err(configuration_error(
                "Gateway connector Profile or generation is invalid",
            ));
        }
        if reviewed_public_fallbacks.len() > MAX_REVIEWED_FALLBACK_ADDRESSES
            || reviewed_public_fallbacks
                .iter()
                .any(|ip| address_scope(*ip) != AddressScope::Public)
        {
            return Err(configuration_error(
                "Gateway reviewed public fallback addresses are invalid",
            ));
        }
        let (origin, parsed_host, host, port) = normalize_origin(origin)?;
        let connector = match parsed_host {
            Host::Ipv4(address) => Self::from_resolved(
                profile_id,
                profile_revision,
                generation,
                &origin,
                reviewed_private_gateway_allowed,
                vec![SocketAddr::new(IpAddr::V4(address), port)],
            )?,
            Host::Ipv6(address) => Self::from_resolved(
                profile_id,
                profile_revision,
                generation,
                &origin,
                reviewed_private_gateway_allowed,
                vec![SocketAddr::new(IpAddr::V6(address), port)],
            )?,
            Host::Domain(_) => {
                let mut fallback_addrs = Vec::with_capacity(reviewed_public_fallbacks.len());
                for &ip in reviewed_public_fallbacks {
                    let addr = SocketAddr::new(ip, port);
                    if !fallback_addrs.contains(&addr) {
                        fallback_addrs.push(addr);
                    }
                }
                if let Some((_, source_ip)) = selected
                    && fallback_addrs
                        .iter()
                        .any(|addr| addr.ip().is_ipv4() == source_ip.is_ipv4())
                {
                    fallback_addrs.retain(|addr| addr.ip().is_ipv4() == source_ip.is_ipv4());
                }
                match resolver(&host, port) {
                    Ok(resolved) if !resolved.is_empty() => {
                        if !fallback_addrs.is_empty()
                            && resolved
                                .iter()
                                .all(|addr| addr.port() == port && is_fake_ip_benchmark(addr.ip()))
                        {
                            // Discard external TUN Fake-IP (198.18.0.0/15) and
                            // fall back strictly to digest-verified public peers.
                            Self::from_resolved(
                                profile_id,
                                profile_revision,
                                generation,
                                &origin,
                                reviewed_private_gateway_allowed,
                                fallback_addrs,
                            )?
                        } else {
                            let mut connector = Self::from_resolved(
                                profile_id,
                                profile_revision,
                                generation,
                                &origin,
                                reviewed_private_gateway_allowed,
                                resolved,
                            )?;
                            // Never mix reviewed public fallbacks into a private
                            // campus split-DNS resolution set.
                            if !fallback_addrs.is_empty()
                                && connector.addresses.first().is_some_and(|first| {
                                    address_scope(first.ip()) == AddressScope::Public
                                })
                            {
                                for fallback in fallback_addrs {
                                    if connector.addresses.len() >= MAX_RESOLVED_ADDRESSES {
                                        break;
                                    }
                                    if !connector.addresses.contains(&fallback) {
                                        connector.addresses.push(fallback);
                                    }
                                }
                            }
                            connector
                        }
                    }
                    Ok(_) => {
                        if !fallback_addrs.is_empty() {
                            Self::from_resolved(
                                profile_id,
                                profile_revision,
                                generation,
                                &origin,
                                reviewed_private_gateway_allowed,
                                fallback_addrs,
                            )?
                        } else {
                            Self::from_resolved(
                                profile_id,
                                profile_revision,
                                generation,
                                &origin,
                                reviewed_private_gateway_allowed,
                                Vec::new(),
                            )?
                        }
                    }
                    Err(error) => {
                        if !fallback_addrs.is_empty() {
                            Self::from_resolved(
                                profile_id,
                                profile_revision,
                                generation,
                                &origin,
                                reviewed_private_gateway_allowed,
                                fallback_addrs,
                            )?
                        } else {
                            return Err(connector_error(format!(
                                "Gateway DNS resolution failed: {error}"
                            )));
                        }
                    }
                }
            }
        };
        let mut connector = match selected {
            Some((interface, address)) => connector.with_underlay(interface, address)?,
            None => connector,
        };
        if let Some(source_ip) = connector.source_address
            && connector
                .addresses
                .iter()
                .any(|addr| addr.ip().is_ipv4() == source_ip.is_ipv4())
        {
            let mut matching = Vec::with_capacity(connector.addresses.len());
            let mut other = Vec::new();
            for addr in connector.addresses {
                if addr.ip().is_ipv4() == source_ip.is_ipv4() {
                    matching.push(addr);
                } else {
                    other.push(addr);
                }
            }
            matching.extend(other);
            connector.addresses = matching;
        }
        Ok(connector)
    }

    pub fn resolve_system_from_config(
        profile_id: &str,
        profile_revision: u64,
        generation: u64,
        config: &serde_json::Value,
        campus_dns: &[Ipv4Addr],
        selected: Option<(&str, IpAddr)>,
    ) -> Result<Self> {
        let base_url = config["base_url"]
            .as_str()
            .ok_or_else(|| configuration_error("engine Gateway connector origin is invalid"))?;
        let private_allowed = config["gateway_connector"]["reviewed_private_gateway_allowed"]
            .as_bool()
            .ok_or_else(|| configuration_error("engine Gateway connector policy is invalid"))?;
        let public_fallbacks = Self::configured_reviewed_public_fallbacks(config)?;
        Self::resolve_system_for_underlay_with_fallbacks(
            profile_id,
            profile_revision,
            generation,
            base_url,
            private_allowed,
            &public_fallbacks,
            campus_dns,
            selected,
        )
    }

    /// Bootstrap only: the reviewed resolver must also be advertised by DHCP
    /// on its routed physical link. Never send application DNS over this path.
    pub fn resolve_system_for_underlay(
        profile_id: &str,
        profile_revision: u64,
        generation: u64,
        origin: &str,
        reviewed_private_gateway_allowed: bool,
        campus_dns: &[Ipv4Addr],
        selected: Option<(&str, IpAddr)>,
    ) -> Result<Self> {
        Self::resolve_system_for_underlay_with_fallbacks(
            profile_id,
            profile_revision,
            generation,
            origin,
            reviewed_private_gateway_allowed,
            &[],
            campus_dns,
            selected,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn resolve_system_for_underlay_with_fallbacks(
        profile_id: &str,
        profile_revision: u64,
        generation: u64,
        origin: &str,
        reviewed_private_gateway_allowed: bool,
        reviewed_public_fallbacks: &[IpAddr],
        campus_dns: &[Ipv4Addr],
        selected: Option<(&str, IpAddr)>,
    ) -> Result<Self> {
        #[cfg(not(target_os = "macos"))]
        let _ = campus_dns;
        Self::resolve_with_fallbacks(
            profile_id,
            profile_revision,
            generation,
            origin,
            reviewed_private_gateway_allowed,
            reviewed_public_fallbacks,
            selected,
            |host, port| {
                #[cfg(target_os = "macos")]
                if reviewed_private_gateway_allowed
                    && profile_id == "hkustgz"
                    && origin == "https://remote.hkust-gz.edu.cn"
                    && let Some(peers) = macos_bootstrap::resolve(host, port, campus_dns, selected)
                {
                    return peers;
                }
                #[cfg(target_os = "macos")]
                if let Some(peers) =
                    macos_bootstrap::resolve_selected_physical(host, port, selected)
                {
                    return Ok(peers);
                }
                (host, port)
                    .to_socket_addrs()
                    .map(|values| values.collect())
            },
        )
    }

    pub fn resolve_system(
        profile_id: &str,
        profile_revision: u64,
        generation: u64,
        origin: &str,
        reviewed_private_gateway_allowed: bool,
    ) -> Result<Self> {
        Self::resolve_with(
            profile_id,
            profile_revision,
            generation,
            origin,
            reviewed_private_gateway_allowed,
            |host, port| {
                (host, port)
                    .to_socket_addrs()
                    .map(|values| values.collect())
            },
        )
    }

    pub fn from_resolved(
        profile_id: &str,
        profile_revision: u64,
        generation: u64,
        origin: &str,
        reviewed_private_gateway_allowed: bool,
        resolved: Vec<SocketAddr>,
    ) -> Result<Self> {
        if !valid_profile_id(profile_id) || profile_revision == 0 || generation == 0 {
            return Err(configuration_error(
                "Gateway connector Profile or generation is invalid",
            ));
        }
        let (origin, parsed_host, host, port) = normalize_origin(origin)?;
        if resolved.is_empty() || resolved.len() > MAX_RESOLVED_ADDRESSES {
            return Err(configuration_error(
                "Gateway resolution set has an invalid size",
            ));
        }
        let mut addresses = Vec::with_capacity(resolved.len());
        let mut selected_scope = None;
        for address in resolved {
            if address.port() != port {
                return Err(configuration_error(
                    "Gateway resolution returned an unexpected port",
                ));
            }
            let scope = address_scope(address.ip());
            if scope == AddressScope::Forbidden
                || (scope == AddressScope::Private && !reviewed_private_gateway_allowed)
            {
                return Err(Error::classified(
                    ErrorKind::GatewayAddressRejected,
                    "Gateway resolution returned a forbidden address",
                ));
            }
            if selected_scope.is_some_and(|selected| selected != scope) {
                return Err(Error::classified(
                    ErrorKind::GatewayAddressRejected,
                    "Gateway resolution mixed public and private addresses",
                ));
            }
            selected_scope = Some(scope);
            if !addresses.contains(&address) {
                addresses.push(address);
            }
        }
        match parsed_host {
            Host::Ipv4(expected) => {
                if addresses.len() != 1 || addresses[0].ip() != IpAddr::V4(expected) {
                    return Err(configuration_error(
                        "Gateway IP literal does not match its peer address",
                    ));
                }
            }
            Host::Ipv6(expected) => {
                if addresses.len() != 1 || addresses[0].ip() != IpAddr::V6(expected) {
                    return Err(configuration_error(
                        "Gateway IP literal does not match its peer address",
                    ));
                }
            }
            Host::Domain(_) => {}
        }
        Ok(Self {
            profile_id: profile_id.to_owned(),
            profile_revision,
            generation,
            origin,
            host,
            port,
            addresses,
            reviewed_private_gateway_allowed,
            source_interface: None,
            source_address: None,
            selected_http_peer: None,
        })
    }

    pub fn with_underlay(mut self, interface: &str, source_address: IpAddr) -> Result<Self> {
        if interface.is_empty()
            || interface.len() > 64
            || !interface.bytes().all(|byte| {
                byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.' | b':')
            })
            || source_address.is_unspecified()
            || source_address.is_loopback()
            || source_address.is_multicast()
        {
            return Err(configuration_error("Gateway underlay selection is invalid"));
        }
        self.source_interface = Some(interface.to_owned());
        self.source_address = Some(source_address);
        Ok(self)
    }

    pub fn profile_id(&self) -> &str {
        &self.profile_id
    }

    pub const fn profile_revision(&self) -> u64 {
        self.profile_revision
    }

    pub const fn generation(&self) -> u64 {
        self.generation
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    pub fn host(&self) -> &str {
        &self.host
    }

    pub const fn port(&self) -> u16 {
        self.port
    }

    pub fn resolved_addresses(&self) -> &[SocketAddr] {
        &self.addresses
    }

    pub const fn reviewed_private_gateway_allowed(&self) -> bool {
        self.reviewed_private_gateway_allowed
    }

    pub fn peer_allowed(&self, peer: SocketAddr) -> bool {
        self.addresses.contains(&peer)
    }

    /// Returns a connector for the same Profile, origin, generation and allowed
    /// peer set with `peer` rotated to the front and pinned for HTTPS session
    /// affinity.
    pub fn with_preferred_peer(&self, peer: SocketAddr) -> Result<Self> {
        let Some(index) = self
            .addresses
            .iter()
            .position(|candidate| *candidate == peer)
        else {
            return Err(Error::classified(
                ErrorKind::GatewayProtocolInvalid,
                "requested Gateway peer is outside the connector generation",
            ));
        };
        let mut next = self.clone();
        next.addresses.rotate_left(index);
        next.selected_http_peer = Some(peer);
        Ok(next)
    }

    pub fn apply_to_reqwest_builder(&self, builder: ClientBuilder) -> ClientBuilder {
        let addresses = self
            .selected_http_peer
            .as_ref()
            .map(std::slice::from_ref)
            .unwrap_or(self.addresses.as_slice());
        let mut builder = builder.no_proxy().resolve_to_addrs(&self.host, addresses);
        if let Some(address) = self.source_address {
            builder = builder.local_address(address);
        }
        #[cfg(not(target_os = "windows"))]
        if let Some(interface) = self.source_interface.as_deref() {
            builder = builder.interface(interface);
        }
        builder
    }

    fn connect_address(&self, peer: SocketAddr, timeout: Duration) -> std::io::Result<TcpStream> {
        let Some(source) = self.source_address else {
            return TcpStream::connect_timeout(&peer, timeout);
        };
        if source.is_ipv4() != peer.is_ipv4() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::AddrNotAvailable,
                "selected source address family does not match Gateway peer",
            ));
        }
        let socket = Socket::new(Domain::for_address(peer), Type::STREAM, Some(Protocol::TCP))?;
        socket.bind(&SocketAddr::new(source, 0).into())?;
        socket.connect_timeout(&peer.into(), timeout)?;
        Ok(socket.into())
    }

    pub fn connect_tcp(&self, timeout: Duration) -> Result<TcpStream> {
        self.connect_tcp_with(timeout, Instant::now, |address, attempt_timeout| {
            self.connect_address(address, attempt_timeout)
        })
    }

    fn connect_tcp_with<F>(
        &self,
        timeout: Duration,
        now: impl Fn() -> Instant,
        mut dial: F,
    ) -> Result<TcpStream>
    where
        F: FnMut(SocketAddr, Duration) -> std::io::Result<TcpStream>,
    {
        if timeout.is_zero() {
            return Err(configuration_error(
                "Gateway connector timeout must be nonzero",
            ));
        }
        let deadline = now()
            .checked_add(timeout)
            .ok_or_else(|| configuration_error("Gateway connector timeout is too large"))?;
        let mut last_error = None;
        for (index, address) in self.addresses.iter().enumerate() {
            let remaining = deadline.saturating_duration_since(now());
            if remaining.is_zero() {
                break;
            }
            // Remain strictly sequential (one gateway connection attempt at a
            // time), but cap each candidate to its fair share of the remaining
            // deadline so one black-holed peer cannot starve later reachable
            // peers. Fast refusals leave their unused budget to later peers.
            let attempt_timeout = per_peer_connect_timeout(remaining, self.addresses.len() - index);
            match dial(*address, attempt_timeout) {
                Ok(stream) => {
                    self.verify_connected_peer(&stream)?;
                    return Ok(stream);
                }
                Err(error) => last_error = Some(error),
            }
        }
        Err(connector_error(format!(
            "cannot connect to any Gateway peer: {}",
            last_error
                .map(|error| error.to_string())
                .unwrap_or_else(|| "no address".to_owned())
        )))
    }

    pub fn connect_tcp_to(&self, peer: SocketAddr, timeout: Duration) -> Result<TcpStream> {
        if timeout.is_zero() {
            return Err(configuration_error(
                "Gateway connector timeout must be nonzero",
            ));
        }
        if !self.peer_allowed(peer) {
            return Err(Error::classified(
                ErrorKind::GatewayProtocolInvalid,
                "requested Gateway peer is outside the connector generation",
            ));
        }
        let stream = self.connect_address(peer, timeout).map_err(|error| {
            connector_error(format!(
                "cannot connect to the selected Gateway peer: {error}"
            ))
        })?;
        self.verify_connected_peer(&stream)?;
        Ok(stream)
    }

    fn verify_connected_peer(&self, stream: &TcpStream) -> Result<()> {
        let peer = stream
            .peer_addr()
            .map_err(|error| connector_error(format!("cannot inspect Gateway peer: {error}")))?;
        if !self.peer_allowed(peer) {
            return Err(Error::classified(
                ErrorKind::GatewayProtocolInvalid,
                "connected Gateway peer is outside the connector generation",
            ));
        }
        Ok(())
    }
}

pub(crate) fn per_peer_connect_timeout(remaining: Duration, remaining_peers: usize) -> Duration {
    let peers = u32::try_from(remaining_peers.max(1)).unwrap_or(u32::MAX);
    let share = remaining / peers;
    if share.is_zero() {
        remaining.min(Duration::from_millis(1))
    } else {
        share
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::blocking::Client;

    fn public(address: &str) -> SocketAddr {
        if address.contains(':') {
            format!("[{address}]:443").parse().unwrap()
        } else {
            format!("{address}:443").parse().unwrap()
        }
    }

    #[test]
    fn connector_binds_reviewed_profile_origin_generation_and_dns_set() {
        let connector = GatewayConnectorGeneration::from_resolved(
            "school-a",
            7,
            11,
            "https://vpn.example.edu",
            false,
            vec![public("8.8.8.8"), public("1.1.1.1"), public("8.8.8.8")],
        )
        .unwrap();
        assert_eq!(connector.profile_id(), "school-a");
        assert_eq!(connector.profile_revision(), 7);
        assert_eq!(connector.generation(), 11);
        assert_eq!(connector.origin(), "https://vpn.example.edu");
        assert_eq!(connector.host(), "vpn.example.edu");
        assert_eq!(connector.port(), 443);
        assert_eq!(connector.resolved_addresses().len(), 2);
        assert!(connector.peer_allowed(public("8.8.8.8")));
        assert!(!connector.peer_allowed(public("9.9.9.9")));
        connector
            .apply_to_reqwest_builder(Client::builder().use_preconfigured_tls(
                crate::gateway_tls::client_config(connector.origin(), None).unwrap(),
            ))
            .build()
            .unwrap();
        let rejected = connector
            .connect_tcp_to(public("9.9.9.9"), Duration::from_millis(1))
            .unwrap_err();
        assert_eq!(rejected.kind(), ErrorKind::GatewayProtocolInvalid);
    }

    #[test]
    fn underlay_selection_is_bounded_and_applies_to_http_and_raw_transports() {
        let connector = GatewayConnectorGeneration::from_resolved(
            "school-a",
            7,
            11,
            "https://vpn.example.edu",
            false,
            vec![public("8.8.8.8")],
        )
        .unwrap()
        .with_underlay("en0", "192.0.2.10".parse().unwrap())
        .unwrap();
        assert_eq!(connector.source_interface.as_deref(), Some("en0"));
        assert_eq!(
            connector.source_address,
            Some("192.0.2.10".parse().unwrap())
        );
        connector
            .apply_to_reqwest_builder(Client::builder().use_preconfigured_tls(
                crate::gateway_tls::client_config(connector.origin(), None).unwrap(),
            ))
            .build()
            .unwrap();
        for (interface, address) in [
            ("", "192.0.2.10"),
            ("adapter with spaces", "192.0.2.10"),
            ("en0", "127.0.0.1"),
            ("en0", "224.0.0.1"),
        ] {
            let candidate = GatewayConnectorGeneration::from_resolved(
                "school-a",
                7,
                11,
                "https://vpn.example.edu",
                false,
                vec![public("8.8.8.8")],
            )
            .unwrap();
            assert!(
                candidate
                    .with_underlay(interface, address.parse().unwrap())
                    .is_err()
            );
        }
    }

    #[test]
    fn origin_is_an_exact_credential_free_https_root() {
        for origin in [
            "http://vpn.example.edu",
            "https://user@vpn.example.edu",
            "https://vpn.example.edu/path",
            "https://vpn.example.edu/?query=1",
            "https://vpn.example.edu/#fragment",
        ] {
            assert!(
                GatewayConnectorGeneration::from_resolved(
                    "school-a",
                    1,
                    1,
                    origin,
                    false,
                    vec![public("8.8.8.8")],
                )
                .is_err()
            );
        }
    }

    #[test]
    fn default_policy_rejects_private_and_always_forbidden_results() {
        for address in [
            "10.0.0.1",
            "100.64.0.1",
            "127.0.0.1",
            "169.254.1.1",
            "224.0.0.1",
            "0.0.0.0",
            "192.0.2.1",
            "198.18.0.1",
        ] {
            assert!(
                GatewayConnectorGeneration::from_resolved(
                    "school-a",
                    1,
                    1,
                    "https://vpn.example.edu",
                    false,
                    vec![public(address)],
                )
                .is_err(),
                "{address}"
            );
        }
    }

    #[test]
    fn reviewed_hkust_policy_accepts_split_dns_without_weakening_forbidden_peers() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../config/hkustgz.json")).unwrap();
        let allowed = config["gateway_connector"]["reviewed_private_gateway_allowed"]
            .as_bool()
            .unwrap();
        assert!(allowed);
        for address in [
            "10.23.45.67",
            "172.20.1.2",
            "192.168.2.3",
            "fd12::1",
            "8.8.8.8",
        ] {
            assert!(
                GatewayConnectorGeneration::from_resolved(
                    "hkustgz",
                    1,
                    1,
                    "https://vpn.example.edu",
                    allowed,
                    vec![public(address)]
                )
                .is_ok()
            );
        }
        for allowed in [false, true] {
            for addresses in [
                vec![public("127.0.0.1")],
                vec![public("169.254.1.1")],
                vec![public("198.18.0.1")],
                vec![public("::1")],
                vec![public("fe80::1")],
                vec![public("10.23.45.67"), public("8.8.8.8")],
            ] {
                let error = GatewayConnectorGeneration::from_resolved(
                    "school-a",
                    1,
                    1,
                    "https://vpn.example.edu",
                    allowed,
                    addresses,
                )
                .unwrap_err();
                assert_eq!(error.kind(), ErrorKind::GatewayAddressRejected);
                assert!(!error.to_string().contains("10.23.45.67"));
            }
        }
        let error = GatewayConnectorGeneration::from_resolved(
            "custom-a",
            1,
            1,
            "https://vpn.example.edu",
            false,
            vec![public("10.23.45.67")],
        )
        .unwrap_err();
        assert_eq!(error.kind(), ErrorKind::GatewayAddressRejected);
    }

    #[test]
    fn reviewed_private_exception_never_allows_local_or_mixed_scope() {
        let private = GatewayConnectorGeneration::from_resolved(
            "school-a",
            1,
            1,
            "https://vpn.example.edu",
            true,
            vec![public("10.0.0.1"), public("10.0.0.2")],
        )
        .unwrap();
        assert!(private.reviewed_private_gateway_allowed());
        for address in ["127.0.0.1", "169.254.1.1", "224.0.0.1"] {
            assert!(
                GatewayConnectorGeneration::from_resolved(
                    "school-a",
                    1,
                    1,
                    "https://vpn.example.edu",
                    true,
                    vec![public(address)],
                )
                .is_err()
            );
        }
        assert!(
            GatewayConnectorGeneration::from_resolved(
                "school-a",
                1,
                1,
                "https://vpn.example.edu",
                true,
                vec![public("10.0.0.1"), public("8.8.8.8")],
            )
            .is_err()
        );
        let private_v6 = GatewayConnectorGeneration::from_resolved(
            "school-a",
            1,
            1,
            "https://vpn.example.edu",
            true,
            vec![public("fd00::1")],
        )
        .unwrap();
        assert!(private_v6.peer_allowed(public("fd00::1")));
        for address in ["::1", "fe80::1", "ff02::1", "2001:db8::1"] {
            assert!(
                GatewayConnectorGeneration::from_resolved(
                    "school-a",
                    1,
                    1,
                    "https://vpn.example.edu",
                    true,
                    vec![public(address)],
                )
                .is_err()
            );
        }
    }

    #[test]
    fn ip_literal_skips_dns_and_must_match_exact_peer() {
        let mut resolutions = 0;
        let connector = GatewayConnectorGeneration::resolve_with(
            "school-a",
            1,
            1,
            "https://8.8.8.8",
            false,
            |_host, _port| {
                resolutions += 1;
                Ok(vec![])
            },
        )
        .unwrap();
        assert_eq!(resolutions, 0);
        assert!(connector.peer_allowed(public("8.8.8.8")));
        assert!(
            GatewayConnectorGeneration::from_resolved(
                "school-a",
                1,
                1,
                "https://8.8.8.8",
                false,
                vec![public("1.1.1.1")],
            )
            .is_err()
        );
    }

    #[test]
    fn resolver_failure_bounds_and_port_drift_fail_closed() {
        let error = GatewayConnectorGeneration::resolve_with(
            "school-a",
            1,
            1,
            "https://vpn.example.edu:8443",
            false,
            |_host, _port| Err(std::io::Error::other("fixture")),
        )
        .unwrap_err();
        assert_eq!(error.kind(), ErrorKind::GatewayHttp);
        assert!(
            GatewayConnectorGeneration::from_resolved(
                "school-a",
                1,
                1,
                "https://vpn.example.edu:8443",
                false,
                vec![public("8.8.8.8")],
            )
            .is_err()
        );
        assert!(
            GatewayConnectorGeneration::from_resolved(
                "school-a",
                1,
                1,
                "https://vpn.example.edu",
                false,
                (0..=MAX_RESOLVED_ADDRESSES)
                    .map(|index| SocketAddr::new(
                        IpAddr::V4(Ipv4Addr::new(8, 8, 4, index as u8)),
                        443
                    ))
                    .collect(),
            )
            .is_err()
        );
    }

    #[test]
    fn invalid_profile_generation_and_timeout_are_rejected() {
        assert!(
            GatewayConnectorGeneration::from_resolved(
                "School A",
                1,
                1,
                "https://vpn.example.edu",
                false,
                vec![public("8.8.8.8")],
            )
            .is_err()
        );
        let connector = GatewayConnectorGeneration::from_resolved(
            "school-a",
            1,
            1,
            "https://vpn.example.edu",
            false,
            vec![public("8.8.8.8")],
        )
        .unwrap();
        assert!(connector.connect_tcp(Duration::ZERO).is_err());
    }

    #[test]
    fn per_peer_connect_timeout_splits_budget_fairly_without_starving_later_peers() {
        assert_eq!(
            per_peer_connect_timeout(Duration::from_secs(15), 1),
            Duration::from_secs(15)
        );
        assert_eq!(
            per_peer_connect_timeout(Duration::from_secs(15), 2),
            Duration::from_millis(7_500)
        );
        assert_eq!(
            per_peer_connect_timeout(Duration::from_secs(15), 3),
            Duration::from_secs(5)
        );
        assert_eq!(
            per_peer_connect_timeout(Duration::from_nanos(1), 4),
            Duration::from_nanos(1)
        );
    }

    #[test]
    fn multi_peer_connect_bounds_each_attempt_and_preserves_unused_budget() {
        let first = public("8.8.8.8");
        let second = public("1.1.1.1");
        let connector = GatewayConnectorGeneration::from_resolved(
            "school-a",
            1,
            1,
            "https://vpn.example.edu",
            false,
            vec![first, second],
        )
        .unwrap();

        // An immediate refusal leaves the entire budget available to the next peer.
        let start = Instant::now();
        let mut fast_attempts = Vec::new();
        let error = connector
            .connect_tcp_with(
                Duration::from_secs(10),
                || start,
                |peer, budget| {
                    fast_attempts.push((peer, budget));
                    Err(std::io::Error::from(std::io::ErrorKind::ConnectionRefused))
                },
            )
            .unwrap_err();
        assert_eq!(error.kind(), ErrorKind::GatewayHttp);
        assert_eq!(fast_attempts.len(), 2);
        assert_eq!(fast_attempts[0].0, first);
        assert_eq!(fast_attempts[1].0, second);
        assert_eq!(fast_attempts[0].1, Duration::from_secs(5));
        assert_eq!(fast_attempts[1].1, Duration::from_secs(10));

        // Advance the same monotonic clock as the dial. A real sleep may overshoot
        // its requested duration when the test thread is descheduled.
        let stalled = |overshoot: Duration| {
            let clock = std::cell::Cell::new(start);
            let mut attempts = Vec::new();
            let error = connector
                .connect_tcp_with(
                    Duration::from_millis(80),
                    || clock.get(),
                    |peer, budget| {
                        attempts.push((peer, budget));
                        if peer == first {
                            clock.set(clock.get() + budget + overshoot);
                            Err(std::io::Error::from(std::io::ErrorKind::TimedOut))
                        } else {
                            Err(std::io::Error::from(std::io::ErrorKind::ConnectionRefused))
                        }
                    },
                )
                .unwrap_err();
            assert_eq!(error.kind(), ErrorKind::GatewayHttp);
            attempts
        };
        let share = Duration::from_millis(40);
        assert_eq!(stalled(Duration::ZERO), [(first, share), (second, share)]);
        assert_eq!(
            stalled(Duration::from_millis(25)),
            [(first, share), (second, Duration::from_millis(15))]
        );
        assert_eq!(
            stalled(Duration::from_millis(30)),
            [(first, share), (second, Duration::from_millis(10))]
        );
        assert_eq!(stalled(share), [(first, share)]);
        assert_eq!(stalled(Duration::from_millis(41)), [(first, share)]);

        // Connected peer verification remains enforced on any returned socket.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let loopback = listener.local_addr().unwrap();
        let out_of_set = connector
            .connect_tcp_with(Duration::from_secs(1), Instant::now, |_peer, _budget| {
                TcpStream::connect(loopback)
            })
            .unwrap_err();
        assert_eq!(out_of_set.kind(), ErrorKind::GatewayProtocolInvalid);
    }

    #[test]
    fn reviewed_public_fallbacks_preserve_dns_first_and_never_mix_with_private_campus_peers() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../config/hkustgz.json")).unwrap();
        let fallbacks =
            GatewayConnectorGeneration::configured_reviewed_public_fallbacks(&config).unwrap();
        assert!(fallbacks.len() >= 4);
        assert!(fallbacks.contains(&"183.234.63.35".parse::<IpAddr>().unwrap()));
        assert!(fallbacks.contains(&"218.107.35.197".parse::<IpAddr>().unwrap()));

        // Public DNS answer stays first; reviewed public fallbacks follow without duplication.
        let public_dns = GatewayConnectorGeneration::resolve_with_fallbacks(
            "hkustgz",
            1,
            1,
            "https://remote.hkust-gz.edu.cn",
            true,
            &fallbacks,
            None,
            |_host, _port| Ok(vec![public("118.143.41.194")]),
        )
        .unwrap();
        assert_eq!(public_dns.resolved_addresses()[0], public("118.143.41.194"));
        assert_eq!(public_dns.resolved_addresses()[1], public("183.234.63.35"));
        assert_eq!(public_dns.resolved_addresses().len(), fallbacks.len());

        // Campus private split-DNS stays strictly private; public fallbacks are never mixed in.
        let campus_private = GatewayConnectorGeneration::resolve_with_fallbacks(
            "hkustgz",
            1,
            1,
            "https://remote.hkust-gz.edu.cn",
            true,
            &fallbacks,
            None,
            |_host, _port| Ok(vec![public("10.90.58.3")]),
        )
        .unwrap();
        assert_eq!(campus_private.resolved_addresses(), &[public("10.90.58.3")]);
        assert!(!campus_private.peer_allowed(public("183.234.63.35")));
    }

    #[test]
    fn reviewed_public_fallbacks_recover_from_fake_ip_and_dns_errors_without_weakening_other_forbidden_peers()
     {
        let fallbacks = vec![
            "183.234.63.35".parse::<IpAddr>().unwrap(),
            "218.107.35.197".parse::<IpAddr>().unwrap(),
        ];

        // Proxy TUN Fake-IP (198.18.0.0/15) is discarded and replaced by reviewed public fallbacks.
        let recovered_fake_ip = GatewayConnectorGeneration::resolve_with_fallbacks(
            "hkustgz",
            1,
            1,
            "https://remote.hkust-gz.edu.cn",
            true,
            &fallbacks,
            None,
            |_host, _port| Ok(vec![public("198.18.0.55")]),
        )
        .unwrap();
        assert!(!recovered_fake_ip.peer_allowed(public("198.18.0.55")));
        assert_eq!(
            recovered_fake_ip.resolved_addresses(),
            &[public("183.234.63.35"), public("218.107.35.197")]
        );

        // DNS failure on a reviewed profile also recovers using reviewed public fallbacks.
        let recovered_dns_err = GatewayConnectorGeneration::resolve_with_fallbacks(
            "hkustgz",
            1,
            1,
            "https://remote.hkust-gz.edu.cn",
            true,
            &fallbacks,
            None,
            |_host, _port| Err(std::io::Error::other("dns unavailable")),
        )
        .unwrap();
        assert_eq!(
            recovered_dns_err.resolved_addresses(),
            &[public("183.234.63.35"), public("218.107.35.197")]
        );

        // Unreviewed profiles (empty fallbacks) still fail closed on Fake-IP and DNS errors.
        let fake_ip_unreviewed = GatewayConnectorGeneration::resolve_with_fallbacks(
            "custom-a",
            1,
            1,
            "https://vpn.example.edu",
            false,
            &[],
            None,
            |_host, _port| Ok(vec![public("198.18.0.55")]),
        )
        .unwrap_err();
        assert_eq!(fake_ip_unreviewed.kind(), ErrorKind::GatewayAddressRejected);

        // Loopback, link-local, multicast and mixed scopes STILL fail closed even with fallbacks!
        for forbidden in [
            vec![public("127.0.0.1")],
            vec![public("169.254.1.1")],
            vec![public("224.0.0.1")],
            vec![public("10.90.58.3"), public("8.8.8.8")],
        ] {
            let error = GatewayConnectorGeneration::resolve_with_fallbacks(
                "hkustgz",
                1,
                1,
                "https://remote.hkust-gz.edu.cn",
                true,
                &fallbacks,
                None,
                |_host, _port| Ok(forbidden),
            )
            .unwrap_err();
            assert_eq!(error.kind(), ErrorKind::GatewayAddressRejected);
        }

        // Non-public fallback configuration is rejected before startup.
        for bad_config in [
            serde_json::json!({"gateway_connector": {"reviewed_public_fallback_addresses": ["10.0.0.1"]}}),
            serde_json::json!({"gateway_connector": {"reviewed_public_fallback_addresses": ["198.18.0.1"]}}),
            serde_json::json!({"gateway_connector": {"reviewed_public_fallback_addresses": ["127.0.0.1"]}}),
            serde_json::json!({"gateway_connector": {"reviewed_public_fallback_addresses": "183.234.63.35"}}),
        ] {
            assert_eq!(
                GatewayConnectorGeneration::configured_reviewed_public_fallbacks(&bad_config)
                    .unwrap_err()
                    .kind(),
                ErrorKind::Configuration
            );
        }

        // IP literal origins ignore domain fallbacks.
        let ip_literal = GatewayConnectorGeneration::resolve_with_fallbacks(
            "hkustgz",
            1,
            1,
            "https://8.8.8.8",
            true,
            &fallbacks,
            None,
            |_host, _port| unreachable!("IP literal skips resolver"),
        )
        .unwrap();
        assert_eq!(ip_literal.resolved_addresses(), &[public("8.8.8.8")]);
    }

    #[test]
    fn preferred_peer_rotates_and_pins_only_allowed_peers_and_underlay_prefers_matching_family() {
        let connector = GatewayConnectorGeneration::resolve_with_fallbacks(
            "hkustgz",
            1,
            1,
            "https://remote.hkust-gz.edu.cn",
            false,
            &["183.234.63.35".parse().unwrap()],
            Some(("en0", "192.168.3.116".parse().unwrap())),
            |_host, _port| {
                Ok(vec![
                    public("2606:4700:4700::1111"),
                    public("118.143.41.194"),
                ])
            },
        )
        .unwrap();
        // Matching IPv4 peers are placed ahead of IPv6 when IPv4 underlay is bound.
        assert_eq!(connector.resolved_addresses()[0], public("118.143.41.194"));
        assert_eq!(connector.resolved_addresses()[1], public("183.234.63.35"));
        assert_eq!(
            connector.resolved_addresses()[2],
            public("2606:4700:4700::1111")
        );

        let preferred = connector
            .with_preferred_peer(public("183.234.63.35"))
            .unwrap();
        assert_eq!(preferred.resolved_addresses()[0], public("183.234.63.35"));
        assert_eq!(preferred.selected_http_peer, Some(public("183.234.63.35")));
        assert!(preferred.peer_allowed(public("118.143.41.194")));
        assert_eq!(
            connector
                .with_preferred_peer(public("9.9.9.9"))
                .unwrap_err()
                .kind(),
            ErrorKind::GatewayProtocolInvalid
        );
    }
}
