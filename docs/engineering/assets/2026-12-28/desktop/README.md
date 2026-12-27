# Campus Workspace interaction review · 2026-12-28

| Field | Value |
| --- | --- |
| Status | Historical desktop validation for #398 |
| Owner | Desktop maintainers |
| Last verified | 2026-12-28 Asia/Shanghai |
| Applies to | Before `ba90f93`, after `8228a5c`. The [manifest](manifest.json) records the full source and tree hashes. The baseline and integration base `63eae92` have identical desktop trees. |

## Screenshots

These are unedited Electron captures of the application. Each pair uses the same locale,
viewport and offline fixture. The [layout preload](../../../../../desktop/e2e/resource-manager-layout-preload.js)
ran with the bundled service catalog in disposable profiles with non-file requests blocked.
The temporary screenshot fixture used documentation addresses `203.0.113.45`,
`198.51.100.40` and `192.0.2.21`. No campus login or personal browser session was used.

| Surface | Before | After |
| --- | --- | --- |
| Login | ![Login field focus](login-before.png) | ![Focused login field](login-after.png) |
| Connection | ![Connected state](connection-before.png) | ![Connection status and detail hierarchy](connection-after.png) |
| Campus Workspace | ![Workspace at 1024 by 576](workspace-before.png) | ![Compact workspace at 1024 by 576](workspace-after.png) |
| Scrolled workspace | ![Workspace after scrolling 311 pixels](anchored-before.png) | ![Workspace navigation over the scrolling service catalog](anchored-after.png) |
| Personal workspace | ![Personal workspace](personal-before.png) | ![Personal workspace and edit controls](personal-after.png) |
| Control Tower | ![Pending changes](controls-before.png) | ![Pending actions over the Control Tower](controls-after.png) |
| Network integration | ![Expanded integration guide](integration-before.png) | ![Expanded English integration guide](integration-after.png) |
| Routing rules | ![Routing rule form](rules-before.png) | ![Routing dialog and opaque form](rules-after.png) |
| Settings | ![Settings overview](settings-before.png) | ![Settings with navigation marker](settings-after.png) |
| Notifications | ![Notification drawer](notifications-before.png) | ![Drawer with a frosted header and solid reading surface](notifications-after.png) |
| Campus Browser | ![Address and bookmark bars](browser-before.png) | ![Browser controls within the same 112-pixel height](browser-after.png) |
| Reduced transparency | ![Control Tower with reduced transparency](opaque-before.png) | ![Opaque controls with pending changes](opaque-after.png) |

The compact workspace keeps its full scrolling height. From 980 × 640 CSS pixels the
navigation stays visible above the scrolling catalog, except during board editing.
The summed area of visible backdrop rectangles at 1024 × 576 changed from
11.3% to 1.7% of the viewport.
At 1040 × 740, scrolled 311 pixels, the same measure rose from 0.2% to 9.6% because the
navigation now overlaps the rows. This measure adds overlapping rectangles twice
and cannot estimate GPU time or texture memory.

## Keyboard and preferences

- The [navigation checks](../../../../../desktop/e2e/workspace-search-focus.electron.js)
  cover keyboard landing, same-page editor focus, passive updates, mouse clicks behind
  Notifications, and navigation to a recovery action. The [notification owner tests](../../../../../desktop/test/unit/renderer/notifications-feature.test.js)
  check previously inert content, quick reopen, cancellation, focus return and disposal.
- The [layout fixture](../../../../../desktop/e2e/resource-manager-layout.electron.js)
  rejects geometry reads on hidden routing stacks. It checks that the existing single
  column returns to two columns when the panel becomes visible at 440 CSS pixels.
- The [shell checks](../../../../../desktop/e2e/control-shell-layout.electron.js)
  cover the drawer and reduced motion. In a separate offline capture pass,
  108 captures across Chinese and English passed the horizontal overflow
  checks. All sampled browser toolbars retained their 112-pixel height. Simulated
  reduced transparency, higher contrast and forced colors removed backdrop filters
  from the sampled workspace and pending-action states.
- Across both languages, 500 keyboard observations checked focus-center visibility,
  current-page semantics and expected destinations. Chromium accessibility trees
  exposed a name for each of 1,948 sampled control occurrences across 78 states.
  The computed-color review found no text below 4.5 to 1 for normal text or 3 to 1 for
  large text among 4,198 resolved samples. It excluded 40 samples whose background
  could not be resolved. These checks cover simulated preferences and geometric focus
  visibility. They do not establish screen-reader or live-campus compatibility.

## Same-host measurements

