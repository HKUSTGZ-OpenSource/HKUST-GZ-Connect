use super::*;
use crate::{aliases::tests::Directory, profile::Profile};
use ec_compat::engine::proxy::ResolveFuture;
use std::sync::atomic::AtomicUsize;

struct Campus {
    address: Option<Ipv4Addr>,
    count: AtomicUsize,
}

impl NameResolver for Campus {
    fn resolve_ipv4<'a>(&'a self, _name: &'a str) -> ResolveFuture<'a> {
        self.count.fetch_add(1, Ordering::SeqCst);
        Box::pin(async {
            self.address
                .ok_or_else(|| ec_compat::Error("offline".into()))
        })
    }
}

fn setup(
    dir: &Directory,
    address: Option<Ipv4Addr>,
) -> (SplitDns, mpsc::Receiver<Vec<u8>>, Arc<Campus>) {
    let (tx, rx) = mpsc::channel(32);
    let campus = Arc::new(Campus {
        address,
        count: AtomicUsize::new(0),
    });
    let dns = SplitDns {
        routes: Profile::load().unwrap().routes,
        aliases: Aliases::open(&dir.0).unwrap(),
        direct: Direct::new(tx),
        resolver: campus.clone(),
    };
    (dns, rx, campus)
}

fn request(name: &str, kind: u16) -> Vec<u8> {
    let mut out = vec![9, 7, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0];
    for label in name.split('.') {
        out.push(label.len() as u8);
        out.extend_from_slice(label.as_bytes());
    }
    out.push(0);
    out.extend_from_slice(&kind.to_be_bytes());
    out.extend_from_slice(&[0, 1]);
    out
}

#[tokio::test]
async fn campus_uses_only_gateway_dns_and_zero_ttl_aliases() {
    let dir = Directory::new();
    let campus_ip = Ipv4Addr::new(10, 1, 2, 3);
    let (dns, mut direct, campus) = setup(&dir, Some(campus_ip));
    let query = request("LiMs.HKUST-GZ.edu.cn", 1);
    let alias = Ipv4Addr::new(198, 18, 0, 3);
    let target = SocketAddr::from((alias, 22));
    assert!(dns.target(target).await.is_none());
    let answer = dns.answer(&query, false).await.unwrap().unwrap();
    assert_eq!(&answer[..2], &query[..2]);
    assert_eq!(&answer[query.len() + 6..query.len() + 10], &[0, 0, 0, 0]);
    assert_eq!(&answer[answer.len() - 4..], &alias.octets());
    assert_eq!(
        dns.target(target).await,
        Some(SocketAddr::from((campus_ip, 22)))
    );
    assert!(dns.target(SocketAddr::from((alias, 0))).await.is_none());
    assert!(direct.try_recv().is_err());
    assert!(campus.count.load(Ordering::Relaxed) >= 2);
    drop(dns);
    let (fresh, _, _) = setup(&dir, None);
    assert!(fresh.target(target).await.is_none());
    let reply = fresh.answer(&query, false).await.unwrap().unwrap();
    assert_eq!(reply[3] & 15, 2);
    assert!(fresh.target(target).await.is_none());
}

#[tokio::test]
async fn campus_failure_or_prohibited_result_never_queries_the_underlay() {
    for address in [
        None,
        Some(Ipv4Addr::LOCALHOST),
        Some(Ipv4Addr::new(198, 18, 0, 5)),
        Some(Ipv4Addr::BROADCAST),
    ] {
        let dir = Directory::new();
        let (dns, mut direct, _) = setup(&dir, address);
        for kind in [1, 28, 64, 65, 16, 255] {
            let answer = dns
                .answer(&request("private.hkust.edu.hk", kind), false)
                .await
                .unwrap()
                .unwrap();
            assert_eq!(word(&answer, 6), Some(0));
            assert_eq!(
                answer[3] & 15,
                if [28, 64, 65].contains(&kind) { 0 } else { 2 }
            );
        }
        assert!(direct.try_recv().is_err());
    }
}

