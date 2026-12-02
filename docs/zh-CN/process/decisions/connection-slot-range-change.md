# 决定：连接实例签发后修改 slot 范围（`principal.scope_changed`）

> 待审（#357）。不改 K1–K14，不改存储格式（`principals` 已有 slot 范围一列）。事件格式：启用 09 §10 留好位的 `principal.scope_changed`，新事件类型从 `v` = 1 起。操作契约：`connections.update` 加参数 `slots`。改的是 [`pre-dev-w8-connector-access.md`](pre-dev-w8-connector-access.md) 2.6「范围签发后不能改」的结论；审过之后按第 6 节落进规格与代码。

要定的（#357）：签发之后能不能改连接实例的 slot 范围；能改的话，改哪些、何时生效、谁能改、怎么留痕、各接入面怎么调。

结论：

1. **可增可减，任意范围改到任意范围**：列表改成更长或更短的列表，列表改成"全部（含以后新建的）"，"全部"改成列表。空列表照旧拒绝（`invalid_argument`，`empty_slots`）；要全部收回就吊销。
2. **只改 slot 范围，scope 照旧签发后不能改。** 事件里记全量的新 `scopes`，将来开放改 scope 不用再升版本。
3. **从这个连接实例的下一个请求起生效**，与吊销相同；已经在处理的请求按它开始时的范围做完。不换令牌。
4. **只有用户会话能改**，内核不另加确认步骤；连接实例不能改自己的范围。
5. **留痕是一条头事件 `principal.scope_changed`**，记全量新状态；改成与现在相同的范围不记事件；已吊销、已停用的连接实例报错，不静默改。
6. **接入面**：`connections.update` 一次只改一项，`name` 或 `slots`；HTTP `PATCH /v1/connections/{id}`，CLI `saveslot connections slots`。

## 1. 改了什么，为什么改 2.6

2.6 定"不能改"的理由有两条：与 scope 同一条规则；重签的代价有限（历史里的 actor 不变，来源键的唯一范围不含连接实例）。

实际用下来，重签的代价不只是这些：

- **经远程授权的连接实例范围一律是全部**（[`../../spec/05-surfaces.md`](../../spec/05-surfaces.md) 第 15 节，授权页不选范围）。用户想让一个网页宿主只碰某几个 slot，现在没有办法：重新授权得到的还是全部，静态令牌又进不了只认 OAuth 的宿主。
- **重签要用户回到宿主里再走一遍接入**：浏览器授权要在宿主里移除再添加，静态令牌要把新令牌贴回宿主或连接器的配置。只为加一个 slot 走这一遍，用户多半不做，而是干脆给"全部"。
- **改范围本身不需要换令牌**：服务层每个请求都从 `principals` 读这个主体的状态、scope 与范围（[`../../spec/02-architecture.md`](../../spec/02-architecture.md) §5「服务层」的"权限"一行），控制面不另存范围。改 `principals` 里的范围，下一个请求就按新范围走，与吊销同一条路。

所以放开 slot 范围；scope 的理由不同（第 3 节），不一起放开。

## 2. 方向：可增可减（结论 1）

- **不选"只能追加"**：2.6 已经指出，追加也是修改，同样要一条事件、同样要回答"已经发出去的令牌何时生效"，没有省掉什么。
- **不选"只能收窄"**：解决不了上面第一种情况（先给了全部，后来想加一个新 slot 给限定范围的连接器）。收窄能做的，吊销重签也能做，代价只是麻烦；加一个 slot 却必须重走接入。
- **"全部"与列表互转都允许**：从列表改成"全部"之后，有 `saveslot.schema` 的连接实例可以新建 slot（契约第 12 节，限定范围的不能建）；从"全部"改成列表之后不再能建。这两条规则本身不变。
- **空列表照旧拒绝**：空列表与"不限"是两种表示（[`remove-empty-slot.md`](remove-empty-slot.md) 第 5 节），把"什么都看不到"留给 slot 被移除这一种来源；用户要收回全部访问就吊销，吊销留下的记录更清楚。

