//! The Android side is a separate IP-only stack. It can only emit packets
//! back to the TUN descriptor. The authenticated engine's address, resolver,
//! destination policy and transport are not replaced by the synthetic subnet.
use crate::aliases::{Aliases, CLIENT, DNS};
use crate::wire::{Failure, Result};
use ec_compat::engine::ip_packet::{DEFAULT_STACK_MTU, validate_ipv4_packet};
use std::{
    collections::HashSet,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    pin::Pin,
    sync::Arc,
    task::{Context, Poll},
};
use tokio::{sync::mpsc, task::JoinSet};
use ts_netstack_smoltcp::{
    CreateSocket, HasChannel, Netstack, WakingPipe, WakingPipeDev,
    netcore::{
        AsyncWakeDevice, Channel, Config, NetstackControl,
        smoltcp::{
            phy::{Device, DeviceCapabilities, Medium},
            time::Instant,
            wire::{TcpPacket, UdpPacket},
        },
    },
    netsock::{TcpStream, UdpSocket},
};

const MAX_PORTS: usize = 64;
const TCP: u8 = 6;
const UDP: u8 = 17;

// The crate's in-memory peer normally ignores checksums. Android's kernel
// requires real packets. Enable both RX and TX, and never issue a blocking
// transmit token when the bounded link is at capacity.
struct TunDevice(WakingPipeDev);

impl Device for TunDevice {
    type RxToken<'a> = <WakingPipeDev as Device>::RxToken<'a>;
    type TxToken<'a> = <WakingPipeDev as Device>::TxToken<'a>;

    fn receive(&mut self, now: Instant) -> Option<(Self::RxToken<'_>, Self::TxToken<'_>)> {
        if !self.0.pipe.tx.tx_ready() {
            return None;
        }
        self.0.receive(now)
    }
    fn transmit(&mut self, now: Instant) -> Option<Self::TxToken<'_>> {
        if !self.0.pipe.tx.tx_ready() {
            return None;
        }
        self.0.transmit(now)
    }
    fn capabilities(&self) -> DeviceCapabilities {
        let mut caps = self.0.capabilities();
        caps.checksum = Default::default();
        caps
    }
}

impl AsyncWakeDevice for TunDevice {
    fn poll_rx(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        Pin::new(&mut self.get_mut().0).poll_rx(cx)
    }
    fn poll_tx(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        Pin::new(&mut self.get_mut().0).poll_tx(cx)
    }
}

pub enum Incoming {
    Tcp(TcpStream),
    Udp {
        socket: Arc<UdpSocket>,
        peer: SocketAddr,
        local: SocketAddr,
        data: Vec<u8>,
    },
}

pub struct Ingress {
    channel: Channel,
    pub packets: WakingPipe,
    listeners: JoinSet<()>,
    ports: HashSet<(u8, u16)>,
    events: mpsc::Sender<Incoming>,
}

fn stack(pipe: WakingPipe) -> Netstack<TunDevice> {
    let config = Config {
        mtu: DEFAULT_STACK_MTU,
        loopback: false,
        command_channel_capacity: Some(256),
        tcp_buffer_size: 64 * 1024,
        tcp_listen_backlog: 8,
        udp_buffer_size: 32 * 1024,
        ..Config::default()
    };
    Netstack::new(
        TunDevice(WakingPipeDev {
            pipe,
            medium: Medium::Ip,
            mtu: DEFAULT_STACK_MTU,
        }),
        config,
    )
}

impl Ingress {
    pub async fn open(events: mpsc::Sender<Incoming>) -> Result<Self> {
        let (local, packets) = WakingPipe::bounded(128);
        let mut network = stack(local);
        let channel = network.command_channel();
        let mut listeners = JoinSet::new();
        listeners.spawn(async move { network.run_tokio().await });
        channel
            .set_ips([IpAddr::V4(DNS)])
            .await
            .map_err(|_| Failure::Engine)?;
        channel
            .set_any_ip(true)
            .await
            .map_err(|_| Failure::Engine)?;
        let mut ingress = Self {
            channel,
            packets,
            listeners,
            ports: HashSet::new(),
            events,
        };
        for (proto, port) in [(UDP, 53), (TCP, 53), (TCP, 443), (TCP, 80), (UDP, 443)] {
            ingress.bind(proto, port).await?;
        }
        Ok(ingress)
    }

    pub async fn shutdown(&mut self) {
        self.listeners.shutdown().await;
    }
    pub fn healthy(&mut self) -> bool {
        self.listeners.try_join_next().is_none()
    }

    async fn bind(&mut self, protocol: u8, port: u16) -> Result<()> {
        let addr = SocketAddr::from((Ipv4Addr::UNSPECIFIED, port));
        let tx = self.events.clone();
        if protocol == TCP {
            let socket = self
                .channel
                .tcp_listen(addr)
                .await
                .map_err(|_| Failure::Engine)?;
            self.listeners.spawn(async move {
                while let Ok(stream) = socket.accept().await {
                    if tx.send(Incoming::Tcp(stream)).await.is_err() {
                        break;
                    }
                }
            });
        } else {
            let socket = Arc::new(
                self.channel
                    .udp_bind(addr)
                    .await
                    .map_err(|_| Failure::Engine)?,
            );
            self.listeners.spawn(async move {
                while let Ok((peer, local, payload)) = socket.recv_from_with_dst_bytes().await {
                    let event = Incoming::Udp {
                        socket: Arc::clone(&socket),
                        peer,
                        local,
                        data: payload.to_vec(),
                    };
                    if tx.send(event).await.is_err() {
                        break;
                    }
                }
            });
        }
        self.ports.insert((protocol, port));
        Ok(())
    }

    pub async fn inject(&mut self, bytes: &[u8], aliases: &Aliases) -> Result<()> {
        let Some((proto, port, can_open)) = admit(bytes, aliases) else {
            return Ok(());
        };
        if !self.ports.contains(&(proto, port)) {
            if !can_open || self.ports.len() >= MAX_PORTS {
                return Ok(());
            }
            self.bind(proto, port).await?;
        }
        // Packet loss is recoverable. Never stall the owner behind a full
        // inbound link while its outbound link is waiting for that same owner.
        self.packets.tx.try_send(bytes);
        Ok(())
    }
}

fn admit(bytes: &[u8], aliases: &Aliases) -> Option<(u8, u16, bool)> {
    validate_ipv4_packet(bytes, Some(CLIENT)).ok()?;
    if bytes.len() > DEFAULT_STACK_MTU
        || bytes[0] != 0x45
        || (bytes[6] & 0xbf) != 0
        || bytes[7] != 0
    {
        return None;
    }
    let address = Ipv4Addr::from(<[u8; 4]>::try_from(&bytes[16..20]).ok()?);
    let (port, open) = match bytes[9] {
        TCP => {
            let tcp = TcpPacket::new_checked(&bytes[20..]).ok()?;
            (tcp.dst_port(), tcp.syn() && !tcp.ack())
        }
        UDP => (UdpPacket::new_checked(&bytes[20..]).ok()?.dst_port(), true),
        _ => return None,
    };
    if port == 0 || (address == DNS && port != 53) || (address != DNS && !aliases.active(address)) {
        return None;
    }
    Some((bytes[9], port, open))
}

#[cfg(test)]
#[path = "ingress_tests.rs"]
mod tests;
