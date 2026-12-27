# HKUST(GZ) Connect 2.1.2

- Status: Versioned release notes
- Owner: Project maintainers
- Last verified: 2026-12-27
- Applies to: 2.1.2 changes since [2.1.1](RELEASE_NOTES_2.1.1.md)

## 中文

### 校外物理出口 DNS 解析与官方多线路容灾（#377 / #378）

- **macOS 物理网卡 DHCP DNS 优先解析**：完整保留校内 Wi-Fi 分割 DNS 机制（`10.90.63.2`/`10.90.63.3`）；当处于校外且已选定物理 `en*` IPv4 出口（例如桌面端默认选中的 `Wi-Fi · en0`）时，绑定该物理网卡源地址向其自身 DHCP DNS 查询网关 `A` 记录（UDP 优先、截断时自动回退 TCP），仅接受严格公网 IPv4 并二次核验网卡归属，避免外部代理/TUN 劫持系统 DNS 返回不可达节点或 Fake-IP。
- **已审核的官方多运营商公网备用网关池**：在港科广内置配置（`independent/config/hkustgz.json` 与桌面端摘要绑定配置 `desktop/assets/profiles/hkustgz/engine-config.json`）中显式声明已核验的五个官方 GeoDNS 公网入口（联通/移动/电信/教育网/香港），启动读取凭据前严格校验均为公网地址。
  - 系统或物理出口 DNS 返回的公网地址始终排在首位；备用公网地址仅追加在公网解析结果之后，**绝不混入校内私网分割 DNS 结果（`10.90.58.3`）**。
  - 无论用户是否开启外部代理（例如未开代理但使用 `1.1.1.1`/`8.8.8.8` 解析到内地不可达的海外入口，或开启 Clash/Surge/Mihomo TUN Fake-IP `198.18.0.0/15` 导致系统解析返回基准网段），均可自动丢弃 Fake-IP（`198.18.0.0/15` 永远不在允许对端集合内）并回退至已审核的官方公网入口，同时继续严格拦截回环、链路本地、组播、混用内外网及自定义学校未审核地址。
- **登录前发现阶段串行多节点容灾与会话亲和**：在零凭据、只读的预登录发现请求（`GET /por/login_auth.csp?apiversion=1`）阶段按剩余候选数公平分配超时，严格串行尝试已允许的候选网关；任一节点不可达或超时自动切换下一个官方节点，并将首个成功通过完整 TLS PKI 证书校验与 HTTP 200 的节点固定为本次会话亲和节点，覆盖密码配置、登录、资源配置、Modern L3 令牌、数据面与注销全链路。

### 升级、兼容性与证据边界

- 包含 [2.1.1](RELEASE_NOTES_2.1.1.md) 的全部独立 Rust 引擎数据面与 DNS 缓存优化（#371 / #374 / #375）。
- 从 2.1.0 或 2.1.1 可直接升级，无需迁移账号、凭据、工作区或收藏。
- 零新增依赖、零 `unsafe`，不弱化 TLS 证书链/主机名校验，不修改系统路由、系统 DNS 或第三方代理配置。
- 已完成本地 macOS arm64 全量 Rust / Desktop 单测与治理门禁、GitHub Actions Linux/Windows 校验以及 4 项免凭据实网预登录验证（物理 `en0` DHCP 直出 53 ms、无出口绑定死节点容灾 89 ms、模拟 `8.8.8.8`/`1.1.1.1` 死节点容灾 84 ms、模拟 TUN Fake-IP 丢弃恢复 80 ms）。安装包签名与校验摘要以对应 GitHub Release 为准。

## English

### Off-campus physical underlay DNS and reviewed multi-gateway failover (#377 / #378)

- **macOS selected physical underlay DHCP DNS**: Preserves ADR-0040 campus split-DNS (`10.90.63.2`/`10.90.63.3`) unchanged. Off-campus, when a physical `en*` IPv4 underlay is selected (including Desktop's default `Wi-Fi · en0`), queries that interface's own DHCP DNS bound to its source address (UDP with TCP retry on truncation), accepting only strictly public IPv4 peers after re-verifying interface ownership so external proxy/TUN DNS overrides cannot redirect startup to an unreachable or Fake-IP address.
- **Digest-verified reviewed public fallback pool**: Declares the five verified official HKUST(GZ) GeoDNS public gateways (`183.234.63.35`, `218.107.35.197`, `183.24.41.195`, `42.247.78.192`, `118.143.41.194`) in the digest-bound built-in HKUST(GZ) engine config, validated as strictly public before credentials are read.
  - DNS-resolved public peers remain first; fallbacks are appended only to public resolutions and are never mixed into private campus split-DNS (`10.90.58.3`).
  - Recovers cleanly both without a proxy (e.g., `1.1.1.1`/`8.8.8.8` returning an unreachable overseas IP or a single-ISP outage) and with a proxy TUN in Fake-IP mode (`198.18.0.0/15`, discarded completely so `peer_allowed` remains `false`), while keeping loopback, link-local, multicast, mixed scopes, IP literals, and unreviewed custom profiles strictly fail-closed.
- **Sequential pre-login discovery failover with session affinity**: Probes multi-peer candidates strictly sequentially during credential-free pre-login discovery (`GET /por/login_auth.csp?apiversion=1`) with fair per-peer timeouts and cancellation checks, pinning the first peer that passes full TLS PKI verification and HTTP 200 across authentication, Modern L3 token, data plane, and logout.

### Upgrade, compatibility and evidence boundary

- Includes all Rust Engine data-plane and VPN DNS cache improvements from [2.1.1](RELEASE_NOTES_2.1.1.md) (#371 / #374 / #375).
- Upgrade directly from 2.1.0 or 2.1.1 without migrating accounts, credentials, workspaces or favorites.
- Zero new dependencies, zero `unsafe` code, unchanged TLS hostname/chain verification, and no system route/DNS/proxy mutations.
- Verified with full local macOS arm64 Rust/Desktop test and governance gates, GitHub Actions Linux/Windows checks, and four credential-free live pre-login probes against `https://remote.hkust-gz.edu.cn/por/login_auth.csp?apiversion=1` (physical `en0` DHCP 53 ms, system-route dead-peer failover 89 ms, simulated `8.8.8.8`/`1.1.1.1` failover 84 ms, simulated TUN Fake-IP recovery 80 ms). Consult the tagged GitHub Release for installer hashes and signing status.

[下载、签名及校验信息 / Downloads, signing and verification](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.1.2)
