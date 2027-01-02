# SaveSlot · 操作契约的类型定义

[English](../../spec/04-contract-types.md) · 简体中文

> 本文是操作契约的**结构**：每个操作的参数、结果、错误与全部枚举，写成 TypeScript 类型。规则与说明（什么时候返回什么、为什么）在 [`04-contract.md`](04-contract.md)；内核规则在 [`03-data-model/`](03-data-model/README.md)；MCP 与 HTTP 怎么承载在 [`05-surfaces.md`](05-surfaces.md)。
> **字段名、嵌套结构与枚举值以本文为准。** 实现里的 `contract-core` / `contract` 两个包与本文逐项对应；MCP 的 `inputSchema` 照本文件的类型按 [`05-surfaces.md`](05-surfaces.md) 第 1 节的映射表组合，是手写的，不由契约生成（[`02-architecture.md`](02-architecture.md) §6）。MCP 参数的 `description` 是写给模型看的措辞，要说清的在 [`05-surfaces.md`](05-surfaces.md) 9.1，文字在实现里；本文参数上的注释说明类型与约束。

## 0. 约定

### 0.1 写法

- 类型用 TypeScript 写，只表达形状；`?` 表示可选。注释里的"必填""互斥"等约束由服务端校验，违反时报 `invalid_argument`（除非另有说明）。
- **属于 `contract-core`（内核依赖）的**：第 1–3 节的公共类型、各操作结果里的数据部分、第 9 节的领域错误。**属于 `contract`（对外封装）的**：`task`、`idempotency_key`、`limit` / `cursor`、`detail`、句柄、`notices`、`replayed`、`truncated`、第 9 节的外层错误、第 8 节管理类操作。
- **例子里的标识**写成"前缀 + 开头几个字符 + `…`"；`s_1`、`s_2` 是贯穿各文档的例子里两条源数据的简写标签。真实标识的长度与字符集见 data-model「标识的写法」。
- **枚举只增不减**：加可选字段、加错误码、加枚举值升契约的次版本，调用方必须容忍未知的字段与枚举值（architecture §6）。
- **键名统一**：

  | 含义 | 键名 |
  |---|---|
  | 操作号（见 1.2） | `seq` |
  | 记录时刻 | 结果顶层：`recorded_at`；描述某个已发生的事件的嵌套对象（`resolution`、`superseded`、`reads[]`、`removed`）里：`at` |
  | 谁做的 | `actor` |
  | 对象的种类 | `type`（事项）、`kind`（证据、源数据、删除）；schema 改动用 `change`（改动码）与 `class`（类别） |
  | 码 | `code`（错误、提醒、提示、校验明细）、`reason`（原因码：事项为什么产生 / 被取代、标记的成因、错误的细分）；候选的来由用 `cause`（与事件格式同名） |
  | 待处理事项 | `item`（只给 ID）或 `{id, item_ver}` |

### 0.2 第一版不实现

本文写完整设计。第一版不实现的参数、取值、操作统一标 `@later`。**调用第一版不实现的东西一律报 `not_in_this_version`**（第 9 节），第一版生成的 schema 里不出现它们。下表写的是第一版不实现的；这一版另有尚未提供的部分，见表后的清单。

| 位置 | 第一版不实现的 |
|---|---|
| `write` | `mode: "job"` 与作业（`status: "job"`、`job`、单个 op 超阈值自动转作业）；`revert: {to, fields}`；逐字段结果 `applied_by_rule`；意图 `applied_by_rule` |
| `write`（MCP） | op 级 `acknowledge`、证据段的 `level`（HTTP 开放） |
| 证据 | 来源级别 `external_authority` |
| `history` | `mode: "composition"` |
| `sources` | `mode: "search"` 的全文检索（第一版是子串匹配，参数相同） |
| `deletion_preview` / `delete` | `kind: "evidence"`、`rows`；结果里的 `reextract`、`cleared`、`collateral_rows` |
| `pending` / `resolve` | 事项类型 `migration_diff` 及其处理方式；作业（`jb_…`）；取代原因 `evidence_deleted`、`migration_failed`；候选的来由 `displaced_by_rule` |
| `schema_draft` | 改动类别 `reextract`；字段上的 `reextract`；`extends`、`compatibility`；`derived` 改 `base`；**在写入过的表上**：表的时间类型变更、增删改 `entity_key`、改 `granularity`、`base` 改 `derived`、`ref` 与其他类型互转、改 `ref` 的目标、换一组来源键（`change_external_key`）、来源键字段改类型或收紧约束、`entity_key` 键字段改单位、精度或收紧约束（`change_unit`、`change_precision`、`tighten_constraint`）、改类型（`change_type`）、换量纲（`change_dimension`）（对应的改动码见 5.3；`reason` 是 `table_written`）；字段上的 `migrate`、表达式形式的 `backfill`（常量形式照做；`reason` 是 `parameter`，`param` 指到那个键）；`migrate` / `backfill` 表达式引用本字段以外的字段；最外层不是聚合的派生规则、沙箱函数规则。草稿里出现时整份草稿报 `not_in_this_version` |
| 标记 | `stale`、`pending_extraction`；`possibly_affected` 的 `applied_by_rule` |
| 提醒 | `job_items_appended` |
| 提示 | `job_failed`；`migration_progress` |
| 操作 | `extract_claim`、`extract_submit` |
| 错误 | `lease_expired`、`referenced` |
| slot 策略 | 冲突期间按来源级别裁定（第一版只有 `keep_current`）；额外的高影响表 / 字段；按事项类型与处理方式整类限定"某类处理只接受用户会话的确认"的开关（`user_session_only`；由判定推出、只给用户会话的那一类由 `undo_revoke_others` 管，见 contract §6） |
| 概况 | `catalog` 的表概况第一版只有行数、业务时间范围与规模提示 `scale`（`table` 档的 `profile`）；没有"最近一次写入时间"。`table` 档逐字段的取值示例（`examples`，最近 K 个不同取值）与 `described_by` 第一版不给；`list` 档按 slot 给的提示（`hints`，常见取值、最近一条、行数量级）不是它，见 4.2 |

**这一版尚未提供（第一版里有）**：这一版只提供第一版的一部分（[`07-scope-v1.md`](07-scope-v1.md) 第 7 节）。下面这些在第一版的设计范围内，本文照写，这一版里调用它们报 `not_in_this_version`。与上表分开：上表是第一版不做的，下表是第一版做、这一版暂未提供的。

| 哪一块 | 包括什么 | 类型在哪里 |
|---|---|---|
| 隐私删除的其余部分 | 预览 `rows[]` 的分页；预览与回执里的 `dangling_refs`、`orphaned_sources` | 4.7、5.4 |
| 部分结构改动 | 改时区（`change_timezone`）与改时间字段（`change_time_field`） | 5.3 |
| 对拍 | `log.reconcile`（内核里有实现，还没有接入接口） | 8.4 里 `log.reconcile` 的部分 |

---

## 1. 公共类型

### 1.1 标识

```ts
type SlotName = string;         // 用户内唯一；也接受 slot_id
type TableName = string;        // "ledger.expenses"，或在可见范围内不重名时 "expenses"
type FieldName = string;        // 不以 "_" 开头；不是 valid / valid_from / valid_to / row_id / entity_id；作用域内不分 ASCII 大小写唯一（见 04-contract 第 1 节）

type SlotId   = string;         // "sl_…"
type RowId    = string;         // "r_…"   事件类表、无时间表的一行
type EntityId = string;         // "e_…"   状态类表的一个实体
type SourceId = string;         // "s_…"   一条源数据
type ItemId   = string;         // "pi_…"  待处理事项；删除 ID 也是它
type DraftId  = string;         // "d_…"   schema 草稿
type ReadId   = string;         // "rd_…"  一次读取
type ConnectionId = string;     // "ci_…"  连接实例
type JobId    = string;         // "jb_…"  @later

type DeleteConfirm = string;    // "dc_…"  删除确认句柄，签名
type Cursor        = string;    // "cur_…" 翻页句柄，签名
```

### 1.2 序号与版本令牌

```ts
/**
 * 操作号。一次 write / resolve / delete / 撤回各有一个：它的头事件的 seq。
 * 对外出现的 #n 全部是操作号：回执的 seq、ver 里的序号、timeline 的条目、undo 的 n、
 * as_of / since / until 的取值。一次操作内部各条事件的 seq 不对外。
 */
type Seq = number;

/** "v57.0" = （最近一次改动这一行 / 实体当前状态的操作号，租户恢复次数）。恢复次数从 0 起。读取时返回，写入时原样带回。
 *  操作号取版本表里意图不是 schema_switch 的最新版本：schema 切换的补值不改 ver。 */
type Ver = string;

/** "h41.0"：history 的 as_of 返回的历史版本。不能用于写入，不参与兜底。操作号的取法同 Ver（不算 schema 切换的补值）。 */
type HistoricalVer = string;

/** slot 的 schema 版本，整数，从 1 起。 */
type Sv = number;

/** "iv_…"：待处理事项的版本令牌。事项详情与"新生成且回执给全了内容"的回执返回，resolve 时带回。 */
type ItemVer = string;
```

### 1.3 时间

```ts
type DateStr = string;          // "2026-11-10"
type Instant = string;          // RFC 3339，带偏移："2026-11-10T12:31:00+08:00"
/**
 * RFC 9557："2026-11-10T12:31:00+08:00[Asia/Shanghai]"。
 * 给出（读取结果与回执里的值）：该时区在这一瞬间的墙上时间，精确到毫秒（毫秒为 0 时不写小数）；偏移是该时区
 * 在这一瞬间的确切偏移舍到整分（四舍五入，恰好半分时向远离零的方向：-00:44:30 写作 -00:45），写成 ±HH:MM；
 * 方括号里是记下的时区名。UTC 写作 "+00:00[UTC]"。
 * 收进（写入）：偏移与时区名都写了的，偏移必须等于该时区在这个墙上时间的确切偏移按同一规则舍到整分（回拨的那一小时
 * 有两个瞬间，先取确切偏移恰好等于所写偏移的那一个，没有再取舍到整分后相等的那一个），相等就按确切偏移取瞬间，否则与时区不一致、拒绝（"+00:00"、"-00:00"
 * 也按偏移比）；写的是 Z 加时区名的，Z 表示瞬间是 UTC、本地偏移未知（RFC 9557），取这个 UTC 瞬间、记这个时区，
 * 不比偏移；只写时区名的按该时区的墙上时间取瞬间（时钟向前跳过的本地时刻取晚一个跳过长度的瞬间，往回拨出现两次的取较早的那一个，即 RFC 9557 / Temporal 的 "compatible"；分别给 local_time_shifted、local_time_ambiguous）；只写偏移的按偏移取瞬间，时区记为 slot 的。所以读出来的值原样
 * 写回，得到同一个瞬间与时区。
 */
type ZonedDateTime = string;

/** 业务时间上的一个点。表的粒度是 date 时取 DateStr，是 instant 时取 Instant。 */
type BizTime = DateStr | Instant;

/** 记录时间上的一个点：操作号，或时刻（换算成不晚于它的最后一个操作号；未来的时刻等于最新）。 */
type RecordPoint = Seq | Instant;   // 时刻不带偏移时按 slot 时区读，给 timezone_assumed（04-contract 第 4 节）

/** 业务时间区间，左闭右开。 */
interface Interval {
  /** null 表示起点开口，只出现在：事项区间（ItemTarget.spans）与详情各段里的整段时间（此时 valid_to 也是 null，
   *  整实体撤销成为候选），以及事项区间的第一段、详情的段起点开口时（整段时间上的写回被别的项切开之后）；
   *  写入回执里状态类表上作用于整段时间的那一段：整体撤销（不带区间的 revoke），整体撤销的 undo（op 的 intent 可以是
   *  update 或 correct），以及 include_later 一并回掉、成为候选的整段（applied 与 candidate 都是），此时 valid_to 也是 null；
   *  写入回执与 timeline 里回掉一次整体撤销的写回段（被别的项切开时起点开口）。
   *  读取结果里的行有起点（history 的 as_of 里出自被删内容的一端除外：那里 Row 的键缺着，不是 null）；标记里的事项各段按行的区间切过，事项第一段起点开口时取行的起点，所以也总有起点。 */
  valid_from: BizTime | null;
  valid_to: BizTime | null;        // null = 一直延续
  valid_to_inclusive?: DateStr;    // 只在 date 粒度且 valid_to 非 null 时给：区间里的最后一天
}
/** history 的 changes 条目的区间：同 Interval，但在仍待执行的删除碰到的行上，没有保留的请求为这个字段写明那一天时，那个键缺着（缺着不是 null，null 是开口；valid_to_inclusive 随 valid_to 一起缺），这一条标 partially_deleted。 */
interface ChangeInterval { valid_from?: BizTime | null; valid_to?: BizTime | null; valid_to_inclusive?: DateStr }
```

### 1.4 值

```ts
interface Quantity { value: string; unit: string }   // value 是十进制字符串："45"、"5.2"

/**
 * 字段的值，按 schema 声明的类型：
 *   text → string（返回时是 UntrustedText）     integer → 十进制字符串  decimal → 十进制字符串
 *   boolean → boolean                            enum → string           date → DateStr
 *   zoned_datetime → ZonedDateTime               quantity → Quantity     ref → RowId | EntityId | "@临时名"
 * integer 是 64 位有符号整数，会超出 JSON 数字的安全范围（2^53 − 1），所以结果里一律写成十进制字符串（与事件格式一致）。
 * 写入时 integer、decimal 也接受 JSON 数字（按原始文本解析，不经双精度）；integer 用 JSON 数字时须在安全范围内，否则写成字符串。
 * null = 清空（只对可选字段；必填字段报 validation_failed / required_missing）。清空是一次贡献，值来源是这次写入的证据。
 */
type Value = string | number | boolean | Quantity | null;

type Values = Record<FieldName, Value>;

/** 来自用户内容或调用方撰写、可能含指令的文本。字段值保持原样；不可信边界由外化面加（05-surfaces）。 */
type UntrustedText = string;
```

**与事件格式的写法对照**（同一个值在日志事件里与对外契约里的写法不同，实现时两边各按各的；见 [`09-event-format.md`](09-event-format.md) 1.2、1.3）：

| 值 | 契约（对外） | 事件格式（日志里） |
|---|---|---|
| 时刻 | RFC 3339，可带偏移 | UTC，固定毫秒精度，以 `Z` 结尾 |
| 带时区的时刻 `zoned_datetime` | 一个字符串（带偏移与时区名） | `{"instant": <时刻>, "zone": <IANA 时区名>}` |
| 业务时间区间 | `{valid_from, valid_to}`，开口的一端是 `null`；`date` 粒度另给 `valid_to_inclusive`。整段时间（事项区间与回执里作用于整段时间的那一段：整体撤销、它的 undo、include_later 一并回掉的候选）：`{valid_from: null, valid_to: null}`；起点开口（回掉一次整体撤销的写回段）：`valid_from` 为 `null` | `{"from", "to"}`，开口的一端缺省：`{"to"}` 起点开口，`{"from"}` 终点开口，`{}` 整段时间（`scope_valid` 的整段时间写 `[{}]`；见 09 §1.2） |
| 整数、小数、数量、日期、布尔、枚举、文本 | 两边相同（整数与小数都是十进制字符串） | 同左 |
| "存在"（这一行 / 这段是否存在） | 在字段名的位置上写 `"*"`：`fields` 的键、`unit` 与标记里的字段数组 | `"existence"`；事项 `target` 的 `unit` 写 `["existence"]` |
| 删除的逐行结果 | `result` | `outcome`（`results/<k>/target`），取值相同 |
| 执行后会改掉的段（事项的影响） | `impact.overwritten`（被覆盖的段）与 `impact.filled_gaps`（被填掉的无值区间） | `impact/<k>` 的 `overwritten_segment`：带 `gap` 的段（无值区间）在契约里进 `filled_gaps`；其余（含值被清空成 `null` 的段）进 `overwritten` |
| 疑似重复命中的行 | `FlaggedDetail.related`（命中的那组键值另在 `matched_values`） | `matched`（`write.base` 的 `duplicate`、`item.created` 的 `matched/<k>`） |

### 1.5 目标

```ts
/** 定位一行 / 一个实体 / 一个派生行。除 table 外恰好给一个（insert 时都不给）。
 *  例外：给没有来源键的行补键时，写入 op 同时给 row 与 external_key（04-contract 5.1）。 */
interface Target {
  table: TableName;
  row?: RowId;                             // 事件类表、无时间表
  entity?: EntityId;                       // 状态类表
  entity_key?: Record<FieldName, Value>;   // 状态类表，schema 声明了 entity_key 时：{"category": "餐饮"}
  /** 来源键：事件类表、无时间表，schema 声明了 external_key 时，给出全部键字段的值：{"origin": "band_app", "external_id": "m-2"}。
   *  只用于写入；读操作的参数不收它，给了报 invalid_argument。 */
  external_key?: Record<FieldName, Value>;
  key?: Record<FieldName, Value>;          // 派生表的分组键：{"month": "2026-11-01"}；不分组的整体聚合：空对象 {}。只读
}

/** 结果里的行标识：服务端总是给出 ID；有自然键 / 来源键 / 分组键时一并给出。派生行只给 key（分组键；不分组的整体聚合是空对象 {}）。 */
interface TargetRef {
  table: TableName;
  /** 表已被去掉时，删除的预览、回执与事项详情，以及撤回它的回执给出：此时 table 是这张表最后的名字，这里是它的 ID，因为现在可能有别的表用这个名字。回执按那次操作的那一刻算，重发时也一样；预览与事项详情按读取的那一刻算。 */
  dropped_table?: TableId;
  row?: RowId;
  entity?: EntityId;
  entity_key?: Record<FieldName, Value>;
  external_key?: Record<FieldName, Value>;
  key?: Record<FieldName, Value>;
}
```

### 1.6 主体

```ts
interface Actor {
  kind: "connection" | "user" | "member" | "system";
  id: string;            // ConnectionId、用户 ID、成员 ID（"mb_…"），或 "system"
  name: string;          // 连接实例名（"MacBook · Claude Code"）、用户给自己填的名字（没有时是他的 ID，见下）、成员的标签，或 "system"
  /** 主体已吊销（revoked）或因导入而停用（disabled）时给；正常时不给。它写过的数据 actor 不变，名字照旧显示。 */
  state?: "revoked" | "disabled";
}
```

写入回执（含 `resolve` 触发的写入）里的 `Actor` 取这次写入操作当时的样子：`name` 是日志里不晚于这次写入的最后一次登记或改名给出的名字，`state` 是那时的状态。"这次写入"指回执所属的那次操作，不是字段里 `seq` 指向的那次更早的操作：例如 `by: {seq: 11, actor}` 说的是现在生效的值由第 11 号操作给出，`actor` 的名字与状态仍取本次写入当时的。读操作与管理类操作的结果取现在的。所以之后的改名、吊销不改变一次写入的回执，幂等重放也给出同样的主体（[`03-data-model/04-write-and-read.md`](03-data-model/04-write-and-read.md)「幂等重放的回执」）。

**用户的名字**不在日志里：创世与导入登记用户时只有 ID。它由用户自己用 `tenants.rename` 填（服务器模式），只存在控制面（architecture §5 `principal_names`），由服务层填进 `Actor.name`：

- **读操作与管理类操作的结果**给现在的名字，历史里的旧记录也是；没有填过、清掉了，给 ID。能看到这条记录的都看得到这个名字，连接实例也是。
- **写入回执一律给 ID**，不给名字：名字不在日志里，没有「写入当时的名字」可取，给现在的会让幂等重放前后不同。
- 不用账户名或外部登录的显示名代替：它们没有经他同意给别人看。
- 按主体 ID 认：导入之后，原来那个租户的用户（已停用）给 ID；导入的就是他自己的导出、用户 ID 没变的，给他在这个租户填的名字。
- 本机模式没有控制面，一律给 ID。

### 1.7 每个操作都有的参数与结果

```ts
interface CommonParams {
  /** 可选的任务标识，自报。同一任务的读写用同一个值；参与 ver / item_ver / sv 的兜底与服务端请求键。HTTP 上经请求头传。 */
  task?: string;
}

interface WriteCommonParams extends CommonParams {
  /** 可选的显式幂等键。窗口 24 小时；同一个键配不同的请求内容报 invalid_argument。HTTP 上经请求头传。 */
  idempotency_key?: string;
}

interface PageParams {
  limit?: number;                  // 默认 20，上限 200
  cursor?: Cursor;
}

interface CommonResult {
  warnings?: Warning[];            // 第 7 节
  notices?: Notice[];              // 第 7 节，最多 3 条
}

interface PageResult {
  total: number;                   // 满足条件的总数
  next_cursor?: Cursor;            // 没有下一页时不给
  truncated?: { shown: number; total: number };   // 外化面按结果预算提前截断时给；截断点就是页边界
}
```

---

## 2. 证据

```ts
type EvidenceKind = "user_message" | "agent_note" | "tool_result" | "file_ref" | "source_ref";
type SourceLevel  = "user_stated" | "agent_inferred";      // external_authority @later

type EvidenceSegment = TextSegment | FileRefSegment | SourceRefSegment;

interface TextSegment {
  kind: "user_message" | "agent_note" | "tool_result";
  text: string;                    // 必填，非空
  level?: SourceLevel;             // 覆盖按 kind 推出的默认值。MCP 不暴露
  stated_at?: Instant;             // 可选：这句话是什么时候说的 / 这个结果是什么时候得到的。不给就是未知
}

interface FileRefSegment {
  kind: "file_ref";
  name: string;                    // 必填
  mime: string;                    // 必填
  size: number;                    // 必填，字节
  sha256: string;                  // 必填，十六进制
  origin?: string;                 // 来源位置（URL / 路径）
  excerpt?: string;                // 文本摘录
  level?: SourceLevel;
  stated_at?: Instant;
}

interface SourceRefSegment {
  kind: "source_ref";
  id: SourceId;                    // 同一 slot 里已有的、调用方交来的源数据；api_call、page_action 类的与宽限期内待删除的不能引用
}
```

op 上与证据有关的三个字段（定义在 `WriteOp`；`ResolveParams` 只取 `evidence` 与 `evidence_by_field`，见 5.2）：

```ts
interface EvidenceOnOp {
  /** 只属于这个 op 的段。 */
  evidence?: EvidenceSegment[];
  /** 引用请求级 evidence 的下标。evidence 与 evidence_refs 都没给时，引用全部请求级段。 */
  evidence_refs?: number[];
  /**
   * 按字段指明证据：字段名 → 下标数组。下标数的是这个 op 可见的段：先数内联段，再按 evidence_refs 的顺序数请求级段。
   * 保留键 "valid" 指状态类表区间参数（起点、显式终点）的出处。
   * 值没变的字段只有出现在这里才算佐证。数组不能为空，下标不能越界。
   */
  evidence_by_field?: Record<FieldName | "valid", number[]>;
}
```

源数据的种类比证据多两种：`api_call`（没带证据时的请求本身）与 `page_action`（人在 Artifact 的页面上做的写入的请求）；少一种 `source_ref`（引用不产生新的源数据）。“纠错”不是种类，是由写入意图得出的标注：一条源数据被某次 `intent: correct` 的写入用作值来源时，读结果里带 `correction: true`。

```ts
type SourceKind = "user_message" | "agent_note" | "tool_result" | "file_ref" | "api_call" | "page_action";
```

---

## 3. 标记

读结果的每一行带 `marks`（没有任何标记时不给）。

```ts
interface Marks {
  /** 有未解决的冲突事项；给出的是按规则裁定的生效值。一行可以有多个事项。 */
  disputed?: Array<{ item: ItemId; fields: Array<FieldName | "*">; spans?: Interval[] }>;   // "*" = 争议的是这一行 / 这段是否存在；spans：事项区间的各段
  /** 有提议尚未生效；给出的是当前值。 */
  awaiting?: Array<{ item: ItemId; fields: Array<FieldName | "*">; spans?: Interval[]; proposed?: Values | null; proposed_revert?: { undo: Seq } }>;  // proposed: null = 提议撤销；提议是一次回退时不给 proposed，给 proposed_revert
  /** 值已生效，只是被标记。 */
  flagged?: Array<{ item: ItemId; reason: FlaggedReason; related?: TargetRef }>;   // related：被比中的行里操作号最大的那一行；完整列表见事项详情的 related
  /** 该行被纠错过。 */
  corrected?: true;
  /** 该行已撤销。只在 include_revoked: true 时出现。 */
  revoked?: { seq: Seq };
  /** 本连接实例之前读过的这个目标后来受影响（按目标；状态类表按段）；值后来恢复则撤掉。几个原因时按 revoke > correct > retroactive > plan_changed 取一个。 */
  possibly_affected?: { reason: AffectedReason };
  /** 按时刻读、还原时，当时的部分数据已删除。 */
  partially_deleted?: true;
  /** 这一行受一项可撤回的删除影响（宽限期内；判据见 data-model「删除 · 撤回与宽限期」的"受影响"）。 */
  pending_deletion?: { item: ItemId };
  /** 这一行的某个 ref 字段指向的行 / 实体已撤销，或已被隐私删除。引用方的值不变（保留 ID），只标出来；目标的撤销被 undo 后标记消失。 */
  dangling_ref?: Array<{ field: FieldName; state: "revoked" | "deleted" }>;
  /** 这一行当前的值所用到的前提后来变了（04-contract 5.1「写入的前提」）。值没有动；是否仍然成立由读方判断。
   *  任何读取方都看得到。最多列 10 条，按 since 从新到旧；超出时另给 premise_changed_total。打标记、撤标记都不改这一行的 ver。
   *  同一 since 的几条，后声明的在前。前提目标所在的表（或 slot）对读方不可见时是第二种形状：只有这一行自己的东西（被覆盖的字段与 since），
   *  目标、声明的字段、所见版本、原因与表名都不给。前提目标所在的表已在 schema 切换里被删除（reason 为 schema_switched）时，
   *  读方的范围包含它（整个 slot，或按表 ID 列出了它）照第一种形状给，表名与声明的字段按删除之前的最后一版；
   *  否则是第二种形状——只剩下表也在范围里，不等于当初看得到被删的那张。 */
  premise_changed?: Array<{
    premise: TargetRef;            // 前提所在的行 / 实体
    premise_fields?: FieldName[];  // 声明的字段；没有 = 整行
    seen: Ver;                     // 声明时所见的版本
    reason: PremiseReason;
    since: Seq;                    // 使前提不同于所见值的那次操作（删除之后改指那次删除）
    fields: FieldName[];           // 本行里由这条声明覆盖的字段
    declared: { seq: Seq; actor: Actor };   // 哪次写入声明的
  } | {
    hidden: true;                  // 前提目标对读方不可见
    since: Seq;
    fields: FieldName[];           // 本行里由这条声明覆盖的字段
  }>;
  premise_changed_total?: number;  // premise_changed 超过 10 条时：总条数
  /** 派生行是读时算出的（规则依赖"现在"，或读状态类表而不带业务时间限定）：值随读取时刻而定，这一行不带 ver。 */
  computed_at_read?: true;
  /** 外部只读表的行：读的时候向提供方现取，没有 ver、出处与历史，两次读之间可能不同（04-contract「读外部只读表」）。 */
  linked?: true;
  stale?: { job: JobId };                        // @later
  pending_extraction?: { fields: FieldName[] };  // @later
}

type FlaggedReason  = "duplicate_keys";
type AffectedReason = "correct" | "revoke" | "retroactive" | "plan_changed" | "applied_by_rule" /* @later */;

/** 前提变了的原因。correct、revoke、retroactive、plan_changed 与 AffectedReason 同名同义；update：前提被变更（事件类表、无时间表上的 update 也算）；
 *  deleted：隐私删除改掉了前提的值；schema_switched：schema 切换删掉了所声明的字段（含随表删除的字段）。
 *  一次写入在所声明的范围上同时有追溯与未来的部分时取 retroactive。 */
type PremiseReason = "correct" | "update" | "revoke" | "retroactive" | "plan_changed" | "deleted" | "schema_switched";

/** 派生行没有自己的标记，带输入上的汇总：落进这个分区的基础行（规则 WHERE 之后的行；FILTER 不影响，HAVING 不涉及）里，
 *  在规则所依赖的字段上、或在这一行的"存在"上带标记的行数。同一行带同一种标记只算一次。四项都为 0 时也给。 */
interface InputMarks {
  disputed: number;
  awaiting: number;
  flagged: number;
  premise_changed: number;   // 规则所依赖的字段上带 premise_changed 的基础行数
  items: ItemId[];       // 涉及的未决事项，按 ID 的字符串顺序，最多 10 个
}
```

---

## 4. 读操作

### 4.1 读结果里的一行

```ts
interface Row extends TargetRef {
  /** 基础表的行必带。派生行也带：最近一次改动它的值的操作号，不能用于写入。
   *  读时计算的派生行（marks.computed_at_read）不带：它没有派生写入，值随读取时刻而定。外部只读表的行（marks.linked）也不带。 */
  ver?: Ver | HistoricalVer;
  historical?: true;             // as_of 读到的历史版本
  values: Values;                // 字段名 → 值。只含请求的 fields（默认全部）
  /** 状态类表：这一段的生效区间。一段一行；同一实体的各段 entity 与 ver 相同。
   *  history 的 as_of 里，在仍待执行的删除碰到的行上，在这里有端点的所选字段都没有保留的请求写明那一天时，这个键缺着（valid_to 缺着时 valid_to_inclusive 一起缺），这一行标 partially_deleted；
   *  缺着不是开口：开口的终点是 valid_to: null。 */
  valid_from?: BizTime;
  valid_to?: BizTime | null;
  valid_to_inclusive?: DateStr;
  marks?: Marks;
  /** 只有基础表的行：ver 里那次操作的写入者，不是调用方自己时才给（query 与 history 的 as_of）。 */
  changed_by?: Actor;
  input_marks?: InputMarks;      // 只有派生行
  detail?: RowDetail;            // detail: "detailed" 时
}

interface RowDetail {
  seq: Seq;                      // 最近一次改动它的操作号（与 ver 里的号相同：不算 schema 切换的补值）
  recorded_at: Instant;
  fields: Record<FieldName, {
    field_id: string;
    level?: SourceLevel;         // 仍在的值来源里字面命中的与 page_action 的各段里最高的声明级别；两样都没有时不给
    literal: "hit" | "miss" | "na";   // 字面命中
    ref?: { values: Values };    // ref 字段：被引用行的摘要
  }>;
  /** 这一行当前生效的全部前提声明（含没变的）。字段的含义同 Marks.premise_changed；state: current 时不给 reason、since。没有声明时不给。
   *  目标表不可见的声明只给 hidden、state、since（changed 时）、fields，同 Marks。history 的 as_of 不给（前提声明的状态不按时刻留存）。 */
  premises?: Array<
    | { premise: TargetRef; premise_fields?: FieldName[]; seen: Ver;
        state: "current" | "changed"; reason?: PremiseReason; since?: Seq;
        fields: FieldName[]; declared: { seq: Seq; actor: Actor } }
    | { hidden: true; state: "current" | "changed"; since?: Seq; fields: FieldName[] }
  >;
}
```

### 4.2 `catalog`

```ts
interface CatalogParams extends CommonParams {
  /** list（默认）：slot 与表的清单。table：某几张表的字段与概况。schema：某个 slot 的完整 schema 文档。 */
  level?: "list" | "table" | "schema";
  slot?: SlotName;               // list：只看这个 slot。schema：必填
  /** 只对 schema：读切换到这份草稿之后整个 slot 的文档（ID 已回填，base_version 是当前版本），不读当前版本。草稿是什么状态都可以读；照常记读取记录。
   *  草稿不存在、不属于 slot 或不可见报 not_found（draft）；slot 的表不全在可见范围内时它的草稿不可见。 */
  draft?: DraftId;
  tables?: TableName[];          // table：必填，1–10 张
  limit?: number;                // 只对 list：默认 50，上限 200（按表计）
  include_profiles?: boolean;    // 只对 list：本页每张表带 profile，与 table 档同一口径；默认 false
  /** 只对 list：true 时每个 slot 另给 counts（行数与未决事项数）。默认 false：Agent 平时用不到，不付这份代价；MCP 工具不暴露它。 */
  counts?: boolean;
  cursor?: Cursor;
}

type CatalogResult = CatalogList | CatalogTables | CatalogSchema;

interface CatalogList extends CommonResult, PageResult {
  level: "list";
  slots: Array<{
    slot: SlotName; slot_id: SlotId; sv: Sv; timezone: string;
    description?: UntrustedText;                 // slot 的说明（schema 文档 slot 一级的 description）；没有时不给
    migration?: MigrationStatus;                 // 迁移进行中时
    /** 从这个 slot 的数据算出的提示（04-contract 第 10 节 catalog「list 档的提示」），不写进库；按表留到它的 slot 下一次被写入、slot 时区换天，或 `instant` 粒度的状态类表有一段开始或结束。
     *  只数可见的基础表；一行都没有时不给；本页提示超出上限后的 slot、这次还有表留给之后的调用去算的 slot 也不给（见 hints_omitted）。
     *  一个 slot 的表分在几页时，只在它出现的第一页给。 */
    hints?: {
      common?: UntrustedText[];                  // 常见取值，至多 8 个，按出现次数降序；没有计入的字段时不给
      latest?: DateStr;                          // 最近一条：不晚于今天的最晚业务时间，slot 时区的日期；没有事件类、状态类表的行时不给
      rows_about: "<10" | "10+" | "100+" | "1k+" | "10k+" | "100k+";   // 可见基础表的行数之和的数量级；每张表至多数到 comfortable_rows 再多一行，100k+ 是最高一档
    };
    /** 只在 counts: true 时给。rows：各基础表 profile.rows 之和（口径同 table 档的 profile，派生表不计）；
     *  pending：调用方看得到的未决事项数（同 pending 的默认列表）。 */
    counts?: { rows: number; pending: number };
    /** aliases：表的别名，没有时不给。别名不参与名字解析（04-contract 第 10 节 catalog）。 */
    /** profile：只在 include_profiles 时给，与 CatalogTables 的 profile 相同；外部只读表、读时计算的派生表没有。 */
    tables: Array<{ table: TableName; table_id: TableId; kind: "base" | "derived" | "linked"; description: UntrustedText; aliases?: UntrustedText[]; label?: Record<string, UntrustedText>; profile?: CatalogTables["tables"][number]["profile"] }>;
  }>;
  /** 本页有几个 slot 没给 hints：提示的总长到了上限，或它还有表留给之后的调用去算；都给了时不给。 */
  hints_omitted?: number;
  /** 调用方是谁（04-contract 第 10 节 catalog）。list 档的结果里总有；MCP 的 slot_list 文本不显示它。 */
  caller: {
    actor: PrincipalId;
    kind: "user" | "member" | "connection";
    name?: UntrustedText;            // 连接实例的名字，或成员的标签；用户会话不给
    scopes: Scope[];                 // 用户会话给全部 scope
    slots: "all" | SlotId[];
  };
}

interface CatalogTables extends CommonResult {
  level: "table";
  tables: Array<{
    table: TableName; slot: SlotName; sv: Sv; timezone: string;
    table_id: TableId;                           // 表的 ID，改名不变（data-model「标识与对象」）；指向这张表的链接用它
    kind: "base" | "derived" | "linked";
    description: UntrustedText;
    aliases?: UntrustedText[];                   // 表的别名，至多 8 个；不参与名字解析
    label?: Record<string, UntrustedText>;       // 按语言标签给的展示名（07「展示名」），没有时不给；只给人看：不参与名字解析与对词
    link?: { provider: string; facts?: { rows?: number; earliest?: Instant; latest?: Instant } | { unavailable: true } };   // 外部只读表：它的行由哪个提供方给（不给 target），以及提供方说的概况：这次 catalog 批量问一次（提示，不是数据；现在给不了时 unavailable）
    /** 派生表不给：三种取值都不适用于派生表。 */
    time?: { type: "none" } | { type: "event"; field: FieldName } | { type: "state"; granularity: "date" | "instant" };
    entity_key?: FieldName[];
    external_key?: FieldName[];                  // 来源键的键字段（事件类表、无时间表）
    duplicate_keys?: FieldName[][];
    together?: FieldName[][];                    // 字段组：同组字段作为一个冲突单元
    fields: Array<{
      name: FieldName; type: FieldType; description: UntrustedText;
      aliases?: UntrustedText[];                 // 字段的别名，至多 8 个；不参与名字解析
      label?: Record<string, UntrustedText>;     // 字段的展示名，同表的；外部只读表的字段没有
      required?: true; unit?: string; min?: string; max?: string; values?: string[];
      ref?: { table: TableName; target: "row" | "entity" };
      /** decimal、quantity 字段：小数位数与舍入方式（schema 没声明时是编译器回填的默认值）。写入时超出的位数按它舍入（提醒 rounded）。 */
      precision?: { scale: number; rounding: Rounding };
      examples?: UntrustedText[];                // 最近 K 个不同取值
    }>;
    /** depends_on：规则依赖的字段，每项写成"表名.字段名"（"runs.distance"）。派生规则不跨 slot，表名是同一 slot 内的短表名，不带 slot 前缀。 */
    rule?: { id: string; version: number; sql: UntrustedText; time_dependency: "none" | "bucketed" | "now"; depends_on: string[] };
    /** 概况：`table` 档每张表都带。第一版不给字段的 examples 与 described_by；见 0.2。
     *  rows：事件类与无时间表是未撤销的行数，状态类表是区间段数（相邻且全部字段同值的段先合并；撤销在状态类表里是无值区间，不占行），派生表是它自己的行数。
     *  time_range：事件类表是时间字段的最早值与最晚值（只算未撤销的行）；状态类表的 from 是最早的区间起点，to 是最晚的 valid_to（不含，与契约里所有 valid_to 同一约定）；
     *  事件类表的 to 含（是时间字段的最晚值）；状态类表有一直延续的段时不给 to；
     *  无时间表、派生表与空表不给。日期型给 DateStr，时刻型给 Instant（UTC）。
     *  读时计算的派生表（rule.time_dependency 为 now）不带 profile。 */
    profile?: {
      rows: number;
      time_range?: { from: BizTime; to?: BizTime };   // 状态类表有一直延续的段时不给 to
      /** 规模提示：行数超过舒适线时给，读时按当前行数与内核自带的界线算出，不进事件，不是数据标记。
       *  large：超过 comfortable_rows、不超过 tested_rows；beyond_tested：超过 tested_rows。 */
      scale?: { level: "large" | "beyond_tested"; comfortable_rows: number; tested_rows: number };
    };
    described_by?: { actor: Actor; sv: Sv };     // 说明是谁、在哪一版写的
  }>;
}

type FieldType = "text" | "integer" | "decimal" | "boolean" | "enum" | "date" | "zoned_datetime" | "quantity" | "ref";

/** half_up：四舍五入，恰在一半时远离零。half_even：恰在一半时取偶。 */
type Rounding = "half_up" | "half_even";

interface CatalogSchema extends CommonResult {
  level: "schema";
  slot: SlotName;
  sv: Sv;                        // 带 draft 时是这份草稿确认后会成为的版本，否则是当前版本
  draft?: DraftId;               // 带 draft 参数时原样回显
  document: SchemaDocument;      // ID 与 base_version 已填好，改完可直接交给 schema_draft。带 draft 参数时是切换到那份草稿之后整个 slot 的文档
  policy: SlotPolicy;            // 只读，8.2。总是当前生效的策略：草稿不改策略
}

/** schema 文档。格式的权威定义在 data-model「schema 文档格式」。 */
type SchemaDocument = Record<string, unknown>;

interface MigrationStatus {
  target_sv: Sv;
  state: "building" | "failed";
  progress?: { done: number; total: number };  // @later：第一版构建在一个事务里，提交之前没有进度
  item?: ItemId;                 // 对应的 schema_change（或 @later migration_diff）事项
  failure?: {                    // 只在事项详情里、构建失败于换算不了的值时：第一个这样的值在哪儿，读时按当时的日志重算（data-model「失败与崩溃」）；不带值本身
    table: TableName;            // 按迁移起点那一版的名字
    field: FieldName;
    row: RowId;
    reason: "out_of_range" | "unit_dimension";
  };
}
```

