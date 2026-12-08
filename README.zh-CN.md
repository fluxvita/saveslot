<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme-banner-light.png">
  <img alt="SaveSlot — AI Agent 共用的结构化记忆与 Postgres 数据库" src="docs/assets/readme-banner-light.png">
</picture>

# SaveSlot — AI Agent 共用的结构化记忆与 Postgres 数据库（MCP）

[English](README.md) · 简体中文

[![ci](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml/badge.svg)](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![node](https://img.shields.io/node/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![saveslot MCP server on Glama](https://glama.ai/mcp/servers/FluxVita/saveslot/badges/score.svg)](https://glama.ai/mcp/servers/FluxVita/saveslot)

**一套本地优先的 Postgres（PGlite）结构化记忆数据库——让 Claude、ChatGPT、Codex、Cursor 以及任何 MCP 客户端共用同一份精确数据。**

向量记忆和 `MEMORY.md` 适合模糊笔记，但一遇到精确统计、状态更新和并发写入就会失真。SaveSlot 为你的 Agent 提供**同事务只追加原话日志 + 派生 SQL 表**，并内置**显式冲突拦截**与**按 Slot 权限隔离**。

![一个 Agent 在写入前识别出 saveslot 中已存在的重复订单；另一个 Agent 跨表查询该订单并计算剩余库存](docs/assets/readme-dual-agent-demo.png)

*左：当被要求再次记录 Mia Wang 的订单时，Agent A 检查 `shop_order_book.orders`，标出已有记录并在写入重复行前先向用户确认。右：Agent B（Codex）在同一个 SaveSlot 数据库中查出 Mia Wang 的订单，并结合库存表算出剩余数量（`30 − 3 = 27` 袋）。*

## 为什么用 SaveSlot（对比向量记忆、`MEMORY.md` 与纯原始日志）

SaveSlot 与模糊 RAG 是互补而非替代：非结构化语义回忆继续交给向量库，而需要多 Agent 共享、精确计算、干净更新与可审计的**结构化事实、台账与时间线**交给 SaveSlot。

| 方案 | 精确 SQL 与统计 | 状态更新干净（无旧行残留） | 并发写入冲突拦截 | 跨 Agent 共享与 Slot 隔离 | 原始依据与回退 |
|---|---|---|---|---|---|
| 向量记忆 / RAG | 否 | 模糊 | 否 | 视实现而定 | 通常无 |
| `MEMORY.md` / 纯文本 | 否 | 手动维护 | 否 | 手动同步 | 无 |
| 纯只追加日志 + SQL | 是 | 容易残留旧行 | 否（易静默覆盖） | 手动维护 | 仅追加 |
| **SaveSlot（PGlite / Postgres MCP）** | **是** | **是（同事务派生 SQL 表）** | **是（显式拦截与处理）** | **是（MCP + HTTP，按 Slot 隔离）** | **每次写入自带** |

## 上手

```sh
npm install -g @fluxvita/saveslot
saveslot setup      # 模板选 running；自动接入本机找到的 Agent，如 Claude Code 与 Codex
```

然后对 Agent 说：

> 今天早上跑了 5 公里，28 分钟，挺轻松。

如果 Agent 询问是否允许使用 SaveSlot 的工具，选允许。这条跑步记录会以结构化行存入本机 PGlite 数据库，并附上你的原话作为证据——问任何一个接入的 Agent 都能精确回答，或直接运行 `saveslot query health.runs`。

> **环境要求：** macOS 或使用 glibc 的 Linux（暂不支持 Alpine 等 musl 发行版），Node `>=24.22.1 <25` 或 `>=26.12.1`。自部署服务器模式（PostgreSQL）、云托管服务（[saveslot.ai](https://saveslot.ai)）、其他宿主、无终端脚本或从源码安装，见 [`docs/zh-CN/guide/11-deployment.md`](docs/zh-CN/guide/11-deployment.md) 与 [`docs/zh-CN/spec/06-cli.md`](docs/zh-CN/spec/06-cli.md) 第 3 节（Linux 上 `npm install -g` 报 `EACCES` 也在那里）。

## 核心设计

- **用真 SQL 精确查询，核心路径零模型调用。** Agent 负责把自然语言转为结构化写入；SaveSlot 在 Postgres（本机嵌入式 **PGlite**，服务器模式 **PostgreSQL**）中确定性地校验、存储与查询。
- **同事务只追加日志 + 派生 SQL 表。** 所有当前状态表都源自同一条只追加日志。每个字段都保留时间线、原话出处与回退路径，更新时不会残留脏行。
- **显式冲突拦截。** 多 Agent 并发修改同一行或重复写入时，直接标出并拦截，绝不静默覆盖。
- **按 Slot 权限隔离。** 把账单、订阅、财务等敏感 Slot 与其他工作流隔离——每个宿主只授予它需要的 Slot 权限。

```mermaid
flowchart LR
  A1["Claude Code / 桌面端"] -- MCP --> S
  A2["ChatGPT / Codex / Cursor"] -- MCP --> S
  A3["脚本、连接器"] -- HTTP --> S
  P["你"] -- CLI --> S
  subgraph S["SaveSlot（PGlite / PostgreSQL）"]
    direction TB
    L["只追加日志：<br/>每次写入都带原话证据"] --> T["派生 SQL 表：<br/>精确查询、历史、冲突拦截"]
  end
  L -- "导出" --> E["你的数据，<br/>就是这条日志"]
```

## 支持的宿主与生态

本机模式通过 `saveslot mcp`（stdio）接入；服务器或云托管模式走远程 MCP（OAuth 授权，Cursor 使用 `saveslot connect http` 签发的令牌，见 [`06-cli.md`](docs/zh-CN/spec/06-cli.md) 第 3.2 节）。脚本与连接器走 HTTP，人通过 `saveslot` CLI 操作。

| 宿主 / 客户端 | 接入方式 | 插件 / 指南 |
|---|---|---|
| **Claude Code** | `saveslot setup` 自动接上 | [saveslot-claude-plugin](https://github.com/fluxvita/saveslot-claude-plugin) · [接入指南](https://saveslot.ai/zh/agent-plugins/claude-code/) |
| **Codex** | `saveslot setup` 自动接上 | [接入指南](https://saveslot.ai/zh/agent-plugins/codex/) |
| **ChatGPT** | 远程 MCP（服务器 / 云托管模式） | [接入指南](https://saveslot.ai/zh/agent-plugins/chatgpt/) |
| **Cursor** | `saveslot connect cursor` 打印要粘贴的配置 | [接入指南](https://saveslot.ai/zh/agent-plugins/cursor/) |
| **Claude 桌面端** | `saveslot connect claude-desktop` 打印要粘贴的配置 | [接入指南](https://saveslot.ai/zh/agent-plugins/claude/) |
| **VS Code（GitHub Copilot Chat 的 Agent 模式）** | `saveslot connect vscode` 打印要执行的命令（`code --add-mcp …`） | [接入指南](https://saveslot.ai/zh/agent-plugins/github-copilot/) |
| **Grok / OpenClaw / Hermes** | MCP / 宿主插件 | [Grok](https://github.com/fluxvita/saveslot-grok-plugin) · [OpenClaw](https://github.com/fluxvita/saveslot-openclaw-plugin) · [Hermes](https://github.com/fluxvita/saveslot-hermes-plugin) |
| **自定义应用与脚本** | HTTP API / TypeScript SDK | [saveslot-connector-sdks](https://github.com/fluxvita/saveslot-connector-sdks) · [全部支持的 Agent](https://saveslot.ai/zh/agent-plugins/) |

## 状态

当前版本：**0.3**（支持本机 PGlite 模式与云托管/自部署 PostgreSQL 服务器模式）。SaveSlot 处于 1.0 之前，小版本间接口可能调整；当前能力边界见 [`docs/zh-CN/spec/07-scope-v1.md`](docs/zh-CN/spec/07-scope-v1.md)。

## 文档

英文（`docs/`）与中文（`docs/zh-CN/`）双语文档保持语义同步（清单见 [`docs/README.md`](docs/README.md)）。讲解与规格不一致时以规格为准。

- **初次接触 SaveSlot：** [`docs/zh-CN/guide/`](docs/zh-CN/guide/README.md) — 问题背景、端到端示例、核心概念与架构。
- **接入 Agent 或应用：** [接入指南](docs/zh-CN/integration/README.md) · [现成 Slot 模板](https://saveslot.ai/zh/templates/)。
- **完整规则与契约：** [`docs/zh-CN/spec/`](docs/zh-CN/spec/README.md)。

## 求助与参与

- **提问：** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **缺陷与任务：** [Issues](https://github.com/fluxvita/saveslot/issues)（见 [`SUPPORT.md`](SUPPORT.md)）
- **安全问题：** 按 [`SECURITY.zh-CN.md`](SECURITY.zh-CN.md) 私下报告
- **参与贡献：** [`CONTRIBUTING.zh-CN.md`](CONTRIBUTING.zh-CN.md) · **治理规则：** [`GOVERNANCE.md`](GOVERNANCE.md) · **行为准则：** [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

## 开发

从[开发上手](docs/zh-CN/development.md)开始搭环境、跑检查与本地测试。代码组织见[讲解第 12 章](docs/zh-CN/guide/12-contributing.md)与 [`02-architecture.md`](docs/zh-CN/spec/02-architecture.md)。给 Agent：遵循 [`AGENTS.md`](AGENTS.md)。

## 许可证

代码与文档均采用 [Apache-2.0](LICENSE) 许可证。名字与标识的使用见 [`TRADEMARKS.zh-CN.md`](TRADEMARKS.zh-CN.md)。
