# Open-source collaboration convergence goal

- Status: Active
- Authority: project maintainer
- Baseline: `main@15738338ff2a280300b66e98a1823659f24630a4`
- Started: 2026-09-04
- Last verified: 2026-12-28 (mandatory JavaScript/Rust source contract; published and governance checkpoints preserved below)
- Historical 2026-11-04 handoff main: `e6dfca371ad5e910858832dea8dcd783a1fa020f`
- Post-baseline code integration: `771f2ac14a2fa05b350efc0219c3d2b779a93689` (#289 closes #273)
- Historical 2026-11-07 runtime checkpoint: `v2.0.6` / `main@541091d7422132a98e0eca534f58e80c4f0fe931`
- Scope: repository governance, documentation truth, agent instructions, module boundaries,
  contributor workflow, GitHub protections and organization migration

## Objective

Make HKUST(GZ) Connect safe and understandable for sustained open-source development by
multiple people and multiple coding agents, without weakening the credential, MFA, routing,
upgrade or release boundaries already shipped in 2.0.0.

The result must make ownership, authority, scope, validation and release provenance explicit.
`AGENTS.md` guides agents, repository documents guide people, and CI/GitHub settings enforce the
high-risk rules. No instruction file is treated as a substitute for review or technical controls.

## Non-negotiable boundaries

- Real passwords, OTPs, cookies, tokens, private keys and unsanitized school evidence never enter
  Git, issues, pull requests, agent prompts, logs or CI artifacts.
- Real-school investigation remains read-only and user-authenticated unless a maintainer approves
  a bounded canary with sanitized evidence.
- Unknown authentication, routing and protocol behavior fails closed.
- Renderer, Preload, Desktop Main and Rust Engine retain the dependency and secret boundaries in
  `ARCHITECTURE.md`.
- Public release tags are immutable and releases remain bound to one exact commit and verified
  cross-platform artifacts.
- User data and installed application state are outside repository-governance migrations.

## Current source contract — 2026-12-28

The module map now requires `javascript-and-rust-source-edges`. JavaScript AST loading and Rust
namespace/visibility facts reach the same YAML allowed-dependency and public-entrypoint policy.
Neither map status nor an empty edge inventory can turn the checks off. The static legacy
exception inventory and cap are zero. The [module-map contract](docs/architecture/module-map-enforcement.md)
and [Rust source contract](docs/architecture/rust-module-boundaries.md) define the exact language
scope and fail-closed limits.

This is source enforcement. M1/M5 acceptance, governance decisions, exact-source CI, native/package
checks and publication remain independently evidenced. Counts and open-issue statements in dated
sections below belong to their named historical source checkpoints; they are not counts of a new
integrated tree and do not grant closure or release authority.

## Published v2.2.0 checkpoint — 2026-12-28

The reviewed `main` is `8d5cfa4d3a79116202f795e86904d502bf72e372`, tree
`abe00827a18e7fe1f45b83c6b206811f936c9c17`. Published
[v2.2.0](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.2.0)
names this commit through annotated tag object `7b1f9e63f824f806622fe3b939b7f134d570a27c`.
Release `500330597` became public at 2026-12-28 04:05:29 UTC. Its current and
latest-release readbacks agree: non-draft, non-prerelease, four desktop installers and
one signed dual-ABI Android preview APK. Existing tags were not moved. The
[implementation index](docs/2.0-status.md) owns the detailed release and support record.

The exact source passed all seven required contexts in
[main CI](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/actions/runs/52216461741)
and [offline compatibility](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/actions/runs/52216461637),
plus the separate
[Android emulator workflow](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/actions/runs/52216461620).
The [tag build](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/actions/runs/52218039561)
verified the actual macOS, Windows and Linux installers and API 29/36 Android scenarios.
The local-signing handoff was followed by release-signature and payload verification and
publication. These are source, package and emulator results; physical-phone, authenticated
campus and original reporter acceptance are separate evidence.

| Outcome | Current acceptance and remaining work |
| --- | --- |
| M2 / #80 | Completed source ownership and lifecycle outcome, recorded in the [M2 exit evidence](docs/architecture/modularization-plan.md#m2-exit-evidence). Later source and publication have separate checks above. |
| M3 / #81 | Completed Main composition outcome with the [requirement-by-requirement receipt](docs/engineering/desktop-main-m3-exit.md). Current Main is 660 lines, with 20 direct / 35 effective / 170 transitive dependencies. |
| M4 / #82 | Completed Engine composition outcome and five-module laboratory feature boundary. See the [process ownership receipt](docs/architecture/engine-process-ownership.md); this does not establish all M5 Rust dependencies. |
| M1 / #79 | Open. The [registry](desktop/scripts/renderer-feature-registry.json) has 13 native feature definitions, of which 11 are lifecycle owners, and 23 legacy global/script owners. The 485-line `app.js` still owns login/logout progression, page/collapsible interaction, resource open/favorite transactions and settings coordination. Explicit entrypoints, injected capabilities and disposal must replace those feature globals and HTML-order dependencies. Existing locale, layout, focus and motion contracts remain required. |
| M5 / #83 | Open. The existing fixed scope has 327 production paths, 22 modules and 49 public entrypoints with no ownership errors; root Desktop test debt is zero. There are still 87 exact static-JS exceptions: 81 private-entrypoint cases and six also crossing undeclared directions. The 48 Android main/source/guide paths are outside this older fixed scope and have no module owner. Correcting that omission is separate from retiring all static exceptions and completing dynamic Renderer/Rust enforcement. |
| G4 / #84 | Open with the existing named membership deferral below. Transfer, tag immutability and exact-source release evidence do not qualify role-specific review or deployment paths. |

The M1/M5 counts above were read from this exact source. Architecture and repository-governance
checks pass within their implemented scopes; neither check interprets an unexamined path or
the map's `dependencyEnforcement: inventory-only` field as full enforcement. Browser globals
provided by the reviewed Preload bridge are capabilities to inject at bootstrap, not new feature
exports to place in the legacy allowlist. No exception or size budget was increased for this audit.

Authenticated GitHub CLI readback on 2026-12-28 confirms repository ID `1279507615`, an empty
Organization team list and one required approval with the same seven strict main checks.
Stale-review dismissal, linear history, conversation resolution and denial of force pushes and
deletions remain enabled. Administrator enforcement, code-owner review and last-push approval
remain disabled; the release Environment has no reviewers. Dependabot security updates are
enabled, while GitHub Secret Scanning and Push Protection remain disabled. The exact-tree
secret gate is a separate control. The active
[tag ruleset](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/rules/22269087)
covers `refs/tags/v*` with update, non-fast-forward and deletion restrictions and no bypass
actors. It has no creation restriction; role-specific tag creation and deployment paths
still require their own acceptance.

The [2026-09-26 membership deferral](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/84#issuecomment-5845269555)
belongs to `heeh02` and is revisited before role-specific Security/Release ownership and review
are activated. It does not complete all G4 controls. The separately authorized #406 administrator
merge is recorded in its [operation receipt](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/pull/406#issuecomment-8137815669);
it supplies neither an independent GitHub approval nor standing authority for later merges.

[#380](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/380) now has published product
evidence, but its issue-convergence handoff and the reported update-feedback repair
[#407](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/407) are separate work.
Original Windows sign-in, portal calendar and two-device reports must retain their own observed
results. The goal remains Active until the completion gate below is met, including final source,
settings, documentation, accepted deferrals and preservation of unmerged or uncertain work.

## Historical findings — 2026-12-27

At `main@bbe403eedbc131cb18abd4e9c092d068d4e775f9`, the Campus Browser meets the
[M2 ownership and lifecycle criteria](docs/architecture/modularization-plan.md#m2-exit-evidence)
for #80. M1/#79, M5/#83 and the overall goal #60 remain open. The M2 review covers this
source tree only. Release approval, live campus access and the newer browser changes in #394
require separate verification.

## Historical findings — 2026-12-12

At `main@2a8c16ced6f353005c2a12baa5d1257c365b3997`, #353 and #354 integrated the
reviewed change queue. #355 tightened browser session retirement. #356 consolidated workspace
presentation and #357 moved the category dialog into the feature host. The Renderer registry
still lists 23 legacy script owners. Use the [owner map](AGENTS.md#find-the-owner) and the
[handoff](docs/engineering/windows-wsl-handoff.md) to select a bounded next change.

#79, #80 and #83 track the remaining module boundaries. #84 requires actual governance
decisions. #127 and #177 need reporter evidence. #287 needs independent device and gateway
evidence. Keep these separate from the [published release record](docs/2.0-status.md).
Previous administrative exceptions confer no standing authority.

## Historical findings — 2026-11-07

Published stable [v2.0.6](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.0.6)
resolves to `541091d7422132a98e0eca534f58e80c4f0fe931`, also the `main` source read back on this date.
The [current status index](docs/2.0-status.md) records the exact tag, build and public receipt links.
The two downloaded receipts match their published metadata, including the four installer entries;
this is not a repeat installer/signature, native-platform or live-school acceptance.

The #289 certificate-owner repair and #292 reviewed Gateway policy/diagnostic changes are in
2.0.6. Open candidate PRs and local integration snapshots do not silently alter that release,
and this reconciliation does not merge or close their separate review/tracking records.
Windows/WSL remains the primary development host; the dated
[handoff](docs/engineering/windows-wsl-handoff.md) remains the operational entrypoint.

M1/M2/M5, G4, the original #127/#177 reporter acceptance and #287 session-policy investigation
remain separate work. Publication does not complete those gates or this Active goal. Historical
administrator exceptions remain scoped to their recorded operations; this readback grants no new
merge, release or settings authority.

## Historical findings — 2026-11-04 handoff and earlier

The 2026-11-04 [Windows/WSL handoff](docs/engineering/windows-wsl-handoff.md) is the current
development-host and task-queue entrypoint at that checkpoint. Stable `v2.0.5` resolved to
`e6dfca371ad5e910858832dea8dcd783a1fa020f`;
its four installers and two receipts were read back from release metadata. This handoff is not
a repeat installer/signature or live-school acceptance. Windows/WSL now owns primary development;
Mac work is macOS-specific changes, native validation and packaging. Findings below retain their
historical checkpoint details; in particular item 7's `v2.0.4` was latest at that earlier date.
M1/M2/M5, G4, reporter issues #127/#177 and the newer #282/#287 remain separate acceptance
work. #289 closes the bounded #273 defect after exact-head checks; it does not close M2/#80 or
enter the immutable stable installers. Live issue/PR state is linked from the handoff.
Moving hosts does not complete this goal.

1. PR #59 established the contributor, agent, documentation and machine-governance baseline on
   `main`; runtime modularization must now consume those boundaries rather than create alternatives.
2. Desktop Main's M3 composition outcome is accepted at the verified source checkpoint;
   see the [requirement-by-requirement receipt](docs/engineering/desktop-main-m3-exit.md).
   `desktop/lib/browser/session/campus-browser.js` and Renderer bootstrap/CSS remain
   concurrency hot spots. Rust process composition M4 is completed through
   #148/#82; its root is 498 lines and default production gates the five research modules
   specified in ADR-0034. The additional config/tunnel ownership ambiguity remains M5 work.
3. Legacy Renderer globals and HTML script order remain migration debt. The merged static policy
   and feature host enforce new boundaries, but `app.js` is not yet only a composition root.
4. Historical stable `v2.0.3` is published from `main@b57c394c73e0b07a0076e26f58e1666e29f00135`.
   Four platform installers, a build receipt and SHA-256
   manifest are uploaded. The repository-ID updater is shipped; the historical 2.0.1 bridge
   requirement is satisfied. Published packages, the installed Mac copy and development
   source have separate identities; post-tag source is not silently injected into a release.
   The post-tag crypto migration #146 closes #105 at `71dc05e` without rewriting release artifacts.
   Post-tag #149/#150 restore verified update opening and move update scheduling into its owner.
   #152 closes the reproduced unavailable-store memory-credential defect #151. #153/#155/#158/#159
   move Engine serving, termination, startup attempts and pending connection operations into their
   owners; #157 closes the reproduced retired-context error defect #156. #160 moves persistence
   read adaptation/feedback; #161 adds the independently tested Browser window owner.
   Later #184/#188/#189/#190/#191 narrow Main's policy, proxy-access, settings, readiness and
   resource transactions; #192-#195 move Browser navigation/route/popup/toolbar ownership;
   #179/#187/#196 move connection, Control Tower and notification presentation into native owners.
   #208 repairs the reproduced queued routing-follower race (#207); #209 moves routing activation
   into its Session owner. #210-#212 narrow credential access, Browser request-security dispatch
   and proxy-access composition. #213/#214 retire the new-tab and browser-data classic globals;
   #215 owns ordered ready startup and removes unused App composition exports.
   Later #219-#239 finish Main assembly, status, credential/locale/recovery/resource/admission/
   diagnostic/portal ownership and the zero-exception direct-entrypoint contract. Main is
   662 lines with 20 direct / 35 effective / 170 transitive dependencies; Browser was 1,122
   at that earlier checkpoint (now 751 source lines / 592 root-class lines),
   Renderer bootstrap 420 and Engine root 498. All M3 numerical stages and whole-root semantic/
   ownership/platform gates are satisfied. M2's full ownership target is not met.
   Static-JS private-edge inventory/cap is now 89; 24 legacy Renderer files remain.
   #162's reproduced window cleanup is merged; #178 fixes the reproduced calendar source query,
   but #177 still requires a sanitized reporter retest. #200 closes custom-Profile credential
   retirement failure #199; #198 closes #197's bounded Gateway locator/explicit TLS source scope.
   #202 closes #201's explicit standalone Gateway export scope, preserves rules-only defaults
   and has isolated routing evidence, not a real Gateway DNS or internet-access result.
   #205 removes the vulnerable Desktop build/download dependency chain while keeping Electron
   43.7.7 and older supported platforms. Its build tool is pinned to an explicitly reviewed
   prerelease (`electron-builder@27.0.0-alpha.9`), not silently represented as stable tooling.
   None of these post-tag changes is in 2.0.3. M1/M2/M5 and the original Windows report #127
   remain open. Exact-main CI `37174025703` passed on the verification commit after #239.
   An empty PR queue is not completion; merged post-tag source is not a released capability.
5. Repository Rulesets, CODEOWNERS, templates, Dependabot, release Environment and immutable Action
   policies are active. Two Organization owners are present. Protected `main` still requires one
   approval and seven strict checks; the maintainer authorized one-time administrator squash merges
   for the current convergence queue after its exact-head checks, without changing that protection.
   Team ownership and post-transfer security settings remain incomplete.
   Read-only API verification on 2026-10-03 confirms Dependabot security updates enabled,
   while GitHub Secret Scanning and Push Protection remain disabled. The independent
   exact-tree secret gate is active, not a substitute for those missing repository features.
   Security/Release team membership is explicitly deferred by heeh02 on 2026-09-26; revisit before
   enabling role-specific ownership/review/release qualification. No placeholder team or approval
   is invented, and existing protections remain unchanged.
6. The original repository transferred to `HKUSTGZ-OpenSource` on 2026-09-12 with explicit maintainer
   authorization. Organization default permission is now `read`. Repository ID, main, tags,
   releases/assets and PR heads/bases are preserved. Existing Organization Owner `HernanJiang`
   inherits admin alongside `heeh02`; no membership was created. Ownership transfer is complete,
   while team/reviewer and post-transfer governance convergence remain open. See the
   [migration receipt](docs/governance/2026-09-12-organization-transfer-receipt.md).
7. At the 2026-10-13 checkpoint, latest stable was `v2.0.4`, published from `50731a94664464d5910375f4f6832e8f069d3937`
   on 2026-10-09. The annotated tag, successful native build `37914773313`, four installer
   metadata digests and the downloaded build/checksum receipts were read back. This is not a new
   byte-level re-verification of the installers. The release receipt records ad-hoc, non-notarized
   macOS signing and unsigned Windows. #258's persistent network-recovery change is in that release;
   #261-#263 are later dependency/Action updates and are not in the immutable 2.0.4 assets.
   Browser #252/#254/#255/#256 complete bounded entry/tab/configuration/retirement outcomes,
   not full M2 acceptance. Seven issues (#60/#79/#80/#83/#84/#127/#177) remain open.
   See the [current checkpoint and remaining acceptance](docs/engineering/2026-10-13-convergence-checkpoint.md).

## Completion outcomes

### G0 — Restore repository truth

- `docs/README.md` defines the documentation map and authority order.
- Current status, roadmap, product definition, ADR index and 2.0.0 release notes agree with the
  published stable release.
- Tool-specific historical material such as `docs/superpowers/` is removed from the maintained
  tree; Git history remains the recovery record.
- Historical plans and audits are clearly non-authoritative.

### G1 — Establish contributor and agent contracts

- Root and scoped `AGENTS.md` files cover repository, GitHub, Desktop, Renderer, Rust and docs.
- `CONTRIBUTING.md`, root `SECURITY.md`, `CODE_OF_CONDUCT.md`, PR/Issue templates and CODEOWNERS
  exist and agree with the architecture.
- AI-assisted work records scope, evidence and accountable reviewer without storing raw prompts or
  secrets.
- One issue, one owner, one branch and one isolated worktree is the default concurrency model.

### G2 — Enforce file and module ownership

- A machine-readable module map identifies owned paths, public entrypoints, allowed dependencies,
  risk class and required validation.
- Repository checks reject missing governance files, forbidden generated/private paths and new
  tool-specific canonical-document directories.
- Tests mirror production domains; new root-level test debt is forbidden.
- Architecture budgets ratchet downward as hot spots are extracted; budgets are never raised to
  make unrelated feature work pass.

### G3 — Reduce concurrency hot spots

- Renderer stops adding global feature symbols and moves behind one explicit bootstrap/public API
  per feature.
- Campus Browser separates window, tab, navigation, routing, credential/MFA, download and workspace
  ownership.
- Desktop Main becomes a composition root rather than a lifecycle implementation hub.
- Rust Engine moves process orchestration out of `src/bin/ec-engine.rs`, narrows public visibility
  and keeps compatibility laboratories outside production paths.
- Every refactor wave preserves observable behavior and lands as a separately reviewable PR.

### G4 — Harden GitHub and migrate ownership

- The repository is transferred to the maintainer-selected GitHub Organization.
- Organization teams separate maintainers, Engine, Desktop/UI, Security and Release ownership.
- Main and `v*` tags are protected by Rulesets; release tags cannot be updated or deleted.
- Ordinary changes use squash merge and merged branches are deleted automatically.
- CODEOWNERS review and last-push approval are enabled after a second trusted reviewer exists.
- GitHub Actions require immutable full-SHA references and least privilege.
- Dependabot alerts/security updates and grouped npm, Cargo and Actions updates are enabled.
- A migration receipt verifies redirects/remotes, permissions, branch/tag rules, secrets,
  environments, Actions, releases and the installed update URL after transfer.

## Delivery sequence

1. Reconcile published release truth and capture the minimal transfer preflight.
2. Confirm the destination permission decision and bounded transfer authorization, then transfer
   the existing repository without renaming, recreating or republishing it.
3. Verify repository identity, redirects, releases, update discovery and effective protections.
4. In the Organization, converge governance through the existing PR and review existing module
   stacks in dependency order, rather than opening more speculative branches.
5. Complete Renderer, Browser, Desktop Main and Rust modularization in bounded waves.
6. Finish cross-platform, upgrade, security and governance acceptance; clean only proven redundant
   generated artifacts/worktrees after preserving unmerged work and shared dependencies.

This transfer-first sequence does not require M1–M5 completion, an empty PR queue, replacement of
the maintainer's running Mac app, or creation of every future team. Those are separate outcomes.
Missing independent reviewers still block ordinary protected merges, not repository transfer.
Execution correction: freeze new decomposition branches/PRs until the existing queue is reviewed;
allow at most two active code lanes, with one merge-ready PR per lane. Pending migration decisions
must not become a reason to accumulate speculative refactors or repeat unchanged full-suite runs.
The transfer procedure records this bounded convergence cycle; no additional parallel goal is needed.
See the [proposed transfer-first convergence plan](docs/governance/2026-09-10-transfer-first-plan.md)
for the current PR dependency lanes, minimum migration checks and bounded worktree cleanup rules.

## Pull-request boundaries

- Governance and documentation changes do not contain runtime behavior changes.
- Each modularization PR owns one domain and one independently reviewable outcome.
- GUI, protocol, persistence migration, CI and release changes are not combined in one PR.
- A PR records exact base/final SHA, owned paths, tests run, tests omitted, risks and rollback.
- Stacked PRs require an explicit dependency chain; otherwise every PR targets `main`.

## Goal completion gate

The goal is complete only when:

1. all G0–G4 outcomes are implemented or explicitly accepted as deferred with an owner and trigger;
2. the new GitHub owner, default branch, release tags, protections and latest Release are read back;
3. required CI passes on the exact final `main` commit;
4. module-boundary and repository-governance checks pass locally and in CI;
5. documentation has one current source of truth and no active statement points to a merged branch;
6. no secrets, generated packages, raw captures or vendor binaries entered the Git tree;
7. unresolved risks and organization-level settings are recorded in a final governance receipt.

## Historical progress receipt — 2026-09-04

This receipt describes the earlier plan. Current findings above supersede its destination and
release assumptions.

- G0 merged through PR #59: current release truth is aligned; obsolete tool-specific documents and
  completed product proposals are removed; original 2.0 vision documents are classified under
  `docs/archive/`.
- G1 merged through PR #59: six-level agent instructions, contribution/security/conduct policies,
  CODEOWNERS, templates and AI provenance are present.
- G2 baseline merged through PR #59: module inventory, repository-governance/link/Action-pin checks
  and CI wiring are present; target module dependency/public-entrypoint enforcement belongs to M1–M4.
- G3 planned but intentionally not mixed into this governance PR. Runtime modularization begins only
  after the governance baseline merges.
- G4 partially activated on the current personal repository: squash-only, branch auto-delete,
  Discussions, private vulnerability reporting, Dependabot security updates, full-SHA Action
  enforcement, labels, release Environment and tag immutability are active and read back.
- Organization transfer, team CODEOWNERS, release-tag creation restriction, protected release
  reviewers and administrator enforcement remain blocked on the destination Organization login and
  a second trusted reviewer.
- Windows/Profile upgrade repair merged through PR #75. Issue #76 records that the missing stable
  2.0 channel must be repaired with a verified 2.0.1 rather than republishing the known-buggy 2.0.0
  Windows artifact.
- PR #78 provides the repository-ID-based 2.0.1 transition patch so update discovery remains bound
  to the same public, enabled repository across owner transfer without trusting arbitrary redirects.

## Historical decision boundary — 2.0.3 source checkpoint

Stable remains immutable `v2.0.3@b57c394c73e0b07a0076e26f58e1666e29f00135`.
Development source at this checkpoint is
`main@52479ca69c721133df9280eea6b314610eb44210`; post-tag source fixes and owner extractions
do not silently alter that release or the installed application. An empty PR queue is not
goal completion. M3's source exit and M4/#82 and dependency backlog #105 are accepted;
Renderer, remaining Browser, full dependency enforcement, deferred
role-specific governance and the unreproduced Windows report remain separate acceptance work.

The maintainer-authorized administrator exception does not invent an independent approval or
change branch/tag protections. Exact-head required checks remain a merge gate. The #152
secret-scan platform-state anomaly was recovered with one job-only rerun on unchanged source,
not a fabricated status or a full platform-matrix retry. Native/synthetic evidence remains
distinct from a real-school canary. The total goal stays Active.

## Historical source-convergence receipt — 2026-09-24/25

The following describes the pre-2.0.3 checkpoint; current findings and the boundary above
supersede its stable-version and unpackaged-source statements.

The [2026-09-08 integration snapshot](docs/governance/2026-09-08-integration-readiness.md) is
historical. The 2.0.2 release lane #88/#95/#106/#107 is merged and published. Since that tag,
the Windows helper, external-download and pre-login classification repairs (#131/#126/#129),
Renderer/Browser ownership and fixture slices (#108–#120), compact connection layout (#133),
Integration Center export feedback (#134), governance receipts and queue policy (#89/#136), and
compatible Rust updates (#122–#124/#132/#135/#138) entered `main` in separately checked squash
merges. Some lacked an independent approval and used the maintainer-authorized one-time
administrator path; CI was not bypassed. The bot-authored #138 received an independent approval.
These source changes have not been packaged or released. They are progress toward M1/M2, not proof
that M1–M5 or G0–G4 are complete. #128/#137 were closed without merging to preserve older-platform
support. Neither local pass counts nor candidate source-size reductions make a post-tag change
part of stable 2.0.2.
The [2026-09-12 combination receipt](docs/governance/2026-09-12-combination-preflight.md) records
the exact four-lane tree and three-platform full-suite/native-fixture results. This closes source
combination testing for that tree, not independent review, distribution packaging or G0–G4.

The maintainer authorized the original-repository transfer and Organization default `read` on
2026-09-12; both are executed and read back. Continue ordinary PR review and M1–M5 inside the
Organization. That transfer authorization did not waive review or checks or authorize another
release. The later convergence authorization permits bounded administrator merges of the present
PR queue after exact-head checks; it does not change branch/tag protections or release authority.
Stable remains 2.0.2; installed-app replacement and real-school validation remain separate
operations. The migration receipt distinguishes completed identity checks from remaining
role-specific workflow, team and release governance work.

On 2026-09-24/25 the maintainer directed convergence of the reviewed PR queue and authorized
one-time administrator merges. #131, #126 and #129 are merged; #125 is closed by the download
repair. #127 stays open because its Windows reporter supplied no sanitized log or stable reproduction;
source/CI evidence cannot establish a successful real Gateway login. #89 is merged; #84 still
needs actual Security/Release team decisions and post-transfer settings
readback. The repository's live Secret Scanning and Push Protection read back as disabled on
2026-09-25; the historical transfer snapshot must not be used to claim they are enabled now.

## Historical progress receipt — 2026-09-07

- PR #104 merged and stable 2.0.1 published; Issue #97 closed. Required cloud checks were not
  spoofed and protections were unchanged; release provenance records the designated-host exception.
- The open PR queue is #88 (ProxyCommand), #89 (governance records), #95 (compatibility default).
  Former drafts #90–94/#96 were closed as deferred, not merged; their exact revisions remain in
  Issue #60. Dependency updates #98–103 are deferred in #105 with archived source refs.
- M1–M5 remain incomplete. Local combination evidence does not make those candidates part of
  main or stable 2.0.1. Keep structure and behavior changes independently reviewable.
- Repository ownership is still `heeh02`; G4 is not complete. The goal remains Active.