#[tokio::test]
async fn ordinary_and_direct_exceptions_use_correlated_underlay_only() {
    let dir = Directory::new();
    let (dns, mut direct, campus) = setup(&dir, None);
    for name in [
        "sso.hkust-gz.edu.cn",
        "sub.gzcas.hkust-gz.edu.cn",
        "library.hkust-gz.edu.cn",
        "public.example",
    ] {
        let query = request(name, 1);
        let expected = Query::parse(&query)
            .unwrap()
            .response(0, Some(Ipv4Addr::new(192, 0, 2, 7)));
        let respond = async {
            let data = direct.recv().await.unwrap();
            let id = u32::from_be_bytes(data[..4].try_into().unwrap());
            assert_eq!(&data[4..], query);
            dns.direct.receive(id + 1, vec![0; 20]); // stale or out-of-order
            let mut reply = expected.clone();
            reply[..2].fill(0);
            dns.direct.receive(id, reply);
        };
        let (answer, ()) = tokio::join!(dns.answer(&query, false), respond);
        assert_eq!(answer.unwrap().unwrap(), expected);
    }
    assert_eq!(campus.count.load(Ordering::Relaxed), 0);
}

#[test]
fn reject_inconsistent_unsafe_and_truncated_records() {
    let bytes = request("example.test", 1);
    let query = Query::parse(&bytes).unwrap();
    let answer = query.response(0, Some(Ipv4Addr::new(198, 18, 7, 1)));
    assert!(query.direct_answer(answer.clone(), false).is_none());
    for n in 0..answer.len() {
        assert!(query.direct_answer(answer[..n].to_vec(), false).is_none());
    }
    let mut wrong = query.response(0, None);
    wrong[13] = b'a';
    assert!(query.direct_answer(wrong, false).is_none());
    let mut large = query.response(0, None);
    large.resize(UDP_MIN + 1, 0);
    let limited = query.direct_answer(large, false).unwrap();
    assert_eq!(word(&limited, 2).unwrap() & TRUNCATED, TRUNCATED);
    let mut svc = query.response(0, None);
    svc[7] = 1;
    svc.extend_from_slice(&[
        0xc0, 12, 0, 65, 0, 1, 0, 0, 0, 0, 0, 11, 0, 1, 0, 0, 4, 0, 4, 198, 18, 12, 3,
    ]);
    assert!(query.direct_answer(svc, false).is_none());
}

#[test]
fn direct_answers_cannot_assign_mapped_aliases_or_smuggle_truncated_records() {
    let bytes = request("example.test", 28);
    let query = Query::parse(&bytes).unwrap();
    let mapped = Ipv4Addr::new(198, 18, 2, 1).to_ipv6_mapped().octets();
    for record in [28, 64, 65] {
        let mut answer = query.response(0, None);
        answer[7] = 1;
        answer.extend_from_slice(&[0xc0, 12, 0, record, 0, 1, 0, 0, 0, 0, 0]);
        if record == 28 {
            answer.push(16);
        } else {
            answer.extend_from_slice(&[23, 0, 1, 0, 0, 6, 0, 16]);
        }
        let index = answer.len();
        answer.extend_from_slice(&mapped);
        assert!(query.direct_answer(answer.clone(), true).is_none());
        answer[2] |= 2;
        assert_eq!(
            query.direct_answer(answer.clone(), false).unwrap(),
            query.response(TRUNCATED, None)
        );
        answer[2] &= !2;
        answer[index..].copy_from_slice(&"2001:db8::1".parse::<Ipv6Addr>().unwrap().octets());
        assert_eq!(query.direct_answer(answer.clone(), true).unwrap(), answer);
    }
}

#[test]
fn only_single_valid_questions_with_bounded_edns_are_parsed() {
    let bytes = request("example.test", 28);
    for n in 0..bytes.len() {
        assert!(Query::parse(&bytes[..n]).is_none());
    }
    for (index, value) in [
        (2, 128),
        (5, 2),
        (7, 1),
        (9, 1),
        (11, 1),
        (12, 64),
        (13, b'.'),
        (12, 0xc0),
    ] {
        let mut invalid = bytes.clone();
        invalid[index] = value;
        assert!(Query::parse(&invalid).is_none());
    }
    let mut edns = bytes;
    edns[11] = 1;
    edns.extend_from_slice(&[0, 0, 41, 16, 0, 0, 0, 0, 0, 0, 0]);
    assert_eq!(Query::parse(&edns).unwrap().udp_limit, UDP_MAX);
    edns.push(0);
    assert!(Query::parse(&edns).is_none());
}
