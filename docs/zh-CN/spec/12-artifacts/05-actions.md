# SaveSlot · Artifact · 05 在页面上写数据

[English](../../../spec/12-artifacts/05-actions.md) · 简体中文

> 人在查看界面里直接记一条数据，不经 Agent 转述。操作像别的区块一样由 Agent 写进 Spec；人本人启用之后才生效，以本人的身份写。为什么这样做，见决定记录 [`../../process/decisions/artifact-actions.md`](../../process/decisions/artifact-actions.md)。

**操作区块**是能写数据的区块，有两种：`record`（记一条，第 1 节）与 `worklist`（在一份清单上改状态、改字段，第 6 节）。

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
- **`default` 只在新增时用**：改已有的行，显示的是那一行现有的值。
- **改已有的行，只写人改过的字段**；`match` 的字段、`const`、`today`、`now` 都不写。
- **意图**：显示时是空的字段填上值，是 `update`；已有值的再改，照 `on_change`。空不空按人所见的那一版算。两种都有时拆成同一请求的两个 op，带同一个 `ver`。
- **一个 Spec 至多 8 个操作区块**，超过报 `out_of_bounds`。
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
- **绑定内容**：记下的是区块的**内容哈希**与当时的恢复次数，两样都与此刻的相同才算启用。恢复备份之后全部要重新启用，否则备份之后停用过的会复活。每人每区块只记最近一次；停用就删掉它。
- **哈希盖住解析后的整个区块，只除去标题、宽度、显示与否。** 表与字段以 ID 进哈希，连同类型、单位、枚举的取值、是否必填，以及显示用的名字：各种语言的展示名，没有展示名的是表名或字段名。所以改类型、改单位、改显示的名字、删掉后同名重建，都要重新启用；有展示名的字段只改字段名，不用。
- **启用的请求带人看到的哈希**，与此刻的不同就拒绝，并给回新视图。比较与记下在同一个事务里。
- **启用前显示哈希盖住的全部内容**：写哪张表，每个字段的值从哪来，固定的值是什么，怎样找已有的行；名字有几种语言的，几种都列出。名字与值都取自服务端给的视图，句子由组件照视图拼，不取自 Spec 里的文字。
- **标题画在操作的框外。** 标题与相邻区块的文字不进哈希，启用之后 Agent 仍能改；框里只有服务端给的名字与值，人以框里的为准。
- **每次执行都再核对。** 停用之后，还没写成的重试不再写入；已写成的重试照样得到原结果。
- **网页会话不能新增或改动操作区块**：`artifact.update` 与 `artifact.restore` 的结果里，每个操作区块除去标题、宽度、显示与否之后，须与 `base_rev` 里同一个 `id` 的相同，不同或多出来就拒绝（`invalid_argument`，`actions_need_agent`）。比较的写法同查询部分（[`../04-contract.md`](../04-contract.md) §18）。移除与挪动可以。
- **不要求重新验证身份。** 残余的风险：查看界面被注入脚本时，脚本能代人启用 Spec 里已有的操作、填值并点击，但加不出新的操作；写下的都留有历史，能撤销。
- **表或字段变了**：第 1 节保存时的检查此刻有一条不过，区块就是 `unavailable`，写明原因，不能启用也不能填。所以不只是删掉了表或字段：类型改了使固定的值不合，或表加了新的必填字段，也算。健康检查把这样的区块报为 `action_invalid`，schema 草稿回执的 `affected_artifacts` 也算上操作区块用到的表与字段（[`04-lifecycle.md`](04-lifecycle.md) §5）。

## 3. 执行

页面带回：区块 ID、所见的哈希、幂等键、显示着的日期（逐个字段，连同人动没动过它）、所选的行与它的 `ver`（或「没有行」）、人改过的字段与新值、每个这样的字段显示时是不是空的。没改过的字段不带。表名、字段的意图都不由页面带。

服务端在一个写事务里（[`../02-architecture.md`](../02-architecture.md) §4「页面写入的内部入口」）依次：

