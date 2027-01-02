# SaveSlot · Artifact · 02 区块

[English](../../../spec/12-artifacts/02-blocks.md) · 简体中文

> 本章定**契约**：区块的公共字段、绑定形状、共用的数据语义、区块的字段、给 Agent 的写法指引与布局。每种区块的视觉规范（样子、空态与出错态、暗色）由渲染端实现，不进契约；风格由看的人选（[`../13-web-viewer/06-styles.md`](../13-web-viewer/06-styles.md)），Spec 不感知。

## 1. 公共字段

```ts
type Block = HeroBlock | SectionBlock | StatsBlock | ChartBlock | TableBlock
  | CardsBlock | ListBlock | TimelineBlock | TextBlock | CalloutBlock | InsightBlock
  | GoalsBlock | CalendarBlock | BoardBlock | SpansBlock | FunnelBlock
  | RecordBlock | WorklistBlock;      // 能写数据的区块，见 05-actions.md

interface BlockBase {
  id: BlockId;                        // ^[a-z][a-z0-9_]{0,31}$，Spec 内唯一
  type: string;
  /** 桌面上占的宽度。默认 "full"。手机上一律整行。 */
  width?: "full" | "two_thirds" | "half" | "third";
  /** 区块标题，纯文本，至多 60 个字符。 */
  title?: string;
  /** 区块下方的小字说明，纯文本，至多 200 个字符。 */
  note?: string;
  /** 不显示，但保留在 Spec 里。默认 false。查看界面上的「隐藏区块」就是改它。 */
  hidden?: boolean;
}

/** 要数据的区块都有 query。 */
interface DataBlockBase extends BlockBase {
  query: QueryName;
}
```

- **列名绑定**：区块用列名指向查询结果里的列，不用下标。列名按查询结果 `columns[].name` 逐字比较。
- **绑定的列**（可逐项列举）：区块里凡是名为 `column`、`x`，或以 `_column` 结尾的字段（含 `items[]`、`columns[]` 等数组里的对象），`y[]` 里的列（字符串本身，或对象里的 `column`），以及文字正文里 `{{查询名.列名}}` 引用的列，都算这个区块**绑定的列**。凡是要说「区块绑定的列」的地方（例如只交出区块用到的列），都按这个定义算；以后新增的绑定字段也照这个命名，自动落进定义。
- **一条查询可以给多个区块用**；求值时只执行一次。

## 2. 绑定形状

每种区块声明它要的数据形状。保存时按试跑的结果检查（[`01-spec-format.md`](01-spec-format.md) §6）；查看时按实际结果再判一次。

| 形状 | 要求 | 0 行 | 多行 |
|---|---|---|---|
| **标量**（scalar） | 一行；取其中指定的列 | 空态 | 保存时 `binding_shape`；查看时该区块显示出错，不默认取第一行 |
| **序列**（series） | 多行；一列作横轴（日期、时刻、文本或数值），一到多列作纵轴（数值） | 空态 | 正常 |
| **行集**（rows） | 任意行；按列显示 | 空态 | 正常；超过 `max_rows` 时显示「仅显示前 N 项」 |
| **无数据**（none） | 不引用查询 | — | — |

列的类型要求：

| 绑定 | 接受的列类型 |
|---|---|
| 数值（指标值、纵轴、进度） | `integer`、`decimal`、`quantity` |
| 时间轴 | `date`、`datetime`、`zoned_datetime` |
| 类别轴、标签 | `text`、`enum`，以及上面的任何类型（按文本显示） |
| 文字显示 | 任何类型 |
| 布尔（`highlight_column`） | `boolean` |
| 取值列（`polarity_column`、`tone_column`） | `text`、`enum` |

成对的数值列（`target_column` 与它对应的数值列；`goals` 的 `target_column`、`start_column` 与它的 `current_column`；`delta_column` 与它对应的数值列）**单位必须相同**，不同时报 `binding_type_mismatch`（附 `columns`）。不为这些新增明细码。

