<div align="center">

<img src="desktop/assets/logo.svg" alt="HKUST(GZ) logo" height="84" />

# HKUST(GZ) Connect

面向香港科技大学（广州）的开源 EasyConnect 兼容客户端（非官方）<br>
Unofficial open-source EasyConnect-compatible client for HKUST(GZ)

[中文](#中文) · [English](#english)

![Release](https://img.shields.io/github/v/release/HKUSTGZ-OpenSource/HKUST-GZ-Connect)
![macOS](https://img.shields.io/badge/macOS-Apple_Silicon_%7C_Intel-000?logo=apple&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-x64-0078D6?logo=windows&logoColor=white)
![Linux](https://img.shields.io/badge/Linux-x86__64_AppImage-FCC624?logo=linux&logoColor=111)
![License](https://img.shields.io/badge/license-GPL--3.0-blue)

</div>

<p align="center">
  <a href="docs/images/workspace-2.1.png">
    <img src="docs/images/workspace-2.1.png" alt="校园工作台的应用、办事入口和周课表 / Campus Workspace with apps, services and timetable" width="100%" />
  </a><br />
  <sub>校园工作台 · 内置公开目录，未登录 / Campus Workspace · Bundled public catalog, signed out</sub>
</p>

---

# 中文

## 这是什么

HKUST(GZ) Connect 用于在校外访问香港科技大学（广州）的校内网站和服务器。
它自带多标签校园浏览器，普通用户不需要安装 Clash、配置代理或修改系统 DNS：
登录后点击“打开校园网站”即可。

应用只处理校园浏览器和主动接入本地代理端口的软件，不修改系统 DNS、系统代理、
默认路由或其他浏览器的网络环境。退出后无需“修复网络”。

> 如果觉得 HKUST(GZ) Connect 好用，欢迎在 GitHub 给项目一个 ⭐ Star，谢谢支持！

## 下载

请从 [GitHub Releases](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/latest)
下载最新版本。

| 系统 | 下载文件 | 适用设备 |
| --- | --- | --- |
| macOS Apple Silicon | `hkustgzconnect-<版本>-mac-arm64.dmg` | M1/M2/M3/M4 等 |
| macOS Intel | `hkustgzconnect-<版本>-mac-x64.dmg` | Intel Mac |
| Windows | `hkustgzconnect-<版本>-win-x64.exe` | Windows 10/11 x64 |
| Linux | `hkustgzconnect-<版本>-linux-x86_64.AppImage` | 主流 x86_64 桌面发行版 |

### macOS 安装

打开 dmg，把应用拖入“应用程序”；升级时对同名应用选择“替换”，应用数据会保留。
如果 macOS 提示“无法验证开发者”或应用
“已损坏”，可以：

1. 在 Finder 中右键点击应用，选择“打开”，然后再次确认；或
2. 打开“系统设置”→“隐私与安全性”，在相应提示处选择“仍要打开”。

### Windows 安装

运行下载的 exe。升级时直接运行新版安装器；它会复用已登记的当前用户安装目录并覆盖旧版程序，
不会删除设置、收藏或凭据。如果 SmartScreen 出现提示，点击“更多信息”→“仍要运行”。

### Linux 使用

```bash
chmod +x hkustgzconnect-<版本>-linux-x86_64.AppImage
./hkustgzconnect-<版本>-linux-x86_64.AppImage
```

如果系统没有启用 FUSE，可以使用：

```bash
./hkustgzconnect-<版本>-linux-x86_64.AppImage --appimage-extract-and-run
```

Linux 只有在系统提供 Secret Service/密钥环时才会保存密码；没有安全密钥环时，
应用会要求每次启动重新输入，不会把密码明文写入磁盘。
AppImage 是独立文件，下载新版后请用它替换旧 AppImage；应用数据目录不会随文件替换而删除。

## 最简单的使用方法

1. 打开 HKUST(GZ) Connect。
2. 输入学校 VPN 账号和密码。
3. 点击“登录并连接”，等待状态变为“已连接”。
4. 点击“打开校园网站”。

输入框可以粘贴完整的校内网址；留空则打开学校主页。校园浏览器支持多个标签页，
常用快捷键包括：

- `⌘/Ctrl+T`：新建标签页；
- `⌘/Ctrl+W`：关闭当前标签页；
- `⌘/Ctrl+L`：定位到地址栏。

访问 HPC 等仅能由校园内部 DNS 解析的域名时，无需手动填写 DNS。应用会优先使用
学校在认证会话中下发的 DNS，并让查询只经过校园隧道，不会修改电脑的系统 DNS。
如果校园 DNS 的 UDP 响应被截断，应用会在同一校园 DNS 上自动改用隧道内 TCP，
不会回退到公共或系统 DNS。

## 在其他软件中访问校园网络

1. 登录并连接后，打开**控制塔 → 在其他软件中访问校园网络**。
2. 点击**复制 AI 配置提示词**，粘贴给你信任、能读取本机文件并操作电脑的 AI。
3. 让它检查现有设置，仅将校园网站和已确认的 HPC、SSH 等校内目标交给本机接口，同时验证日常浏览器、VS Code、Codex 等的访问和原有公网路径。

提示词包含本机可读的绝对路径。点**查看本地文档**可以先核对内容。若 AI 无法读取该文件，可点击
提示下方的**复制完整接入文档**。其中含本机规则和路径，请核对后再分享。
[随应用附带的说明](desktop/network-integration.md)不含设备数据，控制塔生成的副本会附上当前规则、端口和认证模式。
应用本身不调用 AI 服务，也不会替你改写第三方配置。

SOCKS5 收到的请求全部进入校园隧道，分流要在客户端完成。不要将它设成全局代理。
切换学校、迁移工作区或移动应用后请重新复制提示词。更改规则、端口或认证后，重新读取本地文档并更新外部软件。
Linux 上，AppImage 重新挂载后，引用应用内 SSH 助手的配置需要更新路径。若严格认证下需要固定路径，
可按 [AppImage 官方解包说明](https://docs.appimage.org/user-guide/run-appimages.html#extract-the-contents-of-an-appimage)
将已核验的完整应用解包到用户私有目录，固定使用其中的 `AppRun`，升级时整体更新。

## 其他 EasyConnect 网关（2.0.4 起）

在登录页选择“其他学校”后，可填写
`主机:端口`、HTTPS 网关地址，或只用于跳转的 HTTP/HTTPS 入口。应用先检查入口，
显示最终 HTTPS 网关；只有确认并切换到独立配置后，才向该网关提交登录凭据。

自签名网关通常不需要手填指纹：应用自动获取证书，并显示“首次信任并添加”。
确认目标网关后，证书会在本机保存并自动比对；证书变化后会拒绝连接，不会关闭全局
证书校验。首次信任本身不能证明服务器身份；管理员提供的指纹仍可在高级选项指定。
当前生产协议仍是 EasyConnect 密码认证与 Modern L3；验证码、OTP、SSO 和其他 VPN
协议不能仅凭网关识别成功就视为支持。跳转目标变化时需重新检查并确认。

## 选择“校园隧道”还是“直连”

校园浏览器会按域名自动选择网络路径：

- **校园隧道**：校内网站、HPC、图书馆及其他校园资源；
- **直连**：Outlook、Canvas 等与学校合作但实际位于公网的服务。

如果某个网页打不开，可以点击地址栏旁的路径选择器切换。选择会立即保存在本机，
以后打开同一域名时自动沿用；在“网络规则”中还可以选择是否包含全部子域名。

例如：

- `hpc2login.hpc.hkust-gz.edu.cn` 应选择“校园隧道”；
- `outlook.office.com` 和 `hkust-gz.instructure.com` 应选择“直连”。

这些规则只影响校园浏览器和应用生成的外部工具配置，不改变 Safari、Chrome、Edge 或系统
网络设置。

## 校园工作台

从侧栏进入**校园工作台**，按 `Ctrl+K`（macOS 用 `⌘K`）即可搜索当前视图。

- **官方服务台**里可以按类别找应用和办事事项。点星标，把常用入口收藏到自己的分类。
- **我的分类**里可以新建分类、添加网站。点**整理分类与网站**调整卡片位置。
- 点**打开校园浏览器**进入独立窗口。打开需要登录的服务后，按学校页面提示完成验证。

自定义网站保存在当前电脑。想减少背景模糊或动画，可以在系统辅助功能中降低透明度或减少动态效果。

## 保存校园网站密码

在 HTTPS 登录页成功登录后，校园浏览器会询问是否保存密码。只有用户明确点击
“保存”才会写入本机；修改密码、重置密码和登录失败页面不会被当成成功登录保存。
无用户名证据且未明确标注 `current-password` 的单一 secret 输入框也不会被自动填充或保存。

密码按网站来源分别保存，并由 macOS Keychain、Windows DPAPI 或 Linux Secret
Service 保护。地址栏旁的密码按钮可以填入或删除当前网站的凭据。项目维护者无法
读取这些密码，密码也不会进入日志或诊断信息。

## 设置与本地 SOCKS 端口

默认 SOCKS5 地址为 `127.0.0.1:1080`，端口可在设置中修改。它只监听本机，
不会向校园网或局域网开放。

桌面应用新安装默认关闭“严格本地代理认证”，兼容不支持认证的 SOCKS5 客户端。
关闭时同机其他程序或用户也可能使用代理；共享电脑可手动开启。
手动导出入口位于控制塔的“手动配置与其他选项”中。
已经保存的严格或兼容选择会保留。独立根目录 CLI 继续使用认证，不受桌面开关影响。

修改 SOCKS 端口后，需要重新生成并更新外部软件的配置。

## Clash / Mihomo

访问校内网站不需要 Clash。只有需要让其他应用按规则进入校园隧道时才需要配置。

1. 用户自行安装并配置 Clash、Clash Verge Rev 或 Mihomo；本应用不下载或安装第三方软件。
2. 先连接 HKUST(GZ) Connect。
3. 在“控制塔”→“手动配置与其他选项”的 Clash / Mihomo 导出中选择分流方式：
   - “仅转发匹配的网站规则”：合并到现有配置，保留原互联网节点、代理组、DNS 和兜底规则；不是完整订阅。
   - “独立网关配置”：导出可直接替换使用的最小配置，在 `127.0.0.1:7890` 监听（若应用 SOCKS 端口为 7890，则监听 7891）；未匹配的 TCP 请求交给当前 EasyConnect 网关，由网关执行自身策略，无需逐站添加规则。
4. 点击“复制”或“保存文件”，确认预览后自行在客户端合并或启用。本应用不会切换 Clash。

独立网关配置适用于支持 `NETWORK` 规则的 Mihomo / Clash Meta，保留明确的直连例外，
拒绝其余 UDP，避免 TCP-only 节点不支持 UDP 时回退直连。它不意味着该网关允许所有互联网访问。
域名通过 SOCKS 交给引擎时，可使用当前可用的校园 DNS。已被第三方解析为 IP 的请求不会被还原为域名。

请以控制塔生成的规则为准。未确认的私网地址段不会自动视为校园网，按需添加学校确认的服务器地址。
为保留现有公网路径，只合并匹配规则，并核对直连例外是否符合原来的设置。

建议使用 Clash 规则模式，不需要为本项目开启 TUN，也不需要改写系统 DNS。生成的
配置包含可借用本机校园隧道的本地凭据（不是学校 VPN 密码），请勿上传、同步或分享。

## VS Code Remote-SSH

HKUST(GZ) Connect 不安装 VS Code、Remote-SSH 扩展或 SSH 客户端。有需要的高级用户先自行安装
VS Code 和 Remote-SSH，再由本应用生成标准 SSH `ProxyCommand` 片段。

1. 连接 HKUST(GZ) Connect。
2. 在“控制塔”→“手动配置与其他选项”中复制“VS Code Remote-SSH 配置片段”。
3. 把片段粘贴到 `~/.ssh/config`，并替换 `Host`、`HostName` 和 `User`。
4. 在 VS Code Remote-SSH 中选择该 `Host`。

```sshconfig
Host hkustgz-hpc
    HostName <学校确认的主机名或地址>
    User <你的校园用户名>
    # 保留应用生成的 ProxyCommand
```

片段只引用应用包内的 helper 和本机私有凭据文件，不包含学校 VPN 密码。应用不会自动编辑
`~/.ssh/config`、安装扩展或启动 VS Code。

## 常见问题

- **同一账号可以同时连接两台 Mac 吗？** 取决于学校网关的账号/用户组并发策略及
  隧道地址分配；目前未完成学校双机验收，不能保证支持。若第二台上线后第一台掉线，
  请勿反复重连互相抢占，先请管理员确认策略。详见[多设备连接说明](docs/product/multi-device-connections.md)。
- **连接后普通上网会变慢吗？** 不会。只有校园浏览器和明确配置了本地代理的应用
  会进入校园隧道。
- **需要安装 Chrome 或 Clash 吗？** 不需要。校园浏览器已经包含在应用中，Clash
  只是高级可选项。
- **会修改或抢占系统 DNS 吗？** 不会。校园内部 DNS 查询只在用户态校园隧道内
  完成。
- **退出后需要恢复网络吗？** 不需要，应用没有修改系统代理、默认路由或 DNS。
- **断网后会自动连接吗？** 2.0.4 起，在启用“自动重连”且重试次数大于 0 时，
  会在网络恢复后自动连接；网关暂时不可达时持续低频重试，无需再次点击开关。
  手动断开或账号密码被明确拒绝后会停止。
- **连接成功但网站打不开怎么办？** 先确认网址完整且路径选择正确。校内网站选择
  “校园隧道”，Outlook、Canvas 等公网合作服务选择“直连”，然后重新加载。
- **HPC 域名提示 DNS 失败怎么办？** 先断开并重新连接，让应用重新取得学校 DNS；
  若仍失败，请从“通知”复制脱敏日志并联系维护人员，不要把账号或密码发给他人。
- **端口被占用怎么办？** 在设置中换一个未使用端口，保存并重连，然后重新生成外部
  工具配置。
- **学校启用 MFA 后能直接使用吗？** 校园网站 MFA 页面会按普通网页继续显示，且
  不会把验证码当密码保存或自动填入校园密码。VPN 网关本身的 MFA 目前没有经过
  学校真实协议验证；代码已具备通用 challenge UI，但在取得脱敏证据前仍会安全
  拒绝未知认证方式，不代表已经支持学校 Gateway MFA。
- **日志会一直增长吗？** 不会。日志最多保留 3 天，同时有文件大小上限和轮转。

## 隐私说明

- VPN 密码和校园网站密码只保存在用户自己的电脑上；
- 密码、Cookie、token 和完整认证响应不会写入日志；
- 日志默认脱敏，并受 3 天保留期限和文件大小限制；
- 自定义网站、域名规则和浏览记录不会同步给项目维护者；
- SOCKS 端口始终只绑定 `127.0.0.1`；
- 应用不会修改系统 DNS、系统代理、默认路由或其他浏览器配置。

## 参与贡献与安全报告

参与开发前请阅读 [`CONTRIBUTING.md`](CONTRIBUTING.md) 和适用目录中的
[`AGENTS.md`](AGENTS.md)。安全漏洞请按 [`SECURITY.md`](SECURITY.md) 私下报告，
不要在公开 Issue 中提交账号、密码、验证码、Cookie、token 或个人信息。

---

# English

## What it does

HKUST(GZ) Connect provides off-campus access to HKUST(GZ) campus websites and
servers. It includes a multi-tab Campus Browser, so ordinary users do not need
Clash, manual proxy settings, or system DNS changes: connect and click
**Open Campus Site**.

Only Campus Browser and applications explicitly configured to use the local
proxy endpoint are affected. The app does not change system DNS, the global
proxy, the default route, or the network behavior of other browsers.

> If HKUST(GZ) Connect is useful, please consider giving the project a ⭐ Star
> on GitHub. Thank you!

## Download

Download the latest build from
[GitHub Releases](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/latest).

| Platform | Asset | Devices |
| --- | --- | --- |
| macOS Apple Silicon | `hkustgzconnect-<version>-mac-arm64.dmg` | M1/M2/M3/M4 |
| macOS Intel | `hkustgzconnect-<version>-mac-x64.dmg` | Intel Macs |
| Windows | `hkustgzconnect-<version>-win-x64.exe` | Windows 10/11 x64 |
| Linux | `hkustgzconnect-<version>-linux-x86_64.AppImage` | Mainstream x86_64 desktops |

### macOS

Open the dmg and drag the app into Applications. When upgrading, choose
**Replace** for the existing app; application data is preserved. If macOS says
the developer cannot be verified or the app is damaged:

1. Right-click the app in Finder, choose **Open**, and confirm; or
2. Open **System Settings → Privacy & Security** and choose **Open Anyway**.

### Windows

Run the downloaded exe. For an upgrade, run the new installer directly: it
reuses the registered per-user install directory and replaces the old program
files without deleting settings, favorites, or credentials. If SmartScreen
appears, choose **More info → Run anyway**.

### Linux

```bash
chmod +x hkustgzconnect-<version>-linux-x86_64.AppImage
./hkustgzconnect-<version>-linux-x86_64.AppImage
```

Without FUSE, use `--appimage-extract-and-run`. Linux saves passwords only when
a Secret Service/keyring backend is available; otherwise the password must be
entered on each start and is never persisted as plaintext.
An AppImage is a standalone file, so replace the old AppImage with the newly
downloaded one; replacing it does not remove the application data directory.

## Easiest setup

1. Open HKUST(GZ) Connect.
2. Enter the campus VPN username and password.
3. Click **Sign In & Connect** and wait for **Connected**.
4. Click **Open Campus Site**.

Paste a complete campus URL into the field, or leave it empty to open the
university home page. Campus Browser supports multiple tabs and these shortcuts:

- `Cmd/Ctrl+T`: new tab;
- `Cmd/Ctrl+W`: close the current tab;
- `Cmd/Ctrl+L`: focus the address bar.

Campus-only names such as HPC hosts need no manual DNS setup. The app prefers
DNS supplied by the authenticated school session and sends those queries only
through the campus tunnel without changing operating-system DNS.
If a campus DNS UDP response is truncated, the app retries that same campus
resolver over tunnel TCP and never falls back to a public or system resolver.

## Access the campus network in other apps

1. Sign in, connect and open **Control Tower → Access the campus network in other apps**.
2. Click **Copy AI setup prompt** and paste it into a trusted AI tool that can read local files and operate this computer.
3. Have it check existing settings, route only campus sites and confirmed HPC or SSH destinations through Connect, and verify access in your browser, VS Code and Codex while preserving the original routes for other traffic.

The prompt includes an absolute path. Use **View local guide** to review the file first.
If the tool cannot read local files, click **Copy full guide** below the prompt button.
Review the local rules and paths before sharing. Control Tower adds your rules, port and authentication
mode to a local copy of the [bundled instructions](desktop/network-integration.md).
Connect does not call an AI service or edit third-party settings.

The SOCKS5 endpoint tunnels every request it receives. Apply split routing in the client and avoid using it as a global proxy.
Copy a new prompt after switching schools, migrating workspaces or moving the app. Reread the guide and update external
settings after rule, port or authentication changes. If SSH uses the bundled helper, update its path after an AppImage remount.
For a stable path with strict authentication on Linux, optionally [extract the verified AppImage](https://docs.appimage.org/user-guide/run-appimages.html#extract-the-contents-of-an-appimage)
into a private directory and consistently launch its `AppRun`. Replace the entire extracted application on upgrades.

## Other EasyConnect gateways (2.0.4+)

Select Other School on
the login page and enter host:port, an HTTPS gateway, or an HTTP/HTTPS redirect
entry. The app checks and displays the final HTTPS origin before creating and
switching to an isolated Profile. Credentials are never sent to the entry or
over HTTP.

For an eligible self-signed gateway, the app observes the certificate and asks
you to trust it on first use; manual fingerprint entry is normally unnecessary.
Trust applies only to the confirmed origin and certificate; a changed certificate
blocks connection without disabling global verification. First-use trust alone
does not prove server identity. An administrator-provided fingerprint remains
an optional advanced setting. Production support remains EasyConnect password authentication
and Modern L3, not arbitrary VPN protocols, CAPTCHA, OTP or SSO. A changed
redirect target requires another check and confirmation.

## Campus tunnel or Direct

Campus Browser chooses a route per domain:

- **Campus tunnel** for internal websites, HPC, the library, and other campus
  resources;
- **Direct** for public partner services such as Outlook and Canvas.

If a page does not open, use the route selector beside the address bar. The
choice is saved immediately on this computer and reused for that domain. The
Network Rules manager can optionally include every subdomain.

Examples:

- `hpc2login.hpc.hkust-gz.edu.cn` should use **Campus tunnel**;
- `outlook.office.com` and `hkust-gz.instructure.com` should use **Direct**.

These rules affect Campus Browser and generated external-tool configurations only. They do not
change Safari, Chrome, Edge, or system network settings.

## Campus Workspace

Choose **Workspace** in the sidebar. Press `Ctrl+K` or `⌘K` on macOS to search the current view.

- Find apps and requests in **Official Services**. Select a star to save an entry to a category.
- In **My Categories**, use **New category** or **Add site**. Choose **Organize categories & sites** to rearrange cards.
- Choose **Open Campus Browser** to open a separate window. Follow the school sign-in prompts for services that require them.

Custom sites stay on this computer. The workspace follows the system's reduced transparency
and reduced motion preferences where available.

## Saving website passwords

After a successful HTTPS login, Campus Browser can ask whether to save the
credential. Nothing is stored unless the user explicitly chooses **Save**.
Password-change, reset, and failed-login forms are excluded.
Single secret fields without username evidence or explicit `current-password`
semantics are also excluded from autofill and capture.

Credentials are isolated per website origin and protected by macOS Keychain,
Windows DPAPI, or Linux Secret Service. The password button beside the address
bar can fill or remove the credential for the current site. Passwords never
enter logs or diagnostic information and cannot be read by the maintainer.

## Settings and local SOCKS endpoint

The default SOCKS5 endpoint is `127.0.0.1:1080`; its port can be changed in
Settings. It listens only on the local computer and is never exposed to the LAN.

New desktop installations leave **Strict local proxy authentication** off for compatibility
with clients that cannot authenticate. This allows other local processes or users to use the
tunnel. Consider enabling strict authentication on shared computers. Upgrades preserve your
existing choice. The standalone CLI continues to require authentication.

After changing the SOCKS port, generate and update the external configuration again.

## Clash / Mihomo

Clash is not required for campus websites. Configure it only when another
application needs rule-based access to the campus tunnel.

1. Install and configure Clash, Clash Verge Rev, or Mihomo yourself. Campus
   Connect never downloads or installs third-party software.
2. Connect HKUST(GZ) Connect.
3. In **Control Tower** → **Manual setup and other options**, choose the routing mode:
   - **Matching rules only**: merge with existing proxies, groups, DNS and fallback rules; this is not a complete subscription.
   - **Standalone gateway config**: a minimal replaceable profile listening on `127.0.0.1:7890` (7891 if the app's SOCKS port is 7890); send unmatched TCP requests to the connected EasyConnect gateway, which applies its own policy. No per-site rules are needed.
4. Click **Copy** or **Save File**, confirm the preview, then activate or merge it yourself. Campus Connect never switches Clash.

The standalone gateway config requires a Mihomo / Clash Meta core supporting `NETWORK` rules. Explicit direct
exceptions remain; unmatched UDP is rejected to avoid a TCP-only node silently falling back to
DIRECT. It does not imply that the gateway permits arbitrary internet access. When SOCKS carries
a hostname, Engine can use available campus DNS. A destination already resolved to an IP cannot be converted back.

Use the rules generated by Control Tower. No unverified private range is assumed to be campus space.
Add specific confirmed server addresses as needed. Merge matching rules only and review direct exceptions
against the existing policy to preserve non-campus traffic.

Rule mode is recommended. TUN mode and system DNS rewriting are unnecessary.
The generated configuration contains a local credential that can use your
campus tunnel; it is not the school VPN password, but it must not be uploaded,
synced, or shared.

## VS Code Remote-SSH

Campus Connect does not install VS Code, the Remote-SSH extension, or an SSH
client. Advanced users install VS Code and Remote-SSH themselves, then let the
app generate a standard SSH `ProxyCommand` snippet.

1. Connect HKUST(GZ) Connect.
2. In **Control Tower** → **Manual setup and other options**, copy the **VS Code
   Remote-SSH snippet**.
3. Paste it into `~/.ssh/config` and replace `Host`, `HostName`, and `User`.
4. Select that `Host` from VS Code Remote-SSH.

```sshconfig
Host hkustgz-hpc
    HostName <confirmed-campus-host-or-address>
    User <campus-username>
    # Keep the ProxyCommand generated by the app.
```

The snippet references only the packaged helper and an owner-only local
credential file; it does not contain the school VPN password. The app never
edits `~/.ssh/config`, installs extensions, or launches VS Code automatically.

## FAQ

- **Can two Macs connect with the same account simultaneously?** This depends on
  gateway account/group concurrency and tunnel address allocation. Campus two-device
  acceptance is not yet complete. If starting B disconnects A, avoid repeated
  reconnect attempts and ask the administrator to confirm the effective policy.
  See [multi-device connections](docs/product/multi-device-connections.md).
- **Will ordinary browsing become slower?** No. Only Campus Browser and apps
  explicitly configured for the local endpoint use the tunnel.
- **Are Chrome or Clash required?** No. Campus Browser is included; Clash is an
  optional advanced integration.
- **Does the app take over system DNS?** No. Internal DNS queries stay inside
  the userspace campus tunnel.
- **Must the network be repaired after quitting?** No system proxy, route, or
  DNS setting was changed.
- **Will it reconnect after an outage?** Version 2.0.4 and later reconnect when
  Auto Reconnect is enabled and the retry count is above zero. A temporarily
  unreachable gateway keeps retrying at a low rate. Manual disconnect and an
  explicit account/password rejection stop recovery.
- **Connected, but a page does not open?** Verify the full URL and route. Use
  Campus tunnel for internal sites and Direct for Outlook, Canvas, and other
  public partner services, then reload.
- **HPC reports a DNS failure?** Disconnect and reconnect once so the app can
  obtain the school DNS policy again. If it still fails, copy the redacted log
  from Notifications and contact support; never send anyone your password.
- **The port is already in use?** Choose another port in Settings, reconnect,
  and regenerate the external-tool configuration.
- **Will school MFA work automatically?** Campus-site MFA pages continue as
  normal web pages, and their codes are excluded from password save/autofill.
  VPN-gateway MFA has not been validated against a real school protocol. The
  generic challenge UI is ready, but unknown gateway methods still fail closed
  until sanitized evidence exists; this is not a claim of Gateway MFA support.
- **Do logs grow forever?** No. Logs have a three-day retention period, file
  size limits, and one rotated file.

## Privacy

- VPN and website passwords remain on the user's computer;
- passwords, cookies, tokens, and full authentication responses are not logged;
- redacted logs have a three-day retention period and strict size limits;
- shortcuts, routing rules, and browsing records are not synchronized with the
  maintainer;
- the SOCKS endpoint binds only to `127.0.0.1`;
- the app does not modify system DNS, the global proxy, the default route, or
  other browser settings.

## Contributing and security reports

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) and the applicable [`AGENTS.md`](AGENTS.md)
before contributing. Report vulnerabilities privately through [`SECURITY.md`](SECURITY.md);
never put accounts, passwords, OTPs, cookies, tokens or personal data in a public issue.

## License

GPL-3.0-only.
