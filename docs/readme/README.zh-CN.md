<p align="center">
  <img src="https://github.com/user-attachments/assets/b1c38cab-9afc-4bd9-ab0e-147261016622" alt="SaveSlot — 历史向外生长，变更全程可审计。双时间轴并行，锚定原话证据。每条事实皆可溯回源头。" width="100%">
</p>

# SaveSlot

[English](../../README.md) · **简体中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md)

[![ci](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml/badge.svg)](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](../../LICENSE)
[![node](https://img.shields.io/node/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![SaveSlot hosted MCP connector on Glama](https://glama.ai/mcp/connectors/ai.saveslot/saveslot/badges/score.svg)](https://glama.ai/mcp/connectors/ai.saveslot/saveslot)
[![SaveSlot MCP server on Glama](https://glama.ai/mcp/servers/FluxVita/saveslot/badges/score.svg)](https://glama.ai/mcp/servers/FluxVita/saveslot)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-fluxvita-saveslot-3bbd89fd/badge.svg)](https://www.tensorblock.co/mcp/servers/github-fluxvita-saveslot-3bbd89fd)

<p>
  <a href="https://app.saveslot.ai"><img src="https://img.shields.io/badge/SaveSlot_Cloud-云端托管试用-111111?style=for-the-badge" alt="试用 SaveSlot Cloud"></a>
  <a href="https://cursor.com/en/install-mcp?name=saveslot&config=eyJ1cmwiOiJodHRwczovL2FwaS5zYXZlc2xvdC5haS9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="将 saveslot MCP 添加到 Cursor" height="28"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=saveslot&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fapi.saveslot.ai%2Fmcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-一键安装_MCP-0098FF?style=for-the-badge&logo=visualstudiocode&logoColor=white" alt="在 VS Code 中安装 saveslot MCP"></a>
</p>

**各个 AI 共用的开源数据库，像 Git 一样留历史、能撤销**

用 ChatGPT、Claude 和你常用的 AI 工具管客户、跟订单、记开支，聊着天就办好了。

![一个 Agent 在写入前识别出 SaveSlot 中已存在的重复订单；另一个 Agent 跨表查询该订单并计算剩余库存](../assets/readme-dual-agent-demo.png)

*左：当被要求再次记录 Mia Wang 的订单时，Agent A 检查 `shop_order_book.orders`，标出已有记录并在写入重复行前先向用户确认。右：Agent B（Codex）在同一个 SaveSlot 数据库中查出 Mia Wang 的订单，并结合库存表算出剩余数量（`30 − 3 = 27` 袋）。*

## 为什么用 SaveSlot

- **用真 SQL 精确查询，不靠模糊猜测。** Agent 负责把你的话转成结构化写入；SaveSlot 负责确定性的校验、存储与 SQL 查询，核心路径不调用模型。
- **所有 Agent 共享同一份状态。** 本地优先数据库（本机嵌入式 PGlite，服务器模式 PostgreSQL），让 Claude Code、Codex、Cursor、Claude 桌面端、VS Code 和你的脚本共同读写。
- **完整历史、原话证据与显式冲突。** 所有状态源自同一条只追加日志。每个值都保留时间线和原始出处，冲突变更会暂停等待确认，不会静默替换原有值；隐私删除支持预览、宽限期与物理清理。

![3 个 AI 改同一份数据 — SaveSlot 将确认写入存入带原话证据的只追加日志，在冲突门控处暂停待确认变更，并在当前表中展示已审计状态](https://github.com/user-attachments/assets/56c7f670-9f8f-4e90-b35f-ec537d4577de)

*SaveSlot 将每次已确认写入连同原话证据存入只追加日志，在冲突门控处暂停存在冲突的更新等待确认，并在当前表中仅展示已审计生效的状态。*

### 双时间轴历史

![普通数据库 vs 双时间轴 — SaveSlot 将补录更正追加为新层同时保留历史，回查 4/3 时可同时给出真实回溯值与当时认知](https://github.com/user-attachments/assets/a5301f05-e8d4-485b-933f-7140de1539be)

*4/5 补录一条 4/1 起生效的更正时，SaveSlot 追加新层而不擦除既有记录：回查 4/3 可同时得到真实回溯值（`¥500`）与 4/3 当时的系统认知（`¥350`）。*

## 上手

### 方式一 · 本机优先 CLI（嵌入式 PGlite）

> **环境要求：** macOS 或使用 glibc 的 Linux（暂不支持 Alpine 等 musl 发行版），Node `>=24.22.1 <25` 或 `>=26.12.1`。服务器模式、其他宿主、无终端脚本或从源码安装，见 [`docs/zh-CN/guide/11-deployment.md`](../zh-CN/guide/11-deployment.md) 与 [`docs/zh-CN/spec/06-cli.md`](../zh-CN/spec/06-cli.md) 第 3 节（Linux 上 `npm install -g` 报 `EACCES` 也在那里）。

```sh
npm install -g @fluxvita/saveslot
saveslot setup      # 模板选 running；自动接入本机找到的 Agent，如 Claude Code 与 Codex
```

然后对 Agent 说：

> 今天早上跑了 5 公里，28 分钟，挺轻松。

如果 Agent 询问是否允许使用 SaveSlot 的工具，选允许。这条跑步记录就以结构化行存入数据库，并附上你的原话作为证据——问任何一个接入的 Agent 都能答，或直接运行 `saveslot record read health.runs`。要看某一行依据的原话，运行 `saveslot history show health.runs <行 ID> --sources`。

### 方式二 · SaveSlot Cloud（云端托管服务器模式）

登录 [app.saveslot.ai](https://app.saveslot.ai)，通过 OAuth 将 Agent 连接到远程 MCP 地址：

```text
https://api.saveslot.ai/mcp
```

已安装 CLI 时，可运行 `saveslot setup --profile cloud`（Claude Code 与 Codex）或 `saveslot connect <host> --profile cloud`（Cursor、Claude 桌面端、VS Code）。仅支持托管接入的宿主（如 ChatGPT、Claude 网页端等）见 [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/)。

### 部署方式对比

| | SaveSlot Cloud | 本机模式 | 自部署服务器 |
|---|---|---|---|
| **存储形态** | 托管 PostgreSQL | 本机嵌入式 PGlite（Unix Socket） | 你的服务器 + PostgreSQL |
| **Agent 接入方式** | 远程 MCP（OAuth）与 HTTP | 本机 MCP（`saveslot mcp`，stdio）与本机 HTTP | 远程 MCP（OAuth 或令牌）与 HTTPS HTTP |
| **文档** | [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/) | [`docs/zh-CN/guide/11-deployment.md`](../zh-CN/guide/11-deployment.md) | [`docs/zh-CN/guide/13-self-hosting.md`](../zh-CN/guide/13-self-hosting.md) |

## 开箱即用的官方 Agent Skills

SaveSlot 提供开源的 [Agent Skills](../../packages/skills/README.md)（`@fluxvita/saveslot-skills`），内置常见场景的表结构与工作流：

[![saveslot.ai 官方 Agent Skills 预览 — 账单与订阅管家、健康管理、小店订单本、社媒创作者工作台、项目记事与创业者人脉 CRM](https://github.com/user-attachments/assets/0625a1f6-9887-4a1d-ba30-f1cb5b10ed28)](https://saveslot.ai/zh/skills/)

| 场景分组 | 官方 Skills |
|---|---|
| **个人与家庭** | `bills-subscriptions` · `job-search` · `school-family` · `fitness-log` · `baby-care` |
| **一人业务与创作者** | `shop-orders` · `handmade-shop` · `resale-profit` · `solo-business-crm` · `creator-partnerships` · `content-studio` |
| **工作与研究** | `project-keeper` · `founder-relationship-crm` · `hiring-tracker` · `competitor-tracker` · `industry-tracker` · `research-hub` |

在 [saveslot.ai](https://saveslot.ai) 浏览场景，或阅读 [`packages/skills/README.md`](../../packages/skills/README.md)。

## 架构概览

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme-architecture-zh-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="../assets/readme-architecture-zh-light.svg">
  <img alt="saveslot 架构总览：AI Agent、外部连接器与用户通过 MCP、HTTP、CLI 接入确定性 saveslot 内核（写入门控、只追加日志、受限 SQL 与派生引擎），底层支持本机 PGlite 与服务器 PostgreSQL、活看板 Artifact 以及可带走日志导出" src="../assets/readme-architecture-zh-light.svg" width="100%">
</picture>

- **一条只追加日志作为唯一真相源。** 每次写入都连同原话证据、业务时间线与写入主体记入日志；当前表、历史版本与派生汇总全部由日志确定性重建。
- **默认安全的多 Agent 并发协作。** 互不重叠的改动自动合并；冲突写入与高影响变更会暂停进持久队列并走显式确认护栏，绝不静默覆盖既有事实。
- **确定性受限 SQL，内核零模型调用。** 白名单 SQL 编译器自动检查类型与物理单位，在同事务内同步刷新派生表、按版本演进表结构，并驱动始终最新的只读看板（Artifact）。
- **可核验的隐私擦除，本机与云端同一内核。** 不可变事件头保全审计链，敏感内容块可按预览、宽限期到物理清理彻底抹除并重放生效；本机跑嵌入式 PGlite，服务器模式跑 PostgreSQL。

完整分层、内核不变量（K1–K14）与存储布局见 [`docs/zh-CN/spec/02-architecture.md`](../zh-CN/spec/02-architecture.md)。

## 与 RAG 和 `MEMORY.md` 的配合

SaveSlot 与向量记忆、纯文本笔记是互补关系而非替代：模糊语义回忆交给 RAG，需要精确计算、跨 Agent 共享和可追溯的结构化事实交给 SaveSlot。

| | 最擅长 | 精确统计与 SQL | 跨 Agent 共享 | 历史与原话证据 |
|---|---|---|---|---|
| 向量记忆 / RAG | 模糊语义检索 | 否 | 视实现而定 | 通常无 |
| `MEMORY.md` / 纯文本 | 轻量偏好与笔记 | 否 | 手动同步 | 无 |
| 传统数据库 | 应用自管的当前值 | 是 | 绑定单个应用 | 非内置 |
| **SaveSlot** | **结构化事实与时间线** | **是** | **是（MCP + HTTP）** | **每次写入自带** |

## 支持的宿主

| 宿主 | 接入方式 |
|---|---|
| Claude Code | `saveslot setup` 自动接上 |
| Codex | `saveslot setup` 自动接上 |
| Cursor | `saveslot connect cursor` 打印要粘贴的配置 |
| Claude 桌面端 | `saveslot connect claude-desktop` 打印要粘贴的配置 |
| VS Code（GitHub Copilot Chat 的 Agent 模式） | `saveslot connect vscode` 打印要执行的命令（`code --add-mcp …`） |

ChatGPT、Claude 网页端等仅连接托管部署的宿主见 [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/)。

本机模式通过 `saveslot mcp`（stdio）接入；服务器模式走远程 MCP（OAuth 登录授权，Cursor 使用 `saveslot connect http` 签发的令牌，见 [`06-cli.md`](../zh-CN/spec/06-cli.md) 第 3.2 节）。脚本与连接器走 HTTP，人通过 `saveslot` 命令操作。

## 状态

SaveSlot 处于 1.0 之前，小版本间接口可能调整；支持本机模式与云托管/自部署服务器模式。当前版本及其内容见[最新发布说明](https://github.com/fluxvita/saveslot/releases/latest)。

## 文档

英文（`docs/`）与中文（`docs/zh-CN/`）双语文档保持语义同步（清单见 [`docs/README.md`](../README.md)）。讲解与规格不一致时以规格为准。

- **初次接触 SaveSlot：** [`docs/zh-CN/guide/`](../zh-CN/guide/README.md) — 问题背景、端到端示例、核心概念与架构。
- **接入 Agent 或应用：** [接入指南](../zh-CN/integration/README.md)。
- **完整规则与契约：** [`docs/zh-CN/spec/`](../zh-CN/spec/README.md)。
- **可运行示例：** [`examples/`](../../examples/) — 本地 MCP 工作流示例，覆盖发票对账与两阶段外部动作。

## 求助与参与

- **提问：** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **缺陷与任务：** [Issues](https://github.com/fluxvita/saveslot/issues)（见 [`SUPPORT.md`](../../.github/SUPPORT.md)）
- **安全问题：** 按 [`SECURITY.zh-CN.md`](../../.github/SECURITY.zh-CN.md) 私下报告
- **参与贡献：** [`CONTRIBUTING.zh-CN.md`](../../CONTRIBUTING.zh-CN.md) · **治理规则：** [`GOVERNANCE.md`](../project/GOVERNANCE.md) · **行为准则：** [`CODE_OF_CONDUCT.md`](../../.github/CODE_OF_CONDUCT.md)

## 开发

从[开发上手](../zh-CN/development.md)开始搭环境、跑检查与本地测试。代码组织见[讲解第 12 章](../zh-CN/guide/12-contributing.md)与 [`02-architecture.md`](../zh-CN/spec/02-architecture.md)。给 Agent：遵循 [`AGENTS.md`](../../AGENTS.md)。

## 许可证

代码与文档均采用 [Apache-2.0](../../LICENSE) 许可证。名字与标识的使用见 [`TRADEMARKS.zh-CN.md`](../project/TRADEMARKS.zh-CN.md)。
