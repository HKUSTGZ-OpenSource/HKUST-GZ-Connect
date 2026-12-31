# 发布与修复索引 / Release and fix index

- Status: Current release-history index; historical entries retain their original scope
- Owner: Project maintainers
- Last verified: 2026-12-28
- Applies to: the 2.2.0 year-end release series and the dated history below

## 2.2.0 · 2026 Final（程序版本 2.2.1）

[年末版说明](RELEASE_NOTES_2.2.1.md)记录本次修复、安装方式和验证范围。发行标题为 **2.2.0 · 2026 Final**，程序和安装包使用 **2.2.1**，以便已安装 2.2.0 的客户端识别更新。正式分发以[本次发布页](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.2.1)实际列出的安装包为准。

The [year-end release notes](RELEASE_NOTES_2.2.1.md) describe the changes, installation and evidence scope. The public title is **2.2.0 · 2026 Final** and the application version is **2.2.1** so existing 2.2.0 installations can detect an update. Distribution is established by the assets actually listed on [the release page](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.2.1).

[原版 2.2.0](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.2.0)已独立发布，其标签和安装包保持不变。更新检查反馈、请求时限及后续修复以新版本源码和验收记录为准。

[The original 2.2.0](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.2.0) is a separate release with unchanged tags and assets. Update feedback, request deadlines and later changes are evaluated against the new version's source and acceptance records.

## 历史记录 / Historical entries

下方原始条目保留当时的“候选版”“待发布”和验证范围表述，只描述各自记录时的状态。它们不替代上方版本说明，也不证明年末版已构建、签名或发布。

The entries below retain their original candidate, unreleased and verification wording. They describe their recorded point in time, do not override the versioned notes above and do not establish that the year-end build, signing or publication has completed.

## 2.2.0 候选版 / 2.2.0 candidate

[候选发布说明](RELEASE_NOTES_2.2.0.md)汇总了下方待发布的改动和验证范围。安装包、签名和校内实测结果仍待确认。

The [draft release notes](RELEASE_NOTES_2.2.0.md) summarize the pending changes below.
Installer checks, signing and live campus access still need confirmation.

## 待发布的界面改进 / Unreleased interface updates

- 连接、校园工作台、控制塔和设置共用浅色侧栏与标题栏。登录窗口、校园浏览器和对话框沿用相同的颜色与键盘焦点样式。窗口放大到 200% 时，侧栏仍可完整显示。
- Connection, Campus Workspace, Control Tower and Settings now share a light sidebar and title bar. Sign-in, Campus Browser and dialogs use the same colors and keyboard focus style. The full sidebar remains visible at 200% zoom.
- 在窄窗口中，校园浏览器能完整显示英文书签管理按钮和当前路由。
- In narrow windows, Campus Browser displays the full English bookmark management button and active route.

## 待发布的课表和门户改进 / Unreleased timetable and portal changes

- 按校园时间（UTC+8）进入周一后，工作台读取本周课表时不再复用上周未完成的请求。上周的结果晚到也不会覆盖本周课表。
- When the workspace next loads the timetable after Monday begins in campus time (UTC+8), it requests the new week’s schedule separately. A late response from the previous week can no longer replace it.
- 待发布的门户读取改进会在单独刷新课表时复用已校验的其他模块。课表或资讯响应格式异常时，错误信息不含响应正文。链接编码后超出长度限制时，只有对应模块读取失败。
- In the upcoming update, timetable refreshes reuse validated data from other modules. Errors for malformed timetable or news responses omit the response body. A link that exceeds the length limit after encoding affects only its own module.

## 待发布的连接检测修复 / Unreleased connection checks

- 断开或重新连接时，客户端会取消上一轮未完成的延迟和隧道检测。迟到的结果不会再改变新连接的状态或提前触发自动重连。
- Disconnecting or reconnecting cancels pending latency and tunnel checks. Late results from the previous connection can no longer change the new connection’s status or trigger an early reconnect.

## 待发布 · 凭据校验 / Unreleased · Credential validation

