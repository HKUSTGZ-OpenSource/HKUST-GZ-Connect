# Renderer M1 convergence contract

- Status: Proposed final source outcome; independent and native acceptance required
- Owner: Desktop and architecture maintainers
- Last verified: 2026-12-28 (source ownership and validation scope)
- Applies to: the commit containing this record, based on resource reconciliation commit
  `e2fbbf5d25ea29e8364c672786dcfd484090f93a`; not a published installation

## Ownership outcome

The control window, Browser Home and browser toolbar each load one native module bootstrap.
Their graph is declared by `desktop/scripts/renderer-feature-registry.json`: zero legacy global
exceptions, 28 native entries and three bootstraps. The feature host contains 25 real lifecycle
factories. Pure localization and workspace-model helpers, and the host itself, are dependency
entries rather than artificial lifecycle owners. These counts describe the source contract,
not completion of release verification.

`renderer/app.js` composes capabilities, public feature owners and their callbacks. It does not
keep connection/settings snapshots, apply locale, subscribe to status/telemetry, install
preference listeners, or implement resource actions and shell navigation. Each concern has a
bounded owner. Shared Card Board consumers import its public component entrypoint; its pure
model, rendering helpers and adapters remain private. Localization dictionaries retain their
existing locale/domain owners and duplicate/missing-key checks.

| Owner | Responsibility and retirement |
| --- | --- |
| `control-state` | Status, telemetry, full reads, translator, account/version/preference presentation and settings publication; exact subscriptions and listeners retire on disposal |
| `shell-navigation` | Page/section selection, focus and bounded settings-opening callback; old reads and callbacks cannot reopen a retired shell |
| `resource-actions` | Context-bound resource/group projections, open/favorite actions, reconciliation and delayed focus; all three dialogs use its publication authority |
| `control-tower`, `browser-new-tab-settings`, `proxy-auth-migration` | Their existing forms and pending controls; shared settings results publish only through the control-state capabilities |
| `account`, `usability` | Reconnect reuses account command admission; Escape clears search before leaving organization mode |

## Settings and full-read ordering

Each shared settings producer captures an opaque local ticket for the submitted fields before
calling Main. A later overlapping intent retires the older ticket; unrelated fields remain
parallel. Successful results project only the declared submitted fields and their explicit
derived fields. For example, a Control Tower reply cannot restore an old new-tab URL, and a
new-tab reply cannot restore an old port. This authority never replaces Main persistence,
changes IPC payloads or introduces a wire generation key.

Full reads capture their starting sequence, visible context revisions and settings revision.
A newer full read, a changed known context, owner retirement or the caller's own predicate can
reject an old reply. Returning to the same visible value after another context does not revive
the old generation. Commits that occurred after a read began remain overlaid field by field;
pending drafts remain owned by their form. Old completion/finally handlers cannot release the
controls of a replacement request.

A legitimate new full read can establish the initial context or accept a new school, account
label or login state. This is distinct from mutation reconciliation, whose full DTO must match
the context in which the mutation began. The full-state resource capability preserves a
newer favorite publication by reconciling its directory; it does not re-adopt an old context.
Valid context replacement publishes one new resource projection and retires all previous
add-website, category and favorite dialogs.

The accepted locale is applied before resource projection so card and workspace labels use
the same translator immediately. Newer same-context status values remain authoritative over
an earlier full read. A legitimate new context uses its own full locale. Update results from
full reads and status pushes go through the explicit `onUpdate` capability; retired reads or
callbacks cannot publish them.

Production Preload returns an idempotent unsubscribe for both existing status and telemetry
capabilities. Each removes only its own listener, suppresses retained late callbacks and
forwards the existing DTO without exposing Electron events. No capability name or channel is
added, and no credential, disk, network or Engine authority moves into Renderer.

## Acceptance and limits

The source candidate must pass the existing seven local gates at its exact committed tree:
Node tests, architecture, governance, install scripts, syntax, secrets and dependency audit.
Independent review must inspect the actual new tree and its raw receipts. Historical review
or a recovered design is not evidence that rebuilt source passed. Existing test callbacks and
assertions are retained; source-location contracts move to the new owner without dropping the
underlying behavioral requirement.

The native ASAR fixture keeps its earlier checks and exercises the actual mounted control
window: a valid username/full-read change closes all three old-context dialogs; held state and
language-save completions, status and telemetry remain inert after pagehide. Unit tests also
compose the real settings producers and resource owner to cover completion ordering. These
are complementary checks, not substitutes for one another.

Native layout, both locales, narrow/standard/wide widths, keyboard/focus, reduced motion,
Browser behavior, unchanged performance budgets and package verification remain required on
the supported platforms. An unavailable graphical environment is recorded as unverified,
not PASS. Source review, merged source, a successful native/package run and a published release
are separate milestones. This document authorizes none of the latter actions and does not
close M1 or a user issue merely because the legacy exception count reached zero.