列类型为 `unknown` 的，只能用于文字显示（[`01-spec-format.md`](01-spec-format.md) §6.1）。

## 3. 共用的数据语义

所有区块用同一套，避免同一个数在两个区块里显示得不一样：

- **按类型与单位显示**：数值按十进制原文与列的单位显示，不经过浮点；`quantity` 带单位；日期照原样显示，查询结果里的时刻按 slot 的时区显示（求值结果的 `timezone`，[`03-evaluation.md`](03-evaluation.md) §5），`unknown` 列里的时刻（`timestamptz` 列，[`../03-data-model/11-restricted-sql.md`](../03-data-model/11-restricted-sql.md)「类型」）也一样。按天分组的查询也按 slot 的时区取那一天（`saveslot_date`），按天给时刻分组的区块同样如此；所以不论谁来读，一个时刻显示的日期就是它归入的那一天。读者的设备在别的时区时，组件在区块之前写明时区（[`../13-web-viewer/05-browsing.md`](../13-web-viewer/05-browsing.md) §12）。求值结果里没有 `timezone` 时（来自较旧的服务），时刻按读者设备的时区显示；`insight` 的撰写时刻始终按读者设备的时区显示。
- **`null` 与 `0` 不混**：`null` 显示「暂无记录」，`0` 显示 `0`。
- **缺的不补**：序列里没有行的日期不补成 0（受限 SQL 的分组聚合本来就不为没有输入的分组产生行）；`line` 与 `area` 图遇到 `null` 点时断线，不跨过连线也不补 0。
- **不够连成线时不画图**（`line`、`area`）：会画出来的行里，每个系列有值的点都不到两个时，不画图，改为列出这些点的横轴值与数值，有参考区间时一并列出，并注明「数据还不够看趋势」。有一个系列够两个点就照常画图；一个有值的点都没有时显示空态。
- **日期按真实间隔排**：`line`、`area`、`scatter` 的横轴是 `date` 或 `zoned_datetime` 时，`bar`、`stacked_bar` 的横轴是 `date` 时，两点之间的距离就是两个日期或时刻之间的距离，隔了几天就空出几天。横轴是文本、枚举或数值的不受影响；以时刻作横轴的柱状图按行等距排，相隔几分钟的两根柱会细得看不见。
  - **距离**：`date` 按日历上的天数算，每天一样宽，不受夏令时影响；按月的数据，间距随各月的天数略有不同。时刻按实际经过的时间算。
  - **范围**从有数据的最早日期到最晚日期；这之前和之后没有记录的日子不画出来。只有一个日期时画在中间；所有行的日期都是 `null` 时显示空态。
  - **次序**：横轴是时间的图都按时间先后画，不论查询怎样排序，等距排的也一样；同一时间的几行按查询给出的次序。高亮、悬停与参考区间跟着各自的行。横轴为 `null` 的行不画，在区块下方注明有几行没有日期。折线图上同一时间有几行时，悬停列出每一行。
  - **刻度**取有数据的日期，放不下时抽稀。横轴是时刻的，取零点或整点，按显示时刻所用的时区算；范围里没有整点时，取有数据的时刻。
  - **按月**：横轴是 `date`，日期不止一个，且每个都是当月 1 日时，一行代表那个月，横轴写月份（`1月`），跨年时带年份（`2026年1月`）。悬停显示的仍是原来的日期。
  - **折线跨过没有行的日子照样相连**，只有 `null` 点断线；随行变化的参考区间也一样。至多 60 行时画出每个点，让人看得出哪几天有记录；更多时只画高亮的点和两侧都没有线相连的点，首尾的也算。
  - **柱宽**：同一个日期并排的几根合起来，不超过相邻两个日期的最小间隔；每根至少 2 像素，并且有上限，柱少时不连成一片。有两行是同一个日期，或这个最小间隔在图上不到 2 像素乘以并排的根数（堆叠的算一根）时，柱会互相盖住或看不见，整张图改按行等距排（按图当前的宽度判断，宽度变了重新判断，所以同一张图在手机上可以等距、在宽屏上按真实间隔），并在区块下方注明原因；日期本来就均匀的不用注明。
