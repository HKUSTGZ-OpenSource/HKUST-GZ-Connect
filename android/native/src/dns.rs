//! Answer only the virtual DNS endpoint. Campus addresses must never be
//! returned to the kernel (which would send them over the ordinary network).
use crate::aliases::{Aliases, synthetic};
use crate::profile::Routes;
use crate::wire::{DNS_LIMIT, Failure, Result};
use ec_compat::engine::destination_policy::validate_tunnel_destination;
use ec_compat::engine::proxy::{NameResolver, validate_domain};
use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU32, Ordering},
    },
    time::Duration,
};
use tokio::sync::{mpsc, oneshot};

const MAX_PENDING: usize = 32;
const UDP_MIN: usize = 512;
const UDP_MAX: usize = 1232;
const TIMEOUT: Duration = Duration::from_secs(6);
const SERVER_FAILURE: u16 = 2;
const EMPTY: u16 = 0;
const TRUNCATED: u16 = 0x0200;

fn word(bytes: &[u8], index: usize) -> Option<u16> {
    Some(u16::from_be_bytes(
        bytes.get(index..index + 2)?.try_into().ok()?,
    ))
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Question {
    host: String,
    kind: u16,
    end: usize,
}

impl Question {
    fn parse(bytes: &[u8]) -> Option<Self> {
        if word(bytes, 4)? != 1 {
            return None;
        }
        let mut host = String::new();
        let mut offset = 12;
        loop {
            let n = usize::from(*bytes.get(offset)?);
            offset += 1;
            if n == 0 {
                break;
            }
            if n > 63 || host.len() + n > 253 {
                return None;
            }
            let label = std::str::from_utf8(bytes.get(offset..offset + n)?).ok()?;
            if label.contains('.') {
                return None;
            }
            if !host.is_empty() {
                host.push('.');
            }
            host.push_str(label);
            offset += n;
        }
        validate_domain(&host).ok()?;
        host.make_ascii_lowercase();
        if word(bytes, offset + 2)? != 1 {
            return None;
        }
        Some(Self {
            host,
            kind: word(bytes, offset)?,
            end: offset + 4,
        })
    }
}

struct Query<'a> {
    wire: &'a [u8],
    question: Question,
    udp_limit: usize,
}

impl<'a> Query<'a> {
    fn parse(wire: &'a [u8]) -> Option<Self> {
        if wire.len() > DNS_LIMIT
            || word(wire, 2)? & !0x0130 != 0
            || word(wire, 6)? != 0
            || word(wire, 8)? != 0
        {
            return None;
        }
        let question = Question::parse(wire)?;
        let tail = wire.get(question.end..)?;
        let udp_limit = match word(wire, 10)? {
            0 if tail.is_empty() => UDP_MIN,
            1 if tail.first() == Some(&0)
                && word(tail, 1)? == 41
                && word(tail, 5)? == 0
                && usize::from(word(tail, 9)?) + 11 == tail.len() =>
            {
                usize::from(word(tail, 3)?).clamp(UDP_MIN, UDP_MAX)
            }
            _ => return None,
        };
        Some(Self {
            wire,
            question,
            udp_limit,
        })
    }

    fn response(&self, status: u16, alias: Option<Ipv4Addr>) -> Vec<u8> {
        let mut out = self.wire[..self.question.end].to_vec();
        let flags = 0x8080 | ((self.wire[2] as u16 & 1) << 8) | status;
        out[2..4].copy_from_slice(&flags.to_be_bytes());
        out[6..12].fill(0);
        if let Some(ip) = alias {
            out[7] = 1;
            // Pointer to the question, IN A, TTL zero, four answer bytes.
            out.extend_from_slice(&[0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 0, 0, 4]);
            out.extend_from_slice(&ip.octets());
        }
        out
    }

    fn direct_answer(&self, mut answer: Vec<u8>, tcp: bool) -> Option<Vec<u8>> {
        if answer.len() > DNS_LIMIT
            || word(&answer, 2)? & 0xf800 != 0x8000
            || Question::parse(&answer)? != self.question
        {
            return None;
        }
        // Never expose a partially checked answer, including on upstream TC.
        if word(&answer, 2)? & TRUNCATED != 0 || (!tcp && answer.len() > self.udp_limit) {
            return Some(self.response(TRUNCATED, None));
        }
        // Avoid importing direct DNS addresses into an active alias slot.
        if !ordinary_records(&answer, self.question.end)? {
            return None;
        }
        // Android's resolver owns its own upstream transaction ID. The pipe
        // correlates requests independently, and the full question must match.
        answer[..2].copy_from_slice(&self.wire[..2]);
        Some(answer)
    }
}

fn skip_name(bytes: &[u8], mut p: usize) -> Option<usize> {
    loop {
        match *bytes.get(p)? {
            0 => return Some(p + 1),
            0xc0..=0xff => {
                let target = usize::from(word(bytes, p)? & 0x3fff);
                return (target < p).then_some(p + 2);
            }
            n @ 1..=63 => p += 1 + usize::from(n),
            _ => return None,
        }
    }
}

