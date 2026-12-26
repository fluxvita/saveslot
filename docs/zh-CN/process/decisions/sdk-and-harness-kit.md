# 决定：TypeScript SDK、Harness Kit 与 B2B2C 多租户接入路线（`#998`）

> 待审。改动面（设计定稿，按第 9 节分批落地于 1.1.0）：
> - **不改内核不变量（K1–K14）、不改事件格式、不改租户存储格式**：新增外层工作区包 `@fluxvita/saveslot-sdk`（[`02-architecture.md`](../../spec/02-architecture.md) §11 已预留 `sdk` 包位），严格遵守既有单向包依赖规则（`pnpm deps` 守卫）。
> - **清晰两层拆分**：**SDK 核心层**（传输与强类型契约门面，统一 `embedded` / `local` / `remote` 三种显式连接模式）+ **Harness Kit 中间件层**（`@fluxvita/saveslot-sdk/harness` 及零强依赖薄框架适配器，补齐纯外接 MCP 的四项结构性短板）。
> - **B2B2C 多租户开发者托管两阶段路线**：严格守住 [`whole-tenant-deletion-and-operator-interface.md`](whole-tenant-deletion-and-operator-interface.md)「不设服务身份」红线；**阶段 1（1.1.0）** 复用现有外部登录（`jwt-bearer`）+ 运维接口（`#54`）提供 `createPlatformClient`；**阶段 2（远期云平台）** 预留 `Account → Personal + Organization → App` 隔离层级、`app` 命名空间与双租户接入模式（App 静默托管租户 ↔ OAuth 直连个人租户共用同一 `SaveslotClient` 接口），承接多开发者共享控制面与按 App 细粒度运维凭证。
> - **讲解**：新增开发者 SDK / Harness 接入指南（两版同步）。

要定的（#998）：MCP 让任何外部宿主都能低门槛接入 saveslot，但外接协议存在四处天然上限——模型开局被动盲查、代码层拿不到或不转发宿主会话/并发任务标识、工具参数无法传输二进制附件、以及无法在后台常驻订阅多 Agent 动态。对于用自己的代码编写 Agent 循环（Harness）的开发者——无论是做本机桌面/CLI 应用，还是做面向成千上万终端用户的云端 AI 产品（B2B2C）——saveslot 需要一套原生 TypeScript 包，把契约能力与 Agent 循环增益无缝内嵌进去，同时不破坏内核的单一事实来源、权限隔离与用户数据主权。

结论：

1. **严格拆清「SDK（底座门面）」与「Harness Kit（Agent 循环套件）」两层**：
   - **SDK（`@fluxvita/saveslot-sdk`）**：纯程序级客户端与存储门面，任何 TypeScript 程序（Web 后端、脚本、桌面 App、Agent Harness）都能用；
   - **Harness Kit（`@fluxvita/saveslot-sdk/harness`）**：搭在 SDK 之上的 Agent 运行时中间件，专门服务 LLM 对话循环（上下文预装配、会话与任务透传、原生工具集与紧凑渲染、旁路多模态证据管线、结构化待确认 UI 适配）。
2. **三种连接模式显式分流，绝不隐式静默回退**：`embedded`（进程内 PGlite，子路径按需导入避免远程端打进 WASM）、`local`（连本机 `saveslot start` unix socket，多进程共享同一本机 home）、`remote`（连自部署或云端 HTTPS 服务）。三者对外暴露完全一致的强类型契约操作接口。
3. **Harness Kit 绝不绕过内核，绝不在内部暗调 LLM**：所有读/写都经同一套契约规则与权限检查；上下文预装配复用元数据读路径（`#74` 的 `session-index` 与 [`activity.md`](activity.md)），零 `read_log` 写入、零 `read_first` 兜底污染。
4. **B2B2C 严守「不设服务身份」，分阶段演进并兼容双租户模式**：绝不提供一把超级 API Key 直接读写所有用户明文；**阶段 1（1.1.0）** 用 `createPlatformClient` 封装现有 `jwt-bearer` 外部身份换票 + 按 Agent 角色签发受限连接令牌 + 运维接口（`#54` / `#55`）；**阶段 2（远期云平台）** 将团队管理边界（`Organization`）与环境隔离边界（`App`）分离，在配置与路由层预留 `app` 命名空间与按 App 细粒度运维凭证，同时保证 App 静默托管租户与 OAuth 直连用户个人租户共用同一 `SaveslotClient` + Harness Kit 业务代码。
5. **核心零框架依赖 + 薄适配器**：核心包只依赖标准 Fetch 与内部契约类型，提供框架无关的 JSON Schema 工具集；首批提供 Vercel AI SDK 与 Claude / OpenAI Agent SDK 的薄适配层。

