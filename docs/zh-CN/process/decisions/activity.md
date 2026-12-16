# 决定：活动（`activity`）——操作流、表级变化查询与外化消费面

> 待审。改动面：
> - **内核不变量（K10）**：明确只读事件头与元数据、不读任何行或实体版本、不读源数据原文、不登记 `sv` 的只读契约操作（当前为 `activity`）不记入 `read_log`，也不更新 `last_read`（第 5 节）。
> - **操作契约**：新增只读操作 `activity`（两种模式：`feed` 操作流、`tables` 表级变化查询）；`catalog` 的 `list` 档新增调用方身份 `caller`（第 2–4 节）。不新增错误码，游标因恢复或导入失效复用 `handle_expired`（`reason: "restored"`）。
> - **事件格式不改**：`activity` 只读现有事件头与元数据块，不新增事件类型，不抬高任何事件的 `v`。
> - **存储格式**：并入 0.6.0 的一次租户存储格式升级——在 `log_events` 上加两条头事件局部索引，并由 `apply` 维护一张 `(b)` 类物化表摘要 `table_activity`（与 `#868` 的表概况增量维护合用同一路径，参与 `log.reconcile` 对拍，第 6 节）。
> - **外化面**：HTTP 新增 `GET /v1/activity` 与 `GET /v1/slots/{slot}/activity/tables`；MCP 新增只读工具 `activity_list`（对应 CLI `saveslot activity list`）；CLI 另提供 `--follow` 流式长轮询输出与 `saveslot activity tables`（第 7 节）。
> - **讲解**：更新变化告知与多 Agent 协作、CLI 与集成章节（两版同步）。
>
> 审过之后按第 10 节落进规格与代码。

要定的（#208、#863、#869、#997）：把散落在多处的"谁在什么时候改了哪些表"收敛成统一的 **`activity`** 概念——一套契约同时服务连接实例、用户会话（查看界面 Activity 页）、MCP 多 Agent 开场感知与 CLI 自动化脚本；同时界定它与 K10（`read_log`）、隐私删除、备份恢复/导入、以及长轮询和外围 Webhook 派发（Discussion #996）的边界。

结论：

1. **概念统一为 `activity`**。把 #208（连接实例 slot 级操作流）、#869（用户会话全账号操作流）与 #863（slot 内哪些表变了）合并为同一个只读契约操作 **`activity`**，分两种模式：`feed`（操作流）与 `tables`（表级变化汇总）。
2. **只读事件头与元数据块，零业务行值**。条目只含操作号、记录时刻、slot、主体、操作种类、触碰的表 ID、条目计数与事项类型，不含任何字段值、行 ID、`task` 或源数据摘录。隐私删除后历史条目逐字节不变，不会留下空洞，也不会因隐私删除要求下游回撤。
3. **游标用持久位置 `{seq, restore_count}`，不用短期签名句柄**。正序消费支持 `after: {seq, restore_count} | "end"` 与可选 `wait_ms` 长轮询；倒序浏览支持 `before: {seq, restore_count}` 给查看界面 Activity 页翻页。恢复或导入导致 `restore_count` 变化时，一律报 `handle_expired`（`reason: "restored"`），附带当前末端位置，不静默跳事件。
4. **`catalog` 的 `list` 档补出 `caller`**（`actor`、`kind`、`scopes`、`slots`），让连接实例在首次写入前就知道自己是谁，配合 `activity` 的 `exclude_actor`（或 MCP/CLI 的 `exclude_self`）过滤自身操作。
5. **修订 K10 表述**：不读任何行或实体版本、不读源数据原文、不登记 `sv` 的只读元数据操作（`activity` 与已有 `notices`）不记入 `read_log`，也不更新 `last_read`。
6. **表级变化查询（`mode: "tables"`）由 `apply` 增量维护，代价恒定 `O(表数)`**，与 #868 的表概况增量维护共用一张 `(b)` 类物化表并参与对拍。
7. **外化面克制起步**：HTTP 全量开放（含长轮询）；MCP 新增 1 个轻量工具 `activity_list`（≤ 500 tokens 摘要，默认排除自身）；CLI 对应 `saveslot activity list`（带 `--follow` 输出 NDJSON）与 `saveslot activity tables`。服务端持久化订阅、Webhook 重试队列留在核心服务之外（Discussion #996）；无状态 HTTP SSE 暂不纳入首批，留待 #997 后续评估。

