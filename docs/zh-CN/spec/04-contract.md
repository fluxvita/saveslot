# SaveSlot · 操作契约（contract）

[English](../../spec/04-contract.md) · 简体中文

> 契约在核心里的位置见 [`02-architecture.md`](02-architecture.md) §6；数据机制与内核规则见 [`03-data-model/`](03-data-model/README.md)；MCP 与 HTTP 两个外化面见 [`05-surfaces.md`](05-surfaces.md)，CLI 见 [`06-cli.md`](06-cli.md)。
> **本文写规则与说明；参数、结果、错误的结构与全部枚举在 [`04-contract-types.md`](04-contract-types.md)，字段名与取值以它为准。**
> 两份文档写的都是完整设计。第一版不实现的部分在类型文件里标 `@later`，清单见它的 0.2 节；范围以 [`07-scope-v1.md`](07-scope-v1.md) 为准。待定项统一记在 [`08-open-questions.md`](08-open-questions.md)。
>
> **"第一版"与这一版**：本文的"第一版"指第一版的设计范围；这一版只提供其中一部分。这一版尚未提供：隐私删除的部分内容（预览的分页、预览与回执里的几个字段）；`log.reconcile`；`change_timezone` 与 `change_time_field`。字段上的 `migrate` 与表达式形式的 `backfill` 在第一版之后。尚未提供的操作与参数报 `not_in_this_version`。这一版提供什么见 [`07-scope-v1.md`](07-scope-v1.md) 第 7 节；本文与类型文件里讲这些的各节写的是设计。

## 本文是什么

**契约是与传输方式无关的操作形状：有哪些操作、各收什么参数、回什么结构化结果、报什么错。** MCP、HTTP、CLI、App、将来的开发者 SDK 都由它生成，地位相同（architecture §2、§11）。

- **分两部分**：第一部分 `contract-core` 是数据的形状，内核依赖它；第二部分 `contract` 是对外的封装（幂等、分页、句柄、凭证、外层错误），服务层与外化面依赖它。
- **不写内核规则**：冲突、高影响、取代、删除结果这些规则的权威定义在 data-model，本文只引用，并写明它们在接口上表现成什么。
- **不写外化面的事**：文本怎么渲染、标记的措辞、MCP 工具名与注解、HTTP 路径与状态码，都在 05-surfaces.md；CLI 的命令与交互在 06-cli.md。
- 报错、标记、提醒在契约里只有结构化字段（码与附带的字段）；人读的说明由外化面按这些字段渲染。

## 操作一览

| 操作 | 读 / 写 | 所需 scope | 做什么 | 第一版 |
|---|---|---|---|---|
| `catalog` | 读 | `saveslot.read` | 数据目录：slot、表、字段、关系、概况、规则；完整 schema 文档 | 做（概况简化） |
| `query` | 读 | `saveslot.read` | 简单查询，可按业务时间 | 做 |
| `sql` | 读 | `saveslot.read` | 只读受限 SQL | 做 |
| `lookup` | 读 | `saveslot.read` | 用几个词找到表，一次给出汇总、最近几行和所跑的 SQL | 已写好，这一版不提供（见 `lookup` 一条） |
| `history` | 读 | `saveslot.read` | 一行 / 实体的时间线、某个记录时刻的样子、一段时间内的变化、派生值的构成 | 做（无 `composition`） |
| `activity` | 读 | `saveslot.read` | 操作动态与表级变化：之后发生了哪些操作、谁、碰了哪些表；不读行，不给值、不记读取记录 | 0.6.0 起 |
| `sources` | 读 | `saveslot.read` | 列出、搜索、读取源数据 | 做（搜索是子串匹配） |
| `skills` | 读 | `saveslot.read` | 这个版本的官方 skill：清单，以及其中一个的文件 | 做 |
| `deletion_preview` | 读 | `saveslot.read` | 删除的影响预览，返回删除确认句柄 | 做 |
| `pending` | 读 | `saveslot.read` | 待处理事项：列出、看详情 | 做（无作业） |
| `write` | 写 | `saveslot.write` | 写基础表：新增 / 变更 / 纠错 / 撤销，含回退 | 做（无作业） |
| `resolve` | 写 | 按事项类型 × 处理方式（第 6 节） | 处理一个待处理事项 | 做（无 `migration_diff`） |
| `schema_draft` | 写 | `saveslot.schema` | 提交 schema 草稿，返回编译结果与影响预览 | 做（无重新抽取） |
| `delete` | 写（不可逆） | `saveslot.delete` | 执行一次已预览的删除 | 做 |
| `extract_claim` / `extract_submit` | 写 | `saveslot.read` + `saveslot.write` | 领取、提交抽取工作项 | 后续 |
| `artifact.catalog` / `list` / `get` / `evaluate` / `health` | 读 | `saveslot.read` | Artifact：区块目录、列出、读取（可附带求值）、求值、健康检查（第 18 节） | 后续 |
| `artifact.create` / `update` / `restore` / `delete` | 写 | `saveslot.artifact` | Artifact：新建、修改、恢复修订、删除（第 18 节） | 后续 |
| 管理类（第 17 节） | 读 / 写 | 用户会话¹ | 连接实例、移除空 slot、slot 策略（读与改 `auto_apply`、`undo_revoke_others`）、读取审计、逾期的删除、日志校验、对拍、导出、导入到空租户 | 做 |

¹ `policy.get` 例外：任何有 `saveslot.read` 的凭证都可以调用；`channels.*` 也例外：有 `saveslot.read`、范围为全部 slot 的凭证可以调用。

"第一版"一列写的是第一版的设计范围。这一版尚未提供其中管理类里的对拍 `log.reconcile`，它报 `not_in_this_version`。

## 读与写怎么配合

先读后写：写之前先读到要改的那一行（`query`，或 `history` 的 `timeline`），结果带这一行的 `ver`（版本令牌，第 2 节）和 slot 的 `sv`（schema 版本），`write` 把它们原样带回，表示"这次写入是看过这个版本之后写的"。写入时如果这一行自那以后被别人改过，而且改到了同一个冲突单元（一个字段，或 schema 用 `together` 声明的一组字段，定义见 5.4），这次写入不覆盖现有的值，记为候选，并生成或并入一个冲突事项；候选与事项（待处理事项，第 6 节）持久保存、不过期，直到用 `resolve` 处理。高影响的写入（清单见 data-model「写状态」）不立即生效，生成待确认事项，由 `resolve` 确认或拒绝。每次写入都带证据（用户原话、文件引用等，第 3 节），存为源数据。回执按字段说明每个字段发生了什么：生效、佐证、无操作、成为候选、等待确认（5.4）。处理事项时带回事项的版本令牌 `item_ver`（第 2 节），表示"这是看过事项当前内容之后做的决定"。写入还可以声明前提（这次写下的内容依据 SaveSlot 里哪些已读到的行，见 5.1「写入的前提」），或按来源键写入（用来源系统里的记录键定位一行，见 5.1「按来源键写入」）。

同时在途的请求之间不保证先后：一个写入还没应答时发出的读，可能看不到它；写入应答之后发出的读一定看得到（写入在应答之前已经提交）。要读到自己的写，等写入应答之后再读。

---

# 第一部分 · contract-core（数据的形状）

## 1. 引用、序号与值的编码

类型见 types 第 1 节。

- **表**：限定名 `ledger.expenses`，或在可见范围内不重名时只写 `expenses`；有歧义时报 `invalid_argument`（`ambiguous_table`）并附候选。
- **slot**：参数接受名字或 `slot_id`。按形状分：是 `slot_id` 的形状（`sl_` 加 16 位 Crockford base32 字符）就按 ID 找，不再按名字找；否则按名字找（不分 ASCII 大小写）。slot 名不得是这个形状（data-model「名字」），新建与改名时拒绝，所以两者不会混淆。这条规则之前就叫这种名字的 slot 照旧可用、数据不动，只是在收名字或 ID 的参数里那串字符按 ID 解析；`saveslot doctor` 列出这样的 slot，提醒改名。只收名字的参数（如 `policy.get`、`policy.set`）照旧按名字找。
- **名字只在可见范围内解析**（可见范围见第 12 节）：不重名的判断、`ambiguous_table` 的候选、旧名解析都只看这个凭证可见的 slot 与表。旧名解析只对表名与字段名：slot 改名之后旧名不再解析，按旧名写的限定名与以 slot 名作参数的地方都与名字不存在相同（data-model「旧名字还认多久」）。范围外的名字不会出现在任何结果、报错、候选与提示里。
- **名字按版本解析**：写入按请求带的 `sv` 解析名字（改名后带旧名的写入照常接受）；读取接受最近几个版本内的旧名，`warnings` 给 `renamed`（data-model「schema 文档格式」）。表与字段的别名（`aliases`）不是名字，不参与解析，见第 10 节 `catalog`。
- **行**：事件类表、无时间表用 `row`；状态类表用 `entity` 或 `entity_key`（schema 声明的自然键）；派生表用 `key`（分组键，只读；SaveSlot 内部换成不透明的 `partition_id`）。除 `table` 外恰好给一个。事件类表、无时间表声明了来源键（来源系统里认出同一条记录的键，见 5.1「按来源键写入」）时，写入还可以用 `external_key` 定位（5.1）；读操作的参数不收 `external_key`，给了报 `invalid_argument`。结果里服务端总是给出 ID，有自然键 / 分组键 / 来源键时一并给出。
- **值与元字段分层**：读结果里字段的值放在每行的 `values` 下，行标识、`ver`、区间、标记在行对象上。用户字段名因此不会和元字段撞名。
- **名字不分 ASCII 大小写唯一**：slot 名、表名、字段名在各自的作用域内按 ASCII 大小写不敏感判断唯一（`Expenses` 与 `expenses` 不能并存）；请求与受限 SQL 里的名字解析同样不分大小写。
- **名字与保留名**：slot 名、表名、字段名只用字母、数字与下划线，字母开头，至多 63 个字符（所以**不得以 `_` 开头**）；字段名**不得是 `valid`、`valid_from`、`valid_to`、`row_id`、`entity_id`**。写法不合规与用了保留名都报 `validation_failed`（`reserved_name`），见 data-model「字段类型与取值范围」。
  - `row_id`、`entity_id` 是受限 SQL 里每张表都有的系统列（data-model「[受限 SQL](03-data-model/11-restricted-sql.md)」）。
  - `valid`、`valid_from`、`valid_to` 这三个名字在 `evidence_by_field`（`valid`）与 `query` 的 `where`（`valid_from` / `valid_to`）里和字段名共用一个命名空间。
  - `_` 前缀留给将来的元字段：以后在这类共用命名空间里新增名字，一律以 `_` 开头，不需要迁移已有的 schema。
- **操作号**：一次 `write`、`resolve`、`delete`、撤回各有一个操作号（它的头事件的 `seq`；`write` 的也叫写入号）。**对外出现的序号全部是操作号**：回执的 `seq`、`ver` 里的序号、`timeline` 的条目、`undo` 的目标、`as_of` / `since` / `until` 的取值。一次操作内部各条事件的序号不对外（data-model「编号」）。
- **值的编码**（types 1.4）：
  - `decimal`、`integer` 写入时接受十进制字符串（推荐）或 JSON 数字，服务端按原始文本解析，不经双精度；返回一律是字符串。`integer` 是 64 位有符号整数，超出 JSON 数字安全范围（2^53 − 1）的值必须写成字符串。
  - **JSON 数字的精度看通道**：HTTP 通道由 SaveSlot 自己解析请求体，JSON 数字按原始文本解析。经 MCP 等由宿主或 SDK 解析参数的通道，SaveSlot 拿到的已是双精度数，取它最短的往返十进制写法：安全整数（绝对值不超过 2^53 − 1 的整数）无论几位都照收，它本来就是精确的；其余的有效数字不超过 15 位照收（15 位以内的十进制原文解析成双精度再写回，仍是原文），超过 15 位报 `validation_failed`（`malformed`），提示写成字符串；`integer` 字段收到的数字另须是安全整数，否则同样报 `malformed`。宿主已经把原文解析走了样的（如 `1.0000000000000001` 被解析成 `1`），SaveSlot 无从发现：要更多位数请写成字符串。
  - **调用方交来的十进制原文**（`decimal`、`integer` 的值，`quantity` 的 `value`）：字符串与 JSON 数字用同一套语法，即 JSON 数字的语法 `-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?`，可带指数。不接受前导零（`01`）、正号（`+1`）、`.5`、`1.`、`NaN`、`Infinity`，报 `validation_failed`（`malformed`）。原文至多 100 个字符，超过的同样报 `malformed`，在解析之前判。原始值因此只有一种文法。
  - `integer` 字段收到带小数部分的值（`"1.5"` 或 `1.5`）：不论写成字符串还是数字，都报 `validation_failed`（`type_mismatch`）。
  - `quantity`、`decimal` 的小数位数超过字段的 `scale` 时，按字段的 `rounding` 舍入后落账，`warnings` 给 `rounded`（data-model「精度与舍入」）。例外：换算过单位的 `quantity` 只给 `unit_converted`（`to` 是换算并舍入后的值），不另给 `rounded`——换算后的精确值未必是有限小数，`rounded` 的 `from` 写不出来。
  - **清空**：值写 `null` 是清空一个可选字段，它是一次有来源的贡献；必填字段不能清空，报 `validation_failed`（`required_missing`）。事件类表、无时间表上清空不能单独撑起一行（data-model「删除 · 重放规则」的「行 / 实体的存在」）：没有必填字段的表上，`insert` 没有给任何字段非空的值，报 `validation_failed`（`empty_row`，明细带 `op` 与 `table`），什么都不落账。只看这个 op 自己给的值，同一请求里后面的 op 补不上它。`update` / `correct` 把一行剩下的值都清空不拒绝：行靠早先非空的贡献仍然存在，各字段为空。状态类表上清空本身就算有值（data-model「时间 · 无值区间」），不适用这一条。
  - `quantity` 必须带 `unit`，缺了报 `validation_failed`（`unit_missing`）；单位取自固定的单位词表，不在词表里报 `unit_unknown`，量纲与字段不同（含货币不同）报 `unit_dimension`；同量纲的单位自动换算到字段声明的单位，`warnings` 给 `unit_converted`。
  - 值的 JSON 类型与字段声明的类型不符（如给 `integer` 字段一个对象或布尔）：`validation_failed`（`type_mismatch`）。`enum` 字段的值不在声明的取值里：`validation_failed`（`enum_value`，附 `allowed_values`）。
  - `zoned_datetime` 缺时区时按 slot 时区，`warnings` 给 `timezone_assumed`。不带偏移的时刻（只写时区名，或什么都没写）按该时区的墙上时间取瞬间：时钟向前跳过的本地时刻取晚一个跳过长度的瞬间，`warnings` 给 `local_time_shifted`；时钟往回拨、出现两次的本地时刻取较早的那一个，`warnings` 给 `local_time_ambiguous`；两者都带 `from`（调用方写的原文）与 `to`（取到的值，按它读出时的写法）。写了偏移的两者都不给。时区写成 `[UTC]` 或 `[区域/地点]`，且须是运行时认得的名字，与 slot 时区同一条规则（data-model「schema 文档格式」）；`PRC`、`EST`、`+08:00` 这类写法、与时区不符的偏移，报 `validation_failed`（`type_mismatch`）。时区名与运行时的规范名只差大小写时，规范化后的值用规范名的写法，原始值照调用方写的记（data-model「同值判据」）。
  - **日期与时刻的范围**：时刻换算到 UTC 之后、按日的表取它在 slot 时区的那一天之后，都须落在 0001-01-01 至 9999-12-31。字段值越界报 `validation_failed`（`out_of_range`），区间参数与 `stated_at` 越界报 `invalid_argument`（`malformed`）。偏移按 RFC 3339：小时 00–23、分钟 00–59，否则是写法不对（字段值 `type_mismatch`，区间参数 `malformed`）。时刻至多到毫秒，更细的位数须全是 0，否则同样是写法不对。
  - `ref` 写被引用行的 `row` / `entity`，或同一请求里新插入行的临时名 `"@p1"`。
  - `text` 须是良构的 Unicode（不含孤立代理项），不得含 NUL（U+0000：PostgreSQL 的 `text` 存不了），否则报 `validation_failed`（`type_mismatch`）；8 KB 的上限对调用方的原文与 NFC 之后的结果都判，超出报 `out_of_range`。返回时是不可信文本（第 8 节）。
  - `text` 放的是人读的文字，**base64 编码的文件被拒**：值里有 `data:<类型>/<子类型>[;参数];base64,`、后面紧跟至少 4,096 个 base64 字符；或有一段不中断的 base64 字符（标准或 URL 安全的字母表，末尾可带 `=`）至少 16,384 个、大写字母、小写字母与数字都有；跨行时，除最后一行外每行都是同样的 64 或 76 个字符，才连起来算一段。`data:` 与 `;base64,` 不分大小写（RFC 2397），`data:` 在 `;base64,` 之前 256 个字符以内；末尾的 `=` 补位结束一段，不计入字符数。报 `validation_failed`（`binary_payload`），先于长度的判定：一个太长的文件也说它是文件。字段里写从文件里读出的内容；文件本身只在有它真实的 `sha256` 与大小时作为证据 `file_ref` 给出，没有就不存。不会被拒的：带 `data:` 标记时短于 4,096 个、不带时短于 16,384 个 base64 字符的令牌、密钥、哈希与长文本里夹着的一段；代码（空格与标点把连续段截断）；十六进制（没有大写字母）。阈值是初值（open-questions「接口的数值与细则」）。

## 2. 版本令牌：`ver`、`sv`、`item_ver`

| 令牌 | 是什么 | 规则 |
|---|---|---|
| `ver` | 一行 / 一个实体当前版本的令牌，编码（最近一次改动它当前状态的操作号，租户恢复次数），写成 `v57.0`。恢复次数从 0 起 | 读取时返回、写入时原样带回。业务写入、系统裁定、删除确认、撤回删除改动过它时换新；迁移、派生刷新、同值佐证不改变它。换不换只看这一行 / 实体在版本表里的格有没有变：值变了，或值没变而这一格改由本次操作给出（见 data-model「版本标记 `ver`」与 architecture §8「版本表」）；删除确认与撤回删除关掉的格也按它们的操作号计入版本，所以只关掉格、不开新格的删除确认或撤回删除同样换新（例如删掉状态类实体某一段唯一的写入）；结果改动了这一行 / 实体（不是 `sources_changed`）的删除确认或撤回，没开也没关它的格也换新，读给出的 `ver` 就是它的操作号；除此之外只关掉格、不开新格的操作不换。例如在已经撤销的区间里再撤销一次，那一段改由后一次撤销给出，换新；对同一次写入再撤回一次，写回的值与出处都和现在相同，不换；撤销落在从没写过值的时间段上，没有格变化，也不换；事件类与无时间表上撤回一次撤销，而这一行恢复之后仍不存在（必填字段没有都给出），它离开版本表，只关掉格、不开新格，不换；状态类表上回到冲突前（`take_previous`）把一段退回合并基时的样子，而那时这一段没有值（被一次后来已恢复的撤销盖着），现在既没有无值项、也没有生效的撤销说明它，这一段只关掉格、不开新格，不换。状态类表按实体给，不按段。写入带回的 `ver` 是不是当前版本，看它之后这一行 / 实体有没有改动；删除确认与撤回删除只在逐行结果列了这一行 / 实体、结局不是 `sources_changed` 时算改动，删除执行前后相同，所以只换了给出者的确认换了 `ver`，拿着它之前那个 `ver` 的写入仍按当前版本判（data-model「版本标记 `ver`」）。操作号不是这一行 / 实体的写入时报 `invalid_argument`（`not_this_target`） |
| | 派生行也带 `ver`：最近一次改动它的值的操作号。读时计算的派生行（`marks.computed_at_read`）不带 | 只用于识别版本，不能用于写入 |
| | `history` 的 `as_of` 返回的历史版本写成 `h41.0`，另带 `historical: true`：操作号是 `as_of` 的位置及以前最后一次改动这一行 / 实体的操作号（同 `ver`，不算 schema 切换），恢复次数取读取当时的 | 不能用于写入，不参与兜底 |
| `sv` | slot 的 schema 版本：递增的整数，**不保证连续**——版本号在草稿编译时分配，被拒或被取代的草稿占过的号不再使用。slot 的当前版本是最近一次切换到的那一版，不是号最大的那一版（号最大的可能还在待确认或已被拒） | 每个结果都带它所用的 `sv`；写入应带回。调用方只比较相等与先后，不对它做加减 |
| `item_ver` | 待处理事项的版本令牌（`iv_…`），编码（事项 ID、事项内容最近一次变化的操作号、租户恢复次数） | 事项产生、合并、刷新、条目被清除、被取代、解决时都换新。`resolve` 时带回。各处理方式绑定什么见第 6 节 |

**兜底**（只在本节定义，其余各处引用）：`ver`、`item_ver`、`sv` 没带时，用本连接实例最近一次读到的版本，`warnings` 给出 `ver_fallback` / `item_ver_fallback` / `sv_fallback`（附来源读取；`ver` 兜底取自本连接实例自己的写入回执时，不附读取，改附那次写入的操作号 `from_write`）。无可兜底时报 `read_first`。

- **单位**：连接实例。凭用户会话调用时是这个用户会话（它的所有调用共用一份"最近读到"）；给人用的外化面应显式带回版本、不靠兜底。
- **`task`**：带了 `task` 的调用只认同一 `task` 下的读取；没带 `task` 的调用只认没带 `task` 的读取。读过但 `task` 不同时，`read_first` 的 `reason` 是 `task_mismatch`；`saveslot connect` 用新令牌做的那次自检（`task: "saveslot-connect-selfcheck"`，[`06-cli.md`](06-cli.md) §3 第 7 步）不是 Agent 自己的读取，不算在内，这时是 `no_read`。
- **什么算读到 `ver`**：逐行读——`query`、`history` 的 `timeline` 返回的当前版本（`changes` 不返回 `ver`，不算）；以及本连接实例自己的写入回执里**已生效**的 `ver`。`sql`、聚合类读取、按时刻读到的历史版本不算；回执里 `candidate` 结果附的 `current_ver` 不算。派生行的 `ver` 不能用于写入，读派生表不登记行版本，只算读到 `sv`。
- **删除执行之后，段里的写入**：段外照旧按格子认。一项删除执行之后，调用方在一行上有操作号落在它某段 [o, c) 里的 `write.base`（按事件头的 actor、`target` 块与任务块认，不论它当时是生效、佐证、候选还是待确认；任务块读不到的不算，与别处相同），而这次写入比调用方读到的版本、比段外认到的它自己的写入都晚时，不去猜它那时看到了什么，报 `read_first`（`reason` 是 `no_read`，`target: "row"`，`ref` 是这一行，与无可兜底时相同，不落事件）：调用方读一次，读到 c 或更晚的版本，带它再写。不取段里的操作号：段里那次写入要是候选或待确认，它并没有看到当时的生效值（回执里候选附的 `current_ver` 不算读到），取它会把段里别人在它之前的改动当成它看过的，一次本该是候选的写入就盖掉了别人的值；格没了，又分不出它当时生没生效。也不取 c：c 处的格只在 data-model「版本标记 `ver`」的判据成立时才算确认者自己的一次改动；取 c 等于把段里别人的写入当成它看过的。调用方读到的版本比它在段里的写入晚、落在段里的（执行之前读的），兜底照旧取这个读到的版本，按 data-model「版本标记 `ver`」判，与显式带回的相同。调用方自己在段里确认或撤回的删除不看：执行之后它们的格没了，兜底取到的是更早的版本，判出的漏看只会更多。执行之前同一次调用取它最近一次开过格的操作照常应答，执行之后先要读一次：这是执行前后不同的一处，它只会让调用方多读一次，不会把没看到的改动当成看到了。
- **什么算读到 `item_ver`**：查看该事项的详情；或本次写入 / 删除 / 草稿提交**新生成**了该事项、且回执给出了它的全部内容（data-model「待处理事项 · 事项 ID 与事项版本」）。只列出事项 ID 的地方不算；回执里标了 `merged` 或 `refreshed` 的不算，要先看详情。`resolve` 报 `confirmation_mismatch` 时附带的 `current` 也不算，同候选附的 `current_ver`：它记进读取记录，但不作兜底，写入方改到该事项的目标时也不算读过它（第 5 节 `superseded[]`）。被拒的那个决定是按旧内容做的：不带 `item_ver` 重发时，照上面的兜底取调用方此前真正读到的版本（同一 `task` 下），这个版本就是被拒的那个时再次被拒；调用方在同一 `task` 下看过新版本的，按那次查看执行；在这个 `task` 下没读过的报 `read_first`。要按新内容处理，带上 `current` 里的 `item_ver`。
- **什么算读到 `sv`**：本连接实例对该 slot 的任何一次读取，含 `catalog`，`activity` 除外（第 10 节）。别的账户经共享授权的读取记在用户主体名下，但不算用户读过，本节与 `my_last_read` 都不认（[`12-artifacts/06-sharing.md`](12-artifacts/06-sharing.md) §4）。带回的 `sv` 落后时不一概拒绝，只拒绝写到不兼容变化的字段（`schema_incompatible`）。
- **前提里的 `ver`**（`ops[i].premises[j].ver`，5.1）与写入目标的 `ver` 同一套规则：应带回，没带时兜底，提醒是 `premise_ver_fallback`；无可兜底报 `read_first`。
- **按来源键的 op 不用兜底**：它不带 `ver`，所见版本由内核取同步基线（5.1），不查读取记录，没读过也不报 `read_first`。

恢复备份或导入之后各令牌怎么处理，见第 15 节。

## 3. 证据

类型见 types 第 2 节。

| `kind` | 含义 | 默认来源级别 |
|---|---|---|
| `user_message` | 用户原话 | `user_stated` |
| `agent_note` | 调用方的转述、推断、总结 | `agent_inferred` |
| `tool_result` | 工具或设备的输出 | `agent_inferred` |
| `file_ref` | 外部文件引用：SaveSlot 不保管文件，只存文件名、类型、大小、内容哈希、可选的来源位置与文本摘录 | `agent_inferred` |
| `source_ref` | 引用同一 slot 里已有的源数据，不复制原文 | 同被引用的那条 |
| （SaveSlot 生成）`api_call` | 没带证据时的请求本身。`write`：每个在事件里留下了东西的 op 各存一条，只含该 op（贡献、前提的声明、重申、清除都算留下了东西）；无操作字段的值不记；没进事件的按来源键 op（`unchanged`、`skipped`，5.1）不存。`resolve`：带了 `note`、或会触发写入而没带证据时，连同 `note` 存一条。只出现在源数据里，调用方不能传 | `agent_inferred` |
| （SaveSlot 生成）`page_action` | 人在 Artifact 的页面上做的写入：这个 op 的请求，按字段分成至多两段，本人给的与预设的各一段（09-event-format §5.6「页面上的写入」）。只出现在源数据里，调用方不能传。这一版只读，不产生 | 本人给的 `user_stated`，预设的 `agent_inferred` |

- **“纠错”是标注，不是种类**：一条源数据被某次意图为 `correct` 的写入用作值来源时，读结果里带 `correction: true`（types 4.6）；它由写入意图得出，不改变这条源数据的种类与来源级别。
- **必填**：三种文本段的 `text` 必填且非空；`file_ref` 的 `name`、`mime`、`size`、`sha256` 必填，`origin`、`excerpt` 可选；`source_ref` 的 `id` 必填，引用宽限期内待删除的源数据报 `invalid_argument`（`pending_deletion_source`）；被引用的必须是调用方交来的源数据，`api_call` 与 `page_action` 类的不能被引用，报 `invalid_argument`（`malformed`）；引用别的 slot 里可见的源数据报 `invalid_argument`（`cross_slot`），不存在或不可见的报 `not_found`（`source`）。
- **大小**（初值，open-questions「接口的数值与细则」）：单段 32 KB，单次请求 256 KB；**按 UTF-8 字节数，只算 `text` 与 `excerpt`**。超出报 `too_large`（`evidence_segment` / `request`）。证据的 `text` 与 `excerpt` 同样不收 base64 编码的文件（判据同第 1 节 `text`），写入与 `resolve` 都报 `validation_failed`（`binary_payload`，`path` 指到那一段），`resolve` 不论这次处理写不写东西：用户的原话里夹着这样一大段时，证据只摘与要记的事有关的那部分；文件本身只在有它真实的 `sha256` 与大小时作为 `file_ref` 给出，没有就不存。一次请求至多 1,000 段（请求级与全部内联段合计，`source_ref` 段也算），超出报 `too_large`（`evidence_segments`，附 `limit` 与 `actual`，都是段数），与字节上限同一步检查。大文本只交 `file_ref` 加摘录。`file_ref` 的 `name`、`mime` 各至多 256 个字符、`origin` 至多 2048 个字符（按码点数），不含控制字符。
- **证据文本**（`text`、`excerpt` 与 `file_ref` 的各项文本）须是良构的 Unicode、不含 NUL；不符合的、超长的报 `invalid_argument`（`malformed`，`param` 指到那一项）。
- **声明级别**：段上的 `level` 覆盖按 `kind` 推出的默认值；`external_authority` 第一版不开放，声明它报 `not_in_this_version`。级别只在字面命中时参与冲突裁决（data-model「来源级别」）；`page_action` 除外，它由服务端写下，不是写入方自报的。
  - 将来开放 `external_authority` 时，能否声明它由连接实例被授予的权限决定：只能由用户会话在签发时授予，写入方不能自报，别的连接实例不能转授；授予记在主体登记事件里。没被授予而声明了它，整个请求被拒，不降级成 `agent_inferred`——降级会让写入方误以为自己的值带着权威级别。
- **陈述时间**：段上可选的 `stated_at`，这句话是什么时候说的；不给就是未知。只记录，第一版不参与任何判定。
- **段放在哪**：请求级 `evidence`（多个 op 共用），或写在 op 里（`ops[i].evidence`，只属于这个 op）。op 引用请求级的段用 `ops[i].evidence_refs`（下标数组）。
- **op 可见的段** = 它的内联段，加上 `evidence_refs` 列出的请求级段；两者都没给时，引用全部请求级段。**空数组与不给相同**：请求级的 `evidence: []`、`ops[i].evidence: []`、`ops[i].evidence_refs: []` 都按没给处理（补全可选参数时填的 `[]` 是"没什么要说的"，不是"一段都不引用"）。
- **按字段指明**：`ops[i].evidence_by_field`，字段名 → 下标数组。下标数的是这个 op 可见的段：**先数内联段，再按 `evidence_refs` 的顺序数请求级段**。键 `valid` 指状态类表区间参数的出处。下标越界报 `invalid_argument`（`index_out_of_range`）；映射到空数组报 `invalid_argument`（`empty_mapping`）；下标不是整数、或在同一数组里重复，报 `invalid_argument`（`malformed`，`evidence_refs` 同）。键是表里没有的字段名报 `unknown_field`（附相近的名字）；是表里有、但这个 op 没给值的字段（不在 `set` 里，也不是 `entity_key` 的键）报 `invalid_argument`（`malformed`）——撤销不给字段值，只能映射 `valid`。`valid` 只用于状态类表，否则报 `invalid_argument`（`not_state_table`）；这个 op 一个区间参数都没给时（整体撤销，或从现在到下一次变化的写入）没有区间可指，报 `invalid_argument`（`malformed`，`param` 指到这个键）。`undo` 不写自己的值，带非空的 `evidence_by_field` 报 `invalid_argument`（`mutually_exclusive`）。空对象等于没给。
- **一个字段引用多段时，这几段同时需要**（含不给映射的默认；规则见 data-model「删除 · 来源」）。带多段又没给字段映射时，`warnings` 给 `multi_segment_unmapped`。
- **值没变的字段只有按字段显式指向证据时才算佐证**；没指的是无操作（第 5 节）。

## 4. 时间参数

| 参数 | 含义 | 在哪些操作可用 |
|---|---|---|
| （不传） | 现在知道的、现在生效的 | 所有读操作 |
| `valid_at` | 业务时间某一刻（状态类表：区间包含它） | `query`、`sql`（`FOR VALID_TIME AS OF`）、`history` 的 `as_of` |
| `valid_during` | 业务时间区间 `[a, b)` | `query`、`sql`（`FOR VALID_TIME FROM … TO …`） |
| `at` | 求值时刻："今天"（依赖"今天"的派生值）与不带时间限定读状态类表都取它；不传取入口时刻 | `query`、`sql` |
| `as_of` | 记录时间：SaveSlot 当时知道什么 | **只在 `history`** |

- **区间一律左闭右开。** 结果里的区间在按日的表上同时给 `valid_to_inclusive`（区间里的最后一天）；一直延续的区间 `valid_to` 为 `null`。
- **日期与时刻的换算**：按日的表收到时刻，按 slot 时区取所在日，`warnings` 给 `time_truncated`；按时刻的表收到日期，读写都报 `invalid_argument`（`granularity`），`example` 给出那一天在 slot 时区下的起止时刻。不带偏移的时间点落在时钟跳过或重复的本地时刻时，按时刻的表同样给 `local_time_shifted` / `local_time_ambiguous`（`to` 为取到的时刻）；按日的表只留日期，只有跳过使所在日变了时才给 `local_time_shifted`（`to` 为取到的日期）。
- **记录时间上的时刻**：`history` 的 `as_of`、`since`、`until` 与 `sources` 的 `from` / `to` 给的时刻不带偏移时，与写入一样按 slot 时区读，`warnings` 给 `timezone_assumed`，带 `to`（取用的时刻）：读不像写入有回执可读回，结果里别处看不出它取成了哪个时刻。落在时钟跳过或重复的本地时刻时另给 `local_time_shifted` / `local_time_ambiguous`（`to` 同样为取到的时刻）。这些提醒只在首页给：`history` 的记录点与窗口在首页解析、随位置带到后续页（下文 `history` 的翻页一条），`sources` 的 `from` / `to` 后续页照位置所绑的条件读，同样不再给。`sources` 按 `slot` 参数那个 slot 的时区读；没给 `slot` 时没有时区可用，报 `invalid_argument`（`malformed`）。只写日期、带方括号时区名的，同样报 `malformed`。
- **状态类表**：
  - 默认读取返回每个实体当前生效的那一段，带它的 `valid_from` / `valid_to`；当前没有值的实体不出现。"当前"取求值时刻 `at`（不传取入口时刻）：按日的表上是它在 slot 时区下的那一天，按时刻的表上就是这一刻。
  - `valid_at`：返回那一刻生效的段。
  - `valid_during`：返回与区间相交的每一段，一段一行。端点默认不截到区间内（`clip: true` 才截）；相邻同值段默认按所选字段合并（`coalesce: false` 才不合并）。`where` 里的 `valid_from` / `valid_to` 只在带 `valid_during` 时可用。次序是：
    1. 对字段的条件先筛实体原始的各段；
    2. 剩下的段里，相接、所选字段的值相同的合并，不论它们自己是否与区间相交——调用方看到的是这个值真实的起止。只看值，不看标记：标记是读取当时的，若由它决定怎么合并，翻页期间出现的标记会把已经给出的行拆开。合并后的行带上各段的标记：事项类的标记带事项区间与这一行相交的各段（`spans`；截取之后与截取后的行相交，不再相交的事项不标），`corrected` 是任一段出自纠错就有；
    3. 留下与区间相交的；
    4. `valid_from` / `valid_to` 的条件作用在合并之后的段上；
    5. 最后才 `clip`。
  - `clip`、`coalesce` 只用于带 `valid_during` 读状态类表：用在别的表上报 `invalid_argument`（`not_state_table`），用在状态类表上却没给 `valid_during` 报 `invalid_argument`（`malformed`）。不悄悄忽略。
  - `valid_at` 与 `valid_during` 同时给：`invalid_argument`（`mutually_exclusive`）。
- **事件类表**没有生效区间：传 `valid_at` 报 `invalid_argument`（`event_table_valid_at`），`example` 给出改写后的写法：给的是日期，改写成那一天的 `valid_during`；给的是时刻，外部只读表、发生时间字段是日期的表改写成 slot 时区里含这一时刻的那一天的 `valid_during`，其余改写成发生时间字段上的 `where`。外部只读表不能用 `where`：只带 `where` 只读缺省窗口，时刻落在窗口外时查不到行，也不报错；日期字段的 `where` 不收时刻。事件类的外部只读表也照这样报错、给示例，不向提供方取数。`valid_during` 按发生时间字段筛选；字段是 `zoned_datetime` 而区间给的是日期时，按 slot 时区的自然日。
- **无时间表**传 `valid_at` / `valid_during`：`invalid_argument`（`no_time_table`）。
- **派生表**没有业务时间：传 `valid_at` / `valid_during` 报 `invalid_argument`（`derived_table`）；按周、按月分桶的派生表用 `where` 筛分组键。派生表上只看参数就能判断不对的（这两个、`row` / `entity`、`clip`、对没有的字段写条件等），在取规则所读的关联表之前就判，被拒的调用不问提供方。
- **`as_of: S`** = 操作号不大于 S 的全部操作都已完整生效时的状态；给时刻时换成不晚于它的最后一个操作号，未来的时刻等于最新。`as_of` 不带 `valid_at` 读状态类实体，返回当时所知的全部段。`changes` 的 `since` 不含、`until` 含。
- `sql` 里出现 `FOR SYSTEM_TIME` 报 `sql_rejected`（`system_time`），附 `use: "history"`。不带时间限定读状态类表 = 包含求值时刻（`at`，不传时为入口时刻）的那一段。

