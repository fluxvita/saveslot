# @fluxvita/saveslot-connector-core

[English](README.md)

按账号保存连接器上报的数据，放在它自己的库里；slot 订阅其中一部分时，把这部分同步进那个 slot。

**连接器**从某个外部系统（手机的健康库、邮箱、运动平台）采集一类记录，代用户上报。用连接器 SDK（[`@fluxvita/saveslot-connector-ts`](../connector-ts/README.zh-CN.md)，或它的 Android、iOS、Flutter 版）写的连接器，访问 connector-core 的方式和访问服务完全一样：一个基础地址加一个凭证。connector-core 把上报的数据当作**来源的镜像**保存，在 **slot 订阅**之前不往服务里写任何东西；订阅之后，slot 选中的表和字段按来源键写进这个 slot 自己的一张表，之后跟着来源的每一次变化。

```mermaid
flowchart LR
  C1[连接器<br/>connector-ts] -->|凭证| G
  C2[手机上的连接器<br/>Android / iOS SDK] -->|凭证| G
  subgraph H[宿主服务]
    G[connector-core]
    D[(它自己的库<br/>PostgreSQL 或 PGlite)]
    G --- D
  end
  G -->|每个订阅一个连接<br/>按来源键写入| S[(saveslot<br/>slot)]
```

connector-core 是**库，不是服务**。宿主服务创建它，把它挂在连接器访问的路径上，在自己的路由里替已登录的用户调用它，并定时调用它的补齐。它只经 HTTP 调用服务，和其他调用方一样，不引用内核的任何代码。托管部署和自部署用法相同。

## 目录