---

## 1. 现在的状况

- **定位留了口子，但缺少统一操作。** [`01-positioning.md`](../../spec/01-positioning.md) 与 [`04-write-and-read.md`](../../spec/03-data-model/04-write-and-read.md)「变化告知」约定 saveslot 提供变化告知的能力，由产品决定如何使用。目前调用方要了解"最近变了什么"，只能逐表调 `history` 的 `changes`（要求指定 `table`，会读出前后值并写入 `read_log`），或靠仅限用户会话的 `log.end` / `export`（前者只给一个租户末端序号，后者是导出机制）。
- **三个需求同源但分散：**
  - #208：连接实例（可能只读、且限定 slot 范围）需要知道可见 slot 里某个位置之后发生了哪些操作，并能跨进程断点续读；同时缺少得知自身连接实例 ID 的途径。
  - #869：网页查看界面（[`viewer-and-artifacts.md`](viewer-and-artifacts.md)）的 Activity 页需要面向用户会话的全账号时间序操作流，带主体与触碰的表，能按最新在前翻页。
  - #863：应用刷新一个 slot 的视图时，需要一次调用知道某操作号之后该 slot 哪些表有变化，代价只随表数、不随行数增长。
- **K10 现有措辞覆盖所有契约读取操作。** [`02-architecture.md`](../../spec/02-architecture.md) K10 写"契约里的读取操作记入 `read_log`"，目前仅对生成 MCP `instructions` 写了例外；`notices` 实际上也不写 `read_log`，尚未在 K10 中明文界定元数据读操作的边界。
- **表与日志结构已具备大部分条件。** `log_events` 已有 `seq`、`op`（头事件满足 `seq = op`）、`type`、`actor`、`at`、`slot`、`target_table` 及索引 `log_events_slot (slot, seq)`、`log_events_op (op)`；但尚无按 `seq = op` 的头事件局部索引，也无按表维护最近操作号的物化表。
- **MCP 与 CLI 命名规则。** [`05-surfaces.md`](../../spec/05-surfaces.md) 第 1 节与 [`06-cli.md`](../../spec/06-cli.md) 第 4 节约定工具名是「组_动作」，与 CLI 命令 `saveslot <组> <动作>` 一一对应；CLI 独有命令需列入无 MCP 对应清单。

---

## 2. 契约操作 `activity`

在 [`04-contract.md`](../../spec/04-contract.md) 与 [`04-contract-types.md`](../../spec/04-contract-types.md) 新增只读操作 `activity`，所需 scope 为 `saveslot.read`。两种模式共享同一权限模型与游标语义。

### 2.1 `mode: "feed"`（操作流，合并 #208 与 #869）

