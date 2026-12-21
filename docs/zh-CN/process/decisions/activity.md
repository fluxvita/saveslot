# 决定：活动（`activity`）——操作流、表级变化查询与外化消费面

> 待审。改动面：
> - **内核不变量（K10）**：明确只读事件头与元数据、不读任何行或实体版本、不读源数据原文、不登记 `sv` 的只读契约操作（当前为 `activity`）不记入 `read_log`，也不更新 `last_read`；同时以每主体仅一行的 `(c)` 类状态 `activity_last_seen` 向用户保留轻量可见痕迹（第 5 节）。
> - **操作契约**：新增只读操作 `activity`（两种模式：`feed` 操作流、`tables` 表级变化查询）；`catalog` 的 `list` 档新增调用方身份 `caller`；`connections.list` 新增可选 `last_activity_at`（第 2、3、5 节）。不新增错误码与错误原因码：恢复或导入后游标失效复用 `handle_expired`（`reason: "restored"`，明细新增 `current`），全范围凭证的超前位置复用 `invalid_argument`（`reason: "malformed"`），长轮询满限复用 `rate_limited`（`reason: "busy"`）。
> - **事件格式不改**：`activity` 只读现有事件头与元数据块，不新增事件类型，不抬高任何事件的 `v`。规格 PR 顺手补齐 [`09-event-format.md`](../../spec/09-event-format.md) §4.1 头事件表遗漏的 `slot.removed`。
> - **存储格式**：并入 0.6.0 的同一次租户存储格式升级（与 #613、#868、#999 打包）——在 `log_events` 上加两条头事件局部索引，由 `apply` 维护一张 `(b)` 类物化表摘要 `table_activity`（参与 `log.reconcile` 对拍），并新增 `(c)` 类轻量表 `activity_last_seen`（第 6 节）。
> - **外化面**：首批落地 HTTP（`GET /v1/activity`、`GET /v1/slots/{slot}/activity/tables`）与 CLI（`saveslot activity list` 含 `--follow`、`saveslot activity tables`）；MCP 工具定名为 **`activity_list`**，留待 `10-evals` §14.5 主动评测验证净收益并定下工具列表预算后再纳入默认 scope（第 7 节）。
> - **讲解**：更新变化告知、CLI 与集成章节（两版同步）。
>
> 审过之后按第 12 节落进规格与代码。

要定的（#208、#863、#869、#997）：把散落在多处的"谁在什么时候改了哪些表"收敛成统一的 **`activity`** 概念——一套契约同时服务连接实例、用户会话（查看界面 Activity 页）、CLI 自动化脚本与后续的 MCP 消费面；同时界定它与 K10（`read_log`）、隐私删除、整个 slot 删除、备份恢复/导入、限定范围凭证防侧信道、长轮询并发、MCP 工具列表预算以及外围 Webhook 派发（Discussion #996）的边界。

结论：

1. **概念统一为 `activity`**。把 #208（连接实例 slot 级操作流）、#869（用户会话全账号操作流）与 #863（slot 内哪些表变了）合并为同一个只读契约操作 **`activity`**，分两种模式：`feed`（操作流）与 `tables`（表级变化汇总）。
2. **只读事件头与元数据块，零业务行值**。条目只含操作号、记录时刻、slot、主体、操作种类、触碰的表 ID、按事件头/元数据定义的可选条目数与事项类型，不含任何字段值、行 ID、`task` 或源数据摘录。隐私删除后历史条目核心字段逐字节不变；整个 slot 被冻结或墓碑删除后，该 slot 的历史条目不再对任何主体返回（仅用户会话可见该删除操作自身）。
3. **限定范围凭证严格零泄漏范围外活动**。对限定了 slot 范围的凭证，`head_seq`、空响应 `next_position` 与 `handle_expired`（`restored`）里的 `current.seq` 一律只取**该凭证可见操作中的最大操作号**（绝不返回全租户末端）；传入超过可见末端的位置也不报错、按空读返回，彻底关闭范围外时序侧信道与二分探测预言机。
4. **游标用持久位置 `{seq, restore_count}`，不用短期签名句柄**。`order: "asc"` 省略 `after` 从日志头开始、传 `after: "end"` 从末端开始，带 `wait_ms` 时有至少一条可见条目即返回；`order: "desc"` 省略 `before` 从 `head_seq` 倒序翻页。恢复或导入导致 `restore_count` 变化时，一律报 `handle_expired`（`reason: "restored"`），不静默跳事件。
5. **`catalog` 的 `list` 档补出 `caller`**（`actor`、`kind`、`scopes`、`slots`），让连接实例在首次写入前就知道自己是谁，配合 `activity` 的 `exclude_actor` 过滤自身操作；MCP `slot_list` 不渲染 `caller`，不改动其文本与预算。
6. **修订 K10 表述并保留轻量用户可见审计痕迹**：不读任何行或实体版本、不读源数据原文、不登记 `sv` 的只读元数据操作（`activity` 与已有 `notices`）不记入 `read_log`，也不更新 `last_read`；`catalog` 照旧记入 `read_log`。同时用每主体仅一行的 `(c)` 类状态 `activity_last_seen` 在本机与服务器模式均向用户展示各连接最近调用 `activity` 的时刻。
7. **表级变化查询（`mode: "tables"`）由 `apply` 增量维护，代价恒定 `O(表数)`**，与 #613、#868、#999 并入 0.6.0 的同一次存储格式升级并参与对拍。
8. **外化面分批落地**：首批先发 HTTP 与 CLI（`saveslot activity list` 带 `--follow`、`saveslot activity tables`）；MCP 工具定名为 **`activity_list`**（与 `saveslot activity list` 共用同一套 `<seq>:<restore_count>` 位置参数），待 `10-evals` §14.5 评测证明净收益大于工具列表 token 成本后再启用。服务端持久化订阅、Webhook 重试队列留在核心服务之外（Discussion #996）；无状态 HTTP SSE 暂不纳入首批，留待 #997 后续评估。

---

## 1. 现在的状况