- [概念](#概念)
- [安装](#安装)
- [在宿主里创建](#在宿主里创建)
- [连接连接器](#连接连接器)
- [断开，或删除一个来源](#断开或删除一个来源)
- [连接器上报的数据](#连接器上报的数据)
- [给建好的结构加表和字段](#给建好的结构加表和字段)
- [查看来源的记录](#查看来源的记录)
- [各语言里的名字](#各语言里的名字)
- [订阅](#订阅)
- [变化怎么同步到 slot](#变化怎么同步到-slot)
- [提供外部只读表](#提供外部只读表)
- [API](#api)
- [错误](#错误)
- [安全](#安全)
- [当前限制](#当前限制)

## 概念

| 名词 | 含义 |
|---|---|
| **账号** | 宿主说是谁登录了，用宿主自己的标识。connector-core 不负责认证人，由宿主负责。 |
| **来源** | 来源的种类，由宿主命名：`health-connect`、`gmail`。 |
| **来源账户** | 每个账号每种来源一个。这个账号在这个来源上的所有设备、所有授权都报进同一个来源账户，记录只存一份。 |
| **连接** | 报进来源账户的一次设备安装或一次厂商授权，有自己的凭证。同一次安装再连接一次，会换一个新凭证。 |
| **结构** | 连接器用 `addSlot`、`addTable` 声明的内容：它的记录在 connector-core 里怎么存。不是服务里的 slot。 |
| **记录** | 来源里的一条记录，按来源键保存，以 JSON 明文存放；表有事件时间的，旁边存着它的事件时间。 |
| **订阅** | 服务里的一个 slot 取用某张来源表的部分字段，写进自己的一张表；带一个为它签发的服务连接。 |

## 安装

```sh
npm install @fluxvita/saveslot-connector-core
```

它有自己的版本线，从 0.1.0 开始，和 SaveSlot 的包（服务和命令行）分开发布。1.0 之前，小版本可能改接口，补丁版本不会。需要 Node.js 24 系列的 24.22.1 或以上，或 26.12.1 或以上。

数据库由宿主提供：一个 [`pg`](https://node-postgres.com) 连接池，或一个 [PGlite](https://pglite.dev) 实例，通过下面的适配器传入。不依赖 SaveSlot 的其他包：提供外部只读表时，值的单位、精度和日期时间文本，与内核用同一份源码写出（仓库里的 `shared/contract-values/`，编进本包）。

## 在宿主里创建

```ts
import { PGlite } from "@electric-sql/pglite";
import { createConnectorCore, pgliteDatabase } from "@fluxvita/saveslot-connector-core";

const core = createConnectorCore({
  database: pgliteDatabase(new PGlite("./connector-core")), // PostgreSQL 用 pgPoolDatabase(pool)
  schema: "connector_core",                                   // 它的表放在这个 schema 里
  key: secretKey,                                             // 32 字节，从密钥管理里取
  saveslot: { baseUrl: "https://saveslot.example.com/" },     // 订阅写入的服务
  onSynced: (e) => notifyClients(e.account, e.slot),          // 可选
  onSyncError: (subscription, err) => log(err),               // 可选
});
await core.migrate();

// 连接器访问的位置：任何以服务自己的路径结尾的路径。
app.all("/connector/v1/*", (c) => core.handle(c.req.raw));

// 定时调用，同一时间只在一个进程里：补上同步失败而落后的订阅。
setInterval(() => void core.catchUp(), 60_000);
```

| 选项 | 必填 | |
|---|---|---|
| `database` | 是 | 一个 `CoreDatabase`：PostgreSQL 用 `pgPoolDatabase(pool)`，PGlite 用 `pgliteDatabase(db)`，也可以自己实现（`query` 和 `transaction`）。 |
| `key` | 是 | 32 字节。用来加密订阅令牌（AES-256-GCM）；记录不加密（见[安全](#安全)）。放在库外面；丢了它，用它加密的内容就打不开了。 |
| `saveslot` | 是 | `{ baseUrl, fetch? }`：订阅写入的服务；`fetch` 用于自定义传输（本地开发时走 unix socket）。 |
| `schema` | 否 | 表所在的 PostgreSQL schema，默认 `connector_core`：小写字母、数字和下划线。 |
| `now` | 否 | 时钟，测试用。 |
| `onSynced` | 否 | 某个订阅把变化写进 slot 之后调用：`{ account, subscription, slot, records, skipped }`（`skipped`：slot 拒收、被搁置的记录数）。 |
| `onSyncError` | 否 | 同步失败后调用。下次有变化或补齐时会重试。 |
| `linked` | 否 | 提供外部只读表从宿主拿的东西：与 SaveSlot 共用的 `key`、`readPolicy`、`connectable`、`holdAfterRevoke`、`catalogCacheMs`（[提供外部只读表](#提供外部只读表)）。 |

`migrate()` 在表不存在时建表，每次启动都可以调用，几个进程同时调用也可以：它们依次进行。由更新的版本建的库会被拒绝。早先版本建的表，它也升级到这一版，和要升到的版本号在同一个事务里：要么整个完成，要么什么都没做，失败了下次从原样重来。从加密记录升到明文记录（结构版本 4）时要用 `key` 解开每一条记录，所以要传当初加密这些记录的密钥；有一条解不开，迁移就停下并报错说明，一切保持原样。没有要解开的记录时（新库，或从没写过记录的库），传哪个密钥都行。这一步在一个事务里读写全部记录，每 500 条一条语句：库很大时，要留出相应的时间和空间（清理（vacuum）之前表约为原来的两倍，写进预写日志的量也超过表本身的大小）。**在已有记录的库上跑这一步之前，静态加密必须已经覆盖记录会到的所有地方**（见[安全](#安全)）：从这一步起，记录以明文写进表和预写日志（WAL）。升级前先停掉旧版本的进程：迁移进行时它们会等着，迁移之后它们会出错（新的列类型拒绝它们对记录的读写，它们的 `migrate()` 也拒绝更新的版本），所以不会写进加密的记录，但这期间向它们上报的连接器会收到错误。结构版本 5 加一张表，记用户删掉的外部只读表（见[用户删掉外部只读表之后](#用户删掉外部只读表之后)）。结构版本 6 给每个结构一个自己的版本号（之前建的结构是 1），用于[给建好的结构加表和字段](#给建好的结构加表和字段)；它不重写任何记录。升到它之后，旧版本的 `migrate()` 会拒绝这个更新的版本。结构版本 7 加上同步撤销对的行、用对的版本所要的信息（记录是哪次写入建的，以及这个账号的订阅写入时用过的服务连接，订阅删掉后仍保留）；它不重写任何记录。升到它之后，旧版本的 `migrate()` 会拒绝这个更新的版本，所以要退回旧版本，只能恢复升级前做的备份。这一步之前同样要停掉旧版本的所有进程：和结构版本 4 不同，它之后没有什么会让旧进程出错，所以留着没停的旧进程会照旧写记录却不记下记录是哪次写入建的、同步删除时不更新这一版要记的信息、它建的订阅也不记下服务连接；经它处理的记录和删除回到旧的行为，用户改过的行可能被撤掉，删了又重建的记录可能留下旧行。

## 连接连接器

宿主替已登录的用户调用，把得到的凭证交给连接器：

```ts
const { connection, token } = await core.connect({
  account,                  // 已登录的用户，用宿主自己的标识
  source: "health-connect", // 每个账号每种来源一个来源账户
  installation,             // 一次设备安装，或一次厂商授权
  label: "Pixel 9a",        // 给人看的名字
});
```

连接器用 connector-core 的地址和这个凭证构建 SDK，用法照旧：

```ts
const sdk = ConnectorClient.builder()
  .setManifest(manifest)
  .setBaseUrl("https://host.example.com/connector/") // 宿主挂 handle 的位置
  .setCredential(token)
  .setProvider(new HealthProvider())
  .build();
await sdk.init();
await sdk.write(records);
await sdk.revoke(deletedRecords);
```

宿主调用 `disconnect`，或者同一次安装再连接一次，凭证就失效。无论哪种原因，之后每次调用都返回 **`401 unauthenticated`**，SDK 不重试：由宿主让用户重新登录，再连接一次拿新凭证。在后台同步的手机会停下，等用户下次打开 App 时提示。

## 断开，或删除一个来源

停掉一个连接，和删掉一个来源上报的东西，是两个调用；宿主按自己对各个来源的数据政策选：

```ts
// 停掉一个连接：它的凭证从此返回 401。来源账户、它的记录和订阅都保留，再连接时接着用。
await core.disconnect(account, connection.id);

// 删除这个来源账户和为它保存的一切，在一个事务里。
// 1. 宿主先记下它的订阅用的服务连接：它们只返回一次。
const kept = (await core.subscriptions(account))
  .filter((s) => s.sourceAccount === connection.sourceAccount && s.connection !== null)
  .map((s) => s.connection as string);
await saveForRevocation(kept);
// 2. 删除。
const { connections } = await core.forgetSourceAccount(account, connection.sourceAccount);
// 3. 先记下的和返回的，一起吊销。
for (const id of new Set([...kept, ...connections])) await revokeServiceConnection(id); // 宿主自己调服务吊销
```

`forgetSourceAccount` 删除这个来源账户的连接（每次安装的凭证从此都返回 401）、结构、记录和幂等键，以及从它取数据的订阅和这些订阅放在一边的记录。返回这些订阅用的服务连接，宿主要吊销，和 `unsubscribe` 一样。正在写进这个来源账户的写入先做完，再和其余的一起删掉。

- **按这个顺序吊销。** 服务连接只返回一次：再调一次是 `404`，订阅也已经删了。宿主在调用之后崩溃、或吊销失败，就再也找不到这些连接，它们在服务上一直有效。所以先从 `subscriptions` 读出来记下，再删除，再把两份一起吊销，如上例。早先版本建的订阅没有记下连接（`connection: null`）：它连同令牌一起删掉，宿主没有要吊销的。
- Slot 里已同步的数据不受影响，归用户自己管理：它们已经是 slot 自己的数据。删除来源后，不要对用户说 slot 里的副本也删了。
- **什么时候不再同步。** 调用会等本进程里这些订阅的同步做完，所以返回之后不会再有它们的批次写进 slot。别的进程里正在进行的同步，调用服务时不持有锁：它已经读出的一批，在宿主吊销返回的连接之前仍可能写进去。吊销之后就不再同步。
- 这一步不可逆：connector-core 为这个来源保存的东西都没了。
- 只能删这个账号自己的来源账户：别的账号的返回 `404 not_found`（`reason: source_account`），什么也不删。
- 已经删掉的来源账户再调一次，返回 `404 not_found`（`reason: source_account`）。
- 同一个来源账户上同时进行的调用：`subscribe` 在目标表建好之后因数据库外键错误失败（为它签发的服务连接要吊销）；`connect` 同样失败；删除之前刚通过认证的连接器写入得到 `404 unknown_table`。都不会留下东西。
- 同一个来源再连接，是一个新的来源账户，里面什么也没有。

## 连接器上报的数据

connector-core 接 SDK 调用的操作，形状和服务相同：

| 操作 | connector-core 做什么 |
|---|---|
| `GET /v1/slots/{slot}` | 返回连接器声明的结构；还没声明时返回 `404 not_found`。 |
| `GET /v1/slots/{slot}/tables?tables=…` | 返回声明的表、字段和来源键。 |
| `GET /v1/slots/{slot}/schema` | 以 schema 文档的形式返回结构，`base_version` 是它的版本，供在上面加东西（见[给建好的结构加表和字段](#给建好的结构加表和字段)）。 |
| `POST /v1/drafts` | 建结构：每张表都要有来源键（`externalKey`），记录按来源给的 ID 保存。`timezone` 必须是 `UTC` 或运行环境认识的时区名（如 `Asia/Shanghai`），和服务的要求一样（`422 validation_failed`，`timezone_unknown`）。在建好的结构上（`base_version` 是它的版本）加表和可选字段，别的都不改：见[给建好的结构加表和字段](#给建好的结构加表和字段)。 |
| `POST /v1/writes` | 按来源键写入：`update` 保存记录（没发的字段保留原值），`revoke` 标记来源已删除，并丢掉它的数据。 |

- 记录原样再报不写入（`unchanged`）；变了是 `updated`；撤销过的记录再写会恢复，按新记录算。
- 值按服务的规则检查：每个值要符合字段声明的类型（`type_mismatch`、`malformed`、`out_of_range`、`enum_value`、`unit_missing`），新记录要给全必填字段，任何写入都不能清空必填字段（`required_missing`）。有一个不符合，整次写入被拒，返回 `422 validation_failed`，`details[]` 列出每一处，和服务一样。留给服务判断的：数量的单位和范围（按字段的单位换算后判断）、字段的 `min` / `max`。JSON 数字按原文判断，不经过双精度浮点。
- 每次变化都推进一个序号，和记录在同一个事务里写：订阅从这个序号接着同步。同一个来源账户的写入一次只处理一个，锁一直持有到提交，所以它的记录按序号顺序提交，同步不会越过一条还在提交中的记录。
- 来源删掉的记录只留来源键，供订阅据此撤销对应的行；数据丢掉。
- 带幂等键的写入，24 小时内重发会拿到第一次的回执；同一个键配别的请求返回 `400 invalid_argument`（`idempotency_key_reuse`），SDK 报为 `key_reused`。
- 一次写入最多 500 个操作；请求体上限由宿主决定（2 MiB 够一百条带读数的记录）。

## 给建好的结构加表和字段

连接器开始多读一种记录，或者一种记录多读一个值时，就多声明一张表，或者给一张表多声明一个可选字段：之前连上的账户，结构加上它们之后照常同步。连接器 SDK 在 `init` 里做这件事（[`connector-ts`](../connector-ts/README.zh-CN.md#init)）；用服务的话说：

1. 读出结构的 schema 文档，`GET /v1/slots/{slot}/schema`：`{ level: "schema", slot, sv, document }`，文档的 `base_version` 是结构的版本。
2. 在这个版本上交回一份草稿，`POST /v1/drafts`，带着文档的 `base_version`，列出要加或要改的表，每张表整张列出。没列出的表保持原样。

这样的草稿接受什么、不接受什么：

| 改动 | |
|---|---|
| 新表 | 接受（`add_table`）。和建结构时一样检查：要有由自己的字段组成的来源键。 |
| 已有的表上新的可选字段 | 接受（`add_optional_field`）：这张表照结构现有的样子列出，原有字段一个不改，加上新字段。之前存的记录读到它时就是没有值；已存的东西一条都不重写。 |
| 新的必填字段 | `501 not_in_this_version` |
| 漏掉、删掉（`drop_fields`、`drop_tables` 不为空）或改名的字段或表 | `501 not_in_this_version` |
| 字段的类型、单位、上下限、是否必填、说明或 labels；表的来源键、时间、说明或 labels；slot 的名字或时区 | `501 not_in_this_version` |

- 草稿要么整份接受，要么整份不接受：有一处被拒，结构就保持原样。
- 每接受一份草稿，结构的版本（`sv`）加一，返回 `outcome: "applied"`、新的 `sv` 和它的 `changes`；connector-core 从不等谁确认。什么都没加的草稿返回 `400 invalid_argument`（`no_change`）。
- 草稿所在的版本不是结构当前的版本时，返回 `409 draft_outdated`（`current_sv`）：重新读一遍结构，在新版本上再起草。两个连接同时加（两台设备一起更新）时依次进行：一个被接受，另一个过期，重新读后发现已经没有要加的了。草稿和写入用的是同一把来源账户的锁，所以一次写入看到的结构要么在草稿之前，要么在草稿之后，不会是一半。
- 订阅不变：订阅写明了它要哪些字段，所以新字段只有通过要它的订阅才会到 slot 里（得是新订阅：订阅的字段不会改）。
- 每个版本的改动，和结构在那个版本时所有表的摘要，存在 `layout_changes` 表里，供宿主查看；在早先版本上建的外部只读表也按它们还原当时的样子来读（见[提供外部只读表](#提供外部只读表)）。

## 查看来源的记录

宿主可以把来源上报的记录只读地给用户看：一次一个来源账户的一张表，分页读。

```ts
const page = await core.records(account, sources[0].id, {
  slot: "health_connect",
  table: "weight",
  limit: 50,        // 不给时 50，最多 200
  cursor: undefined, // 上一页的 `next`
  time: undefined,  // 事件时间的范围：{ from?, to? }，见下
});
// { records: [{ key: { record_id: "w1" }, fields: { record_id: "w1", start_at: "…", kg: 61.2 },
//               deleted: false, updatedAt: "2026-12-01T08:00:00.000Z", seq: 17 }],
//   table: { name: "weight", fields: [...], labels: { en: "Weight", "zh-CN": "体重" }, ... },
//   next: "eyJzIjoi…" }   // 最后一页是 null
```

- 只能读这个账号自己的来源账户：别的账号的返回 `404 not_found`（`reason: source_account`），和不存在一样。结构里没有的 slot 或表返回 `404 not_found`（`reason: source_table`）；slot 和表名不分大小写。
- `fields` 是连接器写的值，含来源键的字段，按名字读：它们以数据库里的 JSON 对象存放，键不保留写入时的顺序。`table` 是连接器声明的这张表，用来给列起名（见[各语言里的名字](#各语言里的名字)）和读字段的类型。双精度浮点存不准的 JSON 数字（`9007199254740993`、`1234567890.123456789`）以字符串给出，每一位都在。
- 来源删掉的记录也列出，标 `deleted: true`，字段只有来源键（来源删除时数据就丢掉了），页面可以显示为已删除。
- 记录按来源键排序（按字节）。游标是不透明的，只对给出它的那个来源账户的那张表有效；别的返回 `400 invalid_argument`（`reason: cursor`）。翻页时每条记录只出现一次，翻页过程中记录有变化也一样：记录位置不变，变了的读到那一页时显示新值。
- `limit` 不在 1–200 之间返回 `400 invalid_argument`（`reason: limit`）。
- 这里不改任何记录：记录是来源的，只有它的连接器能改。

### 按事件时间的范围读

事件类表（`time: { type: "event", field }`）在每条记录写入时，从它的时间字段算出**事件时间**存在旁边，`records` 按索引读其中一段：

```ts
const night = await core.records(account, sources[0].id, {
  slot: "health_connect",
  table: "sleep",
  time: { from: "2026-12-01T00:00:00+08:00", to: new Date("2026-12-02T00:00:00+08:00") },
});
```

- 含 `from`，不含 `to`；两头都可以不给，表示那一头不设限（`time: {}` 是所有有事件时间的记录）。两者都是精确到毫秒的时刻：`Date`，或带偏移（`Z` 或 `±hh:mm`）的 RFC 3339 文本，毫秒以后的位只能是 0。不带偏移的文本、只有日期、不存在的日期或时间（`2026-02-30`、`24:00`）、比毫秒更精确、`time` 里除 `from` 和 `to` 以外的键、`from` 晚于 `to`、表不是事件类表，返回 `400 invalid_argument`（`reason: time`）。
- 事件时间是一个时刻，由时间字段的值算出：

  | 时间字段 | 事件时间 |
  |---|---|
  | 带偏移的 `zoned_datetime`（`2026-11-30T23:00:00+08:00[Asia/Shanghai]`） | 就是那个时刻；时区名不改变它。 |
  | 不带偏移的 `zoned_datetime`（`2026-11-30T23:00:00[Asia/Shanghai]`、`2026-11-30T23:00:00`） | 在它写的时区里的那个当地时间；没写时区时，用结构的 `timezone`。 |
  | `date`（`2026-12-01`） | 结构的 `timezone` 里那一天的开始，和服务按 slot 时区算事件哪一天一致。 |

  时区跳过的当地时间（拨快时钟）按变化前的偏移读，所以纽约跳过 02:00–03:00 那天的 `02:30` 是当地 `03:30`；时区里出现两次的当地时间（拨慢时钟）取较早的那个。时间字段没有值、时间字段是别的类型、运行环境不认识的时区，都没有事件时间。新建结构时会检查时区（见上）；早先版本用运行环境不认识的时区建的结构保持原样，它的日期和当地时间没有事件时间。
- 这样读出的页里只有有事件时间的记录：来源删掉的记录（数据连同事件时间都已丢掉）和没有事件时间的记录不在其中。不给 `time` 时，表里的记录照旧全都在。
- 按事件时间排序，事件时间相同的按来源键。游标属于这个顺序：给了 `time` 读出的游标只能接着给 `time` 用，没给的只能接着不给用；用错返回 `400 invalid_argument`（`reason: cursor`）。翻页之间范围可以变，游标从上一页最后一条之后接着读。和按来源键的顺序不同，翻页过程中记录有变化时，这个顺序不保证每条只出现一次：事件时间挪到游标之前的记录读不到，挪到游标之后的可能出现两次。

`sources(account)` 给出每张表的计数，用来列「表名和条数」：

```ts
// layouts: [{ slot: "health_connect", tables: [...], counts: { weight: { records: 102, deleted: 3 } } }]
```

`records` 是保存着的条数；`deleted` 是来源删掉的条数，`records(…)` 也会列出它们。

## 各语言里的名字

连接器可以写出它的表和字段在各种语言里叫什么：布局里表或字段上的 `labels`，按 BCP 47 语言标签（`{ en: "Weight", "zh-CN": "体重" }`；即连接器 SDK 的 `labels`，以及它给很多数据源共有的字段准备的 `commonFields`）。connector-core 把它们和布局一起保存，在 `sources()`（每张表、每个字段）和 `records()` 的每一页（`table`）里给出。草稿里的 labels 不是按语言标签给的名字、或不在 1–200 个字符之间，返回 `400 invalid_argument`（`reason: malformed`，`param` 指出位置）。

`displayName(item, language)` 挑出表或字段要显示的名字：这个语言的 label，然后是标签缩短后的（`zh-Hant-TW`、`zh-Hant`、`zh`）；标签带文字或地区时，接着是去掉文字的（`zh-Hans-CN` 当作 `zh-CN`）、地区通常用的文字（`zh-HK` 当作 `zh-Hant`）、只有文字时它通常对应的地区（`zh-Hans` 当作 `zh-CN`，`zh-Hant` 当作 `zh-TW`），以及同一语言、同一文字的任一 label；然后是 `en` 的，然后是描述，最后是名字。标签不分大小写，宿主可以直接传设备给的标签（iOS 和 Android 给 `zh-Hans-CN`）。连接器没给 labels 也有名字可显示：描述，没有描述就是字段名。

```ts
import { displayName } from "@fluxvita/saveslot-connector-core";

const columns = page.table.fields.map((f) => ({ field: f.name, title: displayName(f, "zh-CN") }));
// [{ field: "kg", title: "体重" }, { field: "start_at", title: "开始时间" }, ...]
```

slot 的 schema 没有 labels，服务也不接受这个键：订阅建的目标表里不带它们（目标表的说明来自 `subscribe` 自己的 `labels`，见下文）。单位不需要 labels：单位取自单位词表，宿主给所有数据源统一起一次名就行。

## 订阅

宿主先列出账号的来源有哪些数据，让用户选：

```ts
const sources = await core.sources(account);
// [{ id, source: "health-connect", records: 102,
//    layouts: [{ slot: "health_connect", tables: [{ name: "weight", fields: [...], external_key: ["record_id"] }],
//                counts: { weight: { records: 102, deleted: 3 } } }] }]
```

然后**在用户自己的会话里**签发一个服务连接，只给这个订阅用（只限这个 slot；`saveslot.read`、`saveslot.write`，要建表时加 `saveslot.schema`），再订阅：

```ts
const subscription = await core.subscribe({
  account,
  sourceAccount: sources[0].id,
  sourceSlot: "health_connect",
  sourceTable: "weight",
  fields: ["start_at", "kg"],   // 来源键总会带上；至少还要一个别的字段
  targetSlot: "fitness_log",
  targetTable: "weight",        // 不填就用来源表的名字
  connection: { token, id },    // 服务连接和它的 id（必填）：宿主凭这个 id 吊销它
  labels: { table: "体重", fields: { kg: "体重（kg）" } }, // 可选：用用户的语言给表和字段起名
});
```

`subscribe` 在 slot 里建目标表，包括：

- 选中的字段，定义和连接器声明的一样，但不带 `labels`；
- 来源键，加一个标明来源账户的 `origin` 字段；
- 用 `origin` 加来源键作这张表的来源键，两个来源不会互相覆盖；
- 选了来源表的时间字段，就用它作事件时间，否则不带时间；
- 表和字段的说明，`labels` 里给了就用它，没给就用连接器自己的。

同名的表已经存在时，来源键相同就沿用，不同就拒绝（`409`）。然后把来源已有的数据回填进去。

`unsubscribe(account, id)` 停止订阅，并返回服务连接，宿主必须吊销它：它的令牌这里不再保存，别人没法吊销。想先吊销再取消的宿主，事先从 `subscriptions` 读出来。已经同步进去的行保留在 slot 里。

## 变化怎么同步到 slot

```mermaid
sequenceDiagram
  participant C as 连接器
  participant G as connector-core
  participant S as saveslot
  C->>G: write / revoke
  G->>G: 保存记录，序号 +1（同一个事务）
  G-->>C: 回执
  G->>S: 每个订阅：读它进度之后的变化，按来源键写入
  S-->>G: 行 ID 和版本
  G->>G: 记行映射，推进进度
```

- **新增和修改**按来源键写入，遵守服务的规则：用户或 Agent 改过的字段保留；两边都改了生成冲突交给用户；用户撤销过的行不写回；判重字段的值相同时标成疑似重复。
- **来源删掉的记录**，用上次同步写入时的版本撤销对应的行，不用当前版本。没人改过的行直接撤掉；用户之后改过的行不会被撤掉：这次撤销等用户决定，当前值保留。用户改过之后同步又写过这一行时，回执里的版本已经包含用户的改动；退订后又订阅到同一张表时，新订阅第一次写入的回执也是这样。所以 connector-core 撤销前先读这一行的历史：除了同步（这个订阅，或这个账号之前的订阅）还有别人改过，就用别人第一次改动之前的版本撤销，同样等用户决定。这一行本身是别人建的（历史里最早的一条不是同步写的，例如用户先在 slot 里写了这一行，同步后来按来源键接管了它）时不撤销：没有比它更早的版本可撤，按它最早的版本撤销会不经用户拿走他建的行。这条记录被搁置（`code: made_by_other`），行保留，用户要删自己删；它留在 `skipped(account, id)` 里，不再重试，来源之后又生成同一个键时同样被搁置。同步自己写的和别人写的，靠这个账号的订阅记下的连接（`sync_connections`）区分：万一建这一行的连接没记在里面，这一行会被当成别人建的，同样保留并搁置，这样不会拿走用户的东西。旧版本建的订阅没有记下连接，仍用上次同步写入时的版本撤销。服务因为这一行本身不给它的历史（指明是这一行的 `not_found` 或 `invalid_argument`）时，这条记录带着服务给的原因被搁置，不改用上次同步写入时的版本撤销，这一批其余的照常同步。它留在 `skipped(account, id)` 里，不再重试：`not_found` 时已经没有行可撤了。来源之后又生成同一个键时，那是一条新记录，同样不写进 slot：同步记着的行仍对应被删掉的那条记录，所以会再读一次它的历史、再被拒一次，新记录也照样被搁置。这和撤销成功时的结果一致：服务不会把撤销掉的行写回来。读历史被拒的其他原因（指明的是表、slot 或请求本身）、服务连不上、连接被拒，同步都会停下，和写入时一样，免得一个写错的请求把所有删除都搁置掉。
- **slot 拒收的记录**（值超出目标字段的范围、服务不肯给的键）带着服务给的原因被搁置，其余照常同步：一次写入要么全成要么全败，不搁置的话它会挡住这张表之后的所有变化。服务指明了是哪个操作时，去掉那条重发其余；没指明时，这一批逐条发送。`subscriptions` 给出数量（`skipped`），`skipped(account, id)` 列出明细；被搁置的记录在来源改动它时会再发。
- **其他原因的同步失败**（服务连不上、连接被拒、目标表没了）不推进进度，记下错误。下次有变化时重试，`catchUp` 也会补。
- **服务收下了但没指明写到哪一行**（回执丢失后重发的一批，服务按第一次的回执应答，没改动的记录不给出行）的记录，单独再发一次、用它自己的键，以拿到将来来源删除时要撤销的那一行。仍然拿不到行的被搁置（`code: no_row`）。
- 重发的一批带同样的幂等键，键由这批的起点和请求内容算出：同步中途断开也不会重复写入；这批内容在此期间变了（记录改了、slot 的 schema 变了）就用新键，不会被当成重用的键拒掉。两个进程同步同一个订阅不会互相覆盖：进度只从本次开始的位置往前推。
- **撤销不是删除**：撤销的行不再显示，但内容还在 slot 的历史里。断开数据源时，不要对用户说「数据已删除」。

## 提供外部只读表

slot 可以把数据通道里的一张表登记成**外部只读表**：定义在 slot 里，行留在 connector-core，读 slot 时现取（决定记录 `docs/zh-CN/process/decisions/linked-tables.md`）。connector-core 是为它们作答的**提供方**，入口是 `core.linked`：`core.linked.handle` 在 HTTP 上回答 SaveSlot 对提供方接口的调用，它背后的函数也可以直接调用。

```ts
const core = createConnectorCore({
  // …
  linked: {                                         // 都可选
    key: serviceKey,                                // 与 saveslot 共用的密钥；不给时每个调用都回 401
    readPolicy: ({ caller, source, table }) => ({   // 连接能读到什么
      withhold: termsForbidAi(source) ? [{ reason: "the source's terms keep this from AI" }] : [],
    }),
    connectable: (account) => listConnectable(account), // 这个账号还可以连接的通道
    holdAfterRevoke: 24 * 3600_000,                  // 用户删掉外部只读表之后
    catalogCacheMs: 30_000,                          // catalog 现取信息可以复用多久
  },
});

// saveslot 找提供方的地方：handle 取路径最后一段作调用名，所以挂在它自己的前缀下
// （`/linked/resolve`，`/linked/x/resolve` 也一样）。
app.all("/linked/*", (c) => core.linked.handle(c.req.raw));
// saveslot 的服务器配置：提供方地址 https://host.example/linked/，密钥同上。
```

### HTTP 接口

`handle` 实现 SaveSlot 规格里写的提供方接口第 1 版（02-architecture「外部只读表的提供方」）：`GET capabilities`，以及 `POST` 的 `resolve`、`read`、`catalog`、`channels`、`channel_tables`，请求和应答都是 JSON。

- **密钥。** 每个调用都带 `Authorization: Bearer <密钥>`；不带、带的不对、或没有给 connector-core 配 `key`，一律先回 `401`。请求里的租户和调用方照 SaveSlot 给的取，能这样信任靠的就是密钥；租户就是宿主的账号。
- 不认识的调用回 `404`；方法不对回 `405`；请求体不合这个调用的形状回 `400`（`invalid_argument`，`param` 指出哪一项）。
- `resolve`（SaveSlot 给出要加到的 `slot` 时带上它）回 `resolved`（附下面的解析结果）、`not_found` 或 `refused`（附原因）。`read` 回 `rows`（有截断、有扣下时附 `truncated`、`filtered`）、`structure_unavailable`（附现在的版本）或 `target_not_found`（`target` 已经解析不了的也是这个）。`catalog` 对请求的每个 target 回一项，没有的标 `unavailable`。`channels` 列出已连接的通道（`channel` 是来源账号 ID；它的连接都断开时标 `failing`）和宿主 `connectable` 给的，账号已经连接的来源不重复列。`channel_tables` 列出通道里每张能登记的表，带 `target` 和解析结果，够把整条通道一次加进 slot；不是这个租户的通道回 `not_found`。
- Slot 范围受限的连接：通道列表为空，通道的表回 `not_found`。SaveSlot 在问之前就会拒绝它。
- 提供方给的文字（原因、通道名、说明）至多 512 个码点。读的 `filtered` 列出每一项扣下的部分：时间段、扣下的字段（`fields`，扣整行时不写）和原因；按行数或字节数截断时，`truncated` 说明是哪一个。

### 指向（target）

**target** 指向一个来源账号（一条通道）的一张表，可以只选其中一些字段：`cc1:<来源账号>/<布局 slot>/<表>`，或 `…?fields=bpm,app`。对 SaveSlot 它是不透明的；`parseTarget` 和 `formatTarget` 负责读和写。slot 和表名不分大小写。指向别的账号的来源账号，和指向不存在的表一样，都是找不到；同一个字段写两次、前后有多余文字，都不算 target。事件类表的时间字段总会跟着选中的字段一起给。

### 调用方

函数接收的调用方是 `{ principal, kind: "user" | "connection", slots? }`，`slots` 是连接的 Slot 范围（`"all"` 或一个列表；不写就是全部）。经 HTTP 时 SaveSlot 只说连接是否能看全部 slot（`all_slots`）。

### 解析指向

```ts
const r = await core.linked.resolve({ account, target, submitter, slot: "fitness" });
// { ok: true, table: { target, channel: { sourceAccount, source, slot, table }, description,
//   fields: [{ name, type, description, unit?, scale?, values? }], time: { type: "event", field } | { type: "none" },
//   structureVersion: "s1-…", defaultWindowHours: 50 } }
// 或 { ok: false, code: "link_target_not_found" | "link_refused", reason }
```

- `link_target_not_found`：不是 target、没有这张表或这个字段、不是这个账号的。
- `link_refused`，附英文原因：状态类表（只有事件类表和无时间类表能登记）、时间字段不是 `date` 或 `zoned_datetime` 的事件类表、有外部只读表不能有的字段类型（引用）、删除后的冷却期（见下）。
- **字段**照 schema 文档的写法：总有说明（连接器没给时用字段名）；枚举给取值；数量类给单位（连接器声明的那个；没声明单位、或单位不在 SaveSlot 单位词表 `units@1` 里的数量字段拒绝登记：SaveSlot 编译不了别的单位）；小数和数量类总给 `scale`。`scale` 用连接器声明的（`scale` 或 `precision.scale`）；没声明时，货币类数量取 ISO 4217 的小数位（CNY、USD 是 2，JPY 是 0），其他数量和小数是 6，和 SaveSlot 的默认一致（共享源码的 `defaultScale`）。
- **`structureVersion`** 是时间类型和字段的名字、类型、单位、`scale`、取值的摘要，按 target 看到的字段算：选了同样字段的两个 target，结构版本相同。
- **`defaultWindowHours`** 是不给时间范围的读应取的窗口，按表的密度算：取事件时间在最近 7 天内的记录，除以它们覆盖的天数（从其中最早的一条到现在，至少算 1 天），得到每天的行数；窗口是按这个速率取 3,000 行要的整小时数（`WINDOW_ROW_BUDGET`，单个引用上限 5,000 行的一半），限制在 1 小时到 30 天（720 小时）。每分钟一条是 50 小时；每晚一条是 720 小时；每秒一条是 1 小时。无时间类表、最近没有记录的表给 null，用 SaveSlot 自己的缺省。这条规则单独是 `defaultWindowHours(recent, earliest, now)`。

### 读行

```ts
const rows = await core.linked.read({
  account, target, caller,
  structureVersion,                                  // 登记时的结构版本
  time: { from: "2026-11-30T00:00:00+08:00", to: "2026-12-01T00:00:00+08:00" },
  fields: ["measured_at", "bpm"],                     // 不写就是 target 的字段
  limit: 5_000,                                       // 1 到 50,000（MAX_READ_ROWS）
  maxBytes: 8 << 20,                                  // 可选
});
// { ok: true, rows: [{ measured_at: "2026-11-30T23:00:00+08:00[Asia/Shanghai]", bpm: "61" }],
//   exceeded: false, limitedBy: null, total: 1, withheld: [] }
// 或 { ok: false, code: "structure_changed", current } | { ok: false, code: "link_target_not_found", reason }
```

- 值按契约的写法给，和读别的表一致：整数、小数写成十进制字符串（指数展开，小数按 `scale` 四舍五入），时刻带偏移（上报时没带的，按它写的时区或布局的时区补上，并写出时区名）。和字段对不上的值给 null。
- **数量按字段声明的单位给。** 记录用单位词表里同一量纲的另一个单位上报的（`g` 写进 `kg` 字段），精确换算后按字段的 `scale` 舍入（共享源码的 `convertValue`，和内核换算一致）。记录的单位换算不到字段的单位（量纲不同、货币或温度之间、不在词表里）时给 null：单位以解析时声明的为准，不随记录变，结构版本也就不会因为某条记录而变。
- 事件类表的行按事件时间排序，走事件时间的索引；无时间类表的行按来源键排序，给了时间范围也忽略。来源已删除的记录从来不给。
- 行数超过 `limit`，或字节数（行的 JSON）超过 `maxBytes`：给放得下的那些行，`exceeded: true`，`limitedBy` 说是哪个上限，`total` 是符合条件的总行数。
- 表里没有的字段给 null：SaveSlot 按自己定义里的字段要。
- **表加了字段，仍按登记时的样子读。** 布局只会加表和可选字段（见[给建好的结构加表和字段](#给建好的结构加表和字段)），所以表的每个早先结构都还给得出：表在早先某个布局版本的样子，就是现在的表去掉之后加的字段。带着表早先某个版本的结构版本来读（整张表当时的样子，或目标选的字段），给的就是那个版本的字段，草稿给表加了字段之后，已有的链接照样能读；`tables()` 会标 `newer`，重新解析目标（刷新）就拿到新字段。结构版本不是这张表的任何一个版本时，回 `structure_changed` 并附现在的版本。
- **表加了外部只读表不能有的字段。** 之前建的链接照样读它那个版本，`catalog` 给那个版本的统计。再整表解析会被拒绝（`link_refused`），和一开始就有这种字段的表一样；`tables()` 把它列为不能链接，之前建的链接 `current` 为 `null`；选了字段且不含它的目标照样能解析。
- **按调用方过滤。** 对连接，向宿主的 `readPolicy` 要答案，传入调用方、来源、来源账号、表和要的字段；它回 `{ withhold: [{ fields?, from?, to?, reason }] }`：在一段事件时间里（不写就是全部时间）扣下哪些字段（不写就是整行）。扣下的整行不给；扣下的字段给 null。和这次读的范围相交的每一项都列在 `withheld` 里（字段、在这次读的范围内的区间、原因），不给值；范围之外的不提，免得透露那里有没有数据。无时间类表上按时间段扣的，整张表都扣。用户本人的会话读到全部，也不问策略。没注入策略时谁都读到全部。

### 通道和它的表

```ts
await core.linked.channels(account, caller);
// { connected: [{ sourceAccount, source, lastSyncAt, error: null | "disconnected", connections, tables: ["heart_rate"] }],
//   connectable: [...] }   // 宿主的 `connectable` 给什么就是什么；没注入是 []
await core.linked.tables(account, sourceAccount, caller, registered?);
// { channel, tables: [{ slot, name, table, description, fields, linkable: true, time, target, structureVersion, defaultWindowHours }
//                    | { …, linkable: false, time, reason }],
//   registered: [{ target, structureVersion, current, newer }] }
```

- 表在通道里用它自己的名字；布局的另一个 slot 里有同名表时，用 `<布局 slot>.<表>`。已连接通道的 `tables` 列的是能登记的表。
- `lastSyncAt` 是这条通道任一连接最近一次上报的时间；它的连接都断开时，`error` 是 `disconnected`。
- `registered`：slot 里已有的外部只读表（`{ target, structureVersion }`）；指向这条通道的会带上它的表现在的结构版本（表已经不在了是 `null`），和登记时不一样就标 `newer`。
- Slot 范围受限的连接看不到通道：`403 insufficient_scope`（`required_scope: all_slots`）。别的账号的来源账号报 `404 not_found`。

### catalog 现取信息

`core.linked.catalog(account, targets, caller)` 一次给多个 target 的信息，顺序与传入相同：`{ target, ok: true, rows, earliest, latest }`（`caller` 读得到的行数、最早与最晚的事件时间）或 `{ target, ok: false, code: "link_target_not_found" }`。一条语句读完，`catalogCacheMs` 内（默认 30 秒；`0` 关掉）用读过的结果回答：这些是提示，不是数据。对连接，和读取时一样问 `readPolicy`：被扣下的整行不计入行数和起止时间（整张表都扣下时给 0 行、没有时间），这样这些数字不会透露读取拿不到的东西；只扣字段时不影响，那些行照样读得到。策略每次都问，缓存里只放整张表的数字。

### 用户删掉外部只读表之后

由宿主告知：`core.linked.revoked({ account, slot, target })`。之后 `holdAfterRevoke` 内（默认 24 小时；`0` 关掉），连接为这个 slot 解析同一张表会被拒绝（`link_refused`）；用户本人不受影响。同一张表选了别的字段也算同一张表。SaveSlot 会给出要加到的 slot（`resolve` 的 `slot`）；`resolve` 没给 slot 时，任何 slot 里的删除都算。指向的不是这个账号的表时不记（`recorded: false`）。它记在数据库里（结构版本 5），重启后仍然有效、对每个进程都有效，随来源账号一起删除。

### 能力

`core.linked.capabilities()` 列出这一版提供的：`{ interfaceVersions: [1], calls: ["resolve", "read", "catalog", "channels", "channel_tables"], targetFormat: "cc1", limits: { maxReadRows } }`；`GET capabilities` 回其中前两项。

## API

### `createConnectorCore(options): ConnectorCore`

| 方法 | |
|---|---|
| `migrate()` | 表不存在时建表。 |
| `handle(request)` | 应答连接器（传入 Fetch `Request`，返回 `Response`）。 |
| `connect({ account, source, installation, label })` | 返回 `{ connection, token }`。 |
| `connections(account)` | 账号的连接，新的在前：`id`、`sourceAccount`、`source`、`installation`、`label`、`status`、`createdAt`、`lastReportAt`。 |
| `disconnect(account, id)` | 停用一个连接；不是这个账号的返回 `404`。已上报的数据保留。 |
| `sources(account)` | 来源账户、记录数、结构、表和字段，以及每张表的 `counts`（保存着的 `records`、来源删掉的 `deleted`）。 |
| `records(account, sourceAccount, { slot, table, cursor?, limit?, time? })` | 一张表的记录，只读，分页：`{ records: [{ key, fields, deleted, updatedAt, seq }], table, next }`。来源删掉的也列出并标记；按来源键排序；`limit` 默认 50，最多 200。给了 `time: { from?, to? }` 时，只给事件类表里事件时间在这个范围内的记录，按事件时间排序（[按事件时间的范围读](#按事件时间的范围读)）。 |
| `subscribe(request)` | 建目标表并回填，返回订阅。 |
| `subscriptions(account, slot?)` | 每个订阅：取了什么、写到哪、`lastSyncAt`、`lastError`、`behind`（还没同步的变化数）、`skipped`（slot 拒收的记录数）、`connection`（它写入用的服务连接，宿主据此把它和用户自己的 Agent、密钥区分开）。 |
| `skipped(account, id)` | 订阅的 slot 拒收的记录：`recordKey`、服务的 `code` 和 `message`、`at`。 |
| `unsubscribe(account, id)` | 返回 `{ connection }`：要吊销的服务连接。 |
| `catchUp()` | 同步所有落后的订阅；清掉过期的幂等键。 |
| `idle()` | 等进行中的同步结束（测试、停机时用）。 |
| `forgetAccount(account)` | 删除为这个账号保存的一切：连接、记录、订阅。返回 `{ connections }`：它的订阅用的服务连接，要吊销。 |
| `forgetSourceAccount(account, sourceAccount)` | 删除这个账号的一个来源账户和为它保存的一切：连接、结构、记录、从它取数据的订阅。返回 `{ connections }`：这些订阅用的服务连接，要吊销。不是这个账号的或已经删掉的，`404`（[断开，或删除一个来源](#断开或删除一个来源)）。 |
| `linked` | 提供 slot 的外部只读表：`handle`（HTTP 上的提供方接口）、`resolve`、`read`、`channels`、`tables`、`catalog`、`revoked`、`capabilities`（[提供外部只读表](#提供外部只读表)）。 |

### 辅助函数

| 函数 | |
|---|---|
| `displayName(item, language)` | 表或字段（`{ name, description?, labels? }`）在某个 BCP 47 语言里要显示的名字：见[各语言里的名字](#各语言里的名字)。 |

### 数据库适配器

| 函数 | |
|---|---|
| `pgPoolDatabase(pool)` | `pg` 连接池。事务从池里取一个连接。 |
| `pgliteDatabase(db)` | PGlite 实例。 |

## 错误

网关的调用返回和服务相同的错误体 `{ "error": { "code", "message", … } }`，SDK 照读服务错误的方式读：

| 状态 | `code` | 什么时候 |
|---|---|---|
| 401 | `unauthenticated` | 凭证没带、不认识、已被替换或连接已断开 |
| 404 | `not_found` | 没有这个操作（`reason: route`），或结构还没建（`reason: slot`） |
| 404 | `unknown_table` | 写入的表连接器没声明过 |
| 400 | `invalid_argument` | 请求或路径格式不对（`param` 指出哪一处）、不是按来源键写入、`idempotency_key_reuse`、什么都没改的草稿（`no_change`） |
| 422 | `validation_failed` | 表没有来源键（`external_key_required`）、字段没声明过（`unknown_field`）、值不符合字段（`details[]`）、connector-core 不检查其类型的字段里有数据库无法存成 JSON 的文本（NUL 字符或落单的代理项，`malformed`） |
| 413 | `too_large` | 超过 500 个操作 |
| 409 | `draft_outdated` | 草稿所在的版本不是结构当前的版本（`reason: base_version`，`current_sv`） |
| 501 | `not_in_this_version` | 对建好的结构做加新表、加可选字段以外的改动（`reason: layout_change`，`param` 指出是哪一处） |

账号相关的方法抛 `CoreError`（`status`、`code`、`message`），供宿主转成自己的应答：连接、来源账户、来源表、订阅不存在或不是这个账号的，`404`；字段不属于这张表或只有来源键、订阅的连接没给 `id`，或 `records` 的 `limit`、`cursor`、`time` 不合法，`400`；目标表的来源键不同、或建表要等用户确认，`409`。

## 安全

- connector-core 信任宿主说的登录者：请求没证明的账号，不要传进来。
- 凭证只存 SHA-256 摘要。订阅的服务令牌用宿主的密钥加密（AES-256-GCM），和它所在的行绑定。
- 记录以 JSON 明文存放，这样才能按值和事件时间读，不必逐条解开。能读这个库、或从它复制出去的任何东西的人，就能读到记录。**记录的静态加密由部署负责**，connector-core 既不做也不检查：
  - 数据库的存储（托管 PostgreSQL 的存储加密、加密的卷或磁盘）；PGlite 是它的数据目录所在的卷或磁盘；
  - 所有复制它的东西：物理和逻辑副本、预写日志（WAL）归档和时间点恢复的存储、备份、`pg_dump` 的输出和其他导出；
  - 在已有的库迁移到结构版本 4 之前就要到位：从那时起记录以明文写进表和预写日志。之前的备份里记录是加密的（用 `key` 解开），之后的是明文。
- 订阅用的服务连接只限它的 slot，在用户自己的会话里签发：connector-core 拿到的权限不会超过用户给的。
- 第三方令牌（邮箱的、运动平台的）留在连接器里，不经过 connector-core。

## 当前限制

- 连接器的结构建好后只会变大：能给它加表和可选字段，里面已有的东西不改、不改名、不删。需要这些的连接器，声明一个新的 slot。
- 服务还不支持按来源键撤销、把来源键转移到手写的行：来源删除时按行和版本撤销。
- 来源删掉、之后又出现的记录，不会回到已订阅的 slot 里：它的行已经撤销，服务不会把撤销过的行写回来。只有用户在 slot 里撤回那次撤销，它才会重新出现。删掉和重新出现都发生在同一次同步之前（同一次写入里，或服务连不上的时候）也一样：被删记录的行被撤销，不会有一行混着旧记录和新记录的值。
- 用户之后改选字段时，订阅的目标表不会跟着改：先取消订阅，再订阅到另一张表。
- 还没发到 npm。
