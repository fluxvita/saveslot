# 决定：宿主生命周期 Hook 接入面（`#74`）

> 待审。改动面（设计定稿，按第 9 节分批落地于 0.7.0）：
> - **不改内核不变量（K1–K14）、不改事件格式、不改租户存储格式、不改 `04-contract` 契约操作**：Hook 属于外化面增强能力（[`05-surfaces.md`](../../spec/05-surfaces.md)），无 Hook 时纯 MCP 依然完整可用。
> - **表面层只读索引端点**：在 [`05-surfaces.md`](../../spec/05-surfaces.md) §15 新增表面层专用只读端点 `GET /v1/hooks/session-index`（仅返回元数据摘要，不返回行值、`ver`、`sv`、`item_ver` 或源数据原文；遵循 [`activity.md`](activity.md) 确立的 K10 元数据读豁免，不写 `read_log`、不污染 `last_read` 兜底）。
> - **命令行执行入口**：新增 `saveslot hook session-start --host <host>` 与 `saveslot hook uninstall <host>`，在 `saveslot connect <host>` 与 `saveslot setup` 新增 `--with-hooks` 选项；**不向 MCP 默认 `tools/list` 添加 `hook_*` 工具**（保护 [`05-surfaces.md`](../../spec/05-surfaces.md) §9 的工具列表 token 预算并避免 `SessionStart` MCP 握手竞态）。
> - **宿主配置写入边界**：在 [`06-cli.md`](../../spec/06-cli.md) §2「不改宿主的配置文件」下明确增补 Hook 配置的受控例外（优先使用宿主独立插件目录；需改合并文件时严格走「显式 opt-in + 逐字展示 + 一次同意 + 原子修改仅动 saveslot 条目 + 对称卸载」四重护栏）。
> - **讲解**：更新接入章节，说明 `--with-hooks` 的工作方式、权限隔离与无 Hook 退路（两版同步）。

要定的（#74）：纯 MCP 接入是**被动**的——模型开新会话时往往不知道库里有哪些 slot、上次之后别的 Agent 改过什么、有没有待处理事项，也不知道该何时去读；上下文压缩后同样容易失去对 saveslot 状态的感知。Claude Code、Codex 等主流本地编码/Agent 宿主均已提供结构高度趋同的生命周期 Hook 机制。本决定在守住「最差宿主仅靠 MCP 工具描述也能完整工作」底线的前提下，定清宿主 Hook 面的首期范围、执行入口、权限与兜底隔离、安装与卸载边界，以及与 [`harness-session-provenance.md`](harness-session-provenance.md) 和 [`activity.md`](activity.md) 的衔接。

结论：

1. **首期（Slice 1）只做只读 `SessionStart`（含压缩后重注入）+ 安装/卸载，不做自动写回**：不阻塞 `PreCompact`、不抓取或解析宿主私密对话记录（transcript）、不在后台暗调模型写回。`Stop` / `PreCompact` 的非阻塞写回提示留待 `SessionStart` 上线后经 eval 证实「漏写」仍是高频痛点再评估（Slice 2）。
2. **以 `command` Hook（`saveslot hook session-start --host <host>`）为统一入口，绝不往 MCP `tools/list` 塞 `hook_*` 工具**：避免挤占 6,570 token 工具列表硬上限、避免模型误调、规避 `SessionStart` 时 MCP 握手尚未完成的时序竞态，且同时兼容本机 unix socket 与云端 HTTPS profile。
3. **新增表面层只读端点 `GET /v1/hooks/session-index`，严守两条隔离底线**：① Hook 必须凭**该宿主自身受限作用域的连接实例令牌**运行（绝不静默回落到全权用户会话），范围外 slot 绝不泄漏；② 只读元数据（slot 名、增量表概况、未决事项数、来自 `activity` 的跨 Agent 变更摘要），**不写 `read_log`、绝不登记 `sv`/`ver`/`item_ver` 兜底**，确保不绕过 `read_first`。
4. **零税负默认与严格安全边界**：输出纯客观状态索引（≤ 600 tokens，零行值、无指令文案），涉及不可信文本（如其他连接实例名）必须套 [`05-surfaces.md`](../../spec/05-surfaces.md) §5 不可信边界；无可见 slot、非压缩且无变更、或服务超时（3 s 上限）时静默输出空、退出码 0，绝不拖慢或打断宿主启动。
5. **安装守住 `06-cli.md` §2 护栏，命令串稳定不变**：优先使用宿主独立插件目录；需合并写入宿主 Hook 文件时遵循与指令文件相同的四重受控护栏并提供对称卸载；写进宿主配置的命令串不含版本号或动态路径，避免升级 saveslot 反复触发 Codex `/hooks` 内容哈希重审。
6. **不伪造或猜桥 `session_id`**：Hook 自身从 stdin 读取 `session_id` 用于每会话注入上限与自身记录，但**绝不**通过全局临时文件或猜父进程 PID 把 `session_id` 偷渡给宿主独立的 `saveslot mcp` 客户端（并发多终端必串话）；100% 精准会话透传留给原生支持 `_meta["ai.saveslot/session"]` 的宿主与 SDK / Harness Kit（`#998`）。

