# ADR-0042: Update reminder preferences in the existing settings transaction

- Status: Proposed for review in the 2.2.2 candidate; not release approval
- Owner: Desktop persistence and Release maintainers
- Last verified: 2027-01-01 (synthetic on-disk upgrade and historical-reader fixtures)
- Applies to: `global/settings.json`, the Profile Workspace settings transaction and #423

## Decision proposed

Persist `updateReminders` and `skippedUpdateVersion` as optional fields in the existing
global settings document. Missing fields read as `true` and an empty string. Keep
schema version 1, the current global path, context-bound IPC, private atomic writes,
receipt checks and redo transaction. The preferences belong to the application,
so account and school switches preserve them. There is no separate store or extension
mechanism: the current global, workspace and update-state documents have exact schemas.

The new reader accepts existing 2.2.1 documents without rewriting them during reads.
The shared `globalSettingsForStorage` projection omits each preference at its default
value. Settings transactions, migration targets and school-switch activation all use
that projection. A first successful automatic check may save `updateCheckedAt`, but
with default preferences its global settings document remains readable by 2.2.1.
Only a user's nondefault choice (disable reminders or skip a version) writes the
corresponding new field. Restoring both defaults through the existing settings API
removes both fields on the next atomic save. Network failure alone performs no write.

## Compatibility consequence requiring review

Nondefault preferences are an upgrade-compatible, downgrade-incompatible extension. The exact
`v2.2.1` reader from commit `16e4f695d4a7ba0ebe99626211ca7e0c11d16673` rejects
document containing either preference with `global settings has an invalid schema`. In that version,
`loadActiveProfileAccountAuthority` propagates the error through persistence startup;
Main displays the startup error and exits with code 1. Replacing only the application
binary with 2.2.1 while nondefault preferences remain stored is not a supported rollback.

For a general rollback, use a forward fix retaining the new reader or restoration of a
complete, consistent profile backup taken before the upgrade while the application
was closed, together with the compatible application. Do not delete settings, remove
individual fields, or restore one JSON file independently of transactions, account
bindings and workspace state. Such edits can invalidate the existing receipt and
recovery boundaries. Default-preference documents remain accepted by the old reader,
but that narrow result does not establish compatibility for other application changes.
A source revert alone does not restore arbitrary on-disk state.

## Evidence and limits

`test/unit/persistence/upgrades/update-reminders-upgrade.test.js` uses the real settings
store and an immutable copy of the published 2.2.1 reader, checked by SHA-256. It covers
old-document acceptance, no write during reads, atomic preference save, a fresh Node
process reading the persisted preferences, unchanged account identity, old-reader
rejection of nondefault preferences, timestamp-only save compatibility, and default
restoration that removes the added fields.
The historical reader is test data and is excluded from packaged production files.
This evidence does not establish a full native application downgrade or installer test.

The release review must accept this consequence and include it in the candidate's
upgrade/rollback notes before publication. UI and preference behavior remain described
by the [update owner contract](../architecture/update-notification-owner.md).
