# 14 · 在 saveslot 上做应用

[English](../../guide/14-building-an-app.md) · 简体中文

这一章给做应用的开发者：应用读一个人的 saveslot，展示给他看，比如看板、控制台、他手机上的配套应用。这样的应用是调 HTTP 的程序（第 11 章第 2 节「没有 Agent 的程序：HTTP」），而且在这个人看着的时候一遍遍地跑，所以它怎么问，比只跑一次的脚本要紧得多。这一章给出让应用对服务省事的五条规矩，以及一个在上线前数应用请求的工具。

为什么要紧：同一个账户的请求共用一份额度。服务器模式下，部署方可以限制每个账户每分钟的请求数（第 13 章第 2 节），一个租户同时在处理的请求也有上限；超过任一个，请求被拒为 `rate_limited`，什么都不做。一个每隔几秒就把原始表翻一遍的应用，花掉的是这个人所有 Agent 共用的额度，自己的回答也会变慢。

规格：[`../spec/04-contract.md`](../spec/04-contract.md)（各操作及其错误）、[`../spec/04-contract-types.md`](../spec/04-contract-types.md)（分页、`fields`、错误码及其字段）、[`../spec/05-surfaces.md`](../spec/05-surfaces.md) 第 14 节（HTTP 路由、状态码与 `Retry-After`）、[`../spec/02-architecture.md`](../spec/02-architecture.md) §5「限流与配额」。

## 1. 展示汇总，不翻原始表

要展示按天、按周、按类别的合计、条数、平均的视图，读汇总，不要把每一行读出来在应用里加。

- **派生表**（第 9 章）：它的规则是一条受限 SQL 的分组聚合，属于 slot 的 schema，写入进来时由 saveslot 维护到最新。对派生表做一次 `query`，每组一行，不管底表有多少行。应用每次打开都要展示的汇总放在这里。
- **一次 `sql` 查询**（第 6 章）：一条带 `GROUP BY` 的 `SELECT`，由服务算，适合不值得建派生表的汇总。每页最多 `max_rows` 行（默认 100，最多 1000）。

目录（`catalog`）描述的是 schema，只在 schema 变了时才变。应用启动时读一次；结果里的 `sv`（schema 版本）和应用手上的不一样时、或者被「名字不存在」拒绝后（第 4 节），再读一次；不要每次刷新都读。表的概况（`include_profiles: true`，行数和时间范围）只在启动时取一次，或者在用户打开要显示它的页面时再取：每张表的概况每次调用都要把整张表算一遍，每次刷新都带上，正是本章要避免的那种负载。

## 2. 只在有变化时刷新

按定时器重读的应用，会一遍遍读同样的数据。先问有没有变化，有变化才读。

- **用用户会话**（这个人登录了应用）：`log.end`（`GET /v1/log/end`）回答账户里最新一个事件的操作号（`seq`）和时间。记下视图读取时的 `seq`；`log.end` 回答不变，就是没有变化，不用读。
- **用连接实例**（`saveslot connect http` 发的令牌）：`log.end` 只接受用户会话。一次问完一个 slot：`GET /v1/slots/{slot}/activity/tables` 回答某个位置（`<seq>:<restore_count>`）之后哪些表变了；视图只展示其中几张表时，只在那几张变了时重读。它不读行，只读按表记着的最近一次操作，代价只随表数。
  - **位置从哪里来**：读视图的数据之前，先不带 `after` 调它一次，记下回答里的 `head_seq` 与 `restore_count` 作为位置。位置在读之前取，只会比数据旧，读视图期间发生的变化下次还会问到，不会漏。
  - **它看不到的**：前提标记（`premise_changed`）与读的时候才算的派生表都是读时算出的，外部只读表不在日志里；视图展示它们，就按自己的节奏重读。回答里的 `sv` 变了，说明这个 slot 的结构变了，重读数据目录。
- **要知道是谁改的、改了什么操作**：`GET /v1/activity` 按操作给出之后的动态（谁、什么时候、碰了哪些表），`exclude_actor=self`，就只看别人做的。要看具体的值，再按它给的表调 `history` 的 `changes`。

在这个人打开视图或回到视图时问；视图一直开着时，用 `GET /v1/activity` 的 `wait_ms`（至多 30 秒）长轮询，有新的操作才返回，不要每秒轮询。一个连接实例在一个服务进程里同时只有 2 个长轮询，共用一个令牌的几个标签页分这 2 个，最好共享一个长轮询。有两种条目要求用 `tables`（不带 `after`）重建基线：整个 slot 的删除被撤回；连接实例自己的范围变了（这时先读 `GET /v1/slots`，看新看得到哪些 slot）；整个 slot 的删除被确认，说明这个 slot 从视图里没了。410 `handle_expired`（`restored`）说明租户被恢复或导入了：重建基线，从 `current` 接着读。脚本用 `saveslot activity list --follow --json`，存下每行的 `position`，断了从那里接着读。

## 3. 大表分页，只要用到的字段

- `query` 一次返回一页：`limit` 行（默认 20，最多 200），还有下一页时带 `next_cursor`。这个人翻到下一页时再读，不要一开始就把所有页读完。
- 在 `fields` 里写明视图展示的字段，其余不要。
- 用 `where` 缩小范围，状态类表再用 `valid_at` 或 `valid_during`，不要全部读出来在应用里筛。