```ts
interface ActivityPosition {
  seq: Seq;
  restore_count: number;
}

interface ActivityFeedParams extends CommonParams {
  mode?: "feed";                                  // 默认 "feed"
  slot?: SlotName;                                // 可选：只看这一个 slot（须在可见范围内，否则 not_found）
  order?: "asc" | "desc";                         // 默认 "asc"（消费/追平）；"desc" 供查看界面倒序翻页
  after?: ActivityPosition | "end";               // 仅 order: "asc"；与 before 互斥
  before?: ActivityPosition;                      // 仅 order: "desc"；与 after 互斥
  exclude_actor?: PrincipalId;                    // 可选：排除某个主体的操作（典型值：调用方自身）
  include_principals?: boolean;                   // 仅用户会话可用：是否包含主体登记/改名/改范围/吊销事件；默认 false
  limit?: number;                                 // 默认 50，上限 200
  wait_ms?: number;                               // 仅 order: "asc" 且在 HTTP 开放：0–30000，默认 0（不等待）
}

type ActivityKind =
  | "write"
  | "resolve"
  | "schema_change"
  | "slot"
  | "deletion"
  | "principal"
  | "tenant";

interface ActivityEntry {
  seq: Seq;                                       // 操作号（头事件的 seq）
  at: Instant;                                    // 头事件的记录时刻
  slot_id: SlotId | null;                         // 租户/主体级事件为 null
  slot?: UntrustedText;                           // 该 slot 当前仍在且未整体删除时给出当前名字；已移除或整体删除时省略
  actor: {
    id: PrincipalId;
    kind: "user" | "connection" | "system";
    name?: UntrustedText;                         // 连接实例当前名字（有则给）；user / system 不给
  };
  kind: ActivityKind;
  event_type: string;                             // 头事件的 type（09 §6.1），供程序精确区分
  tables: Array<{
    table_id: TableId;
    name?: UntrustedText;                         // 该表在当前版本仍在时给出当前表名；已删表或整体删 slot 时省略
  }>;
  item_count: number;                             // 该操作下事件头统计的受影响基础写入/事项/对象条目数
  item_kinds?: PendingType[];                     // 若本操作新开、合并或关闭了待处理事项，列出涉及的事项类型（去重）
}

interface ActivityFeedResult extends CommonResult {
  mode: "feed";
  restore_count: number;                          // 当前租户的恢复次数
  head_seq: Seq;                                  // 本次读快照下日志末端操作号
  entries: ActivityEntry[];
  next_position: ActivityPosition;                // order: "asc" 下一次继续传给 after 的位置（无新条目时等于当前扫描末端）
  has_more: boolean;
}
```

**关键规则：**

- **头事件到 `ActivityKind` 的全量映射**（覆盖 [`09-event-format.md`](../../spec/09-event-format.md) §6.1 全部头事件类型）：

  | 头事件 `type` | `kind` | 谁可见 | `tables` 来源 |
  |---|---|---|---|
  | `write.head` | `write` | 有该 `slot` 读权限的凭证 | 同 `op` 下 `write.base` 与 `write.derived` 事件头中的去重 `target_table` |
  | `item.resolved` | `resolve` | 有该 `slot` 读权限的凭证 | 同 `op` 下受影响的基础/派生表或事项元数据块里的 `table_id` |
  | `schema.draft_submitted`、`schema.confirmed`、`schema.rejected`、`schema.superseded`、`schema.migration_started`、`schema.switched`、`schema.migration_failed` | `schema_change` | 有该 `slot` 读权限的凭证 | 涉及的表 ID（无表级目标时为空数组） |
  | `slot.policy_set`、`slot.removed` | `slot` | 有该 `slot` 读权限的凭证 | 空数组 |
  | `deletion.confirmed`、`deletion.cancelled`、`deletion.executed` | `deletion` | 有该 `slot` 读权限的凭证 | 仅从事件头与元数据块可读出的表 ID（绝不读数据块）；整体删 slot 时为空数组 |
  | `principal.registered`、`principal.renamed`、`principal.scope_changed`、`principal.revoked` | `principal` | **仅用户会话**（且 `include_principals: true`） | 空数组 |
  | `tenant.genesis`、`tenant.restored`、`tenant.imported` | `tenant` | **仅用户会话**（且 `include_principals: true`） | 空数组 |

- **隐私与可见性约束：**
  - `ActivityEntry` 的核心事实字段（`seq`、`at`、`slot_id`、`actor.id`、`kind`、`event_type`、`tables[].table_id`、`item_count`、`item_kinds`）全部取自事件头与元数据块，**不读任何数据块**。隐私删除确认或到期执行后，历史上已经出现过的条目不会改变或消失。
  - 可选展示名（`slot`、`tables[].name`、`actor.name`）只是按当前目录与主体表附带的可读标签，属于不可信文本（`UntrustedText`），渲染进 MCP 或查看界面时按 [`05-surfaces.md`](../../spec/05-surfaces.md) 第 5 节包边界标记。slot 被整体删除或表被删掉后，展示名自然省略，不泄漏被删内容。
  - **连接实例绝不越界**：凭证限定到某几个 `slot` 时，范围外的 `slot` 以及 `slot` 为 `null` 的租户/主体级事件一律不返回；传了范围外的 `slot` 参数报 `not_found`（`slot`）；连接实例传 `include_principals: true` 报 `insufficient_scope`（`required_scope: "user_session"`）。
  - **`next_position` 推进规则（防泄漏）**：`order: "asc"` 扫描范围外 slot 的事件后，`next_position.seq` 仍可推进到当前快照可见的推进点或 `head_seq`，但若需要避免通过 `head_seq` 精确反推范围外活动频次，连接实例在没有命中可见条目时 `next_position` 推进至当前日志末端 `head_seq`（与现有 `ver` 和 `pos` 一样，操作号本就是租户全局序列）。
  - **`after: "end"`**：跳过历史，立即返回 `entries: []`、`next_position: { seq: head_seq, restore_count }`；若同时带 `wait_ms > 0`，从调用时刻的 `head_seq` 起等待新操作到达或超时。
