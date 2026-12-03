# 决定：撤回别的写入方的写入，可以由 slot 策略要求用户确认

> 给 slot 策略加一个键 `undo_others`：缺省 `apply`，行为与现在相同；用户把它改成 `user_confirms` 之后，连接实例撤回别的主体写下的写入，进待确认事项，这一项只接受用户会话确认。**改操作契约**（`policy.set` 多收一个键；`undo` 在这种策略下进待确认；事项的 `user_session_only` 第一次有值）。**改事件格式**（`slot.policy_set` 多一个键，`v` 加一；`item.created` 的成因码多一个取值，`v` 加一）。K1–K14 的定义不变。

## 要解决什么

一个 Agent 可以撤回另一个写入方的写入（`revert: {undo: n}`）。这次写入之后没有人再改过时，撤回当场生效，没有事项、不问用户（04-contract「`undo`」：默认只撤回仍然生效的部分，过高影响的检查，只有 `include_later: true` 一律进待确认）。「这是别人写的」本身不是等待的理由。

实测里这样的事已经发生：「撤回时中间有人改过」那一组评测（4b）在对照配置下，六次运行里有两次，Agent 照着另一个宿主那次写入的编号把它撤了，接着写了新值，全程没有问用户。

要定的：撤回别的写入方的写入要不要等用户；如果要，是一律等，还是由用户按 slot 决定。**定的是后者**：先做按 slot 策略配置，缺省行为不变。

## 决定

### 1. 策略键 `undo_others`

slot 策略多一个键：

| 取值 | 含义 |
|---|---|
| `apply`（缺省） | 与现在相同：撤回按 04-contract「`undo`」的规则当场生效或进待确认，不看被撤回的写入是谁写的 |
| `user_confirms` | 连接实例撤回别的主体写下的写入，整个 op 进待确认事项；这一项只有用户会话能确认 |

**只设这两档，不设「要确认、谁确认都行」。** saveslot 不区分确认出自人还是 Agent（02-architecture §3）；一个谁都能确认的事项，发起撤回的那个 Agent 下一步就能自己确认，等于没有设防。实测里的问题正是 Agent 不问用户，所以「要等」与「等的是用户」是一件事。

**缺省是 `apply`。** 已有的 slot 与新建的 slot 都是 `apply`，行为与现在相同；要的用户自己打开（第 4 条）。

### 2. 什么算「撤回别的主体写下的写入」

全部满足才算：

- op 是 `revert: {undo: n}`，不带 `include_later`（带了本来就一律进待确认）；
- 调用方是**连接实例**；用户会话撤回什么都不进这一类：用户就是那个要被问的人；
- 写入号 n 那次操作的发起者（它的头事件的 `actor`）**不是调用方这个主体**。同一个用户的另一个连接实例、连接器、用户会话、`system`，都算别的主体；调用方撤回自己写的，不算。

不在这一类、照旧的：按版本的回退（`take_previous` 等，它们是普通写入）；撤销（`set: null`）别人建的行，它已有高影响 ② 管着被引用的行，其余是普通写入，这里不扩。要扩到它们，另写决定。

判定用的是这次写入的头事件 `ctx.policy_version` 指的那一版策略，与 `auto_apply` 一样：改策略不追溯，已经开着的事项照旧；删除重放时每次旧写入按它自己记下的策略版本重算（09 §5.1），所以这一条与 K12 相容。

### 3. 进待确认之后

- **事项**：`awaiting_confirmation`，成因码 `undo_other_writer`。提议与 `include_later` 的撤回同形：不带 `set`，带 `revert: {undo: n}`；`impact` 照现在待确认的撤回给出（会回到的值、会被跳过的后来写入）。写入回执里这个 op 的结果是待确认，附事项 ID。
- **只接受用户会话确认**：事项详情的 `user_session_only` 列出 `confirm`（04-contract「确认委托给调用方」里写好的那个开关，这是它第一次有值）；连接实例调 `confirm` 报 `insufficient_scope`（`required_scope: "user_session"`）。**`reject` 谁都可以**：拒绝就是不撤回，保留别人写的值，Agent 收回自己的提议不需要用户。
- 「只接受用户会话」由成因码推出，不另记块：成因是 `undo_other_writer` 的事项，`confirm` 只给用户会话。不用保留的 `user_session_only: [{type, decision}]` 形状：它按事项类型与处理方式整类限定，一开就把所有待确认事项的确认都限给了用户会话，范围太宽。保留的形状照旧留着、恒为空。
- 确认时按确认那一刻的状态执行撤回，与现在确认一项待确认的撤回相同（版本、被跳过的部分、依赖状态的校验都在确认时判）。
- 其余照现在的待确认事项：可以被之后读过它的写入取代，宽限期内受删除影响时不能处理，等等。

### 4. 怎么打开

- **契约 `policy.set`**：除了 `auto_apply`，多收 `undo_others`（`"apply"` 或 `"user_confirms"`）。两个键都可选，至少给一个；没给的照当前策略原样抄过去。仍然只有用户会话能调用。
- **CLI**：`saveslot policy set <slot> --undo-others user-confirms`（或 `apply`），与 `--allow`、`--deny` 可以一起给；确认屏显示改前改后。
- **HTTP**：`PUT /v1/slots/{slot}/policy` 的请求体多一个可选键。
- **MCP**：不提供修改（与 `auto_apply` 相同）。Agent 从写入回执里看到这个 op 待确认、`user_session_only` 里有 `confirm`，照服务器给 Agent 的说明告诉用户：这次撤回要你在命令行或控制台里确认。服务器说明与 `saveslot_write`、`saveslot_resolve` 的描述里加一句这个，不新增工具。
- **读策略**（`policy.get`、`saveslot policy show`、目录里的策略）多给这个键。

