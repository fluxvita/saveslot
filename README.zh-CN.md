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

**各个 AI 共用的开源数据库，像 Git 一样留历史、能撤销**

用 ChatGPT、Claude 和你常用的 AI 工具管客户、跟订单、记开支，聊着天就办好了。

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

- **用真 SQL 精确查询，不靠模糊猜测。** Agent 负责把你的话转成结构化写入；saveslot 负责确定性的校验、存储与 SQL 查询，核心路径不调用模型。
- **所有 Agent 共享同一份状态。** 本地优先数据库（本机嵌入式 PGlite，服务器模式 PostgreSQL），让 Claude Code、Codex、Cursor、Claude 桌面端、VS Code 和你的脚本共同读写。
- **完整历史、原话证据与显式冲突。** 所有状态源自同一条只追加日志。每个值都保留时间线和原始出处，冲突变更会被明确标出，不会静默覆盖。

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

## 与 RAG 和 `MEMORY.md` 的配合

saveslot 与向量记忆、纯文本笔记是互补关系而非替代：模糊语义回忆交给 RAG，需要精确计算、跨 Agent 共享和可追溯的结构化事实交给 saveslot。

| | 最擅长 | 精确统计与 SQL | 跨 Agent 共享 | 历史与原话证据 |
|---|---|---|---|---|
| 向量记忆 / RAG | 模糊语义检索 | 否 | 视实现而定 | 通常无 |
| `MEMORY.md` / 纯文本 | 轻量偏好与笔记 | 否 | 手动同步 | 无 |
| 传统数据库 | 应用自管的当前值 | 是 | 绑定单个应用 | 非内置 |
| **saveslot** | **结构化事实与时间线** | **是** | **是（MCP + HTTP）** | **每次写入自带** |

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

saveslot 处于 1.0 之前，小版本间接口可能调整；支持本机模式与云托管/自部署服务器模式。当前版本及其内容见[最新发布说明](https://github.com/fluxvita/saveslot/releases/latest)。

## 文档

英文（`docs/`）与中文（`docs/zh-CN/`）双语文档保持语义同步（清单见 [`docs/README.md`](docs/README.md)）。讲解与规格不一致时以规格为准。

- **初次接触 saveslot：** [`docs/zh-CN/guide/`](docs/zh-CN/guide/README.md) — 问题背景、端到端示例、核心概念与架构。
- **接入 Agent 或应用：** [接入指南](docs/zh-CN/integration/README.md)。
- **完整规则与契约：** [`docs/zh-CN/spec/`](docs/zh-CN/spec/README.md)。

## 求助与参与

- **提问：** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **缺陷与任务：** [Issues](https://github.com/fluxvita/saveslot/issues)（见 [`SUPPORT.md`](.github/SUPPORT.md)）
- **安全问题：** 按 [`SECURITY.zh-CN.md`](.github/SECURITY.zh-CN.md) 私下报告
- **参与贡献：** [`CONTRIBUTING.zh-CN.md`](CONTRIBUTING.zh-CN.md) · **治理规则：** [`GOVERNANCE.md`](docs/project/GOVERNANCE.md) · **行为准则：** [`CODE_OF_CONDUCT.md`](.github/CODE_OF_CONDUCT.md)

## 开发

从[开发上手](docs/zh-CN/development.md)开始搭环境、跑检查与本地测试。代码组织见[讲解第 12 章](docs/zh-CN/guide/12-contributing.md)与 [`02-architecture.md`](docs/zh-CN/spec/02-architecture.md)。给 Agent：遵循 [`AGENTS.md`](AGENTS.md)。

## 许可证

代码与文档均采用 [Apache-2.0](LICENSE) 许可证。名字与标识的使用见 [`TRADEMARKS.zh-CN.md`](docs/project/TRADEMARKS.zh-CN.md)。
