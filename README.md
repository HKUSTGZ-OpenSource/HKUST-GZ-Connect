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

## 让 AI 配置常用软件 · 2.2.0

想在日常浏览器打开校内网页，或用 VS Code 通过 SSH 连接校内服务器？连接后打开**控制塔 → 在其他软件中访问校园网络**，点**复制 AI 配置提示词**，粘贴给你信任、能读取本机文件并操作这台电脑的 AI 助手。

提示词附上本机文档的路径。AI 可以按这个路径读取[内置指南](desktop/network-integration.md)的本地副本，了解当前端口、认证方式和分流规则。让助手先检查现有设置，只为已确认的校内目标配置访问，保留其他流量的原有路径。

你可以先点**查看本地文档**。Connect 不会自动发送内容给 AI。请勿分享密码或验证码。切换学校或移动应用后重新复制提示词。

## Android 预览版 · 2.2.0

在手机上搜索服务，用常用浏览器打开。直连服务无需连接。访问校内服务时，按提示授权 Android VPN 并登录。首页的**指南**可离线阅读、复制或保存。

面向 Android 10 及以上的 ARM64 和 x86_64 设备，目前仅在模拟器验证。同一用户或工作资料只能使用一个 VPN，授权可能断开已有 VPN。请按[手机指南](android/README.md#使用指南)核对签名，只安装发布页列出的签名 APK。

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

## Ask your AI assistant to set up other apps · 2.2.0

To open campus sites in your usual browser or connect to a campus server over SSH in VS Code, open **Control Tower → Access the campus network in other apps** while connected. Select **Copy AI setup prompt** and paste it into a trusted AI assistant that can read local files and configure this computer.

The prompt points to this computer’s copy of the [bundled guide](desktop/network-integration.md), including your current port, authentication mode and routing rules. Ask the assistant to check your existing settings and route only confirmed campus destinations through Connect. Keep all other traffic on its current path.

Select **View local guide** to review it first. Connect never sends the guide to an AI service automatically. Keep passwords and verification codes private. Copy a fresh prompt after switching schools or moving the app.

## Android preview · 2.2.0

Find services on your phone and open them in your usual browser. Direct services work without a VPN. For campus services, grant Android VPN permission and sign in. Open **Guide** on the home screen to read, copy or save the instructions offline.

The preview targets Android 10 and later on ARM64 and x86_64. Testing so far covers emulators only. Android permits one VPN per user or work profile, so granting permission may disconnect an existing VPN. Follow the [Android guide](android/README.md#user-guide) to check the signature. Install only a signed APK listed on the release page.

## Compatibility and help

The primary campus is HKUST(GZ). Other schools on desktop require compatible EasyConnect password authentication and Modern L3. Recognizing a gateway does not guarantee CAPTCHA, OTP or single sign-on support.

[Compatibility](docs/2.0-status.md) · [Multiple devices](docs/product/multi-device-connections.md) · [Documentation](docs/README.md) · [Contributing](CONTRIBUTING.md) · [Security reports](SECURITY.md) · [GPL-3.0-only](LICENSE)