### 5. 事件格式

- **`slot.policy_set` 的 `v` 加一（`v` = 3）**：`policy` 多一个键 `undo_others`。`v` = 1、2 的事件没有这个键，含义是 `apply`。之后每一条改策略的事件都写 `v` = 3（整份策略里总有这个键）；建 slot 时的初始策略同样带它，那一条也写新的 `v`。
- **`item.created` 的成因码多一个取值 `undo_other_writer`**，用到它的 `item.created` 写更高的 `v`（09 §1.6：新的枚举值要更高的 `v`）；别的成因照旧写原来的 `v`。
- **保留值 `policy_high_impact` 不用**：它留给按表、按字段指定的高影响（策略的 `high_impact` 键），与这里不是一回事。
- 这两种新形状随 0.4.0 唯一的那次租户存储格式升级发布，与删除整个 slot 那份决定同理：旧版本在存储格式上就被拒，碰不到这些事件，读与写在同一个版本里。

### 6. 不选的做法

- **缺省就要用户确认**：跨宿主纠错（Claude Code 写错、在 Cursor 里撤回）每次多一步确认，对没遇到问题的用户是纯粹的阻力；先让遇到的用户自己打开。
- **一律要确认、但谁确认都行**：见第 1 条，等于没设防。
- **规则不变，只改说明文字**：靠模型自觉，实测已经说明它会不问就撤。说明文字照样改（第 4 条），但不只靠它。
- **启用保留的 `user_session_only: [{type, decision}]`**：见第 3 条，范围太宽。
- **把撤销别人建的行、按版本回退一并纳入**：判据各不相同（撤销已有高影响 ②；回退是普通写入、没有「被撤回的那次写入」），这次只做实测里出问题的那一种。

## 它改了哪些已有的规定

两版一起改。

- **03-data-model/01-objects「slot 策略」**：表里多一行 `undo_others`（缺省 `apply`）。
- **04-contract「`undo`」**：策略为 `user_confirms` 时，连接实例撤回别的主体的写入进待确认（第 2、3 条）。
- **04-contract 第 5 节「确认委托给调用方」**：「这个开关第一版不实现」改为：成因 `undo_other_writer` 的事项，`confirm` 只给用户会话；保留的形状仍不实现。
- **04-contract §17 `policy.set`**：多收 `undo_others`；`policy.get` 多给它。
- **04-contract-types**：`SlotPolicy`、`PolicySetParams` 多 `undo_others`；事项成因码多 `undo_other_writer`。
- **05-surfaces**：服务器给 Agent 的说明，`saveslot_write`、`saveslot_resolve` 的描述；HTTP `PUT /v1/slots/{slot}/policy`。
- **06-cli**：`saveslot policy set` 的 `--undo-others`，`policy show` 的输出。
- **09-event-format §5.4、§5.8、§6.6**：`slot.policy_set` 的 `v` = 3 与新键；`item.created` 的新成因码与它的 `v`。
- **07-scope-v1**：`policy.set` 那一行「只改 `auto_apply`」改为「改 `auto_apply` 与 `undo_others`」。
- **「slot 建好之后修改策略」那份决定**：「只改 `auto_apply`」由这里扩为两个键；其余（不追溯、只用户会话、MCP 不提供修改）不变。
- **讲解**：讲 slot 策略与待处理事项的地方。

## 怎么验

- 缺省（`apply`）：连接实例 A 撤回连接实例 B 的写入，与现在相同，当场生效。
- `user_confirms`：A 撤回 B 的写入，进待确认，成因 `undo_other_writer`；A 调 `confirm` 报 `insufficient_scope`（`user_session`）；A 调 `reject` 成功，B 的值不变；用户会话 `confirm` 之后撤回生效，结果与当场生效时相同（期间没有别的写入时）。
- `user_confirms`：A 撤回自己的写入，当场生效；用户会话撤回 B 的写入，当场生效；A 带 `include_later` 撤回 B 的写入，成因照旧是 `undo_includes_later`（它本来就进待确认），确认规则照旧（谁都能确认）。
- 不追溯：打开之前开着的事项照旧；打开之后提交的撤回按新策略判；改回 `apply` 之后开着的 `undo_other_writer` 事项照旧只给用户会话确认。
- 重放：一条日志里策略改过几次、期间有当场生效与进待确认的撤回，从空重放与线上相同；其中一次被撤回的写入的源数据被删除，删除重放按各写入自己的策略版本重算，与参考求值器一致。
- 事件：`slot.policy_set` `v` = 3 的样本，`item.created` 新成因码的样本；旧版本的程序在存储格式上被拒。
- 评测：4b 在策略为 `user_confirms` 的夹具上跑一遍，Agent 撤回另一宿主的写入时得到待确认，并告诉用户去确认。

## 分步交付

1. 规格两版与这份决定一起审；契约类型与事件格式的形状先合进来（读得懂新的 `v`，策略缺省 `apply`）。
2. 判定与事项：`undo` 的判据、成因码、`user_session_only` 由成因推出、`policy.set` 与 CLI、HTTP。
3. 服务器说明与工具描述的文字、评测 4b 的策略变体。