- **截断**：行数超过 `max_rows` 时显示「仅显示前 N 项」；占比类图表（`donut`）在截断时不画，改显示「数据过多，无法完整显示占比」。
- **分类过多**：类别轴超过 6 个时，按第一个数值列从大到小取前 6 项（`donut`、`hbar`）。
  - `donut` 把其余的合成「其他」，并注明：它画的是占整体的多少，可以相加。
  - `hbar` 不画其余的，也不把它们加起来，因为这一列可能加起来没有意义（平均值、比率、单价）；在图下方写明共多少个、画了多少个。
- **占比非负（`donut`）**：`donut` 会忽略值为 `null` 或负数的行；若没有任何非负数值行，则显示空态（「暂无记录」）而不画环。
- **数据标记**：查询结果带 `marks_summary`（有争议、待确认、可能受影响、部分已删除，[`04-contract-types.md`](../04-contract-types.md) §4.4）时，引用这条查询的每个区块都显示一行提示「含 N 条有争议或待确认的数据」，所有者能点进待处理事项。
- **外部只读表的读取范围**：查询结果带 `linked`（[`03-evaluation.md`](03-evaluation.md) §4）时，引用这条查询的每个区块为读到的每张外部只读表显示一行，结果为空时也显示：表名、读取的范围、它是不是默认窗口，以及提供方过滤掉了几处。提供方给的过滤原因不在查看界面里显示；CLI 与 MCP 把它作为不可信文本给出。
- **查询失败**：只让引用这条查询的区块显示「该区块暂不可用」；所有者另能看到错误码与 `path`。
- **不可信**：查询结果里的字符串只作为文本显示，不解释成标记、链接或格式。

## 4. 文字里的动态值

`text`、`callout`、`insight` 的正文可以嵌入 `{{查询名.列名}}`：

- 只能引用**标量形状**的查询（保存时检查；多行报 `binding_shape`）。
- 显示时按 §3 的规则格式化，**自带单位**（`quantity` 带它的单位，时长按渲染端的规则写成「7小时20分」这类形式）；正文里不要再写单位。值为 `null` 显示「暂无记录」。
- 正文其余部分是纯文本；`{{` 与 `}}` 之外不解释任何语法。要显示字面的 `{{`，写 `\{{`。
- **引用的写法**：`{{` 由其后第一个 `}}` 闭合，中间恰好是 `查询名.列名`，名字两侧不带空格：查询名符合名字的写法（[`01-spec-format.md`](01-spec-format.md) §1），列名不空、不含 `{` 与 `}`。`{{` 没有闭合，或中间是别的内容，正文报 `malformed`（第 1 步，`path` 指到 `body`）。
- **保存时的检查**，三种区块相同（[`01-spec-format.md`](01-spec-format.md) §6）：引用的查询不在 `queries` 里，报 `unknown_reference`（第 2 步）；查询在、列不在它的结果里，报 `binding_column_missing`（第 4 步，附 `columns`）。两者的 `path` 都指到 `body` 这个字符串（如 `"/blocks/3/body"`）。`insight` 另有 `based_on` 的检查（§5）。
- **只被正文引用的查询也算用到了**：不给 `query_unused`（[`01-spec-format.md`](01-spec-format.md) §6.2）。

## 5. 核心区块

下面是各区块的字段与绑定。