## 5. 写入：意图与 op

类型见 types 5.1。一次请求里的 op 属于同一 slot，**按顺序执行，整体一个事务**，共用一个写入号（不产生事件的请求没有写入号，见 5.4）。

### 5.1 op 的写法

| 意图 | 目标 | `ver` | 内容 |
|---|---|---|---|
| `insert` | 不给。只用于没有 `entity_key` 的表；用在有 `entity_key` 的状态类表上报 `invalid_argument`（`insert_with_entity_key`）；`set` 里出现来源键字段报 `invalid_argument`（`insert_with_external_key`），改用按来源键写入 | 不带 | `set`，必填字段要齐 |
| `update` / `correct` | `row`、`entity` 或 `entity_key` | 应带回 | `set` 或 `revert`，二选一；`update` 带 `premises`（前提：这次写下的内容依据哪些已读到的行，见下文「写入的前提」）时可以都不带（重申、清除） |
| `update` / `correct`，按来源键 | `external_key`，不带 `row` | 不带 | `set` |
| `revoke` | `row`、`entity` 或 `entity_key` | 应带回 | 不带 `set`、不带 `revert` |

- **"应带回"**：不带时按第 2 节兜底，兜底也没有才报 `read_first`。按来源键的 op 是例外：不带 `ver`、不带 `row`。给没有来源键的行补键的 op（见下）是普通的 `update`，照常带 `row` 与 `ver`。
- **`update` 与 `correct`**：`update` 是情况变了或补充信息；`correct` 是原来的值本来就是错的，会触发纠错影响查询。只有调用方分得清，必须显式标注（data-model「写入请求」）。
- **多个实体持有的 `entity_key`**（撤回删除留下的，data-model「按 `entity_key` 写入」）取其中唯一有值的，都没有值时取版本最新的；两个以上有值时报 `invalid_argument`（`entity_key_shared`，附 `entities`），写入、撤销、前提与 `history` 都一样。
- **按 `entity_key` 写入 = 有则写入、无则创建**：意图用 `update`；实体不存在时创建，结果带 `created_entity: true` 与 `existing_keys`（该表已有的实体键，最多 10 个；同一请求里在它之前新建的键也算，排在最前）。键的文本给成能原样写回的写法（带时区的时刻是该时区下带偏移的本地时刻加时区名）。
  - 新键与已有的键写法相近时，另带 `similar_keys`（最多 5 个），每个附相近的原因 `match`：`fold`（折叠大小写、全半角、空白之后相同）、`affix`（一方是另一方的开头或结尾）、`edit`（只差一两个字），已撤销的实体另标 `revoked`。判据是 `keymatch@1`（data-model「相近的键」），比较范围是该表本次调用可见的全部实体，含已撤销的；实体超过 5,000 个时只比最近写入的 5,000 个（初值）。`existing_keys` 里相近的键排在前面，其余按最近写入。
  - 两项都是写入那一刻按当时的状态算出的提示：写入照常生效，不生成事项，不进事件。写错了键的改法是撤销刚建的实体（不带区间的 `revoke`），再按对的键写入。
- **请求所在的 slot**：表名写限定名 `slot.table` 时就是那个 slot；只写表名时，取可见范围内唯一有这张表的 slot，几个 slot 里都有报 `invalid_argument`（`ambiguous_table`，附候选的限定名），哪里都没有报 `unknown_table`。各 op 落在不同的 slot 报 `invalid_argument`（`cross_slot`，`param` 指到第一个不一致的 `ops/<i>/table`）。
- **与状态无关的参数校验**（判定顺序第 1 步）：带回的 `sv` 大于当前版本，或不是这个 slot 生效过的版本号（待确认、被拒、被取代的草稿占过的号），报 `invalid_argument`（`malformed`，`param` 为 `sv`）；`ver` 写成历史版本（`h41.0`）或别的写法报 `invalid_argument`（`malformed`）；`entity_key` 用在非状态类表上报 `invalid_argument`（`not_state_table`），状态类表没声明自然键报 `malformed`，键字段缺了报 `missing`、多了报 `malformed`（`param` 指到那个键）；写派生表报 `derived_readonly`。
- **其余与状态无关的原因码**（同属判定顺序第 1 步；`param` 都指到出问题的那一项）：
  - 请求里的对象只认自身的键；值为 `undefined` 的键当作没写（经 JSON 传来的请求不会有，嵌入调用时会有）；数组有空位报 `invalid_argument`（`malformed`）。不认识的参数键报 `invalid_argument`（`malformed`）。
  - 一次超过 1,000 个 op：`too_large`（`ops`，附 `limit` 与 `actual`，都是 op 个数；临时值，open-questions「接口的数值与细则」）。
  - `task`、`idempotency_key` 为空、超过 256 个字符（按码点数）、不是良构的 Unicode 或含控制字符：`invalid_argument`（`malformed`）。
  - 状态类表上给 `row`：`invalid_argument`（`state_table`）。
  - 同一个 `set` 里按不分大小写是同一字段的两个键：`invalid_argument`（`malformed`，`param` 指到第二种写法）；`entity_key` 里同样，`param` 指到那个键。
  - `acknowledge`、`evidence_refs` 里的重复项：`invalid_argument`（`malformed`，`param` 指到第二次出现的那一项）。
  - 限定名 `slot.table` 的 slot 不是本请求所在的 slot：`invalid_argument`（`cross_slot`）。
  - 状态类表上 `valid_from` 不早于 `valid_to`：`invalid_argument`（`malformed`，`param` 为 `valid_to`）。两端都给时在这一步；只给 `valid_to`、起点按"现在"（slot 时区下的那一天或那一刻）算时，在判定这个 op 时才知道，排在 `not_found`、`read_first` 之后，同样报 `invalid_argument`（`malformed`，`param` 为 `ops/<i>/valid_to`）。
  - `ref` 写临时名 `"@p1"`：须是本请求里排在前面的某个 op 用 `as` 声明的；没有 op 声明、或声明它的 op 排在后面，报 `validation_failed`（`ref_not_found`）。
  - `as`：1 至 64 个字母、数字、`_`、`-`，否则 `invalid_argument`（`malformed`）；只能用在 `insert` 与按来源键的 op 上，别的 op 带了报 `invalid_argument`（`mutually_exclusive`，`param` 指 `ops/<i>/as`）；同一请求里两个 op 用了同一个临时名，报 `invalid_argument`（`duplicate_name`，`param` 指后一个）。
- **`valid_from` / `valid_to` 只用于状态类表**；用在别的表上报 `invalid_argument`（`not_state_table`）。实体的键字段不随业务时间变化：带区间的写入里出现 `entity_key` 的键字段且值与实体的键不同，报 `invalid_argument`（`key_field_changed`）。
- **同一请求里多个 op 作用于同一行 / 实体**：后面的 op 看得到前面 op 的结果。对本请求里新建的行 / 实体，后面的 op 不需要 `ver`；对请求之前已存在的，各 op 带的 `ver` 都表示"请求开始时所见的版本"，冲突判定只比请求之外的写入。各 op 独立判定：一个 op 成了候选，不影响其他 op 生效。同一行 / 实体只得一个新 `ver`。
- **`acknowledge: ["overwrite"]`**：已与用户确认覆盖类的高影响，直接生效。**只在这个 op 显式带了当前 `ver` 时有效**，否则照常进待确认（data-model「写状态」）。哪些外化面开放见 surfaces。
- **替换调用方只看到一部分的文本值**：把长文本值截短显示的外化面（MCP，05-surfaces 第 3 节）在每次写入时带上它的显示上限；HTTP 与 CLI 显示完整的值，不带。一个 op 为 `text` 字段写入来自调用的值（`update`、`correct` 的 `set`，按外部键、按 `entity_key` 写一个已存在的实体也算），而它要替换的值（按这个请求之前的样子）超过这个上限（按码点计；状态表上，op 覆盖的任何一段的值）时，请求以 `partially_shown` 拒绝（附 `field`、目标、`length`：存着的值的长度、`shown`：上限），除非这个 op 带了 `acknowledge: ["discard_unseen"]`，它只在 op 显式带了当前 `ver` 时有效（按外部键的 op 不带 `ver`，对它这个标记不带 `ver` 也有效）。与存着的值相同的值不拒，因为什么也没丢；`null` 也算来自调用的值。状态表上，错误给出 op 覆盖的各段里最长的那个存着的值。这条规则看的是新值从哪里来，不看调用方做过哪次读、`ver` 从哪里来：`ver` 既可能来自读，也可能来自一次写入的回执，而每一种读显示长值的方式都相同。**不在其内**，因为那里调用方没有写自己的文字：`revert`（撤销）、用事项自己持有的值处理一个待处理事项、插入新的行或实体（没有替换任何东西）。它和 op 的其他依赖状态的检查一起判，在 `ver` 之后、高影响那一步之前；和别的领域错误一样，整个请求被拒，什么也不记录。
- **撤回、撤销别的主体写下的值**：slot 策略的 `undo_revoke_others` 为 `user_confirms` 时（缺省 `apply`，行为与没有这个键相同；types 8.2），连接实例的撤销（意图 `revoke`）与撤回（`revert: {undo: n}`，带不带 `include_later` 都算）会去掉此刻仍然生效、写入者不是它的段时，整个 op 进待确认，成因 `other_writer`，确认只给用户会话（第 6 节）。会去掉哪些段见 5.3；写入者是写下那一段的操作的头事件的 `actor`。同一次请求里，写入者除了 op 执行时在它的范围里生效的段，还看请求开始时在同一范围里生效的段：先用 `update` 把别人的值改成自己的、再撤销这一行，照样进待确认。`acknowledge` 不跳过这一项：它要的是用户会话本身，不是调用方自报。用户会话做什么都不受这个键管；普通的 `update` / `correct` 把别人的值改成别的值也不受管，所以先改成自己的值、再在另一次请求里撤销，不拦。依据见决定记录 [`../process/decisions/undo-of-another-writer-by-policy.md`](../process/decisions/undo-of-another-writer-by-policy.md)。

#### 按来源键写入

事件类表与无时间表，schema 声明了 `external_key` 时；规则的权威定义在 data-model「按来源键写入」。

- **写法**：`external_key` 给出全部键字段的值（缺一个、或给了 `null`，报 `invalid_argument`（`missing`））；意图是 `update` 或 `correct`（`revoke` 与带 `revert` 的 op 带了 `external_key` 报 `invalid_argument`（`mutually_exclusive`））；不带 `ver`（带了报 `invalid_argument`（`mutually_exclusive`））、不带 `row`；不能带 `premises`（`invalid_argument`（`premises_with_external_key`））。用在没声明来源键的表上报 `invalid_argument`（`no_external_key`）。
- **有则更新、无则新增**：内核按键定位。没有这一行就新增；有就做三方比较——这个字段上次按来源键交来的值（基线值）、当前生效值、这次交来的值：与基线值相同的字段是无操作（来源没变，用户在 SaveSlot 里的改动不会被每次同步盖回去）；不同的，以这个字段的基线位置为所见版本，按普通的冲突判据生效或成为候选。键命中已撤销的行、或键正被一项宽限期内的删除占着时，这个 op 被跳过，不报错。每个 op 的结局在回执的 `outcome` 里（5.4）。
- **同一请求里同一个键出现两次**，整个请求被拒：`invalid_argument`（`duplicate_external_key`，附两个 op 的下标）。
- **临时名 `as`**：新增时绑定到新分配的行，命中已有行时绑定到命中的那一行，同一请求里后面的 op 可以用它写 `ref`。这个 op 被跳过时临时名不绑定：后面用它写 `ref` 的按来源键 op 一并跳过（`skip_reason: "ref_skipped"`），普通 op 报 `validation_failed`（`ref_not_found`）。
- **键字段不可改**：`set` 里出现键字段且与行上的值不同，报 `invalid_argument`（`key_field_changed`）。
- **给没有来源键的行补一次键**：普通的 `update`，带 `row` 与 `ver`（可以同时带 `set` 改别的字段），另带 `external_key`；只有这种写法能同时给 `row` 与 `external_key`。这一行须未撤销、全部键字段都没有值；行已有键时，与已有的键相同是无操作，不同报 `key_field_changed`。键的状态决定结果：
  - 有宽限期内的删除会去掉这个键在任何一行上的贡献（键被冻结）：`invalid_argument`（`external_key_in_use`，附冻结它的全部删除 ID）。
  - 被一行未撤销的行占着：`invalid_argument`（`external_key_in_use`，附占着它的行 ID）。要转，先撤销它。
  - 被一行已撤销的行占着：创建时就带着这个键的，键转到这一行；键是补键得来的，报 `external_key_not_transferable`。见下面「转移来源键」。
  - 没被占用：补上。之后这一行的键不可改。

##### 转移来源键

规则的权威定义在 data-model「给没有来源键的行补键」与「持有者怎么定」。

- 被一行已撤销、创建时就带着这个键的行占着：键转到这一行。
- 被一行已撤销、键是补键得来的行占着：`invalid_argument`（`external_key_not_transferable`，附占着它的行 ID）。不连环转移。
- **让出了键的被撤销行不能再重新存在**：`undo` 那次撤销、带 `include_later` 的回退连带回掉它、确认一项这样的待确认回退、采纳一个会让它重新存在的候选（`take_candidate`），生效时报 `invalid_argument`（`external_key_transferred`，附现在持有这个键的行 ID）。带 `include_later` 的回退连带回掉撤销，属高影响时先进待确认，写入照常接受，**在确认时拒绝**；否则在写入时拒绝。转移之前就已在待确认里的回退同样在确认时拒绝。被拒的确认与采纳不改任何东西，事项仍未决，可以拒绝（`reject`）或保持生效值（`keep_effective`）。
- **回执里的来源键按操作结束时算**：补键 op 的回执与普通 `update` 相同，`target.external_key` 是补上（或转来）的键。回执里一行的 `external_key` 是这次操作结束时这一行持有的键：让出了键的行，转移之前各次操作的回执（含重放）照给它当时的键；转移那次操作里它已不再持有，同一请求里撤销它的那个 op 不给键。

#### 写入的前提

`ops[i].premises`；规则的权威定义在 data-model「写入的前提」。

- **是什么**：这次写下的内容是根据 SaveSlot 里哪些已读到的行定的。之后那些行在所声明的字段（与业务时间）上的值变了，这一行对任何读取方都带 `premise_changed` 标记（第 7 节）；这一行的值不动。前提不是证据：证据指向源数据原文，前提指向 SaveSlot 里会变的数据。
- **一条前提**：目标（`row`、`entity` 或 `entity_key`，除 `table` 外恰好给一个；`row` 也可以写本请求里前面的 op 绑定的临时名 `"@p1"`，见 data-model「写入的前提 · 能指向什么」）、可选的 `fields`（不给 = 整行）、`ver`（应带回，兜底见第 2 节）；目标在状态类表上时可带 `valid_at` 或 `valid_during`，都不给时，声明前提的这一行自己有业务时间就取它，没有就是"从现在起"。每个 op 最多 16 条，超出报 `too_large`（`premise_entries`）。
- **哪些 op 能带**：`insert`、`update`、`correct`。带 `revert` 的 op、`revoke`、按来源键的 op 不能带，分别报 `invalid_argument`（`premises_with_revert` / `premises_with_revoke` / `premises_with_external_key`）。`resolve` 没有这个参数。
- **重申与清除**：`update` 不带 `set`、带非空的 `premises` 是**重申**——值不变，按所见的 `ver`，这一行现有的值以这些为前提仍然成立。`update` 带 `premises: []` 是**清除**：这一行的前提声明全部去掉，这是去掉前提的唯一写法。两者都不改行的 `ver`，都不能被 `undo`（没有可撤回的改动）。不带 `set` 的 `update` 也没带 `premises`，报 `invalid_argument`（`missing`）。
- **一个带 `premises` 的 op 覆盖什么**：它自己写下的各项，以及这一行在所见版本上就已生效、之后仍生效的其余各项——后者只在这个 op 全部字段都已生效时才覆盖（有字段成了候选或进了待确认时只覆盖自己写下的项）；清除不受这一条限制，照样清掉整行。回执的 `premise_covered` 给出另外覆盖的字段数。
- **校验**（判定顺序第 5 步，与 `ref` 目标的校验同处）：
  - 表不存在或不可见报 `unknown_table`，字段不存在报 `unknown_field`；行 / 实体不存在、已被隐私删除或不可见报 `not_found`（`param` 指到 `ops/<i>/premises/<j>`；被宽限期内的删除整行去掉时附全部相关删除的 ID）。
  - 临时名没有绑定到这张表的行（没有前面的 op 声明它、它的 op 被跳过、或绑定的是别的表的行）：`not_found`；指向本请求新建的行时带了 `ver`：`invalid_argument`（`mutually_exclusive`）；那次新建在本请求结束时没有生效：`invalid_argument`（`premise_target_pending`，附 `as` 与 `op`）。
  - 指向本 op 自己的目标：`invalid_argument`（`premise_self`）。同一个 op 的两条声明解析到同一个目标：`invalid_argument`（`premise_duplicate_target`，`param` 指后出现的那条，附两条的下标）——一个出处项对一个前提目标只有一条有效声明，要几个字段就并进一条的 `fields`，要两段时间就给一段盖住两段的 `valid_during` 或不给范围。指向派生表：`not_in_this_version`（`value`）。指向别的 slot 里可见的表：`invalid_argument`（`cross_slot`）。`ver` 是历史版本：`invalid_argument`（`premise_historical_ver`）；不是这个目标的版本：`invalid_argument`（`not_this_target`）。`valid_at` / `valid_during` 用在非状态类表的目标上：`invalid_argument`（`not_state_table`）；两者同时给：`invalid_argument`（`mutually_exclusive`）。
  - 目标已被 1,000 条有效声明指向：拒绝声明方，`too_large`（`premise_fan_in`，附目标与当前条数）。上限只在声明时检查，落在声明方：被依赖的一方永远不会因为别人的声明而写不进去。
  - **不拒绝的两种**：`ver` 已过期、且所声明的范围上现在的值与所见版本上的值不同（中间变过又改回来的不算）；前提目标已撤销、且所见版本早于那次撤销（所见版本本身就是那次撤销时记 `current`、不标）。两者都照常写入，这一行一写下就带标记，回执的 `premises[].state` 是 `changed`，`warnings` 给 `premise_already_changed`。理由：证据（用户刚说的话）要落下，标记对所有读方可见，写入方在同一个回执里就知道。`ver` 已过期但所声明的范围没变过的，照常写入、不标。
  - 重申、清除的目标行已撤销：`revoked`，与普通的 `update` 相同。

### 5.2 状态类表的区间

| 传了什么 | 解析结果 |
|---|---|
| 都不传，意图不是 `correct` | 起点 = 现在；终点 = 下一个已记录的变化（`next_change`） |
| 都不传，意图是 `correct` | 每个字段各自取**包含"现在"、以挡点为界的那一段的整个生效期**。"现在"那一点没有值时报 `invalid_argument`（`no_value_now`），提示给出区间 |
| 只传 `valid_from` | 终点 = `next_change` |
| `valid_to` 是日期 / 时刻、`"open"` | 照用，对 op 里所有字段相同 |

- **`next_change` 逐字段解析**：每个字段各自取严格晚于起点的第一个挡点为终点；后面没有挡点就一直延续。挡点是这个字段取值变化的地方（含有值与无值的交界），以及显式佐证的端点（data-model「写状态」）。回执的 `resolved` 逐字段给出解析结果；终点不是"一直延续"时附 `next_change`：终点处开始、这次写入没有改动的那一段的值（无值时为 `null`）。显式给出的终点（`to_as: "given"`）同样附它，只要终点处开始还有已记录的一档（有值或无值）；终点之后什么都没记时不附。按这次操作完成时的状态给，重放同一请求得到同一个值。
- **无值区间**：写入落在无值区间的部分必须带齐全部必填字段，否则 `validation_failed`（`required_in_gap`，附缺的字段与区间）。`take_candidate` 与 `confirm` 要让其生效的字段值也一样，这时事项仍待处理。显式区间跨过无值区间时照填，属高影响；会被填掉的无值区间只列在 `impact.filled_gaps` 里，不算会被覆盖的段（`impact.overwritten`）。
- **`revoke`** 不带区间时撤销整个实体，带区间时这段时间变成无值。

### 5.3 回退

`revert` 代替 `set`，意图可省略。回掉写入的意图：`undo` 调用方给了意图就用它，没给时取**被撤回的操作在这一行（或实体）上 `seq` 最大的那条 `write.base` 的意图**，不看 `include_later` 连带回掉的写入；`take_previous` 取**回退记录里事件 `seq` 最大的那一项所在 `write.base` 的意图**，回退记录为空时取 `update`。

| 形式 | 含义 |
|---|---|
| `{undo: n, include_later?}` | 撤回写入号 n 对这一行 / 实体的全部改动。字段与区间由内核从那次写入取 |
| `{to: n, fields}`（后续） | 取这一行 / 实体在操作号 n 时这些字段的值；状态类表上必须同时带区间与 `ver` |

- **默认只撤回仍然生效的部分**；已被后来的写入覆盖的部分跳过：它们不出现在逐字段结果里，由 `undo.skipped_superseded` 逐项列出（字段、区间、覆盖它的写入）。
- **已被 schema 切换删掉的字段不写回**：其余字段照常撤回，`undo.dropped_fields` 列出它们；待确认时，事项详情的 `proposal.revert.dropped_fields` 同样列出，确认的回执在 `dropped_fields` 给出（数据模型「撤回某次写入」）。
- **`include_later: true`** 连后来的写入一起回掉，一律按高影响进待确认。此时待确认事项的 `proposal` 不带 `set`，带 `revert: {undo, include_later}`（`set` 留给字段值与撤销两种提议，`set: null` 专指提议撤销）；会被回掉的后来写入列在 `impact.reverted` 里，回到的值在确认执行后的回执里给出。读结果的 `awaiting` 标记相应带 `proposed_revert`，不带 `proposed`。
- **`undo` 不做版本冲突判定，`ver` 可以不带**：调用方点名了要撤回的那次写入，默认只撤回它仍然生效的部分，别人在它之后写的值不会被动。它仍要过依赖状态的校验（行已撤销报 `revoked`，`revoked_by` 指当前生效、该先撤回的那条撤销；撤回的正是当前生效的撤销时不报；写回的 `ref` 值同样校验目标，目标已撤销报 `validation_failed`（`ref_not_found`），整次回退不生效）与高影响判定。撤回一次带区间的撤销（恢复那段的值）不算高影响。
- **`undo_revoke_others` 为 `user_confirms` 时撤回会去掉什么**（5.1）：写入 n 此刻仍然生效的部分（n 是撤销时，是它撤着的行或留下的无值段；n 是一次回掉时，是它写回的项，含只做登记的），加上撤回之后读得到的结果会变的全部后来写入（`impact.reverted` 的口径，按撤回前后读得到的结果比，不论高影响是否另有成因）。有一段的写入者不是发起撤回的连接实例，就成立：撤回自己的写入、却带 `include_later` 回掉了别人后来的写入，同样成立；撤回别人的撤销或撤回同样成立，不受上一条"撤回一次带区间的撤销不算高影响"的限制。n 已没有生效的段、也不回掉不遮住任何写入时，本来就没有要撤回的，照旧不进事项。这样的待确认撤回、撤销，`impact` 给出确认之后会被去掉的段（types `AwaitingImpact`）：撤回时 `overwritten` 列 n 仍然生效的段，n 是撤销时，它撤着、撤回后会重新有值的部分进 `filled_gaps`；撤销时 `overwritten` 列撤销范围里此刻生效的段。别的撤回事项的 `overwritten` 不列 n 自己的段。
- **宽限期内不能撤回受影响的行上的写入**：目标行 / 实体受一项仍待执行的删除影响时，`undo` 报 `invalid_argument`（`pending_deletion_target`，`param` 指到那个 op），附相关的删除与最晚的到期时刻，整次请求不生效；删除到期或被撤回之后照常。行已被整行删除时报的是 `not_found`。按版本的回退是普通写入，不受限。
- **回执里的 `reverted_later` 与待确认事项的 `impact.reverted` 不是一个口径**：前者是回退记录里标了 `later` 的条目，照记录列；后者是确认之前给人看的预告，只列确认之后读的人会看到不一样的后来写入——不论它在不在回退记录里，被撤回的那次 `undo` 自己的确认不算在内。所以同一次撤回，两处列出的写入可以不同，哪一边都可能多出一条。
- 目标是插入或首次创建：`invalid_argument`（`undo_target`），提示用 `revoke`。目标是从没生效过的候选或待确认写入：同一错误，提示用 `resolve`。目标是 schema 切换的操作号（常量 `backfill` 补值的那一条）：同一错误，提示提交新的 schema 草稿。目标是修好这一行的那次 `values.repair` 操作（第 17 节）：同一错误，说明原因：撤回它只会把错的值放回去。目标在这一行 / 实体上没有可撤回的改动（只做了同值佐证、全是无操作等）：同一错误；改动都在后来被删掉的字段上时，附 `dropped_fields`。撤回会让实体一天都没有值、或让原本有值的必填字段没有值（数据模型「撤回某次写入（undo）」的表下）：同一错误，后一种附 `empty_fields`，提示直接写入要改的值，或改用 `revoke`。目标是撤销、系统裁定、由 `resolve` 触发的写入时可以撤回。
- n 不是这一行 / 实体的写入：`invalid_argument`（`not_this_target`）；目标内容已删除：`invalid_argument`（`content_deleted`）。

### 5.4 判定与回执

#### 判定顺序

**判定顺序**（data-model「写入请求」）：与状态无关的校验（`sv`、类型、单位、参数的格式与互斥）→ 请求键查重；没命中时核对证据里 `source_ref` 引用的源数据（整个请求一次，排在 `sv` / `ver` 的兜底与 `read_first` 之前）→ 同值 → `ver` 与冲突 → 对将要生效的部分做依赖状态的校验（含 `ref` 目标与前提）→ 高影响 → 疑似重复。按来源键的 op 先由内核按键定位，同值与冲突两步换成三方比较的输入（5.1）。

已记录的同一请求在第 1 步之前就按原回执重放：请求键命中，显式幂等键的请求内容也相同。重发的请求与当时一字不差，按当前定义再校验它没有意义，而隔着一次表结构切换重发时，当前定义可能已经不认它用的名字（§14）。只有完全命中才这样：同一个显式键配了不同的内容，照常先过第 1 步，再在第 2 步报 `idempotency_key_reuse`；带前提又没给显式键的请求，键命中后还要比前提，要先解析请求，仍在第 2 步查。原写入的表在那之后被一次切换删掉的，同样按原回执重放：被切换删掉的表照它的表 ID 判可见，删表不改变谁看得见它（data-model「可见范围」）。**重放之前先核可见范围**：请求键命中、而记下它的写入所在的 slot 已不在调用方当前的范围内（第 12 节，范围被收窄），不重放，也不按当前范围重新解析表名，直接报 `unknown_table`，与 slot 不存在时相同；这个请求键下不再写入任何内容。不重放，是因为回执会把一个对它已经不存在的 slot 里的行 ID 与值交出去；不重新解析，是因为不带 slot 前缀的表名此时可能落到范围里另一个 slot 的同名表（范围从 `[B]` 改成 `[C]`，`runs` 从 `B.runs` 变成 `C.runs`），照常判就会在同一个请求键下再写一次，一个键对应两个结果。要等到第 2 步才查的（带前提、没给显式键）同样如此。顺序是先看 slot 在不在范围内，再按表 ID 判可见。记下它的写入所在的 slot 在整个 slot 的删除的宽限期内（已冻结）时同样如此：对任何调用方都照"不在范围内"答，报 `unknown_table`，不给 `original_deleted`，不带出那次删除（data-model「整个 slot 的删除」）。

高影响这一步里，"撤回、撤销会去掉别的主体写下的值"（5.1，只在这次写入的策略版本里 `undo_revoke_others` 为 `user_confirms`、调用方是连接实例时判）排在其余高影响成因之前：成立就整个 op 进待确认，成因 `other_writer`，同时符合的别的成因不再另记，仍从 `impact` 看得出；`acknowledge` 不跳过它。

#### 逐字段结果

**逐字段结果**（types 的 `FieldResult`）。其中的候选、冲突事项、待确认事项与 `item_ver` 见第 6 节与第 2 节：

| `result` | 什么时候 | 生效了吗 |
|---|---|---|
| `applied` | 值已生效。带回的 `ver` 不是当前版本、但这个字段之后没人动过时另带 `merged: true` | 是 |
| `corroborated` | 与所见版本同值，且用 `evidence_by_field` 显式指了证据：追加了来源，没有新版本 | 值不变 |
| `noop` | 与所见版本同值，没指证据：不是这次写入的改动 | 值不变 |
| `candidate` | `ver` 对不上，且这个冲突单元（定义见下文）之后被别的写入改过：记为候选，生成或并入冲突事项 | 否 |
| `awaiting` | 高影响：生成待确认事项 | 否 |

- 这五种结果与事件格式里字段的生效状态同名同义（[`09-event-format.md`](09-event-format.md) 6.3）。`undo` 时被跳过的部分不是一种字段结果，见 5.3。
- **回退与"回到冲突前"的写回项**，结果都是 `applied`，可能不带 `after`，改带两个标记之一（`timeline` 里同样）：
  - `no_value: true`：这一处回到"没有任何贡献"的状态——被回掉的写入之前这里就没有值。它与把可选字段显式写成 `null` 不同：后者是一个有来源的空值。
  - `uncovered: true`：这一段只是"不再算数"，没有给值——被回掉的是在一段撤销留下的空白里填的值，回掉之后空白重新露出；撤销之下的值没有动，那次撤销以后被撤回或被删除时会照常出现。
- **来源是 schema 常量的值**：写回项或删除结果回到的是某次 schema 切换时常量 `backfill` 补出的值时，`timeline` 里这一项的 `sources` 不列源数据，带 `schema_const: {sv}`（哪一版的补值）；删除结果的 `reverted_to` 同样带 `schema_const: {sv}`，不带 `from_seq`。写入回执的逐字段结果不给来源。这种值没有原话可查；常量本身不随删除清除，但状态类表上一段补值所依赖的贡献被删除时，那一段补值不再存在（data-model「删除 · 来源：值来源与操作来源」）。
- **同值按写入方所见的版本判**（带回的 `ver` 指向的版本），不是按当前值。原样带回的字段因此不会被当成改动，也不会造成冲突。
- **冲突单元**是一个字段，或 schema 用 `together` 声明的一组字段。撤销改的是"存在"，与每个冲突单元都相交；结果的键是 `"*"`。状态类表上还要求区间相交，判据见 data-model「冲突处理」。
- **既版本对不上、又是高影响**：先成为候选；`candidate` 结果里附 `impact`（若生效会覆盖什么），`take_candidate` 就是对它的确认。
- **写到已撤销的行**（事件类表、无时间表）：`update` / `correct` 报 `revoked`（附撤销它的写入号）；再次 `revoke` 是无操作。状态类表没有"已撤销"状态，撤销就是无值区间。
- **全部字段都是无操作的请求**：照常存源数据、记写入号，`status: saved`，`ver` 不变。例外：一个请求里全部 op 都是按来源键的 `unchanged` 或 `skipped` 时，这个请求**不追加任何事件**——没有写入号、没有源数据、没有请求键；回执照给，不带 `seq`。调用方显式带的证据此时**也不存**：没有任何东西需要它（"显式带的证据照存"只对产生了事件的请求成立）；回执的 `warnings` 给 `evidence_not_stored`，如实写明这些段没有存下。产生了事件的请求里，没进事件的按来源键 op 自己内联的证据段同样不存（不为它存源数据），也报 `evidence_not_stored`（`evidence` 为空，段列在 `op_evidence`）；请求级的证据段照存，只被没进事件的 op 引用的报 `evidence_unreferenced`。

#### 回执的 `status`

**回执的 `status`**：

| `status` | 含义 |
|---|---|
| `saved` | 全部字段已生效（含 `corroborated`、`noop`）；生成了 `flagged` 事项时也是 `saved` |
| `pending` | 有任何字段成了候选或进了待确认 |
| `job`（后续） | 转为后台作业 |

**被拒的写入不是一种状态，是报错**（第 11 节）：整个请求不生效。

- `pending[]`：本次生成、并入或刷新的事项。新生成的带 `item_ver`；`merged`（并入已有事项）与 `refreshed`（改到了一个没读过的未决事项的目标，或事项没被改到、重算出的内容变了）不带，要先看详情。
- `superseded[]`：因本次写入被取代的事项。**只有读过事项当前版本的写入方改到它的目标，事项才被取代**；没读过时事项刷新、保持未决（data-model「待处理事项」）。
- `affected_reads`：触发影响查询时给——`correct`、`revoke`、状态类表上任何让值发生变化的写入。按原因计数，不含本次写入所带 `ver` 出自的那次读取；`covered_since` 是读取记录保留到的时刻，更早的读取不在统计内；`possible` 是其中只能算"可能受影响"的读取数（受限 SQL 读了很多行、只留了表级记录的读取，以及按版本集合匹配的读取）：这类读取说不出到底用没用到被改的那一行，宁可多报，所以单独计数；`count` 与 `possible` 每次读取只计一次，`by_reason` 里一次读取在这次写入里得到几个原因就各计一次（如一次状态类表写入的变化段跨过"现在"，同时有 `retroactive` 与 `plan_changed`），各项之和可以大于 `count`；`not_covered` 列出没有覆盖的读取种类。
- `derived[]`：受影响的派生值，一个派生行上变了的一个字段一条（分组键字段不单列，它们在 `key` 里），最多 20 条，另给 `derived_total`（字段条目的总数）。列的是值的变化：派生行出现或消失时，前后都是 null 的字段没有条目；除分组键以外的字段前后都是 null 的派生行，`derived[]` 里没有它，`derived_total` 也不计它。幂等重放的回执里 `derived[]` 为空，`derived_total` 是这次操作的派生写入条数（每个受影响的分区一条），见第 14 节。读时计算的派生值没有派生写入，不列在 `derived[]` 里，也不计入 `derived_total`；它的值在下一次读取时按当时的数据算出。
- `premise_affected`：这次操作改动的行上，别的行声明过的前提的变化——新带上 `premise_changed` 的依赖行数（`count`）、撤掉标记的依赖行数（`matched`）、按原因计数（按行计，一行同时算进几个原因时各计一次，所以各项之和可以大于 `count`）、列出的标记按条——每个依赖行上被标记的每条声明一条，最多 20 条（`deletion_preview` 与 `delete` 里最多 50 条），`count` 仍是行数。已撤销的依赖行照样计数并列出，与带 `include_revoked` 的读取同口径。没有时不给。`resolve` 触发的写入、`delete` 的结果、撤回删除的 `cancelled` 里同样有它；`deletion_preview` 里是预告。
- 每个 op 的 `premises[]` 与请求的 `premises` 一一对应：实际采用的所见版本（兜底时是兜底到的那个）、`state`（`current` / `changed`，`changed` 时附原因与使前提变了的操作号）。
- `replayed`：幂等重放（第 14 节）。

#### 按来源键的 op 的结局

**按来源键的 op 的结局**（`OpResult.outcome`，只有按来源键的 op 带）：

| `outcome` | 含义 | 回执带什么 |
|---|---|---|
| `created` | 新增了一行 | `target.row`、`ver`、逐字段结果 |
| `updated` | 至少一个非键字段生效或成为佐证（可能另有字段成了候选）；全部字段都是佐证也是 `updated`：佐证进事件、留下记录 | 逐字段结果 |
| `unchanged` | 全部字段无操作 | 只有 `target` 与原 `ver`，不列逐字段结果 |
| `pending` | 没有字段生效，有字段成了候选或进了待确认 | 逐字段结果 |
| `skipped` | 命中已撤销的行、键被宽限期内的删除占着，或用了一个被跳过的 op 的临时名 | `skip_reason`：`revoked`（附 `revoked_by`）/ `pending_deletion`（附 `deletion`）/ `ref_skipped`（附那个 op 的下标 `ref_op`）。这几项写入时从当前状态取 |

- `unchanged` 与 `skipped` 的 op **不进任何事件**，也不为它存源数据；同一请求里的其他 op 照常执行。
- 回执另给 `external_key_summary`：`created`、`updated`、`unchanged`、`pending`、`skipped` 五个计数，只统计按来源键的 op。
- `status` 的规则不变：`skipped` 不影响它，另给提醒 `external_key_skipped`（列出被跳过的 op 下标）。
- 被跳过不报错：普通写入写到已撤销的行报 `revoked`，因为调用方点名了这一行；连接器整批交来，不知道其中哪条被用户撤销过，一条被撤销的记录不应让同批的其余记录失败。要恢复由人来：按行 ID `revert: {undo}` 撤回那次撤销。

#### 写入准入

**写入准入**：超出准入阈值报 `too_large`（`admission`），附 `estimated_rows` 与 `suggested_batch`，由调用方分批。后续加入作业后，带 `mode: "job"` 的转作业。第一版每次基础改动整条重算受影响的规则，代价随规则所读的表变大、不随请求大小变化，分批也降不下来，所以准入不拒绝、不报这个原因；按受影响分区估算之后启用（open-questions「派生刷新的代价估算与准入阈值」）。

## 6. 待处理事项：类型 × 处理方式 × 是否生效 × scope

执行语义、取代与合并规则、事项 ID 与事项版本的权威定义在 data-model「待处理事项」，本表只给接口上的组合。类型见 types 4.8。

