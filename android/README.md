# HKUST(GZ) Connect for Android

- Status: Android preview; 2.2.2 candidate source
- Owner: Android and Security/Release maintainers
- Last verified: 2027-01-01 (2.2.2 source; publication remains separate)
- Applies to: Android 10+ on arm64-v8a and x86_64, reviewed HKUST(GZ) profile

[使用指南](#使用指南) · [User guide](#user-guide) · [Build and verification](#build-and-verification)

## 使用指南

这是非官方 Android 预览版。模拟器测试不能证明真实校园登录、设备续航或网络切换表现。
签名 APK 通过[正式发布页](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/latest)
提供。当前源码正在准备 2.2.2，变化见[候选版本说明](../RELEASE_NOTES_2.2.2.md)。
请安装正式发布页的签名 APK，请勿安装 Actions 的未签名产物或模拟器测试包。

2.2.2 候选修复了旧版在认证前因 Android 文件锁接口不兼容而退出的问题，并处理官方
2.2.0／2.2.1 失败后留下的空锁状态。修复与升级边界见
[文件锁说明](../docs/adr/0041-android-campus-access.md#android-file-locking-and-the-222-repair)。

1. 核对发布说明中的文件名、SHA-256 和[签名证书指纹](release-cert.sha256)，再打开 APK。
   如系统提示允许此来源安装应用，仅为可信来源临时开启，完成后即可关闭。更新时直接覆盖安装。
2. 打开应用，搜索服务名称、事项或域名。带“直连”标记的服务无需连接，链接会交给常用浏览器。
3. 点击“连接校园网络”。Android 每个用户或工作资料只有一个 VPN 位置，继续可能断开其他 VPN
   或过滤应用。确认后再授权，输入本次使用的校园账号和密码。应用不会保存登录凭据。
4. 等待“已连接”，再打开标有“校园网络”的服务。浏览器中的网页登录由该网站和浏览器处理。
   首页右上角的“指南”还提供通知设置。
5. 点击“断开连接”或使用通知里的断开按钮。切换网络后请手动重连。断开不会退出网页登录，
   也不会自动恢复先前的 VPN。需要时请重新启动原 VPN。
6. 在「指南 → 版本与更新」手动检查更新或关闭自动提醒。跳过某个版本后仍可手动查看；
   发现后续新版本时会继续提醒。应用只会在你选择后打开发布页，下载与安装由你完成。

点**指南**可查看中英双语接入说明。点**复制全文**可把完整指南放到剪贴板，或点**保存 .md**
通过 Android 文档选择器保存 `network-integration.md`。也可直接用 ZIP 工具打开 APK，
读取 `assets/network-integration.md`。三种方式使用同一份文件。它只含公开说明、内置服务名、
域名和分流分类。请选择可信的保存位置或本地工具。应用不调用 AI 服务。

系统 DNS 查询会经过本机分流。校园域名使用校园解析，其他域名沿用原网络的解析。
应用不会替你修改私人 DNS。严格私人 DNS 或地址冲突会阻止连接。使用独立加密 DNS、
已缓存的 IP、直接输入 IP 或仅支持 IPv6 的校内服务可能绕过隧道或无法访问。

为避免把旧地址重新分配给别的校园主机，应用会在不备份的私有目录保存最多 4,092 个
校园域名的摘要。能读取该目录的人可以猜测并验证域名。记录损坏或用尽时不会覆盖旧地址。
清除应用数据或卸载会清除记录，重新连接前请关闭仍在使用旧地址的应用。

## User guide

This unofficial preview does not establish successful campus authentication, physical-device battery
life or reliable roaming. Use only the signed Android APK identified in the project's
[release page](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/latest).
This source is preparing 2.2.2; see the [candidate notes](../RELEASE_NOTES_2.2.2.md).
The unsigned build artifact and emulator packages are not for
installation on a phone.

The 2.2.2 candidate fixes an unsupported file-lock operation that stopped the old Android engine
before authentication, including recovery of empty locks left by the official 2.2.0/2.2.1 releases.
See the [file-lock repair](../docs/adr/0041-android-campus-access.md#android-file-locking-and-the-222-repair)
for its upgrade boundaries.

1. Check the release filename, SHA-256 and [signing certificate fingerprint](release-cert.sha256).
   Open the APK. If Android asks, temporarily allow installation from the trusted source.
   Install a newer signed release over the existing app to update.
2. Search by service, task or hostname. Direct links open in the usual browser without the VPN.
3. Choose **Connect**. Android allows one VPN per user or work profile. Continuing can
   replace an existing VPN or filtering app. Review the warning and system prompt before entering
   the campus credentials. They are used for this attempt only.
4. Once connected, open a service marked **Campus**. The browser handles website authentication.
   The **Guide** button at the top right also offers notification opt-in.
5. Disconnect in the app or notification. Reconnect manually after a network change. Website sessions
   stay with the browser. Restart the previous VPN yourself if needed.
6. Open **Guide → Version & updates** to check manually or disable automatic reminders. A skipped
   version stays available to manual checks, and later versions can still be offered. Connect opens
   the release page only when you choose it; you control downloading and installing the APK.

Open **Guide** to read the bilingual instructions. Choose **Copy guide** to copy the full text or
**Save .md** to save `network-integration.md` using the Android document picker. A standard ZIP reader
can also open `assets/network-integration.md` in the APK. All three use the same public document
containing instructions, service names, hosts and routing labels. Select a trusted destination or
local tool. Connect does not contact an AI service.

System DNS queries pass through a local dispatcher. Campus names use campus DNS. Other queries use
the existing network. Strict Private DNS and overlapping routes prevent connection. Connect leaves
your settings intact. App-managed encrypted DNS, cached answers, explicit IPs and IPv6-only campus
destinations can bypass the tunnel or fail. See [ADR-0041](../docs/adr/0041-android-campus-access.md)
for the 198.18.0.0/20 route and current-session validation rules.

To prevent stale addresses from being reassigned, up to 4,092 campus hostname fingerprints are
kept in private no-backup storage. Someone with access to those files can check a guessed name.
Damaged or full storage cannot silently recycle an address. Clearing data or uninstalling resets
the table. Close clients holding stale addresses before connecting again after a reset.

## Build and verification

Use Linux x86_64, Python 3.10+, GNU binutils, JDK 21 and the pinned Rust toolchain.
The Java app uses Android framework APIs and the SDK command-line tools directly.
No Gradle, external Android runtime dependency or third-party EasyConnect binary is required.
From a clean repository root with `ANDROID_HOME` and `sdkmanager` configured, run:

```bash
sdkmanager --install 'platforms;android-36' 'build-tools;36.0.0' 'ndk;28.2.13676358'
(cd android/native && rustup target add aarch64-linux-android x86_64-linux-android)
bash android/tests/host.sh
work=$(mktemp -d)
python3 android/tools/build.py "$work/out" --device-tests
python3 android/tools/verify.py "$work/out/hkustgzconnect-android-unsigned.apk" --unsigned
python3 android/tests/device/prepare.py "$work/out" "$work/test"
```

The application version comes from the desktop manifest and both lockfile versions.
The version code is `major × 1,000,000 + minor × 1,000 + patch`.
The build packages both production PIEs from the locked no-default-features Rust build.
Verification checks both ABIs, 16 KiB load alignment, the dynamic library allowlist, manifest,
localized resources, catalog, icon, DEX entrypoints, payload boundaries and signing identity.
The guide combines the [single Android source](network-integration.md) with catalog hosts and
domain rules bound to the reviewed deployment manifest. The verifier checks all packaged Markdown
bytes against this projection. No account, browser session or current network state is used.

### Disposable emulator only

The [Android workflow](../.github/workflows/android.yml) requires a Linux KVM host with access
to `/dev/kvm`. It uses the same unsigned APK for both emulator runs. Test signing creates
a temporary key and discards it. The low-version upgrade baseline uses the same source with a
lower version code. It exercises replacement, not migration from an older public release.

```bash
sdkmanager --install 'platform-tools' 'emulator' \
  'system-images;android-29;default;x86_64' 'system-images;android-36;default;x86_64'
bash android/tests/device/emulator.sh 29 "$work/test" "$work/api29"
bash android/tests/device/emulator.sh 36 "$work/test" "$work/api36"
```

Tests select only a fresh named emulator and capture the public launcher and guide.
They check short and narrow windows, large text, keyboard search, first and last catalog rows,
and the public Markdown against the display, clipboard and an isolated content URI writer.
The document picker intent is checked separately from the in-process destination. No third-party
document provider is tested. Android launch timings are observations for each emulator configuration.
With animator duration disabled, title changes must be immediate. The reader checks its opaque
fallback on API 29 and reports the window parameters used on newer devices. A blur request cannot
demonstrate GPU rendering, animation smoothness, frame rate or battery consumption.
Tests also exercise install, update, permission refusal and approval, blank input, native HELLO/STOP,
invalid framing, service cancellation and an explicit revoke callback before login. With emulator
radios disabled and no active network, nonempty synthetic input exercises the real login form up
to service attachment, where it is cancelled before the worker consumes credentials. A separate
packaged-engine case requires its AUTH event after real configuration and alias-ledger initialization,
then stops it. Two launches cover ledger creation and reopening; this event does not prove a Gateway
authentication attempt or successful login. Separate private-directory cases exercise recovery of
an official legacy empty lock, reopening without changing reservations, and rejection after a genuinely
initialized ledger is removed. Each case saves its own bounded result before the UI checks run.
The callback-policy case observes network identity before
radios are disabled and creates no Activity, socket, VPN or engine.
They do not demonstrate OS revocation of an authenticated tunnel. The release gate also needs a
reviewed immutable tag, approved signing material and the expected public certificate. The release
signer receives only the verified app artifact. Check a signed APK with
`python3 android/tools/verify.py PATH_TO_SIGNED_APK --release`.

For supported status, retain separate evidence for physical sleep, handover, reconnect, DNS,
battery, real system revocation, authorized campus service access and ordinary internet access.
Never record credentials, raw authentication data, personal device state or website sessions.
