//! App-private framing, unrelated to Desktop's Event/Control wire protocols.
//! One byte kind, big-endian u16 length, then exactly that many bytes.
//! The only secret-bearing frame is the first input frame, following Hello.
use ec_compat::engine::auth_lifecycle::OperationCancellation;
use ec_compat::engine::ip_packet::DEFAULT_STACK_MTU;
use ec_compat::engine::socks_auth::{
    EngineCredentials, ProxyAuthenticationMode, read_engine_credentials,
};
use std::io::{Read, Write};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use tokio::sync::mpsc;
use zeroize::Zeroizing;

pub type Result<T> = std::result::Result<T, Failure>;
pub const DNS_LIMIT: usize = 4096;
pub const MAX_FIELD: usize = 1024;
pub const HELLO: u8 = 1;
pub const AUTHENTICATING: u8 = 2;
pub const PREPARING: u8 = 3;
pub const READY: u8 = 4;
pub const PACKET: u8 = 5;
pub const DNS_QUERY: u8 = 6;
pub const CLOSED: u8 = 7;
pub const RETIRING: u8 = 8;
const LOGIN: u8 = 1;
const INGRESS: u8 = 2;
const DNS_REPLY: u8 = 3;
const STOP: u8 = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Failure {
    Input = 1,
    Rejected = 2,
    Unknown = 3,
    Unsupported = 4,
    Gateway = 5,
    Tunnel = 6,
    Engine = 7,
}

pub fn emit(kind: u8, bytes: &[u8]) -> Result<()> {
    let mut stream = std::io::stdout().lock();
    write_frame(&mut stream, kind, bytes)
}

fn write_frame(mut stream: impl Write, kind: u8, bytes: &[u8]) -> Result<()> {
    if bytes.len() > DNS_LIMIT + 4 {
        return Err(Failure::Engine);
    }
    let [hi, lo] = (bytes.len() as u16).to_be_bytes();
    stream
        .write_all(&[kind, hi, lo])
        .and_then(|_| stream.write_all(bytes))
        .and_then(|_| stream.flush())
        .map_err(|_| Failure::Engine)
}

fn header(input: &mut impl Read) -> Result<(u8, usize)> {
    let mut h = [0; 3];
    input.read_exact(&mut h).map_err(|_| Failure::Engine)?;
    Ok((h[0], usize::from(u16::from_be_bytes([h[1], h[2]]))))
}

pub fn login(input: &mut impl Read) -> Result<Option<EngineCredentials>> {
    let (kind, size) = header(input)?;
    if (kind, size) == (STOP, 0) {
        return Ok(None);
    }
    if kind != LOGIN || !(4..=2 * (MAX_FIELD + 1)).contains(&size) {
        return Err(Failure::Input);
    }
    let mut data = Zeroizing::new(vec![0; size]);
    input.read_exact(&mut data).map_err(|_| Failure::Input)?;
    if data.last() != Some(&b'\n')
        || data.contains(&b'\r')
        || data.split(|b| *b == b'\n').any(|v| v.len() > MAX_FIELD)
    {
        return Err(Failure::Input);
    }
    read_engine_credentials(data.as_slice(), ProxyAuthenticationMode::None)
        .map(Some)
        .map_err(|_| Failure::Input)
}

pub enum Event {
    Packet(Vec<u8>),
    Dns(u32, Vec<u8>),
}

#[derive(Default, Clone)]
pub struct Control {
    pub cancelled: OperationCancellation,
    pub ready: Arc<AtomicBool>,
    pub malformed: Arc<AtomicBool>,
}

impl Control {
    pub fn read(self, mut input: impl Read, tx: mpsc::Sender<Event>) {
        if self.consume(&mut input, &tx).is_err() {
            self.malformed.store(true, Ordering::Release);
        }
        self.cancelled.cancel();
    }

    fn consume(&self, input: &mut impl Read, tx: &mpsc::Sender<Event>) -> Result<()> {
        loop {
            let (kind, size) = header(input)?;
            if (kind, size) == (STOP, 0) {
                return Ok(());
            }
            if !self.ready.load(Ordering::Acquire) {
                return Err(Failure::Engine);
            }
            let event = match kind {
                INGRESS if (20..=DEFAULT_STACK_MTU).contains(&size) => {
                    let mut data = vec![0; size];
                    input.read_exact(&mut data).map_err(|_| Failure::Engine)?;
                    Event::Packet(data)
                }
                DNS_REPLY if (4..=DNS_LIMIT + 4).contains(&size) => {
                    let mut id = [0; 4];
                    let mut data = vec![0; size - 4];
                    input
                        .read_exact(&mut id)
                        .and_then(|_| input.read_exact(&mut data))
                        .map_err(|_| Failure::Engine)?;
                    Event::Dns(u32::from_be_bytes(id), data)
                }
                _ => return Err(Failure::Engine),
            };
            // A congested virtual link may drop a datagram. The stdin owner
            // must never block behind application traffic and miss STOP.
            if let Err(mpsc::error::TrySendError::Closed(_)) = tx.try_send(event) {
                return Ok(());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn before_auth_only_allow_login_or_stop() {
        assert!(login(&mut &[4, 0, 0][..]).unwrap().is_none());
        assert!(login(&mut &[4, 0, 1, 0][..]).is_err());
        for data in [
            b"u\np\n".as_slice(),
            b"\n\n",
            b"u\np",
            b"u\np\nx\n",
            b"u\n\0\n",
            b"u\n\xff\n",
            b"u\rp\n",
        ] {
            let mut frame = Vec::new();
            write_frame(&mut frame, LOGIN, data).unwrap();
            assert_eq!(login(&mut frame.as_slice()).is_ok(), data == b"u\np\n");
        }
        assert!(login(&mut &[1, 255, 255][..]).is_err());
    }

    #[test]
    fn reject_out_of_order_and_unbounded_inputs_even_when_backpressured() {
        for bytes in [
            &[1, 0, 0][..],
            &[9, 0, 0],
            &[2, 0, 19],
            &[2, 5, 121],
            &[3, 16, 5],
            &[4, 0, 1],
            &[2, 0, 20, 0],
            &[],
        ] {
            let c = Control::default();
            c.ready.store(true, Ordering::Release);
            let (tx, _rx) = mpsc::channel(1);
            c.clone().read(bytes, tx);
            assert!(c.malformed.load(Ordering::Acquire));
            assert!(c.cancelled.is_cancelled());
        }
        let mut records = Vec::new();
        for _ in 0..200 {
            write_frame(&mut records, INGRESS, &[0; 20]).unwrap();
        }
        write_frame(&mut records, STOP, &[]).unwrap();
        let c = Control::default();
        let (tx, _rx) = mpsc::channel(1);
        c.clone().read(records.as_slice(), tx);
        assert!(c.malformed.load(Ordering::Acquire));
        let c = Control::default();
        c.ready.store(true, Ordering::Release);
        let (tx, _rx) = mpsc::channel(1);
        c.clone().read(records.as_slice(), tx);
        assert!(c.cancelled.is_cancelled());
        assert!(!c.malformed.load(Ordering::Acquire));
    }
}
