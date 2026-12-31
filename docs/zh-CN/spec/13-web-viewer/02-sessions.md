# SaveSlot · 网页查看界面 · 02 网页会话

[English](../../../spec/13-web-viewer/02-sessions.md) · 简体中文

## 1. 是什么

**网页会话**是第三类凭证（[`../04-contract.md`](../04-contract.md) 第 12 节）。它不是新的主体，而是**用户主体加一个收窄的操作集合**。

| 凭证 | 主体 | 能做什么 |
|---|---|---|
| 用户会话 | 用户 | 一切 |
| 连接实例 | 连接实例 | 按 scope 与 slot 范围 |
| **网页会话** | 用户 | [`README.md`](README.md)「做什么」表里逐个列出的操作；签发连接实例、放宽 slot 范围、改 slot 策略、导出只能发起，确认之后才执行（[`08-reverification.md`](08-reverification.md)） |

- 写、确认、裁决记在**用户主体**名下，事件里 `via` 仍为 `call`，事件格式不改。读按下面那一条。
- 网页会话只在查看界面的来源上、只对 `/web/…` 有效；`/v1` 照旧只认 `Authorization` 里的用户会话或连接实例令牌。
- **认证时核的状态与用户会话相同**：账户停用、租户不在启用状态、用户主体已停用（例如导入之后，[`../04-contract.md`](../04-contract.md) 第 17 节），一律 `unauthenticated`，`reason` 同用户会话。网页会话绑在用户主体的 ID 上，导入之后不会落到新的主体上。
- **网页会话的读不写进读取记录，`/web` 上也不拿调用方本人过去的读当作它看过的东西**（决定记录 `web-session-reads.md`）。网页会话解析出来的是用户主体，和命令行、API 上的用户会话是同一个 actor，所以两样都要：它的读不写 `read_log`、不更新 `last_read`，其他操作附带的读也一样（Artifact 保存前的试跑、`artifact.health`、带 `check: true` 的 `artifact.get`、`deletion_preview`，以及 `resolve` 答 `confirmation_mismatch` 时附带的那次详情读）；`/web` 上凡是按「调用方本人读过什么」作答或作判断的地方，都不查 `last_read`、不查本人的回执。所以 `/web` 上没有兜底：`ver`、`item_ver`、`sv` 都明确带上，没带的答 `read_first`，原因是 `no_read`（不去查别的 task 下的读），命令行先读过同一项、同一张表也一样；一次写入（确认或裁决的 `resolve`）碰到另一个开着的事项的目标时，写入方不算读过那一项（`writer_had_read` 为 `false`），那一项被刷新、保持打开，不被取代；撤回删除不需要（[`../04-contract.md`](../04-contract.md) 第 6 节）。`since: "my_last_read"` 答 `read_first`（`no_read`）：查看界面按位置跟随变化（`activity`，[`05-browsing.md`](05-browsing.md) §7）。按调用方本人的读算的提示 `schema_updated`、标记 `possibly_affected` 及其在 `marks_summary` 里的计数都不给。`/web` 有意读读取记录的地方，和 `/v1` 上一样：读取审计（`reads.list`）、历史时间线里列出的读者、`history` 明确给出的读取点（`as_of: {read}`、`as_of: {task}`）。两条规则出自内核调用上下文里的同一个标志，只由服务层按解析出的凭证设：租户自己的用户、在自己的网页会话里；内核照标志执行，看不到凭证。任何请求参数、请求头、Cookie 都设不了它，别的入口（`/v1`、MCP、确认页）都不能让读不记。被共享的账户查看与生成快照不在其内。

## 2. 服务器模式

### 2.1 怎么得到

查看界面发现没有网页会话时：

1. 生成一个 `code_verifier`（RFC 7636，43 到 128 个字符），连同当前要看的路径与片段（如 `/artifacts/ar_…`；中转页的片段里是链接的令牌，丢了登录之后就打不开）存在这个标签页里（`sessionStorage`）；整页跳转到服务来源的登录入口 `GET /oauth/web?code_challenge=<S256 摘要>`（[`../05-surfaces.md`](../05-surfaces.md) 第 15 节）。`code_challenge` 不是 43 个 base64url 字符时回 400。
2. 服务来源：
   - 已经登录：签一个**一次性码**，绑定这次登录与 `code_challenge`，整页跳回 `SAVESLOT_WEB_ORIGIN/#code=…`。这次登录剩下的时间不到一个码的有效期（60 秒）时不签码，先让人重新登录，同授权页与设备码验证页（[`../05-surfaces.md`](../05-surfaces.md) 第 15 节）；
   - 没有登录：经身份提供者的 `beginLogin` 送去登录（本地账户的登录页，或外部登录的平台；不给发起登录的客户端，[`../02-architecture.md`](../02-architecture.md) §12），`returnTo` 就是这一次的 `/oauth/web?code_challenge=…`，登录后回到这里，再签码跳回。`beginLogin` 拒绝时（上一条「先让人重新登录」也一样），状态码、响应头与 cookie 照它给的，不带页面内容的换上与授权页相同的通用错误页（[`../02-architecture.md`](../02-architecture.md) §12 `paths` 一行）；
   - 账户已停用、用户没有启用的租户：不签码，显示与登录页相同的错误页。