---

## 1. 现在的状况与必须避开的四个坑

- **定位与规格现状**：[`01-positioning.md`](../../spec/01-positioning.md)「分层与接入面」、[`05-surfaces.md`](../../spec/05-surfaces.md) §10（「宿主插件 / hook」行）与 [`07-scope-v1.md`](../../spec/07-scope-v1.md) §3.7 已将宿主 Hook 列为可选增强面；[`05-surfaces.md`](../../spec/05-surfaces.md) §9 对默认 MCP 工具列表设了硬上限（6,570 / 6,870 / 7,700 tokens）；[`06-cli.md`](../../spec/06-cli.md) §1 规定接入流程「最多一次选择加一次同意」，§2 规定不随意改写宿主共享配置文件。
- **已有可复用底座**：
  - 0.6.0 已落地统一只读操作 `activity`（[`activity.md`](activity.md)）与增量维护的表概况（`#868`），使「哪些表变过、粗略规模多大」可在常数或头事件索引代价下返回，且 `activity` 豁免 `read_log`。
  - [`harness-session-provenance.md`](harness-session-provenance.md) 已定义 `CommonParams.session` 与传输层 `_meta` / 请求头 / CLI 选项，并把「成品宿主里 Hook 与 MCP 客户端如何衔接」留给本决定回答。
- **对比 `#74` 初版提案必须避开的四个工程坑**：
  1. **不能首选 `mcp_tool` 暴露 `hook_*` 工具**：放进 `tools/list` 会直接吃掉工具列表 token 预算并被模型看到/误调；在 Claude Code 中 `SessionStart` 阶段外部 MCP 往往尚未完成初始化，容易撞竞态。
  2. **不能让 Hook 凭用户会话跑或直接调 `catalog` / `pending`**：凭用户会话会把范围外 slot 泄露给受限宿主；直接调 `catalog` / `pending` 会写 `read_log` 并登记 `last_read.sv` / `item_ver`，让模型还没看过 schema 或事项就被悄悄兜底过了 `read_first`。
  3. **不能依赖 `PreCompact` 注入 `additionalContext` 或阻塞压缩**：主流宿主里 `PreCompact` 既不能阻塞也不稳定支持直接回注上下文；真正稳定的是压缩完成后的 `SessionStart`（`source: "compact"`）。
  4. **不能靠全局文件把 `session_id` 硬桥给 `saveslot mcp`**：同一台机器同时开两个终端窗口时，全局状态文件必然串话，把会话 A 的写入归到会话 B。

---

## 2. 范围切分与生命周期事件

### 2.1 首期（Slice 1）：只做只读 `SessionStart`

| 事件（触发来源 `source`） | 做什么 | 体积上限 | 何时输出空 | 能否阻塞 |
|---|---|---|---|---|
| `SessionStart`（`startup` / `resume` / `fork`） | 调 `GET /v1/hooks/session-index`（带本地游标 `after` 与 `exclude_actor`），注入纯状态索引与自上次会话以来其他主体的变更摘要，并推进本地游标 | ≤ 600 tokens | 无可见 slot；本会话已达注入上限；距上次注入无任何新变更且无未决事项；服务不可达或超时（3 s） | 否（任何错误均退出码 0、stdout 为空） |
| `SessionStart`（`compact`） | 压缩完成后重新注入紧凑状态索引（可见 slot、未决事项数、当前 `head_seq` 与压缩前后的跨 Agent 变更），帮模型在压缩后迅速恢复对 saveslot 数据的感知 | ≤ 600 tokens | 无可见 slot；服务不可达或超时（3 s） | 否 |

### 2.2 留给后续（Slice 2，经 eval 验证再决定）