---

## 1. 为什么拆成 SDK 与 Harness Kit 两层，以及相较于 MCP 的优势

### 1.1 SDK vs Harness Kit：一层管「连库读写」，一层管「带模型干活」

| 维度 | SDK 核心层（`@fluxvita/saveslot-sdk`） | Harness Kit（`@fluxvita/saveslot-sdk/harness`） |
|---|---|---|
| **定位类比** | 数据库驱动 + 强类型客户端（类似 Postgres/Supabase Client） | Agent 运行时中间件套件（接在开发者自己的 LLM 循环里） |
| **给谁用** | 任何 TypeScript 代码：后端服务、数据看板、桌面 App、自动化脚本、以及 Harness Kit 自身 | 自己写 Agent 循环的开发者（基于 Vercel AI SDK、Claude/OpenAI Agent SDK、Pi、LangGraph 或自研 Loop） |
| **核心能力** | 统一 `embedded` / `local` / `remote` 连接；全部契约操作的类型化调用；`activity.subscribe` 游标与长轮询封装；文件上传/下载（`#53`）；B2B2C `createPlatformClient` | ① 回合前静默上下文预装配（`beforeTurn`）；② 自动透传 `session` / `task`；③ 原生框架工具定义与紧凑文本渲染；④ 原始用户消息与附件旁路取证管线；⑤ 待确认/冲突回执转原生交互 UI |
| **碰不碰 LLM 概念** | **完全不碰**（没有 prompt、没有 tool schema、没有 token 预算） | **专门面向 LLM 循环**（懂不可信边界、token 预算、工具描述与回执展示） |

### 1.2 内置 SDK + Harness Kit 相较于外接 MCP 的五项结构性优势

外接 MCP 解决的是「任何第三方宿主免改代码就能连上 saveslot」；但当开发者拥有自己的 Agent Harness 代码时，内置 SDK + Harness Kit 在 5 个维度上能做到 MCP 协议本身做不到的事：

1. **零延迟上下文预装配（省步数、省 token）**：外接 MCP 里模型必须自己先花 1–2 轮工具调用去查目录和动态；Harness Kit 在代码层借 `activity` 维护轻量内存缓存，发 LLM 请求前直接把 ≤ 500 tokens 的纯索引拼进上下文，模型第一回合就掌握全局。
2. **代码层确定性透传 `session` 与 `task`（防模型瞎编）**：外接 MCP 里模型看不到也不能填 `session_id`；Harness Kit 在传输层把 Harness 自己的会话 ID、父会话 ID 与子 Agent 并发 `task` 自动附带在每次调用上，精准记录血缘且多子 Agent 并发不互相撞 `read_first`。
3. **无失真取证与旁路多模态上传**：外接 MCP 里证据文本要靠模型自己转述进工具参数（易漏字、走样），图片/PDF 更无法以 base64 塞进参数；Harness Kit 直接取宿主收到的原始用户消息原文拼 `user_message`，本地/网页附件直接走 `POST /v1/uploads`（`#53`）拿 `fl_…` 句柄，零 base64 污染上下文。
4. **原生交互体验（不靠纯文本让用户切终端）**：遇到高影响写入待确认（`pending`）或冲突（`disputed`），外接 MCP 只能吐一段文字提醒用户去命令行或开网页；Harness Kit 把结构化回执直接交给 Harness 渲染原生「确认 / 忽略 / 选择版本」卡片，用户点一下即可带精确 `item_ver` 调 `resolve`。
5. **零配置嵌入与 B2B2C 静默多租户**：外接 MCP 要用户自己装服务、配 OAuth；SDK 允许桌面/本地 App 用 `embedded` 零守护进程内嵌，允许云端 AI 产品用 B2B2C 为上万终端用户静默开户、按 Agent 隔离权限，同时把隐私删除与导出带走的主权完整留给终端用户。

---

## 2. 包结构、依赖方向与三种显式连接模式

对照 [`02-architecture.md`](../../spec/02-architecture.md) §11 的包依赖图，新增工作区包 `@fluxvita/saveslot-sdk`（与入口包 `@fluxvita/saveslot` 同属外层，**内核、服务层、`server`、`daemon` 绝不反向依赖它**）：

