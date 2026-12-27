# SaveSlot · 网页查看界面 · 08 重新验证

[English](../../../spec/13-web-viewer/08-reverification.md) · 简体中文

## 1. 防的是什么

查看界面显示 Agent 写下的内容：Artifact 的标题与文字、查询结果、slot 与连接实例的名字。即使有内容安全策略（[`01-origins.md`](01-origins.md) §3），也要假设页面可能被注入脚本，它带着页面的网页会话调 `/web/…`（[`02-sessions.md`](02-sessions.md)）。

重新验证防的是三件事：

- 注入的脚本让一项高后果的操作带着人没看到的参数执行；
- 脚本读走结果（新签发的令牌、导出的数据）；
- 借人的一次确认，放行另一项操作。

做法与内核不变量 K14「确认绑定内容」的思路相同（[`../02-architecture.md`](../02-architecture.md) §3）：

- 服务端先记下要做的操作与它的参数，人确认的是记下的那一份；
- 确认在页面之外进行，页面的脚本碰不到；
- 结果只交到确认的地方，不回到页面。

这一版在命令行确认（§4），两种模式都可以。后续：服务器模式另有服务来源上的确认页；部署方的前端凭身份声明换来的用户会话（[`../02-architecture.md`](../02-architecture.md) §12「身份声明」）发起这些操作时也要确认。在那之前，这种会话照用户会话直接执行（§7）。

## 2. 哪些操作要确认

| 操作 | 网页会话发起时 | 为什么 |
|---|---|---|
| `connections.issue` | 确认 | 能签发凭证，就能给自己任意 scope（[`../06-cli.md`](../06-cli.md) 8.3） |
| `connections.update`，放宽 slot 范围时 | 确认 | 能放宽范围，就能把 Agent 自己的连接实例扩到全部 slot（同上）。新范围不超出当前范围（含从「全部」改成列表）算收窄，直接执行；改名也直接执行 |
| `export` | 确认 | 一次拿走全部数据与源数据原文 |
| `policy.set` | 确认 | 改了哪些改动不经确认就生效，相当于改确认规则本身 |

「确认」指 §3 起的整套：记下待确认的操作，由人在页面之外确认。命令行登录的用户会话做这些操作不经这一套，直接执行。

**人的环节不加重新验证**：确认、冲突裁决、回退、确认删除是查看界面的用途。被注入的页面能代人点确认；删除仍有 24 小时宽限期可以撤回（[`../03-data-model/03-deletion.md`](../03-data-model/03-deletion.md)）。

## 3. 待确认的操作

### 3.1 发起

网页会话发起 §2 表里要确认的操作时，服务不执行，而是记下一项**待确认的操作**，回 403 `reverification_required`（§3.4）。

- **先照操作本身判一遍**：此刻就会被拒绝的（名字重复、slot 不存在、连接实例已吊销、参数不合形状）按契约当场拒绝，不建项。
- **不经 GET 发起**：这几项在 `/web` 上都用会改变状态的方法，按网页会话的规则核 `Origin` 与 CSRF 令牌（[`02-sessions.md`](02-sessions.md) §2）。导出在 `/v1` 上是 `GET /v1/export`，在 `/web` 上改为 `POST /web/export`（参数放进请求体）；`GET /web/export` 回 405。否则同站的别的页面或浏览器预取，就能用一个带 Cookie 的 GET 建出待确认的导出。
- **名字在发起时解析成 ID**：参数里的 slot 名（`connections.issue` 与 `connections.update` 的 `slots`、`policy.set` 的 `slot`）在发起时解析成 `slot_id`，与名字一起记下；执行时按 ID，名字只用来显示。所以发起之后 slot 被移除、又有人建了同名的 slot，执行不会落到新的那个上，而是按契约报 `not_found`。
- **改策略记下发起时的策略**：执行时这个 slot 当前的策略与记下的不同，就不执行，报 `confirmation_mismatch`（`changed`），免得批准一份旧的、悄悄撤掉其间别的改动。
- **放宽范围记下发起时的范围**：执行时这个连接实例当前的范围与记下的不同，同样不执行，报 `confirmation_mismatch`（`changed`）；连接实例已吊销时按契约报错。
- **收窄在写事务里判**：直接执行的收窄，写入那一刻的范围若已变小、使新范围成了放宽，就不执行，改为记下待确认的操作。
- **与退出并发**：建项时对发起它的网页会话那一行加共享锁，并核对它还在；已作废就不建项、按会话失效答 401。所以退出与发起同时发生时，不会留下一项没被作废的。

