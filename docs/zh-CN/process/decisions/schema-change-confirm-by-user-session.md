# 决定：slot 策略可以要求结构改动只由用户会话确认

> 待审。
> - **改事件格式**：`slot.policy_set` 加一个 `v` = 4（`policy` 里 `user_session_only` 非空），并进尚未发布的事件格式版本 3（第 5 节）。
> - **改操作契约**：
>   - `policy.set` 多收一个可选键 `user_session_only`，这一版只收 `[]` 与 `[{"type": "schema_change", "decision": "confirm"}]`；
>   - 策略里有这一项时，连接实例确认 `schema_change` 事项答 `insufficient_scope`（`required_scope: "user_session"`），事项详情的 `user_session_only` 列出 `confirm`（第 3 节）。
> - 缺省（`[]`）行为不变，事件逐字节不变。不改 K1–K14。

## 1. 要解决什么

一个连接实例提议删表（`drop_tables`），这份草稿一定进待确认，成为 `schema_change` 事项（07-schema-evolution「谁来确认删表」）。可是同一个连接实例接着就能自己 `confirm` 它：`saveslot.schema` 管 `resolve` 里 `schema_change` 的处理（04-contract §12），确认委托给调用方（04-contract「确认委托给调用方」）。两次调用，表就没了，用户事后才知道，如果宿主告诉他的话（#791）。

「要确认」于是只靠 Agent 自觉去问用户，内核分不出问过的和没问的。一个允许 Agent 不问就加外部只读表的宿主（#563、#790），想要的是反方向留给用户：Agent 可以加，从 slot 里拿掉用户看得见的东西要用户本人决定。

删掉的表不丢数据（它的事件与历史都在，外部只读表本来没有行），但没有把它拿回来的操作。

## 2. 现状

- `slot.policy_set` 的 `policy` 里已经有一个键 `user_session_only`：`[{"type": <事项类型>, "decision": <处理方式>}]`，「只接受用户会话确认的处理方式」。第一版恒为空，非空是保留的形状，不属于 `v` = 1、2、3（09-event-format §5「`slot.policy_set`」）。契约里写的是「按事项类型与处理方式整类限定的 `user_session_only` 策略键第一版不实现」（04-contract §6）。
- 已经有一个让用户会话放行的策略键：`undo_revoke_others: user_confirms`（决定记录 [`undo-of-another-writer-by-policy.md`](undo-of-another-writer-by-policy.md)）。它用的那一整套都在：事项详情的 `user_session_only`、连接看到的 `decisions` 不含它、连接调用答 `insufficient_scope`（`required_scope: "user_session"`）、服务器模式的用户本人确认页（`confirm_url`，05-surfaces「本人确认页」）、本机模式交给用户的命令、MCP 文字按详情的 `user_session_only` 是否含 `confirm` 来写（05-surfaces「只能由用户本人确认的事项」与 R8）。

## 3. 决定：用户会话可以设 `user_session_only`，整类 `schema_change` 的确认只收用户会话

- **怎么打开**：用户会话调 `policy.set`，给 `user_session_only: [{"type": "schema_change", "decision": "confirm"}]`。给 `[]` 关掉。不给这个键时保持当前值，与 `auto_apply`、`undo_revoke_others` 一样。这一版只收这两种取值；别的事项类型或处理方式答 `invalid_argument`，留给以后的请求。缺省是 `[]`，建 slot 时的初始策略照旧。
- **管什么**：这个 slot 里所有 `schema_change` 事项的 `confirm`，不只是含 `drop_table` 的：走到确认的结构改动，都是删表、改类型、在写入过的表上改结构这类自动生效的类别管不到的（`auto_apply`）。不改哪些改动进待确认，也不改 `auto_apply`。
- **谁能确认**：只有用户会话。连接实例 `confirm` 答 `insufficient_scope`（`required_scope: "user_session"`），无论这个事项是谁提议的：比的是确认的一方，不是提议者。`reject` 谁都可以：不改就是保持原样。
- **什么时候判**：在 `resolve` 的事务里，按这次 `resolve` 时该 slot 的策略版本判。所以打开之前已经开着的 `schema_change` 事项，打开之后同样只收用户会话；关掉之后，连接又能确认。
- **怎么告诉 Agent**：
  - 事项详情的 `user_session_only` 列出 `confirm`，连接看到的 `decisions` 里没有它；
  - 草稿回执与事项详情带 `confirm_url`（服务器模式），与 `undo_revoke_others` 的事项是同一个确认页，同一种 `pending_item`；
  - MCP 文字照 05-surfaces「只能由用户本人确认的事项」：这次要用户本人确认，本机模式把 `saveslot pending resolve pi_… confirm` 交给用户，服务器模式把 `confirm_url` 交给用户；Agent 自己的 `confirm` 会被拒，也不代用户用用户会话去做（R8）；Agent 可以自己 `reject`。说明原因的那一句不是「会去掉别的写入方的值」，而是「这个 slot 的策略要用户本人确认结构改动」。
- **两个连接绕不过**：打开之后任何连接实例都确认不了，同一个用户的第二个连接、另一个宿主、凭证重新签发后的新连接都一样。签发连接、改策略本来只有用户会话能做（R8）。

## 4. 挡不住的