## 4. 被「名字不存在」拒绝的请求不再重发

请求里写了 slot 没有的表或字段，会被拒为 `unknown_table` 或 `unknown_field`（HTTP 404）。错误里带 `name`（没找到的名字）和 `nearest`（最多三个可见的相近名字）。在 schema 变之前，回答一直一样，原样再发只是花额度。应该：

- 重读目录：表可能改了名，或者应用手上的 schema 旧了；
- 或者改正名字，`nearest` 可作参考；
- 或者不再问它：这个人可能根本不记这张表，视图那里就空着。

saveslot 自带的 HTTP 客户端（`packages/client`）自己就这样做：记住这样的拒绝，一分钟内同样的请求不再发；它自己改了 schema 时立刻忘掉。名字从别处变得可用（草稿在别处确认、别的客户端建了表），一分钟内就能看到。

## 5. 遵守 `Retry-After`

| 回答 | 意思 | 应用怎么做 |
|---|---|---|
| 429 `rate_limited`，带 `Retry-After` | 账户的请求太多（`quota`），或同时在处理的太多（`busy`）。什么都没做 | 等 `Retry-After` 说的秒数，再原样发一次 |
| 503 `unavailable`，带 `Retry-After` | 账户暂时不能处理（忙、正在导入、服务正在启动或停止）。什么都没做 | 同上 |
| 503 `unavailable`，不带 `Retry-After` | 重试也不会成功（例如这张外部只读表没有配置提供方） | 不再发；把错误展示出来 |

试几次就放弃；`Retry-After` 很长时立刻放弃：什么时候再试，这时交给这个人决定。回答之前连接就断了是另一回事：请求可能已经做了。写入带上 `Idempotency-Key`：已经做成的写入用同一个键再发，返回第一次的回执，不会再写一遍（第 5 章）。

saveslot 自带的 HTTP 客户端自己就这样做：`Retry-After` 不超过 30 秒的就等过去，原样再发，默认最多三次；不带 `Retry-After` 的 429 短暂退避后再发（0.5、1、2 秒）。

## 6. 上线前数一数应用的请求

[`scripts/count-requests.ts`](../../../scripts/count-requests.ts) 对着本地的 saveslot 服务跑应用的各个流程，报出每个流程发了多少请求。它不依赖仓库里的任何包：复制出去就能跑，在克隆里跑也行。

它站在应用和服务之间：在回环地址的一个端口上收请求，原样转给服务（包括应用的令牌，哪里都不记），边转边数。每个流程是一条命令，运行时把 `SAVESLOT_COUNT_URL` 设成它的地址；应用把请求发到这个地址，而不是直接发给服务。

在一个文件里写下各流程，每个是一个名字和一条命令及其参数（不经 shell，在这个文件所在目录运行）：

```json
{
  "flows": [
    { "name": "open the dashboard", "run": ["node", "app.js", "dashboard"] },
    { "name": "add an expense", "run": ["node", "app.js", "add", "12.50", "lunch"] }
  ]
}
```

起一个本地服务（`saveslot start`），给应用发一个令牌（`saveslot connect http --name "Laptop · My app"`），然后运行：

```
$ node scripts/count-requests.ts --to ~/.saveslot/run/saveslot.sock flows.json
open the dashboard: 9 requests, 18.4 KB answered, exit 0
  5  POST /v1/query
  2  GET /v1/slots/spending/tables/expenses
  1  POST /v1/sql
  1  GET /v1/slots
  the same request 2 times: GET /v1/slots/spending/tables/expenses

add an expense: 3 requests, 2.1 KB answered, exit 0
  1  GET /v1/slots/spending/tables/expenses
  1  POST /v1/query
  1  POST /v1/writes
```

`--to` 是本地服务的 socket，或者本机上的服务器模式（`http://127.0.0.1:8080`），别的地址不接受。`--json` 把同样的数字写成 JSON，`--timeout <秒>` 让超时的流程停下（默认 300）。有流程的命令没有以 0 退出时，退出码是 1。

报告里看这几样：

- **一个流程里同样的请求发了不止一次**：每次刷新都读目录或读表（第 1、2 节），或者被拒的请求又发了（第 4 节）。
- **展示一个视图的流程里 `query` 很多**：一开始就把各页读完了，或者把行读出来在应用里加（第 1、3 节）。
- **回答了 429 或 503**：在一台闲着的机器上，这个流程就已经碰到账户的上限了。
- **被「名字不存在」拒绝**：应用在问 slot 没有的表或字段。

要比的是同一个流程改动前后的数字；没有一个对所有应用都合适的目标数。

## 7. 用一个页面看多个来源

用 `saveslot artifact create training dashboard.json --additional-slots nutrition` 将训练与饮食放在一起。查询使用 `training.sessions` 和 `nutrition.meals` 这样的完整表名。日期参数按主来源 training 的时区计算。连接必须能读取两个来源。来源集合固定，修改版式时保持查询不变。

核对多来源页的结构时，看 `query_versions`。页面缺少 `source_versions` 时，检查有没有查询失败、跳过或在查询之间切换了结构版本。总计和明细必须一致时，在同一条查询中计算。

所有者刷新只依赖已存数据的页面时，所有来源都没有变化就可以跳过重复查询。只要有一条查询依赖当前时间或外部只读表，就会重新执行。连接每次都会重新执行。
