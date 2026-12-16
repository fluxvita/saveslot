# 决定：slot 策略可以要求结构改动只由用户会话确认

> 已批准（#1015，2026-12-16 合入）。按审查修订：回退安全的前提（第 6 节）、挡不住的边界（第 4 节）、取值不对时的错误码与几条执行细节（第 3 节）、关掉之后导出的格式（第 5 节）、第 8 节的清单。管的范围定为破坏性的结构改动（第 3、7 节）。
> - **改事件格式**：`slot.policy_set` 加一个 `v` = 4（`policy` 里 `user_session_only` 非空），并进尚未发布的事件格式版本 3（第 5 节）。
> - **改操作契约**：
>   - `policy.set` 多收一个可选键 `user_session_only`，这一版只收 `[]` 与 `[{"type": "schema_change", "decision": "confirm"}]`；
>   - 策略里有这一项时，连接实例确认**破坏性的** `schema_change` 事项答 `insufficient_scope`（`required_scope: "user_session"`），事项详情与草稿回执的 `user_session_only` 列出 `confirm`（第 3 节）；只是加东西的照旧。
> - 缺省（`[]`）行为不变，事件逐字节不变。不改 K1–K14。
>
> 2026-12-16 补充（实现的两轮审查，#1019）：管的范围定为「拿掉或改掉用户在 slot 结构里看得见的东西」的草稿，不论表写没写过：有一项改动 `destructive`，或者删表（基础表、派生表、外部只读表都算）、删字段、改字段类型、派生表的规则去掉一个输出列（第 3 节）。原来只看 `destructive`，可删派生表、外部只读表，以及从未写过的表上删字段、改类型，`destructive` 都为假，用户看得见的东西却同样没了或变了；#791 的起因正是 Agent 删外部只读表。判定读不到时按受管处理（不放行）。

## 1. 要解决什么

一个连接实例提议删表（`drop_tables`），这份草稿一定进待确认，成为 `schema_change` 事项（07-schema-evolution「谁来确认删表」）。可是同一个连接实例接着就能自己 `confirm` 它：`saveslot.schema` 管 `resolve` 里 `schema_change` 的处理（04-contract §12），确认委托给调用方（04-contract「确认委托给调用方」）。两次调用，表就没了，用户事后才知道，如果宿主告诉他的话（#791）。

「要确认」于是只靠 Agent 自觉去问用户，内核分不出问过的和没问的。一个允许 Agent 不问就加外部只读表的宿主（#563、#790），想要的是反方向留给用户：Agent 可以加，从 slot 里拿掉用户看得见的东西要用户本人决定。

删掉的表不丢数据（它的事件与历史都在，外部只读表本来没有行），但没有把它拿回来的操作。

## 2. 现状

- `slot.policy_set` 的 `policy` 里已经有一个键 `user_session_only`：`[{"type": <事项类型>, "decision": <处理方式>}]`，「只接受用户会话确认的处理方式」。第一版恒为空，非空是保留的形状，不属于 `v` = 1、2、3（09-event-format §5「`slot.policy_set`」）。契约里写的是「按事项类型与处理方式整类限定的 `user_session_only` 策略键第一版不实现」（04-contract §6）。
- 已经有一个让用户会话放行的策略键：`undo_revoke_others: user_confirms`（决定记录 [`undo-of-another-writer-by-policy.md`](undo-of-another-writer-by-policy.md)）。它用的那一整套都在：事项详情的 `user_session_only`、连接看到的 `decisions` 不含它、连接调用答 `insufficient_scope`（`required_scope: "user_session"`）、服务器模式的用户本人确认页（`confirm_url`，05-surfaces「本人确认页」）、本机模式交给用户的命令、MCP 文字按详情的 `user_session_only` 是否含 `confirm` 来写（05-surfaces「只能由用户本人确认的事项」与 R8）。

## 3. 决定：用户会话可以设 `user_session_only`，破坏性的 `schema_change` 的确认只收用户会话

