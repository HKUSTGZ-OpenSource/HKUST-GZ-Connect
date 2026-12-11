# ADR-0040: Detect the reviewed campus DNS view for gateway bootstrap on macOS

- Status: Proposed for #346; not in v2.0.6.
- Owner: Project maintainers
- Last verified: 2026-12-03

ADR-0039 preserves peer classification but the system resolver can return an
allowed public address that cannot complete TLS on the current campus network.
Binding the connection after looking up the peer does not change the DNS view.

For the bound built-in profile and its exact reviewed origin only, examine at
most four private resolvers from the digest-checked configuration. A route to
the resolver over a physical en interface, a current IPv4 address, and an exact
DHCP DNS match on that interface are required. An explicit interface/source
selection must match as well. No match uses the existing system resolver.
This is evidence for a DNS candidate, not proof of school or server identity.

When matched, request only the gateway's A and AAAA records over TCP from that
resolver with the local source address. Use fixed OS executable paths, a clean
environment, bounded output and a shared four-second deadline. Only direct
address answers are supported; both families must finish successfully. Reject
errors, inconsistent lease/route readback and incomplete results instead of
trying another resolver after selection. Pass all peers to the existing address
policy; retain generation pinning and TLS hostname, chain and peer checks.
No changes to application DNS, system routes, global DNS, proxy settings, saved
profiles or credentials. Off-campus, custom profiles and other OSes retain the
existing resolution path. No new dependency, public resolver or helper service.

Alternatives rejected: pinning the observed gateway IP breaks roaming; trusting
Fake-IP weakens policy; changing external proxy DNS impacts other apps.
Rollback: revert this changeset. No stored state or installation migration.
