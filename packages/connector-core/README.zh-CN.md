# @fluxvita/saveslot-connector-core

[English](README.md)

按账号保存连接器上报的数据，放在它自己的库里；slot 订阅其中一部分时，把这部分同步进那个 slot。

用连接器 SDK（`@fluxvita/saveslot-connector-ts`，或它的 Android、iOS、Flutter 版）写的连接器，访问 connector-core 的方式和访问服务一样：一个基础地址加一个凭证。它声明的结构、写入的记录都存在这里，作为来源的镜像，不写进服务。服务里的 slot 通过订阅取用其中一部分：选中的表和字段按来源键写进这个 slot 自己的一张表，之后跟着来源变化。

connector-core 是一个库，不是一个服务：宿主服务创建它，把它挂在连接器访问的路径上，并在自己的路由里替已登录的用户调用它。它只经 HTTP 调用服务，和其他调用方一样。

## 安装

还没发到 npm，目前是本仓库的私有包。需要 Node.js 24 或以上。

## 在宿主里创建

```ts
import { PGlite } from "@electric-sql/pglite";
import { createConnectorCore, pgliteDatabase } from "@fluxvita/saveslot-connector-core";

const core = createConnectorCore({
  database: pgliteDatabase(new PGlite("./connector-core")), // PostgreSQL 用 pgPoolDatabase(pool)
  schema: "connector_core",                                   // 它的表放在这个 schema 里
  key: secretKey,                                             // 32 字节：记录和令牌加密保存
  saveslot: { baseUrl: "https://saveslot.example.com/" },     // 订阅写入的服务
});
await core.migrate();

// 连接器访问的位置：任何以服务自己的路径结尾的路径。
app.all("/connector/v1/*", (c) => core.handle(c.req.raw));

// 定时调用：把同步失败而落后的订阅补上。
setInterval(() => void core.catchUp(), 60_000);
```

宿主有多个进程时，同一时间只让其中一个调用 `catchUp`；connector-core 自己不开定时器。

## 连接连接器

宿主替已登录的用户调用，把得到的凭证交给连接器：

```ts
const { connection, token } = await core.connect({
  account,                  // 已登录的用户，按宿主自己的标识
  source: "health-connect", // 来源的种类：每个账号每种来源一个来源账户
  installation,             // 一次设备安装，或一次厂商授权
  label: "Pixel 9a",
});
```

连接器的 SDK 用 `setBaseUrl("<宿主>/connector/")` 和 `setCredential(token)` 构建，照常调用 `init`、`write`。

- 连接器声明的每张表都要有来源键（`externalKey`）：记录按来源给的 ID 保存。
- `write` 同一条记录只存一次：原样再报是 `unchanged`，变了是 `updated`。
- SDK 的 `revoke` 用来上报来源删掉的记录。
- 凭证不认识、或它的连接已断开，每次调用都返回 `401 unauthenticated`，SDK 不重试：由宿主让用户重新登录，再连接一次拿新凭证。
- 这一版里，连接器的结构建好后不能修改。

## 订阅

```ts
const [source] = await core.sources(account); // 来源账户、它们的表和字段
await core.subscribe({
  account,
  sourceAccount: source.id,
  sourceSlot: "health",
  sourceTable: "sleep",
  fields: ["started_at", "minutes"],
  targetSlot: "sleep",
  targetTable: "nights",
  // 在用户会话里为这个订阅签发的服务连接，只用于这个订阅。
  connection: { token, id },
});
```

`subscribe` 在 slot 里建目标表（选中的字段、来源键，再加一个标明来源账户的 `origin` 字段，按 `origin` 和来源键作来源键），然后回填。之后连接器上报的每次变动都会同步过去：

- 新增和修改按来源键写入，遵守服务的规则：用户或 Agent 改过的字段保留，两边都改了生成冲突交给用户，用户撤销过的行不写回。
- 来源删掉的记录，用上次同步写入时的版本撤销对应的行。用户之后改过的行不会被撤掉：这次撤销等用户决定。
- 同步失败时不推进进度，下次有变动或调用 `catchUp` 时重试。

`unsubscribe` 停止订阅，并返回服务连接，由宿主吊销；已经同步进去的行保留。`subscriptions(account, slot)` 给出每个订阅的上次同步时间、错误和落后的变动数。

## 删除账号

`forgetAccount(account)` 删掉为这个账号保存的一切：连接、记录、订阅。已经同步进 slot 的行属于服务。
