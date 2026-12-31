# HKUST(GZ) Connect 2.2.1

## 2.2.0 · 2026 Final

| 项目 / Item | 内容 / Details |
| --- | --- |
| 状态 / Status | 版本说明 / Versioned release notes |
| 维护者 / Owner | Project maintainers |
| 核对日期 / Last verified | 2026-12-28 (Asia/Singapore, UTC+8) |
| 发行名称 / Release name | 2.2.0 · 2026 Final |
| 程序与安装包版本 / Application and package version | 2.2.1 |
| 标签 / Tag | v2.2.1 |

## 中文

这是 2.2.0 系列的年末整理版。对外名称保留 **2.2.0 · 2026 Final**，程序与安装包使用 **2.2.1**，让已经安装 2.2.0 的用户也能被识别为需要更新。原版 2.2.0 的标签和安装包保持不变。

感谢大家这一年的使用、建议和问题反馈。预祝大家 **2027 年新年快乐**，在校园内外都能顺利学习、研究与工作，也留出时间陪伴家人朋友。

### 更新与日常操作

- **检查更新会给出持续可见的结果。** 设置页分别显示正在检查、发现新版、当前已是最新版本或检查失败。失败时可以重试；发现新版后可打开发布页选择安装包。重复点击只保留一次检查，后台连接状态不会覆盖手动检查的反馈。
- 单个更新请求具有 8 秒总时限。仓库确认和版本查询顺序执行，合计最多约 16 秒；界面保留结果供查看。更新功能会打开下载页面，安装由你确认完成。
- 界面功能按学校、账号、工作区和页面生命周期管理。切换上下文后，旧请求的迟到结果不会重新覆盖当前页面；保存不同设置时只发布本次提交的字段，避免互相覆盖。
- 网站分类、收藏与工作台操作保留资源标识、键盘焦点和待处理状态。界面模块的边界、打包入口与生命周期回归一并纳入检查，便于后续持续维护。
- 更新了引擎的 TLS 依赖配置和构建工具依赖。既有证书校验和访问边界继续生效。

如果你当前使用的 **2.1.2 或原版 2.2.0 点击“检查更新”没有任何提示**，可以直接从[本次发布页](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.2.1)下载对应安装包，退出应用后覆盖安装一次。旧程序不会在安装前自动获得新的提示界面；请保留现有应用数据。

### 选择安装包

| 平台 | 文件名 |
| --- | --- |
| macOS，Apple 芯片 | `hkustgzconnect-2.2.1-mac-arm64.dmg` |
| macOS，Intel | `hkustgzconnect-2.2.1-mac-x64.dmg` |
| Windows 10/11 x64 | `hkustgzconnect-2.2.1-win-x64.exe` |
| Linux x86_64 | `hkustgzconnect-2.2.1-linux-x86_64.AppImage` |
| Android 10 及以上，ARM64 / x86_64 | `hkustgzconnect-2.2.1-android.apk` |

安装前核对发布页中的文件名、架构、大小与 SHA-256。只使用正式发布页实际列出的安装文件。使用者无需提供开发者密钥、申请开发者证书或自行签名。