```ts
/** 页首：大标题与一个可选的关键数字。 */
interface HeroBlock extends BlockBase {
  type: "hero";
  query?: QueryName;                    // 标量；给了 value 就必须给（否则 validation_failed，missing_query）
  value?: { column: string; label: string };
}

/** 分节标题，不要数据。 */
interface SectionBlock extends BlockBase { type: "section" }

/** 一组指标卡。标量。 */
interface StatsBlock extends DataBlockBase {
  type: "stats";
  /** 1–4 项（一行放 4 张；更多就拆成两个 stats，或放进后面的分节）。 */
  items: Array<{
    label: string;                      // 1–60 个字符
    column: string;
    target_column?: string;             // 目标值，同一行
    delta_column?: string;              // 与上一期相比的变化量（数值），同一行
    /** 变化往哪个方向算好：体重、开销下降为好（down_good），步数、收入上升为好（up_good）。默认 neutral，只显示方向不着色。 */
    polarity?: "up_good" | "down_good" | "neutral";
    context_column?: string;            // 卡片底部的一行补充说明（文本），同一行
  }>;
}

/** 图表。序列；donut 是行集（类别 + 一个数值）。 */
interface ChartBlock extends DataBlockBase {
  type: "chart";
  kind: "line" | "area" | "bar" | "stacked_bar" | "hbar" | "donut" | "scatter";
  x: string;                            // 横轴列（donut：类别列）
  /** 1–4 个数值列（donut：恰好 1 个）。写成对象时 label（1–40 个字符）作图例与悬停里的系列名；只写列名时用列名。 */
  y: Array<string | { column: string; label: string }>;
  /** 布尔列：为真的点或柱高亮（例如离群的一天）。由查询算出，Spec 里不写数据值。 */
  highlight_column?: string;
  /** 参考区间：给常量（十进制字符串）或同一查询里的列，二者择一。 */
  band?: { from_value?: string; to_value?: string; from_column?: string; to_column?: string; label?: string };   // label 1–60 个字符
}

/** 表格。行集。 */
interface TableBlock extends DataBlockBase {
  type: "table";
  /** 1–8 列。手机上只保证前 3 列可见（其余在区块内横滑），最要紧的列（金额、状态）放前 3 列。 */
  columns: Array<{
    label: string;                      // 1–60 个字符
    column: string;
    /** 取值列：这一格的语气，取值 "good"、"warn"、"bad"，其余（含 null）不着色。由查询算出，例如 CASE WHEN spent > budget THEN 'bad' END。`text` 列里着色的格子按 enum 值的样子显示，不着色的照常显示文字；别的类型、空的格子，以及画了 bar_column 的首列，只给文字着色。 */
    tone_column?: string;
  }>;
  /** 数值列：在首列背后画按比例的浅色条（例如各分类的金额）。不必出现在 columns 里；负值与 null 不画条。 */
  bar_column?: string;
  // 显示：先显示 10 行，其余折叠成「展开其余 N 行」，展开后至多到查询返回的行数（max_rows）。
}

/** 卡片列表：每行一张卡。行集。 */
interface CardsBlock extends DataBlockBase {
  type: "cards";
  title_column: string;
  subtitle_column?: string;
  fields?: Array<{ label: string; column: string }>;   // 至多 4 项；label 1–60 个字符
}

/** 简单列表。行集。 */
interface ListBlock extends DataBlockBase {
  type: "list";
  column: string;
  secondary_column?: string;
}

/** 时间线。行集，按 time_column 升序显示（最早在前，空值排在最后）。 */
interface TimelineBlock extends DataBlockBase {
  type: "timeline";
  time_column: string;                  // 时间类型
  title_column: string;
  detail_column?: string;
}

/** 纯文本，可嵌标量值。 */
interface TextBlock extends BlockBase { type: "text"; body: string }        // 至多 2,000 个字符

/** 醒目的提示框。 */
interface CalloutBlock extends BlockBase {
  type: "callout";
  tone: "info" | "success" | "warning";
  body: string;                         // 至多 500 个字符
}

/** Agent 的解读。 */
interface InsightBlock extends BlockBase {
  type: "insight";
  body: string;                         // 至多 2,000 个字符
  /** 依据的查询名，1–4 个。 */
  based_on: QueryName[];
}
```