3. 查看界面用码与 `code_verifier` 换网页会话（`POST /web/session`，请求体 `{code, code_verifier}`），服务端核对摘要；然后用 `history.replaceState` 去掉片段，回到第 1 步存下的路径与片段。**只兑换一次，不重试**：第二次兑换会作废第一次换出的会话，重试的请求会把人从刚拿到的会话里登出；兑换有任何失败，都丢掉带码的片段与存下的 `code_verifier`，从第 1 步重来，要看的路径与片段沿用存下的那一份，不取此刻地址栏里的。换一个账户登录也带着它们。

- **码只能凭这个标签页兑换**：码泄漏到浏览器历史、扩展或别的地方，没有 `code_verifier` 也换不出会话；别人把他自己的码塞给用户，用户的标签页里没有对应的 `code_verifier`，同样换不出，用户不会被登进别人的账户。
- 一次性码只能用一次，60 秒内过期；跳回的地址只能是配置的 `SAVESLOT_WEB_ORIGIN`。**同一个码第二次兑换**时，除了拒绝，还作废第一次用它换出的网页会话（同 RFC 6749 §4.1.2 的做法）。这一条只在码还在、也就是 60 秒有效期之内成立：定期清理会删掉过了 60 秒的码，用没用过都删；码已经不在时，再兑换按未知的码拒绝，第一次换出的会话不受影响。不为这一条把用过的码多留。
- 码与网页会话令牌都至少 128 位随机数；CSRF 令牌由会话令牌派生（§2.2）。
- 码放在 URL 的片段里，不进服务器的访问日志与 `Referer`。

### 2.2 存放与请求

**存放**：查看界面来源上的 Cookie `__Host-saveslot-web`：`Path=/`、不设 `Domain`、`HttpOnly`、`Secure`、`SameSite=Strict`。`__Host-` 前缀让同站的别的子域塞不进同名 Cookie；请求里同名 Cookie 不止一个时拒绝（`unauthenticated`）。服务端存令牌的哈希。

**写请求**：一切非 GET 请求（含 Artifact 求值的 `POST`）校验 `Origin` 等于查看界面的来源，并在 `X-CSRF-Token` 请求头里带 CSRF 令牌（`GET /web/session` 取得，§5）。**CSRF 令牌不存**：它是网页会话令牌的 HMAC-SHA256，密钥由句柄签名密钥按「网页 CSRF」这一用途派生（[`../02-architecture.md`](../02-architecture.md) §5，与 05-surfaces 表单令牌的做法相同）；页面刷新之后只剩 Cookie，`GET /web/session` 从 Cookie 里的会话令牌重算出它交给页面，请求带来时同样重算比较。例外是 `POST /web/session`：兑换时还没有会话，它只核 `Origin`，安全靠 `code_verifier`；已有会话 Cookie 时，换出的新会话替换旧的，旧的作废。

**GET 不改动任何东西**：`/web` 上没有一个 `GET` 会改数据、设置或凭证，也不会记下待确认的操作（[`08-reverification.md`](08-reverification.md) §3.1）。GET 不核 `Origin`、也不必带令牌，所以同站的别的页面或浏览器预取，就能带着 Cookie 发出一个。**只有一个例外**：带着 CSRF 令牌（见下）的 GET 算作用了这个会话，可能把它的到期时刻往后移（§2.3）；不带令牌的不算，所以别的页面不能让一个会话一直活着。