- **恢复与导入后的位置校验：**
  - 传入 `after` 或 `before` 时，先核对 `restore_count === current_restore_count`。不相等（说明租户经历过备份恢复或导入，旧时间线可能已截断或补删），一律拒绝并报 **`handle_expired`（`reason: "restored"`）**，错误明细附带当前 `{ seq: head_seq, restore_count }`，不静默续读。
  - 若 `after.seq > head_seq`（在相同 `restore_count` 下出现超前位置，通常说明调用方传错了位置或发生未走恢复流程的回退），报 `invalid_argument`（`out_of_bounds`，`param: "after.seq"`）。

**不选的做法：**

- *把行 ID、修改前后的字段值放进条目。* 这会让 `activity` 落入隐私删除级联范围（历史条目会随删除改写），也会绕过 `read_log` 的字段级审计。要看具体值，调用方按条目给出的 `slot`、`tables` 和 `seq` 去调 `history`（`changes`）或 `query`。
- *复用 1 小时过期的签名分页句柄 `cur_…`。* 自动化脚本、同步连接器和离线重启后的 Agent 需要把位置持久化存几天甚至几周；显式 `{seq, restore_count}` 无密钥依赖、跨重启稳定，与 `ver` 的版本概念一致。
- *支持按表名过滤（`table` 参数）。* 第一版权限只到 slot 一级，表级过滤在表级权限落地前意义有限，且表名会随 schema 改名；调用方拿到条目里的 `tables` 自行筛选即可（与 #208 的非目标一致）。

---

### 2.2 `mode: "tables"`（slot 级表变化查询，落实 #863）

```ts
interface ActivityTablesParams extends CommonParams {
  mode: "tables";
  slot: SlotName;                                 // 必填；范围外报 not_found
  after?: ActivityPosition;                       // 可选；省略时返回该 slot 全部有写入记录的表的最新操作号
}

interface ActivityTablesResult extends CommonResult {
  mode: "tables";
  slot: UntrustedText;
  slot_id: SlotId;
  restore_count: number;
  head_seq: Seq;
  tables: Array<{
    table_id: TableId;
    table: UntrustedText;                         // 当前表名
    kind: "base" | "derived";                     // 外部只读表不在日志里，不列入
    last_op: Seq;                                 // 最近一次影响该表内容或结构的操作号
    last_at: Instant;
    last_actor: PrincipalId;
  }>;
}
```

**规则：**

- 传入 `after` 时先核对 `restore_count`（不符报 `handle_expired` / `restored`），再只返回 `last_op > after.seq` 的表；按 `last_op DESC` 排序。
- 查询直接读 `(b)` 类物化表 `table_activity`（第 6 节），代价恒定 `O(该 slot 的表数)`，不随行数或日志长度增长。
- 外部只读表（`linked`）没有日志事件，不出现在 `tables[]` 中。
- 涉及以下事件时更新对应表的 `last_op` / `last_at` / `last_actor`：`write.base`、`write.derived`、`schema.switched`（该切换增删改了该表或执行了 `backfill`）、`deletion.confirmed` / `deletion.cancelled` / `deletion.executed`（触及该表的逐条删除）。

---

## 3. `catalog` 补齐调用方身份 `caller`（#208）

在 `CatalogList`（`catalog` `level: "list"`）顶层新增可选只读字段 `caller`：

