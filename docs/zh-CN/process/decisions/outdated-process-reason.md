# 决定：旧版本进程遇到已升级的租户存储时，`unavailable` 用专门的原因 `outdated`

> 2026-12-03 起草，见 [#324](https://github.com/fluxvita/saveslot/issues/324)。补的是 [`server-more-than-one-process.md`](server-more-than-one-process.md) 第 8 条留下的待定：那里先用 `stopping`，「专门的原因记入待定问题」。规则落进规格时以规格为准。

## 要解决什么

服务器模式滚动更新时，新进程打开一个租户就把它的存储升级；之后旧进程再读写这个租户，事务开头的格式核对发现格式比自己认得的新，拒绝（`format_too_new`）。现在这次请求回 `unavailable`，原因 `stopping`，`retry_after` 1，日志记 `tenant_format_too_new`（[`02-architecture.md`](../../spec/02-architecture.md) §7「锁与格式核对」）。

`stopping` 是个替身，三处不对：

1. **说的不是实情。** 这个进程没有在停止：它照常服务还没被升级的租户，`/ready` 仍回 200。运维从客户端的报错分不出「真在下线」与「版本错配」，前者等一会儿就好，后者要看部署里是不是还留着旧版本。
2. **误导读它的模型。** MCP 把 `stopping` 说成"saveslot is stopping"，Agent 会照着告诉用户"服务在停机"。
3. **重试多半落回同一个旧进程。** 这个应答不关连接；客户端在同一条保活连接上重试，负载均衡器按连接转发、不会重新挑进程，于是一直撞同一个旧进程，直到它被换掉。`retry_after` 1 秒的意思本来是"换一个进程试试"，现在做不到。

还有一种情形重试永远不会好：只有一个进程、或者全部进程都是旧版本（例如更新到一半回滚了），而某个租户已经被新版本升级过。现在客户端只看到一个"正在停止"，不知道该交给运维。

## 决定

1. **新原因 `outdated`**：「处理这次请求的进程比这个租户的存储旧」。只用于这一种情形（`format_too_new`），其余不变：仍是 `unavailable`，HTTP 503，`retry_after` 1，日志仍记 `tenant_format_too_new`（带租户 ID）。`stopping` 回到只表示「进程正在停止」。
2. **这个应答关掉连接**：HTTP 应答带 `Connection: close`，`/v1` 与 `/mcp` 都这样。客户端重试时只能新开连接，经负载均衡器有机会落到新进程上。
3. **客户端怎么做**（写进 04-contract）：照 `retry_after` 重试，用新连接；隔一段时间（例如一分钟）仍是 `outdated`，说明部署里还有没换掉的旧版本，或者数据被更新的版本动过而服务被回滚了，这不是调用方能修的，交给运维。CLI 的退出码仍是 7（`unavailable` 一律如此）。MCP 的说法：「这台 saveslot 服务器比数据的存储格式旧，正在被换下；N 秒后重试」。
4. **进程不因此转为未就绪。** 一个进程遇到 `format_too_new`，`/ready` 照旧，继续服务别的租户。

## 兼容

- `reason` 在线上是开放的字符串（[`04-contract-types.md`](../../spec/04-contract-types.md) 第 9 节）。不认识 `outdated` 的客户端按 `unavailable` 的默认办法处理，照 `retry_after` 重试；这一版之前的 MCP 渲染落到默认分支，说"saveslot is not ready"，比现在的"正在停止"更接近实情。契约包里 `unavailable` 的原因列表加一项。
- **本机模式不涉及**：本机模式只有一个进程，打开数据目录时就核格式，过新的拒绝启动（退出码 5），走不到这个应答。
- 多个进程之间不用约定什么：这个原因只由旧进程给出，新进程本来就不会遇到。

## 不选的做法

- **保留 `stopping`**：上面三处问题都在。
- **复用 `starting`**：同样不是实情，这个进程早已启动完成。
- **换一个 HTTP 状态码**（例如 421 Misdirected Request）：契约按 `code` 定状态码，为一种情形开一个只在 HTTP 面上的特例，MCP 面上没有对应，客户端要多处理一种；421 的语义是「这个连接不该发到这里」，与 HTTP/2 的连接复用有关，中间的代理未必原样转发。
- **旧进程转为未就绪**（`/ready` 回 503）：一个租户被升级，就把所有旧进程从负载均衡器里摘掉。滚动更新变成一次性切换，容量骤降，旧进程手上还没升级的租户也一并不服务了；而滚动更新里旧进程本来就会被逐个换下。
- **旧进程把请求转给新进程**：进程之间互不知道，没有内部寻址；为一种过渡情形加进程间转发不值得。

## 它改了哪些已有的规定

- **04-contract**：`unavailable` 一行，`stopping` 里「或服务器模式下这个进程比租户存储的格式旧、该被换下」移到新原因 `outdated`，并写明客户端的做法（决定 3）。两版。
- **05-surfaces**：`unavailable` 的文案表加 `outdated`；HTTP 一节写明这个应答带 `Connection: close`。两版。
- **02-architecture** §7「锁与格式核对」：回的原因改为 `outdated`。两版。
- **08-open-questions**：这一问由本文定下，不另开待定条目。
- **[`server-more-than-one-process.md`](server-more-than-one-process.md) 第 8 条**：括号里「专门的原因记入待定问题」后加一句指向本文，其余保留原文。
- **代码**：契约包的原因列表；服务层把 `format_too_new` 映射到 `outdated`；HTTP 层对这个应答关连接；MCP 的文案。

## 怎么验

- **两个版本的进程**（PostgreSQL）：新进程升级一个租户之后，旧进程对它的读和写都回 `unavailable`（`outdated`，`retry_after` 1），应答带 `Connection: close`；同一个客户端紧接着的请求走的是一条新连接（测试里用保活的 agent，看两次请求的套接字不同）；旧进程上别的租户照常应答，`/ready` 仍 200；日志里一条 `tenant_format_too_new`。
- **MCP 面**：同一情形给出决定 3 的说法。
- **契约**：契约包 `unavailable` 的原因列表含 `outdated`；服务层把 `format_too_new` 映射成它，`stopping` 只剩进程停止这一种来源（各有用例）。

## 分步交付

一个 PR：规格两版（02、04、05）、契约包、服务层与 HTTP、MCP 文案、测试。
