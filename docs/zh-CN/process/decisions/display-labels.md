# 决定：表与字段的展示名（`label`）

> 待审（#980，0.6.0）。改动面：
> - **schema 文档与编译后的定义**：表与字段（基础、派生）上新增可选的 `label`，只给人看；新改动码 `change_labels`，类别 `metadata`，自动生效类别 `description`（第 3 节）。
> - **契约**：`catalog` 三档、`slot_describe` 与 `sql` 结果的列定义带出 `label`；它是不可信文本，不参与名字解析，也不参与对词（第 4 节）。
> - **事件格式**：`compiled` 里的 `label` 只在带了时出现；带了它，或 `changes` 里有 `change_labels`，`schema.compiled` 就写 `v` = 5、`compiler` 5；都没有的定义与事件字节不变。归 0.6.0 的事件格式版本 4（随 0.6.0 首次写出它）（第 6 节）。
> - **存储格式不改**：`label` 在物化表 `catalog` 的 `structure`（JCS 文本）里，不加列（第 7 节）。
> - **待定两处**（第 5 节，等用户定）：`label` 是单个字符串还是按语言给；外部只读表字段的 `label` 这一版要不要经提供方接口给。
>
> 审过之后按第 10 节落进规格与代码。

要定的（#980）：表与字段要不要一个只给人看的名字，与 `aliases` 分开；按不按语言给、读的一方怎么挑；每种表由谁给；schema、契约与事件格式要改什么，已有的表怎么得到它。

结论：

1. **表与字段各有一个可选的 `label`，与 `aliases` 分开。** `label` 只给人看：网页查看器、Artifact 的表头、CLI 与 `slot_describe` 的说明。它不参与名字解析，也不参与对词：`lookup`、`catalog` 的提示、`nearest` 都不读它。MCP 的工具描述与 `instructions` 不提它。没有 `label` 时，读的一方退回 `name`。
2. **由写 schema 的一方给**：基础表与派生表的 `label` 写在 `slot_create` / `slot_change` 的草稿里，改它用新改动码 `change_labels`，与 `change_aliases` 一样只改元数据、自动生效、不用确认。官方 skill 的模板带上 `label`。
3. **只在用到时升版本**：编译后的定义带 `label`，或 `changes` 里有 `change_labels`，`schema.compiled` 才写 `v` = 5；没用到的照旧，字节不变。存储格式不改。
4. **不回填**：已有的表没有 `label`，照旧显示 `name`；要的话用 `change_labels` 加上。

---

## 1. 现在的状况

- 表与字段只有两样文字：`name` 是标识符（字母、数字、下划线，字母开头），`aliases` 是至多 8 个其他叫法，给 Agent 把用户的说法对到名字上（03-data-model/07「别名」）。
- 没有给人看的名字。客户端要列头或标题时，只能用 `name`，或者挑一个别名当展示名。后一种做法把一组同义词变成了展示名：显示哪一个取决于它们的顺序；所有语言共用一个；为了展示去调别名，又改变了帮 Agent 对词的那组词。
- `aliases` 的规则（NFC、长度、不等于仍可解析的名字、不可信文本、不在隐私删除的级联范围内）与它的事件格式处理（基础表与派生表的 `aliases` 从一开始就在 `compiled` 里；外部只读表字段的 `aliases` 在 0.5.0 加入，写 `schema.compiled` 的 `v` = 4，09 §5.5）是这份决定的参照。

---

## 2. `label` 是什么，不是什么

- **是**：表或字段给人看的名字。一个对象至多一个（按语言给时每种语言至多一个，见第 5 节待定一）。
- **不是名字**：请求里的表名与字段名、受限 SQL 的标识符，都只认 `name`（与改名后仍可解析的旧名）。写 `label` 的请求照旧报 `unknown_table` / `unknown_field`。
- **不是别名**：它不进对词。`lookup` 按名字、别名、枚举值与计数的文本值对词（04-contract 第 10 节 `lookup`），不加 `label`；`catalog` 的 `list` 档提示、`nearest` 也不读它。
  - 理由：别名是帮 Agent 找对象的一组说法，允许重复、允许含糊；展示名是挑定的一个。两者混用，正是 #980 要拆开的问题。让 `label` 也参与对词，改一个展示名就会改变对词的结果，「只改展示」就不再是只改展示。
  - 代价：用户照着界面上的展示名说话时，对词找不到它，除非写 schema 的一方把同一个词也放进 `aliases`。写 schema 的指引（官方 skill）要提醒这一点，这里不自动同步，免得展示名的长度与内容规则被对词的规则绑住。