- **定位留了口子，但缺少统一操作。** [`01-positioning.md`](../../spec/01-positioning.md) 与 [`04-write-and-read.md`](../../spec/03-data-model/04-write-and-read.md)「变化告知」约定 saveslot 提供变化告知的能力，由产品决定如何使用。目前调用方要了解"最近变了什么"，只能逐表调 `history` 的 `changes`（要求指定 `table`，会读出前后值并写入 `read_log`），或靠仅限用户会话的 `log.end` / `export`（[`06-cli.md`](../../spec/06-cli.md) 8.3 刻意不把 `log.end` 给连接实例，因为最后一次写入时刻属于数据的活动信息）。
- **三个需求同源但分散：**
  - #208：连接实例（可能只读、且限定 slot 范围）需要知道可见 slot 里某个位置之后发生了哪些操作，并能跨进程断点续读；同时缺少得知自身连接实例 ID 的途径。
  - #869：网页查看界面（[`viewer-and-artifacts.md`](viewer-and-artifacts.md)）的 Activity 页需要面向用户会话的全账号时间序操作流，带主体与触碰的表，能按最新在前翻页。
  - #863：应用刷新一个 slot 的视图时，需要一次调用知道某操作号之后该 slot 哪些表有变化，代价只随表数、不随行数增长。
- **K10 现有措辞覆盖所有契约读取操作。** [`02-architecture.md`](../../spec/02-architecture.md) K10 写"契约里的读取操作记入 `read_log`"，目前仅对生成 MCP `instructions` 写了例外；`notices` 实际上也不写 `read_log`，尚未在 K10 中明文界定元数据读操作的边界。
- **表与日志结构已具备大部分条件。** `log_events` 已有 `seq`、`op`（头事件满足 `seq = op`）、`type`、`actor`、`at`、`slot`、`target_table` 及索引 `log_events_slot (slot, seq)`、`log_events_op (op)`；但尚无按 `seq = op` 的头事件局部索引，也无按表维护最近操作号的物化表。
- **MCP 与 CLI 命名与预算规则。** [`05-surfaces.md`](../../spec/05-surfaces.md) 第 1 节与 [`06-cli.md`](../../spec/06-cli.md) 第 4 节约定工具名是「组_动作」，与 CLI 命令 `saveslot <组> <动作>` 参数和文本一一对应；无 MCP 对应的 CLI 命令需列入清单；默认 scope 下的工具列表受 [`05-surfaces.md`](../../spec/05-surfaces.md) 第 9 节的 token 硬上限约束（6,570 / 6,870 / 7,700）。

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
  after?: ActivityPosition | "end";               // 仅 order: "asc"；与 before 互斥；省略时从日志头 {seq: 0, restore_count: 当前值} 起
  before?: ActivityPosition;                      // 仅 order: "desc"；与 after 互斥；省略时从 head_seq 起倒序
  exclude_actor?: PrincipalId;                    // 可选：排除某个主体的操作（典型值：调用方自身）
  include_principals?: boolean;                   // 仅用户会话可用：是否包含主体与租户级事件；默认 false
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
  slot?: SlotName;                                // 受限 ASCII 标识，不在不可信边界内；该 slot 当前仍在且未冻结/删除时给出，否则省略
  actor: {
    id: PrincipalId;
    kind: "user" | "connection" | "system";
    name?: UntrustedText;                         // 连接实例当前名字（有则给），不可信文本；user / system 不给
  };
  kind: ActivityKind;
  event_type: string;                             // 头事件的 type（09 §4.1），供程序精确区分
  tables: Array<{
    table_id: TableId;
    name?: TableName;                             // 受限 ASCII 标识，不在不可信边界内；该表当前仍在时给出，已删表时省略
  }>;
  item_count?: number;                            // 仅对事件头/元数据块有明确计数的种类给出（见下表），其余省略
  item_kinds?: PendingType[];                     // 若本操作新开、合并或关闭了待处理事项，列出涉及的事项类型（去重）
}

