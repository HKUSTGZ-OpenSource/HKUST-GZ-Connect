# Update notification ownership

- Status: Source contract for 2.2.2 preparation; not a published release receipt
- Owner: Desktop / platform maintainers
- Last verified: 2027-01-01 (source and synthetic preference/lifecycle regressions)
- Applies to: the update service, settings persistence and control-window update feature
- Scope: `desktop/lib/platform/update/update-check.js` and `desktop/renderer/features/update-notices/`

Main injects version, settings effects, the existing serialized context transaction,
the identity-checked update checker and OS opener. The existing update domain owns
the last verified notification, startup/recurring timers and throttle orchestration.
Main only binds `run`, `snapshot`, `open`, startup and `will-quit` disposal.

The fixed-ID checker and verified-link action retain their public entrypoints.
The renderer owns a nonmodal reminder and persistent Settings feedback. Settings
choices use the existing bounded `save` IPC and context-bound publication. There
is no new IPC channel, network endpoint, runtime dependency or automatic installer.

## Preserved behavior

- Source/dev startup schedules no automatic requests. Packaged startup checks after
  five seconds and then every 24 hours, using persisted `updateCheckedAt` throttling.
- `updateReminders` defaults to `true`. Turning it off prevents subsequent automatic
  requests and hides the reminder. An already issued bounded request may finish;
  the renderer uses the current preference before presenting it. Manual checks work
  while reminders are disabled.
- `skippedUpdateVersion` defaults to an empty string and suppresses only that exact
  release. A newer release can still appear. A manual check includes skipped releases.
  Dismissing with the close button defers that release until the next application session.
- Both choices are global preferences, preserved across account or school changes and
  unrelated settings saves. Existing documents without either field use compatible
  defaults. The existing private, atomic settings transaction and backup recovery apply.
- The reminder does not take focus, scroll the current page or open the browser. Its
  explicit **View update** action opens the verified GitHub release page, where the
  user chooses an installer. A failed preference save restores the current choice and
  displays feedback. Chinese and English labels use the existing localization owner.
- Manual checks bypass automatic-check throttling and reminder preferences. Network
  failure does not update the timestamp.
- Running application versions and `tag_name` determine ordering. Display names such
  as `2.2.0_final` are not semantic versions. Stable clients reject draft/prerelease
  results; existing prerelease-channel promotion remains in the single checker.
- Settings are read after the request, inside the existing context transaction, so
  intervening preference changes are retained. Failed persistence cannot publish success.
- No-update/failed replies preserve the last verified notification. Only the exact
  Main-issued release URL can reach the OS opener; no download or installation occurs.
- Start/stop scheduling is idempotent. Retired timer callbacks cannot run against a
  restarted schedule. `stopAutomatic` cancels timers, not an already issued bounded
  HTTP request or settings transaction. Existing context/shutdown authorities remain.

## Validation and rollback

Injected-clock tests cover timer generations, repeated teardown, packaged/dev startup,
24-hour throttle, opt-out, manual checks, read errors, current settings and transaction rollback.
Settings tests cover persistence, upgrade defaults, backup recovery, scoped publication
and skipped releases. The update UI fixture covers a narrow window, large effective
viewport zoom, localization, reduced motion, keyboard actions and focus preservation.
The real Main/Preload/Renderer release-link fixture uses synthetic network/OS effects.
Full Desktop and relevant Electron regressions remain required; native Windows/Linux
results and package gates are not inferred from macOS tests.

The shared global storage projection omits default preference fields. An ordinary
timestamp-only save remains readable by 2.2.1. Nondefault preferences add fields that
the published 2.2.1 reader rejects, causing its startup to exit with an error. Restoring
both defaults through the settings API removes the fields again. A general rollback
requires a complete, consistent profile
backup from before the upgrade, or a forward fix retaining the new reader; reverting
only source or the application binary is insufficient. See proposed
[ADR-0042](../adr/0042-update-reminder-persistence.md) and its historical-reader fixture.
There is no credential change, school routing change or replacement of published artifacts.
