# SaveSlot · Artifact · 01 Spec 的格式

[English](../../../spec/12-artifacts/01-spec-format.md) · 简体中文

> 类型用 TypeScript 写，只表达形状，约定同 [`04-contract-types.md`](../04-contract-types.md) §0.1。注释里的约束由服务端校验，违反时报 `validation_failed`（`reason: "artifact"`），`details` 逐条列出（§6）。

## 1. 顶层

```ts
interface ArtifactSpec {
  spec_version: 1;
  /** 纯文本，1–80 个字符，不含换行与控制字符。 */
  title: string;
  /** 纯文本，至多 500 个字符，可含换行。显示在标题下：只在标题说不清时写，不复述标题（[`02-blocks.md`](02-blocks.md) §7）。 */
  description?: string;
  /** 至多 3 个。键是参数名（§3）。 */
  params?: Record<ParamName, ParamDecl>;
  /** 1–8 条。键是查询名（§4）。 */
  queries: Record<QueryName, QueryDecl>;
  /** 1–24 个，数组顺序就是页面上的顺序。 */
  blocks: Block[];
}
```

- **Spec 里没有的东西**：Artifact ID、所属租户、引用的 slot、修订号、作者、时间。这些由服务端放在 Spec 之外（[`../04-contract.md`](../04-contract.md) §18）。所以同一份 Spec 可以作为参考交给另一个 slot 使用，引用哪个 slot 在新建时指定。
- **未知的键一律拒绝**（`unknown_key`），包括嵌套对象里的。这样拼错的键不会被静默忽略。
- **整个 Spec 至多 64 KiB**，按存下的文本（下一条）的 UTF-8 字节数计。
- **存下的文本**：整个 Spec 经 HTTP 请求的 JSON 正文送来时，存下的是收到的 JSON 文本，一个字节都不改：不重新序列化、不做规范化，键的次序照原样。经 MCP（宿主或 SDK 已经把参数解析过了）以及 JSON Patch 的结果，由服务端把 Spec 序列化一次，存下这段文本；这时键的次序是服务端的，不一定是调用方写的次序。两种情况下存下的文本之后都不再重新序列化，`artifact.get` 原样返回。执行与显示的次序都照存下的次序：`queries` 按书写顺序执行，`blocks` 按数组顺序显示。
- **名字的写法**：参数名、查询名、区块 ID 都是 `^[a-z][a-z0-9_]{0,31}$`，各自在自己的集合里唯一。
- **纯文本**：Spec 里所有给人看的字符串（标题、说明、标签、区块文字）都是纯文本，不是 Markdown，不解释 HTML。
- **字符串必须已是 NFC**：Spec 里任何一个字符串（键与值），解码之后（`\u` 转义还原之后）不是 Unicode NFC 的，校验拒绝（`malformed`，`path` 指到这个字符串）。服务端不替调用方规范化：规范化会改掉调用方写的字符串，按原文存的文本也就得重新序列化；只对 JSON 文本做规范化，又碰不到写成转义的字符。
- **同一个对象里键出现两次**：存下收到的 JSON 文本时（HTTP），其中某个对象有重复的键，校验拒绝（`malformed`，`path` 指到这个对象）。经其他渠道送来的 Spec 已经解析过，不存在这个问题。
- **至多嵌套 32 层**：对象与数组至多嵌套 32 层，Spec 本身算第一层（合法的 Spec 大约 6 层）。更深的对象或数组，校验拒绝（`malformed`，`path` 指到到达上限的那一处），不论 Spec 是以文本送来还是已经解析过。JSON Patch 里的 `value` 同样受这个上限（`malformed`，`path` 是 `"/patch/<n>"`）。

## 2. 不接受的东西

不接受 HTML、脚本、样式（颜色、字号、CSS、类名）、远程资源（图片、字体、链接）、内联数据集（把数值直接写进 Spec）。页面上显示的数值只能来自查询结果。这些都没有对应的键，写了按未知的键拒绝。

**作者声明的显示项不算数据**：`choice` 参数的 `options`、区块里的常量（如 `band` 的 `from_value`、`to_value`）、`board` 的 `groups`，是作者写下的静态显示项，不作为数据显示；它们受各自的个数与长度上限约束。

## 3. 参数

查看者在页面上能切换的值。参数是页面上唯一的交互：切换参数只是换一组值重新求值，不改 Spec。