- `PreCompact` / `Stop`（异步非阻塞提醒，绝不阻塞压缩或强插额外模型回合）：只有在 Slice 1 上线后，通过多轮对话 eval 证明「模型在拥有 `SessionStart` 索引与指令小节后依然高频漏写」时再设计。
- **明确永远不做**：拦截模型自身 saveslot 工具调用的 `PreToolUse`（噪音且制造第二套策略层）；解析宿主私有对话 transcript；在 Hook 里暗中调用外部 LLM 抽取事实。

---

## 3. 表面层端点与 CLI 协议

### 3.1 表面层专用只读端点 `GET /v1/hooks/session-index`（[`05-surfaces.md`](../../spec/05-surfaces.md) §15）

它不是 `04-contract` 的新契约操作，而是服务于 Hook（及未来 SDK `beforeTurn`）的表面层聚合只读端点（同 §15 的其他 HTTP 专用端点），一次往返返回全部索引信息：

- **认证与权限**：所需 scope `saveslot.read`；严格按当前认证主体（连接实例）的 `slots` 可见范围过滤；对冻结或已删 slot 一律不可见（同 [`activity.md`](activity.md) 规则）。
- **查询参数**：
  - `after?: "<seq>:<restore_count>"`（可选，来自本地游标文件）；
  - `exclude_actor?: PrincipalId`（可选，用于排除该宿主自身连接实例产生的变更，只突出其他 Agent 或用户的写入）；
  - `limit?: number`（最近活动摘要条数，默认 5，上限 10）。
- **返回结构（仅元数据，零行值、零 `ver`、零 `sv`、零 `item_ver`、零源数据原文）**：

```ts
interface HookSessionIndexResult {
  restore_count: number;
  head_seq: Seq;                                  // 限定范围凭证仅给可见末端，遵循 activity.md 零侧信道规则
  slots: Array<{
    slot: SlotName;                               // 受限 ASCII 标识，不在不可信边界内
    tables: number;                               // 该 slot 表数量
    row_bucket: "empty" | "small" | "medium" | "large" | "beyond_tested"; // 粗粒度档位，取自增量表概况 #868
    pending_count: number;                        // 该 slot 未决事项总数（不含 item_ver 与事项原文）
    last_op_at?: Instant;                         // 该 slot 最近一次写入/变更时刻
  }>;
  changes_since_after?: {
    changed_tables: Array<{ slot: SlotName; table: TableName; last_op: Seq; last_at: Instant }>;
    recent_entries: Array<{                       // 复用 activity mode: "feed" 语义与字段边界
      op: Seq;
      at: Instant;
      kind: string;
      slot?: SlotName;
      actor: { id: PrincipalId; kind: "user" | "connection" | "system"; name?: UntrustedText };
      tables?: TableName[];
      item_count?: number;
    }>;
  };
}
```

- **K10 与 `read_first` 不污染**：该端点不返回任何行/实体值、不返回 `ver` / `sv` / `item_ver`、不返回源数据原文，严格归入 [`activity.md`](activity.md) 第 5 节确立的 K10 元数据读豁免——**不写 `read_log`、不更新 `last_read`**（只与 `activity` 一样更新 `(c)` 类每主体一行的 `activity_last_seen` 轻量痕迹，让用户在 `saveslot connection list` 能看到该 Hook 最近运行过）。
- **游标失效处理**：`after` 的 `restore_count` 不符时照 [`activity.md`](activity.md) 返回 `410 handle_expired`（`reason: "restored"`，带 `current`）；CLI 收到后重置本地游标并用 `current` 重拉一次基线索引。

### 3.2 通用 stdin/stdout 契约与 `saveslot hook` 命令

统一命令入口：

```text
saveslot hook session-start --host <host> [--profile <name>]
```

- **stdin 输入（JSON，兼容 Claude Code 与 Codex 既有载荷，多余字段忽略）**：
  - `session_id?: string`（用于每会话注入计数上限，防宿主异常重复触发）；
  - `source?: "startup" | "resume" | "clear" | "compact" | "fork" | string`；
  - `cwd?: string`（保留但不外传，本阶段不按目录过滤 slot）。
- **stdout 输出（JSON）**：
  - 有内容要注入时，按目标宿主格式输出 `hookSpecificOutput.additionalContext`（Claude Code 与 Codex 均采用同一结构）：
    `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"..."}}`
  - 无需注入或出错/超时时，输出空字符串并以退出码 `0` 退出（错误详情仅在调试环境变量开启时写 stderr，**绝不以非零退出码阻断宿主会话**）。