| 类型 | 产生于 | 值生效了吗 | 处理方式（`decision`） | 所需 scope |
|---|---|---|---|---|
| `awaiting_confirmation` | 高影响写入（清单见 data-model「写状态」）；隐私删除让冲突消失、而候选仍属高影响时由冲突事项转来 | 否：读到的是当前值 + 提议 | `confirm` / `reject` | `saveslot.write` |
| `flagged` | 疑似重复（`duplicate_keys`） | 是 | `keep` / `revoke` | `saveslot.write` |
| `conflict` | 带过期 `ver` 的写入改到了之后被别人改过的冲突单元；同一目标的后续候选并入同一事项 | 生效值按规则给出（第一版：保持当前值） | `keep_effective` / `take_candidate`（多个候选时带 `candidate`：候选的下标）/ `take_previous` | `saveslot.write` |
| `schema_change` | `schema_draft`（不能自动生效的变更） | 否 | `confirm` / `reject` | `saveslot.schema` |
| `deletion` | 已确认的删除，处于 24 小时宽限期 | 已逻辑删除 | `cancel` | `saveslot.delete` |
| `migration_diff`（后续） | 结果要进差异清单的迁移 | 否 | `accept_all` / `rows` / `keep_rest_and_switch` / `abandon` | `saveslot.schema` |

- **事项的目标**：行 / 实体，加冲突单元（`unit`），状态类表另加区间（逐段给出，可以是几段不相连的区间）。同一（行 / 实体，冲突单元）上，候选区间与已有事项的区间相交（按任一段）的并入它，同时与几个相交时并入最早的那个；不相交的另成一项。撤销参与的冲突，`unit` 是 `["*"]`。待确认事项不合并，每次高影响写入各成一项。
- **冲突的三种处理**：
  - `keep_effective`：保持当前生效值，所有候选不生效。
  - `take_candidate`：采纳一个候选，只落本事项的冲突单元。候选是撤销时撤销生效；候选是修改而当前已撤销时，行恢复存在并落这次修改。
  - `take_previous`：回到合并基——事项现存各候选所带 `ver` 中最早的那个版本——在这个冲突单元（与区间）上的值。详情的 `previous` 给出这个值，`reverted_by_previous` 列出回到合并基会让读到的结果变的写入（口径见 data-model「写入与读取 · 撤回某次写入」）。
- **各处理方式绑定什么**（data-model「待处理事项 · 事项 ID 与事项版本」）：

  | 事项 · 处理方式 | `resolve` 要带什么 | 核对什么 |
  |---|---|---|
  | 默认 | `item_ver`（或兜底） | 事项内容自读到以后没变 |
  | `deletion` · `cancel` | 不用带 | 不核对，只要仍在宽限期；宽限期已过报 `item_closed`（`expired`） |
  | `migration_diff`（后续）· `abandon` / `keep_rest_and_switch` | `item_ver`（或兜底） | 只核对是哪一个迁移与恢复次数 |
  | `migration_diff`（后续）· `accept_all` | `diff_upto` | 只接受序号 ≤ k 的条目 |
  | `migration_diff`（后续）· `rows` | `item_ver`（或兜底） | 只核对所列的行的差异条目没变 |

- 事项详情只列出**当前凭证可用的**处理方式（`decisions`）；用了不可用的处理方式报 `insufficient_scope`。
- **目标受一项仍待执行的删除影响的事项**（`deletion` 与 `schema_change` 之外）：`decisions` 为空，另带 `blocked`（原因 `pending_deletion`、相关的删除、最晚的到期时刻）；列表里这样的事项带 `blocked: true`。这时调用任何处理方式都报 `invalid_argument`（`pending_deletion_target`）。`schema_change` 事项的切换会让一项仍待执行的删除不能再撤回时（data-model「删除 · 撤回与宽限期」）同样带 `blocked`，但 `decisions` 里留着 `reject`：不能的只是 `confirm`。`blocked` 是查看那一刻的情况，处理时重新判断。
- **待确认的 `undo`，目标已成了首次创建**（数据模型「撤回某次写入（undo）」的"第 n 次写入是什么"）：谁都不能确认。详情在 `decisions_refused` 里列出（`confirm`，原因 `first_creation`），`decisions` 与 `user_session_only` 里没有 `confirm`，`reject` 照常。调用 `confirm` 报 `invalid_argument`（`undo_target`，`param: "decision"`），在 `resolve` 的事务里、核对绑定的内容之后判；不产生事件，事项仍未决。目标受一项待执行的删除影响时给的是 `blocked`，不给这个。列表不标。`decisions_refused` 以后可能有别的处理方式与原因：客户端遇到不认识的，只说现在不能这样处理，可选的照 `decisions` 给。
- **会让这一行 / 实体不再成立、或让必填字段没有值的处理方式**（数据模型「撤回某次写入（undo）」的表下）：待确认 `undo` 的 `confirm`，冲突事项的 `take_previous`。`decisions_refused` 列出它，原因是 `row_left_absent` 或 `required_left_empty`，其余处理方式照常；调用它报同一个错，在同一处判，事项仍未决。
- **确认委托给调用方**：SaveSlot 不区分确认出自人还是 Agent（architecture §3），有所需 scope 的凭证就能处理事项。**例外是 slot 策略 `undo_revoke_others` 为 `user_confirms`**（types 8.2；决定记录 [`../process/decisions/undo-of-another-writer-by-policy.md`](../process/decisions/undo-of-another-writer-by-policy.md)）：会去掉别的主体写下、此刻仍然生效的值的下列处理，只接受用户会话。事项详情的 `user_session_only` 列出它们，连接实例看到的 `decisions` 不列它们，连接实例调用它们报 `insufficient_scope`（`required_scope: "user_session"`）。`reject`、`keep_effective`、`keep` 谁都可以：不做就是保留别人的值。`user_session_only` 由下面的判定推出，不另记：
  - **待确认的撤回、撤销的 `confirm`**（发起者是连接实例的）：写入那一版策略是 `user_confirms` 时，成因是 `other_writer`，或一次写入、解决请求在事项上记下过判定成立（事件格式 §5.8 `item.refreshed` 的 `target.other_writer`；记下之后不再放开），或按此刻的状态成立：`overwritten`、`reverted` 里有一条的写入者，或（撤回的是一次撤销、它此刻还撤着东西时，不论 `filled_gaps` 有没有条目）那次撤销的写入者，不是提议的发起者（`proposal.actor`）。确认这一版策略是 `user_confirms` 时，另在确认时按 5.3 的口径、按确认那一刻的状态判一次，所以打开之后，打开之前就开着的撤回、撤销事项同样受管。两条路都与发起者比，不与来确认的调用方比：被去掉的段都出自发起者自己时，谁有 scope 谁都能确认。
  - **`take_candidate`**（采纳的候选是撤销；或事项的目标是"存在"、采纳的修改候选让行越过别的主体的撤销重新存在）、**`take_previous`**（回到合并基会回掉的写入，即 `reverted_by_previous`）、**已标记事项的 `revoke`**：由连接实例做、`resolve` 这次操作的策略版本是 `user_confirms`、会去掉的段有一段的写入者不是它时，只接受用户会话。在 `resolve` 的事务里按此刻的状态判；详情里列出的是查看时的状态，只供参考。详情的 `user_session_only` 只列任何连接实例都做不了的：会去掉的段的写入者有两个及以上主体，或唯一的写入者不是连接实例。都出自同一个连接实例时，它自己能做，不列；别的连接实例看到的 `decisions` 不列它，调用报 `insufficient_scope`。所以 `user_session_only` 不随查看者变，每个凭证此刻能做什么看各自的 `decisions`。
  - **谁算别的主体**：同一个用户的另一个连接实例、连接器、用户会话、`system`，以及重新签发凭证、授权升级、导入之后的新连接实例都算；两个宿主共用一个令牌是同一个主体。经解决事项、确认写下的值，写入者是做这次处理的主体。schema 切换时常量 `backfill` 补出的段不属于任何主体，不让判定成立。
  - **不在其中的**：普通的 `update` / `correct` 改别人的值、按版本的回退、用普通写入填上别人的撤销留下的无值区间；先用普通写入改成自己的值、再在另一次请求里撤销；连接实例自己的隐私删除（只要 `saveslot.delete`，第 12 节）。这个键护的是不经用户就去掉别人的值这一步，不是别人的值一直留着。
- **例外二：slot 策略的 `user_session_only` 含 `{"type": "schema_change", "decision": "confirm"}`**（types 8.2；由用户会话用 `policy.set` 设；决定记录 `schema-change-confirm-by-user-session.md`）：这个 slot 里拿掉或改掉东西的结构改动：草稿里有一项改动 `destructive` 为真，或者删了任何一种表（基础表、派生表、外部只读表）或字段、改了字段类型、派生表的规则去掉了一个输出列（外部只读表改指向后少了字段也算），不论表写没写过，只由用户会话确认，不论谁提议。只是加东西的（给写过的表加可选字段、从 `auto_apply` 拿掉的类别）照旧交给调用方。它管的，连接实例 `confirm` 报 `insufficient_scope`（`required_scope: "user_session"`）；`reject` 谁都可以。在 `resolve` 的事务里按当时的策略判，所以设它之前已经开着的事项同样受管。事项详情与草稿回执的 `user_session_only` 对谁都列出 `confirm`，连接看到的 `decisions` 不含它。这一版只收这一项；按事项类型与处理方式限定别的种类不实现。它只在 Agent 碰不到用户会话凭证时成立：用户登录过的机器上有 shell 的 Agent（本机模式下就是命令行，服务器模式下 `saveslot login` 之后）、已登录浏览器里的 Agent，都能以用户身份确认。
- **读到的行是谁最近改的**：`query` 与 `history` 的 `as_of` 读到的基础表的行带 `changed_by`——它 `ver` 里那次操作的写入者，不是调用方自己时才给。看到别人刚改过要改的那一行，调用方先告诉用户、问过再写；内核不因此拒绝或改判写入（带着刚读到的 `ver` 写，按契约就是看过最新的再写）。

## 7. 数据标记

标记是结构化字段，不是文字（architecture §6）。类型见 types 第 3 节。

| 标记 | 含义 |
|---|---|
| `disputed` | 有未解决的冲突事项；给出的是按规则给出的生效值。带事项、冲突单元里的字段、区间 |
| `awaiting` | 有提议尚未生效；给出的是当前值 |
| `flagged` | 值已生效，只是被标记；算不算数由读方判断 |
| `corrected` | 该行被纠错过。状态类表上按段给：这一段里所读字段的值出自纠错写入（合并的段里任一段是即可） |
| `revoked` | 该行已撤销；只在 `include_revoked: true` 时出现 |
| `possibly_affected` | 本连接实例之前读过的这一行的版本后来受影响。按目标标：只标受影响的那一行（实体），状态类表上只标与值变化的业务时间相交的段；这次读取在这个目标上读到的值后来恢复则撤掉，别的目标不受影响（data-model「纠错影响查询」） |
| `partially_deleted` | 按时刻读（`history` 的 `as_of`、`query` 的后续页）、还原时，当时的部分数据已删除：出自被删除去掉的贡献的值不给。`history` 的 `changes` 里同名字段标在一条上，表示那一侧不给，或某一段 `valid` 有一端缺着（没有保留的话在那里写明这一天，只在仍待执行的删除碰到的行上判）；冲突事项详情的 `previous` 上的同名字段，表示合并基那一刻有值不给（`take_previous` 写回的是删除之后那个位置上的状态）；事项详情的 `effective`、`current`，以及 flagged 事项详情上的同名字段，表示那一侧（flagged 是 `matched_values`）有值不给。`as_of` 的行上它也表示这一段有一端不给（那一端的键缺着）；`as_of` 的结果上它表示有内容因此没给出，含没列出的段。已执行的删除抹掉的一段记录时间（data-model 03-deletion「删除执行时的版本表」）也用它：按时刻读到这一段时这一行不列出、结果带它；`changes` 里这一段两头（o、c）的条目带它；`changes` 与 `timeline` 的结果上它表示目标有这样一段与窗口相交（`timeline` 是目标有这样一段；`changes` 还包括窗口只盖住这一段的 c、而那项删除把这一行整个拿走、c 处没有条目的），那段时间不是没有变化，而是读不到 |
| `pending_deletion` | 这一行受一项仍在宽限期内的删除影响，给出它的事项；有几项时给最晚到期的那一项。说的是这一行现在的情况，按时刻读时也一样（判据见 data-model「删除 · 撤回与宽限期」的"受影响"；这段时间里它上面的事项不能处理、写入不能 `undo`） |
| `dangling_ref` | 这一行的某个 `ref` 字段指向的行 / 实体已撤销或已被隐私删除；引用方的值不变，只标出来。带字段与状态（`revoked` / `deleted`）。按记录时刻读时，目标在那一刻落在已执行的删除抹掉的一段里的，不算已撤销、不给这个标记，引用方那一行带 `partially_deleted` |
| `premise_changed` | 这一行当前的值所用到的前提（5.1）后来变了；值没有动，是否仍然成立由读方判断。**任何读取方**都看得到。带前提所在的行、声明的字段、声明时所见的版本、原因、使它变了的操作号、本行里由这条声明覆盖的字段、哪次写入声明的 |
| `computed_at_read` | 派生行是读时算出的（规则依赖"现在"，或读状态类表而不带业务时间限定）：值随读取时刻而定，这一行不带 `ver` |
| `stale` / `pending_extraction`（后续） | 大写入作业进行中 / 迁移切换时还没抽完 |

- **`disputed`、`awaiting` 与 `premise_changed` 只在读到的值会随之而变时才标**：请求了 `fields` 而其中不含事项涉及的字段（`premise_changed`：不含这条声明覆盖的字段）时，这一行不带这个标记。
- `possibly_affected` 的 `reason`：`correct`（你曾读到的值已被纠正）、`revoke`（所含的一条记录已被撤销）、`retroactive`（你读取的业务时间上的值后来被追溯修改）、`plan_changed`（你读过的未来安排已变更）。同一目标上有几个原因（几次读取、几次写入，或一次写入的过去与未来两部分）时只给一个，按 `revoke` > `correct` > `retroactive` > `plan_changed` 取。
- `premise_changed` 的 `reason`：上面四个同名同义，另有 `update`（前提被变更）、`deleted`（隐私删除改掉了前提的值）与 `schema_switched`（schema 切换删掉了所声明的字段）。一次写入在所声明的范围上同时有追溯与未来的部分时取 `retroactive`。
- `premise_changed` 与 `possibly_affected` 的区别：后者只给读过旧版本的那个连接实例，回答"你当时读到的对不对"，不在日志里；前者是这一行的状态，由显式声明得出、进日志，事件类表与无时间表上的 `update` 也会触发它。一行最多列 10 条，按 `since` 从新到旧（同一 `since` 的几条，后声明的在前），超出时另给总数。打标记、撤标记都不改这一行的 `ver`。
- 前提目标所在的表（或 slot）对读方不可见时，这条标记照样给，带 `hidden: true`：依赖行的值站在一个已经变了的前提上，对任何读得到这一行的人都要紧。它只带这一行自己的东西——本行里被覆盖的字段与 `since`；读方只知道这一行依据的某条记录变了以及从哪次操作起，不知道是哪张表、哪一行、哪些字段，也不知道怎么变的（不给原因）。它照常计入 10 条的截取与总数，`fields` 过滤照常。
- 派生行没有自己的标记，带 `input_marks`：只统计规则所依赖的字段上有标记的基础行（含 `premise_changed` 的计数）。规则不带时间限定读状态类表时，读到的是每个实体含求值时刻的那一段，标记的业务时间范围还要与那一段相交才计，与按那一刻读基础表时打不打这个标记相同。
- `sql` 的结果带同一形状的汇总（`marks_summary`），从这次查询读到的行版本集合算出。各项按行计，状态类表上按实体计、不按段：实体任何一段带某种标记就计一次，不看这次读到的是哪一段，也不随 `at` 变，所以可以多于按那一刻逐行读到的。

## 8. 不可信文本

**来自用户内容或调用方撰写、可能含指令的文本，在契约里标为类型 `UntrustedText`**（OpenAPI / JSON Schema 上加 `x-untrusted: true`）。字段值保持原样，不带任何标签；不可信边界由外化面的渲染器统一加（MCP 见 surfaces「不可信边界」），渲染器测试检查这些字段都被包住（architecture §6、§11）。

属于 `UntrustedText` 的：`text` 类型的值与取值示例；源数据原文、`file_ref` 的摘录、文件名与来源位置；`sql` 的整个 `rows`；待处理事项里的当前值 / 提议值 / 候选值与 `note`；`existing_keys` 与 `similar_keys` 里的键；报错里回显的用户输入；schema 里由调用方撰写的说明、别名（`aliases`）、展示名（`label`）与规则原文（附写入者与版本）；抽取工作项的 `instructions` 与写入原文。

**入口一侧**：`schema_draft` 收到的文档里，说明、别名或展示名含有外化面的边界标记（形如 `<untrusted-data-`、`</untrusted-data-`）时报 `validation_failed`（`untrusted_marker`）——那是调用方把读到的标签原样带了回来。其余写入不做这项检查：源数据原样存。

## 9. 内核补全的字段

| 字段 | 怎么来 | 调用方能否覆盖 |
|---|---|---|
| actor | 凭证 | 否 |
| slot | 由表推出 | 否（一次写入只涉及一个 slot） |
| 源数据 | 每段证据存为一条；没带就把请求本身存为 `api_call`（每个在事件里留下了东西的 op 一条，第 3 节） | — |
| 来源级别 | 按证据段的 `kind`；没带证据一律 `agent_inferred` | 可在段上声明（第 3 节） |
| 字面命中 | 写入时按字段 × 证据段判定并记下（data-model「来源级别」） | 否 |
| 记录时间 | 操作号与 `recorded_at`。记录时刻由内核保证单调：入口时刻早于日志末端的记录时刻时取日志末端，`warnings` 给 `clock_behind_log`（data-model「写日志」里的记录时刻） | 否 |
| `row_id` / `entity_id` | 新增、按来源键新增或按 `entity_key` 首次创建时生成，回执返回 | 否 |
| 按来源键的 op 的所见版本 | 这个字段的同步基线位置（5.1） | 否 |
| 生效起点 / 终点（状态类） | 第 5.2 节 | 可显式传 |
| `ver` / `item_ver` / `sv` | 兜底（第 2 节） | 应当带回 |
| 单位换算 | 同量纲换算到字段声明的单位，精度与舍入按编译后的定义 | — |

## 10. 各操作的规则

参数与结果的结构、每个操作的 JSON 例子见 types 第 4、5 节。

### `catalog`

- 三档：`list`（默认，slot 与表的清单，按表分页）、`table`（某几张表的字段、单位、精度、关系、规则原文、依赖、概况；`tables` 必填，1–10 张）、`schema`（某个 slot 的完整 schema 文档，附 slot 策略；`slot` 必填）。缺了必填的参数报 `invalid_argument`（`missing`）。
- **调用方是谁**：`list` 档带 `caller`：主体 ID、种类（用户会话或连接实例）、连接实例的名字（不可信文本）、scope、可见的 slot 范围（全部，或范围里现存且未冻结的 slot 的 ID 列表）。连接实例只持有令牌，写第一笔之前无从知道自己的主体 ID；拿到它就能传给 `activity` 的 `exclude_actor`。MCP 的 `slot_list` 不显示它。
- 只列可见范围内的 slot 与表；概况、取值示例、`list` 档的提示、关系只涉及可见的表。`slot` 参数指向不存在或不可见的 slot，报 `not_found`（`slot`）。
- **别名**：表与字段可带 `aliases`（schema 作者写的用户说法、旧称、口语叫法）。`list` 档带表的别名，`table` 档带表与每个字段的别名，`schema` 档是文档原样。别名是不可信文本（第 8 节），**不参与名字解析**：请求与受限 SQL 里只认名字，写了别名的请求照旧报 `unknown_table` / `unknown_field`；报错的 `nearest` 怎样借别名给出对的名字，见第 11 节。改别名的改动码是 `change_aliases`，归入自动生效类别 `description`。
- **展示名**：表与字段可带 `label`，按语言给、给人看的名字（[`03-data-model/07-schema-evolution.md`](03-data-model/07-schema-evolution.md)「展示名」）。`list` 档带表的展示名，`table` 档带表与每个字段的展示名，都是整个对象、有才给；`schema` 档是文档原样。展示名是不可信文本（第 8 节），**不参与名字解析，也不参与对词**：请求与受限 SQL 只认名字，`lookup`、提示与 `nearest` 都不读它。改它的改动码是 `change_labels`，归入类别 `description`。
- **slot 的说明**：slot 可带一句说明（schema 文档 slot 一级的 `description`，可选），写这个 slot 记什么、不记什么，让调用方在几个都能记同一类事的 slot 之间分得清。`list` 档每个 slot 带它，没有说明时不给这个键；`schema` 档在文档里带着它；`table` 档不带（它讲一张表）。它是不可信文本（第 8 节）。加、改、去掉它是 slot 一级的 `change_description`，与表的说明同归自动生效类别 `description`；新建 slot 时写的说明随 `create_slot` 生效，不单列一项。
- `table` 档的表定义带 `external_key`（声明了来源键时：键字段的名字）。
- `schema` 档返回的文档 ID 与 `base_version` 已填好，可以直接改了交给 `schema_draft`；原样交回是 `no_change`。文档由当前版本的编译后定义生成，派生规则的文本是提交时的原文（见 data-model「schema 文档格式」）。带 `draft`（草稿 ID）时返回切换到那份草稿之后整个 slot 的文档：由草稿编译后的定义生成，生成法同上（草稿列出的派生表取草稿里的规则文本，没列出的取当前生效的），不论草稿处于什么状态；`sv` 是这份草稿编译成的版本。文档的 `base_version` 是它成立的那个版本，交回时照常按它判断过时：
  - 待确认的草稿：slot 的当前版本（草稿开着时 slot 不会切换）。原样交回是提交一份同样的新草稿、取代它；改一处再交同理。
  - 已生效的草稿：它自己的版本。它仍是当前版本时原样交回是 `no_change`；slot 之后又切换过，交回报 `draft_outdated`。
  - 已被取代或被拒、从未生效的草稿：它提交时的 `base_version`。slot 之后切换过，交回报 `draft_outdated`；没有切换过（被拒之后），交回是提交一份同样的新草稿。

  读取照常记读取记录。草稿不存在、不属于参数里的 `slot`、或不可见，报 `not_found`（`draft`），三者逐字节相同。`schema` 档带不带 `draft`，都要 slot 的每张表在可见范围内才给，否则报与 slot 不存在相同的 `not_found`（`slot`）：第一版不给"只含可见表"的文档，派生规则的文本会带出它读的表名（data-model「可见范围」）。按表点名了当前全部表的调用方读草稿的文档，会看到草稿新加的表（它还没有 ID，无从点名）：这是有意的。`schema_draft` 的回执截掉了文档全文时，就用它重读（回执里的文档是提交的原文回填 ID，只列草稿改到的表；这里是整份）。文档不能分页；超出外化面的结果预算时报 `too_large`（`result_budget`），不截断。（这是读操作，什么都没落账；已经落账的操作不用这个错误，见 surfaces 第 3 节。）
- 概况：行数、业务时间范围；每个字段的取值示例第一版不给（04-contract-types.md 第 0.2 节）。`table` 档每张表都带 `profile`（行数、业务时间范围与规模提示），只数调用方可见范围内的表；读时计算的派生表不带：它没有落表的行可数，现算一遍规则也不是目录该做的事。行数数的是表里现有的行：事件类与无时间表数未撤销的行，状态类表数区间段（相邻且全部字段同值的段先合并，物理上怎么切不改变结果，与 `query` 的 `total` 同口径），派生表数它自己的行。业务时间范围：事件类表的 `from` 与 `to` 是时间字段的最早值与最晚值，两端都含（只算未撤销的行）；状态类表的 `from` 是最早的区间起点，`to` 是最晚的 `valid_to`，不含（与契约里所有 `valid_to` 同一约定），有一直延续的段时不给 `to`；无时间表、派生表与空表不给。读时由当前数据现算，不进事件。slot 有迁移在进行时，`list` 档带 `migration`；这期间涉及这个 slot 的调用在 `notices` 里给 `migration_progress`（目标版本与进度；这条提示 `@later`）。
- **`list` 档的提示**：`list` 档每个 slot 带 `hints`，从它的数据算出：用户说的词是行里的值（一个类别、一个收款方、一个地点），说明与别名都没写到它时，也能把调用方带到对的 slot。它不写进库，也不进事件。它是不可信文本（第 8 节）：任何能写的连接实例都能把值写进行里。
  - **数哪些行**：只数这个 slot 在可见范围内的基础表（事件类、状态类、无时间表）；派生表与外部只读表不数。每张表取最近的 1,000 行，只取未撤销的：事件类表按发生时间倒序、无时间表按最近改动倒序，同一时间按行 ID 升序（同 `query` 的默认排序）；状态类表取此刻有效的段（`date` 粒度的表取今天，按 slot 时区），按实体 ID 升序取前 1,000 段。取值只从这些行里读：50 万行的表与 1,000 行的表读的行数相同；`latest` 按整张表算，`rows_about` 每张表至多数到舒适线再多一行（见下）。
  - **计入的字段**：每张表按 schema 中的次序看前 6 个 `enum` 与 `text` 字段。`enum` 字段都计入；`text` 字段在这些行里至少有 10 个非空的值、不同的值至多 50 个、且不多于非空值个数的三分之一，才计入。值先做 NFC，去掉首尾空白后为空的算空值；这几个数按全部值数，长于 40 个字符的值只是不显示、`lookup` 不拿来对词。收款方、地点、类别这样的字段会计入，备注、原话这类很少重复的不会，不用谁去标记；数是固定的，同样的行得同样的提示。
  - **`common`**：计入字段的取值按出现次数降序（同一个值出现在几个字段或几张表里，次数相加），次数相同时在上面的次序里最近出现的在前，再按码点升序，取前 8 个。没有计入的字段时不给。
  - **`latest`**：可见基础表里不晚于今天的最晚业务时间（事件类表的发生时间字段；状态类表段的起点），按 slot 时区取日期；日期在今天之后的行（计划、预算）不算。无时间表不参与；没有这样的行时不给。
  - **`rows_about`**：可见基础表的行数之和的数量级：不到 10 写 `<10`，否则写不超过它的那个 10 的幂：`10+`、`100+`、`1k+`、`10k+`、`100k+`；`100k+` 是最高一档，十万及以上都写它。每张表与 `profile.rows` 同口径，但只数到舒适线（architecture「容量边界与实测数值」的 `comfortable_rows`，现为 100,000）再多一行就停：过了舒适线的表按 `100k+` 计，多大都一样，数它也不比数一张在线上的表更费事。`table` 档与 `include_profiles` 的 `profile.rows` 照旧数全表。
  - 可见基础表一行都没有的 slot 不给 `hints`。
  - **上限**：一页的提示合计至多 6,000 个字符，按 `common` 各值 NFC 后的码点数计。按本页 slot 的次序逐个加，下一个 slot 的提示放不下时，它和本页之后的 slot 都不给 `hints`。`hints_omitted` 写出本页有几个 slot 没给：这样放不下的，加上这次还有表没算出的（「一次至多重算 16 张表」一条）。一个 slot 的表分在几页时，提示按它的全部可见基础表算，只在它出现的第一页给。
  - **范围**：只数凭证可见范围内的表（第 12 节）；范围外的表的值、行数与日期不计入，也不改变次序。
  - **何时重算**：每张表算出的提示留在服务进程里，直到这张表所在的 slot 下一次被写入（含恢复与导入），或在 slot 的时区里换了一天，或这张表是 `instant` 粒度的状态类表、它有一段在算出之后开始或结束了（此刻有效的段变了，虽然没有写入），下一次调用才重算；所以提示反映的是各表在它的 slot 最近一次写入时的样子，`instant` 粒度的状态类表是此刻的样子。同一 slot 的别的表被写入，这张表也重算；别的 slot 被写入，不重算。留着的结果不分凭证，给出时照常按可见范围过滤（「范围」一条）。留着的结果按估算的大小设了上限，整个进程一份、每个租户一份；为腾出地方丢掉的表与没留过一样，下一次调用时重算，`list` 调用里计入那 16 张（下一条）。
  - **一次至多重算 16 张表**：一次 `list` 调用至多重算 16 张表（没有留着的结果或已过期的表；数的是表，不是 slot）。按本页 slot 的次序逐个算；用完后，还有表没算出的 slot 这次不给 `hints`，计入 `hints_omitted`，已算出的表照样留着，之后的调用接着算剩下的；各表都有留着结果的 slot 照常给。按表数而不按时间，所以同样留着的状态得同样的结果。`lookup` 不受这个限制：它要全部取值才能对词，照旧把要用的表都算出。
  - **读取记录**与不带提示时一样，用留着的结果与重算时都是：提示不带行版本，不参与 `ver` 的兜底。
  - 同一条规则也给 `lookup` 对词用，用的是同样留着的结果：它拿计入字段在同样这些行里的全部不同取值，不只这里显示的 8 个（`lookup` 一条）。
  - 不进 `instructions`，不进任何工具描述（surfaces 第 9 节「slot 清单」第 2 条）。
- **`list` 档带概况**：给 `include_profiles: true` 时，`list` 档本页的每张表也带 `profile`，与 `table` 档同一口径、同一可见范围（行数、业务时间范围与规模提示；外部只读表与读时计算的派生表不带），一次调用取回各 slot 的表与行数，不必逐个 slot 再调 `table` 档；读取记录与不带时一样。不给时 `list` 档的答复不变。
- **`list` 档带计数**：给 `counts: true` 时，每个 slot 带 `counts`，即它的行数与待处理的待确认项数（04-contract-types.md 4.2）。它们覆盖这个 slot 的全部可见表，不只是本页的表：一个 slot 的表分在几页时，每页带的计数相同。读取记录与不带时一样。不给时 `list` 档的答复不变。
- **规模提示**：`table` 档的概况在行数过界时带 `scale`：超过舒适线（`comfortable_rows`）、不超过实测线（`tested_rows`）是 `large`，超过实测线是 `beyond_tested`；两条线的数值随内核版本发布（architecture「容量边界与实测数值」）。按这张表当前的 `profile.rows` 读时算出，不进事件，不是数据标记；不超过舒适线时不带。`list` 档只在 `include_profiles` 时带（见上一条）。

### `query`

- **逐行读**：返回的 `ver` 可用于写入，也作兜底。读取自动记入 read_log（data-model「读取记录」）。
- `where` 的运算符对各类型的适用范围见 types 4.3；用在不适用的类型上报 `invalid_argument`（`operator_type`）。`quantity` 的比较值带单位，同量纲换算后比较。
  - **比较值按写入的同一套规则读**（第 1 节「值的编码」），不合格的报 `invalid_argument`（`malformed`，`param` 指到那个值）。`text` 的比较值先做 NFC 再比，`contains` 同样。`decimal`、`integer`、`quantity` 按精确值比较，不按字段的精度舍入（舍入会让比较值越过已存的值）。
  - **基础表的 `enum` 字段**，比较值也可以是该字段在更早的 schema 版本里有过的值：schema 变更去掉一个值之后，先前写入的行上仍可能是它（后来的写入被撤销，行就又回到它），按它能查到这些行。不看有没有行是这个值：没有就查不到行。任何版本里都没有过的值照上面拒绝，并附 `allowed_values`，即字段现在有的值。写入只收现在有的值。
  - `zoned_datetime` 按时刻比较。拿日期去比报 `invalid_argument`（`malformed`），`example` 给出时刻的写法；按日比较要用内部日期列，留待它实现。这是有意与同值判据（时刻与时区都相同）不同：排序类运算符只能按时刻比，`=` 若与 `<=` 加 `>=` 不一致会更糟。比较值没带偏移与时区时按 slot 时区读，`warnings` 给 `timezone_assumed`。比较值落在时钟跳过或重复的本地时刻时，同样给 `local_time_shifted` / `local_time_ambiguous`，`param` 指向那个比较值。
  - 报错里回显调用方写的名字（`name`、`param` 里的各段）各截到 200 个字符。
  - `!=` 的结果含该字段为空的行（空与任何值都不相等）；`<`、`<=`、`>`、`>=` 不含空。
- 默认只返回未撤销的行；`include_revoked: true` 时已撤销的行带 `marks.revoked`。状态类表上撤销是无值区间，没有"已撤销的行"，`include_revoked` 不多给任何东西。
- **只读一行或一个实体**（`row` 或 `entity`，04-contract-types.md 4.3）：只读那一行或那个实体，与 `where` 等条件同时成立。两个都给报 `invalid_argument`（`mutually_exclusive`），先于表的种类判断；状态类表给 `row` 报 `invalid_argument`（`malformed`，`param: "row"`），事件类表或无时间表给 `entity` 报 `invalid_argument`（`not_state_table`，`param: "entity"`），同 `history`；派生表给哪一个都报 `invalid_argument`（`derived_table`），外部只读表报 `invalid_argument`（`linked_table`），在向提供方取数之前判断。ID 写法不对报 `invalid_argument`（`malformed`）；写法对但不存在、在别的表、已撤销（没给 `include_revoked`）时返回空的 `rows`，不报错。
- 默认排序：事件类表按发生时间倒序，同一时间按行 ID 升序；状态类表按实体 ID 升序、再按 `valid_from` 升序；无时间表按最近改动倒序，同一次改动按行 ID 升序；派生表按分组键升序。一项删除执行时碰到的行或实体，`ver` 至少是那项删除的确认（data-model 03-deletion「删除执行时的版本表」），所以执行之后它在无时间表的这个次序里、在 `existing_keys` 与 `similar_keys` 按最近写入的次序里都排到前面。给了 `order` 时先按它，再按这组默认的键。空值在升序、降序里都排在最后；文本按码点比较。`cursor` 以这组键为准：下一页从上一页最后一行的键之后开始。
- `total` 数的是返回的行，即合并（`coalesce`）之后的段；一个实体的几段可以分在两页。
- 状态类表一段一行；`ver` 按实体给，同一实体的各段相同。时间参数见第 4 节。
- 行上可能带 `premise_changed`（第 7 节）。`detail` 见第 13 节。

### `sql`

- 单条 SELECT；表与字段用名字；白名单（语句、节点、函数、运算符、聚合）、解析与防线见 data-model「[受限 SQL](03-data-model/11-restricted-sql.md)」。
- **可以引用可见范围内多个 slot 的表**：`sql` 只读，不涉及版本归属与原子性；结果的 `sv` 按 slot 分别给出。派生规则与 `ref` 字段不跨 slot，这一条不变。引用了不存在或不可见的表，报 `sql_rejected`（`unknown_name`）；`marks_summary` 只统计可见的行。
- 结果是列定义加行数组；`quantity` 列的单位在列定义里，单元格是十进制字符串。位置参数是标量；带单位的量按该列声明的单位传十进制字符串。
- `max_rows` 是每页行数（默认 100，上限 1,000），`cursor` 翻下一页。
- 结果不带 `ver`、不自动加行 ID，不算逐行读、不能作兜底；带 `marks_summary`。整个 `rows` 是不可信文本。
- 超时报 `sql_timeout`。时限只在 PostgreSQL（服务器模式）上强制；本机模式（PGlite）不强制超时。

### 读外部只读表

外部只读表（data-model「对象」）的行不在日志里，读的时候向提供方现取（architecture「外部只读表的提供方」）。`query`、`sql` 与 `catalog` 读它；`history` 指向它报 `invalid_argument`（`linked_table`）：它没有历史，以后也不会有；它也没有事项与源数据，`pending`、`sources` 里不会出现它。