例（`level: "list"`）：

```json
{ "level": "list" }
```
```json
{
  "level": "list", "total": 3,
  "slots": [{
    "slot": "ledger", "slot_id": "sl_4KTZ…", "sv": 2, "timezone": "Asia/Shanghai",
    "description": "家里的日常支出与预算；不记投资",
    "hints": { "common": ["房租", "基金", "外卖", "盒马"], "latest": "2026-12-15", "rows_about": "1k+" },
    "tables": [
      { "table": "expenses", "kind": "base", "description": "每笔支出一行" },
      { "table": "budgets", "kind": "base", "description": "各类别的月度预算" },
      { "table": "monthly_total", "kind": "derived", "description": "每月支出合计" }
    ]
  }]
}
```

### 4.3 `query`

```ts
interface QueryParams extends CommonParams, PageParams {
  table: TableName;
  /** 只读这一行（事件类表、无时间表）或这一实体（状态类表），与 where 等条件同时成立。
   *  不存在、不属于这张表、已撤销（没给 include_revoked）时返回空的 rows，不报错。两个都给报 invalid_argument / mutually_exclusive。
   *  状态类表给 row：invalid_argument / malformed；事件类表或无时间表给 entity：invalid_argument / not_state_table；派生表：derived_table；外部只读表：linked_table，在向提供方取数之前（04-contract 第 10 节 query）。
   *  这一版 MCP 的 saveslot_query 不暴露这两个参数（工具参数不变）。 */
  row?: RowId;
  entity?: EntityId;
  /** 条件之间是"与"。状态类表在带 valid_during 时，field 还可以是 "valid_from" / "valid_to"。 */
  where?: Array<{ field: FieldName | "valid_from" | "valid_to"; op: WhereOp; value?: Value | Value[] | boolean }>;
  /** 默认：事件类表按发生时间倒序；状态类表按实体、再按 valid_from；无时间表按最近改动倒序；派生表按分组键升序。 */
  order?: Array<{ field: FieldName; dir?: "asc" | "desc" }>;
  fields?: FieldName[];
  /** 业务时间某一刻。只对状态类表。 */
  valid_at?: BizTime;
  /** 业务时间区间 [a, b)。状态类表：返回与它相交的每一段。事件类表：按发生时间字段筛选。 */
  valid_during?: [BizTime, BizTime | null];
  /** valid_during 返回的段：true = 端点截到区间内。默认 false。 */
  clip?: boolean;
  /** valid_during 返回的段：true（默认）= 按所选字段合并相邻同值段。 */
  coalesce?: boolean;
  /** 求值时刻："今天"（依赖"今天"的派生值）与不带时间限定读状态类表都取它。不传取入口时刻。 */
  at?: Instant;
  include_revoked?: boolean;     // 默认 false
  /** 默认 concise。detailed：每行另给 RowDetail（4.1）。只在返回 Row 的地方有：query，以及 history 的 as_of。 */
  detail?: "concise" | "detailed";
}

/**
 * = !=        所有类型
 * < <= > >=   integer、decimal、quantity（同量纲换算后比较）、date、zoned_datetime
 * in          value 是数组；适用类型同 =
 * contains    只对 text：子串匹配，区分大小写
 * is_null     value 是布尔：true = 为空，false = 不为空
 */
type WhereOp = "=" | "!=" | "<" | "<=" | ">" | ">=" | "in" | "contains" | "is_null";

/** 一次读取用到的一张外部只读表（04-contract「读外部只读表」）。 */
interface LinkedRead {
  table: TableName;
  /** 向提供方要的业务时间范围，含起不含止（valid_during 的止为 null 时没有 to）；无时间类的表没有。 */
  range?: { from: Instant; to?: Instant };
  /** 没给业务时间条件的引用读的是这么多小时的缺省窗口（时间字段是日期的表按它取整日，契约「读外部只读表」）；没有别的引用把取数放宽时，range 就是这个窗口。sql 里同一张表另有带范围的引用、或为派生表整张取回时，range 或 whole 说的是取了多少，这一项说没写时间条件的引用只留哪一段。 */
  default_window_hours?: number;
  /** 为从它算出的派生表整张取回、不限时间（`sql` 经由派生表读它时）；这时没有 range。 */
  whole?: true;
  /** 提供方给这个调用方过滤掉的部分：范围、扣下的字段（这张表的字段名）与原因，不给值。 */
  filtered?: Array<{ from?: Instant; to?: Instant; fields?: FieldName[]; reason: UntrustedText; reason_truncated?: true }>;
}

interface QueryResult extends CommonResult, PageResult {
  table: TableName; slot: SlotName; sv: Sv;
  rows: Row[];
  linked?: LinkedRead;           // 读的是外部只读表时
  /** 按某一时刻读（后面的页按第一页的时刻读），而这时表里有一行落在一项已执行的删除抹掉的段里：这一行不列出（data-model 03-deletion「按一个时刻读」）。 */
  partially_deleted?: true;
}
```

例：

```json
{ "table": "expenses", "where": [{ "field": "date", "op": "=", "value": "2026-11-10" }] }
```
```json
{
  "table": "ledger.expenses", "slot": "ledger", "sv": 1, "total": 1,
  "rows": [{
    "table": "ledger.expenses", "row": "r_01JC8Z…", "ver": "v25.0",
    "values": { "date": "2026-11-10", "category": "餐饮", "amount": { "value": "54", "unit": "CNY" }, "note": null },
    "marks": { "corrected": true }
  }]
}
```

状态类表，`valid_during`：

```json
{ "table": "budgets", "where": [{ "field": "category", "op": "=", "value": "餐饮" }],
  "valid_during": ["2026-10-01", "2027-01-01"] }
```
```json
{
  "table": "ledger.budgets", "slot": "ledger", "sv": 2, "total": 3,
  "rows": [
    { "table": "ledger.budgets", "entity": "e_01JCB2…", "entity_key": { "category": "餐饮" }, "ver": "v55.0",
      "values": { "category": "餐饮", "amount": { "value": "5000", "unit": "CNY" } },
      "valid_from": "2026-10-01", "valid_to": "2026-11-02", "valid_to_inclusive": "2026-11-01" },
    { "table": "ledger.budgets", "entity": "e_01JCB2…", "entity_key": { "category": "餐饮" }, "ver": "v55.0",
      "values": { "category": "餐饮", "amount": { "value": "3000", "unit": "CNY" } },
      "valid_from": "2026-11-02", "valid_to": "2026-11-10", "valid_to_inclusive": "2026-11-09" },
    { "table": "ledger.budgets", "entity": "e_01JCB2…", "entity_key": { "category": "餐饮" }, "ver": "v55.0",
      "values": { "category": "餐饮", "amount": { "value": "4000", "unit": "CNY" } },
      "valid_from": "2026-11-10", "valid_to": null }
  ]
}
```

### 4.4 `sql`

```ts
interface SqlParams extends CommonParams {
  /** 单条 SELECT。表与字段用名字，可以引用可见范围内多个 slot 的表；状态类表可用 FOR VALID_TIME AS OF … / FROM … TO …；不能用 NOW()。
   *  白名单见 data-model「受限 SQL」（03-data-model/11-restricted-sql.md）。 */
  sql: string;
  /** 位置参数 $1, $2… 的值：字符串、数字、布尔、null。带单位的量传该列声明单位下的十进制字符串。 */
  params?: Array<string | number | boolean | null>;
  max_rows?: number;             // 每页行数。默认 100，上限 1,000
  at?: Instant;                  // 求值时刻：saveslot_today()、saveslot_now() 与不带时间限定读状态类表都取它。不传取入口时刻
  cursor?: Cursor;               // MCP 不暴露
}

interface SqlResult extends CommonResult {
  sv: Record<SlotName, Sv>;      // 查询涉及的每个 slot 各自的 schema 版本
  columns: Array<{ name: string; type: FieldType | "unknown"; unit?: string; label?: Record<string, UntrustedText> }>;   // label：原样取出的已声明字段那一列，给它的展示名（03-data-model/11「输出列与它的字段」）；别的列没有
  /** 每行一个数组，顺序同 columns。integer、decimal、quantity 列的单元格都是十进制字符串（与 §1 一致，不因数值小而写成 JSON 数字），单位在 columns 里。整个 rows 是不可信文本。 */
  rows: Array<Array<string | number | boolean | null>>;
  total?: number;                // 能低成本得出时给
  next_cursor?: Cursor;
  truncated?: { shown: number; total?: number };
  /** 从这次查询读到的行版本集合算出的标记汇总。 */
  marks_summary?: InputMarks & { possibly_affected?: number; partially_deleted?: true };
  linked?: LinkedRead[];         // 引用了外部只读表时：每张一项
}
```

结果不带 `ver`，也不自动加行 ID（需要时在查询里自己选 `row_id` / `entity_id`）。例：

```json
{ "sql": "SELECT category, sum(amount) AS total FROM expenses WHERE date >= $1 GROUP BY 1 ORDER BY 2 DESC",
  "params": ["2026-11-01"] }
```
```json
{
  "sv": { "ledger": 1 },
  "columns": [{ "name": "category", "type": "text" }, { "name": "total", "type": "quantity", "unit": "CNY" }],
  "rows": [["餐饮", "54"], ["交通", "35"]],
  "total": 2,
  "marks_summary": { "disputed": 1, "awaiting": 0, "flagged": 0, "premise_changed": 0, "items": ["pi_7C2E…"] }
}
```

### 4.5 `history`

```ts
type HistoryParams = TimelineParams | AsOfParams | ChangesParams | CompositionParams;

interface TimelineParams extends CommonParams, PageParams, Target {
  mode?: "timeline";             // 默认
  expand_sources?: boolean;      // 附原文片段
}

interface AsOfParams extends CommonParams, PageParams, Target {
  mode: "as_of";
  /** 记录时间：操作号、时刻，或"某次读取当时"。 */
  as_of: RecordPoint | { read: ReadId } | { task: string };
  /** 不给时，状态类实体返回当时所知的全部段。 */
  valid_at?: BizTime;
  detail?: "concise" | "detailed";   // 同 QueryParams.detail
}

interface ChangesParams extends CommonParams, PageParams {
  mode: "changes";
  table: TableName;              // 基础表。派生表报 invalid_argument（derived_table）
  row?: RowId; entity?: EntityId; entity_key?: Record<FieldName, Value>;   // 不给目标 = 整张表
  /** 不含。必填。"my_last_read" = 本连接实例（带 task 时只认同一任务）读过的位置里最靠后的一个，按读取覆盖的范围认（整张表的调用只认覆盖这张表的读取）；没读过报 read_first（no_read），只在别的 task 下读过报 read_first（task_mismatch）。0 是从头看起。 */
  since: RecordPoint | "my_last_read";
  /** 含。默认最新。 */
  until?: RecordPoint;
}

interface CompositionParams extends CommonParams, Target {   // @later
  mode: "composition";
  as_of?: RecordPoint;
}

interface TimelineResult extends CommonResult, PageResult {
  mode: "timeline";
  /** sv：当前版本。entries 里全部值、单位、字段名都是这一版的形状（affected 除外）：切换之前的值取新版表里换算好的那一份。 */
  target: TargetRef; sv: Sv;
  timezone: string;              // slot 的时区（同 catalog 的 timezone）：结果里的时刻按它显示
  /** 当前版本。只有它能用于写入；返回它算一次逐行读。 */
  ver: Ver;
  entries: TimelineEntry[];      // 新的在前
  /** 读过各版本的读取（任何连接实例的）；seq 是读到的版本。不给查询条件。只在首页给。 */
  reads?: Array<{ read: ReadId; seq: Seq; at: Instant; actor: Actor; task?: string }>;
  /** 目标有一段记录时间被已执行的删除抹掉（data-model 03-deletion「删除执行时的版本表」）：每一页都带。操作号在一段 [o, c) 的 (o, c] 里的操作，这一行的 before 不给；o 自己的照给。 */
  partially_deleted?: true;
}

interface TimelineEntry {
  seq: Seq;
  recorded_at: Instant;
  actor: Actor;
  intent: VersionIntent;
  /** 这次写入是怎么来的：普通写入不给。 */
  via?: { resolve: ItemId; decision: Decision } | { deletion: ItemId; action: "confirm" | "cancel" } | { undo: Seq }
      | { schema: { sv: Sv } };   // schema 切换时常量 backfill 补出的值：actor 是 system，没有源数据
  valid?: Interval;              // 状态类表：这次写入涉及的最大区间；逐字段的在 fields 里
  /** 状态类表上一个字段在这次写入里可以有几项（各段的值或结果不同），此时值是按区间排好的数组。 */
  fields: Record<FieldName | "*", TimelineField | TimelineField[]>;
  /** 这次写入还写过如今已被删掉的字段：那些字段不在当前版本里，不出现在 fields 里，不给名字也不给值；要看用 history 的 as_of 取这一条的 seq。 */
  dropped_fields?: true;
  /** 这次写入声明的前提，形状同写入回执（5.1），与请求一一对应；state 是现在的状态。重申与清除各是一条（fields 可能为空）；清除时是空数组。
   *  同一请求里对同一行的几个 op 各是一条，同一操作号之内按 op 下标从大到小（与整张表新的在前一致）。
   *  已不再作数的声明（被同一目标上更晚的声明取代，或被清除）给 state: "ended"，不带 reason、since：它现在不参与任何标记。
   *  前提目标所在的表（或 slot）对读方不可见时，那一条是第三种形状：有意的例外，给 state 与 since，不给是什么变了、怎么变的
   *  （目标、声明的字段、所见版本、原因与表名）；条数与次序照旧。ended 与不可见的形状只在 timeline 里出现（回执里没有：写入方看得到自己声明的目标）。
   *  后面的页停在第一页的操作号上，但 state 与 since 是现在的，所以 since 可以大于这一页所停的操作号。 */
  premises?: Array<OpResult["premises"][number] | {
    target: TargetRef; fields?: FieldName[]; ver: Ver;
    state: "ended";                // 已被取代或清除
  } | {
    hidden: true;                  // 前提目标对读方不可见
    state: "current" | "changed" | "ended";
    since?: Seq;                   // 只在 state 为 changed 时有
  }>;
  /** 派生值照那次写入时的派生表定义给出（派生表不存历史）。之后有切换改过那张派生表（规则版本变了或被重建）时带 sv：这几个派生值是那一版的。 */
  affected?: { derived: DerivedChange[]; reads: number; sv?: Sv };
}

interface TimelineField {
    result: TimelineResultCode;  // 以最近一次给出的为准：写入时的结果，或之后被隐私删除重述的结果
    no_value?: true;             // 这一项（回退、回到合并基）把该字段置为没有值（状态类表：在它的区间上）
    uncovered?: true;            // 这一项（回退、回到合并基）只是让被回掉的写入在这一段不再生效，不给值：这一段回到撤销造成的空洞
    /** 只在 "*" 的项上：false = 这一项撤销这条记录（状态类表：在它的区间上），true = 让它重新存在。说的是这一项做什么，是否生效看 result；ChangesResult 里 "*" 的 after 同义，但与 result 一样以最近一次给出的为准：隐私删除可能把一种改判成另一种，而 ChangesResult 仍给当时的变化。其他项不给，日志里读不出时也不给。 */
    exists?: boolean;
    before?: Value; after?: Value;
    valid?: Interval;            // 状态类表：这一项解析出的区间（以最近一次给出的为准：写入时，或之后被隐私删除重新解析的）
    removed?: true;              // 内容已按删除移除；此时 result 是 removed
    /** schema_const：这个值出自第 sv 版 schema 切换时的常量 backfill（常量没有源数据，schema 里的它不随隐私删除清除；状态类表上补出的那一段可以随删除清除）。 */
    sources?: { value: SourceRef[]; operation: SourceRef[]; schema_const?: { sv: Sv } };
}

interface SourceRef {
  id: SourceId; kind: SourceKind;
  correction?: true;             // 被一次纠错写入用作值来源
  level?: SourceLevel; literal?: "hit" | "miss" | "na";
  text?: UntrustedText;          // expand_sources: true 时；已删除的不给
  removed?: true;
}

interface AsOfResult extends CommonResult, PageResult {
  mode: "as_of";
  as_of: { seq: Seq; recorded_at?: Instant };   // 早于第一条操作：seq 为 0，不带 recorded_at
  sv: Sv;                        // 当时的 schema 版本，值按它解释
  timezone: string;              // slot 现在的时区（同 catalog 的 timezone）：结果里的时刻按它显示
  rows: Row[];                   // ver 是 HistoricalVer，historical: true；目标当时不存在则为空
  /** 有内容因删除没有给出：有行带 partially_deleted，或有一段没列出（有值不给、又没有一个字段给得出值；或带 valid_at 时只有不给的那一端才定得了它命中没有），这几样出自仍待执行的删除；或有行或实体在这个时刻落在已执行的删除抹掉的一段里，不列出。
   *  结果为空时也给：那不等于目标当时不存在。 */
  partially_deleted?: true;
  other_reads?: Array<{ read: ReadId; seq: Seq; at: Instant }>;   // as_of: {task} 时：同一任务对这个目标的其余读取，从新到旧
}

/** before / after 没有值时不给，出自已被删除去掉的贡献时也不给（这一条带 partially_deleted）。"*"：布尔，true 表示存在。 */
interface ChangedField { before?: Value; after?: Value }

interface ChangesResult extends CommonResult, PageResult {
  mode: "changes";
  target: TargetRef;             // 表，或所看的行 / 实体
  /** 当前版本。changes 里全部值、单位、字段名都是这一版的形状：切换之前的值取新版表里换算好的那一份，换算本身不是变化。 */
  sv: Sv;
  timezone: string;              // slot 的时区（同 catalog 的 timezone）：结果里的时刻按它显示
  since: Seq; until: Seq;        // 解析出的操作号：之后（不含）至此（含）
  /** 新的在前。一条是一次操作对一行 / 实体的改动。 */
  changes: Array<{
    seq: Seq; recorded_at: Instant; actor: Actor;
    intent: VersionIntent;       // 含 deletion、deletion_cancelled：由删除确认或撤回产生的版本；deletion 也用于已执行的删除抹掉的一段的起点 o 那一条，此时 seq、actor、recorded_at 是操作 o 的
    target: TargetRef;
    /** 只列值实际变了的字段；已被删掉的字段不出现。让这一行 / 实体从无到有的操作总有条目，fields 可以为空：新增（只在后来被删的字段上写过值），或事件类表、无时间表上删除的确认或撤回把整行带回来（回来的这一行字段都为空）；为空的只会是这两种。事件类表、无时间表：每个字段一个对象。状态类表：每个字段是按区间排好的数组，每段各有区间（与 timeline 的 TimelineField[] 同形）。"*" 是这一行 / 这一段是否存在，撤销或撤销的撤回改变它时给，一行变成没有记录、或从没有记录变成已撤销时也给：事件类表、无时间表上是单个对象，没有记录的一侧不给；状态类表上是按段的数组、每段都带 before。
     *  已执行的删除抹掉的一段的两头各一条（04-contract「`history`」）：起点 o 那条只有 "*"，是只带 before 的单个对象；确认 c 那条的 "*" 是只带 after 的单个对象（状态类表上也不按段），另给每个有值字段的 after。
     *  事件类表、无时间表上，宽限期内的删除把一行整个拿走时，确认那条（intent deletion、partially_deleted）的 "*" 也是只带 before 的单个对象，之前有值的字段各给 before、不给 after：出自被删内容的是 {}，出自保留内容的照给。只带 before 的单个 "*" 一律是「这一行从这次操作起没有记录了」；拿走它的删除还能不能撤回看 pending（对这一行写入也会报 not_found 带 deletions，timeline 照常应答）。撤回删除让这一行回来的 deletion_cancelled 条目不给 "*"。撤回一项删除、而另一项删除仍让这一行不存在时，deletion_cancelled 条目的 "*" 同样只带 before；一次写入结束了撤销、而这一行的必填字段已被删时，那次写入的条目也是（before 是 false）。只带 after 的单个 "*"：之前没有可给的记录，条目给的是这一行从这里起的全部；除了 c 处，还出在一行从没有变成已撤销处（after 是 false，intent 是 deletion 或 deletion_cancelled）。全部六种变化见 04-contract「一行的三种状态」。 */
    fields: Record<FieldName | "*", ChangedField | Array<ChangedField & { valid: ChangeInterval }>>;
    /** 某个字段的 before 或 after 出自一项已被删除去掉的贡献（宽限期内或已执行）：那一侧不给（data-model「删除 · 版本表」）；或某一段 valid 的一端缺着（ChangeInterval），这一半只按仍待执行的删除判。也用于已执行的删除抹掉的一段的两头（o、c 两条）。 */
    partially_deleted?: true;
  }>;
  /** 结果的目标里有行或实体有一段被已执行的删除抹掉的记录时间 [o, c) 与窗口有共同的操作（按头事件的操作号），或窗口只盖住这一段的 c、而那项删除把这一行整个拿走（c 处没有条目）：那段时间不是没有变化，而是读不到。条目一条都没有时也带。 */
  partially_deleted?: true;
}
```

例（`timeline`）：

```json
{ "table": "expenses", "row": "r_01JC8Z…" }
```
```json
{
  "mode": "timeline", "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" }, "sv": 1, "timezone": "Asia/Shanghai", "ver": "v25.0", "total": 2,
  "entries": [
    { "seq": 25, "recorded_at": "2026-11-10T12:41:07+08:00",
      "actor": { "kind": "connection", "id": "ci_01A…", "name": "MacBook · Claude Code" }, "intent": "correct",
      "fields": { "amount": { "result": "applied",
        "before": { "value": "45", "unit": "CNY" }, "after": { "value": "54", "unit": "CNY" },
        "sources": { "value": [{ "id": "s_2", "kind": "user_message", "correction": true, "level": "user_stated", "literal": "hit" }], "operation": [] } } },
      "affected": { "derived": [{ "table": "ledger.monthly_total", "key": { "month": "2026-11-01" }, "field": "total",
        "before": { "value": "45", "unit": "CNY" }, "after": { "value": "54", "unit": "CNY" } }], "reads": 0 } },
    { "seq": 21, "recorded_at": "2026-11-10T12:31:40+08:00",
      "actor": { "kind": "connection", "id": "ci_01A…", "name": "MacBook · Claude Code" }, "intent": "insert",
      "fields": {
        "date": { "result": "applied", "after": "2026-11-10",
          "sources": { "value": [{ "id": "s_1", "kind": "user_message", "literal": "miss" }], "operation": [] } },
        "category": { "result": "applied", "after": "餐饮",
          "sources": { "value": [{ "id": "s_1", "kind": "user_message", "literal": "miss" }], "operation": [] } },
        "amount": { "result": "applied", "after": { "value": "45", "unit": "CNY" },
          "sources": { "value": [{ "id": "s_1", "kind": "user_message", "level": "user_stated", "literal": "hit" }], "operation": [] } } } }
  ]
}
```

### 4.6 `sources`

```ts
interface SourcesParams extends CommonParams, PageParams {
  mode?: "list" | "search" | "get";   // 默认 list
  slot?: SlotName;
  kind?: SourceKind;
  from?: Instant;                     // 记录时间，[from, to)；不带偏移时按所给 slot 的时区读，这时要给 slot（04-contract 第 4 节）
  to?: Instant;
  q?: string;                         // search：必填。第一版是子串匹配
  id?: SourceId;                      // get：必填
}

interface SourcesListResult extends CommonResult, Omit<PageResult, "total"> {
  mode: "list" | "search";
  /** list 总是给。search 只在满足过滤条件的源数据一次调用就能扫完时给（全部命中）；扫不完时不给，靠 next_cursor 表示还有（04-contract sources）。 */
  total?: number;
  sources: Array<{
    id: SourceId; kind: SourceKind; slot: SlotName;
    recorded_at: Instant; stated_at?: Instant; actor: Actor;
    correction?: true;                // 被一次纠错写入用作值来源
    excerpt?: UntrustedText;          // 原文的前 200 个字符；已删除 / 待删除的不给
    file?: { name: UntrustedText; mime: string; size: number };
    deletion?: SourceDeletion;
  }>;
}

interface SourcesGetResult extends CommonResult {
  mode: "get";
  id: SourceId; kind: SourceKind; level: SourceLevel; slot: SlotName;
  recorded_at: Instant; stated_at?: Instant; actor: Actor;
  correction?: true;                  // 被一次纠错写入用作值来源
  text?: UntrustedText;
  file?: { name: UntrustedText; mime: string; size: number; sha256: string; origin?: UntrustedText; excerpt?: UntrustedText };
  /** 它产生了哪些数据。role：value 是这些项的值来源（同一项它也是操作来源或区间来源时只列这一条）；operation 是这次操作的来源；interval 是这些项区间参数的来源（状态类表上带区间的写入与撤销的 valid_sources），只作区间来源时才列。 */
  produced?: Array<{ target: TargetRef; seq: Seq; fields: FieldName[]; role: "value" | "operation" | "interval" }>;   // 至多 50 条（合并后的一组算一条），按操作号升序取最早的 50 条；不分页
  produced_total?: number;            // produced 一共有多少条，只数调用方看得见的表；给 produced 时就给
  deletion?: SourceDeletion;          // 有它时不给 text / file / produced
}

/** pending：宽限期内，内容读不到，可撤回；带 overdue 的已到期但尚未物理删除，不能再撤回（同 DeletionDetail）。removed：已物理删除。 */
type SourceDeletion =
  | ({ state: "pending"; item: ItemId; expires_at: Instant; overdue?: true } & CancelLimit)   // CancelLimit: 见 4.8
  | { state: "removed"; at: Instant; reason: TombstoneReason };

/** expiry：宽限期到期。restore_backfill：恢复备份后按删除登记补做。import_placeholder：导入时为导出里占位的待删除项补的墓碑。 */
type TombstoneReason = "expiry" | "restore_backfill" | "import_placeholder";
```

例（`get`）：

```json
{ "mode": "get", "id": "s_2" }
```
```json
{
  "mode": "get", "id": "s_2", "kind": "user_message", "correction": true, "level": "user_stated", "slot": "ledger",
  "recorded_at": "2026-11-10T12:41:07+08:00",
  "actor": { "kind": "connection", "id": "ci_01A…", "name": "MacBook · Claude Code" },
  "text": "不对，午饭是 54 元",
  "produced": [{ "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" }, "seq": 25, "fields": ["amount"], "role": "value" }]
}
```

### 4.7 `deletion_preview`