- **不在 Agent 的说明里**：MCP 的工具描述、参数说明与服务器的 `instructions` 不提 `label`。它出现在 `slot_describe` 的结果里，Agent 需要给用户写表头或复述时可以用它。
- **slot 没有 `label`**：slot 有一句说明（schema 文档顶层的 `description`）。slot 的展示名不在 #980 的范围里，要的话另开。

---

## 3. 怎么写、怎么改

- **写在草稿里**：schema 文档里表与字段（基础表、基础表的字段、派生表、派生表的字段）上可选的 `label`。新建表或字段时一起写，算在 `add_table` / `add_field` 等改动里，不另列 `change_labels`。
- **内容规则**（编译时检查，结果确定，违反报 `validation_failed`（`label_invalid`），`path` 指到那一项，`reason` 说是哪一条）：
  - 落账前做 NFC 规范化；规范化后不为空；至多 64 个码点；不含换行（含 U+2028、U+2029）与控制字符；首尾不是空白；不含不可信边界的标记（报 `untrusted_marker`，同说明与别名）。
  - 同一 slot 里两张表、同一张表里两个字段的 `label` 不相同（按 NFC 之后逐码点比，ASCII 字母不分大小写）。两个列头一样，看的人分不出是哪一列。
  - **不要求**与名字、别名不同：`label` 不解析，等于另一张表的名字也不会把请求带到那张表上（第 8 节反例 3）。
- **改**：改动码 `change_labels`，目标是表或字段，加、改、去掉都用它。类别 `metadata`，自动生效类别 `description`，与 `change_description`、`change_aliases` 同列：只改目录，不建新物理表，`compatible_with_old_writes` 为真，不是破坏性的。
- **原样交回**：`catalog` 的 `schema` 档给回的文档带着 `label`，原样交回仍是 `no_change`（03-data-model/07）。
- **按不可信文本处理**：契约里是 `UntrustedText`，渲染进不可信边界；与说明、别名一样是 schema 作者写的文字，不在隐私删除的级联范围内，不要把用户的隐私原话写成展示名。
- **官方 skill 的模板**：模板建的表与字段带上 `label`（skills 包归 Aiden，这里只定要求）。用模板早已建好的表不自动补，用户或 Agent 用 `change_labels` 加。

---

## 4. 在哪里读到

| 地方 | 给什么 |
|---|---|
| `catalog` 的 `list` 档 | 每张表的 `label`（有才给），与表的 `aliases` 同处 |
| `catalog` 的 `table` 档 | 表与每个字段的 `label`（有才给） |
| `catalog` 的 `schema` 档 | 文档原样带着 |
| MCP `slot_describe` | 表一行与字段各行带 `label`，放进不可信边界，写法同别名（`label: …`）；没有就不写这一项 |
| MCP `slot_list` | 不写：它是 Agent 选 slot 用的一览，照工具列表与结果的预算，不加只给人看的东西 |
| `sql`、`lookup` 的结果列定义 `columns[]` | 新增可选的 `label`：只在这一列就是某个字段、原样取出（没有表达式，也没有 `AS` 改名）时，给那个字段在这次读取所用版本里的 `label`；表达式与改了名的列不给。Artifact 的表头与网页查看器用它 |
| CLI | `saveslot slot describe`（同 `slot_describe` 的文本）与 `--json`（契约结果）带它。表格输出的列头仍用名字：CLI 的文本与 MCP 的文本相同，Agent 照它写下一条命令，列头要是名字（06-cli 第 4 节） |
| 网页查看器、Artifact | 表名、列头先用 `label`，没有时用 `name`。怎么同时让人看到名字（悬停、副标题），由查看器的设计定 |

- **退回 `name`**：任何没有 `label` 的地方都显示 `name`。旧表、没写的字段、表达式列都这样。
- **`sql` 的列为什么只认「原样取出」**：`SELECT amount AS total` 的作者给了这一列自己的名字，再贴 `amount` 的展示名会把作者的意思盖掉；表达式列不对应任何一个字段。原样取出的列在受限 SQL 的分析里能确定是哪一个字段（03-data-model/11），不另算。

---

## 5. 待定（等用户定，定了再改这一节与第 6 节）

### 待定一：单个字符串，还是按语言给

| | 单个字符串 | 按语言 |
|---|---|---|
| 形状 | `"label": "跑步记录"` | `"label": {"zh-CN": "跑步记录", "en": "Runs"}`，键是 BCP 47 语言标签 |
| 读的一方怎么挑 | 不用挑 | 契约原样给整个对象，由读的一方挑：先找与界面语言完全相同的标签，再找它的基础语言（`zh-CN` → `zh`），都没有就退回 `name` |
| 规则多出的 | — | 标签要合法（BCP 47），每个对象至多 8 种语言；第 3 节的内容规则对每个值成立，不重复的规则按语言分别判 |
| `change_labels` | 整个值换掉 | 整个对象换掉（不做按语言的局部改，免得一份草稿改两次同一个对象时顺序有关） |
| `sql` 列定义 | 给字符串 | 给整个对象 |
| 代价 | 多语言的用户只能留一种 | 形状更大，每个读的地方都要会挑；Agent 写草稿时要知道用户的语言 |

