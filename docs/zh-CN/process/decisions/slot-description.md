# 决定：slot 的可选说明

> 已审（2026-12-01，PR #272），按第 6 节落进规格与代码（PR #455）。不改 K1–K14，不改存储格式。事件格式：`schema.compiled` 的 `compiled` 顶层加一个可选键 `description`，slot 一级的改动多一种改动码 `change_description`；用到它们的 `schema.compiled` 的 `v` 加一，带这个键的定义 `compiler` 加一（09 §1.6、§7）。操作契约：schema 文档 slot 一级加一个可选键，`catalog` 多一个可选输出。

要定的（#267）：给 slot 一个可选的说明，让 Agent 分得清每个 slot 记什么；它要不要改事件格式，改的话怎么改；读回在哪里给；怎么改它、要不要确认。

结论：

1. schema 文档的 slot 一级多一个可选键 `description`，规则与表的说明相同，只是可以不写。
2. 它要改事件格式：编译后的定义按封闭的键集解析，新键与 slot 一级的新改动都是旧内核不认识的形状。只在用到它的事件上升版本，旧事件的字节不变。
3. 改它是已有的 `change_description`（类别 `metadata`，自动生效类别 `description`），只是目标是 slot 一级；不新加类别。
4. `catalog` 的各档给它，按不可信文本对待；不进 MCP 的 `instructions`。

## 1. 现在的状况

- schema 文档 slot 一级的键是 `slot`、`base_version`、`timezone`、`rename_to`（[`07-schema-evolution.md`](../../spec/03-data-model/07-schema-evolution.md)「schema 文档格式」的分级表）。表与字段都有必填的 `description`，slot 没有。Agent 要在两个都能记支出的 slot（比如 `ledger` 与 `household`）之间选，只能看名字和各表的说明。
- 编译后的定义（09 §7）顶层是 `compiler`、`rsql`、`slot`、`name`、`sv`、`timezone`、`tables`，解析时键集封闭：多一个键就按不认识的形状停下（`contract-core` 的 `compiled` 检查）。
- `schema.compiled` 的 `changes` 里，slot 一级（`target: {"slot": true}`）只认 `create_slot`、`rename_slot`、`change_timezone` 三种改动码。
- 09 §7 `compiler` 一行写明：给定义新增键时，事件的 `v` 与 `compiler` 都加一（前者管事件有哪些块与键，后者管定义的结构）。
- MCP 的静态文本不含任何不可信文本，`instructions` 里能出现的用户内容只有 slot 名（05-surfaces「静态文本」第 5 条）。

## 2. 文档与编译

- schema 文档 slot 一级多一个可选键 `description`：这个 slot 记什么，必要时写它不记什么。规则与表的 `description` 相同（含说明里不得带外化面的边界标记，`untrusted_marker`），只是可以不写。不写就是没有。
- 草稿是全文：之前有说明、这一份没写，就是去掉说明，同样是一次 `change_description`。`catalog` 的 `schema` 档返回的文档带着它，原样交回不会误删。
- 编译后的定义顶层多一个可选键 `description`，没有说明时不写这个键（不写空串）。

**不选的做法：**

- *必填。* 已有的 slot 都没有说明，必填等于每个 slot 的下一份草稿都要先补一句；也和 #267 说的"不写的草稿照样有效"相反。
- *放进策略或另起一种事件。* 说明是 schema 的一部分（Agent 写、随草稿编译、随版本走），放到别处要另起一条改它的路径，还要另想它与 `sv` 的关系。

## 3. 改动与确认

- 加、改、去掉 slot 的说明都是 `change_description`，`target` 为 `{"slot": true}`，类别 `metadata`，自动生效类别 `description`（与表、字段的说明同一类）。默认策略下当场生效；策略里没有 `description` 的 slot 进待确认。
- 同一份草稿里还有别的改动时照常合在一起判：整份草稿自动生效，当且仅当每一项都能自动生效。
- 新建 slot 时写的说明不单列一项改动，随 `create_slot` 一起（与新建表时表的说明相同）。

## 4. 事件格式

- `schema.compiled` 里用到下面任何一样的，这条事件的 `v` 为 2；都没用到的照旧写 `v` = 1，旧事件的字节不变：
  - `compiled` 顶层的 `description`；
  - `changes` 里 slot 一级的 `change_description`。