```ts
type DeletionPreviewParams =
  | (CommonParams & PageParams & {
      kind: "privacy" | "evidence" /* @later */;
      /** 要删的源数据。必填、非空；必须属于同一个 slot。 */
      sources: SourceId[];
      rows?: Target[];               // @later：去掉这些行的全部贡献
    })
  | (CommonParams & {
      /** 整个 slot 的删除。只收 slot_id：给的是名字报 invalid_argument（param: "slot_id"）。
       *  要 saveslot.delete，slot 在调用方的范围内；确认（delete）只给用户会话。 */
      kind: "slot";
      slot_id: SlotId;
    })
  | (CommonParams & PageParams & {
      /** 按已有的 dc_ 重出预览。MCP 不暴露。 */
      confirm: DeleteConfirm;
    });

interface DeletionPreviewResult extends CommonResult, PageResult {   // 分页只对 rows[]；total 是 rows 的总数
  confirm: DeleteConfirm;
  confirm_expires_at: Instant;
  /** 宽限期的到期时刻（假如此刻确认：确认时刻加上宽限期），与整个 slot 的预览相同；确认后由 DeleteResult.deletion.expires_at 给出到期时刻。
   *  在生成预览的那一刻算，凭 {confirm} 重新生成时也是；不在 dc_ 绑定的影响摘要里。 */
  grace_until: Instant;
  /** 同 CancelLimit（4.8），假如此刻确认；何时算、不在 dc_ 绑定的内容里，都同 grace_until。 */
  cancellable_until?: Instant;
  cancellable_until_by?: ItemId;
  slot: SlotName;
  kind: "privacy" | "evidence" /* @later */;
  totals: { sources: number; rows: number; derived: number };
  rows: DeletionRowResult[];
  /** 原本未生效、将因删除生效的写入。最多 50 条，另给总数。 */
  /** valid：这次写入将生效的整体范围（几段时取整体，逐段的执行后见 timeline）。 */
  now_effective: Array<{ seq: Seq; target: TargetRef; fields: Values; valid?: Interval; item: ItemId; item_becomes: "superseded" | "open" }>;
  now_effective_total: number;
  /** 冲突将因删除消失、但仍属高影响的写入：转为待确认，不直接生效。 */
  now_awaiting: Array<{ seq: Seq; target: TargetRef; fields: Values; valid?: Interval; from_item: ItemId; impact: AwaitingImpact }>;
  now_awaiting_total: number;
  /** 删除让连接实例在 undo_revoke_others 为 user_confirms 时做过的事，此前没有去掉、现在会去掉别的主体写下的段（contract §10 deletion_preview）：
   *  已经生效的撤回、撤销（seq 是那次写入），或 take_candidate、take_previous、已标记事项的 revoke（seq 是那次 resolve，另给 item 与 decision）。
   *  writers：被去掉的段的写入者里不是那个连接实例的，也就是 undo_revoke_others 的判定里所说的别的主体（data-model「撤回某次写入（`undo`）」的写入者）；那个连接实例自己写下的段不计。照记录生效，单列只供确认删除的一方在确认之前看到；现算，不进删除事件。没有时不给，最多 50 条，另给总数。 */
  now_removes_others?: Array<{ seq: Seq; target: TargetRef; item?: ItemId; decision?: Decision; writers: Actor[] }>;
  now_removes_others_total?: number;
  /** 只看状态类表：本身没被删、删除之后读得到的日子变少的值。同一次写入在同一个实体上、before 与 after 各段都相同的字段合为一条。from_seq 与 schema_const 二者必有其一，意思同 reverted_to。
   *  after 为空：之后哪天都读不到。lost：读不到了的各段与原因（data-model「预览与回执要写明的内容」）。整个实体被删的不列。
   *  现算，不进删除事件。没有时不给；最多 50 条，另给总数。 */
  now_shorter?: Array<{ from_seq?: Seq; schema_const?: { sv: Sv }; target: TargetRef; fields: Values; before: Interval[]; after: Interval[];
    lost: Array<{ valid: Interval; reason: "end_recomputed" | "no_required_value" | "revoked" | "covered" | "undone" | "undecided" | "closed_with_item" | "constant_deleted" | "judged_again" }> }>;
  now_shorter_total?: number;
  /** 本身没被删的值（before，由写入 seq 给出），删除之后才被某次冲突处理（by：那次 resolve）选定的值盖住：每个字段的每一段一条，after 是删后的值（null：无值）。
   *  现算，不进删除事件。没有时不给；没有上限，所以不另给总数。 */
  now_overridden?: Array<{ by: Seq; decision: "take_candidate" | "take_previous"; seq: Seq; target: TargetRef; field: FieldName; valid?: Interval; before: Value | null; after: Value | null }>;
  /** 删除执行时会失去一段历史的行与实体（data-model「删除执行时的版本表」）：从 from（那里定义的起点 o，一个操作号：通常是最早一次被删的写入，也可以是更早的一次删除确认或撤回，或常量随之清掉的那次模式切换）起，到确认这次删除为止，当时是什么样读不到了，没被删的字段也一样。
   *  values_unchanged：这一行存在，且现在的值不变，只是历史没了；删除前后都不存在（已撤销）的行不带，留在行上的值可能变。
   *  没有时不给；最多 50 条，另给总数。先列逐行结果里没有的行和结论为 sources_changed 的行，再列其余；各自按表 ID、行 ID 排。history_erased_tables 按表给行数（全部），已去掉的表带 dropped_table。现算，不在删除事件里；整个 slot 的删除不给。 */
  history_erased?: Array<{ target: TargetRef; from: Seq; values_unchanged?: true }>;
  history_erased_total?: number;
  history_erased_tables?: Array<{ table: TableName; dropped_table?: TableId; count: number }>;
  /** 将因删除被取代的事项。 */
  superseded: Array<{ item: ItemId; type: ItemType; reason: SupersededReason }>;
  superseded_total: number;
  /** 分组键来自自由文本字段的派生表：持有者的来源被删、分组在这次删除之后没有行（这次删除拿空的，或之前已空）时，键值随之清除。 */
  group_keys_cleared?: Array<{ table: TableName; count: number }>;
  /** 仍引用着将被整行删除的行 / 实体的行：它们不变，之后读取时带 dangling_ref 标记。最多 50 条，另给总数。 */
  dangling_refs: Array<{ target: TargetRef; field: FieldName; to: TargetRef }>;
  dangling_refs_total: number;
  /** 不会删除的。connection_names：连接实例的名称与成员的标签不是由源数据得出的，不在级联范围内。
   *  operation_labels：没有任何源数据的操作（提交 schema 草稿、确认删除、既没带证据也没带 note 的 resolve）自报的 task 与显式幂等键，没有来源可沿着删。 */
  not_deleted: Array<{ kind: "external_file" | "schema_text" | "retained_metadata" | "connection_names" | "operation_labels"; sources?: SourceId[] }>;
  /** 删除后仍保留、但不再支撑任何数据的源数据：只列这次删除之后由"支撑了数据"变成"什么都不支撑"的。
   *  它们不在这次删除的范围内，照常保留；供调用方决定是否一并删除。最多 50 条，另给总数。 */
  orphaned_sources: SourceId[];
  orphaned_sources_total: number;
  /** 预告：以将被改动的值为前提的行，删除后带 premise_changed（reason: deleted）；它们自己不被删除。rows 最多 50 行，count 是总数。没有时不给。 */
  premise_affected?: PremiseAffected;
  /** 本机模式：到期时若 saveslot 没在运行，物理删除在下次启动时执行。 */
  local_deferred?: true;
  /** 引用这个 slot 的 Artifact（由服务层按应用层存储算出，12-artifacts/04-lifecycle §4）。它们的 Spec 不在级联范围内，旧修订保留原文；
   *  要去掉全部修订只能删除那个 Artifact（artifact.delete）。没有时不给。 */
  affected_artifacts?: Array<{ id: ArtifactId; title: UntrustedText; shared_with?: number; public?: true }>;   // shared_with：正在分享给几个账户，没有时不给（12-artifacts/06-sharing）；public：正公开着（12-artifacts/07-public-links）
  reextract?: Array<{ target: TargetRef; fields: FieldName[] }>;   // @later
  cleared?: Array<{ target: TargetRef; fields: FieldName[] }>;     // @later
  collateral_rows?: TargetRef[];                                   // @later
}

interface DeletionRowResult {
  target: TargetRef;
  /** sources_changed：取值没变，这一行因为给出者、判定结果或给出它们的块被重新给出而列出（例：被删的写入给出的值，另有一次佐证或
   *  后来的写入给出同一个值；给出空洞的撤销因删除被重新解析，空洞仍在原处；某一项只是被原样重述）。 */
  result: "deleted" | "kept_fields_cleared" | "fields_reverted" | "resegmented" | "sources_changed";
  /** 这一行 / 实体删除前不存在、删除后存在：例如删除让去掉它的那次带区间的撤销不再生效，或先前的删除带走了它、它缺的必填字段后来改成了可选。这时 result 是 fields_reverted，它的样子在 after 里。其他情形不给。在预览与回执里现算，不进事件：重发得到的回执对实体给出它（实体的 fields_reverted 只有这一个意思），对行不给（omitted：rows）。 */
  absent_before?: true;
  /** 删除后的样子。事件类表与无时间表给 values；状态类表给 spans。deleted 时不给；事件类表或无时间表的行删除后不存在、又不是被这次删除删掉的，也不给：它删除前也不存在（一直撤销着），结果是 sources_changed，被删来源给它的值从它的历史里去掉。删除后存在、字段全为空的行给空的 values，所以凭给不给 after 就能分清这两种。 */
  after?: { values?: Values; spans?: Span[] };
  /** 只有状态类表：删除后由有值变成无值的区间，以及原因。没有时不给；整个实体被删（deleted）时也不给，由 result 表达。一个区间只列一次：落在某次撤销因这次删除延伸出的部分之内取 revocation_extended，否则 required_field_removed（删除前已在撤销之内、只是填补空洞的写入被删的，也取 required_field_removed）。
   *  required_field_removed：某个必填字段在该处已没有仍在的贡献。
   *  revocation_extended：一次只带起点的撤销，终点停在被删写入给出的挡点上，删除后延伸过去；
   *  落在延伸部分里的写入没带齐必填字段，撑不起这一段。 */
  gaps_opened?: Array<{ valid: Interval; cause: "required_field_removed" | "revocation_extended" }>;
  cleared?: FieldName[];             // kept_fields_cleared：变空的字段
  /** 值变成另一次写入的值的字段，每一段一条，按时间先后；valid 只在状态类表上给。没有时不给，整行删除时也不给。
   *  列的是这样的段：删后的值与删前的不同（或删前无值），而给出删后那个值的写入在删除之前就已生效。那次写入可以比被删的早，也可以比它晚：没写终点的写入，终点原来停在被删的写入上，删除后延伸过来。
   *  不列：值相同、只换了给出者的段；可选字段变成无值的段（看 after）；因删除才生效的写入给出的值（在 now_effective）；被某次冲突处理盖住的（在 now_overridden）。相邻两段的值、出处与 reason 都相同时合成一段。
   *  from_seq 与 schema_const 二者必有其一：某次写入的值，或 schema 切换到 sv 那一版时补出的常量（没有写入可指）。from_seq 是说出这个值的那次写入，经撤回或处理写回的也一样。
   *  每行最多列 50 条，取各字段合起来最早的；超出时 reverted_to_total 给出全部条数。
   *  reason 说的是删前那一段为什么是另一个样子，依次取第一个符合的：revert_source_removed，那里的值（或无值）是某次撤回写回的；revoke_removed，实体在那里被一次撤销弄成无值；其余取 later_write_removed，即盖在那里的写入、或挡住了另一次写入终点的写入被删。 */
  reverted_to?: Record<FieldName, Array<{ value: Value; from_seq?: Seq; schema_const?: { sv: Sv }; valid?: Interval; reason: "later_write_removed" | "revert_source_removed" | "revoke_removed" }>>;
  reverted_to_total?: number;
  /** 仅状态类表：删除前无值、删除后有值的区间，与 gaps_opened 相对；相邻的合成一段。没有时不给，删除前不存在的实体也不给。值写在 reverted_to 或 now_effective 里。现算，不在删除事件里。最多列最早的 50 段；超出时 gaps_closed_total 给出全部段数。 */
  gaps_closed?: Interval[];
  gaps_closed_total?: number;
  /** 每个必填字段删除后还剩哪些写入的贡献（空数组 = 没有了）：这一行靠它们继续存在。 */
  basis?: Record<FieldName, Seq[]>;
  /** 这一行保留下来，但它的来源键随被删的贡献一起去掉：之后连接器再同步同一条记录，会新增另一行。另见提醒 external_key_resync。 */
  external_key_removed?: true;
  /** 这一行的来源键将因这项删除冻结：冻结期间不能转移，按它的同步一律跳过。只在键将冻结的行上给；不列键值。
   *  also_by：同一个键上另外几项未执行的删除。有它时，撤回这一项之后键仍冻结，要等这几项都撤回或执行。 */
  external_key_frozen?: { also_by?: ItemId[] };
  /** 同一次写入里的其他证据段：可用 source_ref + evidence_by_field 按字段佐证后再删。 */
  co_evidence?: Array<{ seq: Seq; fields: FieldName[]; sources: SourceId[] }>;
}

/** 状态类表上一段业务时间里的值。values: null = 这一段没有值。 */
interface Span extends Interval { values: Values | null }
```

例：

```json
{ "kind": "privacy", "sources": ["s_2"] }
```
```json
{
  "confirm": "dc_8ZqK1v…", "confirm_expires_at": "2026-11-11T09:20:00+08:00", "slot": "ledger", "kind": "privacy",
  "totals": { "sources": 1, "rows": 1, "derived": 1 }, "total": 1,
  "rows": [{
    "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" }, "result": "fields_reverted",
    "after": { "values": { "date": "2026-11-10", "category": "餐饮", "amount": { "value": "45", "unit": "CNY" } } },
    "reverted_to": { "amount": [{ "value": { "value": "45", "unit": "CNY" }, "from_seq": 21, "reason": "later_write_removed" }] },
    "basis": { "date": [21], "category": [21], "amount": [21] }
  }],
  "now_effective": [], "now_effective_total": 0,
  "now_awaiting": [], "now_awaiting_total": 0,
  "superseded": [], "superseded_total": 0,
  "dangling_refs": [], "dangling_refs_total": 0,
  "not_deleted": [{ "kind": "schema_text" }, { "kind": "retained_metadata" }, { "kind": "connection_names" }, { "kind": "operation_labels" }],
  "orphaned_sources": [], "orphaned_sources_total": 0,
  "local_deferred": true
}
```

落回 schema 切换的补值时（没有写入可指），`reverted_to` 的一项是：

```json
{ "currency": [{ "value": "CNY", "schema_const": { "sv": 3 }, "reason": "later_write_removed" }] }
```

**整个 slot 的删除**（`kind: "slot"`，data-model「整个 slot 的删除」）的预览结果另成一种形状：

```ts
interface SlotDeletionPreviewResult extends CommonResult {
  confirm: DeleteConfirm;
  confirm_expires_at: Instant;
  kind: "slot";
  slot: { slot_id: SlotId; name: SlotName; sv: Sv };
  totals: { tables: number; rows: number; sources: number };
  /** 确认时将关闭的未决事项（取代原因 deleted；撤回时恢复）。最多 50 条，另给总数。 */
  items_closed: Array<{ item: ItemId; type: ItemType }>;
  items_closed_total: number;
  /** 这个 slot 里未到期的逐条隐私删除：各自照常到期，不因这次删除推迟。 */
  pending_deletions: Array<{ deletion: ItemId; expires_at: Instant }>;
  /** 只限定到这个 slot 的连接实例：不吊销，之后什么都做不了；由用户决定要不要吊销。
   *  列表只给用户会话；连接实例调用时不给，只给个数：别的主体的 ID 与名字不给连接实例。 */
  scoped_connections?: Array<{ id: ConnectionId; name: string }>;
  scoped_connections_total: number;
  /** 读这个 slot 的 Artifact（服务层从应用层存储算出）：保留；它们的 Spec 不在级联里，旧修订保留原文；
   *  确认之后（宽限期内与执行后）健康状态为 source_removed（12-artifacts/04-lifecycle §2、§3）。没有时不给。 */
  affected_artifacts?: Array<{ id: ArtifactId; title: UntrustedText; shared_with?: number; public?: true }>;   // shared_with：正在分享给几个账户，没有时不给（12-artifacts/06-sharing）；public：正公开着（12-artifacts/07-public-links）
  /** 宽限期的到期时刻（假如此刻确认）；确认时可以选 immediate，没有宽限期。 */
  grace_until: Instant;
  /** 不会删除的：外部文件、连接实例的名称、删除后保留的元数据（事件头与元数据块）。schema 文字与操作自报的标识在这里清得到，不列。 */
  not_deleted: Array<{ kind: "external_file" | "retained_metadata" | "connection_names" }>;
  local_deferred?: true;
}
```

`deletion_preview` 的结果按 `kind` 取 `DeletionPreviewResult` 或 `SlotDeletionPreviewResult`；`preview_outdated` 附的新预览也一样，它的 `confirm` 与 `confirm_expires_at` 与它并列（第 9 节）。

```json
{ "kind": "slot", "slot_id": "sl_4KTZ8M2Q9VHB3XCD" }
```
```json
{
  "confirm": "dc_3Rt8…", "confirm_expires_at": "2026-12-01T10:10:00+08:00", "kind": "slot",
  "slot": { "slot_id": "sl_4KTZ8M2Q9VHB3XCD", "name": "ledger", "sv": 3 },
  "totals": { "tables": 4, "rows": 1832, "sources": 2210 },
  "items_closed": [{ "item": "pi_7Q2W…", "type": "conflict" }], "items_closed_total": 1,
  "pending_deletions": [],
  "scoped_connections": [{ "id": "ci_01B…", "name": "iPhone · 记账助手" }], "scoped_connections_total": 1,
  "grace_until": "2026-12-08T10:00:00+08:00",
  "not_deleted": [{ "kind": "external_file" }, { "kind": "retained_metadata" }, { "kind": "connection_names" }],
  "local_deferred": true
}
```

### 4.8 `pending`

```ts
interface PendingParams extends CommonParams, PageParams {
  id?: ItemId | JobId;           // 给了就是看详情
  slot?: SlotName;
  type?: ItemType;
  status?: ItemStatus | "all";   // 默认 open；按挂起时长倒序
  /** 只对列表：true 时每项另给 summary。默认 false；MCP 工具不暴露它。 */
  summary?: boolean;
}

type ItemType   = "awaiting_confirmation" | "flagged" | "conflict" | "schema_change" | "deletion" | "migration_diff" /* @later */;
type ItemStatus = "open" | "resolved" | "superseded";

interface PendingListResult extends CommonResult, PageResult {
  items: Array<{
    id: ItemId; type: ItemType; status: ItemStatus; slot: SlotName;
    sv: Sv;                      // 同 ItemBase.sv：事项最后一次处于未决时的当前版本
    target?: ItemTarget;
    reason: ItemReason;
    opened_at: Instant; opened_by: Actor;
    overdue?: true;              // deletion：已到期但尚未物理删除；能撤回到何时只在详情里给（CancelLimit）
    blocked?: true;              // 目标受一项仍待执行的删除影响，此刻不能处理（schema_change：此刻不能确认，仍可拒绝）；原因与到期时刻在详情的 blocked 里
    /** 只在 summary: true 时给，已关闭的事项也给。一行摘要，不含字段的值：值只在详情里，看详情才算读到（ItemBase.item_ver）。
     *  fields：按事项 sv 里的名字，按表的字段顺序：awaiting_confirmation 是其提议的字段；conflict 是其冲突单元的字段
     *  （这两种撤销整行时为空数组）；flagged 总是命中的那组 duplicate_keys 的字段；changes：schema_change 的改动条数，全部都算（回执的截断不影响它）；
     *  totals：deletion 的规模，同 DeletionDetail.totals。 */
    summary?: { fields?: FieldName[]; changes?: number; totals?: { sources: number; rows: number; derived: number } };
  }>;
}

type PendingDetailResult = CommonResult & ItemDetail;

type ItemDetail = AwaitingDetail | FlaggedDetail | ConflictDetail | SchemaChangeDetail | DeletionDetail;

interface ItemBase {
  id: ItemId;
  item_ver: ItemVer;             // 查看详情算读到了它；confirmation_mismatch 附带的 current 不算（contract 第 2 节）
  /** 事项里的值、单位、字段名所属的 schema 版本：事项最后一次处于未决时的当前版本。未决的就是当前版本；
   *  已关掉的是关掉它的那次操作之前的版本（被切换取代的是切换之前那一版，已删的字段照那一版的名字）。列表与详情都给。 */
  sv: Sv;
  status: ItemStatus;
  slot: SlotName;
  reason: ItemReason;
  opened_at: Instant; opened_by: Actor;
  /** 当前凭证可用的处理方式。已关闭的事项为空。deletion 事项宽限期已过、墓碑尚未落账（deletion_overdue 期间）时仍是 open，这里也为空。目标受一项仍待执行的删除影响时（blocked）同样为空；schema_change 事项带 blocked 时只剩 reject。 */
  decisions: Decision[];
  /** 目标受一项仍待执行的删除影响（deletion、schema_change 之外的事项）：此时 decisions 为空，任何处理方式都报
   *  invalid_argument（pending_deletion_target）。schema_change：切换会让这些删除不能再撤回，confirm 报同一个错，reject 照常。deletions 按操作号排序；expires_at 是其中最晚的到期时刻。 */
  blocked?: { reason: "pending_deletion"; deletions: ItemId[]; expires_at: Instant };
  /** 这一类事项本来有、此刻谁都不能选的处理方式，各为什么；decisions 只列其余的。first_creation：待确认的 undo 的 confirm，一次删除之后，它要撤回的写入成了首次创建。row_left_absent、required_left_empty：这个 confirm，或冲突事项的 take_previous，会让实体一天都读不到，或让原本有值的必填字段没有值，后一种在 fields 里给出这些字段。都报 invalid_argument（undo_target）。
   *  没有时不给，带 blocked 时也不给。按查看时的状态给，resolve 时再判。 */
  decisions_refused?: Array<{ decision: Decision; reason: "first_creation" | "row_left_absent" | "required_left_empty"; fields?: FieldName[] }>;
  /** 只接受用户会话的处理方式：slot 策略 undo_revoke_others 为 user_confirms 时由判定推出（contract §6），不另记；以及 slot 策略的 user_session_only 含它时，拿掉或改掉东西的 schema_change 事项的 confirm。
   *  awaiting_confirmation 与 schema_change 的 confirm；conflict 的 take_candidate、take_previous；flagged 的 revoke。reject、keep_effective、keep 不会在这里。
   *  按查看时的状态与当前策略列出，只供参考：查看之后、resolve 之前判定可能变，以 resolve 时的判定为准。不随查看者变：take_candidate、take_previous、revoke 只在任何连接实例都做不了时列出（contract §6）。连接实例看到的 decisions 不列它们，也不列只有别的连接实例做得了的处理。没有时不给。 */
  user_session_only?: Decision[];
  /** 服务器模式、user_session_only 不为空时：一次性的本人确认页地址（surfaces 第 15 节「本人确认页」），交给用户在浏览器里以自己的身份确认。
   *  这个事项在当前 item_ver 上的令牌有效期间，再次显示（或回执里带出这个事项）给回同一个地址；只有 item_ver 变了、或有效的那个已过期或用过，才新签发，同一连接实例先前为这个事项签发的随之作废；10 分钟内有效、用一次即失效，绑定账户、这个事项与此刻的 item_ver；本机模式不给（本机给的是命令）。 */
  confirm_url?: string;
  resolution?: ItemResolution;                                        // status: resolved
  superseded?: { reason: SupersededReason; by?: Seq; at: Instant };   // status: superseded
}

/** 事项怎么解决的，两支：
 *  按处理方式解决（resolve）：decision 为 take_candidate 时 candidate 是所取候选在该事项 candidates[] 里的下标（事项解决之后 candidates[] 不再变，下标指的就是这一组里的那一个）；
 *  deletion 事项到期执行（物理删除）：seq 是墓碑事件的 seq（它是一次 system 操作的头事件），actor 恒为 system，不给。"执行"不是调用方可选的处理方式，不进 Decision。 */
type ItemResolution =
  | { decision: Decision; candidate?: number; seq: Seq; at: Instant; actor: Actor; note?: UntrustedText }
  | { executed: true; seq: Seq; at: Instant; reason: TombstoneReason };

/** 事项的目标。unit = 冲突单元里的字段；["*"] = 这一行 / 这段是否存在。 */
interface ItemTarget extends TargetRef { unit?: Array<FieldName | "*">; spans?: Interval[] }   // spans：状态类表上事项区间的各段，按起点升序、互不相接；只有第一段可以起点开口（valid_from 为 null），整段时间是唯一一段 {valid_from: null, valid_to: null}

type ItemReason =
  | "overwrites_change_point"       // awaiting_confirmation：抹掉已记录的变化点（含跨空洞填值）
  | "referenced_row"                // awaiting_confirmation：撤销仍被引用的行
  | "undo_includes_later"           // awaiting_confirmation：undo 连后来的写入一起回掉
  | "undo_hides_later"              // awaiting_confirmation：undo 写回的撤销会遮住后来的写入（与上一种同时成立时记上一种）
  | "other_writer"                  // awaiting_confirmation：slot 策略 undo_revoke_others 为 user_confirms，连接实例的撤回、撤销会去掉别的主体写下、此刻仍然生效的值；与其余成因同时成立时记这一种
  | "conflict_cleared_by_deletion"  // awaiting_confirmation：删除让冲突消失，而该写入仍属高影响
  | "policy_high_impact"            // awaiting_confirmation：slot 策略指定的表 / 字段 @later
  | "duplicate_keys"                // flagged
  | "stale_write"                   // conflict
  | "restored_candidate"            // @later。conflict：撤回删除后放回来的候选，原事项已在宽限期内解决，为它另开的事项
  | "schema_change"                 // schema_change
  | "request"                       // deletion：调用方确认的
  | "restored_unconfirmed"          // deletion：恢复备份后由 system 重新生成，另给了新的宽限期
  | "restored_pending"              // deletion：恢复备份后由 system 重新生成，沿用原到期时刻
  | "restored_executed";            // deletion：恢复备份后由 system 补做，随即物理删除

type SupersededReason =
  | "overwritten"              // 读过事项当前版本的写入改到了它的目标（by = 那次写入）
  | "schema_switched"          // schema 已切换，且事项涉及被改动的字段
  | "draft_replaced"           // schema_change：同一 slot 提交了新草稿
  | "deleted"                  // 目标、候选的全部值来源或成因被隐私删除
  | "deletion_cancelled"       // 因删除而生成的待确认事项，在删除撤回后不再成立
  | "matched_changed"          // flagged：被比中的行被撤销或改动（不看写入方读没读过事项）
  | "nothing_to_revert"        // awaiting_confirmation（提议是 undo）：按当前状态重判后已没有要写回、要遮住或回掉的
  | "evidence_deleted"         // @later
  | "migration_failed";        // @later

type Decision =
  | "confirm" | "reject"                                   // awaiting_confirmation、schema_change
  | "keep" | "revoke"                                      // flagged
  | "keep_effective" | "take_candidate" | "take_previous"  // conflict
  | "cancel"                                               // deletion
  | "accept_all" | "rows" | "keep_rest_and_switch" | "abandon";   // migration_diff @later

interface AwaitingDetail extends ItemBase {
  type: "awaiting_confirmation";
  target: ItemTarget;
  /** 提议的内容，三种之一：set 是字段值；set: null 是撤销；提议是一次回退时不给 set，给 revert（成因 undo_includes_later、undo_hides_later 或 other_writer）。
   *  回退会写回什么不在这里列：会被回掉的写入见 impact.reverted，回到的值执行后见回执。
   *  actor 是提议的发起者：undo_revoke_others 下判 confirm 是否只给用户会话时，被去掉的段的写入者与它比，不与来确认的调用方比（contract §6）。 */
  proposal: { seq: Seq; actor: Actor; intent: Intent; set?: Values | null; revert?: { undo: Seq; include_later?: boolean; dropped_fields?: FieldName[] /* 同 WriteResult 的 undo.dropped_fields */ }; valid?: Interval };
  current: { values?: Values; spans?: Span[]; partially_deleted?: true };   // 按事项版本的操作号读这一行，范围同 ConflictDetail.effective；partially_deleted 同 ConflictDetail.effective
  impact: AwaitingImpact;
}

/** 执行后会改掉什么。在事项版本的绑定范围内。 */
interface AwaitingImpact {
  /** 这两项的 valid 只在状态类表上给：事件类表与无时间表的行没有区间。
   *  写入时策略 undo_revoke_others 为 user_confirms、发起者是连接实例的撤回、撤销事项，不论成因，都给出确认后会被去掉的段：
   *  撤回 n：overwritten 列 n 此刻仍然生效的段（n 是一次撤回时，是它写回、此刻仍生效的带值的项）；n 是撤销时，它此刻撤着、确认后会重新有值的部分列在 filled_gaps，
   *  revoked_by 是 n：状态类表上逐段，事件类表与无时间表上整行一条、不带 valid。撤销：overwritten 列撤销范围里此刻生效的段，状态类表上只列撤销区间里的。
   *  其余撤回事项的 overwritten 不列 n 自己的段，只由 reverted 列后来的写入。 */
  overwritten?: Array<{ field: FieldName; valid?: Interval; value: Value; seq: Seq; actor: Actor }>;  // 会被覆盖的段
  filled_gaps?: Array<{ field?: FieldName; valid?: Interval; revoked_by?: Seq }>;                      // 会被填掉的无值区间（只列在这里）；状态类表上按字段逐段，相邻的合并
  reverted?: Array<{ seq: Seq; actor: Actor; fields: Array<FieldName | "*"> }>;                        // 确认后读到的结果会变的后来写入，不论在不在回退记录里（write-and-read「撤回某次写入」）；fields：结果会变的字段，"*" 是撤销；一条表示至少有一部分会变
  referrers?: Array<TargetRef & { field: FieldName }>;                                                 // 仍引用该行的行，一个引用字段一条；按事项版本的定义列，引用方的表或那个 ref 字段在这一版里已没有的不列
}

interface FlaggedDetail extends ItemBase {
  type: "flagged";
  target: ItemTarget;
  /** 疑似与它重复的行：最多 10 个，按最近写入排。 */
  related: TargetRef[];
  /** 命中的那一组 duplicate_keys 与键值。 */
  keys: FieldName[];
  matched_values?: Values;
  /** matched_values 里有值出自仍待执行的删除去掉的贡献：那些字段不出现，不写成 null（已关闭的事项按它自己的事项版本读，之后的删除不刷新它）。 */
  partially_deleted?: true;
}

interface ConflictDetail extends ItemBase {
  type: "conflict";
  target: ItemTarget;
  /** 当前生效方：按事项版本的操作号读这一行当时的状态，限定在事项的各段与冲突单元的字段上（单元是"存在"时给整行的值）。
   *  状态类表上冲突区间内的生效值可以由几次写入分段给出：spans 每段带给出它的写入；
   *  values 为 null 只用于实体在这一段没有值：从未写过的段不给 seq、actor；有操作让它没值的（撤销留下的空洞，undo 的写回、清空写入或
   *  take_previous 的写回让必填字段没值；没有必填字段的表上是没有任何字段在这一段有生效的写入——清空也算写入，只被清空过的一段有值、字段为空），给让这一格没有值的那次操作（同一段上撤销与 undo 的无值写回都在时，取操作号大的那次：这一段在它之前是有值的）——以版本表的格为准，
   *  同一段上已经没值之后再来的回掉不改变它。实体有值而单元字段在这一段从没写过的，是字段为空不是空洞：values 里这个字段为 null，
   *  这个字段不给出 seq。
   *  顶层 seq / actor 是这些段里操作号最大的那次（事件类表与无时间表只有一个）；一段都没有操作给出时不给。
   *  撤销被撤回之后"由谁给出"两种表不同：事件类表、无时间表上是那次撤回（它让这一行重新存在）；
   *  状态类表上是原来给出这一段值的写入（撤回只让那些值重新生效）。不对称来自版本表：撤回撤销在事件类表、无时间表上给"存在"记一格，在状态类表上不记；这里照格走，不另求一致。 */
  /** partially_deleted：这一侧有值出自仍待执行的删除去掉的贡献，那些字段不出现，不写成 null；已关闭的事项按它自己的事项版本读，之后的删除不刷新它。 */
  effective: { seq?: Seq; actor?: Actor; values?: Values; spans?: Array<Span & { seq?: Seq; actor?: Actor }>; exists: boolean; partially_deleted?: true };
  candidates: Candidate[];
  /** 成因是 restored_candidate 时：候选原来所在的那个事项。@later */
  related_item?: ItemId;
  /** take_previous 会回到的样子：合并基（各候选所带 ver 中最早的那个版本）上的值，按合并基的操作号读这一行，范围同 effective。
   *  partially_deleted：合并基那一刻有值出自仍待执行的删除去掉的贡献，那些字段不出现在 values（或各段的 values）里，不写成 null；
   *  这里是合并基那一刻记下的样子去掉被删内容，不是重放之后的样子，take_previous 写回的是重放里那个位置上的状态，两者可以不同（data-model「删除」的「版本表」）。
   *  旧版本留下的、与日志给出的不一致的值（contract 第 17 节），给日志给出的值，不论之后修好了没有，take_previous 回到的就是它，单位与精度按事项的 sv（已关闭的事项是它最后一次处于未决时的版本）；history 的 as_of 仍给当时读到的值。 */
  previous: { seq: Seq; exists: boolean; values?: Values; spans?: Span[]; partially_deleted?: true };
  /** take_previous 会回掉的写入：合并基之后在这个冲突单元上生效过的全部写入；以及单元外、合并基之后在事项区间里给出值、
   *  会随 take_previous 让这一段回到无值而失去值的写入（合并基处这一段是无值时，见「时间 · 高影响写入」④ 的第三种成因）。 */
  reverted_by_previous: Array<{ seq: Seq; actor: Actor; fields: Array<FieldName | "*"> }>;   // 此刻回到合并基会让读到的结果变的、晚于合并基的写入；口径同 AwaitingImpact.reverted（write-and-read「撤回某次写入」按读得到的结果判那一条），同形
  dropped_fields?: FieldName[];   // 合并基之后的写入在事项区间里给过值、后来被 schema 切换删掉的字段：take_previous 不写回它们。没有时不给
  /** 候选若生效会属高影响时：会被覆盖的内容。take_candidate 就是对它的确认。 */
  candidate_impact?: Record<string /* 候选的下标 */, AwaitingImpact>;
}

interface Candidate {
  /** 候选在事项里的下标；take_candidate 时用它指明。事项生命周期内不复用。
   *  一个候选 = 一次写入在这个冲突单元上成了候选的全部部分（字段组里的几个字段、状态类表上的几段都算在同一个候选里），
   *  采纳时整体采纳。事件格式里 candidates/<k> 的 k 就是它。 */
  index: number;
  seq: Seq;                      // 候选所在写入的写入号
  actor: Actor;
  intent: Intent;                // revoke 的候选没有 values
  ver: Ver;                      // 它所带的版本
  values?: Values;
  valid?: Interval;              // 状态类表：候选的区间（按它所见版本解析）。几段不相连时是它们的整体范围，逐段的见 candidate_impact 与 timeline
  cause: "stale_write" | "displaced_by_rule" /* @later */;   // 候选的来由
  level?: SourceLevel;
  literal?: "hit" | "miss" | "na";
}

interface SchemaChangeDetail extends ItemBase {
  type: "schema_change";
  draft: DraftId;
  target_sv: Sv;
  changes: SchemaChange[];       // 5.3
  impact: SchemaImpact;          // 草稿提交时的估计，不在事项版本的绑定范围内
  migration?: MigrationStatus;   // 确认之后、迁移进行中或失败时。已解决的事项按 ID 一直可查
}

/** 除自己的宽限期之外，还有什么限制撤回这项删除，按给出时的情形（data-model 03-deletion「撤回与宽限期」）。已不是待执行的，或自己的宽限期已过而还没执行的，各键都不给。 */
interface CancelLimit {
  /** 只在早于自己的到期时刻时给：它影响的某一行上的另一项删除（cancellable_until_by）那时执行，之后这一项不能再撤回。 */
  cancellable_until?: Instant;
  cancellable_until_by?: ItemId;
  /** 仍待执行、但已不能撤回：decisions 为空，不给 cancellable_until。以后的版本可能增加原因；客户端遇到不认识的，按「已不能撤回」处理。 */
  uncancellable?:
    | { reason: "row_erased"; deletion: ItemId }   // 这项删除已在它影响的某一行上执行
    | { reason: "row_written"; op: Seq };          // 确认之后写过它影响的某一行、或那一行上的事项的最早一次操作
}

interface DeletionDetail extends ItemBase, CancelLimit {
  type: "deletion";
  kind: "privacy" | "evidence" /* @later */;
  expires_at: Instant;
  overdue?: true;                // 已到期但尚未物理删除（仍是 open，decisions 为空）
  /** derived 是确认那次的派生写入条数（每个派生分区一条），与确认重发时的回执相同；不是首次回执的派生值改动条数，两者不能直接比较
   *  （日志不记派生值的改前改后值，data-model「删除 · 预览与回执要写明的内容」的总量）。 */
  totals: { sources: number; rows: number; derived: number };
  /** 删了哪些：来源与受影响的行，各至多 50 个，总数见 totals。只是 ID，不含被删的内容。只在详情里给，删除执行或取消之后也给。
   *  sources：按确认事件 target 里的顺序；rows：按确认事件里 results/<k> 的顺序，k 按数值升序，含 sources_changed 的行（与 totals.rows 是同一批行）。 */
  sources: SourceId[];
  rows: TargetRef[];
  /** 应先于这一项撤回的删除，确认得最晚的在前：这一项仍可撤回、且它影响的某一行上仍可撤回的删除有三项以上（含它自己）时给，列其中确认在它之后的，以及按同一规则要先于这些撤回的。
   *  先撤回这一项可能通过，却让其余的再也撤不回（data-model 03-deletion「撤回与宽限期」）。每一项带它自己的 CancelLimit，算法与这一项的相同：限制它的可以是这一项不影响的行上的删除。只在详情里给；没有时不给。 */
  cancel_first?: Array<{ deletion: ItemId; expires_at: Instant } & CancelLimit>;
  states: DeletionState[];
}

interface DeletionState {
  place: "store" | "backups" | "residue";
  /** store：logically_deleted → physically_deleted。backups：retained → expired。
   *  residue（物理删除之后留在库文件里的副本，architecture §7「残留清理的做法」）：只在有残留、或清不掉残留时列出，state 为 retained。
   *  能原地清理的部署：这项删除执行（写下墓碑）之后、残留清理做完之前列出，since 是执行的时刻；清理没成、在重试的，带 overdue，due 是下一次尝试的时刻；
   *  执行之后清理才因缺授权被拒的，不带 due，带 missing。做不了原地清理的部署：从确认起就列出，since 是确认的时刻，不带 due，带 missing，确认回执里就看得到，一直留到补齐。
   *  带 left 时（与 missing 或 due、overdue 都可以同在），这个租户的数据库里的表文件、索引与统计信息已经清过，left 列的几处还没有；它不表示别处（日志归档、备库、备份）没有副本。
   *  能原地清理的部署上，没执行的删除不列它；清完之后都不再列：states 里没有 residue 这一处，就是没有残留了。
   *  本地后端（PGlite）算能原地清理的部署：步骤相同，只是没有那两次等待，也不会缺什么。
   *  「清理没成、在重试」只有跑清理的那个进程知道：它记在那个进程的内存里，不在租户的存储里。重启之后、下一次尝试之前，以及不跑清理的进程（服务端模式下多个进程服务同一租户时），已执行而残留没清掉的删除列为 retained，since 是执行的时刻，不带 due，也不带 overdue。
   *  backups：saveslot 不知道备份的保留期，所以只给 retained、managed: false，不给 due（不报失效日期）；备份里的副本要等部署方或托管方的保留期过了才消失。
   *  已撤回的删除什么都没删，哪一处都不列（states 为空）。 */
  state: "logically_deleted" | "physically_deleted" | "retained" | "expired";
  since: Instant;
  due?: Instant;                       // 下一状态预计的时刻；backups 不给；residue：清理没成时下一次尝试的时刻
  overdue?: true;                      // 已到期但尚未物理删除；residue：残留清理没成、在重试
  deferred_to_next_start?: true;       // 本机模式：服务没在运行时推迟到下次启动
  managed?: boolean;                   // backups：false = 不由 saveslot 管理（如系统级备份）
  missing?: Array<"pg_maintain" | "pg_checkpoint" | "pg_switch_wal" | "wal_recycle">;  // residue：这个部署做原地清理缺的各项（architecture §7「残留清理在 PostgreSQL 上需要的权限」）
  left?: Array<"write_ahead_log">;     // residue：租户自己的数据库已经清过，还没清的几处；不给：不知道清到了哪里
}
```

例（冲突事项详情）：

