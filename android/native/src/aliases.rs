//! An alias may outlive a VPN session in an application's DNS cache. Reserve
//! its slot for one hostname for the lifetime of this installation. Only
//! in-memory, current-session DNS success authorizes use of a reserved slot.
use crate::wire::{Failure, Result};
use rustix::fs::{FlockOperation, flock};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    net::Ipv4Addr,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, RwLock},
};

pub const DNS: Ipv4Addr = Ipv4Addr::new(198, 18, 0, 1);
pub const CLIENT: Ipv4Addr = Ipv4Addr::new(198, 18, 0, 2);
const BASE: u32 = u32::from_be_bytes([198, 18, 0, 0]);
const CAPACITY: usize = 4092; // Leave the network, DNS, client and broadcast addresses unused.
const MAGIC: &[u8] = b"HKGC-ALIAS-V1\0";
const FILE: &str = "campus-aliases.v1";
const LOCK: &str = "campus-aliases.lock";
const TEMP: &str = "campus-aliases.pending";
const LOCK_PENDING: &[u8] = b"HKGC-ALIAS-LOCK-V1:P\n";
const LOCK_COMMITTED: &[u8] = b"HKGC-ALIAS-LOCK-V1:C\n";
const LOCK_REJECTED: &[u8] = b"HKGC-ALIAS-LOCK-V1:R\n";
type Fingerprint = [u8; 32];

pub fn synthetic(address: Ipv4Addr) -> bool {
    u32::from(address) & 0xfffff000 == BASE
}

fn private_open(path: &Path, create: bool) -> io::Result<File> {
    private_file(path, create, create)
}

fn private_file(path: &Path, create: bool, writable: bool) -> io::Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .write(writable)
        .create_new(create)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .mode(0o600)
        .open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.nlink() != 1 || meta.mode() & 0o077 != 0 {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(file)
}

#[derive(PartialEq, Eq)]
enum LockState {
    Legacy,
    Pending,
    Committed,
    Rejected,
}

impl LockState {
    fn read(lock: &mut File) -> io::Result<Self> {
        let mut marker = Vec::new();
        lock.take((LOCK_COMMITTED.len() + 1) as u64)
            .read_to_end(&mut marker)?;
        if marker.is_empty() {
            Ok(Self::Legacy)
        } else if marker == LOCK_PENDING {
            Ok(Self::Pending)
        } else if marker == LOCK_COMMITTED {
            Ok(Self::Committed)
        } else if marker == LOCK_REJECTED {
            Ok(Self::Rejected)
        } else {
            Err(io::ErrorKind::InvalidData.into())
        }
    }
}

struct Ledger {
    directory: PathBuf,
    lock: File,
    slots: Vec<Fingerprint>,
}

impl Ledger {
    fn open(dir: &Path) -> io::Result<Self> {
        // Both published Android predecessors used Rust 1.97.1's unsupported
        // File::try_lock before reading or creating a ledger. Their empty
        // lock-only state therefore cannot represent an issued alias.
        Self::open_with_legacy_recovery(dir, cfg!(target_os = "android"))
    }

