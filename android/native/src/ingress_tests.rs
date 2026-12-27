//! A simulated Android IP interface and simulated campus endpoint drive the
//! real relay in both directions, entirely inside bounded memory pipes.
use super::*;
use crate::{
    aliases::tests::Directory,
    dns::{Direct, SplitDns},
    profile::Profile,
    relay::{CampusSockets, Relay},
};
use ec_compat::engine::proxy::{NameResolver, ResolveFuture};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    time::{Duration, timeout},
};

const ASSIGNED: Ipv4Addr = Ipv4Addr::new(10, 1, 2, 3);
const SITE: Ipv4Addr = Ipv4Addr::new(10, 4, 5, 6);

struct OfflineCampus(Channel);
impl CampusSockets for OfflineCampus {
    async fn dial(&self, target: SocketAddr) -> Option<TcpStream> {
        self.0
            .tcp_connect((ASSIGNED, 50001).into(), target)
            .await
            .ok()
    }
    async fn datagrams(&self) -> Option<UdpSocket> {
        self.0.udp_bind((ASSIGNED, 50002).into()).await.ok()
    }
}
struct Resolver;
impl NameResolver for Resolver {
    fn resolve_ipv4<'a>(&'a self, host: &'a str) -> ResolveFuture<'a> {
        assert_eq!(host, "lims.hkust-gz.edu.cn");
        Box::pin(async { Ok(SITE) })
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn bounded_android_dns_and_bidirectional_tcp_udp_over_isolated_campus_sockets() {
    timeout(Duration::from_secs(6), exchange()).await.unwrap();
}

async fn exchange() {
    let (local, mut wire) = WakingPipe::bounded(32);
    let (outbound, endpoint) = WakingPipe::bounded(32);
    let mut runners = JoinSet::new();
    let mut start = |device| {
        let mut network = stack(device);
        let channel = network.command_channel();
        runners.spawn(async move { network.run_tokio().await });
        channel
    };
    let android = start(local);
    let exit = start(outbound);
    let campus = start(endpoint);
    android.set_ips([IpAddr::V4(CLIENT)]).await.unwrap();
    exit.set_ips([IpAddr::V4(ASSIGNED)]).await.unwrap();
    campus.set_ips([IpAddr::V4(SITE)]).await.unwrap();
    let (tx, mut incoming) = mpsc::channel(8);
    let mut front = Ingress::open(tx).await.unwrap();
    let dir = Directory::new();
    let (direct, mut underlay) = mpsc::channel(8);
    let dns = SplitDns {
        resolver: Arc::new(Resolver),
        aliases: Aliases::open(&dir.0).unwrap(),
        routes: Profile::load().unwrap().routes,
        direct: Direct::new(direct),
    };
    let mut relay = Relay::new(dns, Arc::new(OfflineCampus(exit)));
    let (stop, mut stopped) = tokio::sync::oneshot::channel();
    let pump = tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut stopped => break,
                Some(raw) = wire.rx.recv_async() => {
                    assert_ne!(&raw[10..12], &[0, 0]);
                    front.inject(&raw, &relay.dns.aliases).await.unwrap();
                }
                Some(raw) = front.packets.rx.recv_async() => {
                    assert_ne!(&raw[10..12], &[0, 0]);
                    wire.tx.send_async(&raw).await;
                }
                Some(flow) = incoming.recv() => relay.dispatch(flow),
                Some(result) = relay.jobs.join_next(), if !relay.jobs.is_empty() => result.unwrap().unwrap(),
            }
        }
        relay.jobs.shutdown().await;
        front.shutdown().await;
    });

    let app_addr = SocketAddr::from((CLIENT, 50000));
    let app_udp = android.udp_bind(app_addr).await.unwrap();
    let dns_addr = SocketAddr::from((DNS, 53));
    let query = b"\x12\x34\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00\x04lims\x08hkust-gz\x03edu\x02cn\x00\x00\x01\x00\x01";
    app_udp.send_to(dns_addr, query).await.unwrap();
    let (from, reply) = app_udp.recv_from_bytes().await.unwrap();
    assert_eq!(from, dns_addr);
    let alias = Ipv4Addr::new(198, 18, 0, 3);
    assert_eq!(&reply[reply.len() - 4..], &alias.octets());

    let mut dns_tcp = android
        .tcp_connect((CLIENT, 50501).into(), dns_addr)
        .await
        .unwrap();
    dns_tcp.write_u16(query.len() as u16).await.unwrap();
    dns_tcp.write_all(query).await.unwrap();
    let mut response = vec![0; usize::from(dns_tcp.read_u16().await.unwrap())];
    dns_tcp.read_exact(&mut response).await.unwrap();
    assert_eq!(response, reply);
    assert!(underlay.try_recv().is_err());

    let dst = SocketAddr::from((alias, 8443));
    let site = SocketAddr::from((SITE, 8443));
    let tcp = campus.tcp_listen(site).await.unwrap();
    let udp = campus.udp_bind(site).await.unwrap();
    let (dialed, accepted) = tokio::join!(android.tcp_connect(app_addr, dst), tcp.accept());
    let mut app = dialed.unwrap();
    let mut server = accepted.unwrap();
    assert_eq!(server.local_addr(), site);
    app.write_all(b"test").await.unwrap();
    let mut buf = [0; 4];
    server.read_exact(&mut buf).await.unwrap();
    assert_eq!(&buf, b"test");
    server.write_all(b"back").await.unwrap();
    app.read_exact(&mut buf).await.unwrap();
    assert_eq!(&buf, b"back");
    app_udp.send_to(dst, b"request").await.unwrap();
    let (from, data) = udp.recv_from_bytes().await.unwrap();
    assert_eq!(from.ip(), ASSIGNED);
    assert_eq!(data.as_ref(), b"request");
    udp.send_to(from, b"response").await.unwrap();
    let (from, data) = app_udp.recv_from_bytes().await.unwrap();
    assert_eq!(from, dst);
    assert_eq!(data.as_ref(), b"response");
    stop.send(()).unwrap();
    pump.await.unwrap();
    runners.shutdown().await;
}

#[test]
fn admission_rejects_unknown_alias_wrong_source_protocol_fragment_and_real_network() {
    let dir = Directory::new();
    let aliases = Aliases::open(&dir.0).unwrap();
    let mut packet = [0; 28];
    packet[0] = 0x45;
    packet[3] = 28;
    packet[9] = UDP;
    packet[12..16].copy_from_slice(&CLIENT.octets());
    packet[16..20].copy_from_slice(&DNS.octets());
    packet[23] = 53;
    packet[25] = 8;
    assert_eq!(admit(&packet, &aliases), Some((UDP, 53, true)));
    for (index, value) in [
        (0, 0x46),
        (6, 0x20),
        (7, 1),
        (9, 1),
        (12, 10),
        (16, 8),
        (19, 3),
        (23, 0),
        (23, 80),
    ] {
        let mut invalid = packet;
        invalid[index] = value;
        assert!(admit(&invalid, &aliases).is_none());
    }
}