**带了令牌的 GET**：GET 可以不带 `X-CSRF-Token`；带了的同样要核，在读任何数据之前核，令牌不是 Cookie 里那个会话的就以 `csrf_mismatch` 拒绝。令牌认得出会话，所以 Cookie 被另一个标签页替换之后，原来的页面拿不到后来登录的用户的数据。查看界面的页面对 `/web/…` 的每个请求都带它，只有 `GET /web/session` 与 `POST /web/session` 除外，令牌正是从这两个取得的。只有脚本发出的请求带得了这个头：在浏览器里打开的地址（跳转、重定向、下载链接）、图片与表单都带不了，按没带的 GET 应答。查看界面的页面不以这些方式访问 `/web/…`；登录入口（§2.1）与查看界面自己的文件不在 `/web/…` 下。核对在请求到达时做，与非 GET 请求一样，应答之前不再核：长轮询一直用它到达时的那个会话，每次唤醒后的读重新认证它（§3），不管 Cookie 后来变成什么，所以答的是那个会话的数据，或者 401。本机模式没有 CSRF 令牌，不看这个头。

### 2.3 时长与作废

**时长**（服务器模式；本机模式的令牌见 [`03-local-access.md`](03-local-access.md) §2）：会话在用就一直有效。30 天没有用过就到期，最晚在兑换之后 180 天到期；到期后重新登录。它不随派生它的那次登录过期而失效（外部登录的登录态只有 10 分钟，跟着它会每 10 分钟掉线）。

- **用**指一次通过认证、带着这个会话的 CSRF 令牌的 `/web/…` 请求，但 `GET /web/activity`、查询待确认操作的状态（`GET /web/confirmations/{id}`）与 `POST /web/logout` 不算：前两种是页面只要开着就会发的，所以隐藏的标签页、没有新数据的页面不算在用。可见的 Artifact 页因数据变化而重新计算的算在用，哪怕没有人操作；180 天的上限管住这种情形。`GET /web/session` 不带令牌，不算；页面接下来的请求算。
- **到期时刻**移到这次使用之后 30 天，不超过那 180 天。只在能往后移一天或更多时才移，所以一天至多移一次，有几个进程时也一样；会话因此可能比这两个期限早到期至多一天，不会更晚。已作废、已过期的会话不会因此恢复。到期时刻没能移动时，请求照常答复。
- **Cookie** 只在兑换时设一次，时长是那 180 天加上下一条的 30 天，到期时刻移动时不重设。它不说明会话是否有效。从会话只有 12 小时的版本升级上来时已有的会话，照常往后移，但它的 Cookie 满 12 小时就没了。
- **到期之后**，会话以 `expired` 拒绝（§5），它的行再留 30 天，名字与邮箱清空，然后删掉。这样开着的页面分得出会话是过期了还是作废了：作废的，行已经不在。这 30 天里，会作废会话的操作照样删掉这一行，此后以 `invalid` 拒绝。
- **那次登录的邮箱**只在兑换之后 12 小时内算数（[`../12-artifacts/06-sharing.md`](../12-artifacts/06-sharing.md) §1「打开」）。

**开着的页面遇到会话过期**（服务器模式），自己去登录（§2.1），再回到原来的路径与片段：

- 只在 `expired` 时。以别的 `reason` 或不认识的 `reason` 拒绝时，保持已退出的样子，留着登录按钮：用户可能在这个或别的标签页退出了。
- 只在页面可见时。在后台得知过期的，回到前台时再读一次 `GET /web/session`，仍以 `expired` 拒绝才离开；这期间别的标签页可能已经登录，会话也可能已被作废。
- 有输入还没保存，或正在发起操作、有操作在等确认时不离开：说明会话已过期，输入留在页面上，把按钮留给用户；在别的标签页登录了同一账户的，这一页接着用。
- 只试一次：回来又被拒绝的，显示按钮。
- 用户点了退出之后不去登录：不论 `POST /web/logout` 答什么，页面都保持已退出。

会话有效、只是邮箱不再算数的（`verified_email_expired`），按同样的规则办。

**作废**：网页会话随派生它的那次登录一起作废，用的是授权服务器「退出登录」的同一个操作（[`../02-architecture.md`](../02-architecture.md) §12）：

- **在网页上退出**（`POST /web/logout`，带 CSRF 令牌）：作废这个网页会话，并结束服务来源的那次登录；按 §12，从这次登录得来的命令行用户会话也一并结束。会话已经过期的，那次登录已不在、无从结束，只作废这个会话并清掉 Cookie，这样刷新页面和别的标签页也都是已退出。
- **平台的退出通知**（外部登录）：按（用户，平台会话 ID）找到要作废的网页会话与一次性码。网页会话记着派生它的那次登录的平台会话 ID，所以那次登录过期、它的行删掉之后，平台的退出通知照样作废得到它。**没有这个通知，SaveSlot 无从得知**：在平台上停用或退出的账户，已有的会话一直可用到自己到期，最长到兑换之后 180 天。平台不为此发通知的，部署方在这里停用这个用户（`saveslot server user disable --subject <账户 ID>`）。
- **改口令**：作废这个用户全部的网页会话与一次性码。
- **停用账户**：作废这个用户全部的网页会话与一次性码，网页登录与用户会话也一并结束；再启用后要重新登录（[`../06-cli.md`](../06-cli.md) 4.1 `server user disable`）。
- **控制面库从备份还原之后**：控制面库自己发现不了被还原，部署方要运行 `saveslot server web revoke-all`，作废全部网页会话与一次性码，以及全部等待确认的操作，并停止全部 Artifact 的公开（[`../06-cli.md`](../06-cli.md) 4.1），否则已经退出的会话、已经停止的公开会随备份回来。