### 2.1 子路径导出（避免远程端打包进 PGlite WASM）

| 导入路径 | 内容 | 运行时依赖 | 适用环境 |
|---|---|---|---|
| `@fluxvita/saveslot-sdk` | `createLocalClient`、`createRemoteClient`、`createPlatformClient`、契约类型与错误类、`activity.subscribe` | `client`、`contract`（纯 Fetch，无 WASM） | Node.js、云端 Serverless / Edge、后端服务 |
| `@fluxvita/saveslot-sdk/embedded` | `createEmbeddedClient`（进程内 `service` + `store-pglite` + 文件 `AnchorStore`） | `service`、`store-pglite`（可选 peer / 子路径按需加载） | 桌面端（Electron / Tauri）、本地 CLI Harness、集成测试 |
| `@fluxvita/saveslot-sdk/harness` | `createHarnessKit`、`HarnessSession`、`beforeTurn`、标准 JSON Schema 工具集、紧凑渲染器与不可信边界包装、证据/附件管线、回执适配 | 仅依赖核心层 + 复用既有文本渲染逻辑 | 任何 TypeScript Agent 循环 |
| `@fluxvita/saveslot-sdk/adapters/*` | 薄框架适配层（首批 `ai-sdk`、`agent-sdk`），仅把标准工具集转为对应框架签名 | 对应框架为 `optional` peerDependency | 使用 Vercel AI SDK / Claude & OpenAI Agent SDK 的项目 |

### 2.2 三种连接模式严格显式区分（绝不静默回退）

| 模式 | 构造函数 | 底层传输 | 进程与锁边界 |
|---|---|---|---|
| **嵌入（`embedded`）** | `createEmbeddedClient({ dataDir, anchorPath?, blobDir?, actor? })` | 进程内直调 `service` + PGlite | 严格遵守 PGlite 单写者目录锁（[`02-architecture.md`](../../spec/02-architecture.md) §7）；若本机 `saveslot start` 正占着同一 `dataDir`，立刻报 `store_locked`，**绝不绕锁** |
| **本机服务（`local`）** | `createLocalClient({ socketPath?, token, profile? })` | 经 `client` 走本机 unix socket（`~/.saveslot/run/saveslot.sock`） | 多进程（例如桌面 Harness + Claude Code + CLI）共享同一本机数据目录的标准方式 |
| **远程服务（`remote`）** | `createRemoteClient({ baseUrl, auth, app? })` | 经 `client` 走 HTTPS `/v1/*` | 自部署或官方云；`auth` 支持静态连接令牌、OAuth 刷新回调或 B2B2C 换票器 |

- **为什么绝不做「连不上本机 daemon 就自动回落成 `embedded`」**：一旦 daemon 临时未启动，隐式回落会让应用意外独占目录锁（导致随后 `saveslot start` 失败）或悄悄新建第二份孤立数据目录。模式必须由开发者显式声明。
- **契约一致性保证**：同一套契约操作测试在 `embedded`、`local`、`remote` 三种模式下必须逐项通过；`embedded` 模式下同样经过 `service` 的可见范围校验、幂等键与审计，不走内核后门。

---

## 3. 核心 SDK 能力边界

```ts
interface SaveslotClient {
  // 全部 04-contract 读写与管理操作（与 HTTP / client 强类型一一对应）
  catalog: { list(...); schema(...); table(...) };
  query(...);
  sql(...);
  write(...);
  history(...);
  sources: { list(...); get(...); attach(...); upload(...); download(...) }; // upload/download/attach 随 #53 落地启用
  pending: { list(...); get(...); resolve(...) };
  schemaDraft(...);
  deletion: { preview(...); confirm(...) };
  activity: {
    feed(...);
    tables(...);
    /** 封装 {seq, restore_count} 断点、wait_ms 长轮询、退避重连与 handle_expired(restored) 重基线回调 */
    subscribe(opts: ActivitySubscribeOptions): AsyncIterable<ActivityBatch> & { close(): void };
  };
  close(): Promise<void>;
}
```

- **`activity.subscribe` 关键约束**：
  - 始终持久化/回传 `{seq, restore_count}`，遇 `410 handle_expired`（`restored`）绝不静默续跑，而是通过显式 `onRestored(current)` 回调（或 yield 专门的 `restored` 事件）触发调用方重建基线；
  - 遇 `429 rate_limited`（`busy`）按响应 `Retry-After` 退避，遵守单主体/单租户长轮询并发上限（[`activity.md`](activity.md) 第 4 节）。