1. 核对调用者：对 slot 有 `saveslot.write`，slot 在自己范围内，Artifact 还在；
2. 按幂等键查操作记录，不论恢复次数，查到就照它作答；内容不同的，答 `idempotency_key_reuse`；
3. 所见的哈希、此刻的哈希、启用时记下的哈希，三者相同；
4. 核对日期；有 `match` 的，按条件再找一次行；
5. 以本人的身份写；
6. 写操作记录，提交。

- **日期**：「今天」由服务端按 slot 的时区算，取请求到达的那一刻。人没动过的默认日期，须仍是此刻的今天，否则拒绝；人选的日期不受影响。`match` 的日期取自 `today` 时也一样：页面带回它显示的是哪一天，否则跨过零点后，人看着昨天「没有行」，写下的却是今天。`match` 的日期不收未来的；别的日期照字段自己的规则。
- **行变了**：人看到「没有行」而此刻有了，拒绝并给回新视图。人选定了一行的，只要它仍符合 `match` 就写，不管又多了哪一行；`ver` 旧了走冲突规则。
- **清空**一个可选字段，值写成 `null`；必填字段不能清空。
- **幂等键由页面在可以点的时候生成**，拿到确定的结果才换新的。交给内核的键由服务端从主体、Artifact、区块与页面的键算出。应答没收到时用同一个键重试，页面锁住输入；过了 24 小时不再用它重试。
- **来源**：`write.head` 的 `origin` 记下 Artifact 与修订。人填的、选的、清空的值记为本人给的，`const`、`today`、`now` 与没动过的默认日期记为预设（[`../09-event-format.md`](../09-event-format.md) §5.6、§5.7）。

**请求本身不对的**，报 `invalid_argument`，不写：`values` 里有不是 `input` 的字段或 `match` 的字段；没有 `match` 却带了 `row`，或有 `match` 而没带；该带的日期没带；取自 `today` 的日期带了 `touched: true`；改已有的行，却一个字段都没改，或缺 `was_empty`。

**拒绝**都不写任何数据，报 `action_refused`，附 `reason` 与此刻的视图，按请求的那个日期取；没有权限看这个区块的，不带视图：

| `reason` | 什么时候 | 页面 |
|---|---|---|
| `changed` | 区块的内容与人看到的不同 | 显示新内容，要重新启用；填的值留着 |
| `not_enabled` | 没有启用、已停用，或启用之后恢复过备份 | 显示启用 |
| `unavailable` | 打开页面之后，表或字段变得不合第 1 节的检查，或引用的 slot 已移除（整个删除的也这样答，[`04-lifecycle.md`](04-lifecycle.md) §2） | 写明原因，填的值留着 |
| `date_passed` | 没动过的默认日期已不是今天 | 问人写到哪一天，填的值留着 |
| `future_date` | `match` 的日期在未来 | 标在日期上 |
| `row_appeared` | 人看到没有行，此刻有了 | 显示那一行，填的值留着 |
| `row_gone` | 所选的行已撤销、在删除宽限期，或不再符合 `match` | 显示此刻的行 |

值不合字段规则的，照 `write` 报 `validation_failed`，指到字段。

## 4. 操作记录与撤销

**操作记录**存在应用层存储里（`artifact_actions`），与数据在同一个事务里提交。它记：Artifact、区块、主体、操作号、恢复次数、表的 ID、行的 ID（状态类表是实体的）、时刻、每个字段的结果码、事项 ID、撤销的情况，以及幂等键与请求内容的带密钥哈希。它也记是新增还是改动。**不记任何值。**

- 每人每区块保留最近 20 条；幂等窗口（25 小时）内的不因这个上限删。过了窗口，键与请求的哈希删掉。
- 操作记录与启用都随 Artifact 删除、slot 移除或整个删除一起清掉。单条的隐私删除不清它：行或实体的 ID、操作号、时刻与区块 ID 会留到被挤出为止，删除预览的「不会删除」列出这一条。
- 恢复备份之后，恢复次数不同的记录不能撤销，但窗口内的照样参加查重：内核的键随日志一起恢复，不看恢复次数，这里若不认，同一个键每次重试都会失败，而数据其实已经写过。