```json
{ "id": "pi_7C2E…" }
```
```json
{
  "id": "pi_7C2E…", "item_ver": "iv_4f81…", "sv": 1, "type": "conflict", "status": "open", "slot": "ledger", "reason": "stale_write",
  "opened_at": "2026-11-10T15:02:11+08:00",
  "opened_by": { "kind": "connection", "id": "ci_01A…", "name": "MacBook · Claude Code" },
  "decisions": ["keep_effective", "take_candidate", "take_previous"],
  "target": { "table": "ledger.expenses", "row": "r_01JD3K…", "unit": ["amount"] },
  "effective": { "seq": 33, "actor": { "kind": "connection", "id": "ci_01B…", "name": "MacBook · Codex" },
    "values": { "amount": { "value": "35", "unit": "CNY" } }, "exists": true },
  "candidates": [{ "index": 0, "seq": 37, "actor": { "kind": "connection", "id": "ci_01A…", "name": "MacBook · Claude Code" },
    "intent": "correct", "ver": "v29.0", "values": { "amount": { "value": "32", "unit": "CNY" } },
    "cause": "stale_write", "level": "user_stated", "literal": "hit" }],
  "previous": { "seq": 29, "exists": true, "values": { "amount": { "value": "30", "unit": "CNY" } } },
  "reverted_by_previous": [{ "seq": 33, "actor": { "kind": "connection", "id": "ci_01B…", "name": "MacBook · Codex" }, "fields": ["amount"] }]
}
```

### 4.9 `skills`

```ts
interface SkillsParams extends CommonParams {
  id?: string;                    // skill 的 id，照清单给的写；不给就是清单
  file?: string;                  // 带 id 时：这个 skill 的包里的一个路径；默认 "SKILL.md"
}

interface SkillsListResult extends CommonResult {
  skills: Array<{ id: string; description: string }>;   // 按 id 排；description 说什么时候用它
}

interface SkillsFileResult extends CommonResult {
  id: string;
  file: string;
  text: string;                   // 文件，原样照包里的
  files: string[];                // 包里所有文件的路径，按路径排
}
```

示例：

```json
{ "id": "fitness-log" }
```
```json
{ "id": "fitness-log", "file": "SKILL.md", "text": "---\nname: fitness-log\n…", "files": ["SKILL.md", "console.json", "recommended-sources.json", "references/table-schemas/agent-designed.json", "references/table-schemas/meals-nutrients.json", "references/table-schemas/memory.json", "references/table-schemas/rule-derived.json"] }
```

### 4.10 `lookup`

```ts
interface LookupParams extends CommonParams {
  /** 要什么，用用户的说法，几个词："food spending"、"sleep"、"睡眠"。也可以是 "slot.table"，这时不对词。
   *  NFC 之后 1–200 个字符，否则 invalid_argument（malformed）。 */
  about: string;
  /** 时段，封闭的一组写法（04-contract §10 `lookup`）。不给是全部。写法不对报 invalid_argument（malformed），附 allowed_values 与 example。 */
  period?: string;
  group_by?: "day" | "week" | "month" | "year";
  rows?: number;                 // 最近几行。默认 5，0–50；0 是不要行
}

type LookupResult = LookupAnswered | LookupAmbiguous | LookupNoMatch;

/** 一个词对上了什么。term 是 about 里的那个词（text_value 时是取值盖住的那一段），照 about 里写的样子，不经规范化（不可信文本，调用方写的）。 */
interface LookupMatched {
  term: UntrustedText;
  kind: "slot" | "table" | "table_alias" | "field" | "field_alias" | "enum_value" | "text_value";
  table: TableName;              // "slot.table" 全称
  field?: FieldName;             // field、field_alias、enum_value、text_value 时给
  value?: UntrustedText;         // enum_value、text_value 时：对上的那个取值
}

/** 一条可以原样交给 sql 的语句。 */
interface LookupQuery { sql: string; params: Array<string | number | boolean | null> }

interface LookupFieldSummary {
  field: FieldName;
  unit?: string;
  /** 十进制字符串；时段内这个字段一个值都没有时都不给。avg 按字段的 scale 多两位舍入（至多 12 位）。 */
  sum?: string; avg?: string; min?: string; max?: string;
}

interface LookupAnswered extends CommonResult {
  status: "answered";
  table: TableName;                              // "slot.table" 全称
  time: { type: "none" } | { type: "event"; field: FieldName } | { type: "state"; granularity: "date" | "instant" } | { type: "derived" };
  fields: FieldName[];                           // 问的字段：对上的字段；没对上时是汇总的数值字段（至多 6 个），不逐字段汇总的表（状态类、无时间、派生表）上为空
  filters: Array<{ field: FieldName; values: UntrustedText[] }>;   // 对上 enum 或计入的 text 字段的取值加的条件；同一字段的几个取值是 IN
  matched: LookupMatched[];                      // about 写成 "slot.table" 时为空数组
  /** 给了 period 时给出；applied 为 false 表示这张表没有发生时间字段或区间（无时间表、派生表），时段没用上，warnings 里有 period_not_applied。 */
  period?: { from: DateStr; to: DateStr; timezone: string; applied: boolean };
  summary: { count: number; fields?: LookupFieldSummary[] };   // 状态类表的 count 是段数，不给 fields
  /** 给出的分组之后还有分组。汇总仍覆盖整个查询范围。 */
  groups_truncated?: true;
  groups?: Array<{ from: DateStr; count: number; fields?: LookupFieldSummary[] }>;   // 给了 group_by 且分得了组时
  /** 最近的几行，形状同 sql 的 columns 与 rows；整个 rows 是不可信文本。rows 参数为 0 时不给。 */
  rows?: { columns: SqlResult["columns"]; rows: SqlResult["rows"] };
  latest?: DateStr | Instant;                    // 给了 period、summary.count 为 0、表里另有记录时：最近一条的发生时间，不带值；外部只读表不给
  sv: Record<SlotName, Sv>;
  marks_summary?: SqlResult["marks_summary"];
  /** 答的是外部只读表时：同 sql 的 linked，写明向提供方要了哪段、是不是缺省窗口、提供方过滤掉了什么。 */
  linked?: LinkedRead[];
  /** 这次跑的语句，原样交给 sql 得到同样的汇总、分组、行与 latest；没跑的不给。 */
  queries: { summary: LookupQuery; groups?: LookupQuery; rows?: LookupQuery; latest?: LookupQuery };
}

interface LookupCandidate {
  table: TableName;
  description: UntrustedText;
  matched: LookupMatched[];                      // no_match 里的"最接近的"可以只对上了字段名
}

interface LookupAmbiguous extends CommonResult {
  status: "ambiguous";
  candidates: LookupCandidate[];                 // 得分并列的表，至多 5 张；再调一次时 about 写其中一张的 table
}

interface LookupNoMatch extends CommonResult {
  status: "no_match";
  /** 只对上了 slot 名或字段名的表，至多 3 张；一张都没有时为空，看 slots。 */
  closest: LookupCandidate[];
  /** closest 为空时给：可见的 slot，至多 10 个，按名字升序；超出的计数在 slots_omitted。 */
  slots?: Array<{ slot: SlotName; description?: UntrustedText; tables: TableName[] }>;
  slots_omitted?: number;
}
```

`ambiguous`、`no_match` 是读成功了，不是报错。例：

```json
{ "about": "food spending", "period": "this month" }
```
```json
{
  "status": "answered",
  "table": "ledger.expenses",
  "time": { "type": "event", "field": "date" },
  "fields": ["amount"],
  "filters": [{ "field": "category", "values": ["food"] }],
  "matched": [
    { "term": "food", "kind": "enum_value", "table": "ledger.expenses", "field": "category", "value": "food" },
    { "term": "spending", "kind": "table_alias", "table": "ledger.expenses" }
  ],
  "period": { "from": "2026-12-01", "to": "2026-12-31", "timezone": "Asia/Shanghai", "applied": true },
  "summary": { "count": 14, "fields": [{ "field": "amount", "unit": "CNY", "sum": "1234.50", "avg": "88.1786", "min": "12.00", "max": "320.00" }] },
  "rows": { "columns": [{ "name": "date", "type": "date" }, { "name": "category", "type": "enum" }, { "name": "amount", "type": "quantity", "unit": "CNY" }],
            "rows": [["2026-12-03", "food", "45.00"]] },
  "sv": { "ledger": 3 },
  "queries": {
    "summary": { "sql": "SELECT count(*) AS count, sum(amount) AS amount_sum, round(avg(amount), 4) AS amount_avg, min(amount) AS amount_min, max(amount) AS amount_max FROM ledger.expenses WHERE category IN ($1) AND date >= $2 AND date <= $3",
                 "params": ["food", "2026-12-01", "2026-12-31"] },
    "rows": { "sql": "SELECT date, category, amount FROM ledger.expenses WHERE category IN ($1) AND date >= $2 AND date <= $3 ORDER BY date DESC, row_id LIMIT 5",
              "params": ["food", "2026-12-01", "2026-12-31"] }
  }
}
```

---

### 4.11 `activity`

```ts
/** activity 的持久位置：操作号与恢复次数。不签名、不过期；恢复次数与当前不符报 handle_expired（restored）。 */
interface ActivityPosition {
  seq: Seq;
  restore_count: number;
}

interface ActivityFeedParams extends CommonParams {
  mode?: "feed";                       // 缺省
  slot?: SlotName;                     // 只看这一个 slot；须可见，或被整个 slot 的删除冻结且在调用方范围内（只给那项删除的条目）；否则 not_found（slot）
  order?: "asc" | "desc";              // 缺省 "asc"
  after?: ActivityPosition | "end";    // 只在 asc；不给 = 从日志开头；"end" = 从调用头一次读时的末端
  before?: ActivityPosition;           // 只在 desc；不给或超过末端 = 从末端往旧读
  exclude_actor?: PrincipalId | "self"; // 不列这个主体的操作；"self" = 调用方自己；不认得的 ID 不报错；两种写法都不是报 invalid_argument（malformed）
  include_principals?: boolean;        // 只给用户会话：是否列 principal 与 tenant 两类；缺省 false
  limit?: number;                      // 1–200，缺省 50；超出报 invalid_argument（malformed）
  wait_ms?: number;                    // 只在 asc：0–30000，缺省 0；大于 0 时读完没有条目且 has_more 为假就等（04-contract 第 10 节 activity；surfaces 第 14 节）
}

type ActivityKind = "write" | "resolve" | "schema_change" | "slot" | "deletion" | "principal" | "tenant";

interface ActivityEntry {
  seq: Seq;                            // 操作号（头事件的 seq）
  at: Instant;                         // 头事件的记录时刻
  slot_id: SlotId | null;              // principal 与 tenant 两类为 null
  slot?: SlotName;                     // slot 现在还在、没有冻结时给
  actor: {
    id: PrincipalId;
    kind: "user" | "connection" | "member" | "system";
    name?: UntrustedText;              // 连接实例的当前名字，或成员的标签；用户与 system 不给
  };
  kind: ActivityKind;
  event_type: string;                  // 头事件的 type（09 §4.1）
  tables: Array<{ table_id: TableId; name?: TableName }>;   // name：表现在还在、且所在 slot 没被冻结时给（同 `slot`）
  item_count?: number;                 // 下表写明有计数的种类才给
  item_kinds?: ItemType[];          // 这次操作新开、并入候选或关闭的事项的类型（取自各事项的 item.created；对应 item.created、item.merged、item.resolved、item.superseded），去重；item.refreshed 不算
}

interface ActivityFeedResult extends CommonResult {
  mode: "feed";
  restore_count: number;
  /** 给出应答的那次读的末端（等待过的，是唤醒后那次读的；after: "end" 只在头一次读时取一次）。用户会话：日志最后一个事件的 seq，与 log.end 给的相同；连接实例：它的可见末端（04-contract 第 10 节 activity），没有时为 0。 */
  head_seq: Seq;
  entries: ActivityEntry[];
  /** 扫到的最后一个头事件，下次接着传的位置（asc 当 after，desc 当 before）。什么也没扫到时：读起的那个位置；asc 没给 after 时是末端；desc 没给 before 时是 {seq: 0}。连接实例传入超过可见末端的 after 时原样回显它。 */
  next_position: ActivityPosition;
  /** 扫描在到达末端（desc 是日志开头）之前停下了：凑满了 limit，或扫满了 1,000 个头事件的上限；一页可能是空的而 has_more 为真。 */
  has_more: boolean;
}

interface ActivityTablesParams extends CommonParams {
  mode: "tables";
  slot: SlotName;                      // 必填；不可见、已冻结或已删除报 not_found（slot）
  after?: ActivityPosition;            // 不给 = 列出每张受过操作影响的表；恢复次数与超过末端的 after 照 feed
}

interface ActivityTablesResult extends CommonResult {
  mode: "tables";
  slot: SlotName;
  slot_id: SlotId;
  restore_count: number;
  head_seq: Seq;                       // 同 ActivityFeedResult
  sv: Sv;                              // 这个 slot 当前的 schema 版本：变了说明结构变了
  tables: Array<{                      // last_op 在 after 之后的表，按 last_op 降序；外部只读表不列
    table_id: TableId;
    table: TableName;
    kind: "base" | "derived";
    last_op: Seq;                      // 最近一次影响它的内容或结构、或解决了它上面事项的操作号
    last_at: Instant;
    last_actor: PrincipalId;
  }>;
}
```

头事件怎样成为条目（09 §4.1 的全部头事件；非头事件不单独成为一条）。「这个 slot 的读者」指能读这个 slot 的凭证（04-contract 第 10 节 `activity`「可见范围与末端」）。

| 头事件 | `kind` | 谁看得见 | `tables` | `item_count` |
|---|---|---|---|---|
| `write.head` | `write` | 这个 slot 的读者 | 这次操作各 `write.base` 与 `write.derived` 的目标表（写的字段全都没变时没有） | 进了事件的 op 数 |
| `values.resettled` | `write` | 这个 slot 的读者 | 它列出的行的表与同一操作里派生写入的表 | 它列出的行数；只重新落账派生分区时为 0 |
| `item.resolved` | `resolve` | 这个 slot 的读者 | 被解决事项的表（取自它的 `item.created`；没有表的事项类型没有），以及同一操作里基础写入、派生写入与切换的表 | 1 |
| `schema.draft_submitted`、`schema.switched` | `schema_change` | 这个 slot 的读者 | 同一操作里切换的表（草稿等确认时没有）与它的派生写入的表 | 不给 |
| `schema.migration_failed` | `schema_change` | 这个 slot 的读者 | 空 | 不给 |
| `slot.policy_set`（`v` ≥ 2）、`slot.removed` | `slot` | 这个 slot 的读者 | 空 | 不给 |
| 隐私删除的 `deletion.confirmed`、`deletion.cancelled` | `deletion` | 这个 slot 的读者 | 结果的目标表与同一操作里派生写入的表 | 结果里目标的个数 |
| 隐私删除的 `deletion.executed` | `deletion` | 这个 slot 的读者 | 空 | 不给 |
| 整个 slot 的删除的 `deletion.confirmed` | `deletion` | 这个 slot 的读者，不论冻结与否，直到这个 slot 的一项删除被执行；之后只给用户会话（04-contract 第 10 节 `activity`「删除」） | 空 | 不给 |
| 整个 slot 的删除的 `deletion.cancelled` | `deletion` | 同上：这个 slot 的读者，直到它的一项删除被执行；之后只给用户会话 | 它在 `table_activity` 里写了行的表：这个 slot 里每张不是外部只读的表 | 不给 |
| 整个 slot 的删除的 `deletion.executed` | `deletion` | 只给用户会话 | 空 | 不给 |
| 关于连接实例自己的 `principal.scope_changed` | `principal` | 这个连接实例（只给最近一次）；带 `include_principals` 的用户会话 | 空 | 不给 |
| 其余 `principal.*` | `principal` | 只给用户会话，且 `include_principals` | 空 | 不给 |
| `tenant.genesis`、`tenant.restored`、`tenant.imported` | `tenant` | 同上 | 空 | 不给 |

每张表只列一次。除了删去一个 slot 的行的 `slot.removed` 与整个 slot 的墓碑，条目的 `tables` 恰是这次操作在 `table_activity` 里写了或删了行的表（architecture §8），所以 `tables` 与 `feed` 对「哪次操作最后碰了这张表」说法一致。整个 slot 的删除确认之后，这个 slot 的其余条目对谁都不返回，撤回后又可见（04-contract 第 10 节 `activity`）。这张表没有列出的头事件对谁都不成为条目，位置照常越过它。

例：连接实例从上次停下的地方接着读，不列自己的操作，至多等 25 秒。

```json
{ "mode": "feed", "after": { "seq": 120, "restore_count": 0 }, "exclude_actor": "self", "wait_ms": 25000 }
```
```json
{
  "mode": "feed",
  "restore_count": 0,
  "head_seq": 131,
  "entries": [
    {
      "seq": 131,
      "at": "2026-12-18T09:12:04.512Z",
      "slot_id": "sl_4KTZ…",
      "slot": "health",
      "actor": { "id": "ci_7HQ2…", "kind": "connection", "name": "Agent A" },
      "kind": "write",
      "event_type": "write.head",
      "tables": [{ "table_id": "t1", "name": "runs" }],
      "item_count": 1
    }
  ],
  "next_position": { "seq": 131, "restore_count": 0 },
  "has_more": false
}
```

## 5. 写操作

### 5.1 `write`

```ts
type Intent = "insert" | "update" | "correct" | "revoke" | "applied_by_rule" /* 只出现在结果里；@later */;

/** 历史里一个版本的意图：写入的意图，或另外三个版本意图——由删除确认、撤回删除、schema 切换产生的版本（与事件格式 6.2 同名）。 */
type VersionIntent = Intent | "deletion" | "deletion_cancelled" | "schema_switch" | "values_repair";   // schema_switch：schema 切换时常量 backfill 补出的版本；values_repair：落错的值重新落账产生的版本（09 §5.14）

interface WriteParams extends WriteCommonParams {
  /** 读取或查目录时拿到的 schema 版本。应带回；没带时兜底。 */
  sv?: Sv;
  /** 请求级证据段，多个 op 共用。 */
  evidence?: EvidenceSegment[];
  /** 同一 slot 内的操作，按顺序执行，整体一个事务。至少一个。 */
  ops: WriteOp[];
  mode?: "job";                  // @later
}

interface WriteOp extends EvidenceOnOp {
  /** insert 新的一条；update 情况变了或补充；correct 原来的值本来就是错的；revoke 这条不该存在。带 revert 时可省略。 */
  intent?: "insert" | "update" | "correct" | "revoke";
  table: TableName;
  row?: RowId;
  entity?: EntityId;
  /** 状态类表按自然键写：实体存在就写入，不存在就创建。意图用 update。 */
  entity_key?: Record<FieldName, Value>;
  /** 按来源键写（事件类表、无时间表，声明了 external_key 时）：给出全部键字段的值；有则按三方比较更新，无则新增。
   *  意图 update 或 correct；不带 ver、不带 row、不带 premises。
   *  例外：给一行没有来源键的行补键时，与 row、ver 一起给（普通的 update）。 */
  external_key?: Record<FieldName, Value>;
  /** 给新插入的行起临时名（"p1"），同一请求里后面的 ref 与前提写 "@p1"。按来源键的 op 也可以带：新增时绑定新行，命中时绑定命中的那一行，被跳过时不绑定。
   *  1 至 64 个字母、数字、_、-；只用于 insert 与按来源键的 op，别的 op 带了报 invalid_argument / mutually_exclusive（param 指 ops/<i>/as）；同一请求里重名报 invalid_argument / duplicate_name。 */
  as?: string;
  /** 读这一行 / 实体时拿到的版本。update / correct / revoke 应带回；没带时兜底；本请求里新建的行 / 实体不需要。带 revert: {undo} 时可以不带：undo 不做版本冲突判定。
   *  按来源键的 op 不带（带了报 invalid_argument / mutually_exclusive）。 */
  ver?: Ver;
  /** 字段名 → 值。值写 null 是清空一个可选字段。与 revert 互斥；revoke 不带。update 带 premises 时可以不带（重申、清除）。 */
  set?: Values;
  /** 代替 set。 */
  revert?: { undo: Seq; include_later?: boolean } | { to: Seq; fields: FieldName[] } /* @later */;
  /** 只用于状态类表。起点，含。不传 = 现在（correct 且两端都没传时见 04-contract 第 5 节）。 */
  valid_from?: BizTime;
  /** 只用于状态类表。终点，不含。日期 / 时刻；"next_change"（默认：管到下一个已记录的变化）；"open"（一直延续）。 */
  valid_to?: BizTime | "next_change" | "open";
  /** ["overwrite"]：已与用户确认覆盖类的高影响，直接生效。只在这个 op 显式带了当前 ver 时有效。MCP 不暴露。
   *  ["discard_unseen"]：这个 op 替换一个外化面只显示了一部分的文本值，其余部分要丢掉（5.1）。只在这个 op 显式带了当前 ver 时有效；按外部键的 op 不带 ver，对它这个标记不带 ver 也有效。MCP 暴露。 */
  acknowledge?: Array<"overwrite" | "discard_unseen">;
  /** 这次写入所用到的、已读到的别的行（写入的前提）。最多 16 条。带 revert 的 op、revoke、按来源键的 op 不能带。
   *  update 可以只带 premises、不带 set：值不变，重申这一行以这些为前提仍然成立。
   *  premises: [] 表示清掉这一行的前提声明。 */
  premises?: PremiseRef[];
}

/** 一条前提。目标的写法同 Target：除 table 外恰好给一个；没有按来源键定位的写法。 */
interface PremiseRef {
  table: TableName;                        // 同一 slot 的基础表
  row?: RowId | string;                    // 事件类表、无时间表；也可以写本请求里新建行的临时名 "@p1"
  entity?: EntityId;                       // 状态类表
  entity_key?: Record<FieldName, Value>;   // 状态类表，按自然键
  fields?: FieldName[];                    // 用到的是哪些字段。不给 = 整行（任何字段，以及这一行是否存在）
  ver?: Ver;                               // 读到它时拿到的版本。没带时兜底（premise_ver_fallback）
  /** 只对状态类表：用到的是业务时间上这一点 / 这一段的值，二者互斥。都不给时，声明前提的这一行自己有业务时间就取它，没有就是"从现在起"。 */
  valid_at?: BizTime;
  valid_during?: [BizTime, BizTime | null];
}

/** 首次回执与重放的回执都有的部分。 */
interface WriteResultBase extends CommonResult {
  /** saved：全部字段已生效（生成了 flagged 事项时也是）。pending：有字段成了候选或进了待确认，而且请求结束时它的事项还开着（被请求里后来的 op 取代的不算）。按来源键被跳过的 op 不影响它。 */
  status: "saved" | "pending" | "job" /* @later */;
  /** 回执里的表名、字段名按请求的 sv 那一版给，与这个 sv 一致（同 03-data-model/07 写入解析名字的规则）；
   *  值照写入那一刻生效的版本给（落账的样子：quantity 自带单位，小数自带位数），换算与舍入由首次回执的 unit_converted、rounded 写明。
   *  重放（replayed）时同样如此，不换算成重放时的当前版本：两次都给出的部分与首次回执逐字节相同，link 除外。 */
  sv: Sv;
  /** 这次写入的写入号。请求里全部 op 都是按来源键的 unchanged / skipped 时不产生事件，不给。 */
  seq?: Seq;
  derived: DerivedChange[];      // 最多 20 条
  /** 首次回执：受影响的派生字段条目总数。幂等重放：derived 为空，这里是这次操作的派生写入条数（每个分区一条），omitted 含 derived_values。 */
  derived_total: number;
  pending: PendingRef[];
  superseded: Array<{ item: ItemId; type: ItemType; reason: SupersededReason }>;   // 写入取代事项的原因：overwritten、matched_changed 或 nothing_to_revert；这次请求自己新开的事项，被它后来的 op 弄得没有东西可回掉时也在这里
  affected_reads?: AffectedReads;
  /** 这次操作改动的行上，别的行声明过的前提的变化。没有时不给。 */
  premise_affected?: PremiseAffected;
  /** 只统计按来源键的 op；请求里没有按来源键的 op 时不给。幂等重放时，请求里有没进事件的按来源键 op（日志里是空号）的，unchanged、skipped 两项不给（omitted 含 "unrecorded_ops"）；没有的照给（都是 0）。 */
  external_key_summary?: { created: number; updated: number; unchanged?: number; pending: number; skipped?: number };
  /** 回执里省略的部分。两种情形会出现：
   *  replayed：按日志重建不出的——affected_reads；derived_values（派生值的改前改后值）；before_values（改前值所出自的贡献已被删除）；
   *    skipped_spans（undo 跳过的部分的区间）；
   *    deleted_content（被删除拿走的内容，不论是这次写入的，还是回执引用的别的写入的；这次写入本身是否被删，看 original_deleted）；unrecorded_ops（没进事件的按来源键 op：unchanged、skipped）；
   *    existing_keys（existing_keys 与 similar_keys：由写入那一刻的状态算出，不进事件）。
   *  回执超出外化面的结果预算：写入已生效，不报错，截短并列明——field_results、derived_values、affected_reads、lists（各列表的后几条，含 premise_affected.rows）。
   *  link 从不截。
   *  调用方需要时自己读（history / query）。 */
  omitted?: Array<"affected_reads" | "derived_values" | "before_values" | "skipped_spans" | "deleted_content"
                  | "unrecorded_ops" | "existing_keys" | "field_results" | "lists">;
  /** 查看界面上这次写入所涉对象的页面（13-web-viewer/01-origins §2；地址见 13-web-viewer/05-browsing §8）：只涉及一行或一个实体时链到这条记录；否则只涉及一张表时链到表；否则链到 slot。
   *  是一个 URL，只由配置与 ID 拼成，从不取名称或任何存储的文本。没有配置地址时、本机模式下、什么都没落账（没有 seq）时、带 original_deleted 时不给。重放按重放时的配置拼。 */
  link?: string;
  /** 只在本机模式：同一个页面的地址本身（/slots/…），顶替 link（回环端口每次启动可以不同，每次打开还要一次性码）；MCP 与 CLI 写成 `saveslot open <path>`。其余不给的情形同 link。 */
  path?: string;
  job?: JobId;                   // @later
}

/** 首次写入的回执。 */
interface FirstWriteResult extends WriteResultBase {
  replayed?: never;
  /** 与请求的 ops 一一对应。 */
  ops: OpResult[];
  original_deleted?: never;
}

/** 同一请求重发：回执从日志重建。此后被删除拿走的内容不给，并列 deleted_content（04-contract 第 14 节）。 */
interface ReplayedWriteResult extends WriteResultBase {
  /** 命中请求键的重发：没有新写入，回执按日志重建。此时 pending[] 给的是事项的当前状态、不带 item_ver；回执里的 ver 与事项都不算读到。
   *  前提的部分（premises、premise_covered、premise_affected）记在元数据里，按日志完整重建，标记状态是当时的。 */
  replayed: true;
  /** 与请求的 ops 一一对应。幂等重放的回执里，没进事件的按来源键 op 只给它的下标（omitted 含 "unrecorded_ops"）。 */
  ops: Array<ReplayedOpResult | { op_index: number }>;
  original_deleted?: { deletion: ItemId };   // 重放命中的原写入已被删除（它的请求键已列入待删除）：没有重新写入，不回显内容——ops 为空，omitted 带 deleted_content，只给原操作号与 sv；几项删除都列了它时取确认最早的那一项。所在 slot 被整个删除、在宽限期内的不走这里：报 `unknown_table`（04-contract 第 5.4 节）
}

/** 以 replayed 区分。只有首次回执才必有的键，读之前先看它：fields 里候选与待确认那一段的 item、effective、current_ver、previous、impact，以及各段的 valid。 */
type WriteResult = FirstWriteResult | ReplayedWriteResult;

/** 相近的键与已有的键的写法：单字段的键是一个 UntrustedText；多字段的键是"字段名 → 值的文本"。 */
type EntityKeyText = UntrustedText | Record<FieldName, UntrustedText>;

/** 一个 op 的结果在两种回执里都有的部分。 */
interface OpResultBase {
  target: TargetRef;
  as?: string;                   // 临时名
  intent: Intent;
  /** 有字段生效时是新 ver；全部没生效或同值时是原 ver。按来源键被跳过、没有命中任何行时不给。 */
  ver?: Ver;
  /** 只有按来源键的 op 带：这个 op 的结局（04-contract 5.4）。 */
  outcome?: "created" | "updated" | "unchanged" | "pending" | "skipped";
  /** outcome: skipped 时：revoked = 命中已撤销的行（附 revoked_by）；pending_deletion = 键被宽限期内的删除占着（附 deletion）；
   *  ref_skipped = 用了一个被跳过的 op 的临时名（附 ref_op）。这几项写入时从当前状态取，不进事件。 */
  skip_reason?: "revoked" | "pending_deletion" | "ref_skipped";
  revoked_by?: Seq;
  deletion?: ItemId;             // pending_deletion：冻结这个键的删除；几项同时冻结时给最早确认的那一项
  ref_op?: number;               // ref_skipped：临时名所属的那个 op 的下标
  created_entity?: true;
  /** created_entity 时：该表已有的实体键，最多 10 个。相近的键在前，其余按最近写入（实体的最新版本，新的在前；data-model「相近的键」）。 */
  existing_keys?: EntityKeyText[];
  /** created_entity 时：写法与新键相近的已有键，最多 5 个，按级别（fold、affix、edit）、编辑距离、最近写入（实体的最新版本）、实体 ID 排序；没有时不给。
   *  判据 keymatch@1（data-model「相近的键」）。revoked：写入那一刻这个实体在任何时点都没有值（整体撤销，或者区间撤销盖住了全部有值的时段）。都出现在 existing_keys 的开头。 */
  similar_keys?: Array<{ key: EntityKeyText; match: "fold" | "affix" | "edit"; revoked?: true }>;
  /** 状态类表：每个字段解析出的区间。一个字段有几项时是它们的整体范围，逐项的区间在 fields 的数组里。 */
  resolved?: Record<FieldName | "*", ResolvedInterval>;
  undo?: {
    of: Seq;
    skipped_superseded: Array<{ field: FieldName; valid?: Interval; by: Seq; actor: Actor }>;   // 幂等重放的回执里没有 valid（日志不记跳过的区间），omitted 含 "skipped_spans"
    reverted_later?: Array<{ seq: Seq; actor: Actor; fields: FieldName[] }>;   // 回退记录里标 later 的条目；与事项的 impact.reverted 口径不同，见 contract 5.3
    dropped_fields?: FieldName[];   // 被撤回的写入给过值、后来被 schema 切换删掉的字段，用最后的名字，按名字排序：没有写回。没有时不给
  };
  /** 与请求的 premises 一一对应。清除（premises: []）时是空数组。 */
  premises?: Array<{
    target: TargetRef; fields?: FieldName[];
    ver: Ver;                        // 实际采用的所见版本（兜底时是兜底到的那个）
    state: "current" | "changed";    // changed：声明时前提已经变了，这一行一写下就带标记
    reason?: PremiseReason; since?: Seq;
  }>;
  /** 这个 op 的声明另外覆盖了本行多少个已有的字段；因 op 未全部生效而没有覆盖时为 0。清除时是被清掉声明的字段数。 */
  premise_covered?: number;
}

/** 首次回执里一个 op 的结果。 */
interface OpResult extends OpResultBase {
  /** 逐字段结果。revoke、以及目标是"存在"时键为 "*"。undo 时被跳过的部分不在这里，在 undo.skipped_superseded。
   *  事件类表、无时间表：每个字段一个结果。
   *  状态类表：每个字段是按区间排好的数组，每段各有结果与区间（noop 的那一段除外：它只说这个字段这次没有变化，日志只记字段、不记区间）
   *  （通常只有一段；多段的情形：undo / take_previous 写回几段不同的旧值，
   *  佐证的区间里一部分仍同值、一部分已被别人改掉）。
   *  按来源键的 op 在 outcome 为 unchanged、skipped 时不给；重申与清除前提的 op 可以为空。 */
  fields?: Record<
    FieldName | "*",
    FieldResult | Array<Extract<FieldResult, { result: "noop" }> | (Exclude<FieldResult, { result: "noop" }> & { valid: Interval })>
  >;
}

/** 重放的回执里一个 op 的结果：同 OpResult，但字段的每一段是 ReplayedFieldResult，区间已被删除拿走的那一段没有 valid。 */
interface ReplayedOpResult extends OpResultBase {
  fields?: Record<FieldName | "*", ReplayedFieldResult | Array<ReplayedFieldResult & { valid?: Interval }>>;
}

/** 字段生效状态。前五个与事件格式的 status 同名同义。 */
type FieldResultCode = "applied" | "candidate" | "awaiting" | "corroborated" | "noop" | "applied_by_rule" /* @later */;

/** timeline 里一项贡献的结果码。比写入回执多一个 dropped：这一项经一次隐私删除的重放后不再是贡献
 *  （与前面的值相同而当初没指证据；它回掉的那次写入已不在；或它的区间并进了同一字段的另一项）。只出现在 timeline。
 *  不含 noop：无操作不产生版本，timeline 不列无操作的字段。
 *  removed：这一项的内容已按删除移除（宽限期内或已执行），条目同时带 removed: true，两者要么都有要么都没有。
 *  它与 dropped 不同：dropped 是重放后不再是贡献的上述三种，内容还在；removed 是来源被删、内容读不到，
 *  被拿走的生效项与证据被删的候选、待确认项都是它。撤回删除之后回到原来的结果码。 */
type TimelineResultCode = Exclude<FieldResultCode, "noop"> | "dropped" | "removed";

/** 首次回执里一个字段的结果。 */
type FieldResult =
  | { result: "applied";
      before?: Value;            // 新增、或这里原来没有值时不给
      after?: Value;             // 回退写回"没有值"（no_value）或只让被回掉的写入不再生效（uncovered）时不给
      no_value?: true; uncovered?: true;
      merged?: true;             // 带回的 ver 不是当前版本，但这个字段之后没人动过：已自动合并
      overwritten?: Array<{ valid: Interval; value: Value | null; seq: Seq }> }   // 状态类表：被覆盖或被切开的段
  | { result: "corroborated" }   // 同值且显式指了证据：已追加来源，没有新版本
  | { result: "noop" }           // 同值、没指证据：不是这次写入的改动。日志里不留它的值
  | { result: "candidate";
      item: ItemId;
      valid?: Interval;          // 候选的区间
      effective: Value | null;   // 当前生效值
      current_ver: Ver;          // 当前生效版本。不算读到，不参与兜底
      by?: { seq: Seq; actor: Actor };           // 是谁的哪次写入改过它，按这次请求结束时的现状（与 effective、current_ver 同一时刻）：候选区间里各段给出状态的操作（有出处的格——值，或被清空——的来源；没值处是让这一格没有值的那次操作——撤销、undo 的写回、清空写入或 take_previous 的写回，以格为准，同一段上撤销与无值写回都在时取操作号大的那次；从未写过的段不算；一段都不算时不给）中操作号最大的那次（同 ConflictDetail.effective）；effective 是 by 所在那一段（by 给出了几段时取时间上最早的一段）上这个字段现在的值：冲突单元只有这个字段时就是 by 那次写入给的值，单元含多个字段（如"存在"）时 by 是单元里最晚的给出者，effective 仍是这个字段的值，两者可以出自不同的写入；那一段没值、by 是撤销或单元是"存在"本身时 effective 为 null；各段的全貌见 ConflictDetail.effective.spans
      previous: ConflictDetail["previous"];
      impact?: AwaitingImpact }                  // 候选若生效会属高影响时
  | { result: "awaiting"; item: ItemId; impact: AwaitingImpact }
  | { result: "applied_by_rule"; item: ItemId; before: Value; after: Value };   // @later

/** 重放的回执里一个字段的结果。除 result 外的键都可能没有，必有的也一样：它所出自的内容已被删除拿走（04-contract 第 14 节）。 */
type ReplayedFieldResult =
  | Exclude<FieldResult, { result: "candidate" | "awaiting" }>
  | { result: "candidate"; item?: ItemId; valid?: Interval; effective?: Value | null; current_ver?: Ver;
      by?: { seq: Seq; actor: Actor }; previous?: ConflictDetail["previous"]; impact?: AwaitingImpact }
  | { result: "awaiting"; item?: ItemId; impact?: AwaitingImpact };

/** 回执 resolved 里一个字段的解析结果，首次回执与重放按日志给出同样的内容（写入头的原始传参与基础写入里各项的区间）。
 *  不给的情形：无操作的字段（日志里只留字段名，没有区间）；undo 的 op（区间由写回求出，不是从传参解析出来的，整个 op 没有 resolved）；
 *  原始传参已被隐私删除的 op（整个 op 没有，列在 deleted_content 下）。
 *  重放时，区间因删除而读不到的那一项同样不给；next_change 或 filled 认不出还是不是当时那个时单独不给；都列 deleted_content（04-contract 第 14 节）。
 *  "*"（撤销的"存在"）给 from_as、to_as 与区间，不给 next_change：Value 对"存在"没有定义。 */
interface ResolvedInterval extends Interval {
  /** 调用方是怎么给起点、终点的（与事件格式的 mode 同名）。corrected_span = correct 且两端都没传：包含"现在"、以挡点为界的那一段。 */
  from_as: "given" | "now" | "corrected_span";
  to_as: "given" | "next_change" | "open" | "corrected_span";
  /** 终点处开始、这次写入没有改动的那一档（无值时 value 为 null）：to_as 为 next_change 且终点不是"一直延续"时，
   *  或 to_as 为 given 且终点处开始还有已记录的一档（有值或无值）时给；终点之后什么都没记时不给。按这次操作完成时的状态。 */
  next_change?: { at: BizTime; value: Value | null };
  /** 这次写入填上的无值区间：生效的部分里，这个 op 之前实体在那里没有值的段，不论是怎么没有值的（实体第一段之前、显式终点之后、撤销留下的洞，
   *  data-model「时间 · 无值区间」），相邻的合成一段。"这个 op 之前"含同一请求里排在它前面的 op：它们已经生效的部分照常算——
   *  前面的 op 给了值的地方不算填上，前面的 op 撤销出的洞算。这个 op 新建的实体不给（此前它还不存在）；前面的 op 新建的照常给。
   *  只列已经生效、已经填上的段：待确认与候选的部分还没填上，不给；它们确认后会填掉什么见 impact.filled_gaps。 */
  filled?: Interval[];
}

interface DerivedChange {
  table: TableName; key: Record<FieldName, Value>; field: FieldName;
  before: Value | null; after: Value | null;
}

interface PendingRef {
  id: ItemId; type: ItemType; reason: ItemReason;
  item_ver?: ItemVer;            // 只有本次新生成、且回执给全了内容的才带（算读到）
  merged?: true;                 // 并入了已有事项：不带 item_ver，要先看详情
  refreshed?: true;              // 本次写入改到了一个没读过的未决事项的目标，或没改到而重算出的内容变了：事项已刷新、保持未决
  /** 只在 replayed 的回执里给：事项现在的状态；已解决的附处理方式。 */
  state?: "open" | "resolved" | "superseded";
  decision?: Decision;
  /** 服务器模式：这次写入开出的、只能由用户本人确认的事项（成因 other_writer、带 item_ver），给出本人确认页的地址（surfaces 第 15 节）；别的事项看详情。 */
  confirm_url?: string;
}

interface AffectedReads {
  count: number;                 // 不含本次写入所带 ver 出自的那次读取
  /** 一次读取在这次写入里得到几个原因就各计一次，各项之和可以大于 count。 */
  by_reason: Partial<Record<AffectedReason, number>>;
  covered_since: Instant;        // 读取记录保留到哪一刻：更早的读取不在统计内
  /** count 里只能算"可能受影响"的读取数：按表级记录或版本集合匹配到的（data-model「纠错影响查询」）。没有时不给。 */
  possible?: number;
  not_covered?: Array<"derived_reads">;
}

/** 一次操作改动的行上，别的行声明过的前提的变化。出现在写入回执、resolve 的 write、delete 的结果、撤回的 cancelled 里；deletion_preview 里是预告。 */
interface PremiseAffected {
  count: number;                     // 因本次操作新带上标记的依赖行数（已撤销的依赖行照样计数并列出）
  matched: number;                   // 因本次操作撤掉标记的依赖行数
  /** 按原因的依赖行数；一行同时算进几个原因时各计一次，各项之和可以大于 count。 */
  by_reason: Partial<Record<PremiseReason, number>>;
  /** 新带上的标记，按条：每个依赖行上被标记的每条声明一条（同一行可以出现几次），最多 20 条（deletion_preview 与 delete 里最多 50 条）；
   *  count 仍是行数。回执超出结果预算时属于可截短的列表。 */
  rows: Array<{ target: TargetRef; fields: FieldName[]; declared: { seq: Seq; actor: Actor } }>;
}
```

