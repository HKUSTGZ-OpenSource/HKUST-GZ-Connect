//! Android-only composition root. A fresh APK-owned process serves exactly one
//! generation. Authentication, transport and gateway DNS remain engine-owned.
mod aliases;
mod dns;
mod ingress;
mod profile;
mod relay;
mod wire;

use aliases::Aliases;
use dns::{Direct, SplitDns};
use ec_compat::{
    Error, ErrorKind,
    engine::{
        dns::{VpnDnsResolver, select_vpn_dns_servers},
        ip_packet::DEFAULT_STACK_MTU,
        netstack::VirtualNetstack,
        provider_composition::ProductionProviderSet,
        session::ModernL3Connection,
        socks_auth::EngineCredentials,
    },
    gateway_connector::GatewayConnectorGeneration,
};
use ingress::Ingress;
use profile::Profile;
use relay::Relay;
use std::{
    path::Path,
    sync::{Arc, atomic::Ordering},
    time::Duration,
};
use tokio::sync::mpsc;
use wire::{Control, Event, Failure, Result, emit};

fn auth_failure(kind: ErrorKind) -> Failure {
    match kind {
        ErrorKind::AuthenticationRejected => Failure::Rejected,
        ErrorKind::UnsupportedCapability | ErrorKind::CapabilityUnavailable => Failure::Unsupported,
        ErrorKind::GatewayPreloginUnavailable | ErrorKind::GatewayAddressRejected => {
            Failure::Gateway
        }
        ErrorKind::Credentials => Failure::Input,
        _ => Failure::Unknown,
    }
}

fn main() {
    let mut cleanup = false;
    let mut reader = None;
    let status = (|| {
        emit(wire::HELLO, &[1])?;
        let Some(credentials) = wire::login(&mut std::io::stdin().lock())? else {
            return Ok(());
        };
        let control = Control::default();
        let input = control.clone();
        let (tx, rx) = mpsc::channel(128);
        reader = Some(std::thread::spawn(move || {
            input.read(std::io::stdin().lock(), tx)
        }));
        let result = run(credentials, &control, rx, &mut cleanup);
        if control.malformed.load(Ordering::Acquire) {
            Err(Failure::Engine)
        } else if control.cancelled.is_cancelled() {
            Ok(())
        } else {
            result
        }
    })();
    let code = status.err().map_or(0, |kind| kind as u8);
    let _ = emit(wire::CLOSED, &[code, u8::from(cleanup)]);
    // The owner closes stdin on CLOSED. EOF, malformed input and explicit
    // STOP also wake the reader. The Android owner enforces a hard deadline.
    if let Some(reader) = reader {
        let _ = reader.join();
    }
    if code != 0 {
        std::process::exit(1);
    }
}

fn run(
    credentials: EngineCredentials,
    control: &Control,
    input: mpsc::Receiver<Event>,
    cleanup: &mut bool,
) -> Result<()> {
    let profile = Profile::load()?;
    let aliases = Aliases::open(Path::new("."))?;
    if control.cancelled.is_cancelled() {
        return Ok(());
    }
    emit(wire::AUTHENTICATING, &[])?;
    let binding = &profile.binding;
    // One child has exactly one immutable connector generation.
    let connector = GatewayConnectorGeneration::resolve_system_from_config(
        binding.profile_id(),
        binding.profile_revision(),
        1,
        &profile.config,
        &profile.dns,
        None,
    )
    .map_err(|_| Failure::Gateway)?;
    let providers = ProductionProviderSet::from_config_with_connector(
        binding.protocol_family(),
        &profile.config,
        Arc::new(connector),
    )
    .map_err(|_| Failure::Engine)?;
    let session = providers
        .authentication_provider()
        .authenticate_password_cancellable(
            &credentials.gateway_username,
            &credentials.gateway_password,
            &control.cancelled,
        )
        .map_err(|error| {
            let error = Error::from(error);
            *cleanup |= error.cleanup_unconfirmed();
            auth_failure(error.kind())
        })?;
    drop(credentials);
    if control.cancelled.is_cancelled() || emit(wire::PREPARING, &[]).is_err() {
        *cleanup |= session.logout().is_err();
        return Err(Failure::Engine);
    }
    let (session, connection) = providers
        .transport_backend()
        .connect_or_logout_cancellable(session, &control.cancelled)
        .map_err(|err| {
            *cleanup |= err.cleanup_unconfirmed();
            Failure::Tunnel
        })?;
    let result = serve(connection, profile, aliases, control, input, cleanup);
    *cleanup |= session.logout().is_err();
    result
}

