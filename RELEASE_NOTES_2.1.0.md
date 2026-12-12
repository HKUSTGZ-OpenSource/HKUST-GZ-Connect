# HKUST(GZ) Connect 2.1.0

- Status: Versioned release notes
- Owner: Project maintainers
- Last verified: 2026-12-12
- Applies to: 2.1.0 changes since [2.0.6](RELEASE_NOTES_2.0.6.md)

## 中文

### 校园工作台

- 暖白底和深蓝文字让目录更清晰。浅金色标出主操作和当前筛选项。内置港科广配置显示本地校徽，自定义学校保留独立标识。
- **打开校园浏览器**采用细线罗盘和半透明按钮。用 `Ctrl+K`（macOS 为 `⌘K`）在工作台搜索，用方向键在官方服务台和我的分类之间切换。
- 宽屏为应用留出双列空间，学生服务台单列显示。窄窗筛选项自动换行，叠放分类只露出后排标题。支持减少动态效果、降低透明度和高对比度。
- 新建分类可用回车保存。保存中按 Esc 会等待结果，旧表单的回调不会改动新表单。缩放窗口时，添加网站的操作和课表详情仍可使用。

### 门户和连接

- 门户会话过期时会提示重新登录。门户目录失效后，搜索和展开列表回到内置入口，个人收藏保留。切换语言或连接状态更新时保留学校选择和网关草稿。
- 切换学校或重新打开浏览器后，旧请求无法再申请证书信任或使用新会话的代理权限。关闭失败的标签页可重试清理。选择关窗退出后会完成后台清理。
- 在 macOS 上，内置港科广配置可在已审核的校园链路上使用匹配的 DHCP 解析器解析网关。系统 DNS、路由及代理设置保持不变。

### 升级与兼容性

- 本版包含 [2.0.7 候选](RELEASE_NOTES_2.0.7.md) 的修复。从 2.0.6 可直接升级，无需迁移账号、工作区或收藏。
- 更新了 XML、TLS、RSA、根证书库和打包依赖。仅依赖已移除信任根或使用不足 1024 位 RSA 证书的旧网关可能无法连接。
- 同一账号在两台 Mac 的并发连接仍需学校策略和两台设备实测确认。详见[多设备说明](docs/product/multi-device-connections.md)。Windows 登录和真实门户课表的个别报告仍待复测。

## English

### Campus Workspace

- Ivory, navy and gold separate reading surfaces, actions and selected filters. The local crest appears for the reviewed HKUST(GZ) profile. Custom schools retain their own identity.
- **Open Campus Browser** has a fine compass symbol and a frosted finish. Search with `Ctrl+K` or `⌘K` on macOS. Arrow keys switch between Official Services and My Categories.
- Apps use two columns beside a single service list on wide displays. Filters wrap on smaller screens. Stacked categories reveal only the headings behind the front card. Reduced motion, reduced transparency and increased contrast are supported.
- Press Enter to save a category. Escape during a save waits for the result, and a late response leaves a reopened form intact. Website actions and timetable details stay usable when zoomed.

### Portal and connections

- Expired portal sessions prompt a new sign-in. Search and expanded lists return to the built-in catalog while keeping personal favorites. Status and language updates preserve school selections and gateway drafts.
- Switching schools or reopening the browser retires stale certificate decisions and proxy access. Failed tab cleanup can be retried. Closing the window with Quit selected completes background shutdown.
- On a matching physical campus link, the built-in macOS profile can use a reviewed DHCP resolver for the gateway. System DNS, routing and proxy settings stay unchanged.

### Upgrade and compatibility

- This version includes the [2.0.7 candidate changes](RELEASE_NOTES_2.0.7.md). Upgrade directly from 2.0.6 without migrating accounts, workspaces or favorites.
- XML, TLS, RSA, trust roots and packaging dependencies have been updated. Legacy gateways that rely solely on removed roots or use RSA certificates smaller than 1024 bits may fail to connect.
- Concurrent access on two Macs still needs confirmation on both devices under the school's gateway policy. See the [multi-device guide](docs/product/multi-device-connections.md). The individual Windows login and portal timetable reports still need retesting.

[下载、签名及校验信息 / Downloads, signing and verification](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.1.0)