```ts
interface CatalogCaller {
  actor: PrincipalId;
  kind: "user" | "connection";
  name?: UntrustedText;                           // 连接实例的名字；用户会话不给
  scopes: Scope[];                                // 用户会话时给出全部 scope
  slots: "all" | SlotId[];                        // 凭证的可见 slot 范围
}
```

- **理由**：连接实例只持有不透明静态令牌或 OAuth 访问令牌，在发出第一次写入之前无从得知自己的 `PrincipalId`；`catalog`（`list`）本来就是每个客户端接入后的首个发现调用，把 `caller` 放在这里不需要额外加一个 `/v1/whoami` 操作，客户端拿到 `caller.actor` 即可直接传给 `activity` 的 `exclude_actor`。
- **MCP 渲染**：`slot_list` 仅在简短头部标出当前连接名与范围（如需），不额外拉长工具输出预算。

---

## 4. 长轮询（`wait_ms`）的进程与并发边界

长轮询属于服务层能力，**不进入内核**（[`02-architecture.md`](../../spec/02-architecture.md) §2、§5）：

1. **绝不持锁等待**：服务层先做一次普通短读事务；若已有满足条件的条目（或 `wait_ms === 0`），立即返回；若为空且 `wait_ms > 0`，先结束读事务、释放数据库连接，再在进程内 `ActivityNotifier`（按 `tenant_id` 索引的 waiter 集合）上挂起等待。
2. **写后唤醒**：每次对 `tenant_id` 的写事务提交并成功落盘后（`write`、`resolve`、`schema_draft`、`delete`、主体与策略写操作），服务层调用 `notifier.wake(tenant_id, head_seq)` 唤醒所有等待中的 waiter，再开一次短读事务取数返回。
3. **连接与下线清理**：客户端断开、超时到达、或服务收到下线信号进入 drain（[`06-cli.md`](../../spec/06-cli.md) §4.1 `server start`）时立即摘除 waiter 并干净结束响应，不拖慢下线。
4. **限流与并发防护**：
   - `wait_ms` 上限 30,000 ms（超出报 `invalid_argument`）；
   - 等待中的长轮询连接单独设每租户并发上限（如默认每租户最多 8 条挂起长轮询，超出回 `rate_limited` / `busy`），**不占满普通请求的 `SAVESLOT_TENANT_REQUESTS_MAX` 计算额度**，防止几个挂起连接饿死正常读写；
   - **空闲租户关闭**：服务器模式下，有活跃长轮询的租户超过 30 秒自然结束本次请求；客户端重连会正常走认证与租户打开，不强行钉死冷租户。
5. **多进程服务器模式**：本进程未发生写提交时，如果部署配置了跨进程唤醒通道（后续可复用 PostgreSQL `LISTEN/NOTIFY`，仅广播 `{tenant_id, seq}`，不含内容），收到通知即唤醒；未配置时按 2,000 ms 间隔低频复查直到超时。

---

## 5. K10 不变量与 `read_log` 边界

[`02-architecture.md`](../../spec/02-architecture.md) K10 补充如下明确条款（不改变既有读取操作的审计语义）：

> 只读取事件头与元数据、不读取任何行或实体版本、不读取源数据原文、也不登记 `sv` 的契约只读操作（当前为 `activity`）不记入 `read_log`，也不更新 `last_read`；响应附带的 `notices` 同理。

**理由：**

- `activity` 不返回行值、不返回 `ver`、不返回 `sv`，不能作为写入的 `ver`/`sv` 兜底，也不影响 `history`（`changes`）的 `my_last_read` 或纠错影响查询 `possibly_affected`；
- 后台脚本、查看界面和 Agent 会话开场高频调用 `activity`（含长轮询）时，写入 `read_log` 既无审计价值又会制造无意义的写入放大。
- `activity` 请求仍照常计入服务层调用记录（`SAVESLOT_CALL_RECORDS`）与限流统计。

---

## 6. 存储格式与对拍

趁 0.6.0 租户存储格式升级（与 #613、#868、#999 合并在同一次格式步进中完成），新增两处存储对象：

