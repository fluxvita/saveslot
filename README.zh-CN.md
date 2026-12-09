<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-banner-light.png">
  <img alt="SaveSlot" src="docs/assets/readme-banner-light.png">
</picture>

# saveslot

[English](README.md) · 简体中文

[![ci](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml/badge.svg)](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![node](https://img.shields.io/node/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![saveslot MCP server on Glama](https://glama.ai/mcp/servers/FluxVita/saveslot/badges/score.svg)](https://glama.ai/mcp/servers/FluxVita/saveslot)

**各个 AI 共用的开源数据库**

让 Agent 把邮件、文档、对话和业务数据整理成结构化记录，用 SQL 查询；每次更新都像 Git 提交一样留下版本，可以回滚。

![一个 Agent 在写入前识别出 saveslot 中已存在的重复订单；另一个 Agent 跨表查询该订单并计算剩余库存](docs/assets/readme-dual-agent-demo.png)

*左：当被要求再次记录 Mia Wang 的订单时，Agent A 检查 `shop_order_book.orders`，标出已有记录并在写入重复行前先向用户确认。右：Agent B（Codex）在同一个 saveslot 数据库中查出 Mia Wang 的订单，并结合库存表算出剩余数量（`30 − 3 = 27` 袋）。*

## 上手

```sh
npm install -g @fluxvita/saveslot
saveslot setup      # 模板选 running；自动接入本机找到的 Agent，如 Claude Code 与 Codex
```

然后对 Agent 说：

> 今天早上跑了 5 公里，28 分钟，挺轻松。

如果 Agent 询问是否允许使用 saveslot 的工具，选允许。这条跑步记录就以结构化行存入数据库，并附上你的原话作为证据——问任何一个接入的 Agent 都能答，或直接运行 `saveslot query health.runs`。

> **环境要求：** macOS 或使用 glibc 的 Linux（暂不支持 Alpine 等 musl 发行版），Node `>=24.22.1 <25` 或 `>=26.12.1`。服务器模式、其他宿主、无终端脚本或从源码安装，见 [`docs/zh-CN/guide/11-deployment.md`](docs/zh-CN/guide/11-deployment.md) 与 [`docs/zh-CN/spec/06-cli.md`](docs/zh-CN/spec/06-cli.md) 第 3 节（Linux 上 `npm install -g` 报 `EACCES` 也在那里）。

## 为什么用 saveslot

同一件事问三个 Agent，会得到三个答案：各自存着一份，有的已经过时，哪份都说不清是从哪来的。给它们一个共用的数据库，新问题又来了：一个 Agent 覆盖了另一个刚写的东西，一次更正就把原来的值抹掉了，也没有任何地方告诉你某个值是哪个 Agent 写的、为什么。

数据库和多维表格是给人和应用用的。saveslot 为另一件事而设计：会犯错的 Agent，替一个人长年记事，而且是好几个同时记。这件事要求数据层做到四点，而数据库本身都不管。

1. **每个值都能追到原始证据。** 每次写入都留下来源（哪段对话、哪个文件、哪个外部系统）和原文。「这个值为什么是这样」随时有答案，Agent 犯的错才能核实、纠正。数据库只存结果，不存原因。
2. **记两种时间：事情什么时候发生，saveslot 什么时候知道。** 你 3 月换了工作，5 月才告诉 Agent。saveslot 既能答「3 月时我在哪工作」，也能答「4 月时 saveslot 以为我在哪工作」。普通的更新会覆盖旧值；Git 只记什么时候提交。同时保留两条时间线（bitemporal 模型）的，在数据库里也不多见。
3. **多个 Agent 共用一份数据，不会互相覆盖。** 改已有的记录时要说明读到的是哪个版本；中间被别人改过，就不会盖掉对方，而是成为一个冲突，由你裁决。影响大的写入，比如会抹掉一段时间里此前改动的，先等你确认。多数数据库和多人编辑的表格，是最后写的人说了算。
4. **历史从不改写，但你要删的能真删干净**（0.4.0）。按来源删除：先预览会影响什么，确认后有一段可以反悔的宽限期；到期后连数据库文件里的残留一起清掉，从备份恢复后还会再删一次。没删的部分，历史依然完整。从 Git 历史里彻底删掉一样东西很难，数据库的删除也常在文件和备份里留下副本。

在这之下：

- **Agent 理解意图，saveslot 负责执行。** 判断交给模型；校验、存储和 SQL 查询由 saveslot 确定性地完成，核心路径不调用模型，同样的写入总是得到同样的结果。
- **取出的内容会标为不可信**，数据里夹带的指令更难操纵读到它的 Agent。
- **数据属于你，不属于某个应用。** 一个本地优先的数据库（本机嵌入式 PGlite，服务器模式 PostgreSQL），Claude Code、Codex、Cursor、Claude 桌面端、VS Code 和你的脚本共用，可以整份导出、导入。

```mermaid
flowchart LR
  A1["Claude Code"] -- MCP --> S
  A2["Codex"] -- MCP --> S
  A3["脚本、连接器"] -- HTTP --> S
  P["你"] -- CLI --> S
  subgraph S["saveslot"]
    direction TB
    L["只追加的日志：<br/>每次写入都带证据"] --> T["当前状态：<br/>表、历史、冲突"]
  end
  L -- "导出" --> E["你的数据，<br/>就是这条日志"]
```

## 与 RAG、`MEMORY.md` 和数据库的配合

saveslot 与向量记忆、纯文本笔记是互补关系而非替代：模糊语义回忆交给 RAG，需要精确计算、跨 Agent 共享和可追溯的结构化事实交给 saveslot。

| | 最擅长 | 精确统计与 SQL | 每个值的证据 | 何时发生、何时得知 | 多个 Agent 同时写 |
|---|---|---|---|---|---|
| 向量记忆 / RAG | 模糊语义检索 | 否 | 有时附原文片段 | 否 | 视实现而定 |
| `MEMORY.md` / 纯文本 | 轻量偏好与笔记 | 否 | 无 | 否 | 手动合并 |
| 传统数据库 | 应用自管的当前值 | 是 | 非内置 | 很少两者都有 | 最后写入者生效，除非应用自己核对版本 |
| 多维表格 | 多人编辑的共享表格 | 部分 | 无 | 只有编辑记录 | 最后一次编辑生效 |
| **saveslot** | **结构化事实与时间线** | **是** | **每次写入都带，含原文** | **两者都有，可回到任意时点** | **核对版本，冲突交给你** |

## 支持的宿主

| 宿主 | 接入方式 |
|---|---|
| Claude Code | `saveslot setup` 自动接上 |
| Codex | `saveslot setup` 自动接上 |
| Cursor | `saveslot connect cursor` 打印要粘贴的配置 |
| Claude 桌面端 | `saveslot connect claude-desktop` 打印要粘贴的配置 |
| VS Code（GitHub Copilot Chat 的 Agent 模式）| `saveslot connect vscode` 打印要执行的命令（`code --add-mcp …`） |

本机模式通过 `saveslot mcp`（stdio）接入；服务器模式走远程 MCP（OAuth 登录授权，Cursor 使用 `saveslot connect http` 签发的令牌，见 [`06-cli.md`](docs/zh-CN/spec/06-cli.md) 第 3.2 节）。脚本与连接器走 HTTP，人通过 `saveslot` 命令操作。

## 状态

当前版本：**0.2**（支持本机模式与云托管/自部署服务器模式）。saveslot 处于 1.0 之前，小版本间接口可能调整；当前能力边界见 [0.2.0 提供哪些](docs/zh-CN/spec/07-scope-v1.md#7-020-提供哪些)。

## 文档

英文（`docs/`）与中文（`docs/zh-CN/`）双语文档保持语义同步（清单见 [`docs/README.md`](docs/README.md)）。讲解与规格不一致时以规格为准。

- **初次接触 saveslot：** [`docs/zh-CN/guide/`](docs/zh-CN/guide/README.md) — 问题背景、端到端示例、核心概念与架构。
- **接入 Agent 或应用：** [接入指南](docs/zh-CN/integration/README.md)。
- **完整规则与契约：** [`docs/zh-CN/spec/`](docs/zh-CN/spec/README.md)。

## 求助与参与

- **提问：** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **缺陷与任务：** [Issues](https://github.com/fluxvita/saveslot/issues)（见 [`SUPPORT.md`](SUPPORT.md)）
- **安全问题：** 按 [`SECURITY.zh-CN.md`](SECURITY.zh-CN.md) 私下报告
- **参与贡献：** [`CONTRIBUTING.zh-CN.md`](CONTRIBUTING.zh-CN.md) · **治理规则：** [`GOVERNANCE.md`](GOVERNANCE.md) · **行为准则：** [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

## 开发

从[开发上手](docs/zh-CN/development.md)开始搭环境、跑检查与本地测试。代码组织见[讲解第 12 章](docs/zh-CN/guide/12-contributing.md)与 [`02-architecture.md`](docs/zh-CN/spec/02-architecture.md)。给 Agent：遵循 [`AGENTS.md`](AGENTS.md)。

## 许可证

代码与文档均采用 [Apache-2.0](LICENSE) 许可证。名字与标识的使用见 [`TRADEMARKS.zh-CN.md`](TRADEMARKS.zh-CN.md)。
