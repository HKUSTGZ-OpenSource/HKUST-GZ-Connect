# Desktop interface comparison · 2026-12-27

| Field | Value |
| --- | --- |
| Status | Historical review evidence for #380 |
| Owner | Desktop maintainers |
| Last verified | 2026-12-27 |
| Applies to | Source snapshots `d298bec` and `209889e` in the [capture manifest](manifest.json) |

Each pair uses the same viewport, Chinese locale and synthetic data in Electron 43.8.1
on headless Linux. The connection panel shows the fixture's fixed example address.
No campus session, personal account or live website was used.

| View | Before | After |
| --- | --- | --- |
| Login | ![Previous login form](login-before.png) | ![Updated login form](login-after.png) |
| Connection | ![Previous connection panel](connection-before.png) | ![Updated connection panel](connection-after.png) |
| Campus Workspace | ![Previous workspace](workspace-before.png) | ![Updated workspace](workspace-after.png) |
| Control Tower | ![Previous Control Tower](controls-before.png) | ![Updated Control Tower with guide actions](controls-after.png) |
| Settings | ![Previous settings](settings-before.png) | ![Updated settings](settings-after.png) |
| Campus Browser | ![Previous browser toolbar](browser-before.png) | ![Updated browser toolbar](browser-after.png) |

The [control shell test](../../../../desktop/e2e/control-shell-layout.electron.js) captured the
empty login form at 440 × 540. The four signed-in views used the
[layout fixture](../../../../desktop/e2e/resource-manager-layout-preload.js) at 1024 × 576.
The [browser toolbar](../../../../desktop/renderer/campus-browser.html) received three
synthetic tabs and two bookmarks. Electron captured its 1024 × 112 toolbar region directly.
The PNG files retain the original pixels. The manifest records each source tree and file digest.
