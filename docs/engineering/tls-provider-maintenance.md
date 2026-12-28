# Explicit TLS provider maintenance

- Status: Implementation and acceptance contract; native and gateway evidence remain separate
- Owner: Engine and Security/Release maintainers
- Last verified: 2026-12-28
- Applies to: `independent/`, `android/native/`, and the TLS provider notices in desktop/Android packages
- Tracks: [#382](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/382) and dependency PR [#401](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/pull/401)

## Supported provider API

Rustls 0.23.49 deprecates builders that select a process-default provider.
The ring provider constructor is also deprecated, since 0.23.48. The Engine
uses Rustls' supported `aws_lc_rs::default_provider()` and passes it explicitly
to client and certificate-verifier builders. It does not construct a replacement
`CryptoProvider`, suppress deprecation warnings, or install a global default.

Reqwest 0.12.28 normally enables ring through its `rustls-tls` feature. The
Engine instead enables `rustls-tls-webpki-roots-no-provider` and supplies a
preconfigured Rustls client at every HTTP client construction site. This covers
Gateway authentication, public discovery, locator redirects and the laboratory
watch tool. Raw Modern token TLS and certificate observation use the same
neutral `gateway_tls` owner. Synthetic test servers also select AWS-LC explicitly.

The standard TLS client supports TLS 1.2 and TLS 1.3. The upstream AWS-LC
provider's default suites, groups and signature algorithms remain intact.
This changes the provider and can change handshake offers; it is not a claim
that the wire behavior or performance is identical to ring. Rustls 0.23.49 also
changes its default TLS 1.3 key-share selection. Gateway compatibility therefore
requires its own bounded acceptance evidence.

Primary references:

- [Rustls 0.23.49 release](https://github.com/rustls/rustls/releases/tag/v%2F0.23.49)
- [Upstream explicit-provider migration](https://github.com/rustls/rustls/pull/3508)
- [Rustls 0.23.49 AWS-LC provider](https://github.com/rustls/rustls/blob/v/0.23.49/rustls/src/crypto/aws_lc_rs/mod.rs)
- [Reqwest 0.12.28 feature definitions](https://github.com/seanmonstar/reqwest/blob/v0.12.28/Cargo.toml)

## Trust and feature boundaries

Standard clients retain the bundled WebPKI trust anchors, certificate lifetime
and hostname verification. A separately approved leaf pin retains the exact
origin binding, DER and lifetime checks, and provider-backed TLS handshake
signature verification documented in [ADR-0035](../adr/0035-gateway-locators-and-explicit-tls-trust.md).
No trust grant is created or changed by this maintenance work.

Certificate observation remains credential-free and restricted to the existing
eligible self-issued, currently valid, correctly named leaf. It does not grant
authentication authority. The special data-plane transport is unchanged; only
its existing WebPKI verifier now selects the provider explicitly.

The laboratory watch tool's optional CA file is parsed as a PEM certificate
bundle and added to the explicit Rustls root store. `reqwest::add_root_certificate`
cannot supply these roots after `use_preconfigured_tls`; the loopback HTTPS
regression covers a bundle containing more than one certificate. Production
clients do not acquire this laboratory-only custom-CA input.

`rcgen` retains ring only as a development dependency for ephemeral synthetic
certificates. The production dependency-graph test requires AWS-LC and rejects
ring in the normal dependency graph. Laboratory-only APIs and dependencies
remain behind `compatibility-lab`.

## Locked dependencies and native build inputs

Both lockfiles carry the same shared dependency versions. PR #401's updates
are integrated with the API migration rather than applied to the desktop lock
alone:

| Dependency | Version | Scope |
| --- | --- | --- |
| rustls | 0.23.49 | Engine and Android |
| aws-lc-rs | 1.20.0 | Engine and Android |
| aws-lc-sys | 0.48.0 | Engine and Android |
| libc | 0.2.192 | Engine and Android |
| mio | 1.2.6 | Engine and Android |
| tokio | 1.55.0 | Engine and Android |
| zstd / zstd-safe / zstd-sys | 0.14.6 / 8.5.0 / 2.2.1+zstd.1.6.0 | Compatibility laboratory only |

AWS-LC adds a native C build. These are non-FIPS builds; enabling this provider
does not claim FIPS validation. Normal supported builds use a C/C++ compiler
and pregenerated bindings. Windows x64 uses NASM when available, otherwise the
upstream prebuilt NASM objects enabled by Rustls. No extra compiler, Go toolchain
or bindgen dependency is added to project workflows merely for a FIPS build.
See the [upstream requirements](https://aws.github.io/aws-lc-rs/requirements/)
and [supported platforms](https://aws.github.io/aws-lc-rs/platform_support.html).

AWS-LC sys 0.48.0 can automatically adopt a system-installed AWS-LC. The shared
repository [Cargo configuration](../../.cargo/config.toml) selects bundled-source
builds and static linking with `AWS_LC_SYS_USE_SYSTEM=0` and `AWS_LC_SYS_STATIC=1`.
Cargo applies these values to both projects when invoked from the repository.
The shipped target-qualified forms are pinned too, because upstream gives them
precedence over the generic environment values.
An explicit conflicting system prefix fails according to upstream's build
contract. Native package dependency verification remains required, including
the macOS system-library allowlist and Android's fixed native dependency set.

## Distribution notices

[THIRD_PARTY_NOTICES.txt](../../independent/THIRD_PARTY_NOTICES.txt) retains the
complete license files shipped in the locked `aws-lc-rs`, `aws-lc-sys`, `cmake`
and `dunce` crates, including AWS-LC's bundled subcomponent license. Each section
identifies the exact crate version, locked archive checksum and original license
file checksum. `cmake` and `dunce` are build dependencies.

The declarations include ISC, Apache-2.0, MIT, BSD-3-Clause, MIT-0 and CC0-1.0
terms and alternatives; the complete upstream texts govern each component.
This notice covers the newly introduced provider dependencies, not a completed
license audit of the entire application.

Desktop packages carry the notice as a physical resource, and Android carries
it under `assets/`. Build hooks and final package verifiers require byte equality
with the source file. Missing, changed or non-file desktop notices and missing
or changed Android notices fail the package gate. The file is normalized to LF
in Git so its bytes remain stable across packaging hosts.

## Acceptance and rollback

Run the pinned toolchain's formatting check, strict all-target Clippy and complete
tests in production and `compatibility-lab` modes. Regression coverage includes
TLS 1.2/1.3 handshakes, trusted and untrusted certificates, hostname mismatch,
origin-bound pins, validity and malformed-DER rejection, first-use observation,
HTTPS session isolation, custom CA bundles and the production dependency graph.
The synthetic Engine/Desktop authentication-control fixture remains required.

Native acceptance is a separate gate: Linux x64, Windows x64, macOS arm64/x64,
and Android arm64/x64 must build and pass their existing package verifiers from
the same committed candidate. The existing `ci` Engine/package jobs,
`native-installers` matrix, Android emulator workflow and compatibility watch
provide these bounded checks. An earlier Android run with the old lockfile does
not validate the migrated graph. Synthetic fixtures and packaged launch checks
do not establish a real campus login or tunnel acceptance.

If a platform or approved gateway check regresses, retain the last accepted
release and revert the provider migration, both lockfiles and its packaging
changes as one reviewed unit. Existing profile data and explicit trust grants
need no migration. Do not remove certificate checks, update pins automatically,
restore a deprecated constructor behind a lint suppression, or move an existing
release tag to make a rollback appear successful.
