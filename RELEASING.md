# 发布流程 / Release Process

- Status: Current procedure; historical release evidence remains separately dated
- Owner: project maintainers
- Last verified: 2026-12-28 (source and offline checks of tag creation and both Android signing paths)
- Applies to: current source build procedures; release authorization remains per operation

本文档记录 HKUST(GZ) Connect 的发布流程。仓库保留 GitHub Actions 发布工作流；
已发布的 2.0.1 与 2.0.2 使用维护者授权的指定主机构建和验收。不要把工作流配置
视为某次发布实际运行过云端构建的证据；以该版本的构建收据为准。

[中文](#中文) · [English](#english)

## 2.0.1 指定主机构建 / designated-host build

2.0.2 同样采用指定主机构建，四个平台安装包已发布。该事实不构成后续版本的自动
发布授权或管理员合并豁免；详见 [2.0 状态](docs/2.0-status.md)。
Stable 2.0.2 also used authorized designated-host builds. Consult its build receipt for the exact
source and signing evidence; this is not a standing release or administrator-merge exception.

维护者于 2026-09-07 指定：Windows/Linux 验收和打包只在 5070 运行，macOS 只在 Mac 构建并校验安装包。此版本使用同一源码提交的手动构建收据和 SHA-256 清单，不把本地结果冒充 GitHub Actions 检查，也不改变 main 分支保护。

Windows 新增 `npm run build:windows-private-file`，需要 Windows x64 Visual C++ 或 GCC 编译器。`npm run test:windows` 和 `npm run dist:win` 自动先构建此组件。直接调用 electron-builder 也必须先构建；包校验拒绝缺失组件的 Windows 包。C 源码位于 `desktop/lib/platform/storage/native/`，不进入 app.asar。

For 2.0.1, the maintainer designated 5070 for Windows/Linux tests and packaging and a Mac for macOS builds and package verification only. Record one source commit, native package verification, actual signing state and artifact hashes. Local receipts do not impersonate required Actions checks or alter branch protection. Build the Windows private-file helper before invoking electron-builder directly.


---

# 中文

## 前置要求

- Rust：由 `independent/rust-toolchain.toml` 固定（当前 1.97.1），rustup 自动安装。
- Node.js 24（CI 使用版本）和 `cd desktop && npm ci`。
- 本机 macOS 打包需要 macOS 和 Xcode 命令行工具（`codesign`）。
- 发布需要仓库的推送和 tag 权限。

## 本地构建与安装

```bash
bash desktop/scripts/build-engine.sh   # 编译 Rust 引擎，放进 desktop/engine/
bash desktop/scripts/rebuild-mac.sh    # macOS：打包、校验并安装到 /Applications
```

`build-engine.sh` 在 `independent/` 下以 `--no-default-features` 构建 `ec-engine`、
`ec-proxy-command` 和 `ec-gateway-probe`，把三个程序按平台/架构暂存到 `desktop/engine/`，
再由 `stage-reviewed-profile-configs.js` 暂存已审核的学校配置。打包时 electron-builder 通过 `extraResources`
把 `desktop/engine/` 放进应用包。

`rebuild-mac.sh` 依次完成：构建引擎 → `electron-builder --mac dir --arm64`
（`CSC_IDENTITY_AUTO_DISCOVERY=false`，由仓库 `mac.sign` 选择本机签名）→
`node build/verify-package.js` 校验包内容 → `codesign --verify` →
原子替换 `/Applications/hkustgzconnect.app`（全机只保留一份）。
用户数据和已保存密码不受影响。`afterPack` 先检查原生程序和学校配置。写入 ASAR 完整性摘要后，
`mac.sign` 才对最终应用签名。校验器执行 `codesign --verify --deep --strict`，再读取签名类别。
本机与临时签名不提交公证。本机优先选择 Developer ID，其次 Apple Development，
没有可用身份时才回退为 ad-hoc；只有 ad-hoc 构建通常需要首次右键 →“打开”。

## 测试

在已提交且工作区干净的候选版本上运行检查。语法门禁逐一检查所有入口，
包括 `lib/browser/session/campus-browser.js`。Windows 原生用 `npm run test:windows`，
并按[交接指南](docs/engineering/windows-wsl-handoff.md)逐条核对退出码。


主要开发迁到 Windows + WSL，Mac 保留 macOS 小改动、原生回归与封包；按
[交接指南](docs/engineering/windows-wsl-handoff.md) 分开工作目录和验证记录。
维护者主导的 AI 开发采用“本地先验、集中推送”：先在对应平台完成相关单元测试、Electron
回归和精确提交检查，再集中推送已验证的改动。不要靠反复推送、手动触发或重跑 Actions
来调试。发布仍需单独授权；保留必要的平台构建和包验证，不为节省分钟数绕过必需检查、
停用工作流或修改保护规则。Mac 通过不代表 Windows/Linux 已验证，遗漏项必须明确记录。

```bash
cd desktop
npm test                          # node --test 单元测试
npm run test:renderer-layout      # Electron 界面布局 e2e 测试
npm run audit:ci                  # npm audit；仅网络故障时用 OSV 精确锁文件兜底
npm run check:architecture
npm run check:governance
npm run check:install-scripts
npm run check:syntax -- --tree HEAD
npm run check:secrets -- --tree HEAD

cd ../independent
cargo fmt --all -- --check
cargo clippy --locked --all-targets --no-default-features -- -D warnings
cargo test --locked --no-default-features
cargo clippy --locked --all-targets --no-default-features --features compatibility-lab -- -D warnings
cargo test --locked --no-default-features --features compatibility-lab
cargo clippy --locked --all-targets --no-default-features \
  --features engine-lifecycle-fixture -- -D warnings
cargo test --locked --no-default-features \
  --features engine-lifecycle-fixture --test engine_success_lifecycle
```

最后一项串行运行100轮真实`ec-engine`的non-routing post-Transport生命周期soak；它不连接
Gateway、DNS或校园目标，也不能替代真实环境canary。

production命令与`.github/workflows/build.yml`一致；test feature检查与普通
`.github/workflows/ci.yml`一致。

`audit:ci`优先使用npm官方审计结果。只有npm未返回结构化报告（例如审计接口超时）时，
才会把`package-lock.json`中的全部精确npm包版本提交给OSV批量查询；OSV兜底对任何已知
漏洞都失败，而不是只拦截high/critical。两个服务都不可用时同样失败关闭。

## 版本号

- 版本号只出现在 `desktop/package.json` 和 `desktop/package-lock.json` 中，
  两处必须同步修改。
- CI 的 “Verify release version” 步骤强制要求 tag `vX.Y.Z` 与
  `desktop/package.json` 的 `version` 完全一致，不一致则构建失败。

## 分支与标签流程

1. 在功能分支（或 worktree）上开发，合并到 `main`。
2. 在本仓库 `release/*` 分支上准备版本号和发布说明，以
   `release: prepare hkustgzconnect X.Y.Z` 提交并向 `main` 发起 PR。
   CI 以只读权限调用 `native-installers.yml`，验收两份 DMG、Windows 安装程序和
   AppImage。该调用不传递签名凭据，不创建标签。Android 另行构建并用临时签名副本测试。
   在合并前核对三平台 `Verify installer source` 中的 PR 基线、分支头、合成提交和树。
   合并后核对 `git rev-parse 'origin/main^{tree}'` 与受测树完全一致。若树发生变化，
   须在新源码上重新验收安装包。保留合并前后的提交 ID，squash 后 ID 会改变。
3. 等待当前 `main` 提交通过全部七项必需检查和 `android-emulator`。主线推送触发的
   兼容性检查只有离线测试。若 Android 路径未变化，可在相同主线提交手动运行
   `android.yml`。逐项核实原生安装包和模拟器验收。默认使用本地 Android 签名；只有选择
   `signing_mode=environment` 自动发行时，才需在 `release` 环境配置下述签名材料。
4. 在 Actions 的 `release tag` 工作流选择 `main`，输入不含 v 的版本号和完整的 40 位主线提交
   SHA。默认 `verify` 仅读取。只有在获得该版本发布授权后才选择 `create`。它会重新核对
   版本、主线、工作流、检查来源和现有 Release，创建不可变附注标签，再显式触发该标签的
   `build.yml`。工作流令牌创建的标签不会自动触发另一次构建。
5. 如果创建标签后调度结果不明，先在 Actions 核对该标签及提交的现有构建。只有在确认没有
   匹配运行时才选择 `resume`。该模式要求同一附注标签仍指向已审核的主线提交。不得重打标签、
   覆盖已有 Release 或重复提交已受理的构建。
6. `signing_mode` 默认为 `local`，随标签调度传入 `build.yml`。该模式完成构建和交接后停止，
   不创建 Release；随后按下节在本地签名并手工发布。`environment` 明确选择现有环境签名和
   自动发布路径。直接推送版本标签也默认进入本地签名交接。

## CI 构建产物

推送 `v*` 标签会触发 `.github/workflows/build.yml`，也可以通过 Actions 手动触发。
手动选择普通分支时仅作无生产凭据的构建和验收。只有本仓库版本标签上明确选择
`signing_mode=environment` 时，才会向桌面构建传入已配置的签名凭据。`local` 模式不传递
签名凭据。发布时从标签重建全部安装物，不复用 PR 的二进制文件。

- **macOS 作业**：分别编译arm64和x64原生程序。每次只向`desktop/engine/`暂存
  当前架构的Engine/helper，再分别运行`electron-builder --mac dmg --arm64`和
  `electron-builder --mac dmg --x64`（每个架构最多重试3次）；最后用
  `build/verify-package.js`校验两个app包的内容和引擎架构。还要只读挂载两个最终DMG，
  校验镜像内的应用，再用 `ditto` 将每个应用复制到独立临时目录。只有正常卸载镜像后，
  才会复核安装副本的架构、资源和签名，并在 Apple Silicon 上原生启动 arm64 版本，
  通过 Rosetta 启动 x64 版本。发布 PR 先用 `--mac dir` 生成最终应用，
  由项目的 `mac-signing-config.js` 以 `-` 做 ad hoc 签名，再通过 `--prepackaged`
  将同一应用制作成 DMG。镜像内和卸载镜像后的安装副本都必须通过严格验签，
  并在 PR 上确认签名为 ad hoc。
- **Windows 作业**：编译引擎后运行 `npm run dist:win`，生成 x64 NSIS
  安装程序。校验并启动解包应用后，在一次性GitHub托管环境中静默安装到独占临时目录，
  校验并启动已安装的应用，随后卸载。
- **Linux 作业**：编译x64原生程序、生成AppImage、校验解包资源并通过Xvfb启动smoke。
  最终AppImage必须通过FUSE挂载、资源校验和挂载目录内的AppRun启动测试。缺少FUSE时构建失败。
- 上传前，四个安装包都要用 `build/verify-package.js` 确认外置的 `network-integration.md`
  与源码逐字节一致，并在日志中记录安装包和指南的SHA-256。
- **Android 预览版**会在单独的可复用工作流中构建通用 APK（arm64-v8a 和 x86_64），
  用独立临时签名副本做模拟器验收。普通分支构建不会使用生产签名。模拟器结果不能代替真机
  或校园实网验收。
- 两种发行路径都要求三个桌面作业与 Android 验收全部成功。`local` 模式的只读交接作业再次
  核对精确主线、七项必需检查、Android、不可变附注标签和已有 Release，再验证同一运行的
  四个桌面包与已测试 unsigned APK，保存 `release-local-handoff` 收据。它明确记录
  `awaiting_local_signature` 和 `published=false`，构建成功不表示版本已发布。
- `environment` 模式的独立签名作业使用 `release` 环境的 `ANDROID_KEYSTORE_BASE64` 和
  `ANDROID_KEYSTORE_PASSWORD`，核对仓库中的 `android/release-cert.sha256`、签名与 APK
  内容。缺少密钥或验证失败会阻止发布。
  发布作业复核签名 APK 的 SHA-256，仅附加两个 DMG、一个 EXE、一个 AppImage 和一个
  `hkustgzconnect-X.Y.Z-android.apk`。未签名 APK、测试包和验收材料不进入 Release。

### 本地签名与手工发行

此路径把签名材料留在维护者本机，不需要添加 GitHub signing secrets。

1. 等待标签的整个 `build` 运行成功。下载该运行的 `hkustgzconnect-mac`、
   `hkustgzconnect-win`、`hkustgzconnect-linux`、`android-unsigned` 和
   `release-local-handoff`，保持安装包位于 `download/<artifact-name>/`，收据位于 `handoff/`。
2. 核对 `RELEASE_HANDOFF.json` 的仓库、版本、commit、tree、tag object、运行 ID 和 attempt
   与 GitHub 记录一致。在该 commit 的干净源码副本中操作，保持 main 和标签目标不变。
   对照收据校验全部五个输入文件的 SHA-256；Linux 可在 `download/` 中运行
   `sha256sum -c ../handoff/SHA256SUMS.txt`，macOS 使用
   `shasum -a 256 -c ../handoff/SHA256SUMS.txt`。有差异时停止，不替换为旧运行或 PR 的产物。
3. 在配置好 Android SDK 36 构建工具的本机，用受保护的本地进程把既有签名材料提供给
   `ANDROID_KEYSTORE_BASE64` 和 `ANDROID_KEYSTORE_PASSWORD`，再运行
   `python3 android/tools/sign.py PATH_TO_VERIFIED_UNSIGNED_APK NEW_EMPTY_SIGNED_DIRECTORY`。
   签名器核对固定证书 pin、v2/v3 签名及签名前后逐项 payload；它不接受模拟器测试签名。
   签名材料不进入命令参数、日志、构建 artifact 或仓库。
4. 对生成的 `hkustgzconnect-X.Y.Z-android.apk` 再运行
   `python3 android/tools/verify.py PATH_TO_SIGNED_APK --release`，记录文件 SHA-256 和证书
   摘要。四个桌面文件应继续匹配交接收据；Android 的输入摘要与最终签名摘要分别记录。
5. 在已登录的 GitHub Release 页面选择已有的同一标签。先确认 main、标签和检查仍匹配，
   且没有同名 Release 或草稿，然后使用该标签中的双语发布说明，只上传两份 DMG、EXE、
   AppImage 和已验证签名的 APK。发布后回读五个文件名、大小、摘要、正文和实际签名状态。
   完成本地签名或上传附件本身都不等于正式发布完成。

非默认`engine-lifecycle-fixture` feature只用于测试。发布构建显式使用
`--no-default-features`；若误把feature构建的Engine暂存进应用，包验证器会通过固定
`HKUSTGZ_TEST_ONLY_ENGINE_LIFECYCLE_V1` marker拒绝它。

## 签名与公证

- **macOS**：选择 `environment` 且仓库 secrets 配置了 `MAC_CSC_LINK` / `MAC_CSC_KEY_PASSWORD` /
  `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` 时，CI 使用
  Developer ID 签名并公证；缺少这些 secrets 时显式回退为
  `CSC_IDENTITY_AUTO_DISCOVERY=false` 的 ad-hoc 签名，用户需按 README
  “安装”一节右键 → “打开”。
- **Windows**：选择 `environment` 且配置了 `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` 时签名；
  否则安装程序未签名，可能触发 SmartScreen。
- 本地 `rebuild-mac.sh` 使用上述仓库签名身份选择，并记录实际签名类别。

## 发布说明

发布前在 `RELEASE_NOTES_X.Y.Z.md` 准备完整中英正文，使用绝对链接。
发布作业从同一标签提交检出并校验版本、双语章节和链接，首次公开时即附上该正文。
公开后回读标签指向、正文、五项资产名称与摘要，核实实际签名和公证结果。
如需补充签名信息，先核对构建回执，再更新公开说明。

---

# English

## Prerequisites

- Rust: pinned by `independent/rust-toolchain.toml` (currently 1.97.1);
  rustup installs it automatically.
- Node.js 24 (the CI version) and `cd desktop && npm ci`.
- Local macOS packaging requires macOS with Xcode command line tools
  (`codesign`).
- Releasing requires push and tag permissions on the repository.

## Local build and install

```bash
bash desktop/scripts/build-engine.sh   # build the Rust engine into desktop/engine/
bash desktop/scripts/rebuild-mac.sh    # macOS: package, verify, install to /Applications
```

`build-engine.sh` builds `ec-engine`, `ec-proxy-command` and `ec-gateway-probe` with
`--no-default-features` in `independent/`, stages the platform/architecture binaries in
`desktop/engine/`, and stages reviewed school configurations through
`stage-reviewed-profile-configs.js`. electron-builder bundles `desktop/engine/`
via `extraResources`.

`rebuild-mac.sh` builds the engine, packages with
`electron-builder --mac dir --arm64` (`CSC_IDENTITY_AUTO_DISCOVERY=false`,
with repository-owned `mac.sign` signing), verifies the package with `node build/verify-package.js`,
runs `codesign --verify`, and atomically swaps
`/Applications/hkustgzconnect.app` so exactly one copy exists on disk. User
data and saved passwords are untouched. `afterPack` checks native binaries and school profiles.
The local `mac.sign` hook signs the finished app after the ASAR integrity digest is embedded.
The verifier runs `codesign --verify --deep --strict` before reporting the signature type.
Local and ad-hoc signing do not submit builds for notarization. Local builds prefer Developer ID,
then Apple Development, and fall back to ad-hoc only when no suitable local identity exists. Only the ad-hoc fallback
normally requires the first right-click → **Open** flow.

## Tests

Run the checks on the clean, committed candidate. The syntax gate checks each entry point,
including `lib/browser/session/campus-browser.js`. On native Windows use `npm run test:windows`
and check each exit code as shown in the [handoff](docs/engineering/windows-wsl-handoff.md).


Primary development runs on Windows plus WSL; the Mac handles macOS-specific changes, native
regressions and packaging. Follow the [handoff](docs/engineering/windows-wsl-handoff.md) for separate
checkouts and evidence. Maintainer-directed AI iterations are local-first: run relevant unit tests,
Electron regressions and exact-commit gates on the applicable platform before batching validated
remote changes. Do not debug through
repeated pushes, workflow dispatches or reruns. Release requires separate authorization; retain
necessary platform builds and package verification. Saving minutes never authorizes bypassing
required checks, disabling workflows or changing protections. Record Windows/Linux validation
gaps explicitly; passing on macOS does not qualify other platforms.

```bash
cd desktop
npm test                          # node --test unit tests
npm run test:renderer-layout      # Electron renderer layout e2e test
npm run audit:ci                  # npm audit; exact-lock OSV fallback only on network failure
npm run check:architecture
npm run check:governance
npm run check:install-scripts
npm run check:syntax -- --tree HEAD
npm run check:secrets -- --tree HEAD

cd ../independent
cargo fmt --all -- --check
cargo clippy --locked --all-targets --no-default-features -- -D warnings
cargo test --locked --no-default-features
cargo clippy --locked --all-targets --no-default-features --features compatibility-lab -- -D warnings
cargo test --locked --no-default-features --features compatibility-lab
cargo clippy --locked --all-targets --no-default-features \
  --features engine-lifecycle-fixture -- -D warnings
cargo test --locked --no-default-features \
  --features engine-lifecycle-fixture --test engine_success_lifecycle
```

The final command serially runs 100 rounds of the real `ec-engine` with the
non-routing post-Transport lifecycle fixture. It contacts no Gateway, DNS, or
campus target and cannot replace a real-environment canary.

The production commands match `.github/workflows/build.yml`; the test-feature
checks match the ordinary `.github/workflows/ci.yml` gate.

`audit:ci` prefers npm's structured advisory report. Only when npm returns no
report (for example, an audit-endpoint timeout) does it query OSV with every
exact npm package version in `package-lock.json`; that fallback fails on any
known vulnerability, not only high/critical findings. If both services are
unavailable, the gate fails closed.

## Version numbers

- The version lives only in `desktop/package.json` and
  `desktop/package-lock.json`; bump both together.
- CI's "Verify release version" step requires the tag `vX.Y.Z` to equal
  `desktop/package.json`'s `version`; a mismatch fails the build.

## Branch and tag flow

1. Develop on a feature branch (or worktree), merge into `main`.
2. Prepare the version and release notes on a `release/*` branch in this repository.
   Use `release: prepare hkustgzconnect X.Y.Z` and open a PR to `main`. CI calls
   `native-installers.yml` with read-only permissions to check both DMGs, the Windows
   installer and the AppImage. This call passes no signing credentials and creates no tag.
   Android builds separately and tests a copy with an ephemeral signature. Before merging,
   verify the base, PR head, synthetic merge and tree in each platform's `Verify installer source`
   step. After merging, compare `git rev-parse 'origin/main^{tree}'` with the tested tree.
   Repeat installer acceptance on the new source if the tree changed. Keep both commit IDs
   because a squash changes the ID.
3. Wait for all seven required checks and `android-emulator` on the exact `main` commit. A main
   push runs the offline compatibility tests only. If Android paths did not change, dispatch
   `android.yml` separately on that main commit. Confirm native and emulator acceptance.
   Local Android signing is the default. Configure the signing inputs in the `release` environment
   only when explicitly selecting `signing_mode=environment` for automatic publication.
4. In Actions, select `release tag` on `main` and enter the version without v and the full 40-character
   main SHA. The default `verify` mode is read-only. Select `create` only with release authorization.
   It rechecks the versions, main, workflows, check origins and existing releases, creates the
   immutable annotated tag and explicitly dispatches `build.yml` for it. A workflow token's tag push
   does not trigger a second build.
5. If dispatch is uncertain after tag creation, inspect Actions for the tag and commit first.
   Only use `resume` after confirming there is no matching run. It requires the same annotated
   tag to point to the reviewed main commit. Never move tags, overwrite a release or submit
   another build for an accepted dispatch.
6. `signing_mode` defaults to `local` and is passed to the tag's `build.yml` dispatch. This mode
   stops after the verified build and handoff, without creating a Release. Continue with local
   signing and manual publication below. Choose `environment` explicitly to use the existing
   environment signer and automatic publisher. Direct version-tag pushes also default to local handoff.

## CI artifacts

Pushing a `v*` tag triggers `.github/workflows/build.yml`. A manual run on a branch builds
and verifies packages without production signing credentials. Only version tags in this
repository with explicit `signing_mode=environment` pass configured credentials to the desktop build.
Local mode passes no signing credentials. Each release rebuilds all installers from the tag
and keeps PR artifacts separate.

- **macOS job**: builds both native architectures, stages only the matching
  Engine/helper for each package, and runs `electron-builder --mac dmg --arm64`
  and `electron-builder --mac dmg --x64` separately (up to three attempts per
  architecture). It then verifies both app bundles and engine architectures
  with `build/verify-package.js`. It mounts both final DMGs read-only, verifies
  the app on each image, and copies each app to its own temporary directory
  with `ditto`. After successfully detaching the image, it rechecks the installed
  copy’s architecture, resources and signature. It launches the arm64 copy
  natively on Apple Silicon and the x64 copy through Rosetta. For a release PR,
  `--mac dir` produces the app first. The project's `mac-signing-config.js` seals it
  ad hoc with identity `-`, then `--prepackaged` builds the DMG from that app.
  The mounted app and the installed copy must both pass strict signature verification.
  PR runs also confirm both signatures are ad hoc.
- **Windows job**: builds the engine, runs `npm run dist:win` to produce the
  x64 NSIS installer, and verifies and launches the unpacked app. A disposable
  GitHub-hosted runner silently installs the EXE in a private temporary directory,
  verifies and launches the installed app, and then uninstalls it.
- **Linux job**: builds x64 native binaries, produces an AppImage, verifies its
  unpacked resources, and runs an Xvfb launch smoke. It also mounts the final
  AppImage with FUSE, verifies its resources, and launches the mounted AppRun.
  Missing FUSE support fails the build.
- Before upload, `build/verify-package.js` compares the external
  `network-integration.md` in each of the four installers byte for byte with
  the source. The logs include SHA-256 hashes of each installer and its guide.
- **Android preview** uses a reusable workflow to build a universal APK (arm64-v8a and x86_64)
  and test a separately signed temporary copy on an emulator. Branch builds use no production
  Android signing keys. Emulator testing cannot establish physical-device or campus compatibility.
- Both paths require all three desktop builds and Android acceptance to pass. In `local` mode,
  the read-only handoff job rechecks exact main, the seven required checks, Android, the immutable
  annotated tag and existing releases. It verifies this run's four desktop installers and tested
  unsigned APK and saves the `release-local-handoff` receipt. The receipt explicitly records
  `awaiting_local_signature` and `published=false`; a successful build is not a published version.
- In `environment` mode, the isolated tag signer receives `ANDROID_KEYSTORE_BASE64` and
  `ANDROID_KEYSTORE_PASSWORD` from the `release` environment.
  It checks the tracked `android/release-cert.sha256`, signatures and payload. Missing keys or any
  failed verification block publication. The publish job checks the signed APK's SHA-256 and
  attaches exactly two DMGs, one EXE, one AppImage and `hkustgzconnect-X.Y.Z-android.apk`.
  Unsigned APKs, test builds and QA artifacts stay outside the release.

### Local signing and manual publication

This path keeps signing material on the maintainer's computer and requires no GitHub signing secrets.

1. Wait for the complete tag `build` run to succeed. Download `hkustgzconnect-mac`,
   `hkustgzconnect-win`, `hkustgzconnect-linux`, `android-unsigned` and `release-local-handoff`
   from that run. Keep input packages under `download/<artifact-name>/` and receipts under `handoff/`.
2. Match the repository, version, commit, tree, tag object, run ID and attempt in
   `RELEASE_HANDOFF.json` to GitHub. Work from a clean checkout of that commit and keep main and
   the tag unchanged. Verify all five input SHA-256 values against the receipt. From `download/`,
   Linux can use `sha256sum -c ../handoff/SHA256SUMS.txt`; macOS can use
   `shasum -a 256 -c ../handoff/SHA256SUMS.txt`. Stop on any difference instead of substituting
   a package from a previous run or PR.
3. On a local machine with Android SDK 36 build tools, provide the existing signing material to
   `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD` through a protected local process.
   Run `python3 android/tools/sign.py PATH_TO_VERIFIED_UNSIGNED_APK NEW_EMPTY_SIGNED_DIRECTORY`.
   The signer checks the pinned certificate, v2/v3 signatures and equality of every payload entry
   before and after signing. Emulator signatures do not qualify. Keep signing material out of
   command arguments, logs, build artifacts and the repository.
4. Run `python3 android/tools/verify.py PATH_TO_SIGNED_APK --release` on the resulting
   `hkustgzconnect-X.Y.Z-android.apk`. Record its SHA-256 and certificate fingerprint. Keep the four
   desktop files unchanged against the receipt; record the unsigned input and signed output separately.
5. In the authenticated GitHub Release UI, select the same existing tag. Recheck main, tag and
   checks, and confirm that no release or draft already uses the tag. Use the bilingual notes from
   that tag and attach only both DMGs, the EXE, the AppImage and the verified signed APK. After
   publication, read back all five names, sizes and digests, the public body and actual signing state.
   A successful local signature or asset upload alone does not complete publication.

The non-default `engine-lifecycle-fixture` feature is test-only. Release builds
explicitly disable default/features, and the package verifier rejects its fixed
`HKUSTGZ_TEST_ONLY_ENGINE_LIFECYCLE_V1` marker if a feature-enabled Engine is
ever staged accidentally.

## Signing and notarization

- **macOS**: when `environment` is selected and the repository secrets `MAC_CSC_LINK` /
  `MAC_CSC_KEY_PASSWORD` / `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` /
  `APPLE_TEAM_ID` are present, CI signs with a Developer ID and notarizes;
  otherwise it explicitly falls back to `CSC_IDENTITY_AUTO_DISCOVERY=false`
  ad-hoc signing, and users install via right-click → **Open** as described
  in the README "Installation" section.
- **Windows**: signed when `environment` is selected and `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` are set;
  otherwise the installer is unsigned and SmartScreen may appear.
- Local `rebuild-mac.sh` builds use the repository-owned identity selection above and record the
  resulting Developer ID, Apple Development or ad-hoc classification.

## Release notes

Prepare complete bilingual text with absolute links in `RELEASE_NOTES_X.Y.Z.md`.
The publisher checks the version, language sections and links from the exact tagged
commit and includes that file at first publication. Confirm the published tag target,
body, five asset names and digests, and actual signing and notarization status.
Verify build receipts before adding any signing details to the public release.
