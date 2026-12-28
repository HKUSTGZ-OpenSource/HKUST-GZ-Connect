<div align="center">

<img src="desktop/assets/logo.svg" alt="HKUST(GZ) Connect" height="78" />

# HKUST(GZ) Connect

在校外访问港科广的校园网站和服务器<br>
Access HKUST(GZ) websites and servers from off campus

[中文](#中文) · [English](#english)

</div>

# 中文

HKUST(GZ) Connect 是面向香港科技大学（广州）的非官方开源客户端。在电脑上，你可以直接用**校园浏览器**查课表、找服务，也可以让**自己的 AI 助手**为常用软件配置校内访问，日常上网仍走原来的路径。

> **AI 配置和 Android 预览版需要 [2.2.0](RELEASE_NOTES_2.2.0.md) 或更新版本。** 请在[发布页](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases)选择对应安装包，尚未列出时请等待发布。此前的 [2.1.0 桌面版](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.1.0) 提供校园浏览器，不含这两项新功能。

<p align="center">
  <img src="docs/engineering/assets/2026-12-28/desktop/workspace-after.png" alt="校园工作台，含搜索栏与常用服务 / Campus Workspace with search and services" width="100%" /><br />
  <sub>2.2.0 校园工作台 · 离线示例 / Campus Workspace · Offline example</sub>
</p>

## 在电脑上使用

1. 从[发布页](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases)下载安装对应版本。Mac 按 Apple 芯片或 Intel 选择 DMG，Windows 10/11 x64 选择 EXE，Linux x86_64 选择 AppImage。
2. 打开应用，输入学校 VPN 账号和密码，点击**登录并连接**，等待显示**已连接**。
3. 需要访问校园网站时，点**打开校园网站**。在校园浏览器里搜索服务、打开多个标签页，或直接输入网址。无需 AI，也无需修改系统网络设置。

## 安装时遇到系统提示

安装不需要你提供开发者密钥或证书。先核对发布页列出的文件名、架构和 SHA-256 摘要，再按这台设备的实际提示处理。

| 系统 | 2.2.0 安装与首次打开 |
| --- | --- |
| macOS | 从 DMG 将应用拖入“应用程序”。本版仅使用 ad hoc 签名，未经过 Apple 公证。若提示无法验证开发者或 Apple 无法检查应用，尝试打开后，按 [Apple 指南](https://support.apple.com/zh-cn/102445)在**系统设置 → 隐私与安全性 → 仍要打开**中为此应用确认。 |
| Windows | 本版未使用受信任的发布者证书签名。打开 EXE；若普通 SmartScreen 提示“Windows 已保护你的电脑”，确认来源后可选**更多信息 → 仍要运行**（系统提供此选项时）。参见 [Microsoft 说明](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)。 |
| Linux | 给下载的 AppImage 文件添加“允许作为程序执行”的权限，再打开。各发行版的菜单名称可能不同。 |

以上确认适用于开发者身份或信誉提示。若出现“已损坏”、恶意软件、[Smart App Control](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions) 或组织策略拦截，请保留完整提示并联系维护者或设备管理员。保持系统安全防护开启。

<details>
<summary>复制给 AI：分析这台设备的安装步骤</summary>

```text
请根据以下信息，帮我安装 HKUST(GZ) Connect 2.2.0：
系统及版本：[填写]
芯片 / CPU 架构：[填写；不清楚时先教我查看]
安装包文件名与下载地址：[填写]
完整系统提示：[粘贴文字或附截图；没有则写“无”]
项目发布页：https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases

请先查阅该版本发布说明及系统官方安装文档，核对文件架构、来源、
发布的 SHA-256 和签名状态，再解释提示原因并给出适用于此设备的步骤。
安装不需要我提供开发者签名密钥。仅使用系统为这个应用或 APK 安装来源
提供的允许选项，保持系统安全防护开启并保留现有应用数据。
遇到损坏、恶意软件、设备管理策略或开发者验证限制时，先说明限制和
应联系谁处理。不要索要密码、验证码或私钥。
```

</details>

## 让 AI 配置常用软件 · 2.2.0

想在日常浏览器打开校内网页，或用 VS Code 通过 SSH 连接校内服务器？连接后打开**控制塔 → 在其他软件中访问校园网络**，点**复制 AI 配置提示词**，粘贴给你信任、能读取本机文件并操作这台电脑的 AI 助手。

提示词附上本机文档的路径。AI 可以按这个路径读取[内置指南](desktop/network-integration.md)的本地副本，了解当前端口、认证方式和分流规则。让助手先检查现有设置，只为已确认的校内目标配置访问，保留其他流量的原有路径。

你可以先点**查看本地文档**。Connect 不会自动发送内容给 AI。请勿分享密码或验证码。切换学校或移动应用后重新复制提示词。

## Android 预览版 · 2.2.0

在手机上搜索服务，用常用浏览器打开。直连服务无需连接。访问校内服务时，按提示授权 Android VPN 并登录。首页的**指南**可离线阅读、复制或保存。

面向 Android 10 及以上的 ARM64 和 x86_64 设备，目前仅在模拟器验证。同一用户或工作资料只能使用一个 VPN，授权可能断开已有 VPN。请按[手机指南](android/README.md#使用指南)核对签名，只安装发布页列出的签名 APK。

发布 APK 使用项目固定的自签名发布证书，用户无需自行签名。打开 APK 后如系统询问，可为打开文件的浏览器或文件管理器启用**允许来自此来源的应用**，返回完成安装后即可关闭该权限；参见 [Android 安装说明](https://support.google.com/pixelphone/answer/7391672?hl=zh-Hans)。保持 Play Protect 开启。菜单因设备而异；部分地区或设备还可能要求[开发者验证](https://developer.android.com/developer-verification/guides)，遇到此类限制请把完整提示反馈给维护者。

## 兼容性与帮助

主要面向港科广。桌面端的其他学校接入要求兼容 EasyConnect 密码认证和 Modern L3。识别出网关不代表支持验证码、OTP 或单点登录。

[兼容范围](docs/2.0-status.md) · [多设备连接](docs/product/multi-device-connections.md) · [文档](docs/README.md) · [参与贡献](CONTRIBUTING.md) · [安全报告](SECURITY.md) · [GPL-3.0-only](LICENSE)

---

# English

HKUST(GZ) Connect is an unofficial open-source client for the Hong Kong University of Science and Technology (Guangzhou). On desktop, use **Campus Browser** to check your timetable and find services, or ask **your own AI assistant** to set up campus access in the apps you already use. Keep your everyday internet traffic on its usual route.

> **AI setup and the Android preview require [2.2.0](RELEASE_NOTES_2.2.0.md) or later.** Choose your installer from [Releases](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases). If it is missing, wait for publication. The earlier [2.1.0 desktop release](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.1.0) includes Campus Browser and predates both features.

## Get started on desktop

1. Download the installer for your device from [Releases](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases). Choose the Apple silicon or Intel DMG for Mac, the EXE for Windows 10/11 x64, or the AppImage for Linux x86_64.
2. Open the app, enter your campus VPN credentials and select **Sign In & Connect**. Wait for **Connected**.
3. Select **Open Campus Site**. Search for services, open multiple tabs or enter a URL. You can use Campus Browser without AI or changes to your system network settings.

## Installation and system prompts

You do not need developer keys or certificates to install the app. Check the filename, architecture and SHA-256 digest listed in the release, then follow the prompt shown on your device.

| Platform | Installing and first opening 2.2.0 |
| --- | --- |
| macOS | Drag the app from the DMG into Applications. This version uses an ad hoc signature and is not notarized by Apple. If macOS cannot verify the developer or check the app, try opening it first, then follow [Apple's guide](https://support.apple.com/102445) to approve this app in **System Settings → Privacy & Security → Open Anyway**. |
| Windows | This version is not signed with a trusted publisher certificate. Open the EXE. If the ordinary SmartScreen “Windows protected your PC” prompt appears, verify the source and choose **More info → Run anyway**, when that option is available. See [Microsoft's explanation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation). |
| Linux | Give the downloaded AppImage permission to run as a program, then open it. Menu names vary between distributions. |

These confirmations apply to developer identity or reputation prompts. For a damaged-app warning, malware detection, [Smart App Control](https://support.microsoft.com/en-us/windows/security/threat-malware-protection/smart-app-control-frequently-asked-questions) or an organization policy block, keep the full message and contact the maintainers or device administrator. Leave system security protections enabled.

<details>
<summary>Copy to an AI assistant: work out the installation steps for this device</summary>

```text
Help me install HKUST(GZ) Connect 2.2.0 using these details:
Operating system and version: [fill in]
Chip / CPU architecture: [fill in, or first show me how to check]
Installer filename and download URL: [fill in]
Full system prompt: [paste the text or attach a screenshot; write “none” if absent]
Project releases: https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases

Read this version's release notes and the operating system's official installation
documentation first. Check the architecture, source, published SHA-256 and signing
status, then explain the prompt and give steps that apply to this device.
I do not need developer signing keys to install it. Use only the system's approval
options for this app or APK installation source. Preserve system security protections
and existing app data. For damage, malware, device-management policies or developer
verification restrictions, explain the limitation and who to contact first.
Do not ask for passwords, verification codes or private keys.
```

</details>

## Ask your AI assistant to set up other apps · 2.2.0

To open campus sites in your usual browser or connect to a campus server over SSH in VS Code, open **Control Tower → Access the campus network in other apps** while connected. Select **Copy AI setup prompt** and paste it into a trusted AI assistant that can read local files and configure this computer.

The prompt points to this computer’s copy of the [bundled guide](desktop/network-integration.md), including your current port, authentication mode and routing rules. Ask the assistant to check your existing settings and route only confirmed campus destinations through Connect. Keep all other traffic on its current path.

Select **View local guide** to review it first. Connect never sends the guide to an AI service automatically. Keep passwords and verification codes private. Copy a fresh prompt after switching schools or moving the app.

## Android preview · 2.2.0

Find services on your phone and open them in your usual browser. Direct services work without a VPN. For campus services, grant Android VPN permission and sign in. Open **Guide** on the home screen to read, copy or save the instructions offline.

The preview targets Android 10 and later on ARM64 and x86_64. Testing so far covers emulators only. Android permits one VPN per user or work profile, so granting permission may disconnect an existing VPN. Follow the [Android guide](android/README.md#user-guide) to check the signature. Install only a signed APK listed on the release page.

The release APK uses the project's fixed, self-signed release certificate; you do not sign it yourself. When opening the APK, Android may ask you to **Allow from this source** for the browser or file manager opening it. Enable that permission for this source, return to finish installation, and turn it off afterward if desired; see [Android's installation instructions](https://support.google.com/pixelphone/answer/7391672?hl=en). Keep Play Protect enabled. Menus vary by device, and some regions or devices may also require [developer verification](https://developer.android.com/developer-verification/guides). Send the full message to the maintainers if this blocks installation.

## Compatibility and help

The primary campus is HKUST(GZ). Other schools on desktop require compatible EasyConnect password authentication and Modern L3. Recognizing a gateway does not guarantee CAPTCHA, OTP or single sign-on support.

[Compatibility](docs/2.0-status.md) · [Multiple devices](docs/product/multi-device-connections.md) · [Documentation](docs/README.md) · [Contributing](CONTRIBUTING.md) · [Security reports](SECURITY.md) · [GPL-3.0-only](LICENSE)