interface ActivityFeedResult extends CommonResult {
  mode: "feed";
  restore_count: number;                          // 当前租户的恢复次数
  head_seq: Seq;                                  // 用户会话与全 slot 凭证：快照日志末端操作号；限定 slot 范围凭证：其可见操作中的最大操作号（无则为 0）
  entries: ActivityEntry[];
  next_position: ActivityPosition;                // order: "asc" 下一次继续传给 after 的位置（见下方推进规则）
  has_more: boolean;
}
```

**关键规则：**

- **头事件到 `ActivityKind`、`tables` 与 `item_count` 的映射**（严格对应 [`09-event-format.md`](../../spec/09-event-format.md) §4.1 的全部头事件；非头事件如 `schema.compiled`、`schema.confirmed`、`schema.rejected`、`schema.superseded`、`schema.migration_started`、`source.recorded`、`premise.changed`、`item.created` 等永远不会单独成为条目——例如确认或拒绝 schema 草稿是 `item.resolved` 操作，对应 `kind: "resolve"`；另 `slot.removed` 按 09 §4.1 `ctx` 段为头事件但漏列在 §4.1 头事件表中，随规格 PR 一并补齐）：

  | 头事件 `type`（09 §4.1） | `kind` | 谁可见 | `tables` 来源（仅头与元数据块） | `item_count` 口径（仅头与元数据块） |
  |---|---|---|---|---|
  | `write.head` | `write` | 有该 `slot` 读权限的凭证 | 同 `op` 下 `write.head` 的 `ops/<i>/target.table` 与 `write.derived` 事件头的 `target_table`（去重） | 进了事件的 op 数（`write.head` 中 `ops/<i>/target` 元数据块的个数，≥ 1） |
  | `item.resolved` | `resolve` | 有该 `slot` 读权限的凭证 | 同 `op` 下受影响的 `write.base` / `write.derived` 事件头 `target_table`，或被解决事项元数据块里的 `table_id` | 固定 `1` |
  | `schema.draft_submitted`、`schema.switched`、`schema.migration_failed` | `schema_change` | 有该 `slot` 读权限的凭证 | 涉及的表 ID（由对应元数据块可读出时列出；无表级目标时为空数组） | 省略 |
  | `slot.policy_set`（仅 `v ≥ 2`；`v = 1` 属于 `schema.draft_submitted` 操作，不是头事件）、`slot.removed` | `slot` | 有该 `slot` 读权限的凭证 | 空数组 | 省略 |
  | `deletion.confirmed`、`deletion.cancelled` | `deletion` | 逐条删除：有该 `slot` 读权限的凭证；整体删 slot：**仅用户会话** | 逐条删除：元数据块 `results/<k>/target.table` 与同 `op` 下 `write.derived` 的 `target_table`（去重）；整体删 slot：空数组 | 逐条删除：`results/<k>/target` 元数据块的个数（受影响行数/实体数）；整体删 slot：省略 |
  | `deletion.executed` | `deletion` | 逐条删除：有该 `slot` 读权限的凭证；整体删 slot：**仅用户会话** | 空数组（墓碑不改当前业务状态，元数据 `positions` 仅列块地址） | 省略（不把被清块数当作行数） |
  | `principal.registered`、`principal.renamed`、`principal.scope_changed`、`principal.revoked` | `principal` | **仅用户会话**（且 `include_principals: true`） | 空数组 | 省略 |
  | `tenant.genesis`、`tenant.restored`、`tenant.imported` | `tenant` | **仅用户会话**（且 `include_principals: true`） | 空数组 | 省略 |

- **默认值与返回条件：**
  - `order: "asc"` 省略 `after`：等价于 `{ seq: 0, restore_count: current_restore_count }`，从日志开头正序读取；要从当前末端开始追平，须显式传 `after: "end"`。
  - `order: "desc"` 省略 `before`：从本次读快照对应的 `head_seq` 起倒序读取（最新在前）。
  - 带 `wait_ms > 0`（仅 `order: "asc"` 允许；`order: "desc"` 带非零 `wait_ms` 报 `invalid_argument` / `mutually_exclusive`）：只要快照中存在**至少 1 条**对调用方可见的匹配条目，立即返回（最多 `limit` 条），不等凑满 `limit`。
  - `after: "end"`：以调用时刻快照对应的 `head_seq` 为起点（限定范围凭证为其可见末端 `visible_head_seq`，后续任何落在可见范围的新操作序号必然严格大于快照末端从而大于 `visible_head_seq`）；`wait_ms === 0` 时立即返回 `entries: []`、`next_position: { seq: head_seq, restore_count }`；`wait_ms > 0` 时从该起点起等待新可见条目到达或超时。
- **不可信文本边界（[`05-surfaces.md`](../../spec/05-surfaces.md) §5）：**
  - `slot` 名与 `table` 名是受限 ASCII 标识符，**位于不可信边界之外**（类型分别为 `SlotName`、`TableName`）；
  - 只有 `actor.name`（连接实例的名字）属于用户/客户端自由填写文本，类型为 `UntrustedText`，渲染时必须放进不可信边界。
- **隐私删除与整个 slot 删除的可见性：**
  - **逐条隐私删除**：条目核心字段全部取自事件头与元数据块，**不读任何数据块**。隐私删除确认或到期执行后，历史上已经出现过的条目核心字段逐字节不变。
  - **整个 slot 的删除（[`09-event-format.md`](../../spec/09-event-format.md) §5.9）**：一旦针对某个 slot 的整体删除被确认（宽限期冻结）或墓碑执行完成，09 规定该 slot 对读、写与目录均不存在、连同其记录一并删除。因此**该 slot 的全部历史条目（写入、解决、schema 变更、策略变更、表 ID、主体、条目计数等）不再对任何主体返回**（不论宽限期还是墓碑之后，也不计入 `head_seq`）；**唯一例外是仅对用户会话返回该次整体删除自身的 `deletion` 条目**（`deletion.confirmed`、`deletion.cancelled`、`deletion.executed`，其 `tables` 为空、`item_count` 省略）。若在宽限期内撤回该整体删除，该 slot 解冻，历史条目恢复可见。
- **限定范围凭证的隔离与防侧信道规则：**
  - **严格按可见 slot 过滤**：凭证限定到某几个 `slot` 时，范围外的 `slot`（含已冻结/已整体删除的 slot）以及 `slot_id` 为 `null` 的租户/主体级事件一律不返回；传范围外的 `slot` 参数报 `not_found`（`slot`）；连接实例传 `include_principals: true` 报 `insufficient_scope`（`required_scope: "user_session"`）。
  - **`head_seq` 与 `next_position` 绝不暴露全租户末端**：
    - 对**用户会话与范围为全部 slot 的凭证**：`head_seq` 是本次读快照下的全租户日志末端；有返回条目时 `next_position` 为末条条目的 `{seq, restore_count}`，空响应时为 `{seq: head_seq, restore_count}`。
    - 对**限定 slot 范围的凭证**：`head_seq` 始终是**该凭证可见操作中的最大操作号**（不超过本次读快照，借助局部索引 `log_events_head_slot` 按可见 slot 数 `O(可见 slot 数)` 求出，无可见操作时为 `0`），**绝不返回全租户末端**；长轮询被唤醒时重读，仅在出现 ≥ 1 条可见匹配条目或 `wait_ms` 超时时返回；空响应时 `next_position` 为 `{seq: visible_head_seq, restore_count}`（若调用方传入的 `after.seq > visible_head_seq`，则原样回显调用方传入的 `after`，不倒退）。由此限定范围凭证即使以 `wait_ms: 0` 高频轮询，也完全观测不到范围外 slot 的写入发生与时序。
  - **位置超前校验（消除二分探测预言机）**：
    - `seq < 0` 对所有调用方一律报 `invalid_argument`（`reason: "malformed"`，`param: "after.seq"` / `"before.seq"`）。
    - **用户会话与全 slot 凭证**：在相同 `restore_count` 下，若 `after.seq > head_seq`，报 **`invalid_argument`（`reason: "malformed"`，`param: "after.seq"`）**。
    - **限定 slot 范围的凭证**：传入超过可见末端 `visible_head_seq` 的位置**不报错**——直接按空读返回（`entries: []`，`head_seq: visible_head_seq`，`next_position` 等于调用方传入的位置）。这同时避免了两点：一是防止限定范围凭证通过试探报错二分搜出全租户末端，二是凭证范围被收窄后，其原先合法保存的位置本来就可能高于新可见末端。
- **恢复与导入后的位置校验：**
  - 传入 `after` 或 `before` 时先核对 `restore_count === current_restore_count`。不相等时一律报 **`handle_expired`（`reason: "restored"`）**，错误明细附带 `current: { seq: head_seq, restore_count }`（限定范围凭证给其可见末端 `visible_head_seq`，用户会话与全 slot 凭证给全租户末端），不静默续读。
- **放宽 slot 范围与持久位置的已知取舍：**
  - 现有短期翻页句柄（`cur_…`）在可见范围变化时报 `handle_expired`（`scope_changed`）；持久位置 `{seq, restore_count}` **不绑定范围快照、不报 `scope_changed`**。代价是：当某连接实例的范围被放宽、新增了 slot B 时，slot B 中早于该连接已保存 `seq` 的历史操作不会被 `mode: "feed"` 补发。消费方在发现 `catalog` 多出新可见 slot 时，应对新增的 slot 调一次不带 `after` 的 `activity`（`mode: "tables"`）建立基线，再继续按游标消费 `feed`。

**不选的做法：**

- *把行 ID、修改前后的字段值放进条目。* 这会让 `activity` 落入隐私删除级联范围，也会绕过 `read_log` 的字段级审计。要看具体值，调用方按条目给出的 `slot`、`tables` 和 `seq` 去调 `history`（`changes`）或 `query`。
- *复用 1 小时过期的签名分页句柄 `cur_…`。* 自动化脚本、同步连接器和离线重启后的 Agent 需要把位置持久化存几天甚至几周；显式 `{seq, restore_count}` 无密钥依赖、跨重启稳定，与 `ver` 的版本概念一致。
- *支持按表名过滤（`table` 参数）。* 第一版权限只到 slot 一级，表级过滤在表级权限落地前意义有限，且表名会随 schema 改名；调用方拿到条目里的 `tables` 自行筛选即可（与 #208 的非目标一致）。

---

### 2.2 `mode: "tables"`（slot 级表变化查询，落实 #863）

```ts
interface ActivityTablesParams extends CommonParams {
  mode: "tables";
  slot: SlotName;                                 // 必填；范围外或已冻结/整体删除报 not_found
  after?: ActivityPosition;                       // 可选；省略时返回该 slot 全部有写入记录的表的最新操作号
}