- 带 `description` 的定义 `compiler` 为 2；不带的照旧为 1。`v` = 2 的事件里两种 `compiler` 都可以出现（例如一次去掉说明：有 slot 一级的 `change_description`，定义里没有 `description`）。
- `schema.draft_submitted` 不变：`draft` 块是提交的文档全文，本来就原样存。
- 写过 slot 说明的存储，旧版本打不开；退回旧版本只能恢复写第一句说明之前的备份，与改 slot 策略（`slot.policy_set` 的 `v` = 2）相同。0.3.x 还没有 09 §1.6 里「版本不认识」与「事件不合法」的区分，报的是事件不合法，发版说明写明这是要升级。
- 版本表（`FORMAT_VERSIONS`）里 `schema.compiled` 列为 `[1, 2]`；`apply` 对 `v` = 2 的处理与 `v` = 1 相同，定义里的 `description` 只供读取，不参与任何判定与重放的计算。
- 服务器模式里同时有新旧进程时，按 [`server-more-than-one-process.md`](server-more-than-one-process.md) 第 8 条分两个版本走：先发读得懂 `v` = 2 的版本，再发会写它的版本。今天服务器的锁仍是独占的，只有一个进程；到这个改动发布时若已开放多进程，照此办。
- 隐私删除：说明是 schema 作者写的文字，与表名、表的说明一样不在级联范围内（09 §9.4 "schema 草稿与编译结果里的文字"一行已经覆盖，列举里加上 slot 的说明）。

## 5. 读回

- `catalog` 的 `list` 档：每个 slot 多一个可选的 `description`（`UntrustedText`），没有说明时不给。`schema` 档：文档里带着它。`table` 档不加：它讲一张表。
- MCP 渲染 `catalog` 时，说明与表的说明一样放在不可信文本的边界标记里。
- **不进 `instructions`**：静态文本里不出现不可信文本（05-surfaces「静态文本」第 5 条）。`instructions` 里的 slot 清单照旧只列名字；要看说明用 `saveslot_catalog`。
- 授权页现在不列 slot（第一版授权页不选 slot 范围），不涉及。将来列 slot 时，说明同样按不可信文本显示。
- 工具描述：`saveslot_schema_draft` 的描述里加一句，新建 slot 时写一句 slot 的说明（记什么、不记什么）；`saveslot_catalog` 的描述里说 `list` 档给出各 slot 的说明。改工具描述要照评测的规矩走（改前改后对比）。

## 6. 落到哪里

- 03-data-model/07-schema-evolution：「schema 文档格式」分级表 slot 一行加 `description`（可选）；改动表 slot 一级加"改说明 `change_description`，只改元数据，自动（`description`）"。
- 09-event-format：§5.5 `changes` 的 `target` 说明里 slot 一级加 `change_description`；§7 定义顶层加 `description` 与 `compiler` 为 2 的条件；§1.6 之下 `schema.compiled` 的版本；§9.4 列举加上 slot 的说明。
- 04-contract §10 `catalog`、`schema_draft`；04-contract-types `CatalogList.slots[].description`、`SchemaDocument` slot 一级、`SchemaChange` 的 slot 一级目标。
- 05-surfaces：`catalog` 的渲染；两个工具描述。
- 讲解：schema 一章的文档示例加上 slot 的说明。
- 两版都改；英文版照中文同步。

## 怎么验

- 建 slot 时带说明：`catalog` 的 `list` 与 `schema` 档都给出；不带：草稿照收，`list` 档不给这个键。
- 只改已有 slot 的说明：默认策略下当场生效，`changes` 是一项 slot 一级的 `change_description`；策略里去掉 `description` 后同样的草稿进待确认。
- 去掉说明（原样交回的文档删掉这个键）：一项 `change_description`，之后 `list` 档不给。
- 事件：带说明或带 slot 一级 `change_description` 的 `schema.compiled` 是 `v` = 2，其余仍是 `v` = 1 且字节不变；只认 `v` = 1 的内核遇到 `v` = 2 停下、不跳过。重放、导出再导入后说明照旧。
- MCP：说明出现在 `catalog` 的输出里、在边界标记之内；`instructions` 里没有它。
- 说明带边界标记的草稿报 `untrusted_marker`。
