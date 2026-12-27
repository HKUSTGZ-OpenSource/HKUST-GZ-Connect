# HKUST(GZ) Connect 2.1.1

- Status: Versioned release notes
- Owner: Project maintainers
- Last verified: 2026-12-27
- Applies to: 2.1.1 changes since [2.1.0](RELEASE_NOTES_2.1.0.md)

## 中文

### 引擎数据面与本地转发优化（#370 / #371）

- **TLS 1.1 数据面缓冲收发与零分配加解密**：在 `SpecialTls11Stream` 中引入 32 KiB 固定 `Zeroizing` 读缓冲和可复用写缓冲，使用原地 RC4 加解密与栈上 MAC 校验；消除原本每条记录 2 次阻塞 `read_exact` 系统调用和多次堆分配，解密切片在递交后立即零化。
- **已排队出站突发合批**：在 `VirtualNetstack` 单消费者发送桥接线程中，对已排队在本地管道的多个 IPv4 包（上限 16 包 / 32 KiB）执行原子预校验后以独立 TLS 1.1 记录合并写入；单包交互零额外等待，且每包仍保持独立的 MAC 认证 TLS 记录。
- **O(1) 游标 IPv4 分帧**：新增 `Ipv4StreamFramer` 替代每包 `Vec::drain` 搬移与堆分配，通过 `&[u8]` 切片直接递交至 `WakingPipe`，保留全部缓冲与长度上限校验。
- **本地代理转发缓冲对齐**：将 SOCKS5 与 HTTP Upgrade 双向转发缓冲从 Tokio 默认 8 KiB 提升至 64 KiB，匹配用户态 `smoltcp` 每方向 256 KiB 的 TCP 窗口。

### 多 IP 网关串行公平超时（#372 / #374）

- 修复 `GatewayConnectorGeneration::connect_tcp` 在多 IP 解析结果下将整个超时预算全部分配给首个候选 IP 的问题。
- 保持严格串行（一次只发起一条 TCP 连接，不对校园网关并发抢连），按剩余候选数平分剩余超时；单 IP 行为不变，首 IP 黑洞丢包时后续可达 IP 仍可获得完整配额完成连接，首 IP 快速拒连时剩余预算全部留给后续 IP。

### VPN DNS 缓存归一化与防惊群淘汰（#373 / #375）

- 在 `DnsCache` 与 `SingleFlight` 中统一对 ASCII 域名做小写归一化（小写命中走零分配路径），混合大小写查询共享同一缓存与在途查询，减少重复穿透隧道的校园 DNS 请求。
- 缓存满 512 条时，更新已有域名原地覆盖，写入新域名仅淘汰最早过期条目，不再整表 `clear()` 引发缓存惊群。

### 升级、兼容性与证据边界

- 从 2.1.0 可直接升级，无需迁移账号、凭据、工作区或收藏。
- 全部改动仅位于独立 Rust 引擎内部，零新增依赖、零 `unsafe`，不改变 EasyConnect Modern 线缆格式、认证流程或系统路由/DNS 策略。
- 离线回环压测（macOS arm64、`--release`）显示 28 MiB 突发合批吞吐由 239.0 MiB/s 提升至 516.8 MiB/s（2.16×），单包往返延迟由 14.63 µs 降至 13.77 µs；以上为离线回环数据面证据，不代表实网校园带宽承诺。安装包签名与校验摘要以对应 GitHub Release 为准。

## English

### Engine data-plane and loopback relay optimization (#370 / #371)

- **Buffered TLS 1.1 RX/TX and zero-allocation record crypto**: Added a fixed 32 KiB `Zeroizing` receive buffer and reusable transmit buffer in `SpecialTls11Stream`, with in-place RC4 encryption/decryption and stack-allocated MAC verification. Eliminates two blocking `read_exact` syscalls and repeated heap allocations per record, zeroizing decrypted slices immediately after copy.
- **Non-blocking outbound burst coalescing**: `VirtualNetstack`'s single-consumer send bridge drains already-queued IPv4 packets (up to 16 packets / 32 KiB), validates them atomically, and flushes them as independent MAC-authenticated TLS 1.1 records without delaying single interactive packets.
- **O(1)-cursor IPv4 framing**: Added `Ipv4StreamFramer` to replace per-packet `Vec::drain` shifts and allocations, handing validated `&[u8]` slices directly to `WakingPipe` while retaining all existing framing and buffer-size bounds.
- **Aligned proxy relay buffers**: Increased SOCKS5 and HTTP Upgrade `copy_bidirectional_with_sizes` buffers from Tokio's 8 KiB default to 64 KiB to align with the 256 KiB per-direction userspace TCP window.

### Fair sequential multi-IP gateway connect timeout (#372 / #374)

- Fixed `GatewayConnectorGeneration::connect_tcp` giving the entire timeout budget to the first resolved IP when a gateway resolves to multiple addresses.
- Remains strictly sequential (one TCP attempt at a time; no concurrent SYN bursts against campus gateways) while allocating `remaining / remaining_peers` per candidate so a black-holed first peer cannot starve subsequent reachable peers; single-IP gateways keep the exact full timeout and fast refusals pass unused budget forward.

### VPN DNS case normalization and earliest-expiry eviction (#373 / #375)

- Normalized ASCII host case across `DnsCache` and `SingleFlight` (zero-allocation `Cow::Borrowed` fast path when already lowercase) so mixed-case queries share cache slots and in-flight lookups.
- Updating an existing cached host at capacity overwrites in place; inserting a new host at full live capacity (512 entries) evicts only the soonest-expiring entry instead of clearing the entire cache.

### Upgrade, compatibility and evidence boundary

- Upgrade directly from 2.1.0 without migrating accounts, credentials, workspaces or favorites.
- Engine-only changes with zero new dependencies, zero `unsafe` code, and unchanged EasyConnect Modern wire format, authentication flow, and system DNS/routing boundaries.
- Offline loopback probes (macOS arm64, `--release`) measured 28 MiB burst throughput increasing from 239.0 MiB/s to 516.8 MiB/s (2.16×) and single-packet RTT dropping from 14.63 µs to 13.77 µs. These are offline loopback measurements, not live-school throughput claims. Consult the tagged GitHub Release for installer hashes and signing status.

[下载、签名及校验信息 / Downloads, signing and verification](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.1.1)