```ts
type ParamName = string;

type ParamDecl = DateRangeParam | ChoiceParam;

interface DateRangeParam {
  kind: "date_range";
  label: string;                         // 1–40 个字符
  /** 默认的范围。 */
  default: DateRangePreset;
  /** 页面上给出的预设，至多 8 个，含 default。不给时用 default 一个。 */
  presets?: DateRangePreset[];
  /** 是否允许查看者输入自定义的起止日期。默认 false。 */
  custom?: boolean;
  /** 自定义范围的最大天数。custom 为 true 时必填，至多 366。 */
  max_days?: number;
}

type DateRangePreset =
  | "today" | "yesterday"
  | "last_7_days" | "last_30_days" | "last_90_days"
  | "this_week" | "last_week" | "this_month" | "last_month" | "this_year";

interface ChoiceParam {
  kind: "choice";
  label: string;                         // 1–40 个字符
  value_type: "text" | "integer" | "date";
  /** 2–50 项，value 不重复。 */
  options: Array<{ value: string; label: string }>;   // value、label 各 1–60 个字符
  default: string;                       // 必须是 options 里的某个 value
}
```

- **日期按 slot 的时区计算**：`today`、`this_week` 等在求值时按 Artifact 引用的 slot 的时区换成起止日期（含首日、含末日）；周以周一为始，与受限 SQL 的 `date_trunc('week', …)` 一致。`this_week`、`this_month`、`this_year` 是含今天的整个日历周期（周一到周日、当月 1 日到月末、1 月 1 日到 12 月 31 日），今天之后的日子也在内，与 `last_week`、`last_month` 取上一个完整周期一致；`today`、`yesterday` 各是一天，`last_7_days`、`last_30_days`、`last_90_days` 都截止到今天。要「截止到今天」，用 `last_…_days`。
- **值的写法**：`integer` 写成十进制字符串，`date` 写成 `YYYY-MM-DD`，与契约里值的编码一致。
- **不做多选**：选中项个数不固定，写不成固定个数的位置参数，而受限 SQL 不收数组参数（[`11-restricted-sql.md`](../03-data-model/11-restricted-sql.md)「语句形状」）。
- **选项是静态的**：不从查询结果里取，所以能在求值前核对传来的值（[`03-evaluation.md`](03-evaluation.md) §3）。

## 4. 查询

```ts
type QueryName = string;

interface QueryDecl {
  /** 一句受限 SQL（单条 SELECT），用引用 slot 的表名与字段名。至多 8,000 个字符。 */
  sql: string;
  /** 位置参数 $1…$n 的来源，按顺序；个数必须与 SQL 里的 $n 相同。 */
  args?: QueryArg[];
  /** 返回的最大行数。默认 100，上限 500。 */
  max_rows?: number;
}

type QueryArg =
  | { param: ParamName }                          // choice 参数的当前值
  | { param: ParamName; part: "from" | "to" }     // date_range 参数的起止日期
  | string | number | boolean | null;             // 常量；字符串至多 200 个字符
```

- **SQL 的规则就是受限 SQL 的规则**（`sql` 的场合，[`11-restricted-sql.md`](../03-data-model/11-restricted-sql.md)）：按名字解析，每次求值重新绑定；可以用 `saveslot_today()`、`saveslot_now()`；不能用 `NOW()`。Artifact 不另设一套 SQL 白名单。
- **只能读引用的 slot**：求值时可见范围收窄到这一个 slot（[`03-evaluation.md`](03-evaluation.md) §2）。写了别的 slot 的表，按受限 SQL 的规则报找不到这张表。
- **参数只以位置参数传入**，不拼接进 SQL 文本。`date_range` 的 `from`、`to` 都是 `date`。
- **派生表**：会被多个 Artifact、多个 Agent 复用的口径，建议做成 slot 的派生表，查询里只做窗口、排序、截取；校验时发现可复用的聚合会给提示（§6.2）。派生表做不了的（明细、跨表关联、依赖「今天」的口径）照常查基础表。

## 5. 区块

区块的公共字段与各类型的绑定见 [`02-blocks.md`](02-blocks.md)。这里只列与 Spec 整体有关的规则：

- `blocks` 的顺序就是页面上的顺序；手机上按这个顺序排成单列。
- 每个区块的 `id` 在 Spec 里唯一，修改时用它定位（[`../04-contract.md`](../04-contract.md) §18「写」）。
- 区块引用的查询名必须在 `queries` 里，`query`、`based_on` 与正文里的 `{{查询名.列名}}`（[`02-blocks.md`](02-blocks.md) §4）都算引用；`queries` 里没被任何区块引用的查询给提示，不拒绝。

## 6. 校验

保存（新建、修改、恢复）时按顺序做下面几步；前一步有错就不做后一步，一次返回这一步发现的全部错误。

