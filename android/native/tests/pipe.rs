//! Negative and cancellation tests of the actual child binary. Never authorizes
//! a login, external connection or opening the app-private alias store.
use std::{
    io::Write,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

fn exchange(input: &[u8], expected: u8) {
    let mut engine = Command::new(env!("CARGO_BIN_EXE_connect-android"))
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    engine.stdin.take().unwrap().write_all(input).unwrap();
    let stop = Instant::now() + Duration::from_secs(4);
    while engine.try_wait().unwrap().is_none() {
        if Instant::now() >= stop {
            let _ = engine.kill();
            let _ = engine.wait();
            panic!("private pipe shutdown deadline exceeded");
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    let result = engine.wait_with_output().unwrap();
    assert_eq!(result.status.code(), Some(i32::from(expected != 0)));
    assert_eq!(result.stdout, [1, 0, 1, 1, 7, 0, 2, expected, 0]);
    assert!(result.stderr.is_empty());
}

#[test]
fn repeated_prelogin_stop_closes_the_real_process_without_network_or_diagnostics() {
    for _ in 0..20 {
        exchange(&[4, 0, 0], 0);
    }
}

#[test]
fn empty_oversized_truncated_or_out_of_order_inputs_return_typed_results_only() {
    exchange(&[], 7);
    exchange(&[1, 0], 7);
    for invalid in [
        &[1, 0, 0][..],
        &[1, 255, 255],
        &[1, 0, 16, 1, 2],
        &[2, 0, 0],
        &[3, 0, 0],
        &[4, 0, 1],
        &[99, 0, 1],
    ] {
        exchange(invalid, 1);
    }
}
