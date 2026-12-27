//! Read-only split DNS for the reviewed campus profile. No global resolver changes.
use std::io::{self, Read};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn invalid() -> io::Error {
    io::Error::other("campus gateway DNS evidence unavailable")
}

// Only fixed system binaries; bounded stdout, no inherited stdin, config or secrets.
fn output(program: &str, args: &[&str], deadline: Instant) -> io::Result<String> {
    if Instant::now() >= deadline {
        return Err(invalid());
    }
    let mut child = Command::new(program)
        .args(args)
        .env_clear()
        .env("HOME", "/var/empty")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()?;
    // A writer blocked on a full pipe is also retired at the deadline.
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return Err(invalid()),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(5)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(invalid());
            }
        }
    }
    let mut text = String::new();
    child
        .stdout
        .take()
        .ok_or_else(invalid)?
        .take(8193)
        .read_to_string(&mut text)?;
    if text.len() > 8192 {
        return Err(invalid());
    }
    Ok(text)
}

fn physical(name: &str) -> bool {
    name.strip_prefix("en")
        .is_some_and(|n| !n.is_empty() && n.len() <= 4 && n.bytes().all(|b| b.is_ascii_digit()))
}

#[derive(PartialEq, Eq)]
struct Link {
    interface: String,
    source: Ipv4Addr,
    resolver: Ipv4Addr,
}

fn matching_link(
    allowed: &[Ipv4Addr],
    selected: Option<(&str, IpAddr)>,
    deadline: Instant,
) -> Option<Link> {
    discover_link(allowed, selected, |program, args| {
        output(program, args, deadline)
    })
}

fn discover_link(
    allowed: &[Ipv4Addr],
    selected: Option<(&str, IpAddr)>,
    read: impl Fn(&str, &[&str]) -> io::Result<String>,
) -> Option<Link> {
    for &resolver in allowed.iter().filter(|ip| ip.is_private()).take(4) {
        let route = read("/sbin/route", &["-n", "get", &resolver.to_string()]).ok();
        let Some(interface) = route
            .as_deref()
            .and_then(|r| r.lines().find_map(|l| l.trim().strip_prefix("interface: ")))
            .filter(|s| physical(s))
        else {
            continue;
        };
        let source: Ipv4Addr = read("/usr/sbin/ipconfig", &["getifaddr", interface])
            .ok()?
            .trim()
            .parse()
            .ok()?;
        if selected.is_some_and(|s| s != (interface, IpAddr::V4(source))) {
            continue;
        }
        let lease = read(
            "/usr/sbin/ipconfig",
            &["getoption", interface, "domain_name_server"],
        )
        .ok()?;
        if lease
            .split_ascii_whitespace()
            .any(|word| word.parse::<Ipv4Addr>() == Ok(resolver))
        {
            return Some(Link {
                interface: interface.into(),
                source,
                resolver,
            });
        }
    }
    None
}

fn addresses(reply: &str, host: &str, kind: &str) -> io::Result<Vec<IpAddr>> {
    if !reply
        .lines()
        .any(|l| l.starts_with(";; ->>HEADER<<-") && l.contains("status: NOERROR,"))
    {
        return Err(invalid());
    }
    let (flags, counts) = reply
        .lines()
        .find_map(|l| l.strip_prefix(";; flags: "))
        .and_then(|l| l.split_once(';'))
        .ok_or_else(invalid)?;
    if !flags.split_ascii_whitespace().any(|flag| flag == "qr")
        || flags.split_ascii_whitespace().any(|flag| flag == "tc")
    {
        return Err(invalid());
    }
    let expected: usize = counts
        .split(',')
        .find_map(|field| field.trim().strip_prefix("ANSWER: "))
        .and_then(|value| value.parse().ok())
        .ok_or_else(invalid)?;
    let owner = format!("{host}.");
    let mut items = Vec::new();
    for l in reply
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with(';'))
    {
        let fields: Vec<_> = l.split_ascii_whitespace().collect();
        // The scoped mode supports direct address answers only. Never silently
        // omit aliases, malformed rows or an unexpected family from the peer set.
        if fields.len() != 5
            || !fields[0].eq_ignore_ascii_case(&owner)
            || fields[2] != "IN"
            || fields[3] != kind
        {
            return Err(invalid());
        }
        let ip: IpAddr = fields[4].parse().map_err(|_| invalid())?;
        if (kind == "A") != ip.is_ipv4() {
            return Err(invalid());
        }
        items.push(ip);
    }
    if items.len() != expected {
        return Err(invalid());
    }
    Ok(items)
}