- **一次调用里每张表只取一次，不翻页**：同一张外部只读表在一次 `query` 或 `sql` 里只向提供方要一次，所有引用它的地方用同一批行；几处引用的业务时间条件不同时要它们的并集，每处只留自己范围里的行。结果不给 `next_position` / `next_cursor`。`query` 取回并按 `where` 筛过的行多于 `limit` 时给前 `limit` 行，`total` 是筛过的全部行数。
- **上限**：每张表一次最多 5,000 行、8 MiB；一条 `sql` 里所有外部只读表合计最多 20,000 行、16 MiB（初值，open-questions「接口的数值与细则」）。超出报 `too_large`（`linked`），附 `table` 与上限，不给半截结果；缩小业务时间范围再读。提供方说它截在所给的行数或字节数上（`truncated`；内核要的行数比上限多一行），也按超出报：截过的应答不当完整结果给出去。
- **业务时间范围下推给提供方**：事件类的外部只读表，`query` 的 `valid_during`（`valid_at` 照事件类表报 `event_table_valid_at`，第 4 节）与 `sql` 里紧跟表名的 `FOR VALID_TIME FROM <起> TO <止>`（data-model「受限 SQL」）就是向提供方要的范围；`where` 里的条件在取回之后再筛。没给时取缺省窗口：截到求值时刻 `at`（不传时取调用上下文给的「现在」，`query`、`sql` 都是这样）为止的最近 30 天（720 小时），提供方给了更短的缺省读取窗口（整小时数）时取它。时间字段是日期的表，缺省窗口按 slot 时区的日历日取：含今天在内的天数为小时数除以 24、向上取整，从其中第一天的零点到明天的零点（720 小时即含今天在内的 30 天）；向提供方要的范围与取回后留下的行用同一对端点。结果的 `linked` 写明每张表用了什么范围、是不是缺省窗口。无时间类的外部只读表不传范围，只受上限约束。
- **行**：带 `marks.linked`，不带 `ver`：没有出处、没有历史版本，两次读之间可能不同，不能用来写入，也不作 `ver` 兜底。`detail: "detailed"` 报 `not_in_this_version`。值按编译结果里字段的类型读（第 1 节「值的编码」）；提供方给回的行与类型对不上，是提供方的缺陷，报 `internal`。
- **被提供方过滤的部分**：提供方按数据源条款给这个调用方过滤掉的业务时间段，在结果 `linked` 的 `filtered` 里写明范围、扣下的字段（按这张表自己的字段名；提供方写的别的名字丢掉）与原因（外来文字，至多 512 个码点），不给被过滤的值。
- **读的时候结构版本给不了、`target` 已经没有了**：分别报 `invalid_argument` 的 `linked_structure_changed` 与 `linked_target_not_found`，附 `table`，不可重试，见 architecture「外部只读表的提供方」。提供方取不到、太旧、没有配置时报 `unavailable` 的三种原因。
- **取数在读事务之外**：取数是网络调用，不进读事务（放进读事务会让它占着这个租户至多三条连接里的一条，等网络，architecture §7「连接」）。先读编译结果，再取数，最后在读事务里计算；计算时 slot 的 schema 版本或这张表的定义已经变了（被删、改了指向），这次调用报 `handle_expired`（`definition_changed`），照原请求重读即可、不用改请求，不拿旧定义去配新取回的行。
- **读取记录**：照常记一条：表 ID 与 `sv`、业务时间范围、取回的行数；不记 `target`（它在编译结果里，又可能含用户选的筛选值），也不记行版本（它没有）。
- **从外部只读表算出的派生表**：派生规则可以读外部只读表，这样的规则是 `time_dependency: "now"`（data-model「派生规则」），读时计算、不存任何东西，行带 `computed_at_read`。读它（`query`，或 `sql` 经由它）时，与直接读一样在事务外把外部只读表取回来，再按规则算；规则自己的 `WHERE` 在取回之后算。**这一版规则不向提供方下推任何条件**，连规则自己写的时间条件也不下推，也不用缺省窗口（缺省窗口会悄悄改掉「全部时间的合计」这类值的意思）：向提供方要整张表，受上面的上限约束；结果的 `linked` 给这张表标 `whole: true`（同一条 `sql` 里另有不写时间子句的直接引用时，另带 `default_window_hours`，说那处引用只留缺省窗口）。所以读密集的表的规则很容易碰到上限，报 `too_large`（`linked`），附 `derived` 写明是哪张派生表；出路是直接读那张外部只读表并给时间范围（`valid_during`，或 `FOR VALID_TIME FROM … TO …`）。把规则自己的时间条件下推留到以后的版本。不翻页；取数之后定义变了报 `handle_expired`（`definition_changed`）。一条 `sql` 里同一张外部只读表既被规则读、又被直接读时，整张取一次，没写时间子句的直接引用仍只留它的缺省窗口。
- **`catalog`**：标出 `kind: "linked"` 与提供方。`table` 档里，行数与最早、最晚的业务时间这类要现取的信息，一次 `catalog` 在读事务之后对每个提供方批量问一次（提供方可以用短时间的缓存回答），写在 `link.facts` 里，时刻是 UTC；它们是提示，不是数据。等提供方照接口的时间上限（5 秒），没配置、取不到、超时、太旧或提供方的缺陷（密钥被拒、应答不合形状、抛错）都标 `{unavailable: true}`，`catalog` 照常回答、不报错，也不被提供方拖住；后三种照读时那样在服务日志记一行，带 `linked_problem`。`list` 档不给。

### `lookup`

**这一版不提供**：等对上用户说法的办法更强了再放出来。HTTP 的 `POST /v1/lookup` 答 501 `not_in_this_version`（`reason: "operation"`），MCP 不给任何凭证列出 `record_lookup`，命令行没有 `saveslot record lookup`。下面是写好的这个操作，留着等放出来时用；`catalog` 在 `list` 一级的提示照常给。

调用方用用户的说法说要什么，服务器对上一张表、写成受限 SQL、经 `sql` 执行，一次给出答案。服务器上不跑模型：对词是确定性的，同样的数据与参数得同样的结果。类型见 contract-types 4.10。

- **对词用四样**：slot、表、字段的名字；表与字段的别名（`aliases`）；`enum` 字段的取值；计入的 `text` 字段在最近的行里的取值（与 `catalog` 的「`list` 档的提示」同一条规则：同样的表、同样的行、同样的字段，这里用全部不同取值，长于 40 个字符的不用）。不对说明做文字匹配；除了取这些取值，对词不读行。这是别名第一次参与把话对到表上；请求与受限 SQL 里的名字解析仍只认名字（`catalog` 一条）。
  - 规范化：NFKC 与 Unicode 简单大小写折叠，即 `keymatch@1` 折叠的 ①② 两步（data-model「相近的键」），Unicode 版本随它固定，不用运行时自带的规范化与转小写。`about` 按非字母数字切成词；汉字、假名、谚文连成的一段按子串比（任一方包含另一方即对上），只有一个字的段也一样：它对上所有含这个字的名字与取值，多半落进 `ambiguous`；要不要给子串比设最短长度由评测看。名字按下划线切开。英文词去掉末尾的 `s` 后再比一次。不做别的词形变化，不做同义词。
  - 每个词在每张可见的表上找它对得上的：表名、表的别名、所属 slot 名（`slot`、`table`、`table_alias`）；字段名、字段的别名（`field`、`field_alias`）；`enum` 字段的取值（`enum_value`）；计入的 `text` 字段的取值（`text_value`）。对上的字段是"问的字段"。对上的取值在答的那张表上加条件，`enum` 取值与计入的 `text` 取值一视同仁，每个词至多给一个：一个词只对上这张表一个字段的取值时，条件是这个字段取这些值（几个就是 `IN`）；一个词对上了这张表两个以上字段的取值，或者也对上了这张表的表名或别名，就不给条件（它照样计分、照样让表够格）。一个 `text` 取值盖住 `about` 里相连的几个词时，这几个词都算对上了它，其中有一个词不给条件，这个取值就不给条件。不同的词对上同一字段的取值并进同一个 `IN`；对上不同字段的各是一个条件，同时成立。
  - `text` 字段的取值要整个出现在 `about` 里才算对上：按上面的规范化切成词后，取值的各个词在 `about` 里依次相连；汉字、假名、谚文连成的一段，取值是 `about` 里那一段的子串。不反过来比（`about` 里的词只是某个取值的一部分不算），只有一个字符的取值不用：免得一个字对上一串收款方。`matched` 里它的 `term` 是 `about` 里被盖住的那一段。
  - 每张表按对上的词得分，一个词在一张表上只计一次，按它在这张表上对上的最好的一样计。一个 `text` 取值不论盖住几个词，整体只计一次：这几个词里另对上了这张表的表名、表的别名或 `enum` 取值的，那个词按那一样计，不再分给 `text` 取值；其余的词分给对上它们的 `text` 取值，盖住的词多的取值先分，一样多的按字段名、再按取值升序，每个词只归一个取值；分到至少一个词的取值计一次，词全被先分的取值占去的不计（被更长的取值包含的取值就是这样）。这样一个几个词的收款方不会只因词多压过表名。各类的权重不在规格里，写在实现与固定用例中，由评测调整。判据只有两条：只在至少一个词对上了表名、表的别名、`enum` 取值或计入的 `text` 取值的表里比（只对上 slot 名或字段名的表不够格）；够格的表里得分最高的只有一张才答，否则不猜。
  - `about` 写成 `slot.table`（或在可见范围内不重名时的表名）时不对词，直接用这张表；不存在或不可见报 `unknown_table`，`nearest` 照第 11 节。
  - 只看可见范围内的 slot、表、字段与取值；`matched`、候选、`closest`、`slots` 里都不出现范围外的名字。
- **`period` 的写法**（英文，大小写不论，前后空白不论）：`today`、`yesterday`；`this week`、`this month`、`this year`；`last week`、`last month`、`last year`（上一个完整的日历周、月、年）；`last N days`、`last N weeks`、`last N months`（N 为 1–366，到今天为止、含今天：`last 7 days` 是今天和之前的 6 天，`last N weeks` 是 7N 天；`last N months` 从今天往前推 N 个月的同一天的次日起，那个月没有这一天时取它的月末：`last 1 months` 在 12-17 是 11-18 到 12-17，在 03-31 是 03-01 到 03-31）；`YYYY`、`YYYY-MM`、`YYYY-MM-DD`；`YYYY-MM-DD..YYYY-MM-DD`（两端都含，前者不晚于后者）。"今天"按这张表所属 slot 的时区取入口时刻的日期，一周从周一开始。结果的 `period` 给出换算后的两个日期与时区。写法不对报 `invalid_argument`（`malformed`，`param: "period"`），`allowed_values` 列出全部写法，`example` 是一个完整的请求；这在对词之前查，`about` 落成 `ambiguous`、`no_match` 时照样报。
- **答案**：对上一张表后写出至多四条受限 SQL（汇总；给了 `group_by` 时的分组；`rows` 不为 0 时的最近几行；给了 `period`、时段内一条也没有时取 `latest` 的那条），在同一个只读事务里经 `sql` 的同一条路径执行：可见范围、白名单、改写、`marks_summary` 都照 `sql`。跑了的每条都原样放在 `queries` 里（`summary`、`groups`、`rows`、`latest`），交给 `sql` 得到同样的结果。
  - 时限照 `sql`，按每条语句算，不是整次调用一个时限：一次 `lookup` 至多用到 `sql` 时限的四倍。哪条超时就报 `sql_timeout`，整次调用不给结果。
  - 时段落在哪：事件类表落在发生时间字段上，`date` 字段按日期比，`zoned_datetime` 字段按时段两端在 slot 时区下的时刻比（`[from 的 00:00, to 的次日 00:00)`，时刻由服务器算好作参数）；状态类表取与时段重叠的段（`FOR VALID_TIME FROM … TO …`）；无时间表与派生表不用时段，`period.applied` 为 `false`，`warnings` 给 `period_not_applied`。
  - 汇总：事件类表给时段内的条数，以及"问的字段"的合计、平均、最小、最大；没有对上字段时取全部 `integer`、`decimal`、`quantity` 字段，按 schema 中的次序至多 6 个。对上的字段不是这三种类型时只给条数。状态类表给段数：不给 `period` 时是今天有效的段，给了是与时段重叠的段；不给逐字段的汇总。无时间表、派生表给行数。
  - 分组：`group_by` 只用在事件类表上，按发生时间字段在 slot 时区下的日、周（周一为始）、月、年分组，每组一行与汇总同样的数。发生时间字段是 `zoned_datetime` 时按日取值要 `saveslot_date`，这一版没有：只给汇总，`warnings` 给 `group_by_unavailable`。别的表上给了 `group_by` 同样只给汇总并带这条提醒。超过 1,000 组时，只给按日期升序的前 1,000 组，并给出 `groups_truncated: true`。汇总仍覆盖整个查询范围。
  - 行：表的全部字段，按 schema 中的次序；事件类表按发生时间倒序，状态类表按 `valid_from` 倒序，无时间表按行 ID 倒序（即创建的先后，行 ID 是 UUIDv7），派生表按分组键升序（不分组的派生表至多一行）；同一键再按行 ID 或实体 ID 升序。至多 `rows` 行。外部只读表的行没有 ID：有发生时间字段的按它倒序，同一时间的几行次序不定；没有的按第一个字段（schema 中的次序）升序，相同的几行次序同样不定。提供方给的次序不保留：受限 SQL 里没有表示这个次序的列，语句写不出它。这是开头"同样的数据与参数得同样的结果"唯一的例外，只关乎这几行的先后与 `rows` 截在哪里，汇总不受影响。无时间表的这个次序与 `query` 的默认次序不同：`query` 按最近改动倒序，改过的旧行排到前面；受限 SQL 没有改动时刻这一列，`lookup` 的语句要能原样交给 `sql`，所以按创建的先后。
  - 给了 `period`、时段内一条也没有、表里另有记录时，`latest` 给最近一条的发生时间（事件类表）或最晚一段的 `valid_from`（状态类表），不带值。它由第四条语句取得：条件同汇总，去掉时段，放在 `queries.latest`。
- **`ambiguous`**：至少一个词对上了表名、表的别名、`enum` 取值或计入的 `text` 取值，但这样的表里得分最高的不止一张。不答，`candidates` 列出并列的表（按全称升序，超过 5 张时只列前 5 张），各带说明与对上的词。两张同名的表对上同一个词也在这里，不猜。
- **`no_match`**：没有一张表有词对上表名、表的别名、`enum` 取值或计入的 `text` 取值。`closest` 列出只对上了 slot 名或字段名的表，按得分取至多 3 张（同分按全称升序）；一张都没有时为空，改给 `slots`：可见的 slot（至多 10 个，按名字升序）、各自的说明与表名，超出的计数在 `slots_omitted`。
- **外部只读表**照 `sql` 读（「读外部只读表」）：对词用它在 schema 里的名字、别名与 `enum` 取值，同别的表；不取 `text` 取值（提示不数外部只读表，派生表也一样）。给了 `period` 时，各条语句在表名后写 `FOR VALID_TIME FROM … TO …`，把时段下推给提供方；不给时取缺省窗口，不是"全部"：结果的 `linked` 照 `sql` 写明取了哪一段、是不是缺省窗口。不给 `latest`（要向提供方另要时段之外的行）。上限照 `sql`，超出报 `too_large`（`linked`），缩小 `period` 再问。从外部只读表算出的派生表也照 `sql`（上面「从外部只读表算出的派生表」）：规则读的外部只读表整张取回再算，与答的那张表本身是不是外部只读表无关。
- 报错（`ambiguous`、`no_match` 不是报错）：
  - 参数本身不合格：`about` 为空或超过 200 个字符、`period` 写法不对、`group_by` 取值不对、`rows` 越界，都是 `invalid_argument`（`malformed`，带 `param` 与 `example`）。参数在对词之前查完。
  - `about` 写成 `slot.table`，而这张表不存在或不可见：`unknown_table`（上面）。
  - 执行时照 `sql`：`sql_timeout`；读外部只读表（直接读，或经由从它算出的派生表）时 `sql` 会报的照样报，包括超出上限的 `too_large`（`linked`）与取数之后定义变了的 `handle_expired`（`definition_changed`）；调用上下文的可见范围带到字段一级时报内部错误，与 `sql` 相同（02-architecture「`ops` 的调用上下文」的 `visibility`：这一版服务层不这样传）。
  - MCP 上结果超出预算照外化面的规定。
- 读取记录照 `sql`：每条执行的语句按 `sql` 的规则记（data-model「读取记录里记什么形状」），`about` 原文与对词的过程不记。业务时间条件照常另记。对词取 `text` 取值时读的行不另记，与 `catalog` 的提示同一口径：不带行版本，不参与 `ver` 的兜底。`ambiguous`、`no_match` 不跑语句；`ambiguous` 的候选可能带着对上的 `text` 取值，它们出自行，所以 `ambiguous` 记一条 `catalog` 读取（操作记作 `catalog`，只记候选表与其 slot 的不透明 ID，data-model 同一节）；`no_match` 不记：没有词对上取值，列出的表名与说明是 schema 里的东西。
- 不改任何东西，不产生事件。

### `history`

四种模式，参数按模式区分（MCP 的 `inputSchema` 怎么写见 surfaces 第 2 节）；模式与参数配错报 `invalid_argument`（`mode_mismatch`），`example` 给该模式完整的示例。

| `mode` | 回答什么 |
|---|---|
| `timeline`（默认） | 一行 / 实体的每次操作：谁、什么时候、什么意图、每个字段的结果与前后值、来源（值来源与操作来源分开）；读过各版本的读取。返回当前 `ver`，算逐行读 |
| `as_of` | 目标在某个记录时刻的样子；`ver` 是历史版本。行上只带当时的 `corrected` 与 `revoked`：事项标记（`disputed`、`awaiting`）与 `premise_changed` 说的是现在的状态（前提声明的状态不按时刻留存），不给；同一个理由，`detail: "detailed"` 的行上不给 `premises`，其余明细按那个记录时刻给 |
| `changes` | 两个记录时刻之间的变化；可以不给目标，返回整张表的变化 |
| `composition`（后续） | 派生行由哪些基础行构成 |

- 四种模式都按 `limit` / `cursor` 分页。
- `timeline` 列出这一行 / 实体上的全部操作，含没有生效的（候选、待确认）与由 `resolve`、删除、撤回触发的；条目的 `via` 说明来由。内容已按删除移除的字段带 `removed: true`，它的 `result` 是 `removed`（不是 `dropped`：`dropped` 是删除重放后不再是贡献、内容还在的项）。删除在移除一项原来的内容时又重新给出了它的内容的（例如一次撤回写回的值，经由被删的写入取自更早的写入），这一项没有被移除：结果、值与区间都是最近一次给出的那份。区间撤销的内容是它的区间：区间已被移除的，这一项也是 `removed`，不给 `valid`。关于记录是否存在的项（`"*"`）带 `exists`：撤销为 `false`；让记录重新存在的（撤回一次撤销，或在已撤销的行上采用候选）为 `true`。它与 `result` 一样说的是这一项现在是什么：删除重放可能把让记录重新存在的一项改判成撤销，也可能反过来，`exists` 随之改变，撤回那次删除后复原；`changes` 给的仍是那次操作当时的变化，所以这样的删除之后两者可以不同。单看 `intent` 分不出这两种，因为撤回记的是被撤回那次写入的意图。schema 切换时常量 `backfill` 补出的值也是一条：`intent` 是 `schema_switch`，`via` 是 `{schema: {sv}}`，`actor` 是 `system`，没有源数据；它不改行的 `ver`，所以当前 `ver` 里的操作号可以比这一条早。回退写回的字段可能带 `no_value` 或 `uncovered`（含义见 5.4）。声明了前提的写入带 `premises`（目标、字段、所见版本、现在是否已变）；重申与清除也各是一条，清除的 `premises` 是空数组；同一请求里对同一行的几个 op 各是一条，按 op 下标从后往前。已不再作数的声明（被同一目标上更晚的声明取代，或被清除）给 `ended`，不带原因与 `since`。后面的页停在第一页的操作号上，但前提的状态是现在的，`since` 可以大于那个操作号。前提目标所在的表对读方不可见时，那一条只给 `hidden: true`、现在是否已变与 `since`，不给目标、字段、所见版本与原因：这是有意的例外，读方知道这次写入依据的某条记录变了以及从哪次操作起，不知道是什么、怎么变的。
- `as_of` 接受操作号、时刻、`{read}`（任何连接实例的一次读取）或 `{task}`（**限本连接实例**的该任务，默认取它对这个目标的最后一次读取，`other_reads` 列出其余几次；`as_of` 自己的读取读到的是历史版本，不算在内）；后两种按那次读取所见状态的位置还原，那次读取读的是同一张表时另沿用它的业务时间条件，别的表的读取只取位置。早于第一条操作的时刻给 `seq: 0`、不带 `recorded_at`，结果为空。结果标明当时的 `sv`，值按它解释；早于这个 slot 第一次生效的位置，`sv` 取它的第一版（表名、字段名也按它）。`{read}` 指向一次不可见范围内的读取时报 `not_found`（`read`）；`{task}` 下没有读过这个目标报 `not_found`（`read`，`param` 为 `as_of/task`）。
- **`as_of` 与后来删掉的表**（data-model「返回契约」「可见范围」）：表还在的，名字照各处的认法（现在的名字，再是以前的名字），与读哪个时刻无关。后来删掉的表按覆盖那个位置的版本认：那一版里它叫这个名字，就按那一版的定义读，`sv` 是那一版的，`entity_key` 的字段名也按那一版；是否可见按表 ID 判。删表那次操作已经是没有这张表的版本，所以读得到它的位置都早于那次操作。
  - 一个名字既指后来删掉的表、又指还在的表时，带 `row` / `entity` 的由 ID 分清（一个 ID 只在一张表里）；带 `entity_key` 的取那时叫这个名字的、后来删掉的那张，那张里没有这个键就是 `not_found`，不到另一张里去找。不带 slot 的名字用 `entity_key` 时在几个 slot 里都有着落的，报 `ambiguous_table`。
  - `timeline` 与 `changes` 按当前版本给出，当前版本没有这张表，仍报 `unknown_table`；删表之后的 `as_of` 也是。这时带 `dropped: {seq}`：`seq` 是删掉它的那次操作，`as_of` 取比它小的操作号就能读。只在给的名字是那张表被删时的名字、并且调用方的范围有那张表时给；同名的表删过几张，给最近的一次。看不到那张表的调用方，得到的回答与名字从未有过时一样。`nearest` 里不出现删掉的表。
- `as_of` 在状态类表上，在仍待执行的删除碰到的行上，一段的起点或终点（含"一直到以后"）只在所选字段里有一个在这一点有端点、并且保留的话在这个字段上写明了它时才给；不给时那一端的键缺着（不写成 `null`，`valid_to_inclusive` 随 `valid_to` 一起缺），这一段标 `partially_deleted`。有值不给、所选字段里又没有一个给得出值的一段不列出。怎么算由保留的话写明，见 data-model「删除」的「版本表」；为什么这样判，见决定记录 [`days-a-kept-request-states.md`](../process/decisions/days-a-kept-request-states.md)。端点在合段之后、按合出来的段判；一段的终点不给，不因此与后一段并成一段。`valid_at`（与沿用的读取的业务时间条件）只凭给出的端点判命中：要凭不给的那一端才定得了的，不命中。起点不给的段排在同一实体各段之后，彼此之间照真实的先后；翻页位置里它的起点那个键是 `null`，另有一个序号键，所以这里的翻页位置格式比别处多一版，之前格式的位置报 `handle_expired`（`format_changed`）。有行带 `partially_deleted`，或有一段因此没列出时，结果带 `partially_deleted`，结果为空时也带。
  - 事件类表、无时间表上，到那时已撤销的行照样返回，带 `marks.revoked`；那时还不存在的目标结果为空。
  - 目标从未有过任何版本（对它的写入都没有生效，例如唯一的一次写入只成了候选或待确认）时报 `not_found`（`row` / `entity`），与 ID 不存在相同，各种模式都一样；目标有过版本、`as_of` 早于它的第一个版本时结果为空（上一条）。
- **已执行的删除抹掉的段**（data-model 03-deletion「删除执行时的版本表」：一行或实体有一段记录时间 [o, c) 没有格，o 是段的起点，c 是那项删除的确认）：`as_of` 的记录点 X 满足 o ≤ X < c 时，这一行或实体不列出，结果带 `partially_deleted`；按 X 判引用是否悬空时，目标落在段里的不给 `dangling_ref`，引用方那一行带 `partially_deleted`。
- 翻页同第 15 节：`timeline` 的后续页只列首页操作号及以前的条目，`ver` 取那一刻的；`reads` 只在首页给，返回并登记当前 `ver` 的也只有首页。`as_of` 的各页按段的起点；记录点（时刻、超出日志的操作号、`{read}`、`{task}`）在首页解析，截到首页的操作号，随位置带到后续页，之后的写入与读取不改变它。`changes` 的各页新的在前、同一操作内按目标 ID；窗口（`since` 与 `until` 解析成的操作号，`"my_last_read"` 也在首页解析）在首页定下，随位置带到后续页：之后的写入不进窗口，首页本身登记的读取也不改变后续页的 `since`。`reads.list` 的后续页只列到首页时最后一条读取记录。
- `timeline` 的一条是一次基础写入：同一请求里几个 op 写同一行时各是一条，`seq` 相同，`total` 数的是条目。字段的 `before` 是这次写入之前、在这一项区间起点上的值（同一请求里前面的 op 已写过的，是它写下的值；这里原来没有值时不给）。没有生效的项（候选、待确认）的来源取自这次写入自己的事件。
- `timeline` 里操作号在一行的某段 (o, c] 里的操作，这一行的 `before` 不给（条目上没有标记，与宽限期内的写法相同）。目标有任何一段时，每一页的结果都带 `partially_deleted: true`。
- **`timeline` 与 `changes` 全部按当前版本给出**（data-model「返回契约」）：跨过 schema 切换时，切换之前的值取新版表里换算好的那一份，值、单位、精度、字段名都是当前版本，结果的 `sv`（当前版本）就是全部值的版本（`timeline` 条目的 `affected` 除外，见下）。`before` 与 `after` 不论写在切换之前还是之后都是当前版本；`before` 那一格写在切换之前的，同样取它换算后的样子。切换本身不是变化：确定性转换前后同一个值，`changes` 里不因换算出现条目。减小精度之后前后值相同的写入，`timeline` 照列，`before` 与 `after` 相同；`changes` 里这个字段没有变化，不列。原样的值用 `as_of` 在那个操作号上读（照那一版答），或看这次写入的源数据。
  - **被删掉的字段**不在当前版本里，不显示。`timeline` 里写过它的条目带 `dropped_fields: true`，不给名字也不给值，要看用 `as_of` 取这一条的操作号；只写了已删字段的写入在 `timeline` 里照样是一条（字段为空、带 `dropped_fields: true`，计入 `total`），在 `changes` 里没有条目，例外见「`changes` 的条目」。
  - `timeline` 条目的 `affected`（这次写入引起的派生值变化）照那次写入时的派生表定义给出：派生表不存历史，规则改过之后旧的派生值无从换算。这次写入之后有切换改过那张派生表（规则版本变了或派生表被重建）的，`affected` 带那一版的 `sv`。
- **`changes` 的窗口**：只看操作号在 `(since, until]` 内的操作，`since` 不含、`until` 含，`until` 不给则到最新。点是操作号或时刻，解析同 `as_of`（取不晚于它的最后一个操作号，早于第一条操作的时刻是 0，超过最新的是最新），另允许 `0`（从头看起）。结果的 `since`、`until` 是解析出的操作号。`since` 不早于 `until` 时结果为空，不报错。`since` 必填，缺了报 `invalid_argument`（`missing`）。
- **`changes` 的条目**：一条是一次操作对一行 / 实体的改动，新的在前，同一操作内按目标 ID；同一请求里几个 op 写同一行的算一条，给这次操作前后的净变化（`timeline` 一条是一次基础写入，这里不同）。净变化为零的（先写后改回）没有条目。条目的 `intent` 取这次操作里最后一个 op 的意图（同一请求里意图不同时，不取第一个）。只列值实际变了的字段，没有变的不出现：同值再写、状态类表上写入把一段切成几段而值没变的部分，都没有条目。没有生效的写入（候选、待确认）不是变化，到它生效的那次操作（`resolve` 触发的写入以那次操作的操作号）才算。`before`、`after` 没有值时不给。`intent` 取这次操作写进版本表的意图（含 `deletion`、`deletion_cancelled`、`schema_switch`）；撤回（`undo`）是一次写入，条目给它写回的值，意图是它记下的，不带 `via`，要看来由用 `timeline`。
  - 事件类表、无时间表：每个变了的字段一个对象。状态类表：每个变了的字段是数组，每项是前后的值不同的一段业务时间（相邻、前后值都相同的合并），带 `valid`。在仍待执行的删除碰到的行上，一段的端点只在这个字段上由保留的话写明时才给（`"*"` 的一端：存在的状态在那里改变，并且有保留的话写明），否则不给：`valid` 里那一端的键缺着（不写成 `null`，`valid_to_inclusive` 随 `valid_to` 一起缺），这一条标 `partially_deleted`。判据与 `as_of` 同一条（data-model「删除」的「版本表」）。并段时两个不给的值算相同（只因被删内容内部的切点而分开的相邻小段并成一项），判"有没有变"时按给出它的块算：两侧不给的值出自同一个块（这次操作把它给出的一段切开了），算相同，不是变化；出自不同的块，从一个改成另一个仍是一项变化。
  - `*`（这一行 / 这一段是否存在）：撤销或撤销的撤回改变了它时给，一行变成没有记录、或从没有记录变成已撤销时也给（下面「已执行的删除抹掉的段」「宽限期内把整行拿走的删除」与「一行的三种状态」）；`before`、`after` 是布尔，`true` 表示存在；事件类表、无时间表是对象，状态类表是数组、每项带被撤销或恢复的那一段 `valid`。新增不给 `*`，删除的确认或撤回让一行从没有变成存在时也不给。带区间的撤销让那段时间没有值，该字段也给出这一段取值的消失。
  - **让一行 / 实体从无到有的操作总有条目**，`fields` 可以为空。一是新增：这一行只在后来被删掉的字段上写过值时，切换之后它照样存在、所有字段为空（切换不重算一行是否存在），新增那次照列，读方据此认出这一行从哪来。二是事件类表、无时间表上让一行回来的删除确认或撤回，多半是撤回把整行拿走的那项删除（`deletion_cancelled`，下面「宽限期内把整行拿走的删除」）：回来的这一行字段都为空时也照列。`fields` 为空的条目只会是这两种：新增，或删除的确认或撤回把整行带回来。已经存在的行上只写了已删字段的操作没有条目。
- **`changes` 与已执行的删除抹掉的段**：落账在 o 处关格、在 c 处开格，这两处不是写入，不拿去逐格比较。
  - 窗口里落在段内的变化点（o < 操作号 < c）：这一行什么都不列。
  - **o 在窗口里**、而 o 之前这一行有格：出一条，用条目已有的字段：`seq` 是 o，`recorded_at` 与 `actor` 取操作 o 的，`intent` 是 `deletion`，`partially_deleted: true`；`fields` 只有 `"*": {"before": true}`，在三种表上都是单个对象（状态类表也不按段、不带区间），不给 `after`。o 之前这一行已撤销的（事件类表、无时间表是整行；状态类表是 o 之前没有一段生效、只有撤销生效的段），`before` 是 `false`，与别的条目上这个布尔的意思相同（`true` 存在，`false` 已撤销）。它说的是这一行的记录从这里起被一项删除抹掉：不是撤销（撤销的 `after` 是 `false`），不带被删那次写入的意图；`fields` 不为空，所以不与「为空的只会是新增或整行被带回来」冲突。
  - **c 在窗口里**、而 c 时这一行有格：出一条，`seq` 是 c，`recorded_at` 与 `actor` 取确认事件的，`intent` 是 `deletion`，`partially_deleted: true`；`fields` 是 `"*": {"after": true}`（同样是单个对象，状态类表也不按段）加每个有值字段的 `after`（状态类表按段，各带区间；段按这个字段自己的值分，相邻而值相同的段合成一段，别的字段在哪里变不切开它，与普通条目相同），`before` 一侧都不给。c 时这一行已撤销的，`"*"` 的 `after` 是 `false`，字段照版本表记着的值给（撤销之后值仍留在行上）。状态类表上，c 时已撤销的段在版本表里不记字段值，这样的段不给字段：整个实体在 c 时已撤销的，这一条只有 `"*": {"after": false}`。c 时没有格的（这项删除把这一行整个拿走了）不出这一条，窗口里有 c 时由结果上的标记说明（下面「结果上的标记」）。
  - **宽限期内把整行拿走的删除**：事件类表、无时间表上，一项还在宽限期的删除让一行在删除之后的重放里不再存在（data-model 03-deletion「重放规则」里行的存在判定不成立，例如某个必填字段只出自被删的内容），确认那次操作让这一行在版本表里从有变成无。保留下来的写入照样随这一行被拿走：被删的新增带着必填字段、保留的一次写入改了另一个字段时，整行一样没了。出一条：`seq` 是确认那次操作，`intent` 是 `deletion`，`partially_deleted: true`；`"*"` 是只带 `before` 的单个对象，与 o 处那条同形（之前已撤销的，`before` 是 `false`）；之前有值的字段各给 `before`，不给 `after`：值出自被删内容的给一个空对象 `{}`（宽限期内不给，与别处相同），出自保留内容的照给它的值。删除被撤回后，这一条照旧在原处，被删的那些 `before` 读得到了、不再带 `partially_deleted`，`"*"` 仍只带 `before`；撤回那次操作另出一条 `deletion_cancelled`，像新增一样给各字段的 `after`，不给 `"*"`：回来的这一行字段都为空时 `fields` 为空，照样出这一条（上面「让一行 / 实体从无到有的操作总有条目」）；值出自另一项仍待执行的删除的，那一侧不给，这一条带 `partially_deleted`。删除执行后，这一行按上面「已执行的删除抹掉的段」重排，这一条不再出现；`since` 落在段里、窗口只盖住 c 的读方，从结果上的标记得知（下面「结果上的标记」）。
  - **怎么读只给一侧的 `"*"`**：只看它的形状。单个对象只带 `before`：这一行从这次操作起没有记录了（o 处那条、宽限期内把整行拿走的那条，以及下面「一行的三种状态」里变成"没有"的几种）；单个对象只带 `after`：这次操作之前没有可给的记录，条目给的就是这一行从这里起的全部（c 处那条，以及从"没有"变成已撤销的，后者 `after` 总是 `false`）。事件类表、无时间表上别的条目，`"*"` 两侧都给，或不给 `"*"`。状态类表上单个对象只出在 o、c 两处，别的条目 `"*"` 是按段的数组，每段都带 `before`（从有值变成无值的段只带 `before`，宽限期内的删除让一段没了值时就是这样，它同样带 `deletion` 与 `partially_deleted`）；只有一种例外：一段的 `before` 只来自一条区间已被删除拿走的撤销时，这一侧不给，这段只带 `after`（它不是新建），这一条带 `partially_deleted`。所以 `intent` 与 `partially_deleted` 分不开它们，`"*"` 的形状分得开。读方见到只带 `after` 的单个 `"*"`，按条目给的样子整行覆盖这一行（`false` 时记作已撤销），不当作新增；见到只带 `before` 的单个 `"*"`，保留副本的读方删掉这一行。同一形状的几种出处读方不必分开，也不都分得开：宽限期内的那条一般还带各字段的 `before`（被删的值是空对象），但这一行之前的字段都为空时它也只剩 `"*"`。把一行拿走的删除现在还能不能撤回是当前的状态，不在条目里：看 `pending`（宽限期内的删除列在那里，可以撤回）；写这一行也看得出来（宽限期内报 `not_found`，带 `deletions`）。按行读历史（`timeline`）在宽限期内照常应答，不据此判断。撤回了，之后会有一条 `deletion_cancelled` 把这一行带回来。别的条目（含带 `deletion` 与 `partially_deleted` 的普通删除条目，宽限期内没把整行拿走的删除在确认处的就是这种）只列变了的字段（状态类表上只列变了的段），读方只改列出的部分。
  - **已知的未决点：状态类表上 c 时只有部分段已撤销**。c 处那条的 `"*"` 仍是只带 `after` 的单个对象：实体在 c 时还有任何一段未撤销就是 `true`，各段都已撤销才是 `false`；字段只给未撤销的段，按段给、各带区间（已撤销的段在版本表里不记字段值），没给的段也不另作标记。要知道 c 时各段的撤销状态，按 c 用 `as_of` 读一次（带 `include_revoked`）。把 `"*"` 拆成按段的数组，它就与状态类表上的普通条目同形，认不出这一条了；要细分时，需要一个不与普通条目同形的写法，到时再定。
  - 窗口同时盖住 o 与 c 时就是这两条，不合成一条：把窗口从段中间切成两次读，得到的条目相同。
  - **一行的三种状态**：事件类表、无时间表上，一行在一次操作的前后各是三种状态之一：没有（版本表里没有它的格）、存在、已撤销（有格，记着撤销；必填字段只出自被删的内容而撤销还在的行也是这一种）。段外的条目里，`"*"` 只由这两个状态决定：不是"没有"的一侧给出来（存在是 `true`，已撤销是 `false`），是"没有"的一侧不给。
    - 没有 → 存在：不给 `"*"`，条目总有。出在新增，以及删除的确认或撤回让这一行回来处。
    - 存在 → 已撤销：`{"before": true, "after": false}`；已撤销 → 存在：`{"before": false, "after": true}`。出在撤销、结束撤销的写入（撤回那次撤销，或处理冲突时让这一行恢复），以及删除的确认或撤回让一次撤销重新生效或不再生效处。
    - 没有 → 已撤销：`{"after": false}`。出在删除的确认或撤回：这一行已被另一项删除拿走，这次操作让一次撤销重新生效。例如一行撤销之后采纳了一条候选而恢复，插入的内容先被删（这一行没有了），候选的内容再被删时，采纳随之不算，撤销重新生效。
    - 存在 → 没有：`{"before": true}`；已撤销 → 没有：`{"before": false}`。出在删除的确认（上面「宽限期内把整行拿走的删除」）；撤回一项删除处，这一行只因那项删除才存在或已撤销、另一项删除仍让它不存在；已撤销 → 没有还出在结束撤销的写入处：必填字段只出自被删的内容，撤销一结束，这一行就不存在了。
    - 其余字段照逐格比较给：之前没有的只给 `after`，之后没有的只给 `before`。`intent` 照旧是那次操作的：确认是 `deletion`，撤回是 `deletion_cancelled`，写入是它自己记下的意图。别的操作让一行变成没有，或从没有变成已撤销，是内核的错：条目仍按上面的形状给，读取不因此失败，服务日志里记一行。
  - **逐格比较的前提**：比较的两侧不跨段的边界。所以先把一行的变化点分成段外的与 o、c 两处，只把段外的拿去逐格比较，o、c 两处按上面的形状出；状态类表同样先分，不把 o 处读成「实体被清空」的一次改动。段外的逐格比较里，事件类表、无时间表的行变成没有、或从没有变来，照上面「一行的三种状态」给。
  - **结果上的标记**：结果的目标里任何一行或实体（目标是整张表时，表里任何一行）有一段 [o, c) 与窗口 `(since, until]` 有共同的操作（按头事件的操作号：一个操作的其他事件占着中间的号，操作号不连续）时，结果带 `partially_deleted: true`，整个窗口落在段里、一条条目都不出时也带。窗口里这一段只有 c（窗口与 [o, c) 没有共同的操作）时：c 时这一行有格的不带，c 处那一条带着自己的；c 时这一行没有格的（这项删除把它整个拿走了），c 处没有条目，结果带 `partially_deleted: true`，否则 `since` 落在段里的读方收不到这一行已被拿走的任何信号。调用方据此知道这段时间不是没有变化，而是读不到。
