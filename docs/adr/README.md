# Architecture decision index

- Status: Current ADR index; release status does not imply new ADR approval
- Owner: project maintainer unless an ADR states otherwise
- Last verified: 2026-11-07 (release/status labels only)
- Applies to: indexed 2.0 decisions; current runtime identities are in the status index below

- [0039: Reviewed private Gateway diagnostics](0039-reviewed-private-gateway-diagnostics.md): proposed ADR; implementation shipped via #292 in 2.0.6. Formal ADR approval is not asserted by the release record.

- Current implementation status: [`../2.0-status.md`](../2.0-status.md)
- Historical indexed implementation baseline: stable `v2.0.0` at
  `415a3b5dfb9d11bffa14cde27e924af486823249`

ADRs record durable or security-relevant decisions. P3/P6 step-level documents are retained as implementation
records for review and recovery evidence; future procedural notes belong under `docs/engineering/`.

| ADR | Title | Status | Kind | Current implementation |
| --- | --- | --- | --- | --- |
| 0001 | TUN mode | Deferred | Product decision | Not active |
| 0002 | Campus Browser direct-route safety | Accepted limitation | Security decision | Current Chromium Direct boundary |
| 0003 | Multi-school profiles and Custom Gateway | Accepted | Product/security decision | P1/P3-P6 |
| 0004 | Profile, Account and Workspace scope | Accepted | Security/ownership decision | P3-P4 |
| 0005 | External Tool Integration Center | Accepted | Product/security decision | P7 |
| 0006 | Production provider composition | Accepted | Protocol architecture | P2 |
| 0007-0015 | P3 storage, receipts, migration and runtime authority | Accepted | Implementation records | P3 |
| 0016 | Generation-bound Gateway connector | Accepted | Security/protocol decision | P5 |
| 0017-0020 | P3 production activation and recovery | Accepted | Implementation records | P3 |
| 0021 | Gateway connector consumption | Accepted | Security/protocol decision | P5 |
| 0022 | Credential-free public Gateway probe | Accepted | Security decision | P6 |
| 0023-0029 | Custom Profile provisioning, startup and switch | Accepted | Implementation records | P6 |
| 0030 | P3 runtime storage path seam | Accepted | Implementation record; renumbered from duplicate 0016 | P3 |
| 0031 | P8 WebResource library and on-demand Campus boundary | Accepted | Product/security decision | Released in 2.0.0 |
| 0032 | Repository-ID-bound update discovery | Accepted | Security/ownership decision | 2.0.1 transfer bridge |
| 0033 | Desktop compatibility proxy default | Accepted | Security/product decision | Post-2.0.0, implementation pending review |
| 0034 | Explicit compatibility laboratory build boundary | Proposed | Compiler/dependency boundary | M4 review candidate |
| [0035](0035-gateway-locators-and-explicit-tls-trust.md) | Gateway locators and explicit TLS trust | Proposed | Security/protocol boundary | Source candidate; public probes only |
| [0036](0036-explicit-gateway-default-export.md) | Explicit gateway-default export | Proposed | Integration/export boundary | Source candidate; isolated routing evidence only |
| [0037](0037-persistent-network-recovery.md) | 断网后的持续自动恢复 | Proposed | 认证错误类型与连接恢复策略 | 合成网络故障验证；尚未发布 |

No ADR type, fixture or design text promotes an unsupported provider. Current capability truth remains the
intersection of compiled providers, active Profile policy and runtime evidence.

- [0038: Retired source switch recovery](0038-retired-source-switch-recovery.md): proposed;
  startup-only credential-revision compatibility for #276, with unchanged ownership and cleanup gates.
- [0040: macOS campus gateway bootstrap](0040-macos-campus-gateway-bootstrap.md): proposed; reviewed DHCP-matched split DNS for gateway startup only.
- [0041: Android campus access](0041-android-campus-access.md) · proposed Android-only VPN, credential lifetime, routing and release gates for #396.
- [0042: Update reminder persistence](0042-update-reminder-persistence.md) · proposed 2.2.2 global preferences and explicit 2.2.1 downgrade limitation for #423.