- VPN 凭据和旧版回滚记录共用学校与账号绑定校验。单独加载凭据或迁移日志校验时，无需加载设置存储和 PAC 模块。存储格式、升级步骤和恢复规则保持不变。
- VPN credentials and legacy rollback records share the same school and account binding checks. Loading credential or migration journal validators alone leaves settings storage and PAC unloaded. File formats, upgrade steps and recovery rules stay the same.

## 待发布：登录与连接操作 / Unreleased: sign-in and connection

- 登录页在小窗口中更紧凑。在账号框按回车可转到密码框，提交时漏填的输入框会自动获得焦点。
- 保存登录信息时，双击登录按钮或连续按回车只会提交一次。保存失败后可以重试。
- 连接卡显示开关的操作名称，并可直接查找校园服务。断开后不再保留旧的校园 IP 和延迟趋势。
- 工作台搜索结果会标出匹配文字。用上下方向键可在搜索框和结果间移动，按 Esc 清除搜索。收藏弹窗打开时，Esc 只关闭弹窗。
- 在浏览器主页搜索校园服务时，焦点会落到首条结果。用上下方向键移动，按 Esc 返回原来的工作台标签。切换收藏、刷新数据或调整窗口大小后，只要服务仍在结果中，焦点就会留在原处。左右方向键不会翻动后台的“最近使用”列表。
- 浏览器主页保存收藏时，在搜索结果、最近使用或分类卡片中重复点击同一网站的星标，只会提交一次。其他网站仍可独立收藏。
- The sign-in form fits smaller windows. Press Enter in the account field to move to the password. Submitting an incomplete form focuses the missing field.
- While sign-in details are being saved, double-clicking the button or pressing Enter twice submits only once. You can retry if saving fails.
- The connection card labels the switch and offers a direct shortcut to campus search. Disconnecting clears the previous campus IP and latency history.
- Workspace search highlights matching text. Use the up and down arrow keys to move between the field and results, and Escape to clear the search. Escape in the favorites dialog closes only that dialog.
- On the browser home page, campus search focuses the first result. Use the up and down arrow keys to move and Escape to return to the previous workspace tab. Toggling a favorite, refreshing results or resizing the window keeps focus on the same service while it is available. Left and right arrows leave the hidden Recently Used list on its original page.
- While a favorite is being saved on the browser home page, clicking the same site’s star in search results, Recently Used or a category card submits only one change. You can still save other sites.

## 待发布的工作台改进 / Unreleased workspace improvements

- 调整窗口大小或收到相同的工作台数据时，已展开的分类列表会保留阅读位置和键盘焦点。“最近使用”重新排序后，焦点会跟随仍在列表中的网站和对应按钮。迟到的布局读取结果不会覆盖更新的排列。
- Resizing or receiving unchanged workspace data keeps the expanded category open and preserves its scroll position and keyboard focus. When Recently Used reorders, focus follows the same site and button while available. Late layout reads no longer overwrite newer arrangements.

- 在控制窗口筛选应用或办事事项时，键盘焦点保留在所选筛选项上。保存收藏期间，重复点击同一网站的星标只提交一次。连接信息未变化时，客户端会保留现有的网络选择按钮和连接计时器。
- In the control window, filtering apps or services keeps keyboard focus on the selected filter. Repeated clicks on the same star submit one change while the save is pending. Unchanged connection updates keep the existing network buttons and duration timer.

## Windows 长路径 / Long Windows paths (#383)

- 在 Windows 上，配置目录较深时，升级迁移可能因私有文件或写入时的临时文件路径达到 260 个字符而中断。原生权限助手现在支持本机盘符下的长路径，仍会检查文件所有者、访问权限和链接。
- On Windows, an upgrade could stop when a private file or its temporary copy reached a path length of 260 characters. The native helper now handles long local drive paths while retaining ownership, access control and link checks.

## 2.1.2