interface ActivityTablesResult extends CommonResult {
  mode: "tables";
  slot: SlotName;                                 // 受限 ASCII 标识，不在不可信边界内
  slot_id: SlotId;
  restore_count: number;
  head_seq: Seq;                                  // 同 §2.1：用户会话与全 slot 凭证为租户末端；限定范围凭证为可见末端
  tables: Array<{
    table_id: TableId;
    table: TableName;                             // 当前表名，受限 ASCII 标识，不在不可信边界内
    kind: "base" | "derived";                     // 外部只读表不在日志里，不列入
    last_op: Seq;                                 // 最近一次影响该表内容或结构的操作号
    last_at: Instant;
    last_actor: PrincipalId;
  }>;
}
```

**规则：**

- 传入 `after` 时先核对 `restore_count`（不符报 `handle_expired` / `restored`，明细带 `current`）；`seq < 0` 一律报 `invalid_argument`（`malformed`）；`after.seq > head_seq` 按 §2.1 同一规则处理（用户会话与全 slot 凭证报 `invalid_argument` / `malformed`，限定范围凭证不报错、返回 `tables: []`）；其余返回 `last_op > after.seq` 的表，按 `last_op DESC` 排序。
- 查询直接读 `(b)` 类物化表 `table_activity`（第 6 节），代价恒定 `O(该 slot 的表数)`，不随行数或日志长度增长。
- 外部只读表（`linked`）没有日志事件，不出现在 `tables[]` 中。
- 已冻结（待执行整体删除）或已删除的 slot 对 `mode: "tables"` 一律报 `not_found`（`slot`）。
- 涉及以下事件时更新对应表的 `last_op` / `last_at` / `last_actor`：`write.base`、`write.derived`、`schema.switched`（该切换增删改了该表或执行了 `backfill`）、`deletion.confirmed` / `deletion.cancelled`（触及该表的逐条删除）。`deletion.executed` 不改当前业务状态，不更新 `last_op`；整表被删或整个 slot 被删除/移除时清除对应行。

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

- **理由**：连接实例只持有不透明静态令牌或 OAuth 访问令牌，在发出第一次写入之前无从得知自己的 `PrincipalId`；`catalog`（`list`）是每个客户端接入后的首个发现调用，把 `caller` 放在这里无需另增 `/v1/whoami`，HTTP 与 CLI 客户端拿到 `caller.actor` 即可传给 `activity` 的 `exclude_actor`。
- **MCP `slot_list` 不渲染 `caller`**：后续 MCP 侧的 `exclude_self` 由服务端直接按当前认证主体处理，模型无需自己传 `PrincipalId`；`slot_list` 不输出 `caller`，保持现有文本形态与工具预算不变。

---

## 4. 长轮询（`wait_ms`）的进程与并发边界

长轮询属于服务层能力，**不进入内核**（[`02-architecture.md`](../../spec/02-architecture.md) §2、§5）：

1. **绝不持锁等待**：服务层先做一次普通短读事务；若已有 ≥ 1 条可见匹配条目（或 `wait_ms === 0`），立即返回；若为空且 `wait_ms > 0`，先结束读事务、释放数据库连接，再在进程内 `ActivityNotifier`（按 `tenant_id` 索引的 waiter 集合）上挂起等待。
2. **写后唤醒与防范围外侧信道**：每次对 `tenant_id` 的写事务提交并成功落盘后（`write`、`resolve`、`schema_draft`、`delete`、主体与策略写操作），服务层调用 `notifier.wake(tenant_id, head_seq)` 唤醒等待中的 waiter，由各 waiter 重新开短读事务检查：有可见条目则立即返回；若仅是范围外写入导致可见条目仍为空，则继续等待直到剩余 `wait_ms` 到期（第 2.1 节「限定范围凭证的隔离与防侧信道规则」）。
3. **连接与下线清理**：客户端断开、超时到达、或服务收到下线信号进入 drain（[`06-cli.md`](../../spec/06-cli.md) §4.1 `server start`）时立即摘除 waiter 并干净结束响应，不拖慢下线。
4. **两级并发上限（防单连接占满与探测）**：
   - `wait_ms` 上限 30,000 ms（超出或为负报 `invalid_argument` / `malformed`）；
   - 等待中的长轮询连接按**每进程**设两级上限，**不占满普通请求的 `SAVESLOT_TENANT_REQUESTS_MAX` 额度**：
     - **单主体上限**（低于租户上限）：本机模式固定为 `2`；服务器模式由环境变量 `SAVESLOT_ACTIVITY_WAITERS_PER_PRINCIPAL` 配置（正整数，默认 `2`）；
     - **单租户上限**：本机模式固定为 `8`；服务器模式由环境变量 `SAVESLOT_ACTIVITY_WAITERS_MAX` 配置（正整数，默认 `8`；要求单主体上限不超过单租户上限）。
   - 任一级超限时当场返回 **`rate_limited`（`reason: "busy"`，带 `Retry-After`）**。单主体上限确保单个连接实例无法占满租户全部 8 个名额、饿死用户自己的 Activity 页或 `--follow`，也难以借租户级满限探测其他主体是否在长轮询。
5. **多进程服务器模式**：本进程未发生写提交时，若部署配置了跨进程唤醒通道（后续可复用部署层 PostgreSQL `LISTEN/NOTIFY`，仅广播 `{tenant_id, seq}`，不含内容），收到通知即唤醒；未配置时按 2,000 ms 间隔低频复查直到超时。复查代价与 waiter 上限绑定：每条挂起 waiter 每 2 秒执行 1 次头事件短读事务，每进程每租户上界为 `SAVESLOT_ACTIVITY_WAITERS_MAX / 2` 次短读/秒（默认 ≤ 4 次/秒）。

---

## 5. K10 不变量、`read_log` 与轻量用户可见审计痕迹

[`02-architecture.md`](../../spec/02-architecture.md) K10 补充如下明确条款（不改变既有读取操作的审计语义）：

> 只读取事件头与元数据、不读取任何行或实体版本、不读取源数据原文、也不登记 `sv` 的契约只读操作（当前为 `activity`）不记入 `read_log`，也不更新 `last_read`；响应附带的 `notices` 同理。

**理由、轻量可见痕迹与审计边界：**

- `activity` 不返回行值、不返回 `ver`、不返回 `sv`，不能作为写入的 `ver`/`sv` 兜底，也不影响 `history`（`changes`）的 `my_last_read` 或纠错影响查询 `possibly_affected`；高频轮询若每次往 `read_log` 插行会造成无意义的写入与空间放大。
- **每主体一行的用户可见痕迹（`activity_last_seen`，`(c)` 类本地运行状态）**：
  - 仅靠 `SAVESLOT_CALL_RECORDS` 不足以向用户交待：该配置在服务器模式默认关闭、面向运维而非用户，且本机模式根本没有调用记录。
  - 因此在租户存储新增 `(c)` 类小表 `activity_last_seen (actor PRIMARY KEY, last_at)`：**每个主体至多占一行，空间 `O(主体数)`、绝不随调用次数增长**，不写 `read_log`、不导出、不重放（丢失只清空最近时刻）。
  - 每次 `activity` 成功返回后在内存中记录该主体的最近调用时刻，随既有 `flushReads` 周期合并落盘（服务器模式对同一主体做 60 秒节流写合并，避免高频轮询造成写放大）。
  - 面向用户会话在 `connections.list` 每条连接实例上返回可选字段 `last_activity_at?: Instant`（并在 `saveslot connection list` 展示），让本机与服务器模式的用户都能清楚看到"哪个连接最近在何时查看过 `activity`"；如需逐次调用明细，仍仅见于服务器模式开启 `SAVESLOT_CALL_RECORDS=on` 后的运维调用记录。
- **`catalog` 不在豁免之列**：`catalog` 照旧写入 `read_log` 并更新 `last_read`（登记 `sv`）；新增 `caller` 字段不改变这一点。

---

## 6. 存储格式与对拍

并入 **0.6.0 的同一次租户存储格式升级**（与 #613、#868、#999 打包，避免多次格式步进），新增三处存储对象：

1. **`log_events` 头事件局部索引**（现有 `(a)` 类表的索引）：
   ```sql
   CREATE INDEX log_events_head ON log_events (seq) WHERE seq = op;
   CREATE INDEX log_events_head_slot ON log_events (slot, seq) WHERE seq = op;
   ```
   确保无论单次写入包含多少行子事件，`activity`（`mode: "feed"`）的分页扫描与限定范围凭证计算可见末端 `visible_head_seq` 都只碰头事件索引。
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
   - 若 #868 的表概况增量维护在同版本落地，可直接与 `table_activity` 合表或共享同一 `apply` 更新挂钩，避免双写维护。
3. **`activity_last_seen` 本地状态表**（`(c)` 类本地运行状态，不导出、不重放、不参与对拍，丢失只重置最近查看时刻）：
   ```sql
   CREATE TABLE activity_last_seen (
     actor TEXT COLLATE "C" PRIMARY KEY,
     last_at TEXT COLLATE "C" NOT NULL
   );
   ```

---

## 7. 外化面：HTTP、CLI 与 MCP（分批交付）

### 7.1 HTTP（[`05-surfaces.md`](../../spec/05-surfaces.md) §14，首批）

| 端点 | 操作 | 查询参数 | 所需 scope | 状态码 |
|---|---|---|---|---|
| `GET /v1/activity` | `activity`（`mode: "feed"`） | `slot`、`order`、`after`（`"<seq>:<restore_count>"` 或 `"end"`）、`before`（`"<seq>:<restore_count>"`）、`exclude_actor`、`include_principals`、`limit`、`wait_ms` | `saveslot.read` | 200 |
| `GET /v1/slots/{slot}/activity/tables` | `activity`（`mode: "tables"`） | `after`（`"<seq>:<restore_count>"`） | `saveslot.read` | 200 |

- 位置在查询字符串中编码为 `<seq>:<restore_count>`（例如 `after=120:0` 或 `after=end`），不合语法报 `invalid_argument`（`malformed`）。
- 错误状态码复用现有映射：`handle_expired`（`restored`）→ 410，`rate_limited`（`busy`）→ 429，`invalid_argument`（`malformed`）→ 400。

### 7.2 CLI（[`06-cli.md`](../../spec/06-cli.md) §4，首批）

- **`saveslot activity list`**（支持用户会话与 `SAVESLOT_TOKEN` 连接实例令牌）：
  - 参数：`--slot <名字>`、`--after <seq>:<rc>|end`、`--before <seq>:<rc>`、`--order asc|desc`、`--exclude-self`（由客户端取 `catalog.caller.actor` 传 `exclude_actor`）、`--include-principals`（仅用户会话）、`--limit <n>`、`--json`。
  - **CLI 专有流式参数 `--follow`**：在 `order: asc` 下循环使用 `wait_ms=25000` 长轮询，每收到一条条目输出一行紧凑文本（或 `--json` 下每条一行 NDJSON，含 `position` 字段便于外部脚本持久化断点）；遇到 `handle_expired`（`restored`）时向标准错误打印新旧 `restore_count` 并以非零退出码退出，不静默续跑。
- **`saveslot activity tables <slot> [--after <seq>:<rc>]`**：面向脚本与连接器的 `O(表数)` 表变化检查。
- 在 MCP 工具启用前，两条命令均列入 [`06-cli.md`](../../spec/06-cli.md) §4「没有 MCP 对应的命令」清单；待 MCP `activity_list` 启用后，`saveslot activity list` 与之一一对应（`--follow`、`--before`、`--order`、`--include-principals` 为 CLI 扩展项）。

### 7.3 MCP 工具 **`activity_list`**（第二批，经 eval 与预算闸门后启用）

- **工具名定为 `activity_list`**（`activity_` 前缀，与 HTTP `/v1/activity`、CLI `saveslot activity list`、查看界面 Activity 页统一为同一个名词 `activity`）。
- **参数与 CLI / 契约严格对齐（[`06-cli.md`](../../spec/06-cli.md) §4）**：不使用丢掉 `restore_count` 的裸 `since_op`，统一使用同一个位置串参数 `after?: string`（`"<seq>:<restore_count>"` 或 `"end"`），确保租户恢复后 Agent 拿到的旧位置同样明确收到 `handle_expired`（`restored`），不会静默落到另一条时间线。其余参数：`slot?: string`、`exclude_self?: boolean`（默认 `true`，服务端按当前认证主体过滤）、`limit?: number`（默认 10，上限 30）。不暴露 `wait_ms` 与 `include_principals`。
- **渲染边界**：仅 `actor.name` 放进不可信边界；`slot` 与 `table` 放在边界外；输出控在约 500 tokens 以内，零行值。
- **工具列表 token 预算闸门（[`05-surfaces.md`](../../spec/05-surfaces.md) §9）**：默认 scope 下的工具列表受硬上限守卫（6,570 / 6,870 / 7,700 tokens）。因此 `activity_list` **不随首批默认开放**，而按与 `record_lookup` 相同的准入办法处理：在 HTTP + CLI 落地后，通过 [`10-evals.md`](../../spec/10-evals.md) §14.5 的主动读写评测（覆盖 §8 等多 Agent 场景，按每用例调用次数与总 token 消耗衡量）证明 `activity_list` 省下的成本大于其定义常驻工具列表的开销，再按实测 token 数更新第 9 节预算并开放。

---

## 8. 走一遍

- **两个 Agent 协作同一 slot（CLI / 后续 MCP）。** Agent A 写入 `health.runs`（`seq: 42`），Agent B 调 `activity`（`exclude_actor` 为自己）：立即看到 `#42` 由 `Agent A` 写入了 `health.runs`（`item_count: 1`）；若关心细节，再针对 `health.runs` 调 `query` 或 `history`（`changes`）。全程 `activity` 不写 `read_log`，也不污染 Agent B 的 `my_last_read`；用户在 `saveslot connection list` 里能看到 Agent B 的 `last_activity_at`。
- **隐私删除后的历史条目与整个 slot 的删除。**
  - 逐条隐私删除：Agent A 写入带敏感来源的记录（`seq: 50`），之后确认并执行隐私删除（`seq: 60`、`seq: 65`）。订阅方重放 `#50` 时核心字段逐字节一致；`#65`（`deletion.executed`）不给 `item_count`、`tables` 为空；被删原文和字段值从未出现。
  - 整个 slot 删除：用户确认整体删除 `temp` slot。宽限期内与墓碑执行后，任何主体调 `activity` 都看不到 `temp` 过去的写入与 schema 变更条目；仅用户会话可见该次整体删除自身的 `deletion.confirmed` / `deletion.executed` 条目。