例一，新增（请求与回执）：

```json
{
  "sv": 1,
  "evidence": [{ "kind": "user_message", "text": "今天午饭花了 45 元" }],
  "ops": [{ "intent": "insert", "table": "expenses",
    "set": { "date": "2026-11-10", "category": "餐饮", "amount": { "value": "45", "unit": "CNY" } } }]
}
```
```json
{
  "status": "saved", "sv": 1, "seq": 21,
  "ops": [{
    "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" }, "intent": "insert", "ver": "v21.0",
    "fields": {
      "date": { "result": "applied", "after": "2026-11-10" },
      "category": { "result": "applied", "after": "餐饮" },
      "amount": { "result": "applied", "after": { "value": "45", "unit": "CNY" } }
    }
  }],
  "derived": [{ "table": "ledger.monthly_total", "key": { "month": "2026-11-01" }, "field": "total",
    "before": null, "after": { "value": "45", "unit": "CNY" } }],
  "derived_total": 1, "pending": [], "superseded": []
}
```

例二，版本对不上、成为候选：

```json
{
  "sv": 1,
  "evidence": [{ "kind": "user_message", "text": "打车是 32 元" }],
  "ops": [{ "intent": "correct", "table": "expenses", "row": "r_01JD3K…", "ver": "v29.0",
    "set": { "amount": { "value": "32", "unit": "CNY" } } }]
}
```
```json
{
  "status": "pending", "sv": 1, "seq": 37,
  "ops": [{
    "target": { "table": "ledger.expenses", "row": "r_01JD3K…" }, "intent": "correct", "ver": "v33.0",
    "fields": { "amount": {
      "result": "candidate", "item": "pi_7C2E…",
      "effective": { "value": "35", "unit": "CNY" }, "current_ver": "v33.0",
      "by": { "seq": 33, "actor": { "kind": "connection", "id": "ci_01B…", "name": "MacBook · Codex" } },
      "previous": { "seq": 29, "exists": true, "values": { "amount": { "value": "30", "unit": "CNY" } } }
    } }
  }],
  "derived": [], "derived_total": 0,
  "pending": [{ "id": "pi_7C2E…", "type": "conflict", "reason": "stale_write", "item_ver": "iv_4f81…" }],
  "superseded": []
}
```

例三，状态类表，默认终点：

```json
{
  "sv": 2,
  "evidence": [{ "kind": "user_message", "text": "其实 11 月 2 号起餐饮预算就降到 3000 了" }],
  "ops": [{ "intent": "update", "table": "budgets", "entity_key": { "category": "餐饮" }, "ver": "v52.0",
    "valid_from": "2026-11-02", "set": { "amount": { "value": "3000", "unit": "CNY" } } }]
}
```
```json
{
  "status": "saved", "sv": 2, "seq": 55,
  "ops": [{
    "target": { "table": "ledger.budgets", "entity": "e_01JCB2…", "entity_key": { "category": "餐饮" } },
    "intent": "update", "ver": "v55.0",
    "fields": { "amount": [{ "result": "applied",
      "valid": { "valid_from": "2026-11-02", "valid_to": "2026-11-10", "valid_to_inclusive": "2026-11-09" },
      "before": { "value": "5000", "unit": "CNY" }, "after": { "value": "3000", "unit": "CNY" },
      "overwritten": [{ "valid": { "valid_from": "2026-11-02", "valid_to": "2026-11-10", "valid_to_inclusive": "2026-11-09" },
        "value": { "value": "5000", "unit": "CNY" }, "seq": 49 }] }] },
    "resolved": { "amount": {
      "valid_from": "2026-11-02", "valid_to": "2026-11-10", "valid_to_inclusive": "2026-11-09",
      "from_as": "given", "to_as": "next_change",
      "next_change": { "at": "2026-11-10", "value": { "value": "4000", "unit": "CNY" } } } }
  }],
  "derived": [], "derived_total": 0, "pending": [], "superseded": [],
  "affected_reads": { "count": 1, "by_reason": { "retroactive": 1 }, "covered_since": "2026-05-14T00:00:00+08:00",
    "not_covered": ["derived_reads"] }
}
```

### 5.2 `resolve`

```ts
/** 证据只有 evidence 与 evidence_by_field：resolve 没有请求级证据，不收 evidence_refs。
 *  evidence_by_field 的下标数的就是本次的 evidence 数组；处理触发写入时，它按字段指明那次写入的证据。 */
interface ResolveParams extends WriteCommonParams, Omit<EvidenceOnOp, "evidence_refs"> {
  id: ItemId;
  decision: Decision;
  /** 读到的事项版本。没带时兜底；deletion 的 cancel 不用带。 */
  item_ver?: ItemVer;
  /** 只用于 conflict 的 take_candidate：采纳哪一个候选（它的下标 index）。只有一个候选时可省略。 */
  candidate?: number;
  /** 备注。带了 note 时，解决请求本身存为一条 api_call 源数据（不论是否触发写入、是否另带了证据），
   *  解决事件以操作来源引用它；事项详情与 item_closed 错误详情里的 resolution.note 都从它回显。它经普通的隐私删除（删这条源数据）清除，清除之后 resolution 不再带 note。 */
  note?: UntrustedText;
  diff_upto?: number;            // @later：migration_diff 的 accept_all
  rows?: { accept?: RowId[]; reject?: RowId[]; set?: Record<RowId, Values> };   // @later：migration_diff 的逐行处理
}

/** 决定的结果，首次与重发时都有的部分。 */
interface ResolveResultBase extends CommonResult {
  id: ItemId;
  type: ItemType;
  decision: Decision;
  item_ver: ItemVer;             // 解决后的新版本
  status: "resolved";
  /** take_previous：它回掉的写入，照这次决定所确认的事项版本里 ConflictDetail.reverted_by_previous 列的（重放回执读同一份，不按当前状态重算）。 */
  reverted_by_previous?: Array<{ seq: Seq; actor: Actor; fields: Array<FieldName | "*"> }>;
  dropped_fields?: FieldName[];   // take_previous，以及确认一次 undo：后来被 schema 切换删掉、没有写回的字段。没有时不给
  /** schema_change：confirm 时已切换与新 sv（或迁移状态）；reject 时 switched: false。
   *  slot：这次切换带 rename_slot 时，切换到的那一版里 slot 的名字（取那一版的编译后定义，不读当前的 slot 名：之后再改名，重发同一请求得到的回执也不变）；不改名时不给。 */
  schema?: { switched: boolean; sv?: Sv; slot?: SlotName; source_deletion_lost?: TableName[]; migration?: MigrationStatus };   // source_deletion_lost：@deprecated，不给，同 SchemaImpact
  /** deletion 的 cancel。 */
  cancelled?: {
    /** came_back：这一行 / 实体取消前不在、取消后在，而带走它的是另一次删除（它缺的必填字段后来改成了可选）；fields 是重新有值的字段。其他情形不给，重发得到的回执也不给（omitted：lists）。 */
    /** ver_unknown：只在重发得到的回执里，认不出当时的版本，或当时在不在（omitted：deleted_content）。 */
    rows: Array<{ target: TargetRef; ver?: Ver; ver_unknown?: true; came_back?: { fields: FieldName[] } }>;   // 受影响行 / 实体的新 ver；撤回后不存在的，ver 与 ver_unknown 都不给
    reverted: Array<{ seq: Seq; target: TargetRef }>;                   // 退回原状态的写入
    restored: ItemId[];                                                 // 恢复的事项
    kept_superseded: Array<{ item: ItemId; by: Seq }>;                  // 保持"已被取代"的事项及改过它的写入
    kept_effective: Array<{ seq: Seq; target: TargetRef; by: Seq }>;    // 因删除生效、宽限期内已被别的写入当作基线的写入：不退回
    /** 撤回之后被两个以上有值的实体持有的键：宽限期内按它又写过。实体按 ID 升序。没有时不给，重放时也不给（omitted：lists）。 */
    same_key?: Array<{ table: TableName; key: EntityKeyText; entities: EntityId[] }>;
    /** @later：第一版恒为空数组（宽限期内受影响的行上不能解决事项，被去掉的候选回到仍未决的原事项，或随已关闭的原事项关闭）。
     *  撤回后放回来的候选，原事项在宽限期内已被解决：按撤回时的当前状态重新判定的结果，一个候选一条。
     *  reopened：还有部分与当前值不同，另开了一个冲突事项；corroborated：都与当前值相同、其中有指了证据的，成为佐证；
     *  dropped：都与当前值相同、没指证据，不再是改动。 */
    rejudged: Array<{ seq: Seq; target: TargetRef; from_item: ItemId;
                      result: "dropped" | "corroborated" | "reopened"; item?: { id: ItemId; item_ver: ItemVer } }>;
    derived: DerivedChange[];
    /** 被撤回的那项所在的行上还剩的删除，确认得最晚的在前：其中有确认在它之后的、且某一行上仍可撤回的还剩两项以上时给；连同这些删除影响的行上仍可撤回的，顺着行一直找到不再增加。它们现在可能各自因对方被拒：从确认得最晚的撤起；撤不回的在 expires_at 执行。
     *  按给出回执那一刻的情形，重发时也是。没有时不给。 */
    still_pending?: Array<{ deletion: ItemId; expires_at: Instant }>;
    premise_affected?: PremiseAffected;   // 撤回让前提的值变了或恢复了：新带上与撤掉标记的依赖行
  };
  /** 回执里省略的部分，取值与 WriteResult.omitted 同一集合：指的是触发的写入（write）的回执；deletion 的 cancel 没有触发的写入，指的是 cancelled（重放时 lists 指 reverted 与 same_key，derived_values 指 derived，deleted_content 指 rows[] 的 ver）。
   *  重放时按日志重建不出的部分，或回执超出外化面的结果预算时截短的部分。操作号、目标、新 ver、生成的事项 ID 不截。 */
  omitted?: WriteResult["omitted"];
}

/** 决定的结果里给出的写入回执的那几部分。 */
type TriggeredWrite<W extends WriteResult> = Pick<W, "seq" | "sv" | "ops" | "derived" | "derived_total" | "pending" | "superseded" | "affected_reads" | "premise_affected" | "omitted">;

/** 首次作出决定的结果。 */
interface FirstResolveResult extends ResolveResultBase {
  replayed?: never;
  /** 处理触发了写入时：形状同写入回执的对应部分。 */
  write?: TriggeredWrite<FirstWriteResult>;
}

/** 同一决定重发：write 照重放的写入回执给。 */
interface ReplayedResolveResult extends ResolveResultBase {
  replayed: true;
  write?: TriggeredWrite<ReplayedWriteResult>;
}

/** 以 replayed 区分，同 WriteResult。 */
type ResolveResult = FirstResolveResult | ReplayedResolveResult;
```

例：

```json
{ "id": "pi_7C2E…", "decision": "keep_effective", "item_ver": "iv_4f81…" }
```
```json
{ "id": "pi_7C2E…", "type": "conflict", "decision": "keep_effective", "item_ver": "iv_9b02…", "status": "resolved" }
```

采纳候选（触发一次写入）：

```json
{ "id": "pi_7C2E…", "decision": "take_candidate", "item_ver": "iv_4f81…" }
```
```json
{
  "id": "pi_7C2E…", "type": "conflict", "decision": "take_candidate", "item_ver": "iv_9b02…", "status": "resolved",
  "write": {
    "seq": 41, "sv": 1,
    "ops": [{ "target": { "table": "ledger.expenses", "row": "r_01JD3K…" }, "intent": "correct", "ver": "v41.0",
      "fields": { "amount": { "result": "applied", "before": { "value": "35", "unit": "CNY" }, "after": { "value": "32", "unit": "CNY" } } } }],
    "derived": [{ "table": "ledger.monthly_total", "key": { "month": "2026-11-01" }, "field": "total",
      "before": { "value": "89", "unit": "CNY" }, "after": { "value": "86", "unit": "CNY" } }],
    "derived_total": 1, "pending": [], "superseded": [],
    "affected_reads": { "count": 0, "by_reason": {}, "covered_since": "2026-05-14T00:00:00+08:00", "not_covered": ["derived_reads"] }
  }
}
```

### 5.3 `schema_draft`

```ts
interface SchemaDraftParams extends WriteCommonParams {
  /** schema 文档（data-model「schema 文档格式」）。新建 slot 时 base_version: null。 */
  document: SchemaDocument;
}

interface SchemaDraftResult extends CommonResult {
  draft: DraftId;
  slot: SlotName; slot_id: SlotId;
  target_sv: Sv;
  /** 回填了 ID 与推断结果（派生字段的类型、单位、依赖、重算范围）的文档。 */
  document: SchemaDocument;
  changes: SchemaChange[];
  impact: SchemaImpact;
  /** applied：已生效（新建 slot；或按 slot 策略自动生效的改动）。pending：生成了 schema_change 事项。 */
  outcome: "applied" | "pending";
  sv?: Sv;                                   // outcome: applied 且已经切换时的新版本（只改目录的改动、新建 slot 当场切换）
  migration?: MigrationStatus;               // @later：第一版要在写入过的表上重建物理表的草稿不会 applied（这些改动 auto 为 false）；确认之后的迁移状态见 ResolveReceipt.schema 与事项详情
  item?: { id: ItemId; item_ver: ItemVer; user_session_only?: ["confirm"]; confirm_url?: string };  // outcome: pending。本回执已给出事项的全部内容，算读到。user_session_only 与 confirm_url 同事项详情（slot 策略把拿掉或改掉东西的结构改动留给用户会话、这份草稿属于这一类时，contract 第 6 节）
  superseded_draft?: DraftId;                // 被这次提交取代的旧草稿
  /** 查看界面上这个 slot 的页面（13-web-viewer/05-browsing §8，/slots/{slot_id}），规则同 WriteResult.link。 */
  link?: string;
  /** 只在本机模式：这个 slot 的页面地址本身，规则同 WriteResult.path。 */
  path?: string;
  /** 这份草稿删表、删字段、改名时，当前修订里的查询引用了这些表或字段的 Artifact（由服务层计算，12-artifacts/04-lifecycle §5）。 */
  affected_artifacts?: Array<{ id: ArtifactId; title: UntrustedText }>;
  /** 超出外化面结果预算时，放得下的前几个之后省掉的受影响 Artifact 个数（05-surfaces 第 3 节「结果预算」）；只在外化面截到这一步的回执上有。 */
  artifacts_omitted?: number;
  replayed?: true;
  /** 回执超出外化面的结果预算：草稿已提交，不报错，按这个次序截短并列明（05-surfaces 第 3 节「结果预算」）——changes（逐项改动整个省掉）；document（截掉了文档全文，文本提示用 slot_definition 读，待确认的带 draft）；affected_artifacts（先省掉标题、只留 ID，再只列放得下的前几个 ID，其余计数）。
   *  warnings 与 impact.derived_changed 不截（受每个 slot 的表数上限约束，由测试守住）。草稿 ID、目标 sv、新 sv、生成的事项 ID 与 link 不截。 */
  omitted?: Array<"changes" | "document" | "affected_artifacts">;
}

interface SchemaChange {
  /** 改动之后的名字：改名的 slot、表、字段给新名字（rename_slot 的 name 是改后的 slot 名，与 rename_table / rename_field 同一个口径）。 */
  target: { slot: true; name: SlotName } | { table: TableName; field?: FieldName; rule?: true };
  /** 只对 rename_slot、rename_table、rename_field：改之前的名字（字段只给字段名）。由服务按切换之前的 schema（草稿写在其上的版本）填，事件里不记。
   *  那个版本里找不到这个名字时不给；绝不给 ID。 */
  from?: string;
  /** 具体是哪一种改动（见下表）。 */
  change: SchemaChangeCode;
  /** 类别：create 新建 slot / 表；metadata 只改元数据；deterministic 确定性转换；reextract 重新抽取 @later。
   *  经 restructure_unused 生效的改动（从未被写入的表）一律是 metadata：没有已有的值，也没有转换。
   *  事件格式 schema.compiled 的 changes 与本类型逐键相同（from 除外），只是 target 里用 ID 不用名字。类别不决定要不要建新物理表：那看物理形状变没变（migration 字段）。 */
  class: "create" | "metadata" | "deterministic" | "reextract";
  /** 带旧 sv、写到这个字段的写入是否还被接受。带 as_never_written 的项一律为 false：切换之后带旧 sv 写这张表的写入整表被拒。 */
  compatible_with_old_writes: boolean;
  destructive: boolean;          // 会丢数据（删表、删字段、收紧约束后置空等）。从未被写入的表上没有值可丢，为 false
  auto: boolean;                 // 这一项可以不经确认生效：所属类别在 slot 策略的 auto_apply 里，并且不需要在写入过的表上重建物理表
  /** 这一项按"从未被写入"编译（只在这种项上出现，值总是 true，class 总是 metadata）：它只在这张表一直没被写入时成立。
   *  确认时这张表已被写入，整份草稿报 draft_outdated（table_written）；切换之后带旧 sv 写这张表的写入一律被拒（changed_fields 给 "*"）。 */
  as_never_written?: true;
}

type SchemaChangeCode =
  // slot
  | "create_slot" | "rename_slot" | "change_timezone"
  // 表
  | "add_table" | "add_derived_table" | "drop_table" | "rename_table"
  | "change_duplicate_keys" | "change_together" | "change_time_field"
  | "add_external_key" | "drop_external_key"
  | "change_link_target"
  // 表：只在从未被写入的表上做；写入过的表上整份草稿报 not_in_this_version（reason: table_written）
  | "change_time_type" | "change_entity_key" | "change_granularity"
  | "change_table_kind"             // 只有 base 改 derived 一个方向；derived 改 base 不支持
  | "change_external_key"
  // 基础表的字段
  | "add_optional_field" | "add_required_field" | "drop_field" | "rename_field"
  | "loosen_constraint" | "tighten_constraint" | "change_precision"
  | "change_unit" | "change_dimension" | "change_type"
  | "change_ref"                    // 字段与 ref 互转、改 ref 的目标：只在这个字段所在的表从未被写入时做
  | "declare_extends"               // 声明符合某份官方 schema（类别 metadata）  @later
  // 派生表
  | "change_rule"
  // 说明（slot、表、字段、派生字段），别名与展示名（表、字段、派生字段）
  | "change_description" | "change_aliases" | "change_labels"
  // @later：草稿里出现时整份报 not_in_this_version，不会出现在第一版的结果里
  | "reextract";

interface SchemaImpact {
  rows_affected: number;
  /** 新增或改了规则的派生表，各在切换时填进多少行。只在 schema_draft 的回执里算（提交那一刻的数据；进待确认的，确认时按当时的数据重填，行数可能不同）；
   *  schema_change 事项详情里是空列表，不表示没有派生值变化（contract「schema_draft」）。 */
  derived_changed: Array<{ table: TableName; rows: number }>;
  /** 最近按旧名字读写过被改名 / 被删字段的调用方（从读写记录推断）。 */
  consumers?: Array<{ actor: Actor; field: string; last_used: Instant; used_for: "read" | "write" }>;  // 这一版改已有 slot 时不计算使用方，不给（新建 slot 给空列表：没有谁用过一个刚建的 slot）
  /** migrate / backfill 的试跑。 */
  trial?: { rows: number; failed: number; samples: Array<{ target: TargetRef; error: ValidationDetailCode }> };
  /** 分组键来自自由文本字段的派生规则。 */
  free_text_group_keys?: Array<{ table: TableName; field: FieldName }>;
  estimated_seconds?: number;   // 要在写入过的表上重建时：迁移期间这个租户暂停约多少秒，按草稿提交时的数据估算，确认时数据可能已经变多
  source_deletion_lost?: TableName[];   // @deprecated：不给，这份草稿给了常量 backfill 的表，写过它的来源也能删。较早的服务端可能给出：写过这些表的来源确认后不能再删；客户端收到了照实说
  sources_to_reextract?: number; // @later
}
```

改动码与类别、slot 策略里的自动生效类别（`auto_apply`）的对应（每种改动的完整规则在 data-model「改动分类与迁移手段」）：

| `change` | `class` | 属于哪个 `auto_apply` 类别 |
|---|---|---|
| `create_slot` | `create` | 总是直接生效 |
| `rename_slot` | `metadata` | — |
| `change_timezone` | `deterministic` | — |
| `add_table`（基础表与外部只读表） | `create` | `add_table` |
| `change_link_target`（改外部只读表的指向，或写 `link.refresh` 重新解析） | `metadata` | 原有字段全都保留、类型与单位不变，时间类型与时间字段也不变时：`add_table`；否则 —（要确认，不看策略） |
| `add_derived_table` | `create` | `add_derived_table` |
| `drop_table` | `metadata` | — |
| `rename_table`、`rename_field` | `metadata` | `rename_unused`（最近 30 天没有提交者以外的连接实例用过它时） |
| `change_description`（slot、表、字段的说明）、`change_aliases`、`change_labels` | `metadata` | `description` |
| `change_duplicate_keys` | `metadata` | `duplicate_keys` |
| `change_together` | `metadata` | — |
| `change_time_field` | `metadata` | 从未被写入的表上：`restructure_unused`；否则 — |
| `add_external_key`（写入过的表上：键字段须是同一份草稿新增的字段）、`drop_external_key` | `metadata` | 从未被写入的表上：`restructure_unused`；否则 — |
| `change_external_key` | `metadata` | 只在从未被写入的表上做：`restructure_unused` |
| `change_time_type`、`change_entity_key`、`change_granularity`、`change_table_kind`（`base` 改 `derived`） | `metadata` | 只在从未被写入的表上做：`restructure_unused` |
| `add_optional_field` | `metadata` | `add_optional_field` |
| `add_required_field` | `deterministic` | 从未被写入的表上：`restructure_unused`（仍须给常量形式的 `backfill`）；否则 — |
| `drop_field` | `metadata` | 从未被写入的表上：`restructure_unused`；否则 — |
| `loosen_constraint`（必填改可选、放宽 `min` / `max`、枚举加值、加大 `scale`） | `metadata` | `loosen_constraint` |
| `tighten_constraint`（可选改必填、收紧 `min` / `max`、删枚举值） | `deterministic` | 从未被写入的表上：`restructure_unused`；否则 — |
| `change_precision`（减小 `scale`、改 `rounding`） | `deterministic` | 从未被写入的表上：`restructure_unused`；否则 — |
| `change_unit`（同量纲） | `deterministic` | 从未被写入的表上：`restructure_unused`；否则 — |
| `change_dimension`、`change_type` | `deterministic` | 从未被写入的表上：`restructure_unused`；否则 — |
| `change_ref`（字段与 `ref` 互转、改 `ref` 的目标） | `metadata` | 只在这个字段所在的表从未被写入时做：`restructure_unused` |
| `change_rule`（含 `time_dependency`） | `deterministic` | — |

"—"表示一律要确认。一份草稿的 `outcome` 是 `applied`，当且仅当它的每一项改动都 `auto: true`（新建 slot 总是）：同一个改动码是否自动，依它所在的表而定。

- **"从未被写入"**：日志里没有任何一条以这张表（按表 ID）为目标的基础写入。写过、行已全部撤销，或内容已全部隐私删除，都不算；候选与待确认的写入也算写过。
- **`restructure_unused`** 的条件还要求这张表最近 30 天没有提交者以外的连接实例按名字读写过（与 `rename_unused` 的"没人在用"相同）；有人用过时这些改动要确认。归入它时没有值可丢、也没有值要转换：`class` 一律是 `metadata`（表里 `class` 一栏写的是写入过的表上的类别；`class` 记的是这次切换实际做了什么），`destructive` 为 `false`，`migrate` 不必给。新增必填字段与可选改必填仍须给常量形式的 `backfill`。
- 经 `restructure_unused` 生效的任何改动之后，带旧 `sv` 写这张表的写入一律报 `schema_incompatible`，`changed_fields` 给 `{field: "*", change: <改动码>}`。表被删之后，带删除之前的 `sv` 写它同样如此，`change` 是 `drop_table`。
- 来源键字段的 `change_type`、`tighten_constraint` 在写入过的表上不支持（`not_in_this_version`）：转换后的值可能相撞。

例（给 `expenses` 加一个可选字段；默认策略下 `add_optional_field` 自动生效）：

```json
{ "document": { "slot": "ledger", "base_version": 1, "tables": [{
    "name": "expenses", "id": "t1", "kind": "base", "description": "每笔支出一行",
    "time": { "type": "event", "field": "date" },
    "fields": [
      { "id": "f1", "name": "date", "type": "date", "required": true, "description": "支出当天（slot 时区的自然日）" },
      { "id": "f2", "name": "category", "type": "text", "required": true, "description": "类别" },
      { "id": "f3", "name": "amount", "type": "quantity", "unit": "CNY", "required": true, "min": 0, "description": "金额" },
      { "id": "f4", "name": "note", "type": "text", "description": "备注" },
      { "name": "payee", "type": "text", "description": "收款方" }
    ] }] } }
```
```json
{
  "draft": "d_2A7C…", "slot": "ledger", "slot_id": "sl_4KTZ…", "target_sv": 2,
  "document": { "slot": "ledger", "base_version": 1, "tables": [{ "name": "expenses", "id": "t1", "…": "…",
    "fields": [{ "id": "f1", "name": "date", "…": "…" }, { "id": "f5", "name": "payee", "type": "text", "description": "收款方" }] }] },
  "changes": [{ "target": { "table": "ledger.expenses", "field": "payee" }, "change": "add_optional_field", "class": "metadata",
    "compatible_with_old_writes": true, "destructive": false, "auto": true }],
  "impact": { "rows_affected": 0, "derived_changed": [] },
  "outcome": "applied",
  "migration": { "target_sv": 2, "state": "building" }
}
```

### 5.4 `delete`

```ts
interface DeleteParams extends WriteCommonParams {
  /** deletion_preview 返回的 dc_…。只执行，不预览。 */
  confirm: DeleteConfirm;
  /** 只对整个 slot 的删除：不留宽限期，确认之后紧接着照到期执行做。dc_ 绑定的是逐条删除时报 invalid_argument（param: "immediate"）。 */
  immediate?: true;
}

interface DeleteResult extends CommonResult {
  /** 删除 ID 与宽限期内的 deletion 事项是同一个对象。 */
  deletion: CancelLimit & {   // 重发的回执按那时的情形给 CancelLimit
    id: ItemId; item_ver: ItemVer; expires_at: Instant;
    cancel_with: { op: "resolve"; id: ItemId; decision: "cancel" };
  };
  seq: Seq;
  kind: "privacy" | "evidence" /* @later */;
  /** 从 totals 到 local_deferred：按确认时的状态重算的预览内容。预览里有的列表回执里都有，上限与 _total 同预览（rows 除外，见下）；
   *  rows 另带新 ver，now_awaiting 另带生成的事项。其余是回执另给的。 */
  totals: { sources: number; rows: number; derived: number };
  /** ver_unknown：只在重发得到的回执里，认不出当时的版本，或当时在不在（omitted：deleted_content）。没有 ver 也没有它，才是删除之后不存在。 */
  rows: Array<DeletionRowResult & { ver?: Ver; ver_unknown?: true }>;    // 仍存在的行 / 实体带新 ver。最多 200 条，另给 rows_total
  rows_total: number;
  now_effective: DeletionPreviewResult["now_effective"];
  /** 重发得到的回执里，这一项与 now_awaiting[] 的 impact 可能没有（omitted：deleted_content）：是没有给出，不是 0 或没有。 */
  now_effective_total: number;
  now_awaiting: Array<{ seq: Seq; target: TargetRef; item: { id: ItemId; item_ver: ItemVer }; impact: AwaitingImpact }>;
  now_awaiting_total: number;
  now_removes_others?: DeletionPreviewResult["now_removes_others"];
  now_removes_others_total?: number;
  now_shorter?: DeletionPreviewResult["now_shorter"];
  now_shorter_total?: number;
  now_overridden?: DeletionPreviewResult["now_overridden"];
  /** 同预览，另给每一段的终点：to 是这次确认，即本回执的 seq。删除执行之后，按 from（含）到 to（不含）之间的操作读，这一行不列出。 */
  history_erased?: Array<{ target: TargetRef; from: Seq; to: Seq; values_unchanged?: true }>;
  history_erased_total?: number;
  history_erased_tables?: DeletionPreviewResult["history_erased_tables"];
  superseded: DeletionPreviewResult["superseded"];
  superseded_total: number;
  group_keys_cleared?: DeletionPreviewResult["group_keys_cleared"];
  dangling_refs: DeletionPreviewResult["dangling_refs"];
  dangling_refs_total: number;
  not_deleted: DeletionPreviewResult["not_deleted"];
  orphaned_sources: DeletionPreviewResult["orphaned_sources"];
  orphaned_sources_total: number;
  premise_affected?: PremiseAffected;   // 删除让前提的值变了的依赖行：已带上 premise_changed（reason: deleted）
  local_deferred?: true;
  affected_artifacts?: DeletionPreviewResult["affected_artifacts"];
  derived: DerivedChange[];
  /** 首次回执：受影响的派生值改动条数。确认重发（replayed）：derived 为空，这里与 totals.derived 都是这次确认的派生写入条数（每个分区一条），
   *  有派生写入时 omitted 含 derived_values；口径与首次回执不同，同 WriteResult 的重放。 */
  derived_total: number;
  states: DeletionState[];
  /** 删除后仍保留的元数据。 */
  retained_metadata: Array<"event_headers" | "row_existence" | "actors_and_intents">;
  replayed?: true;
  /** 回执超出外化面的结果预算：删除已生效，不报错，截短并列明——rows（逐行结果的明细）、derived（派生值的后几条）、
   *  lists（其余各列表的后几条）、premise_affected（premise_affected.rows）。rows 截短时每行只留目标、result、absent_before 与新 ver（重发得到的回执只对实体有 absent_before）：删除 ID、操作号、目标、新 ver、生成的事项 ID 不截。
   *  replayed：按日志重建不出的——derived_values（派生值的改前改后值，见 derived_total）；逐行结果里的 reverted_to、gaps_closed（记作 rows）；now_effective（只给总数）、now_removes_others、now_shorter 连同它的总数、now_overridden、group_keys_cleared，与 history_erased 连同它的总数与逐表行数（记作 lists）；
   *    此后的删除拿走的内容（deleted_content：now_awaiting[] 的 impact、now_effective_total、rows[] 的 ver，见 04-contract 第 14 节）。 */
  omitted?: Array<"rows" | "derived" | "derived_values" | "lists" | "premise_affected" | "deleted_content">;
  reextract?: Array<{ target: TargetRef; fields: FieldName[]; job: JobId }>;   // @later
  cleared?: Array<{ target: TargetRef; fields: FieldName[] }>;                 // @later
}
```

例：

```json
{ "confirm": "dc_8ZqK1v…" }
```
```json
{
  "deletion": { "id": "pi_4K9M…", "item_ver": "iv_02d3…", "expires_at": "2026-11-12T09:12:30+08:00",
    "cancel_with": { "op": "resolve", "id": "pi_4K9M…", "decision": "cancel" } },
  "seq": 42, "kind": "privacy",
  "totals": { "sources": 1, "rows": 1, "derived": 1 },
  "rows": [{ "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" }, "result": "fields_reverted",
    "after": { "values": { "date": "2026-11-10", "category": "餐饮", "amount": { "value": "45", "unit": "CNY" } } },
    "reverted_to": { "amount": [{ "value": { "value": "45", "unit": "CNY" }, "from_seq": 21, "reason": "later_write_removed" }] },
    "basis": { "date": [21], "category": [21], "amount": [21] },
    "ver": "v42.0" }],
  "rows_total": 1,
  "now_effective": [], "now_effective_total": 0,
  "now_awaiting": [], "now_awaiting_total": 0,
  "superseded": [], "superseded_total": 0,
  "dangling_refs": [], "dangling_refs_total": 0,
  "not_deleted": [{ "kind": "schema_text" }, { "kind": "retained_metadata" }, { "kind": "connection_names" }, { "kind": "operation_labels" }],
  "orphaned_sources": [], "orphaned_sources_total": 0,
  "local_deferred": true,
  "derived": [{ "table": "ledger.monthly_total", "key": { "month": "2026-11-01" }, "field": "total",
    "before": { "value": "89", "unit": "CNY" }, "after": { "value": "80", "unit": "CNY" } }],
  "derived_total": 1,
  "states": [
    { "place": "store", "state": "logically_deleted", "since": "2026-11-11T09:12:30+08:00",
      "due": "2026-11-12T09:12:30+08:00", "deferred_to_next_start": true },
    { "place": "backups", "state": "retained", "since": "2026-11-11T09:12:30+08:00", "managed": false }
  ],
  "retained_metadata": ["event_headers", "row_existence", "actors_and_intents"]
}
```