- **macOS：** 本版采用 ad hoc 签名，未经过 Apple 公证。从 DMG 将应用拖入“应用程序”。若系统提示无法验证开发者或无法检查应用，尝试打开后，可按 [Apple 指南](https://support.apple.com/zh-cn/102445)在“系统设置 → 隐私与安全性 → 仍要打开”中确认此应用。
- **Windows：** 本版未使用受信任的发布者证书签名。遇到普通 SmartScreen 信誉提示时，先确认来源；系统提供选项时可按 [Microsoft 说明](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)选择“更多信息 → 仍要运行”。
- **Linux：** 为 AppImage 添加允许作为程序执行的权限后打开。
- **Android：** 发布 APK 使用与原版 2.2.0 相同的项目固定发布证书，程序版本与版本码递增。若系统询问安装来源权限，仅为打开 APK 的浏览器或文件管理器允许本次安装；参见 [Android 安装说明](https://support.google.com/pixelphone/answer/7391672?hl=zh-Hans)。

遇到安装问题，可以把系统版本、芯片架构、安装包名称、下载地址和完整提示交给自己的 AI 助手，让它先核对本次说明与系统官方文档，再分析适用步骤。保持系统安全防护开启。损坏、恶意软件或设备管理策略提示应单独处理并反馈维护者或设备管理员。

### 校园浏览器、AI 配置与 Android

桌面端继续提供校园浏览器、课表与服务工作台。需要让常用浏览器、VS Code、SSH 或 HPC 工具访问校内目标时，连接后打开 **控制塔 → 在其他软件中访问校园网络 → 复制 AI 配置提示词**，交给可信、能够读取本机文件的 AI 助手。提示词指向应用内置的接入指南；Connect 不会自动向 AI 服务发送内容，也不要求你提供开发者签名密钥。请让助手先检查现有设置，仅为已确认的校内目标配置访问。

Android 仍为预览版，通过手机常用浏览器打开校园服务。首页指南可以离线阅读、复制和保存。Android 同一用户或工作资料通常只能运行一个 VPN，授权连接可能替换已有 VPN。

### 验证范围与已知限制

源码检查、桌面原生界面与安装包验收、Android 模拟器测试分别记录。构建与发行记录以[本仓库 Actions](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/actions)及本次发布的实际安装包为准；历史测试结果只属于其记录的源码与环境。

- 用户已确认 [#177](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/177) 中曾漏显示的 2026-09-30 课表内容现在正常显示；该反馈没有指定所测试的程序版本。
- Android 模拟器通过不能替代真机、真实校园登录、网络切换或续航验证。本版不宣称提供独立的 HarmonyOS 原生应用。
- [两台 Mac 同账号并发连接](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/287)仍需要设备和学校服务端行为的实际验证。
- [原报告中的 Windows 登录或连接问题](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/127)仍需原场景复测。通过安装器或离线测试不等于已确认该问题解决。
- 项目治理中的实际人员职责与独立人工审批不由自动化测试代替；待完成事项继续保留在对应 issue 中。

[产品介绍与安装帮助](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/v2.2.1/README.md) · [原版 2.2.0](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.2.0) · [问题反馈](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues)

## English

This is the year-end update to the 2.2.0 series. Its public name remains **2.2.0 · 2026 Final**, while the application and installer version is **2.2.1** so existing 2.2.0 installations can recognize the update. The original 2.2.0 tag and assets remain unchanged.

Thank you for using Connect and sharing your suggestions and reports throughout the year. We wish you a **happy 2027**, with rewarding study, research and work, and time with family and friends.

### Updates and everyday use

- **Checking for updates gives a persistent, visible result.** Settings distinguishes checking, update available, up to date and request failure. You can retry a failed check or open the release page to choose an installer. Repeated activation starts one check, and background connection updates do not overwrite its feedback.
- Each update request has an eight-second total deadline. Repository resolution and release lookup run sequentially and can take up to approximately sixteen seconds in total. Results remain visible. The updater opens a download page; installation remains a user-confirmed action.
- Interface features follow the current school, account, workspace and page lifetime. Late replies from a previous context cannot overwrite the current page. Settings publications apply the fields submitted by that operation, preventing concurrent edits to different settings from rolling each other back.
- Catalog, favorite and workspace operations preserve resource identifiers, keyboard focus and pending state. Module boundaries, packaged entrypoints and lifecycle regressions are checked to support ongoing maintenance.
- Engine TLS configuration and build dependencies are updated while retaining certificate verification and existing access boundaries.

If **2.1.2 or the original 2.2.0 produces no visible response to Check for Updates**, download the appropriate installer from [this release](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.2.1), quit the application and install the update once. The old program cannot display the new feedback before it is updated. Preserve existing application data.

### Installers and signing

| Platform | Filename |
| --- | --- |
| macOS, Apple silicon | `hkustgzconnect-2.2.1-mac-arm64.dmg` |
| macOS, Intel | `hkustgzconnect-2.2.1-mac-x64.dmg` |
| Windows 10/11 x64 | `hkustgzconnect-2.2.1-win-x64.exe` |
| Linux x86_64 | `hkustgzconnect-2.2.1-linux-x86_64.AppImage` |
| Android 10 or later, ARM64 / x86_64 | `hkustgzconnect-2.2.1-android.apk` |

Check each asset's filename, architecture, size and SHA-256 on the release page. Use only the installers actually published there. You do not need developer signing keys, developer certificates or a self-signing step.

- **macOS:** This version is signed ad hoc and is not notarized by Apple. Drag the app from the DMG into Applications. If macOS cannot verify the developer or check the app, try opening it first, then follow [Apple's guide](https://support.apple.com/102445) to approve this app through System Settings → Privacy & Security → Open Anyway.
- **Windows:** This version does not have a trusted publisher signature. For an ordinary SmartScreen reputation prompt, verify the source and follow [Microsoft's guidance](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation), using More info → Run anyway when the system offers it.
- **Linux:** Give the AppImage permission to run as a program, then open it.
- **Android:** The APK uses the same fixed project release certificate as the original 2.2.0, with an increased application version and version code. If prompted, allow installation for the browser or file manager opening the APK; see [Android's installation instructions](https://support.google.com/pixelphone/answer/7391672?hl=en).

For installation help, give your own AI assistant the operating system, CPU architecture, installer filename, download URL and complete system message. Ask it to check these notes and official system documentation before suggesting device-specific steps. Keep system security protections enabled. Damaged-app, malware and device-management warnings need separate investigation with the maintainers or device administrator.

### Campus Browser, AI setup and Android

Desktop continues to provide Campus Browser, the timetable and service workspace. To configure campus access in a browser, VS Code, SSH or an HPC tool, connect and open **Control Tower → Access the campus network in other apps → Copy AI setup prompt**. Give it to a trusted assistant with local file access. The prompt points to the bundled guide. Connect does not automatically send content to an AI service or ask for developer signing keys. Have the assistant inspect existing settings and configure only confirmed campus destinations.

Android remains a preview that opens campus services in your usual browser. Its guide can be read, copied and saved offline. Android generally allows one VPN per user or work profile, so granting permission may replace an existing VPN.

### Verification scope and remaining limitations

Source checks, native desktop interface and installer acceptance, and Android emulator tests are recorded separately. Consult [Actions](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/actions) and the actual assets for this release. Historical results apply only to the source and environment recorded with them.

- The reporter confirmed that the missing 2026-09-30 timetable entry in [#177](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/177) now displays normally. That feedback did not identify the tested application version.
- Emulator results do not establish physical-device behavior, live campus sign-in, network handover or battery life. This release does not claim a separate native HarmonyOS application.
- [Concurrent same-account use on two Macs](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/287) still needs devices and evidence about the campus service's behavior.
- [The original Windows sign-in or connection report](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/127) still needs a retest of its original scenario. Installer and offline checks alone do not resolve that report.
- Actual governance roles and independent human approvals are not supplied by automated tests. Outstanding work remains tracked in the relevant issues.

[Product and installation guide](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/v2.2.1/README.md) · [Original 2.2.0](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.2.0) · [Report an issue](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues)
