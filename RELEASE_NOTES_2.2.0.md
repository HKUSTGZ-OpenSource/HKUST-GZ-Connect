# HKUST(GZ) Connect 2.2.0

| 项目 / Item | 内容 / Details |
| --- | --- |
| 状态 / Status | 版本说明 / Versioned release notes |
| 维护者 / Owner | Project maintainers |
| 核对日期 / Last verified | 2026-12-28 (UTC+8) |
| 范围 / Scope | 自 [2.1.0](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/8ecc0075268c1477c0ff4c1d1bcea4fe5ef3cd3f/RELEASE_NOTES_2.1.0.md) 正式版以来的桌面改进与 Android 预览版 / Desktop changes since the 2.1.0 release and the Android preview |

## 中文

新年将至，感谢大家这一年的使用和反馈。HKUST(GZ) Connect 团队预祝大家 2027 年新年快乐，愿大家在校园内外都学有所获、工作顺利，也常有时间和家人朋友相聚。

本版提供 macOS（Apple 芯片与 Intel 分包）、Windows x64、Linux x86_64 和 Android 预览版（双架构 APK）的安装选项。

在电脑上，你可以把当前工作区的接入说明交给本机 AI 工具，按需配置浏览器、VS Code、SSH 或 HPC。Android 预览版则通过手机常用浏览器打开校园服务。

### 安装与签名

安装包以[发布页](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases)实际列出的文件为准；尚未列出的平台包请等待发布。核对对应架构、文件名和 SHA-256 摘要后再安装。使用者无需申请开发者证书或提供签名密钥。