不依赖这一处的部分（第 2、3、4、6、7 节）两种都成立；第 6 节的版本规则只看「带没带 `label`」。

### 待定二：外部只读表字段的 `label`，这一版经提供方接口给不给

- 表一级的 `label` 两种都由写草稿的一方给，与外部只读表表一级的说明、别名一样（03-data-model/07「外部只读表的改动」）。
- **不给**：外部只读表的字段没有 `label`，显示 `name`；提供方接口不变（接口版本 1）。
- **给**：提供方在 `resolve` 的字段定义里可选地带 `label`。接口版本加一，旧的提供方不带就是没有；编译后的定义照外部只读表字段的别名那样记下，重放照记下的用，不再问提供方。写草稿的一方不能改字段的 `label`，与字段别名相同。
- 这一处不影响基础表与派生表。

---

## 6. 事件格式

- **新键**：`compiled.tables[]` 的表（基础、派生；外部只读表表一级同）与 `fields[]` 的字段（基础、派生；外部只读表字段看待定二）上可选的 `label`。没写就不出现，不写空串。
- **`v` = 5**：用到下面任何一样的 `schema.compiled` 是 `v` = 5（也可以同时有 `v` = 2、3、4 的各样）：
  - `compiled` 里有任何一个 `label`；
  - `changes` 里有 `change_labels`。
- **`compiler` 5**：定义里有任何一个 `label` 时为 5；没有的照旧为 4 或更低。去掉 slot 里最后一个 `label` 的那一版，定义里已没有它，`changes` 里却有 `change_labels`：事件是 `v` = 5，`compiler` 照旧为 4 或更低（与 09 §5.5 `v` = 2 去掉 slot 说明的情形相同）。
- **没用到的字节不变**：没有 `label`、也没有 `change_labels` 的事件照旧是 `v` = 4 或更低，字节与以前相同。
- **旧版本读到它**：只认 `schema.compiled` 到 `v` = 4 的 `apply` 遇到 `v` = 5，按更新的版本停下（09 §1.6）；导入含它的导出，在清单这一步报 `newer_version`（`event_format` 为 4，09 §1.7）。滚动更新时，0.6.0 同时把租户存储格式抬到 8，旧版本在格式核对时就被拒，读不到这条事件（02 §8）。
- **事件格式版本**：`schema.compiled` 的 `v` = 5 归 0.6.0 的事件格式版本 4（随 0.6.0 首次写出它），与 #1114 的清理（`deletion.executed` 的 `v` = 3）同一版本。
- **`schema.draft_submitted` 不升 `v`**：草稿原文在数据块里，重放只用 `compiled`（同 09 §5.5 `v` = 3）。
- **`apply` 对它的处理**：`label` 只供读取，不参与任何判定，也不参与重放的计算；`apply` 把它与说明、别名一起放进 `catalog` 的 `structure`。

---

## 7. 存储格式

- 不改。物化表 `catalog` 的 `structure` 存的是这张表编译后定义的 JCS 文本（别名也在里面），`label` 随定义进去，不加列。
- `catalog` 的结构部分参与对拍：从空存储重放得到的 `structure` 带着同样的 `label`，因为它只从 `compiled` 来。
- 0.6.0 本来就把租户存储格式抬到 8（见 02 §8 升级总清单），这份决定不往那次升级里加步骤：旧的定义没有 `label`，没有要补的。

---

## 8. 反例：会让它出错的历史，与为什么不出错