1. **`log_events` 头事件局部索引**（归属现有 `(a)` 类表的索引）：
   ```sql
   CREATE INDEX log_events_head ON log_events (seq) WHERE seq = op;
   CREATE INDEX log_events_head_slot ON log_events (slot, seq) WHERE seq = op;
   ```
   确保无论单次写入包含多少行子事件，`activity`（`mode: "feed"`）的分页扫描只碰头事件行。
2. **`table_activity` 物化表**（`(b)` 类物化状态，仅由 `apply` 维护，参与 `log.reconcile` 逐行对拍）：
   ```sql
   CREATE TABLE table_activity (
     table_id TEXT COLLATE "C" PRIMARY KEY,
     slot_id TEXT COLLATE "C" NOT NULL,
     last_op BIGINT NOT NULL,
     last_at TEXT COLLATE "C" NOT NULL,
     last_actor TEXT COLLATE "C" NOT NULL
   );
   CREATE INDEX table_activity_slot ON table_activity (slot_id, last_op DESC);
   ```
   - 升级步骤直接从已有 `log_events` 回填；整表或整 slot 被删除（`slot.removed` / 整个 slot 墓碑）时由 `apply` 清理对应行；
   - 若 #868 的表概况物化表在同版本落地，可直接与 `table_activity` 合表（或共享同一 `apply` 更新挂钩），避免双写维护。

---

## 7. 外化面：HTTP、MCP 与 CLI

### 7.1 HTTP（[`05-surfaces.md`](../../spec/05-surfaces.md) §14）

| 端点 | 操作 | 查询参数 | 所需 scope | 状态码 |
|---|---|---|---|---|
| `GET /v1/activity` | `activity`（`mode: "feed"`） | `slot`、`order`、`after`（`"<seq>:<restore_count>"` 或 `"end"`）、`before`（`"<seq>:<restore_count>"`）、`exclude_actor`、`include_principals`、`limit`、`wait_ms` | `saveslot.read` | 200 |
| `GET /v1/slots/{slot}/activity/tables` | `activity`（`mode: "tables"`） | `after`（`"<seq>:<restore_count>"`） | `saveslot.read` | 200 |

- 位置在查询字符串中编码为 `<seq>:<restore_count>`（例如 `after=120:0` 或 `after=end`），避免在 GET 查询串里传 JSON；不合语法报 `invalid_argument`（`malformed`）。
- 410 `handle_expired`（`reason: "restored"`）与现有错误状态码表保持完全一致。

### 7.2 MCP（[`05-surfaces.md`](../../spec/05-surfaces.md) §1、§2、#997）

新增 1 个只读工具 **`activity_list`**（组 `activity`，动作 `list`，与 CLI `saveslot activity list` 一一对应）：

- **定位**：给 Agent 在会话开场或执行多步任务前，一次调用了解"最近谁改了哪些表、有没有新产生的待处理事项"，避免逐表扫 `history_changes`。
- **入参**（遵循严格 `inputSchema` 方言，全可选）：
  - `slot?: string`（限定某个 slot；省略时查全部可见 slot）
  - `since_op?: number`（可选操作号下界；省略时返回最近 10 条摘要）
  - `exclude_self?: boolean`（默认 `true`，服务端自动按当前连接实例 ID 过滤自身操作）
  - `limit?: number`（默认 10，上限 30）
- **输出**：严格控在约 500 tokens 以内的紧凑文本（顶部一行列出当前 `head_seq` 与本凭证最近变动表概要，下方逐条列出操作号、时刻、主体、操作种类与涉及表名），带不可信边界标记（slot 名、表名、连接名），不含任何行值；不暴露 `wait_ms`（MCP 工具调用不做长轮询阻塞模型回合）。
- **待审命名备选**：若希望不新开 `activity` 工具组、并入现有 `slot` 组，可命名为 `slot_activity`（对应 CLI `saveslot slot activity`）。本决定推荐 `activity_list`，理由是用户会话与全账号视角下的活动不局限于单一 slot，且与 HTTP `/v1/activity`、CLI `saveslot activity`、查看界面 Activity 页在全栈统一为同一个名词 `activity`。

### 7.3 CLI（[`06-cli.md`](../../spec/06-cli.md) §4、#997）