网页会话发起的、还在等待确认的操作随它一起作废（[`08-reverification.md`](08-reverification.md) §3.2）。

作废的次序与兑换的锁见 [`../02-architecture.md`](../02-architecture.md) §12（「锁的次序」与「退出登录」）：先删一次性码、再删网页会话；兑换时对账户行与那次登录取共享锁，并核对登录还在。所以退出与兑换同时发生时，不会留下一个没被作废的会话。

## 3. `/web` 与 `/v1`

`/web/…` 的路径是 `/web` 加上同一个 `/v1` 路径（例如 `POST /web/artifacts/{id}/evaluate`），**语义相同，以下各项除外**：

| 项 | `/web` |
|---|---|
| 认证 | 只认网页会话；带了 `Authorization` 一律拒绝，不两个都认 |
| 401 | 不带 OAuth 的 `WWW-Authenticate` 与受保护资源元数据；响应体给出登录地址，同 `GET /web/session` |
| 允许的操作 | §1 的操作集合 |
| 要确认的操作 | 记下来、不执行，回 403 `reverification_required`（[`08-reverification.md`](08-reverification.md) §3）；导出用 `POST /web/export` 发起，`GET` 回 405 |
| 只在 `/web` 上的操作 | 操作区块的五个（[`../12-artifacts/05-actions.md`](../12-artifacts/05-actions.md) §5）：`/v1` 上没有对应的路径 |
| 集合之外的操作 | 403，`insufficient_scope`，`required_scope: "user_session"`；不带 `WWW-Authenticate` 质询 |
| 契约里「只给用户会话」的操作 | 在集合之内的，网页会话满足这个要求，只有两处例外，按集合之外的操作拒绝（`insufficient_scope`，`required_scope: "user_session"`）：`resolve` 用这一项 `user_session_only` 里的处理方式（slot 策略的 `undo_revoke_others` 为 `user_confirms`，或它的 `user_session_only` 含 `schema_change` 的确认；[`../04-contract.md`](../04-contract.md) 第 6 节），在 `resolve` 的事务里按当时的状态判，和那一节判连接实例的调用一样；网页会话看到的 `decisions` 不列这些，由本人在服务来源自己的确认页（`confirm_url`，见下一行）或命令行上做；整个 slot 的 `deletion_preview` 与 `delete`（`kind: "slot"`，带不带 `immediate` 都算），查看界面撤不回它。按 ID 查整个 slot 的删除的状态（`slots.deletion_status`）在集合之外，同样这样拒绝 |
| 幂等的「调用方」 | 网页会话所属的用户主体（与这个用户的用户会话同一个调用方），契约第 14 节其余规则照旧。**先核操作集合与「不能改查询部分」，再查幂等记录**：否则网页会话拿用户会话用过的键与同样的内容重发，就能回放出它本来做不了的操作的结果。一项已经处理过时，网页会话对它重发同一个处理方式（带不带同一个键），只要处理它的不是连接实例、处理方式相同、slot 策略把这种处理方式保留给用户会话（待确认的 `confirm` 看现在或曾经的策略；`schema_change` 的确认、冲突的 `take_candidate` 与 `take_previous`、已标记的 `revoke` 看现在的策略），就按集合之外的操作拒绝，页面应重新读取这一项：日志里不记处理时保留了哪些处理方式，所以宁可多拒，网页会话自己做过的同一个处理重试时也会被拒 |
| `Idempotency-Key`、`X-Task-Id` | 收，同 `/v1` |
| 读取记录、兜底与提示 | 不写；不拿调用方本人过去的读当作看过（§1）：`ver` / `item_ver` / `sv` 不兜底（`read_first`，`no_read`），`since: "my_last_read"` 答 `read_first`，不给 `schema_updated`、`possibly_affected` |
| `confirm_url` | 服务器模式：网页会话读到的事项详情，在 `user_session_only` 不为空时带 `confirm_url`，和连接实例一样（[`../05-surfaces.md`](../05-surfaces.md) 第 15 节「本人确认页」）。`confirmations` 那一行把签发者记为查看界面，不带连接实例；「一个签发者对一个对象至多一个有效令牌」对查看界面同样成立，所以再读一次详情给回同一个地址；确认页写明它是从查看界面签发的。签发它写一行 `confirmations`，它不是读取记录。本机模式：没有地址，页面给命令 |
| `activity` 与它的长轮询 | `GET /web/activity` 与 `GET /web/slots/{slot}/activity/tables`，同 `/v1`（[`../05-surfaces.md`](../05-surfaces.md) 第 14 节「`activity` 的位置与长轮询」）：`wait_ms` 至多 30000；是 `GET`，可以不带 CSRF 令牌（§2.2）；每次唤醒后的读重新认证网页会话，会话过期或作废时以 401 结束等待。等待计入「用户的各会话合计」那一档上限，与命令行的 `--follow` 共用。本机模式相同，用 `X-Web-Session`（[`03-local-access.md`](03-local-access.md)） |
| 限流 | 与 `/v1` 同样计入租户的限流，一个请求计一个 |
| `Saveslot-Call` 应答头 | 给，同 `/v1` |
| 跨源与 CSRF | 不进 `SAVESLOT_ALLOWED_ORIGINS`；一切非 GET 请求要求 `Origin` 等于查看界面的来源，并带 CSRF 令牌（`POST /web/session` 除外，§2.2）；带了 CSRF 令牌的 GET 也按它核 |
| 调用记录 | 一个请求一条，`via` 为 `session`，`route` 是 `/web` 的路由名，即 `web.` 加上它所对应 `/v1` 路由的名字（`web.artifact`）；会话端点的分别是 `web.session` 与 `web.logout`。兑换发生在还没有会话的时候，因 `Origin` 或 CSRF 令牌被拒的请求也还没有落到哪个租户的调用方：它们同未认证的请求一样，只写服务日志那一行（`web.session.redeem`、`web`），不写调用记录；调用记录的格式不改（[`../02-architecture.md`](../02-architecture.md) §9） |
| Artifact 求值的 `304` | 网页会话算所有者（[`../12-artifacts/03-evaluation.md`](../12-artifacts/03-evaluation.md) §7） |