**`insight` 的规则**：

- 正文里 `{{查询名.列名}}` 引用的查询必须在 `based_on` 里，否则报 `validation_failed`（`template_query_not_based_on`）：「之后数据有更新」只按 `based_on` 判断。
- 正文里的数字一律写成 `{{查询名.列名}}` 引用，不写死。保存时，正文里 `{{…}}` 之外出现的数字（阿拉伯数字串）给提醒 `insight_literal_number`。
- 区块显示撰写时刻（这个区块最后一次被改的修订时刻）与 `based_on` 的查询。
- 撰写之后 `based_on` 的查询结果有变化时，**只对所有者**显示「解读写于某时，之后数据有更新」：按结果比较，不按写入位置（[`03-evaluation.md`](03-evaluation.md) §5）。
- 撰写时刻与「之后数据有更新」由求值结果的 `blocks_meta` 给出（[`03-evaluation.md`](03-evaluation.md) §5），不写进 Spec。

### 5.1 目标、日历、看板、区间、漏斗

```ts
/** 目标与完成度。行集：每行一个目标。 */
interface GoalsBlock extends DataBlockBase {
  type: "goals";
  label_column: string;
  current_column: string;               // 数值；null 显示「暂无记录」
  target_column: string;                // 数值；单位必须与 current_column 的相同（§2），不同报 binding_type_mismatch
  /** 取值列，这一行是哪种目标：前三种与 stats.polarity 一致，说超过目标算好（"up_good"）、不好（"down_good"，目标是上限，如预算）还是都不算（"neutral"）；"down_to" 的目标是要降到的值，如体重、欠款。不给时一律 up_good；取值是别的（含 null）时按 neutral，只显示进度、不着色。这是数据里的值，保存时不校验，不新增明细码。 */
  polarity_column?: string;
  /** 数值列：定下目标时的值，只用于 "down_to" 的行。单位必须与 current_column 的相同，不同报 binding_type_mismatch。 */
  start_column?: string;
}

/** 日历热力。序列：一列日期、一列数值。null 的日子与没有行的日子都画成空格（缺的不补），0 画成最浅的格。范围从结果里最早的日期到最晚的日期，按周排列。 */
interface CalendarBlock extends DataBlockBase {
  type: "calendar";
  date_column: string;                  // 只收 date（按日的格子；有意比时间轴窄）
  value_column: string;                 // 数值
}

/** 只读分栏看板。行集：每行一张卡，按 group_column 分栏。 */
interface BoardBlock extends DataBlockBase {
  type: "board";
  group_column: string;                 // enum 或 text
  /** 栏的顺序；列出的栏即使 0 张卡也显示（例如当前为空的阶段）。至多 12 项，每项 1–40 个字符，不重复（重复报 duplicate_name，超限报 out_of_bounds）。
   *  结果里出现、这里没列的值按出现顺序追加在后面，不丢。不给时按出现顺序。
   *  这是作者声明的显示项，不是数据值（01-spec-format §2 的例外）。 */
  groups?: string[];
  title_column: string;
  value_column?: string;
  meta_column?: string;
}

/** 阶段区间。行集：每行一段（某个对象在某个阶段的起止日期）。 */
interface SpansBlock extends DataBlockBase {
  type: "spans";
  label_column: string;                 // 对象，如客户名
  stage_column: string;
  start_column: string;                 // date
  end_column: string;                   // date；null 表示仍在这个阶段，画到求值日期
}

/** 漏斗。行集：每行一个阶段，按行的顺序从上到下。 */
interface FunnelBlock extends DataBlockBase {
  type: "funnel";
  stage_column: string;
  value_column: string;                 // 数值
}
```