- **`saveslot activity list`**（与 MCP `activity_list` 一一对应；支持用户会话与 `SAVESLOT_TOKEN` 连接实例令牌）：
  - 常用参数：`--slot <名字>`、`--after <seq>:<rc>|end`、`--before <seq>:<rc>`、`--order asc|desc`、`--exclude-self`、`--include-principals`（仅用户会话）、`--limit <n>`、`--json`。
  - **CLI 专有流式参数 `--follow`**：在 `order: asc` 下循环使用 `wait_ms=25000` 长轮询，每收到一条条目输出一行紧凑文本（或 `--json` 下每条一行 NDJSON，含 `position` 字段便于外部脚本持久化断点）；遇到 `handle_expired`（`restored`）时向标准错误打印新旧 `restore_count` 并以非零退出码退出，不静默续跑。
- **`saveslot activity tables <slot> [--after <seq>:<rc>]`**（列入 `06-cli.md` §4「没有 MCP 对应的命令」）：面向脚本与连接器的 `O(表数)` 表变化检查。

---

## 8. 走一遍

- **两个 Agent 协作同一 slot。** Agent A 写入 `health.runs`（`seq: 42`），Agent B 新会话开场调用 `activity_list`（默认 `exclude_self: true`）：立即看到 `#42` 由 `Agent A` 写入了 `health.runs`；若关心细节，再针对 `health.runs` 调 `record_read` 或 `history_changes`。全程 `activity_list` 不写 `read_log`，也不污染 Agent B 的 `my_last_read`。
- **隐私删除后的历史条目。** Agent A 写入一条带敏感来源的记录（`seq: 50`），之后用户确认并执行隐私删除（`seq: 60` 确认、`seq: 65` 墓碑）。订阅方重放 `#50`：条目里的 `seq`、`at`、`slot_id`、`actor.id`、`kind: "write"`、`tables: [t1]`、`item_count: 1` 与删除前逐字节一致；任何被删原文和字段值从未出现在条目中。
- **备份恢复后的游标失效。** 本地脚本记录了上次消费位置 `100:0`；租户从备份恢复后 `restore_count` 变为 `1`。脚本重启后请求 `GET /v1/activity?after=100:0` → 返回 410 `handle_expired`（`reason: "restored"`），附带当前 `restore_count: 1` 与 `head_seq`。脚本感知时间线重置，主动做一次全量重读并更新游标。
- **限定 slot 范围的连接实例。** 连接实例 C 只能看 `health`；用户和别的 Agent 在 `ledger` 做了 20 次写入，又新建了一个连接实例 D。C 调 `GET /v1/activity?after=0:0` 返回空条目，不出现 `ledger` 的任何 ID、名字或主体事件。
- **查看界面 Activity 页。** 网页控制台持用户会话调用 `GET /v1/activity?order=desc&include_principals=true&limit=50`，一次拉取全账号按时间倒序的操作列表，用户点开某条写入再按需请求 `history`（`changes`）看前后值。

---

## 9. 不在这份决定里

- **持久化服务端订阅、推送与出站 Webhook 派发**：保留在核心服务之外，由独立外围消费者消费 `GET /v1/activity` 游标流实现（见 Discussion #996）。
- **无状态 HTTP SSE 传输**：本批先以 `wait_ms` 长轮询覆盖实时场景；是否另加复用同一 `{seq, restore_count}` 游标的 SSE 端点，留待 #997 后续评估。
- **在条目里返回行 ID、字段前后值或源数据摘录**：这些继续归属 `query` 与 `history`。
- **按表过滤与表级权限裁剪**：留待表级权限落地时一并定义。
- **连接实例的 `session` 字段展示**：待 #52 第二步（0.7.0）开始落账 `session` 后，视隐私策略决定是否作为可选元数据或独立查询提供。

---

## 10. 它改了哪些已有的规定

两版规格（`docs/zh-CN/spec/` 与 `docs/spec/`）同步更新：

