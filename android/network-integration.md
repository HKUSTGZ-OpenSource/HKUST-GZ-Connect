# HKUST(GZ) Connect · Android

## 连接校园网络

1. 在首页搜索服务、事项或域名。标记为“直连”的服务可直接用浏览器打开。
2. 使用校内服务前，点“连接校园网络”。每个 Android 用户或工作资料只有一个 VPN 位置。继续授权可能断开其他 VPN 或过滤工具。
3. 在系统授权后输入本次使用的校园账号和密码。应用不保存登录凭据。等待页面显示“已连接”，再打开所需服务。网页可能需要另行登录。
4. 在首页或通知中断开。切换网络后需要手动重连。断开不会退出网页账号或自动恢复之前的 VPN。

## 路由、隐私与排查

Connect 在本机处理系统 DNS 查询。校内域名用校园 DNS 解析，通过临时地址转发。其他查询交给原来的网络。应用不提供外部代理端口，无需改动浏览器代理或系统设置。

先按下方服务的完整主机名判断。其余域名先检查直连例外，再检查校园域名。后两类规则适用于域名本身及其子域名。没有匹配的目标沿用原有网络。

严格私人 DNS 或网段冲突会阻止连接。使用自带加密 DNS、缓存地址或直接输入 IP 的应用可能绕过分流。仅支持 IPv6 的校园服务可能无法访问。请检查连接状态和网络，重新打开服务，不要把校内地址交给公共解析器。

应用在不备份的私有目录中保留最多 4,092 个校园域名的摘要，避免把旧地址分给其他主机。能读取这些文件的人可以猜测并验证域名。卸载或清除应用数据会重置记录。重连前请关闭仍缓存旧地址的应用。

## 请本地工具协助

请依据本文检查我选择的 Android 服务应走哪条路径，给出确认连接状态、验证访问和恢复原状的步骤。先说明需要我确认的操作。不要索取账号、密码、验证码、浏览器会话或设备日志。

这份离线指南只包含公开说明和内置目录。请自行选择可信的复制或保存位置。Connect 不会把内容发给 AI 服务。

## Connect to campus

1. Search by service, task or domain. Direct services open in your browser without the campus VPN.
2. Tap Connect for a campus service. Android allows one VPN per user or work profile. Approval can disconnect another VPN or filtering app.
3. After Android asks for permission, enter your campus credentials for this attempt. Connect does not save them. Wait for Connected and open the service again. The website may ask you to sign in separately.
4. Disconnect in the app or notification. Reconnect manually after changing networks. Disconnecting leaves website sessions open. Restart your previous VPN yourself if needed.

## Routing, privacy and recovery

Connect handles system DNS queries locally. Campus names use campus DNS and temporary addresses. Other queries use your existing network. Connect has no external proxy port. Leave browser proxy and system settings intact.

Match exact service hosts first, then direct exceptions, then campus domains. Both domain lists include the named domain and its subdomains. Unmatched destinations keep their existing routes.

Strict Private DNS or overlapping routes prevent connection. Apps using encrypted DNS, cached results or explicit IP addresses can bypass routing. IPv6-only campus services may fail. Check your connection and reopen the service. Keep campus queries away from public resolvers.

The app keeps up to 4,092 campus name fingerprints in private storage excluded from backups. This prevents stale addresses from being assigned to another host. Someone with access to those files can check a guessed name. Clearing data or uninstalling resets the list. Close clients holding previous addresses before reconnecting after a reset.

## Ask a local tool for help

Use this guide to identify the route for my chosen Android service. Explain how to confirm the connection, verify access and recover the previous setup. Ask before making changes. Do not request credentials, verification codes, browser sessions or device logs.

This offline guide contains only public instructions and catalog entries. Choose a trusted place to copy or save it. Connect sends nothing to an AI service.