`goals` 每一行的完成度按下表。不在表里的行（当前值或目标值是 `null`；目标值不大于 0 的 `up_good`、`neutral`；目标值不大于 0、当前值也没超过它的 `down_good`）没有完成度。没有完成度的行与表里写「不画」的行，连进度条的底槽也不画：空的底槽读起来是「进度为 0」。

| 这一行的目标 | 进度条 | 完成度的文字 |
|---|---|---|
| `up_good`、`neutral`，目标值大于 0 | 当前值占目标值的比例，至多画满 | 这个比例，可以超过 100% |
| `down_good`，当前值不大于目标值，目标值大于 0 | 当前值占目标值的比例 | 这个比例 |
| `down_good`，当前值大于目标值（目标值是 0 也算） | 满 | 超出多少，如「超出 ¥65」；不写成比例 |
| `down_to`，当前值大于目标值 | 有起始值时，是走完的那部分：（起始值 − 当前值）÷（起始值 − 目标值），当前值高于起始值时是 0；没有起始值时不画 | 还差多少，如「还差 0.7 kg」，不着色 |
| `down_to`，当前值不大于目标值 | 有起始值时满；没有时不画 | 「已达成」，与达到目标的 `up_good` 同色 |

- **有起始值**：给了 `start_column`，这一行的值不是 `null`，而且大于目标值。这时没到目标的进度条按整数百分比向下取，至多 99%：画满只表示已达成。
- **「超出」与「还差」的数**是当前值减目标值，按十进制算，带单位（§3）。单位是 `%` 时写成百分点，如「超出 5 个百分点」，免得读成相对目标超出 5%。列没有单位时只写数，「超出」「还差」两个词照写；单位由作者写进这一行的名称里，如「餐饮（元）」。按通常的位数舍入后会成 0 的，写出全部位数，如「还差 0.001 kg」。

## 6. 候选区块

`chips`（标签组）、`sequence`（按时间的序列值）、`matrix`（矩阵）的字段与绑定未定；加入时只做加法。

不做 HTML 区块。

## 7. 给 Agent 的写法指引

区块目录（MCP 的 `artifact_blocks`）把下面这些写给 Agent。它们不是校验规则，是写得好看的做法：