本机模式另有不同，见 [`03-local-access.md`](03-local-access.md)。

### 3.1 随数据刷新

开着的页面靠 `activity` 的长轮询知道数据变了，再决定要不要重新读，不按固定间隔重查（README「做什么」）。`activity` 不留读取记录（[`../04-contract.md`](../04-contract.md) 第 10 节 `activity`），没有相关的变化时页面什么也不读。

- **一个浏览器一条长轮询**：同一个浏览器里开着的查看界面页面共用一条 `GET /web/activity` 的长轮询（规则见上表 `activity` 那一行），由其中一个页面发起，靠浏览器在页面之间持有的锁选出；它经浏览器的页面间消息把读到的条目和自己的位置发给其余页面，一个浏览器里的几个 Artifact 页都由这一条长轮询供给。发起的页面关掉后，它的锁随之释放，由另一个页面从它最后发出的位置接手。多开几个页面也只占一个等待者。发起长轮询的页面在后台时照常发起。浏览器没有这种锁或页面间消息时，每个页面各自轮询。
- **只在同一个用户的页面之间共用**：这一节的锁与页面间消息都以登录的用户（`WebSession.user.id`）命名，所以同一个浏览器里两个用户的页面不共用长轮询、位置、条目与结果。服务器模式下会话是浏览器的 cookie，一个标签页换了用户登录之后，还开着的标签页发出的请求都以 `csrf_mismatch` 拒绝（§2.2），所以哪个页面都不会把新用户的数据当作原来那个用户的显示出来。被这样拒绝的页面重新读取自己的会话：还是同一个用户的（重新登录过），就用新令牌接着做；是另一个用户的，就不重发原来的请求，变成新用户的页面，原来那个用户的东西一样不留，并退出那个用户的共用。应答期间会话被换掉、得到 401 的请求（例如长轮询）也这样做。为了让页面不必等到发请求才知道，每个页面打开时说明自己是谁的，别的用户的页面听到后重新读取自己的会话；浏览器从往返缓存里恢复的页面也重新读取。会话没读到（没有应答，或 5xx）时，过 5 秒再读。
- **长轮询的应答**：每次最多等 25 秒（`wait_ms` 25000），接着上一次应答的 `next_position`。`has_more` 为 true 时立刻再读、不等待，这一页是空的也一样。满了上限得到 429 `rate_limited`（`busy`）时，按 `retry_after` 再试；网络出错或 5xx 时，隔 1、2、4……秒再试，最多 30 秒。服务拒绝 `after`（400）时，丢掉这个位置，重新从末端取，各页都重新求值。401（会话过期或作废）只结束得到它的那个页面的长轮询：它像别的 401 一样显示登录，并释放锁；接手的页面用自己的会话请求（本地模式下每个页面各有自己的令牌，[`03-local-access.md`](03-local-access.md) §2）。过了等待时间很久还没有应答的一次轮询，放弃后重新发起。
- **位置与开始**：第一个 Artifact 页先取末端（`after=end`、`wait_ms` 0），再求值，再从这个位置跟读。另一个页面已在发起长轮询时打开的页面，向它要当前位置，求值，再跟着它发来的条目；求值期间发来的条目可能多引起一次求值。
- **恢复与导入**：410 `handle_expired`（`restored`）时，位置换成明细里的 `current`，开着的 Artifact 页都重新求值，并重新读取自己的 Artifact，因为恢复可能改了它。
- **Artifact 页什么时候重新求值**：条目的 `slot_id` 是这个 Artifact 引用的 slot，而且 `write`、`resolve` 类的条目它的 `tables` 与上一次求值的 `tables`（[`../12-artifacts/03-evaluation.md`](../12-artifacts/03-evaluation.md) §5）有交集，按表 ID 比；这个 slot 的 `schema_change`、`slot`、`deletion` 类条目一律重新求值。上一次求值没有 `tables`（不给或为空）时，这个 slot 的每条 `write`、`resolve` 都重新求值。其余条目不求值。重新求值同样不留读取记录（§1）；在后台不求值与合并条目，是为了省下求值的开销。
- **合并条目**：收到第一条与它相关的条目之后，页面等 2 秒，把这段时间里收到的条目合成一次求值，一个 Agent 连着做的几次写入只引起一次求值。这次求值和别的检查一样带 `etag`，守检查之间 30 秒的间隔（[`../12-artifacts/03-evaluation.md`](../12-artifacts/03-evaluation.md) §7）：离页面上一次求值不到 30 秒时，到满 30 秒那一刻再求值；得到 `rate_limited`（`min_interval`）时，过 `retry_after` 再求值。其间到达的条目都并进这一次，一条也不丢，只有新的求值才读到的表的条目也不丢；求值失败时，隔 30 秒带着它们再做一次。所以服务正常应答时，与前台页面相关的变化，写入后最多约 30 秒显示出来。
- **显示同样内容的页面只求值一次**：同一个浏览器里显示同一个 Artifact、同样参数的页面（给出默认值与不给算同样），合起来只做一次求值，因为检查的间隔也把它们算成一组（[`../12-artifacts/03-evaluation.md`](../12-artifacts/03-evaluation.md) §7）。最先到时间的页面拿到以这个 Artifact 与参数命名的锁，由它求值，其间其余页面不求值。它经浏览器的页面间消息把结果发给其余页面，各页当作自己的求值：显示它，在它发出之前到达的条目算在里面，30 秒与一小时都从它算起。页面自己做的求值（打开、选参数、手动刷新）也一样发给其余页面；被拒时的 `retry_after` 对它们都算数。发出结果之后，它把锁再留 10 秒，因为锁与消息之间没有先后保证：结果还在路上时到了时间的页面，发现锁被占着，一秒后再看，那时已经收到结果。在后台的页面也显示发来的结果。求值的页面关掉或求值失败时，锁马上放开，由其中另一个来做。浏览器没有这种锁或页面间消息时，每个页面各自求值，最后一个显示变化可以晚于 30 秒。
- **修订不同**：结果的修订与页面显示的 Spec 不是同一个（更新的，或恢复之后更旧的）时，页面在前台重新读取这个 Artifact；读取失败时，像求值一样再做。用户选的参数保留，除非这个修订不再接受它。求值因为参数被拒（`invalid_argument`）时也这样做。用户在抽屉或对话框里改的内容，始终以打开它时的修订为准，所以保存时若已有更新的修订，会以过期被拒（`artifact_outdated`）。
- **在后台**：在后台的页面，以及上面开着抽屉或对话框的页面，不求值；回到前台或关上抽屉时，其间收到过与它相关的条目，就按上面的规则为它们一并求值一次，没有收到就不求值。每小时一次的检查（[`../12-artifacts/03-evaluation.md`](../12-artifacts/03-evaluation.md) §7）在后台也不做；回到前台时，上一次检查已过一小时以上的页面做一次。
- **看不到的变化**：`activity` 只列进了日志的操作（[`../04-contract.md`](../04-contract.md) 第 10 节 `activity`「它看不到的」）。外部只读表的行不在日志里，Artifact 读外部只读表时，它们的变化不会让页面刷新。Artifact 存在应用存储里、不进日志，`activity` 里也没有它的条目：只改了 Spec 而数据没变时，页面不会自己刷新，除非这个浏览器里显示同样内容的另一个页面其后求过值；重新求值的结果带修订号，所以数据一变，Spec 改了没有也一并看出来。
- 查看界面不用 `include_principals` 与 `exclude_actor`。
- `activity` 只给网页会话这一种属于用户本人的查看方式：分享给别人看的与公开链接拿不到它，它们不该知道写入的时刻与频率；看别人分享来的 Artifact 的页面因此按固定间隔检查（[`05-browsing.md`](05-browsing.md) §13）（决定记录 [`../../process/decisions/viewer-and-artifacts.md`](../../process/decisions/viewer-and-artifacts.md) §3）。

