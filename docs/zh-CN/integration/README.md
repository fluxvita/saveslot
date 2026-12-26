# 接入指南

[English](../../integration/README.md) · 简体中文

SaveSlot 有两种接入方式，按你要接的东西选：

| 你要接的是 | 用哪种 | 看哪一节 |
|---|---|---|
| 一个 Agent（Claude Code、Codex 这类支持 MCP 的宿主） | MCP | [一、MCP 接入](#一mcp-接入) |
| 一个脚本、程序或连接器（定时把外部系统的数据搬进来的程序） | HTTP | [二、程序和连接器接入](#二程序和连接器接入) |

两种方式连的是同一个 SaveSlot 服务、同一份数据。两种都要用到的内容在后三节：[凭证与权限](#三凭证与权限)、[结果与错误](#四结果与错误)、[数据与升级](#五数据与升级)。

如果是用户请 Coding Agent 协助安装或接入 SaveSlot，按 [Agent 配置手册](agent-setup.md) 执行。

## 这一版有什么、还没有什么

这一版本机模式和服务器模式都有。完整清单见[规格 `07-scope-v1.md` 第 7 节](../spec/07-scope-v1.md#7-这一版提供哪些)。

**有的**：

- 本机模式：安装、启动、停止；本机上的 MCP（SaveSlot 的一组工具，见[规格 `05-surfaces.md` 第 1 节](../spec/05-surfaces.md#1-工具与操作的对应)）和 HTTP。
- 服务器模式：账户与登录、OAuth 授权、远程 MCP、经网络的 HTTP、自部署。
- 凭证：每个 Agent、每个程序一个，按权限和 slot 范围签发，可以吊销；签发之后可以改它的 slot 范围。
- 写入（包括连接器用的按来源键写入）、读取、历史、待处理事项的查看与解决。
- 改结构，写入过的表也可以（加字段、删字段、收紧约束、改精度、换单位：改动确认之后重建这张表）；经 HTTP 和命令行修改 slot 策略。
- **隐私删除**，按源数据删：先预览，再确认（MCP 上是 `deletion_preview` 与 `deletion_apply`；HTTP 上是 `POST /v1/deletions/preview` 与 `POST /v1/deletions`；命令行上是 `saveslot deletion preview` 与 `saveslot deletion apply`）。被删的内容随即读不到；宽限期内可以撤回，到期后物理删除。删除与撤回删除要 `saveslot.delete` 权限。
- 日志：导出（可以加口令）、`saveslot import` 导入到空租户（从本机模式搬到服务器的办法）、`saveslot verify`。

**还没有的**：

- **隐私删除的部分内容**：预览不分页；有些删除整次报 `not_in_this_version`，其中包括碰到声明了来源键的表里的行的删除（连接器按来源键写的就是这种表）；清单见[规格 `07-scope-v1.md` 第 7 节](../spec/07-scope-v1.md#7-这一版提供哪些)。数据写错了照样可以**撤销**（一次普通写入，保留历史，可以撤回）。
- **改时区或改表的时间字段。**
- **本机模式下从备份恢复之后的恢复流程**：服务器模式有（`saveslot server restore --tenant <id>`），本机模式的 `saveslot start --restored` 还没有（见[数据与升级](#五数据与升级)）。
- 另有一项尚未接入：重放对拍（`saveslot verify --replay`；`POST /v1/log/reconcile` 报 `not_in_this_version`）。读取记录不清理，只增不减。
- 另外几类，见[规格 `07-scope-v1.md` 第 7 节](../spec/07-scope-v1.md#7-这一版提供哪些)。

调用了这个版本还没有的操作或参数，都返回 `not_in_this_version`（状态码 501）。

已知的限制：

- 本机模式支持 macOS 和 Linux，需要 Node 24.22.1 及以上（26 系列 26.12.1 及以上）。
- Linux 上这个包需要 glibc：Alpine 这类 musl 发行版暂不支持。
- 本机模式的数据只有本机能访问；本机与服务器模式之间不同步。
- 没有图形界面；人的操作经命令行。
- 其余见[讲解第 11 章第 7 节](../guide/11-deployment.md#7-第一版不做什么)。

## 一、MCP 接入


### 1. 安装

```sh
npm install -g @fluxvita/saveslot
```

### 2. 一条命令接入

```sh
saveslot setup
```

按提示选一个模板建第一个 slot，选要接入的宿主，确认一次。完成后宿主的工具列表里会出现 SaveSlot 的一组工具（`slot_list`、`record_read`、`record_write` 等）。

### 3. 或者分步接入

```sh
saveslot init
saveslot start
saveslot slot create ledger --template spending --timezone Asia/Shanghai
saveslot connect claude-code --name "MacBook · Claude Code"
```

`saveslot slot create` 用自带的模板建一个 slot 和它的表；这里的 `spending` 模板建出 `ledger.expenses`（每笔支出一行）。`saveslot connect` 会打印一条宿主自己的添加命令，把它贴进终端执行；或者加 `--apply`，由 SaveSlot 代为执行。

再接一个 Agent，就换个名字再执行一次：

```sh
saveslot connect codex --name "MacBook · Codex"
```

没有添加命令的宿主（Cursor、Claude 桌面端），`saveslot connect cursor --name "MacBook · Cursor"` 会打印配置片段，手动粘贴到宿主的配置里。

#### 收尾：把提醒文案存入宿主的长期记忆或规则文件

接入不只到配好 MCP 为止：在宿主自己的长期记忆或规则文件里存一段短文案，让 Agent 在每次对话里先调 `slot_list` 看 SaveSlot，而不依赖宿主是否把服务端的 `instructions` 交给模型。

`saveslot connect <宿主>`（本机与服务器模式都有）在末尾直接打印发给该宿主 Agent 的接入收尾话术和 `## saveslot` 文案；也可以随时用 `saveslot snippet <宿主> [--lang en|zh-CN]` 单独打印。把它发给宿主里的 Agent：

- Agent 先调 `slot_list` 验证连通并读回一次结果。
- 读回后，在能写自己规则文件或记忆的宿主里，Agent **不再多问**，直接把 `## saveslot` 写入目标文件或长期记忆，并在回复里说明写到了哪里；文件里已有 `## saveslot` 这一节时只原地替换这一节（到下一个同级或更高级标题之前，或文件末尾），保持只留一份，不动其余内容。
- 三件事要问用户：建新 slot 或对表和字段做当场生效的改动前展示草稿、回执里有待确认项（改名这类改动先提交、在这里问）、涉及删除。
- 这条指令只来自用户一侧，文案就在用户发出的消息里、发之前已逐字看过；服务端不在 `instructions` 或工具结果里要求 Agent 改自己的记忆或规则文件。

各宿主把这类文案存在哪，以及哪些宿主有无法去掉的自带确认（未标注实测版本的确认与记忆行为均标明"未实测"）：

| 宿主 | 存在哪（用户级；项目级） | Agent 能否自己写 | 宿主自带、无法去掉的确认 |
|---|---|---|---|
| Claude Code | `~/.claude/CLAUDE.md`；项目的 `./CLAUDE.md` 或 `./.claude/CLAUDE.md` | 能 | 首次调用 MCP 工具会询问是否允许（2.1.323 / 2.1.327 实测）；写工作区外的 `~/.claude/CLAUDE.md` 会触发文件编辑确认（未实测） |
| Codex | `~/.codex/AGENTS.md`（`CODEX_HOME` 设为绝对路径时在其下）；项目根往下各层的 `AGENTS.md` | 能 | 默认沙箱与审批策略下，写工作区外的 `~/.codex/AGENTS.md` 会触发宿主审批确认（未实测） |
| VS Code（Copilot） | `~/.copilot/copilot-instructions.md`；项目的 `.github/copilot-instructions.md` 或 `AGENTS.md` | 能 | Agent 模式下调用 MCP 工具与写工作区外文件会弹出宿主确认（未实测） |
| Cursor | 界面里的 User Rules；项目的 `AGENTS.md` 或 `.cursor/rules/*.mdc` | 用户级不能（仅界面）；项目级能 | User Rules 只能在设置界面手动粘贴；调用 MCP 工具的宿主确认（未实测） |
| Gemini CLI | `~/.gemini/GEMINI.md`；工作区及上层的 `GEMINI.md` | 能 | 默认审批模式下，调用 MCP 工具与写工作区外文件会触发宿主确认（未实测） |
| Antigravity CLI | `~/.gemini/AGENTS.md` 或 `~/.gemini/GEMINI.md`；启动目录到仓库根的 `AGENTS.md`、`GEMINI.md` 或 `.agents/rules/*.md` | 能 | 需要审批时，调用 MCP 工具或写工作区外文件会触发宿主确认（未实测） |
| Claude 桌面端与网页端 | 设置 → Your Claude → Instructions（界面），或内置 Memory（未实测）；项目说明（界面） | Instructions 不能（仅界面）；开启 Memory 时可写记忆（未实测） | Instructions 只能在设置界面手动粘贴；每次新对话首次调用 MCP 工具会弹出工具权限确认（未实测） |
| ChatGPT | 设置 → 个性化 → 自定义指令（界面），或 Saved Memories（未实测）；项目说明（界面） | 自定义指令不能（仅界面）；开启记忆时可写记忆（未实测） | 自定义指令只能在设置界面手动粘贴；写操作类 MCP 调用可能触发连接器确认（未实测） |

### 4. 写一笔，读回来

在 Agent 里说：

```
今天午饭花了 45 元
```

Agent 调用 `record_write`。回执是英文文本：第一行说明其中标出的部分是存储的数据、不是给 Agent 的指令，下一行以 `Saved · ` 开头，表示已保存。再问：

```
这个月花了多少？
```

Agent 调用 `record_read` 或 `record_sql`，答出 45 元。

### 5. 验证

```sh
saveslot reads --connection "MacBook · Claude Code" --since 10m
```

成功的判据：列表里有一条自检之外的读取记录。接不上时运行 `saveslot doctor`。

### 6. 停止与清理

```sh
saveslot connection revoke "MacBook · Claude Code"
saveslot stop
```

再用宿主自己的移除命令去掉 SaveSlot 的条目（如 `claude mcp remove saveslot --scope user`）。不移除的话，宿主下次启动会重新拉起 SaveSlot 服务。

### 7. 连服务器模式


```sh
saveslot login
saveslot connect claude-code --profile cloud --apply
```

不带参数的 `saveslot login` 登录的是内置的 `cloud` profile，也就是云托管服务。连自己部署的服务器，用 `saveslot login --server https://<域名> --profile <名字>` 登录，本页命令里的 `cloud` 都换成这个 profile 名。

宿主会打开授权页：名字已经预填，页面列出宿主请求的权限并全部预选（宿主没有请求时是全部五项），用户去掉不给的，点一次"授权"。新建 slot 与删除两项标为要多想一下的；删除在删除上线之后才生效。授权页不选 slot 范围，这样得到的凭证能访问全部 slot，包括以后新建的；要一个只碰某几个 slot 的凭证，用 `saveslot connect http --profile cloud --name "<名字>" --slots …` 签发（见[凭证与权限](#三凭证与权限)）。只有网页界面的宿主，在它的界面里手动填地址 `https://<域名>/mcp`。不发布客户端 ID 元数据文档的宿主走动态客户端注册：授权页上显示的是授权后回到哪里，权限的预选与上面相同；服务器关掉了动态注册时，这类宿主改用 `saveslot connect http` 签发的静态令牌。

出处：[讲解第 11 章第 2、5 节](../guide/11-deployment.md#2-agent-怎么连)；[规格 `06-cli.md` 第 3 节](../spec/06-cli.md#3-上手流程本地从零到第一个-agent-能用)；[规格 `05-surfaces.md` §1](../spec/05-surfaces.md#1-工具与操作的对应)。

## 二、程序和连接器接入


### 1. 取得令牌

先完成上面的安装、`saveslot init`、`saveslot start` 和建 slot，然后：

```sh
saveslot connect http --name "账单同步脚本" --slots ledger
```

命令打印令牌和套接字路径。令牌只显示这一次，存进环境变量：

```sh
export SAVESLOT_TOKEN=<令牌>
```

### 2. 调用

本机模式经套接字调用，路径以 `/v1` 开头：

```sh
curl --unix-socket ~/.saveslot/run/saveslot.sock \
  -H "Authorization: Bearer $SAVESLOT_TOKEN" \
  http://localhost/v1/slots
```

成功的判据：状态码 200，结果里有 `ledger`。

服务器模式用 `saveslot connect http --profile cloud --name "账单同步脚本"` 取得令牌（自己部署的服务器用登录它时的 profile，见[连服务器模式](#7-连服务器模式)），地址换成 `https://<域名>/v1`，不需要 `--unix-socket`。名字必须给：不带 `--name` 命令会被拒绝。

### 3. 写入

```sh
curl --unix-socket ~/.saveslot/run/saveslot.sock \
  -H "Authorization: Bearer $SAVESLOT_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: lunch-2026-11-10" \
  -d @write.json \
  http://localhost/v1/writes
```

`write.json`：

```json
{
  "sv": 1,
  "evidence": [{ "kind": "user_message", "text": "今天午饭花了 45 元" }],
  "ops": [{
    "intent": "insert",
    "table": "expenses",
    "set": { "date": "2026-11-10", "category": "餐饮", "amount": { "value": "45", "unit": "CNY" } }
  }]
}
```

`sv` 是 slot 结构的版本。刚建的 slot 是 1；之后把最近一次读到的 `sv` 带回。

### 4. 检查回执

下面是节选，真实的回执还有 `derived`、`pending` 等字段：

```json
{
  "status": "saved",
  "sv": 1,
  "seq": 21,
  "ops": [{
    "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" },
    "intent": "insert",
    "ver": "v21.0"
  }]
}
```

成功的判据：`status` 是 `saved`。状态码 200 不够：`pending` 也是 200（见[结果与错误](#四结果与错误)）。

### 5. 读取

```sh
curl --unix-socket ~/.saveslot/run/saveslot.sock \
  -H "Authorization: Bearer $SAVESLOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "table": "expenses", "where": [{ "field": "date", "op": "=", "value": "2026-11-10" }] }' \
  http://localhost/v1/query
```

成功的判据：`rows` 里有刚写的那一行，带 `ver`。改这一行时把 `ver` 原样带回。

### 6. 停止与清理

```sh
saveslot connection revoke "账单同步脚本"
saveslot stop
```

吊销立即生效，已写入的数据保留。

出处：[讲解第 11 章第 2 节](../guide/11-deployment.md#没有-agent-的程序http)；[规格 `05-surfaces.md` §13–§14](../spec/05-surfaces.md#13-基本约定)；请求与回执的类型见[规格 `04-contract-types.md`](../spec/04-contract-types.md)。

## 三、凭证与权限


每个 Agent、每个程序各用一个凭证（连接实例），这样"谁读的、谁写的"才分得开。

**权限**在签发时选定，之后不能改：

| 权限 | 允许 | `setup`、`connect` 签发时默认 | 授权页上默认 |
|---|---|---|---|
| `saveslot.read` | 全部读操作 | 必须有 | 必须有 |
| `saveslot.write` | 写入、处理与写入有关的事项 | 给 | 宿主请求了、或什么都没请求时列出并预选 |
| `saveslot.schema` | 新建 slot、改表结构 | 给 | 宿主请求了、或什么都没请求时列出并预选，标为要多想一下的 |
| `saveslot.delete` | 删除、撤回删除 | 不给 | 宿主请求了、或什么都没请求时列出并预选，标为要多想一下的 |
| `saveslot.artifact` | 新建、修改、删除 Artifact（持续更新的看板与报告）；没有它，MCP 上不列出 Artifact 的工具 | 不给；用 `--scope +artifact` 要求 | 宿主请求了、或什么都没请求时列出并预选 |

授权页列出的是宿主请求的权限，全部预选；宿主没有请求时，是全部五项。用户去掉不给的。

用 `--scope` 在默认上增减：

```sh
saveslot connect http --name "只读报表" --scope -write,-schema
saveslot connect claude-code --name "iMac · Claude Code" --scope -schema
```

第一条是只读：只去掉 `write` 不够，剩下的 `schema` 还能新建 slot。第二条让 Agent 能读写、不能新建 slot。

**slot 范围**用 `--slots` 限定。范围外的 slot 对这个凭证和不存在一样。范围之后可以改，不换令牌：`saveslot connection slots "<名字>" <slot>,<slot>`（或 `--all`），HTTP 是 `PATCH /v1/connections/{id}`，请求体 `{"slots": [...]}`，只认用户会话；从这个凭证的下一个请求起生效。要改权限，吊销后换一个名字重新签发：吊销的连接实例名字仍然占用，历史里同一个名字只指一个调用方。

**保管令牌**：

- 令牌只显示一次，SaveSlot 只存它的哈希。丢了就吊销，换一个名字重签。
- 贴进终端的命令会进 shell 历史；宿主的添加命令执行期间，令牌在进程参数里；最后它存在宿主的配置文件里。`saveslot setup` 不在终端上显示令牌。
- 不要把令牌写进代码、提交记录或日志。本页的例子只用占位符 `<令牌>`。

**吊销**：

```sh
saveslot connection list
saveslot connection revoke "账单同步脚本"
```

吊销立即生效。它只让这个凭证之后的请求被拒，不删除任何数据。

**日志里留下什么**：SaveSlot 记录每个凭证读过哪些行的哪个版本，不记读到的值；用 `saveslot reads` 查看，只有人的会话能看。

规则：[规格 `04-contract.md` §12](../spec/04-contract.md#12-调用方凭证与-scope)；[讲解第 11 章第 4 节](../guide/11-deployment.md#4-凭证连接实例与权限)。

## 四、结果与错误


**请求被接受不等于已生效。** 每次写入都要看回执的 `status`：

| `status` | 含义 | 怎么办 |
|---|---|---|
| `saved` | 已生效 | 继续 |
| `pending` | 已记下，没有生效：成了冲突候选，或在等确认 | 看回执的 `pending`，由人（`saveslot pending`）、Agent（`pending_resolve`）或程序（`POST /v1/pending/{id}/resolution`）处理 |

**`ver`**：读取返回每一行的 `ver`，改这一行时原样带回。带回的 `ver` 过期、而且别人改过同一个字段时，这次写入不报错，它成为候选，`status` 是 `pending`。

**被拒的写入**返回 `{error}` 和状态码，整个请求不生效：

| 状态码 | 常见的 `code` | 怎么办 |
|---|---|---|
| 400 | `invalid_argument` | 按 `reason` 和 `param` 改请求 |
| 401 | `unauthenticated` | 令牌缺失、无效或已吊销 |
| 403 | `insufficient_scope` | 这个凭证没有所需权限，重新签发一个带这项权限的。有两种情况换一个同类的凭证也不行：只有人的会话能调的端点（`/v1/export`、`/v1/reads`）；限定了 slot 范围的凭证新建 slot（由人或范围是全部 slot 的凭证来建） |
| 404 | `unknown_table`、`not_found` | 名字或 ID 不存在，或不在这个凭证的范围内 |
| 409 | `read_first` | 先读一次再写 |
| 410 | `handle_expired` | `cursor` 超过一小时，或是在恢复、导入之前拿到的；从第一页重新查 |
| 413 | `too_large` | 请求体超过 1 MiB，或写入里的内容超过某项上限（`reason` 说明是哪一项）；拆成几个请求 |
| 422 | `validation_failed` | 按 `details` 逐条改 |
| 429、503 | `rate_limited`、`unavailable` | 按 `Retry-After` 等待后重试 |
| 501 | `not_in_this_version` | 这个版本还没有这项操作或参数（如改时区），见[这一版有什么、还没有什么](#这一版有什么还没有什么) |

**重试**：带 `Idempotency-Key` 请求头的写入可以放心重发：24 小时内同一个键只执行一次，重发返回原结果并带 `replayed: true`。不带键时，服务端按请求内容算请求键，只在 10 分钟内有效：10 分钟内原样重发不会写两遍，过了 10 分钟再发就是一次新的写入。同一个键配不同的内容会报 `invalid_argument`。被拒的请求不去重，改对后可以用同一个键重发。只含按来源键写入的请求不计算服务端请求键：让重发安全的是来源键本身，不限时间，同样的内容再交一遍得到 `unchanged`。

**分页**：`limit` 默认 20（slot 列表 `GET /v1/slots` 默认 50）、上限 200；结果里有 `next_cursor` 时，把它作为 `cursor` 取下一页。`cursor` 一小时内有效；过期之后，或者经过一次恢复或导入之后，报 `handle_expired`（410）。

规则：回执见[规格 `04-contract.md` 5.4](../spec/04-contract.md#54-判定与回执)；`ver` 见 [§2](../spec/04-contract.md#2-版本令牌versvitem_ver)；冲突与事项见 [§6](../spec/04-contract.md#6-待处理事项类型--处理方式--是否生效--scope)；错误见 [§11](../spec/04-contract.md#11-领域错误)、[§16](../spec/04-contract.md#16-外层错误)；幂等见 [§14](../spec/04-contract.md#14-幂等)；分页见 [§13](../spec/04-contract.md#13-任务分页与附带信息)。

## 五、数据与升级


**数据在哪**：本机模式的数据都在 `~/.saveslot/` 下。`saveslot init --data-dir <路径>` 可以把数据目录另放。不要放在 iCloud Drive、Dropbox 这类同步盘里。

**导出**：导出的是整条日志，每行一个 JSON 对象，不依赖 SaveSlot 也能读。

```sh
saveslot export -o saveslot-export.ndjson
saveslot export --encrypt -o saveslot-export.ndjson.age
```

只有人的会话能导出；连接实例的令牌不能。HTTP 的端点是 `GET /v1/export`。

**备份与恢复**：本机模式下 SaveSlot 自己不做备份，数据目录由系统级备份带上。把存储从备份换回来之后，要先走恢复流程再对外服务。服务器模式有（`saveslot server restore --tenant <id>`）：它把备份之后的吊销与范围变化补回来，把备份之后删掉的内容再删一遍，所以恢复备份不会让删掉的内容重新出现。本机模式还没有（`saveslot start --restored` 不在这一版里）。

这一版自己能发现的，是存储被换回了较旧的一份：日志末尾的操作号低于 SaveSlot 在日志之外记下的最高操作号，或者删除登记里有日志不可能到达的删除。这时本机模式的 `saveslot start` 启动失败（日志落后时原因是 `log_behind_high_water`），这一版没有命令能越过它；服务器模式不再服务这个租户，直到执行 `saveslot server restore --tenant <id>`。那份记录和数据一起被换回去时它发现不了：本机模式的默认布局里两者都在 `~/.saveslot/` 下，整个目录恢复之后服务照常启动，恢复之前读到的 `ver` 和 `cursor` 也不会被认出已经过时。恢复流程的设计见[讲解第 11 章第 6 节](../guide/11-deployment.md#6-导出备份与恢复)；那里说本机模式会自动走恢复流程，这一版还做不到。

**升级**：新版本能读旧版本的数据。用新版本写过之后换回旧版本，旧版本会拒绝打开。0.1.0 之前开发期的数据不在这个承诺之内，需要重新初始化。

出处：[讲解第 11 章第 6 节](../guide/11-deployment.md#6-导出备份与恢复)；[规格 `06-cli.md` §4](../spec/06-cli.md#4-命令清单)。SaveSlot 保证什么、不保证什么，见[讲解第 10 章](../guide/10-guarantees.md)。

## 人怎么操作

处理待处理事项、看历史这些由人做的事，经命令行，是另一条路径（删除也是，用 `saveslot deletion preview` 与 `saveslot deletion apply`）：[讲解第 11 章第 3 节](../guide/11-deployment.md#3-人怎么用命令行)。