1. **结构**：JSON 能解析；字符串都是 NFC（§1）；键与类型符合本章与 [`02-blocks.md`](02-blocks.md)；限额；名字的写法；残留的不可信边界标记（[`05-surfaces.md`](../05-surfaces.md) 第 5 节）。
2. **引用**：区块引用的查询存在：`query`、`based_on`，以及 `text`、`callout`、`insight` 正文里 `{{查询名.列名}}` 的查询名（不在时 `path` 指到 `body`，[`02-blocks.md`](02-blocks.md) §4）；查询引用的参数存在；`$n` 的个数与 `args` 相同；区块 ID 不重复。
3. **试跑**：以调用者的身份、在引用的 slot 上、用参数的默认值执行每条查询（[`03-evaluation.md`](03-evaluation.md)）。新建时 Artifact ID 在这一步之前分配，试跑的读取带它（[`03-evaluation.md`](03-evaluation.md) §6）。试跑受整次求值的时间预算约束，有查询没执行到就拒绝保存（[`03-evaluation.md`](03-evaluation.md) §4）。
4. **绑定**：按试跑得到的列定义（列名、类型、单位），检查每个区块绑定的列存在、类型合用、形状对得上（[`02-blocks.md`](02-blocks.md) §2）。列定义不依赖返回了几行，所以试跑结果为空时照样能检查。

### 6.1 错误

报 `validation_failed`，`reason: "artifact"`（新增取值）。`details` 每条一项，用现有的 `ValidationDetail` 形状（[`04-contract-types.md`](../04-contract-types.md) §9）：`path` 是 Spec 里的 JSON 指针（如 `"/blocks/2/y/0"`、`"/queries/daily/sql"`），`code` 是明细码，`line`、`sql_reason`、`max` 照现有写法。

**用现有的明细码**：

| `code` | 在 Spec 里表示 |
|---|---|
| `malformed` | 不是合法 JSON，值的类型不对，或字符串解码之后不是 NFC（§1） |
| `out_of_bounds` | 个数、长度、大小超限（带 `max`） |
| `duplicate_name` | 区块 ID、选项值重复；声明的名字（参数名、查询名、区块 ID）不符合写法时也用它，`reason: "name"` |
| `unknown_reference` | 区块引用了不存在的查询（含正文里 `{{查询名.列名}}` 的查询名，以及不符合名字写法的 `query`、`based_on` 项：它不指向任何查询）；`args` 引用了不存在的参数，或 `part` 与参数种类不符 |
| `untrusted_marker` | 残留的不可信边界标记 |

**新增的明细码**：

| `code` | 什么时候 | 附带 |
|---|---|---|
| `unknown_key` | 未知的键 | — |
| `spec_version` | 不认识的 `spec_version` | — |
| `unknown_block_type` | 不认识的区块类型 | — |
| `args_mismatch` | `$n` 的个数与 `args` 不同 | — |
| `query_failed` | 试跑时受限 SQL 拒绝或执行出错；单条查询超时也是它 | `sql_reason`、`line`（同 `sql_rejected` 的取值；超时是 `timeout`）；`sql_message`，即 `sql` 对同一条 SQL 说的话；能给出改法时有 `suggestion`（超时与内部错误都不给） |
| `trial_budget_exceeded` | 试跑时整次求值的时间预算用完，有查询没执行到（`path` 指到第一条） | — |
| `missing_query` | 区块要数据而没写 `query`（如 `hero` 给了 `value` 却没有 `query`） | — |
| `template_query_not_based_on` | `insight` 正文的 `{{查询名.列名}}` 引用了不在它 `based_on` 里的查询 | — |
| `patch_test_failed` | `artifact.update` 的 JSON Patch 里一项 `test` 不成立（`path` 是 `"/patch/<n>"`，`n` 是那一项的下标） | — |
| `patch_path_missing` | JSON Patch 里一项的路径在 Spec 里不存在（`path` 同上） | — |
| `binding_column_missing` | 绑定的列（含正文里 `{{查询名.列名}}` 的列，`path` 指到 `body`）不在查询结果里 | `columns`（新增的附带字段：查询实际有的列名、类型、单位） |
| `binding_type_mismatch` | 列的类型不合这个绑定（如数值轴绑了 `text`） | `columns` |
| `binding_shape` | 查询的形状不合这个区块（如标量绑定的试跑返回了多行） | — |
| `action_invalid` | 操作区块的表、字段或取值不合要求（[`05-actions.md`](05-actions.md) §1、§6） | `reason` |

- **不返回数据库的原始错误，也不返回试跑结果。** 试跑的行不出现在任何错误或回执里。
- **列类型为 `unknown`** 时（内核推不出类型），要求数值的绑定报 `binding_type_mismatch`，说明里建议在 SQL 里显式转换；只当作文本显示的绑定照常接受。

### 6.2 提醒

保存成功时可以带，不阻止保存。加进现有的 `Warning` 联合类型（[`04-contract-types.md`](../04-contract-types.md) §7），每条带 `path`：