---

## 4. Harness Kit 设计（四个内置中间件）

1. **`HarnessSession`（会话与任务绑定）**：
   - `const session = harness.forSession({ host: "my-app", id: sessionId, parent: parentId, task: subagentTask })`
   - 经该 `session` 发出的全部读、写与工具执行调用，在传输层自动附带 `session`（HTTP `X-Session-*` 或嵌入式上下文）与 `task`；模型既看不到也改不了这些字段，完全遵守 [`harness-session-provenance.md`](harness-session-provenance.md) 第 2、4 节。
2. **`beforeTurn()`（回合前上下文装配）**：
   - 基于 `session-index`（`#74` 的表面层只读索引端点 `GET /v1/hooks/session-index`）与内存缓存（由可选后台 `activity.subscribe` 实时失效，或按 `mode: "tables"` 轻量复核）组装 ≤ 500 tokens 的纯状态索引块（含不可信边界标记），**零 `read_log` 写入、零 `last_read` 兜底污染**；
   - 无可见 slot 或预算设为 0 时返回 `null`，调用方按需注入 system / developer 上下文。
3. **证据与多模态旁路管线（`evidence`）**：
   - `evidence.fromUserMessage(rawText, { statedAt? })`：直接拿宿主收到的原始用户文本生成 `user_message` 证据段，避免模型转述失真；
   - `evidence.uploadFile(streamOrBuffer, { name?, excerpt?, locator? })`（随 `#53` 启用）：直接走 `POST /v1/uploads` 落暂存并拿回 `fl_…` 句柄与服务端元数据，再拼成 `kind: "file"` 证据段交给 `write`，**二进制字节零触碰 LLM 上下文**。
4. **原生工具集与回执适配（`tools` & `receipts`）**：
   - `session.tools()` 返回一组与 MCP 工具语义、文本紧凑渲染与不可信边界完全对齐的标准工具定义（直接调 `SaveslotClient`，不经 stdio/HTTP MCP 编解码开销）；
   - `receipts.extractPendingActions(writeResult)` 把 `pending`（高影响待确认、冲突候选、schema 草稿）与 `premise_changed` 转为结构化 UI 视图模型（含绑定的 `item_ver`），让 Harness 自己画原生确认按钮并调 `resolve`。

---

## 5. B2B2C 多租户开发者托管路线（阶段 1 → 阶段 2）

### 5.1 共同红线（两阶段均不可破）

参照 [`whole-tenant-deletion-and-operator-interface.md`](whole-tenant-deletion-and-operator-interface.md)「不设服务身份」：
- **不设能直接读写所有租户业务数据的超级 API Key**；每一条进入租户事件日志的操作，其 `actor` 必须是该终端用户的用户主体（`u_…`）或为该用户签发的受限连接实例（`ci_…`）；
- **LLM Agent 循环绝不持有全权用户会话**：开发者后端只用用户会话完成初始化、签发受限连接实例与响应终端用户本人发起的导出/删除/审计请求；交给 LLM 跑工具循环的始终是**按角色收窄 `scope` 与 `slots` 的连接实例令牌**；
- **终端用户数据主权完整保留**：每个终端用户对应独立隔离的租户，可导出全部历史、可查读取审计、可逐条隐私删除，也可在开发者 App 注销账号时走整租户删除（`#54`）。

### 5.2 阶段 1（1.1.0）：单开发者外部登录 / 独立部署模式

不改动控制面多应用结构，直接复用 saveslot 现有的 **外部身份提供者（`jwt-bearer`）+ 运维接口（`#54`）**：

```ts
const platform = createPlatformClient({
  baseUrl: "https://saveslot.my-app.internal",
  /** 仅限开发者服务端持有：签发给外部登录与运维接口的签名器（不放进浏览器或客户端） */
  signAssertion: (claims) => signJwt(claims, privateKey),
  /** 阶段 2 预留命名空间：阶段 1 单部署留空 */
  app: undefined,
});

// 1. 按终端用户 ID 获取用户会话客户端（首次自动懒建租户，用于建默认 slot / 导出 / 审计）
const userClient = await platform.forUser(endUserId);

// 2. 为该用户的某个 Agent 角色签发/复用受限连接客户端（给 LLM Harness Loop 使用）
const coachClient = await platform.forConnection(endUserId, {
  name: "health-coach",
  scopes: ["saveslot.read", "saveslot.write"],
  slots: ["health"],
});

// 3. 账号生命周期运维（封装 #54 运维接口与 #55 配额，自动生成随机幂等键）
await platform.operator.disableUser(endUserId);
await platform.operator.deleteTenant(endUserId, { graceDays: 7 });
```