**每个区块列出本人最近写的 3 条**，刷新后仍在。值按行现读，不来自操作记录。状态由操作记录、事项此刻的状态与这一行的历史得出：

| 状态 | 什么时候 |
|---|---|
| 已写入 | 至少一个字段生效，而且这次写的字段里仍有生效的；要确认或有冲突的，后来确认、采纳了也算 |
| 没有变化 | 所有字段与现值相同 |
| 等待确认、有冲突 | 没有字段生效，进了事项，事项仍开着；链过去 |
| 没有生效 | 没有字段生效，事项已被拒绝或被取代 |
| 撤销等待确认 | 撤销进了待确认，事项仍开着；链过去 |
| 已撤销 | 这次写的已撤销，在这里或在别处，此后没有恢复 |
| 之后又改过 | 这次写的字段已没有一个仍生效；新增的，那一行后来又写过；撤销之后又在别处恢复的也算。链到历史 |

**只比 `ver` 不够**：别的字段被改过，`ver` 也会变，而这次写的仍然生效。所以按这一行历史里每个字段现在的值出自哪次操作来定。状态类表看的是这次写下的区间里，还有没有仍由它给出的部分：只写到某一天为止的，过了那一天，现在的值出自别的操作，但没有人改过它。

**能不能撤销另有一项**，不从状态推断。只有已写入的可能可以，其中下面几种不行，写明原因：

| 原因 | 什么时候 |
|---|---|
| `confirmed_item` | 它是经事项确认或采纳才生效的，生效的是另一次操作；去历史里处理 |
| `deleting` | 这一行在删除宽限期 |
| `source_deleted` | 这次写入的来源已被隐私删除 |
| `restored` | 这次写入之后恢复过备份 |

部分字段生效的，算已写入，另写明哪些字段在等待。

- **撤销用同样的入口**，带自己的幂等键，指明哪一条记录。核对：是本人写的，属于这个 Artifact，恢复次数相同。不要求区块仍是启用的或还在。
- **新增用 `revoke`**，而且那一行的 `ver` 须仍是那次写出的。
- **改动用 `revert: {undo}`。** 内核跳过已被后来盖住的字段，列在 `skipped_superseded`：有一部分仍生效的，可以撤，结果写明跳过了哪些。全部被跳过时，收尾让整笔回滚，不留下一次什么都没改的写入，照「之后又改过」作答。
- **只有真的生效才标已撤销。** 新增的行已被别的行引用时，撤销它要确认：记下事项 ID，状态按事项现读。确认了是已撤销；拒绝了回到已写入，可以再撤；事项因那一行又被写过而被取代的，是之后又改过。
- 换一个键再撤，而那条此刻不能撤销的，照它的状态与原因作答，不报错，不另开事项。撤销在页面上不能再撤。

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
type ActionView = RecordView | WorklistView;   // WorklistView: §6