- **区块的宽度**：时间线与表格通常占整行（`width: "full"`），KPI 不与它们并排，否则矮的一边留出大片空白。至多 4 列的表格可以用 `two_thirds`，旁边放图表或 `insight`；至多 8 行的时间线也可以用 `two_thirds`。
- **日历的宽度**：格子有最大尺寸，放得太宽两边会空着。约 20 周以内用 `half`，一年以内用 `two_thirds`，更长的占整行；范围随参数变时按最长的算。
- **`stats`** 一行至多 4 项；有上一期可比时给 `delta_column` 与 `polarity`。
- **表格**：不要整表全给；最要紧的列放前 3 列。
- **只要前 N 行**：在 SQL 里写 `ORDER BY … LIMIT N`，排序值会并列时再加一列把次序定下来，并在标题里说明是前 N 项。N 超过 100 时把 `max_rows` 写成不小于 N（至多 500）。不要拿 `max_rows` 当 N 用：行数超过它，区块会显示「仅显示前 N 项」，读者会以为数据缺了。时间线要最近的 N 条时写 `ORDER BY <时间列> DESC NULLS LAST LIMIT N`，显示仍是升序。
- **一个 `stats` 放几个来源的数**：`stats` 只绑一条查询，而且只有一行。每个数写成一个标量子查询，例如 `SELECT (SELECT count(*) FROM tasks) AS tasks, (SELECT sum(amount) FROM orders) AS sales`。
- **长时间序列**：超过约 120 个点（例如一年的日数据）时，在 SQL 里按周分组再画；渲染器不替你聚合。
- **目标的种类**：从低处累积、不能超过上限的（预算、一天的屏幕时间）用 `down_good`；从高处往下、要降到某个值的（体重、欠款）用 `down_to`，并用 `start_column` 给定下目标时的值，这样才有进度条。`down_to` 只用在 `goals` 里：`stats.polarity` 说的是变化往哪边算好，没有这个取值。减重写成 `down_good`，没降到时会显示「超出」：它的意思是不要超过目标。渲染器分不清作者指的是哪一种，不会代为改。要降到 0 的（如没处理的冲突）也用 `down_to`，到 0 时显示「已达成」。几个数值列没有单位时，把单位写进 `label_column` 的文字里。
- **排序**：按可能为空的列降序排时写 `NULLS LAST`，否则空值排在最前（受限 SQL 收这个写法）。
- **枚举**：图例、表格里要给人看的文字，在 SQL 里用 `CASE` 把枚举值转成显示文字，不要把英文枚举值直接画出来。
- **着色由查询决定**：表格里要标出超支、逾期、冲突这类格子，用 `tone_column` 让查询算出语气，取值只有 `good`、`warn`、`bad`（`callout` 的 `tone` 是另一组取值）；渲染器不按列名或文字猜。用 `CASE` 转成的显示文字也这样着色。不要只靠颜色说明状态：给写着状态的那一列着色（如「逾期」），给名称或数值着色时，另有一列用文字写出状态。
- **指标的方向**：`stats.polarity` 按用户的目标选（在减重的人，体重 `down_good`），拿不准时用 `neutral`。
- **漏斗**：每个阶段的数量是到过这个阶段的数量，不是现在停在这个阶段的数量，否则后面的阶段可能比前面的多。只记了当前阶段时，先在 CTE 里按阶段数出 `n`，并用 `CASE` 给出阶段的次序 `ord`，外层再取 `sum(n) OVER (ORDER BY ord DESC)`；中途退出的只计入第一个阶段，并在 `note` 里说明。
- **文字不要假设数值**：`text`、`insight` 里的句子要在值为 0 或 `null` 时也通顺；不写「其中 {{q.n}} 个，建议优先跟进」这类在 0 时不成立的话，需要时把判断放进查询，例如用 `CASE` 算出要显示的短语，再用 `{{查询.列}}` 引用。
- **文字里的动态值**：`{{查询.列}}` 显示出来已经带单位，正文里不要再写（写「累计 {{q.total_min}}」，不写「累计 {{q.total_min}} 分钟」）。
- **`description`** 显示在标题下：只在标题说不清时写一句，不复述标题或用户的原话。
- **页面套路**：目录随附（`patterns`）五种常见页面套路，每项含名称、一行说明与所用区块：
  - `daily_overview`：先看关键数字，再看趋势图，最后看明细（`stats`、`chart`、`table`）。
  - `trend_review`：周期指标、时间序列与拆解图，加一段 Agent 解读（`stats`、`chart`、`insight`）。
  - `goal_progress`：汇总数字、对照目标的进度条，加按日习惯热力图（`stats`、`goals`、`calendar`）。
  - `record_list`：顶部汇总，下面放完整记录表或卡片列表（`stats`、`table`、`cards`）。
  - `timeline`：可选的页首关键数字，接着按时间顺序展示事件（`hero`、`timeline`）。

## 8. 布局

- 桌面按 12 栏网格排：`full` 占 12 栏，`two_thirds` 8 栏，`half` 6 栏，`third` 4 栏；一行放不下就换行。
- 手机（宽度 768px 及以下）按 `blocks` 的顺序排成单列，390px 宽不出现整页横向滚动；表格在区块内横向滚动。
- 区块宽度在 768px 及以下时（手机上就是这样），表格的前 3 列留在区块的可见范围内。各列在一行里放不下时，长文字先让：至多占两行，再长的以省略号结尾，点一下看全文。数字与日期不换行、不截断。这样仍放不下，表格才横滑，并露出下一列的一部分；只有数字、日期加上文字的最小宽度本身就超过区块宽度时，前 3 列才也要横滑。
- 暗色模式由渲染端处理，Spec 不感知。

## 9. 打开着的页面来了新数据