- **注入文本格式与安全边界**：
  - 纯客观状态，**绝不包含祈使指令**（如 "you must call…"）；
  - `SlotName`、`TableName`、数字档位、未决数量在边界外；任何用户可控文字（如其他连接实例的 `actor.name`）必须包在 [`05-surfaces.md`](../../spec/05-surfaces.md) §5 的不可信边界标记内；
  - 总长度硬控在 **≤ 600 tokens**（超限时按最近活跃 slot 优先截断并附 `… +N more slots`）。
- **预算与超时**：
  - 端到端延迟目标：本机模式 p95 < 150 ms，服务器模式 p95 < 600 ms；
  - 客户端硬超时 **3,000 ms**（超时立即放弃，返回空）。

---

## 4. 凭证隔离与本地状态文件

1. **绝不回落到用户会话**：
   - `saveslot hook` **拒绝使用全权用户会话**（`~/.saveslot/credentials/session` 或云端用户会话 `credentials/<profile>.json`），避免把范围外 slot 泄露给受限宿主。
   - 凭证查找顺序：① 环境变量 `SAVESLOT_HOOK_TOKEN`（供测试/高级用户显式覆盖）；② `saveslot connect <host> --with-hooks` 为该 profile + host 写入的专用只读凭证文件 **`~/.saveslot/credentials/hooks/<profile>-<host>.json`**（目录 `0700`、文件 `0600`、属主与非符号链接校验同 [`06-cli.md`](../../spec/06-cli.md) §2），包含：
     - `token`：签发给该宿主的 **`saveslot.read` 只读连接实例令牌**，其 `slots` 范围与该宿主 MCP 连接所选范围完全一致；
     - `exclude_actor`：该宿主主 MCP 连接实例的 `PrincipalId`（用于 `activity` 排除该宿主自己的写入；若本机模式直接复用同一连接实例令牌则 `exclude_actor` 即其自身）。
   - 凭证缺失、权限不合、已吊销或被停用时，Hook 静默输出空、退出码 `0`（不阻断宿主）。
2. **本地游标与每会话频控（`(c)` 类客户端本地状态）**：
   - 存在 `~/.saveslot/state/hooks/<profile>-<host>.json`（`0600`），仅记：
     - `position: { seq, restore_count }`（上次注入看到的可见末端）；
     - `recent_sessions`（最近至多 32 个 `session_id` 的注入计数与时刻，用于单会话上限：每个 `session_id` 非 `compact` 注入至多 1 次，`compact` 每次压缩可重注 1 次，总计上限如 8 次）。
   - 不存任何用户数据、行值或 slot 名；丢失只会导致下一次新会话按首次基线注入一次。

---

## 5. 安装、卸载与 `06-cli.md` §2 边界

### 5.1 首发宿主范围

| 宿主 | 接入方式 | 命令串（固定不含版本号） | 备注 |
|---|---|---|---|
| **Claude Code** | 优先写入独立插件目录的 `hooks/hooks.json`；若用户未启用插件目录则受控写入 `~/.claude/settings.json` | `saveslot hook session-start --host claude-code` | 覆盖 `SessionStart`（`startup` / `resume` / `clear` / `compact` / `fork`） |
| **Codex** | 受控写入 `~/.codex/hooks.json` | `saveslot hook session-start --host codex` | 命令串保持跨版本稳定，避免升级触发 `/hooks` 内容哈希反复重审；安装末尾明确提示用户在 Codex `/hooks` 完成一次信任确认 |
| **通用本地宿主**（Pi、自研脚本等） | `saveslot hook snippet` 打印标准 stdin/stdout JSON 协议与命令 | `saveslot hook session-start --host <name>` | 任何支持 command hook 的宿主无需等待适配即可接入 |

- Antigravity 及其他桌面/云宿主待核实各自稳定生命周期 Hook 协议后再按同一套契约接入。
- **企业托管策略场景**：`--managed` 变体（写入组织级只读策略路径以适配 `allowManagedHooksOnly` / `allow_managed_hooks_only`）不放进首期默认路径，作为独立开关留待企业部署需求明确后补齐。

### 5.2 `06-cli.md` §2 受控例外与「最多一次同意」