fn aliases_reserved_address(data: &[u8], ipv6: bool) -> Option<bool> {
    if ipv6 {
        let addr = Ipv6Addr::from(<[u8; 16]>::try_from(data).ok()?);
        Some(addr.to_ipv4_mapped().is_some_and(synthetic))
    } else {
        let addr = Ipv4Addr::from(<[u8; 4]>::try_from(data).ok()?);
        Some(synthetic(addr))
    }
}

fn ordinary_records(bytes: &[u8], mut p: usize) -> Option<bool> {
    let count =
        usize::from(word(bytes, 6)?) + usize::from(word(bytes, 8)?) + usize::from(word(bytes, 10)?);
    for _ in 0..count {
        p = skip_name(bytes, p)?;
        let kind = word(bytes, p)?;
        let length = usize::from(word(bytes, p + 8)?);
        p += 10;
        let rdata = bytes.get(p..p + length)?;
        if kind == 1 || kind == 28 {
            if aliases_reserved_address(rdata, kind == 28)? {
                return Some(false);
            }
        } else if kind == 64 || kind == 65 {
            let mut field = skip_name(rdata, 2)?;
            while field < rdata.len() {
                let key = word(rdata, field)?;
                let n = usize::from(word(rdata, field + 2)?);
                let value = rdata.get(field + 4..field + 4 + n)?;
                if key == 4 || key == 6 {
                    for address in value.chunks(if key == 4 { 4 } else { 16 }) {
                        if aliases_reserved_address(address, key == 6)? {
                            return Some(false);
                        }
                    }
                }
                field += 4 + n;
            }
        }
        p += length;
    }
    Some(p == bytes.len())
}

pub struct Direct {
    next: AtomicU32,
    pending: Mutex<HashMap<u32, oneshot::Sender<Vec<u8>>>>,
    send: mpsc::Sender<Vec<u8>>,
}

impl Direct {
    pub fn new(send: mpsc::Sender<Vec<u8>>) -> Self {
        Self {
            next: AtomicU32::new(1),
            pending: Mutex::default(),
            send,
        }
    }

    async fn request(&self, query: &[u8]) -> Option<Vec<u8>> {
        let id = self
            .next
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |n| n.checked_add(1))
            .ok()?;
        let (tx, rx) = oneshot::channel();
        {
            let mut pending = self.pending.lock().ok()?;
            pending.retain(|_, tx| !tx.is_closed());
            if pending.len() >= MAX_PENDING {
                return None;
            }
            pending.insert(id, tx);
        }
        let mut frame = Vec::with_capacity(query.len() + 4);
        frame.extend_from_slice(&id.to_be_bytes());
        frame.extend_from_slice(query);
        let answer = if self.send.try_send(frame).is_ok() {
            tokio::time::timeout(TIMEOUT, rx)
                .await
                .ok()
                .and_then(|v| v.ok())
        } else {
            None
        };
        self.pending.lock().ok()?.remove(&id);
        answer
    }

    pub fn receive(&self, id: u32, data: Vec<u8>) {
        if let Ok(mut pending) = self.pending.lock()
            && let Some(tx) = pending.remove(&id)
        {
            let _ = tx.send(data);
        }
    }
}

pub struct SplitDns {
    pub direct: Direct,
    pub aliases: Aliases,
    pub resolver: Arc<dyn NameResolver>,
    pub routes: Routes,
}

impl SplitDns {
    async fn verified(&self, name: &str, port: u16) -> Option<SocketAddr> {
        if !self.routes.campus(name) {
            return None;
        }
        let ip = self.resolver.resolve_ipv4(name).await.ok()?;
        if synthetic(ip) {
            return None;
        }
        let remote = SocketAddr::new(IpAddr::V4(ip), port);
        validate_tunnel_destination(remote).ok()?;
        Some(remote)
    }

    pub async fn target(&self, address: SocketAddr) -> Option<SocketAddr> {
        let IpAddr::V4(ip) = address.ip() else {
            return None;
        };
        let host = self.aliases.lookup(ip)?;
        self.verified(&host, address.port()).await
    }

    pub async fn answer(&self, bytes: &[u8], tcp: bool) -> Result<Option<Vec<u8>>> {
        let Some(query) = Query::parse(bytes) else {
            return Ok(None);
        };
        let host = &query.question.host;
        let response = if self.routes.campus(host) {
            match query.question.kind {
                1 if self.verified(host, 443).await.is_some() => {
                    let ip = self.aliases.activate(host.clone()).await?;
                    query.response(EMPTY, Some(ip))
                }
                // No IPv6 transport and no address hints that would bypass the alias.
                28 | 64 | 65 => query.response(EMPTY, None),
                _ => query.response(SERVER_FAILURE, None),
            }
        } else {
            self.direct
                .request(bytes)
                .await
                .and_then(|answer| query.direct_answer(answer, tcp))
                .unwrap_or_else(|| query.response(SERVER_FAILURE, None))
        };
        if response.len() > DNS_LIMIT {
            return Err(Failure::Engine);
        }
        Ok(Some(response))
    }
}

#[cfg(test)]
#[path = "dns_tests.rs"]
mod tests;