整个 slot 的删除（`dc_` 绑定的是 `kind: "slot"` 的预览）只给用户会话，回执另成一种形状：

```ts
interface SlotDeleteResult extends CommonResult {
  /** 删除 ID 不是任何事项的 ID：整个 slot 的删除没有 deletion 事项。immediate 时没有撤回，不给 cancel_with。重放的回执按确认事件自己的 due_at 不晚于它自己的 ctx.now 认作 immediate。 */
  deletion: {
    id: ItemId; expires_at: Instant;
    cancel_with?: { op: "slots.cancel_deletion"; deletion: ItemId };
  };
  seq: Seq;
  kind: "slot";
  /** name 在这个 slot 已被执行之后不给（已随删除清空）：执行已完成的 immediate 回执，与执行之后按同一个 dc_ 重放的回执。执行推迟的 immediate 回执给它。 */
  slot: { slot_id: SlotId; name?: SlotName };
  /** 只在 immediate 时有：executed = 执行已完成；deferred = 已确认，稍后由到期执行完成（如删表等不到锁）。重放的回执给现在的执行状态。 */
  execution?: "executed" | "deferred";
  /** 从 totals 到 local_deferred：按确认时的状态重算的预览内容，上限同预览；items_closed 是已关闭的事项。
   *  重放的回执只给 items_closed、items_closed_total 与 local_deferred：其余日志里没有（omitted）。 */
  totals?: SlotDeletionPreviewResult["totals"];
  items_closed: SlotDeletionPreviewResult["items_closed"];
  items_closed_total: number;
  pending_deletions?: SlotDeletionPreviewResult["pending_deletions"];
  scoped_connections?: SlotDeletionPreviewResult["scoped_connections"];
  scoped_connections_total?: number;
  affected_artifacts?: SlotDeletionPreviewResult["affected_artifacts"];
  not_deleted?: SlotDeletionPreviewResult["not_deleted"];
  local_deferred?: true;
  /** 这次删除在每处的状态：重放的回执给现在的（撤回之后一处都没有）。 */
  states: DeletionState[];
  retained_metadata: Array<"event_headers" | "row_existence" | "actors_and_intents">;
  replayed?: true;
  /** 只在重放的回执里有：日志里没记的部分（04-contract 第 14 节「重放返回什么」）；scoped_connections 代表它与 scoped_connections_total。 */
  omitted?: Array<"totals" | "pending_deletions" | "scoped_connections" | "affected_artifacts" | "not_deleted">;
}
```

`delete` 的结果按 `kind` 取 `DeleteResult` 或 `SlotDeleteResult`。

---

## 6. 抽取作业（`@later`）

`extract_claim` 与 `extract_submit` 不进第一版。请求与结果的形状见 [`04-contract.md`](04-contract.md) 第 10 节里的 JSON；进入实现时在本文补类型。

---

## 7. 提醒与提示

```ts
/** 与本次调用的某个部分有关的结构化提醒。op = ops 的下标。 */
/** 兜底取得的 ver / sv 出自哪里，两者恰好一个：某次读取，或本连接实例某次写入回执（那次写入的操作号）。 */
type FallbackOrigin = { read: ReadId; from_write?: never } | { from_write: Seq; read?: never };

type Warning =
  | { code: "unit_converted"; op: number; field: FieldName; from: Quantity; to: Quantity }
  | { code: "rounded"; op: number; field: FieldName; from: string; to: string; scale: number }          // 小数位数超过字段的 scale，已按 rounding 舍入
  | { code: "timezone_assumed"; op?: number; field?: FieldName; param?: string; timezone: string; to?: Instant }   // 时刻没带时区，按 slot 时区；
                                                                                                     // 记录时间上的时刻（history、sources）给出取用的时刻 to，写入的值从回执读回
  | { code: "time_truncated"; op?: number; param: string; from: Instant; to: DateStr }               // 按日的表收到时刻，取了所在日
  | { code: "local_time_shifted" | "local_time_ambiguous"; op?: number; field?: FieldName; param?: string; from: string; to: string }   // 不带偏移的本地时刻被时钟跳过（取晚一个跳过长度的）或出现两次（取较早的）；
                                                                                                     // from 为调用方写的原文，to 为取到的值：字段值按读出时的写法，时间点为时刻，按日的表为日期
  | ({ code: "ver_fallback"; op: number; ver: Ver } & FallbackOrigin)
  | ({ code: "sv_fallback"; sv: Sv } & FallbackOrigin)
  | { code: "item_ver_fallback"; item_ver: ItemVer; read?: ReadId }
  | { code: "renamed"; op?: number; table?: TableName; from: string; to: string }                    // 用了旧名
  | { code: "multi_segment_unmapped"; op: number; fields: FieldName[] }                              // 多段证据没给字段映射
  | { code: "evidence_unreferenced"; evidence: number[] }                                             // 请求级证据段没被任何 op 引用：请求产生了事件时新段照存为源数据（source_ref 段不新增），但不是任何值的来源
  | { code: "overwrote_corroborated"; op: number; field: FieldName; valid: Interval; sources: SourceId[] }
  | { code: "pending_deletion_on_target"; op?: number; item: ItemId; expires_at?: Instant }          // 这个 op 写到了受一项待执行的删除影响的行：那项删除不能再撤回；每项删除一条，expires_at 是它的到期时刻
  | { code: "clock_behind_log"; behind_seconds: number }                                             // 入口时刻早于日志末端的记录时刻
  | ({ code: "premise_ver_fallback"; op: number; premise: number; ver: Ver } & FallbackOrigin)   // 前提没带 ver，用了最近一次读到的；premise = premises 的下标
  | { code: "premise_already_changed"; op: number; premise: number; since: Seq }                     // 声明时前提已经变了：这一行一写下就带 premise_changed
  | { code: "evidence_not_stored"; evidence: number[]; op_evidence?: Array<{ op: number; evidence: number[] }> }   // write：证据段没有存下——请求没有产生事件（全部 op 都是按来源键的 unchanged / skipped）时，请求级的段（evidence）与各 op 内联的段（op_evidence，按 op 下标与它的 evidence 下标）；产生了事件时，没进事件的按来源键 op 内联的段（evidence 为空）
  | { code: "external_key_skipped"; ops: number[] }                                                  // write：有按来源键的 op 被跳过（outcome: skipped）
  | { code: "external_key_resync"; rows: TargetRef[]; rows_total: number }                           // deletion_preview、delete、到期关闭的 deletion 事项详情：受影响的行有来源键，
                                                                                                     // 物理删除后 saveslot 不记得这个键，连接器再同步同一条记录时会作为新行重新出现。rows 最多 50 行
  | { code: "single_field_external_key"; table: TableName }                                          // schema_draft：来源键只有一个字段，多个来源系统写这张表时 ID 可能相撞
  | { code: "period_not_applied"; table: TableName }                                                // lookup：这张表没有发生时间字段或区间（无时间表、派生表），period 没用上
  | { code: "group_by_unavailable"; table: TableName; field?: FieldName }                             // lookup：这张表不能按时段分组（不是事件类表，或发生时间字段是 zoned_datetime、这一版没有 saveslot_date），只给了汇总
  | { code: "group_key_free_text"; table: TableName }                                                // schema_draft：派生表的分组键来自自由文本字段，删除时随分组一起清除
  | { code: "sql_rewritten"; from: string; to: string; line?: number }                               // sql：调用方写的一个表达式被读作另一种写法（11-restricted-sql「时间」），每个一条。
                                                                                                     // from 是调用方原文里的这个表达式（不是整条语句），to 是读成的写法（含算出的时刻与所用的时区），line 是原文行号
  | { code: "job_items_appended"; op: number; job: JobId }                                           // @later
  // Artifact 的保存（10 节；path 是 Spec 里的 JSON 指针）
  | { code: "query_empty"; path: string }                                                            // 某条查询试跑返回 0 行
  | { code: "scalar_missing"; path: string }                                                         // 标量绑定的值试跑为 null
  | { code: "query_unused"; path: string }                                                           // 某条查询没有被任何区块引用
  | { code: "derived_candidate"; path: string; table?: TableName }                                   // 查询里的聚合与已有派生表的规则相同，或在引用同一个 slot 的其他 Artifact 里重复出现
  | { code: "insight_literal_number"; path: string };                                                // insight 正文里 {{…}} 之外出现了数字

/** 与本次调用相关的提示，最多 3 条。每一种都只按调用方的可见范围计算：范围外的 slot 不出现在任何提示里。 */
type Notice =
  | { code: "pending_items"; slot: SlotName; count: number; oldest_opened_at: Instant }       // 本次调用涉及的 slot 里未决的事项：条数与最早一条的产生时刻。每个 slot 一条，count 为 0 的不给；
                                                                                                     // 按 oldest_opened_at 从早到晚、同一时刻按 slot 名取前 3 条。pending 自己的结果不带（它本身就在列事项）
  | { code: "schema_updated"; slot: SlotName; from: Sv; to: Sv; changed: string[] }                  // 本连接实例上次读到的 sv 落后。changed：from 之后到 to 之间每一次切换的改动目标，
                                                                                                     // 兼容的也算，写成「表」或「表.字段」，用现在的名字（被删的用删之前的名字）；slot 本身的改动
                                                                                                     // （改名、改时区）写成这个 slot 现在的名字。去重、按名字排序
  | { code: "migration_progress"; slot: SlotName; target_sv: Sv; done: number; total: number; item?: ItemId }  // @later：第一版不给；调用方从 draft_outdated（migrating）与 catalog、事项详情里的 migration 得知有迁移开着
  | { code: "deletion_overdue"; slot: SlotName; item: ItemId }                                       // 已到期的按来源的删除尚未物理删除（整 slot 删除见 slots.deletion_status 的 overdue）
  | { code: "job_failed"; slot: SlotName; job: JobId };                                              // @later
```

---

## 8. 管理类操作

除 `policy.get` 外只给用户会话；不进 MCP。

### 8.1 `connections.*`

```ts
type Scope = "saveslot.read" | "saveslot.write" | "saveslot.schema" | "saveslot.delete" | "saveslot.artifact";

interface ConnectionsIssueParams {
  /** 建议写成"设备 · Agent"。同一个租户里不重名，连接实例与成员合在一起比，重名报 invalid_argument（duplicate_name，param: "name"）；按存下的字符串逐码点比较，不折叠大小写；已吊销、已停用的名字仍然占用（历史里同一个名字只指一个主体）。 */
  name: string;
  /** 必须包含 saveslot.read。默认 ["saveslot.read", "saveslot.write", "saveslot.schema"]：能读写、能新建 slot，不能删除；`saveslot.delete` 与 `saveslot.artifact` 总要显式给。
   *  OAuth 授权请求没有请求 scope 时提供全部五个、都预选（04-contract 第 12 节）。 */
  scopes?: Scope[];
  /** slot 范围：slot 名或 slot_id 的数组。不给 = 全部（含以后新建的）。给了：每个都必须存在（否则 not_found / slot），不能是空数组（invalid_argument / empty_slots）。
   *  签发后可以由 connections.update 改。 */
  slots?: SlotName[];
}

interface Connection {
  id: ConnectionId; name: string; scopes: Scope[];
  slots?: Array<{ slot: SlotName; slot_id: SlotId }>;   // slot 范围；不给 = 全部。给了而为空数组 = 范围里的 slot 都已移除，或恢复备份补回的范围为空（09 §5.3），看不到任何 slot（不是全部）
  via: "token" | "oauth";        // 本地令牌 / 静态令牌，或一次 OAuth 授权
  client?: string;               // via: oauth 时的客户端标识
  member?: { id: string; label: UntrustedText };   // 签发它的成员；租户自己的用户签发的不给。只给有管理权限的人
  issued_via?: "recent_login";   // 工作台会话在人刚登录过时签发的，没有经过确认（13-web-viewer/08-reverification §2.1）；connections.list 给出，只有服务器模式有
  created_at: Instant;
  /** 最近一次使用：它最后追加进日志的那次操作的记录时刻与它最后一次读取记录的时刻，取较晚的；查询时得出，认证的路径上不写任何东西。
   *  只算写入与读取，不算失败的请求、MCP 的 tools/list 这类不读数据的调用。它追加的每次操作都算，不论事件类型，只有它吊销自己的那一次不算；为 Artifact 做的读取（求值与保存时的试运行，12-artifacts/03-evaluation）是读取记录，也算。saveslot connect 的自检（06-cli）不算：它发生在宿主使用这个连接实例之前。
   *  activity 不算，见 last_activity_at。本机模式只算已经落盘的读取记录：它可能落后最近一次读取至多一个落盘间隔（02-architecture「read_log 的持久性」）。
   *  只算还留着的读取记录：执行整个 slot 的删除会清掉这个 slot 的读取记录，导入之后读取记录从空开始，所以这个值可能变早或不再给出。没有这样的操作、也没有这样的读取记录时不给，这不等于从没用过。由 connections.list 给出，已吊销与已停用的也给（它们此前最后一次使用的时刻）。 */
  last_used_at?: Instant;
  last_activity_at?: Instant;    // 最近一次调用 activity 的时刻；没调用过时不给（data-model「读取记录」）
  /** 与 Actor.state 一致：已吊销（revoked）或因导入而停用（disabled）时给；有效时不给。 */
  state?: "revoked" | "disabled";
  revoked_at?: Instant;
}

interface ConnectionsIssueResult extends Connection {
  /** 只返回这一次；saveslot 只存它的哈希。 */
  token: string;
}

interface ConnectionsListParams { include_revoked?: boolean; limit?: number; cursor?: Cursor }   // include_revoked: true 时已吊销与已停用的都列出；默认都不列
interface ConnectionsListResult extends PageResult { connections: Connection[] }

/** 一次只改一项：name 或 slots。两项都给报 invalid_argument / mutually_exclusive，都不给报 invalid_argument / missing。 */
type ConnectionsUpdateParams =
  | { id: ConnectionId; name: string }   // 改名。已吊销、已停用的连接实例也能改名（不重名照查）；改成现在的名字时不记事件，返回当前结果
  | { id: ConnectionId; slots: SlotName[] | "all" };
    // 改 slot 范围："all" = 全部（含以后新建的）；数组的校验同 ConnectionsIssueParams.slots（存在且可见、去重、不能为空）。scope 不变。
    // 判定顺序：连接实例不存在 → not_found；已吊销、已停用 → invalid_argument / connection_inactive（param: "id"）；
    //   空数组 → invalid_argument / empty_slots；列表里有不存在或不可见的 slot → not_found / slot；
    //   与当前范围相同 → 不记事件，返回当前结果。
    // "相同"：先从存下的范围里去掉已移除的 slot，再与按 ID 升序去重之后的新列表比；两边都是全部也算相同。
    //   在删除宽限期内的 slot 仍在存下的范围里，虽然 connections.list 不列它：新列表里没有它就是去掉它，撤回删除后它也不回来。
    // 从这个连接实例的下一个请求起生效（04-contract 第 12 节）。
interface ConnectionsRevokeParams { id: ConnectionId }
type ConnectionsUpdateResult = Connection;
type ConnectionsRevokeResult = Connection;                             // state 是 revoked，revoked_at 已填；重复吊销返回同一结果
```

例：

```json
{ "name": "MacBook · Claude Code" }
```
```json
{ "id": "ci_01A…", "name": "MacBook · Claude Code", "scopes": ["saveslot.read", "saveslot.write"], "via": "token",
  "created_at": "2026-11-10T12:20:00+08:00", "token": "slt_…" }
```

```ts
// tenants.list（04-contract 第 17 节）
interface TenantsListResult {
  tenants: Array<{ tenant: string; own: boolean; name?: UntrustedText; user_name?: UntrustedText }>;   // own：是不是调用方自己的租户；user_name：调用方给自己填的名字（§1.6），只在自己的那一个给
}
// tenants.rename
interface TenantsRenameParams { name?: string | null; user_name?: string | null }   // 至少给一个；null 清掉；不给的不动
interface TenantsRenameResult { tenant: string; name?: UntrustedText; user_name?: UntrustedText }

// 邀请（architecture §9「邀请与确认」）：各种类的列出、发出与确认共有的部分，给出什么由种类另加
type InvitationId = string;   // in_ 加 16 位随机字符
interface InvitationBase {
  id: InvitationId;
  status: "waiting" | "accepted" | "stalled" | "expired" | "used" | "withdrawn";   // stalled：确认停在半途。列出时不列 used 与 withdrawn
  created_at: Instant; expires_at: Instant;
  account?: UntrustedText;      // 接受者当时的账户名：accepted、stalled 时给
  acceptance?: string;          // 同上；确认时原样带回。此刻不能确认的不给（例如 Artifact 此刻不能分享）
  code?: string;                // 同上；认人的短码，6 个字符，接受页上显示的是同一个
}
```

### 8.2 `policy.get` / `policy.set`

```ts
interface PolicyGetParams { slot: SlotName }

interface SlotPolicy {
  slot: SlotName;
  policy_version: number;        // 策略版本：每次变更加 1（与事件格式同名）
  /** 冲突期间的生效值规则。第一版只有 keep_current。 */
  effective_value_rule: "keep_current" | "by_rank" /* @later */;
  /** 来源级别的秩表。第一版只记不用。 */
  rank: { user_stated: number; agent_inferred: number; miss: number };
  /** 哪些 schema 改动不经确认直接生效，按 09 §5.4 列出的次序给出，不重复。默认策略八个全开；slot 的策略是日志里它当前的那份全文（建 slot 时写下，用户会话可用 policy.set 改），策略里没有 restructure_unused 的 slot，这一类改动要确认。 */
  auto_apply: Array<"add_table" | "add_derived_table" | "add_optional_field" | "description"
                    | "rename_unused" | "loosen_constraint" | "duplicate_keys" | "restructure_unused">;
  /** 连接实例撤回、撤销别的主体写下的值要不要用户会话放行（contract §6）。缺省 apply：与没有这个键相同，谁有 scope 谁就能确认。
   *  user_confirms：连接实例的撤回、撤销，以及效果相同的 take_candidate、take_previous、已标记事项的 revoke，会去掉别的主体写下、此刻仍然生效的值时，
   *  只有用户会话能放行。普通的 update / correct 改别人的值不在其中；连接实例自己的隐私删除也不在其中（要防就不给它 saveslot.delete）。 */
  undo_revoke_others: "apply" | "user_confirms";
  /** 额外算高影响的表 / 字段。@later */
  high_impact?: Array<{ table: TableName; fields?: FieldName[] }>;
  /** 按事项类型与处理方式整类限定只接受用户会话确认的处理：这一版只收 schema_change 事项的 confirm，管拿掉或改掉东西的那些（contract 第 6 节），用 policy.set 设。为空时不给。 */
  user_session_only?: [{ type: "schema_change"; decision: "confirm" }];
  set_by: Actor; set_at: Instant; seq: Seq;
}

/** 改 auto_apply 与 undo_revoke_others（contract §17 policy.set）：两个键都可选，至少给一个（都没给报 invalid_argument（missing））；
 *  给出的键是那个键改后的完整新值，不是增量；没给的照当前策略不变。其余策略键出现时报 not_in_this_version。 */
interface PolicySetParams {
  slot: SlotName;               // 只按名字
  auto_apply?: SlotPolicy["auto_apply"];
  undo_revoke_others?: SlotPolicy["undo_revoke_others"];
  user_session_only?: [] | [{ type: "schema_change"; decision: "confirm" }];
}
// 结果：SlotPolicy（改后的当前策略；与当前相同时就是当前策略）
```

### 8.3 `reads.list`

```ts
interface ReadsListParams extends PageParams {
  connection?: ConnectionId | string;   // ID 或名字
  /** slot：读到其中任何东西的读取，一次读几个 slot 的也算；0.7.0 之前没有限定 slot 的 pending、sources 列表没有记下覆盖了哪几个 slot，不含在内。
   *  table：读它的数据的读取，按它现在与以前用过的任何名字，后来删掉的表也认（contract 第 17 节）。 */
  slot?: SlotName; table?: TableName;
  of_task?: string;                     // 筛选：只列带这个任务标识的读取。HTTP 上是同名查询参数；不是 CommonParams.task
  since?: Instant; until?: Instant;    // [since, until)
  origin_artifact?: ArtifactId;         // 筛选：只列读取来源是这个 Artifact 的读取（10 节）
  /** 一次读回每个读取方各自最近的读取：其余筛选留下的读取里，每个连接实例各自最近的 per_connection 条，用户会话自己的读取也算一个读取方、
   *  同样最近的 per_connection 条；合在一起新的在前，同不带它时。取 1 到 50 的整数，超出报 invalid_argument（malformed，param: "per_connection"）。
   *  不翻页：与 cursor 或 limit 同时给报 invalid_argument（mutually_exclusive，param: "cursor" 或 "limit"）；结果不带 next_cursor，total 是给出的读取条数。
   *  读取方是租户登记过的主体：每个连接实例（已停用的也算）、用户会话，system 若有读取也算一个；不是任何主体的读取不在其中。
   *  一次最多给出 per_connection × 读取方个数 条读取，每条至多列 50 行。1 到 50 的整数在有这个参数的服务上从不报 malformed：
   *  这样的整数却报 invalid_argument（malformed，param: "per_connection"），说明服务早于这个参数。 */
  per_connection?: number;
}

interface ReadsListResult extends PageResult {
  /** 读取记录保留到哪一刻。 */
  covered_since: Instant;
  reads: Array<{
    read: ReadId; at: Instant; actor: Actor; task?: string;
    operation: "query" | "sql" | "history" | "sources" | "catalog" | "pending" | "deletion_preview";
    selfcheck?: true;            // 签发连接实例时的自检
    /** 只在这次读取落在一个 slot 上时给。 */
    slot?: SlotName; sv?: Sv; table?: TableName;
    /** 在这里与 rows、coarse 里都是：旁边那张表后来删掉了，给的是它最后的名字；这是它的 ID，因为别的表可能也用这个名字。 */
    dropped_table?: TableId;
    /** 读到的行与版本。只给版本，不给值。最多 50 条，另给总数。 */
    rows?: Array<{ target: TargetRef; seq: Seq; dropped_table?: TableId }>;
    rows_total?: number;
    /** 读到的行太多、改记成表级记录的表（data-model「读取记录」）：只有表与这次读取所见状态的位置，没有逐行的版本。 */
    coarse?: Array<{ table: TableName; pos: Seq; dropped_table?: TableId }>;
    valid?: { at?: BizTime; during?: [BizTime, BizTime | null] };   // 问的业务时间
    source?: SourceId;           // 读的是源数据原文
    /** 读外部只读表：从提供方取回的行数（表在 coarse 里，范围在 valid 里；没有行版本，也不记 target）。 */
    fetched_rows?: number;
    origin?: ReadOrigin;         // 读取来源：由服务端填写，调用方不能填（10.4）
  }>;
}
```

### 8.4 `log.verify` / `log.reconcile` / `export` / `import`

```ts
interface LogVerifyParams {
  covered?: boolean;             // true：`covered` 逐条列出时段，连同值
}

interface LogVerifyResult {
  events: number;
  chain: { intact: true } | { intact: false; broken_at: number /* 事件的 seq */ };
  checksum_mismatch: Array<{ seq: number; path: string }>;   // 内容块的位置；不含内容
  /** 拆出的索引列与事件头、target 块不符的事件；不算链断裂，照事件头与 target 块重算即可修复。只给位置。 */
  index_mismatch: Array<{ seq: number }>;
  removed: number;                                            // 已按删除移除的内容块数
  /** 恢复留下的 seq 空档；不算断裂。 */
  gaps: Array<{ after: number; before: number; restore: number /* 恢复事件的 seq */ }>;
  /** 0.5.0 之前执行的删除留在事项条目里的块（决定记录 residue-in-item-entries-from-carried-out-deletions.md），不算问题：
   *  owed：它抄的原件已被清掉，deletion 是清掉原件的那次删除；这一版分不出「该清但清不了」，一并报在这里，是之后清理的上限；
   *  inconsistent：日志里认不出，只报不清。只给位置，不含内容。服务器模式按租户给。 */
  left_in_entries?:     // 0.5.1 起给；更早的服务没有这一节
    | { failed: true }    // 算不出来；结果的其余部分照常
    | {
        owed: Array<{ seq: number; path: string; item: ItemId; deletion?: ItemId }>;
        inconsistent: Array<{ seq: number; path: string; item: ItemId }>;
      };
  /** 已执行的删除留下的值的副本：一个块里有某行某字段的、由写入给出的值，而这一行这个字段有写入被已执行的删除清掉了，行上还在的写入又没有一个陈述这个值。
   *  不算问题，但内容仍在日志里，会进入导出和备份。
   *  copy：carried 是从另一项搬运了值的写入；results、restated 是更早的删除或撤回事件的这两种块，以及 values.resettled 照抄了其中一块的 restated（09-event-format §5.14）；entries 是它们给出的事项条目。
   *  left：日志能认定的；untold：同上，但在这个副本与某个还在的写入之间，这个字段的类型、量纲、单位或精度变过，那个写入的值没法与它比。
   *  不计入：待执行的删除列着的块。proposed/<k> 条目可能也在 left_in_entries 里。只给位置，不含内容。服务器模式按租户给。 */
  left_values?:         // 0.7.0 起给；更早的服务没有这一节
    | { failed: true }    // 算不出来；结果的其余部分照常
    | {
        left: Array<{ seq: number; path: string; copy: "carried" | "results" | "restated" | "entries" }>;
        untold: Array<{ seq: number; path: string; copy: "carried" | "results" | "restated" | "entries" }>;
      };
  /** 更早版本执行的删除该清而没清的块（03-deletion「清掉旧版本漏下的」）。不算日志有问题，但内容还在日志里，会进入导出和备份；values.repair（8.12）清掉它们。
   *  kind：group_key 是派生表的分组键，原文；decision 是已决事项的 confirmation，summary 是已撤回的删除的 summary，这两种是哈希，内容短时能试出原文。deletion：漏下它的那项删除；summary 的是之后第一项执行了的删除。只给位置，不含内容。服务器模式按租户给。
   *  kept：留着不清的 summary，没有就不给。why：row_deletable，清掉后它开过事项的某一行就再也删不掉内容，那一行执行过删除后再运行 values.repair 就会清掉；untold，分不出它有没有算进已删的内容；算进了的，短的内容能逐个试出来，它也仍会进导出和备份；不会清，因为清错了找不回来。 */
  left_blocks?:         // 0.7.4 起给；更早的服务没有这一节
    | { failed: true }    // 算不出来；结果的其余部分照常
    | {
        left: Array<{ seq: number; path: string; kind: "group_key" | "decision" | "summary"; deletion: ItemId }>;
        kept?: Array<{ seq: number; path: string; why: "row_deletable" | "untold"; deletion: ItemId }>;
      };
  /** 旧版本留下的、读出来与日志给出的不一致的值；不算日志有问题。只给 ID 与名字，不给值。values.repair（8.12）给出值并修好它们。
   *  基础行：撤回过的删除碰过、而那次删除待执行期间有 schema 切换重建过它的表的行。派生分组：每张存下来的派生表按规则在当前基础数据上求值，逐组比；由错的基础行算出的分组与它一致，不列。 */
  values?:              // 0.7.0 起给；更早的服务没有这一节
    | { failed: true }    // 算不出来；结果的其余部分照常
    | {
        wrong: Array<{    // 至多 100 条
          slot: SlotName; table: TableName;
          row?: RowId; entity?: EntityId; partition?: string;   // 三者给一个；从没登记过的派生分组都不给
          fields?: FieldName[];   // 派生行整行多出或缺少时不给
          blocked?: "pending_deletion" | "not_convertible";     // values.repair 不修它（contract 第 17 节）
        }>;
        wrong_total: number;
        unchecked?: Array<{ slot: SlotName; table: TableName }>;   // 规则在现有数据上求值失败的、存下来的派生表；有才给
      };
  /** 只看状态类表：删除之后由冲突里选的值（take_candidate、take_previous）盖住了另一次写入的时段，按现在读到的给。那次删除的预览里列过（now_overridden）。
   *  单凭这一点不算有错：哪个值对由人判断。已撤回的删除不算，之后又写过的时段也不算。
   *  被盖住的写入在那次选择之前写下，仍在且仍生效，值不同。那次选择之后又有写入说过的日子不列。被选择盖住的撤销不列：预览里有。
   *  给出的日期都是仍在的写入说过的，绝不是只有被删内容说过的：时段可能因此比实际盖住的日子长，这时算不确定。 */
  covered?:             // 0.7.3 起给；更早的服务没有
    | { failed: true }    // 没能算出来；结果的其余部分照常
    | {
        certain: number;            // 其中确定的有几处（见下）
        total?: number;             // 连不确定的一起算；只在 covered: true 时给
        periods?: Array<{ // 只在 covered: true 时给，最多 100 条，确定的在前
          slot: SlotName; table: TableName; entity: EntityId; field: FieldName;
          sv: number; ver: string;        // slot 现在的 schema 版本与实体现在的 ver，供把值写回去
          valid: Interval;
          deletion: ItemId;
          now: Value | null;              // 那里现在读到的
          covered: { seq: number; at: Instant; value: Value | null };   // 被盖住的写入：操作号、时间与它的值
          /** true：整段时间里，删除之前读到的是被盖住的写入，删除之后随即读到那次选择。false：证明不了，例如删除已执行、库里没有被删的内容（导入之后），或只有一部分是这样。其中有些天，或全部，可能在删除之前就由那次选择给值。 */
          certain: boolean;
          converted_since?: true;         // 字段的类型、量纲、单位或精度在那次写入之后改过：值按写入时的样子给
        }>;
      };
}

interface LogReconcileResult {
  compared_to: number;           // 比较到的事件 seq
  /** 逻辑表：architecture §8 里标了"对拍：是"的全部表。mismatched 是至少有一处不一致的行数：状态类表按实体计；不给 row 的表也按行数计。 */
  tables: Array<{ name: string; rows: number; mismatched: number }>;
  /**
   * 不一致的位置：只给 ID，不回显值。每条是去重后的 (table, row, field, kind)，同一处只出一条；最多 100 条。
   * row 是不带内容的行标识，只由主键列组成，不从非键列拼：事件类与无时间表给行 ID；状态类表给实体 ID，
   * 不给生效区间起点；以表 ID 为键的表（counts）给表 ID；主键里含内容的表（external_keys、request_keys 一类）
   * 不给 row，只给 table 与 kind。
   */
  mismatches: Array<{ table: string; row?: string; field?: string; kind: "missing" | "extra" | "different" }>;
  /** 去重后的条数，截到 100 条之前计。它按位置计、mismatched 按行计，两者口径不同是有意的。 */
  mismatches_total: number;
  /** 写过事件、到日志末尾仍没有登记的用户与连接（09-event-format §5.3「经手人要登记过」），按事件数从多到少，最多 100 个；没有时不给。 */
  unregistered_actors?: Array<{ principal: string; events: number }>;
  unregistered_actors_total?: number;   // 一共有多少个；没有时不给
  /** 重放越过的派生表分组（09-event-format §5.7「`apply`」），按日志里的先后，每个一次，至多 100 个；只有 ID；没有时不给。switch 是可能留下这张派生表的那次 schema 切换的 seq，seq 是越过它时那次删除确认的 seq；reason 总是 cannot_tell：日志说不出这个分组是不是那次切换留下的。重放出来的数据里这个分组没有行，原来的数据里可能还有。values.repair 修好这张表。 */
  derived_groups_passed?: Array<{ table: string; partition: string; switch: number; seq: number; reason: "cannot_tell" }>;
  derived_groups_passed_total?: number;   // 一共有多少个；没有时不给
}

/** 导入到空租户。只给用户会话。输入是导出文件的字节流（一个文件，或按 after 续传切出的几段、按顺序接在一起），没有其他参数。 */
interface ImportResult {
  tenant_id: string; previous_tenant_id: string;
  events: number;                 // 导入的事件条数
  seq: number;                    // tenant.imported 的 seq
  restore_count: number;
  principals_disabled: number;
  slots: number;                  // 对调用方存在的 slot 数：被待执行的整个 slot 的删除冻结着的不数
  removed: number;                // 导入时已是"已移除"的内容块数
  pending_deletions: { executed: number; carried: number };   // 补了墓碑的；仍待执行的，含整个 slot 的删除
  exported_at: string;
  not_imported: Array<"read_log" | "credentials" | "external_files" | "artifacts">;   // artifacts：Artifact 在应用层存储里，不在导出里（04-contract 第 17 节）
  /** 写过事件、到日志末尾仍没有登记的用户与连接（09-event-format §5.3「经手人要登记过」），按事件数从多到少，最多 100 个；没有时不给。 */
  unregistered_actors?: Array<{ principal: string; events: number }>;
  unregistered_actors_total?: number;   // 一共有多少个；没有时不给
  /** 重放越过的派生表分组（09-event-format §5.7「`apply`」），按日志里的先后，每个一次，至多 100 个；只有 ID；没有时不给。switch 是可能留下这张派生表的那次 schema 切换的 seq，seq 是越过它时那次删除确认的 seq；reason 总是 cannot_tell：日志说不出这个分组是不是那次切换留下的。重放出来的数据里这个分组没有行，原来的数据里可能还有。values.repair 修好这张表。 */
  derived_groups_passed?: Array<{ table: string; partition: string; switch: number; seq: number; reason: "cannot_tell" }>;
  derived_groups_passed_total?: number;   // 一共有多少个；没有时不给
}

interface ExportParams {
  after_seq?: number;                  // 从某个事件之后续传
  include_pending_deletion?: boolean;  // 默认 false：宽限期内待删除的内容换成占位
}

/** NDJSON。第一行是清单，之后每行一条事件。清单与事件行的形状以事件格式规格（09-event-format.md 第 8 节）为准。 */
interface ExportHeader {
  saveslot_export: 1 | 2;              // 导出文件格式的版本：带 slot_deletions 的文件为 2
  tenant_id: string;
  event_format: number;                // 覆盖本文件每条事件的最低事件格式版本，含整个 slot 的删除的事件时至少为 4（09-event-format §1.7、§8）
  restore_count: number;
  after?: number;                      // 续传：本文件只含 seq 大于它的事件
  upto: number;                        // 本文件最后一条事件的 seq
  upto_hash: string;                   // 第 upto 条事件头的哈希，写法同 prev_hash
  events: number;                      // 本文件的事件条数
  exported_at: string;                 // UTC，毫秒精度（事件格式的时刻写法）
  pending_deletions: "placeholder" | "included";
  slot_deletions?: ExportSlotDeletion[]; // 只在有整个删除的 slot 时出现，按 confirmed 升序
}

interface ExportSlotDeletion {
  deletion: string;
  slot_id: string;
  state: "executed" | "pending";       // pending：本文件里写成了占位
  confirmed: number;                   // 其确认事件的 seq
  executed?: number;                   // 其墓碑的 seq；只在 state 为 executed 时
  covers_upto: number;                 // 确认事件的 target.upto
}
```

---

### 8.5 `log.end`

只给用户会话，没有参数。日志末端：最新一条事件的 `seq` 与记录时刻；`recorded_at` 与契约里其他记录时刻同一格式。`saveslot status` 用它对照本机时钟（architecture §8：本机时钟比日志末端早 5 分钟以上时提醒）。

