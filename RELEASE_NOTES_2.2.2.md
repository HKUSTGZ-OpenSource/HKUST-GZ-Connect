# HKUST(GZ) Connect 2.2.2

- Status: Release candidate; installation files are available only after publication
- Owner: Project maintainers
- Last verified: 2027-01-01 (Asia/Singapore)
- Applies to: application version 2.2.2, Android versionCode 2002002

## 中文

### Android 连接修复

- 修复原生引擎在校园认证前退出的问题：旧版使用的标准库文件锁接口在 Android 上返回“不支持”。改用支持 Android 的非阻塞文件锁，并保留独占访问要求。
- 覆盖升级时恢复官方 2.2.0／2.2.1 失败启动留下的空锁状态。初始化进度先写入持久标记；正常映射记录继续保留，已初始化后丢失或损坏的记录仍会拒绝使用。
- 持续接收数据的 UDP 连接会按双向有效流量计算空闲时间，修复手机超过 60 秒没有发送数据时，仍有下行数据的连接被提前关闭的问题。
- 系统限制当前底层网络时，应用会结束并清理该次连接，显示可重试的网络状态。旧连接的网络回调无法结束后续新连接。

### 手机界面与交互

- 旋转屏幕、改变窗口或重建界面后，保留服务搜索词和“仅校园网络”筛选。
- 阅读指南时保留滚动位置。从文件选择器或后台返回可以继续阅读；主动关闭指南后不会再次自动打开。
- 小屏幕和大字体下，为顶部品牌和操作留出空间。通用弹窗与登录框使用统一的暖白、深蓝、圆角和触控尺寸。
- 页面进入后台时结束标题过渡动画，回来后文字保持完整显示。

### 版本与更新提醒

- **桌面端：** 在设置中开启或关闭新版本提醒。发现新版后显示提醒，可以查看发布页、稍后处理或跳过该版本。
- **Android：** 在「指南 → 版本与更新」查看当前版本、检查更新和设置提醒。只在正式发布的 Android 安装包就绪后提示更新。
- 关闭提醒或跳过某个版本后，仍可手动检查并打开下载页。跳过仅针对选定版本，后续新版本仍可提醒。
- 自动检查失败不会弹出错误窗口；手动检查会显示结果和重试入口。下载和安装由用户确认。
- 版本比较使用程序版本和发行 tag，发行展示名称中的文字不影响更新判断。

### 安装与验证

本文件描述 2.2.2 候选代码，尚不代表安装包已发布。正式安装包以[发布页](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases)实际列出的文件为准。Android 正式发行继续使用项目原有签名证书，以便覆盖升级。

桌面已有设置可以继续读取。保持默认提醒选项时，后台检查保存的设置仍兼容 2.2.1。关闭提醒或跳过版本会保存新增偏好；2.2.1 无法读取这些非默认字段，不能只替换旧程序来回退。回退与数据恢复要求见[更新偏好兼容说明](docs/adr/0042-update-reminder-persistence.md)。

源码、离线回归、Android 模拟器和真实手机的结果分别记录。本轮已定位到文件锁接口会阻断 Android 引擎在认证前的初始化，并修复这一确定性问题。离线用例检查真实登录表单提交，以及打包引擎的新安装、旧版空锁恢复和本地状态重新打开。具体设备上的真实校园认证、TUN 建立、网络切换与后台运行仍需对应场景验证；模拟器通过不等同于已完成校园登录。

## English

### Android connection fixes

- Fix an engine startup failure before campus authentication: the pinned standard-library file-lock API returned unsupported on Android. Use an Android-supported nonblocking file lock while retaining exclusive ownership.
- Recover the empty lock state left by failed starts of the official 2.2.0/2.2.1 Android releases. Persist initialization progress before creating usable mappings, retain valid mappings, and continue to reject missing or damaged initialized records.
- UDP inactivity now follows valid traffic in both directions. A flow receiving continuous server traffic is no longer closed merely because the phone has not sent data for 60 seconds.
- When Android blocks the connection's underlying network, Connect retires that session and presents a retryable network state. Callbacks from a retired connection cannot stop its replacement.

### Mobile interface and interaction

- Preserve the public service query and campus-only filter across rotation and Activity recreation.
- Restore the guide and its reading position after the document picker or a background transition. An intentionally dismissed guide stays closed.
- Make room for the brand and controls on compact screens and with large text. Align system prompts and login dialogs with the warm white, navy and rounded visual design.
- Finish title transitions when the page stops so returning text is fully visible.

### Version checks and reminders

- **Desktop:** Enable or disable update reminders in Settings. A new release can be opened, deferred or skipped.
- **Android:** Open **Guide → Version & updates** to see the installed version, check manually and manage reminders. An automatic offer requires a published Android APK.
- Manual checks and release-page access remain available when reminders are disabled or a version is skipped. Skipping applies only to that version.
- Background failures stay quiet; manual checks show their result and can be retried. Downloads and installation require user action.
- Version comparison uses the application version and release tag rather than the release's display name.

### Installation and evidence

These notes describe candidate source, not an already published installer. Use the files actually listed on the [release page](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases). The Android release must retain the project's existing signing certificate for in-place upgrades.

Existing desktop settings remain readable. With default reminder choices, background-check saves also remain readable by 2.2.1. Disabling reminders or skipping a version stores new preferences that 2.2.1 cannot read, so replacing only the binary is not a supported downgrade in that state. See the [preference compatibility record](docs/adr/0042-update-reminder-persistence.md) for rollback and data-restoration requirements.

Source, offline, emulator and physical-device evidence are recorded separately. The unsupported file-lock API has been identified and corrected as a deterministic blocker before Android engine authentication. Offline cases exercise real login-form submission and the packaged engine's fresh initialization, legacy empty-lock recovery and state reopening. Campus authentication, TUN establishment, device-specific roaming and background behavior still require those actual scenarios; emulator acceptance is not a successful campus login.
