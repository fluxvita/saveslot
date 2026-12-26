# SaveSlot · Artifact · 05 在页面上写数据

[English](../../../spec/12-artifacts/05-actions.md) · 简体中文

> 人在查看界面里直接记一条数据，不经 Agent 转述。操作像别的区块一样由 Agent 写进 Spec；人本人启用之后才生效，以本人的身份写。为什么这样做，见决定记录 [`../../process/decisions/artifact-actions.md`](../../process/decisions/artifact-actions.md)。

**操作区块**是能写数据的区块，这一版只有 `record`（记一条）。

- **只在查看界面里能点**：下面的操作只在 `/web` 上，由网页会话调用。`/v1` 上的用户会话与连接实例没有这几个操作，它们本来就能直接 `write`。
- **写的规则都是 `write` 的**：版本冲突、待确认、高影响照旧（[`../04-contract.md`](../04-contract.md) 第 5 节）。
- **页面上不做删除**，只能撤销本人经这个 Artifact 写的那一次。

## 1. `record`

```json
{ "id": "day_health", "type": "record", "title": "今日身体数据",
  "table": "daily_health", "match": ["measured_date"], "on_change": "correct",
  "fields": [
    { "field": "measured_date", "from": "input", "default": "today" },
    { "field": "weight_kg", "from": "input" },
    { "field": "water_ml", "from": "input" }
  ] }
```

```ts
interface RecordBlock extends Omit<BlockBase, "note"> {
  type: "record";
  table: TableName;                    // 引用的 slot 里的一张事件类表或无时间表，基础表
  fields: RecordField[];               // 1 到 12 个，字段不重复
  match?: FieldName[];                 // 补某一天那一行；不给就总是新增
  on_change?: "correct" | "update";    // 改已有的值时的意图，默认 "correct"；只在有 match 时能给
}

type RecordField =
  | { field: FieldName; from: "input"; default?: "today" }   // 人填；default 只能给 date 字段
  | { field: FieldName; from: "const"; value: unknown }      // Agent 定的固定值；文本至多 60 个字符
  | { field: FieldName; from: "today" }                      // date 字段
  | { field: FieldName; from: "now" };                       // zoned_datetime 字段
```

- **`match`**：恰好一个 `date` 字段，它的 `from` 是 `input` 或 `today`；可以再加 `from` 为 `const` 的字段（如某一种习惯的当天那一行）。符合的行没有就新增，有就改那一行。
- **`match` 不是唯一约束。** 只有页面上的写入看它，Agent 与连接器不知道它，所以同一天可能有几行：至多列出 5 行，由人选一行改，超过的写明还有更多。
- **改已有的行，只写人改过的字段**；`match` 的字段、`const`、`today`、`now` 都不写。
- **意图**：显示时是空的字段填上值，是 `update`；已有值的再改，照 `on_change`。空不空按人所见的那一版算。两种都有时拆成同一请求的两个 op，带同一个 `ver`。
- **不收 `note`**：操作区块旁的说明文字不由 Agent 写，免得与将要写入的内容不符。

**保存时另外检查**（[`01-spec-format.md`](01-spec-format.md) §6 第 4 步，不写任何数据）。都报 `action_invalid`，附 `reason`：

| `reason` | 什么时候 |
|---|---|
| `table` | 表不存在，是派生表、外部只读表或状态类表 |
| `field` | 字段不存在，是来源键字段或 `ref` 字段 |
| `value` | `const` 的值不合字段的类型或取值；`default`、`today`、`now` 用在了不合的类型上 |
| `required` | 必填字段没有列出 |
| `match` | `match` 不合上面的要求 |

## 2. 启用

启用的意思是「我看过这个内容，同意用我的名义写」。没有启用的区块显示它会写什么与「启用」，不能填。

