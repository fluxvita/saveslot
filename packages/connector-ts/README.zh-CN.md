# @fluxvita/saveslot-connector-ts

[English](README.md)

编写 saveslot **连接器**的 TypeScript SDK。

连接器是以一个连接实例的身份、代用户写入 saveslot 的程序：通常是从某个外部系统（邮箱、运动服务、银行导出）收集一类记录，存进用户 saveslot 的一个 **slot**，用户使用的每个 Agent 都能读到它，连同完整的历史。

用这个 SDK，你只写业务这一侧：怎么连上外部系统，它的一条记录怎么对应成一行。凡是碰到 saveslot 的事都由 SDK 来做：建你声明的 slot、核对声明的表和字段都在、带幂等键分批写入记录、服务繁忙时重试、设置请求头。

这里只有 TypeScript 这一侧。其他平台与语言的 SDK 在另一个仓库开发，它们以同样的方式与同一个服务通信。

## 安装

```sh
npm install @fluxvita/saveslot-connector-ts
```

它有自己的版本线，从 0.1.0 开始，和 saveslot 的包（服务和命令行）分开发布。1.0 之前，小版本可能改接口，补丁版本不会。需要 Node.js 24 系列的 24.22.1 或以上，或 26.12.1 或以上；只用运行时的 `fetch`。

