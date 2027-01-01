//! Real UDP sockets on two isolated memory networks with a controlled clock.
//! No gateway, host sockets, wall-clock sleep or student data is involved.
use super::*;
use std::net::{IpAddr, Ipv4Addr};
use tokio::{task::JoinHandle, time::advance};
use ts_netstack_smoltcp::{
    CreateSocket, HasChannel, Netstack, WakingPipe, WakingPipeDev,
    netcore::{Channel, Config, NetstackControl, smoltcp::phy::Medium},
};

const PHONE: Ipv4Addr = Ipv4Addr::new(198, 18, 0, 2);
const ALIAS: Ipv4Addr = Ipv4Addr::new(198, 18, 0, 3);
const ASSIGNED: Ipv4Addr = Ipv4Addr::new(10, 1, 2, 3);
const CAMPUS: Ipv4Addr = Ipv4Addr::new(10, 4, 5, 6);

struct Fixture {
    tx: mpsc::Sender<Vec<u8>>,
    flow: JoinHandle<()>,
    app: UdpSocket,
    server: UdpSocket,
    other: UdpSocket,
    source: SocketAddr,
    runners: JoinSet<()>,
}

async fn settle() {
    // Finish the memory-network send acknowledgements before moving the clock.
    for _ in 0..8 {
        tokio::task::yield_now().await;
    }
}

fn start(pipe: WakingPipe, runners: &mut JoinSet<()>) -> Channel {
    let mut stack = Netstack::new(
        WakingPipeDev {
            pipe,
            medium: Medium::Ip,
            mtu: DEFAULT_STACK_MTU,
        },
        Config {
            mtu: DEFAULT_STACK_MTU,
            loopback: false,
            ..Config::default()
        },
    );
    let channel = stack.command_channel();
    runners.spawn(async move { stack.run_tokio().await });
    channel
}

async fn fixture() -> Fixture {
    let mut runners = JoinSet::new();
    let (phone, front) = WakingPipe::bounded(16);
    let (exit, campus) = WakingPipe::bounded(16);
    let phone = start(phone, &mut runners);
    let front = start(front, &mut runners);
    let exit = start(exit, &mut runners);
    let campus = start(campus, &mut runners);
    for (channel, address) in [
        (&phone, PHONE),
        (&front, ALIAS),
        (&exit, ASSIGNED),
        (&campus, CAMPUS),
    ] {
        channel.set_ips([IpAddr::V4(address)]).await.unwrap();
    }
    let peer = (PHONE, 50000).into();
    let alias = (ALIAS, 8443).into();
    let target = (CAMPUS, 8443).into();
    let app = phone.udp_bind(peer).await.unwrap();
    let link = Arc::new(front.udp_bind(alias).await.unwrap());
    let upstream = exit.udp_bind((ASSIGNED, 50001).into()).await.unwrap();
    let server = campus.udp_bind(target).await.unwrap();
    let other = campus.udp_bind((CAMPUS, 8444).into()).await.unwrap();
    let (tx, rx) = mpsc::channel(8);
    let flow = tokio::spawn(udp_flow(rx, link, peer, alias, upstream, target));
    tx.send(b"request".to_vec()).await.unwrap();
    let (source, data) = timeout(Duration::from_secs(1), server.recv_from_bytes())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(data.as_ref(), b"request");
    settle().await;
    Fixture {
        tx,
        flow,
        app,
        server,
        other,
        source,
        runners,
    }
}

#[tokio::test(start_paused = true)]
async fn downstream_activity_keeps_udp_alive_and_idle_still_expires() {
    let mut case = fixture().await;
    for _ in 0..3 {
        advance(Duration::from_secs(40)).await;
        assert!(!case.flow.is_finished());
        case.server.send_to(case.source, b"push").await.unwrap();
        let (from, packet) = timeout(Duration::from_secs(1), case.app.recv_from_bytes())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(from, (ALIAS, 8443).into());
        assert_eq!(packet.as_ref(), b"push");
        settle().await;
    }
    advance(UDP_IDLE + Duration::from_secs(1)).await;
    case.flow.await.unwrap();
    assert!(case.tx.is_closed());
    case.runners.shutdown().await;
}

#[tokio::test(start_paused = true)]
async fn unrelated_source_cannot_extend_udp_lifetime() {
    let mut case = fixture().await;
    advance(Duration::from_secs(40)).await;
    case.other.send_to(case.source, b"unrelated").await.unwrap();
    // Let the memory network deliver the datagram before the original deadline.
    settle().await;
    advance(Duration::from_secs(21)).await;
    timeout(Duration::from_secs(1), case.flow)
        .await
        .unwrap()
        .unwrap();
    assert!(case.tx.is_closed());
    case.runners.shutdown().await;
}

#[tokio::test(start_paused = true)]
async fn retired_owner_closes_udp_without_waiting_for_idle() {
    let mut case = fixture().await;
    drop(case.tx);
    timeout(Duration::from_secs(1), case.flow)
        .await
        .unwrap()
        .unwrap();
    case.runners.shutdown().await;
}
