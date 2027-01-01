//! Durable initialization and compatibility checks. No sockets or account data.
use super::{tests::Directory, *};

fn lock_only(dir: &Path, marker: &[u8]) {
    private_open(&dir.join(LOCK), true)
        .unwrap()
        .write_all(marker)
        .unwrap();
}

#[test]
fn android_legacy_lock_only_recovers_once_and_keeps_exclusive_ownership() {
    let dir = Directory::new();
    lock_only(&dir.0, b"");
    // Non-Android predecessors could issue addresses with an empty lock file.
    assert!(Ledger::open_with_legacy_recovery(&dir.0, false).is_err());
    let mut ledger = Ledger::open_with_legacy_recovery(&dir.0, true).unwrap();
    assert_eq!(fs::read(dir.0.join(LOCK)).unwrap(), LOCK_COMMITTED);
    let reserved = ledger.reserve("retained.example").unwrap();
    match Ledger::open_with_legacy_recovery(&dir.0, true) {
        Err(error) => assert_eq!(error.kind(), io::ErrorKind::WouldBlock),
        Ok(_) => panic!("a concurrent owner acquired the alias ledger"),
    }
    drop(ledger);
    let mut reopened = Ledger::open_with_legacy_recovery(&dir.0, true).unwrap();
    assert_eq!(reopened.reserve("retained.example").unwrap(), reserved);
    drop(reopened);
    fs::remove_file(dir.0.join(FILE)).unwrap();
    assert!(Ledger::open_with_legacy_recovery(&dir.0, true).is_err());
    assert!(!dir.0.join(FILE).exists());
}

#[test]
fn interrupted_unissued_initialization_resumes_before_or_after_initial_rename() {
    for renamed in [false, true] {
        let dir = Directory::new();
        if renamed {
            drop(Ledger::open(&dir.0).unwrap());
            fs::write(dir.0.join(LOCK), LOCK_PENDING).unwrap();
        } else {
            lock_only(&dir.0, LOCK_PENDING);
            private_open(&dir.0.join(TEMP), true)
                .unwrap()
                .write_all(b"uncommitted initial write")
                .unwrap();
        }
        let mut ledger = Ledger::open(&dir.0).unwrap();
        assert!(ledger.slots.is_empty());
        assert_eq!(fs::read(dir.0.join(LOCK)).unwrap(), LOCK_COMMITTED);
        assert_eq!(
            ledger.reserve("first.example").unwrap(),
            Ipv4Addr::new(198, 18, 0, 3)
        );
    }
}

#[test]
fn legacy_existing_ledger_is_preserved_instead_of_reinitialized() {
    for recover_legacy in [false, true] {
        let dir = Directory::new();
        let mut original = Ledger::open(&dir.0).unwrap();
        let first = original.reserve("first.example").unwrap();
        let second = original.reserve("second.example").unwrap();
        drop(original);
        let bytes = fs::read(dir.0.join(FILE)).unwrap();
        fs::write(dir.0.join(LOCK), b"").unwrap();
        let mut adopted = Ledger::open_with_legacy_recovery(&dir.0, recover_legacy).unwrap();
        assert_eq!(adopted.reserve("first.example").unwrap(), first);
        assert_eq!(adopted.reserve("second.example").unwrap(), second);
        assert_eq!(fs::read(dir.0.join(FILE)).unwrap(), bytes);
        assert_eq!(fs::read(dir.0.join(LOCK)).unwrap(), LOCK_COMMITTED);
    }
}

#[test]
fn unknown_lock_markers_fail_without_rewriting_existing_aliases() {
    for marker in [
        b"unexpected".as_slice(),
        &LOCK_PENDING[..5],
        b"HKGC-ALIAS-LOCK-V1:C\nextra",
    ] {
        let dir = Directory::new();
        let mut ledger = Ledger::open(&dir.0).unwrap();
        ledger.reserve("retained.example").unwrap();
        drop(ledger);
        let bytes = fs::read(dir.0.join(FILE)).unwrap();
        fs::write(dir.0.join(LOCK), marker).unwrap();
        assert!(Ledger::open_with_legacy_recovery(&dir.0, true).is_err());
        assert_eq!(fs::read(dir.0.join(FILE)).unwrap(), bytes);
        assert_eq!(fs::read(dir.0.join(LOCK)).unwrap(), marker);
    }
}

#[test]
fn corrupt_legacy_table_cannot_later_be_mistaken_for_unissued_initialization() {
    for marker in [b"".as_slice(), LOCK_PENDING] {
        let dir = Directory::new();
        lock_only(&dir.0, marker);
        private_open(&dir.0.join(FILE), true)
            .unwrap()
            .write_all(b"broken ledger")
            .unwrap();
        for _ in 0..2 {
            assert!(Ledger::open_with_legacy_recovery(&dir.0, true).is_err());
            assert_eq!(fs::read(dir.0.join(LOCK)).unwrap(), LOCK_REJECTED);
        }
        fs::remove_file(dir.0.join(FILE)).unwrap();
        assert!(Ledger::open_with_legacy_recovery(&dir.0, true).is_err());
    }
}

#[test]
fn pending_marker_cannot_authorize_resetting_a_populated_ledger() {
    let dir = Directory::new();
    let mut ledger = Ledger::open(&dir.0).unwrap();
    ledger.reserve("retained.example").unwrap();
    drop(ledger);
    let bytes = fs::read(dir.0.join(FILE)).unwrap();
    fs::write(dir.0.join(LOCK), LOCK_PENDING).unwrap();
    for _ in 0..2 {
        assert!(Ledger::open_with_legacy_recovery(&dir.0, true).is_err());
        assert_eq!(fs::read(dir.0.join(FILE)).unwrap(), bytes);
        assert_eq!(fs::read(dir.0.join(LOCK)).unwrap(), LOCK_REJECTED);
    }
    fs::remove_file(dir.0.join(FILE)).unwrap();
    assert!(Ledger::open_with_legacy_recovery(&dir.0, true).is_err());
}

#[test]
fn legacy_recovery_never_discards_unknown_temporary_paths() {
    for existing_lock in [false, true] {
        for kind in ["file", "directory", "symlink"] {
            let dir = Directory::new();
            if existing_lock {
                lock_only(&dir.0, b"");
            }
            let temp = dir.0.join(TEMP);
            match kind {
                "file" => fs::write(&temp, b"unknown incomplete ledger").unwrap(),
                "directory" => fs::create_dir(&temp).unwrap(),
                _ => std::os::unix::fs::symlink(dir.0.join("absent-target"), &temp).unwrap(),
            }
            let inode = fs::symlink_metadata(&temp).unwrap().ino();
            for _ in 0..2 {
                assert!(Ledger::open_with_legacy_recovery(&dir.0, true).is_err());
                assert_eq!(fs::symlink_metadata(&temp).unwrap().ino(), inode);
                assert!(!dir.0.join(FILE).exists());
                assert!(fs::read(dir.0.join(LOCK)).unwrap().is_empty());
            }
            if kind == "file" {
                assert_eq!(fs::read(&temp).unwrap(), b"unknown incomplete ledger");
            }
        }
    }
}