### 3.2 记下什么

| 项 | 内容 |
|---|---|
| ID | `cf_` 加 16 位随机字符（Crockford base32）。只用来查状态与在命令行指名，不是凭证 |
| 用户与租户 | 发起它的会话所属的。确认只在这个租户里执行；经别的租户来确认，报 `not_found`，项仍在等待 |
| 发起方 | 那个网页会话，按它的令牌的哈希（本机是短期令牌的哈希） |
| 种类 | 契约操作名，如 `connections.issue` |
| 参数 | 带版本的 JSON（`{"v": 1, …}`），形状见 §5 |
| 参数哈希 | 参数的规范 JSON 的 SHA-256 |
| 建立时刻 | 写入这一项的那条语句执行时控制面库的时钟（`clock_timestamp()`），不是事务开始的时刻（`now()`）：事务可能等过锁，等待期间完成的登录不能算在这一项之后。本机是服务进程的时钟。其余时刻也都按同一个钟取 |
| 状态 | 见 §3.3 |
| 发起时的幂等键 | 发起请求带的 `Idempotency-Key` 与请求内容的指纹（§3.4「幂等」），没带时为空 |

- 10 分钟内没有执行就过期。
- 一个用户同时至多 10 项在等待；再发起报 `rate_limited`（`quota`），`retry_after` 是最早一项过期还要的秒数。
- **作废**：
  - 随发起它的网页会话作废：退出登录、平台的退出通知、会话被换掉（[`02-sessions.md`](02-sessions.md) §2.3）。用户发现页面不对、退出之后，注入期间建出的项就不会留在命令行的列表里等人误批。
  - 控制面库从备份还原之后运行的 `saveslot server web revoke-all` 也作废全部等待中的项（[`../06-cli.md`](../06-cli.md) 4.1）：否则还原之前已执行的项可能回到等待。
  - 服务器模式下，网页会话满 12 小时到期不作废它发起的项。本机模式下，发起它的短期令牌一旦不再有效（含到期），项就作废。
  - 作废时正在执行中的项照常执行完；没有开始就要回到等待的（§3.3），改为已作废。
  - 账户停用时项不作废，但执行时认证照样拒绝，项到时过期。

### 3.3 状态

| 状态 | 含义 |
|---|---|
| 等待（`waiting`） | 刚建出，可以执行或拒绝 |
| 执行中（`executing`） | 已经开始执行。从等待改成执行中是一次条件更新，两处同时确认时只有一方成功。超过 5 分钟（执行它的进程中途退出）算失败 |
| 已执行（`executed`） | 执行成功。导出以流开始（应答头发出）为准 |
| 失败（`failed`） | 执行时按契约报错（例如签发时 slot 已不在），错误显示在命令行上；要再做就重新发起 |
| 已拒绝（`rejected`） | 人在命令行上拒绝 |
| 已作废（`voided`） | §3.2「作废」 |
| 已过期（`expired`） | 10 分钟内没有执行 |

只有等待能变成执行中、已拒绝、已作废与已过期。一个例外：确认时租户取不到（例如正在关闭或恢复），操作还没有开始，项回到等待，过期时刻不变，可以再确认（执行期间被作废的，变成已作废）；取到租户之后报的错，即使是暂时的，也算失败。终态的项保留一天（本机模式从过期时刻起算）后删掉。

项每次已执行、报错或被拒绝，服务日志写一行 `confirmation_resolved`（[`../02-architecture.md`](../02-architecture.md) §9「服务日志」），不带参数；项删掉之后，事后靠它追查。只因过了 5 分钟而算失败的项没有这一行。

**判为失败的项可能其实已执行过**：进程在操作提交之后、改状态之前退出，或那次状态更新没有写成，项过了 5 分钟算失败，而操作已经生效。所以「失败」只说「没确认成功」，不说「没发生」。重新发起之前先看操作自己留下的东西：签发看连接实例列表，放宽范围看那个连接实例的范围，改策略看 slot 的策略，导出看写出的文件。

执行算作用户主体的调用：事件与用户会话直接调用同一操作时相同。

### 3.4 回答

```json
{
  "error": {
    "code": "reverification_required",
    "message": "this operation needs confirmation outside this page",
    "pending": "cf_7QM2XV9PKH4D0RAB",
    "expires_at": "2026-12-08T10:20:00.000Z"
  }
}
```