fn usable_underlay_resolver(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    !ip.is_unspecified()
        && !ip.is_loopback()
        && !ip.is_multicast()
        && !ip.is_broadcast()
        && octets[0] != 0
        && octets[0] < 240
        && !(octets[0] == 198 && (18..=19).contains(&octets[1]))
}

fn discover_selected_physical_resolvers(
    interface: &str,
    source: Ipv4Addr,
    read: impl Fn(&str, &[&str]) -> io::Result<String>,
) -> Option<Vec<Ipv4Addr>> {
    if !physical(interface) {
        return None;
    }
    let current: Ipv4Addr = read("/usr/sbin/ipconfig", &["getifaddr", interface])
        .ok()?
        .trim()
        .parse()
        .ok()?;
    if current != source {
        return None;
    }
    let lease = read(
        "/usr/sbin/ipconfig",
        &["getoption", interface, "domain_name_server"],
    )
    .ok()?;
    let mut resolvers = Vec::new();
    for word in lease.split_ascii_whitespace() {
        let Ok(ip) = word.parse::<Ipv4Addr>() else {
            continue;
        };
        if usable_underlay_resolver(ip) && !resolvers.contains(&ip) {
            resolvers.push(ip);
            if resolvers.len() == 2 {
                break;
            }
        }
    }
    (!resolvers.is_empty()).then_some(resolvers)
}

fn resolve_selected_physical_with(
    host: &str,
    port: u16,
    interface: &str,
    source: Ipv4Addr,
    read: impl Fn(&str, &[&str]) -> io::Result<String>,
) -> Option<Vec<SocketAddr>> {
    let resolvers = discover_selected_physical_resolvers(interface, source, &read)?;
    let source_text = source.to_string();
    let owner = format!("{host}.");
    for resolver in resolvers {
        let server = format!("@{resolver}");
        let mut reply = read(
            "/usr/bin/dig",
            &[
                "-b",
                &source_text,
                &server,
                &owner,
                "A",
                "+notcp",
                "+time=1",
                "+tries=1",
                "+noall",
                "+comments",
                "+answer",
            ],
        );
        let needs_tcp = match &reply {
            Ok(text) => text
                .lines()
                .find_map(|l| l.strip_prefix(";; flags: "))
                .and_then(|l| l.split_once(';'))
                .is_some_and(|(flags, _)| flags.split_ascii_whitespace().any(|f| f == "tc")),
            Err(_) => true,
        };
        if needs_tcp {
            reply = read(
                "/usr/bin/dig",
                &[
                    "-b",
                    &source_text,
                    &server,
                    &owner,
                    "A",
                    "+tcp",
                    "+time=1",
                    "+tries=1",
                    "+noall",
                    "+comments",
                    "+answer",
                ],
            );
        }
        let Ok(reply) = reply else {
            continue;
        };
        let Ok(ips) = addresses(&reply, host, "A") else {
            continue;
        };
        if ips.is_empty()
            || !ips
                .iter()
                .all(|ip| super::address_scope(*ip) == super::AddressScope::Public)
        {
            continue;
        }
        // Re-verify the physical interface still holds the bound source address.
        let confirmed = read("/usr/sbin/ipconfig", &["getifaddr", interface])
            .ok()
            .and_then(|value| value.trim().parse::<Ipv4Addr>().ok());
        if confirmed != Some(source) {
            return None;
        }
        return Some(
            ips.into_iter()
                .map(|ip| SocketAddr::new(ip, port))
                .collect(),
        );
    }
    None
}