    fn open_with_legacy_recovery(dir: &Path, recover_legacy: bool) -> io::Result<Self> {
        let (mut lock, fresh) = match private_file(&dir.join(LOCK), true, true) {
            Ok(lock) => (lock, true),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                (private_file(&dir.join(LOCK), false, true)?, false)
            }
            Err(err) => return Err(err),
        };
        // rustix's safe libc backend supports Android and retains LOCK_NB.
        // Keep this same open inode locked until the ledger owner is dropped.
        flock(&lock, FlockOperation::NonBlockingLockExclusive)?;
        let state = LockState::read(&mut lock)?;
        if state == LockState::Rejected {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut ledger = Self {
            directory: dir.to_owned(),
            lock,
            slots: Vec::new(),
        };
        let file = match private_open(&dir.join(FILE), false) {
            Ok(file) => file,
            Err(err)
                if err.kind() == io::ErrorKind::NotFound
                    && (state == LockState::Pending
                        || state == LockState::Legacy && (fresh || recover_legacy)) =>
            {
                if state == LockState::Legacy {
                    // The old Android failure happened before any temporary
                    // ledger write. Unknown residue is not that migration case.
                    match fs::symlink_metadata(dir.join(TEMP)) {
                        Err(err) if err.kind() == io::ErrorKind::NotFound => (),
                        Err(err) => return Err(err),
                        Ok(_) => return Err(io::ErrorKind::InvalidData.into()),
                    }
                }
                // Persist the unissued state before any initial ledger write.
                // A crash here can resume initialization without recycling an IP.
                ledger.mark(LOCK_PENDING)?;
                ledger.store()?;
                ledger.mark(LOCK_COMMITTED)?;
                return Ok(ledger);
            }
            Err(err) => return Err(err),
        };
        let slots = Self::read_slots(file).and_then(|slots| {
            if state == LockState::Pending && !slots.is_empty() {
                Err(io::ErrorKind::InvalidData.into())
            } else {
                Ok(slots)
            }
        });
        ledger.slots = match slots {
            Ok(slots) => slots,
            Err(error) => {
                // A failed adoption must not become acceptable on reopening or
                // after the invalid ledger is removed. Keep rejection durable.
                if state != LockState::Committed {
                    ledger.mark(LOCK_REJECTED)?;
                }
                return Err(error);
            }
        };
        if state != LockState::Committed {
            ledger.mark(LOCK_COMMITTED)?;
        }
        Ok(ledger)
    }

    fn read_slots(file: File) -> io::Result<Vec<Fingerprint>> {
        let max = MAGIC.len() + 32 * (CAPACITY + 1);
        let mut bytes = Vec::new();
        file.take((max + 1) as u64).read_to_end(&mut bytes)?;
        if bytes.len() > max || bytes.len() < MAGIC.len() + 32 || !bytes.starts_with(MAGIC) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let (body, checksum) = bytes.split_at(bytes.len() - 32);
        if &Sha256::digest(body)[..] != checksum {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut seen = HashSet::new();
        let mut slots = Vec::new();
        for chunk in body[MAGIC.len()..].chunks(32) {
            let fingerprint: Fingerprint =
                chunk.try_into().map_err(|_| io::ErrorKind::InvalidData)?;
            if !seen.insert(fingerprint) {
                return Err(io::ErrorKind::InvalidData.into());
            }
            slots.push(fingerprint);
        }
        Ok(slots)
    }

    fn mark(&mut self, marker: &[u8]) -> io::Result<()> {
        // Equal-length states update in place; replacing the inode would let
        // another process lock a different file while this owner still runs.
        self.lock.seek(SeekFrom::Start(0))?;
        self.lock.write_all(marker)?;
        self.lock.sync_all()?;
        File::open(&self.directory)?.sync_all()
    }

    fn store(&self) -> io::Result<()> {
        let temp = self.directory.join(TEMP);
        // A previous owner may have crashed before atomic replacement. Its
        // uncommitted slots were never issued. Unlink only this fixed name.
        match fs::remove_file(&temp) {
            Ok(()) => (),
            Err(err) if err.kind() == io::ErrorKind::NotFound => (),
            Err(err) => return Err(err),
        }
        let mut file = private_open(&temp, true)?;
        let mut bytes = Vec::with_capacity(MAGIC.len() + 32 * (self.slots.len() + 1));
        bytes.extend_from_slice(MAGIC);
        bytes.extend_from_slice(self.slots.as_flattened());
        bytes.extend_from_slice(&Sha256::digest(&bytes));
        file.write_all(&bytes)?;
        file.sync_all()?;
        fs::rename(temp, self.directory.join(FILE))?;
        File::open(&self.directory)?.sync_all()
    }

    fn reserve(&mut self, name: &str) -> io::Result<Ipv4Addr> {
        let hash: Fingerprint = Sha256::digest(name.as_bytes()).into();
        let index = if let Some(index) = self.slots.iter().position(|v| *v == hash) {
            index
        } else {
            if self.slots.len() >= CAPACITY {
                return Err(io::ErrorKind::StorageFull.into());
            }
            self.slots.push(hash);
            if let Err(error) = self.store() {
                self.slots.pop();
                return Err(error);
            }
            self.slots.len() - 1
        };
        Ok(Ipv4Addr::from(BASE + 3 + index as u32))
    }
}

pub struct Aliases {
    ledger: Arc<Mutex<Ledger>>,
    active: RwLock<HashMap<Ipv4Addr, String>>,
}

impl Aliases {
    pub fn open(dir: &Path) -> Result<Self> {
        Ok(Self {
            ledger: Arc::new(Mutex::new(Ledger::open(dir).map_err(|_| Failure::Engine)?)),
            active: RwLock::new(HashMap::new()),
        })
    }