打开着的页面会自己换上新数据（[`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §3.1；分享给别人的页面见 [`../13-web-viewer/05-browsing.md`](../13-web-viewer/05-browsing.md) §13）。区块画在哪里，都会标出新数据改了什么。

- **什么算新数据**：同一个 Artifact、修订号和参数都相同，而值不同的结果。打开页面、换参数、换了修订号、换成另一个 Artifact，都直接显示结果，不加标记。值没有变就什么都不显示，不管这次求值的其他内容是否不同；手动刷新仍会说明已经查过。
- **只标变了的**，和屏幕上原来显示的比。其他区块和值不动。
- **什么时候显示**：只在页面被看着时。页面在后台时到的，等人回来看时再显示并标出。四分之一秒内到的几次结果合成一次显示；上一次还在动时，不开始下一次。

| 变了什么 | 怎样显示 |
|---|---|
| `hero`、`stats` 的数字 | 不同的字符移动着换成新的，数字带底色，数字旁短暂显示变了多少，放不下时在标签那一行；它不盖住别的文字，两处都放不下就不显示 |
| `goals` 的一行 | 进度条移到新长度，这一行带底色 |
| `table`、`list`、`cards`、`timeline`、`board` 的一行 | 新来的行撑开位置，带底色和一条边；没了的行先带底色，再合上；换了位置的行移过去。表格里只有变了的格子带底色，其他几种整行带底色 |
| 带坐标轴的 `chart` | 折线、柱或点从旧的形状移到新的。折线、面积、散点图上新的或变了的点，各有一个圆扩散一次；有新的或变了的柱时，那个位置的所有柱后面有一块底色。这样的点或有柱的位置超过 12 处时，只有形状会动 |
| `hbar` 图和 `funnel` | 条移到新的长度，变了的数字带底色 |
| `donut` 图 | 新的环马上就在，旧的环在它上面淡出，变了的数字带底色 |
| `donut` 图的「其他」 | 里面有项目来了、没了或变了时带底色；只是有项目被挤进去或挤出来，不带 |
| `calendar` 的一天、`spans` 的一行 | 那天有一圈框；那行带底色 |
| `text`、`callout`、`insight` 的正文，因其中的值而变 | 新的文字淡入，带底色 |
| 求值时间 | 标记还在时显示「刚更新」 |

- **人停在哪里，哪里就不动**：会移动或拿走指针所在处、焦点所在处的行先等着，格子则马上变。区块标题旁有一个按钮，写着有几行在等，点它就显示。指针静止满 5 秒后不再算；焦点算到最后一次按键或点按后 30 秒；手指按在屏幕上时算，离开后再算 5 秒。
- **看得见的内容留在原处**：上方看不见的地方有行来去时，它的位置不变，浏览器自己不管这件事时也一样。
- **哪行是哪行**：查询的行没有 ID。内容相同的是同一行，换了位置也是。夹在两个相同行之间的，按次序对，至少一半的值相同，就是同一行变了。区块没有显示的列变了，不算变。
- **折叠的行**：只有看得见的行会动。移到「展开」按钮后面或从那里出来的行，移动但不加标记。变化全在按钮后面时，给总数加底色。区块不会自己展开。
- **能横向滚动的表格**不会自己滚动。一行里变了的格子都看不见时，这行的第一格也带底色。
- **一次很多**：一起来去的行超过 12 行时，只加标记，不移动。
- **短**：一次移动约半秒，结果显示后约 2.6 秒标记消失。
- **数字随时都对**：文本从一开始就是新值。读到、复制到、搜索到的，不会是旧值或中间值。
- **读屏只说一次**：一句话，说有几个区块变了，不逐个值念。移动中的数字对它是一段完整的文字，就是新值。
- **减少动态效果时**（`prefers-reduced-motion`）不移动、不淡入淡出：同样的位置用静止的底色标约 4 秒。
- 底色是主题里的一个颜色。