### 3.2 连接实例与 slot

网页会话可以吊销连接实例、给它改名、收窄它的 slot 范围，以及移除空 slot，都与 `/v1` 上一样（[`../04-contract.md`](../04-contract.md) 第 12、17 节），不要重新验证：它们只收回权限或改名字。

- **只许收窄**：新范围里的每个 slot 都在连接实例现在的范围里，才接受。其余都算放宽，要确认：记下来、不执行（`reverification_required`，[`08-reverification.md`](08-reverification.md) §3）。从「全部」改成列表算收窄；从列表改成「全部」算放宽，即使列表里已经有现存的每一个 slot，因为「全部」包括以后新建的。在写入的事务里按当时的范围判，所以先一步完成的另一次修改算在内。`connections.update` 的其他拒绝都在它之前判：空列表报 `empty_slots`；要收回全部访问，就吊销。
- **正在删除宽限期里的 slot** 还在范围里，但 `connections.list` 不列它，所以照页面上显示的列出新范围，就会把它一并移出，撤回删除也不会把它加回来。页面无从知道有没有这样的 slot，在收窄范围的地方写明这一点：要把它加回来，用命令行（`saveslot connection slots … --add`），或放宽范围再确认。
- **吊销**的保证与 `/v1` 上相同：这个连接实例的下一次请求被拒（`unauthenticated`，`revoked`），正在等待的长轮询在下一次读取时同样被拒；已经通过认证的请求照旧做完。
- **移除 slot** 只接受空的，按 ID；是不是空，在移除它的那个事务里判。有记录的被拒（`slot_not_empty`），绝不会当作整个 slot 的删除来做，网页会话做不了那种删除。