- **备份恢复后的游标失效。** 本地脚本记录了上次消费位置 `100:0`；租户从备份恢复后 `restore_count` 变为 `1`。脚本重启后请求 `GET /v1/activity?after=100:0` → 返回 410 `handle_expired`（`reason: "restored"`），明细 `current` 给出新 `restore_count: 1` 与对应 `head_seq`（限定范围凭证为其可见末端）。脚本感知时间线重置，主动做一次全量重读并更新游标。
- **限定 slot 范围的连接实例：零侧信道与范围变化。**
  - 连接实例 C 只能看 `health`（当前 `health` 最大操作号为 `10`），而用户在 `ledger` 写入了 `#50`、`#51`：
    - C 调 `GET /v1/activity?after=10:0&wait_ms=0` → 返回 `entries: []`、`head_seq: 10`、`next_position: {seq: 10, restore_count: 0}`，完全不知道 `#50`/`#51` 存在；
    - C 试探 `GET /v1/activity?after=999:0` → 不报错，返回 `entries: []`、`head_seq: 10`、`next_position: {seq: 999, restore_count: 0}`，无法二分探测全租户末端；
    - C 发起 `wait_ms=25000` 长轮询，第 3 秒 `ledger` 写入 `#52` → C 不提前返回，直到 `health` 写入或 25 秒超时。
  - 之后用户把 C 的范围放宽为 `[health, ledger]`：C 原游标 `10:0` 若落后于 `ledger` 早先写入仍可见，若 C 此前已有 `health` 的 `#60` 游标，则 `ledger` 的 `#50` 不会经 `feed` 补发；C 看到 `catalog` 多出 `ledger` 后调一次不带 `after` 的 `mode: "tables"` 建立基线。