**搭配哪个 connector-core。** 0.2.x 配合 [`@fluxvita/saveslot-connector-core`](../connector-core/README.zh-CN.md) 0.3.x 使用，它接受 `revoke`、保存 `labels`，也能给已建好的布局加表和可选字段。直接连服务时，`revoke` 会被拒绝，`labels` 会被去掉（见 [`init()`](#init)）。连 connector-core 0.1.x 或 0.2.x 时，除了给已建好的布局加东西会被拒绝（`not_in_this_version`），其他都能用。0.0.1 是加 `revoke` 之前的版本，这些都没有。

## 需要从服务拿到什么

服务有两种运行模式，SDK 都能用：

| | 本机模式 | 服务器模式 |
|---|---|---|
| 怎么启动 | `saveslot start`，在用户的电脑上 | `saveslot server start`，在服务器上（自部署或托管） |
| 怎么连 | **只有 unix socket**：`~/.saveslot/run/saveslot.sock`，只能从同一台电脑连 | 它的 HTTPS 地址，从哪里都能连 |
| `setBaseUrl` | 随便一个 `http://` 地址 | 服务器的地址，如 `https://saveslot.example.com` |
| `setFetch` | 需要：给一个走 socket 的 `fetch`（见下） | 不需要：用运行时的 `fetch` |
| `platforms` | `Cloud`，即那台电脑上的程序 | 全部 |

- **凭证**。为你的连接器签发一个：

  ```bash
  saveslot connect http --name "邮件 · 连接器"
  ```

  连服务器时，先用命令行登录它，再写上它的 profile：`saveslot connect http --profile <profile> --name "邮件 · 连接器"`。这个 token 不过期，用户可以吊销。SDK 只收一个 token、不续期，所以会过期的 OAuth 访问令牌不适合长期运行的连接器。

  默认 scope 含 `saveslot.schema`，`init` 建 slot 或给它加东西时需要它。slot 已经和连接器声明的一致之后，可以用 `--scope -schema` 签发一个不带 schema 权限的凭证。

  不写 `--slots` 时，凭证能看到所有 slot，包括以后新建的。写 `--slots mail` 时只看得到这一个：能往里写，带 schema 权限时也能给它加表和可选字段，但不能新建 slot。先让一个能看到所有 slot 的凭证跑一次 `init`，或者自己建好 slot，再签发这个受限的凭证。对受限的凭证来说，范围外的 slot 和不存在的一样，所以 `init` 会去建它，然后以 `insufficient_scope` 拒绝。

- **本机模式下，连上 socket 的方式**。Node 自带的 `fetch` 连不了 unix socket，所以用 `setFetch` 给 SDK 一个能连的，基础地址随便给一个 `http://`：

  ```ts
  import { request } from "node:http";

  /** 把每个请求发给监听在 `socketPath` 上的服务的 `fetch`。 */
  export function socketFetch(socketPath: string): typeof fetch {
    return (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      // 用 Buffer 而不是字符串：Node 会把请求头和第一段字符串数据按那段数据的编码一起写出，
      // 已经是 UTF-8 字节的头的值会被再编码一次。
      const body =
        init.body === undefined || init.body === null ? undefined : Buffer.from(String(init.body));
      return await new Promise<Response>((resolve, reject) => {
        const req = request(
          {
            socketPath,
            method: init.method ?? "GET",
            path: url.pathname + url.search,
            headers: Object.fromEntries(new Headers(init.headers)),
            ...(init.signal ? { signal: init.signal } : {}),
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("error", reject);
            res.on("end", () => {
              const headers = new Headers();
              for (const [k, v] of Object.entries(res.headers)) {
                if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
              }
              const status = res.statusCode ?? 0;
              const empty = status === 204 || status === 304;
              resolve(new Response(empty ? null : Buffer.concat(chunks), { status, headers }));
            });
          },
        );
        req.on("error", reject);
        req.end(body);
      });
    }) as typeof fetch;
  }
  ```

  SDK 自己的测试就是用这同一个函数连真实服务的。

## 四步写一个连接器

示例把一个邮箱同步到 slot `mail`，每封邮件一行。

### 1. 描述连接器

```ts
import { type ConnectorManifest, ConnectorPlatform } from "@fluxvita/saveslot-connector-ts";

const manifest: ConnectorManifest = {
  id: "com.example.mail",
  name: "邮件",
  description: "邮箱里收到的邮件。",
  logo: "https://example.com/mail.png",
  version: "1.0.0",
  publisher: "Example",
  platforms: [ConnectorPlatform.Cloud],
};
```

| 字段 | 必填 | |
|---|---|---|
| `id` | 是 | 唯一标识，如 `com.example.mail`。也是它写入的任务标识，显示在 slot 的历史里 |
| `name` | 是 | 显示名称 |
| `description` | 是 | 收集什么 |
| `logo` | 是 | logo 的 URL，或 `data:` URI |
| `version` | 是 | 版本，如 `1.0.0` |
| `publisher` | 是 | 发布者 |
| `platforms` | 是 | 运行在哪里：一个或多个、不重复，取自 `ConnectorPlatform`：`Cloud`（`cloud`：服务器、脚本或云函数）、`IOS`、`Android`、`Flutter`、`ReactNative`。`cloud` 两种模式都能用；设备上的连接器需要服务器模式，因为本机的服务只能从它自己那台电脑连 |
| `packages` | 设备平台 | 除 `cloud` 外每个所列平台的包地址（包名或应用商店地址） |
| `homepage` | 否 | 主页或文档 |

### 2. 声明 slot 和表

实现 `ConnectorProvider`。SDK 交给你一个 `SchemaBuilder`，加上 slot 和它的表，再返回它。

```ts
import type { ConnectorProvider, SchemaBuilder } from "@fluxvita/saveslot-connector-ts";

class MailProvider implements ConnectorProvider {
  defineSchema(schema: SchemaBuilder): SchemaBuilder {
    return schema.addSlot("mail", "Asia/Shanghai").addTable({
      name: "messages",
      description: "收到的一封邮件",
      time: { type: "event", field: "received_at" },
      fields: [
        { name: "message_id", type: "text", required: true, description: "Message-ID 头" },
        { name: "received_at", type: "zoned_datetime", required: true, description: "收到的时间" },
        { name: "sender", type: "text", description: "发件人地址" },
        { name: "subject", type: "text", description: "主题" },
      ],
    });
  }
}
```

| 表 | 必填 | |
|---|---|---|
| `name` | 是 | 字母、数字、下划线，字母开头，最多 63 个字符；在 slot 内不区分大小写地唯一 |
| `description` | 是 | 一行是什么 |
| `labels` | 否 | 这张表在各种语言里叫什么，按 BCP 47 语言标签：`{ en: "Messages", "zh-CN": "邮件" }`；见[各语言里的名字](#各语言里的名字) |
| `time` | 是 | `{ type: "event", field }`：每行是在 `field`（必填的 `date` 或 `zoned_datetime`）发生的一件事；`{ type: "state", granularity }`：取值随时间变化的实体；`{ type: "none" }`：没有时间 |
| `fields` | 是 | 字段 |
| `entityKey` | 状态类表 | 实体的自然键（必填字段） |
| `duplicateKeys` | 否 | 标记疑似重复的字段组：给用户一个待确认事项，不是拒绝 |
| `together` | 否 | 作为一个冲突单元的字段 |
| `externalKey` | 否 | 事件类表与无时间表：记录在来源系统里的标识字段，如 `["origin", "external_id"]`（1–4 个 `text`、`enum` 或 `integer` 字段，不能在 `together` 里）。声明后这张表的记录按来源键写入，见[按来源键写入](#按来源键写入) |

| 字段 | 必填 | |
|---|---|---|
| `name` | 是 | 同表名 |
| `type` | 是 | `text`、`integer`、`decimal`、`boolean`、`enum`、`date`、`zoned_datetime`、`quantity`、`ref` |
| `description` | 是 | 字段装的是什么 |
| `labels` | 否 | 这个字段在各种语言里叫什么，同表 |
| `required` | 否 | 是否每行都必须有 |
| `unit` | `quantity` | 取自单位词表，如 `km`、`min`、`CNY` |
| `values` | `enum` | 允许的取值 |
| `min` / `max` | 否 | 范围 |
| `ref` | `ref` | 同一 slot 里指向的表：`{ table, target: "row" \| "entity" }` |

别名在服务的后续版本才有，现在的服务会拒绝它，所以这个版本的 SDK 不提供。见[当前限制](#当前限制)。

#### 各语言里的名字

`labels` 写表和字段在各种语言里叫什么，宿主在用户查看某个数据源的记录、或挑选要从数据源拿什么时，可以显示「体重」或 "Weight"，而不是 `kg`。键是 BCP 47 语言标签（`en`、`zh-CN`、`zh-Hant`），值 1–200 个字符；不符合时 `defineSchema` 抛 `invalid_schema`。至少给 `en`：宿主找不到对应语言时先退到它，再退到描述。

很多数据源都有的字段在 `commonFields` 里现成可用，带好了 labels：`startAt`（`start_at`，记录开始的时间）、`endAt`（`end_at`）、`sourceApp`（`source_app`，写入它的应用）和 `device`（`device`）。直接用，或者改一改再用：

```ts
import { commonFields } from "@fluxvita/saveslot-connector-ts";

fields: [
  { name: "record_id", type: "text", required: true, description: "The store's ID", labels: { en: "ID", "zh-CN": "编号" } },
  { ...commonFields.startAt, required: true },
  commonFields.endAt,
  commonFields.sourceApp,
],
```

labels 是给 connector-core 的：它和布局一起保存，交给宿主。slot 自己的 schema 没有 labels：SDK 直接连服务时，服务会拒绝这个键，`init` 就去掉所有 labels 再建一次 slot。

### 3. 把记录对应成行

继承 `SlotRecord`：说明这条记录写进哪张表、各字段是什么。

```ts
import { SlotRecord } from "@fluxvita/saveslot-connector-ts";

interface FetchedMessage {
  messageId: string;
  /** RFC 9557 文本，如 "2026-11-18T09:00:00+08:00[Asia/Shanghai]"。 */
  receivedAt: string;
  from: string;
  subject: string;
}

class MailMessage extends SlotRecord {
  readonly #m: FetchedMessage;
  constructor(m: FetchedMessage) {
    super();
    this.#m = m;
  }
  table() {
    return "messages";
  }
  fields() {
    return {
      message_id: this.#m.messageId,
      received_at: this.#m.receivedAt,
      sender: this.#m.from,
      subject: this.#m.subject,
    };
  }
}
```

取值按操作契约的写法：`text` 与 `enum` 写文本，`quantity` 写 `{ value: "5", unit: "km" }`，时间写 RFC 3339 / RFC 9557 文本。

### 4. 设置 SDK 并写入

```ts
import { homedir } from "node:os";
import { join } from "node:path";
import { ConnectorClient } from "@fluxvita/saveslot-connector-ts";

// 在入口文件里做一次：build() 生成进程内唯一的实例。
const sdk = ConnectorClient.builder()
  .setManifest(manifest)
  .setCredential(process.env.SAVESLOT_CREDENTIAL!)
  .setBaseUrl("http://saveslot.local")
  .setFetch(socketFetch(join(homedir(), ".saveslot/run/saveslot.sock")))
  .setProvider(new MailProvider())
  .build();

// slot 不存在时连同表一起建好，并核对声明的表和字段都在。
await sdk.init();

// 你的业务代码：没完成的那次运行的 id，上次已成功时是一个新的 id，
const runId: string = await currentRunId();
// 以及这次运行的邮件，在运行开始时定下来（IMAP、Gmail API……）。
// 重试这次运行时，按同样的顺序、用同一个 runId 发送这些邮件。
const messages: FetchedMessage[] = await loadRun(runId);

// 给这次运行起个名字：中途失败、用同一个 key 重试时，不会写两遍。
const result = await sdk.write(
  messages.map((m) => new MailMessage(m)),
  { key: `mail-${runId}` },
);
console.log(result); // { records, created, updated, unchanged, awaiting, skipped, replayed, pending }
```

没有来源键的表（比如这里的 `messages`）每条记录都是新的一行：连接器自己记一个游标（写到的最后一封邮件），每条记录只写一次。有来源键的表每次同步都可以把同一批记录再交一遍，见[按来源键写入](#按来源键写入)。

一个 key 对应一组记录。用同一个 key 重试，必须按同样的顺序发送同样的记录：在一次运行开始时定下它的范围（比如游标之后的邮件，最多 1000 封），连同它的 `runId` 一直保留到这次运行成功；成功之后才移动游标，用新的 `runId` 开始下一次运行。如果重试时重新去取"上次之后的新邮件"，同一个 key 下就是另一组记录：已生效的批次会重放，然后服务拒绝第一个不同的批次，`write` 以 `key_reused` 拒绝，它的 `written` 说明此前已经生效了什么。

其他文件不用传递 `sdk`，`ConnectorClient.with()` 给它们同一个实例：

```ts
// sync-job.ts
import { ConnectorClient } from "@fluxvita/saveslot-connector-ts";

export async function syncInbox(runId: string) {
  const messages = await loadRun(runId); // 这次运行每次尝试都是同样的邮件
  return ConnectorClient.with().write(messages.map((m) => new MailMessage(m)), { key: runId });
}
```

邮箱自己的凭证放在你的密钥存储里，不要放进 slot。

### 按来源键写入

连接器读的系统给每条记录一个稳定的 ID 时，把它声明为这张表的来源键（只限事件类表与无时间表）：

```ts
schema.addSlot("rides", "Asia/Shanghai").addTable({
  name: "rides",
  description: "一次乘车",
  time: { type: "none" },
  externalKey: ["origin", "ride_id"],
  fields: [
    { name: "origin", type: "text", required: true, description: "来自哪个应用" },
    { name: "ride_id", type: "text", required: true, description: "这次乘车在那个应用里的 ID" },
    { name: "fare", type: "quantity", unit: "CNY", description: "花了多少" },
  ],
});
```

这张表的记录按来源键写入，每次同步都可以把整个范围再交一遍：

- 一个键第一次写入，新增一行（`created`）。
- 与上次交来的一样，什么都不记（`unchanged`）：不产生事件，slot 的历史里也没有。
- 来源里改了某个字段，更新那个字段（`updated`）。
- 用户在 saveslot 里改过的字段（上次交来之后）不会被覆盖：来源对它的改动成为候选，生成事项等用户处理（计入 `pending`）；来源没改的字段保持用户改的值。这条记录另有字段生效时计为 `updated`，没有字段生效时计为 `awaiting`。
- 用户撤销了的行不会被写回（`skipped`）；键被一项仍可撤回的删除占着时也一样。

每条记录都要给全部键字段的值，并且至少还有一个别的字段；一次调用里同一张表不能有两条同键的记录；`write` 在发送任何东西之前检查这几点。不止一个来源系统写这张表时，在键里放一个说明来源系统的字段（这里的 `origin`）：不同系统的 ID 可能相同。键值与任何一行都不同的记录会新增一行：来源给一条记录换了 ID 时，旧 ID 的那一行仍然留着。

调用上的 `key` 仍然让同一批记录的重试安全，但在这里不需要靠它避免重复行：来源键已经做到了。

## API

### `ConnectorClient.builder()`

| 设置 | |
|---|---|
| `setManifest(manifest)` | 必填。 |
| `setCredential(credential)` | 必填。只放在 `Authorization` 里发送，不会出现在任何报错信息里。含有令牌不可能有的字符（空白、换行）时，`build()` 拒绝。 |
| `setBaseUrl(url)` | 必填。服务器的地址；本机服务时随便给一个 `http://` 地址，再配合 `setFetch`。 |
| `setProvider(provider)` | 必填。你的 `ConnectorProvider`。 |
| `setHeaders(headers)` | 每个请求附加的头，如链路追踪。不能替换 SDK 自己的头。 |
| `setFetch(fetch)` | 传输方式，默认用全局 `fetch`。 |
| `setTimeout(ms)` | 请求超时：大于 0 的整数（30 000）。 |
| `setRetries(n)` | 没有应答、429 或 503 之后重试几次：0 到 `MAX_RETRIES`（10），默认 4。 |

`build()` 检查设置，有误时抛出 `invalid_config`，`details.field` 写明是哪一项。它生成进程内唯一的实例并返回；再次 build 抛出 `already_built`。

### `ConnectorClient.with()` 与 `ConnectorClient.reset()`

- `with()`：从任何文件拿到 `build()` 生成的实例。`build()` 之前调用抛出 `not_built`。
- `reset()`：忘掉这个实例，可以换设置重新 build；测试里也用它。

### `init()`

1. 调用 `defineSchema`。
2. 读这个 slot；同时也检查了服务是否接受这个凭证。
3. slot 不存在时，用一份 schema 草稿把它连同所有表一起建好。服务拒绝 `labels` 时（服务本身不存 labels，只有 connector-core 存），去掉它们再发一次草稿。
4. slot 已存在、但缺少声明的表，或缺少它的表上声明的可选字段时，用一份 schema 草稿把它们加上（见下文）。
5. 核对每张声明的表都在、声明的字段都有、来源键与声明的相同（没声明就是没有）；否则以 `schema_mismatch` 拒绝，列出哪里不同，什么都不改。只比较名字，不比较字段类型或是否必填：已有 slot 里类型不同的字段，到 `write` 时由服务拒绝。

它的结果是 `{ pending }`：`null`，或者第 4 步的草稿在等用户确认时就是这份草稿（见下文）。

**连接器长大了。** 连接器的新版本可以比旧版本建的 slot 多声明一些东西：新的表，和它的表上新的可选字段。`init` 读出 slot 的 schema 文档（`GET /v1/slots/{slot}/schema`），在这个版本上（`base_version`）把它作为草稿交回去，只列出要新加的表和要加字段的表：slot 已有的表照 slot 现有的样子列出，新字段排在它原有的字段后面；新表照声明列出。凭证为此需要 `saveslot.schema`。之前写入的记录读到新字段时就是没有值。别的安装先改了这个 slot 时（`draft_outdated`），`init` 重新读一遍，在新的版本上再起草一次；所以几台设备上的连接器同时更新，每样东西也只加一次。

已有的 slot 里，其他东西都不改。slot 缺少的必填字段、和 slot 不同的来源键、类型不同的字段：都是 `schema_mismatch`（前两种在 `init` 时、发出任何东西之前就报），或者由服务拒绝。按 slot 现有的样子声明，或者写到一个新的 slot。

| 连到 | 新表 | 给没写过的表加可选字段 | 给写过的表加可选字段 |
|---|---|---|---|
| connector-core | 直接生效 | 直接生效 | 直接生效 |
| 服务本身 | 直接生效 | 直接生效 | 等用户确认：确认后这张表带着新字段重建 |

草稿要等用户确认时，`init` 照样成功：`pending`（也可以读 `pending` 属性）给出这份草稿和它要加东西的表。草稿生效之前这些表不写，`write` 和 `revoke` 写它们时以 `schema_pending` 拒绝，其他表照常写。再调一次 `init()` 就能知道结果：它重新读 slot，不重发草稿，草稿生效后给出 `pending: null`。进程重启后会重发草稿，新草稿取代正在等确认的那份。这一版不区分用户拒绝了的草稿和还在等的草稿：同一个进程里 `init()` 既不重发，也不说它被拒绝了，它的表一直回 `schema_pending`，直到进程重启；重启后会重发草稿，也就是再问用户一次。

`init` 成功之前，其他方法都以 `not_initialized` 拒绝。

### `write(records, { key?, task? })`

把记录按表分组写入，每次写入最多 100 条：作为新增，或者在声明了来源键的表上按来源键写入。`key` 给这次调用命名：24 小时内用同一个 key 再发同一次调用只生效一次，它的记录计入 `replayed` 而不是 `created`。每次写入以 `<key>.<表>.<n>` 作为幂等键，最多 256 个字符；所有键、task 和每条记录都在发送任何东西之前检查，所以 `key` 要短（一个 UUID，或一次运行的名字）。

用同一个 `key` 重试，必须按同样的顺序发送同样的记录（见上面的例子）。在用过的 key 下发送别的记录，以 `key_reused` 拒绝。开始发送之后出的任何错误都带 `written`，字段与结果相同：出错之前这次调用已经生效了什么。服务拒绝其中一次写入、并指出了其中某些记录时，错误的 `records` 给出它们在传给 `write` 的数组里的下标（`details` 保留服务自己的下标，那是在这一次写入里数的），错误消息里也会写出。

| 结果 | |
|---|---|
| `records` | 给了多少条记录。每条在下面恰好计一次：`created`、`updated`、`unchanged`、`awaiting`、`skipped` 或 `replayed` |
| `created` | 这次调用新增的行数 |
| `updated` | 按来源键：改了键找到的那一行的记录数 |
| `unchanged` | 按来源键：没有带来任何新东西的记录数；没为它们记任何东西 |
| `awaiting` | 按来源键：没有字段生效、有字段等用户处理（成了候选，或改动要确认）的记录数；事项计入 `pending` |
| `skipped` | 按来源键：没有写的记录数，因为用户撤销了那一行，或键被一项仍可撤回的删除占着 |
| `replayed` | 服务按同一个 key 已经生效过的写入里的记录数：没有再写 |
| `pending` | 留给用户处理的事项（疑似重复、冲突） |

### `revoke(records, { key?, task? })`

上报来源删掉的记录：每条记录按来源键撤销一次，按表分组，每次写入最多 100 条。每条记录给出它的表和来源键的值，其他字段不用。只有声明了来源键的表能撤销。`key` 让重试安全，和 `write` 一样。

结果里每条记录只算一次：`revoked`（已撤销）、`absent`（不存在或已撤销过）或 `replayed`。

[`@fluxvita/saveslot-connector-core`](../connector-core/README.zh-CN.md) 接受按来源键撤销；服务目前还不接受，会拒绝。

### 请求头

| 头 | 来自 |
|---|---|
| `Authorization: Bearer …` | 凭证 |
| `User-Agent` | `saveslot-connector-ts/<SDK 版本> (<manifest id>/<manifest version>)` |
| `X-Task-Id` | manifest 的 `id`，或调用时给的 `task`；显示在 slot 的历史里 |
| `Idempotency-Key` | 每次写入生成一个，或由调用时给的 `key` 派生 |
| `Content-Type`、`Accept` | `application/json` |

头的值按 UTF-8 字节发送：`整理账单` 这样的 task 原样发出。`Retry-After` 最多等 `MAX_WAIT_MS`（60 秒）。

### 报错

所有错误都以 `SaveslotError` 抛出或拒绝。`code` 是服务的错误码（`unauthenticated`、`insufficient_scope`、`validation_failed`、`not_in_this_version`……），或 SDK 自己的：

| 错误码 | |
|---|---|
| `invalid_config` | builder 设置有误 |
| `invalid_schema` | `defineSchema` 声明了用不了的东西 |
| `schema_mismatch` | slot 缺少声明的必填字段（`init` 不会加），或表的来源键与声明的不同 |
| `schema_pending` | 建 slot 要等用户确认；或者写的表正等着一份给它加东西的草稿 |
| `not_built` | `build()` 之前调用了 `ConnectorClient.with()` |
| `already_built` | 第二次 `build()`；要换设置先调用 `ConnectorClient.reset()` |
| `not_initialized` | `init` 还没成功 |
| `unknown_table` | 记录指向没有声明的表 |
| `invalid_argument` | 没有 `status` 时：SDK 发不出去的 `task`、`key`、头的值或记录（`NaN`、无穷大、BigInt、循环引用；缺了键字段或键字段为空；只有键字段；两条记录来源键相同）；什么都没发送。有 `status` 时，是服务拒绝了请求 |
| `key_reused` | `write` 用了一个已经配别的记录用过的 `key`；`written` 说明此前这次调用已经生效了什么 |
| `unreachable`、`bad_reply` | 没有应答，或应答不是服务的格式 |

## 当前限制

当前服务的限制（07-scope-v1），也就是这个版本 SDK 的限制：

- **没有别名**（P2），表和字段都没有。
- **已有的 slot 只会变大**：能给它加表和可选字段（见 [`init()`](#init)），里面已有的东西不改也不删。
- 建 slot 需要带 `saveslot.schema`、并且没有限定 slot 范围（`--slots`）的凭证。
- **只在 Node.js 上测过**。iOS、Android 与 Flutter 的 SDK 在另一个仓库；这一个还没有在 React Native 里跑过。
