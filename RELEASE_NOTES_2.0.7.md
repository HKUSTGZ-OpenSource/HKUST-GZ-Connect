# HKUST(GZ) Connect 2.0.7

- Status: Historical candidate, incorporated into [2.1.0](RELEASE_NOTES_2.1.0.md) without a separate stable release
- Owner: Project maintainers
- Last verified: 2026-12-12
- Applies to: Changes since [2.0.6](RELEASE_NOTES_2.0.6.md). Published installers and signing details are recorded on the [Releases page](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases).

## 中文

- **学校切换**。切换语言或收到连接状态更新时，保留你正在选择的学校和正在填写的自定义网关。没有配置门户的学校会显示明确的说明，不再反复请求不可用的数据。
- **课表和门户**。过期的门户会话会引导你重新登录。严格代理模式下，应用校园路由且本地代理就绪后，首次门户请求即可完成代理认证，无需先打开网页。切换学校或连接失效时，旧请求无法继续取得认证。缩放或改变窗口大小时，已展开的课表详情保留焦点。退出门户、清理数据或收到明确的空目录后，搜索和展开视图会移除旧条目，个人收藏保留。
- **工作台和浏览器**。修复控制台打开浏览器、键盘切换标签、搜索焦点、分类回车保存和中英文提示。新增网站时，预览和操作按钮在高缩放下仍可使用。修改网址会更新自动生成的名称，保留手动填写的名称。旧请求不会覆盖刚打开的草稿。
- **连接和退出**。选择关闭窗口时退出后，后台进程会完成清理并退出。在 macOS 上，内置港科广配置仅在物理网卡的 DHCP 解析器与已审核配置匹配时使用它解析网关，不改系统 DNS、代理或路由。
- **安全和升级**。更新打包依赖、XML 解析器、RSA、TLS 和根证书库。旧版根证书库中的部分信任根已移除，仅依赖这些根或使用不足 1024 位 RSA 证书的旧网关可能无法连接。没有账号、工作区或收藏数据迁移。
- **双设备**。客户端会话隔离有离线回归覆盖。同一账号能否在两台 Mac 上同时连接仍取决于学校网关策略和实测结果，详见[双设备说明](docs/product/multi-device-connections.md)。

## English

- **Schools.** Changing language or receiving connection updates preserves the school selection and custom gateway draft. A school without a portal shows a clear explanation and avoids repeated requests.
- **Timetable and portal.** Expired sessions prompt a new sign-in. With campus routing in place and the local proxy ready, the first strict-mode portal request can authenticate without opening a web page. Switching schools or retiring the connection prevents stale requests from authenticating. Open timetable details keep focus across layout changes. Sign-out, data clearing and confirmed empty catalogs remove stale search and expanded entries while retaining personal favorites.
- **Workspace and browser.** Fix opening the browser from Control Tower, tab navigation, search focus, category submission with Enter and localized labels. Add Website keeps actions visible at high zoom. Editing the URL updates the suggested name while preserving a custom name. Late responses leave a replacement draft intact.
- **Connection and quit.** Closing the window with Quit selected now completes shutdown. On macOS, the built-in HKUST(GZ) profile can use a matching, reviewed physical-link DHCP resolver for gateway startup. System DNS, proxies and routes stay unchanged.
- **Dependencies and upgrades.** Packaging dependencies, XML parsing, RSA, TLS and trust roots are updated. Older gateways relying solely on removed roots or using RSA certificates smaller than 1024 bits may fail to connect. No account, workspace or favorites migration is required.
- **Two devices.** Offline tests cover client session isolation. Simultaneous access from two Macs with one account still needs campus policy and device evidence. See the [multi-device guide](docs/product/multi-device-connections.md).