fn serve(
    connection: ModernL3Connection,
    profile: Profile,
    aliases: Aliases,
    control: &Control,
    input: mpsc::Receiver<Event>,
    cleanup: &mut bool,
) -> Result<()> {
    if control.cancelled.is_cancelled() {
        return Ok(());
    }
    let servers = select_vpn_dns_servers(connection.dns_servers(), &profile.dns)
        .map_err(|_| Failure::Tunnel)?
        .ok_or(Failure::Tunnel)?
        .into_servers();
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .map_err(|_| Failure::Engine)?;
    let status = runtime.block_on(async {
        let net = Arc::new(
            VirtualNetstack::start(connection.into_data_plane(), DEFAULT_STACK_MTU)
                .map_err(|_| Failure::Tunnel)?,
        );
        let result = forward(&net, servers, profile, aliases, control, input).await;
        *cleanup |= net.shutdown(Duration::from_secs(2)).await.is_err();
        result
    });
    runtime.shutdown_timeout(Duration::from_secs(1));
    status
}

async fn forward(
    net: &Arc<VirtualNetstack>,
    servers: Vec<std::net::Ipv4Addr>,
    profile: Profile,
    aliases: Aliases,
    control: &Control,
    input: mpsc::Receiver<Event>,
) -> Result<()> {
    let resolver = VpnDnsResolver::new(Arc::clone(net), servers, Duration::from_secs(5))
        .map_err(|_| Failure::Tunnel)?;
    let (tx, requests) = mpsc::channel(32);
    let dns = SplitDns {
        resolver: Arc::new(resolver),
        aliases,
        routes: profile.routes,
        direct: Direct::new(tx),
    };
    let mut relay = Relay::new(dns, Arc::clone(net));
    let (tx, incoming) = mpsc::channel(64);
    let mut front = Ingress::open(tx).await?;
    let result = pump(
        net, control, input, requests, incoming, &mut relay, &mut front,
    )
    .await;
    control.ready.store(false, Ordering::Release);
    if let Err(failure) = result {
        // Revoke TUN routing before waiting for the engine and Gateway logout.
        let _ = emit(wire::RETIRING, &[failure as u8]);
    }
    relay.jobs.shutdown().await;
    front.shutdown().await;
    result
}

async fn pump(
    net: &VirtualNetstack,
    control: &Control,
    mut events: mpsc::Receiver<Event>,
    mut queries: mpsc::Receiver<Vec<u8>>,
    mut incoming: mpsc::Receiver<ingress::Incoming>,
    relay: &mut Relay,
    front: &mut Ingress,
) -> Result<()> {
    if control.cancelled.is_cancelled() {
        return Ok(());
    }
    control.ready.store(true, Ordering::Release);
    emit(wire::READY, &[])?;
    let mut health = tokio::time::interval(Duration::from_secs(1));
    while !control.cancelled.is_cancelled() {
        tokio::select! {
            event = events.recv() => match event {
                Some(Event::Packet(bytes)) => front.inject(&bytes, &relay.dns.aliases).await?,
                Some(Event::Dns(id, reply)) => relay.dns.direct.receive(id, reply),
                None => break,
            },
            packet = front.packets.rx.recv_async() => {
                let packet = packet.ok_or(Failure::Engine)?;
                emit(wire::PACKET, &packet)?;
            },
            Some(query) = queries.recv() => emit(wire::DNS_QUERY, &query)?,
            Some(flow) = incoming.recv() => relay.dispatch(flow),
            Some(result) = relay.jobs.join_next(), if !relay.jobs.is_empty() => {
                result.map_err(|_| Failure::Engine)??;
            },
            _ = health.tick() => {
                if !net.is_healthy() { return Err(Failure::Tunnel); }
                if !front.healthy() { return Err(Failure::Engine); }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn errors_are_typed_and_uncertain_auth_never_becomes_bad_password() {
        assert_eq!(
            auth_failure(ErrorKind::AuthenticationRejected),
            Failure::Rejected
        );
        assert_eq!(
            auth_failure(ErrorKind::AuthenticationIndeterminate),
            Failure::Unknown
        );
        assert_eq!(
            auth_failure(ErrorKind::AuthenticationProtocolInvalid),
            Failure::Unknown
        );
        assert_eq!(
            auth_failure(ErrorKind::UnsupportedCapability),
            Failure::Unsupported
        );
        assert_eq!(
            auth_failure(ErrorKind::GatewayPreloginUnavailable),
            Failure::Gateway
        );
    }
}