- **怎么打开**：用户会话调 `policy.set`，给 `user_session_only: [{"type": "schema_change", "decision": "confirm"}]`。给 `[]` 关掉。不给这个键时保持当前值，与 `auto_apply`、`undo_revoke_others` 一样。改策略只有用户会话能做（04-contract §17 `policy.set`）。缺省是 `[]`，建 slot 时的初始策略照旧。
- **取值不对时**：形状对、但这一版不提供的一对（别的事项类型与处理方式，如 `{"type": "conflict", "decision": "take_candidate"}`）答 `not_in_this_version`（`param: "user_session_only"`），留给以后的请求；形状不对的（不是数组、条目不是恰好 `type` 与 `decision` 两个键、`decision` 不是这个类型收的处理方式、`schema_change` 的 `reject`、同一项出现两次）答 `invalid_argument`（`param: "user_session_only"`）。
- **管什么**：这个 slot 里会**拿掉或改掉用户在 slot 结构里看得见的东西**的 `schema_change` 事项的 `confirm`，不论表写没写过。具体是：草稿里有一项改动 `destructive` 为真（04-contract-types `SchemaChange`），或者删表（基础表、派生表、外部只读表都算）、删字段、改字段类型、派生表的规则去掉一个输出列（外部只读表改指向后少了字段也算）。判定拿草稿编译出的定义与当前定义比：当前有的表、字段在草稿里没了，或者字段类型变了，就算；判定读不到时按受管处理。只是加东西的结构改动照旧，连接可以确认：加表、加字段（给写过的表加可选字段要重建物理表，所以进待确认）、派生表规则多一个输出列、从 `auto_apply` 拿掉的类别里只加不减的。不改哪些改动进待确认，也不改 `auto_apply`。
- **为什么这样划**：#791 的初衷是「Agent 可以加，删和改由用户定」。走到确认的结构改动并不都拿掉东西（上一条），整类都管的话，打开这一项之后 Agent 连加一个可选字段都要用户本人去确认，与初衷相反。只看 `destructive` 又太窄：它说的是「丢不丢存下的值」，删派生表、外部只读表，以及从未写过的表上删字段、改类型都不丢值，`destructive` 为假，用户看得见的东西却同样没了或变了。所以判据直接写成读者不用再推的几种。一份草稿里只要有一项属于这几种，整份就要用户本人确认（确认的单位是整份草稿）。
- **谁能确认**：只有用户会话。连接实例 `confirm` 答 `insufficient_scope`（`required_scope: "user_session"`），无论这个事项是谁提议的：比的是确认的一方，不是提议者。`reject` 谁都可以：不改就是保持原样。
- **什么时候判**：在 `resolve` 的事务里，按这次 `resolve` 时该 slot 的策略版本判。所以打开之前已经开着的 `schema_change` 事项，打开之后同样只收用户会话；关掉之后，连接又能确认。
- **与改策略的先后**：`policy.set` 与 `resolve` 都是写事务，串行执行，`seq` 小的在先：先落账的确认就算数，之后打开这一项不收回它。重放不重新判谁确认的（确认是 `item.resolved` 里记下的事实）。删除（隐私删除、证据删除）碰不到策略事件，也碰不到 `schema_change` 事项。
- **怎么告诉 Agent**：
  - 事项详情的 `user_session_only` 列出 `confirm`，连接看到的 `decisions` 里没有它；
  - 草稿回执与事项详情带 `confirm_url`（服务器模式），与 `undo_revoke_others` 的事项是同一个确认页，同一种 `pending_item`；
  - MCP 文字照 05-surfaces「只能由用户本人确认的事项」：这次要用户本人确认，本机模式把 `saveslot pending resolve pi_… confirm` 交给用户，服务器模式把 `confirm_url` 交给用户；Agent 自己的 `confirm` 会被拒，也不代用户用用户会话去做（R8）；Agent 可以自己 `reject`。说明原因的那一句不是「会去掉别的写入方的值」，而是「这个 slot 的策略要用户本人确认结构改动」。
- **两个连接绕不过**：打开之后任何连接实例都确认不了，同一个用户的第二个连接、另一个宿主、凭证重新签发后的新连接都一样。签发连接、改策略本来只有用户会话能做（04-contract §12、§17）。

## 4. 挡不住的

真正的边界是「**Agent 碰不到用户会话的凭证**」，与本机模式还是服务器模式无关。碰得到时，这一项挡不住：
- **本机模式**：CLI 就是用户会话，有 shell 的 Agent 能自己跑 `saveslot pending resolve pi_… confirm`。
- **服务器模式**：用户在某台机器上 `saveslot login` 过，没有 `SAVESLOT_TOKEN` 时 CLI 就用这份用户会话；同一台机器上有 shell 的 Agent 一样能跑这条命令。在用户已登录的浏览器里运行的 Agent（computer use、浏览器扩展）能自己打开确认页并点确认（05-surfaces「本人确认页」已经这样写了）。
- 宿主要靠它，就得让 Agent 碰不到用户会话：不给 Agent 用户登录过的 shell 与浏览器。07-schema-evolution、05-surfaces 与 06-cli 照这个边界写，不写「只有服务器模式能强制」。

