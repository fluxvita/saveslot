# 决定：外部只读表的字段可以带别名，并进事件格式版本 3

> 待审。改事件格式：`schema.compiled` 加一个 `v` = 4（`compiler` 4），并进尚未发布的事件格式版本 3（第 4 节）；改操作契约：提供方的解析答复与 `channels.tables` 的字段多一个可选键 `aliases`，`linked_problem` 多一个取值 `aliases`（第 3 节）。不改 K1–K14。

## 1. 要解决什么

外部只读表（[`linked-tables.md`](linked-tables.md)）的字段全部来自提供方：名字、类型、单位、说明，在加表、改指向、重新解析（`refresh`）时由提供方的答复编译进 slot 的定义。普通表的字段可以带最多 8 个别名（[`07-schema-evolution.md`](../../spec/03-data-model/07-schema-evolution.md)「schema 文档格式 · 别名」），给人看的名字放在这里，名字本身仍是英文标识符。

外部只读表的字段带不了别名。按字段的第一个别名显示列头的客户端（比如托管的控制台），而数据源的表都是外部只读表，在这些表上列头只能显示英文标识符。

## 2. 现状

三处挡着，都从外部只读表引入时（#595）起就有：

- **事件格式**：[`09-event-format.md`](../../spec/09-event-format.md) §7 的表里，「外部只读表的字段」一行写明不带 `aliases`。`apply` 照这一行核：`packages/contract-core/src/event/shapes-schema.ts` 的 `linkedTable` 对每个字段检查「no aliases on a linked table's field」，带了就判事件不合法。0.4.0 到 0.4.3 每一版都有这条检查。
- **提供方的答复**：`packages/schema-core/src/schema/linked.ts` 的 `linkedResolutionProblem` 只收 `name`、`type`、`description`、`values`、`unit`、`scale`，字段带 `aliases` 判为 `answer_shape`，按 `internal` 报。
- **经 HTTP 的提供方**：`packages/service/src/linked-http.ts` 解析答复时只取已知的键，`aliases` 被丢掉，不报错。

## 3. 决定：别名由提供方给，规则与普通字段相同

- 提供方的解析答复里，字段可以带 `aliases`；`channels.tables` 给出的字段也可以带。规则与 schema 文档里普通字段的别名相同：最多 8 个；每个是 NFC、不为空、最多 64 个码点；不含控制字符与行、段分隔符，前后没有空白，不含不可信边界的标记；同一字段里不重复（不分 ASCII 大小写）；不与这张表的任何字段名相同（不分 ASCII 大小写）。不带等于没有。
- 违反任何一条，是提供方的缺陷，与答复的其他问题一样按 `internal` 报，服务日志记 `linked_problem: "aliases"`（[`02-architecture.md`](../../spec/02-architecture.md) §9 的固定取值里加这一个），不回显提供方的文字。
- 编译时带进定义，与字段的其他成员一样：加表、改指向、重新解析时取提供方这一次的答复。草稿不能写、也不能改它们：外部只读表的字段都归提供方，草稿写 `fields` 照旧报 `linked_structure`。
- 显示：凡是普通字段的别名出现的地方（`catalog`、`slot_describe`）照常出现。不参与名字解析，只与普通字段的别名一样，进「最接近的名字」的提示。
- 别名只是给人看的名字，与说明一样不算进提供方的结构版本：提供方只改了别名，已加的表不会被标成「有更新」；要取新的别名，在草稿里对这张表写 `"refresh": true`。`connector-core` 照这个口径做：把连接器的字段别名原样交给答复，结构版本的摘要不含它。

## 4. 事件格式怎么记