- `changes` 的 `since: "my_last_read"` = 本连接实例（带 `task` 时只认同一任务，没带时只认没带 `task` 的读取；用户会话时是这个会话）读过的位置里最靠后的一个，即这些读取中"所见状态的位置"（data-model「读取记录」）最大的那次的位置；按位置比，不按读取发生或记录的先后（architecture §7「read_log 的持久性」）。**按读取覆盖的范围认**：目标是整张表（不给行或实体）的 `changes`，只认覆盖这张表的读取——`query`，以及目标是整张表且把窗口给全了的 `changes`；目标是某一行或实体的 `changes`，认覆盖这张表的读取，加上对这一行或实体的读取（`timeline`、`as_of`、对它的 `changes`），取位置最靠后的一次。只读过某一行的，对整张表问 `"my_last_read"` 得到 `read_first`（`no_read`）：它没见过那张表的其余行，不给一个漏了的答案。按记录时刻读的（`as_of`）位置是它的记录点；读派生表、别的表、别的连接实例的读取不算；`sql` 的读取也不算：它读到哪些行取决于查询，读取记录里记的又是超集，不能当作看过这张表。`saveslot connect` 的自检读取不算；没读过、或只在别的 `task` 下读过，都报 `read_first`（`target: "table"`，`param: "since"`；`reason` 分别是 `no_read` 与 `task_mismatch`，后者带 `read_task` 与 `task`，不带 `ver`）。**读完整个窗口才算读过**：`changes` 把窗口（`since` 到 `until`）给全了才登记位置为 `until`——首页放得下整个窗口时在首页登记；放不下时首页与中间的页都不登记，返回最后一页时登记。记成读过的，必须恰好是回给调用方的。`changes` 不返回 `ver`，不算逐行读，不作 `ver` 的兜底；它登记所读 slot 的 `sv`（首页），不带 `sv` 的写入可由此按 `sv_fallback` 通过。
- **读时计算的派生表**（`marks.computed_at_read`）上，`timeline` 与 `as_of` 报 `not_in_this_version`（`param` 为 `table`）：它的行不是哪次操作写下的，也没有按时刻的状态。
- **`changes` 不以派生表为目标**，`table` 是派生表时报 `invalid_argument`（`derived_table`）。读过派生值（如月度合计）的一方要知道读到的值是否已不成立：对派生规则所汇总的基础表查 `changes`，`since` 取那次读取结果的操作号——不用 `my_last_read`：只读过合计的一方对基础表没有读取记录，会得到 `read_first`；或者直接重读合计。第一版的影响查询不覆盖对派生值的读取，这是读方唯一的办法。

### `activity`

**哪些操作、谁、碰了哪些表**：不读任何行、实体版本或源数据原文，不给值、行 ID、`task` 与源数据摘录；不记读取记录，不更新 `last_read`（K10，data-model「读取记录」），也不算读到 `sv`（第 2 节）。两种模式，同一套权限与位置：

- **`feed`**（缺省）：操作动态。每条是一次操作（09 §4.1 的一个头事件），取自事件头与元数据块，schema 切换另取 schema 版本表为它的两个版本指向的两个 `compiled` 块：操作号 `seq`、记录时刻、slot、主体（ID、种类；连接实例另给当前名字，不可信文本）、种类（`write`、`resolve`、`schema_change`、`slot`、`deletion`、`principal`、`tenant`）、头事件的类型、碰到的表（表 ID；表现在还在时另给表名），以及按事件头与元数据数得出的条目数、这次操作开出、并入或关闭的待处理事项的类型。各种头事件怎样归类、谁看得见、表与条目数从哪里取，见 types 4.11 的对照表；非头事件不单独成为一条。
- **`tables`**：一个 slot（必填；缺了报 `invalid_argument`，`missing`）在某个位置之后哪些表变了：每张变过的表给表 ID、当前名字、种类、最近一次影响它的内容或结构、或解决了它上面事项的操作号与时刻、主体，按操作号降序；结果另给这个 slot 当前的 schema 版本 `sv`。读物化表 `table_activity`（architecture §8），连同照 `feed` 算出调用方的末端，代价只随表数与调用方的可见 slot 数，不随行数与日志长度。不给位置时列出这个 slot 每张受过操作影响的表。位置的恢复次数照 `feed` 核对，超过末端的 `after` 照 `feed` 答（见下）。
  - 它看不到的，要视图另想办法刷新：读的时候才算的 `premise_changed`；读的时候才算的派生表；外部只读表（不在日志里）。被删的表从列表里消失；`sv` 变了说明这个 slot 的结构变了。

**位置**：`{seq, restore_count}`，持久、不签名、不过期，可以存几天几周再接着读。它不是句柄（第 15 节），也不绑调用方的范围（第 12 节）。`after.seq` 与 `before.seq` 可以是末端以内的任何 `seq`，不必是操作号：`after` 给操作号比它大的条目，`before` 给比它小的。结果里的 `head_seq` 是给出这次应答的那次读的末端（等待过的，是唤醒后那次读的末端）。
- `order: "asc"`（缺省）从 `after` 之后往新读；不给 `after` 从日志开头读，`after: "end"` 从调用头一次读时的末端读。
- `order: "desc"` 从 `before` 往旧读，不给 `before` 从末端读（网页的动态页用它倒序翻页）；`before` 超过末端时从末端往旧读。`after` 与 `before` 互斥，`desc` 不收 `after`，`asc` 不收 `before`（`invalid_argument`，`mutually_exclusive`）。
- **一次读至多扫 1,000 个调用方看得见的头事件**：按操作号顺序合并 architecture §8（「`log_events` 的索引列」）列出的几路来源，看不见的头事件一个也不走。给了 `slot` 时只扫这一个 slot，外加连接实例自己的范围变化。不相符的头事件也算进 1,000 个（带 `exclude_actor` 时，多数可能不相符），某一路走过、不成为条目的头事件也算；`next_position` 可以落在它们上面。`next_position` 是扫到的最后一个头事件：下次接着传的位置，`asc` 当 `after` 传，`desc` 当 `before` 传。什么也没扫到时，它是读起的那个位置；`asc` 没给 `after` 时是末端；`desc` 没给 `before` 时是 `{seq: 0, restore_count}`。`has_more` 说扫描是不是在到达末端（`desc` 是日志开头）之前停下的：凑满了 `limit` 条，或到了扫描上限；所以一页可能是空的而 `has_more` 为真。
- `limit` 取 1–200，缺省 50；超出报 `invalid_argument`（`malformed`）。
- `wait_ms`（0–30,000，缺省 0；超出报 `invalid_argument`，`malformed`）：只在 `order: "asc"` 下收，`desc` 带非零值报 `invalid_argument`（`mutually_exclusive`）。大于 0 时，读完没有条目且 `has_more` 为假，就等一次能给它条目的新操作或超时，有至少一条就返回，不等凑满 `limit`；等待在服务层，不持锁，怎么唤醒、上限、满了、出错与服务停止时怎么答，见 surfaces 第 14 节。
- 位置先核对恢复次数：与当前不符报 `handle_expired`（`restored`），明细带 `current`（当前的恢复次数与调用方的末端），不静默跳过（第 15 节）；调用方用不带位置的 `tables` 重建基线，再从 `current` 接着读 `feed`。`seq` 为负报 `invalid_argument`（`malformed`）。
- 位置属于取它的那个租户。导入到空租户之后，调用方重新取位置：别的租户的位置恰好恢复次数相同时，分辨不出来。

**可见范围与末端**：
- 只返回可见 slot 里的操作。`slot` 参数只看这一个 slot，须在可见范围内，或被整个 slot 的删除冻结且在调用方范围之内（这时只给那项删除的条目；冻结的 slot 只认 ID，按名字给的照 slot 不存在答）；否则（移除了或已删除的 slot 也一样）报 `not_found`（`slot`），这也就是这个 slot 没了的信号。
- `principal` 与 `tenant` 两类（主体管理、建租户、恢复、导入，`slot` 为空）只给用户会话，且要 `include_principals: true`；连接实例传它报 `insufficient_scope`（`required_scope: "user_session"`）。**唯一的例外：连接实例看得到自己最近一次范围变化**（关于它自己的 `principal.scope_changed`；更早的被它取代），不用 `include_principals`，好知道什么时候要给新看得到的 slot 建基线。这条不带 slot 列表：调用方读 `catalog` 得知自己的范围，再对每个新看得到的 slot 调 `tables`。
- **用户会话的末端是日志最后一个事件的 `seq`**，与 `log.end` 给的相同（可以超过最后一个操作号，因为一次操作的其余事件跟在头事件后面）；传入超过它的 `after` 报 `invalid_argument`（`malformed`）。
- **连接实例的末端，不论范围，都是它的可见末端**：对它成为条目的操作中最大的操作号（没有时为 0）。不计入：除它自己范围变化以外没有 slot 的操作；范围外、已冻结或已删除的 slot 里的操作（下面整个 slot 的删除在执行之前自己的条目除外）；只给用户会话的条目。所以连接实例拿不到全租户的末端，也没有可试探的地方：除了它自己条目的操作号与时刻本身透露的，得不到它看不见的操作的信息。
  - 没有条目时，`next_position` 不超过这个可见末端，回显超过末端的 `after` 时除外（见下）。
  - 传入超过可见末端的 `after` 不报错，按空读返回、原样回显（位置存下之后范围被收窄，也是这样）。
  - 等待中，对它不成为条目的操作不让等待提前结束。
- 移除了的空 slot（`slots.remove`）不是删除：它的条目（结构、策略与这次移除本身）照旧给用户会话与范围为全部 slot 的连接实例，条目不再带 slot 名。范围里列着它的 `slot_id` 的连接实例不再看到它们，与它别的读取一样（第 17 节）；`slot` 参数指不到移除了的 slot（`not_found`）。
- `exclude_actor`：不列这个主体的操作，给主体 ID，或给 `"self"` 表示调用方自己。指不到主体、或调用方看不见的 ID 不报错，也不排除任何操作；两种写法都不是的值报 `invalid_argument`（`malformed`）。它不排除要求重建基线的条目（整个 slot 的删除确认或撤回、连接实例自己的范围变化）；`slot` 参数也不排除连接实例自己的范围变化（它没有 slot）。
- 位置不绑范围：连接实例的范围被放宽时，新 slot 里早于已存位置的操作不会经 `feed` 补发；它自己的范围变化是一条条目，见到它，调用方照上面建基线。

**删除**：
- **逐条的隐私删除**：条目不读删除会清掉的任何数据块，删除确认、执行前后，已经出现过的条目逐字节不变，被删的内容从不出现。删除的确认与撤回是 `deletion` 一条（表从结果的目标取，条目数是受影响的行或实体数）；执行是 `deletion` 一条，不带表与条目数。
- **整个 slot 的删除**（event format §5.9「整个 slot 的删除」）。在这个 slot 被删除之前，它的删除条目的「读者」是用户会话，以及范围覆盖它的连接实例（范围为全部，或列着它的 ID），不论冻结与否。它的某次删除执行之后，这个 slot 的全部删除条目只给用户会话：连接实例一律看不到，不论它的范围列过这个 slot，还是之后才建（与移除了的 slot 一样，第 17 节）。
  - **它的确认（slot 冻结）对这个 slot 的读者是一条条目**，不带表。此后这个 slot 别的历史条目对谁都不返回，`tables` 对它报 `not_found`（`slot`）。
  - **它的撤回对这个 slot 的读者也是一条条目。** 表是它在 `table_activity` 里写了行的那些：这个 slot 里每张不是外部只读的表，撤回成为它们最近的操作，主体是撤回的人。撤回之前这个 slot 的条目又可见了，但调用方的位置在冻结期间照常前进，早于已存位置的那些不会经 `feed` 补发：见到撤回这一条，调用方对这个 slot 调一次不带位置的 `tables`，同放宽范围一样。
  - 它的执行只给用户会话。
  - 确认、撤回、再确认、执行：用户会话依次看到这四条；覆盖这个 slot 的连接实例在发生时看到前三条，执行之后一条也看不到。

有了这些条目，跟着 `feed` 读、每个宽限期内至少读一次、并照它们行事的调用方不会漏掉变化：每次操作要么在它的位置之后送到，要么后面跟着一条告诉它建基线、或这个 slot 没了的条目。在确认与执行之间一次也没读的连接实例拿不到这个 slot 的条目；对它，`catalog` 里这个 slot 没了、`tables` 报 `not_found`，就是兜底。

**`activity` 不做的**：不给行 ID、字段值或源数据摘录（要看值，按条目给的 slot、表与操作号调 `history` 的 `changes` 或 `query`）；不按表过滤（权限只到 slot 一级，调用方按条目的表自己筛）；没有服务端保存的订阅、推送与回调。

### `sources`

- `list`（默认）、`search`（`q` 必填；第一版是子串匹配）、`get`（`id` 必填；不是源数据 ID 形状的报 `invalid_argument`（`malformed`），形状对、但不存在或看不见的报 `not_found`（`source`））。`from` / `to` 按记录时间，`[from, to)`。`kind` 的取值含 SaveSlot 生成的 `api_call` 与 `page_action`；被纠错写入用作值来源的带 `correction: true`。只返回可见 slot 的源数据；`slot` 过滤指向不存在或不可见的 slot 报 `not_found`（`slot`），不可见的源数据 ID 报 `not_found`。调用方对某个 slot 的可见范围不是整个 slot（只到其中一部分表）时，第一版里这个 slot 的源数据对它一律不存在：`list` 与 `search` 不给，`get` 报与不存在相同的 `not_found`，按名字过滤这个 slot 得到空列表（slot 本身仍可见）——源数据属于 slot，原文与 `api_call` 的请求里可以提到这个 slot 的任何表（[`08-open-questions.md`](08-open-questions.md)）。`list` 与 `search` 按 `seq` 倒序（日志里的先后，不按记录时刻：时钟回拨时记录时刻不单调），翻页的键也是它。`search` 比对原文、`file_ref` 的名字与摘录、`api_call` 与 `page_action` 的请求文本，不比 slot 名与写入者；两边先做 NFC，只折叠 ASCII 字母 A–Z（与名字的比较同一口径，不做 Unicode 大小写折叠），`q` 为空或 NFC 之后为空报 `invalid_argument`；一次调用扫过的条数有上限，所以一页可能不满却仍给出下一页。`total`：`list` 是满足过滤条件的全部源数据（宽限期内待删除的也算）；`search` 是全部命中，只在满足过滤条件的源数据一次调用就能扫完时给，这时每一页都扫过全部、给出同一个数；扫不完时不给 `total`，还有没有下一页只看 `next_cursor`。待删除的原文读不到，不计入 `search` 的命中。
- `get` 返回原文或文件引用、所属 slot、记录时间、写入者，以及它产生了哪些数据（只列调用方可见的表）。`api_call` 与 `page_action` 没有原文：`get` 的 `text` 给它的请求的 JCS 文本，列表的 `excerpt` 给这段文本的前 200 个字符。`correction: true` 指它是某次意图为 `correct` 的写入的值来源。三种模式都记入 read_log，只记操作、模式与 ID，搜索词不记。
- `get` 的 `produced` 至多列 50 条，一条是合并后的一组（同一操作、目标与角色），按操作号升序取最早的 50 条；`produced_total` 是一共有多少条，只数调用方看得见的表，给 `produced` 时就给。不分页。
- 所在 slot 在整个 slot 的删除的宽限期内的源数据，对任何调用方都与不存在相同：`get` 报 `not_found`，不给 `deletion`，列表与搜索里没有它（data-model「整个 slot 的删除」）。下面的待删除只指逐条删除。
- **宽限期内待删除的**不返回内容，带 `deletion: {state: "pending", item, expires_at}`；**已物理删除的**带 `deletion: {state: "removed", at, reason}`。列表里同样处理。待删除的照给的只有不属于它内容的部分：ID、种类、来源级别、slot、记录时间、写入者、`correction`；它自己的块（原文、文件、请求、陈述时间 `stated_at`）不给，`get` 也不给 `produced`。`search` 按原文匹配，待删除的原文读不到，所以搜不到它；排序只按记录次序、`from` / `to` 只按记录时间，读不到的 `stated_at` 不参与定位置与筛选。已物理删除的照待删除的一样只给不属于它内容的部分，带 `deletion: {state: "removed", at, reason}`：`at` 与 `reason` 是清掉它的那条墓碑的时间与原因；它的原文已清空，`search` 搜不到它。

### `skills`

- 官方 skill 是记某一类事的指南：记什么、建哪些表、怎么跟用户一步步聊（02-architecture «`skills`»）。它们随 SaveSlot 一起发布：这个操作给出的是应答的这个版本的 skill，所以点名的就是这个版本的工具，不会有别的。
- **内置指南 `slot-document`**：`slot_create` 与 `slot_change` 的 schema 文档怎么写（05-surfaces「工具描述」，`slot_create`）。它随服务本身发布，不随 skill，所以不论部署有哪些 skill 都在：列在最前，不能隐藏，只有一个文件（`SKILL.md`）。按 `id` 读它，skill 包加载不了时也照样给出；这时列表报告这次失败，读其他 skill 也一样。
- 不带 `id`：清单，先是内置指南，再是每个 skill 给出 `id` 与 `description`（什么时候用它），按 `id` 排。带 `id`：这个 skill 的一个文件，原样照它的包，`file` 是它在包里的路径（不给就是 `SKILL.md`），并给出包里所有文件的路径。
- 有 `file` 而没有 `id` 报 `invalid_argument`（`missing`，`param: "id"`）。清单里没有的 `id` 报 `not_found`（`skill`，`param: "id"`），不是这个 skill 的文件的 `file` 报 `not_found`（`skill_file`，`param: "file"`）。
- **部署可以按 id 隐藏 skill**（在它运行的地方不提供的 skill）：隐藏的不列出，读它报 `not_found`，与不存在的 skill 一样。默认不隐藏任何一个。内置指南不会因它的 id 被隐藏。
- 它不读租户的任何数据：有 `saveslot.read` 的凭证不论 slot 范围，得到的回答都一样，也不记进 read_log。文件是 SaveSlot 自己的文字，原样给出，里面不填也不替换任何东西。

### `deletion_preview`

这一版里，预览 `rows[]` 的分页、`dangling_refs` 与 `orphaned_sources` 尚未提供；这一版整次拒绝的情形见 [`07-scope-v1.md`](07-scope-v1.md) 第 7 节。

**不删任何东西。** 两种调用：给 `{kind, sources}` 出预览；或只给 `{confirm}`，按已有的 `dc_` 绑定的目标重新给出预览（返回的仍是同一个 `dc_`，有效期不变）。

- `sources` 必填、非空，必须属于同一个 slot，否则 `invalid_argument`（`cross_slot`）。一句话涉及两个 slot 时是两条源数据，各自预览、各自删除。
- `sources` 里有不存在、已在宽限期内待删除、已物理删除的 ID：`not_found`，`sources[]` 逐个给出状态。
- 结果要写明哪些内容由 data-model「删除 · 预览与回执要写明的内容」定义。**原本未生效、将因删除生效的写入单列**（`now_effective`）；冲突将消失但仍属高影响、将转为待确认的写入另列（`now_awaiting`）。`not_deleted` 如实列出不会删除的：外部文件、schema 里的文字、保留的元数据、连接实例的名称（`connection_names`：它不是由源数据得出的，不在级联范围内）、没有任何源数据的操作自报的任务标识与显式幂等键（`operation_labels`）。
- **删除后仍保留、但不再支撑任何数据的源数据**（`orphaned_sources`）：只列这次删除之后由"支撑了数据"变成"什么都不支撑"的源数据 ID——典型的是同一次写入里的另一段证据、后来对同一件事的转述。它们不在这次删除的范围内，照常保留；列出来供调用方决定是否一并删除。
- **以将被改动的值为前提的行**（`premise_affected`，预告）：删除会让它们带上 `premise_changed`（原因 `deleted`），它们自己不会被删除。删除不沿前提传播：依赖行的值来源是它自己的证据。
- **来源键**：受影响的行有来源键时，`warnings` 给 `external_key_resync`——物理删除之后 SaveSlot 不记得这个键，连接器再次同步同一条记录时它会作为新的一行重新出现；要彻底忘掉，先在来源系统里删除，或让连接器停止同步它。行的来源全部被删时，之后的同步也不会补回当时被跳过的记录（被跳过的 op 不进日志，预览不逐条列出）。一项删除可以让多个键同时冻结；同一个键也可以被几项删除同时冻结，要等这几项都撤回或执行之后才按删除后的状态重算持有者，撤回其中一项不解冻。行保留下来、但会失去来源键的，逐行结果带 `external_key_removed`。预览与回执的逐行结果在键将冻结的行上带 `external_key_frozen`（不列键值）；同一个键还被另外几项未执行的删除冻结时附 `also_by`（那几项的删除 ID）：撤回这一项之后它仍冻结，要等它们撤回或执行。宽限期内被这项删除去掉的键仍然占位：命中它的按来源键 op 被跳过（`pending_deletion`）。
- 逐行结果列出值或给出它的贡献与删除前不同的行：取值没变、只因为给出者、判定结果或给出它们的块被重新给出而列出的行，`result` 是 `sources_changed`（例：被删的写入给出的值，另有一次佐证给出同一个值；给出空洞的撤销因删除被重新解析，空洞仍在原处）。
- 状态类表上由有值变成无值的区间单列在逐行结果的 `gaps_opened` 里，附原因：`required_field_removed` 是某个必填字段在该处已没有仍在的贡献；`revocation_extended` 是某次只带起点的撤销因删除延伸，吞掉了之后没带齐必填字段的写入；一个区间只列一次，落在某次撤销因这次删除延伸出的部分之内取后者，否则取前者——删除前已在撤销之内、只是填补空洞的写入被删的，取前者（data-model「预览与回执要写明的内容」）。它在预览与回执里现算，不进事件。事件类表、无时间表上整行删除，以及状态类表上整个实体被删，由 `result` 表达，不用它。
- **连接实例在 `undo_revoke_others` 为 `user_confirms` 时做过的事，删除之后会去掉别的主体写下的段**，单列在 `now_removes_others`：由连接实例发起、已经生效的撤回与撤销（写入时就生效的；经连接实例确认生效、写入那一版或确认那一版策略有一个是 `user_confirms` 的），以及连接实例在 `resolve` 的策略版本为 `user_confirms` 时做的 `take_candidate`、`take_previous`、已标记事项的 `revoke`，只列此前没有去掉、删除之后会去掉别的主体写下的段的。逐条给出那次写入或处理、目标与那些段的写入者。它们照记录生效（data-model「删除结果的定义」），单列是让确认删除的一方在确认之前看得到；与 `gaps_opened` 一样在预览与回执里现算，不进删除事件。没有时不给。
- **本身没被删、删除之后读得到的日子变少的值**，单列在 `now_shorter`，只对状态类表给：一次写入在一个实体上前后各段都相同的字段合为一条，给出是哪次写入（或哪一版 schema 的常量）、目标、各字段的值、删前与删后读得到的各段，以及读不到了的各段与原因（data-model「预览与回执要写明的内容」）。最多 50 条，另给总数。与 `gaps_opened` 一样在预览与回执里现算，不在删除事件里。没有时不给。
- **本身没被删、却在删除之后才被某次冲突处理（`take_candidate`、`take_previous`）选定的值盖住的内容**（一个值，或某次撤销留下的无值），单列在 `now_overridden`，每个字段的每一段一条：被盖住的是哪次写入（或撤销）、是哪次处理、目标、字段、区间、删前的值（撤销留下的给 `null`）与删后的值（data-model「预览与回执要写明的内容」）。没有上限，也不另给总数。与 `gaps_opened` 一样在预览与回执里现算，不在删除事件里。没有时不给。
- 逐行结果的 `reverted_to` 写明每个字段回到谁的值，状态类表上一个字段的每一段一条（`valid`）：`from_seq`（回到那次写入的值）与 `schema_const: {sv}`（回到那一版 schema 切换时常量 `backfill` 的补值，没有写入可指）二者必有其一。只在删后的值与删前的不同（或删前无值）、而给出它的写入（可以比被删的早，也可以更晚）此前就已生效时给；`reason` 写明那一段原来为什么是另一个样子（有写入盖着或挡住了终点、某次撤回写回的、或被一次撤销弄成无值）。因删除才生效的写入在 `now_effective` 里，被某次冲突处理盖住的在 `now_overridden` 里。与 `gaps_opened` 一样在预览与回执里现算，不进删除事件。每行最多列 50 条，取各字段合起来最早的；超出时 `reverted_to_total` 给出全部条数。
- **删除执行时会失去一段历史的行**，单列在 `history_erased`：从 `from`（data-model 的起点 o，通常是这一行最早一次被删的写入，也可以是更早的一次删除确认或撤回，或常量随之清掉的那次模式切换）起，到确认这次删除（回执里的 `to`）为止，它当时是什么样读不到了，没被删的字段也一样（data-model「删除执行时的版本表」）。存在且值不会变的行带 `values_unchanged`：只是历史没了。逐行结果里看不出变化的行排在前面。最多 50 行，另给总数与逐表的行数（`history_erased_tables`）。在预览与回执里现算，不进删除事件。没有时不给，整个 slot 的删除也不给。
- 逐行结果的 `gaps_closed` 与 `gaps_opened` 相对：状态类实体删除前无值、删除后有值的区间，例如一次撤销不再生效的那几天。删除前不存在的实体不给。同样现算，最多列最早的 50 段，超出时给 `gaps_closed_total`。
- **只有 `rows[]` 分页**；其余列表各自最多 50 条，另给总数。`totals` 总是全量；`dc_` 绑定的是整份预览，不随翻页变。
- **`grace_until`**：假如在生成预览的那一刻确认，宽限期在什么时候结束：那一刻加上宽限期（24 小时），用确认所用的时钟。凭 `{confirm}` 重新生成预览时按那一刻重新算。它不在 `dc_` 绑定的影响摘要里：之后再重新生成预览不会让 `dc_` 作废。`cancellable_until` 与 `cancellable_until_by` 同样如此：某一行上有另一项删除在那之前到期时给，这一项只能撤回到那时（[`03-data-model/03-deletion.md`](03-data-model/03-deletion.md)「撤回与宽限期」）。
- **删除 ID 在预览时预分配**，绑定在 `dc_` 里。认出"这个 `dc_` 已经执行过"靠的是按这个删除 ID 查删除表，不靠内容哈希。
- **预览何时过期**：预览之后有写入、解决或删除改到了预览列出的任何一行 / 实体、事项或源数据（data-model「预览与回执要写明的内容」）。
- **整个 slot 的删除**（`{kind: "slot", slot_id}`，data-model「整个 slot 的删除」）：只收 `slot_id`，给的是名字报 `invalid_argument`（`param: "slot_id"`），并指出要先把名字解析成 `slot_id`（名字可以重用，按名字的删除被重发时会删到后来同名新建的那个）。要 `saveslot.delete`，slot 在调用方的范围内；没有这个 scope 报 `insufficient_scope`，slot 不存在、不可见或在另一次整个 slot 的删除的宽限期内报 `not_found`（`slot`）。结果是 `SlotDeletionPreviewResult`：slot 的名字与 `slot_id`、总量、确认时将关闭的事项、这个 slot 里未到期的逐条删除、只限定到这个 slot 的连接实例（对用户会话列出 ID 与名字，对连接实例只给个数：别的主体的 ID 与名字不给连接实例）、假如此刻确认的宽限期到期时刻（7 天）、不会删除的与删除后保留的元数据；预览要提示先导出（导出是整个租户的，预览不代做）。预览之后这个 slot 有了新的事件，句柄作废（`preview_outdated`）。
- 按 `{confirm}` 重出预览时的判定顺序：调用方当前看不全这个 `dc_` 绑定的 slot（第 12 节，含签发之后范围被收窄）→ 与本服务没签发过的 `dc_` 同样回答，`invalid_argument`（`malformed`）；这个 `dc_` 已经执行过 → `handle_expired`（`executed`，附删除 ID）；签名过期或恢复次数对不上 → `handle_expired`；影响范围内有晚于预览的写入 → `preview_outdated`（附新预览与新的 `dc_`）。

### `pending`

- 给 `id` 看详情；不给则列出。`status` 默认 `open`，按挂起时长倒序。只列可见 slot 的事项；`slot` 过滤指向不存在或不可见的 slot 报 `not_found`（`slot`），不可见的事项 ID 报 `not_found`。
- **事项详情给出事项的全部内容**：目标、当前值、提议或候选、影响、可用的处理方式。影响在事项版本的绑定范围内（data-model「待处理事项」）。查看详情算读到了该事项版本。
- **`summary`**（只对列表，默认 `false`）：为 `true` 时列出的每一项（含已关闭的）另给一行不含任何字段值的摘要（04-contract-types `PendingListResult`）：涉及的字段、schema 变更的改动条数，或删除的总量。字段名按事项的 `sv`；不会出现调用方范围之外的字段：事项的表在范围内才列出该事项，`deletion` 与 `schema_change` 事项要整个 slot 在范围内才列出。看摘要不算读到事项：`item_ver` 只在详情里给，也只有看详情才算读到。MCP 工具不接受 `summary`。
- **`deletion` 事项的详情写明删了哪些**，只给 ID、不给内容：它的来源，按确认时的顺序；受影响的行，按确认时列出的顺序（含 `sources_changed` 的行，与 `totals.rows` 是同一批行），各至多 50 个。删除执行或取消之后也给，只在详情里给，列表里不给。
- **事项里的值、单位、字段名按哪一版**：事项最后一次处于未决时的当前版本，列表与详情都带这一版的 `sv`。未决的事项就是当前版本；已关掉的是关掉它的那次操作之前的版本——被切换取代的事项是切换之前的那一版，照那一版的定义与物理表（退役表）读，已删的字段照那一版的名字显示。值的读取位置不变，照事项版本的操作号读。切换时，字段的改动不兼容（切换后，按旧版写它会被拒绝）的，涉及它的未决事项被取代。同量纲内换单位不算这种改动：事项保持未决，切换之前记在里面的值（候选、提出的值、会盖掉的值）换算成当前版本的给出（data-model「返回契约」）。
- **已关闭的事项按 ID 一直可查**：已解决的给 `resolution`，已被取代的给 `superseded`。`flagged` 事项被比中的行被撤销或改动时，取代（或刷新）的原因是 `matched_changed`：它不看写入方读没读过事项。`deletion` 事项到期后仍可查 `states[]`：到期执行（物理删除）之后是已解决，`resolution` 是执行的一支（`executed: true`、墓碑的操作号与时刻、原因），没有处理方式，`actor` 恒为 `system` 而不给；宽限期已过、尚未物理删除时仍是 `open`、`decisions` 为空，带 `overdue`；这期间涉及这个 slot 的调用在 `notices` 里给 `deletion_overdue`（附删除 ID），直到墓碑落账。受影响的行曾有来源键时，`deletion` 事项到期关闭后的详情在 `warnings` 里再给一次 `external_key_resync`：那之后的第一次同步就会把记录写回来，而此时不会再有别的提示。
- `schema_change` 事项确认之后、迁移进行中或失败时，详情带 `migration`（目标版本、状态；进度 `@later`）：调用方凭事项 ID 查迁移的状态。

### `resolve`

**判定顺序**（data-model「待处理事项」）：

1. 事项不存在或不可见 → `not_found`。已关闭的事项同样先核可见范围：它所在的 slot 已不在调用方当前的范围内，报 `not_found`，不按第 2 步重放。
2. 事项已关闭：已解决、处理方式相同 → 返回原结果，`replayed: true`；已解决、处理方式不同，或已被取代 → `item_closed`（附已有结果，或取代的原因）。所以过了很久用旧 `item_ver` 重发同一处理方式，也按重放返回。
3. 事项不是 `deletion`、也不是 `schema_change`，而它的目标受一项仍待执行的删除影响（data-model「删除 · 撤回与宽限期」）→ `invalid_argument`（`pending_deletion_target`），附相关的删除与最晚的到期时刻；不核对绑定的内容，不产生事件。
4. 按第 6 节核对绑定的内容；对不上 → `confirmation_mismatch`，附 `current`：该事项此刻的详情（含新的 `item_ver`），与同一时刻查看详情所得相同，记进读取记录，但不算读到（第 2 节）：不带 `item_ver` 的重发按第 2 节兜底，取到的仍是被拒的版本时再次被拒；要按新内容处理就带上 `current` 里的 `item_ver`。事项关闭之后的重发不到这一步，由第 2 步回答：处理已经生效、只是回复没收到的，按重放返回；别人在新内容上做了同样的处理，也按重放返回，这不表示这个调用方的决定被执行了。
5. `schema_change` 的 `confirm`：在同一个事务里重新判断。草稿里凡按"从未被写入"编译的改动（只对从未被写入的表放开的结构改动，以及归入 `restructure_unused` 的各项，见 `schema_draft` 一节），所在的表在确认时已被写入，一律报 `draft_outdated`（`table_written`）；草稿带 `migrate` 时（`migrate` 在第一版之后，第一版里草稿带它报 `not_in_this_version`，见 `schema_draft` 一节），对试跑之后的新写入（迁移期间带旧 `sv` 的写入）重新求值，有失败的报 `draft_outdated`（`migrate_failed`）；草稿改 slot 名（`rename_slot`）而新名此时已被另一个 slot 用着（不分 ASCII 大小写），报 `draft_outdated`（`name_taken`，data-model「确认时重新判断」），新名被一个在整个 slot 的删除的宽限期内的 slot 占着时，与新建同名的 slot 相同，对用户会话报 `invalid_argument`（`name_pending_deletion`，附删除 ID 与到期时刻），对别的调用方照 `name_taken` 答；草稿收紧约束而没给 `backfill`，旧版其间写进了违反新约束的值，报 `draft_outdated`（`backfill_required`，明细同 `schema_draft` 的 `backfill_required`）；切换要按新规则填的派生表（新加的、改了规则的、依赖方重编的，data-model「schema 切换时怎么填」）在当前基础数据上求值出错（64 位整数溢出、结果超出字段类型的范围这类只因数据而起的错误），报 `draft_outdated`（`rule_eval_failed`）。五种都不产生任何事件，事项保持未决；切换会让一项仍待执行的删除不能再撤回时（data-model「删除 · 撤回与宽限期」），这五种都不是才报 `invalid_argument`（`pending_deletion_target`），附那些删除与最晚的到期时刻，同样不产生事件，删除执行或撤回之后同一份草稿可以再确认。五种里的草稿不能原样再确认：调用方 `reject` 这份草稿，或提交新草稿取代它（`backfill_required` 时带上 `backfill`；`rule_eval_failed` 时改规则，或先改掉那几条数据再确认）。`base_version` 不再核对：待确认的草稿所基于的版本就是确认时的当前版本——其间的任何切换都出自一份新草稿，而新草稿提交时先取代了它（它的事项随之关闭，再确认报 `item_closed`）。

- **触发的写入同样过 `ref` 目标的校验**（data-model「写入 ref 字段时」）：采纳候选、回到合并基、确认待确认写入（含确认一次撤回）时，这次将要生效的 `ref` 值按处理时的状态校验，不过报 `validation_failed`（`ref_not_found` / `ref_wrong_table`），明细不带 `op`、带 `table` 与 `field`；不产生任何事件，事项保持未决。
- `take_candidate` 在事项有多个候选时必须给 `candidate`（详情里候选的 `index`；下标在事项生命周期内不复用），否则 `invalid_argument`（`candidate_required`，附候选 `candidate_choices`：每个候选的下标、所在写入的操作号与写入者）。
- `evidence` 与 `note`：`resolve` 没有请求级证据，证据只有 `evidence` 与 `evidence_by_field`，不收 `evidence_refs`；`evidence_by_field` 的下标数的就是本次的 `evidence` 数组，处理触发写入时按字段指明那次写入的证据（第一版不收，报 `not_in_this_version`：第一版各种处理方式触发的写入的项都是搬运来的，按字段指明证据改变不了它们的来源；`migration_diff` 的 `set` 带值时才用得上）。`evidence` 每段存为一条源数据；带了 `note`、或处理会触发写入而没带证据时，解决请求本身（含 `note`）另存一条 `api_call`。**不触发写入的处理方式（`keep_effective`、`reject`、`keep`、schema 的确认与拒绝）同样如此**，所以 `note` 总有地方落、总能被隐私删除清掉。它们只是操作来源；事项详情的 `resolution.note` 从这条源数据回显，源数据被删后不再回显。既没带证据也没带 `note`、又不触发写入的解决不产生源数据。
- 结果：触发了写入时带 `write`（形状同写入回执的对应部分，含 `premise_affected`）；`schema_change` 带 `schema`：`confirm` 是已切换与新 `sv`（或迁移状态），`reject` 是 `switched: false`；`deletion` 的 `cancel` 带 `cancelled`（受影响行的新 `ver`、退回原状态的写入、恢复的事项、保持"已被取代"的事项、因已被当作基线而不退回的写入、此刻被多个有值的实体持有的键（`same_key`，见 data-model「撤回与宽限期」）、前提的变化 `premise_affected`）。
- **撤回时被重新判定的候选**（`cancelled.rejudged[]`，后续）：第一版不会出现——宽限期内受影响的行上不能解决事项，被删除去掉的候选撤回时回到仍未决的原事项，或随已关闭的原事项关闭。只有宽限期内也允许在受影响的行上解决事项时才会出现：删除曾从一个冲突事项里去掉某个候选，而那个事项在宽限期内已经被解决。撤回后候选回来，原事项的解决不动，候选按撤回时的当前值重新判定，一个候选一条：还有部分与当前值不同 → `reopened`，为它另开一个冲突事项（成因 `restored_candidate`，详情的 `related_item` 指回原事项；附新事项的 `id` 与 `item_ver`）；都与当前值相同、其中有指了证据的 → `corroborated`，成为佐证；都相同且没指证据 → `dropped`，不再是改动。后两种没有事项可处理，所以要在这里列出，调用方才知道那次写入最终没有生效。
- **只给用户会话的处理**（第 6 节）：slot 策略 `undo_revoke_others` 下，连接实例做只接受用户会话的 `confirm`、`take_candidate`、`take_previous` 或已标记事项的 `revoke`，报 `insufficient_scope`（`required_scope: "user_session"`）；策略的 `user_session_only` 留给用户的 `schema_change` 事项，连接 `confirm` 也一样。判定与处理在同一个事务里，按此刻的状态，在第 4 步之后；不产生事件，事项保持未决。
- **确认记录**另记 `via: "call" | "elicitation"`（`elicitation` 后续）：由外化面填写，调用方不能传，只作记录。