- **安全边界**：`createPlatformClient` 严格仅运行在开发者后端（模块入口明确标 `server-only`）；终端用户的浏览器/手机端只与开发者后端通信（或只拿开发者后端代发的短效、单用户受限令牌），绝不接触平台签名密钥。

### 5.3 阶段 2（远期云平台规划）：`Organization / App` 分层、细粒度运维凭证与审计分离

当多开发者共享云平台需要在一个集群里同时托管众多独立 B2B2C 开发者应用时，沿阶段 1 预留的 `app` 边界平滑扩展（**不破坏既有 SDK 调用签名**）：

1. **三层隔离模型（`Account` → `Personal` + `Organization` → `App` → `Tenant`）**：
   - 将**团队与配额管理边界（`Organization`）**与**运行环境与密钥隔离边界（`App`，如 `staging` / `prod`）**拆成两层，避免单团队部署测试与生产环境时共享用户池或密钥；
   - 同一个平台人类账号（`Account`）默认拥有 1 个 `Personal` 个人空间（对应自己的 1 个个人 saveslot 租户），同时可作为成员（`Owner` / `Admin` / `Operator` / `Billing`）归属 0 到多个 `Organization`；
   - 每个 `App` 归属唯一一个 `Organization`，拥有独立的外部身份提供者公钥（JWKS）、独立的终端用户命名空间 `(app_id, external_user_id) -> tenant_id` 与独立的默认模板/限流配置；
   - SDK 调用侧保持极简，只需在 `createPlatformClient({ baseUrl, app: "app_…", ... })` 传入 `app`，控制面据此完成 `app_id` 路由与 JWT `iss` / `aud` 校验。
2. **三类凭证严格分离（无通吃全组织的万能密钥）**：
   - **人类会话 + Org RBAC**：仅用于控制台操作、成员与组织级配置管理；
   - **每 `App` 独立非对称验签公钥（JWKS）**：开发者自行保管私钥，服务端仅存公钥校验 `jwt-bearer` 身份声明；
   - **每 `App` 细粒度运维凭证（Scoped Operator Credential）**：严格绑定到单个 `App` 且按运维动作授权（如 `tenant:disable`、`tenant:delete`、`quota:write`、`usage:read`），既不能越界访问同组织下其他 `App`，也绝不能读写任何终端用户租户的业务明文。
3. **控制面运维审计与租户数据面分离**：
   - 团队内部的运维动作（轮换 JWKS、调整配额、发起整租户删除 `#54`）记入独立的 **Org / App 平台审计日志**，控制面运维通知（如租户删除完成、配额告警）与数据面 `activity` 彻底分开；
   - 面向 2B 团队的控制台视图与运维 API 只提供租户级状态、用量计量（`#55`）与生命周期操作，**不提供翻看终端用户明文业务表的入口**，保住隐私与合规边界。

### 5.4 双租户模式统一接口（App 静默托管 ↔ OAuth 直连个人租户）

由于 SDK 核心与 Harness Kit 全部面向抽象的 `SaveslotClient` 接口，B2B2C 应用可以在**不改业务与 Harness Kit 代码**的前提下同时兼容两种终端用户租户形态：

| 接入模式 | 适用场景 | 租户归属 | `SaveslotClient` 来源 |
|---|---|---|---|
| **模式 1：App 静默托管租户** | 尚未拥有个人 saveslot 账号的终端用户，打开应用即用 | `(app_id, external_user_id)` 隔离租户（仍保留个人导出与 `#54` 注销权） | `platform.forConnection(endUserId, { scopes, slots })` |
| **模式 2：OAuth 直连个人租户** | 已有个人 saveslot 账号、希望该应用与自己其他 Agent 共享指定 slot 的用户 | 用户的个人 saveslot 租户（经标准 OAuth 授权收窄到指定 slot 与 scope） | `createRemoteClient({ baseUrl, auth: userOAuthTokenProvider })` |

两种模式产出完全一致的 `SaveslotClient`，开发者上层的 `HarnessSession`、`beforeTurn`、工具集、证据管线与回执 UI 零改动复用。

---

## 6. 不在这份决定里