- **新形状**：定义里有外部只读表的字段带 `aliases` 时，`schema.compiled` 写 `v` = 4，定义的 `compiler` 写 4。没有任何外部只读表的字段带别名的定义，照旧按现在的规则写 `v` 与 `compiler`（有外部只读表的是 3，没有的是 1 或 2），字节不变。所以从不用别名的租户，日志与导出都和现在一样。
- **`apply`**：只在 `v` ≥ 4 的 `schema.compiled` 里收外部只读表字段的 `aliases`，规则同第 3 节；`v` ≤ 3 的事件里出现，照旧判事件不合法。`compiler` 4 与 `v` 4 一起出现，与 `compiler` 3 和 `v` 3 的关系一样（09 §7 `compiler` 一行）。
- **事件格式版本**：`schema.compiled` 的 `v` = 4 并进事件格式版本 3（§1.7）。版本 3 是 Artifact 加的（`principal.registered` `v` = 2、`principal.scope_changed` `v` = 3），还没有发布。
- **旧版本读到时**：0.4.x 认识 `schema.compiled` 这个类型，`v` = 4 比它认识的都高，按 §1.6 报「版本不认识」，要升级，不当作日志坏了。导出里有这条事件的段，清单的 `event_format` 写 3，0.4.x 在清单这一步就报 `import_rejected`（`unsupported_format`，`newer_version`），什么都不导入。

## 5. 为什么并进版本 3，而不是另起一个版本

- 版本 3 还没有发布，按 §1.7 的规则，一个版本随引入它的那次发布定下，在那之前还可以加。0.5.0 正是引入版本 3 的那次发布。
- 0.5.0 本来就回不到 0.4：它把存储格式从 6 升到 7，0.4 打不开更新格式的存储，报 `format_too_new`（[`02-architecture.md`](../../spec/02-architecture.md) §8「格式版本、导出、导入与恢复」：旧版本不打开新数据）。另起一个版本 4，对谁能读哪份日志不会多出任何区分，只多一个要记、要测的版本号。
- 对用户的影响与 Artifact 一样，要写进 0.5.0 的发版说明：用过带别名的外部只读表的租户，导出文件 0.4 导不进；签发过带 `saveslot.artifact` 的连接的租户，现在已经是这样。

## 6. 没有选的

- **别名不进日志，读 `catalog` 时向提供方要**（和 `catalog` 的提示数字一样）：不改事件格式。但显示的名字不随 slot 的定义固定下来：重放、导出里都没有，提供方不在线时列头就退回英文标识符，同一个 slot 在不同时候、不同部署里显示得不一样。客户端的列头是用户每天看到的东西，不该依赖提供方当时在不在线。
- **挪到 0.6.0**：定在 0.5.0 做，数据源的表在客户端里随 0.5.0 用上。
- **另起事件格式版本 4**：见第 5 节。

## 7. 落进规格与代码

规格（中英两版）：

- `09-event-format.md`：§7「外部只读表的字段」一行写明 `aliases` 可选、规则同普通字段、来自提供方，只在 `v` = 4 的事件里出现；`compiler` 一行加上 4；§5.5 `schema.compiled` 的版本说明加上 `v` = 4；§1.7 版本 3 的内容加上这一项。
- `04-contract-types.md`：提供方的解析答复与 `channels.tables` 的字段加 `aliases?`。
- `07-schema-evolution.md`「外部只读表的改动」：别名由提供方给，草稿不能设，重新解析时更新。
- `02-architecture.md`「外部只读表的提供方」：别名的规则列进提供方答复要守的规则；§9 `linked_problem` 加 `aliases`。

代码（基于 `docs/artifacts-spec`，版本 3 只在那条分支上）：

- `contract-core`：`EVENT_FORMAT_VERSIONS` 的版本 3 加 `schema.compiled: [4]`；`shapes-schema.ts` 按 `v` 放宽 `linkedTable` 的那条检查。
- `schema-core`：`linkedResolutionProblem` 收 `aliases` 并按第 3 节检查；`compileLinkedTable` 带进定义；编译结果有外部只读表字段带别名时写 `compiler` 4。
- `kernel`：写 `schema.compiled` 时按定义选 `v`（3 或 4）；`LinkedProblem` 加 `aliases`。
- `service`：经 HTTP 解析答复时保留 `aliases`。`contract` 的提供方接口描述加这个可选键。
- `connector-core`：把字段的别名交给答复；单独发版，记一份 changeset。

要有的测试：带别名的外部只读表字段在 `v` = 4 的事件里 `apply` 照收，在 `v` = 3 的事件里判不合法；从空重放、导出再导入都与现状一致；导出清单的 `event_format` 写 3；违反第 3 节规则的答复报 `linked_problem` `aliases`，什么都不写进日志。