- **本机模式下 CLI 就是用户会话**。有 shell 的 Agent 能自己跑 `saveslot pending resolve pi_… confirm`，这一点哪个做法都挡不住。能强制的只有服务器模式：用户会话要用户本人登录，确认页要用户本人提交。07-schema-evolution 与 05-surfaces 照实写，宿主不要在本机模式下把它当成防线。
- 不管 Agent 在对话里问没问过用户：打开这一项的用户，自己选择了到确认页或命令行上确认。

## 5. 事件格式怎么记

- `user_session_only` 非空的策略写 `slot.policy_set` 的 `v` = 4，与 `v` = 2、3 同形（头事件，带同样的 `ctx`）。`v` = 4 可以同时带 `undo_revoke_others: user_confirms`，所以 `v` = 4 的规则是「`user_session_only` 非空」，`undo_revoke_others` 照旧可有可无；`v` ≤ 3 的事件里 `user_session_only` 必须为 `[]`。
- `user_session_only` 为 `[]` 的策略照旧写 `v` = 2 或 3，逐字节不变：一份策略只有一种字节，与 `undo_revoke_others` 改回 `apply` 时一样。
- `v` = 4 里 `user_session_only` 的取值只有 `[{"type": "schema_change", "decision": "confirm"}]`；别的取值不合法，留给以后加新取值的请求。
- 建 slot 时的初始策略（`v` = 1）照旧是 `[]`。

## 6. 为什么并进版本 3

与 [`linked-field-aliases.md`](linked-field-aliases.md) 第 6 节同一个理由：事件格式版本 3 随 0.5.0 定下，尚未发布，它定下之前落进来的新形状都归它（09-event-format §1.7「一种形状归第一个读懂它的发布版」）。0.4 只认到版本 2：
- 含 `v` = 4 的导出在清单里写 `event_format` 3，0.4 在清单处以 `import_rejected`（`unsupported_format`，`newer_version`）拒绝，什么都不落账；
- 重放时 0.4 遇到不认识的 `v` 停下，不会读错；
- 0.4 打不开 0.5.0 升级过的租户库，靠的是存储格式（Artifact 带来的存储格式 7），与这里无关。

所以必须赶在 0.5.0 的 rc.0 之前（事件格式在 rc.0 冻结）；过了 0.5.0 就要开版本 4。

## 7. 没有选的

- **提议者不能确认自己的提议**（#791 列的第二个方向）：
  - 挡不住两个宿主。内核只认主体，同一个用户的另一个连接就是另一个主体（04-contract §6「谁算别的主体」）。Agent 自己开不了第二个连接，但用户同时接两个宿主很常见：宿主 B 的 Agent 被说一句「把待确认的处理掉」，就会确认宿主 A 提议的删除。它只挡住「一个连接两次调用」，做不到「删表由用户本人决定」。
  - 对所有人生效，是操作契约的不兼容变化：现在接受的确认改成拒绝，#719 定下的流程（Agent 在对话里问过用户，再自己 `confirm`）会断。
- **只管含 `drop_table` 的事项**：要在 `user_session_only` 的形状里另加一个条件，不在保留的形状里；走到确认的结构改动本来都是破坏性的，整类管更简单，也更好向用户说清。
- **维持现状，只在 07 写明**：0.4.0 已经这样写了（确认删表只要 `saveslot.schema`，提议者自己也行），解决不了 #791 要的。

## 8. 落进规格与代码

规格（中英两版同步）：
- 09-event-format：§1.7 版本 3 那一行加 `slot.policy_set` 的 `v` = 4；§5「`slot.policy_set`」加 `v` = 4 一段；策略键表里 `user_session_only` 一行改成这一版的取值与 `v` = 4。
- 04-contract：§6「确认委托给调用方」的例外加这一项，去掉「第一版不实现」那句；`policy.set` 一行；§17 `insufficient_scope`。04-contract-types：slot 策略的类型、`policy.set` 的参数。
- 03-data-model：01-objects「待处理事项」的 `user_session_only` 怎么推出；07-schema-evolution「谁来确认删表」写清谁能确认（现在写的是提议者自己也能），以及本机模式挡不住。
- 05-surfaces：「只能由用户本人确认的事项」与「本人确认页」加 `schema_change`，原因那一句的写法；06-cli 的 `policy` 命令。
- 02-architecture §8：退回 0.4 一条加上 `slot.policy_set` 的 `v` = 4。

代码：contract-core 的事件检查与 `EVENT_FORMAT_VERSIONS`（版本 3 加 `slot.policy_set: [4]`）；kernel 的 `policy.set`、`resolve` 的判定、事项详情与 `decisions`；service 与 server 的文字、`confirm_url`；CLI 的 `policy` 命令。

测试：
- 连接实例确认被拒（`insufficient_scope`，`required_scope: "user_session"`），用户会话确认通过；
- 同一个用户的两个连接都被拒，提议者与另一个连接一样；
- `reject` 连接也可以；打开之前已经开着的事项打开后同样被拒；关掉之后连接又能确认；
- 缺省 `[]` 行为不变，事件与导出逐字节不变；
- `v` = 4 的导出是 `event_format` 3，只认到版本 2 的读者在清单处拒绝，重放在这条事件处停下；
- MCP 文字按 R8：服务器模式交 `confirm_url`，本机模式交命令，原因一句写策略。