```ts
/** 日志里一条事件都没有时为 null。 */
type LogEndResult = { seq: Seq; recorded_at: Instant } | null;
```

### 8.6 `slots.remove`

只给用户会话。移除一个空的 slot（[`04-contract.md`](04-contract.md) 第 17 节）。

```ts
interface SlotsRemoveParams {
  /** 只收 slot_id：名字可以重用，按名字的移除重发会删掉同名新建的 slot。给的是名字报 invalid_argument（param: "slot_id"）。 */
  slot_id: SlotId;
}

/** 移除时的样子；已移除的 slot 再移除一次返回同一结果（不记事件）。 */
interface SlotsRemoveResult {
  slot_id: SlotId;
  name: SlotName;     // 移除时的名字
  sv: Sv;             // 移除时的当前版本
  removed_at: Instant;
  /** 引用这个 slot 的 Artifact：它们保留，健康状态变为 source_removed（12-artifacts/04-lifecycle §3）。没有时不给。 */
  affected_artifacts?: Array<{ id: ArtifactId; title: UntrustedText }>;
}
```

例：

```json
{ "slot_id": "sl_4KTZ8M2Q9VHB3XCD" }
```
```json
{ "slot_id": "sl_4KTZ8M2Q9VHB3XCD", "name": "spare", "sv": 1, "removed_at": "2026-11-19T10:00:00Z" }
```

### 8.7 `channels.list` / `channels.tables`

有 `saveslot.read`、范围为全部 slot 的凭证可调用（[`04-contract.md`](04-contract.md) 第 17 节）。外部只读表的通道，都问提供方（02-architecture「外部只读表的提供方」）；只管理、不读数据。提供方给的文字都是 `UntrustedText`。

```ts
/** channels.list 不带参数。 */
interface ChannelsListParams {}

interface ChannelsListResult {
  channels: Array<{
    channel: string;               // 通道的 ID，channels.tables 用它
    name: UntrustedText;
    connected: boolean;
    last_sync?: Instant;           // 连上了：最近一次同步
    failing?: boolean;             // 连上了：最近一次同步失败
    connect_at?: UntrustedText;    // 没连上：去哪里连（用户在浏览器里打开）
    tables: TableName[];           // 它能给的表
  }>;
}

interface ChannelsTablesParams {
  channel: string;                 // 不存在报 not_found（channel）
}

interface ChannelsTablesResult {
  channel: string;
  tables: Array<{
    table: TableName;
    target: string;                // 加成外部只读表时 link.target 填它
    /** 现成的 link：草稿里这张表的 link 照抄它即可（{name, kind: "linked", description, link}）。 */
    link: { provider: string; target: string };
    fields: Array<{ name: FieldName; type: FieldType; description: UntrustedText; aliases?: UntrustedText[]; unit?: string; scale?: number; values?: string[] }>;
    time: { type: "event"; field: FieldName } | { type: "none" };
    structure_version: string;
    default_window_hours?: number;
    /** 本租户里已经指向它的外部只读表，在凭证可见的 slot 里；没有时为空数组。 */
    registered: Array<{
      slot: SlotName;
      table: TableName;
      structure_version: string;   // 登记时的结构版本
      newer?: true;                // 提供方的结构比登记时新：在草稿里给它的 link 写 "refresh": true 重新解析才用上
    }>;
  }>;
}
```

例：

```json
{ "channels": [{ "channel": "ch_watch", "name": "Watch", "connected": true, "last_sync": "2026-12-07T04:00:00Z", "tables": ["sleep"] }] }
```

### 8.8 `slots.cancel_deletion`

只给用户会话。撤回一次宽限期内的整个 slot 的删除（[`04-contract.md`](04-contract.md) 第 17 节；data-model「整个 slot 的删除」）。

```ts
interface SlotsCancelDeletionParams {
  /** 删除 ID：delete 回执的 deletion.id，或新建同名 slot 时 name_pending_deletion 附的 deletion。按删除 ID，不按 slot：
   *  同一个 slot 撤回之后可能又被确认删除一次，按 slot 的撤回重发会撤掉后来那一次。 */
  deletion: ItemId;
}

/** 撤回之后的样子；已撤回的再撤回一次返回同一结果（不记事件）；日志里没有这次撤回时报 item_closed（cancelled）。 */
interface SlotsCancelDeletionResult {
  deletion: ItemId;
  seq: Seq;                     // 撤回事件的操作号
  /** slot 现在的名字：再撤回一次返回第一次的结果，其中名字是 slot 现在的名字。这个 slot 之后已被执行（撤回之后又一次确认并执行）时不给，重发得到的结果同样不给。 */
  slot: { slot_id: SlotId; name?: SlotName };
  /** 恢复为未决的事项（确认时关闭的那些）。最多 50 条，另给总数。 */
  items_restored: Array<{ item: ItemId; type: ItemType }>;
  items_restored_total: number;
  cancelled_at: Instant;
}
```

例：

```json
{ "deletion": "pi_8VQ3…" }
```
```json
{ "deletion": "pi_8VQ3…", "seq": 1290, "slot": { "slot_id": "sl_4KTZ8M2Q9VHB3XCD", "name": "ledger" },
  "items_restored": [{ "item": "pi_7Q2W…", "type": "conflict" }], "items_restored_total": 1,
  "cancelled_at": "2026-12-02T08:00:00+08:00" }
```

### 8.9 `slots.deletion_status`

只给用户会话，不进 MCP。连接实例得到与 ID 不存在时相同的 `not_found`（`item`），不论 ID 是什么；HTTP 上先按 ID 查出种类，再按种类核对凭证。按删除 ID 查询一次整个 slot 的删除（[`04-contract.md`](04-contract.md) 第 17 节）；执行之后、撤回之后照样查得到。HTTP 上与逐条删除的状态共用 `GET /v1/deletions/{id}`，按种类分派，所以结果带 `kind: "slot"`。

```ts
interface SlotsDeletionStatusParams {
  deletion: ItemId;             // 同 SlotsCancelDeletionParams
}

interface SlotsDeletionStatusResult {
  kind: "slot";
  deletion: ItemId;
  slot_id: SlotId;
  /** 只在执行之前给：执行之后 slot 的名字已随删除清空。 */
  name?: SlotName;
  state: "pending" | "cancelled" | "executed";
  /** 日志里没有这次确认时不给：只有已撤回的删除、恢复过较早的备份之后才会这样（04-contract 第 17 节）。 */
  confirmed_at?: Instant;
  expires_at: Instant;          // 立即删除的是确认的时刻
  cancelled_at?: Instant;       // cancelled 时，且日志里有这次撤回
  executed_at?: Instant;        // executed 时：墓碑的记录时刻
  /** 已到期而还没执行（如删表一直等不到锁）。 */
  overdue?: true;
  /** 每处的状态与时间，形状同 delete 回执。 */
  states: DeletionState[];
}
```

例：

```json
{ "deletion": "pi_8VQ3…" }
```
```json
{ "kind": "slot", "deletion": "pi_8VQ3…", "slot_id": "sl_4KTZ8M2Q9VHB3XCD", "state": "executed",
  "confirmed_at": "2026-12-01T10:00:00+08:00", "expires_at": "2026-12-08T10:00:00+08:00",
  "executed_at": "2026-12-08T10:00:04+08:00",
  "states": [
    { "place": "store", "state": "physically_deleted", "since": "2026-12-08T10:00:04+08:00" },
    { "place": "backups", "state": "retained", "since": "2026-12-01T10:00:00+08:00", "managed": false }
  ] }
```

### 8.10 `slots.list_deletions`

只给用户会话，不进 MCP；连接实例调用报 `insufficient_scope`。列出这个租户的整个 slot 的删除（[`04-contract.md`](04-contract.md) 第 17 节），含用户没拿到回执的。

```ts
interface SlotsListDeletionsParams {
  kind: "slot";   // 必填；这一版只收 slot（逐条删除是事项，由 pending 列出），HTTP 的 GET /v1/deletions?kind=slot
  state?: "pending" | "cancelled" | "executed";   // 不给 = 全部
  limit?: number;
  cursor?: Cursor;
}

interface SlotsListDeletionsResult extends PageResult {
  /** 按确认的先后倒序；没有 confirmed_at 的排在最后，按删除 ID 排。 */
  deletions: Array<{
    deletion: ItemId;
    slot_id: SlotId;
    /** 这个 slot 还在时给（待执行，或已撤回而之后没被执行）；执行之后不给。 */
    name?: SlotName;
    state: "pending" | "cancelled" | "executed";
    confirmed_at?: Instant;     // 同 SlotsDeletionStatusResult，cancelled_at 也是
    expires_at: Instant;
    cancelled_at?: Instant;
    executed_at?: Instant;
    overdue?: true;
  }>;
}
```

例：

```json
{ "kind": "slot", "state": "pending" }
```
```json
{ "total": 1, "deletions": [{ "deletion": "pi_8VQ3…", "slot_id": "sl_4KTZ8M2Q9VHB3XCD", "name": "ledger", "state": "pending",
  "confirmed_at": "2026-12-01T10:00:00+08:00", "expires_at": "2026-12-08T10:00:00+08:00" }] }
```

### 8.11 `deletions.overdue`

只给用户会话，不进 MCP；连接实例调用报 `insufficient_scope`。逾期未物理删除的删除，两种都算（[`04-contract.md`](04-contract.md) 第 17 节）。不带参数，HTTP `GET /v1/deletions/overdue`；不记读取记录。

```ts
interface DeletionsOverdueResult {
  /** 过了到期时间仍待执行的，到期早的在前；没有时是空数组。不给 slot 名。 */
  deletions: Array<{
    kind: "privacy" | "slot";
    deletion: ItemId;
    /** 到期时间：隐私删除是宽限期的结束，整个 slot 的删除是 `expires_at`。 */
    due_at: Instant;
  }>;
}
```

例：

```json
{ "deletions": [{ "kind": "slot", "deletion": "pi_5M2K…", "due_at": "2026-12-08T10:00:00+08:00" }] }
```

### 8.12 `values.repair`

只给用户会话，不进 MCP；连接实例调用报 `insufficient_scope`。给出读出来与日志给出的不一致的值，以及更早版本的删除漏下的块，确认后修好、清掉（[`04-contract.md`](04-contract.md) 第 17 节）。HTTP `POST /v1/values/repair`；不记读取记录。

```ts
interface ValuesRepairParams {
  left?: boolean;               // 也列出并清掉更早版本的删除漏下的块；0.7.4 起收
  confirm?: string;             // 随清单给出的那个；不给：只返回清单，什么都不写
}
interface ValuesRepairResult {
  wrong: Array<{                // 全部列出；带 confirm 时是修好之前的样子
    slot: SlotName; table: TableName;
    row?: RowId; entity?: EntityId;
    partition?: string;         // 登记过的派生分组
    group?: Values;             // 派生分组：它的键；整体聚合为空
    whole?: "extra" | "missing";   // 派生行不该有，或缺了
    fields?: FieldName[];       // 行或实体：要修的字段；不在 values 里的，现在读得对，按以前的时刻读才错；在 values 里而不在这里的，本来没有错：必填字段改为可选之后，这一行修好时它才显出来
    values: Array<{
      field: FieldName;
      valid?: { from: string | null; to: string | null };   // 状态类表：哪一段，null 是不设端点
      before: unknown; after: unknown;                       // null：没有值
    }>;                         // blocked 时为空
    blocked?: "pending_deletion" | "not_convertible" | "rule_failed";   // 只列出，不修（contract 第 17 节）
    rule_of?: TableName;        // rule_failed：修好它之后，规则在数据上求值失败的那张派生表
  }>;
  unchecked?: Array<{ slot: SlotName; table: TableName; reason?: "took_too_long" }>;   // 自身的值没能检查的、存下来的派生表：规则在数据上求值失败，且原因不是这里要修的行；took_too_long：行改对之后的结果算得太久，没有先给出，修好各行时再算
  left?: Array<{ slot: SlotName; seq: Seq; path: string; kind: "group_key" | "decision" | "summary"; deletion: ItemId }>;   // 更早版本的删除漏下的块，同 log.verify 的 left_blocks；要了 left 且有时才给
  confirm?: string;             // 不带 confirm、且有可修或可清的时给
  repaired?: Array<{ slot: SlotName; op: Seq }>;            // 带 confirm：各 slot 的那次操作
  cleared?: Array<{ slot: SlotName; deletion: ItemId; op: Seq }>;   // 带 confirm、且清了漏下的块：为哪项删除补的，那次执行的操作号
}
```

例：

```json
{ "wrong": [{ "slot": "pantry", "table": "stock", "row": "r_01JC8Z…", "fields": ["amount"], "values": [{ "field": "amount", "before": { "value": "5", "unit": "g" }, "after": { "value": "5000", "unit": "g" } }] }], "confirm": "vr_5f0c…" }
```

## 9. 错误

```ts
interface ErrorEnvelope { error: ErrorObject }

interface ErrorObject {
  code: ErrorCode;
  /** 一句给人看的说明。是不可信文本（05-surfaces 第 5 节）：可能带出调用方传入的内容；程序按 code 与 reason 判断，不解析它。 */
  message?: string;
  /** 细分原因。取值见下表。 */
  reason?: string;
  /** 出问题的参数：JSON 指针式的路径，如 "ops/0/valid_to"。 */
  param?: string;
  /** 校验类错误的逐条明细。判定时才发现的（`required_in_gap`）只列第一个被拒的 op：后面的 op 不再判定；
   *  这个 op 内每个字段、每一段各一条。 */
  details?: ValidationDetail[];
  /** 多久后可以重试，秒。 */
  retry_after?: number;
  /** 其余附带字段见下表。 */
  [extra: string]: unknown;
}

interface ValidationDetail {
  op?: number;                   // ops 的下标
  table?: TableName; field?: FieldName;
  path?: string;                 // schema 文档里的位置："tables/0/fields/2"、"tables/1/rule/sql"；写入里不是 op 自己的值时，它在请求里的位置（前提的键："ops/0/premises/1/entity_key/category"，此时 table 是那条前提的表）
  code: ValidationDetailCode;
  line?: number;                 // 规则 SQL 的行
  valid?: Interval;              // required_in_gap：缺字段的那段区间
  revoked_by?: Seq;              // 决定引起的 required_in_gap：造成这段没有值的、当前生效的那次撤销，只给编号；不是撤销造成的不给，这个调用方现在撤回它不能直接生效的也不给（会被拒，或要等确认：undo_revoke_others 下撤回别的主体做的撤销要等用户确认）。不同撤销造成的区间逐段分开列
  // table：写入的明细都给（这个 op 的表），写法同回执的 slot.table
  allowed_units?: string[]; allowed_values?: string[]; min?: string; max?: string;
  example?: Value;               // type_mismatch：这个字段类型的一个合法取值，照 ops 的 set 里的写法。与这次给的值无关；针对这次的值算出的改法是 suggestion，两者可以同时出现
  rows?: number; samples?: TargetRef[];   // backfill_required：违反的行数与样例（至多 5 个，只给位置不给值；状态类表按实体计）
  referenced_by?: string[];      // still_referenced：依赖方。草稿里列出了它时是它在文档里的位置（同 path 的写法）；没列出时是名字（表.字段，派生表给表名）
  reason?: "not_required"        // 只用于 key_not_applicable 落在事件类表的 time.field 上：它指的字段不是必填
    | "count" | "length" | "empty" | "control"
    | "surrounding_space" | "repeat" | "name"    // alias_invalid：违反的是哪一条。count 超过 8 个、length 超过 64 个字符（两者都带 max）、empty 规范化后为空、control 含换行（含 U+2028、U+2029）或控制字符、surrounding_space 首尾是空白、repeat 与同一对象里排在前面的别名重复、name 与同一作用域里仍可解析的名字相同；一项同时违反几条时按这个顺序取第一条
    | "tag" | "tag_repeat";        // 也用于 label_invalid（07「展示名」），按这个顺序取第一条：count 超过 4 种语言（带 max）、tag 不合形式、tag_repeat 规范大小写后标签重复，再看值的 length 超过 40 个码点（带 max）、empty（也指没有一项的空对象）、control、surrounding_space；repeat：在作用域里按读者语言挑出来与另一个相同
  /** rule_sql_rejected、nondeterministic_function、unit_inference_failed、migrate_failed、rule_eval_failed：细分原因，与 sql_rejected 的 reason 同一套取值。 */
  sql_reason?: "syntax" | "not_select" | "function" | "node" | "system_time" | "unknown_name" | "type" | "limit" | "runtime"
    | "timeout";                   // 只用于 Artifact 的 query_failed：试跑时这条查询超时
  sql_message?: UntrustedText;     // 只用于 Artifact 的 query_failed，超时与内部错误不给：`sql` 拒绝同一条 SQL 时说的话；可能引用 SQL 里的名字，按不可信内容呈现
  columns?: Array<{ name: string; type: FieldType | "unknown"; unit?: string }>;   // Artifact 的 binding_*：查询实际有的列
  provider_reason?: UntrustedText; // 只用于 link_refused：提供方给的原因，外部文字，按不可信内容呈现；至多 512 个码点
  provider_reason_truncated?: true; // link_refused：提供方给的原因更长，已截断
  providers?: string[];          // 只用于 link_provider_unknown：部署配了的提供方的名字，按码点排序；部署自己的配置，不是外部文字
  suggestion?: string;           // 机器可用的改法：如替换后的 SQL 片段；写入时 zoned_datetime 写成对象 {instant, zone?} 的 type_mismatch，给出应写的字符串（2026-11-12T09:30:00+08:00[Asia/Shanghai]，没写 zone 用 slot 的时区）
}

type ErrorCode =
  // 领域错误（contract-core）
  | "invalid_argument" | "unknown_table" | "unknown_field" | "not_found" | "revoked"
  | "derived_readonly" | "validation_failed" | "read_first" | "schema_incompatible"
  | "too_large" | "sql_rejected" | "sql_timeout" | "draft_outdated" | "field_unmatched"
  | "confirmation_mismatch" | "item_closed" | "preview_outdated" | "partially_shown"
  | "referenced" | "lease_expired"                         // @later
  // 外层错误（contract）
  | "unauthenticated" | "insufficient_scope" | "rate_limited" | "handle_expired"
  | "not_in_this_version" | "unavailable" | "internal"
  | "import_rejected"                                      // 管理类操作 import
  | "action_refused"                                      // 操作区块（12-artifacts/05-actions §3），只在 /web 上
  | "artifact_outdated"                                   // Artifact 操作（10 节）：base_rev 不是当前修订
  | "reverification_required";                            // 网页会话或工作台会话发起要确认的操作（13-web-viewer/08-reverification）

type ValidationDetailCode =
  // 写入
  | "type_mismatch" | "unit_missing" | "unit_unknown" | "unit_dimension" | "out_of_range"
  | "enum_value" | "required_missing" | "required_in_gap" | "ref_not_found" | "ref_wrong_table"
  | "malformed"                     // 十进制原文不符合 JSON 数字语法（04-contract 第 1 节「值的编码」）
  | "binary_payload"                // text 字段的值或证据段（path 指到它）是 base64 编码的文件（04-contract 第 1 节、第 3 节）
  | "empty_row"                     // 事件类表或无时间表上的 insert 没有给任何字段非空的值：清空不能单独撑起一行，这一行不会存在（带 op 与 table）
  // schema 编译
  | "reserved_name" | "duplicate_name" | "description_missing" | "unknown_type"
  | "entity_key_not_required" | "cross_slot_ref"
  | "rule_sql_rejected" | "nondeterministic_function" | "unit_inference_failed"
  | "backfill_required" | "untrusted_marker"
  | "migrate_failed"                // schema 编译：migrate 试跑失败；write：迁移进行中带旧 sv 的写入对新版求值转换表达式失败（path 指到 ops/<i>/set/<字段>），按新版本重读再写
  | "backfill_const_required"       // 新增必填字段、或把可选改成必填：一律必须给常量形式的 backfill（不看表里有没有行）
  | "backfill_both_forms"           // backfill 的常量形式与表达式形式同时给了
  | "still_referenced"              // 要删的表或字段仍被依赖（ref、规则、entity_key、external_key、time.field、duplicate_keys、together）
  | "name_renamed_away"             // 新增的表或字段用了同一份草稿里另一项改掉的旧名：它指旧的那个还是新的，不猜
  | "external_key_table_kind"       // external_key 声明在状态类表或派生表上
  | "external_key_field_type"       // 来源键字段的类型不是 text、enum、integer
  | "external_key_existing_field"   // 写入过的表上加来源键，键字段不是同一份草稿新增的字段
  | "external_key_in_together"      // 来源键字段出现在 together 里
  | "rule_eval_failed"              // 写入触发的派生刷新求值出错（如 64 位整数溢出）：整个写入被拒，不产生事件
  | "label_invalid"                 // 展示名不合 07「展示名」的规则；reason 指出是哪一条
  | "alias_invalid"                 // 别名超过 8 个或 64 个字符、规范化后为空、含换行或控制字符、首尾是空白、同一对象内重复、与同一作用域里仍可解析的名字相同；reason 指出是哪一条
  | "unknown_reference"             // 文档里按名字指向的字段或表不存在（time.field、entity_key、external_key、together、duplicate_keys、ref.table）
  | "key_not_applicable"            // 键或它的取值用在不适用的类型或表上（如 min 写在 text 字段上、entity_key 写在非状态类表上、ref.target 与目标表的时间类型不符）
  | "out_of_bounds"                 // 取值越界：min 大于 max、超出类型的范围、scale 不在 0–12、个数或长度超限
  | "duplicate_entry"               // 同一个列表里重复的项：枚举值重复、键列表里同一字段出现两次、一个字段进了两个 together 组
  | "timezone_unknown"              // slot 的时区未知：没写 timezone，或不是认得的时区名
  // 外部只读表（02-architecture「外部只读表的提供方」；data-model「外部只读表的改动」）
  | "link_target_not_found"         // link.target 不存在，或不属于这个租户（path 指到 tables/<i>/link/target）；读时已经没有了报 invalid_argument linked_target_not_found
  | "link_refused"                  // 提供方自己对提交方的规则拒绝了这个指向；provider_reason 是提供方给的原因
  | "link_provider_unknown"         // link.provider 写的名字部署没有配置，而部署配了别的提供方（path 指到 tables/<i>/link/provider）；providers 列出配了的名字。一个都没配、或已登记的表的提供方不再配置，报 unavailable linked_not_configured
  | "linked_structure"              // 外部只读表上不能改的：改 time、fields（含字段的说明与别名），或写 external_key、entity_key、duplicate_keys、together、ref
  // Artifact 的保存（10 节；path 是 Spec 里的 JSON 指针。另用上面的 malformed、out_of_bounds、duplicate_name、unknown_reference、untrusted_marker）
  | "unknown_key"                   // Spec 里有未知的键
  | "spec_version"                  // 不认识的 spec_version
  | "unknown_block_type"            // 不认识的区块类型
  | "args_mismatch"                 // 查询的 $n 个数与 args 不同
  | "query_failed"                  // 试跑时受限 SQL 拒绝或执行出错；带 sql_reason、line、sql_message、suggestion
  | "binding_column_missing"        // 区块绑定的列不在查询结果里；带 columns
  | "binding_type_mismatch"         // 列的类型或单位不合这个绑定；带 columns
  | "binding_shape"                 // 查询的形状不合这个区块（如标量绑定的试跑返回了多行）
  | "action_invalid"                // 操作区块的表、字段或取值不合要求；reason 见 12-artifacts/05-actions §1、§6
  | "missing_query"                 // 区块要数据而没写 query（如 hero 给了 value）
  | "template_query_not_based_on"   // insight 正文的 {{查询.列}} 引用了不在 based_on 里的查询
  | "trial_budget_exceeded"         // 试跑时整次求值的时间预算用完，有查询没执行到
  | "patch_test_failed"             // JSON Patch 的一项 test 不成立；path 是 "/patch/<n>"
  | "patch_path_missing";           // JSON Patch 的一项的路径在 Spec 里不存在；path 是 "/patch/<n>"
```

每个错误码的附带字段：

| `code` | `reason` | 其余附带字段 |
|---|---|---|
| `invalid_argument` | `missing` / `malformed`（含给出的 `valid_to` 不晚于区间的起点：起点没给、按"现在"算时也是）/ `ambiguous_table` / `mode_mismatch` / `mutually_exclusive` / `not_this_target` / `content_deleted` / `undo_target`（`undo` 的目标是插入或首次创建、从没生效过的候选或待确认写入、schema 切换或 `values.repair` 的操作号，或没有可撤回的改动：只做了同值佐证、全是无操作等，见 data-model「第 n 次写入是什么」；改动都在后来被删掉的字段上时附 `dropped_fields`；撤回、确认一次撤回或 `take_previous` 会让必填字段没有值时附 `empty_fields`）/ `event_table_valid_at` / `no_value_now`（状态类表上不带区间的纠错，"现在"那一点该字段无值）/ `no_time_table` / `not_state_table` / `state_table`（写入：状态类表上给了 `row`）/ `granularity` / `key_field_changed` / `entity_key_shared`（给出的 `entity_key` 有两个以上有值的实体持有：按 ID 指明其中一个） / `insert_with_entity_key` / `candidate_required` / `derived_table`（`history` 的 `changes` 以派生表为目标；`query` 在派生表上给了 `valid_at` / `valid_during`）/ `linked_table`（这个操作对外部只读表不适用：写入、撤销、`undo` 的目标是外部只读表；`history` 以它为目标，它没有历史；附 `table`）/ `linked_structure_changed`（读外部只读表时提供方已给不了登记时的结构版本：附 `table`、`registered_version`、`current_version`，在草稿里给它的 `link` 写 `"refresh": true` 重新解析；不可重试）/ `linked_target_not_found`（读外部只读表时提供方那边已经没有它的 `target`：附 `table`；不可重试：重新连上通道、`change_link_target` 改指向或删掉这张表）/ `pending_deletion_source` / `pending_deletion_target`（宽限期内对受删除影响的行 / 实体解决事项或 `undo`；旧版本确认、仍待执行的删除留下的行与本版本重放的不一样时，写这一行或做碰到它的删除也报它；或确认一份切换会让待执行的删除不能再撤回的草稿，`param` 为 `decision`，不带 `target`；附 `target: TargetRef`、`deletions: ItemId[]`（按操作号排序）、`expires_at: Instant`（其中最晚的到期时刻））/ `cross_slot`（预览的源数据跨 slot；前提指向别的 slot 里可见的表；写入的各 op 落在不同的 slot；证据的 `source_ref` 指向别的 slot 里可见的源数据。靠 `param` 区分是哪一种）/ `idempotency_key_reuse` / `index_out_of_range` / `empty_mapping` / `operator_type` / `missing_read_scope` / `empty_slots`（签发或改范围时 `slots` 是空数组）/ `connection_inactive`（`connections.update` 改范围：连接实例已吊销或已停用）/ `slot_not_empty`（`slots.remove`：slot 名下有记录，或有未结的结构变更事项）/ `migration_in_progress`（`delete`：整个 slot 的删除，这个 slot 里有进行中的迁移）/ `name_pending_deletion`（新建 slot，或 `rename_slot` 的草稿在提交或确认时：同名的 slot 在整个 slot 的删除的宽限期内；只对用户会话这样答，附 `deletion` 与 `expires_at`，宽限期已过、删除尚未执行时也一样；在请求键之后、编译文档之前判，所以先于 `duplicate_name` 与 `out_of_bounds`；确认时 `param` 为 `decision` 而不是 `id`：被拒的是这个决定，同一事项的 `reject` 照样可以）/ `duplicate_name`（`connections.issue`、`update`：连接实例重名；写入：同一请求里两个 op 的临时名 `as` 相同）/ `tenant_not_empty`（导入的目标租户不是空的）/ `too_many_artifacts`（`artifact.create`：租户已有 200 个 Artifact）/ `too_many_shares`、`own_email`、`no_verified_email`、`verified_email_expired`、`already_public`、`share_unavailable`、`share_linked_table`（分享 Artifact，12-artifacts/06-sharing、07-public-links；最后一个另带 `tables`：`Array<{ name, via? }>`，外部只读表的名字，与经哪张派生表读到） / `actions_need_agent`（网页会话的 `artifact.update` / `restore` 新增或改动了操作区块）/ `queries_need_agent`（网页会话的 `artifact.update` / `restore` 改动了查询部分，04-contract §18）/ `unknown_block_type`（`artifact.catalog`：不认识的 `block_type`）/ 按来源键写入：`insert_with_external_key` / `no_external_key` / `duplicate_external_key` / `external_key_in_use` / `external_key_not_transferable` / `external_key_transferred` / `premises_with_external_key` / 写入的前提：`premise_self` / `premises_with_revert` / `premises_with_revoke` / `premise_historical_ver` / `premise_duplicate_target`（同一个 op 的两条前提解析到同一个目标） / `premise_target_pending`（前提指向本请求新建的行，而那次新建在本请求结束时没有生效；附 `as?` 与 `op`） / `no_change`（`schema_draft`：草稿与 slot 的当前版本相比没有改动） / `invitation_withdrawn` / `invitation_used` / `invitation_expired` / `invitation_not_accepted` / `invitee_unavailable` / `invitee_is_owner` / `already_has_access` / `invitation_unfinished`（确认邀请，architecture §9「邀请与确认」） | `param`；`candidates?: string[]`（`ambiguous_table` 的候选表名）；`candidate_required` 时 `candidate_choices: Array<{ index: number; seq: Seq; actor: Actor }>`（事项的各候选：下标、所在写入、写入者）；`example?: object`（该模式或该参数完整的正确示例）；`allowed_values?: string[]`（参数是有限的几个取值时：第一版收的取值）；`duplicate_external_key` 时 `ops: number[]`（同键的两个 op 的下标）；`premise_duplicate_target` 时 `premises: number[]`（指向同一目标的两条前提的下标）；`external_key_in_use` 时 `deletions?: ItemId[]`（键被冻结：冻结它的全部删除）或 `holder?: RowId`（占着它的未撤销的行）；`external_key_not_transferable`、`external_key_transferred` 时 `holder: RowId`（占着或现在持有这个键的行）；`entity_key_shared` 时 `entities: EntityId[]`（其中有值的，按 ID 升序）；`slot_not_empty` 只因未结的结构变更事项时 `cause: "open_schema_change"` 与 `item: ItemId`（先处理哪个事项）；`name_pending_deletion` 时 `deletion: ItemId`、`expires_at: Instant`；`invitation_unfinished` 时 `invitation: InvitationId`（停在半途的那一份） |
| `unknown_table` / `unknown_field` | — | `name`、`nearest: string[]`（只取可见的名字，最多 3 个；别名与 `name` 按 `keymatch@1` 的折叠比较后相同的对象，其名字排在最前；其余按折叠之后的编辑距离从小到大，相同时按名字的 `C` 排序）；`history` 的 `unknown_table` 另可带 `dropped: {seq: Seq}`（给的名字下有一张后来删掉的表：删掉它的操作号，`as_of` 比它早时读得到，见 04-contract `history`） |
| `not_found` | `row` / `entity` / `item` / `source` / `draft` / `connection` / `invitation` / `read` / `slot` / `channel`（`channels.tables`：提供方没有这个通道）/ `deletion`（`slots.cancel_deletion`、`slots.deletion_status`：没有这次整个 slot 的删除；`slots.cancel_deletion` 收到逐条删除的 ID 时另带附带字段 `use: "resolve_cancel"`）/ `skill`（`skills`：没有这个 skill，或部署把它隐藏了）/ `skill_file`（`skills`：这个 skill 没有这个文件）/ `artifact` / `revision`（Artifact 的修订已删掉，或修订号比当前的大）/ `share`（共享授权不存在；`shared.evaluate` 时还有已撤回的、不是给这个账户的）/ `route`（HTTP：没有这个端点） | `deletions?: ItemId[]`（被宽限期内的删除整行去掉时：全部碰到它的贡献的待执行删除，按操作号排序；不回显内容）。所在 slot 在整个 slot 的删除的宽限期内的行与源数据，`not_found` 与不存在时相同，不带 `deletions`，`sources[]` 里写 `unknown`、不带 `deletion`；`sources?: Array<{id, state: "unknown" \| "pending_deletion" \| "removed", deletion?}>` |
| `revoked` | — | `target: TargetRef`、`revoked_by: Seq`（用 `revert: {undo}` 恢复） |
| `derived_readonly` | — | `table`、`base_tables: TableName[]` |
| `validation_failed` | `write` / `schema` / `artifact` | `details[]`、`decision?`（`take_candidate` / `confirm`：这次决定要生效的值落在无值区间、又缺必填字段，`required_in_gap`；事项仍待处理）、`current_sv?`（`write` 的明细码含 `rule_eval_failed` 与 `migrate_failed`：迁移进行中带旧 `sv` 的写入对新版求值失败，拒绝这次写入而不是让切换失败） |
| `read_first` | `no_read` / `task_mismatch` | `target: "row" \| "item" \| "slot" \| "table"`、`ref?: TargetRef \| ItemId \| SlotName`；`task_mismatch` 时 `read_task: string \| null`（找到的那次读取的 `task`；在别的 `task` 下读过不止一次时，取所见位置最晚的一次，位置相同时取 `task` 按码点最小的）、`task: string \| null`（这次调用的 `task`）；`null` 表示那次读取或这次调用没带 `task` |
| `schema_incompatible` | — | `current_sv`、`changed_fields: Array<{field, change}>`（`field` 是 `"*"` 时表示整张表：这张表经 `restructure_unused` 改过结构，或已被删） |
| `too_large` | `evidence_segment` / `request`（一次请求的证据总字节数）/ `ops`（一次写入的 op 个数）/ `evidence_segments`（一次请求的证据段数，含 `source_ref` 段）/ `request_body`（HTTP：请求体超过服务能接收的上限）/ `admission` / `result_budget` / `premise_entries` / `premise_fan_in` / `import_line`（导入的导出文件里有一行超过 16 MiB）/ `schema_document`（`schema_draft`：草稿生效后的文档按 04-contract 的量超过结果预算，而 slot 现在的文档没有超过；带 `limit_bytes`、`actual_bytes`）/ `linked`（读外部只读表取回的超过上限：每张表 5,000 行、8 MiB，一条 `sql` 合计 20,000 行、16 MiB；附 `table`、`limit_rows`、`limit_bytes`，为从它算出的派生表而读时另附 `derived`） | `limit_bytes?`、`actual_bytes?`（`evidence_segment`、`request`：字节数）；`ops` 时 `limit`、`actual`（op 个数）；`evidence_segments` 时 `limit`、`actual`（段数）；`admission` 时 `estimated_rows`、`suggested_batch`（第一版整条规则重算，代价不随请求大小变化，准入不拒绝、不报 `admission`；按受影响分区估算之后启用）；`result_budget` 时 `narrow_by: string[]`；`premise_fan_in` 时 `target: TargetRef`、`count`（目标当前被多少条有效声明指向）。这些原因都发生在落账之前；已经落账的操作回执超预算时不报错，截短并带 `omitted[]` |
| `sql_rejected` | `syntax`（语法错误，文本不是良构的 Unicode）/ `not_select` / `function` / `node` / `system_time` / `unknown_name` / `type`（类型或单位不合）/ `limit`（超出上限）/ `runtime`（求值出错，如 64 位整数溢出） | `line`、`node`（不暴露物理名）、`use?: "history"` |
| `sql_timeout` | — | `elapsed_ms` |
| `draft_outdated` | `base_version` / `migrating` / `table_written`（确认时，草稿所改结构的那张表已被写入）/ `migrate_failed`（确认时，`migrate` 对试跑之后的新写入求值失败）/ `name_taken`（确认时，草稿要改成的 slot 名已被另一个 slot 用着）/ `backfill_required`（确认时，草稿收紧而没给 `backfill` 的约束被其间写入的值违反）/ `rule_eval_failed`（确认时，切换要按新规则填的派生表在当前基础数据上求值出错） | `current_sv`；`migrating` 时 `migration: MigrationStatus`；`backfill_required` 时 `details`（形状同 `schema_draft` 的 `backfill_required` 明细） |
| `field_unmatched` | — | `fields: Array<{table, id, name}>` |
| `confirmation_mismatch` | `changed` / `restored` | `current?: ItemDetail`（含新的 `item_ver`；只对事项给，执行待确认的 `policy.set` 或 `connections.update`、确认一份分享对不上时不给，`values.repair` 也不给）。不算读到，不参与兜底（contract 第 2 节） |
| `partially_shown` | — | `target: TargetRef`、`field`、`length`、`shown` |
| `item_closed` | `resolved` / `superseded` / `expired` / `cancelled` | `resolution?` / `superseded?`（形状同事项详情）；`expired`（`deletion` 的宽限期已过；`slots.cancel_deletion` 撤回一次已过宽限期的整个 slot 的删除也报它）：已执行给 `resolution`（执行一支），尚未执行给 `expires_at`；`slots.cancel_deletion` 只给 `expires_at`；`cancelled`（只有 `slots.cancel_deletion` 报：这次删除已撤回，而日志里没有这次撤回，给不出第一次的结果）：不附别的；待确认的操作：`resolved`（执行中、已执行、失败、已拒绝）或 `expired`（已过期、已作废），不附别的 |
| `preview_outdated` | — | `preview: DeletionPreviewResult \| SlotDeletionPreviewResult`，其中不含 `confirm` 与 `confirm_expires_at`；这两项与 `preview` 并列，是新的 `dc_` 的。这次删除现在会被拒绝时，没有新预览，这三项都不给，改给 `preview_refused`：会得到的那个错误（`code`、`reason?` 与该错误自己的字段） |
| `unauthenticated` | `missing` / `invalid` / `revoked` / `expired` / `view_expired`（查看凭证到期或验不过，12-artifacts/07-public-links §8）/ `account_disabled`（服务器模式：租户属主的账户已停用） | — |
| `artifact_outdated` | — | `current_rev`、`current_rev_token`（10 节） |
| `action_refused` | `changed` / `not_enabled` / `unavailable` / `date_passed` / `future_date` / `row_appeared` / `row_gone` / `span_changed` | `view`（12-artifacts/05-actions §3） |
| `insufficient_scope` | — | `required_scope: Scope \| "user_session" \| "cli_session" \| "web_session" \| "all_slots"`（`web_session`：只有网页会话能做，分享的几项，12-artifacts/06-sharing §8；另带 `url?: string`，查看界面里分享弹窗的地址，客户端把它给用户，由 TA 在浏览器里打开；没有 `url` 就是这个部署没开查看界面；`cli_session`：只有命令行登录的用户会话能做，工作台会话批准待确认的操作时报；`all_slots`：这项操作需要范围为全部 slot 的凭证——限定了 slot 范围的凭证新建 slot。只对可见的目标报，不泄露范围外的东西） |
| `reverification_required` | — | `pending`（记下的那项操作的 ID，`cf_…`）、`expires_at`、`confirm_url`（它的确认页，服务器模式）；13-web-viewer/08-reverification §3.4 |
| `rate_limited` | `quota` / `busy`（同一租户已有一次对拍或导入在跑，或服务器模式下它在这个进程里在途的使用已到上限，或 `activity` 等待中的长轮询到了某一道上限）/ `min_interval`（`artifact.evaluate` 带 `if_none_match`：同一调用方、Artifact、参数 30 秒内再来） | `retry_after` |
| `handle_expired` | `expired` / `restored` / `executed` / `derived_changed`（翻页期间派生表被刷新过，从首页重读）/ `deletion_changed`（首页之后有删除被确认或撤回，从首页重读）/ `scope_changed`（首页之后调用方的可见范围变了：连接实例的 slot 范围被放宽或收窄，从首页重读）/ `format_changed`（位置是这一版之前的格式：`history` 的 `as_of` 在状态类表上的位置多了一个键，所有位置多了调用方的范围；从首页重读，范围没变也一样）/ `definition_changed`（读外部只读表时，取数之后 slot 的 schema 版本或这张表的定义变了：照原请求重读即可，不用改请求） | `deletion?: ItemId`（已执行过的 `dc_`）；`current?: ActivityPosition`（`activity` 的位置因 `restored` 失效时：当前的恢复次数与调用方的末端，连接实例给它的可见末端） |
| `not_in_this_version` | `parameter` / `value` / `operation` / `table_written`（只对从未被写入的表放开的改动用在写入过的表上）/ `not_implemented`（这一版的实现还走不到的情形：参数本身合法，不是留给后续版本的参数） | `param?`、`value?`（`reason` 为 `value` 且那个取值是契约里该参数的固定取值之一时带；调用方随手写的字符串不带）、`operation?`；`deletions?: ItemId[]`（写入带回的所见版本之后有删除确认或撤回删除、因 [`07-scope-v1.md`](07-scope-v1.md) §3.4 的三种情形之一被拒时：三种情形都给同一个列表，即所见版本之后有确认或撤回事件、其逐行结果列了目标的每个删除，不论结局（`sources_changed` 也算），按它第一条这样的事件的操作号排序；是哪种情形看错误的 `kind` 与文案，不看这个列表。除此之外只漏看了待执行或已撤回的删除的写入，照它们判，不报这个错。撤回因 `kind` 为 `cancellation_opens_item` 或 `item_numbered_anew` 被拒时也带：它碰到的各行上、以及列出的删除碰到的各行上更晚的、仍待执行的删除，按先后要先撤回的次序列出，只在 [`07-scope-v1.md`](07-scope-v1.md) 第 7 节说的情形给）；`kind?: string`（`reason` 为 `not_implemented` 时这一版还走不到的是哪一种情形，取值见 [`07-scope-v1.md`](07-scope-v1.md) §7 隐私删除与撤回删除两段；客户端可能遇到别的，例如较早版本的服务给的 `premise`，不认识的与别的同样处理）；`item?: ItemId` 与 `items?: ItemId[]`（删除整次被拒、错误对象的 `kind` 为 `revoke_awaiting_now_effective` 时：要先处理的待确认撤销，`items` 列出这一行上的全部、`item` 是第一个，见 [`07-scope-v1.md`](07-scope-v1.md) 第 7 节）；`undone?: Seq`（删除因一次回掉整次被拒、`kind` 为 `item_numbered_anew` 时：被回掉的操作号，见同一节） |
| `unavailable` | `busy` / `restoring` / `importing` / `reconciling` / `starting` / `stopping` / `outdated` / `linked_not_configured`（一个外部只读表提供方都没配，或已登记的外部只读表的提供方不再配置，不可重试）/ `linked_unreachable`（提供方取不到或超时）/ `linked_unsupported`（提供方的接口版本不支持这次调用，不可重试） | `retry_after?`（`linked_unreachable` 时必有；`linked_not_configured`、`linked_unsupported` 不带） |
| `internal` | `not_applied`（这次调用确定没有生效，见 04-contract「外层错误」；不带时是否生效不知道） | `incident: string`（供排查的编号，不含内容）；`uncancelled?`（撤回一项删除没成，不论是哪个错误码，只要这项删除仍待执行）：`{ deletion: ItemId; expires_at: Instant; cancellable_until?: Instant; others?: ItemId[] }`。`expires_at` 是物理删除的时刻；`others` 是它影响的行上别的待执行删除，按到期先后，先撤回其中一项可能让这项撤得成时才给；`cancellable_until` 随它给，是最晚能试到的时刻（03-deletion「撤回与宽限期」） |
| `import_rejected` | `unsupported_format` / `not_from_start` / `segment_order` / `chain_broken` / `checksum_mismatch` / `incomplete` / `replay_failed` | `seq?`、`path?`（只给位置，不回显内容）；`kind?`：`unsupported_format` 时一定有，`newer_version` / `unrecognized`；`replay_failed` 时只在这一版有意不接的形状上有，`pending_deletion_placeholder`（[`04-contract.md`](04-contract.md)） |
| `referenced`（`@later`） | — | `referrers`、`alternatives` |
| `lease_expired`（`@later`） | `expired` / `migration_abandoned` / `migration_switched` | — |

