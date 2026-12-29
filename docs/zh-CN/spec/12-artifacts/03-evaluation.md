# SaveSlot · Artifact · 03 求值

[English](../../../spec/12-artifacts/03-evaluation.md) · 简体中文

> 求值 = 按某个修订与一组参数，执行 Spec 里的全部查询，得到按查询名组织的结果。查看、Agent 读取、保存时的试跑都经同一段求值。

## 1. 谁来求值、以谁的身份

求值**只在服务端**进行。查看端只按 Artifact ID 请求，不提交 SQL。

| 谁 | 经什么 | 以谁的身份执行查询 | 读取记录记在谁名下 | 读取来源 |
|---|---|---|---|---|
| 所有者 | 用户会话 | 租户的用户主体 | 用户主体 | `artifact` |
| 所有者 | 网页会话（查看界面，[`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §1） | 租户的用户主体 | 不记：用户本人在查看界面里看自己的数据 | — |
| Agent | 连接实例（`artifact_get` 附带求值、`/v1` 求值） | 这个连接实例，按它的 scope 与 slot 范围 | 连接实例 | `artifact` |
| 被分享的账户 | 自己的会话，凭共享授权（[`06-sharing.md`](06-sharing.md)） | 所有者租户的用户主体 | 所有者的用户主体，带授权与查看者 ID | `artifact` + `share` + `viewer`（§6） |
| 保存时的试跑 | 发起保存的凭证 | 发起保存的凭证 | 发起保存的凭证；网页会话不记 | `artifact` + `trial`（§6） |

## 2. 可见范围的收窄与看不到的情形

**每次求值都把可见范围收窄到 Artifact 引用的 slot**，不只在保存时检查。服务层调用内核 `sql` 时，给出的可见范围是凭证自己的 slot 范围与这一个 slot 的交集（可见范围由服务层按凭证给出、内核执行，见 [`../03-data-model/04-write-and-read.md`](../03-data-model/04-write-and-read.md)「可见范围」）：

- 受限 SQL 本来就按可见范围改写名字（[`../03-data-model/11-restricted-sql.md`](../03-data-model/11-restricted-sql.md)「处理步骤」第 7 步），收窄不改 SQL 的语义。
- 查询写了别的 slot 的表：按受限 SQL 的规则报找不到这张表，这条查询失败（§5）。
- 收窄之后只剩一个 slot，不会遇到多 slot 下的 `ambiguous_table`，也不会因各 slot 时区不同拒绝 `saveslot_today()`。
- 这个交集只在服务层内部使用，契约的 `sql` 操作不对外开放它。

**看不到**的情形有三种，不混：

| 情形 | 谁 | 结果 |
|---|---|---|
| 凭证的 slot 范围不含引用的 slot | 限定了 slot 范围的连接实例 | 整个求值报 `not_found`，与 Artifact 不存在相同（[`../04-contract.md`](../04-contract.md) §18「可见性」） |
| 引用的 slot 已被移除，或被整个删除（确认之后：宽限期内与执行后） | 用户会话 | Artifact 照常可见；每条查询标为 `source_removed`，区块显示「数据来源已删除」（[`04-lifecycle.md`](04-lifecycle.md) §3） |
| 引用的 slot 已被移除，或被整个删除（确认之后：宽限期内与执行后） | 连接实例 | `not_found` |

## 3. 参数

1. 传来的参数值逐个核对：参数名在 Spec 里；`choice` 的值在 `options` 里；`date_range` 是声明的预设之一，或在 `custom` 为真时是起止日期且天数不超过 `max_days`。不符合报 `invalid_argument`，`param` 指到这个参数。
2. 没传的用 `default`。
3. `date_range` 按 slot 的时区与求值时刻换成起止日期（含首末两日）。
4. 按每条查询的 `args` 组成位置参数，交给受限 SQL；参数只以位置参数传入。

## 4. 执行

- **一个求值时刻**：一次求值先取定求值时刻 `at`（入口时刻），每条查询都以同一个 `at` 执行（`sql` 的 `at`）。`saveslot_today()`、`saveslot_now()` 与 `date_range` 的换算都用它。
- **每条查询执行一次**，不论被几个区块引用；按 `queries` 里的书写顺序执行。
- **不承诺跨查询的一致快照**：每条查询是各自的只读事务，两条查询之间可能有写入落账。必须对得上的数（总额与分项）放在同一条查询里。
- **行数**：每条查询至多返回它的 `max_rows` 行；多出的不返回，结果标 `truncated`。
- **响应大小**：一次求值的结果至多 4 MiB。超出时从排在后面的查询起逐条截掉行，被截的查询标 `truncated`，并带 `truncated_by: "response_size"`，查看端在引用它的区块上写明「结果过大，只显示了一部分」。
- **外部只读表**：查询读到 slot 里的外部只读表时，照它的规则向提供方现取（[`../02-architecture.md`](../02-architecture.md) §4「外部只读表的提供方」）；取不到时这条查询失败（`failed`，错误码同 `sql`），不影响别的查询。成功时，即使没有行，查询结果的 `linked` 也与直接执行 `sql` 相同，列出实际向提供方请求的时间范围、默认窗口和提供方过滤的部分。若去掉所有行后仍超过响应上限，才从最后一条查询起省去整组 `linked`，对应查询标记为 `truncated_by: "response_size"`。
- **整次求值的时间预算**：在预算内没执行到的查询标 `skipped`，已有的结果照常返回。
- **保存时的试跑**照同样的预算执行，但不接受不完整的结果：单条查询超时报 `validation_failed`（`query_failed`，`sql_reason: "timeout"`）；预算用完、有查询被跳过时，整次保存拒绝（`validation_failed`，`trial_budget_exceeded`，`path` 指到第一条没执行的查询），原修订不动。

## 5. 结果

结果的类型是 `ArtifactEvaluation`（[`../04-contract-types.md`](../04-contract-types.md) §10.4）：

- 每条查询一个结果：`ok`（列、行、截断、数据标记）、`failed`（错误码与原因码）、`skipped`、`source_removed`。单元格的编码与 `sql` 的结果相同（§4.4）。
- **局部失败不让整页失败**：一条查询失败，只是它的状态为 `failed`；渲染器只让引用它的区块显示「该区块暂不可用」。整个求值失败只在 Artifact 不可见、参数不合法时发生。
- **错误细节**：`failed` 里只有错误码与原因码；出错的 `path` 经健康检查给出（`artifact.health`，或 `artifact.get` 带 `check: true`；[`../04-contract.md`](../04-contract.md) §18「健康检查」）。
- **`tables`**：这次求值里执行成功的各条查询读到的表，给的是分析时绑定的表 ID（外部只读表也算），去重。用来判断一次操作与这个 Artifact 有没有关系（查看界面随数据刷新，[`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §3.1）：按 ID 比，表改名不影响。它只是 Artifact 自己的查询读了哪些表，所以连接实例也给。
- **`tables_changed_at`**：`tables` 里的表最近一次变化的时刻，各表里取最晚的，就是 `activity` 的 `tables` 给的 `last_at`（[`../04-contract.md`](../04-contract.md) §10 `activity`）。
  - **算什么**：写入、表结构的改动、对这张表上事项的处理、删除的确认与撤回都算（删除到期执行不算，它不改当前的数据）；变化不一定影响这个页面显示的内容。它不是租户日志的末端，也不是这个 slot 里别的表的。
  - **在执行第一条查询之前取**，并且与算所有者 `etag` 用的写入位置（§7）同一次读，或在它之后读，不能在它之前。这样，它不会晚于结果所依据的数据；没算进它的写入，也没算进 `etag`，下一次检查就会再求值。先读时刻、后读写入位置则不行：两次读之间落账的写入算进了 `etag`、没算进时刻，之后一直回「没有变化」，页面上的时刻就停在旧的。
  - **外部只读表不在内**：它们的变化不在日志里。`tables` 里全是外部只读表、或没有一张表变化过时，不给。
  - **给谁**：能经 `activity` 读到这些表的调用方，即用户会话、网页会话与带 `saveslot.read` 的连接实例。别人分享来的 Artifact 与公开链接的查看者不给：他们不能知道什么时候、多久写入一次。
- **`timezone`**：引用的 slot 的时区名。组件按它显示结果里的时刻（[`02-blocks.md`](02-blocks.md) §3）。引用的 slot 已经不在时没有；早于这个字段的服务也不给。
- **`blocks_meta`**：`insight` 区块的撰写时刻（这个区块最后一次被改的修订时刻），以及「之后数据有更新」（`stale`，[`02-blocks.md`](02-blocks.md) §5）。
  - `stale` **按调用方判断**，与执行身份无关：只给所有者本人的用户会话；连接实例不给。`written_at` 都给。
  - **比较基准**：每个 `insight` 的基准是一个带密钥的结果哈希，对它 `based_on` 各条查询的结果算出，连同算出它的日志位置存在修订里（[`../02-architecture.md`](../02-architecture.md)「应用层存储」）。它在这个 `insight` 或它 `based_on` 里任一条查询最后一次被改的那个修订上算出；之后的修订两者都没改的，沿用原来的基准：把它复制进新修订，所以删掉更早的修订不会丢了它（[`04-lifecycle.md`](04-lifecycle.md) §1）。
  - **基准取自保存时的试跑**：试跑就是发起保存的调用方、参数默认值、可见范围收窄到引用 slot 的一次求值（§2），不另以所有者的身份求值。收窄之后，能保存这个 Artifact 的调用方与所有者看到的是同一个 slot 的同样数据。**这只因为可见范围以 slot 为单位才成立**：可见范围的类型已细到表与字段，留给以后的表与字段权限（[`../03-data-model/04-write-and-read.md`](../03-data-model/04-write-and-read.md)「可见范围」）。一旦引入比 slot 更细的可见范围，调用方看到的可能比所有者少，基准就必须以所有者的身份另算，或者不再保存基准。
  - **只在默认参数下比较**：所有者求值时，参数等于各自的默认值，且当前结果的哈希与基准不同，才给 `stale`；用了别的参数时不给。
  - **密钥不在租户库里**：哈希的密钥由句柄签名密钥派生（[`../02-architecture.md`](../02-architecture.md) §5「控制面存储」），租户库的备份里没有它，拿到备份的人不能用它核对猜出的结果。
  - **隐私删除之后基准不再算数**：每个基准记着算出它的日志位置（试跑开始时的日志末端）；引用的 slot 上在这个位置之后执行过隐私删除的，基准按没有处理，`stale` 未知（不给），直到下一次保存算出新的基准。删除执行时不清除任何东西，判断在求值时做，规则在 [`04-lifecycle.md`](04-lifecycle.md) §4。
- **不缓存**：求值结果不写进任何存储；HTTP 响应 `Cache-Control: no-store`。

## 6. 读取记录与读取来源

- 每条查询照常按 `sql` 的规则记读取（只记版本、不记值，K10）；网页会话的求值不记（§1，[`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §1）。
- 读取记录新增一项 **读取来源**（`origin`），出现在 `reads.list` 结果的每条读取里（[`../04-contract-types.md`](../04-contract-types.md) §8.3）：

  ```ts
  interface ReadOrigin {
    artifact: ArtifactId;
    rev: number;
    trial?: true;               // 保存时的试跑
    share?: ShareId;            // 经哪份共享授权看的（06-sharing §4）
    viewer?: ViewerId;          // 查看者 ID，与 share 一起给
  }
  ```

- **试跑的读取来源**：新建时，Artifact ID 在试跑之前分配。试跑的读取带 `trial: true`；保存成功时 `rev` 是这次保存生成的修订号，没成功时没有修订，`rev` 为 0，`artifact` 是为这次尝试分配的 ID（新建失败时这个 ID 不指向任何 Artifact）。试跑重做过时（[`04-lifecycle.md`](04-lifecycle.md) §2），每一轮的读取都算这次保存的，`rev` 相同。

- **由服务端填写**；调用方在任何请求里带了这一项，报 `invalid_argument`。它不占用调用方自报的 `task`：`task` 照旧由调用方给，参与它原有的兜底语义（[`../04-contract-types.md`](../04-contract-types.md) §1.7）。名字不用 `via`（事件格式已用于 `item.resolved` 与 `principal`），也不用 `source`（读取记录里已表示读的是源数据原文）。
- 读取来源是一个对象，以后加键不改读取记录的存储格式；`read_log` 里存它的那一列本身是存储格式 7 加的（[`../02-architecture.md`](../02-architecture.md) §8）。
- `reads.list` 可以按 `origin` 过滤（`artifact`）。

## 7. 新鲜度

- **每次查看都求值**，不用旧结果兜底；结果带 `at`。
- **查看界面不按固定间隔重查**：Artifact 页随数据刷新（[`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §3.1）。数据没变、结果却会随日期变时（查询用了 `saveslot_today()` 或相对日期，如 `this_month`），`activity` 不会有条目：页面每小时带 `etag` 检查一次，所有者的 `etag` 含求值日期，日期没翻过时回「没有变化」，不执行查询。上一次求值里有查询失败或被跳过时，每小时的检查会执行查询（见下面的例外），所以没有新写入，页面也能补上缺的结果。**已知的局限**：Artifact 的任何一条查询调用了 `saveslot_now()` 或读外部只读表时，所有者的 `etag` 按结果哈希算（见下面的例外），每小时的检查就会执行查询；而且它们的结果可以在没有任何 `activity` 条目时变，页面要到每小时的检查或人手动刷新时才显示出来。**例外是别人分享来的 Artifact 的页面**：看的人拿不到所有者的 `activity`，所以它按固定间隔检查（[`../13-web-viewer/05-browsing.md`](../13-web-viewer/05-browsing.md) §13）。别的查看端（宿主页面、连接实例）可以按自己的间隔检查。带 `If-None-Match` 的求值请求，服务端按（调用方、Artifact、参数）计：同一组至少间隔 30 秒，更密的报 `rate_limited`（`min_interval`，带 `retry_after`）；不带的不受这一条限制。
- **`etag` 与「没有变化」，按调用方分开**。求值照旧是 `POST`；带上一次的 `etag`（`If-None-Match`）来检查而没有变化时，回 200 与 `{"not_modified": true, "etag": …}`，不带结果（不用 `304`）。
  - **所有者**（用户会话）：`etag` 由服务端用密钥对修订号、参数、引用 slot 的最后写入位置、引用 slot 的 schema 版本、恢复次数、求值日期（按 slot 时区；查询用了 `saveslot_today()` 或相对日期时，跨过午夜结果会变）算出，不可逆。几项都没变就回「没有变化」，不执行查询、不记读取。schema 版本是为了只改 schema、不改行的改动：只改展示名（`change_labels`，03-data-model/07「展示名」）时，查询结果的列定义（`columns[].label`）变了、行没变。这一版的写入位置（租户日志的末端）也会随它变，因为 schema 改动会追加事件；把版本写进 `etag`，是为了不论写入位置以后改成什么意思（比如只看这个 slot 的记录写入），这一条都成立。版本只随 schema 改动而变，所以它只在 schema 改了时让 `etag` 变。加入版本之前算出的所有者 `etag` 与现在算的都不同：升级后第一次检查会求值一次。所有者本来就能看到自己租户的写入活动。**例外**：有两种情形，写入位置不变时结果也会变，所有者的 `etag` 就按下一条的结果哈希算，不用写入位置：Artifact 的任何一条查询调用了 `saveslot_now()`，或读到外部只读表（§4）；这次求值里有查询失败或被跳过，再执行一次可能就成功。一次求值的全部查询都成功后，第二种情形就结束。
  - **连接实例**：不从写入位置判断。`etag` 是对这次求值结果本身算的带密钥哈希；每次检查都求值，查询结果与 `tables_changed_at` 都没变时回「没有变化」，省的是传输，不省计算：查询照常执行，读取照常记录。这样，它得不到租户日志的末端：末端算上了它看不到的操作（主体管理、租户事件、范围之外的 slot），所以 `log.end` 不给连接实例（[`../06-cli.md`](../06-cli.md) 8.3）。它能看到的表什么时候变过，不在此列：`activity` 与 `tables_changed_at`（§5）都给。
  - 内核没有按 slot 给出最后写入位置时，所有者一侧用租户的日志末端代替：多求值几次，不会漏掉变化。
  - **`etag` 的结果哈希含 `tables_changed_at`**，给了它的调用方都一样；`insight` 的比较基准（§5）也是结果哈希，但不含它，否则每次写入都会把 `insight` 标成过时。查询结果没变、表却变过时，不回「没有变化」，页面上的时刻才不会停在旧的。
  - **`etag` 的结果哈希不含什么**，所有者与连接实例都一样：外部只读表的读取范围（`linked[].range`）。表的事件时间是时刻时，这个范围随求值时刻移动，算进去就永远不会回「没有变化」。提供方过滤掉的部分（`linked[].filtered`）算在内。回「没有变化」之后，查看端手上的读取范围是给出结果的那次求值的范围。

## 8. 限流

- 求值请求按现有规则计入租户的限流（[`../02-architecture.md`](../02-architecture.md) §5）：一个 HTTP 请求计一个，不按查询条数计；回「没有变化」的检查也计一个。
- 本机模式：求值与写入排同一条队（[`../02-architecture.md`](../02-architecture.md) §7），一次求值的时间预算比服务器模式短。

## 9. 限额

| 项 | 上限 |
|---|---|
| 查询数 | 8 |
| 区块数 | 24 |
| 参数数 | 3 |
| 每条查询的行数 | 默认 100，至多 500 |
| SQL 长度 | 8,000 个字符 |
| Spec 大小 | 64 KiB（存下的文本的 UTF-8 字节数，[`01-spec-format.md`](01-spec-format.md) §1） |
| 标签（`choice` 选项的 `value` 与 `label`，`stats`、`table`、`cards` 各项的 `label`，`band` 的 `label`） | 60 个字符 |
| 查询 `args` 里的字符串常量 | 200 个字符 |
| 一次求值的响应 | 4 MiB（§4） |
| 每个租户的 Artifact 数 | 200 |
| 一次列出的修订 | 默认 20，至多 100（分页） |
| 整次求值时间 | 实现里的常量（[`../08-open-questions.md`](../08-open-questions.md)） |

Spec 里的超限在保存时报 `validation_failed`（`out_of_bounds`）；新建时租户已有 200 个 Artifact，报 `invalid_argument`（`too_many_artifacts`）；求值时间超限按 §4 标 `skipped`，响应超限按 §4 截断。