- **按人**：每个人为自己启用，谁也不能替别人启用。要对引用的 slot 有 `saveslot.write`，slot 在自己范围内。
- **绑定内容**：记下的是区块的**内容哈希**，此刻的哈希与记下的相同才算启用。每人每区块只记最近一次；停用就删掉它。
- **哈希盖住解析后的整个区块，只除去标题、宽度、显示与否。** 表与字段以 ID 进哈希，连同类型与单位，以及显示用的名字：各种语言的展示名，没有展示名的是表名或字段名。所以改类型、改单位、改显示的名字、删掉后同名重建，都要重新启用；有展示名的字段只改字段名，不用。
- **启用的请求带人看到的哈希**，与此刻的不同就拒绝，并给回新视图。比较与记下在同一个事务里。
- **启用前显示哈希盖住的全部内容**，用服务端给的文字：写哪张表，每个字段的值从哪来，固定的值是什么，怎样找已有的行。
- **每次执行都再核对。** 停用之后，还没写成的重试不再写入；已写成的重试照样得到原结果。
- **网页会话不能新增或改动操作区块**：`artifact.update` 与 `artifact.restore` 的结果里，每个操作区块除去标题、宽度、显示与否之后，须与 `base_rev` 里同一个 `id` 的相同，不同或多出来就拒绝（`invalid_argument`，`actions_need_agent`）。比较的写法同查询部分（[`../04-contract.md`](../04-contract.md) §18）。移除与挪动可以。
- **不要求重新验证身份。** 残余的风险：查看界面被注入脚本时，脚本能代人启用 Spec 里已有的操作、填值并点击，但加不出新的操作；写下的都留有历史，能撤销。
- **表或字段变了**：删掉了区块用到的表或字段，它的状态是 `unavailable`，写明原因，不能填。健康检查把这样的区块报为 `action_invalid`，schema 草稿回执的 `affected_artifacts` 也算上操作区块用到的表与字段（[`04-lifecycle.md`](04-lifecycle.md) §5）。

## 3. 执行

页面带回：区块 ID、所见的哈希、幂等键、日期与人动没动过它、所选的行与它的 `ver`（或「没有行」）、人改过的字段与新值、每个这样的字段显示时是不是空的。没改过的字段不带。表名、字段的意图都不由页面带。

服务端在一个写事务里（[`../02-architecture.md`](../02-architecture.md) §4「页面写入的内部入口」）依次：

1. 核对调用者：对 slot 有 `saveslot.write`，slot 在自己范围内，Artifact 还在；
2. 按幂等键查操作记录，查到就照它作答；内容不同的，答 `idempotency_key_reuse`；
3. 所见的哈希、此刻的哈希、启用时记下的哈希，三者相同；
4. 核对日期；有 `match` 的，按条件再找一次行；
5. 以本人的身份写；
6. 写操作记录，提交。

- **日期**：「今天」由服务端按 slot 的时区算，取请求到达的那一刻。人没动过的默认日期，须仍是此刻的今天，否则拒绝；人选的日期不受影响。`match` 的日期不收未来的；别的日期照字段自己的规则。
- **行变了**：人看到「没有行」而此刻有了，拒绝并给回新视图。人选定了一行的，只要它仍符合 `match` 就写，不管又多了哪一行；`ver` 旧了走冲突规则。
- **清空**一个可选字段，值写成 `null`；必填字段不能清空。
- **幂等键由页面在可以点的时候生成**，拿到确定的结果才换新的。交给内核的键由服务端从主体、Artifact、区块与页面的键算出。应答没收到时用同一个键重试，页面锁住输入；过了 24 小时不再用它重试。
- **来源**：事件头记下 Artifact 与修订。人填的、选的、清空的值记为本人给的，`const`、`today`、`now` 与没动过的默认日期记为预设（[`../09-event-format.md`](../09-event-format.md)）。

**拒绝**都不写任何数据，报 `action_refused`，附 `reason` 与此刻的视图；没有权限看这个区块的，不带视图：

| `reason` | 什么时候 | 页面 |
|---|---|---|
| `changed` | 区块的内容与人看到的不同 | 显示新内容，要重新启用；填的值留着 |
| `not_enabled` | 没有启用，或已停用 | 显示启用 |
| `date_passed` | 没动过的默认日期已不是今天 | 问人写到哪一天，填的值留着 |
| `future_date` | `match` 的日期在未来 | 标在日期上 |
| `row_appeared` | 人看到没有行，此刻有了 | 显示那一行，填的值留着 |
| `row_gone` | 所选的行已撤销、在删除宽限期，或不再符合 `match` | 显示此刻的行 |

值不合字段规则的，照 `write` 报 `validation_failed`，指到字段。

## 4. 操作记录与撤销

**操作记录**存在应用层存储里（`artifact_actions`），与数据在同一个事务里提交。它记：Artifact、区块、主体、操作号、恢复次数、行 ID、时刻、每个字段的结果码、事项 ID、撤销的情况，以及幂等键与请求内容的带密钥哈希。**不记任何值。**

- 每人每区块保留最近 20 条；幂等窗口（25 小时）内的不因这个上限删。过了窗口，键与请求的哈希删掉。
- 随 Artifact 删除、slot 移除或整个删除一起清掉。单条的隐私删除不清它：行 ID、操作号、时刻与区块 ID 会留到被挤出为止，删除预览的「不会删除」列出这一条。
- 恢复备份之后，恢复次数不同的记录不能撤销，也不参加查重。