- **[`02-architecture.md`](../../spec/02-architecture.md)**：K10 明确元数据读操作不记 `read_log`；§8 存储格式清单新增 `table_activity` 与 `log_events` 两条局部索引。
- **[`03-data-model/02-integrity-and-records.md`](../../spec/03-data-model/02-integrity-and-records.md)**：「读取记录：read_log」列明 `activity` 不写读取记录。
- **[`03-data-model/04-write-and-read.md`](../../spec/03-data-model/04-write-and-read.md)**：「变化告知」补充 `activity`（操作流与表级变化查询）与 `history`（`changes`）的分工。
- **[`04-contract.md`](../../spec/04-contract.md)** 与 **[`04-contract-types.md`](../../spec/04-contract-types.md)**：操作一览与类型定义新增 `activity`（`feed` / `tables`）；`CatalogList` 新增 `caller`；错误对照表补充 `activity` 的错误集（含 `handle_expired` / `restored`）。
- **[`05-surfaces.md`](../../spec/05-surfaces.md)**：§1 工具表新增 `activity_list`；§2 记录 MCP 收窄项（不暴露 `wait_ms` 与 `include_principals`）；§14 新增两条 HTTP 端点与查询串位置编码。
- **[`06-cli.md`](../../spec/06-cli.md)**：§4 新增 `saveslot activity list`（含 `--follow`）与 `saveslot activity tables`（列入无 MCP 对应清单）。
- **[`07-scope-v1.md`](../../spec/07-scope-v1.md)**：记录 `activity` 的纳入版本与非目标。
- **讲解**（`docs/zh-CN/guide/` 与 `docs/guide/`）：补充多 Agent 感知与脚本订阅示例。

---

## 11. 怎么验

- **权限隔离**：限定 slot 范围的连接实例调用 `activity`（`feed` 与 `tables`），范围外的 slot、表与主体事件一律不出现；传范围外 `slot` 报 `not_found`；传 `include_principals: true` 报 `insufficient_scope`。
- **隐私删除不变性**：写入 → 读 `activity`（`feed`）→ 确认隐私删除 → 到期执行墓碑 → 再次读同一范围的 `activity`（`feed`），核心字段逐字节相同，且被删内容与字段值绝不出现。
- **恢复与导入游标失效**：备份恢复或导入后，携带旧 `restore_count` 调用 `activity`（`feed` 与 `tables`）必报 `handle_expired`（`reason: "restored"`），附带新 `restore_count`。
- **K10 与 `read_log` 零影响**：反复调用 `activity`（含长轮询与 MCP `activity_list`）前后，`reads.list`、`read_log` 行数、`last_read` 与 `history`（`changes`，`since: "my_last_read"`）完全不变。
- **`O(表数)` 与对拍一致性**：`table_activity` 在写入、派生刷新、schema 切换、删除确认/撤回/执行后与从空存储重放逐行一致（PGlite 与 PostgreSQL 双后端对拍通过）；查询 `mode: "tables"` 的读取行数只随表数变化，不随业务表行数增长。
- **长轮询健壮性**：等待中不占用租户写锁（并发写入正常提交并立即唤醒等待方）；超时干净返回空数组与最新 `next_position`；客户端断开与服务下线时立即清理 waiter。
- **CLI 与 MCP 契约**：`saveslot activity list --follow --json` 断线后用上次输出的 `position` 重连不重不漏；MCP `activity_list` 的 golden description、token 预算与不可信边界标记全部通过测试。

---

## 12. 分步交付

1. **PR 1（本决定稿）**：评审确认 `activity` 统一命名、K10 措辞、游标与错误码选择、以及 MCP 工具名（`activity_list` vs `slot_activity`）。
2. **PR 2（双语规格）**：按第 10 节同步更新 `docs/zh-CN/spec/` 与 `docs/spec/` 及讲解文档。
3. **PR 3（内核与服务层）**：`contract-core` / `contract` 类型、`apply` 维护 `table_activity`、0.6.0 存储格式升级步骤与索引、`kernel` 实现 `activity` 与 `catalog.caller`、`service` 实现权限裁剪与进程内 `ActivityNotifier` 长轮询，及双后端对拍与固定用例。
4. **PR 4（外化面）**：`server`（HTTP 端点、MCP `activity_list` 与 golden 文件）、`client`、`cli`（`saveslot activity list --follow` 与 `saveslot activity tables`）。