- HTTP 403，不带 `WWW-Authenticate` 质询。`reverification_required` 是契约的错误码（[`../04-contract-types.md`](../04-contract-types.md)「错误」），只在网页会话发起 §2 的操作时出现；连接实例做不了这些操作，用户会话直接执行，所以别的调用方见不到它。
- 回答里**不给命令行的命令**：页面可能被注入，它显示的命令可能被改成别的（例如加上 `--yes`）。页面只说「在终端运行 `saveslot approve`」，用户在命令行里看到的列表与参数由服务给出。
- 页面之后用 `GET /web/confirmations/{id}` 查状态（§5），再重新读取数据；它拿不到任何结果。
- **幂等**：发起的去重记在待确认的项上，键的范围是（用户，网页会话，键），**不进契约的幂等存储**，所以命令行用同一个键直接执行同一操作时不会回放出这个 403，页面也碰不到执行过的回执。每次发起都先判一遍（§3.1），再查键，所以此时已会被拒绝的，得到的是那个拒绝。带 `Idempotency-Key` 时，同一个会话在这一项还在等待时用同一个键重发，回同一项的同一个 403，不另建一项；项已不在等待之后再用这个键，另建一项。同一个键配了不同的请求内容，答 `invalid_argument`（`idempotency_key_reuse`，[`../04-contract.md`](../04-contract.md) §14）。没带键时每次发起都建一项（受 10 项的名额约束）。直接执行的收窄与改名不理会这个键：再做一遍结果相同。

## 4. 命令行批准

```
$ saveslot approve
waiting for confirmation, asked for in the web viewer:
  cf_7QM2XV9PKH4D0RAB  issue a connection  name: 「Cursor 记账」  2026-12-08T10:10:00.000Z
Look at one and confirm it with saveslot approve <cf_…>, or refuse it with --reject
$ saveslot approve cf_7QM2XV9PKH4D0RAB
issue a connection (cf_7QM2XV9PKH4D0RAB), asked for in the web viewer 2026-12-08T10:10:00.000Z
  name: 「Cursor 记账」
  scope: saveslot.read saveslot.write
  slots: finance
Do it? [y/N] y
```

- `saveslot approve` 列出这个用户等待中的操作；`saveslot approve <id>` 显示参数，问一次再执行；`<id> --reject` 拒绝；`--reject-all` 拒绝全部等待中的项（页面被注入、名额被占满时用）。
- **写清参数**：
  - 页面或 Agent 写的文字（连接实例名、slot 名）放在标为名字的位置，按 [`../06-cli.md`](../06-cli.md) 6.4 显示，控制字符不原样输出；
  - slot 范围是「全部」时写明含以后新建的；放宽范围时写明加了哪些；
  - 改策略写相对记下的策略的增减；
  - 导出带 `include_pending_deletion` 时写明含待删除的内容，带 `after_seq` 时写明从哪个位置之后开始。
  - 种类是这个版本的命令行不认识的，不执行，提示升级。
- **标准输入是终端时总是先显示再问**，给了 `--yes` 也一样（[`../06-cli.md`](../06-cli.md) 5.4 的例外）：防的是被注入的页面让人复制一条带 `--yes` 的命令。非交互式下必须给 `--yes`，否则显示参数、不执行，退出码 8。
- 只能用命令行登录的用户会话；设了 `SAVESLOT_TOKEN` 时拒绝，同 `connect`（[`../06-cli.md`](../06-cli.md) 8.2）。
- **结果由命令行交付**：令牌打印一次，同 `connect`；导出必须给 `-o <文件>`（没给报用法错误，退出码 2，不执行，项照旧等待），可加 `--force`、`--encrypt` 与 `--passphrase-file`，同 `saveslot export`（[`../06-cli.md`](../06-cli.md) 4.8）。
- **错误**：这项不存在或属于别的用户报 `not_found`；不在等待报 `item_closed`（已执行、失败、已拒绝、执行中时 `reason` 为 `resolved`，已过期、已作废时为 `expired`）；`saveslot approve <id>` 遇到不在等待的项，写明它现在的状态，退出码 3。
- **命令行不要求刚登录过**：服务器模式的命令行登录可以续期很久。可以接受：命令行在页面的脚本之外，页面被注入也碰不到它。

## 5. 端点

