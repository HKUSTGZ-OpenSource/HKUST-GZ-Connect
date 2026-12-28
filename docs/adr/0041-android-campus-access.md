# ADR-0041 · Android campus access through a selective VPN

- Status: Accepted architecture for the published Android preview ([#396](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/396))
- Owner: Android and Security/Release maintainers
- Last verified: 2026-12-28 (implemented in the immutable v2.2.0 source)
- Applies to: `android/`, Android 10 and later, reviewed HKUST(GZ) profile

The implementation shipped as a signed preview in v2.2.0; see the
[publication receipt](../engineering/2.2.0-publication-receipt.md). Acceptance of this architecture
does not establish physical-device or authenticated-campus support. The validation limits below
and in the Android guide remain applicable.

## Context

Students need campus services in the phone's regular browser and apps. Android's
[VPN interface](https://developer.android.com/develop/connectivity/vpn) routes IP
prefixes. Our [profile](../../desktop/assets/profiles/hkustgz/school-profile.json)
and [catalog](../../desktop/assets/profiles/hkustgz/builtin-resources.json) use
hostnames, with public exceptions even inside campus domains. No reviewed list
authorizes forwarding all private IP addresses.

## Decision

Introduce one Android-specific, user-initiated foreground `VpnService`. This is a
narrow exception to the no-route/no-DNS-change rule in
[ARCHITECTURE](../../ARCHITECTURE.md) §§10,14. Desktop stays unchanged.

- Display the one-VPN-per-profile conflict **before** invoking
  `VpnService.prepare()`. Consent can replace another VPN, including a local
  filtering app. Denial stops the attempt. No boot start, always-on operation,
  replacement of another VPN without interaction or edits to system settings.
- Keep the service behind `BIND_VPN_SERVICE`. Use the
  [system-exempted foreground type](https://developer.android.com/develop/background-work/services/fgs/service-types)
  for an authorized VPN, an ongoing notification and a stop action. Notification
  visibility follows Android permissions. The app always offers disconnect.
- The activity owns entry, consent and display. A service owns one session, the
  current physical network, a TUN descriptor and one packaged Rust process.
  Use bounded private pipes with an explicit protocol version. Run only the
  package-manager-installed executable from the native library directory.
  No executable downloaded or copied to writable storage, JNI, shared local
  port, vendor engine or new unsafe Rust exception.
- The existing Rust production owners retain Gateway authentication, TLS,
  destination safety, L3 transport and campus resolution. The Android adapter
  translates TUN traffic. A connected state requires the current session's
  ready data path and TUN. Revoke, disconnect, network replacement, lost TUN
  or child exit retires the session. Reconnecting needs a new user action.
  Failure to confirm remote logout stays distinct from local disconnection.

## Route and DNS contract

Use only the synthetic IPv4 prefix `198.18.0.0/20`, with virtual resolver
`198.18.0.1` and local endpoint `198.18.0.2`. Reject a conflicting underlay
and strict Private DNS. No default IPv4/IPv6 route, real campus CIDR, proxy
or global DNS edit. Allow unrelated IPv6 on the underlying network.

| Input | Treatment and limit |
| --- | --- |
| Gateway | Keep the transport outside the synthetic route. Never tunnel the gateway into itself. |
| Reviewed name | Exact resource rules, then direct partner suffixes, then campus suffixes. Match complete DNS labels. |
| Campus | Return a session-bound alias for an eligible name. Resolve the real address through the campus path only. Reject unknown aliases and unavailable mappings. |
| Other names | Forward ordinary resolver queries through [DnsResolver](https://developer.android.com/reference/android/net/DnsResolver) on the physical network. Other apps' DNS can pass through this local dispatcher. No additional public DNS service. |
| App-managed DNS, DoH, cached answers, explicit IPs, IPv6-only campus targets | Outside the hostname-routing guarantee. A client may bypass the VPN or fail. No claim of universal interception or leak protection. |

The catalog opens only its reviewed HTTPS URLs through Android. A direct item
can open offline from the VPN. A campus item requires a ready session. The
receiving browser controls its DNS, cookies, login and redirects. Disconnecting
does not close an external browser or clear its website sessions.

### Address reuse and privacy

A client can cache a reply beyond its zero DNS TTL. Rotating a finite set of
address bands can silently reassign a stale address to an unrelated host.
Instead, reserve offsets 3 through 4094 permanently for the lifetime of this
app installation's data. Allocate at most 4,092 distinct campus name slots.
The Rust owner stores ordered SHA-256 fingerprints of normalized hostnames in
the app-private no-backup directory. Commit the bounded table atomically
under exclusive ownership before returning a new alias. Reject corruption,
failed writes and exhaustion. Never evict an older name to make room.

An address has no forwarding authority until the current session has resolved
the campus name and validated its destination. Check current policy when
opening a flow. A new connection starts with no active aliases. No timestamp,
raw name, public query, credential or server address belongs in the table.
Fingerprints can reveal whether a guessed name was requested to someone with
access to app-private data. Clearing app data or uninstalling resets the table.
Close clients holding previous DNS answers before reconnecting after a reset.

## Security and alternatives

Accept a password for one attempt. Do not retain credentials across activities,
backups or reconnects. Exclude them from intents, saved state, logs, clipboard,
documents and diagnostic receipts. Clear mutable buffers after handoff. Android
and the keyboard may make temporary copies. No password store is introduced.
Unknown authentication requests stop the attempt. Any future credential store
requires separate review, Keystore protection and recovery tests.

A browser-only proxy would leave other apps uncovered and need a local access
boundary. A default route would take over unrelated traffic. Hardcoded private
networks would capture unrelated local services. A native activity plus an
external browser avoids a second browser credential store and page bridge.
For optional setup help, export only public guidance through Android's document
picker. The user controls the destination, including any cloud provider.
No desktop filesystem path, direct AI integration or storage permission.

## Consequences, evidence and rollback

A phone occupies the profile's VPN slot while connected. Provide a bilingual
explanation before consent and keep public catalog access available without it.
Check signed packages on both 64-bit ABIs, 16 KiB page alignment, identity,
monotonic version code, signer continuity and the immutable executable path.
A disposable test signer proves installation mechanics only. A release requires
a separately held, durable signing key and a verified certificate fingerprint.

Use synthetic protocol and lifecycle tests, then install, launch, revoke,
upgrade and uninstall on an emulator. Require physical-device tests for sleep,
handover, reconnect, DNS and battery, plus separately authorized campus and
ordinary-internet checks before a supported release. This proposal confers no
acceptance, signing or publication authority.

Disconnect and remove the VPN authorization in Android Settings if necessary.
Resume the previous VPN manually. Remove the package to discard its local state.
A production fix must retain the signing identity and increase the version
code. Desktop installers, routes and user data are independent.