哪些操作会返回哪些错误码：

| 操作 | 除通用错误外可能返回 |
|---|---|
| 通用（所有操作） | `invalid_argument`、`unauthenticated`、`insufficient_scope`、`rate_limited`、`not_in_this_version`、`unavailable`、`internal` |
| `catalog` | `unknown_table`、`not_found`（`slot`；`draft`）、`too_large`（`result_budget`）、`handle_expired` |
| `query` | `unknown_table`、`unknown_field`、`handle_expired`；`invalid_argument`（`mutually_exclusive`、`malformed`、`not_state_table`、`derived_table`、`linked_table`：`row` 与 `entity`）；读外部只读表时另有 `too_large`（`linked`）、`unavailable`（`linked_*`）、`invalid_argument`（`linked_structure_changed`）、`invalid_argument`（`linked_target_not_found`） |
| `sql` | `sql_rejected`（含 `unknown_name`：表不存在或不可见）、`sql_timeout`、`handle_expired`；读外部只读表时另有 `too_large`（`linked`）、`unavailable`（`linked_*`）、`invalid_argument`（`linked_structure_changed`）、`invalid_argument`（`linked_target_not_found`） |
| `history` | `unknown_table`、`unknown_field`、`not_found`（含 `as_of: {read}` 指向不可见的读取）、`read_first`、`handle_expired` |
| `activity` | `not_found`（`slot`）、`insufficient_scope`（连接实例传 `include_principals`）、`invalid_argument`（`mutually_exclusive`；`missing`：`tables` 不给 `slot`；`malformed`：位置为负，`limit` 或 `wait_ms` 超出范围，或用户会话的 `after` 超过末端）、`handle_expired`（`restored`）、`rate_limited`（`busy`：长轮询满了上限，surfaces 第 14 节） |
| `sources` | `not_found`（含 `slot`）、`handle_expired` |
| `deletion_preview` | `not_found`、`handle_expired`、`preview_outdated`、`too_large`（`result_budget`） |
| `pending` | `not_found`（含 `slot`）、`handle_expired`、`too_large`（`result_budget`） |
| `write` | `unknown_table`、`unknown_field`、`not_found`（含前提指向的行）、`revoked`、`derived_readonly`、`validation_failed`、`read_first`、`schema_incompatible`、`too_large`（含 `premise_entries`、`premise_fan_in`）、`partially_shown` |
| `resolve` | `validation_failed`（`binary_payload`：证据段是 base64 编码的文件，contract 第 3 节）、`not_found`、`item_closed`、`confirmation_mismatch`、`read_first`、`insufficient_scope`（`required_scope: "user_session"`：slot 策略 `undo_revoke_others` 下只给用户会话的处理，contract §6）、`draft_outdated`（`table_written` / `migrate_failed` / `name_taken` / `backfill_required` / `rule_eval_failed`：`schema_change` 的 `confirm`），以及触发的写入可能返回的 |
| `schema_draft` | `validation_failed`、`draft_outdated`、`field_unmatched`、`too_large`（`schema_document`，以及请求本身的限制） |
| `delete` | `handle_expired`、`preview_outdated`；整个 slot 的删除另有 `invalid_argument`（`migration_in_progress`）、`insufficient_scope`（`required_scope: "user_session"`） |
| `connections.*` | `not_found`（含 `connections.issue`、`connections.update` 的 `slots` 里不存在的 slot：`slot`）；`connections.update`：`invalid_argument`（`mutually_exclusive`、`missing`、`empty_slots`、`connection_inactive`、`duplicate_name`） |
| `tenants.list`、`tenants.rename` | `not_in_this_version`（`operation`，本机模式）；`tenants.rename`：`invalid_argument`（`missing`、`malformed`） |
| `slots.remove` | `not_found`（`slot`） |
| `slots.cancel_deletion` | `insufficient_scope`（连接实例，先于查 ID）、`not_found`（`deletion`）、`item_closed`（`expired`、`cancelled`） |
| `slots.deletion_status` | `not_found`（连接实例：不论 ID，`item`，与 ID 不存在时相同；用户会话：`deletion`） |
| `slots.list_deletions` | `insufficient_scope`（连接实例）、`handle_expired` |
| `deletions.overdue` | `insufficient_scope`（连接实例）、`invalid_argument`（给了参数：它不带参数） |
| `policy.get` | `not_found`（`slot`） |
| `policy.set` | `not_found`（`slot`）、`invalid_argument`（`missing`：`auto_apply` 与 `undo_revoke_others` 都没给；`auto_apply`：未知或重复的类别；`undo_revoke_others`：不是 `apply` 或 `user_confirms`）、`not_in_this_version`（`param` 指到不能改的策略键）、`insufficient_scope`（`required_scope: "user_session"`） |
| `log.reconcile` | `rate_limited`（`busy`：同一租户已有一次在跑） |
| `values.repair` | `confirmation_mismatch`（`changed`：清单与确认的那份不同了） |
| `import` | `invalid_argument`（`tenant_not_empty`）、`import_rejected`、`rate_limited`（`busy`：这个租户已有一次导入在进行）、`too_large`（`import_line`） |
| `artifact.catalog` | `invalid_argument`（`unknown_block_type`） |
| `artifact.list` | `not_found`（`slot`：`slot` 过滤给的 slot 不存在或不可见） |
| `artifact.create` / `update` / `restore` | `validation_failed`（`artifact`；含 `patch_test_failed`、`patch_path_missing`、`trial_budget_exceeded`）、`artifact_outdated`、`not_found`（`artifact`、`slot`；`restore` 的 `to_rev` 不在了：`revision`）、`insufficient_scope`（`saveslot.artifact`）、`invalid_argument`（含 `too_many_artifacts`；网页会话的 `update` / `restore`：`queries_need_agent`、`actions_need_agent`）、`unavailable`（`outdated`：存下的 Spec 有这个进程不认识的写法，12-artifacts/01-spec-format §7） |
| `artifact.shares` / `unshare` / `unpublish` | `not_found`（`artifact`；`unshare` 另有 `share`）、`insufficient_scope`（`user_session`）、`not_in_this_version`（本机模式）、`unavailable` |
| `artifact.share` / `share_preview` / `link` / `publish` / `reset_link` | `not_found`（`artifact`；`share` 另有 `share`）、`insufficient_scope`（`web_session`；`share_preview` 没有，它在 `/v1` 上没有端点）、`not_in_this_version`（本机模式）、`invalid_argument`（`share_unavailable`、`share_linked_table`；`share` 另有 `malformed`、`own_email`、`no_verified_email`、`verified_email_expired`、`too_many_shares`；`publish` 另有 `already_public`；`share_preview` 另有 `param` 指到的不合法的参数）、`unavailable`；`share` 与 `publish` 另有 `confirmation_mismatch`（`changed`） |
| `shared.list` / `open` / `evaluate` | `not_found`（`share`；`open` 的这个会话没有已验证邮箱时另带 `no_verified_email: true`，部署方配了验证的地址时再带 `verify_email_url: string`；会话登录得太久、邮箱已不算数时，改带 `verified_email_expired: true`）、`insufficient_scope`（`user_session`）、`not_in_this_version`（本机模式）、`rate_limited`；`list` 另有 `invalid_argument`（`limit`、`cursor`）；`evaluate` 另有 `invalid_argument`（`param` 指到不合法的参数）；`evaluate` 凭查看凭证的另有 `unauthenticated`（`view_expired`）；`open` 与 `evaluate` 另有 `unavailable` |
| `public.evaluate` | `not_found`（`share`）、`rate_limited`、`unavailable` |
| `artifact.delete` | `artifact_outdated`、`not_found`（`artifact`）、`insufficient_scope`（`saveslot.artifact`） |
| `artifact.action_view` / `action_enable` / `action_disable` / `action_run` / `action_undo` | 只在 `/web` 上：`action_refused`（`action_enable` 只有 `changed`、`unavailable`）、`not_found`（`artifact`；区块或记录不存在也是它）、`insufficient_scope`（`saveslot.write`）；`action_run`、`action_undo` 另有 `write` 的各种错误与 `idempotency_key_reuse` |
| `artifact.get` / `evaluate` / `health` | `not_found`（`artifact`；`get` 的 `rev` 不在了：`revision`）、`invalid_argument`（`param` 指到不合法的参数）、`rate_limited`（`min_interval`：只对带 `if_none_match` 的 `evaluate`）、`unavailable`（`outdated`：同上，附带求值或检查时） |

---

## 10. Artifact

Artifact 的机制见 [`12-artifacts/`](12-artifacts/README.md)，规则见 [`04-contract.md`](04-contract.md) §18。Spec 本身（`ArtifactSpec`、`Block` 等）的结构以 [`12-artifacts/01-spec-format.md`](12-artifacts/01-spec-format.md) 与 [`12-artifacts/02-blocks.md`](12-artifacts/02-blocks.md) 为准，这里不重复。这些操作属于 `contract`（对外封装），不进 `contract-core`：Artifact 存在应用层存储里，内核不知道它。

### 10.1 标识与摘要

```ts
type ArtifactId = string;              // "ar_" + 16 个字符，租户内唯一

interface ArtifactSummary {
  id: ArtifactId;
  slot: SlotId;                        // 引用的 slot；创建后不能改
  slot_name?: SlotName;                // 引用的 slot 在读取时的名字，由服务读取时填上，不存储；slot 已被移除时不给（这个名字可能已经属于别的 slot），被整个删除的、确认之后（宽限期内与执行后，12-artifacts/04-lifecycle §2）也不给，这样的 Artifact 只有用户会话看得到
  title: UntrustedText;
  rev: number;                         // 当前修订号，从 1 起；用于显示
  rev_token: string;                   // 当前修订的标记，"<rev>.<恢复次数>"（如 "3.0"）；修改时作 base_rev 带回（12-artifacts/04-lifecycle §1）
  updated_at: Instant;
  updated_by: Actor;
  /** 最近一次结论，不是实时的：只由参数为默认值、在预算内做完的求值与健康检查写下（04-contract 第 18 节）。写它不生成修订、不改 updated_at / updated_by；只在算出它的修订仍是当前修订时写（按修订号比较后写入）。`artifact.get` 自己得出这样的结论时，它的结果里是那个结论。 */
  health: "ok" | "broken" | "source_removed";
  link?: string;                       // 查看的地址；没有配置地址时、本机模式不给（13-web-viewer/01-origins §2）
  public?: true;                       // 链接设成了「知道链接的任何人」（12-artifacts/07-public-links），暂停着的也给，因恢复而停止的不给；只给用户会话与网页会话
}
```

### 10.2 读

```ts
/** artifact.catalog：区块目录。不读用户数据。 */
interface ArtifactCatalogParams extends CommonParams { block_type?: string }
interface ArtifactCatalogResult extends CommonResult {
  spec_version: 1;
  /** 不给 block_type：每种区块一行说明与形状；给了：这种区块的 JSON Schema 与最小示例。 */
  blocks: Array<{ type: string; summary: string; shape: "scalar" | "series" | "rows" | "none";
                  schema?: object; example?: object }>;
  /** 常见的页面套路与写法指引（12-artifacts/02-blocks §7）。 */
  patterns?: Array<{ name: string; summary: string; blocks: string[] }>;
  guidance?: string[];
}

/** artifact.list：只列调用者看得到的（04-contract 第 18 节「可见性」）。连接实例不列引用的 slot 不在它范围内的，也不列引用的 slot 已被移除的（不论范围）；用户会话列出全部。 */
interface ArtifactListParams extends CommonParams, PageParams { slot?: SlotName | SlotId }
interface ArtifactListResult extends CommonResult, PageResult { artifacts: ArtifactSummary[] }

/** artifact.get。分页（limit、cursor）只对 revisions：默认 20，至多 100。 */
interface ArtifactGetParams extends CommonParams, PageParams {
  artifact: ArtifactId;
  rev?: number;                        // 修订号；不给取当前修订。已删掉或比当前大：not_found（revision）
  evaluate?: boolean;                  // 附带一次求值（以调用者的身份）。默认 false
  params?: Record<ParamName, ParamValue>;
  check?: boolean;                     // 附带健康检查（同 artifact.health：当前修订、参数默认值、绑定检查）。默认 false
}
interface ArtifactGetResult extends CommonResult, PageResult {
  artifact: ArtifactSummary;
  spec: ArtifactSpec;                  // 存下的 JSON 原文，原样写进结果（键的次序不变）；整份是不可信文本
  /** 新的在前。queries_same：这个修订的查询部分（queries 与 params）与当前修订相同；网页会话只能恢复到这样的修订（04-contract 第 18 节）。 */
  revisions: Array<{ rev: number; rev_token: string; at: Instant; actor: Actor; note?: UntrustedText; queries_same: boolean }>;
  evaluation?: ArtifactEvaluation;
  health?: ArtifactHealthResult["health"];   // check: true 时
  problems?: ArtifactProblem[];             // check: true 且有问题时
}

/** artifact.evaluate */
interface ArtifactEvaluateParams extends CommonParams {
  artifact: ArtifactId;
  params?: Record<ParamName, ParamValue>;
  if_none_match?: string;              // 上一次的 etag；没有变化时结果是 ArtifactNotModified（12-artifacts/03-evaluation §7）
}

/** artifact.evaluate 的结果是 ArtifactEvaluation，或带 if_none_match 而没有变化时的 ArtifactNotModified（HTTP 照样是 200，不用 304）。 */
interface ArtifactNotModified {
  not_modified: true;
  etag: string;
}

type ParamValue = string | { preset: DateRangePreset } | { from: DateStr; to: DateStr };

/** artifact.health：用当前修订、参数默认值做一次求值与绑定检查；除了按 04-contract 第 18 节写下 ArtifactSummary.health，不保存任何东西。 */
interface ArtifactHealthParams extends CommonParams { artifact: ArtifactId }
interface ArtifactHealthResult extends CommonResult {
  health: "ok" | "broken" | "source_removed";
  problems?: ArtifactProblem[];
}

interface ArtifactProblem { path: string; code: ValidationDetailCode | ErrorCode; sql_reason?: ValidationDetail["sql_reason"]; reason?: ErrorReason; retry_after?: number; blocks: string[] }   // sql_reason 与 ValidationDetail 的同一套取值；reason 与 retry_after 只随 unavailable 给出，同错误里的；带 retry_after 的只是暂时的问题（04-contract §18）
```

### 10.3 写

```ts
/** artifact.create */
interface ArtifactCreateParams extends WriteCommonParams {
  slot: SlotName | SlotId;             // 按名字给时解析成 slot_id 存下
  spec: ArtifactSpec;                  // 按 12-artifacts/01-spec-format §1 的规则存为文本
  note?: string;                       // 这次修订的说明，至多 200 个字符；同 Spec 核对不可信边界标记
}

/** artifact.update：整份替换，或按 JSON Patch 改，两者给且只给一个。 */
interface ArtifactUpdateParams extends WriteCommonParams {
  artifact: ArtifactId;
  base_rev: string;                    // 修订标记（ArtifactSummary.rev_token）
  spec?: ArtifactSpec;
  /** RFC 6902 的子集：test、add、remove、replace、move；路径是 Spec 里的 JSON 指针。按顺序应用到 base_rev 的 Spec 上；
   *  任何一项 test 不成立（validation_failed，patch_test_failed）或路径不存在（patch_path_missing），整个 patch 不应用，path 是 "/patch/<n>"。应用完再整份校验。至多 50 项。 */
  patch?: Array<{ op: "test" | "add" | "remove" | "replace" | "move"; path: string; from?: string; value?: unknown }>;
  note?: string;
}

/** artifact.restore：把旧修订的 Spec 作为新修订保存，按当前 schema 重新校验与试跑。 */
interface ArtifactRestoreParams extends WriteCommonParams {
  artifact: ArtifactId;
  base_rev: string;                    // 修订标记
  to_rev: number;                      // 修订号；已删掉或比当前大：not_found（revision）
}

/** artifact.delete：删除 Artifact 与它的修订；它的幂等记录保留到窗口结束。不动 slot 数据。 */
interface ArtifactDeleteParams extends WriteCommonParams {
  artifact: ArtifactId;
  base_rev: string;                    // 修订标记；必填，不是当前修订的标记报 artifact_outdated
}

/** 不含文字的摘要：重放时 Artifact 已不在，或重放的是删除，只给这几项（04-contract 第 18 节「写」）。 */
interface ArtifactRef {
  id: ArtifactId;
  rev: number;
  rev_token: string;
}

/** artifact.create / update / restore 的结果。 */
interface ArtifactWriteResult extends CommonResult {   // warnings 里可以有 Artifact 的提醒（第 7 节）
  /** 首次：新修订之后的摘要，新修订的标记在 artifact.rev_token。
   *  重放（replayed）：Artifact 还在时是它当前的摘要（之后若又有修改，rev 与 rev_token 是更新的修订）；
   *  已被删除时只有存下的 ID 与这次请求生成的修订号、修订标记（ArtifactRef）。 */
  artifact: ArtifactSummary | ArtifactRef;
  rev: number;                         // 这次请求生成的修订号；重放时同首次
  replayed?: true;
}

/** artifact.delete 的结果。 */
interface ArtifactDeleteResult extends CommonResult {
  /** 首次：删除前的摘要。重放：没有标题等文字，只有 ID 与删除前的修订号、修订标记（ArtifactRef）。 */
  artifact: ArtifactSummary | ArtifactRef;
  revisions: number;                   // 删掉的修订数；重放时同首次
  replayed?: true;
}
```

重放的回执由幂等记录与当前状态重建：幂等记录只存 Artifact ID、修订号、修订标记与删除时的修订数（只有成功的请求留下记录），不存标题、Spec、修订说明或别的用户文字（architecture §8「应用层存储」），所以重放的回执里的文字一律取当前的 Artifact，Artifact 不在了就不给。提醒（`warnings`）在重放时不给，同第 14 节写入的重放。

### 10.4 求值结果与读取来源

```ts
interface ArtifactEvaluation {
  artifact: ArtifactId;
  rev: number;
  at: Instant;                                    // 求值时刻
  params: Record<ParamName, ResolvedParam>;       // 实际用的参数
  sv: Sv;                                         // 引用 slot 的 schema 版本
  timezone?: string;                              // 引用的 slot 的时区，结果里的时刻按它显示（12-artifacts/03-evaluation §5）；slot 已经不在时没有
  etag: string;                                   // 12-artifacts/03-evaluation §7
  queries: Record<QueryName, QueryOutcome>;
  tables?: TableId[];                             // 这次求值执行成功的各条查询读到的表：分析时绑定的表 ID，外部只读表也算，去重（12-artifacts/03-evaluation §5）
  tables_changed_at?: Instant;                    // tables 里的表最近一次变化的时刻，在执行第一条查询之前取；外部只读表不在内；只给能经 activity 读到这些表的调用方（12-artifacts/03-evaluation §5）
  /** insight 区块的撰写时刻；stale 只给所有者本人的用户会话（12-artifacts/03-evaluation §5）。 */
  blocks_meta?: Record<string, { written_at: Instant; stale?: true }>;
  actions?: Record<string, ActionView>;           // 操作区块此刻的视图，只给网页会话（12-artifacts/05-actions §5）
}

type ResolvedParam =
  | { kind: "choice"; value: string }
  | { kind: "date_range"; preset?: DateRangePreset; from: DateStr; to: DateStr };

type QueryOutcome =
  | {
      status: "ok";
      columns: Array<{ name: string; type: FieldType | "unknown"; unit?: string; label?: Record<string, UntrustedText> }>;   // label 同 SqlResult.columns[].label
      rows: Array<Array<string | number | boolean | null>>;   // 同 SqlResult.rows，不可信文本
      truncated?: true;
      truncated_by?: "response_size";             // 截断因为整个响应超过 4 MiB；不给是超过 max_rows（12-artifacts/03-evaluation §4）
      marks_summary?: SqlResult["marks_summary"];
      linked?: SqlResult["linked"];
    }
  | { status: "failed"; error: { code: ErrorCode; reason?: string } }
  | { status: "skipped" }                                       // 整次求值的时间预算用完
  | { status: "source_removed" };                               // 引用的 slot 已被移除，或被整个删除、删除已确认（宽限期内与执行后；只对用户会话）

/** 读取记录里的读取来源（8.3）。由服务端填写，调用方带了报 invalid_argument。以后加键不改存储格式（存它的列由存储格式 7 加入）。 */
interface ReadOrigin {
  artifact: ArtifactId;                // 试跑时新建的 ID 在试跑之前分配
  rev: number;                         // 保存没成功的试跑为 0
  trial?: true;                        // 保存时的试跑
  share?: ShareId;                     // 被分享的账户的求值：经哪份共享授权
  viewer?: ViewerId;                   // 与 share 一起给
}
```

### 10.5 分享

规则见 [`12-artifacts/06-sharing.md`](12-artifacts/06-sharing.md)。只有服务器模式有。

```ts
type ShareId = string;                 // "sh_" + 16 个字符，部署内唯一
type ViewerId = string;                // "vw_" + 16 个字符，租户内唯一，不是用户 ID

interface ArtifactShare {
  share: ShareId;
  state: "active" | "not_opened" | "paused" | "expired" | "source_removed" | "restored" | "account_unknown";   // 几种都合时怎么取，见 12-artifacts/06-sharing §5
  email?: string;                      // 所有者添加的邮箱，比较用的形式；只给所有者。升级之前就有的分享、account_unknown 时没有
  account?: UntrustedText;             // 对方认领时的账户名；还没有打开过、account_unknown 时没有
  added_at?: Instant;                  // 最近一次添加；account_unknown 时没有
  changes?: ShareChanges;              // paused 时给
  acceptance?: string;                 // paused 而此刻可以恢复时给，恢复时原样带回
  blocked?: "share_unavailable" | "share_linked_table";   // paused 而此刻不能恢复的原因
}

interface ShareChanges {
  queries: Array<{ name: QueryName; before?: QueryDecl; after?: QueryDecl }>;     // 没有 before 是新增的，没有 after 是去掉的；QueryDecl 见 12-artifacts/01-spec-format §4
  params: Array<{ name: ParamName; before?: ParamDecl; after?: ParamDecl }>;
  columns_added: Array<{ query: QueryName; column: string }>;
  columns_removed: Array<{ query: QueryName; column: string }>;
  tables: Array<{ table: TableId; name?: string; changed: string[] }>;   // 定义变了的表；changed 是变了哪几样，如 "fields"、"rule"；表已不在时没有 name
  timezone?: true;                     // slot 的时区变了
}

interface ArtifactSharesParams { id: ArtifactId }
interface ArtifactSharesResult {
  shares: ArtifactShare[];             // 先添加的在前
  invitations: [];                     // 恒为空：只为 0.7.0 的命令行保留，它会读这一项；以后去掉
  access: "added" | "anyone";          // 谁能用链接打开：只有添加的人，或任何拿到链接的人
  link?: string;                       // 还没有建立时、算不出来时（12-artifacts/07-public-links §6）没有
  link_lost?: true;                    // 链接在，但算不出来，要换链接才能再复制
  public?: PublicLink;                 // 公开着、暂停着或因恢复而停止的
  can_add: boolean;                    // 能不能按邮箱添加人；不能是因为这个部署给不出已验证的邮箱
  shown_as?: string;                   // 对方会看到的分享者，已脱敏；没有时对方看到「一位 SaveSlot 用户」。只对网页会话给
  verified_email_expired?: true;       // 网页会话登录得太久，邮箱已不算数：要先重新登录；这时没有 shown_as
  gives?: ShareGives;                  // 此刻添加、公开或恢复，对方会看到什么；与答复里的每个 acceptance 出自同一个共享哈希。与 blocked 恰有一个
  acceptance?: string;                 // 添加与公开时原样带回；有 blocked 时没有
  blocked?: "share_unavailable" | "share_linked_table";   // 此刻为什么不能分享；这时答复里没有任何 acceptance
}
interface PublicLink {
  share: ShareId;                      // 公开授权的 ID
  state: "active" | "paused" | "source_removed" | "restored";
  published_at?: Instant;              // restored 时没有
  text_changed_at?: Instant;           // 公开之后标题或文字最近一次改动；没有改过时没有
  changes?: ShareChanges; acceptance?: string; blocked?: "share_unavailable" | "share_linked_table";   // 同 ArtifactShare
}
interface ShareGives {
  columns: Record<QueryName, string[]>;   // 共享哈希盖住的绑定的列，按查询；没有绑定列的查询不出现
  params: ParamName[];                    // 对方可以切换的参数
}

type ArtifactShareParams = { id: ArtifactId; acceptance: string } & ({ email: string } | { share: ShareId });   // share：恢复暂停的
type ArtifactShareResult = ArtifactShare;

interface ArtifactSharePreviewParams { id: ArtifactId; params?: Record<ParamName, ParamValue> }
type ArtifactSharePreviewResult = Omit<SharedEvaluation, "share" | "etag">;

interface ArtifactLinkParams { id: ArtifactId }
type ArtifactLinkResult = { link: string } | { link_lost: true };   // link_lost：链接在，但算不出来，要先换链接
interface ArtifactResetLinkParams { id: ArtifactId }
interface ArtifactResetLinkResult { link: string }
interface ArtifactPublishParams { id: ArtifactId; acceptance: string }
type ArtifactPublishResult = PublicLink;

interface ArtifactUnshareParams { id: ArtifactId; share: ShareId }
interface ArtifactUnshareResult { withdrawn: true; share: ShareId; still_public?: true }   // still_public：移除的是一个人，而这个 Artifact 正公开着

interface ArtifactUnpublishParams { id: ArtifactId }
interface ArtifactUnpublishResult { unpublished: true }   // 没有公开时也一样

type SharedOpenParams = { token: string } | { share: ShareId };   // token：链接里的令牌
type SharedOpenResult = { view: string; expires_at: Instant } | { own: ArtifactId };   // view：查看凭证；own：是调用方自己的

interface SharedListParams { limit?: number; cursor?: string }  // limit 默认与上限都是 20
interface SharedListResult { shared: SharedEntry[]; cursor?: string }
interface SharedEntry {
  share: ShareId;
  title?: UntrustedText;               // available 与 unavailable 都没有给时才有
  from?: UntrustedText;                // 分享者，脱敏后的邮箱；没有时写「一位 SaveSlot 用户」
  added_at?: Instant;
  available?: false;                   // 分享暂停或数据来源已不在，不说是哪一种
  unavailable?: true;                  // 所有者的租户暂时打不开
}

type SharedEvaluateParams = ({ share: ShareId } | { view: string }) & { params?: Record<ParamName, ParamValue>; if_none_match?: string };   // view：查看凭证，沙箱页用
type SharedEvaluateResult =
  | SharedEvaluation
  | { not_modified: true; etag: string }
  | { share: ShareId; available: false };

interface SharedEvaluation {
  share: ShareId;
  from?: UntrustedText;                // 分享者，脱敏后的邮箱；没有时不给
  at: Instant;
  view: SharedView;
  params: Record<ParamName, ResolvedParam>;
  timezone: string;
  etag: string;
  queries: Record<QueryName, SharedOutcome>;
  blocks_meta?: Record<string, { written_at: Instant }>;
}

/** Spec 里给对方的部分：没有 queries，没有操作区块与隐藏的区块；based_on 与 hero 的 query 里没有给出的查询去掉，based_on 可以为空。 */
type SharedView = Omit<ArtifactSpec, "queries">;

interface PublicEvaluateParams { token: string; if_none_match?: string }
type PublicEvaluateResult =
  | (Omit<SharedEvaluation, "share" | "from" | "params" | "view"> & { view: Omit<SharedView, "params"> })
  | { not_modified: true; etag: string }
  | { available: false };              // 暂停或数据来源不在，不说是哪一种

type SharedOutcome =
  | {
      status: "ok";
      columns: Array<{ name: string; type: FieldType | "unknown"; unit?: string; label?: Record<string, UntrustedText> }>;   // 只有绑定的列
      rows: Array<Array<string | number | boolean | null>>;
      truncated?: true;
      truncated_by?: "response_size";
      marked?: true;                   // 结果含有争议或待确认的数据，不给个数与事项
    }
  | { status: "failed" }               // 不给错误码
  | { status: "skipped" };
```