1. **旧内核重放带 `label` 的日志**：0.5.x 导入一份 0.6.0 的导出，其中一次 `slot_change` 加了 `label`。→ 清单的 `event_format` 是 4，0.5.x 在清单这一步报 `newer_version`，不会读到一半才停。
2. **没用 `label` 的租户升级之后**：0.6.0 上从没写过 `label` 的租户导出，0.5.x 能不能导入？→ 能不能取决于这份导出里有没有别的 0.6.0 形状；`label` 本身没用到时字节不变，不会单独把它推到版本 4。
3. **`label` 恰好等于另一张表的名字**：`expenses` 的 `label` 写成 `income`，Agent 照界面上看到的 `income` 去写。→ 请求按名字解析到 `income` 表，正是 `name` 为 `income` 的那张，与展示名无关；`label` 不解析，所以不会出现「写别名落到另一张表」那种问题，也就不需要别名那条「不得等于可解析的名字」的规则。代价是看界面的人可能混淆，这由写 schema 的一方负责，第 3 节只拦同一作用域里两个展示名相同。
4. **改 `label` 与按旧 `sv` 写入**：Agent 带着旧 `sv` 写入，其间 `label` 改了。→ `change_labels` 是 `compatible_with_old_writes`，写入照收；写入只认名字，与 `label` 无关。
5. **改 `label` 与对词**：用户把 `distance` 的 `label` 从「里程」改成「距离」。→ `lookup` 对「里程」的结果不变（它不读 `label`）；要让「距离」也能对上，得把它放进 `aliases`。这是第 2 节有意的取舍。
6. **隐私删除**：用户在展示名里写了某人的名字，之后删除了含这个名字的源数据。→ `label` 是 schema 作者写的文字，不在级联范围内，删除之后照旧可读；与说明、别名同一条规则，写 schema 的指引里要说明。
7. **对拍**：同一租户在线状态与从空重放比较 `catalog`。→ `structure` 只从 `compiled` 来，`label` 在 `compiled` 里，两边相同。
8. **`sql` 列的展示名跟着哪一版**：Artifact 的查询在 `sv` 5 时跑，之后 `label` 在 `sv` 6 里改了。→ 列定义给的是这次读取所用版本里的 `label`；下次运行用新的。Artifact 存下的结果（若有）带着当时的列定义，与当时的数据一致。

---

## 9. 不选的做法

- **把展示名当作一个特殊的别名**（例如别名的第一项）：别名的顺序就成了展示的开关，为展示改顺序又改变了对词，正是 #980 要拆开的。
- **让 `label` 参与对词**：见第 2 节。
- **CLI 表格输出用展示名当列头**：CLI 的文本与 MCP 的文本相同、Agent 照它写下一条命令，列头要是能用的名字。
- **自动从别名或说明生成展示名、给旧表回填**：生成的结果不由谁决定，回填还要往存储格式升级里加一步；没有 `label` 显示 `name` 已经可用。
- **给 slot 加展示名**：不在 #980 的范围里。

---

## 10. 它改了哪些已有的规定、分几步

两版规格（`docs/zh-CN/spec/` 与 `docs/spec/`）同步更新：

- **03-data-model/07-schema-evolution**：「schema 文档」里表与字段的 `label`；新的一条「展示名」（内容规则、不解析、不对词）；改动分类表加 `change_labels`。
- **04-contract 与 04-contract-types**：`catalog` 三档带 `label`；`SchemaChange` 的改动码加 `change_labels`；`sql` 与 `lookup` 的 `columns[]` 加可选 `label`；`validation_failed` 的原因加 `label_invalid`；`UntrustedText` 的归属里加展示名。
- **05-surfaces**：`slot_describe` 的写法；不可信边界里列上展示名；`slot_list` 不写它。
- **06-cli**：`saveslot slot describe` 与 `--json` 带它，表格列头照旧用名字。
- **09-event-format**：§5.5 `schema.compiled` 的 `v` = 5；§7 `compiled` 的表与字段的 `label`、`compiler` 5；§1.7 版本 4 的一行。
- **12-artifacts**：表头先用列定义的 `label`。
- **待定二若是「给」**：02-architecture「外部只读表的提供方」的接口版本与 `resolve` 的字段定义。

分步：

1. **这份决定**。
2. **规格 PR（两版）**：按上面一条条改。
3. **内核与契约**：编译与校验、`change_labels`、`compiled` 与 `catalog.structure`、`schema.compiled` 的 `v` = 5、`sql` 列定义。
4. **外化面**：`slot_describe`、CLI；网页查看器（查看器的设计会话按契约写）；官方 skill 模板（skills 包）。

---

## 11. 怎么验

- **版本**：没有 `label` 的草稿编出的 `schema.compiled` 与改动之前逐字节相同；带 `label`、或带 `change_labels` 去掉最后一个 `label` 的，分别是 `v` = 5 / `compiler` 5 与 `v` = 5 / `compiler` 不变；只认到 `v` = 4 的内核在 `v` = 5 上停下，导入报 `newer_version`。
- **不解析、不对词**：`label` 等于另一张表或字段的名字时，按那个词写的请求落到名字为它的对象上；按 `label` 写的请求报 `unknown_table` / `unknown_field`；`lookup` 与 `catalog` 提示的结果在加 `label` 前后相同。
- **内容规则**：每一条违反各有一个固定用例，`path` 与 `reason` 对得上；同一作用域两个相同的展示名被拒，不同作用域的不拒。
- **读取面**：`catalog` 三档、`slot_describe`、`sql` 的原样列与 `AS` 改名列、表达式列各一个用例；没有 `label` 时各处退回 `name`。
- **对拍与导入导出**：带 `label` 的租户从空重放，`catalog.structure` 与在线逐行相同；导出再导入，`label` 原样。