    pub fn active(&self, address: Ipv4Addr) -> bool {
        self.active
            .read()
            .is_ok_and(|entries| entries.contains_key(&address))
    }

    pub fn lookup(&self, address: Ipv4Addr) -> Option<String> {
        self.active.read().ok()?.get(&address).cloned()
    }

    pub async fn activate(&self, host: String) -> Result<Ipv4Addr> {
        let ledger = Arc::clone(&self.ledger);
        let (address, host) = tokio::task::spawn_blocking(move || {
            let mut ledger = ledger.lock().map_err(|_| Failure::Engine)?;
            let address = ledger.reserve(&host).map_err(|_| Failure::Engine)?;
            Ok((address, host))
        })
        .await
        .map_err(|_| Failure::Engine)??;
        let mut active = self.active.write().map_err(|_| Failure::Engine)?;
        if active.get(&address).is_some_and(|old| old != &host) {
            return Err(Failure::Engine);
        }
        active.insert(address, host);
        Ok(address)
    }
}

#[cfg(test)]
#[path = "aliases_lock_tests.rs"]
mod lock_tests;

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    pub struct Directory(pub PathBuf);
    impl Directory {
        pub fn new() -> Self {
            static SEQ: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "campus-dns-{}-{}",
                std::process::id(),
                SEQ.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Directory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[tokio::test]
    async fn no_alias_reassignment_or_implicit_activation_on_reconnect() {
        let dir = Directory::new();
        let first = Ipv4Addr::new(198, 18, 0, 3);
        for i in 0..21 {
            let aliases = Aliases::open(&dir.0).unwrap();
            assert!(aliases.lookup(first).is_none());
            assert!(Aliases::open(&dir.0).is_err());
            if i > 0 {
                let next = aliases.activate(format!("host-{i}.example")).await.unwrap();
                assert_ne!(first, next);
                assert!(aliases.lookup(first).is_none());
            }
            assert_eq!(
                aliases.activate("first.example".into()).await.unwrap(),
                first
            );
            assert_eq!(aliases.lookup(first).as_deref(), Some("first.example"));
        }
        let bytes = fs::read(dir.0.join(FILE)).unwrap();
        assert!(!bytes.windows(7).any(|s| s == b"example"));
    }

    #[test]
    fn corrupt_missing_duplicate_and_unsafe_tables_fail_closed() {
        let dir = Directory::new();
        let file = dir.0.join(FILE);
        let mut ledger = Ledger::open(&dir.0).unwrap();
        ledger.slots = vec![[7; 32], [7; 32]];
        ledger.store().unwrap();
        drop(ledger);
        assert!(Ledger::open(&dir.0).is_err());
        fs::write(&file, b"bad").unwrap();
        assert!(Ledger::open(&dir.0).is_err());
        fs::remove_file(&file).unwrap();
        assert!(Ledger::open(&dir.0).is_err());
        std::os::unix::fs::symlink(dir.0.join(LOCK), &file).unwrap();
        assert!(Ledger::open(&dir.0).is_err());
    }

    #[test]
    fn exhaustion_preserves_existing_bindings() {
        let dir = Directory::new();
        let mut ledger = Ledger::open(&dir.0).unwrap();
        ledger.slots = (0..CAPACITY)
            .map(|v| Sha256::digest(v.to_string()).into())
            .collect();
        assert_eq!(
            ledger.reserve("4091").unwrap(),
            Ipv4Addr::new(198, 18, 15, 254)
        );
        assert!(ledger.reserve("overflow").is_err());
        assert_eq!(ledger.reserve("0").unwrap(), Ipv4Addr::new(198, 18, 0, 3));
    }
}