- **查看界面 Activity 页。** 网页控制台持用户会话调用 `GET /v1/activity?order=desc&include_principals=true&limit=50`（省略 `before` 从 `head_seq` 起），一次拉取全账号按时间倒序的操作列表，用户点开某条写入再按需请求 `history`（`changes`）看前后值。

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

- **[`02-architecture.md`](../../spec/02-architecture.md)**：K10 明确元数据读操作不记 `read_log` 及 `activity_last_seen` 轻量痕迹；§8 存储格式清单新增 `table_activity`（`(b)` 类）、`activity_last_seen`（`(c)` 类）与 `log_events` 两条局部索引。
- **[`03-data-model/02-integrity-and-records.md`](../../spec/03-data-model/02-integrity-and-records.md)**：「读取记录：read_log」列明 `activity` 不写读取记录（由 `activity_last_seen` 记最近调用时刻），`catalog` 照旧。
- **[`03-data-model/04-write-and-read.md`](../../spec/03-data-model/04-write-and-read.md)**：「变化告知」补充 `activity`（操作流与表级变化查询）与 `history`（`changes`）的分工。
- **[`04-contract.md`](../../spec/04-contract.md)** 与 **[`04-contract-types.md`](../../spec/04-contract-types.md)**：
  - 操作一览与类型定义新增 `activity`（`feed` / `tables`）；
  - `CatalogList` 新增 `caller`；`ConnectionsListResult` 新增可选 `last_activity_at?: Instant`；
  - `handle_expired`（`reason: "restored"`）明细新增可选 `current?: ActivityPosition`（限定范围凭证给可见末端）；
  - `rate_limited`（`reason: "busy"`）错误说明补充长轮询等待数达单主体或单租户上限这一第三种情形；
  - 错误对照表新增 `activity` 一行。