Eight fresh Electron processes ran sequentially in order **A B B A B A A B**, from
03:43:42 to 03:47:45 Asia/Shanghai, with A the baseline and B the updated renderer.
[Run records](measurements.json) include the initial state, process settings, host load
and individual trial results. Linux x64 used Electron 43.8.1, headless Ozone, device
scale 1 and disabled GPU acceleration. The measurements apply to this renderer workload.
They cannot represent native macOS, Windows, GPU acceleration or network performance.

The isolated runner used the test-only flags recorded in the run data, including
`--no-sandbox`. Production launch settings remain unchanged. Each process loaded a visible 1040 × 740 Chinese workspace with 12 app rows, 6 service
rows and normal motion and transparency. It performed 100 actions in each group, one
per animation frame, and verified every resulting state.

1. Alternate between Control Tower and Campus Workspace.
2. Alternate between the teaching and all-app filters.
3. Scroll from 0 to 638 pixels and back twice.
4. Enter `h`, `hp`, `hpc`, `hpc2`, then clear, repeated 20 times.

Values below show the median of four trials and the full range in parentheses.
For handler and frame columns each trial contributes its own nearest-rank p95.
Handler time includes synchronous dispatch. The animation frame interval also reflects
intervening rendering and host scheduling. Renderer CPU is cumulative across threads
for 100 actions. The working set is sampled at the end of each group.

| 100 actions | Version | Handler p95, ms | Frame p95, ms | Renderer CPU, ms | Working set, MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| Switch | Before | 1.5 (1.5–1.6) | 20.6 (18.2–22.1) | 1650 (1550–1820) | 226.9 (206.5–230.1) |
| Switch | After | 1.4 (1.3–1.9) | 16.9 (16.9–20.4) | 1495 (1430–1990) | 229.3 (211.5–230.3) |
| Filter | Before | 1.5 (1–2.5) | 17.5 (16.8–18.2) | 855 (690–1050) | 227.4 (209–230.8) |
| Filter | After | 1.2 (1.2–2.5) | 17.2 (16.8–17.9) | 895 (680–920) | 229.8 (212.4–230.4) |
| Scroll | Before | 0.3 (0.3–0.5) | 17.1 (16.8–19.3) | 255 (170–370) | 225.3 (209.4–226.5) |
| Scroll | After | 0.4 (0.3–0.4) | 16.9 (16.8–16.9) | 285 (220–350) | 231 (213.1–231.5) |
| Search | Before | 4 (3.4–4.5) | 17.9 (17–18.6) | 1160 (950–1370) | 226.8 (207.7–227.7) |
| Search | After | 1.3 (1.1–1.5) | 17.2 (16.8–19.6) | 1185 (990–1350) | 231.1 (211.8–233.8) |

Search dispatch fell from 4.0 to 1.3 ms at p95. Clearing a query restores a zero
scroll offset while the short results are still visible. A nonzero offset waits for
the full catalog to return. Both paths retained the tested offsets of 0, 160, 0 and
70 pixels. Search still used 140 layout passes per trial against 120 before, with
median total layout time of 86.3 versus 90.1 ms.

The other costs remain visible. Median CPU over 100 actions rose by 40 ms for filters,
30 ms for scrolling and 25 ms for search, while page switches used 155 ms less. The
median working set rose by 2.4–5.7 MiB across the four groups. CPU and frame interval
ranges overlap. These four trials per revision cannot establish a general speedup
or a memory leak. Across all interaction groups Chromium reported six long tasks
for the baseline and five for the revision.

Every trial included two six-second windows in the workspace and one on the connected
page. Fixture request counters stayed unchanged and no animation was running at any
window endpoint. Median CPU in the second workspace window was 10 ms before and 20 ms
after. The connected page used 70 and 65 ms respectively.

## Earlier prototype and layer diagnostics

An unpublished prototype (`c646ffd`) showed a slower page switch in a
[separate eight-run comparison](diagnostics.json). Its median frame p95 grew
from 19.5 to 21.4 ms, renderer CPU from 1,710 to 1,935 ms and the working set from 217.0 to 230.7 MiB. A separate Chromium
layer inspection about 45 ms after returning to the workspace found 12 drawing layers
while the selected tab and side marker were scaling. The revised marker animates its
fill within a three-pixel strip and the tab moves on press. The same inspection found
7 drawing layers on return and 7 after settling. In the prototype, disabling only
the tab animation left 12 layers, disabling only the marker left 9, and disabling
both left 7. Layer counts alone cannot attribute all CPU or memory differences to
these animations.