- **macOS：** 本版使用 ad hoc 签名，未经过 Apple 公证。从 DMG 将应用拖入“应用程序”。若提示无法验证开发者或 Apple 无法检查应用，尝试打开后，按 [Apple 指南](https://support.apple.com/zh-cn/102445)在**系统设置 → 隐私与安全性 → 仍要打开**中确认此应用。
- **Windows：** 本版未使用受信任的发布者证书签名。若普通 SmartScreen 提示“Windows 已保护你的电脑”，确认来源后可选**更多信息 → 仍要运行**（系统提供此选项时）。[Microsoft 说明](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)也列出了受管理设备可能无法继续的情况。
- **Linux：** 下载 x86_64 AppImage，添加允许作为程序执行的权限后打开。
- **Android：** 发布 APK 使用项目固定的自签名发布证书，安装者无需自行签名。打开 APK 后若系统询问，仅为打开文件的浏览器或文件管理器开启**允许来自此来源的应用**，返回完成安装后即可关闭该权限；参见 [Android 安装说明](https://support.google.com/pixelphone/answer/7391672?hl=zh-Hans)。仅安装发布页列出的签名 APK。

安装遇到问题时，可以把系统版本、芯片架构、文件名、下载地址和完整提示交给自己的 AI 助手，让它先核对本次说明及系统官方文档，再分析适用的步骤。保持系统安全防护开启；“已损坏”、恶意软件、[Smart App Control](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions)、组织策略和 Android [开发者验证](https://developer.android.com/developer-verification/guides)限制需要分别处理，请将完整提示反馈给维护者或设备管理员。

### 桌面端 · 在工作台找服务、切换任务

- 工作台、控制塔和校园浏览器沿用暖白底色、深蓝标题和金色选中标记。大窗口中滚动目录时，搜索栏保持可见。紧凑窗口和编辑分类时，导航随内容滚动，为列表留出空间。
- 置顶导航、弹窗标题和待应用操作栏可显示磨砂背景。输入区和日志使用实色背景。界面响应系统的减少透明度、提高对比度和减少动态效果设置。
- 按 Ctrl 或 ⌘ 加数字 1–4 切换页面。重复按当前页的快捷键会保留编辑焦点。通知抽屉打开时，键盘焦点留在抽屉内。按 Esc 返回原按钮，选择恢复操作则转到目标页。

[界面对照和测量](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/8ecc0075268c1477c0ff4c1d1bcea4fe5ef3cd3f/docs/engineering/assets/2026-12-28/desktop/README.md)来自同一台关闭 GPU 加速的 Linux 主机。每版四轮离线测试，每轮各 100 次操作。取各轮 p95 的中位数，切页帧间隔从 20.6 降到 16.9 毫秒，搜索同步处理时间从 4.0 降到 1.3 毫秒。筛选、滚动和搜索的渲染进程 CPU 时间中位数略有上升，各组工作集增加 2.4–5.7 MiB。部分测量区间重叠，长期功耗仍待实测。

### 桌面端 · 复制一段提示词，按目标分流

连接后，打开**控制塔 → 在其他软件中访问校园网络 → 复制 AI 配置提示词**。把提示词交给可信且能读取本机文件的工具，让它先检查现有设置，再配置需要访问的校内目标。

- 提示词指向当前工作区 `network-integration.md` 的绝对路径。点击**查看本地文档**可核对端口、认证模式、DNS 和分流规则。工具无法读取文件时，可用**复制完整接入文档**，也可继续使用**手动配置与其他选项**。
- 指南省略密码、令牌和代理密钥。分享前请核对本机路径与校园规则。Connect 不会把内容发给 AI 服务，也不会替你改写第三方配置。
- **只把已确认的校内目标交给本机 SOCKS5。** 它收到的连接都会进入校园隧道。请让客户端按规则分流，其他流量沿用原有代理或直连路径。如已启用严格认证，请保留此设置。不要让 AI 读取 SSH 助手的私有凭据文件。
- 指南反映生成时的连接状态。切换学校、工作区或移动应用后重新复制提示词。端口、规则或认证变化后重新读取指南。Linux AppImage 重新挂载后，使用内置 SSH 助手的配置可能需要更新路径。

### Android 预览版 · 用常用浏览器打开校园服务

预览版使用内置港科广配置，面向运行 Android 10 及以上版本的 ARM64 和 x86_64 设备。请只安装项目正式发布页列出的签名 APK。安装前请核对[安装指南与签名证书指纹](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/8ecc0075268c1477c0ff4c1d1bcea4fe5ef3cd3f/android/README.md#使用指南)。

- 首页的**指南**可离线查看公开服务、域名和分流分类。选择**复制全文**，或点**保存 .md** 导出双语 `network-integration.md`。APK 内的原文位于 `assets/network-integration.md`，不含个人会话或本机代理端口。
- 可按服务、事项或域名搜索。直连服务无需连接校园 VPN。校内服务需先完成系统授权和校园登录。账号和密码只用于本次连接，网页登录由浏览器管理。
- **同一 Android 用户或工作资料只能使用一个 VPN。** 授权可能断开正在使用的 VPN 或过滤工具。切换网络后需手动重连。断开连接不会退出网页账号或自动恢复之前的 VPN。
- 连接期间，系统 DNS 查询经过本机分流。校园域名由校园 DNS 解析，其他查询交给原网络。应用不会把所有流量转入校园。严格私人 DNS 或地址冲突会阻止连接。自带加密 DNS、缓存地址、直接使用 IP 或仅支持 IPv6 的校园服务可能绕过分流或无法访问。
- 为防止旧地址分配给其他主机，应用在不备份的私有目录保留最多 4,092 个校园域名摘要。清除应用数据或卸载后重置。

### 桌面端 · 日常操作与连接

- 保存登录信息时，连续点击或按回车只提交一次。若其间注销，迟到的保存结果不会重新连接。断开或重连会取消上一轮的延迟和隧道检测。断开时清除旧校园 IP 和延迟记录。
- 方向键可在校园搜索框和结果间移动，按 Esc 返回。调整窗口大小或刷新数据时，已展开的分类保留阅读位置。保存收藏期间连续点击同一颗星只提交一次。
- 控制塔按可见宽度排列分流规则。校园浏览器切换标签时复用已有控件，打开失败的页面时避免重复加载同一错误提示。
- 按校园时间（UTC+8）进入周一后，工作台下次读取本周课表时会发起新请求，避免上周迟到的响应覆盖本周内容。单独刷新课表时可复用其他模块已校验的数据。
- Windows 私有文件支持本地盘符下达到或超过 260 个字符的路径，保留所有者、权限与链接检查。

从正式版 2.1.0 更新还包含 [2.1.1](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/8ecc0075268c1477c0ff4c1d1bcea4fe5ef3cd3f/RELEASE_NOTES_2.1.1.md) 源码中的引擎转发和校园 DNS 缓存改进，以及 [2.1.2](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/8ecc0075268c1477c0ff4c1d1bcea4fe5ef3cd3f/RELEASE_NOTES_2.1.2.md) 源码中的 macOS 校外 DNS 和登录前备用网关切换改进。这两个旧标签没有对应的公开安装包。

### 当前验证范围

[首轮 Android 预览版](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/pull/399) 已合入主线。[模拟器测试](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/actions/runs/52156680376) 在 Android 10 和 16 的 x86_64 镜像上验证了安装、应用内搜索、系统 VPN 授权与拒绝、登录前停止和卸载。尚未验证真机、真实校园登录、已连接隧道的系统撤权、切网与续航。桌面端一次实网尝试停在网关预登录阶段（`GATEWAY_PRELOGIN_UNAVAILABLE`）。校内访问、连接期间的公网分流和[双机并发](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/8ecc0075268c1477c0ff4c1d1bcea4fe5ef3cd3f/docs/product/multi-device-connections.md)仍需独立验证。

[新版 Android 模拟器测试](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/actions/runs/52162430204) 在上述两个版本各通过 22 项检查，涵盖离线指南显示、复制和导出测试。导出测试通过模拟内容提供方验证写入，各厂商文件选择器仍待实测。发布包的实际签名验证结果以本次构建记录为准。

## English

As the new year approaches, thank you for using Connect and sharing your feedback. All of us on the HKUST(GZ) Connect team wish you a happy 2027, with rewarding days on and off campus and plenty of time with family and friends.

Choose the package for your platform. macOS has separate Apple silicon and Intel disk images. Windows and Linux target x86-64. The Android preview ships as a single dual-ABI APK.

On desktop, give a trusted local AI tool a guide for the current workspace and configure campus access in a browser, VS Code, SSH or an HPC client. The Android preview opens campus services in your usual browser.

### Installation and signing

Use the files actually listed on [Releases](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases). Wait for publication if your platform's package is missing. Check the architecture, filename and SHA-256 digest before installing. You do not need to obtain a developer certificate or supply signing keys.

- **macOS:** This version uses an ad hoc signature and is not notarized by Apple. Drag the app from the DMG into Applications. If macOS cannot verify the developer or check the app, try opening it first, then follow [Apple's guide](https://support.apple.com/102445) to approve this app in **System Settings → Privacy & Security → Open Anyway**.
- **Windows:** This version is not signed with a trusted publisher certificate. If the ordinary SmartScreen “Windows protected your PC” prompt appears, verify the source and choose **More info → Run anyway**, when that option is available. [Microsoft's explanation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) also covers managed devices where policy may prevent continuation.
- **Linux:** Download the x86_64 AppImage, give it permission to run as a program, and open it.
- **Android:** The release APK uses the project's fixed, self-signed release certificate. You do not sign it yourself. If prompted when opening the APK, enable **Allow from this source** only for the browser or file manager opening it. Return to finish installation, and turn off that permission afterward if desired; see [Android's installation instructions](https://support.google.com/pixelphone/answer/7391672?hl=en). Install only a signed APK listed in the release.

For installation help, give your own AI assistant the OS version, CPU architecture, filename, download URL and full system message. Ask it to check these release notes and the system's official documentation before working out the steps. Leave system security protections enabled. Damaged-app warnings, malware detection, [Smart App Control](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions), organization policies and Android [developer verification](https://developer.android.com/developer-verification/guides) require different handling; send the full message to the maintainers or device administrator.

### Desktop · Find services and switch tasks

- Campus Workspace, Control Tower and Campus Browser share warm white surfaces, navy headings and gold selection markers. The search bar stays visible as you scroll in larger windows. In compact windows and while editing categories, navigation scrolls with the list to leave more reading space.
- Pinned navigation, dialog headers and the pending actions bar can use a frosted background. Inputs and logs stay opaque. The interface respects reduced transparency, higher contrast and reduced motion preferences.
- Press Ctrl or ⌘ with 1–4 to switch pages. Repeating the current page shortcut keeps focus in the field you are editing. Notifications keep keyboard focus inside the drawer. Escape returns to the opening button, while a recovery action takes you to the relevant page.

[Screenshots and measurements](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/8ecc0075268c1477c0ff4c1d1bcea4fe5ef3cd3f/docs/engineering/assets/2026-12-28/desktop/README.md) cover four offline trials per version on one Linux host with GPU acceleration disabled. Each trial included 100 actions per group. The median of the trial p95s fell from 20.6 to 16.9 ms for frame intervals during page switches and from 4.0 to 1.3 ms for synchronous search handling. Median renderer CPU time rose slightly for filtering, scrolling and search. Working sets rose by 2.4–5.7 MiB across the groups. Some ranges overlap. Long-term power use remains unmeasured.

### Desktop · Share a setup prompt and route by destination

After connecting, open **Control Tower → Access the campus network in other apps → Copy AI setup prompt**. Give the prompt to a trusted tool with local file access. Ask it to inspect your existing settings first and configure only the campus destinations you need.

- The prompt includes the absolute path to `network-integration.md` in your workspace. Choose **View local guide** to check the port, authentication mode, DNS and routing rules. If the tool cannot access local files, use **Copy full guide**. Existing exports remain under **Manual setup and other options**.
- The guide omits passwords, tokens and proxy secrets. Review local paths and campus rules before sharing. Connect does not send content to an AI service or edit third-party settings.
- **Send only confirmed campus destinations to the local SOCKS5 endpoint.** Every connection it receives enters the campus tunnel. Apply the rules in the client and keep the existing proxy or direct route for other traffic. Leave strict authentication enabled if in use. Keep the SSH helper’s private credential file out of the AI tool’s reach.
- The guide reflects the connection when generated. Copy a new prompt after switching schools or workspaces or moving the app. Reread the guide after changes to ports, rules or authentication. SSH configurations that use the bundled helper may need a new path after a Linux AppImage remount.

### Android preview · Open campus services in your usual browser

The preview uses the built-in HKUST(GZ) profile and targets Android 10 and later on ARM64 and x86_64. Install only a signed APK listed in the project's public release. Check the [installation instructions and signing certificate fingerprint](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/8ecc0075268c1477c0ff4c1d1bcea4fe5ef3cd3f/android/README.md#user-guide) first.

- Open **Guide** on the home screen to read about public services, domains and routing categories offline. Use **Copy guide** or **Save .md** to export the bilingual `network-integration.md`. The original is stored at `assets/network-integration.md` in the APK and contains no personal session or local proxy port.
- Search by service, task or domain. Direct services work without the campus VPN. Campus services require Android's VPN permission and a campus sign-in. Credentials are used for one connection attempt. Your browser handles website sign-in.
- **Android allows one VPN per user or work profile.** Granting permission can disconnect an existing VPN or filtering app. Reconnect manually after changing networks. Disconnecting leaves website sessions open and does not restore a previous VPN.
- While connected, the app handles system DNS queries locally. Campus names use campus DNS. Other queries use the existing network. Only selected destinations go through the tunnel. Strict Private DNS or overlapping routes prevent connection. Apps using their own encrypted DNS, cached answers or explicit IP addresses can bypass routing. IPv6-only campus services may be unavailable.
- To avoid reassigning an old address to a different host, the app stores up to 4,092 campus hostname fingerprints in private storage excluded from backups. Clearing app data or uninstalling the app resets the list.

### Desktop · Everyday use and connections

- Repeated clicks or Enter presses submit sign-in only once while a save is pending. Signing out during a save prevents a late reply from reconnecting. Disconnecting or reconnecting cancels previous latency and tunnel checks. Disconnecting clears the old campus IP and latency history.
- Use the arrow keys to move between campus search and its results, and Escape to return. Expanded categories retain their scroll position through resizes and refreshes. Repeated clicks on a star submit one change while a save is pending.
- Control Tower lays out routing rules according to available width. Campus Browser reuses tab controls and avoids loading the same error page twice when a site fails to open.
- When the workspace next reads the timetable after Monday begins in campus time (UTC+8), it requests the new week separately. A late reply for the previous week cannot overwrite it. Refreshing the timetable can reuse validated data from other modules.
- Windows handles private file paths of 260 characters or more on local drives while preserving ownership, access and link checks.

Users upgrading from the public 2.1.0 release also get the engine forwarding and campus DNS cache changes from [2.1.1](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/8ecc0075268c1477c0ff4c1d1bcea4fe5ef3cd3f/RELEASE_NOTES_2.1.1.md), plus the macOS off-campus DNS and pre-login gateway failover improvements from [2.1.2](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/8ecc0075268c1477c0ff4c1d1bcea4fe5ef3cd3f/RELEASE_NOTES_2.1.2.md). Neither source tag has a corresponding public installer release.

### Verification status

[The first Android preview](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/pull/399) has merged into the main branch. [Emulator tests](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/actions/runs/52156680376) covered installation, catalog search, system VPN consent and refusal, startup cancellation and uninstall checks on x86_64 emulators running Android 10 and 16. Physical devices, campus sign-in, system revocation of an active tunnel, network handover and battery life remain unverified. A desktop attempt stopped at gateway pre-login (`GATEWAY_PRELOGIN_UNAVAILABLE`). Campus access, public traffic routing while connected and [two-device use](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/8ecc0075268c1477c0ff4c1d1bcea4fe5ef3cd3f/docs/product/multi-device-connections.md) need separate testing.

[The updated Android tests](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/actions/runs/52162430204) passed 22 checks on each emulator, including offline guide display, clipboard copy and export through a test content provider. Consult this release's build record for the package signature verification results.