### `schema_draft`

这一版尚未提供的结构改动见「不收的改动」与 [`07-scope-v1.md`](07-scope-v1.md) 第 7 节。

#### 返回与结果

- 参数是 schema 文档（data-model「schema 文档格式」）；新建 slot 时 `base_version: null`。新提交的草稿取代该 slot 尚未确认的旧草稿（旧草稿的 `schema_change` 事项标已被取代，原因 `draft_replaced`）。
- **一次调用同时返回编译结果与影响预览**：回填了 ID 与推断结果的文档、逐项改动（改动码 `change`、类别、对旧版写入是否兼容、是否破坏性、是否可自动生效）、影响（受影响行数、派生值变化、按旧名字使用它的调用方、`migrate` / `backfill` 的试跑结果）。**这一版不计算使用方，一律按在用处理（进待确认）**：改已有 slot 的回执不给 `consumers`（给空列表就成了"没有使用方"的结论），"没人在用"也一律按在用处理。所以改名（`rename_unused`）一律要确认，`restructure_unused` 这一类也不会自动生效，这些改动都进待确认。
- **改名带上改之前的名字**（`rename_slot`、`rename_table`、`rename_field` 的 `from`；字段只给字段名）：取自草稿写在其上的那个版本，回执里与 `schema_change` 事项的详情里（切换前后）都一样；事件里不记，那个版本里没有这个名字时不给（绝不给 ID）。
- **派生值变化（`impact.derived_changed`）只在这次调用的回执里给**：草稿新增派生表、或改了派生规则（规则版本变了）的，逐张给出这张表在切换时填进多少行。编译时本来就要在当前数据上试跑新加的、改了的规则（求值出错报 `validation_failed`，data-model「派生表」），行数就取这次试跑：当场生效的，就是切换时填进的行数；进待确认的，是提交那一刻的数，确认时按确认那一刻的数据重新填，行数可能不同。之后读这个 `schema_change` 事项的详情不重算，详情里的 `derived_changed` 是空列表，不表示没有派生值变化；要看行数，看提交时的回执。没有这类派生表的草稿给空列表。
- **放不进 `slot_definition` 的文档**：`slot_definition` 在 MCP 上整份给出 slot 的 schema 文档，不分页（05-surfaces 第 3 节），文档超过结果预算的 slot，只用 MCP 的 Agent 就读不回、也改不了。草稿生效后的文档按下面的量超过预算、而 slot 现在的文档没有超过（新建的 slot 没有现在的文档）时，报 `too_large`（`schema_document`，`limit_bytes` 是预算，`actual_bytes` 是量），什么都不记。这是操作本身的规则，所有入口（HTTP、CLI 与 MCP）都一样，与调用方自己的限制无关。量是确定的，且不小于 MCP 为这份文档给出的文本：文档按 MCP 写 JSON 原文的写法（05-surfaces 第 5 节，超过 2,000 个字符的字符串照那里只显示前面一段）写出后的 UTF-8 字节数，加上前后各行的 5,000 字节（存储数据的提示、点名 slot 与版本及草稿的一行、删表与字符串只显示一段的说明、边界的两个标签、slot 策略的各行，其中设定策略的那一方的名字至多显示前 64 个字符，以及读这个 slot 时可能带的通知，至多三条，第 13 节）。它只取决于文档本身，不取决于入口、调用方的凭证、谁设定了策略或叫什么，所以同一份草稿从哪个入口提交回答都一样，名字再长也不占 slot 的额度。文档的 `base_version` 按它可能取的两个值中较大的量（草稿待确认时是 slot 现在的版本号，生效后是它自己的），所以刚好在预算之内的 slot，在版本号多一位时（9 到 10）可能拒绝一份什么都没加的草稿。它管的是整份文档，不只是其中某个键：这里的表数与字段数没有上限，说明与别名和展示名一样都可能撑满它。已经超了的 slot 不受这条限制，它的文档反正已经不能经 MCP 读回：草稿让文档变大还是变小，都不因文档大小被拒。
- 草稿与当前版本相比没有任何改动，报 `invalid_argument`（`no_change`，`param` 为 `document`），不产生任何事件、不占版本号。只相对于当前版本判：与待确认的那份内容完全相同的草稿（不在幂等窗口内，或换了 `task`）照常取代它、拿新的版本号。
- 改已有 slot 时的报错次序：slot 找不到或不在范围 → `base_version` 的写法 → 草稿过时（`draft_outdated`，`base_version`）→ 迁移进行中（`draft_outdated`，`migrating`，带 `current_sv` 与 `migration`）→ 其余。

  | `outcome` | 什么时候 |
  |---|---|
  | `applied` | 新建 slot（编译通过即生效，`sv: 1`）；或全部改动按 slot 策略都可自动生效。返回新 `sv` |
  | `pending` | 生成 `schema_change` 事项，附 `id` 与 `item_ver`；本回执已给出它的全部内容，算读到 |

- **一份草稿自动生效，当且仅当它的每一项改动都 `auto: true`**；否则整份草稿进待确认。一项改动 `auto: true`，当且仅当它所属的类别在 slot 策略的 `auto_apply` 里（types 5.3 的对应表），并且它不需要在写入过的表上重建物理表：**要在写入过的表上重建物理表的改动**，不论类别在不在 `auto_apply` 里，`auto` 都是 `false`；所以不论 slot 策略怎么设（`auto_apply` 里类别全开也一样），这样的改动都不会不经确认生效。它的迁移在一个写事务里构建并切换，期间这个租户的读写排队（data-model「物理做法」），这样的暂停只由确认触发。默认策略八类全开。slot 的策略是日志里它当前的那份全文（建 slot 时写下，用户会话可用 `policy.set` 改），一份草稿按它提交时当前的策略判定；策略不随内核里的默认策略变：策略里没有 `restructure_unused` 的 slot，这一类改动对它就是"要确认"，直到用户会话用 `policy.set` 把它加进来。改策略不追溯：已经开着的 `schema_change` 事项照旧待确认，只有之后提交的草稿按新策略判（第 17 节 `policy.set`）。

#### 从未被写入的表

- **从未被写入的表**（日志里没有任何一条以这张表为目标的基础写入；写过、行已全部撤销或内容已全部删除的都不算）上，下面这些改动放开：改表的时间类型（`change_time_type`）、增删改 `entity_key`（`change_entity_key`）、改 `granularity`（`change_granularity`）、`base` 改 `derived`（`change_table_kind`；反方向仍不支持）、字段与 `ref` 互转或改 `ref` 的目标（`change_ref`）、加 / 去掉 / 换来源键（`add_external_key` / `drop_external_key` / `change_external_key`）。表 ID 与字段 ID 不变。
  - 这张表最近 30 天也没有提交者以外的连接实例按名字读写过时，这些改动，连同同一张表上的 `drop_field`、`change_type`、`change_dimension`、`change_unit`、`change_precision`、`tighten_constraint`，`add_required_field`、`change_time_field`，都归入 `restructure_unused`，自动生效：没有值可丢，`class` 记 `metadata`，`destructive` 是 `false`，`migrate` 不必给。新增必填字段与可选改必填仍须给常量形式的 `backfill`。有别人读写过时要确认，影响的 `consumers` 列出他们。这一版不计算使用方，见「返回与结果」。
  - 依赖这张表的派生规则在同一次编译里按新定义重新编译；规则的输出没变的不另列改动。
  - 经 `restructure_unused` 生效的任何改动之后，带旧 `sv` 写这张表的写入一律被拒：`schema_incompatible`，`changed_fields` 给一项 `{field: "*", change: <改动码>}`，`"*"` 表示整张表。表被删（`drop_table`）之后，带删除之前的 `sv` 写它同样如此，`change` 是 `drop_table`。
  - 草稿等确认期间这张表被写入了：草稿里凡按"从未被写入"编译的改动都不再成立，确认时一律报 `draft_outdated`（`table_written`，见 `resolve`）。
#### 不收的改动

- **尚未提供的改动：改时区与改时间字段**。`change_timezone` 与 `change_time_field`，草稿里出现时整份报 `not_in_this_version`（`reason` 是 `not_implemented`），`param` 指到那个键（`timezone`、`tables/<i>/time/field`），不产生任何事件，表从未被写入时也是如此；上面"从未被写入的表"一条里讲到 `change_time_field` 的部分是设计。
- **尚未提供的改动：要在迁移构建之后才能试跑的派生规则**。在写入过的表上改被派生规则读的字段的单位或精度（依赖方规则要重编），草稿里出现时整份报 `not_in_this_version`（`reason` 是 `not_implemented`），`param` 指到那个键，不产生任何事件：依赖方规则要按换算后的值重新编译、试跑，这些值要到迁移构建时才有；表从未被写入时照常收，依赖方规则在同一次编译里重新编译，规则版本加 1，切换里按新规则重填（data-model「依赖方」）。把被派生规则读的基础表改成派生表，同样报 `not_in_this_version`（`not_implemented`），`param` 指到那个键：派生规则只读基础表；新加的派生表（含从未被写入的基础表改成的）读到同一份草稿在写入过的表上新增的，或改了类型、单位、精度的字段，也报 `not_in_this_version`（`not_implemented`），`param` 指到那张表的规则（`tables/<i>/rule/sql`）：这些字段的值要到迁移构建时才有，提交时没法试跑，先提交加字段的草稿、再提交加派生表的。在已有的 slot 上新增派生表、改已有派生表的规则或字段（含改分组键、缓存与读时计算互换；`change_rule`，要确认）、改派生表的说明与别名、把从未被写入的基础表改成派生表照常收：这些派生表在切换的事务里按规则填（data-model「schema 切换时怎么填」）。草稿里原样列出、没有改动的派生表照常收。新建 slot 时的派生表不受影响。
- **第一版不支持的键或改动**：`reextract`、`extends`、`compatibility`、`derived` 改 `base`；在写入过的表上改时间类型、增删改 `entity_key`、改 `granularity`、`base` 改 `derived`、`ref` 互转与改目标、换一组来源键（`change_external_key`）、改来源键字段的类型或收紧它的约束、改 `entity_key` 键字段的单位、精度或收紧它的约束。写入过的表上仍可以加来源键（键字段须是同一份草稿新增的字段）或去掉它，都要确认。草稿里出现时整份报 `not_in_this_version`，`param` 指到那个键，不产生任何事件；因为表已被写入而不支持的，`reason` 是 `table_written`。
- **第一版建 slot 时不收的派生规则**：用到 `saveslot_date` 的、分组键是 `decimal` / `quantity` 且小数位上界可能超出推断精度的（算法见 [`03-data-model/11-restricted-sql.md`](03-data-model/11-restricted-sql.md)「小数分组键」）。都报 `not_in_this_version`，`param` 指到那张派生表的规则（`tables/<i>/rule`），不产生任何事件。派生规则读读时计算的派生表，第一版同样报 `not_in_this_version`，`param` 是 `tables/<i>/rule/sql`。
- 字段上的 `migrate` 与表达式形式的 `backfill` 在第一版之后：第一版里草稿带它们，在任何表上都报 `not_in_this_version`（`param` 指到那个键），常量形式的 `backfill` 照做。设计上它们只能引用本字段的旧值与常量，只对带值的位置求值，空值原样带过去。

#### 文档的形式与校验

- **新建 slot** 对凭证的 slot 范围与 scope 的要求见第 12 节（限定了 slot 范围的凭证报 `insufficient_scope`，`required_scope: "all_slots"`）。
- 文档的形式不对报 `invalid_argument`，`param` 是文档里的位置（写法同明细的 `path`，如 `tables/0/fields/2/min`）：文档不是对象、键的 JSON 类型不对、出现不认识的键、字符串不是良构的 Unicode（含孤立的代理项，写不进日志）、枚举值不合内容规则（见 data-model「字段类型与取值范围」）（`malformed`），缺了必有的键（`missing`）。不认识的键不忽略：拼错的 `requried` 若被忽略，字段就悄悄成了可选。`param` 落在派生表的规则上（`tables/<i>/rule` 及其下的键，或写在表上而不在规则里的 `tables/<i>/sql`）时，`example` 给出一条完整的规则 `{sql, time_dependency}`；落在 `time_dependency` 上时另带 `allowed_values`，是第一版建 slot 收的取值（`none`、`bucketed`、`now`）。`min` / `max` 可以写十进制字符串（不带指数），也可以写 JSON 数字，但数字只收 ±(2^53 − 1) 之内的整数；带小数的边界一律写成字符串：JSON 数字解析之后，已经分不出调用方写的是哪个十进制数。
- 编译失败报 `validation_failed`（`schema`），`details[]` 逐条指出文档里的位置。`base_version` 不是当前版本、或迁移进行中，报 `draft_outdated`（带 `current_sv`）：**草稿过时一律最先报**，`base_version` 的写法查完就查它，草稿别处有什么问题都不看——调用方先要基于当前版本重新起草。有已有字段没匹配到、也没列入删除，报 `field_unmatched`。
- `drop_tables`、表的 `drop_fields` 收名字，也收 ID；一个字符串既是某一项的名字、又是另一项的 ID 时按名字。
- 表与字段先按 `id` 匹配，没带 `id` 的再在没被 `id` 认领的那些里按名字匹配。新增的表或字段用了同一份草稿里另一项改掉的旧名（A 改名为 B，同时新增一个叫 A 的），报 `validation_failed`（`name_renamed_away`），不猜这个名字指哪一个。
- 两项之间的冲突（重名、名字与别名相同）有一方是草稿列出的，报在列出的那一方上：草稿没列出的表不在文档里，报在那里调用方无处可改。两张表重名报 `duplicate_name`。一张表的名字与另一张表的别名相同：别名所在的表在草稿里列出时，报在那个别名上，`alias_invalid`（`reason: name`，同「别名」的规则）；没列出时没有别名的位置可指，报在列出那一方的 `name` 上，`duplicate_name`。由重名引出的、按这个名字的引用上的发现（`ref` 的目标）不另报。
#### 编译明细码

- 四个与数据有关的编译明细码：
  - `still_referenced`：要删的表或字段仍被依赖（被 `ref` 指着的表；被派生规则、`entity_key`、`external_key`、`time.field`、`duplicate_keys`、`together` 用到的字段）。`referenced_by` 列出依赖方：草稿里列出了它时给它在文档里的位置（如 `tables/0/fields/8`），没列出时给名字（`表.字段`，派生表给表名）。按改动之后的样子判：同一份草稿里把依赖方一并删掉或改掉即可。
  - `backfill_const_required`：新增必填字段、或把可选改成必填，一律必须给常量形式的 `backfill`，不看表里当时有没有行。表达式形式只对已有值的位置求值，没有旧值的位置只能由常量给值。
  - `backfill_required`：收紧 `min` / `max` 或删枚举值时，已有的行违反新约束而没给 `backfill`；附违反的行数与样例（`rows`、`samples`：样例至多 5 个，只给位置——行或实体——不给值；状态类表按实体计）。它与 `backfill_const_required` 的分工：改必填（新增必填字段、可选改必填）不看有没有行，看的是有没有常量形式的 `backfill`；其余收紧看的是有没有行违反。
  - `backfill_both_forms`：`backfill` 的常量形式与表达式形式同时给了；只能给一种（既收紧范围又改必填时只给常量）。
- 其余几个编译明细码何时出现：

  | 明细码 | 什么时候 |
  |---|---|
  | `description_missing` | 表、字段、派生字段没写说明（`description` 必填），或写成空串、全是空白；slot 的说明可以不写，写了是空串、全是空白时同样报它 |
  | `unknown_type` | 字段的 `type` 不是 types 4.2 的 `FieldType` 之一。明细带 `allowed_values`：全部 `FieldType` |
  | `entity_key_not_required` | `entity_key` 列出的字段不是必填字段 |
  | `unknown_reference` | 文档里按名字指向的东西不存在：`time.field`、`entity_key`、`external_key`、`together`、`duplicate_keys` 里的字段名，`ref.table` 里的表名 |
  | `key_not_applicable` | 键或它的取值用在不适用的类型或表上：`min` / `max` 不在 `integer`、`decimal`、`quantity` 上，`values` 不在 `enum` 上，`unit` 不在 `quantity` 上，`scale` / `rounding` 不在 `decimal`、`quantity` 上，`ref` 不在 `ref` 字段上；`entity_key` 不在状态类表上，`duplicate_keys` 在状态类表上；`time.field` 指的字段不是必填的 `date` 或 `zoned_datetime`；`ref.target` 是 `row` 而目标是状态类表，或是 `entity` 而目标不是状态类表；`ref.table` 指向派生表（`ref` 只在基础表之间）；派生表上写了 `time`、`entity_key`、`together`、`duplicate_keys`，基础表上写了 `rule`；派生字段上写了 `required`、`min`、`max`、`values`、`ref`，写了不是 `decimal` 的 `type`，或在 `decimal` 上写了 `unit`。类型不对的两处明细带 `allowed_values`：`time.field` 指的字段是 `["date", "zoned_datetime"]`，派生字段的 `type` 是 `["decimal"]`；`time.field` 指的字段不是必填时明细带 `reason: "not_required"`；类型与必填都不对时报两条 |
  | `out_of_bounds` | 取值越界：`min` 大于 `max`；`min` / `max` 超出类型的范围（`integer` 是 64 位有符号整数，`decimal`、`quantity` 的整数部分至多 18 位）；`scale` 不在 0–12；表没有字段；slot 有派生表却没有基础表（明细带 `min: "1"`）；租户的 slot、slot 的表（基础表与派生表合计）、表的字段超过上限（明细带 `max`；上限是临时值，见 open-questions「接口的数值与细则」）；枚举没有取值或超过 200 个，枚举值为空或超过 64 个字符；说明超过 500 个字符；`entity_key` 为空，`external_key` 不是 1–4 个字段，`together` 的一组少于两个字段，`duplicate_keys` 的一组为空。长度按码点数。明细的 `min` / `max` 是 `path` 处的值应落在的界，适用几个给几个，写成十进制字符串：说明 `max: "500"`；枚举的取值个数 `min: "1"`、`max: "200"`，单个取值 `min: "1"`、`max: "64"`；`scale` 是 `min: "0"`、`max: "12"`；`entity_key` 是 `min: "1"`；`external_key` 是 `min: "1"`、`max: "4"`；`together` 的一组 `min: "2"`；`duplicate_keys` 的一组 `min: "1"`；`min` / `max` 超出类型的范围时给类型的两头（`integer` 是 ±64 位，`decimal`、`quantity` 是 ±`999999999999999999.999999999999`）；`min` 大于 `max` 时报在 `…/max` 上，带 `min`（给的 `min`：`max` 至少是它） |
  | `duplicate_entry` | 同一个列表里重复的项：枚举值重复（区分大小写）；`entity_key`、`external_key`、`together`、`duplicate_keys` 的一组里同一字段出现两次；一个字段进了两个 `together` 组。名字相撞是 `duplicate_name`（名字与另一项的别名相同见上） |
  | `timezone_unknown` | slot 的时区未知：文档没写 `timezone`，或它不是认得的时区名：不是 `UTC` 或"区域/地点"的写法（如偏移量 `+08:00`、没有 `/` 的短名 `CST`），或不在所用的时区库里 |

- 来源键的编译明细码：声明在状态类表或派生表上（`external_key_table_kind`）；键字段的类型不是 `text`、`enum`、`integer`（`external_key_field_type`）；写入过的表上把已有字段声明为键（`external_key_existing_field`）；键字段出现在 `together` 里（`external_key_in_together`）。只声明了一个键字段时，`warnings` 给 `single_field_external_key`：多个来源系统写这张表时 ID 可能相撞。
- 派生表规则的分组键来自自由文本字段（`text`，不含 `enum`）时，`warnings` 给 `group_key_free_text`：分组键是用户原文，删除时随分组一起清除（data-model「派生行身份」）。
- 别名不合规则（超过 8 个、超过 64 个字符、规范化后为空、含换行或控制字符、首尾是空白、同一对象内重复、与同一作用域里仍可解析的名字相同）：`validation_failed`，明细码 `alias_invalid`，`path` 指到那一项，`reason` 指出违反的是哪一条（`count`、`length`、`empty`、`control`、`surrounding_space`、`repeat`、`name`，一项同时违反几条时按这个顺序取第一条；`count` 与 `length` 带 `max`）。
- 展示名不合 07「展示名」的规则（标签不合形式或规范大小写后重复、超过 4 种语言、空对象或空值、值超过 40 个码点、含换行或控制字符、首尾是空白、在作用域里按读者语言挑出来与另一个相同）：`validation_failed`，明细码 `label_invalid`，`path` 指到那一项，`reason` 指出是哪一条（`count`、`tag`、`tag_repeat`、`length`、`empty`、`control`、`surrounding_space`、`repeat`，按这个顺序取第一条；`count` 与 `length` 带 `max`）；值里有边界标记报 `untrusted_marker`。

### `delete`

这一版对 `delete` 与撤回删除（`resolve` 的 `deletion` · `cancel`）整次拒绝的情形见 [`07-scope-v1.md`](07-scope-v1.md) 第 7 节。

- 参数是 `confirm`（`deletion_preview` 返回的 `dc_`）；整个 slot 的删除还可以带 `immediate`（见下）。只执行，不预览。
- **判定顺序**：调用方当前看不全这个 `dc_` 绑定的 slot（第 12 节，含签发 `dc_` 之后范围被收窄）→ 与本服务没签发过的 `dc_` 同样回答，`invalid_argument`（`malformed`），排在一切之前，已执行过的也不重放，回答不透露它绑定了什么；这个 `dc_` 已经执行过 → 返回原结果，`replayed: true`；签名过期或恢复次数对不上 → `handle_expired`；影响范围内有晚于预览的写入 → `preview_outdated`（附新预览与新的 `dc_`）。
- 结果 = 按确认时的状态重算的预览内容，加回执另给的项。预览里有的列表回执里都有，上限与总数同预览：总量；逐行结果（另带新 `ver`）；因删除生效的写入、转为待确认的写入（另带生成的事项）、被取代的事项；清除的分组键（`group_keys_cleared`）；仍引用被删行的行（`dangling_refs`）；不会删除的内容；删除后不再支撑任何数据的源数据（`orphaned_sources`）；前提的变化（`premise_affected`）；本机模式的推迟执行（`local_deferred`）；连接实例做过、删除之后会去掉别的主体写下的段的事（`now_removes_others`）；本身没被删、删除之后读得到的日子变少的值（`now_shorter`）；本身没被删、删除之后会被某次冲突处理选定的值盖住的内容（`now_overridden`）；删除执行时会失去一段历史的行（`history_erased`）。另给：删除 ID（与宽限期内的 `deletion` 事项是同一个对象）、到期时刻、撤回方法；受影响的派生值；每处的状态与时间；删除后保留的元数据。受影响的行有来源键时同样给 `external_key_resync`。不宣称"已从所有备份删除"。
- 撤回走 `resolve`（`deletion` 事项、`cancel`）。撤销一行不是删除，用 `write` 的 `revoke`。
- **整个 slot 的删除**（`dc_` 绑定的是 `kind: "slot"` 的预览）：**只给用户会话**，连接实例报 `insufficient_scope`（`required_scope: "user_session"`），排在 `dc_` 的核对之后、执行之前。这个 slot 里有进行中的迁移时报 `invalid_argument`（`migration_in_progress`），不产生事件，等迁移做完或失败再确认。可带 `immediate: true`：不留宽限期，确认照常先提交，紧接着照到期执行做；回执的 `execution` 写明执行已完成（`executed`），或稍后由到期执行完成（`deferred`，如删表等不到锁）。已经执行过的 `dc_` 照第一条返回原结果（`replayed: true`），**只给用户会话**：不是用户会话的调用方在同一处得到与服务从未签发过的 `dc_` 相同的回答（`invalid_argument`，`malformed`），回答不透露这次删除、它的 ID 与这个 slot，因为确认之后这个 slot 对任何调用方都不存在。这个 slot 已被执行时，重放的回执不带 slot 的名字（`slot.name`，它已随删除清空），只带 `slot_id`；`immediate` 的回执执行已完成时同样不带，执行推迟时带（这个 slot 还没被执行，调用方就是确认它的用户）。重放的回执里 `execution` 是现在的执行状态：执行已完成就是 `executed`，即使第一次的回执是 `deferred`；它按这次删除认出，不按请求键认，请求键已随 slot 在执行时清空。重放的回执是不是立即删除的（没有 `cancel_with`、给出 `execution`），按确认事件自己记下的来判断，不按重放时的时间：它自己的 `target.due_at` 不晚于它自己的 `ctx.now`。恢复流程重新生成的确认，立即到期的（`restored_executed`）或重新生成时已过到期时刻的（`restored_pending`）算，给了新宽限期的（`restored_unconfirmed`）不算。重放的回执照第 14 节「重放返回什么」从日志重建：删除 ID、`seq`、到期时刻与 `items_closed` 取确认时的，这次删除的 `states` 给现在的（同事项只给当前状态）；`totals`、`pending_deletions`、`scoped_connections`、`affected_artifacts` 与 `not_deleted` 是按确认时的状态算的，日志里没有记，所以省略并列进 `omitted[]`，不按重放时的状态重算。结果是 `SlotDeleteResult`：按确认时的状态重算的预览内容，另给删除 ID、到期时刻、撤回方法（`slots.cancel_deletion`；`immediate` 时没有）、每处的状态与时间、删除后保留的元数据。从确认起这个 slot 对所有调用方不存在；宽限期 7 天，新建同名的 slot、或把别的 slot 改名成这个名字，对用户会话报 `invalid_argument`（`name_pending_deletion`，附删除 ID 与到期时刻）。用户会话列出这些删除（`slots.list_deletions`）、按删除 ID 查询状态（`slots.deletion_status`）。整个 slot 的删除没有 `deletion` 事项，不经 `resolve` 撤回。

### 抽取作业：`extract_claim` / `extract_submit`（后续）

第一版之后：本节整节不在第一版里，调用报 `not_in_this_version`。

规则（来源簇、翻译必须给全、因删除补抽、什么进差异清单）见 data-model「抽取作业」。

`extract_claim` 参数：`job`（可选；不给则领取本连接实例有权限的最早的作业）、`max_items`（可选；服务端另按字节预算裁剪）、`schema_digest`（可选：上次领取拿到的摘要）。同一连接实例 + `task` 有未过期租约时返回原租约。没有可领取的工作项时不报错，返回 `items: []` 与 `reason`：`none_available` / `job_ended`。

```json
{
  "lease": "ls_…", "expires_in": 900,
  "job": { "id": "jb_…", "kind": "migration_reextract", "slot": "health", "target_version": 3, "done": 120, "total": 2300 },
  "schema_digest": "sd_…",
  "target_schema": { "tables": [{ "name": "runs", "fields": [
    { "name": "effort", "type": "enum", "values": ["easy", "moderate", "hard"], "description": "主观强度" },
    { "name": "soreness", "type": "text", "description": "酸痛部位与程度" } ] }] },
  "instructions": "从原 feeling 与源数据原文中拆出强度与酸痛；原文没提就留空",
  "items": [{
    "item": "it_1", "table": "runs", "row": "r_01JC…",
    "writes": [
      { "op": "w_41", "intent": "insert", "source": "今天跑了 15 公里，腿有点酸，跑得很累",
        "old": { "feeling": "腿有点酸，很累" } }
    ]
  }]
}
```

- 第一次领取完整返回 `target_schema` 与 `instructions`；之后带上 `schema_digest`、且内容没变时省略这两项。
- `instructions`、`source`、`old` 里的文本值是 `UntrustedText`；`source` 为 `null` 时附 `reason: "evidence_deleted"`。

`extract_submit` 参数：

```json
{
  "lease": "ls_…", "model": "claude-…",
  "results": [
    { "item": "it_1", "writes": [{ "op": "w_41", "set": { "effort": "hard", "soreness": "腿有点酸" } }] },
    { "item": "it_2", "skip": { "reason": "no_content" } }
  ]
}
```

- `model`：可选，自报的模型名，记进日志、只作参考。
- 每个工作项过一遍写入的确定性校验；失败的逐项给出原因，租约内可重交；部分提交允许，按 `(lease, item)` 幂等。跳过原因码只有 `no_content` / `ambiguous`。
- 结果：已接受 / 校验失败 / 已跳过的工作项数，作业进度，是否还有可领取的工作项。
- 迁移已放弃或已切换后，用原租约提交报 `lease_expired`，附 `reason`。

## 11. 领域错误

错误对象的形状、每个错误码附带的字段、哪些操作会返回哪些错误码，见 types 第 9 节。

- `code` 与附带的结构化字段由契约定义；人读的说明与下一步由外化面按这些字段渲染。
- **一次写入整体要么全部记下、要么全部拒绝**：有 op 违反确定性校验时整个请求不生效，只返回错误；`details[]` 逐条定位到 op 与字段。
- **被拒的写入不产生事件，也不去重**（第 14 节）。
- **冲突不是报错**：`ver` 对不上、且改到同一冲突单元时，写入记为候选，回执 `status: pending`。
- **不存在与不可见报同一个错误**：可见范围外的东西对这个凭证与不存在完全相同（可见范围见第 12 节）。目录里不出现；`notices` 只按可见范围计算；名字解析只在可见范围内做（第 1 节）；冲突、同值、高影响、疑似重复的判定不因范围而变。
  - 按名字引用的（表名、字段名）：报该操作对不存在的名字本来报的那个——`query`、`history`、`write`、`catalog` 报 `unknown_table` / `unknown_field`，`sql` 报 `sql_rejected`（`unknown_name`）。
  - 按 ID 引用的（行、实体、事项、源数据、草稿、一次读取）：`not_found`，与 ID 不存在相同。写进参数里的行 ID 也一样：`ref` 字段的值指向不可见的行报 `validation_failed`（`ref_not_found`），前提指向不可见的行报 `not_found`；`ref_wrong_table`、`cross_slot` 只在目标可见时才报，否则"这个 ID 在别处存在"就从错误码里漏出去了。
  - 按名字或 ID 指定 slot 的参数（`catalog` 的 `slot`、`sources` 与 `pending` 的 `slot` 过滤、`policy.get` 与 `policy.set` 的 `slot`、`connections.issue` 的 `slots`）：`not_found`（`slot`）。
- **`nearest`**（`unknown_table` / `unknown_field` 附的最接近的名字）只从可见的名字里取。别名与请求里那个名字按 `keymatch@1` 的折叠（data-model「相近的键」）比较后相同的对象，其**名字**排在最前；其余按与请求里那个名字在 `keymatch@1` 折叠之后的编辑距离从小到大排，相同时按名字的 `C` 排序（按码点）；最多给 3 个。返回的是名字，不是别名文字，所以报错里不出现不可信文本。不带 slot 的表名，几个 slot 里同名的表算一个名字，它们的别名合在一起比较。例外是 `reads.list` 的 `table` 过滤：它认的是读取记录里出现过的表名，即表现在与以前用过的每个名字，后来改了名或删掉的表也算；`nearest` 只按这些表名给，不借别名。

| `code` | 什么时候 |
|---|---|
| `invalid_argument` | 参数缺失、格式不对、互斥的参数同时给、模式与参数配错；表名有歧义；`changes` 以派生表为目标；`revert` 的目标不对；时间参数用在不适用的表上、粒度不对；多候选时没给 `candidate`；引用待删除的源数据；宽限期内对受删除影响的行做决定（解决事项、`undo`）；预览跨 slot；同一显式幂等键配不同的请求内容；证据下标越界或映射为空；运算符不适用于字段类型；按来源键写入的写法不对、同一请求里同一个来源键出现两次、补键时键已被占用或不能转移、让出了键的行要重新存在；前提用在不能带的 op 上、指向自己、指向历史版本或别的 slot；签发时 slot 列表为空；导入的目标租户不是空的。细分见 `reason` |
| `unknown_table` / `unknown_field` | 名字不存在，或不在可见范围内（含前提里的表与字段）；附最接近的名字 |
| `not_found` | 行 / 实体不存在、已被删除或不可见（含前提指向的行）；事项、源数据、草稿、连接实例、读取不存在或不可见；指定的 slot 不存在或不可见（`slot`）。被宽限期内的删除整行去掉时附全部相关删除的 ID（`deletions`），不回显内容 |
| `revoked` | 事件类表、无时间表上写到已撤销的行（含重申、清除前提的目标行）。按来源键命中已撤销的行不报错，那个 op 被跳过 |
| `derived_readonly` | 写派生表；附它的基础表 |
| `validation_failed` | 写入的类型、单位量纲、范围、必填不符，`ref` 的目标不存在或不可见，写入或按来源的删除触发的派生刷新求值出错（`rule_eval_failed`；删除的 `details` 点名派生表），迁移进行中带旧 `sv` 的写入对新版求值转换表达式失败（`migrate_failed`，`path` 指到那个 op 的那个字段，按新版本重读再写）；schema 编译失败（含来源键与别名的规则） |
| `read_first` | 没带 `ver` / `item_ver` / `sv`（含前提里的 `ver`）、也没有可兜底的读取；`since: "my_last_read"` 而没读过 |
| `schema_incompatible` | 带回的 `sv` 之后，所写字段发生了不兼容变化；或所写的表经 `restructure_unused` 改过结构、或已被删（`changed_fields` 给 `"*"`） |
| `too_large` | 证据段或请求超上限；超出写入准入阈值（第一版不报，见第 5.4 节「写入准入」）；不可分页的结果超出外化面的结果预算；一个 op 的前提超过 16 条，或前提目标已被 1,000 条有效声明指向 |
| `sql_rejected` | 受限 SQL 校验不过（含引用了不存在或不可见的表、类型或单位不合、超出上限），或执行时求值出错（`runtime`） |
| `sql_timeout` | 受限 SQL 执行超时 |
| `draft_outdated` | 草稿的 `base_version` 不是当前版本，或迁移进行中；确认时草稿所改结构的那张表已被写入（`table_written`），`migrate` 对试跑之后的新写入求值失败（`migrate_failed`），草稿要改成的 slot 名已被另一个 slot 用着（`name_taken`），草稿收紧的约束被其间写入的值违反而没给 `backfill`（`backfill_required`），或切换要填的派生表在当前数据上求值出错（`rule_eval_failed`） |
| `field_unmatched` | 草稿里有已有字段没匹配到、也没列入删除 |
| `confirmation_mismatch` | 解决事项时绑定的内容对不上；恢复备份或导入之前拿到的 `item_ver`；执行待确认的 `policy.set` 或 `connections.update` 时，策略或范围已不是记下的（[`13-web-viewer/08-reverification.md`](13-web-viewer/08-reverification.md) §3.1） |
| `partially_shown` | 写入用来自调用的值替换一个超过外化面显示上限的 `text` 值，而 op 没带 `acknowledge: ["discard_unseen"]`（5.1） |
| `item_closed` | 事项已用不同处理方式解决、已被取代，`deletion` 的宽限期已过，或整个 slot 的删除已撤回而日志里没有这次撤回（同一处理方式重发是重放，不报错）；待确认的操作已不在等待（[`13-web-viewer/08-reverification.md`](13-web-viewer/08-reverification.md) §4） |
| `preview_outdated` | `dc_` 绑定的影响范围内有晚于预览的写入，或预览之后 slot 的 schema 切换过 |
| `referenced`、`lease_expired`（后续） | 删除证据被引用挡住；抽取租约失效 |

---

# 第二部分 · contract（对外封装）

## 12. 调用方：凭证与 scope

**三类凭证**（第一版单节点，没有节点凭证）：