## 3. 只改 slot 范围，不改 scope（结论 2）

- **经远程授权的连接实例，scope 是客户端请求、用户在授权页上同意的那一组**（05-surfaces 第 15 节）。事后给它加上客户端没请求的 scope，改变了那次同意的含义；缺 scope 已经有 step-up 重新授权这条路（契约第 12 节）。
- **slot 范围不在 OAuth 的 scope 字符串里**（05-surfaces 第 15 节），授权页也不选它，客户端从不知道自己被授予了哪个列表。改范围不改变客户端与用户之间约定过的任何东西。
- **事件仍记全量 `scopes`**：将来开放改 scope 时，同一种事件、同一个 `v` 就能表达，旧事件不用改写。这一版内核写入的 `scopes` 总等于这个连接实例当前的 `scopes`。

## 4. 何时生效（结论 3）

- **下一个请求起**：鉴权每个请求读一次 `principals`（同吊销，契约第 12 节"吊销立即生效"）。不换令牌，OAuth 的访问令牌、刷新令牌照常用。
- **已经在处理的请求做完**：它的可见范围在鉴权时定下，按那时的范围做完。收窄的那一刻正在提交的写入，可能落进刚被去掉的 slot。
- **不选"在写事务里再核一次范围"**：它更严（改范围提交之后，不会再有写入落进被去掉的 slot），但吊销今天也不这样核；只给改范围做、不给吊销做，两条规则不一致。要做就两者一起做，另开一张单。
- **收窄之后，去掉的 slot 对这个连接实例与不存在相同**，与范围外的任何 slot 一样（契约第 12 节）：列表、`catalog`、查询、只读 SQL、待处理事项、写入，以及之前拿到的句柄、游标，都按新范围处理。
- **宿主缓存的 `instructions` 可能还列着旧的 slot 名**：`server/discover` 的结果允许宿主缓存到 `ttlMs`（05-surfaces 第 11 节"缓存范围不跨凭证共享"，私有缓存）。这段时间里以 `saveslot_catalog` 为准，规格写明这一点；不为此另发通知。

## 5. 谁能改、怎么留痕（结论 4、5）

- **只给用户会话**，与签发、改名、吊销相同；连接实例调用报 `insufficient_scope`（`required_scope: "user_session"`），改自己的也不行。内核不另加确认：发起的就是用户本人。界面上新增 slot 之前先让用户看清加的是哪几个，是界面的规矩，不是内核的步骤。
- **事件 `principal.scope_changed`**：头事件，`actor` 是发起的用户主体，带 `ctx`（只有 `now`、`ruleset_version`），不带 `task`、`request_key`、`idempotency`，与另三种 `principal.*` 相同。元数据块 `principal` 是全量新状态 `{"principal", "scopes", "slots"?}`，`slots` 的写法与 `principal.registered` 完全相同：缺省 = 全部，给了是按 ID 升序、不重复、不为空的数组。
  - **记全量不记增减**：`apply` 直接覆盖，重建时不用依次叠加；读历史时一条事件就看得出改完之后是什么。改之前是什么，看前一条 `principal.registered` 或 `principal.scope_changed`。
  - **slot 范围只含不透明 ID**，与 `principal.registered` 的 `slots` 同一条理由，留在元数据块里；不涉及用户内容（09 §9.2 的表加一行）。
- **改成与现在相同的范围不记事件**，返回当前结果，同改成现在的名字。"相同"按规范化之后比：按 ID 升序去重之后的列表相同，或两边都是全部。范围里留着已移除 slot 的连接实例，给出的列表与存下的数组按 ID 逐个比。
- **已吊销、已停用的连接实例拒绝**：`invalid_argument`，reason `connection_inactive`，`param: "id"`。它们不能再认证，改范围没有用处；静默接受会让历史里出现一条不起作用的授权变化。改名照旧允许（改名只是显示名，历史里会用到它）。
- **`apply`**：覆盖 `principals` 里这个主体的 scope 与 slot 范围。日志里出现下面几种情况时 `apply` 停止（内核不会写出这样的事件）：`actor` 不是用户主体；`principal` 不是连接实例，或在这条事件之前已吊销、已停用；`scopes` 不含 `saveslot.read`；`slots` 是空数组或没有按 ID 升序去重。

