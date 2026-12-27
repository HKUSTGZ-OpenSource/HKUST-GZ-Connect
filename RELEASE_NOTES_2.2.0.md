# HKUST(GZ) Connect 2.2.0 · 候选发布说明 / Draft release notes

| 项目 / Item | 内容 / Details |
| --- | --- |
| 状态 / Status | 草案，尚未发布 / Unpublished draft |
| 维护者 / Owner | Project maintainers |
| 核对日期 / Last verified | 2026-12-27 |
| 变更范围 / Scope | 相对 [2.1.2](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/v2.1.2/RELEASE_NOTES_2.1.2.md) 的候选变更 / Proposed changes since [2.1.2](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/v2.1.2/RELEASE_NOTES_2.1.2.md) |

## 中文

如果你使用的是 2.1.0，本次候选源码还包含 [2.1.1](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/v2.1.2/RELEASE_NOTES_2.1.1.md) 的引擎转发和校园 DNS 缓存优化，以及 [2.1.2](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/v2.1.2/RELEASE_NOTES_2.1.2.md) 的校外 DNS 解析与登录前备用网关切换改进。

### 用一段提示词配置校园访问

连接校园网络后，打开**控制塔 → 在其他软件中访问校园网络**，点击**复制 AI 配置提示词**。把提示词交给你信任、可以读取本机文件的 AI 工具，让它先检查现有设置，再为浏览器、VS Code、SSH 或 HPC 配置需要走校园隧道的目标。

- 提示词指向当前工作区的 `network-integration.md`。点击**查看本地文档**可以先核对端口、认证模式、DNS 和分流规则。如果工具无法读取本机文件，可选择**复制完整接入文档**。原有导出功能保留在**手动配置与其他选项**中。
- 指南不包含密码、令牌或本地代理密钥。分享前仍请检查其中的本机路径和校园规则。Connect 本身不会联系 AI 服务或改写第三方配置。
- **请在客户端按目标分流。** 本机 SOCKS5 接口会把收到的所有连接送入校园隧道。只将确认的校内目标交给它，其他流量沿用原有代理或直连路径。
- 指南记录生成时的连接状态。使用前请核对控制塔中的当前连接。切换学校或工作区后重新复制提示词，端口、规则或认证方式改变后请重新读取指南。Linux AppImage 重新挂载时，使用内置 SSH 助手的配置可能需要更新助手路径。

### 日常使用改进

- 保存登录信息时，双击登录按钮或连续按回车只会提交一次。如果在保存完成前注销，迟到的结果不会重新发起连接。
- 调整窗口大小时，控制塔的分流规则面板按可见宽度排列，避免反复调整布局。以相同宽度返回时会保留原有分栏。
- 登录、连接、校园工作台、控制塔和设置采用统一的导航与键盘焦点样式。在窄窗口和 200% 缩放下，常用操作更容易找到。校园浏览器会为书签管理和当前路由留出空间。
- 搜索学校服务时可以用上下方向键和 Esc。刷新数据或调整窗口大小时，展开的分类会保留阅读位置，键盘焦点尽量跟随原项目。收藏保存期间，连续点击同一颗星只提交一次。
- 按校园时间（UTC+8）进入周一后，工作台再次读取本周课表时不会复用上周尚未完成的请求。即使上周的请求稍后才返回，也不会覆盖本周课表。单独刷新课表时可以复用其他模块已经校验的数据。
- 断开或重连会取消上一轮的延迟和隧道检测，避免迟到的结果改变新连接的状态。断开后也会清除旧校园 IP 和延迟趋势。
- Windows 在本地盘符下支持更深的私有文件路径，减少升级时因路径达到 260 个字符而中断的情况，同时保留所有者、权限和链接检查。

### 当前验证范围

本轮一次实网尝试在网关预登录阶段返回 `GATEWAY_PRELOGIN_UNAVAILABLE`，未建立校园会话。校内资源访问和连接期间的公网分流仍待实测。多设备同时在线取决于学校网关策略。

macOS 两种架构的 DMG、Windows x64 安装程序和 Linux x86_64 AppImage 均待正式构建与原生验收。签名、公证与安装包 SHA-256 尚未确认。

## English

For people using 2.1.0, this candidate also includes the engine forwarding and campus DNS cache improvements from [2.1.1](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/v2.1.2/RELEASE_NOTES_2.1.1.md), plus the off-campus DNS and pre-login gateway failover improvements from [2.1.2](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/blob/v2.1.2/RELEASE_NOTES_2.1.2.md).

### Set up campus access with one prompt

Connect to the campus network, open **Control Tower → Access the campus network in other apps** and select **Copy AI setup prompt**. Give the prompt to a trusted AI tool with local file access. Ask it to inspect your existing settings first, then configure just the campus destinations you use in your browser, VS Code, SSH or HPC tools.

- The prompt points to `network-integration.md` in your current workspace. Select **View local guide** to check the port, authentication mode, DNS and routing rules. Use **Copy full guide** if the tool cannot read local files. Existing exports remain under **Manual setup and other options**.
- The guide omits passwords, tokens and local proxy secrets. Review local paths and campus rules before sharing. Connect itself neither contacts AI services nor edits third-party settings.
- **Apply routing rules in the client.** Every connection sent to the local SOCKS5 endpoint enters the campus tunnel. Send only confirmed campus destinations there and retain your existing proxy or direct route for other traffic.
- The guide captures connection state when generated. Check the current connection in Control Tower before use. Copy a new prompt after changing schools or workspaces. Reread the guide when ports, rules or authentication change. If SSH uses the bundled helper, its path may need updating after a Linux AppImage remount.

### Everyday improvements

- While sign-in details are being saved, double-clicking the button or pressing Enter twice submits only once. If you sign out before saving finishes, the late response cannot start a connection.
- The routing rules panel in Control Tower adapts to the visible width without triggering repeated layout updates. It keeps its columns when you return at the same width.
- Sign-in, Connection, Campus Workspace, Control Tower and Settings share consistent navigation and keyboard focus styles. Common actions fit narrow windows and 200% zoom. Campus Browser keeps bookmark management and the active route visible.
- Use the arrow keys and Escape to navigate campus search. Expanded categories keep their scroll position across refreshes and resizes. Keyboard focus follows the original item when available. Repeated clicks on the same star submit a single change while a save is pending.
- When the workspace next loads the timetable after Monday begins in campus time (UTC+8), it requests the new week’s schedule separately. A late response for last week can no longer replace this week's schedule. Refreshing the timetable can reuse validated data from other modules.
- Disconnecting or reconnecting cancels old latency and tunnel checks so late results cannot change the new connection's status. Disconnecting also clears the previous campus IP and latency history.
- Windows handles longer private file paths on local drives during upgrades, including paths reaching 260 characters. Ownership, access and link checks remain in place.

### Verification status

One live attempt stopped at gateway pre-login with `GATEWAY_PRELOGIN_UNAVAILABLE`. No campus session was established. Access to campus resources and public routing during a connection still need live verification. Concurrent sessions on multiple devices depend on the school's gateway policy.

Both macOS DMGs, the Windows x64 installer and the Linux x86_64 AppImage await official builds and native validation. Signing, notarization and installer SHA-256 hashes remain unconfirmed.