| 凭证 | 谁持有 | 能做什么 |
|---|---|---|
| 用户会话 | 人：本地由 `saveslot init` 生成，服务器模式经 CLI 登录 | 一切，包括签发与吊销连接实例、审计、导出 |
| 工作台会话 | 人，在部署方自己的前端里：凭身份声明换来的 15 分钟的用户会话（[`05-surfaces.md`](05-surfaces.md) 第 15 节） | 同用户会话，只是签发连接实例（人刚登录过时，限度之内可直接签发）、放宽 slot 范围、改 slot 策略、导出只能发起，也不能批准它们（[`13-web-viewer/08-reverification.md`](13-web-viewer/08-reverification.md)） |
| 连接实例 | 一个 Agent 或脚本（本地：写进 MCP 配置的令牌；远程：一次 OAuth 授权，或用户会话签发的静态令牌——给走不了 OAuth 的脚本） | 按 scope 与 slot 范围 |
| 网页会话 | 人，在网页查看界面里：服务器模式经服务来源的登录换得，本机经 `saveslot open` | 主体是用户，只对 `/web/…` 有效；操作是一个收窄的集合；签发连接实例、放宽 slot 范围、改 slot 策略、导出只能发起，确认之后才执行（[`13-web-viewer/02-sessions.md`](13-web-viewer/02-sessions.md)、[`13-web-viewer/08-reverification.md`](13-web-viewer/08-reverification.md)） |

- actor 一律由凭证得出，请求里不能填。确认与数据真实性委托给调用方，见 architecture §3。
- **scope**（签发连接实例时选）：

  | scope | 允许 |
  |---|---|
  | `saveslot.read` | 全部读操作（含 `deletion_preview`、`policy.get`；整个 slot 的删除的预览另要 `saveslot.delete`） |
  | `saveslot.write` | `write`；`resolve` 中 `saveslot.write` 的组合 |
  | `saveslot.schema` | `schema_draft`；`resolve` 中 `schema_change` 的处理 |
  | `saveslot.delete` | `delete`；`resolve` 中 `deletion` 的 `cancel`；整个 slot 的删除的预览（确认、撤回、列出与状态查询只给用户会话） |
  | `saveslot.artifact` | `artifact.create`、`update`、`restore`、`delete`（第 18 节）。能写数据不等于能改用户看到的视图，所以单设 |

- **scope 的默认值**：
  - `connections.issue`（含本机 `saveslot setup` 与 `saveslot connect`）没给 scope 时，默认 `saveslot.read saveslot.write saveslot.schema`：能读写、能新建 slot，不能删除。
  - 一次 OAuth 授权请求没有请求 scope 时，提供全部五个 scope（`saveslot.read saveslot.write saveslot.schema saveslot.delete saveslot.artifact`），授权页上都预选，用户去掉不给的；持有 `saveslot.delete` 的应用确认删除时不再问用户（[`05-surfaces.md`](05-surfaces.md) 第 15 节）。
  - `connections.issue` 上 `saveslot.delete` 与 `saveslot.artifact` 总要显式加上（脚本与连接器用不到 `saveslot.artifact`）。
  - 加入 `saveslot.artifact` 之前签发的连接实例、授权过的宿主都没有它；scope 签发后不能改，要用 Artifact 得重新授权或重新签发。

- **每个连接实例都必须有 `saveslot.read`**：写入要先读（`ver`、`sv`、事项详情），没有读权限的连接实例走不通任何流程。签发时不含 `saveslot.read` 报 `invalid_argument`（`missing_read_scope`）。只读的连接实例就是只有 `saveslot.read`。
- **授权 = scope × slot 范围**：slot 范围是"全部"或"一个 slot 列表"，签发时给出（`connections.issue` 的 `slots`，不给 = 全部），之后可以由用户会话修改（`connections.update` 的 `slots`，见下）。同一组 scope 对范围内的每个 slot 一样；要"A 可写、B 只读"就签发两个连接实例。slot 是凭证授权范围的最小单位；表级、字段级的数据权限是后续（open-questions「数据权限的表级、字段级」）。用户会话的范围恒为全部。
  - **范围外的 slot 对这个凭证与不存在完全相同**：各处的表现与判定规则见第 11 节「不存在与不可见报同一个错误」。
  - **范围是"全部"时包括之后新建的 slot**；范围是列表时，之后别人新建的 slot 不纳入。
  - **限定了范围的凭证不能新建 slot**：报 `insufficient_scope`（`required_scope: "all_slots"`），不论草稿里的 slot 名是否与某个不可见的 slot 重名。建出来的 slot 不在它的列表里，它自己都看不见；先由用户会话或范围为"全部"的连接实例建好，再签发限定到它的凭证，或把它加进已有凭证的范围。凭证同时没有 `saveslot.schema` 时先报缺 scope：先查动作，再查范围。
  - 范围的权威在日志里（主体登记事件与改范围的事件），服务层按它构造调用上下文的可见范围。
- **slot 范围签发后可以改，scope 不能改**：
  - **改范围**：用户会话调 `connections.update`，给 `slots`（slot 名或 `slot_id` 的数组，或 `"all"` 表示全部）。可增可减，列表与"全部"可以互转；空数组照旧报 `invalid_argument`（`empty_slots`），要收回全部访问就吊销。恢复备份时恢复流程补回的范围可能为空（09 §5.3）：这个连接实例照常能认证，看不到任何 slot，直到用户改它的范围或吊销它。不换令牌，OAuth 的访问令牌与刷新令牌照常用。**从这个连接实例的下一个请求起生效**，与吊销相同；鉴权时已经定下范围、正在处理的请求按原来的范围做完。去掉的 slot 从那时起对它与范围外的任何 slot 一样，之前拿到的句柄、游标也不例外：按原回执重放之前先核范围（第 5.4 节、`resolve`、`delete`，以及改 slot 的 `schema_draft`，第 14 节），翻页位置绑定范围（第 15 节；`activity` 的位置不绑，第 10 节）。宿主手里的服务器 `instructions` 可能还列着旧的 slot 名（surfaces 第 11 节），以 `catalog` 为准。连接实例不能改自己的范围（管理类操作只给用户会话，第 17 节）。
    - **放宽不用回到授权页**：经远程授权的连接实例，也可以放宽到授权页上所选的范围之外。能改范围的只有用户会话，与在授权页上同意的是同一个用户，放宽就是他的同意；应用自己改不了，也不会被告知。
    - **重新授权得到的是一个新的连接实例，范围在授权页上重新定**，原来那个不变；`connections.list` 里两个都在，用户可以收窄或吊销其中任何一个。这个应用现在的连接只有选中的几个 slot 时，页面预先勾上那几个，不会不改就变成全部；怎么认、认不出来的怎么办，见 surfaces 第 15 节「选 slot 范围」。
    - **恢复备份之后**范围回到备份那一刻：恢复出的日志里没有备份之后的改范围事件，服务层按日志里的范围构造可见范围。备份之后收窄的范围因此会被放回去，与备份之后吊销的连接实例回到未吊销相同（#381）。
  - **scope 签发后不能改**：要改就吊销后重签。远程授权的 step-up（越权后重新授权）得到的是一个新的连接实例，原来那个不变。来源键的唯一范围是表、不含连接实例，换一个连接实例接着同步不会重复新增。
- **声明"外部权威"级别的权限**（后续）：将来开放 `external_authority` 时，它是用户会话在签发时授予连接实例的一项权限，与 scope、slot 范围一同记在主体登记事件里（第 3 节）。
- **凭证失效**：令牌缺失、无效、已吊销、会话过期，一律 `unauthenticated`，`reason` 区分四种情形（第 16 节）。吊销立即生效。
- **账户停用**（服务器模式）：租户属主的账户被停用期间，这个租户的全部凭证认证时都被拒，不打开租户。用户会话与网页会话随停用结束：报 `unauthenticated`（`invalid`），账户重新启用后也不恢复。连接实例报 `unauthenticated`（`account_disabled`）；日志里不写吊销，它们的凭证也不删，账户重新启用后照常可用。账户状态由身份提供者给出（architecture §12），它不认识这个账户时按凭证无效（`invalid`）处理。
- **吊销之后留下什么**：吊销只让这个凭证此后的请求被拒，不触发任何删除，也不改动已有的数据。它写过的数据 `actor` 不变；结果里的 `Actor.name` 照旧是它的名字，`Actor.state` 是 `revoked`，文本渲染时名字后标"已吊销"。它的名字**仍然占用**：同一用户下不能再签发同名的连接实例，历史里同一个名字只指一个主体。它发起而尚未处理的事项（冲突、待确认、已标记、schema 变更、宽限期内的删除）照常保留，由用户会话或其他有相应 scope 的连接实例处理；宽限期内的删除照常到期执行。读取记录里它的读取照常参与影响查询。
- **停用的主体**：导入到空租户（第 17 节）把导入前登记、仍有效的全部用户主体与连接实例置为停用（`system` 除外；已吊销的保持已吊销）。停用的主体不能认证，第一版不能恢复；它写过的数据、发起而未处理的事项，与吊销之后留下的完全一样；`Actor.state` 是 `disabled`，文本渲染时名字后标"已停用"，名字同样仍然占用。`connections.list` 里的连接实例同样带 `state`（`revoked` / `disabled`）。

## 13. 任务、分页与附带信息

- **`task`**：除管理类操作外，所有操作都有可选的任务标识，自报，用于关联同一任务的读写；参与兜底（第 2 节）与服务端请求键（第 14 节）。
- **分页**：`limit` 默认 20、上限 200；`cursor` 是不透明句柄（第 15 节）。结果给 `total` 与 `next_cursor`。外化面按自己的结果预算提前截断时另给 `truncated`，截断点就是页边界：`next_cursor` 从没显示的第一行开始。
- **`detail`**：`concise`（默认）/ `detailed`（每行另给最近一次改动的操作号与记录时间，每个字段的 ID、来源级别、字面命中；`ref` 字段附被引用行的摘要；这一行当前生效的全部前提声明，含没变的，读方据此看"这一行站在什么上"）。字段的字面命中按它仍在的值来源里的各段汇总：任一段命中为 `hit`，否则任一段未命中为 `miss`，否则 `na`（全部不适用、没有段，如值出自 schema 常量或为空）；来源级别取命中那些段与 `page_action` 各段里最高的声明级别，两样都没有时不给（`page_action` 不核对字面，它的级别直接算数）。被引用行的摘要是它在同一读取位置可见的全部字段值，与直接读它时同形；状态类实体取读取那一刻的值（`query` 是求值时刻，`as_of` 是那个记录时刻）；目标表不可见、目标已撤销或不存在、那一刻没有值时不给；读出摘要的被引用行记入这次读取的读取记录（同一连接实例与 task），但不作 `ver` 的兜底，也不算 `my_last_read`：摘要不是整行，读方没见过那一行的其余字段与它的 `ver`。前提声明的目标表不可见时只给 `hidden`、`state`、`since`、`fields`，与 `Marks.premise_changed` 同；不设上限，排序与 `fields` 的投影同 `Marks.premise_changed`（变了的在前，没变的在后）。只在返回行的地方有：`query`，以及 `history` 的 `as_of`。派生表（读时计算的与存储的）上 `detailed` 报 `not_in_this_version`：派生行没有自己的操作号、记录时间与字段来源可给。
- **`warnings[]`**：与本次调用的某个部分有关的结构化提醒；码表见 types 第 7 节。
- **`notices[]`**：与本次调用相关的提示，最多 3 条；码表见 types 第 7 节。几种提示的次序是 `deletion_overdue`、`migration_progress`、`schema_updated`、`pending_items`，同一种之内按各自的次序；合起来超过 3 条时按这个次序截断。每一种提示都只按可见范围计算，范围外的 slot 不出现在任何提示里。"相关"指本次调用涉及的 slot：`catalog` 列出或点到的 slot、`query` / `history` 读的表所在的 slot、`write` 写的表所在的 slot、`resolve` 处理的事项所在的 slot、`schema_draft` 新建的 slot。提示按此刻的状态算，计算本身不记进读取记录；报错的结果不带提示。`deletion_overdue` 只针对按来源的删除：整 slot 删除过了到期时刻、尚未执行时，由 `slots.deletion_status` 与 `slots.list_deletions` 的 `overdue` 标出，它的 slot 不被任何调用涉及。
- **`replayed`**：幂等重放时为 true。
- **调用 ID**（服务器模式）：每次契约调用有一个 ID（`call_` 加 32 位十六进制）。HTTP 面用应答头 `Saveslot-Call` 把它回给调用方（[`05-surfaces.md`](05-surfaces.md)「HTTP」），与部署方开启的调用记录里那一条的 `call` 相同（architecture §9「调用记录」）。它不在结果里；MCP 上不给。只增不改：不认识这个头的客户端不受影响。

## 14. 幂等

- **写操作一律服务端幂等**（`write`、`resolve`、`schema_draft`、`delete`，以及 Artifact 的写操作，第 18 节）。
  - 没给 `idempotency_key`：请求键 = 调用方 + `task` + 规范化后的请求内容。
  - 给了 `idempotency_key`：请求键 = 调用方 + 该键。
  - **调用方**是连接实例；凭用户会话调用时是这个用户会话。
  - **规范化**：对调用方发来的请求体做 JCS（RFC 8785）编码，不含 `task` 与 `idempotency_key`，**不含服务端兜底补上的 `ver` / `sv` / `item_ver`**。所以隔了一次读取、原样重发的请求仍是同一个请求键。
  - **JSON 数字在规范形里的写法看通道**（第 1 节）：SaveSlot 自己解析请求体的通道按数字在请求体里的原文写；经宿主解析的通道拿到的是双精度数，按 JCS 的数字写法写。所以同一个请求体经 HTTP 与经 MCP 发来，规范形可能不同（`1.50` 与 `1.5`），是两个请求键；同一通道上的原样重发不受影响。
  - **例外一：前提的版本**。请求里给出的前提版本照原样在请求内容里；**兜底取得的前提版本不进请求键**，键命中之后再比。"前提又变了、再核对一次、请求体逐字不变"是重申的正常用法：不比，第二次重申会在窗口里被当成第一次的重放，返回一个过时的 `state: current`。而这个版本可能正是这次请求自己写出来的（前面或后面的 op 改了前提的目标），算进键里，重发就认不出原来那次、再写一遍。所以键命中一次操作后，逐条比兜底取得的前提：
    - 目标与当时记下的相同，且现在兜底得到的版本就是当时记下的那个：前提没变。恢复计数不同的两个版本，都仍按自己的操作号读（第 15 节）、操作号也相同，才是同一个；有一个改按恢复点读的，不当作同一个，按新请求处理。
    - 目标与当时记下的相同，且现在兜底得到的版本就是那次操作写出来的：前提没变，只有一种例外。那次操作时前提已被别人改过（回执给的是 `changed`，`since` 不是那次操作自己），而调用方在那次操作之后读过这个目标：前提变了，调用方这时已经读到那次改动，要重新核对。取自读取的版本还要仍按自己的操作号读（第 15 节）；改按恢复点读的，不当作那次操作写出来的，按新请求处理。
    - 现在定位到另一个目标，或定位不到：当时的目标与现在的目标在那次操作之后都没有变过，前提就没变（是那次操作自己改的）；有一个变过，就是变了。因为几个有值的实体同持这个键而定位不到时（`entity_key_shared`），它们每一个都算现在的目标。
    - 每条都没变，是重发，返回那次的回执；有一条变了，按新请求处理，照常检查，该拒绝的照常拒绝。别人改过前提、而调用方还没有读到，兜底得到的版本没变，仍是重发。
    - 同一个键下有几次操作时，只与最近的一次比。最近的那次已被删除的，前提没变就按重放给 `original_deleted`；不越过它去比更早的。
    - 只对前提这一处；写入目标兜底补上的 `ver` 仍不进规范化。显式幂等键不受这一条影响：它照键与请求体重放，不看前提版本，所以同一个键、请求体逐字不变地再发，即使前提在两次之间变过，返回的仍是第一次的回执；要重新核对，换一个键。带前提、又没给显式键的请求，要先按当前定义解析请求，才能查它的键、比它的前提；中间隔了一次表结构切换，而切换删掉或改掉了它用到的名字时，重发就按当前定义被拒，拿不到第一次的回执。要让这样的重发也能命中，调用方带上显式 `idempotency_key`：显式键只看键本身。
  - **例外二：只含按来源键 op 的请求不计算服务端请求键**，不论在不在窗口内，重发都逐条三方比较：来源键本身就让重发幂等，同样的内容再交一遍得到 `unchanged`。显式 `idempotency_key` 照样可用：请求产生了事件时照旧记下；请求没产生事件时不被记下，重发按来源键重新判定，结果相同。含普通 op 的请求照旧计算请求键（按原始请求体，其中按来源键 op 的内容同样在内）；连接器把按来源键的 op 与普通 op 分开请求即可。
  - 两个例外作用于不同的请求：按来源键的 op 不能带前提。
- **窗口**（服务层策略，经调用上下文交给内核，K13 不变）：**显式 `idempotency_key` 24 小时；服务端算出的请求键 10 分钟**。窗口外的同内容请求是新请求；同一件事被记了两次由来源键（同一条外部记录再交一遍是更新或无操作）与 `duplicate_keys`（两行是不是记重了）发现，不靠幂等。
- 同一显式键配不同的请求内容：`invalid_argument`（`idempotency_key_reuse`）。为此显式键另记一份请求内容指纹，指纹是内容，随证据删除（architecture K13）。
- **只对产生事件的终态结果去重**：`saved`、`pending`（以及后续的 `job`）。**被拒的写入不产生事件，也不去重**：重发时按当时的状态重新校验（例如先按 `read_first` 读过之后原样重发，会正常执行）；`rate_limited`、`unavailable` 这类暂时性错误同样不记。
- **恰好一次由内核保证**（architecture K13）：请求键随写入同一事务记下、查重；崩溃后重发也不会写两次。请求键是内容，随该写入的证据删除一起删；物理删除前已列入待删除的请求键照样命中，结果带 `original_deleted`，不重新写入（data-model「撤回与宽限期」）；所在 slot 被整个删除、在宽限期内的，照第 5.4 节报 `unknown_table`，不给 `original_deleted`。
- **重放返回什么**：`replayed: true`，没有新写入。回执按日志重建：操作号、每个 op 的逐字段结果、当时得到的 `ver`、新建的行 / 实体 ID、当时生成或并入的事项 ID。按日志重建不出的部分省略并在 `omitted[]` 里列明：`affected_reads`；派生值的改前改后值（`derived_values`；此时 `derived[]` 为空，`derived_total` 按日志里这次操作的派生写入条数给，与首次回执按字段条目计的口径不同）；逐字段结果里的改前值——日志不记写入前的值，它所出自的贡献已被删除时取不回（`before_values`）；`undo` 跳过的部分的区间（`skipped_spans`）；被删除拿走的内容（`deleted_content`，见下一条）；没进事件的按来源键 op（`unrecorded_ops`：这些下标只给 `op_index`，`external_key_summary` 里 `unchanged`、`skipped` 两项的计数也不给）；`existing_keys` 与 `similar_keys`（取值 `existing_keys`；两者由写入那一刻的状态算出，不进事件）。无操作字段的区间与解析结果（`resolved` 里它的那一项）首次回执和重放都不给：日志里只留了它的字段名，没有区间。警告（`warnings`）一律不给，也不列进 `omitted`：警告是写入那一刻附带的提示，不进日志，重放只还原日志里有的东西；逐字段结果里的 `merged` 由日志里的所见版本与行的版本算出，照给。不按当前状态重算这些部分：那会让同一请求的两次回执不同。**重放与首次回执用同样的版本**：表名、字段名与回执的 `sv` 照请求的 `sv`（调用方带的或兜底取得的，data-model「旧名字还认多久」）；逐字段结果的 `before`、`after`、`resolved`，冲突的 `previous`，按写入那一刻生效的版本（覆盖这次操作的版本）读，值、单位、精度照那一版，即落账的样子（`quantity` 自带单位，小数自带位数）。请求的 `sv` 就是写入时的当前版本时，两者是同一版；请求那一版里没有的表与字段（之后才加的，如 `derived[]` 里的派生表）用写入那一刻的名字。其间有切换改了单位、精度、名字或删了字段、删了表，也照这两版的定义与物理表（退役表）读，不换算成重放时的当前版本（data-model「返回契约」）。两次都给出的部分，次序也相同：对象里各项的先后由回执的内容定，不随存储读出的次序变，所以首次回执与重放里同样的部分逐字节相同。`notices` 不在此列：它按重放此刻的状态算，提示讲的是现在，本来就不进日志。前提的部分（`premises`、`premise_covered`、`premise_affected`）记在元数据里，可以完整重建，标记状态是当时的。事项只给**当前状态**（未决 / 已解决附处理方式 / 已被取代），不给 `item_ver`；回执里的 `ver` 与事项都不算读到、不参与兜底。
- **删除之后的重放**：除上一条写明的几处外（警告一律不给；事项的状态与 `notices` 按现在给），重放回执里的每一项，要么与首次回执相同，要么不给并列入 `omitted`。不用剩下的内容拼，不按删除后的状态重算，也不用缺省值顶上；被删除拿走一部分，也不是报 `internal` 的理由。
  - `deleted_content` 列的是被删除（待执行或已执行）拿走的内容，不论它是这次写入自己的，还是回执引用的别的写入的：缺省终点停在的、别的写入给出的起点；候选当时比对的值；`undo` 写回的旧值。`original_deleted` 只在这次写入本身被删时给；有 `deleted_content` 而没有它，说明这次写入还在。被拿走的改前值列为 `before_values`。
  - 逐字段结果的每一段连同它的 `result` 保留，读不到的键不给：`valid`、`after`，以及候选与待确认部分的 `item`、`effective`、`current_ver`、`by`、`previous`、`impact`。连 `result` 都认不出的那一段不给。由几部分合成的键（`previous`、`impact`、`resolved` 里一个字段的那一项）缺一部分就不给；`next_change` 的值（或没有值）出自被删内容时，连同日期不给。`entity_key` 与 `external_key` 要么完整给出，要么不给。
  - 从这一行当时的状态读出的项（`ver`、`current_ver`、`effective`、`by`、`next_change`、`filled`），认不出还是不是当时那个时不给：这次写入之后确认的删除碰过这一行，执行时把版本表在那里抹掉了；或在它之前确认的删除在它之后执行，把这一行的版本并到了确认那一刻。日志能证明这次写入开了版本时，`ver` 照给。这次写入之后确认的删除列出了这一行上更早的贡献时，`filled` 不给。
  - `status` 按这次写入生成或并入的事项判定，与首次相同。`outcome` 与 `external_key_summary` 所依的部分没有给出时，它们也不给。
  - 给出的 `ver` 就是首次回执的那个，带它写入与带任何旧版本一样判：删除待执行时，之后没被别人改过的字段照常合并；执行之后，要先重读这一行才能写（07-scope-v1 §3.4）。
- 窗口内真的又发生了一笔内容与证据都一字不差的写入时，调用方要带一个不同的 `idempotency_key`；否则按重发处理。
- 同一请求键的请求还在执行时，后到的等待前一个的结果，不并行执行。
- `resolve` 对已解决事项、同一处理方式的重发返回原结果；其中触发的写入（`write`）按上面写入重放的规则重建，重建不出的部分同样列在 `write.omitted[]` 里，`derived_total` 同样按派生写入条数给；同一 `dc_` 的 `delete` 重发返回原结果，同样按日志重建（见下一条）；整个 slot 的删除，日志里没记的部分省略并列进 `omitted[]`（第 10 节 `delete`）。
- **删除与撤回的回执重发时**，给出的每一项都与首次相同，`ver` 与 `item_ver` 带当时的恢复次数；此后的删除（待执行或已执行，包括这次删除自己到期执行）拿走了、认不出的，不给，并在 `omitted[]` 里列 `deleted_content`：
  - 行的 `ver`：这次操作按元数据给了这一行新版本的（`result` 不是 `sources_changed` 的），就是这次操作，照给。其余从版本表读；此后执行的删除抹掉了那里，或把版本并到了它确认的那一刻，就认不出当时的版本，也认不出当时在不在，写 `ver_unknown: true`。没有 `ver` 也没有 `ver_unknown`，才是那时不存在。
  - `delete` 的 `now_effective_total`：此后的删除清掉了计数所依的重述时不给。
  - `delete` 的 `now_awaiting[].impact`：缺了一部分就整项不给。
  - 不给的项不是 0，也不是「没有」；显示回执的一方要写明重发的回执没有给出它。
- `schema_draft` 的重发，若它的 slot 此后被整个 slot 的删除冻结，不重放：回执会交出被冻结 slot 的文档。建这个 slot 的，按新请求判：名字仍是被冻结 slot 的，用户会话得到 `invalid_argument`（`name_pending_deletion`），别的调用方得到名字已被占用的回答，什么都不写。这个 slot 此后改过名的，它要的名字已不是被冻结 slot 的，对所有调用方都答 `not_found`（`slot`）：一个请求键只有一个结果，什么都不写，也不透露改过名。改这个 slot 的，得到 `not_found`（`slot`），同 slot 不在范围内。撤回删除后照常重放。改一个 slot 的重发，若这个 slot 已不在调用方的范围内（范围此后收窄，或 slot 已被移除），同样得到 `not_found`（`slot`）。建一个 slot 的重发，若它此后被移除，照常重放：迟到的重发不会把它再建出来（09-event-format §5.4 `slot.removed`）。

## 15. 句柄与令牌

| 句柄 | 前缀 | 性质 | 有效期 | 失效后 |
|---|---|---|---|---|
| 待处理事项 | `pi_` | 短的稳定 ID，不签名、不绑内容；内容绑定靠 `item_ver` | 不过期 | 已关闭报 `item_closed` |
| schema 草稿 | `d_` | 稳定 ID | 同其 `schema_change` 事项 | — |
| 删除确认 | `dc_` | 签名，绑定"租户 + 恢复次数 + 删除 ID（预览时预分配）+ 目标 + 影响摘要的哈希 + 预览时的操作号" | 10 分钟 | `handle_expired`，重新预览；已执行过的附删除 ID。影响范围变了报 `preview_outdated` |
| 翻页 | `cur_` | 签名，绑定查询条件 + 首页的操作号 + 恢复次数 + 调用方的可见范围（存下的范围：全部，或 slot ID 列表；不是展开后的 slot 集合） | 1 小时 | `handle_expired`，重新查询 |
| `activity` 的位置 | — | `{seq, restore_count}`，不签名，不绑范围（第 10 节 `activity`） | 不过期 | 恢复次数不符时 `handle_expired`（`restored`） |
| 作业、抽取租约（后续） | `jb_`、`ls_` | 稳定 ID；签名 | 作业结束后 30 天；15 分钟 | `not_found`；`lease_expired` |

- 翻页固定在首页的操作号：翻页期间的新写入不会造成漏行、重行；换条件即失效。后续各页按首页那一刻的记录状态（与首页的求值时刻）给出行与值；标记是读取当时的（未决事项没有历史），行怎么切分不受标记影响。首页之后有恢复或导入的，后续页报 `handle_expired`（`restored`）。**任何翻页位置**，首页之后这个租户里有删除被确认或被撤回（不论在哪个 slot），后续页报 `handle_expired`（`deletion_changed`），从首页重读：不给的内容在两页之间变了，同一轮翻页可能把一段给两次，也可能漏掉一段。位置先整段校验（格式、所绑的条件、恢复次数与范围），再看首页之后有没有删除变动：两样都不过的，按格式错误回，所有翻页的读都这样。只执行、不确认也不撤回的删除不让位置过期：内容在确认那一刻就不给了，执行不改变读得到的东西。整个 slot 的删除的确认与撤回，只让读得到被冻结的那个 slot 的位置过期（`deletion_changed`）：调用方的范围含这个 slot、这次读又不只限于别的 slot（例如不带 slot 过滤的 `sources`、`pending` 列表），首页可能给出过它的内容，后续页不能悄悄少给，也不能再给出它。就在这个 slot 里翻页的，确认时另有结果：位置先整体核过，而它的条件点名的表或 slot 已对任何调用方不存在，下一页答 `unknown_table` 或 `not_found`；撤回时才是 `deletion_changed`。只有读取的条件本身说明它限于别的 slot（一张表、slot 过滤、受限 SQL 点名的表）才算限于别的 slot；说明不了的按读得到这个 slot 算，那只会让位置多过期一次。`reads.list` 不论带什么筛选都不算限于别的 slot：一次读几个 slot 的读取在每个 slot 下都列，`slot` 或 `table` 留下的读取里也可能有从被冻结的 slot 读到的东西。范围不含这个 slot 的调用方，位置不过期：他们读得到的东西不因它变，过期了反倒把这次删除透露给看不见它的调用方（data-model「整个 slot 的删除」）。这一条有意放宽：别的 slot 的删除、`reads.list` 按首页最后那条读取记录所读的状态来比、记录点早于首页的读（`history` 的 `as_of`、带 `until` 的 `changes`）其位置没带首页那一刻的日志位置时按记录点来比，都只会多过期、不会漏。`history` 的 `changes` 把首页解析出的 `since` 也记在位置里。派生表没有按时刻的状态：首页之后这张派生表被刷新过，后续页报 `handle_expired`（`derived_changed`），从首页重读；没被刷新过的，读到的与首页那一刻相同。读时计算的派生表没有派生写入：位置里记着首页的操作号与求值时刻 `at`，规则所读的基础表在首页的操作号之后有了新版本，后续页报 `handle_expired`（`derived_changed`）；没有的，按同一个 `at` 重算，与首页那一刻相同。句柄绑定的是查询条件，不含 `limit`：页与页之间可以换每页条数。**首页之后调用方的可见范围变了**（第 12 节，放宽或收窄），后续页报 `handle_expired`（`scope_changed`），从首页重读：放宽之后，后续页会带出游标之后新可见的行，却漏掉游标之前的；收窄之后，后续页不能再带出被去掉的 slot 的行。比的是存下的范围，不是它此刻展开成的 slot 集合：范围为全部时，别人新建或移除 slot 不让位置过期。
- **恢复备份或导入之后**：`ver`、`item_ver`、`dc_`、`cur_` 都带租户恢复次数。恢复与导入都让恢复次数加 1，之前签发的一律对不上。**恢复点**是最近那次恢复的 `restored_to`（`tenant.restored`），或导入的 `imported_upto`（`tenant.imported`）。
  - `ver`：恢复次数**恰好比当前小 1**、且操作号不超过恢复点的，按它自己的操作号判定冲突；其余的（操作号在恢复点之后，或恢复次数更旧），以恢复点为它读到的位置，按冲突判据比较恢复点之后的写入。前提里的 `ver` 同此。
    - 理由：恢复点及以前的事件在两条时间线里逐字节相同，按原操作号判不会错，还能多查出恢复点之前的并发改动；恢复点之后的那段可能已经丢失，只能保守处理。恢复次数差 2 及以上时，中间那次恢复之前的时间线是否与现在一致无从判断，所以不放宽。
  - `item_ver` 报 `confirmation_mismatch`（`restored`）；
  - 句柄报 `handle_expired`（`restored`）。导入后句柄另因签名密钥与租户 ID 不同而失效，报的是同一个错误；
  - `activity` 的位置（`{seq, restore_count}`）报 `handle_expired`（`restored`），明细带 `current`：当前的恢复次数与调用方的末端（连接实例给它的可见末端）；调用方用不带位置的 `tables` 重建基线，从 `current` 接着读；
  - `pi_` 在恢复出的日志里不存在时报 `not_found`（data-model「删除之后 · 删除登记」）。
- 确认的用户与凭证记在确认记录里，不在句柄里；影响摘要的哈希写进"删除已确认"事件的内容区，随被删内容到期删除；它算进的内容比 `dc_` 绑定的那个少（09-event-format §5.9 `summary`）。
- **签名的句柄不加密**（`dc_`、`cur_`）：签名只保证它没被改过，持有者能读出它绑定的内容——`dc_` 里的删除 ID、源数据 ID、slot ID、操作号与恢复次数，`cur_` 里的查询位置。这些 ID 是不透明的，不含任何内容；拿到别人句柄的调用方能读出它们，但看不到全部目标时，拿它得到的回答与拿到一个服务从未给出的句柄相同（`deletion_preview`、`delete`）。

## 16. 外层错误

附带字段见 types 第 9 节。

| `code` | 什么时候 |
|---|---|
| `unauthenticated` | 凭证缺失（`missing`）、无效（`invalid`）、已吊销（`revoked`）、过期（`expired`）；查看凭证到期或验不过（`view_expired`，[`12-artifacts/07-public-links.md`](12-artifacts/07-public-links.md) §8）；服务器模式下租户属主的账户已停用（`account_disabled`） |
| `insufficient_scope` | 凭证没有所需 scope（含 `resolve` 用了当前凭证不可用的处理方式）；连接实例调用只给用户会话的管理类操作（`required_scope: "user_session"`）；工作台会话批准待确认的操作（`required_scope: "cli_session"`）；限定了 slot 范围的凭证新建 slot，或加外部只读表、改它的指向、调用 `channels.*`（`required_scope: "all_slots"`，见第 12 节与 data-model「外部只读表的改动」） |
| `reverification_required` | 网页会话或工作台会话发起要确认的操作：记下了，没有执行；给出它的 ID 与过期时刻（[`13-web-viewer/08-reverification.md`](13-web-viewer/08-reverification.md) §3.4） |
| `rate_limited` | 限流或配额（`quota`）；同一租户已有一次对拍或导入在跑，或服务器模式下这个租户在这个进程里在途的使用已到上限（[`02-architecture.md`](02-architecture.md) §5「限流与配额」）（`busy`；服务器模式下包括在另一个进程里跑的导入）；`activity` 的长轮询等待数到了某一道上限（`busy`，surfaces 第 14 节） |
| `handle_expired` | 签名句柄过期（`expired`）、恢复次数对不上（`restored`；`activity` 的位置同此，明细带 `current`）、`dc_` 已经执行过而又拿它重出预览（`executed`）、翻页期间派生表被刷新过（`derived_changed`）、首页之后有删除被确认或撤回（`deletion_changed`）、首页之后调用方的可见范围变了（`scope_changed`）、位置是这一版之前的格式（`format_changed`：`history` 的 `as_of` 在状态类表上的位置、不带范围的位置） |
| `not_in_this_version` | 调用了第一版不实现、或这一版尚未提供的参数、取值或操作。`reason` 说明是哪一种，附是哪个；schema 草稿里只对从未被写入的表放开的改动用在写入过的表上时，`reason` 是 `table_written` |
| `unavailable` | 暂时不能处理：租户被占用或此刻打不开——写入排队、加锁超时、它的存储还没释放；或服务器模式下这次使用撞上租户的连接已断开、确定没有提交，或一次读的读取记录没能在应答之前写进去、这次读不交出内容（`busy`）；租户正在走恢复流程（`restoring`）；租户正在导入（`importing`；服务器模式下，导入可能在另一个进程里，这次使用在租户目录里读到它的占有标记，也可能是写入撞上导入换入期间的封存标记；导入的进程中途退出时，发现它的请求收尾之后照常处理，同时发现的另一个请求回这个原因）；对拍进入比较阶段而排队超时（`reconciling`）；服务刚启动还在补跑到期任务（`starting`）；服务正在停止，不再接新的请求（`stopping`）；服务器模式下处理这次请求的进程比租户存储的格式旧、正在被换下（`outdated`：滚动更新时别的版本已把这个租户升级；照 `retry_after` 重试，换一个进程多半就好，[`05-surfaces.md`](05-surfaces.md) 第 14 节；隔一段时间，例如一分钟，仍是它，说明部署里还留着旧版本，或者服务被回滚到了比数据旧的版本，这不是调用方能修的，交给运维）；外部只读表的提供方：一个都没配，或已登记的外部只读表的提供方不再配置（`linked_not_configured`，不可重试；草稿写了没配的名字、而部署配了别的，报 `validation_failed` `link_provider_unknown`）、暂时取不到或超时（`linked_unreachable`）、它的接口版本不支持这次调用（`linked_unsupported`，不可重试），见 [`02-architecture.md`](02-architecture.md)「外部只读表的提供方」。可重试时附 `retry_after` |
| `internal` | 服务端内部错误。附 `incident`（供排查的编号，不含用户内容）。确定没有生效时带 `reason: "not_applied"`：持久的影响全都经租户存储的操作（读、`write`、`schema_draft`），这次调用在租户存储里一个写事务都没提交，也没有哪个写事务的 COMMIT 结果不明；读的读取记录（`read_log`）不算，不论是随读一起写的、还是写入之前刷进去的，它不改调用方要改的任何东西，所以 `not_applied` 之后重发，可能多留一条读取记录。不带 reason 时，这次调用是否生效不知道：COMMIT 发出去没有回音、出错之前已经提交过写入、这个操作还会写租户存储以外的地方（锚点、控制库、本机模式的 Artifact 登记），或者一次 `pending` 详情签发了确认页的地址（写进控制库） |
| `import_rejected` | 导入的文件不合格：格式不认识（`unsupported_format`）、不是从头开始（`not_from_start`）、续传的几段顺序不对（`segment_order`）、事件头链断裂（`chain_broken`）、内容校验和不符（`checksum_mismatch`）、条数或末尾对不上、清单与内容对不上（`incomplete`，如清单里的恢复次数不是导入的日志自己的）、重放失败（`replay_failed`）。只给位置（`seq`、`path`），不回显内容。`replay_failed` 不带 `kind` 时，说明里写出导入停在哪条事件、这次什么都没有导入而原有的内容没有变、文件要留着（停下不表示文件坏了），以及怎么办：换更新的版本再试，仍然停下就反馈事件号与版本号，不附文件内容。格式不认识时 `kind` 说是哪一种：`newer_version` 是导出格式、清单的事件格式版本、某个事件的 `v` 或事件里记的版本串比这个版本新，或者事件类型不认识而 `v` 高于这个版本认识的最高事件格式版本（文件是更新的 SaveSlot 导出的，升级后再导入；事件格式 §1.6、§1.7），`unrecognized` 是其余，包括清单的事件格式版本低于文件里某条事件所属的版本（事件格式 §8）。重放失败、而且是这一版有意不接的形状时，`kind` 同样说是哪一种：`pending_deletion_placeholder` 是文件里有导入不了的占位：文件里后来被撤回的删除的占位（后一段是撤回之后续导的），这些内容文件里没有（[`07-scope-v1.md`](07-scope-v1.md)「这一版的执行与恢复」）；等这项删除执行之后，或从它确认之前重新导出，或导出时带上待删除的内容（`include_pending_deletion`，CLI 的 `--include-pending-deletion`）。按来源的删除导出成占位、没有被撤回的，照常导入，导入时补上它的墓碑 |

