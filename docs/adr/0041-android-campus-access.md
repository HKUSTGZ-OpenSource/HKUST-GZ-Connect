# ADR-0041 · Android campus access through a selective VPN

- Status: Accepted architecture for the published Android preview ([#396](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/396))
- Owner: Android and Security/Release maintainers
- Last verified: 2027-01-01 (2.2.2 candidate file-lock repair; publication remains separate)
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

### Android file locking and the 2.2.2 repair

The pinned Rust 1.97.1 implementation of `File::try_lock` returns `Unsupported` on
Android. Its [immutable compiler source](https://github.com/rust-lang/rust/blob/8bab26f4f68e0e26f0bb7960be334d5b520ea452/library/std/src/sys/fs/unix.rs)
does not include Android in the supported target list; upstream also records the
[platform support issue](https://github.com/rust-lang/rust/issues/148325). The
Android owner called this method after creating the lock file and before opening
the alias ledger or emitting AUTH. Thus the published engine could fail before
contacting the campus gateway even with valid input.

The 2.2.2 candidate uses `rustix`'s safe, nonblocking exclusive `flock` wrapper.
It retains `unsafe_code = "forbid"`, private no-backup storage, bounded state,
exclusive ownership, and rejection of lock errors. Do not substitute a success
result for an unavailable lock or use shared external storage for the ledger.

Only v2.2.0 and v2.2.1 among the reviewed published releases contain Android APKs.
The [v2.2.0 source](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/tree/8d5cfa4d3a79116202f795e86904d502bf72e372/android/native)
and [v2.2.1 source](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/tree/c5201848fa4237f3f5edadd00d4469b3a8d4ea56/android/native)
pin that same toolchain and call the unsupported lock before ledger creation.
These official builds could leave an empty lock but could not issue any alias.
That history permits a narrowly scoped Android migration of this empty legacy
state. It does not permit clearing a valid table or treating every missing table
as a new installation.

Initialization records `Pending` on the same locked inode and syncs it before a
new ledger can be created. `Committed` is synced before an initialized ledger can
be returned for use. An interrupted, provably unused initialization can be
completed. A committed state with a missing or damaged ledger remains an error;
unknown markers and inconsistent states are not silently reset. The lock inode
must never be renamed or replaced while owned. Normal reconnects preserve every
existing reservation and begin with no active forwarding authority.
An invalid uncommitted ledger is marked `Rejected` durably so subsequent retries
or removal of that ledger cannot turn the failed validation into a fresh state.
Legacy empty-lock migration also requires that no pending ledger file or other
entry occupies the fixed pending path.

Regression coverage must exercise the sealed production engine with synthetic
input and no network: fresh initialization, reopening, legacy empty-lock recovery,
and rejection after an initialized ledger is lost. The required AUTH event
follows profile and ledger initialization but precedes gateway DNS and password
authentication. HELLO/STOP alone is insufficient evidence for this repair.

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