**旧版本读到它**：与别的新事件类型相同（09 §1.6）：较旧的内核不认这个类型，`apply` 停在这条事件上，不跳过。含有这条事件的日志不能被加入它之前的内核打开；发版说明写明这一点。

## 6. 接入面（结论 6）

- **契约**：`connections.update` 的参数改成 `{id, name}` 或 `{id, slots}`，一次只改一项；两项都给报 `invalid_argument`（`mutually_exclusive`），都不给报 `invalid_argument`（`missing`）。`slots` 是 slot 名或 `slot_id` 的数组，校验与 `connections.issue` 相同（每个都必须存在且可见，否则 `not_found`（`slot`）；同一个列了几次只记一次；空数组报 `empty_slots`）；或字符串 `"all"`，表示全部。结果照旧是 `Connection`。
  - 不选"`slots: null` 表示全部"：在 `PATCH` 里 `null` 常被读成"清掉这一项"，JSON Schema 与各语言客户端处理 `null` 的方式也不一致；`"all"` 读得出意思。
  - 不选"一次同时改名字与范围"：两种事件要么进一次操作、要么拆开，都要多定一条规则，而界面上两件事本来就分开做。
- **HTTP**：`PATCH /v1/connections/{id}`，请求体 `{"name": …}` 或 `{"slots": […]}`／`{"slots": "all"}`。
- **CLI**：`saveslot connections slots <名字或 ID> <slot>[,<slot>…]`，或 `--all`。先显示改前改后的范围再确认（与 `policy set` 相同），`--yes` 跳过确认。`connections list` 已显示范围一列，不变。
- **MCP**：不提供。连接管理只给用户会话，MCP 面向连接实例。

## 7. 不做的

- 签发后改 scope（第 3 节）。
- 授权页上选 slot 范围（#235）。这次改动之后，经远程授权、范围为全部的连接实例可以事后收窄，#235 里"范围之后能不能改"这一问有了答案。
- 同一个连接实例对不同 slot 给不同的 scope。
- 在写事务里再核一次范围或吊销状态（第 4 节）。

## 8. 落在哪里

- 规格（中英两版）：
  - 04-contract 第 12 节（"签发后都不能改"改成"scope 不能改，slot 范围可以改"；生效时刻）、第 17 节 `connections.*` 一行。
  - 04-contract-types 8.1（`ConnectionsUpdateParams`、`slots` 的注释）、错误码表（`connection_inactive`）。
  - 05-surfaces：HTTP 端点表 `PATCH /v1/connections/{id}`；第 11 节"缓存范围不跨凭证共享"一条补上范围改了之后以 `saveslot_catalog` 为准。
  - 06-cli：`connections slots`；`--slots` 与接入流程里"范围签发后不能改"的说法。
  - 09-event-format：§5.3 加 `principal.scope_changed`、`principal.registered` 的"范围签发后不能改"；事件类型与发起者的各表；§9.2 元数据块的表；§10 里 `principal.scope_changed` 一行移出留位。
  - 02-architecture §5「服务层」的"权限"一行；03-data-model 01-objects、02-integrity-and-records、04-write-and-read 里"签发后不能改"的说法；07-scope-v1 的对应一行；08-open-questions 删去"签发后修改范围"。
- 指南（中英两版）：11-deployment"权限和 slot 范围签发后都不能改"。接入说明（中英两版）：integration README 第三节。
- 代码：内核的事件类型、`apply`、操作；回放、`verify`、导出与导入；服务层、HTTP、CLI、客户端包。实现等这份决定与规格审过之后开始。