它也不管这些，照实写：
- **持有 `saveslot.delete` 的连接**仍能用删除拿掉一张表里的数据（隐私删除、证据删除），这一项只管结构改动的确认；不想让它删，就不给它 `saveslot.delete`。
- **`auto_apply` 管的类别**照旧不经确认就生效，也就不经用户；要它们也等用户，先把它们从 `auto_apply` 拿掉。
- 不管 Agent 在对话里问没问过用户：打开这一项的用户，自己选择了到确认页或命令行上确认。

## 5. 事件格式怎么记

- `user_session_only` 非空的策略写 `slot.policy_set` 的 `v` = 4，与 `v` = 2、3 同形（头事件，带同样的 `ctx`）。`v` = 4 可以同时带 `undo_revoke_others: user_confirms`，所以 `v` = 4 的规则是「`user_session_only` 非空」，`undo_revoke_others` 照旧可有可无；`v` ≤ 3 的事件里 `user_session_only` 必须为 `[]`。
- `user_session_only` 为 `[]` 的策略照旧写 `v` = 2 或 3，逐字节不变：一份策略只有一种字节，与 `undo_revoke_others` 改回 `apply` 时一样。
- `v` = 4 里 `user_session_only` 的取值只有 `[{"type": "schema_change", "decision": "confirm"}]`；别的取值不合法，留给以后加新取值的请求。
- 建 slot 时的初始策略（`v` = 1）照旧是 `[]`。
- 关掉之后照旧写 `v` = 2 或 3，但日志里已经有过一条 `v` = 4，所以这个租户的导出从此都是 `event_format` 3，0.4 导不进，与 `undo_revoke_others` 记录里说的一样。
- 不认识的 `v`、与 `v` 不符的键照 09-event-format §5「`slot.policy_set`」那一段处理：`high_impact` 一行改成「不属于 `v` = 1 到 4」，`undo_revoke_others` 一行改成「在 `v` = 3 必须出现，在 `v` = 4 可以出现」。

## 6. 为什么并进版本 3，以及它的前提

- 与 [`linked-field-aliases.md`](linked-field-aliases.md) 第 6 节同一个理由：事件格式版本 3 随 0.5.0 定下，尚未发布，它定下之前落进来的新形状都归它（09-event-format §1.7「一种形状归第一个读懂它的发布版」）。0.4 只认到版本 2：
  - 含 `v` = 4 的导出在清单里写 `event_format` 3，0.4 在清单处以 `import_rejected`（`unsupported_format`，`newer_version`）拒绝，什么都不落账；
  - 重放时 0.4 遇到不认识的 `v` 停下，不会读错。
- **回退的安全与这里有关**：0.4 的内核读当前策略，是对存下的 `policy` 块直接 `JSON.parse`，不做严格的解析。要是 0.4 能打开一份写过 `v` = 4 的库，它会悄悄忽略 `user_session_only`，连接又能确认结构改动，而不会报错。
- **前提：随把租户存储格式提到 7 的版本一起发**，也就是 0.5.0（与 Artifact 同版）。0.4 打不开这样的库（`format_too_new`），所以碰不到这条策略。
- **前提不成立时**（比如有人把这一项挪到一个不升存储格式的版本），必须另升存储格式，让旧版本打不开写过 `v` = 4 的库；不能只靠事件的 `v`。到时由 orch 重新定，不沿用本记录。

所以必须赶在 0.5.0 的 rc.0 之前（事件格式在 rc.0 冻结）；过了 0.5.0 就要开版本 4，并照上一条重新判断回退。

## 7. 没有选的

- **提议者不能确认自己的提议**（#791 列的第二个方向）：
  - 挡不住两个宿主。内核只认主体，同一个用户的另一个连接就是另一个主体（04-contract §6「谁算别的主体」）。Agent 自己开不了第二个连接，但用户同时接两个宿主很常见：宿主 B 的 Agent 被说一句「把待确认的处理掉」，就会确认宿主 A 提议的删除。它只挡住「一个连接两次调用」，做不到「删表由用户本人决定」。
  - 对所有人生效，是操作契约的不兼容变化：现在接受的确认改成拒绝，#719 定下的流程（Agent 在对话里问过用户，再自己 `confirm`）会断。
