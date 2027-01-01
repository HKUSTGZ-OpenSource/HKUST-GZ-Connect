//! Only a socket addressed to a current, verified campus alias can create an
//! engine flow. The virtual DNS endpoint is handled locally on TCP and UDP.
use crate::{
    aliases::DNS,
    dns::SplitDns,
    ingress::Incoming,
    wire::{DNS_LIMIT, Result},
};
use ec_compat::engine::{ip_packet::DEFAULT_STACK_MTU, netstack::VirtualNetstack};
use std::{collections::HashMap, net::SocketAddr, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, copy_bidirectional_with_sizes},
    sync::{Semaphore, mpsc, watch},
    task::JoinSet,
    time::{Instant, sleep_until, timeout},
};
use ts_netstack_smoltcp::netsock::{TcpStream, UdpSocket};

const MAX_UDP: usize = 64;
const UDP_PAYLOAD: usize = DEFAULT_STACK_MTU - 28;
const DNS_DEADLINE: Duration = Duration::from_secs(10);
const UDP_IDLE: Duration = Duration::from_secs(60);
type Flow = (SocketAddr, SocketAddr);

// Both implementations use the locked smoltcp socket types. Tests connect
// the far side to an in-memory peer, with no host or gateway network access.
pub trait CampusSockets: Send + Sync + 'static {
    fn dial(&self, target: SocketAddr) -> impl Future<Output = Option<TcpStream>> + Send;
    fn datagrams(&self) -> impl Future<Output = Option<UdpSocket>> + Send;
}

impl CampusSockets for VirtualNetstack {
    async fn dial(&self, target: SocketAddr) -> Option<TcpStream> {
        self.connect_tcp(target).await.ok()
    }

    async fn datagrams(&self) -> Option<UdpSocket> {
        self.bind_udp().await.ok()
    }
}

pub struct Relay<E = VirtualNetstack> {
    pub dns: Arc<SplitDns>,
    exit: Arc<E>,
    udp: HashMap<Flow, mpsc::Sender<Vec<u8>>>,
    dns_permits: Arc<Semaphore>,
    tcp_permits: Arc<Semaphore>,
    pub jobs: JoinSet<Result<()>>,
}

impl<E: CampusSockets> Relay<E> {
    pub fn new(dns: SplitDns, exit: Arc<E>) -> Self {
        Self {
            dns: Arc::new(dns),
            exit,
            udp: HashMap::new(),
            dns_permits: Arc::new(Semaphore::new(32)),
            tcp_permits: Arc::new(Semaphore::new(96)),
            jobs: JoinSet::new(),
        }
    }

    pub fn dispatch(&mut self, incoming: Incoming) {
        let dns = Arc::clone(&self.dns);
        let exit = Arc::clone(&self.exit);
        match incoming {
            Incoming::Tcp(mut local) => {
                let target = local.local_addr();
                if target.ip() == DNS {
                    let Ok(permit) = self.dns_permits.clone().try_acquire_owned() else {
                        return;
                    };
                    self.jobs.spawn(async move {
                        let _permit = permit;
                        timeout(DNS_DEADLINE, dns_tcp(&mut local, &dns))
                            .await
                            .unwrap_or(Ok(()))
                    });
                } else {
                    let Ok(permit) = self.tcp_permits.clone().try_acquire_owned() else {
                        return;
                    };
                    self.jobs.spawn(async move {
                        let _permit = permit;
                        if let Some(remote) = dns.target(target).await
                            && let Some(mut upstream) = exit.dial(remote).await
                        {
                            let _ = copy_bidirectional_with_sizes(
                                &mut local,
                                &mut upstream,
                                32768,
                                32768,
                            )
                            .await;
                        }
                        Ok(())
                    });
                }
            }
            Incoming::Udp {
                socket,
                peer,
                local,
                data,
            } if local.ip() == DNS => {
                let Ok(permit) = self.dns_permits.clone().try_acquire_owned() else {
                    return;
                };
                self.jobs.spawn(async move {
                    let _permit = permit;
                    if let Some(reply) = dns.answer(&data, false).await? {
                        let _ = socket.send_to_from(peer, local.ip(), &reply).await;
                    }
                    Ok(())
                });
            }
            Incoming::Udp {
                socket,
                peer,
                local,
                data,
            } => {
                let key = (peer, local);
                self.udp.retain(|_, tx| !tx.is_closed());
                if let Some(tx) = self.udp.get(&key) {
                    let _ = tx.try_send(data);
                } else if self.udp.len() < MAX_UDP {
                    let (tx, rx) = mpsc::channel(8);
                    let _ = tx.try_send(data);
                    self.udp.insert(key, tx);
                    self.jobs.spawn(async move {
                        if let Some(target) = dns.target(local).await
                            && let Some(upstream) = exit.datagrams().await
                        {
                            udp_flow(rx, socket, peer, local, upstream, target).await;
                        }
                        Ok(())
                    });
                }
            }
        }
    }
}

async fn dns_tcp(client: &mut TcpStream, dns: &SplitDns) -> Result<()> {
    for _ in 0..8 {
        let Ok(n) = client.read_u16().await else {
            break;
        };
        if !(12..=DNS_LIMIT).contains(&usize::from(n)) {
            break;
        }
        let mut msg = vec![0; usize::from(n)];
        if client.read_exact(&mut msg).await.is_err() {
            break;
        }
        let Some(reply) = dns.answer(&msg, true).await? else {
            break;
        };
        if client.write_u16(reply.len() as u16).await.is_err()
            || client.write_all(&reply).await.is_err()
        {
            break;
        }
    }
    Ok(())
}

async fn udp_flow(
    mut rx: mpsc::Receiver<Vec<u8>>,
    link: Arc<UdpSocket>,
    peer: SocketAddr,
    alias: SocketAddr,
    upstream: UdpSocket,
    target: SocketAddr,
) {
    let (activity, mut observed) = watch::channel(Instant::now());
    let send = async {
        while let Some(packet) = rx.recv().await {
            if packet.len() > UDP_PAYLOAD || upstream.send_to(target, &packet).await.is_err() {
                break;
            }
            activity.send_replace(Instant::now());
        }
    };
    let receive = async {
        while let Ok((from, data)) = upstream.recv_from_bytes().await {
            if from != target || data.len() > UDP_PAYLOAD {
                continue;
            }
            if link.send_to_from(peer, alias.ip(), &data).await.is_err() {
                break;
            }
            // Downstream-only traffic is active too. Do not expire a stream
            // merely because its client has nothing to send for a minute.
            activity.send_replace(Instant::now());
        }
    };
    let expired = async {
        loop {
            let deadline = *observed.borrow_and_update() + UDP_IDLE;
            tokio::select! {
                _ = sleep_until(deadline) => {
                    if *observed.borrow() + UDP_IDLE <= Instant::now() { break; }
                }
                change = observed.changed() => {
                    if change.is_err() { break; }
                }
            }
        }
    };
    // Keep each socket receive future alive until this flow is retired.
    tokio::select! {
        _ = send => (),
        _ = receive => (),
        _ = expired => (),
    }
}

#[cfg(test)]
#[path = "relay_tests.rs"]
mod tests;
