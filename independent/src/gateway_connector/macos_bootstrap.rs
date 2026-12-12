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
}