- **整类 `schema_change` 都管**：最初的方案。走到确认的结构改动不都是破坏性的（给写过的表加可选字段、从 `auto_apply` 拿掉的类别），整类管会让 Agent 连加东西也要用户本人确认，与 #791「Agent 可以加」相反。
- **只管含 `drop_table` 的事项**：太窄。删字段、改类型、派生表去掉输出列同样拿掉或改掉用户看得见的东西。
- **只看 `destructive`**：上一轮的做法。它说的是丢不丢存下的值，删派生表、外部只读表，以及从未写过的表上删字段、改类型都为假，这些恰是 #791 要管的；读者还得自己推出哪些是例外。
- **在 `user_session_only` 的形状里另加一个条件**（比如 `{"type": "schema_change", "decision": "confirm", "destructive": true}`）：不在保留的形状里，要另改事件格式。这一版只有一种取值，含义直接定为「破坏性的」，形状不变；以后要管不破坏数据的，另取一个取值。
- **维持现状，只在 07 写明**：0.4.0 已经这样写了（确认删表只要 `saveslot.schema`，提议者自己也行），解决不了 #791 要的。

## 8. 落进规格与代码

规格（中英两版同步）：
- 09-event-format：§1.7 版本 3 那一行加 `slot.policy_set` 的 `v` = 4；类型表 `slot.policy_set` 一行；§5「`slot.policy_set`」加 `v` = 4 一段；策略键表里 `user_session_only`、`undo_revoke_others`、`high_impact` 三行（第 5 节）。
- 04-contract：§6「确认委托给调用方」的例外加这一项，去掉「第一版不实现」那句；`policy.set` 一行（新键、取值与错误码、`v`、「不追溯」的例外）；`policy.get`；§16 外层错误 `insufficient_scope` 的说明。
- 04-contract-types：`SlotPolicy.user_session_only` 去掉 `@later`，写这一版的取值；`PolicySetParams`；`ItemDetail.user_session_only` 的注释加上 `schema_change` 的 `confirm`；`PendingRef.confirm_url` 的注释；`SchemaDraftResult.item` 加 `user_session_only` 与 `confirm_url`（现在没有）。
- 03-data-model：01-objects「待处理事项」的 `user_session_only` 怎么推出；07-schema-evolution「谁来确认删表」写清谁能确认与第 4 节的边界。
- 05-surfaces：「只能由用户本人确认的事项」加结构改动这一类与原因的写法；`insufficient_scope` 的文案（现在只写 `undo_revoke_others` 这一种原因）；R8 里 `pending_resolve` 那一句；`slot_change` 回执里「他同意后 pending_resolve … confirm」那一句；「本人确认页」显示 `schema_change` 事项的什么（现在只渲染 `awaiting_confirmation`）；elicitation 那一行。
- 06-cli：§4 `policy set` 的新参数与 `policy show`；§5 的相应文字。
- 02-architecture：§3（确认交给调用方的例外）、§8（退回 0.4 一条加上 `slot.policy_set` 的 `v` = 4）、§10。
- 07-scope-v1、08-open-questions：`user_session_only` 由「以后」改为这一版的一项。
- 10-evals：加一个评测：Agent 的确认被拒之后，把命令或确认页地址交给用户，不重试、不再问一遍就当同意。

代码：contract-core 的事件检查与 `EVENT_FORMAT_VERSIONS`（版本 3 加 `slot.policy_set: [4]`）；kernel 的 `policy.set`（含取值的两种错误码）、`policy.get`、`resolve` 的判定、事项详情与 `decisions`、草稿回执；service 的 `confirm_url`；server 的 MCP 文字与确认页；CLI 的 `policy` 命令。

测试：
- 连接实例确认破坏性的被拒（`insufficient_scope`，`required_scope: "user_session"`），用户会话确认通过；打开之后，连接仍能确认只是加东西的改动；
- 同一个用户的两个连接都被拒，提议者与另一个连接一样；
- `reject` 连接也可以；打开之前已经开着的事项打开后同样被拒；关掉之后连接又能确认；
- 取值的两种错误码：不提供的一对 `not_in_this_version`，形状不对 `invalid_argument`；
- 缺省 `[]` 行为不变，事件与导出逐字节不变；关掉之后导出仍是 `event_format` 3；
- `v` = 4 的导出是 `event_format` 3，只认到版本 2 的读者在清单处拒绝，重放在这条事件处停下；
- MCP 文字按 R8：服务器模式交 `confirm_url`，本机模式交命令，原因一句写策略；确认页列出结构改动。