- **每个操作只收它列出的参数，其余一律拒绝**：操作不收的参数报 `invalid_argument`（`malformed`），`param` 指出是哪个；不论哪个操作、从哪个接入面进来都一样，拼错的可选参数不会被静默忽略。唯一的例外是下一条。
- **第一版不实现的东西与这一版尚未提供的东西一律报 `not_in_this_version`，不静默忽略**：生成的 schema 里不出现这些参数与取值，但服务端认得完整设计里的名字，收到时给出这个明确的错误，而不是笼统的 `invalid_argument`。
- `item_closed` 与 `preview_outdated` 在第 11 节：由内核判断。签名本身过期才是这里的 `handle_expired`。

## 17. 管理类操作

契约的一部分，除 `policy.get` 与 `channels.*` 外只给用户会话（连接实例调用报 `insufficient_scope`，`required_scope: "user_session"`）；除 `channels.*` 外不进 MCP（surfaces）。参数与结果见 types 第 8 节。操作名的前缀说明它针对什么：`slots.` 针对 slot（移除它、整个删除它），`deletions.` 同等针对各种删除（隐私删除与整个 slot 的删除），`log.` 针对日志。

| 操作 | 做什么 |
|---|---|
| `connections.issue` | 签发连接实例：名字、scope、slot 范围（`slots`：slot 名或 `slot_id` 的数组，不给 = 全部；名字不分 ASCII 大小写，同一个 slot 列了几次只记一次；每个都必须存在且可见，否则 `not_found`（`slot`），按名字与按 ID 找不到的应答相同；空数组报 `invalid_argument`（`empty_slots`））。结果里的令牌只返回这一次，SaveSlot 只存它的哈希 |
| `connections.list` / `update` / `revoke` | 列出（含每个连接实例的 slot 范围；它最近一次使用的时刻 `last_used_at`，取它在日志里最后一次操作的记录时刻与它还留着的最后一次读取记录的时刻中较晚的，它吊销自己与 `saveslot connect` 的自检不算，列出时得出，两者都没有时不给（types 第 8.1 节 `Connection`）；以及它最近一次调用 `activity` 的时刻 `last_activity_at`，没调用过时不给；`include_revoked: true` 时已吊销与已停用的都列出）、改名或改 slot 范围、吊销。`update` 一次只改一项（同时给 `name` 与 `slots` 报 `invalid_argument`（`mutually_exclusive`），都不给报 `invalid_argument`（`missing`））：`slots` 的校验同 `issue`，或为 `"all"`；改成当前的名字或当前的范围不记事件；已吊销、已停用的连接实例能改名、不能改范围（`invalid_argument`（`connection_inactive`））；吊销立即生效，重复吊销返回同一结果：吊销已吊销或已停用的连接实例不记事件，返回它的当前状态（已停用的仍是 `disabled`）。签发、改名、改范围、吊销都记为日志事件 |
| `tenants.list` | 这个用户能进的租户（服务器模式）：这一版只有自己的一个。每项是租户 ID、是不是自己的、名字（没填过就不给，不可信文本），自己的那一个另给他给自己填的名字 `user_name`。由控制面回答，不打开租户。只读。本机模式报 `not_in_this_version`（`operation`） |
| `tenants.rename` | 填或改两个名字（服务器模式），各至多 64 个码点，`null` 清掉，至少给一个：`name` 是这个租户给收到邀请的人看的名字；`user_name` 是调用方自己的名字，结果里说是谁做的时给出（contract-types §1.6），接受邀请的页面上也用它。校验与连接实例的名字相同，空串不收：要清掉给 `null`。`user_name` 不与连接实例的名字比重名。两个都只在控制面，不进日志，不随导出。本机模式报 `not_in_this_version`（`operation`） |
| `slots.remove` | 移除一个空的 slot。**只收 `slot_id`，不收名字**（`invalid_argument`，`param: "slot_id"`）：名字在 slot 移除后可以重用，按名字的移除一旦重发，会删掉后来同名新建的那个 slot；CLI 先把名字解析成 `slot_id`、在确认屏上显示，再按 ID 发。"空"按日志判：这个 slot 名下除结构（`schema.*`）与策略（`slot.policy_set`）外没有任何事件（结构变更事项的 `item.*` 也不算），在同一个写事务里判定并记下 `slot.removed`；不空报 `invalid_argument`（`slot_not_empty`），有记录的 slot 用整个 slot 的删除（第 10 节，`kind: "slot"`）；判据与各事件类型的归类见 [`../process/decisions/remove-empty-slot.md`](../process/decisions/remove-empty-slot.md)，与表级的"从未被写入"并排见 data-model「schema 演进」。结构变更事项还开着时同样报 `slot_not_empty`，错误体顶层另带 `cause: "open_schema_change"` 与 `item`（先处理的事项 ID）。不存在的 `slot_id` 报 `not_found`（`slot`）。不收 `Idempotency-Key`：已移除的 slot 再移除一次，返回第一次的结果、不记事件。移除之后：名字可以重用，用同一个名字新建的是另一个 slot（另一个 `slot_id`），连接实例的 slot 范围、读取记录不会指到它；范围只剩已移除 slot 的连接实例什么都看不到（范围为空不等于不限 slot；恢复备份补回的范围也可能为空，见第 12 节），`connections.list` 里它的 `slots` 是空数组；读取记录照旧保留，列出时查不到名字的写原始 `slot_id`，按名字过滤一个已移除的 slot 报 `not_found` |
| `slots.cancel_deletion` | 撤回一次宽限期内的整个 slot 的删除（data-model「整个 slot 的删除」）。**按删除 ID**（`delete` 回执的 `deletion.id`，或 `name_pending_deletion` 附的 `deletion`），不按 slot：同一个 slot 撤回之后可能又被确认删除一次，按 slot 的撤回重发会撤掉后来那一次。一切回到确认之前：同一个 `slot_id`、同样的表与数据，确认时关闭的事项恢复为未决；记一条 `deletion.cancelled`。不核对任何版本，只要仍在宽限期；宽限期已过报 `item_closed`（`expired`，附到期时刻）。删除 ID 不是一次整个 slot 的删除报 `not_found`（`deletion`）；是一次逐条删除时，另带附带字段 `use: "resolve_cancel"`，指向 `resolve` 的 `cancel`，免得用户以为 ID 写错了，此外不透露这次删除的任何东西（这一条只到得了用户会话：连接实例在查 ID 之前就已被拒）。**先查会话、再查删除 ID**：连接实例调用，不论 ID 是什么都报 `insufficient_scope`（`required_scope: "user_session"`），不会因 ID 存在与否得到不同的应答。幂等照 `slots.remove`：不收 `Idempotency-Key`；已撤回的再撤回一次，返回第一次的结果，其中 slot 的名字是它现在的名字（之后改过名的，给新名字），不记事件，不带 `replayed`；这个 slot 之后已被执行（又一次确认并执行）时，结果不带 slot 的名字。**日志里没有它的撤回时**（恢复过较早的备份，只有同一个 slot 后来那次删除的墓碑说这次已撤回），没有第一次的结果可给：报 `item_closed`（`cancelled`） |
| `slots.deletion_status` | 按删除 ID 查询一次整个 slot 的删除（data-model「整个 slot 的删除」）：`kind: "slot"`、状态（`pending` 宽限期中、`cancelled` 已撤回、`executed` 已执行）、确认、到期、撤回或执行的时刻，已到期而还没执行时带 `overdue: true`，以及每处的状态与时间（`states`）。执行之后、撤回之后照样查得到；执行之后不给 slot 的名字（已随删除清空），只给 `slot_id`。连接实例调用时，不论 ID 是什么，都得到与 ID 不存在时相同的 `not_found`（`item`）：不透露有没有这次删除；HTTP 上先按 ID 查出种类，再按种类核对凭证（surfaces 第 14 节）。用户会话给的删除 ID 不是一次整个 slot 的删除时报 `not_found`（`deletion`）。HTTP 上与逐条删除的状态共用一个入口（surfaces 第 14 节 `GET /v1/deletions/{id}`），按删除的种类分派。日志里没有的时刻不给，不编造：只有同一个 slot 后来那次删除的墓碑说已撤回的删除（恢复过较早的备份），没有 `cancelled_at`；备份比它的确认还早时，也没有 `confirmed_at`。只读 |
| `slots.list_deletions` | 列出这个租户的整个 slot 的删除（data-model「整个 slot 的删除」的「查询」）：每项是删除 ID、`slot_id`、状态、确认、到期、撤回或执行的时刻、是否逾期，名字只在这个 slot 还在时给（执行之后不给）。可按状态过滤（`state`），按确认的先后倒序，日志里没有确认的排在最后，按删除 ID 排，翻页同别的列表。日志里没有的时刻不给，同 `slots.deletion_status`。先查会话：连接实例报 `insufficient_scope`。用户没拿到回执的删除（另一台设备或控制台确认的、恢复流程重新生成的、导入带过来的）由这里看到。只读 |
| `deletions.overdue` | 逾期未物理删除的删除（architecture §7「按时物理删除」）：过了到期时间仍待执行的，两种都算（过了宽限期的隐私删除，过了 `expires_at` 的整个 slot 的删除），到期早的在前；每项给种类、删除 ID 与到期时间，不给 slot 名。不带参数；只读，不记读取记录（data-model「哪些读取不记」）。只给用户会话（连接实例报 `insufficient_scope`）；不进 MCP。`saveslot status`、`saveslot doctor` 用它；不放在 `/health`，那里谁都能读 |
| `channels.list` / `channels.tables` | 外部只读表的通道：账户下的通道（名字、连上没有、最近一次同步与是否失败、没连上时去哪里连、能给的表），一个通道能给的表：一次调用给出这个通道的每一张表（定义、结构版本、加成外部只读表要用的 `target` 与现成的 `link`，以及本租户里已经指向它的外部只读表：所在 slot、表名、登记时的结构版本，提供方的结构比登记时新的标 `newer`）。一份 `schema_draft` 给每张表写一项 `{name, kind: "linked", description, link}`（各为一条 `add_table`），就把整个通道放进一个 slot。都问提供方，只管理、不读数据。任何有 `saveslot.read`、范围为全部 slot 的凭证可调用，限定了范围的报 `insufficient_scope`（`required_scope: "all_slots"`，先于问提供方），与加外部只读表同一条；进 MCP（surfaces 的 `channel_list`、`channel_tables`）。没有配置提供方报 `unavailable`（`linked_not_configured`），提供方取不到或太旧报 `linked_unreachable` / `linked_unsupported`；通道不存在报 `not_found`（`channel`）。通道的名字、去哪里连、表与字段的说明、字段的别名都是提供方给的外来文字 |
| `policy.get` | slot 策略：策略版本（`policy_version`）、冲突期间的生效值规则（`effective_value_rule`）、来源级别的秩表（第一版只记不用）、哪些 schema 改动自动生效、撤回与撤销别的主体写下的值要不要用户会话放行（`undo_revoke_others`）、哪些处理只接受用户会话（`user_session_only`，不为空时给）。任何有 `saveslot.read` 的凭证可调用；slot 须在它的可见范围内，否则 `not_found`（`slot`） |
| `policy.set` | 修改 slot 策略的 `auto_apply`、`undo_revoke_others` 与 `user_session_only`。每个键都可选，至少给一个，一个都没给报 `invalid_argument`（`missing`）；没给的键照当前策略原样不变。`auto_apply` 是八个类别（types 8.2）的任意子集，空集也可以，给的是改后的完整集合；`undo_revoke_others` 是 `apply` 或 `user_confirms`（第 6 节），别的取值报 `invalid_argument`（`param: "undo_revoke_others"`）；`user_session_only` 是 `[]` 或 `[{"type": "schema_change", "decision": "confirm"}]`（第 6 节）；别的「事项类型＋它收的处理方式」（`reject`、`keep_effective`、`keep` 除外）报 `not_in_this_version`，其余取值（不是数组、条目不是恰好 `type` 与 `decision`、是那三种之一、同一项出现两次）报 `invalid_argument`，都带 `param: "user_session_only"`。`effective_value_rule`、`rank`、`high_impact` 这一版不能改，请求里出现报 `not_in_this_version`（`param` 指到那个键）。`slot` 是 slot 的名字，与 `policy.get` 一样只按名字解析（名字可以长成 slot ID 的样子，同一个字符串不猜是名字还是 ID），找不到或不在范围报 `not_found`（`slot`）；未知或重复的类别报 `invalid_argument`（`param: "auto_apply"`）。改后的整份策略与当前相同时不记事件，返回当前策略（`policy_version` 不变）；否则记一条 `slot.policy_set`（事件格式 §5.4：`user_session_only` 不为空时 `v` = 4，否则 `undo_revoke_others` 为 `user_confirms` 时 `v` = 3，否则 `v` = 2），策略版本加 1，返回改后的策略。**不追溯**：已经开着的 `schema_change` 事项照旧待确认、记下的策略版本不变，改策略不取代、不确认任何草稿，也不撤回已经生效的改动；只有之后提交的草稿按新策略判。`undo_revoke_others` 同样不追溯写入：一次撤回、撤销按它自己的策略版本判，打开期间写下、被这个键拦下来等用户的（判定成立过的），改回 `apply` 之后照旧等用户会话；打开期间写下、判定从没成立过的，不是被它拦下的，改回之后谁都能照常确认。例外是确认与处理本身：它们是新的操作，按自己的策略版本判，所以打开之后，打开之前就开着的撤回、撤销事项的确认与那几种处理同样受管，改回之后不再受管（第 6 节）。`user_session_only` 同样管设它时已经开着的拿掉或改掉东西的 `schema_change` 事项的确认，改回 `[]` 之后不再管。不收 `Idempotency-Key`：给出的每个键都是那个键改后的完整新值，重发同一个请求天然是同一个结果。不做版本前提 |
| `reads.list` | 读取审计：哪个连接实例在什么时候读了哪些数据（含对源数据原文的读取）。只给版本，不给值；每条带 `task`，经 Artifact 求值的读取另带读取来源 `origin`（第 18 节），可以按它过滤；结果写明读取记录保留到哪一刻（没有清理时是租户创建的时刻）。`since` 含、`until` 不含；`slot` 不存在报 `not_found`（`slot`），`table` 不存在报 `unknown_table`（同别处按名字指表：带 `name` 与 `nearest`，给的是 `slot.table` 就列带 slot 的名字，只给表名就列表名）。**筛选留下哪些**：`slot` 留下读到这个 slot 里任何东西的读取，一次读几个 slot 的也算（跨几个 slot 的 `sql` 语句，不论这个 slot 的表有没有读出行；几个 slot 的数据目录）；`table` 留下读这张表的数据的读取，语句没从它读出行的也算。没有限定到一个 slot 的 `pending` 列表、`sources` 列表与搜索，它从中找过的每个 slot 都算读到，不论那里有没有列出东西；0.7.0 之前的这类读取没有记下覆盖了哪几个 slot，补不出来：按 `slot` 筛时不含它们，不带这个筛选时照列。两张表先后用过同一个名字的（前一张删掉或改名之后，后一张才用这个名字），两张表的读取都留下。表按现在的名字列；后来删掉的，按它最后的名字列，并在 `dropped_table` 里给它的 ID。整个删除的 slot 不在此列：它的名字与 ID 既不给出也不认，宽限期内也一样。移除的空 slot（`slots.remove`）的读取照列，slot 与表的名字处给的是它们的 ID，不带 `dropped_table`；筛选不认它的名字。一次读取在某张表上读到的行版本数超过阈值（初值 1,000，多见于受限 SQL 的聚合）时，这张表不逐行列，列在 `coarse` 里：只有表与这次读取所见状态的位置（data-model「读取记录」）。**`per_connection`**（1 到 50 的整数）一次给出每个读取方各自最近的读取：其余筛选留下的读取里，每个连接实例各自最近的 `per_connection` 条，用户会话自己的读取也算一个读取方，合在一起新的在前；它不翻页：与 `cursor` 或 `limit` 同时给报 `invalid_argument`（`mutually_exclusive`），不在 1 到 50 报 `invalid_argument`（`malformed`）；结果不带 `next_cursor`，`total` 是给出的读取条数。读取方是租户登记过的主体（已停用的连接实例也算，`system` 若有读取也算一个），一次最多给出 `per_connection` × 读取方个数条读取、每条至多列 50 行；1 到 50 的整数被报 `malformed`（`param: "per_connection"`）说明服务早于这个参数。**整个 slot 的删除在宽限期内**，这个 slot 对任何调用方都不存在：只读了它的读取不列出，也不计入 `total`；还读了别的 slot 的，只列它读别的 slot 的部分。撤回删除后照原样列回；执行时删去这些记录（data-model「整个 slot 的删除」） |
| `log.verify` | 校验日志：事件总数、事件头链完整与否（或自哪一条起断裂）、内容校验和不符的位置、索引列与事件头不符的位置（不算断裂）、已按删除移除的数量、恢复留下的序号空档（不算断裂），更早版本的删除该清而没清的块（`left_blocks`，由 `values.repair` 清；不算日志有问题），以及读出来与日志给出的不一致的值（`values`，由 `values.repair` 修；不算日志有问题），以及删除之后由冲突里选的值盖住了别的写入的时段有几处（`covered`；不算日志有问题，单凭这一点也不算值有错），只数确定的；给了 `covered: true` 时不确定的也算上，并连同值逐条列出 |
| `log.end` | 日志末端：最新一条事件的 `seq` 与记录时刻（日志为空时为 null）。只读、不带参数；`saveslot status` 用它对照本机时钟 |
| `values.repair` | 旧版本留下的、读出来与日志给出的不一致的值：按 `log.verify` 的 `values` 查出来，逐处给出现在的值与修好之后的值，确认后全部修好。必填字段改为可选之后、要等这一行下次结算才显出来的值（数据模型「时间 · 无值区间」）不算不一致，一行只有这种值时不列；同一行另有别处要修时，修好它会让这种值一并显出来，清单的 `values` 照实给出。不带 `confirm` 时什么都不写：结果是清单（`wrong`），有可修的时另给绑定这份清单的 `confirm`（哪些行与分组、改前改后的值、因规则失败而留下的、各 slot 的 schema 版本）。带上它时，在写事务里重查一遍：清单与绑定的不同，报 `confirmation_mismatch`（`changed`），什么都不写，请重看清单；相同，就在这一个事务里全部修好，每个 slot 一次操作（事件格式 §4.7），列在 `repaired` 里。给了 `left: true` 时，更早版本的删除漏下的块（同 `log.verify` 的 `left_blocks`）也列在清单里（不给就不列、不清，不认识它们的客户端不会没给人看就清掉；带 `confirm` 时要同样给；`left`，只给位置与种类，不给内容），绑定在同一个 `confirm` 里，在同一个事务里先修值，再清掉；修好之后又有行的分组，键留着；为每项漏下它们的删除补一对事件（data-model 03-deletion「清掉旧版本漏下的」），列在 `cleared` 里。不能逐行挑选。标了 `blocked` 的只列出、不给值、不修：待执行的删除碰到的行（`pending_deletion`），等那次删除撤回或执行；有值换算不到当前定义的行（`not_convertible`），它也挡住要重建这张表的结构改动。由所列的行算出的派生行随它一起重算，不在清单里：修好之前，它们与错的行是一致的。列出的派生分组，修好之后的值是各行改对之后算出来的，也就是会写进去的那个；到时已经没有行的分组，列为要去掉的。规则在现有数据上求值失败的派生表不妨碍其余的。错的行是原因的，等各行改对之后算出这张表，其中会变的分组都列出；另有原因的，列在 `unchecked` 里。各行修好之后规则仍然失败的，它读的那些表的行先不修，因为派生行没法跟着变：保持原样，标 `blocked`（`rule_failed`，`rule_of` 给出是哪张派生表），其余的照修。这在确认之前的清单里就给出；这样一来没有可修的了，清单就不带 `confirm`。先改掉那条规则或去掉那张派生表（错的行不妨碍这样做）；规则失败是因为有行留给待执行的删除的，等那次删除撤回或执行也可以。然后再运行一次。派生表的规则读到要修的行时，清单是在一个写事务里把整件事做一遍再撤销得出的，所以给的就是会写进去的值；这期间这个租户的其他写入要等，至多等 `sql` 的时限（第 10 节），也同它一样只在 PostgreSQL 上强制；有规则失败时留下它读的行再做一遍，每遍各有这个时限，所以整份清单可能等上几倍；超过就放弃这一遍，清单只有读出来的各行，这些派生表列在 `unchecked` 里（`took_too_long`）。它照样带 `confirm`，绑定的就是这份清单；确认后修好各行时再算这些表，规则失败的照上面留下它读的行。在这之前先查出哪些值不对，那是一次普通的读：不占写锁，不限时；只有它跑在租户的主连接上时（02-architecture 第 7 节「连接」；本机模式总是这样），写入才要等它。按时刻读修复之前的时刻，仍给当时读到的值。这次操作在 `changes` 里，给出值变了的字段；`timeline` 不为它列条目，因为它不添加贡献，而 `timeline` 给的值本来就是贡献的值；对它 `undo` 报 `invalid_argument`（`undo_target`，第 5 节）。结果不记读取记录。不收 `Idempotency-Key`：做完之后再发一次，`confirm` 已经对不上 |
| `log.reconcile` | 这一版尚未提供（内核里有实现，还没有接入接口）：`log.reconcile` 报 `not_in_this_version`；本行是设计（[`07-scope-v1.md`](07-scope-v1.md) 第 7 节）。对拍：把日志从空存储重放到一份临时存储，与线上的逻辑表逐表比较（范围见 architecture §11）。同步返回，日志大时耗时长；只有最后的比较阶段让该租户的写入排队，PostgreSQL 上它在一个读快照里完成，不必让写入排队（architecture §7）。同一租户同时只跑一个，再次调用报 `rate_limited`（`busy`）。结果只给表 / 行 / 字段的 ID，不回显值。**它查不出 `delete` 自己算错的结果**（architecture §11「记录与重算一致」） |
| `export` | 导出全部日志事件，NDJSON：第一行是清单，之后每行一条事件，形状以 [`09-event-format.md`](09-event-format.md) 第 8 节为准，可在任何后端经 `apply` 重放。宽限期内待删除的内容默认换成占位，`include_pending_deletion: true` 才包含；`after_seq` 从某个位置之后续传（清单里记为 `after`）。读取记录不在导出里；Artifact 也不在：它存在应用层存储里，不在日志里（第 18 节） |
| `import` | 导入到空租户：把一份导出装进一个空租户（日志里只有创世事件，锚点里没有删除登记、恢复记录与进行中的恢复或导入）。逐事件原样追加并交给 `apply` 重放，追加一条 `tenant.imported`，恢复次数加 1；导入前登记的、仍有效的主体一律停用（已吊销的保持吊销，第 12 节），凭证由用户在目标处重新签发。整体要么完成、要么目标租户保持为空；期间这个租户的其他请求报 `unavailable`（`importing`）。导出里待删除内容的占位在导入时立即补墓碑，那些删除在目标处不可撤回。读取记录、控制面的内容（凭证、授权、签名密钥、源头的删除登记）、外部文件、Artifact 带不过来，结果如实列出（`not_imported`）；要把 Artifact 带过去，在原处用 `saveslot artifact get --json` 取出 Spec，到目标处用 `saveslot artifact create` 新建。错误：`invalid_argument`（`tenant_not_empty`）、`import_rejected`、`rate_limited`（`busy`）、`too_large`（`import_line`：文件的一行超过上限，09 §8）。合并导入、迁移流程不在第一版 |

有记录的 slot 整个删除用 `deletion_preview` → `delete`（`kind: "slot"`，第 10 节），撤回用 `slots.cancel_deletion`，列出与查状态用 `slots.list_deletions`、`slots.deletion_status`；空的 slot 用 `slots.remove` 移除。逾期未物理删除的删除（两种都算）用 `deletions.overdue` 读。

## 18. Artifact

Artifact 是 Agent 为用户做出来的、slot 数据的长期视图：一份声明（命名的只读查询加预置区块），每次查看时在服务端求值。机制见 [`12-artifacts/`](12-artifacts/README.md)，参数与结果见 types 第 10 节。Artifact 存在应用层存储里（architecture「应用层存储」），这些操作属于服务层，内核不知道它。

**可见性**

- 限定了 slot 范围的凭证，只看得到引用的 slot 在它范围内的 Artifact；列表、读取、求值、健康检查、修改、删除同理。看不到的与不存在的报同一个错（`not_found`，`artifact`），不泄露 Artifact ID、标题、slot ID、表名、SQL（第 11 节「不存在与不可见报同一个错误」）。
- **引用的 slot 已被移除（或被整个删除，确认之后：宽限期内与执行后）的 Artifact，连接实例在每个操作里都看不到**，不论它的 slot 范围（范围是全部也一样）：`artifact.list` 不列出，读取、求值、健康检查、修改、删除报同一个 `not_found`（`artifact`）。只有用户会话能读它、删它（[`12-artifacts/04-lifecycle.md`](12-artifacts/04-lifecycle.md) §3）。
- 新建时引用的 slot 必须在调用者的范围内。
- 用户会话看得到本租户的全部 Artifact，含引用的 slot 已被移除或被整个删除的。

**写**

- `artifact.create` 生成修订 1；`update`、`restore` 各生成一个新修订（[`12-artifacts/04-lifecycle.md`](12-artifacts/04-lifecycle.md) §1）。每个租户至多 200 个 Artifact，再新建报 `invalid_argument`（`too_many_artifacts`）。`create`、`update`、`restore` 都按 [`12-artifacts/01-spec-format.md`](12-artifacts/01-spec-format.md) §6 校验，以调用者的身份试跑；失败报 `validation_failed`（`artifact`），原修订不动。成功的回执可以带提醒（types 第 7 节），不带试跑的行。
- `update`、`restore`、`delete` 都必须带 `base_rev`，它是修订标记（`rev_token`，`<rev>.<恢复次数>`）。不是当前修订的标记：报 `artifact_outdated`，附 `current_rev` 与 `current_rev_token`；租户恢复之前拿到的标记一律对不上（[`12-artifacts/04-lifecycle.md`](12-artifacts/04-lifecycle.md) §1）。核对与新修订的插入（删除时是删除）在同一个事务里，持有这个 Artifact 行的锁。
- `update` 收整份 Spec 或 JSON Patch（RFC 6902 的子集，含 `test`）。按下标定位区块时，下标写错的改动可能落在别的区块上而整份校验照样通过，所以改某个区块之前先用 `test` 核对它的 `id`。一项 `test` 不成立报 `validation_failed`（`patch_test_failed`），路径不存在报 `validation_failed`（`patch_path_missing`），`path` 都是 `"/patch/<n>"`；整个 patch 不应用。操作按写的样子收，比 RFC 6902 §4 严（那里对操作没有定义的成员一概忽略）：子集之外的操作、不是 JSON 指针的 `path` 或 `from`、`move` 以外的操作带 `from`、`test`/`add`/`replace` 缺 `value` 或 `remove`/`move` 带 `value`、把一个值移进它自己，都报 `validation_failed`（`malformed`，`path` 是 `"/patch/<n>"`）；`op`、`path`、`from`、`value` 以外的成员，在它那里报 `unknown_key`。至多 50 项操作（`out_of_bounds`，`path` 是 `"/patch"`）。
- Spec 与修订说明（`note`）里任何字符串含不可信边界标记，报 `validation_failed`（`untrusted_marker`），同 `schema_draft`。
- `get` 的 `rev` 与 `restore` 的 `to_rev` 是修订号：已删掉的修订或比当前大的号报 `not_found`（`revision`）。
- 引用的 slot 不能改：要换 slot，新建一个 Artifact。
- **网页会话不能改查询部分**（Spec 的 `queries` 与 `params`；其余是展示部分）：`update` 或 `restore` 的结果与 `base_rev` 的查询部分不同，报 `invalid_argument`（`queries_need_agent`）。改查询交给 Agent；人在查看界面里只调整版式（[`13-web-viewer/`](13-web-viewer/README.md)）。 比较时把 `queries` 与 `params`（含各参数的 `custom`、`max_days` 等全部键；没有 `params` 等于 `{}`）各按 RFC 8785（JCS）规范化后逐字节比较。
- **网页会话不能新增或改动操作区块**：`update` 或 `restore` 的结果里，操作区块与 `base_rev` 的不同（标题、宽度、显示与否除外）或多出来，报 `invalid_argument`（`actions_need_agent`）；移除与挪动可以（[`12-artifacts/05-actions.md`](12-artifacts/05-actions.md) §2）。
- 幂等按第 14 节，在应用层存储里实现：没给 `idempotency_key` 时请求键 = 调用方 + `task` + 规范化后的请求内容，窗口 10 分钟；给了键 24 小时，同一个键配不同的内容报 `invalid_argument`；只对产生了结果的请求去重。请求键上有唯一约束：两个进程收到同一个请求，只有一个执行，另一个等它结束或读它的结果。幂等记录只存重放要用的 Artifact ID、修订号与修订标记（删除另记修订数；只有成功的请求留下记录），不存标题、Spec、修订说明这类用户文字；重放的回执按当前状态重建：`create`、`update`、`restore` 给 Artifact 当前的摘要，Artifact 已被删除时只给 ID、修订号与修订标记；`delete` 给不带标题的摘要（ID、修订号、修订标记）与删掉的修订数（types 第 10.3 节）。重放先过每次读取都做的可见性判断（同第 14 节的 `schema_draft`、第 5.4 节的 `write`）：连接实例已看不到这个 Artifact（它的 slot 被整个 slot 的删除冻结、已移除或不在它的范围里）时答 `not_found`（`artifact`），与读取得到的拒绝相同，不给回执；用户会话照常重放；删除撤回之后，同一个请求又能重放。同一个请求键同时发两次，后到的那次按重放作答，和再发一次相同：保存的事务先看请求键、再看 slot。过了窗口的幂等记录物理删除：开着的租户在过期之后一天之内，关闭的租户在下次打开时先清（architecture「应用层存储」）。
- `artifact.delete` 删除 Artifact 与它的修订，不动 slot 数据。它的幂等记录保留到窗口结束：之前对它的创建、修改或恢复的重试按重放作答（`ArtifactRef`），不再做一次。删掉的 Artifact 记进锚点存储的 Artifact 删除登记，租户从备份恢复之后再删一次，不随恢复回来（[`12-artifacts/04-lifecycle.md`](12-artifacts/04-lifecycle.md) §2）。

**健康检查**

`artifact.health` 用当前修订、参数默认值做一次求值与绑定检查（规则同保存时的试跑与绑定），除了下面的 `ArtifactSummary.health` 不保存任何东西；给出总的状态（`ok`、`broken`、`source_removed`），以及每个问题的 `path`、错误码、受影响的区块。`artifact.get` 带 `check: true` 时做同样的检查，结果里另带 `health` 与 `problems`：MCP 的 `artifact_get` 靠它给出失效的查询与区块，`artifact.health` 作为单独的操作留给 HTTP 与 CLI。`ArtifactSummary.health` 是最近一次结论，不是实时的：只由参数为默认值、在预算内做完的求值，以及健康检查（`artifact.health` 与带 `check` 的 `get`）写下；用了别的参数、或有查询被跳过的求值不改它。只是暂时失败的查询（`unavailable` 且带 `retry_after`，例如外部只读表的提供方连不上）照样列为问题，并带 `reason` 与 `retry_after`，但单凭它不下结论：查出的问题全是这一种时，总的状态给已存下的那个，也不改它（存下的若是 `source_removed`，那是 slot 的删除撤回之前留下的，说明不了还在的 slot：这时是 `broken`，并写下）。有别的问题时照常是 `broken`，`sql_timeout`、`linked_not_configured`、`linked_unsupported` 也算。各界面显示这种问题时写稍后再检查，不叫人去修复。带 `evaluate` 或 `check` 的 `artifact.get` 自己得出了这样的结论时，它结果里的摘要给这个结论，不给调用之前存下的；结论没有写下（见下，或写入失败）时也一样：摘要说的就是得出结论的那个修订。

写下它（`artifact.evaluate`、带 `evaluate` 或 `check` 的 `artifact.get`、`artifact.health`，都只要 `saveslot.read`）**不是修改**：不生成修订，不改 `updated_at`、`updated_by`。它是一次比较后写入：只在算出它的那个修订仍是当前修订时写（写入的条件里带那个修订号），否则不写。所以对修订 3 的求值在更新到修订 4 之后才做完，不会盖掉修订 4 的结论。

**分享**（只有服务器模式；[`12-artifacts/06-sharing.md`](12-artifacts/06-sharing.md)）

| 操作 | 做什么 |
|---|---|
| `artifact.shares` | 一个 Artifact 的链接与谁能打开，以及它的共享授权：添加的邮箱、对方的账户名、状态，暂停的给改了什么。只读 |
| `artifact.share` | 添加一个邮箱，或看过改动之后恢复一份暂停的分享，恰好指明一样。直接生效。带回的 `acceptance` 与此刻的不符，报 `confirmation_mismatch`（`changed`）。不收 `Idempotency-Key`：没收到结果的，再添加一次同一个邮箱，不会多出一份 |
| `artifact.share_preview` | 对方打开时会看到的内容。只读 |
| `artifact.link` | 给出这个 Artifact 的链接，没有就建一个 |
| `artifact.publish` | 公开：拿到链接的任何人不用登录就看得到；暂停的，看过改动之后恢复。也带回 `acceptance` |
| `artifact.reset_link` | 换一个链接，旧的立即失效 |
| `artifact.unshare` | 移除一份共享授权，返回之后开始的请求拿不到数据 |
| `artifact.unpublish` | 停止公开，指明 Artifact；没有公开时也照做。返回之后至多一秒，没有进程再给出结果 |
| `shared.list` | 别人分享给调用方的 Artifact |
| `shared.open` | 打开一个链接：核对调用方是不是被添加的人，第一次打开时认到这个账户上，给一张只能看这一份的查看凭证 |
| `shared.evaluate` | 凭共享授权的 ID 求值：只给绑定的列，参数只收声明过的，不给 SQL |
| `public.evaluate` | 凭公开的链接取结果，不带任何凭证；规则见 [`12-artifacts/07-public-links.md`](12-artifacts/07-public-links.md) |

- **给出访问的**（`artifact.share`、`artifact.publish`、`artifact.reset_link`）与 `artifact.link`、`artifact.share_preview`、`shared.open` 只给网页会话。前三个与 `artifact.link`，用户会话来调，报 `insufficient_scope`（`web_session`），带查看界面里分享弹窗的地址（`url`；没开查看界面的没有）；后两个在 `/v1` 上没有端点。为什么，见 [`12-artifacts/06-sharing.md`](12-artifacts/06-sharing.md) §8。
- `artifact.shares`、`artifact.unshare`、`artifact.unpublish` 给租户的用户会话与网页会话；`shared.list`、`shared.evaluate` 给任何账户的用户会话，读的是授权给这个账户的，`shared.list` 也给网页会话，`shared.evaluate` 另收查看凭证。
- 都不给连接实例，不进 MCP；本机模式报 `not_in_this_version`。

**求值**

见 [`12-artifacts/03-evaluation.md`](12-artifacts/03-evaluation.md)：只在服务端；每次求值都把可见范围收窄到引用的 slot；一个求值时刻；局部失败不让整页失败；读取记录带服务端填写的读取来源 `origin`；结果不缓存。带 `if_none_match` 而没有变化时，结果是 `{not_modified: true, etag}`，不带查询结果；这类请求按（调用方、Artifact、参数）至少间隔 30 秒，更密的报 `rate_limited`（`min_interval`）。

**参数**：求值的参数（`artifact.evaluate` 的 `params`，以及带 `evaluate` 的 `artifact.get` 的 `params`）按 [`12-artifacts/03-evaluation.md`](12-artifacts/03-evaluation.md) 对照 Spec 检查；choice 的值和选项比较前按 NFC 规范化，与写入的文字一样（[`01-spec-format.md`](12-artifacts/01-spec-format.md) §6）。经 HTTP 时，`artifact.get` 把它们写在查询字符串里，形如 `p.<名字>`（[`05-surfaces.md`](05-surfaces.md) §14），拒绝方式与请求体里给的相同，用 `p.<名字>` 指明参数。`artifact.get` 的 `params` 只随 `evaluate` 给：没带 `evaluate`（或 `evaluate: false`）却给了非空的 `params`，在读任何东西之前报 `invalid_argument`（`malformed`，`param` 是 `"params"`），不再忽略；空对象 `{}` 不带参数，当作没给，不拒；经 HTTP 不带 `evaluate=true` 的 `p.<名字>` 同样被拒，用 `p.<名字>` 指明。