/// Off-campus physical underlay bootstrap: when a physical en* IPv4 underlay is
/// explicitly selected and not on the reviewed campus split-DNS link, query that
/// interface's own DHCP DNS bound to its local source address so an external
/// TUN/proxy DNS override cannot redirect resolution to an unreachable or
/// Fake-IP peer. Only strictly public IPv4 peers are accepted; any failure
/// falls back cleanly to system resolution and reviewed fallbacks.
pub(super) fn resolve_selected_physical(
    host: &str,
    port: u16,
    selected: Option<(&str, IpAddr)>,
) -> Option<Vec<SocketAddr>> {
    let (interface, IpAddr::V4(source)) = selected? else {
        return None;
    };
    let deadline = Instant::now() + Duration::from_secs(3);
    resolve_selected_physical_with(host, port, interface, source, |program, args| {
        output(program, args, deadline)
    })
}

pub(super) fn resolve(
    host: &str,
    port: u16,
    allowed: &[Ipv4Addr],
    selected: Option<(&str, IpAddr)>,
) -> Option<io::Result<Vec<SocketAddr>>> {
    let deadline = Instant::now() + Duration::from_secs(4);
    let link = matching_link(allowed, selected, deadline)?;
    Some((|| {
        let mut peers = Vec::new();
        for kind in ["A", "AAAA"] {
            let reply = output(
                "/usr/bin/dig",
                &[
                    "-b",
                    &link.source.to_string(),
                    &format!("@{}", link.resolver),
                    &format!("{host}."),
                    kind,
                    "+tcp",
                    "+time=1",
                    "+tries=1",
                    "+noall",
                    "+comments",
                    "+answer",
                ],
                deadline,
            )?;
            peers.extend(
                addresses(&reply, host, kind)?
                    .into_iter()
                    .map(|ip| SocketAddr::new(ip, port)),
            );
        }
        if peers.is_empty() || matching_link(allowed, selected, deadline).as_ref() != Some(&link) {
            return Err(invalid());
        }
        Ok(peers)
    })())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bootstrap_requires_reviewed_lease_on_the_routed_and_selected_link() {
        let campus = Ipv4Addr::new(10, 1, 2, 3);
        let source = IpAddr::V4(Ipv4Addr::new(10, 1, 4, 5));
        let discover = |iface: &str, lease: &str, selected| {
            discover_link(&[campus], selected, |_, args| {
                Ok(match args[0] {
                    "-n" => format!("interface: {iface}"),
                    "getifaddr" => source.to_string(),
                    "getoption" => lease.to_string(),
                    _ => unreachable!(),
                })
            })
            .is_some()
        };
        assert!(discover("en1", "10.1.2.3", None));
        assert!(discover("en1", "10.1.2.2 10.1.2.3", Some(("en1", source))));
        assert!(!discover("en1", "10.1.2.31", None));
        assert!(!discover("utun0", "10.1.2.3", None));
        assert!(!discover("en1", "10.1.2.3", Some(("en0", source))));
        assert!(!discover(
            "en1",
            "10.1.2.3",
            Some(("en1", IpAddr::V4(campus)))
        ));
    }
    #[test]
    fn only_complete_direct_answers_are_accepted() {
        let header = ";; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 1\n;; flags: qr rd ra; QUERY: 1, ANSWER: 1, AUTHORITY: 0";
        assert!(
            addresses(
                &header.replace("ANSWER: 1", "ANSWER: 0"),
                "vpn.example",
                "AAAA"
            )
            .unwrap()
            .is_empty()
        );
        assert!(addresses(header, "vpn.example", "A").is_err());
        let row = "vpn.example. 100 IN A 192.168.1.2";
        assert!(
            addresses(
                &format!("{}\n{row}", header.replace("qr rd", "qr tc rd")),
                "vpn.example",
                "A"
            )
            .is_err()
        );
        assert_eq!(
            addresses(&format!("{header}\n{row}"), "vpn.example", "A")
                .unwrap()
                .len(),
            1
        );
        for bad in [
            row.replace("vpn.example", "other.example"),
            row.replace("IN A", "IN CNAME"),
            row.replace("192.168.1.2", "::1"),
        ] {
            assert!(addresses(&format!("{header}\n{row}\n{bad}"), "vpn.example", "A").is_err());
        }
        assert!(addresses(&header.replace("NOERROR", "SERVFAIL"), "vpn.example", "A").is_err());
        assert!(physical("en0"));
        assert!(!physical("utun9"));
        assert!(!physical("en0\n-x"));
    }

    #[test]
    fn selected_physical_underlay_uses_dhcp_dns_and_accepts_only_public_peers() {
        let source = Ipv4Addr::new(192, 168, 3, 116);
        let header = ";; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 1\n;; flags: qr rd ra; QUERY: 1, ANSWER: 1, AUTHORITY: 0";
        let public_row = "remote.hkust-gz.edu.cn. 300 IN A 218.107.35.197";
        let peers = resolve_selected_physical_with(
            "remote.hkust-gz.edu.cn",
            443,
            "en0",
            source,
            |program, args| match program {
                "/usr/sbin/ipconfig" if args[0] == "getifaddr" => Ok(source.to_string()),
                "/usr/sbin/ipconfig" if args[0] == "getoption" => {
                    Ok("198.18.0.2 127.0.0.1 192.168.3.1".into())
                }
                "/usr/bin/dig" => {
                    assert!(args.contains(&"@192.168.3.1"));
                    assert!(args.contains(&"-b"));
                    Ok(format!("{header}\n{public_row}"))
                }
                _ => unreachable!(),
            },
        )
        .unwrap();
        assert_eq!(peers, vec!["218.107.35.197:443".parse().unwrap()]);
    }

    #[test]
    fn selected_physical_underlay_retries_tcp_and_ignores_private_or_virtual_links() {
        let source = Ipv4Addr::new(192, 168, 3, 116);
        let header = ";; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 1\n;; flags: qr rd ra; QUERY: 1, ANSWER: 1, AUTHORITY: 0";
        let public_row = "remote.hkust-gz.edu.cn. 300 IN A 218.107.35.197";
        let tcp_calls = std::cell::Cell::new(0usize);
        let peers = resolve_selected_physical_with(
            "remote.hkust-gz.edu.cn",
            443,
            "en0",
            source,
            |program, args| match program {
                "/usr/sbin/ipconfig" if args[0] == "getifaddr" => Ok(source.to_string()),
                "/usr/sbin/ipconfig" if args[0] == "getoption" => Ok("192.168.3.1".into()),
                "/usr/bin/dig" if args.contains(&"+notcp") => Ok(format!(
                    "{}\n{public_row}",
                    header.replace("qr rd", "qr tc rd")
                )),
                "/usr/bin/dig" if args.contains(&"+tcp") => {
                    tcp_calls.set(tcp_calls.get() + 1);
                    Ok(format!("{header}\n{public_row}"))
                }
                _ => unreachable!(),
            },
        )
        .unwrap();
        assert_eq!(tcp_calls.get(), 1);
        assert_eq!(peers, vec!["218.107.35.197:443".parse().unwrap()]);

        // Captive-portal private or Fake-IP answers are never accepted here.
        for non_public in ["10.90.58.3", "192.168.1.1", "198.18.0.10", "127.0.0.1"] {
            let rejected = resolve_selected_physical_with(
                "remote.hkust-gz.edu.cn",
                443,
                "en0",
                source,
                |program, args| match program {
                    "/usr/sbin/ipconfig" if args[0] == "getifaddr" => Ok(source.to_string()),
                    "/usr/sbin/ipconfig" if args[0] == "getoption" => Ok("192.168.3.1".into()),
                    "/usr/bin/dig" => Ok(format!(
                        "{header}\nremote.hkust-gz.edu.cn. 60 IN A {non_public}"
                    )),
                    _ => unreachable!(),
                },
            );
            assert!(rejected.is_none(), "{non_public}");
        }

        // Virtual interfaces (utun*) are never queried as physical underlays.
        assert!(
            discover_selected_physical_resolvers("utun9", source, |_, _| Ok(source.to_string()))
                .is_none()
        );
    }
}
