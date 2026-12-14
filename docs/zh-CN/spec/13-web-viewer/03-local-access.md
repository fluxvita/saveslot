# saveslot · 网页查看界面 · 03 本机访问

[English](../../../spec/13-web-viewer/03-local-access.md) · 简体中文

## 1. 回环监听

本机服务只在 unix socket 上监听，理由之一是「浏览器打不到它」（[`../06-cli.md`](../06-cli.md) 第 2 节）。网页查看界面要让浏览器打到它，这是对那一条的**有意改变**，约束收得更窄：

- 查看界面用**单独的一个回环监听**，与给必须填 URL 的宿主用的回环 TCP（4.9，提供 `/mcp`）不是同一个端口。
- 用户第一次运行 `saveslot open` 时才开始监听，直到服务停止。端口由系统在 `127.0.0.1` 上分配，每次服务启动可以不同；再在 `::1` 上绑同一个端口，绑不上就只用 `127.0.0.1`。给浏览器的地址一律写 `127.0.0.1`。
- **只开放查看界面的静态文件与 `/web/…`**；不接 `/v1`，也不接 `/mcp`。CLI 与 `saveslot mcp` 照旧走 unix socket。
- `Host` 只收 `127.0.0.1:<端口>`、`[::1]:<端口>`、`localhost:<端口>`；带了 `Origin` 时必须是这三者之一；非 GET 请求必须带 `Origin`，没有就拒绝，同服务器模式；不符合的一律拒绝（防 DNS 重绑定，应答见 [`02-sessions.md`](02-sessions.md) §5）。

## 2. 一次性码与短期令牌

本机模式**不用 Cookie**：127.0.0.1 上不同端口的网页同站，Cookie 不按端口隔离，`SameSite` 挡不住本机别的服务（开发服务器之类）。

1. `saveslot open [<路径>]` 用用户会话经 unix socket 调 `POST /v1/web/open`（[`../05-surfaces.md`](../05-surfaces.md) 第 15 节）：服务在需要时打开回环监听，签一个**一次性码**，返回 `{url, expires_at}`，`url` 是 `http://127.0.0.1:<端口><路径>#code=<一次性码>`。CLI 用系统命令在浏览器里打开它（码在片段里，不进访问日志与 `Referer`）。
2. 页面用一次性码换一个**短期令牌**（`POST /web/session`，请求体 `{code}`，答复 `{"session": WebSession, "token": "<短期令牌>"}`，02-sessions §5）：一次性码只能用一次，60 秒内过期；兑换后页面立即用 `history.replaceState` 去掉片段。同一个码第二次兑换时，除了拒绝，还作废第一次用它换出的令牌；所以页面只兑换一次、不重试，失败就提示重新运行 `saveslot open`。
3. 短期令牌只放在页面内存里，经请求头 `X-Web-Session` 带上（不用 `Authorization`，与 [`02-sessions.md`](02-sessions.md) §3 一致）；非 GET 请求另校验 `Origin`。令牌 12 小时有效、不续期；刷新页面或新开标签页要重新运行 `saveslot open`。
4. 码与令牌都至少 128 位随机数，只在服务进程的内存里，服务重启即失效。

`saveslot open` 只能用用户会话；设了 `SAVESLOT_TOKEN` 时拒绝，同 `connect`（[`../06-cli.md`](../06-cli.md) 8.2）。

**抢先兑换**：CLI 用系统命令打开浏览器，URL 出现在这条命令的进程参数里；在 Linux 上，如果浏览器是这一次才启动的，URL 会一直留在浏览器主进程的参数里。本机别的系统用户看得见进程参数，回环端口他们也连得上（[`../06-cli.md`](../06-cli.md) 8.1「对他们只剩令牌一道防线」）。所以在码过期之前，存在被别的本机用户抢先兑换的窗口。为此：

- 码的有效期短；
- 抢先兑换之后，合法用户这一侧的兑换就是「第二次兑换」，服务同时作废抢先换出的那个令牌，并显示「这个码已被使用」，提示重新运行 `saveslot open`、检查本机是否有别的用户；
- 服务把每次兑换记进本机的服务日志；
- 在多用户的机器上，用 `saveslot open --print` 只打印地址，自己粘进已经开着的浏览器，地址不进任何进程参数。

## 3. 与服务器模式的不同

- 认证是 `X-Web-Session` 请求头里的短期令牌，没有 Cookie，不用 CSRF 令牌，没有 `code_verifier`；`Origin` 按回环来源核对。
- `WebSession.user.name` 是服务运行所用的系统用户名，取不到时用用户 ID；`mode` 为 `local`，没有 `csrf`。没有令牌时，`GET /web/session` 答 401，不带 `login`。
- `POST /web/logout` 作废这个短期令牌，答 204；别的令牌和其他一切都不受影响，用户会话也不动。
- 没有 `Saveslot-Call` 应答头（本机模式不带，[`../05-surfaces.md`](../05-surfaces.md) 第 13 节）。
- 没有登录页：用户会话本来就在本机。
- 没有对外地址：Artifact 的共享给别的账户、公开链接都不提供。
- 本机的求值与写入排同一条队，Artifact 默认检查间隔 5 分钟（[`../12-artifacts/03-evaluation.md`](../12-artifacts/03-evaluation.md) §7）。