- **[`05-surfaces.md`](../../spec/05-surfaces.md)**：§14 新增两条 HTTP 端点与查询串位置编码；待 `activity_list` 过 eval 闸门后再更新 §1 工具表、§2 收窄项与 §9 预算。
- **[`06-cli.md`](../../spec/06-cli.md)**：§4 新增 `saveslot activity list`（含 `--follow`）与 `saveslot activity tables`（首批列入无 MCP 对应清单），`saveslot connection list` 展示 `last_activity_at`；§4.1 服务器配置表新增 `SAVESLOT_ACTIVITY_WAITERS_MAX` 与 `SAVESLOT_ACTIVITY_WAITERS_PER_PRINCIPAL`。
- **[`09-event-format.md`](../../spec/09-event-format.md)**：§4.1 头事件表补齐 `slot.removed`（现已列在同节 `ctx` 段中）。
- **[`07-scope-v1.md`](../../spec/07-scope-v1.md)**：记录 `activity` 的纳入版本与非目标。
- **讲解**（`docs/zh-CN/guide/` 与 `docs/guide/`）：补充脚本订阅与变化感知示例。

---

## 11. 怎么验

- **头事件映射与 `item_count`**：固定用例覆盖 09 §4.1 每一类头事件（含 `slot.policy_set` `v = 1` 不出条目、`v ≥ 2` 出条目；草稿确认出 `resolve` 且 `item_count: 1`；`deletion.executed` 省略 `item_count`）。
- **权限隔离、零末端泄漏与防预言机**：
  - 限定 slot 范围的连接实例调用 `activity`（`feed` 与 `tables`），范围外 slot、表与主体事件一律不出现；传范围外 `slot` 报 `not_found`；传 `include_principals: true` 报 `insufficient_scope`；
  - 范围外写入后，限定范围凭证以 `wait_ms: 0` 轮询得到的 `head_seq` 与 `next_position` 保持不变（等于可见末端），绝不暴露全租户末端；
  - 限定范围凭证传入任意高于可见末端的 `after.seq` 不报错、返回空数组并原样回显位置；用户会话与全 slot 凭证传入高于租户末端的 `after.seq` 报 `invalid_argument`（`malformed`）；
  - 挂起长轮询期间发生范围外写入时不提前返回，直至可见写入或超时。
- **逐条隐私删除与整个 slot 删除**：
  - 逐条删除执行前后，同一范围的 `activity`（`feed`）核心字段逐字节相同，被删内容绝不出现；
  - 整个 slot 确认删除（冻结）与墓碑执行后，该 slot 的过往历史条目对任何主体均不返回，仅用户会话可见该删除自身的 `deletion` 条目；撤回后恢复可见。