- 非 JavaScript/TypeScript 语言（Python / Go / Rust）的原生内核嵌入绑定：非 JS 宿主继续通过 HTTP / unix socket 连接本地 `saveslot start` 或远程服务（[`08-open-questions.md`](../../spec/08-open-questions.md)）。
- 阶段 2 的多开发者控制面表结构、计费结算引擎与 2B 开发者控制台前端实现（仅在本决定中定清抽象边界与路线）。
- 在 SDK 内部内置任何 LLM 调用、Prompt 路由或自动记忆抽取引擎。
- 修改内核不变量（K1–K14）、事件格式或租户存储格式。

---

## 7. 怎么验

- **包依赖规则**：`pnpm deps`（dependency-cruiser）通过；验证只导入 `@fluxvita/saveslot-sdk`（不导入 `/embedded`）时产物中不含 PGlite / WASM 依赖。
- **三模式契约等价**：同一套核心契约测试（建 slot、写入、冲突、解决、查询、`history`、`activity`、隐私删除）在 `embedded`、`local`、`remote` 三种模式下逐项通过。
- **锁与进程边界**：`saveslot start` 运行时对同一 `dataDir` 调用 `createEmbeddedClient` 立即报 `store_locked`（绝不静默新建目录或绕锁）。
- **Harness Kit 增益与隔离**：
  - `beforeTurn()` 不产生 `read_log` 记录、不更新 `last_read`（紧接不带 `ver` 的写入仍按 `read_first` 判定）、不可信名称带边界标记、输出 ≤ 500 tokens；
  - `HarnessSession` 透传的 `session` 与 `task` 准确落入事件与 `read_log`，且不出现在 `session.tools()` 暴露给模型的 schema 参数中；同一用户两个并发子 Agent 使用不同 `task` 时互不误触对方的版本兜底；
  - `activity.subscribe` 覆盖正常增量、长轮询唤醒、`429` 按 `Retry-After` 退避，以及备份恢复后收到 `410 handle_expired`（`restored`）触发 `onRestored` 回调。
- **B2B2C 阶段 1 安全边界**：`createPlatformClient` 用 `forConnection` 签发的受限连接客户端无法越权读写范围外 slot，也无法调用导出、删整个 slot 或改策略；调用 `operator.deleteTenant` 自动附带随机幂等键，重复调用幂等返回同一删除编号。
- **对比示例**：仓库提供一个可运行的参考对比示例，在同一多轮「修改 + 冲突确认 + 附件取证」场景下对照纯 MCP 接入与 SDK + Harness Kit 内置接入的调用步数与体验。

---

## 8. 它改了哪些已有的规定

- **[`02-architecture.md`](../../spec/02-architecture.md) §11**：将 `sdk`（后续）行定稿为 `@fluxvita/saveslot-sdk` 及其子路径导出与依赖规则（`client`、`contract`，`/embedded` 可选依赖 `service`、`store-pglite`）。
- **[`07-scope-v1.md`](../../spec/07-scope-v1.md)**：记录 SDK 与 Harness Kit 归入 1.1.0（1.0.0 之后），B2B2C 阶段 2（多开发者云控制面与 2B 控制台）归入后续云平台路线。
- **讲解**（`docs/zh-CN/guide/` 与 `docs/guide/`）：新增 SDK / Harness Kit 接入与 B2B2C 阶段 1 架构指南。

---

## 9. 分步交付

1. **PR 1（本决定稿）**：评审定稿后同步更新两版规格（`02-architecture.md` §11、`07-scope-v1.md`）与讲解。
2. **PR 2（核心 SDK 三模式底座）**：落地 `@fluxvita/saveslot-sdk`（`local` / `remote` / `activity.subscribe`）与 `@fluxvita/saveslot-sdk/embedded`（进程内 `service` + PGlite）及三模式一致契约测试。
3. **PR 3（Harness Kit + 薄框架适配器）**：落地 `@fluxvita/saveslot-sdk/harness`（`HarnessSession`、`beforeTurn`、证据/附件管线、标准工具集与回执适配）、Vercel AI SDK 与 Claude/OpenAI Agent SDK 薄适配器，以及 MCP vs Harness Kit 可运行对比示例。
4. **PR 4（B2B2C 阶段 1 平台客户端）**：落地 `createPlatformClient`（`jwt-bearer` 换票、按角色签发受限连接、`#54` 运维接口封装与 `#55` 配额查询），并保留 `app` 命名空间供阶段 2 扩展。