## 4. 存储

控制面库新增一组表「网页」，有自己的格式版本（`control_meta` 加一行 `web_format`，从 1 起），按「控制面库的升级」升级（[`../02-architecture.md`](../02-architecture.md) §5、§8）。之后的功能（公开链接）按步骤加表，格式号随之加一；分享的索引不在这一组，在控制面自己的那一组（[`../12-artifacts/06-sharing.md`](../12-artifacts/06-sharing.md) §6），重新验证的表不在这一组，在远程授权组（[`08-reverification.md`](08-reverification.md) §6），关掉查看界面的部署也有：

| 表 | 内容 |
|---|---|
| `web_sessions` | 网页会话令牌的哈希 → 用户、派生它的那次登录（登录 ID，外部登录时另有平台会话 ID）、给用户显示的名字（`WebSession.user.name`：账户名，或外部登录给的显示名，没给时是账户 ID；兑换时从那次登录取）、那次登录的已验证邮箱与它给没给登录时刻（[`../02-architecture.md`](../02-architecture.md) §5）、换出它的一次性码、建立与过期时刻。按用户、登录、平台会话 ID 建索引。CSRF 令牌不存（§2.2）。名字只为这个会话存，随会话一起删掉（退出、改口令、过期、`revoke-all`），别处不留，也不写进日志；其间本地账户改了名，到会话结束前仍显示旧名。之所以要存，是因为会话比只有 10 分钟的外部登录长。到期之后这一行再留 30 天，名字与邮箱清空（§2.3） |
| `web_codes` | 一次性码的哈希 → 用户、那次登录（登录 ID 与平台会话 ID）、`code_challenge`、过期时刻、是否已用 |

本机模式没有控制面库：网页会话与一次性码只在服务进程的内存里，服务重启即失效。

## 5. 端点