两种模式都有。服务器模式下不论查看界面开没开（`SAVESLOT_WEB`）；没有网页会话就没有人发起，列表是空的。

| 端点 | 凭证 | 做什么 |
|---|---|---|
| `GET /web/confirmations/{id}` | 网页会话 | 这一项的状态 |
| `GET /v1/confirmations` | 用户会话 | 列出这个用户等待中的操作与参数，先建的在前：`{"confirmations": [WaitingConfirmation, …]}` |
| `GET /v1/confirmations/{id}` | 用户会话 | 这一项的状态，终态的也给，直到删掉 |
| `POST /v1/confirmations/{id}/approve` | 用户会话 | 执行；结果（令牌、导出流）在这个响应里，形状同直接调用那个操作 |
| `POST /v1/confirmations/{id}/reject` | 用户会话 | 拒绝，回这一项的状态 |
| `POST /v1/confirmations/reject` | 用户会话 | 拒绝全部等待中的项，回 `{"rejected": n}` |

- 每个端点只看得到凭证所属用户的项；不存在与属于别人的同样回 404 `not_found`。
- 网页会话做不了 `/v1/…` 的任何一项（[`02-sessions.md`](02-sessions.md) §1），只能查状态：否则被注入的脚本发起之后自己批准。连接实例一项也做不了（`insufficient_scope`，`required_scope: "user_session"`）。
- 这些端点不收参数与请求体，也不理会 `Idempotency-Key`：一项至多执行一次，由状态保证。

```ts
interface ConfirmationStatus {
  id: string;                          // cf_…
  kind: string;                        // 契约操作名，如 "connections.issue"
  status: "waiting" | "executing" | "executed" | "failed" | "rejected" | "voided" | "expired";
  expires_at: Instant;
}

interface WaitingConfirmation extends ConfirmationStatus {
  created_at: Instant;
  params: Record<string, unknown>;     // 记下的参数，不带 v；按 kind，见下表
}
```

状态不含参数与执行结果。`params` 的形状（slot 写成 `{"id": "sl_…", "name": "…"}`，名字是发起时的，那时已没有名字的写它的 ID；范围是这样的列表，或 `"all"`）：

| `kind` | `params` |
|---|---|
| `connections.issue` | `name`、`scopes`、`slots`（范围） |
| `connections.update` | `id`、`name`（连接实例的名字）、`slots`（新的范围）、`from`（发起时的范围） |
| `policy.set` | `slot`、`set`（要改的键，照请求给的）、`policy`（发起时的策略） |
| `export` | `after_seq`（给了才有）、`include_pending_deletion` |

## 6. 存储

服务器模式在控制面库的远程授权组（[`../02-architecture.md`](../02-architecture.md) §5）的 `pending_operations` 表，不依赖查看界面的表；存 §3.2 的各项与开始、结束的时刻，不存执行结果。参数里可能有用户内容（连接实例的名字、slot 名）：只存到这一项删掉为止，不写进服务日志与调用记录。

本机模式没有控制面库：待确认的操作只在服务进程的内存里，服务重启之后都不存在了。

## 7. 残余

- **能运行 `saveslot` 的程序**：有 shell、读得到 `~/.saveslot/` 的 Agent 能自己运行 `saveslot approve`，本机模式与服务器模式都一样（服务器模式的命令行登录也存在本机）。这类程序防不住，与 [`../06-cli.md`](../06-cli.md) 8.3 写明的边界相同。
- **部署方的前端**：它凭的是用户会话，这一版直接执行 §2 的操作，也能批准网页会话发起的项。它被注入时，脚本能做的与用户会话一样多。
- **占满名额**：页面开着时，注入的脚本能一直占着 10 个名额，人从页面发起不了别的；用 `saveslot approve --reject-all` 清掉，或退出登录（作废它发起的项）。
- **骗人批准设备码**：被注入的页面可以自己发起一次设备码登录，诱导人在设备码验证页上批准，从而拿到一个命令行登录的用户会话，再用它批准。设备码验证页写明是哪个客户端、要的是全权的命令行登录，挡在人这一步。
- **先改名再放宽**：给连接改名不用确认。被注入的页面可以先把一个连接改成人信得过的名字，再请求放宽它，命令行显示的就是新名字。旁边写着连接的 ID，要人自己去比对。
- **人看不清参数**：命令行能做的是把参数写清楚、把别处写的文字标成名字；人不看就回答 `y`，挡不住。