| `code` | 什么时候 |
|---|---|
| `query_empty` | 某条查询试跑返回 0 行 |
| `scalar_missing` | 标量绑定的值试跑为 `null` |
| `query_unused` | 某条查询没有被任何区块引用（只被正文里的 `{{查询名.列名}}` 引用也算被引用） |
| `derived_candidate` | 查询里的聚合与 slot 里已有派生表的规则相同，或在引用同一个 slot 的其他 Artifact 里重复出现，建议改用或新建派生表。**这一版还不发出**：两个聚合怎样算规则相同还待定义，定义之前保存不给这条警告 |
| `insight_literal_number` | `insight` 正文里 `{{…}}` 之外出现了数字（[`02-blocks.md`](02-blocks.md) §5） |

## 7. 版本演进

- `spec_version` 现在只有 `1`。**只做加法**：加可选的键、加区块类型、加枚举值，不升 `spec_version`；渲染器遇到不认识的区块类型时保留它的 `width`、`title` 与 `note`，在正文处显示「这个区块需要更新（未知类型：`<type>`）」，其余照常。
- **渲染器显示时遇到不认识的东西**（由更新的版本保存或给出），按下面显示；只涉及一处的，其余照常：
  - 不认识的键：忽略。这只管显示；保存时的校验照旧按未知键拒绝（§6）。
  - 不认识的枚举值（已知键的新取值）：在它决定区块种类或画法的地方，那个区块显示「需要更新」；别处按这个键没写时处理。
  - 查询结果里取值列的值（`polarity_column`、`tone_column`）不在此列：不认识的值按 [`02-blocks.md`](02-blocks.md) 里那一列对「别的取值」的规定处理，不显示占位，所以由更新的版本加入的取值可能画得不对。`goals` 的 `down_to` 就是这样：不认识它的渲染器把当前值画成目标值的比例。
  - 不认识的日期范围预设：参数栏里不列出；它是当前显示的范围时，参数栏写它的起止日期代替名字，因别的参数改变而求值时原样传它。
  - 不认识的参数种类：参数栏里显示它的 `label`，不显示值，不可切换；求值时不传它的值，由服务取默认值。
  - 求值结果里不认识的查询状态：引用这条查询的区块显示「这个值需要更新才能显示」；不认识的单元格编码：那个单元格显示同一句话。
  - `spec_version` 比渲染器认得的新：整个 Artifact 只显示「需要更新」，不尝试画任何区块。
- 不兼容的改动（改键的含义、删键）才升 `spec_version`；服务端同时接受新旧两版，已保存的修订不改写。
- **旧进程遇到新写法**：服务器模式下几个版本的进程可能同时运行。一个进程在存下的 Spec 里遇到它不认识的区块类型、键或参数种类（由更新的版本保存）时，对这个 Artifact 的 `update`、`restore`、附带求值的 `get`、`evaluate`、`health` 答 `unavailable`（`outdated`），不报校验错误：Spec 没有错，是这个进程旧了。
- 后续引用多个 slot 时：在顶层加可选的 slot 别名表、在 `QueryDecl` 加可选的 `slot`；不写时仍指唯一引用的 slot。这是加法，不升版本。

## 8. 例子

```json
{
  "spec_version": 1,
  "title": "支出看板",
  "params": {
    "period": { "kind": "date_range", "label": "时间", "default": "last_7_days",
                "presets": ["today", "last_7_days", "this_month"] }
  },
  "queries": {
    "summary": {
      "sql": "SELECT count(*) AS entries, sum(amount) AS total FROM expenses WHERE spent_on BETWEEN $1 AND $2",
      "args": [{ "param": "period", "part": "from" }, { "param": "period", "part": "to" }]
    },
    "daily": {
      "sql": "SELECT spent_on AS day, sum(amount) AS total FROM expenses WHERE spent_on BETWEEN $1 AND $2 GROUP BY spent_on ORDER BY spent_on",
      "args": [{ "param": "period", "part": "from" }, { "param": "period", "part": "to" }]
    }
  },
  "blocks": [
    { "id": "kpis", "type": "stats", "width": "full", "query": "summary",
      "items": [{ "label": "笔数", "column": "entries" }, { "label": "支出", "column": "total" }] },
    { "id": "trend", "type": "chart", "width": "full", "query": "daily",
      "kind": "line", "x": "day", "y": ["total"] },
    { "id": "list", "type": "table", "width": "full", "query": "daily",
      "columns": [{ "label": "日期", "column": "day" }, { "label": "支出", "column": "total" }] }
  ]
}
```

三个区块，每次求值执行两条查询；折线图与表格共用 `daily`。把折线图换成柱状图只改 `kind`，不动 SQL。