- **恢复与导入游标失效**：备份恢复或导入后，携带旧 `restore_count` 调用 `activity`（`feed` 与 `tables`）必报 `handle_expired`（`reason: "restored"`），明细 `current` 给出新 `restore_count` 与对应权限下的 `head_seq`。
- **K10、`read_log` 与 `activity_last_seen`**：反复调用 `activity`（含长轮询）前后，`reads.list`、`read_log` 行数、`last_read` 与 `history`（`changes`，`since: "my_last_read"`）完全不变；`activity_last_seen` 仅保留每主体一行并在 `connections.list` 给出 `last_activity_at`；`catalog` 仍正常写入 `read_log`。
- **`O(表数)` 与对拍一致性**：`table_activity` 在写入、派生刷新、schema 切换、逐条删除确认/撤回/执行、整 slot 删除后与从空存储重放逐行一致（PGlite 与 PostgreSQL 双后端对拍通过）；查询 `mode: "tables"` 的读取行数只随表数变化，不随业务表行数增长。
- **长轮询健壮性与两级上限**：等待中不占用租户写锁；单个连接超过 `SAVESLOT_ACTIVITY_WAITERS_PER_PRINCIPAL`（默认 2）报 429 `rate_limited`（`busy`）且不阻塞同租户其他主体（如用户会话的 Activity 页）；整租户超过 `SAVESLOT_ACTIVITY_WAITERS_MAX`（默认 8）报 `rate_limited`（`busy`）；客户端断开与服务下线时立即清理 waiter。
- **CLI 与后续 MCP 闸门**：`saveslot activity list --follow --json` 断线后用上次输出的 `position` 重连不重不漏；后续开放 MCP `activity_list` 前须过 `10-evals` §14.5 评测并由测试守住工具列表预算与仅 `actor.name` 进不可信边界。

---

## 12. 分步交付

1. **PR 1（本决定稿）**：评审确认 `activity` 统一设计、K10 修订与 `activity_last_seen`、限定范围凭证零侧信道与两级长轮询上限、0.6.0 存储格式合并及分批策略。
2. **PR 2（双语规格）**：按第 10 节同步更新 `docs/zh-CN/spec/` 与 `docs/spec/` 及讲解文档（含修补 09 §4.1 的 `slot.removed`）。
3. **PR 3（内核与服务层）**：`contract-core` / `contract` 类型、`apply` 维护 `table_activity`、0.6.0 存储格式升级步骤（含 `activity_last_seen` 与局部索引）、`kernel` 实现 `activity` 与 `catalog.caller`、`service` 实现权限裁剪与两级上限 `ActivityNotifier` 长轮询，及双后端对拍与固定用例。
4. **PR 4（首批外化面：HTTP + CLI）**：`server`（HTTP 端点）、`client`、`cli`（`saveslot activity list` 含 `--follow`、`saveslot activity tables`、`saveslot connection list` 展示 `last_activity_at`）。
5. **PR 5（后续 MCP `activity_list`）**：通过 `10-evals` §14.5 主动评测验证净收益后，按实测 token 数更新 `05-surfaces` §9 预算、开放 MCP `activity_list` 工具并将 `saveslot activity list` 从无 MCP 对应清单移出。

---

## 修订

**落进规格时改了的地方**（#1117，2026-12-18）。规格稿审了三轮，下面这些与上文不同，以规格为准：

- **末端**：用户会话的末端是日志最后一个事件的 `seq`（与 `log.end` 相同）。所有连接实例都用可见末端，不论范围；上文让全范围凭证看全租户末端，会让只读连接实例从末端的移动推出主体管理、租户事件与整个 slot 删除的时刻，正是 06 §8.3 不给连接实例 `log.end` 的理由。`after` 收末端以内的任何 `seq`，给操作号比它大的条目。
- **不漏的信号**：整个 slot 的删除，确认与撤回都给这个 slot 的读者（用户会话与范围覆盖它的连接实例），执行只给用户会话；执行之后，这个 slot 的删除条目只给用户会话；撤回为这个 slot 的表写 `table_activity`。连接实例看得到自己最近一次范围变化。见到这几条，调用方用不带位置的 `tables` 重建基线。上文的「撤回后恢复可见」与「范围放宽靠 `catalog` 发现」不够：跟读的调用方收不到信号。
- **`table_activity`**：整个 slot 的墓碑时才删行，确认时不删；解决事项的表取自事项的 `item.created`；切换按两版 `compiled` 的 JCS 比较定表；外部只读表没有行。条目的 `tables` 与它写的行一致（写入取自 `write.base`、`write.derived`）。
- **扫描**：一次读至多扫 1,000 个看得见的头事件，按可见 slot 的 `(slot, seq)`、无 slot 的头事件、`principals` 里记的最近一次范围变化、冻结或已删除 slot 的删除头事件几路合并；`next_position` 是扫到的最后一个。三条只收头事件的局部索引：有 slot 的按 `(slot, seq)`、没有 slot 的按 `seq`、删除的按 `(slot, seq)`，都只从日志建；`principals` 加一列（存储格式 8）。
- **长轮询**：上限改为每个连接实例 2、用户的各会话合计 4、租户 8，连接实例合计至多 4；环境变量是 `SAVESLOT_ACTIVITY_WAITERS_PER_CONNECTION`、`SAVESLOT_ACTIVITY_WAITERS_PER_USER`、`SAVESLOT_ACTIVITY_WAITERS_MAX`。只在追加了日志的提交上唤醒可能相符的等待者；唤醒后的读按新请求鉴权。跨进程不做通知，复查间隔是设置项 `SAVESLOT_ACTIVITY_RECHECK_SECONDS`（缺省 2，0 关掉）。
- **指定冻结的 slot**：`slot` 参数可以指被整个 slot 的删除冻结、且在调用方范围内的 slot，这时只给那项删除的条目；移除了或已删除的 slot 报 `not_found`，这就是 slot 没了的信号。是不是整个 slot 的删除，看那项删除的确认事件的 `target.kind`，规则只依赖日志。
- **设置项的非法值**：三个上限的非法组合、`SAVESLOT_ACTIVITY_RECHECK_SECONDS` 的非法值，服务器启动时拒绝。
- **其他**：`exclude_actor` 收 `"self"`，不认得的 ID 不报错；`activity` 不算读到 `sv`；`activity_last_seen` 走读取记录那种专门的写事务。
- **外化面**：MCP 工具与 SSE 都不在 0.6.0。