| 端点 | 在哪 | 做什么 |
|---|---|---|
| `GET /oauth/web?code_challenge=…` | 服务来源 | 登录入口（§2.1） |
| `POST /web/session` | 查看界面的来源 | 用一次性码换网页会话（请求体 `{code, code_verifier}`；本机模式见 [`03-local-access.md`](03-local-access.md)）；返回 `{"session": WebSession}`，本机模式另带短期令牌（[`03-local-access.md`](03-local-access.md) §2） |
| `GET /web/session` | 查看界面的来源 | 有网页会话时返回 `WebSession`（下面）；没有时回 401，响应体 `{"error": {"code": "unauthenticated", …}, "login": "<登录地址>"}`，本机模式没有 `login` |
| `POST /web/logout` | 查看界面的来源 | 退出（§2.3） |
| `/web/…` 其余 | 查看界面的来源 | §3 |

**`/web` 上这些检查的应答**（响应体是 `{"error": {...}}`；这几个错误码只出现在 `/web/…` 上，不进契约的 `ErrorCode`）：

| 情形 | 状态码 | `error.code` | `reason` | 页面怎么做 |
|---|---|---|---|---|
| 非 GET 请求没有 `Origin`，或不是查看界面的来源（两种模式） | 403 | `origin_mismatch` | — | 不该在正常使用里出现；显示错误 |
| 非 GET 请求缺 `X-CSRF-Token`，或任何请求带的与会话对不上 | 403 | `csrf_mismatch` | — | 重新读 `GET /web/session` 拿当前的令牌，会话仍是同一个用户的就再重发一次，是别的用户的就不重发（§3.1）；常见于另一个标签页换出了新会话、替换了 Cookie |
| `POST /web/session`：码不存在或已过期 | 400 | `code_invalid` | `unknown`、`expired` | 丢掉码，从 §2.1 第 1 步重来 |
| `POST /web/session`：`code_verifier` 对不上 | 400 | `code_invalid` | `verifier_mismatch` | 同上 |
| `POST /web/session`：码对应的那次登录已结束 | 400 | `code_invalid` | `login_ended` | 同上 |
| `POST /web/session`：码已经被兑换过（同时作废第一次换出的会话） | 400 | `code_used` | — | 显示「这个码已被使用」；本机模式另提示检查本机是否有别的用户（[`03-local-access.md`](03-local-access.md) §2） |
| 请求的 `Host` 不是查看界面的来源（服务器模式按 [`01-origins.md`](01-origins.md) §1；本机是 [`03-local-access.md`](03-local-access.md) §1 的三种写法之外） | 421 | —（纯文本） | — | 不该在正常使用里出现 |
| 没有网页会话，或会话已过期、已作废 | 401 | `unauthenticated` | 同用户会话：过期的是 `expired`（§2.3），没有 Cookie 的是 `missing`（在这个浏览器里退出后就是这样），已作废或不认识的是 `invalid`，另有 `account_disabled` | 正在打开的页面去登录（§2.1）；已经开着的，见 §2.3「开着的页面遇到会话过期」 |

```ts
interface WebSession {
  user: { id: string; name: string };   // id：用户 ID（u_…）；name：账户名或外部登录给的显示名
  mode: "local" | "server";
  expires_at: Instant;                  // 到期时刻；服务器模式下随使用往后移（§2.3）
  csrf?: string;                        // 只在服务器模式：一切非 GET 请求放进 X-CSRF-Token 请求头
  login?: string;                       // 只在服务器模式：登录地址，与 401 里的相同，会话有效时重新登录用（§2.3）
  /** 这个部署打开的可选能力。每一项随定义它的规格加入（如共享、公开链接）；现在为空数组。界面只按这里与 mode 决定显示什么，不认得的项忽略。 */
  features: string[];
  help_url?: string;                    // 部署方配置的帮助链接（SAVESLOT_WEB_HELP_URL）；没配时不给
  version: string;                      // 服务的版本，与 /ready 的 version 相同；版式编辑器只在与界面同一个小版本时可用，否则只读
  home_url?: string;                    // 部署方的首页（SAVESLOT_WEB_HOME_URL），顶栏的品牌标链到它；没配时不给，品牌标回 Artifact 列表
  confirms_in_browser?: false;          // 只有服务器模式给：确认页执行不了这个会话发起的操作（[`08-reverification.md`](08-reverification.md) §8「事先就知道」）；能执行，或不知道时不给
}
```

**界面按能力裁剪**：同一份界面在本机、自部署与托管部署上运行，只看 `mode` 与 `features` 决定显示什么，不判断是哪个部署。这个部署做不到的功能不显示；有等价做法的给等价路径。