**每个区块列出本人最近写的 3 条**，刷新后仍在。值按行现读，不来自操作记录。每条显示一种状态：

| 状态 | 什么时候 | 能撤销 |
|---|---|---|
| 已写入 | 至少一个字段生效 | 能 |
| 没有变化 | 所有字段与现值相同 | 不能 |
| 等待确认、有冲突 | 没有字段生效，进了事项；链过去 | 不能，去事项里处理 |
| 撤销等待确认 | 撤销进了待确认；链过去 | 不能再开一次 |
| 已撤销 | 在这里或在别处撤销了 | 不能 |
| 之后又改过 | 这一行后来又写过，撤销会碰到别的改动；链到历史 | 不能 |

部分字段生效的，算已写入，另写明哪些字段在等待。

- **撤销用同样的入口**，带自己的幂等键，只指明哪一条记录。核对：是本人写的，属于这个 Artifact，恢复次数相同。不要求区块仍是启用的或还在。
- **改动用 `revert: {undo}`；新增用 `revoke`**，而且那一行的 `ver` 须仍是那次写出的。
- **只有真的生效才标已撤销。** 新增的行已被别的行引用时，撤销它要确认：记下事项 ID，状态按事项现读。确认了是已撤销；拒绝了回到已写入，可以再撤；事项因那一行又被写过而被取代的，是之后又改过。
- 换一个键再撤已撤销或等待确认的，照状态作答，不报错，不另开事项。撤销在页面上不能再撤。

## 5. 操作与类型

都只在 `/web` 上（[`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §3）。路径在 `/web/artifacts/{id}/actions/{block}` 之下：

| 操作 | 路径 | 做什么 |
|---|---|---|
| `artifact.action_view` | `GET …?date=` | 取一个区块此刻的视图；换日期时用 |
| `artifact.action_enable` | `POST …/enable` | 启用，带 `hash` |
| `artifact.action_disable` | `POST …/disable` | 停用 |
| `artifact.action_run` | `POST …/run` | 执行 |
| `artifact.action_undo` | `POST …/undo` | 撤销一条记录 |

```ts
interface RecordView {
  block: BlockId;
  state: "enabled" | "needs_enable" | "read_only" | "unavailable";   // read_only：没有写权限；unavailable：表或字段不在了，或 slot 冻结
  hash?: string;                       // unavailable 时没有
  table: { name: string; label?: Record<string, UntrustedText> };
  fields: Array<{
    field: FieldName; label?: Record<string, UntrustedText>;
    type: FieldType; unit?: string; values?: string[]; required: boolean;
    from: "input" | "const" | "today" | "now";
    value?: unknown;                   // const 的值
    default?: "today"; match?: true;
  }>;
  on_change?: "correct" | "update";
  today: DateStr; timezone: string;
  date?: DateStr;                      // 有 match 时，下面的行是哪一天的
  rows?: Array<{ row: RowId; ver: Ver; values: Values }>;   // 有 match 时；至多 5 行
  more_rows?: true;
  recent: ActionEntry[];               // 本人最近的 3 条
}

interface ActionEntry {
  id: string; at: Instant; row?: RowId;
  state: "written" | "unchanged" | "waiting" | "conflict" | "undo_waiting" | "undone" | "changed_since";
  values?: Values;                     // 现读；行读不到时没有
  pending?: Array<{ field: FieldName; item: ItemId }>;
  item?: ItemId;
}

interface ActionRunParams {
  hash: string;
  key: string;                         // 幂等键
  date?: { value: DateStr; touched: boolean };
  row?: { row: RowId; ver: Ver } | null;   // 有 match 时必填；null：人看到的是没有行
  values: Array<{ field: FieldName; value: unknown; was_empty?: boolean }>;   // 改已有的行时必须带 was_empty
}

interface ActionUndoParams { entry: string; key: string }

/** run 与 undo 的结果。 */
interface ActionResult extends CommonResult {
  entry: ActionEntry;
  view?: RecordView;                   // 此刻的视图；区块已不在时没有
  replayed?: true;
}
```

- **求值带上视图**：网页会话的 `artifact.evaluate` 结果多一项 `actions`，按区块 ID 给出每个显示着的操作区块的视图，进 `etag`。别的调用方没有这一项。
- **自动刷新不覆盖正在填的内容**：底下的行变了就提示，保存时按人所见的 `ver` 走冲突规则。
- **渲染组件**只发出事件，不自己调用；宿主页面不接的，`record` 不显示（[`../13-web-viewer/04-host-components.md`](../13-web-viewer/04-host-components.md)）。