- **触发**：`saveslot connect <host> --with-hooks`（或在 `saveslot setup` 交互中勾选），排在 OAuth / 连接签发之后，与接入流程合并为**同一次同意**（守住 `06-cli.md` §1）。
- **四重护栏（纳入 `06-cli.md` §2 第三项明文例外）**：
  1. 仅在用户显式启用 `--with-hooks` 时触及宿主 Hook 文件；
  2. 写入前逐字展示目标文件路径与将添加的精确 JSON 条目，经用户同意后执行；
  3. 仅增删带明确 saveslot 标识的条目，原文件其余键位与用户自己的 Hook 一字不动，采用临时文件 + `fsync` + 原子替换并保留符号链接；不可写时不算失败，改为打印 JSON 片段让用户手动粘贴；
  4. 提供对称卸载 **`saveslot hook uninstall <host>`**，干净移除 saveslot 条目、吊销或清理对应的 Hook 专用凭证文件与本地游标文件，不留残余。

---

## 6. 与 `harness-session-provenance.md` 的衔接

- `saveslot hook` 自身可从 stdin 读取宿主传入的 `session_id`（用于单会话频控，以及调用 `GET /v1/hooks/session-index` 时作为自报 `X-Session-Host` / `X-Session-Id` 请求头，不进事件日志、不参与任何判定）。
- **成品宿主里 MCP 客户端的 `session` 归属**：不通过写全局临时文件或猜父进程 PID 把 Hook 的 `session_id` 桥接给 `saveslot mcp`（同一主机并发多终端窗口时会导致会话串话）。成品宿主下 MCP 工具调用仅在宿主自身转发 `_meta["ai.saveslot/session"]` 时携带 `session`；需要 100% 确定性会话透传的宿主接入走 SDK / Harness Kit（`#998`）。

---

## 7. 不在这份决定里

- `PreCompact` / `Stop` 自动写回或候选队列（Slice 2，视 Slice 1 实测 eval 再定）。
- 纯云端网页对话宿主（Claude.ai / ChatGPT Web）——它们不读本地配置，继续依靠 MCP 工具描述、Skills 与未来 MCP Apps（`#480`）。
- 语义抽取或对话记录（transcript）解析。
- 修改内核不变量（K1–K14）、事件格式或租户存储格式。

---

## 8. 怎么验

- **权限与零侧信道**：为 Claude Code 签发只限 `work` slot 的 Hook 凭证，另在 `health` 写入数据并留未决事项 → `saveslot hook session-start` 输出中绝不出现 `health`、其表名、其未决事项数或全租户 `head_seq`；未设 Hook 凭证时绝不回落到用户会话，返回空且退出码 0。
- **零 `read_log` / `last_read` 污染**：运行 `GET /v1/hooks/session-index` 后，`reads.list` 无新增行、`last_read`（`sv` / `ver` / `item_ver`）不变；紧接着不带 `ver` 的写入照旧按 `read_first` 规则判定；`connections.list` 正确更新该连接的 `last_activity_at`。
- **增量零税负与压缩重注入**：首次 `startup` 注入索引并记游标；无新写入时再次 `startup` 输出空；别的连接写入后再次 `startup` 仅报告新变更；`source: "compact"` 即使无新写入也重新注入紧凑基线索引；同一 `session_id` 重复触发受单会话上限约束。
- **恢复与容错**：租户恢复后收到 `410 handle_expired`（`restored`），自动重置本地游标并输出基线；daemon 未启动、令牌被吊销或超时 3 s 时，Hook 均在时限内退出码 0、输出空，绝不卡死宿主。
- **不可信边界与预算**：把含诱导指令的字符串设为另一个连接实例名 → 注入输出里该名字被边界标记包裹、总长度 ≤ 600 tokens、无任何行值或祈使指令。
- **安装、卸载与幂等**：`saveslot connect claude-code --with-hooks` 与 `codex --with-hooks` 重复执行幂等、不破坏既有无关配置与符号链接；`saveslot hook uninstall` 对称清干净；Codex 命令串不随版本号变动。

---

## 9. 分步交付

1. **PR 1（本决定稿）**：审定后同步更新两版规格（[`05-surfaces.md`](../../spec/05-surfaces.md) §10/§15、[`06-cli.md`](../../spec/06-cli.md) §2/§3/§4）与讲解。
2. **PR 2（服务端端点 + CLI `saveslot hook`）**：实现 `GET /v1/hooks/session-index`、`saveslot hook session-start` / `snippet`、本地游标与权限/兜底/预算测试。
3. **PR 3（安装器与卸载器）**：实现 Claude Code 与 Codex 的 `--with-hooks` 安装、逐字预览同意流程与 `saveslot hook uninstall`。