interface RecordView {
  type: "record";
  block: BlockId;
  state: "enabled" | "needs_enable" | "read_only" | "unavailable";   // read_only：没有写权限；unavailable：第 1 节的检查此刻不过，或引用的 slot 已移除
  /** unavailable 时才有。除 source_removed 外同第 1 节的 reason；与某个字段有关的带上它。 */
  unavailable?: { reason: "source_removed" | "table" | "field" | "value" | "required" | "match"; field?: FieldName };
  enabled_before?: true;               // needs_enable 时：启用过，之后内容变了
  hash?: string;                       // unavailable 时没有
  table: { name: string; label?: Record<string, UntrustedText> };
  fields: Array<{
    field: FieldName; label?: Record<string, UntrustedText>;
    type: FieldType; unit?: string; values?: string[]; required: boolean;
    min?: string; max?: string; scale?: number;   // 字段定了才有；不进哈希，它们只会让写入被拒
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
  id: string; at: Instant; kind: "created" | "changed";
  table: TableId; row?: RowId; entity?: EntityId;   // 状态类表给 entity；区块后来改了表的，仍是当时写的那张
  state: "written" | "unchanged" | "waiting" | "conflict" | "not_applied" | "undo_waiting" | "undone" | "changed_since";
  undoable?: true;
  undo_blocked?: "confirmed_item" | "deleting" | "source_deleted" | "restored";
  values?: Values;                     // 现读，只含区块此刻还有的字段；行读不到、或已不是同一张表时没有
  pending?: Array<{ field: FieldName; item: ItemId }>;
  item?: ItemId;
}

interface ActionRunParams {
  hash: string;
  /** match 的日期字段（不论从哪来）总要在这里；新增时，带默认值的日期字段也都要在这里。动没动过都带，不放进 values。
   *  改已有的行时，match 之外的日期字段照普通字段放进 values。取自 today 的，touched 只能是 false。 */
  dates?: Array<{ field: FieldName; value: DateStr; touched: boolean }>;
  row?: { row: RowId; ver: Ver } | null;   // 有 match 时必填；null：人看到的是没有行
  values: Array<{ field: FieldName; value: unknown; was_empty?: boolean }>;   // 改已有的行时必须带 was_empty
}

interface ActionEnableParams { hash: string }

interface ActionUndoParams { entry: string; date?: DateStr }   // date：结果里的视图取哪一天，默认今天

/** view、enable、disable 的结果。 */
interface ActionViewResult extends CommonResult { view: ActionView }

/** run 与 undo 的结果。 */
interface ActionResult extends CommonResult {
  entry: ActionEntry;
  skipped?: FieldName[];               // undo：已被后来的改动盖住、没有退回的字段
  view?: ActionView;                   // 此刻的视图，按请求的那个日期取；区块已不在时没有
  replayed?: true;
}
```

- **幂等键**照现有的写法：`action_run` 与 `action_undo` 必须带 `Idempotency-Key` 头，没带报 `invalid_argument`（`missing`）。
- **值的写法**与 `query`、`write` 相同，带单位的是 `Quantity`。`rows[].values` 只含区块里的字段。
- **求值带上视图**：网页会话的 `artifact.evaluate` 结果多一项 `actions`，按区块 ID 给出每个显示着的操作区块的视图，进 `etag`。别的调用方没有这一项。它总是今天的：人选了别的日期之后，自动刷新不能拿它替换，页面另取那一天的 `artifact.action_view`。
- **`record` 不计入求值的时间与大小预算**：区块数、行数与记录条数都有上限。
- **自动刷新不覆盖正在填的内容**：底下的行变了就提示，保存时按人所见的 `ver` 走冲突规则。
- **渲染组件**只发出事件，不自己调用；宿主页面不接的，操作区块不显示（[`../13-web-viewer/04-host-components.md`](../13-web-viewer/04-host-components.md)）。

## 6. `worklist`

一张表上的一份清单，每行带几个操作：把状态一点改掉，或改几个字段。第 2 至 5 节对它同样适用，这里只写不同的。

```json
{ "id": "todo", "type": "worklist", "title": "待办",
  "table": "tasks",
  "where": [{ "field": "status", "op": "!=", "value": "done" }],
  "order": [{ "field": "due", "dir": "asc" }], "limit": 20,
  "show": ["title", "status", "due"],
  "actions": [
    { "name": "finish", "kind": "set", "field": "status", "to": "done" },
    { "name": "fix", "kind": "edit", "on_change": "correct", "fields": ["title", "due"] }
  ] }
```

```ts
interface WorklistBlock extends Omit<BlockBase, "note"> {
  type: "worklist";
  table: TableName;                    // 引用的 slot 里的一张基础表，三种时间类型都可以
  where?: Array<{ field: FieldName; op: WhereOp; value?: Value | Value[] | boolean }>;   // 至多 8 条，同时成立；写法同 query 的 where，不收 valid_from、valid_to
  order?: Array<{ field: FieldName; dir: "asc" | "desc" }>;   // 至多 3 个；相同的再按行或实体的 ID 排
  limit?: number;                      // 1 到 50，默认 20
  show: FieldName[];                   // 1 到 8 个
  actions: WorklistAction[];           // 1 到 3 个
}

type WorklistAction = { name: string } & (   // 区块内唯一，写法同区块 ID；不显示
  | { kind: "set"; field: FieldName; to: Value }          // 一点即写
  | { kind: "set"; field: FieldName; choose: true }       // 由人从取值里选
  | { kind: "edit"; fields: FieldName[]; on_change?: "correct" | "update" });   // 1 到 6 个字段；on_change 的默认值见下
```

- **行按表读，不取自 Spec 的查询。** 取自查询的话，一行里可以拼上另一行的 ID，人点的与改的就不是同一行。代价是只能是一张表上的筛选与排序，汇总与图表上不能改。
- **状态类表的一行是一个实体**，取此刻生效的值。此刻没有生效的一段的实体（撤销了一段，或还没开始）不列，执行时按 `row_gone` 答。
- **写状态类表不带区间**，照 `write` 的规则（[`../04-contract.md`](../04-contract.md) 第 5 节）：`update` 从现在起，到已记录的下一次变化为止；`correct` 改的是包含现在的那一整段，从那一段的起点算起。所以控件要说出管到哪里，视图为此给出操作用到的每个字段此刻那一段的起止。
- **`on_change` 的默认值**：状态类表是 `update`，别的是 `correct`。状态类表上默认成 `correct` 的话，把三个月前定的目标从 A 改成 B，过去三个月也会一起变成 B。
- **`set` 只用于 `enum` 与 `boolean` 字段**，意图一律是 `update`。
- **`edit`** 只写人改过的字段，意图照第 1 节的规则：显示时是空的填上值是 `update`，已有值的照 `on_change`。
- **`entity_key` 的字段不能改**：改它等于改这一行是谁。
- **控件的文字由组件照视图拼**，如「状态改为 done」，不由 Agent 写。枚举值没有展示名，照原值显示。
- **写进已有行的每个字段，人都看得到**：`set` 只写一个字段，控件上写明是哪个字段、改成什么；`edit` 只写人在表单里改过的。不能配成点一下时顺带写别的字段（如完成日期）：这些值都记为本人给的，人没看见的不能算。
- **没启用、或没有写权限的，清单照样显示**，只是没有操作。

**保存时的检查**，与第 1 节一样报 `action_invalid`，此刻有一条不过，区块就是 `unavailable`：

| `reason` | 什么时候 |
|---|---|
| `table` | 表不存在，是派生表或外部只读表 |
| `field` | 用到的字段不存在；操作要改的是来源键字段、`ref` 字段或 `entity_key` 的字段 |
| `value` | `to` 的值不合字段的取值 |
| `where` | 条件的字段、比较符与值对不上 |
| `show` | `show` 里既没有必填的 `text` 或 `date` 字段，也没有 `entity_key` 的字段：认不出是哪一行 |
| `action` | 操作的名字重复；`set` 用在了别的类型上 |

**执行**（第 3 节）时：

- 页面带回所见的哈希、操作的名字、目标行与它的 `ver`；由人选的带选中的值，`edit` 带改过的字段。没有日期要带；状态类表上，另带要改的每个字段显示时那一段的起点。
- 第 4 步核对的是：目标行仍符合 `where`，不符合的报 `row_gone`。排序与 `limit` 不核对，别的行增减不影响这一行。
- **段变了**：状态类表上，时间过去也会让值变，而 `ver` 不变。早先记下「从 20 日起 done」，页面在 19 日打开，显示 todo，人 20 日才点，写下的就落在另一段上。所以要改的字段此刻所在的段，起点与页面带回的不同就拒绝，报 `span_changed`，给回新视图，填的值留着。
- 拒绝只有 `changed`、`not_enabled`、`unavailable`、`row_gone`、`span_changed` 五种。
- **请求不对的**，另有：操作的名字不存在；该带的值没带，或带了这种操作不收的；选的值不在字段的取值里；`edit` 一个字段都没改；`artifact.action_view` 或撤销带了 `date`：清单没有「哪一天」。
- **来源**：`set` 的目标值与 `edit` 改的值都记为本人给的，`to` 是 Agent 配的也一样：点它就是为了定下这个值。

**写完之后**，那一行即使不再符合 `where`，也留在原位，只给撤销。自动刷新不移走它（这次写入自己就会触发一次），人主动刷新或重新打开才移走。立刻消失的话，第二下会点到别的行。

- 它的撤销用执行结果里的那条记录，不靠「最近 3 条」：连点几行时，3 条装不下。
- **结果里的视图在写入提交之后读**，读超时就不带；已经写成的，不因此报失败。
- **点错了用撤销，不要再点回来。** 状态类表按日记的，同一天第二次改同一个字段会抹掉当天的那次变化，要确认；页面照「等待确认」显示，并这样提示。

**读清单要扫表**，所以与 `record` 不同，它计入一次求值的时间预算（[`03-evaluation.md`](03-evaluation.md) §4），超时的区块是 `unavailable`（`timeout`），不影响别的区块。这是一时的：启用状态不变，对已显示的行执行也照常，因为执行只核对那一行。

**也计入整个响应的大小上限**（4 MiB）。超出时少给行，标 `more_rows`；单个值从不截断：截过的值拿去预填，一保存就把原文盖短了。

```ts
interface WorklistView {
  type: "worklist";
  block: BlockId;
  state: "enabled" | "needs_enable" | "read_only" | "unavailable";
  unavailable?: { reason: "source_removed" | "timeout" | "table" | "field" | "value" | "where" | "show" | "action"; field?: FieldName };
  enabled_before?: true;
  hash?: string;
  table: { name: string; label?: Record<string, UntrustedText> };
  fields: Array<{                      // show、where 与操作用到的全部字段
    field: FieldName; label?: Record<string, UntrustedText>;
    type: FieldType; unit?: string; values?: string[]; required: boolean;
    min?: string; max?: string; scale?: number;
  }>;
  show: FieldName[];
  where: WorklistBlock["where"];
  order: WorklistBlock["order"];
  limit: number;
  actions: WorklistAction[];
  timezone: string;
  rows: Array<{ row?: RowId; entity?: EntityId; ver: Ver; values: Values;
                spans?: Record<FieldName, { from?: string; to?: string }> }>;   // 状态类表给 entity 与 spans，别的给 row；values 含 fields 里的全部字段，spans 是操作要改的字段此刻那一段，字段为空时也给
  more_rows?: true;
  recent: ActionEntry[];
}

interface WorklistRunParams {
  hash: string;
  action: string;                      // WorklistAction.name
  target: { row?: RowId; entity?: EntityId; ver: Ver };   // row 与 entity 只给一个
  spans?: Record<FieldName, { from?: string }>;   // 状态类表必填：要改的每个字段，显示时那一段的起点，照视图里的带回
  value?: Value;                       // choose 时必填，别的不收
  values?: Array<{ field: FieldName; value: unknown; was_empty: boolean }>;   // edit 时必填，别的不收
}
```

## 7. 不做

下面几种写入，操作区块不提供，页面写入的事件格式也不收它们的键（[`../09-event-format.md`](../09-event-format.md) §5.6）。理由见决定记录 [`artifact-actions.md`](../../process/decisions/artifact-actions.md) 第 10 节与 [`page-action-source.md`](../../process/decisions/page-action-source.md) 第 4 节。

- **带起止时间的写入**，如「从下周一起目标改成 B」：区间是谁给的，还没有地方记。
- **新建状态类表的实体**：要给 `entity_key`，它是内容，两段来源都带的话，删了一段还留在另一段里。
- **按来源键写**：来源键给同步用，不带 `ver`，挡不住页面打开之后别人的改动。
- **一次写下互相引用的两行**：要用临时名。在已有的行下新增一行不受此限，`ref` 的值就是那一行的 ID；它也还没有提供。