[2.1.2 发布说明](RELEASE_NOTES_2.1.2.md)汇总了校外物理出口 DHCP DNS 解析、已审核的官方多运营商公网备用网关池与登录前串行容灾（#377 / #378），并包含 [2.1.1](RELEASE_NOTES_2.1.1.md) 的引擎数据面与 DNS 缓存优化。
安装包、签名和下载状态以 [GitHub Releases](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases) 为准。

The [2.1.2 notes](RELEASE_NOTES_2.1.2.md) cover off-campus physical underlay DHCP DNS resolution, the digest-verified reviewed public fallback gateway pool, and sequential pre-login discovery failover (#377 / #378), building on the [2.1.1](RELEASE_NOTES_2.1.1.md) engine improvements. Consult the tagged release for installer evidence.

## 2.1.1

[2.1.1 发布说明](RELEASE_NOTES_2.1.1.md)汇总了独立 Rust 引擎的数据面收发与分帧热路径优化（#371）、多 IP 网关串行公平超时修复（#374）和 VPN DNS 缓存大小写归一化与防全清淘汰（#375）。
安装包、签名和下载状态以 [GitHub Releases](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases) 为准。

The [2.1.1 notes](RELEASE_NOTES_2.1.1.md) cover the Rust Engine data-plane and proxy relay optimizations (#371), sequential multi-IP gateway timeout fairness (#374), and VPN DNS cache normalization and earliest-expiry eviction (#375). Consult the tagged release for installer evidence.

## 2.1.0

[2.1.0 发布说明](RELEASE_NOTES_2.1.0.md)汇总了工作台改版和 [2.0.7 候选](RELEASE_NOTES_2.0.7.md)的修复。
本页也保留了 [2.0.5](RELEASE_NOTES_2.0.5.md) 和 [2.0.6](RELEASE_NOTES_2.0.6.md) 的历史修复记录。
安装包、签名和下载状态以 [GitHub Releases](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases) 为准。

The [2.1.0 notes](RELEASE_NOTES_2.1.0.md) cover the new workspace and the combined candidate changes.
This index also retains historical fixes from 2.0.5 and 2.0.6. Consult the tagged release for installer evidence.

## 收藏分类 / Favorite categories

- 保存分类时，Esc 不再丢弃正在处理的保存结果。关掉并重新打开对话框后，之前的操作不会再改变新表单或夺走焦点。
- Pressing Escape during a save keeps the category dialog open until the result arrives. A previous draft can no longer change a new form or take focus from it.

## 校园工作台 / Campus Workspace

- 校园工作台和浏览器新标签页采用暖白底、深蓝字和淡金色选中标记。常用应用和办事事项分列显示，筛选项随窗口宽度换行。导航、搜索和操作按钮保留背景模糊，按下时有轻微回弹。叠放分类仅露出后排标题。港科广内置配置显示本地校徽，自定义学校保留自己的标识。系统开启减少透明度或高对比度时改用实色。减少动态效果会关闭切换动画。
- The workspace and browser home pair a warm ivory canvas with navy text and gold selections. Apps and requests have distinct columns on wide screens. Filters wrap to fit. Navigation, search and buttons retain a frosted finish and gentle press feedback. Stacked cards reveal just the headings behind the front card. The bundled crest appears only for the reviewed campus profile. High contrast and reduced transparency use solid panels. Reduced motion disables transitions.

## 浏览器切校与关闭 / Browser retirement

- 切校时，旧窗口的证书确认、工作台命令和门户读取会失效。等待中的打开请求无法撤销后续暂停。关闭标签页遇到错误时可以重试清理，失败页地址只显示来源。
- Switching schools retires old certificate decisions, workspace commands and portal reads. Queued page opens respect a later suspension. Failed tab cleanup remains retryable. The toolbar shows only the site origin for failed navigations.

## 浏览器工作台卡片标签 / Browser Workspace card labels

- 浏览器工作台的个人分类和网站库卡片显示“查看更多”或“More”，不再显示翻译键。切换语言后文案同步更新，原有分类名称提示和展开操作保持不变。
- Browser Workspace personal and catalog cards now show the localized More label instead of a translation key, including after language changes. Existing category-specific accessible names and expansion behavior are preserved.

## 添加网站缩放布局 / Add Website zoom layout

- 高缩放或窗口较小时，“添加网站”中的预览、冲突及错误文字增长会在表单正文内滚动，标题和操作按钮保持完整可见，不再需要先用 Tab 滚动整个对话框找回按钮。保存、取消和网络路径规则保持不变。
- At high zoom or in shorter windows, growing preview, conflict and error text scrolls within Add Website's body while its heading and actions remain visible. Users no longer need Tab's outer-dialog scrolling fallback to reveal the buttons. Saving, cancellation and routing rules are unchanged.

## 工作台分类键盘提交 / Workspace category keyboard submission

- 浏览器工作台“新建分类”现可按 Enter 保存；无效名称保留现有错误提示，取消和 Escape 不会保存。等待结果时重复提交只执行一次，旧结果或排队关闭事件不会改变新对话框。
- Enter now saves a new Browser Workspace category. Invalid names retain the existing feedback, while Cancel and Escape remain cancellation actions. Pending submissions run once, and retired results or queued close events cannot alter a newer dialog.

## 添加网站对话框 / Add Website dialog

- 关闭并重新打开“添加网站”后，旧请求不再清空新草稿、显示旧错误或打开旧网页。已保存的网站保留，并通过现有状态读取核对收藏列表；当前提交的校验、重试和“添加并打开”行为保持不变。
- Closing and reopening Add Website retires the earlier request's dialog and navigation effects. A late result preserves the new draft and pending submission. Already saved sites remain stored and are reconciled through the existing state read; current validation, retry, and save-and-open behavior are preserved.

## 浏览器新标签快捷键 / Browser new-tab shortcut

- 浏览器网页、工作台与工具栏聚焦时，按下 Ctrl+T（Windows/Linux）或 ⌘T（macOS）会按已有设置打开一个新标签；松开按键不会再次打开。旧窗口、已关闭工作台和退休上下文的监听器不再接收新标签操作。
- Browser page, Workspace and toolbar focus now share the configured new-tab action for Ctrl+T on Windows/Linux and Command+T on macOS. Only keyDown creates a tab; release and retired window/Workspace listeners cannot create another. Existing tab limits and destination settings are preserved.

## 直接关窗退出 / Quit on window close

- 将关闭窗口设为“退出程序”时，应用会在完成断开和清理后正常结束，避免窗口消失后仍留下后台进程。最小化到托盘及询问后退出的行为保持不变。
- With Quit selected for window closing, the application finishes disconnecting and cleaning up before exiting, without leaving its background process running after the window disappears. Minimize-to-tray and the close confirmation remain available.

## 一致的界面状态 / Consistent control state

- 等待网络观察期间修改语言、资源或收藏分组后，返回的界面状态会一起读取最新数据，避免旧资源列表配上新分组，或把刚保存的语言切回旧值。
- 当前网络出口选择及后续观察通知保持一致；不会因此额外发起公网探测，不更改学校凭据、存储格式或系统网络。
- Capture current control state together after network observation completes, so a language/resource/group edit during the wait cannot return old resources with new group references or reapply the previous language.
- Network selection and later observation notifications use the current settings without starting extra public probes. Credentials, stored formats and system networking are unchanged.

## 已随 2.0.6 发布：网关地址策略 / Released in 2.0.6: Gateway address policy

- 港科广内置配置启用已审核的内网网关策略，支持同一学校域名的内外网解析；不硬编码本机地址，不改变未知网关规则、证书校验或系统网络。
- 网关地址策略拒绝改为独立错误提示，不再建议重装；继续停止自动重试，并引导检查学校、DNS 和代理解析。
- The reviewed HKUST(GZ) profile accepts private Gateway resolution through the existing policy exception. Unknown/custom gateways, forbidden or mixed scopes and TLS verification remain unchanged.
- Address-policy rejection has an explicit terminal diagnostic instead of a misleading reinstall message. Released in 2.0.6, not included in 2.0.5; published package evidence and new-host Windows/WSL acceptance remain separate.

## 平台快捷键提示 / Platform shortcut hints

- 工作台搜索、新标签页说明和浏览器按钮提示现在按平台显示快捷键：Windows/Linux 使用 Ctrl，macOS 使用 ⌘；中英文切换后保持一致。
- Workspace search, new-tab settings and Browser button hints now show Ctrl on Windows/Linux and Command on macOS, including after language changes. Keyboard behavior is unchanged.

## 学校名称语言 / Localized school names

- 切换界面语言时，当前和待选的内置学校名称一起更新；自定义学校保留用户填写的名称。
- 语言刷新保留待选学校、草稿和原有确认步骤；过期列表响应不会恢复旧学校或旧语言，不会自动连接或确认网关。
- Built-in school names now follow the interface language in both the active view and candidate list. Custom school names keep their user-entered labels.
- Language refresh preserves the pending selection, drafts and existing confirmation. Stale list responses cannot restore an old school or language, and no Gateway connection or confirmation starts automatically.

## 自定义学校选择 / Other school selection

- 修复填写“其他学校”时，状态刷新或切换语言把选择重置为默认学校的问题；保留草稿和待确认步骤，仍须明确确认后才创建和切换学校。
- Preserve Other school drafts and pending confirmation during status or language redraws. Creating and switching schools still requires explicit confirmation.

## 已发布学校切换修复 / Released school-switch fixes

- 修复旧版本切换失败后因来源凭据版本过期而无法启动的问题；仅在身份和事务校验通过后恢复原切换，不清空账号或网站数据。
- Recover interrupted switches with an older source credential revision only after identity and transaction checks; account and website data are not reset.

- 修复保存、更新或移除登录凭据后无法切回其他学校的问题；切换读取最新的账户凭据版本，继续严格核对学校、账户和工作区身份，不删除其他学校的数据。
- Fix switching schools after saving, replacing or removing login credentials. Live switching uses the current credential revision while retaining strict profile, account and workspace ownership checks; other schools' data is preserved.
这些学校切换修复随 [2.0.5](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/releases/tag/v2.0.5) 发布；该版本安装包与当时验收记录以其 Release 为准。

## 门户按钮 / Portal button

- 修复控制塔快速工具中的“打开应用内校园浏览器”按钮把点击事件当作网址而无法打开的问题；恢复默认浏览器入口，现有学校、资源和网址校验保持不变。
- Fix the Control Tower browser button passing its click event as a URL. It now requests the default browser entry while preserving school-specific fallback, resource routing and URL validation.

## 未配置门户的学校 / Schools without a portal

- 自定义学校尚未配置门户数据来源时，课表、借阅和资讯显示准确空态，不再误报加载失败、反复刷新或跳转至港科广来源；旧课表缓存和迟到结果不能恢复已退休的数据。
- Schools without a configured portal show an accurate empty state for timetable, loans and news, without ineffective retries or HKUST-specific links. Retired calendar data cannot reappear from caches or late responses.
- 显式未配置的门户不会创建数据读取 Session 或访问网络；已有门户的登录、临时失败和刷新行为保持不变。 / An explicitly unconfigured portal performs no data Session or network access; configured portals retain their existing authentication, transient-failure and refresh behavior.

## 侧栏标签 / Sidebar labels

- 修复侧栏中“校园工作台”和 Workspace 的末字孤立换行；保留完整文案和字号，标签模式统一使用 72px 侧栏，519px 以下保留 64px 图标模式；焦点轮廓、活动标记与通知浮层保持在正确范围内。
- Keep sidebar labels readable without splitting Workspace or leaving a single Chinese character on a trailing line. Full labels and font size are preserved. Label mode uses a 72px rail; the 64px icon-only rail remains below 520px, with aligned focus rings, active indicators and notification overlays.

## 门户代理认证 / Portal proxy authentication

- 严格代理认证开启且门户被设为校园路由时，首次课表读取现在可使用当前连接的本地代理凭据，无需先打开网页预热。默认门户直连规则保持不变。
- 学校或连接上下文已退出、请求已取消或挑战来自其他代理时，不发送凭据；不自动登录学校门户，不更改凭据存储。
- Portal data can authenticate a cold local proxy Session when strict authentication and a campus route are selected, without opening a warm-up page. The default direct portal route is unchanged.
- Retired school/Engine contexts, cancelled requests and unrelated authentication challenges receive no credentials. Portal sign-in and stored data are unchanged.

## 多设备支持说明 / Multi-device support clarification

- 补充双机连接的账号并发、地址分配和安全验收说明，修正旧“多客户端已禁用”记录的
  证据范围；新增客户端生命周期、会话材料及本地 HTTPS Cookie/注销隔离回归。
  不代表学校网关已允许或已验证双机并发。
- Document gateway-policy prerequisites and safe two-device acceptance; qualify the historical
  multi-client metadata and add client ownership/session-material and loopback HTTPS cookie/logout
  isolation regressions. This does not add
  or claim campus-validated concurrent VPN access.

## 门户目录显示 / Portal catalog display

- 显式清除浏览器数据或确认门户会话失效后，工作区不再保留旧门户目录；展开目录和已打开的搜索同步恢复学校静态入口，保留搜索词及可用焦点。个人收藏和分组不变；普通临时读取失败仍保留最近可用目录。
- Explicit browser-data clearing or confirmed portal session revocation retires the transient catalog from Workspace, expanded lists and active search. Static school entries, search text, usable focus and personal favorites/groups are preserved; transient read failures retain the last-good catalog.

## macOS 网关解析 / Gateway DNS

- 在物理网卡的 DHCP DNS 与内置港科广配置匹配时，仅使用该 DNS 解析 VPN 网关；
  不修改系统或代理配置。非匹配网络保持原行为，网关地址策略与 TLS 校验不变。
- On a matching physical campus link, use the reviewed DHCP resolver for the built-in VPN gateway only.
  Other networks retain system resolution; address and certificate checks remain enforced.

## 门户读取 / Portal reads

- 门户 API 跟随重定向进入已知学校登录页时，正确提示会话过期并清除课表缓存；用户自行完成
  登录（以及学校要求的二次验证）后，返回工作台即可重新读取。不会把未知 HTML 或一般网络失败
  推断成 2FA，也不修改 VPN 连接。此修复不在 2.0.6 安装包中。
- Recognize known portal sign-in destinations after API redirects, revoke cached schedules and use
  the existing sign-in/revalidation flow on return to the workspace. Unknown HTML and transport
  failures are not labeled as MFA. VPN state is unchanged. This fix was not included in 2.0.6.

- 修复门户分类、课表和新闻请求收到响应头后超时提前结束的问题。截止时间覆盖正文读取；
  卡住的正文会取消并结束本次读取，不再无限等待。查询参数、数据校验、会话和网络路径不变。
- Keep the existing portal request deadline active through body consumption, so stalled catalog,
  calendar and news responses terminate instead of waiting indefinitely. This does not establish
  real-school availability or close the separate calendar reporter acceptance.

## 课表详情缩放 / Timetable detail resizing

- 调整窗口跨过课表布局断点时，保留正在阅读的详情及模态焦点，不再关闭弹层。关闭后，若原课表按钮已被重绘，焦点回到日期选择；数据更新和清理仍会退休旧详情。
- Resizing across the timetable layout breakpoint preserves the open detail dialog and modal focus. Closing returns focus to the date selector when the original card has been replaced; data updates and clearing still retire old details.

## 浏览器关闭 / Browser disposal

- 显式关闭失败或被网页阻止时保留 Browser 及原生窗口的管理引用，阻止新命令，并允许重试清理。
  独立清理步骤会全部尝试，失败原因不会被后续步骤覆盖；普通关窗和账户切换合同保持不变。
  保留的旧页面不会获取新代理凭据或发起新的证书信任操作。
- Failed or vetoed explicit disposal retains Browser/native ownership, retires admission and permits
  cleanup retry. Independent cleanup steps are attempted without dropping their failure causes;
  retained pages cannot borrow proxy credentials or initiate certificate trust. Ordinary window
  closing and account-switch contracts remain unchanged.

## 浏览器会话 / Browser Sessions

- 修复重新创建浏览器后，持久化会话仍调用旧请求检查或被旧代理配置覆盖的问题。
  新浏览器接管会话后，旧配置和旧请求不会干扰新路径；Cookie 与网站登录状态保持不变。
- Persistent Session replacement binds the current request check and serializes native proxy
  writes across runtimes. Retired work cannot overwrite the current path or stall it during
  read-only policy preparation; cookies and website login state are preserved.

## 工作台键盘导航 / Workspace tab keyboard navigation

- 修复工作台 Home 键选错标签、方向键切换后焦点跳进面板的问题；方向键和 Home／End 保持标签焦点，Tab 再进入内容，鼠标行为不变。
- Fix the workspace Home target and keep focus on the selected tab during arrow/Home/End navigation. Tab enters the panel; existing mouse behavior is preserved.

## 工具栏命令 / Toolbar commands

- 修复旧浏览器窗口关闭后，迟到的网站打开结果仍刷新新窗口或显示过期错误的问题。
  查找状态随窗口清理；当前窗口的正常操作和错误反馈保持不变。
- Late toolbar/resource results no longer refresh replacement windows or publish retired-window
  errors. Find state is cleared with window cleanup; current commands and feedback are preserved.

## 证书询问 / Certificate consent

状态：已随 2.0.6 发布，不在 2.0.5 安装包中。 / Status: Released in 2.0.6; not included in 2.0.5.

- 证书询问执行前重新检查原浏览器和页面归属；关闭或替换后排队的请求会被拒绝，
  避免把旧页面的询问转交给新窗口。
- Deferred certificate consent rechecks the admitted Browser and page ownership before dispatch.
  Retired or replaced requests are denied without borrowing another Browser's trust decision.

## XML 解析与证书信任 / XML parsing and certificate trust

- 更新 XML 解析器，避免深层嵌套元素在解析阶段耗尽栈并使 Engine 退出；保持现有输入大小、UTF-8 与 DTD/entity 边界。
- Update the XML parser to avoid parse-stack exhaustion on deeply nested elements while retaining existing input-size, UTF-8 and DTD/entity boundaries. This does not claim that every downstream XML consumer is stack-safe.
- 默认 TLS 信任库跟随上游移除 emSign Root CA - C1 与 emSign ECC Root CA - C3。仅能链到这两个根的网关将不再通过默认 PKI 验证；已有精确来源的显式叶证书信任机制不变。
- The default TLS trust store removes emSign Root CA - C1 and emSign ECC Root CA - C3 following upstream. Gateways relying solely on those roots fail default PKI verification; existing explicit origin-bound leaf trust is unchanged.

## 状态刷新与语言 / Status refresh and language

- 相同有效语言的状态通知不再重复翻译整个界面，保留复制反馈和工作台来源按钮的键盘焦点；首次加载和真正切换中英文仍会更新翻译，连接状态照常刷新。
- Status updates with the same effective language preserve copy feedback and keyboard focus on workspace source controls. Initial translation, actual language changes and ordinary connection-state updates remain active.
- 复制反馈定时器按当前语言恢复按钮文字，避免切换语言后重新显示旧译文。
- Copy feedback timers restore the current language instead of writing back a label captured before a language change.

## 工作台搜索焦点 / Workspace search focus

[#328](https://github.com/HKUSTGZ-OpenSource/HKUST-GZ-Connect/issues/328)

- 校园工作台搜索框在快捷键或 Tab 导航聚焦时恢复共享焦点轮廓，保留原有布局与指针聚焦语义。
- Workspace search reuses the shared visible focus outline for shortcut and Tab navigation, preserving layout and pointer-focus semantics.
